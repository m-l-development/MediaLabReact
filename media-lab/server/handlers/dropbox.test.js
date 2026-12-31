/* Dropbox (L9): all nettverkstrafikk er falsk (ingen ekte Dropbox-kall, ingen ekte kontoer). */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './ch.js';
import { issuerOf, SITE } from '../lib/backend.js';
import { parseKey, subKey, open } from '../lib/seal.js';
import { dropboxClient } from '../adapters/dropbox.js';
import { _cache, dropboxConfig, validPath, safeName } from './dropbox.js';

const ISS = issuerOf('preview');
const KEY = Buffer.alloc(32, 7).toString('base64url');
const BASE = { VERCEL_ENV: 'preview', 'connecthub-devSUPABASE_PUBLISHABLE_KEY': 'sb_publishable_testtesttest', 'connecthub-devSUPABASE_SECRET_KEY': 'sb_secret_testtesttesttest' };
const ENV = { ...BASE, DROPBOX_APP_KEY: 'abcdefghij12345', DROPBOX_APP_SECRET: 'topphemmeligsecret99', DROPBOX_TOKEN_KEY: KEY };
const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const JWK = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'dropbox-test', alg: 'ES256' };
const jwks = async () => new Response(JSON.stringify({ keys: [JWK] }), { status: 200 });
async function token(sub) {
  const h = enc({ alg: 'ES256', typ: 'JWT', kid: 'dropbox-test' }), p = enc({ iss: ISS, aud: 'authenticated', role: 'authenticated', sub, aal: 'aal1', exp: Math.floor(Date.now() / 1000) + 600 });
  const s = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + Buffer.from(s).toString('base64url');
}

/* Falsk database: koblinger per identitet, som funksjonene i migreringen. */
function fakeDb({ allowed = true, rate = true } = {}) {
  const links = new Map(), log = [];
  return { links, log,
    async rpcAsUser(t, fn) { log.push(fn); if (fn === 'dropbox_status') return { allowed, connected: false }; return null; },
    async rpcAsServer(fn, a) {
      log.push(fn);
      const k = a.p_issuer + '|' + a.p_subject;
      if (fn === 'anon_rate_hit') { assert.match(a.p_key_hash, /^[0-9a-f]{64}$/); return rate; }
      if (fn === 'dropbox_link_store') { links.set(k, { account_id: a.p_account_id, account_name: a.p_account_name, refresh_enc: a.p_refresh_enc }); return null; }
      if (fn === 'dropbox_link_get') return links.get(k) || null;
      if (fn === 'dropbox_link_delete') return links.delete(k);
      return { ok: true };
    } };
}
/* Falsk Dropbox-klient (samme metoder som adapters/dropbox.js). */
function fakeDbx(over = {}) {
  const log = [];
  const real = dropboxClient(dropboxConfig(ENV), async () => { throw new Error('ingen nett'); });
  return { log,
    authorizeUrl: real.authorizeUrl,
    async exchange(code, verifier, uri) { log.push(['exchange', code, verifier, uri]); return { access_token: 'sl.ACCESS1', expires_in: 14400, refresh_token: 'REFRESH-hemmelig-123', account_id: 'dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc' }; },
    async refresh(r) { log.push(['refresh', r]); if (over.refresh) return over.refresh(r); return { access_token: 'sl.ACCESS' + log.length, expires_in: 14400 }; },
    async revoke(a) { log.push(['revoke', a]); return null; },
    async account() { return { name: { display_name: 'Kari Nordmann' } }; },
    async list(a, path, limit) { log.push(['list', a, path, limit]); if (over.list) return over.list(a); return { entries: [{ '.tag': 'folder', name: 'Bilder', path_display: '/Bilder' }, { '.tag': 'file', name: 'a.jpg', path_display: '/a.jpg', size: 10, server_modified: '2026-01-01T00:00:00Z' }, { '.tag': 'deleted', name: 'x' }], cursor: 'CUR1', has_more: true }; },
    async listMore(a, cursor) { log.push(['more', cursor]); return { entries: [], cursor: 'CUR2', has_more: false }; },
    async tempLink(a, path) { log.push(['link', path]); if (over.tempLink) return over.tempLink(); return { link: 'https://uc123.dl.dropboxusercontent.com/cd/0/get/x', metadata: { name: 'a.jpg', size: 10, path_display: path } }; },
    async uploadLink(a, path, d) { log.push(['upload', path, d]); return { link: 'https://content.dropboxapi.com/apitul/1/abc' }; },
    async createFolder(a, path) { log.push(['mkdir', path]); if (over.createFolder) return over.createFolder(); return { metadata: { path_display: path } }; },
    async move(a, from, to) { log.push(['move', from, to]); return {}; },
    async remove(a, path) { log.push(['remove', path]); return {}; },
    async thumbs(a, paths) { log.push(['thumbs', paths]); return { entries: paths.map((p, i) => (i === 0 ? { '.tag': 'success', thumbnail: 'QUJD', metadata: {} } : { '.tag': 'failure', failure: {} })) }; },
  };
}
const call = async (a, body, { sub = 'sub-a', env = ENV, backend, dropbox, fetchFn = jwks } = {}) => {
  const r = await handle(new Request('https://x/api/ch?a=' + a, { method: 'POST', headers: { authorization: 'Bearer ' + await token(sub), 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }), env, { fetchFn, backend, dropbox });
  return { status: r.status, body: await r.json() };
};
async function connect(db, dbx, sub = 'sub-a') {
  const s = await call('dropbox.start', {}, { sub, backend: db, dropbox: dbx });
  const f = await call('dropbox.finish', { code: 'kode-fra-dropbox-123', state: s.body.state }, { sub, backend: db, dropbox: dbx });
  assert.equal(f.status, 200, JSON.stringify(f.body));
  return { start: s, finish: f };
}
beforeEach(() => _cache.clear());

test('uten oppsett: status sier configured:false, alle andre handlinger dropbox_not_configured (ingen databasekall)', async () => {
  const db = fakeDb();
  const s = await call('dropbox.status', {}, { env: BASE, backend: db });
  assert.deepEqual(s.body, { ok: true, configured: false, connected: false });
  for (const a of ['dropbox.start', 'dropbox.finish', 'dropbox.list', 'dropbox.link', 'dropbox.uploadLink', 'dropbox.createFolder', 'dropbox.move', 'dropbox.remove', 'dropbox.disconnect', 'dropbox.thumbs']) {
    const r = await call(a, {}, { env: BASE, backend: db });
    assert.equal(r.status, 503, a); assert.equal(r.body.error, 'dropbox_not_configured');
  }
  assert.deepEqual(db.log, []);
  assert.equal(dropboxConfig({ ...ENV, DROPBOX_TOKEN_KEY: 'for-kort' }).detail, 'dropbox_token_key_invalid');
  assert.equal(dropboxConfig({ ...ENV, DROPBOX_APP_SECRET: 'har mellomrom' }).detail, 'dropbox_app_invalid');
  assert.ok(parseKey('a'.repeat(64)) && parseKey(Buffer.alloc(32).toString('base64')) && !parseKey(Buffer.alloc(16).toString('base64')));
});

test('krever innlogging', async () => {
  const r = await handle(new Request('https://x/api/ch?a=dropbox.status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), ENV, { fetchFn: jwks, backend: fakeDb() });
  assert.equal(r.status, 401);
});

test('start: innloggingsadresse med PKCE S256, offline-token, minste tilganger og fast redirect – uten hemmelighet eller verifikator', async () => {
  const db = fakeDb(), dbx = fakeDbx();
  const r = await call('dropbox.start', {}, { backend: db, dropbox: dbx });
  assert.equal(r.status, 200);
  const u = new URL(r.body.url);
  assert.equal(u.origin + u.pathname, 'https://www.dropbox.com/oauth2/authorize');
  const q = Object.fromEntries(u.searchParams);
  assert.equal(q.client_id, 'abcdefghij12345'); assert.equal(q.response_type, 'code'); assert.equal(q.token_access_type, 'offline');
  assert.equal(q.code_challenge_method, 'S256'); assert.match(q.code_challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(q.scope, 'files.content.read files.content.write files.metadata.read account_info.read');
  assert.equal(q.redirect_uri, SITE.preview + '/app/dropbox');
  assert.equal(q.state, r.body.state); assert.ok(q.state.length <= 500);
  assert.ok(!r.body.url.includes('topphemmelig') && !JSON.stringify(r.body).includes('topphemmelig'), 'app-hemmeligheten forlater aldri serveren');
  assert.deepEqual(db.log, ['dropbox_status', 'anon_rate_hit']);
});

test('start: Menighetsbrukeren (felleskonto) får ikke koble til; grense per bruker', async () => {
  assert.equal((await call('dropbox.start', {}, { backend: fakeDb({ allowed: false }), dropbox: fakeDbx() })).status, 403);
  const r = await call('dropbox.start', {}, { backend: fakeDb({ rate: false }), dropbox: fakeDbx() });
  assert.equal(r.status, 429); assert.equal(r.body.error, 'over_request_rate_limit');
});

test('finish: koden byttes med PKCE-verifikatoren; fornyelsestokenet lagres bare kryptert og bundet til brukeren', async () => {
  const db = fakeDb(), dbx = fakeDbx();
  const { start, finish } = await connect(db, dbx);
  const [, code, verifier, uri] = dbx.log.find(x => x[0] === 'exchange');
  assert.equal(code, 'kode-fra-dropbox-123'); assert.equal(uri, SITE.preview + '/app/dropbox');
  const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
  assert.equal(new URL(start.body.url).searchParams.get('code_challenge'), challenge);
  assert.ok(!start.body.state.includes(verifier), 'verifikatoren står ikke i klartekst i state');
  assert.deepEqual(finish.body, { ok: true, connected: true, account_name: 'Kari Nordmann' });
  const row = db.links.get(ISS + '|sub-a');
  assert.equal(row.account_id, 'dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc');
  assert.match(row.refresh_enc, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/); assert.ok(!row.refresh_enc.includes('REFRESH'));
  const k = await subKey(parseKey(KEY), 'dropbox-refresh');
  assert.equal(await open(k, row.refresh_enc, 'dropbox-refresh|' + ISS + '|sub-a'), 'REFRESH-hemmelig-123');
  assert.equal(await open(k, row.refresh_enc, 'dropbox-refresh|' + ISS + '|sub-b'), null, 'kan ikke flyttes til en annen bruker');
  assert.ok(!JSON.stringify(finish.body).includes('sl.ACCESS') && !JSON.stringify(finish.body).includes('REFRESH'), 'ingen tokener til nettleseren');
});

test('finish: state fra en annen bruker, endret state eller feil kode avvises', async () => {
  const db = fakeDb(), dbx = fakeDbx();
  const s = await call('dropbox.start', {}, { sub: 'sub-a', backend: db, dropbox: dbx });
  const other = await call('dropbox.finish', { code: 'kode-fra-dropbox-123', state: s.body.state }, { sub: 'sub-b', backend: db, dropbox: dbx });
  assert.equal(other.body.error, 'dropbox_state_invalid');
  const st = s.body.state, bad = st.slice(0, -2) + (st.at(-2) === 'A' ? 'B' : 'A') + st.at(-1);
  assert.equal((await call('dropbox.finish', { code: 'kode-fra-dropbox-123', state: bad }, { backend: db, dropbox: dbx })).body.error, 'dropbox_state_invalid');
  assert.equal((await call('dropbox.finish', { code: 'x y', state: st }, { backend: db, dropbox: dbx })).body.error, 'invalid');
  assert.ok(!dbx.log.some(x => x[0] === 'exchange')); assert.equal(db.links.size, 0);
  const used = fakeDbx(); used.exchange = async () => { throw Object.assign(new Error(), { status: 401, error: 'dropbox_reauth' }); };
  assert.equal((await call('dropbox.finish', { code: 'kode-fra-dropbox-123', state: st }, { backend: db, dropbox: used })).body.error, 'dropbox_code_invalid');
});

test('finish: kan ikke lagres (f.eks. avvist i databasen) → tokenet trekkes tilbake hos Dropbox', async () => {
  const db = fakeDb(), dbx = fakeDbx();
  const s = await call('dropbox.start', {}, { backend: db, dropbox: dbx });
  db.rpcAsServer = async fn => { if (fn === 'anon_rate_hit') return true; throw Object.assign(new Error(), { code: '42501' }); };
  const r = await call('dropbox.finish', { code: 'kode-fra-dropbox-123', state: s.body.state }, { backend: db, dropbox: dbx });
  assert.equal(r.status, 403);
  assert.deepEqual(dbx.log.at(-1), ['revoke', 'sl.ACCESS1']);
});

test('list: bare filer/mapper i app-mappen, sider med cursor; tilgangstokenet gjenbrukes fra minnet', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx);
  const r = await call('dropbox.list', { path: '' }, { backend: db, dropbox: dbx });
  assert.deepEqual(r.body.entries.map(e => e.tag + ':' + e.path), ['folder:/Bilder', 'file:/a.jpg']);
  assert.equal(r.body.cursor, 'CUR1'); assert.equal(r.body.has_more, true);
  await call('dropbox.list', { cursor: 'CUR1' }, { backend: db, dropbox: dbx });
  assert.equal(dbx.log.filter(x => x[0] === 'refresh').length, 0, 'tokenet fra fullføringen brukes');
  _cache.clear();
  await call('dropbox.list', { path: '/Bilder' }, { backend: db, dropbox: dbx });
  assert.deepEqual(dbx.log.filter(x => x[0] === 'refresh'), [['refresh', 'REFRESH-hemmelig-123']]);
  for (const path of ['/../x', 'Bilder', '/a/', '/a\\b', '/a/./b']) assert.equal((await call('dropbox.list', { path }, { backend: db, dropbox: dbx })).body.error, 'invalid', path);
});

test('ikke koblet til: dropbox_not_connected; en annen brukers kobling brukes aldri', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx, 'sub-a');
  const r = await call('dropbox.list', {}, { sub: 'sub-b', backend: db, dropbox: dbx });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'dropbox_not_connected');
});

test('utløpt tilgangstoken (401) fornyes én gang; tilbakekalt fornyelse (invalid_grant) sletter koblingen', async () => {
  const db = fakeDb(); let n = 0;
  const dbx = fakeDbx({ list: () => { if (n++ === 0) throw Object.assign(new Error(), { status: 401, error: 'dropbox_token' }); return { entries: [], cursor: 'C', has_more: false }; } });
  await connect(db, dbx);
  assert.equal((await call('dropbox.list', {}, { backend: db, dropbox: dbx })).status, 200);
  assert.equal(dbx.log.filter(x => x[0] === 'refresh').length, 1);
  const gone = fakeDbx({ refresh: () => { throw Object.assign(new Error(), { status: 401, error: 'dropbox_reauth' }); } });
  _cache.clear();
  const r = await call('dropbox.list', {}, { backend: db, dropbox: gone });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'dropbox_reauth');
  assert.equal(db.links.size, 0, 'den døde koblingen er slettet');
});

test('link og thumbs: kortlivet lenke og miniatyrer; manglende fil gir dropbox_not_found', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx);
  const r = await call('dropbox.link', { path: '/a.jpg' }, { backend: db, dropbox: dbx });
  assert.equal(r.body.url, 'https://uc123.dl.dropboxusercontent.com/cd/0/get/x'); assert.equal(r.body.expires_in, 14400);
  assert.equal((await call('dropbox.link', { path: '' }, { backend: db, dropbox: dbx })).body.error, 'invalid');
  const t = await call('dropbox.thumbs', { paths: ['/a.jpg', '/b.jpg'] }, { backend: db, dropbox: dbx });
  assert.deepEqual(t.body.thumbs, { '/a.jpg': 'data:image/jpeg;base64,QUJD' });
  assert.equal((await call('dropbox.thumbs', { paths: Array(26).fill('/a.jpg') }, { backend: db, dropbox: dbx })).body.error, 'invalid');
  const missing = fakeDbx({ tempLink: () => { throw Object.assign(new Error(), { status: 404, error: 'dropbox_not_found' }); } });
  const m = await call('dropbox.link', { path: '/borte.jpg' }, { backend: db, dropbox: missing });
  assert.equal(m.status, 404); assert.equal(m.body.error, 'dropbox_not_found');
});

test('uploadLink: bare tillatte filtyper (ikke video), høyst 150 MB, trygt navn i app-mappen', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx);
  const ok = await call('dropbox.uploadLink', { name: 'Plakat: høst/vinter.png', folder: '/Eksport', size: 1000 }, { backend: db, dropbox: dbx });
  assert.equal(ok.body.path, '/Eksport/Plakat_ høst_vinter.png'); assert.equal(ok.body.url, 'https://content.dropboxapi.com/apitul/1/abc');
  assert.deepEqual(dbx.log.at(-1), ['upload', '/Eksport/Plakat_ høst_vinter.png', 3600]);
  assert.equal((await call('dropbox.uploadLink', { name: 'film.mp4', size: 1000 }, { backend: db, dropbox: dbx })).body.error, 'type_not_allowed');
  assert.equal((await call('dropbox.uploadLink', { name: 'a.png', size: 151 * 1024 * 1024 }, { backend: db, dropbox: dbx })).status, 413);
  assert.equal((await call('dropbox.uploadLink', { name: 'a.png', folder: '/../x', size: 10 }, { backend: db, dropbox: dbx })).body.error, 'invalid');
  assert.equal(safeName('..'), null); assert.equal(safeName('prosjekt.motion'), 'prosjekt.motion');
  assert.ok(validPath('/a b/c.png') && !validPath('') && validPath('', { root: true }));
});

test('mapper: opprett, flytt og slett bare inne i app-mappen, aldri roten eller en mappe inn i seg selv', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx);
  const o = { backend: db, dropbox: dbx };
  assert.equal((await call('dropbox.createFolder', { name: ' Påske/2027. ', folder: '/Bilder' }, o)).body.path, '/Bilder/Påske 2027');
  assert.equal((await call('dropbox.move', { path: '/a.jpg', folder: '/Bilder' }, o)).body.path, '/Bilder/a.jpg');
  assert.equal((await call('dropbox.move', { path: '/Bilder/a.jpg', folder: '' }, o)).body.path, '/a.jpg');
  assert.equal((await call('dropbox.move', { path: '/Bilder/a.jpg', folder: '/Bilder', name: 'b/c.jpg' }, o)).body.path, '/Bilder/b c.jpg');
  assert.equal((await call('dropbox.remove', { path: '/a.jpg' }, o)).status, 200);
  assert.deepEqual(dbx.log.slice(-5), [['mkdir', '/Bilder/Påske 2027'], ['move', '/a.jpg', '/Bilder/a.jpg'], ['move', '/Bilder/a.jpg', '/a.jpg'], ['move', '/Bilder/a.jpg', '/Bilder/b c.jpg'], ['remove', '/a.jpg']]);
  const n = dbx.log.length;
  for (const [a, b] of [['createFolder', { name: '..' }], ['createFolder', { name: 'x', folder: '/../y' }], ['createFolder', {}], ['remove', { path: '' }], ['remove', {}], ['remove', { path: '/a/../b' }],
    ['move', { path: '/Bilder', folder: '/bilder/Under' }], ['move', { path: '/Bilder', folder: '/Bilder' }], ['move', { path: '', folder: '/x' }], ['move', { path: '/a.jpg' }], ['move', { path: '/a.jpg', folder: '', name: ' .. ' }]])
    assert.equal((await call('dropbox.' + a, b, o)).status, 400, a + JSON.stringify(b));
  assert.equal(dbx.log.length, n, 'ingen kall til Dropbox ved ugyldig sti');
});

test('mapper: adapteren overskriver aldri, og et navn som finnes gir dropbox_conflict', async () => {
  const seen = [];
  const c = dropboxClient(dropboxConfig(ENV), async (url, init) => { seen.push([url, JSON.parse(init.body)]); return new Response(JSON.stringify({ error_summary: 'path/conflict/folder/..' }), { status: 409 }); });
  await assert.rejects(c.createFolder('t', '/A'), e => e.error === 'dropbox_conflict');
  await assert.rejects(c.move('t', '/a.jpg', '/A/a.jpg'), e => e.error === 'dropbox_conflict');
  await assert.rejects(c.remove('t', '/a.jpg'));
  assert.deepEqual(seen, [
    ['https://api.dropboxapi.com/2/files/create_folder_v2', { path: '/A', autorename: false }],
    ['https://api.dropboxapi.com/2/files/move_v2', { from_path: '/a.jpg', to_path: '/A/a.jpg', autorename: false }],
    ['https://api.dropboxapi.com/2/files/delete_v2', { path: '/a.jpg' }]]);
});

test('disconnect: trekker tilbake hos Dropbox og sletter det lagrede tokenet', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx);
  const r = await call('dropbox.disconnect', {}, { backend: db, dropbox: dbx });
  assert.deepEqual(r.body, { ok: true, connected: false, revoked: true });
  assert.ok(dbx.log.some(x => x[0] === 'revoke'));
  assert.equal(db.links.size, 0); assert.equal(_cache.size, 0);
  const again = await call('dropbox.list', {}, { backend: db, dropbox: dbx });
  assert.equal(again.body.error, 'dropbox_not_connected');
});

test('privacy.delete_me trekker tilbake Dropbox-tilgangen før kontoen slettes', async () => {
  const db = fakeDb(), dbx = fakeDbx(); await connect(db, dbx);
  const orig = db.rpcAsServer;
  db.rpcAsUser = async (t, fn) => { db.log.push(fn); return fn === 'parish_self' ? null : []; };
  db.rpcAsServer = async (fn, a) => (fn === 'delete_account' ? (db.log.push(fn), { ok: true }) : orig(fn, a));
  db.storageDelete = async () => {}; db.deleteAuthUser = async () => { db.log.push('auth'); };
  _cache.clear();
  const r = await call('privacy.delete_me', { confirm: 'SLETT' }, { backend: db, dropbox: dbx });
  assert.equal(r.status, 200);
  const i = db.log.lastIndexOf('dropbox_link_get'), j = db.log.indexOf('delete_account');
  assert.ok(i >= 0 && i < j); assert.ok(dbx.log.some(x => x[0] === 'revoke'));
});

/* Adapteren med falsk fetch: hemmeligheten bare til tokenendepunktet, feil oversettes (429 + Retry-After, 409 not_found). */
test('adapter: hemmelighet bare i Basic-auth mot tokenendepunktet; feilkoder fra Dropbox', async () => {
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'sl.X', expires_in: 14400 }), { status: 200 });
    if (url.endsWith('/files/list_folder')) return new Response(JSON.stringify({ error_summary: 'too_many_requests/..' }), { status: 429, headers: { 'retry-after': '7' } });
    if (url.endsWith('/files/get_temporary_link')) return new Response(JSON.stringify({ error_summary: 'path/not_found/..' }), { status: 409 });
    if (url.endsWith('/files/get_temporary_upload_link')) return new Response(JSON.stringify({ error_summary: 'path/insufficient_space/..' }), { status: 409 });
    if (url.endsWith('/auth/token/revoke')) return new Response('null', { status: 200 });
    return new Response('{}', { status: 500 });
  };
  const c = dropboxClient(dropboxConfig(ENV), f);
  await c.refresh('R1');
  const tok = seen[0];
  assert.equal(tok.init.headers.authorization, 'Basic ' + Buffer.from('abcdefghij12345:topphemmeligsecret99').toString('base64'));
  assert.equal(new URLSearchParams(tok.init.body).get('grant_type'), 'refresh_token');
  await assert.rejects(c.list('sl.X', '', 100), e => e.status === 429 && e.error === 'dropbox_rate_limited' && e.retryAfter === 7);
  await assert.rejects(c.tempLink('sl.X', '/x'), e => e.status === 404 && e.error === 'dropbox_not_found');
  await assert.rejects(c.uploadLink('sl.X', '/x.png', 3600), e => e.status === 507 && e.error === 'dropbox_full');
  await c.revoke('sl.X');
  assert.equal(seen.at(-1).init.body, undefined, 'revoke uten body');
  for (const s of seen.slice(1)) assert.ok(!JSON.stringify(s.init.headers).includes('topphemmelig'), 'hemmeligheten sendes ikke til API-kallene');
  const bad = dropboxClient(dropboxConfig(ENV), async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
  await assert.rejects(bad.refresh('R'), e => e.error === 'dropbox_reauth');
});

test('429 fra Dropbox når nettleseren som 429 med retry_after', async () => {
  const db = fakeDb(), dbx = fakeDbx({ list: () => { throw Object.assign(new Error(), { status: 429, error: 'dropbox_rate_limited', retryAfter: 12 }); } });
  await connect(db, dbx);
  const r = await call('dropbox.list', {}, { backend: db, dropbox: dbx });
  assert.equal(r.status, 429); assert.equal(r.body.error, 'dropbox_rate_limited'); assert.equal(r.body.retry_after, 12);
});
