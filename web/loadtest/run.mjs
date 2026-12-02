#!/usr/bin/env node
/* MediaLab · belastningstest (FORBEREDT, IKKE KJØRT). Se docs/belastningstest.md.
   Simulerer N virtuelle brukere (standard 500) mot et SEPARAT testmiljø med billige, lesende kall som appen gjør:
   statiske filer, /api/ch (request.form, dropbox.status) og valgfrie Supabase-RPC-er (whoami, church_settings_get).
   Ingen avhengigheter (Node 20+, global fetch). Skriver aldri ut tokener eller nøkler.

   Målet kommer bare fra miljøet eller argumentene (ingen faste prosjekt-ID-er for målet): LT_BASE (adressen til
   testmiljøets deployment) og LT_SUPABASE_URL eller LT_TARGET_REF (testprosjektet i Supabase).
   Argumenter --navn=verdi tilsvarer LT_NAVN (f.eks. --base=https://… --users=100 --target-ref=<ref>).

   Sperreliste (nekter å kjøre, ingen forespørsler sendes): standardlisten DEFAULT_DENY (produksjonens prosjekt-ID og
   vertsnavn, alle adresser i produksjonens Vercel-prosjekt og det delte utviklingsprosjektet) PLUSS LT_DENY_HOSTS
   (vertsnavn, kommaskilt; «*.domene» sperrer alle underdomener) og LT_DENY_REFS (prosjekt-ID-er). Standardlisten kan
   bare utvides, aldri fjernes. Krever i tillegg LT_CONFIRM=separat-testmiljo.

   Bruk (eksempel):
     LT_BASE=https://<testprosjekt>.vercel.app LT_TARGET_REF=<test-ref> LT_CONFIRM=separat-testmiljo node web/loadtest/run.mjs
   Valgfritt: LT_USERS=500 LT_DURATION=300 LT_RAMP=120 LT_THINK_MIN=3000 LT_THINK_MAX=10000 LT_TIMEOUT=15000
              LT_TOKENS_FILE=<json-fil med liste av access tokens for testkontoer>
              LT_SUPABASE_KEY=<publishable key for testprosjektet> LT_CHURCH_ID=<uuid>
              LT_ASSETS=/,/manifest.webmanifest  LT_OUT=<resultatfil.json>  LT_DRY=1 (bare plan, ingen nettverk)
              LT_MAX_P95=1500 LT_MAX_ERROR_RATE=0.01 (bestått-kriterier) */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/* Standard sperreliste. Produksjonen: Supabase cmuienhheklcgtfmpvbe og https://media-lab-react-vyef.vercel.app.
   Alle adresser i samme Vercel-prosjekt (media-lab-react-vyef-*) og utviklingsprosjektet uatpdmhnwwjgzlxaucsx er delte
   miljøer med ekte data og kvoter, og sperres også. */
export const DEFAULT_DENY = Object.freeze({
  refs: Object.freeze(['cmuienhheklcgtfmpvbe', 'uatpdmhnwwjgzlxaucsx']),
  hosts: Object.freeze(['media-lab-react-vyef.vercel.app', 'cmuienhheklcgtfmpvbe.supabase.co', 'uatpdmhnwwjgzlxaucsx.supabase.co']),
  hostPrefixes: Object.freeze(['media-lab-react-vyef-']),
});
export const CONFIRM = 'separat-testmiljo';
const REF_RE = /^[a-z0-9]{20}$/;
const csv = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

/* Standardlisten + det som er lagt til i miljøet (kan bare utvides). */
export function denylist(cfg = {}) {
  const extra = csv(cfg.denyHosts);
  return {
    refs: [...DEFAULT_DENY.refs, ...csv(cfg.denyRefs)],
    hosts: [...DEFAULT_DENY.hosts, ...extra.filter((h) => !h.startsWith('*.'))],
    suffixes: extra.filter((h) => h.startsWith('*.')).map((h) => h.slice(1)),
    hostPrefixes: [...DEFAULT_DENY.hostPrefixes],
  };
}

/* Supabase-adressen for testprosjektet: LT_SUPABASE_URL, ellers bygget fra LT_TARGET_REF. */
export function supabaseUrlOf(cfg) {
  if (cfg.supabaseUrl) return String(cfg.supabaseUrl).replace(/\/+$/, '');
  const ref = String(cfg.targetRef || '').toLowerCase();
  return REF_RE.test(ref) ? `https://${ref}.supabase.co` : '';
}

/* Gir en liste med grunner til å nekte (tom liste = tillatt). Sjekker alle adresser i oppsettet. */
export function refusalReasons(cfg) {
  const out = [];
  const deny = denylist(cfg);
  if (cfg.targetRef && !REF_RE.test(String(cfg.targetRef).toLowerCase())) out.push('LT_TARGET_REF er ikke en gyldig prosjekt-ID (20 tegn a–z/0–9)');
  if (cfg.targetRef && deny.refs.includes(String(cfg.targetRef).toLowerCase())) out.push(`LT_TARGET_REF ${cfg.targetRef} står på sperrelisten`);
  const urls = [['LT_BASE', cfg.base], ['Supabase-adressen', supabaseUrlOf(cfg)]].filter(([, v]) => v);
  if (!cfg.base) out.push('LT_BASE mangler');
  for (const [name, raw] of urls) {
    let u;
    try { u = new URL(raw); } catch { out.push(`${name} er ikke en gyldig adresse`); continue; }
    const host = u.hostname.toLowerCase(), whole = String(raw).toLowerCase();
    if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(host)) out.push(`${name} må bruke https`);
    if (deny.hosts.includes(host)) out.push(`${name} står på sperrelisten (${host})`);
    else if (deny.hostPrefixes.some((p) => host.startsWith(p))) out.push(`${name} er en adresse i produksjonens Vercel-prosjekt (sperret)`);
    else if (deny.suffixes.some((sfx) => host.endsWith(sfx))) out.push(`${name} står på sperrelisten (LT_DENY_HOSTS)`);
    for (const ref of deny.refs) if (whole.includes(ref)) out.push(`${name} inneholder det sperrede prosjektet ${ref}`);
  }
  if (!cfg.dry && cfg.confirm !== CONFIRM) out.push(`LT_CONFIRM=${CONFIRM} mangler (bekreft at målet er et eget testmiljø)`);
  if (!(cfg.users >= 1 && cfg.users <= 5000)) out.push('LT_USERS må være 1–5000');
  return [...new Set(out)];
}

/* --navn=verdi → LT_NAVN=verdi (bindestrek blir understrek). Argumentene overstyrer miljøet. */
export function envFromArgs(argv = [], env = {}) {
  const out = { ...env };
  for (const a of argv) {
    const m = /^--([a-z][a-z0-9-]*)=(.*)$/i.exec(a);
    if (m) out['LT_' + m[1].toUpperCase().replace(/-/g, '_')] = m[2];
  }
  return out;
}

/* Persentil med «nearest rank» på en SORTERT liste. Tom liste gir null. */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/* samples: [{ action, ms, ok, status }] → sammendrag per handling og totalt. */
export function summarize(samples) {
  const groups = new Map([['ALLE', []]]);
  for (const s of samples) {
    if (!groups.has(s.action)) groups.set(s.action, []);
    groups.get(s.action).push(s);
    groups.get('ALLE').push(s);
  }
  const rows = {};
  for (const [name, list] of groups) {
    const ms = list.map((s) => s.ms).sort((a, b) => a - b);
    const errors = list.filter((s) => !s.ok).length;
    const statuses = {};
    for (const s of list) statuses[s.status] = (statuses[s.status] || 0) + 1;
    rows[name] = {
      count: list.length, errors, errorRate: list.length ? errors / list.length : 0,
      p50: percentile(ms, 50), p95: percentile(ms, 95), p99: percentile(ms, 99), max: ms.length ? ms[ms.length - 1] : null, statuses,
    };
  }
  return rows;
}

/* Bestått når feilraten og p95 totalt er under grensene, og noe faktisk ble målt. */
export function verdict(summary, { maxP95, maxErrorRate }) {
  const all = summary.ALLE;
  const reasons = [];
  if (!all || !all.count) reasons.push('ingen målinger');
  else {
    if (all.errorRate > maxErrorRate) reasons.push(`feilrate ${(all.errorRate * 100).toFixed(2)} % > ${(maxErrorRate * 100).toFixed(2)} %`);
    if (all.p95 > maxP95) reasons.push(`p95 ${all.p95} ms > ${maxP95} ms`);
  }
  return { pass: reasons.length === 0, reasons };
}

/* Vektet tilfeldig valg blant handlingene som er mulige med oppsettet. */
export function pickAction(actions, r = Math.random()) {
  const total = actions.reduce((a, x) => a + x.weight, 0);
  let acc = 0;
  for (const a of actions) { acc += a.weight / total; if (r < acc) return a; }
  return actions[actions.length - 1];
}

export function configFromEnv(env = process.env) {
  const num = (k, d) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : d);
  return {
    base: (env.LT_BASE || '').replace(/\/+$/, ''),
    users: num('LT_USERS', 500), durationS: num('LT_DURATION', 300), rampS: num('LT_RAMP', 120),
    thinkMin: num('LT_THINK_MIN', 3000), thinkMax: num('LT_THINK_MAX', 10000), timeoutMs: num('LT_TIMEOUT', 15000),
    tokensFile: env.LT_TOKENS_FILE || '', supabaseUrl: (env.LT_SUPABASE_URL || '').replace(/\/+$/, ''),
    targetRef: env.LT_TARGET_REF || '', supabaseKey: env.LT_SUPABASE_KEY || '', churchId: env.LT_CHURCH_ID || '',
    assets: (env.LT_ASSETS || '/,/manifest.webmanifest').split(',').map((s) => s.trim()).filter(Boolean),
    out: env.LT_OUT || '', dry: env.LT_DRY === '1', confirm: env.LT_CONFIRM || '',
    maxP95: num('LT_MAX_P95', 1500), maxErrorRate: num('LT_MAX_ERROR_RATE', 0.01),
    denyHosts: env.LT_DENY_HOSTS || '', denyRefs: env.LT_DENY_REFS || '',
  };
}

/* Handlingene (vekt = andel av kallene). Bare lesende kall; ingenting lagres eller sendes. */
export function buildActions(cfg, tokens) {
  const sbUrl = supabaseUrlOf(cfg);
  const has = tokens.length > 0, sb = !!(sbUrl && cfg.supabaseKey && has);
  const api = (a) => `${cfg.base}/api/ch?a=${a}`;
  const list = [
    { name: 'static', weight: 50, req: (vu) => ({ url: cfg.base + cfg.assets[vu.n++ % cfg.assets.length], init: { method: 'GET' } }) },
    { name: 'api:request.form', weight: 10, req: () => ({ url: api('request.form'), init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } }) },
  ];
  if (has) list.push({ name: 'api:dropbox.status', weight: 15, req: (vu) => ({ url: api('dropbox.status'), init: { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + vu.token }, body: '{}' } }) });
  const rpc = (fn, body) => (vu) => ({ url: `${sbUrl}/rest/v1/rpc/${fn}`, init: { method: 'POST', headers: { 'content-type': 'application/json', apikey: cfg.supabaseKey, authorization: 'Bearer ' + vu.token }, body: JSON.stringify(body) } });
  if (sb) list.push({ name: 'rpc:whoami', weight: 15, req: rpc('whoami', {}) });
  if (sb && cfg.churchId) list.push({ name: 'rpc:church_settings_get', weight: 10, req: rpc('church_settings_get', { p_church: cfg.churchId, p_scope: 'brand:profile' }) });
  return list;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function vuLoop(vu, actions, cfg, deadline, samples) {
  while (Date.now() < deadline) {
    const a = pickAction(actions);
    const { url, init } = a.req(vu);
    const t0 = performance.now();
    let status = 0, ok = false;
    try {
      const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(cfg.timeoutMs) });
      await res.arrayBuffer();
      status = res.status; ok = res.status >= 200 && res.status < 400;
    } catch (e) { status = e && e.name === 'TimeoutError' ? 'timeout' : 'network'; }
    samples.push({ action: a.name, ms: Math.round(performance.now() - t0), ok, status });
    await sleep(cfg.thinkMin + Math.random() * Math.max(0, cfg.thinkMax - cfg.thinkMin));
  }
}

function printSummary(summary) {
  const pad = (s, n) => String(s ?? '–').padStart(n);
  console.log('handling'.padEnd(26) + pad('antall', 8) + pad('feil %', 8) + pad('p50', 7) + pad('p95', 7) + pad('p99', 7) + pad('maks', 7));
  for (const [name, r] of Object.entries(summary)) {
    console.log(name.padEnd(26) + pad(r.count, 8) + pad((r.errorRate * 100).toFixed(2), 8) + pad(r.p50, 7) + pad(r.p95, 7) + pad(r.p99, 7) + pad(r.max, 7)
      + '  ' + JSON.stringify(r.statuses));
  }
}

export async function main(env = process.env, argv = []) {
  const cfg = configFromEnv(envFromArgs(argv, env));
  const reasons = refusalReasons(cfg);
  if (reasons.length) { console.error('NEKTER Å KJØRE:\n - ' + reasons.join('\n - ')); return 2; }
  let tokens = [];
  if (cfg.tokensFile) {
    let parsed;
    /* Feilmeldingen fra JSON.parse kan inneholde deler av filen (tokener), så den skrives aldri ut. */
    try { parsed = JSON.parse(readFileSync(cfg.tokensFile, 'utf8')); } catch { console.error('LT_TOKENS_FILE kunne ikke leses som JSON-liste'); return 2; }
    tokens = (Array.isArray(parsed) ? parsed : []).filter((t) => typeof t === 'string' && t.split('.').length === 3);
  }
  const actions = buildActions(cfg, tokens);
  console.log(`Plan: ${cfg.users} virtuelle brukere, opptrapping ${cfg.rampS} s, varighet ${cfg.durationS} s, tenketid ${cfg.thinkMin}–${cfg.thinkMax} ms`);
  console.log(`Mål: ${new URL(cfg.base).host} · testkontoer: ${tokens.length} · handlinger: ${actions.map((a) => `${a.name} (${a.weight})`).join(', ')}`);
  if (cfg.dry) { console.log('LT_DRY=1: ingen forespørsler sendt.'); return 0; }
  const samples = [], start = Date.now(), deadline = start + cfg.durationS * 1000, runs = [];
  for (let i = 0; i < cfg.users; i++) {
    const vu = { id: i, n: i, token: tokens.length ? tokens[i % tokens.length] : '' };
    const delay = cfg.users > 1 ? Math.round((cfg.rampS * 1000 * i) / (cfg.users - 1)) : 0;
    runs.push(sleep(delay).then(() => vuLoop(vu, actions, cfg, deadline, samples)));
  }
  const timer = setInterval(() => {
    const s = summarize(samples).ALLE;
    console.log(`[${Math.round((Date.now() - start) / 1000)} s] kall ${s.count}, feil ${(s.errorRate * 100).toFixed(2)} %, p95 ${s.p95 ?? '–'} ms`);
  }, 15000);
  await Promise.all(runs);
  clearInterval(timer);
  const summary = summarize(samples);
  printSummary(summary);
  const v = verdict(summary, cfg);
  console.log(v.pass ? 'BESTÅTT' : 'IKKE BESTÅTT: ' + v.reasons.join('; '));
  if (cfg.out) writeFileSync(cfg.out, JSON.stringify({ at: new Date(start).toISOString(), host: new URL(cfg.base).host, users: cfg.users, durationS: cfg.durationS, summary, verdict: v }, null, 2));
  return v.pass ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env, process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error('Feil:', e && e.message); process.exitCode = 2; });
}
