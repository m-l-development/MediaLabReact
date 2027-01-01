import { useState, type DragEvent } from 'react'
import { each, type OpResult } from './ops'
import type { BrowserRow } from './rows'
import { useTx } from './texts'

export { each }

/** Kjører en handling for flere om gangen, og sier hva som skjedde, også når noen ble stående. */
export function useRun(o: { flash: (text: string) => void; after: () => Promise<unknown>; errorText?: (e: unknown) => string }) {
  const tx = useTx()
  const [busy, setBusy] = useState(false)
  async function run(fn: () => Promise<OpResult>, done: (n: number) => string, kept: (names: string) => string = (names) => tx('Ikke endret: {names}.', { names })): Promise<void> {
    if (busy) return
    setBusy(true)
    const err = (e: unknown) => o.errorText?.(e) ?? tx('Kunne ikke lagre. Prøv igjen.')
    try {
      const r = await fn()
      const names = r.kept.slice(0, 3).join(', ') + (r.kept.length > 3 ? ' …' : '')
      if (r.kept.length) o.flash([r.ok ? done(r.ok) : '', kept(names), r.error ? err(r.error) : ''].filter(Boolean).join(' '))
      else if (r.ok) o.flash(done(r.ok))
    } catch (e) {
      o.flash(err(e))
    } finally {
      setBusy(false)
      await o.after()
    }
  }
  return { busy, setBusy, run }
}

export interface FileDrop<R> {
  type: string
  over: string | null
  setOver: (v: string | null) => void
  /** Et sted prosjekter kan slippes: en mappe, en kategori, skyen eller papirkurven. */
  target: (id: string, drop: (list: R[]) => void) => object
}

/** Dra og slipp. Ligger hos verktøyet, så også dets egne knapper (steder, kategorier) kan ta imot. */
export function useFileDrop<R extends BrowserRow>(id: string, rows: readonly R[], busy: boolean): FileDrop<R> {
  const type = `application/x-medialab-${id}`
  const [over, setOver] = useState<string | null>(null)
  return {
    type, over, setOver,
    target: (k, drop) => ({
      'data-over': over === k || undefined,
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(type) || busy) return
        e.preventDefault()
        e.stopPropagation()
        if (over !== k) setOver(k)
      },
      onDragLeave: () => setOver(null),
      onDrop: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(type)) return
        e.preventDefault()
        e.stopPropagation()
        setOver(null)
        const ids = e.dataTransfer.getData(type).split(',')
        drop(rows.filter((r) => ids.includes(r.key)))
      },
    }),
  }
}
