'use no memo'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../../shared/ui/Icon'
import type { Tx } from './texts'
import s from './Presenter.module.css'

/**
 * Visning under møtet. Alle lysbildene er tegnet ferdig før visningen starter, så byttet er umiddelbart og nettet kan
 * falle ut. «Vis på denne skjermen» bruker fullskjerm; «Eget vindu» er til projektoren, mens denne fanen viser hva som
 * står på skjermen, hva som kommer, og knappene.
 */
export interface Slide { id: string; name: string; url: string }

/** Tegner lysbildet i et element (denne siden eller vinduet til projektoren). Byttes først når bildet er dekodet. */
function paint(root: HTMLElement, url: string | null): void {
  root.dataset.want = url ?? ''
  if (!url) {
    root.replaceChildren()
    return
  }
  const img = root.ownerDocument.createElement('img')
  img.alt = ''
  img.draggable = false
  Object.assign(img.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'contain' })
  img.src = url
  const put = () => {
    if (root.dataset.want === url) root.replaceChildren(img)
  }
  img.decode().then(put, put)
}

export function Presenter({ slides, tx, onClose, start = 0 }: { slides: Slide[]; tx: Tx; onClose: () => void; start?: number }) {
  const [i, setI] = useState(start)
  const [black, setBlack] = useState(false)
  const [stage, setStage] = useState(false)
  const [win, setWin] = useState<Window | null>(null)
  const [note, setNote] = useState('')
  const [clock, setClock] = useState('')
  const stageEl = useRef<HTMLDivElement | null>(null)
  const paper = useRef<HTMLDivElement | null>(null)
  const popRoot = useRef<HTMLElement | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const last = slides.length - 1
  const cur = slides[i]
  const shown = black ? null : cur?.url ?? null

  const go = useCallback((to: number) => {
    setBlack(false)
    setI(Math.max(0, Math.min(last, to)))
  }, [last])
  const step = useCallback((d: number) => {
    setBlack(false)
    setI((x) => Math.max(0, Math.min(last, x + d)))
  }, [last])

  const key = useCallback((e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const el = e.target as HTMLElement | null
    // mellomrom og Enter på en knapp trykker på knappen
    if ((e.key === ' ' || e.key === 'Enter') && el?.closest?.('button')) return
    const k = e.key
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) step(1)
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) step(-1)
    else if (k === 'Home') go(0)
    else if (k === 'End') go(last)
    else if (k === 'b' || k === 'B' || k === '.') setBlack((x) => !x)
    else if (k === 'Escape') setStage(false)
    else return
    e.preventDefault()
  }, [go, step, last])

  useEffect(() => {
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [key])
  useEffect(() => {
    if (!win) return
    win.addEventListener('keydown', key)
    return () => win.removeEventListener('keydown', key)
  }, [win, key])

  useEffect(() => {
    if (stage && paper.current) paint(paper.current, shown)
  }, [stage, shown])
  useEffect(() => {
    if (win && popRoot.current) paint(popRoot.current, shown)
  }, [win, shown])

  // klokken, og vinduet som brukeren lukker selv
  useEffect(() => {
    const tick = () => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
      if (win?.closed) setWin(null)
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [win])
  useEffect(() => {
    if (!win) return
    const close = () => win.close()
    window.addEventListener('pagehide', close)
    return () => {
      window.removeEventListener('pagehide', close)
      win.close()
    }
  }, [win])

  // skjermen skal ikke slukke under møtet (nettlesere uten støtte: som før)
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let off = false
    const take = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock?.request('screen').then((l) => {
        if (off) void l.release()
        else lock = l
      }).catch(() => {})
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      off = true
      document.removeEventListener('visibilitychange', take)
      void lock?.release().catch(() => {})
    }
  }, [])

  // fullskjerm på denne skjermen; Esc (nettleserens egen) tar oss tilbake til knappene
  useEffect(() => {
    const f = () => { if (!document.fullscreenElement) setStage(false) }
    document.addEventListener('fullscreenchange', f)
    return () => {
      document.removeEventListener('fullscreenchange', f)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])
  const showHere = () => {
    setStage(true)
    box.current?.focus()
    // iPhone har ikke fullskjerm for sider: visningen fyller da vinduet
    void stageEl.current?.requestFullscreen?.().catch(() => {})
  }
  const leaveStage = () => {
    setStage(false)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  }

  const openWindow = () => {
    if (win && !win.closed) return win.focus()
    const w = window.open('', '', 'popup,width=960,height=540')
    if (!w) return setNote(tx('Nettleseren stoppet vinduet. Tillat popup-vinduer for MediaLab, og prøv igjen.'))
    setNote('')
    const d = w.document
    d.title = tx('Lysbilder')
    Object.assign(d.body.style, { margin: '0', background: '#000', overflow: 'hidden', cursor: 'none' })
    const root = d.createElement('div')
    Object.assign(root.style, { position: 'fixed', inset: '0' })
    const hint = d.createElement('p')
    hint.textContent = tx('Dra vinduet til projektoren, og klikk her for fullskjerm.')
    Object.assign(hint.style, { position: 'fixed', left: '0', right: '0', bottom: '16px', margin: '0 auto', width: 'fit-content', maxWidth: '90vw', padding: '10px 16px', borderRadius: '10px', background: 'rgb(0 0 0 / 0.8)', color: '#fff', font: '16px system-ui, sans-serif' })
    d.body.replaceChildren(root, hint)
    popRoot.current = root
    d.addEventListener('fullscreenchange', () => { hint.style.display = d.fullscreenElement ? 'none' : '' })
    d.addEventListener('click', () => {
      if (!d.fullscreenElement) void d.documentElement.requestFullscreen?.().catch(() => {})
    })
    setWin(w)
  }

  useEffect(() => box.current?.focus(), [])

  const next = slides[i + 1]
  return (
    <div ref={box} className={s.root} role="dialog" aria-modal="true" aria-label={tx('Vis lysbilder')} data-ml-popup="" data-cs-show="" tabIndex={-1}
      // etter et museklikk skal mellomrom bla videre, ikke trykke på den samme knappen igjen
      onClick={(e) => { if (e.detail > 0) box.current?.focus() }}>
      <header className={s.head}>
        <h2>{tx('Lysbilder')}</h2>
        <span className={s.clock}>{clock}</span>
        <button type="button" className={s.btn} onClick={showHere} data-cs-show-here="">{tx('Vis på denne skjermen')}</button>
        <button type="button" className={s.btn} onClick={openWindow} data-cs-show-window="">{tx(win ? 'Vinduet til projektoren er åpent' : 'Eget vindu til projektor')}</button>
        <button type="button" className={s.btn} onClick={onClose} data-cs-show-end="">{tx('Avslutt visningen')}</button>
      </header>
      {note && <p className={s.note} role="alert">{note}</p>}
      <div className={s.main}>
        <figure className={s.now}>
          <figcaption>{tx('På skjermen nå')}: {black ? tx('Svart skjerm') : cur?.name} <span data-cs-show-at="">({i + 1}/{slides.length})</span></figcaption>
          <div className={s.frame}>{shown && <img src={shown} alt={cur?.name ?? ''} />}</div>
        </figure>
        <figure className={s.next}>
          <figcaption>{tx('Neste')}: {next?.name ?? tx('Slutt')}</figcaption>
          <div className={s.frame}>{next && <img src={next.url} alt={next.name} />}</div>
        </figure>
      </div>
      <div className={s.ctl}>
        <button type="button" className={s.big} disabled={i === 0} onClick={() => step(-1)} data-cs-show-prev=""><Icon name="back" size={16} /> {tx('Forrige')}</button>
        <button type="button" className={s.big} aria-pressed={black} onClick={() => setBlack(!black)} data-cs-show-black="">{tx('Svart skjerm')}</button>
        <button type="button" className={s.big} disabled={i === last} onClick={() => step(1)} data-cs-show-next="">{tx('Neste')}</button>
      </div>
      <p className={s.note}>{tx('Tastene: piltastene, mellomrom eller en fjernkontroll blar. B gir svart skjerm.')}</p>
      <ol className={s.list}>
        {slides.map((x, n) => (
          <li key={x.id}><button type="button" aria-current={n === i} onClick={() => go(n)} data-cs-show-go={n + 1}><img src={x.url} alt="" loading="lazy" /><span>{n + 1}. {x.name}</span></button></li>
        ))}
      </ol>
      <div
        ref={stageEl} className={s.stage} hidden={!stage} data-cs-stage=""
        onClick={(e) => step(e.clientX < window.innerWidth / 3 ? -1 : 1)}
      >
        <div ref={paper} className={s.paper} />
        <button type="button" className={s.exit} onClick={(e) => { e.stopPropagation(); leaveStage() }} aria-label={tx('Tilbake til knappene')} data-cs-stage-exit="">×</button>
      </div>
    </div>
  )
}
