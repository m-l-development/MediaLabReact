/* Mistet autentiseringsapp: Developer nullstiller totrinnsbekreftelsen for alle andre, Moderator for Admin. Databasen avgjør hvem som
   kan gjøre det (med brukerens eget token); serveren fjerner faktoren, logger brukeren ut og sender beskjed. Brukeren setter
   opp en ny app ved neste innlogging med e-post og passord.
   Admin, Moderator og Developer har også reservekoder: engangskoder som bare vises når de lages (bare hash lagres). */
import { json, fail, UUID } from '../lib/http.js';
import { publicOrigin } from '../lib/backend.js';
import { sendTemplated, allowAnon } from '../lib/mail.js';

/* 16 tegn à 5 biter = 80 tilfeldige biter. Alfabetet mangler I, L, O og U, og forvekslinger rettes ved innskriving. */
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const newCode = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => ABC[b & 31]).join('').replace(/(.{4})(?=.)/g, '$1-');
export const normCode = s => String(s || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
export const hashCode = async (sub, code) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('recovery|' + sub + '|' + normCode(code))))].map(b => b.toString(16).padStart(2, '0')).join('');

/* Sikkerhetsmelding, alltid til kontoens adresse. Kaster aldri. */
async function tell(ctx, subject, key, related) {
  const origin = publicOrigin(ctx.env, ctx.request.url);
  try {
    const u = await ctx.backend.getAuthUser(subject);
    return !!(origin && u.email && (await sendTemplated(ctx, { kind: key, key, to: u.email, link: origin + '/login.dc.html', vars: {}, related })).sent);
  } catch (e) { return false; }
}

export const routes = {
  /* Har brukeren totrinnsbekreftelse? (bare for dem som kan nullstille den) */
  async 'mfa.status'(ctx) {
    const user = String(ctx.body.user || '');
    if (!UUID.test(user)) return fail('invalid');
    const subject = await ctx.backend.rpcAsUser(ctx.token, 'mfa_reset_check', { p_user: user });
    const pending = await ctx.backend.rpcAsUser(ctx.token, 'mfa_reset_pending', { p_user: user });   // nullstilt før, ny app mangler
    return json({ ok: true, on: await ctx.backend.hasFactor(subject), pending: pending === true });
  },
  async 'mfa.reset'(ctx) {
    const user = String(ctx.body.user || '');
    if (!UUID.test(user)) return fail('invalid');
    /* Har administratoren selv totrinn, må den være brukt i denne økten (passordet alene er ikke nok til å fjerne andres). */
    if (ctx.claims.aal !== 'aal2' && await ctx.backend.hasFactor(ctx.claims.sub)) return fail('mfa_required', 403);
    const subject = await ctx.backend.rpcAsUser(ctx.token, 'mfa_reset_start', { p_user: user });   // kaster uten rettighet
    await ctx.backend.clearFactors(subject);
    await ctx.backend.rpcAsServer('mfa_reset_finish', { p_user: user });
    return json({ ok: true, email_sent: await tell(ctx, subject, 'mfa_reset', user) });   // feiler e-posten, får administratoren vite det
  },
  /* Nye reservekoder til innlogget Admin, Moderator eller Developer (databasen krever rollen og totrinn i økten). Vises bare i dette svaret. */
  async 'mfa.codes_create'(ctx) {
    const codes = Array.from({ length: 10 }, newCode);
    await ctx.backend.rpcAsUser(ctx.token, 'recovery_codes_replace', { p_hashes: await Promise.all(codes.map(c => hashCode(ctx.claims.sub, c))) });
    await tell(ctx, ctx.claims.sub, 'mfa_codes_new', null);
    return json({ ok: true, codes });
  },
  /* Innlogget med passord, men uten autentiseringsappen: en gyldig reservekode fjerner den tapte appen, så en ny kan settes opp.
     Økten får ikke mer tilgang av dette (fortsatt aal1). Høyst 10 forsøk per time per konto. */
  async 'mfa.recover'(ctx) {
    const code = normCode(ctx.body.code), sub = ctx.claims.sub;
    if (!/^[0-9A-Z]{16}$/.test(code)) return fail('recovery_code_invalid');
    if (!(await allowAnon(ctx, 'mfa.recover:' + sub, 10, 3600))) return fail('over_request_rate_limit', 429);
    const keep = UUID.test(String(ctx.claims.session_id || '')) ? ctx.claims.session_id : null;
    if ((await ctx.backend.rpcAsServer('recovery_code_use', { p_issuer: ctx.claims.iss, p_subject: sub, p_hash: await hashCode(sub, code), p_keep: keep })) !== true) return fail('recovery_code_invalid');
    await ctx.backend.clearFactors(sub);
    await ctx.backend.rpcAsServer('recovery_code_finish', { p_issuer: ctx.claims.iss, p_subject: sub, p_keep: keep });
    await tell(ctx, sub, 'mfa_code_used', null);
    return json({ ok: true });
  },
};
