/* Dropbox som valgfri integrasjon per bruker. Hver bruker kobler til SIN EGEN Dropbox (app-mappe);
   tokener deles aldri mellom brukere eller menigheter.
   - OAuth 2.0 «authorization code» med PKCE (S256) og app-hemmeligheten (bare på serveren). `state` er en kryptert,
     kortlivet (10 min) pakke med PKCE-verifikatoren, bundet til innlogget bruker – ingen lagring mellom start og fullføring.
   - Fornyelsestokenet lagres kryptert (AES-256-GCM, DROPBOX_TOKEN_KEY) i databasen via funksjoner bare serverrollen kan
     kalle. Tilgangstokenet (kortlivet) forlater aldri serveren og holdes bare i minnet i den varme funksjonen.
   - Filer går direkte mellom nettleseren og Dropbox via kortlivede lenker (get_temporary_link / get_temporary_upload_link),
     så store filer ikke treffer Vercels grense på 4,5 MB per forespørsel.
   Uten DROPBOX_APP_KEY/DROPBOX_APP_SECRET/DROPBOX_TOKEN_KEY svarer alle handlinger dropbox_not_configured (status svarer
   configured: false), og appen skjuler funksjonen. */
import { json, fail } from '../lib/http.js';
import { publicOrigin } from '../lib/backend.js';
import { parseKey, subKey, seal, open, b64u } from '../lib/seal.js';
import { dropboxClient } from '../adapters/dropbox.js';

export const REDIRECT_PATH = '/app/dropbox';
const STATE_TTL = 600;               // sekunder fra start til fullført innlogging hos Dropbox
const LINK_TTL = 14400;              // get_temporary_link varer 4 timer (Dropbox)
const UPLOAD_TTL = 3600;             // opplastingslenken (sekunder, Dropbox tillater 60–14400)
export const UPLOAD_MAX = 150 * 1024 * 1024;   // grensen for én opplasting via get_temporary_upload_link
/* Filtyper som kan lagres i Dropbox fra MediaLab: bilder, eksport og prosjektfiler. Video lagres aldri i skyen fra
   MediaLab (prosjektregel), heller ikke i brukerens Dropbox. */
export const UPLOAD_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tif', 'tiff', 'pdf', 'zip', 'json', 'motion', 'svg', 'txt'];

const enc = new TextEncoder();
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? enc.encode(s) : s));
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

/* Oppsettet fra servermiljøet. Verdiene skrives aldri ut; feil oppgis bare med navn. */
export function dropboxConfig(env) {
  const appKey = String((env && env.DROPBOX_APP_KEY) || '').trim(), appSecret = String((env && env.DROPBOX_APP_SECRET) || '').trim();
  const rawKey = String((env && env.DROPBOX_TOKEN_KEY) || '').trim();
  if (!appKey || !appSecret || !rawKey) return { error: 'dropbox_not_configured' };
  if (!/^[A-Za-z0-9]{8,40}$/.test(appKey) || !/^[A-Za-z0-9]{8,80}$/.test(appSecret)) return { error: 'dropbox_not_configured', detail: 'dropbox_app_invalid' };
  const tokenKey = parseKey(rawKey);
  if (!tokenKey) return { error: 'dropbox_not_configured', detail: 'dropbox_token_key_invalid' };
  return { appKey, appSecret, tokenKey };
}

/* Tilgangstokener i minnet (varm funksjon), per innlogget identitet. Aldri i databasen, aldri til nettleseren. */
const access = new Map();
const MAX_CACHE = 500;
export const _cache = access;   // for tester
const who = ctx => ctx.claims.iss + '|' + ctx.claims.sub;
const aadRefresh = ctx => 'dropbox-refresh|' + who(ctx);
const ids = ctx => ({ p_issuer: ctx.claims.iss, p_subject: ctx.claims.sub });
const E = (status, error) => Object.assign(new Error(error), { status, error });

function setup(ctx) {
  const cfg = dropboxConfig(ctx.env);
  if (cfg.error) throw Object.assign(E(503, 'dropbox_not_configured'), { detail: cfg.detail });
  return { cfg, dbx: ctx.deps.dropbox || dropboxClient(cfg, ctx.deps.fetchFn) };
}

/* Grense per bruker for tilkobling (start + fullføring): 20 per time. Bruker databasens teller (bare hash lagres). */
async function allow(ctx, kind, limit) {
  const h = hex(await sha('dropbox:' + kind + ':' + who(ctx)));
  if (!(await ctx.backend.rpcAsServer('anon_rate_hit', { p_key_hash: h, p_limit: limit, p_window_seconds: 3600 }))) throw E(429, 'over_request_rate_limit');
}

async function forget(ctx) {
  access.delete(who(ctx));
  await ctx.backend.rpcAsServer('dropbox_link_delete', ids(ctx)).catch(() => false);
}

/* Gyldig tilgangstoken for brukeren: fra minnet, ellers fornyet med det krypterte fornyelsestokenet. */
async function token(ctx, s, force = false) {
  const hit = access.get(who(ctx));
  if (!force && hit && hit.exp > Date.now() + 60000) return hit.token;
  const link = await ctx.backend.rpcAsServer('dropbox_link_get', ids(ctx));
  if (!link || typeof link !== 'object' || !link.refresh_enc) { access.delete(who(ctx)); throw E(409, 'dropbox_not_connected'); }
  const refresh = await open(await subKey(s.cfg.tokenKey, 'dropbox-refresh'), link.refresh_enc, aadRefresh(ctx));
  if (!refresh) { await forget(ctx); throw E(409, 'dropbox_reauth'); }          // nøkkelen er byttet: koblingen kan ikke brukes
  let t;
  try { t = await s.dbx.refresh(refresh); }
  catch (e) { if (e && e.error === 'dropbox_reauth') { await forget(ctx); throw E(409, 'dropbox_reauth'); } throw e; }   // tilbakekalt hos Dropbox
  if (!t || typeof t.access_token !== 'string') throw E(502, 'dropbox_error');
  remember(ctx, t);
  return t.access_token;
}
function remember(ctx, t) {
  if (access.size >= MAX_CACHE) access.delete(access.keys().next().value);
  access.set(who(ctx), { token: t.access_token, exp: Date.now() + Math.max(60, Math.min(Number(t.expires_in) || 14400, 14400)) * 1000 });
}

/* Kjører et Dropbox-kall; ved 401 (utløpt/tilbakekalt tilgangstoken) fornyes tokenet én gang. */
async function withToken(ctx, s, fn) {
  try { return await fn(await token(ctx, s)); }
  catch (e) {
    if (!e || e.error !== 'dropbox_token') throw e;
    access.delete(who(ctx));
    try { return await fn(await token(ctx, s, true)); }
    catch (e2) { if (e2 && e2.error === 'dropbox_token') { await forget(ctx); throw E(409, 'dropbox_reauth'); } throw e2; }
  }
}

/* Stier i app-mappen: '' (roten) eller /a/b. Ingen . eller .., ingen kontrolltegn eller omvendt skråstrek. */
export function validPath(p, { root = false } = {}) {
  if (typeof p !== 'string') return false;
  if (p === '') return root;
  if (p.length > 1024 || !p.startsWith('/') || p.endsWith('/') || /[\u0000-\u001f\u007f\\]/.test(p)) return false;
  return p.slice(1).split('/').every(s => s.length > 0 && s !== '.' && s !== '..');
}
/* Trygt filnavn: bort med tegn Dropbox/Windows ikke tåler, høyst 200 tegn, og filendelsen må være tillatt. */
export function safeName(name) {
  const n = String(name || '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(-200);
  const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(n) || [])[1];
  return n && ext && UPLOAD_EXT.includes(ext.toLowerCase()) ? n : null;
}

/* Mappenavn: samme regler som for filnavn, uten filendelse. */
export function safeFolder(name) {
  const n = String(name || '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 100).trim();
  return n || null;
}

const userHash = async ctx => b64u((await sha(who(ctx))).slice(0, 16));
async function makeState(s, ctx, verifier) {
  const body = JSON.stringify({ v: verifier, u: await userHash(ctx), e: Math.floor(Date.now() / 1000) + STATE_TTL });
  return seal(await subKey(s.cfg.tokenKey, 'dropbox-state'), body, 'dropbox-state');
}
async function readState(s, ctx, state) {
  const text = typeof state === 'string' && state.length <= 500 ? await open(await subKey(s.cfg.tokenKey, 'dropbox-state'), state, 'dropbox-state') : null;
  let p = null; try { p = text && JSON.parse(text); } catch { p = null; }
  if (!p || typeof p.v !== 'string' || p.u !== (await userHash(ctx)) || !(p.e >= Math.floor(Date.now() / 1000))) return null;
  return p;
}
const redirectUri = ctx => { const o = publicOrigin(ctx.env, ctx.request.url); return o ? o + REDIRECT_PATH : null; };

const entry = e => ({ tag: e['.tag'] === 'folder' ? 'folder' : 'file', name: String(e.name || ''), path: String(e.path_display || ''), size: e.size ?? null, modified: e.server_modified ?? null });

/* Feil fra Dropbox-kallene → svar (med retry_after ved 429). Andre feil håndteres av ch.js som før. */
const wrap = fn => async ctx => {
  try { return await fn(ctx); }
  catch (e) {
    if (e && e.status && e.error && /^(dropbox_|over_request_rate_limit$|upstream_timeout$|invalid$)/.test(e.error)) {
      const extra = e.retryAfter ? { retry_after: e.retryAfter, detail: String(e.retryAfter) } : e.detail ? { detail: e.detail } : {};
      return json({ ok: false, error: e.error, ...extra }, e.status);
    }
    throw e;
  }
};

export const routes = {
  /* Er Dropbox satt opp, og er brukeren koblet til? Aldri tokener. */
  'dropbox.status': wrap(async ctx => {
    if (dropboxConfig(ctx.env).error) return json({ ok: true, configured: false, connected: false });
    const s = await ctx.backend.rpcAsUser(ctx.token, 'dropbox_status', {});
    return json({ ok: true, configured: true, connected: !!(s && s.connected), allowed: !!(s && s.allowed), account_name: (s && s.account_name) || null, since: (s && s.since) || null });
  }),
  /* Gir adressen til Dropbox sin innlogging. Nettleseren tar vare på `state` (sammenlignes ved retur). */
  'dropbox.start': wrap(async ctx => {
    const s = setup(ctx);
    const st = await ctx.backend.rpcAsUser(ctx.token, 'dropbox_status', {});
    if (!st || !st.allowed) return fail('forbidden', 403);
    const uri = redirectUri(ctx); if (!uri) return fail('no_public_origin', 500);
    await allow(ctx, 'connect', 20);
    const verifier = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64u(await sha(verifier));
    const state = await makeState(s, ctx, verifier);
    return json({ ok: true, url: s.dbx.authorizeUrl({ state, challenge, redirectUri: uri }), state, redirect_uri: uri });
  }),
  /* Fullfører: koden byttes mot tokener (med hemmeligheten og PKCE-verifikatoren), fornyelsestokenet lagres kryptert. */
  'dropbox.finish': wrap(async ctx => {
    const s = setup(ctx);
    const code = String(ctx.body.code || ''), state = ctx.body.state;
    if (!/^[A-Za-z0-9_-]{10,512}$/.test(code)) return fail('invalid');
    const p = await readState(s, ctx, state);
    if (!p) return fail('dropbox_state_invalid');
    const uri = redirectUri(ctx); if (!uri) return fail('no_public_origin', 500);
    await allow(ctx, 'connect', 20);
    let t;
    try { t = await s.dbx.exchange(code, p.v, uri); }
    catch (e) { if (e && e.error === 'dropbox_reauth') return fail('dropbox_code_invalid'); throw e; }
    if (!t || typeof t.access_token !== 'string' || typeof t.refresh_token !== 'string' || !/^dbid:[A-Za-z0-9_-]{10,80}$/.test(String(t.account_id || ''))) throw E(502, 'dropbox_error');
    let name = null;
    try { const a = await s.dbx.account(t.access_token); name = (a && a.name && a.name.display_name) ? String(a.name.display_name).slice(0, 120) : null; } catch { /* navnet er valgfritt */ }
    const sealed = await seal(await subKey(s.cfg.tokenKey, 'dropbox-refresh'), t.refresh_token, aadRefresh(ctx));
    try { await ctx.backend.rpcAsServer('dropbox_link_store', { ...ids(ctx), p_account_id: t.account_id, p_account_name: name, p_refresh_enc: sealed }); }
    catch (e) { await s.dbx.revoke(t.access_token).catch(() => null); throw e; }   // ikke lagret → ikke la tokenet leve videre
    remember(ctx, t);
    return json({ ok: true, connected: true, account_name: name });
  }),
  /* Innholdet i en mappe i app-mappen (sider på opptil 200; `cursor` gir neste side). */
  'dropbox.list': wrap(async ctx => {
    const s = setup(ctx), b = ctx.body;
    const cursor = b.cursor == null ? null : String(b.cursor), path = b.path == null ? '' : b.path;
    if (cursor !== null && !/^[A-Za-z0-9_+/=-]{1,4000}$/.test(cursor)) return fail('invalid');
    if (cursor === null && !validPath(path, { root: true })) return fail('invalid');
    const limit = Math.min(Math.max(Number(b.limit) || 100, 1), 200);
    const r = await withToken(ctx, s, a => cursor ? s.dbx.listMore(a, cursor) : s.dbx.list(a, path, limit));
    return json({ ok: true, entries: (r.entries || []).filter(e => e['.tag'] === 'file' || e['.tag'] === 'folder').map(entry), cursor: r.cursor || null, has_more: !!r.has_more });
  }),
  /* Miniatyrbilder (høyst 25) som data-URL-er – små, så de kan gå via serveren. */
  'dropbox.thumbs': wrap(async ctx => {
    const s = setup(ctx), paths = ctx.body.paths;
    if (!Array.isArray(paths) || paths.length < 1 || paths.length > 25 || !paths.every(p => validPath(p))) return fail('invalid');
    const r = await withToken(ctx, s, a => s.dbx.thumbs(a, paths));
    const thumbs = {};
    (r.entries || []).forEach((e, i) => { if (e && e['.tag'] === 'success' && typeof e.thumbnail === 'string') thumbs[paths[i]] = 'data:image/jpeg;base64,' + e.thumbnail; });
    return json({ ok: true, thumbs });
  }),
  /* Kortlivet nedlastingslenke (4 timer) – nettleseren henter filen direkte fra Dropbox. */
  'dropbox.link': wrap(async ctx => {
    const s = setup(ctx), path = ctx.body.path;
    if (!validPath(path)) return fail('invalid');
    const r = await withToken(ctx, s, a => s.dbx.tempLink(a, path));
    if (!r || typeof r.link !== 'string' || !/^https:\/\//.test(r.link)) throw E(502, 'dropbox_error');
    const m = r.metadata || {};
    return json({ ok: true, url: r.link, expires_in: LINK_TTL, name: m.name || null, size: m.size ?? null, path: m.path_display || path });
  }),
  /* Kortlivet opplastingslenke (1 time) til én ny fil; nettleseren laster opp direkte (POST, application/octet-stream). */
  'dropbox.uploadLink': wrap(async ctx => {
    const s = setup(ctx), b = ctx.body;
    const name = safeName(b.name), folder = b.folder == null ? '' : b.folder, size = Number(b.size);
    if (!name) return fail('type_not_allowed');
    if (!validPath(folder, { root: true })) return fail('invalid');
    if (!(size > 0) || size > UPLOAD_MAX) return fail('too_large', 413);
    const path = folder + '/' + name;
    const r = await withToken(ctx, s, a => s.dbx.uploadLink(a, path, UPLOAD_TTL));
    if (!r || typeof r.link !== 'string' || !/^https:\/\//.test(r.link)) throw E(502, 'dropbox_error');
    return json({ ok: true, url: r.link, path, expires_in: UPLOAD_TTL });
  }),
  /* Ny mappe i app-mappen. Finnes den fra før: dropbox_conflict. */
  'dropbox.createFolder': wrap(async ctx => {
    const s = setup(ctx), name = safeFolder(ctx.body.name), folder = ctx.body.folder == null ? '' : ctx.body.folder;
    if (!name || !validPath(folder, { root: true })) return fail('invalid');
    const path = folder + '/' + name;
    if (!validPath(path)) return fail('invalid');
    const r = await withToken(ctx, s, a => s.dbx.createFolder(a, path));
    return json({ ok: true, path: (r && r.metadata && r.metadata.path_display) || path });
  }),
  /* Flytter en fil eller mappe til en annen mappe, eller gir den nytt navn (`name`). Overskriver aldri (dropbox_conflict). */
  'dropbox.move': wrap(async ctx => {
    const s = setup(ctx), { path, folder } = ctx.body;
    if (!validPath(path) || !validPath(folder, { root: true })) return fail('invalid');
    if ((folder + '/').toLowerCase().startsWith(path.toLowerCase() + '/')) return fail('invalid');   // ikke inn i seg selv
    const name = ctx.body.name == null ? path.slice(path.lastIndexOf('/') + 1) : safeFolder(ctx.body.name);
    if (!name) return fail('invalid');
    const to = folder + '/' + name;
    if (to !== path) await withToken(ctx, s, a => s.dbx.move(a, path, to));
    return json({ ok: true, path: to });
  }),
  /* Sletter en fil eller mappe i app-mappen (aldri roten). Appen spør brukeren først. */
  'dropbox.remove': wrap(async ctx => {
    const s = setup(ctx), path = ctx.body.path;
    if (!validPath(path)) return fail('invalid');
    await withToken(ctx, s, a => s.dbx.remove(a, path));
    return json({ ok: true });
  }),
  /* Koble fra: trekk tilbake tilgangen hos Dropbox og slett det lagrede tokenet. Slettes også om Dropbox ikke svarer
     (revoked: false – brukeren kan da fjerne appen selv under dropbox.com → Tilkoblede apper). */
  'dropbox.disconnect': wrap(async ctx => {
    const s = setup(ctx);
    const revoked = await revokeFor(ctx, s);
    await ctx.backend.rpcAsServer('dropbox_link_delete', ids(ctx));
    access.delete(who(ctx));
    return json({ ok: true, connected: false, revoked });
  }),
};

async function revokeFor(ctx, s) {
  try { const a = await token(ctx, s, true); await s.dbx.revoke(a); return true; }
  catch (e) { return !!(e && (e.error === 'dropbox_not_connected' || e.error === 'dropbox_reauth')); }   // ingenting å trekke tilbake
}

/* Ved sletting av egen konto (privacy.delete_me): trekk tilbake tilgangen hos Dropbox før kontoen (og raden) slettes.
   Gjør ingenting uten oppsett; feil stopper aldri slettingen. */
export async function revokeOnAccountDelete(ctx) {
  if (dropboxConfig(ctx.env).error) return false;
  try { const s = setup(ctx); const r = await revokeFor(ctx, s); access.delete(who(ctx)); return r; } catch { return false; }
}
