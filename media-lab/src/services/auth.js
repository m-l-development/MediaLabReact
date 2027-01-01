/* Innlogging – leverandørnøytralt grensesnitt. Sidene bruker bare denne modulen.
   Tilgangstokenet speiles til cookien ch_at (Path=/, SameSite=Lax, Secure, levetid = tokenets) slik at sperren på
   serveren kan avvise sider uten gyldig innlogging. Cookien gir ingen tilgang til data alene – data og API-er sjekkes
   med RLS og på serveren. */
import { hasBackend } from './config.js';
import { supabaseAuth as A } from './adapters/supabase/auth.js';
import { clearMe } from './me-cache.js';

export const COOKIE = 'ch_at';
export const LOGIN_PATH = '/login';
/* Adresse som sendes til innloggingsleverandøren (e-postlenker for «Glemt passord» uten egen e-post). Beholdes som det
   gamle filnavnet fordi det står i leverandørens liste over tillatte adresser; /login.dc.html sendes videre til /login. */
export const RECOVERY_PATH = '/login.dc.html';

function writeCookie(s) {
  if (typeof document === 'undefined') return;
  const secs = s && s.accessToken && s.expiresAt ? Math.max(0, Math.floor(s.expiresAt - Date.now() / 1000)) : 0;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = secs > 0 ? `${COOKIE}=${s.accessToken}; Path=/; Max-Age=${secs}; SameSite=Lax${secure}` : `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

let watching = false;
function watch() { if (watching || !hasBackend()) return; watching = true; A.onChange((_ev, s) => writeCookie(s)); }

/* Kall til /api/ch med brukerens token. Kaster aldri: { ok, error, … }. */
async function serverCall(action, body) {
  const s = await A.getSession().catch(() => null);
  if (!s) return { ok: false, error: 'session_expired' };
  try {
    const r = await fetch('/api/ch?a=' + action, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.accessToken }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => null);
    return j && j.ok && r.ok ? j : { ok: false, error: (j && j.error) || 'ukjent' };
  } catch (e) { return { ok: false, error: 'network' }; }
}

/* Skybilder som den nye appen husker i nettleseren (web/src/services/file-cache.ts), skal ikke ligge igjen på en delt PC. */
export function clearCloudImages() { try { if (typeof caches !== 'undefined') caches.delete('ch-files-v1').catch(() => {}); } catch (e) { /* ingenting å tømme */ } }

export const auth = {
  available: () => hasBackend(),
  async session() { if (!hasBackend()) return null; watch(); const s = await A.getSession(); writeCookie(s); return s; },
  signIn: (email, pw) => A.signIn(String(email || '').trim(), String(pw || '')),
  async signOut(opts) { clearMe(); clearCloudImages(); const r = await A.signOut(opts); writeCookie(null); return r; },
  /* Menighetsbruker: brukernavn + passord. Serveren slår opp kontoen (den interne nøkkelen når aldri nettleseren) og gir en
     vanlig økt, som tas i bruk her (cookien skrives av session()). */
  async signInParish(username, password) {
    if (!hasBackend()) return { ok: false, error: 'ukjent' };
    let r, j = null;
    try { r = await fetch('/api/ch?a=parish.login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: String(username || '').trim().toLowerCase(), password: String(password || '') }) }); j = await r.json().catch(() => null); }
    catch (e) { return { ok: false, error: 'network' }; }
    if (!r.ok || !j || !j.ok || !j.session) return { ok: false, error: (j && j.error) || 'ukjent' };
    watch();
    return A.setSession(j.session);
  },
  /* Svarer alltid «ok» utad, så det ikke avsløres om e-posten finnes. ConnectHub sender e-posten selv (lenke som virker i
     alle nettlesere) når e-postsystemet er satt opp på serveren; ellers – eller hvis serveren ikke svarer – brukes
     leverandørens e-post som før. Serveren har grenser per IP og e-post (da sendes ingenting, men svaret er det samme). */
  async requestPasswordReset(email) {
    const e = String(email || '').trim();
    let fallback = true;
    try {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 15000);
      const r = await fetch('/api/ch?a=auth.recover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e }), signal: ac.signal });
      clearTimeout(tm);
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.ok) fallback = !!j.fallback;
    } catch (x) { fallback = true; }
    if (fallback) await A.requestPasswordReset(e, location.origin + RECOVERY_PATH + '?flow=recovery');
    return { ok: true };
  },
  completeFromUrl: url => A.completeFromUrl(url),
  setPassword: pw => A.setPassword(pw),
  signOutOthers: () => A.signOutOthers(),
  mfaStatus: () => A.mfaStatus(),
  mfaEnroll: () => A.mfaEnroll(),
  /* Reservekoder (bare Developer). Ti nye koder vises én gang; serveren lagrer bare hash. */
  createRecoveryCodes: () => serverCall('mfa.codes_create'),
  /* Passord er godkjent, men appen er borte: koden fjerner den gamle appen, og en ny settes opp etterpå. */
  useRecoveryCode: code => serverCall('mfa.recover', { code: String(code || '') }),
  mfaVerify: (id, code) => A.mfaVerify(id, code),
  loginUrl(next) { return LOGIN_PATH + (next ? '?next=' + encodeURIComponent(next) : ''); },
};

/* Bare interne stier godtas som «next», ellers startsiden. Hindrer åpen omdirigering. Innloggingssiden (/login og det gamle
   /login.dc.html) godtas aldri som mål. */
export function safeNext(v) {
  const s = String(v || '');
  return /^\/(?!\/)[^\s\\]*$/.test(s) && !/^\/login(?:[/?#.]|$)/.test(s) ? s : '/home';
}

/* Passordkravene som enkeltpunkter (for løpende visning). Samme krav som passwordProblem og Supabase Auth. */
export function passwordChecks(pw, pw2) {
  const s = String(pw || '');
  return [
    { key: 'len', ok: s.length >= 10, text: 'Minst 10 tegn' },
    { key: 'mix', ok: /[A-Za-zÆØÅæøå]/.test(s) && /\d/.test(s), text: 'Både bokstaver og tall' },
    { key: 'same', ok: s.length > 0 && s === String(pw2 || ''), text: 'Passordene er like' },
  ];
}

export function passwordProblem(pw) {
  const s = String(pw || '');
  if (s.length < 10) return 'Passordet må ha minst 10 tegn.';
  if (!/[A-Za-zÆØÅæøå]/.test(s) || !/\d/.test(s)) return 'Passordet må ha både bokstaver og tall.';
  return null;
}
