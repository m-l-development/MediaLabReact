import React from 'react';
import { auth, clearCloudImages, safeNext, passwordProblem, passwordChecks } from '../../services/auth.js';
import { whoami, isStaff, isDeveloper, recoveryCodesLeft, mfaRecoveryState, parishSelf } from '../../services/data/me.js';
import { writeMe } from '../../services/me-cache.js';
import { acceptInvitation } from '../../services/admin.js';
import RecoveryCodes from './RecoveryCodes.jsx';
import RequestPanel from './RequestPanel.jsx';
import { Field, PwField, T } from './fields.jsx';
import Landing from './Landing.jsx';
import { LiquidGlass } from '../../../../web/src/shared/ui/LiquidGlass.tsx';
import { savedAccounts, rememberAccount, forgetAccount } from '../../shared/saved-accounts.js';

const ERR = {
  invalid_credentials: 'Feil e-post eller passord.',
  email_not_confirmed: 'E-posten er ikke bekreftet ennå. Bruk lenken i invitasjonen.',
  over_request_rate_limit: 'For mange forsøk. Vent litt og prøv igjen.',
  over_email_send_rate_limit: 'For mange forsøk. Vent litt og prøv igjen.',
  recovery_code_invalid: 'Koden stemmer ikke, eller den er brukt før. Prøv en annen av kodene.',
  mfa_verification_failed: 'Feil kode. Prøv igjen.',
  invalid_credentials_mfa: 'Feil kode. Prøv igjen.',
  weak_password: 'Passordet er for svakt.',
  same_password: 'Velg et annet passord enn det gamle.',
  otp_expired: 'Lenken er utløpt eller allerede brukt. Be om en ny.',
  lenke_ugyldig: 'Lenken er utløpt eller allerede brukt. Be om en ny.',
  timeout: 'Serveren svarte ikke i tide. Sjekk nettforbindelsen og prøv igjen.',
  flow_state_not_found: 'Lenken må åpnes i samme nettleser som du ba om den fra. Be om en ny.',
  invitation_invalid: 'Invitasjonen er ikke gyldig lenger. Be om en ny invitasjon.',
  invitation_expired: 'Invitasjonen er utløpt. Be om en ny invitasjon.',
  wrong_email: 'Invitasjonen gjelder en annen e-postadresse enn den du er logget inn med. Logg ut og åpne lenken fra e-posten på nytt.',
  email_not_confirmed: 'E-postadressen din er ikke bekreftet. Åpne lenken fra e-posten på nytt.',
  user_disabled: 'Kontoen er deaktivert. Kontakt administrator.',
  account_disabled: 'Menighetsbrukeren er deaktivert. Kontakt menighetens administrator.',
  admin_exists: 'Menigheten har allerede en administrator. Kontakt den som inviterte deg.',
  staff_use_request: 'Som Developer eller Moderator får du Admin-tilgang i en menighet bare ved å be om midlertidig Admin-tilgang. Invitasjonen gir ingen Admin-rolle.',
  already_member_elsewhere: 'Du er allerede medlem av en annen menighet. En bruker kan bare være medlem av én menighet om gangen. Kontakt den som inviterte deg.',
  member_limit: 'Menigheten har nådd grensen for antall brukere. Kontakt den som inviterte deg.',
  church_inactive: 'Menigheten er ikke aktiv. Kontakt den som inviterte deg.',
  inviter_lost_access: 'Den som inviterte deg, har ikke lenger tilgang til å invitere. Be om en ny invitasjon.',
  /* Tilbakestillingslenker (alle gir siden «Lenken virker ikke lenger» med skjema for ny lenke). */
  pkce_code_verifier_not_found: 'Lenken må åpnes i samme nettleser som du ba om den fra. Be om en ny lenke nedenfor, og åpne den på denne enheten.',
  bad_code_verifier: 'Lenken må åpnes i samme nettleser som du ba om den fra. Be om en ny lenke nedenfor, og åpne den på denne enheten.',
  flow_state_expired: 'Lenken er utløpt eller allerede brukt. Be om en ny.',
  access_denied: 'Lenken er utløpt eller allerede brukt. Be om en ny.',
  session_not_found: 'Lenken er utløpt eller allerede brukt. Be om en ny.',
  session_expired: 'Lenken er utløpt eller allerede brukt. Be om en ny.',
  reauthentication_needed: 'Av sikkerhetshensyn må du be om en ny lenke.',
  insufficient_aal: 'Bekreft med koden fra autentiseringsappen før du velger nytt passord.',
  network: 'Fikk ikke kontakt med serveren. Sjekk nettforbindelsen og prøv igjen.',
};
/* Feil som betyr at lenken ikke kan brukes (ny lenke må bestilles). */
const LINK_ERRORS = new Set(['pkce_code_verifier_not_found', 'bad_code_verifier', 'flow_state_not_found', 'flow_state_expired', 'otp_expired', 'lenke_ugyldig',
  'access_denied', 'session_not_found', 'session_expired', 'reauthentication_needed']);
/* Feilkode fra Supabase i lenken (?error_code=… eller #error_code=…), uten at lenken brukes. */
const linkErrorOf = href => {
  const u = new URL(href), q = u.searchParams, h = new URLSearchParams(u.hash.replace(/^#/, ''));
  if (!q.get('error_description') && !h.get('error_description') && !q.get('error') && !h.get('error')) return null;
  return q.get('error_code') || h.get('error_code') || 'lenke_ugyldig';
};
const INVITE_KEY = 'ch.invite';
const readInvite = () => { try { return sessionStorage.getItem(INVITE_KEY); } catch (e) { return null; } };
const dropInvite = () => { try { sessionStorage.removeItem(INVITE_KEY); } catch (e) {} };
const cleanUrl = q => history.replaceState(null, '', location.pathname + (q.get('next') ? '?next=' + encodeURIComponent(q.get('next')) : ''));
const msg = e => T(ERR[e] || 'Noe gikk galt. Prøv igjen.');
/* Menighetsbrukeren (felleskonto) huskes i kontovelgeren som «menighet:<brukernavn>» (aldri passord). */
const PARISH = 'menighet:';
const isParishEntry = a => !!a && String(a.email || '').startsWith(PARISH);
/* Passordkravene, oppdatert mens brukeren skriver. */
const Checks = ({ pw, pw2 }) => <ul className="lp-checks" aria-live="polite" data-pw-checks>
  {passwordChecks(pw, pw2).map(c => <li key={c.key} data-ok={c.ok || undefined}>{c.ok ? '✓' : '•'} {T(c.text)}</li>)}</ul>;

export default function LoginPage() {
  const q = new URLSearchParams(location.search);
  /* Invitasjonstokenet flyttes fra adressen til denne fanen (sessionStorage) og slettes når det er brukt. */
  if (/^[A-Za-z0-9_-]{43}$/.test(q.get('invite') || '')) { try { sessionStorage.setItem(INVITE_KEY, q.get('invite')); } catch (e) {} }
  const next = safeNext(q.get('next'));
  const sent = React.useRef(!!(q.get('next') || q.get('reason')));
  const [mode, setMode] = React.useState('loading');
  const [err, setErr] = React.useState(null);
  const [info, setInfo] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [pw, setPw] = React.useState('');
  const [pw2, setPw2] = React.useState('');
  const [code, setCode] = React.useState('');
  const [mfa, setMfa] = React.useState(null);
  const [enroll, setEnroll] = React.useState(null);
  const [needsMfa, setNeedsMfa] = React.useState(true);      // rollen krever totrinn (ellers: nullstilt av en administrator)
  const [mustEnroll, setMustEnroll] = React.useState(false); // nullstilt Developer/Moderator: ny app før noe annet (bytte av passord først ville sperret rollen)
  const [recovered, setRecovered] = React.useState(false);   // en reservekode er brukt: ny app må settes opp nå
  const [me, setMe] = React.useState(null);   // innlogget bruker som besøker hovedsiden
  const [recovery, setRecovery] = React.useState(false);   // nytt passord via «Glemt passord» (ikke invitasjon)
  const [linkKind, setLinkKind] = React.useState(null);
  /* Kontovelger: lagrede kontoer på denne enheten (bare e-post og navn – aldri passord eller innlogging). */
  const [accounts, setAccounts] = React.useState(() => savedAccounts());
  const [sel, setSel] = React.useState(null);
  const [remember, setRemember] = React.useState(false);
  /* Personlig bruker eller Menighetsbruker (sist brukte konto på enheten avgjør valget). */
  const [kind, setKind] = React.useState(() => (isParishEntry(savedAccounts()[0]) ? 'parish' : 'personal'));
  const [username, setUsername] = React.useState(() => { const a = savedAccounts()[0]; return isParishEntry(a) ? a.email.slice(PARISH.length) : ''; });
  const rememberRef = React.useRef(false);     // 'recovery' | 'invite' | 'magiclink' – hvilken lenke som er åpnet
  /* Tilbakestillingslenken holdes bare i minnet til brukeren trykker «Fortsett» (adressen renskes med en gang). Da kan
     ikke e-postskannere som åpner siden, bruke opp lenken, og den havner aldri i historikk, logg eller lagring. */
  const linkRef = React.useRef(null);

  /* Sikring mot rundgang (innlogging → side → sperre → innlogging) hvis nettleseren ikke tar vare på cookien. */
  const go = () => {
    try {
      const v = JSON.parse(sessionStorage.getItem('ch.loop') || '{"n":0,"t":0}'), n = Date.now() - v.t < 15000 ? v.n + 1 : 1;
      sessionStorage.setItem('ch.loop', JSON.stringify({ n, t: Date.now() }));
      if (n > 3) { setErr('Innloggingen ble ikke husket. Sjekk at nettleseren tillater informasjonskapsler for denne siden, og prøv igjen.'); setMode('login'); return; }
    } catch (e) {}
    location.replace(next);
  };

  /* Etter innlogging/nytt passord: MFA-trinn, kobling og eventuelt oppsett av autentiseringsapp for stab. */
  /* Godtar en ventende invitasjon etter innlogging. true = ok/ingen, 'wrong' = annen e-post, false = annen feil (vist). */
  const acceptPending = async () => {
    const t = readInvite(); if (!t) return true;
    try { await acceptInvitation(t); dropInvite(); setInfo(T('Invitasjonen er godtatt.')); return true; }
    catch (e) { dropInvite(); setErr(msg(e.code)); return e.code === 'wrong_email' ? 'wrong' : false; }
  };

  const showSignedIn = async () => {
    const st = await auth.mfaStatus().catch(() => null);
    if (st && st.next === 'aal2' && st.current !== 'aal2' && st.factors.length) return false;   // koden mangler: vanlig vei
    const m = await whoami().catch(() => null); if (!m) return false;
    setMe(m); setMode('signedin'); return true;
  };

  const proceed = React.useCallback(async () => {
    if (await acceptPending() === 'wrong') { setMode('inviteerr'); return; }
    const st = await auth.mfaStatus().catch(() => null);
    if (st && st.next === 'aal2' && st.current !== 'aal2' && st.factors.length) { setMfa(st); setMode('mfa'); return; }
    let me = null; try { me = await whoami(); } catch (e) { setErr('Kunne ikke kontakte ConnectHub. Prøv igjen.'); setMode('login'); return; }
    if (!me) {
      /* Menighetsbrukeren uten tilgang (passordet må byttes, eller sperret): appen viser den obligatoriske popupen eller beskjeden. */
      const p = await parishSelf().catch(() => null);
      if (p) { rememberAccount({ email: PARISH + p.username, name: p.church_name }); go(); return; }
      setMode('notlinked'); return;
    }
    if (me.parish) { const c = (me.churches || []).find(x => x.id === me.parish.church_id); rememberAccount({ email: PARISH + me.parish.username, name: (c && c.name) || me.parish.username }); }
    writeMe(await auth.session().catch(() => null), me);   /* første side etter innlogging vises straks */
    if (rememberRef.current) { rememberAccount({ email: me.email, name: me.full_name }); rememberRef.current = false; }
    const reset = me.parish ? 'ok' : await mfaRecoveryState().catch(() => null);
    /* Developer og Moderator må logge inn med passordet etter en nullstilling (en lenke fra e-post er ikke nok). */
    if (reset === 'password') { await auth.signOut({ here: true }); setErr('Logg inn med passordet ditt for å sette opp autentiseringsappen på nytt.'); setMode('login'); return; }
    if (reset === 'blocked') { setMode('resetagain'); return; }
    if (st && !st.factors.length && (isStaff(me) || reset === 'enroll')) { setNeedsMfa(isStaff(me)); setMustEnroll(isStaff(me) && reset === 'enroll'); setMode('enroll'); return; }
    /* Developer har ingen over seg som kan nullstille, så reservekoder må finnes. Spør til de er laget. */
    if (isDeveloper(me) && st && st.current === 'aal2' && await recoveryCodesLeft().catch(() => null) === 0) { setMode('codes'); return; }
    go();
  }, []);

  React.useEffect(() => { (async () => {
    if (!auth.available()) { setErr('ConnectHub er ikke konfigurert for dette bygget.'); setMode('login'); return; }
    const hasLink = q.get('code') || q.get('token_hash') || /access_token=|error_description=/.test(location.hash) || q.get('error_description');
    if (hasLink) {
      const href = location.href, isRecovery = q.get('flow') === 'recovery' || q.get('type') === 'recovery';
      /* Lenker fra ConnectHubs egne e-poster (token_hash) brukes også først ved «Fortsett» (vern mot e-postskannere). */
      const kind = isRecovery ? 'recovery' : q.get('token_hash') ? (q.get('type') === 'invite' ? 'invite' : 'magiclink') : null;
      setLinkKind(isRecovery ? 'recovery' : q.get('invite') || readInvite() ? 'invite' : null);
      cleanUrl(q);
      const linkErr = linkErrorOf(href);
      if (linkErr) { setErr(msg(linkErr)); setMode('linkerr'); return; }
      if (kind) { linkRef.current = href; setLinkKind(kind); setMode('recovery-start'); return; }
      const r = await auth.completeFromUrl(href);
      if (!r.ok) { setErr(msg(r.error)); setMode(LINK_ERRORS.has(r.error) ? 'linkerr' : 'login'); return; }
      await auth.session();
      if (r.type === 'invite') { if (await acceptPending() !== true) { setMode('inviteerr'); return; } setMode('setpw'); return; }
      if (r.type === 'recovery') { setRecovery(true); await toPassword(); return; }
      await proceed(); return;
    }
    if (q.get('invite')) cleanUrl(q);
    const s = await auth.session().catch(() => undefined);
    if (s === null) clearCloudImages();   // ingen innlogget (men ikke ved nettfeil, og ikke når økten bare fornyes)
    /* Innlogget går rett inn i appen. Bare «Gå til forsiden» i appen (?forside) viser hovedsiden med at man er innlogget. */
    if (s && q.has('forside') && !q.get('reason') && !readInvite() && await showSignedIn()) return;
    if (s && q.get('reason') !== 'notlinked') { await proceed(); return; }
    if (!s && readInvite()) setInfo(T('Logg inn med e-postadressen invitasjonen ble sendt til, så godtas den.'));
    if (s && q.get('reason') === 'notlinked') { setMode('notlinked'); return; }
    setMode('login');
  })(); }, []);

  const run = fn => async e => { e && e.preventDefault(); if (busy) return; setBusy(true); setErr(null); setInfo(null); try { await fn(); } finally { setBusy(false); } };

  const onLogin = run(async () => {
    rememberRef.current = remember || !!sel;   // valgt fra lista: hold den oppdatert
    const r = await auth.signIn(email, pw); setPw('');
    if (!r.ok) { setErr(msg(r.error)); return; }
    await auth.session(); await proceed();
  });
  const onParish = run(async () => {
    const r = await auth.signInParish(username, pw); setPw('');
    if (!r.ok) { setErr(msg(r.error)); return; }
    await auth.session(); await proceed();
  });
  const onMfa = run(async () => {
    const r = await auth.mfaVerify(mfa.factors[0].id, code); setCode('');
    if (!r.ok) { setErr(msg(r.error === 'invalid_credentials' ? 'invalid_credentials_mfa' : r.error)); return; }
    await auth.session(); await proceed();
  });
  const startEnroll = run(async () => { const r = await auth.mfaEnroll(); if (!r.ok) { setErr(msg(r.error)); return; } setEnroll(r); });
  const onEnroll = run(async () => {
    const r = await auth.mfaVerify(enroll.factorId, code); setCode('');
    if (!r.ok) { setErr(msg(r.error === 'invalid_credentials' ? 'invalid_credentials_mfa' : r.error)); return; }
    await auth.session(); setEnroll(null);
    if (recovery) { setMode('setpw'); return; }   // nytt passord etter en reservekode
    setRecovered(false);
    await proceed();
  });
  const onRecoveryCode = run(async () => {
    const r = await auth.useRecoveryCode(code);
    if (!r.ok) { setErr(msg(r.error)); return; }
    setCode(''); setRecovered(true); setInfo(T('Koden er godkjent. Sett opp autentiseringsappen på nytt nå.')); setMode('enroll');
  });
  const onForgot = run(async () => { await auth.requestPasswordReset(email).catch(() => null); setMode('forgot-sent'); });
  /* Kontoer med totrinnsbekreftelse må bekrefte koden (aal2) før Supabase tillater nytt passord. */
  async function toPassword() {
    const st = await auth.mfaStatus().catch(() => null);
    if (st && st.factors.length && st.current !== 'aal2') { setMfa(st); setMode('recovery-mfa'); return; }
    setMode('setpw');
  }
  /* «Fortsett» på tilbakestillingslenken: først nå brukes lenken. Nettverksfeil lar lenken ligge, så man kan prøve igjen. */
  const onContinue = run(async () => {
    if (!linkRef.current) { setErr(msg('lenke_ugyldig')); setMode('linkerr'); return; }
    const r = await auth.completeFromUrl(linkRef.current);
    if (!r.ok) {
      setErr(msg(r.error));
      if (r.error === 'network') return;
      linkRef.current = null; setMode('linkerr'); return;
    }
    linkRef.current = null;
    const s = await auth.session().catch(() => null); if (s && s.email) setEmail(s.email);
    /* Invitasjon (ny konto): godta invitasjonen og velg passord. Eksisterende konto (magiclink): godta og gå videre. */
    if (r.type === 'invite') { if (await acceptPending() !== true) { setMode('inviteerr'); return; } setMode('setpw'); return; }
    if (r.type === 'magiclink' || r.type === 'email') { await proceed(); return; }
    setRecovery(true); await toPassword();
  });
  const onRecoveryMfa = run(async () => {
    const r = await auth.mfaVerify(mfa.factors[0].id, code); setCode('');
    if (!r.ok) { setErr(msg(r.error === 'invalid_credentials' ? 'invalid_credentials_mfa' : r.error)); return; }
    await auth.session(); setMode('setpw');
  });
  const onSetPw = run(async () => {
    const p = passwordProblem(pw); if (p) { setErr(T(p)); return; }
    if (pw !== pw2) { setErr(T('Passordene er ikke like.')); return; }
    /* Etter en reservekode: nullstillingen må være fullført før passordet byttes, ellers sperres rollen. */
    if (recovery && recovered && await mfaRecoveryState().catch(() => null) !== 'ok') { setErr(msg('network')); return; }
    const r = await auth.setPassword(pw);
    if (!r.ok) {
      if (r.error === 'insufficient_aal') { await toPassword(); setErr(msg(r.error)); return; }
      if (LINK_ERRORS.has(r.error)) { setPw(''); setPw2(''); setErr(msg(r.error)); setMode('linkerr'); return; }
      setErr(msg(r.error)); return;
    }
    setPw(''); setPw2('');
    /* «Glemt passord»: alle økter logges ut (også denne), og brukeren logger inn på nytt med det nye passordet. */
    if (recovery) { await auth.signOut(); setRecovery(false); setRecovered(false); setMode('pw-done'); return; }
    setInfo(T('Passordet er lagret.')); await auth.session(); await proceed();
  });
  const cancelRecovery = run(async () => { linkRef.current = null; setRecovery(false); setRecovered(false); setPw(''); setPw2(''); await auth.signOut().catch(() => null); setMode('login'); });
  const onLogout = run(async () => { await auth.signOut(); setMode('login'); });
  /* Fra hovedsiden: bare denne nettleseren logges ut, ikke brukerens andre enheter. */
  const onLogoutHere = run(async () => { await auth.signOut({ here: true }); setMe(null); setAccounts(savedAccounts()); setMode('login'); });
  const pickAccount = a => { if (isParishEntry(a)) { setKind('parish'); setUsername(a.email.slice(PARISH.length)); } else setKind('personal'); setSel(a.email); setEmail(a.email); setPw(''); setErr(null); setTimeout(() => { const i = document.querySelector('input[autocomplete=current-password]'); if (i) i.focus(); }, 30); };
  const removeAccount = a => { if (!confirm(T('Fjerne kontoen fra denne enheten?') + '\n\n' + a.name + ' – ' + a.email + '\n' + T('Kontoen slettes ikke. Bare snarveien på denne enheten fjernes.'))) return;
    forgetAccount(a.email); setAccounts(savedAccounts()); if (sel === a.email) { setSel(null); setEmail(''); } };

  let body = null;
  if (mode === 'loading') body = <p className="lp-p">{T('Laster …')}</p>;
  if (mode === 'login') body = <form onSubmit={kind === 'parish' ? onParish : onLogin} className="lp-form">
    <h2 className="lp-h">{T('Logg inn')}</h2>
    {accounts.length > 0 && <div data-ch-accounts className="lp-accounts">
      <span className="lp-small">{T('Kontoer på denne enheten')}</span>
      <div role="radiogroup" aria-label={T('Velg konto')} className="lp-chips">
        {accounts.map(a => <span key={a.email} className="lp-chipwrap">
          <button type="button" role="radio" aria-checked={sel === a.email} title={a.email} data-ch-account-chip={a.email} className="lp-chip" onClick={() => pickAccount(a)}>
            <span aria-hidden="true" className="lp-initials">{a.initials}</span>
            <span className="lp-chipname">{a.name}</span>
            {isParishEntry(a) && <span data-ch-parish-badge className="lp-badge">{T('Menighetsbruker · Felleskonto')}</span>}</button>
          <button type="button" className="lp-chipx" aria-label={T('Fjern fra denne enheten') + ': ' + a.name} title={T('Fjern fra denne enheten')} onClick={() => removeAccount(a)}>×</button>
        </span>)}
      </div>
      {sel && <p className="lp-p" data-ch-selected>{T('Logger inn som')} <b>{(accounts.find(a => a.email === sel) || {}).name}</b> – {isParishEntry({ email: sel }) ? T('Menighetsbruker') + ' (' + sel.slice(PARISH.length) + ')' : sel}. <button type="button" className="lp-link" onClick={() => { setSel(null); setEmail(''); }}>{T('Bruk en annen konto')}</button></p>}
    </div>}
    <div role="radiogroup" aria-label={T('Logg inn')} data-ch-login-kind className="lp-kinds">
      {['personal', 'parish'].map(k => <button key={k} type="button" role="radio" aria-checked={kind === k} data-ch-kind={k} onClick={() => { setKind(k); setSel(null); setErr(null); }}>{T(k === 'personal' ? 'Personlig bruker' : 'Menighetsbruker')}</button>)}
    </div>
    {kind === 'parish' ? <>
      <p className="lp-p" data-ch-parish-lead>{T('Felleskonto for menighetens faste PC. Logg inn med brukernavnet og passordet fra menighetens administrator.')}</p>
      <Field label="Brukernavn" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={username} data-ch-parish-username onChange={e => { setUsername(e.target.value); setSel(null); }} />
      <PwField label="Passord" autoComplete="current-password" required value={pw} onChange={e => setPw(e.target.value)} />
      <button type="submit" className="lp-primary" disabled={busy}>{T(busy ? 'Logger inn …' : 'Logg inn som menighetsbruker')}</button>
      <p className="lp-small">{T('Glemt passordet? Kontakt menighetens administrator – bare administrator kan sette nytt passord.')}</p>
    </> : <>
    <Field label="E-post" type="email" autoComplete="username" required value={email} onChange={e => { const v = e.target.value; setEmail(v); if (sel && v.trim().toLowerCase() !== sel) setSel(null); }} />
    <PwField label="Passord" autoComplete="current-password" required value={pw} onChange={e => setPw(e.target.value)} />
    {!sel && <label className="lp-remember"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} data-ch-remember /> {T('Husk denne kontoen på denne enheten')}</label>}
    <button type="submit" className="lp-primary" disabled={busy}>{T(busy ? 'Logger inn …' : 'Logg inn')}</button>
    <button type="button" className="lp-link" onClick={() => { setErr(null); setMode('forgot'); }}>{T('Glemt passordet?')}</button>
    </>}
  </form>;
  if (mode === 'signedin') body = <div className="lp-form" data-ch-signedin>
    <h2 className="lp-h">{T('Du er innlogget')}</h2>
    <p className="lp-p"><b>{me.parish ? me.parish.username : me.full_name || me.email}</b>{(me.churches || []).length > 0 && <><br />{me.churches.map(c => c.name).join(', ')}</>}</p>
    <a className="lp-primary" href="/app/" data-ch-open-app>{T('Åpne Media Lab')}</a>
    <button type="button" className="lp-secondary" onClick={onLogoutHere} disabled={busy} data-ch-logout>{T('Logg ut')}</button>
    <p className="lp-small">{T('Har du Media Lab åpent i en annen fane, må du lagre der først.')}</p>
  </div>;
  if (mode === 'mfa') body = <form onSubmit={onMfa} className="lp-form">
    <h1 className="lp-h">{T('Totrinnsbekreftelse')}</h1>
    <p className="lp-p">{T('Skriv inn den 6-sifrede koden fra autentiseringsappen din.')}</p>
    <Field label="Kode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required value={code} onChange={e => setCode(e.target.value)} autoFocus />
    <button type="submit" className="lp-primary" disabled={busy}>{T('Bekreft')}</button>
    <p className="lp-small" data-mfa-lost>{T('Mistet autentiseringsappen? Be en administrator med høyere rolle enn deg om å nullstille totrinnsbekreftelsen.')}</p>
    <button type="button" className="lp-link" data-use-code onClick={() => { setErr(null); setCode(''); setMode('usecode'); }}>{T('Bruk en reservekode')}</button>
    <button type="button" className="lp-link" onClick={onLogout}>{T('Avbryt og logg ut')}</button>
  </form>;
  if (mode === 'enroll') body = <form onSubmit={onEnroll} className="lp-form">
    <h1 className="lp-h">{T('Sett opp totrinnsbekreftelse')}</h1>
    <p className="lp-p">{T(needsMfa ? 'Rollen din (Developer eller Moderator) krever totrinnsbekreftelse. Skann koden med en autentiseringsapp og skriv inn koden appen viser. Uten dette er de utvidede rettighetene dine ikke aktive.' : 'Totrinnsbekreftelsen din er nullstilt. Skann koden med en autentiseringsapp og skriv inn koden appen viser.')}</p>
    {!enroll ? <button type="button" className="lp-primary" onClick={startEnroll} disabled={busy}>{T('Vis QR-kode')}</button> : <>
      <img src={enroll.qr} alt={T('QR-kode for autentiseringsapp')} width="180" height="180" className="lp-qr" />
      <p className="lp-secret" data-no-i18n="1">{enroll.secret}</p>
      <Field label="Kode" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={e => setCode(e.target.value)} />
      <button type="submit" className="lp-primary" disabled={busy}>{T('Bekreft og fortsett')}</button>
    </>}
    {!recovered && !mustEnroll && <button type="button" className="lp-link" onClick={go}>{T('Hopp over for nå')}</button>}
    {mustEnroll && <button type="button" className="lp-link" onClick={onLogout}>{T('Avbryt og logg ut')}</button>}
  </form>;
  if (mode === 'usecode') body = <form onSubmit={onRecoveryCode} className="lp-form" data-recovery-code>
    <h1 className="lp-h">{T('Bruk en reservekode')}</h1>
    <p className="lp-p">{T('Skriv inn en av reservekodene du tok vare på. Bare Developer har slike koder. Etterpå setter du opp autentiseringsappen på nytt.')}</p>
    <Field label="Reservekode" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={24} required value={code} onChange={e => setCode(e.target.value)} autoFocus />
    <button type="submit" className="lp-primary" disabled={busy}>{T('Bekreft')}</button>
    <button type="button" className="lp-link" onClick={() => { setErr(null); setCode(''); setMode(recovery ? 'recovery-mfa' : mfa ? 'mfa' : 'resetagain'); }}>{T('Tilbake')}</button>
  </form>;
  if (mode === 'resetagain') body = <div className="lp-form" data-reset-again>
    <h1 className="lp-h">{T('Totrinnsbekreftelsen må nullstilles på nytt')}</h1>
    <p className="lp-p">{T('Passordet ble byttet før den nye autentiseringsappen var satt opp. Av sikkerhetshensyn er rollen din ikke aktiv. Be en administrator om å nullstille totrinnsbekreftelsen en gang til, eller bruk en reservekode hvis du er Developer.')}</p>
    <button type="button" className="lp-primary" onClick={() => { setErr(null); setCode(''); setMode('usecode'); }}>{T('Bruk en reservekode')}</button>
    <button type="button" className="lp-link" onClick={onLogout}>{T('Logg ut')}</button>
  </div>;
  if (mode === 'codes') body = <RecoveryCodes onDone={go} />;
  if (mode === 'forgot') body = <form onSubmit={onForgot} className="lp-form">
    <h2 className="lp-h">{T('Glemt passordet')}</h2>
    <p className="lp-p">{T('Skriv inn e-postadressen din. Har du en konto, får du en lenke for å sette nytt passord. Åpne lenken i denne nettleseren.')}</p>
    <Field label="E-post" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
    <button type="submit" className="lp-primary" disabled={busy}>{T('Send lenke')}</button>
    <button type="button" className="lp-link" onClick={() => setMode('login')}>{T('Tilbake til innlogging')}</button>
  </form>;
  if (mode === 'forgot-sent') body = <>
    <h2 className="lp-h">{T('Sjekk e-posten din')}</h2>
    <p className="lp-p">{T('Hvis adressen har en konto, er det sendt en lenke for å sette nytt passord. Lenken kan bare brukes én gang og utløper etter kort tid.')}</p>
    <button type="button" className="lp-link" onClick={() => setMode('login')}>{T('Tilbake til innlogging')}</button>
  </>;
  if (mode === 'recovery-start') body = <form onSubmit={onContinue} className="lp-form" data-recovery-start>
    <h1 className="lp-h">{T(linkKind === 'invite' ? 'Velkommen til ConnectHub' : linkKind === 'magiclink' ? 'Logg inn' : 'Nytt passord')}</h1>
    <p className="lp-p">{T(linkKind === 'invite' ? 'Trykk «Fortsett» for å godta invitasjonen og velge passord. Lenken kan bare brukes én gang.'
      : linkKind === 'magiclink' ? 'Trykk «Fortsett» for å logge inn og godta invitasjonen. Lenken kan bare brukes én gang.'
      : 'Trykk «Fortsett» for å bekrefte lenken og velge et nytt passord. Lenken kan bare brukes én gang.')}</p>
    <button type="submit" className="lp-primary" disabled={busy}>{T(busy ? 'Kontrollerer lenken …' : 'Fortsett')}</button>
    <button type="button" className="lp-link" onClick={cancelRecovery}>{T('Tilbake til innlogging')}</button>
  </form>;
  if (mode === 'recovery-mfa') body = <form onSubmit={onRecoveryMfa} className="lp-form">
    <h1 className="lp-h">{T('Bekreft at det er deg')}</h1>
    <p className="lp-p">{T('Kontoen din har totrinnsbekreftelse. Skriv inn den 6-sifrede koden fra autentiseringsappen før du velger nytt passord.')}</p>
    <Field label="Kode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required value={code} onChange={e => setCode(e.target.value)} autoFocus />
    <button type="submit" className="lp-primary" disabled={busy}>{T('Bekreft')}</button>
    <p className="lp-small" data-mfa-lost>{T('Mistet autentiseringsappen? Be en administrator med høyere rolle enn deg om å nullstille totrinnsbekreftelsen.')}</p>
    <button type="button" className="lp-link" data-use-code onClick={() => { setErr(null); setCode(''); setMode('usecode'); }}>{T('Bruk en reservekode')}</button>
    <button type="button" className="lp-link" onClick={cancelRecovery}>{T('Avbryt')}</button>
  </form>;
  if (mode === 'setpw') body = <form onSubmit={onSetPw} className="lp-form" data-setpw>
    <h1 className="lp-h">{T(recovery ? 'Nytt passord' : 'Velg passord')}</h1>
    {recovery && email && <p className="lp-p">{T('Konto')}: <b>{email}</b></p>}
    <PwField label="Nytt passord" autoComplete="new-password" required value={pw} onChange={e => setPw(e.target.value)} autoFocus />
    <PwField label="Bekreft nytt passord" autoComplete="new-password" required value={pw2} onChange={e => setPw2(e.target.value)} />
    <Checks pw={pw} pw2={pw2} />
    <button type="submit" className="lp-primary" disabled={busy}>{T(busy ? 'Lagrer …' : recovery ? 'Lagre nytt passord' : 'Lagre passord')}</button>
    {recovery && <button type="button" className="lp-link" onClick={cancelRecovery}>{T('Avbryt')}</button>}
  </form>;
  if (mode === 'pw-done') body = <>
    <h1 className="lp-h">{T('Passordet er endret')}</h1>
    <p className="lp-p" data-pw-done>{T('Du er logget ut på alle enheter. Logg inn med det nye passordet.')}</p>
    <button type="button" className="lp-primary" onClick={() => { setErr(null); setInfo(null); setMode('login'); }}>{T('Til innlogging')}</button>
  </>;
  if (mode === 'linkerr') body = linkKind === 'invite' || linkKind === 'magiclink' ? <div className="lp-form" data-linkerr>
    <h1 className="lp-h">{T('Lenken virker ikke lenger')}</h1>
    <p className="lp-p">{T('Invitasjonslenken kan bare brukes én gang og utløper etter en tid. Be den som inviterte deg om å sende invitasjonen på nytt. Har du allerede valgt passord, kan du logge inn som vanlig.')}</p>
    <button type="button" className="lp-primary" onClick={() => { setErr(null); setLinkKind(null); setMode('login'); }}>{T('Til innlogging')}</button>
  </div> : <form onSubmit={onForgot} className="lp-form" data-linkerr>
    <h1 className="lp-h">{T('Lenken virker ikke lenger')}</h1>
    <p className="lp-p">{T('Be om en ny lenke for å velge nytt passord. Lenken kan bare brukes én gang og utløper etter kort tid.')}</p>
    <Field label="E-post" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
    <button type="submit" className="lp-primary" disabled={busy}>{T('Send ny lenke')}</button>
    <button type="button" className="lp-link" onClick={() => { setErr(null); setMode('login'); }}>{T('Tilbake til innlogging')}</button>
  </form>;
  if (mode === 'inviteerr') body = <>
    <h1 className="lp-h">{T('Invitasjonen kunne ikke godtas')}</h1>
    <button type="button" className="lp-primary" onClick={onLogout} disabled={busy}>{T('Logg ut')}</button>
    <button type="button" className="lp-link" onClick={run(async () => { setErr(null); await proceed(); })}>{T('Fortsett uten invitasjonen')}</button>
  </>;
  if (mode === 'notlinked') body = <>
    <h1 className="lp-h">{T('Kontoen er ikke aktiv')}</h1>
    <p className="lp-p">{T('Du er logget inn, men kontoen er ikke koblet til en aktiv ConnectHub-bruker, eller den er deaktivert. Kontakt administrator.')}</p>
    <button type="button" className="lp-primary" onClick={onLogout} disabled={busy}>{T('Logg ut')}</button>
  </>;

  /* Hovedsiden står rundt innloggingen. Lenker fra e-post, koder og nytt passord får bare panelet over bildet. */
  const focused = !['loading', 'login', 'signedin', 'forgot', 'forgot-sent'].includes(mode);
  /* Den som er sendt hit for å logge inn, har logget inn her før eller er innlogget, ser panelet med en gang. Nye besøkende ser siden først. */
  const open = (sent.current || accounts.length > 0 || !!err || !!info || ['signedin', 'forgot', 'forgot-sent'].includes(mode)) && mode !== 'loading';
  return <Landing focused={focused} open={open} signedIn={mode === 'signedin'}>
    <section className="lp-panel" id="logg-inn" aria-label={T(mode === 'signedin' ? 'Du er innlogget' : 'Logg inn')}>
      <LiquidGlass />
      {err && <p role="alert" className="lp-err">{T(err)}</p>}
      {info && <p role="status" className="lp-ok">{info}</p>}
      {body}
      {mode === 'login' && kind === 'personal' && <RequestPanel />}
    </section>
  </Landing>;
}
