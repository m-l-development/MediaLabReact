/* Enhetstester for belastningstesten (node:test, ingen nettverk). Kjør: node --test web/loadtest/run.test.mjs
   (Vitest i web plukker bare opp *.test.ts/tsx, derfor node:test her.) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refusalReasons, percentile, summarize, verdict, pickAction, configFromEnv, buildActions, main, CONFIRM, DEFAULT_DENY, denylist, supabaseUrlOf, envFromArgs } from './run.mjs';

const ok = { base: 'https://medialab-loadtest.vercel.app', users: 500, confirm: CONFIRM };

test('vakt: et eget testmiljø med bekreftelse godtas', () => {
  assert.deepEqual(refusalReasons(ok), []);
  assert.deepEqual(refusalReasons({ ...ok, supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co' }), []);
});

test('vakt: produksjon nektes (vertsnavn og prosjekt-ID)', () => {
  assert.ok(refusalReasons({ ...ok, base: 'https://media-lab-react-vyef.vercel.app' }).some((r) => r.includes('sperrelisten')));
  assert.ok(refusalReasons({ ...ok, base: 'https://MEDIA-LAB-REACT-VYEF.vercel.app/' }).length > 0);
  assert.ok(refusalReasons({ ...ok, supabaseUrl: 'https://cmuienhheklcgtfmpvbe.supabase.co' }).some((r) => r.includes('cmuienhheklcgtfmpvbe')));
  assert.ok(refusalReasons({ ...ok, base: 'https://x.example/?ref=cmuienhheklcgtfmpvbe' }).length > 0);
});

test('vakt: delte miljøer (Dev-adressen, preview i samme prosjekt, utviklingsdatabasen) nektes', () => {
  assert.ok(refusalReasons({ ...ok, base: 'https://media-lab-react-vyef-git-connecthub-media-lab3.vercel.app' }).length > 0);
  assert.ok(refusalReasons({ ...ok, base: 'https://media-lab-react-vyef-abc123def-media-lab3.vercel.app' }).length > 0);
  assert.ok(refusalReasons({ ...ok, supabaseUrl: 'https://uatpdmhnwwjgzlxaucsx.supabase.co' }).length > 0);
  assert.ok(refusalReasons({ ...ok, denyHosts: 'medialab-loadtest.vercel.app' }).length > 0);
});

test('sperreliste: standardlisten inneholder produksjonens prosjekt-ID og vertsnavn, og kan bare utvides', () => {
  assert.ok(DEFAULT_DENY.refs.includes('cmuienhheklcgtfmpvbe'));
  assert.ok(DEFAULT_DENY.hosts.includes('media-lab-react-vyef.vercel.app'));
  assert.ok(DEFAULT_DENY.hosts.includes('cmuienhheklcgtfmpvbe.supabase.co'));
  assert.ok(Object.isFrozen(DEFAULT_DENY) && Object.isFrozen(DEFAULT_DENY.refs));
  const d = denylist({ denyRefs: 'zzzzzzzzzzzzzzzzzzzz', denyHosts: 'medialab.no, *.kirke.no' });
  for (const r of DEFAULT_DENY.refs) assert.ok(d.refs.includes(r));
  assert.ok(d.refs.includes('zzzzzzzzzzzzzzzzzzzz') && d.hosts.includes('medialab.no') && d.suffixes.includes('.kirke.no'));
  // tomme eller «tilbakestillende» verdier fjerner ingenting
  assert.deepEqual(denylist({ denyRefs: '', denyHosts: '' }).refs, [...DEFAULT_DENY.refs]);
});

test('sperreliste: egne vertsnavn, jokertegn og prosjekt-ID-er nektes', () => {
  assert.ok(refusalReasons({ ...ok, base: 'https://medialab.no', denyHosts: 'medialab.no' }).length > 0);
  assert.ok(refusalReasons({ ...ok, base: 'https://app.kirke.no', denyHosts: '*.kirke.no' }).length > 0);
  assert.deepEqual(refusalReasons({ ...ok, base: 'https://kirke.no.example', denyHosts: '*.kirke.no' }), []);
  assert.ok(refusalReasons({ ...ok, targetRef: 'zzzzzzzzzzzzzzzzzzzz', denyRefs: 'zzzzzzzzzzzzzzzzzzzz' }).length > 0);
});

test('mål fra miljøet: LT_TARGET_REF bygger Supabase-adressen; sperrede og ugyldige ID-er nektes', () => {
  assert.equal(supabaseUrlOf({ targetRef: 'abcdefghijklmnopqrst' }), 'https://abcdefghijklmnopqrst.supabase.co');
  assert.equal(supabaseUrlOf({ supabaseUrl: 'https://x.example/', targetRef: 'abcdefghijklmnopqrst' }), 'https://x.example');
  assert.equal(supabaseUrlOf({}), '');
  assert.deepEqual(refusalReasons({ ...ok, targetRef: 'abcdefghijklmnopqrst' }), []);
  assert.ok(refusalReasons({ ...ok, targetRef: 'cmuienhheklcgtfmpvbe' }).some((r) => r.includes('sperrelisten')));
  assert.ok(refusalReasons({ ...ok, targetRef: 'uatpdmhnwwjgzlxaucsx' }).length > 0);
  assert.ok(refusalReasons({ ...ok, targetRef: 'for-kort' }).some((r) => r.includes('gyldig')));
  assert.equal(configFromEnv({ LT_TARGET_REF: 'abcdefghijklmnopqrst' }).targetRef, 'abcdefghijklmnopqrst');
});

test('argumenter --navn=verdi overstyrer miljøet', () => {
  const e = envFromArgs(['--base=https://a.example', '--target-ref=abcdefghijklmnopqrst', '--users=10', 'løst'], { LT_USERS: '500' });
  assert.equal(e.LT_BASE, 'https://a.example');
  assert.equal(e.LT_TARGET_REF, 'abcdefghijklmnopqrst');
  assert.equal(e.LT_USERS, '10');
  assert.equal(configFromEnv(e).users, 10);
});

test('vakt: krever bekreftelse, https, gyldig adresse og rimelig antall brukere', () => {
  assert.ok(refusalReasons({ ...ok, confirm: '' }).some((r) => r.includes('LT_CONFIRM')));
  assert.deepEqual(refusalReasons({ ...ok, confirm: '', dry: true }), []);
  assert.ok(refusalReasons({ ...ok, base: 'http://medialab-loadtest.vercel.app' }).some((r) => r.includes('https')));
  assert.deepEqual(refusalReasons({ ...ok, base: 'http://localhost:4173' }), []);
  assert.ok(refusalReasons({ ...ok, base: 'ikke en adresse' }).length > 0);
  assert.ok(refusalReasons({ ...ok, base: '' }).some((r) => r.includes('LT_BASE')));
  assert.ok(refusalReasons({ ...ok, users: 0 }).length > 0);
  assert.ok(refusalReasons({ ...ok, users: 10000 }).length > 0);
});

test('main nekter produksjon uten å sende noe', async () => {
  const orig = globalThis.fetch;
  let called = false;
  globalThis.fetch = () => { called = true; throw new Error('skal ikke kalles'); };
  const err = console.error; console.error = () => {};
  try {
    assert.equal(await main({ LT_BASE: 'https://media-lab-react-vyef.vercel.app', LT_CONFIRM: CONFIRM }), 2);
    assert.equal(await main({ LT_CONFIRM: CONFIRM }, ['--base=https://medialab-loadtest.vercel.app', '--target-ref=cmuienhheklcgtfmpvbe']), 2);
  } finally { globalThis.fetch = orig; console.error = err; }
  assert.equal(called, false);
});

test('persentiler (nearest rank)', () => {
  const s = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(s, 50), 50);
  assert.equal(percentile(s, 95), 95);
  assert.equal(percentile(s, 99), 99);
  assert.equal(percentile([7], 99), 7);
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([1, 2, 3], 0), 1);
});

test('sammendrag per handling og totalt, med feilrate og statuskoder', () => {
  const samples = [
    { action: 'static', ms: 10, ok: true, status: 200 },
    { action: 'static', ms: 30, ok: true, status: 200 },
    { action: 'api:request.form', ms: 100, ok: false, status: 503 },
    { action: 'api:request.form', ms: 50, ok: true, status: 200 },
  ];
  const s = summarize(samples);
  assert.equal(s.ALLE.count, 4);
  assert.equal(s.ALLE.errors, 1);
  assert.equal(s.ALLE.errorRate, 0.25);
  assert.equal(s.ALLE.max, 100);
  assert.equal(s.static.p50, 10);
  assert.deepEqual(s['api:request.form'].statuses, { 200: 1, 503: 1 });
  assert.deepEqual(verdict(s, { maxP95: 1500, maxErrorRate: 0.01 }).pass, false);
  assert.deepEqual(verdict(summarize([{ action: 'static', ms: 5, ok: true, status: 200 }]), { maxP95: 1500, maxErrorRate: 0.01 }), { pass: true, reasons: [] });
  assert.equal(verdict(summarize([]), { maxP95: 1500, maxErrorRate: 0.01 }).pass, false);
});

test('handlinger: bare lesende kall, autentiserte bare med testkontoer, vektet valg', () => {
  const cfg = configFromEnv({ LT_BASE: 'https://medialab-loadtest.vercel.app/' });
  assert.equal(cfg.users, 500);
  assert.equal(cfg.base, 'https://medialab-loadtest.vercel.app');
  assert.deepEqual(buildActions(cfg, []).map((a) => a.name), ['static', 'api:request.form']);
  const full = buildActions({ ...cfg, supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co', supabaseKey: 'sb_publishable_x', churchId: 'c1' }, ['a.b.c']);
  assert.deepEqual(full.map((a) => a.name), ['static', 'api:request.form', 'api:dropbox.status', 'rpc:whoami', 'rpc:church_settings_get']);
  assert.equal(pickAction(full, 0).name, 'static');
  assert.equal(pickAction(full, 0.999).name, 'rpc:church_settings_get');
  const req = full[2].req({ token: 'a.b.c', n: 0 });
  assert.match(req.url, /\/api\/ch\?a=dropbox\.status$/);
  assert.equal(req.init.headers.authorization, 'Bearer a.b.c');
});
