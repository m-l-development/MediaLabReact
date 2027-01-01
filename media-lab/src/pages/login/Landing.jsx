/* Hovedsiden rundt innloggingen (/login): hva Media Lab er, appen i bruk, verktøyene og forespørsel om pris.
   Skjermbildene og filmen er tatt opp fra den ekte appen (public/images/login/). Skriv bare det appen faktisk kan. */
import React from 'react';
import { LiquidGlass } from '../../../../web/src/shared/ui/LiquidGlass.tsx';
import { ToolGlyph } from '../../../../web/src/features/hub/ToolGlyph.tsx';
import { T } from './fields.jsx';
import RequestPanel from './RequestPanel.jsx';
import './landing.css';

const IMG = '/images/login/';
const TOOLS = [
  ['motion-design', 'Motion design', 'Klipp video med tekst, musikk, undertekster og overganger.'],
  ['photo-design', 'Photo design', 'Lag plakater og innlegg fra 200 ferdige maler, eller start med ditt eget bilde.'],
  ['loop-studio', 'Loop Studio', 'Skriv inn ukens program og få en video som går i loop på skjermen.'],
  ['thumbnail-studio', 'Thumbnail Studio', 'Lag forsidebilder til YouTube med samme oppsett hver gang.'],
  ['campaign-studio', 'Campaign Studio', 'Lag ett arrangement i alle formater, med samme dato og sted på alle sidene.'],
  ['isolate-subject', 'Isolate Subject', 'Fjern bakgrunnen fra et bilde av en person, en ting eller en logo.'],
  ['mockups', 'Mockups', 'Se designet på en mobil, en skjerm eller på trykk før dere bruker det.'],
];
/* Når hvert steg begynner i filmen (sekunder). */
const STEPS = [[0, 'Velg verktøy'], [3.2, 'Velg en mal'], [8.2, 'Skriv din egen tekst'], [13.9, 'Last ned'], [18.2, 'Se det på en skjerm']];
const FACTS = [
  ['Felles filer', 'Logoer, bakgrunner og faste bilder ligger i menighetens egen mappe, og kan hentes fram i verktøyene.'],
  ['Hver sin bruker', 'Alle som hjelper til, har sin egen innlogging. Menigheten bestemmer hvem som er med.'],
  ['På PC og mobil', 'Alt åpnes i nettleseren. Dere trenger ikke å installere noe.'],
];

function TopBar({ focused }) {
  const [, redraw] = React.useReducer(n => n + 1, 0);
  React.useEffect(() => {
    window.addEventListener('medialab-theme', redraw);
    return () => window.removeEventListener('medialab-theme', redraw);
  }, []);
  const lang = window.MLI18N ? window.MLI18N.lang : 'no', light = !!window.MLTheme && window.MLTheme.mode === 'light';
  return <header className="lp-top">
    <span className="lp-logo" aria-hidden="true" />
    <span className="lp-brand">Media Lab</span>
    {!focused && <nav className="lp-nav" aria-label={T('Innhold')}>
      <a href="#slik">{T('Slik virker det')}</a><a href="#verktoy">{T('Verktøy')}</a><a href="#pris">{T('Pris')}</a>
    </nav>}
    <div className="lp-lang" role="group" aria-label={T('Språk')} data-no-i18n="1">
      {[['no', 'NO', 'Norsk'], ['en', 'EN', 'English']].map(([k, t, n]) => <button key={k} type="button" aria-pressed={lang === k} title={n} onClick={() => window.MLI18N.set(k)}>{t}</button>)}
    </div>
    <button type="button" className="lp-theme" title={T(light ? 'Bytt til mørk modus' : 'Bytt til lys modus')} aria-label={T(light ? 'Bytt til mørk modus' : 'Bytt til lys modus')}
      onClick={() => window.MLTheme.set(light ? 'dark' : 'light')}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></svg>
    </button>
  </header>;
}

/* Filmen har ingen lyd. Den starter når den er synlig, men aldri av seg selv for dem som har slått av bevegelse. */
function Film() {
  const ref = React.useRef(null);
  const [at, setAt] = React.useState(0);
  React.useEffect(() => {
    const v = ref.current; if (!v || matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    let stopped = false;   // har brukeren satt den på pause selv, får den stå
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { if (!stopped) v.play().catch(() => {}); }
      else if (!v.paused) { v.dataset.auto = '1'; v.pause(); }
    }, { threshold: 0.5 });
    const onPause = () => { if (v.dataset.auto) delete v.dataset.auto; else if (!v.ended && !v.seeking) stopped = true; };
    const onPlay = () => { stopped = false; };
    v.addEventListener('pause', onPause); v.addEventListener('play', onPlay); io.observe(v);
    return () => { io.disconnect(); v.removeEventListener('pause', onPause); v.removeEventListener('play', onPlay); };
  }, []);
  const step = STEPS.reduce((n, [t], i) => (at >= t - 0.05 ? i : n), 0);
  return <section className="lp-section" id="slik">
    <h2>{T('Fra mal til ferdig bilde')}</h2>
    <p className="lp-lead">{T('Se hvordan et innlegg blir til i Photo design. Opptaket er fra selve appen.')}</p>
    <video ref={ref} className="lp-shot" poster={IMG + 'fra-mal-til-ferdig.webp'} width="1440" height="900" muted playsInline controls preload="none"
      aria-label={T('Opptak fra appen: fra mal til ferdig bilde')} onTimeUpdate={e => setAt(e.currentTarget.currentTime)}>
      <source src={IMG + 'fra-mal-til-ferdig.mp4'} type="video/mp4" />
    </video>
    <ol className="lp-steps">
      {STEPS.map(([t, name], i) => <li key={t}><button type="button" aria-current={i === step ? 'step' : undefined}
        onClick={() => { const v = ref.current; setAt(t); v.currentTime = t; v.play().catch(() => {}); }}>{T(name)}</button></li>)}
    </ol>
  </section>;
}

function Tools() {
  const [cur, setCur] = React.useState(0);
  const tabs = React.useRef([]);
  const [id, name, text] = TOOLS[cur];
  const onKey = e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); const n = (cur + d + TOOLS.length) % TOOLS.length; setCur(n); tabs.current[n].focus();
  };
  return <section className="lp-section" id="verktoy">
    <h2>{T('Sju verktøy, én innlogging')}</h2>
    <div className="lp-tabs" role="tablist" aria-label={T('Verktøy')} onKeyDown={onKey}>
      {TOOLS.map(([k, n], i) => <button key={k} type="button" role="tab" id={'tab-' + k} aria-selected={i === cur} aria-controls="lp-tool" tabIndex={i === cur ? 0 : -1}
        ref={el => { tabs.current[i] = el; }} onClick={() => setCur(i)}><ToolGlyph id={k} /><span>{n}</span></button>)}
    </div>
    <div id="lp-tool" role="tabpanel" aria-labelledby={'tab-' + id}>
      <p className="lp-lead">{T(text)}</p>
      <img key={id} className="lp-shot" src={IMG + id + '.webp'} alt={T('Skjermbilde av') + ' ' + name} width="1680" height="1050" loading="lazy" />
    </div>
  </section>;
}

export default function Landing({ focused, children }) {
  const [, redraw] = React.useReducer(n => n + 1, 0);
  React.useEffect(() => {
    window.addEventListener('medialab-lang', redraw);
    return () => window.removeEventListener('medialab-lang', redraw);
  }, []);
  return <div className="lp" data-ml-theme="1" data-focused={focused || undefined}>
    <main>
      <div className="lp-hero">
        <div className="lp-photo" aria-hidden="true" />
        <TopBar focused={focused} />
        {!focused && <div className="lp-intro">
          <h1>{T('Alt menigheten viser fram, laget på ett sted')}</h1>
          <p>{T('Video, plakater, ukeprogram og forsidebilder. Media Lab er sju verktøy i nettleseren, laget for menigheter.')}</p>
        </div>}
        {children}
      </div>
      {!focused && <>
        <Film />
        <Tools />
        <section className="lp-section">
          <h2>{T('Laget for at flere kan hjelpe til')}</h2>
          <dl className="lp-facts">{FACTS.map(([h, t]) => <div key={h}><dt>{T(h)}</dt><dd>{T(t)}</dd></div>)}</dl>
        </section>
        <section className="lp-section lp-price" id="pris">
          <div><h2>{T('Hva koster det?')}</h2><p className="lp-lead">{T('Send en kort forespørsel, så får dere svar på e-post.')}</p></div>
          <RequestPanel topic="price" />
        </section>
      </>}
    </main>
    <footer className="lp-footer">Design by Kristen Utvikling</footer>
  </div>;
}
