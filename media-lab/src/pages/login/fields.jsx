/* Felles for innloggingen og skjemaene på hovedsiden: oversettelse og skjemafelt. */
import React from 'react';

export const T = s => (window.MLI18N && window.MLI18N.t ? window.MLI18N.t(s) : s);

export function Field({ label, ...p }) { return <label className="lp-label"><span>{T(label)}</span><input className="lp-input" {...p} /></label>; }

const Eye = ({ off }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />{off && <path d="M4 4l16 16" />}</svg>;
/* Passordfelt med egen knapp inne i feltet for å vise/skjule passordet (skjult som standard). */
export function PwField({ label, ...p }) {
  const [show, setShow] = React.useState(false);
  return <label className="lp-label"><span>{T(label)}</span>
    <span className="lp-pw">
      <input className="lp-input" {...p} type={show ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" autoCorrect="off" />
      <button type="button" className="lp-eye" data-pw-toggle aria-pressed={show} aria-label={T(show ? 'Skjul passord' : 'Vis passord')} title={T(show ? 'Skjul passord' : 'Vis passord')}
        onClick={() => setShow(v => !v)}><Eye off={show} /></button>
    </span></label>;
}
