import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routes, newCode, normCode, hashCode } from './mfa.js';
import { supabaseServer } from '../adapters/supabase.js';

const USER = '11111111-1111-4111-8111-111111111111';
function setup(over = {}) {
  const log = [], sent = [];
  const backend = {
    async rpcAsUser(t, fn, a) { log.push(fn); if (over.deny) throw Object.assign(new Error('x'), { code: '42501' }); assert.equal(t, 'tok'); assert.deepEqual(a, { p_user: USER }); return fn === 'mfa_reset_pending' ? !!over.pending : 'auth-sub'; },
    async rpcAsServer(fn) { log.push(fn); return fn === 'mail_for_send' ? { subject: null, blocks: null, logo_key: null } : null; },
    async hasFactor(id) { assert.equal(id, 'auth-sub'); return true; },
    async clearFactors(id) { log.push('clear:' + id); if (over.clearFails) throw Object.assign(new Error('x'), { status: 500 }); return 1; },
    async getAuthUser(id) { assert.equal(id, 'auth-sub'); return { id, email: 'ola@example.com', emailConfirmed: true }; },
  };
  const mailer = { async send(m) { if (over.mailFails) throw new Error('smtp'); sent.push(m); } };
  return { log, sent, ctx: { body: { user: USER }, token: 'tok', claims: { sub: 'admin-sub', iss: 'i', aal: 'aal2' }, backend, deps: { mailer }, env: { VERCEL_ENV: 'preview' }, request: new Request('https://x.example/api/ch?a=mfa.reset') } };
}

test('mfa.reset: rettighet og logg først, så faktor, utlogging og varsel, og e-post til kontoens adresse', async () => {
  const s = setup(), r = await routes['mfa.reset'](s.ctx);
  assert.deepEqual(await r.json(), { ok: true, email_sent: true });
  assert.deepEqual(s.log.slice(0, 3), ['mfa_reset_start', 'clear:auth-sub', 'mfa_reset_finish']);
  assert.equal(s.sent.length, 1); assert.equal(s.sent[0].to, 'ola@example.com'); assert.match(s.sent[0].subject, /nullstilt/); assert.match(s.sent[0].text, /\/login\.dc\.html/);
});
test('mfa.reset: en administrator med egen totrinn må ha brukt den i økten; uten egen totrinn avgjør databasen', async () => {
  const s = setup(); s.ctx.claims.aal = 'aal1'; s.ctx.backend.hasFactor = async id => id === 'admin-sub';
  const r = await routes['mfa.reset'](s.ctx); assert.equal(r.status, 403); assert.deepEqual(s.log, []);
  const u = setup(); u.ctx.claims.aal = 'aal1'; u.ctx.backend.hasFactor = async () => false;
  assert.equal((await routes['mfa.reset'](u.ctx)).status, 200);
});
test('mfa.status: sier fra når en nullstilling ikke er fullført, så den kan gjøres på nytt', async () => {
  const s = setup({ pending: true }); s.ctx.backend.hasFactor = async () => false;
  assert.deepEqual(await (await routes['mfa.status'](s.ctx)).json(), { ok: true, on: false, pending: true });
});
test('mfa.reset: uten rettighet røres ingenting', async () => {
  const s = setup({ deny: true });
  await assert.rejects(routes['mfa.reset'](s.ctx), e => e.code === '42501');
  assert.deepEqual(s.log, ['mfa_reset_start']); assert.equal(s.sent.length, 0);
  await assert.rejects(routes['mfa.status'](s.ctx), e => e.code === '42501');
});
test('mfa.reset: feiler fjerningen, får brukeren ingen beskjed om at den er gjort; feil i e-post meldes til administratoren', async () => {
  const s = setup({ clearFails: true });
  await assert.rejects(routes['mfa.reset'](s.ctx)); assert.ok(!s.log.includes('mfa_reset_finish')); assert.equal(s.sent.length, 0);
  assert.deepEqual(await (await routes['mfa.reset'](setup({ mailFails: true }).ctx)).json(), { ok: true, email_sent: false });
});
test('mfa: ugyldig bruker-id, krever innlogging, og bare bekreftede faktorer teller', async () => {
  for (const a of ['mfa.reset', 'mfa.status']) { assert.ok(!routes[a].anonymous); assert.equal((await routes[a]({ ...setup().ctx, body: { user: '../x' } })).status, 400); }
  const be = status => supabaseServer({ url: 'https://s', secretKey: 'k', publishableKey: 'p' }, async () => new Response(JSON.stringify({ id: 'a', factors: [{ id: 'f', status }] })));
  assert.equal(await be('verified').hasFactor('a'), true); assert.equal(await be('unverified').hasFactor('a'), false);
});
test('mfa.codes_create: ti koder i svaret, bare hash til databasen', async () => {
  let sent; const ctx = { ...setup().ctx, claims: { sub: 'auth-sub', iss: 'i' } };
  ctx.backend.rpcAsUser = async (t, fn, a) => { assert.equal(fn, 'recovery_codes_replace'); sent = a.p_hashes; };
  const { codes } = await (await routes['mfa.codes_create'](ctx)).json();
  assert.equal(new Set(codes).size, 10); assert.ok(codes.every(c => /^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/.test(c)));
  assert.deepEqual(sent, await Promise.all(codes.map(c => hashCode('auth-sub', c)))); assert.ok(!sent.some(h => codes.includes(h)));
  assert.notEqual(await hashCode('a', codes[0]), await hashCode('b', codes[0]), 'koden gjelder bare én konto');
  assert.equal(normCode(' abcd-efgh ijol-0000'), 'ABCDEFGH1J010000'); assert.notEqual(newCode(), newCode());
});
test('mfa.recover: riktig kode fjerner appen og beholder denne økten; feil kode, formatfeil og for mange forsøk rører ingenting', async () => {
  const code = newCode(), good = await hashCode('auth-sub', code), SID = '22222222-2222-4222-8222-222222222222';
  const run = async (c, { allowed = true } = {}) => {
    const s = setup(), calls = [];
    Object.assign(s.ctx, { body: { code: c }, cfg: { secretKey: 'hemmelig-testnokkel-uten-verdi' }, claims: { sub: 'auth-sub', iss: 'i', aal: 'aal1', session_id: SID } });
    s.ctx.backend.rpcAsServer = async (fn, a) => { calls.push([fn, a]); return fn === 'anon_rate_hit' ? allowed : fn === 'recovery_code_use' ? a.p_hash === good : null; };
    const r = await routes['mfa.recover'](s.ctx); return { s, calls, status: r.status, body: await r.json() };
  };
  const ok = await run(' ' + code.toLowerCase().replaceAll('-', ' '));
  assert.deepEqual(ok.body, { ok: true }); assert.ok(ok.s.log.includes('clear:auth-sub'));
  assert.equal(ok.calls.find(c => c[0] === 'recovery_code_finish')[1].p_keep, SID); assert.match(ok.s.sent[0].subject, /reservekode/);
  for (const [c, o, st] of [[newCode(), {}, 400], ['123456', {}, 400], [code, { allowed: false }, 429]]) {
    const r = await run(c, o); assert.equal(r.status, st); assert.deepEqual(r.s.log, []); assert.equal(r.s.sent.length, 0);
  }
  assert.ok(!routes['mfa.recover'].anonymous);
});
