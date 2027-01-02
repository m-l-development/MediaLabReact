/* Hovedsiden rundt innloggingen (/login): hva Media Lab er, appen i bruk, verktøyene og forespørsel om pris.
   Skjermbildene, filmen og eksemplene er laget i den ekte appen (public/images/login/). Skriv bare det appen faktisk kan. */
import React from 'react';
import { ToolGlyph } from '../../../../web/src/features/hub/ToolGlyph.tsx';
import { T } from './fields.jsx';
import RequestPanel from './RequestPanel.jsx';
import './landing.css';

const IMG = '/images/login/';
const TOOLS = [
  ['motion-design', 'Motion Design', 'Rediger video med tekst, musikk, undertekster og overganger.'],
  ['photo-design', 'Photo Design', 'Lag plakater og innlegg med ferdige maler og egne bilder.'],
  ['loop-studio', 'Loop Studio', 'Lag ukens program som en video i loop.'],
  ['thumbnail-studio', 'Thumbnail Studio', 'Lag forsidebilder til YouTube med faste oppsett.'],
  ['campaign-studio', 'Campaign Studio', 'Lag materiell til et arrangement i flere formater, med felles dato og sted.'],
  ['isolate-subject', 'Isolate Subject', 'Fjern bakgrunnen fra bilder av personer, gjenstander og logoer.'],
  ['mockups', 'Mockups', 'Forhåndsvis designet på mobil, skjerm og trykksaker.'],
];
/* Når hvert steg begynner i filmen (sekunder). */
const STEPS = [[0, 'Velg verktøy'], [3.1, 'Velg mal'], [9.4, 'Tilpass teksten'], [14, 'Last ned']];
/* Ferdige ting laget med malene i appen. */
const MADE = [
  ['Innlegg og plakater', 'Til sosiale medier, skjerm og trykk.', ['eks-kirke', 'eks-stille']],
  ['Ukeprogram', 'Video i loop til skjermene i kirken.', ['eks-program']],
  ['Forsidebilder', 'Til YouTube, med fast oppsett.', ['eks-aapen']],
];
const FAQ = [
  ['Må vi installere noe?', 'Nei. Media Lab brukes i nettleseren, på PC og mobil.'],
  ['Kreves det erfaring med design?', 'Nei. Dere kan begynne med en ferdig mal og tilpasse tekst og bilde.'],
  ['Kan flere i menigheten bruke Media Lab?', 'Ja. Hver bruker har sin egen innlogging. Logoer, bakgrunner og faste bilder ligger i felles mapper.'],
  ['Kan andre menigheter se filene våre?', 'Nei. Ved samarbeid med en annen menighet velger dere selv hvilke bilder som deles.'],
  ['Hvordan får vi tilgang?', 'Velg «Logg inn» og deretter «Be om brukerkonto». Dere får svar på e-post.'],
];
/* «|» er linjeskift i de store overskriftene. */
const lines = s => T(s).split('|').map((l, i) => <React.Fragment key={i}>{i > 0 && <> <br /></>}{l}</React.Fragment>);

/* Siden er lys til brukeren selv har valgt lys eller mørk i Media Lab. */
const look = () => { let v = null; try { v = localStorage.getItem('medialab.theme'); } catch (e) {} return v === 'dark' ? 'dark' : 'light'; };
function useLook() {
  const [l, set] = React.useState(look);
  React.useEffect(() => {
    const on = () => set(look());
    window.addEventListener('medialab-theme', on);
    return () => window.removeEventListener('medialab-theme', on);
  }, []);
  return l;
}

function TopBar({ focused, light, signedIn, onLogin }) {
  const [solid, setSolid] = React.useState(false);
  React.useEffect(() => {
    const on = () => setSolid(window.scrollY > 24);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const lang = window.MLI18N ? window.MLI18N.lang : 'no';
  return <header className="lp-top" data-solid={(solid && !focused) || undefined}>
    <a className="lp-home" href="#topp" aria-label="Media Lab"><span className="lp-logo" aria-hidden="true" /><span className="lp-brand">Media Lab</span></a>
    {!focused && <nav className="lp-nav" aria-label={T('Innhold')}>
      <a href="#slik">{T('Slik fungerer det')}</a><a href="#verktoy">{T('Verktøy')}</a><a href="#pris">{T('Pris')}</a>
    </nav>}
    <div className="lp-right">
      <div className="lp-lang" role="group" aria-label={T('Språk')} data-no-i18n="1">
        {[['no', 'NO', 'Norsk'], ['en', 'EN', 'English']].map(([k, t, n]) => <button key={k} type="button" aria-pressed={lang === k} title={n} onClick={() => window.MLI18N.set(k)}>{t}</button>)}
      </div>
      <button type="button" className="lp-theme" title={T(light ? 'Bytt til mørk modus' : 'Bytt til lys modus')} aria-label={T(light ? 'Bytt til mørk modus' : 'Bytt til lys modus')}
        onClick={() => window.MLTheme.set(light ? 'dark' : 'light')}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></svg>
      </button>
      {!focused && (signedIn ? <a className="lp-pill" href="/app/">{T('Åpne Media Lab')}</a>
        : <button type="button" className="lp-pill" onClick={onLogin} data-lp-login="top">{T('Logg inn')}</button>)}
    </div>
  </header>;
}

/* En film uten lyd som spiller av seg selv og går i ring når den er synlig. Trykker brukeren på pause, blir den stående til brukeren
   starter den igjen. «wait»: ikke av seg selv (redusert bevegelse). Stopper nettleseren den, vises «Spill av». */
function useAutoplay(ref, wait, ready = true) {
  const [stopped, stop] = React.useState(wait), [playing, setPlaying] = React.useState(false);
  React.useEffect(() => {
    const v = ref.current; if (!v) return;
    const on = () => setPlaying(true), off = () => setPlaying(false);
    v.addEventListener('playing', on); v.addEventListener('pause', off);
    return () => { v.removeEventListener('playing', on); v.removeEventListener('pause', off); };
  }, [ready]);
  /* Ett forsøk på å starte holder ikke i Safari: et play() mens filmen lastes eller siden ruller, kan bli avbrutt uten beskjed. Så lenge
     den vises og brukeren ikke har stoppet den, prøves det igjen, også ved neste trykk på siden hvis nettleseren krever det. */
  React.useEffect(() => {
    const v = ref.current; if (!v) return;
    if (stopped) { v.pause(); return; }
    v.defaultMuted = true; v.muted = true;
    let shown = false;
    const go = () => { if (shown && v.paused && !document.hidden) v.play().catch(() => {}); };
    const near = new IntersectionObserver(all => { if (all.some(e => e.isIntersecting) && v.preload !== 'auto') v.preload = 'auto'; }, { rootMargin: '800px 0px' });
    const io = new IntersectionObserver(all => { shown = all[all.length - 1].intersectionRatio >= 0.15; if (shown) go(); else v.pause(); }, { threshold: [0, 0.15, 0.3, 0.6] });
    const id = setInterval(go, 600);
    near.observe(v); io.observe(v);
    ['canplay', 'loadeddata'].forEach(k => v.addEventListener(k, go));
    ['pointerup', 'keyup'].forEach(k => document.addEventListener(k, go));
    return () => {
      clearInterval(id); near.disconnect(); io.disconnect();
      ['canplay', 'loadeddata'].forEach(k => v.removeEventListener(k, go));
      ['pointerup', 'keyup'].forEach(k => document.removeEventListener(k, go));
    };
  }, [ready, stopped]);
  /* Står den stille uten at brukeren ba om det (nettleseren sa nei), skal ett trykk starte den. */
  const start = () => { stop(false); ref.current.play().catch(() => {}); };
  const toggle = () => { if (ref.current.paused) start(); else stop(true); };
  return { playing, toggle, start };
}
function PlayButton({ playing, toggle }) {
  const label = T(playing ? 'Pause' : 'Spill av');
  return <button type="button" className="lp-pause" aria-label={label} title={label} onClick={toggle}>
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">{playing ? <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" /> : <path d="M4 2.2v11.6L13.5 8z" />}</svg>
  </button>;
}
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function Film() {
  const ref = React.useRef(null);
  const [at, setAt] = React.useState(0);
  const play = useAutoplay(ref, still());
  const step = STEPS.reduce((n, [t], i) => (at >= t - 0.05 ? i : n), 0);
  return <section className="lp-section" id="slik">
    <h2 className="lp-big">{lines('Fra mal|til ferdig bilde')}</h2>
    <div className="lp-stage">
      <ol className="lp-steps">
        {STEPS.map(([t, name], i) => <li key={t}><button type="button" aria-current={i === step ? 'step' : undefined}
          onClick={() => { setAt(t); ref.current.currentTime = t; play.start(); }}>{T(name)}</button></li>)}
      </ol>
      <div className="lp-film">
        <video ref={ref} poster={IMG + 'fra-mal-til-ferdig.webp'} width="1440" height="900" muted loop playsInline preload="metadata"
          aria-label={T('Video: fra mal til ferdig bilde')} onTimeUpdate={e => setAt(e.currentTarget.currentTime)}>
          <source src={IMG + 'fra-mal-til-ferdig.mp4'} type="video/mp4" />
        </video>
        <PlayButton playing={play.playing} toggle={play.toggle} />
      </div>
    </div>
  </section>;
}

/* Appvinduet øverst: stillbildet vises med en gang, og opptaket legger seg oppå når siden er lastet og filmen kan spilles. Første bilde i
   opptaket er stillbildet, og slutten går rett over i starten. Hentes ikke for dem som har slått av bevegelse eller sparer data. */
function Window() {
  const ref = React.useRef(null);
  const [src, setSrc] = React.useState(null), [on, setOn] = React.useState(false);
  const play = useAutoplay(ref, false, src);
  React.useEffect(() => {
    const net = navigator.connection;
    if (!('IntersectionObserver' in window) || (net && net.saveData) || still()) return;
    const get = () => setSrc(IMG + (matchMedia('(max-width: 900px)').matches ? 'motion-design-mobil.mp4' : 'motion-design.mp4'));
    if (document.readyState === 'complete') { get(); return; }
    window.addEventListener('load', get);
    return () => window.removeEventListener('load', get);
  }, []);
  return <div className="lp-window">
    <img src={IMG + 'motion-design.webp'} alt={T('Skjermbilde av') + ' Motion Design'} width="1680" height="1050" />
    {src && <video ref={ref} src={src} data-on={on || undefined} muted loop playsInline preload="auto" aria-hidden="true" tabIndex={-1} onPlaying={() => setOn(true)} />}
    {on && <PlayButton playing={play.playing} toggle={play.toggle} />}
  </div>;
}

/* Listen går videre av seg selv mens den vises. Velger brukeren et verktøy, blir det stående til det har vært stille i ti sekunder.
   Går ikke av seg selv for dem som har slått av bevegelse. */
const TURN = 3000, REST = 10000;
function Tools() {
  const [cur, setCur] = React.useState(1);   // Motion Design står allerede øverst på siden
  const [picked, setPicked] = React.useState(0), [seen, setSeen] = React.useState(false);   // picked: teller opp for hvert valg, så ventetiden starter på nytt
  const box = React.useRef(null);
  React.useEffect(() => {
    if (!('IntersectionObserver' in window) || still()) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.3 });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);
  React.useEffect(() => {
    if (!seen) return;
    const id = setTimeout(() => { setPicked(0); setCur((cur + 1) % TOOLS.length); }, picked ? REST : TURN);
    return () => clearTimeout(id);
  }, [cur, picked, seen]);
  const pick = n => { setCur(n); setPicked(x => x + 1); };
  const tabs = React.useRef([]);
  const [id] = TOOLS[cur];
  const onKey = e => {
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); const n = (cur + d + TOOLS.length) % TOOLS.length; pick(n); tabs.current[n].focus();
  };
  return <section className="lp-section lp-tools" id="verktoy" ref={box}>
    <div className="lp-toollist">
      <h2>{T('Sju verktøy, én innlogging')}</h2>
      <div role="tablist" aria-orientation="vertical" aria-label={T('Verktøy')} onKeyDown={onKey}>
        {TOOLS.map(([k, n], i) => <button key={k} type="button" role="tab" id={'tab-' + k} aria-selected={i === cur} aria-controls="lp-tool" tabIndex={i === cur ? 0 : -1}
          ref={el => { tabs.current[i] = el; }} onClick={() => pick(i)}>{n}</button>)}
      </div>
      {/* alle tekstene og bildene ligger på samme plass: siden står stille, og det nye toner fram oppå det gamle */}
      <div className="lp-tooltexts">{TOOLS.map(([k, , t], i) => <div key={k} className="lp-tooltext" data-on={i === cur || undefined} aria-hidden={i !== cur}><ToolGlyph id={k} /><p>{T(t)}</p></div>)}</div>
    </div>
    <div id="lp-tool" role="tabpanel" aria-labelledby={'tab-' + id} className="lp-toolshot">
      {TOOLS.map(([k, n], i) => <img key={k} data-on={i === cur || undefined} aria-hidden={i !== cur} src={IMG + k + '.webp'} alt={T('Skjermbilde av') + ' ' + n} width="1680" height="1050" loading="lazy" />)}
    </div>
  </section>;
}

/* Bevegelsen på siden: bildene øverst, ved verktøyene og nederst følger rullingen i hver sin fart, og delene kommer rolig fram når
   man når dem. Bare det som ligger under skjermen, skjules først, så alt vises også uten dette. Av for dem som har slått av bevegelse. */
const SHOWN = '.lp-section .lp-big, .lp-lead, .lp-made > li, .lp-steps, .lp-film, .lp-toollist, .lp-toolshot, .lp-request-price, .lp-faq details, .lp-end > *';
function useMotion(ref, focused) {
  React.useEffect(() => {
    const el = ref.current;
    if (!el || focused || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const room = el.querySelector('.lp-hero'), tools = el.querySelector('.lp-tools'), foot = el.querySelector('.lp-footer');
    let id = 0;
    const draw = () => {
      id = 0;
      const h = window.innerHeight, y = Math.max(0, Math.min(window.scrollY, 1200));
      const t = tools.getBoundingClientRect(), left = Math.max(0, Math.min(1, (foot.getBoundingClientRect().bottom - h) / h));
      room.style.setProperty('--rise', (-y * 0.07).toFixed(1) + 'px');
      room.style.setProperty('--sink', (y * 0.14).toFixed(1) + 'px');
      if (t.top < h && t.bottom > 0) tools.style.setProperty('--sink', ((h / 2 - t.top - t.height / 2) * 0.07).toFixed(1) + 'px');
      foot.style.setProperty('--sink', (left * 110).toFixed(1) + 'px');
      foot.style.setProperty('--grow', (1 + left * 0.07).toFixed(4));
    };
    const on = () => { if (!id) id = requestAnimationFrame(draw); };
    const io = new IntersectionObserver(all => all.forEach(e => {
      if (e.isIntersecting || e.boundingClientRect.top < 0) { e.target.dataset.in = 'yes'; io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    const parts = [...el.querySelectorAll(SHOWN)].filter(x => x.getBoundingClientRect().top > window.innerHeight);
    parts.forEach(x => { x.dataset.in = 'wait'; io.observe(x); });
    draw();
    window.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on); window.removeEventListener('resize', on); cancelAnimationFrame(id); io.disconnect(); parts.forEach(x => { delete x.dataset.in; }); };
  }, [focused]);
}

/* focused: bare panelet (lenker fra e-post, koder, nytt passord). open: panelet er åpent når siden kommer fram. */
export default function Landing({ focused, open, signedIn, children }) {
  const [, redraw] = React.useReducer(n => n + 1, 0);
  const [asked, setAsked] = React.useState(false);
  const root = React.useRef(null), light = useLook() === 'light', show = focused || open || asked;
  useMotion(root, focused);
  React.useEffect(() => {
    window.addEventListener('medialab-lang', redraw);
    return () => window.removeEventListener('medialab-lang', redraw);
  }, []);
  const login = () => {
    setAsked(true);
    window.scrollTo({ top: 0 });
    setTimeout(() => { const i = document.querySelector('.lp-panel input:not([type=checkbox])'); if (i) i.focus({ preventScroll: true }); }, 60);
  };
  return <div className="lp" id="topp" ref={root} data-look={light ? 'light' : 'dark'} data-ml-theme="1" data-focused={focused || undefined}>
    <TopBar focused={focused} light={light} signedIn={signedIn} onLogin={login} />
    <main>
      <div className="lp-hero" data-login={show || undefined}>
        <div className="lp-room" aria-hidden="true" />
        {!focused && <div className="lp-intro">
          <h1>{lines('Alt klart|til søndag.')}</h1>
          <p>{T('Verktøy for video, plakater, ukeprogram og forsidebilder til menigheten.')}</p>
          {!show && <div className="lp-go">
            <button type="button" className="lp-primary" onClick={login} data-lp-login="hero">{T('Logg inn')}</button>
            <a className="lp-white" href="#slik">{T('Slik fungerer det')}</a>
          </div>}
        </div>}
        {show && children}
        {!focused && <>
          <Window />
        </>}
      </div>
      {!focused && <>
        <div className="lp-sky">
        <section className="lp-section">
          <h2 className="lp-big">{lines('Det menigheten|trenger hver uke')}</h2>
          <ul className="lp-made">{MADE.map(([h, t, pics]) => <li key={h}>
            <div className="lp-card" data-n={pics.length}>{pics.map(p => <img key={p} src={IMG + p + '.webp'} alt="" loading="lazy" />)}</div>
            <h3>{T(h)}</h3><p>{T(t)}</p>
          </li>)}</ul>
        </section>
        <Film />
        </div>
        <Tools />
        <section className="lp-section lp-price" id="pris">
          <h2 className="lp-big">{T('Pris')}</h2>
          <p className="lp-lead">{T('Send en forespørsel, så får dere svar på e-post.')}</p>
          <RequestPanel topic="price" />
        </section>
        <section className="lp-section lp-faq">
          <h2 className="lp-big">{T('Spørsmål og svar')}</h2>
          <div>{FAQ.map(([q, a]) => <details key={q}><summary>{T(q)}</summary><p>{T(a)}</p></details>)}</div>
        </section>
      </>}
    </main>
    {!focused && <footer className="lp-footer">
      <div className="lp-end">
        <p className="lp-big">{lines('Kom i gang|med Media Lab.')}</p>
        {signedIn ? <a className="lp-white" href="/app/">{T('Åpne Media Lab')}</a> : <button type="button" className="lp-white" onClick={login}>{T('Logg inn')}</button>}
      </div>
      <p className="lp-credit"><span className="lp-logo" aria-hidden="true" />Design by Kristen Utvikling</p>
    </footer>}
  </div>;
}
