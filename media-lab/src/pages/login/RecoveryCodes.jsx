/* Reservekoder etter innlogging (for Admin, Moderator og Developer uten ubrukte koder). Kodene vises bare her og lagres ikke i nettleseren. */
import React from 'react';
import { auth } from '../../services/auth.js';
import { T } from './fields.jsx';

export default function RecoveryCodes({ onDone, developer }) {
  const [codes, setCodes] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState(null);
  const create = async () => { setBusy(true); setNote(null); const r = await auth.createRecoveryCodes(); setBusy(false); if (r.ok) setCodes(r.codes); else setNote('Kunne ikke lage koder. Prøv igjen.'); };
  const copy = () => navigator.clipboard.writeText(codes.join('\n')).then(() => setNote('Kodene er kopiert.'), () => setNote('Kunne ikke kopiere. Merk kodene og kopier dem selv.'));
  return <div className="lp-form" data-recovery-codes>
    <h1 className="lp-h">{T('Reservekoder')}</h1>
    {!codes ? <>
      <p className="lp-p">{T(developer ? 'Er du den eneste med rollen Developer, er reservekodene den eneste veien inn hvis du mister autentiseringsappen. Lag dem nå, det tar under et minutt.' : 'Mister du autentiseringsappen, kommer du inn igjen med en reservekode. Lag dem nå, det tar under et minutt.')}</p>
      <button type="button" className="lp-primary" onClick={create} disabled={busy}>{T('Lag reservekoder')}</button>
      <button type="button" className="lp-link" onClick={onDone}>{T('Hopp over for nå')}</button>
    </> : <>
      <p className="lp-p">{T('Ta vare på kodene utenfor mobilen, for eksempel på papir eller i et passordprogram. De vises bare nå, og hver kode virker én gang.')}</p>
      <pre className="lp-codes" data-no-i18n="1">{codes.join('\n')}</pre>
      <button type="button" className="lp-secondary" onClick={copy}>{T('Kopier')}</button>
      <button type="button" className="lp-primary" onClick={onDone}>{T('Jeg har lagret kodene')}</button>
    </>}
    {note && <p className="lp-small" role="status">{T(note)}</p>}
  </div>;
}
