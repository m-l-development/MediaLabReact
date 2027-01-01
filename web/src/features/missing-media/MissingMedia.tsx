import { useEffect, useRef, useState } from 'react'
import { useWorkspace } from '../../app/workspace-factory'
import { nameList } from '../../shared/export/missing'
import { useT } from '../../shared/i18n/i18n'
import type { MessageKey } from '../../shared/i18n/messages'
import { subscribeSettled } from '../../shared/lib/store'
import { Button } from '../../shared/ui/Button'
import { findMissing, onlyRefs, relinkMany, relinkOne, type MediaUse, type MissingItem, type MissingReason } from './missing-media'
import s from './MissingMedia.module.css'

export type { MediaUse } from './missing-media'

const WHY: Record<MissingReason, MessageKey> = { absent: 'missing.why.absent', folder: 'missing.why.folder', church: 'missing.why.church', dropbox: 'missing.why.dropbox' }

interface Props {
  uses: readonly MediaUse[]
  /** Kan filen fra Fellesmappe hentes? Mangler kontrollen, meldes slike bilder ikke. */
  church?: (id: string) => boolean | Promise<boolean>
  /** Disse bildene manglet og kan åpnes nå: hent dem på nytt i visningen. */
  onFound: (refs: string[]) => void
}

/**
 * ST-03: linjen «N bilder mangler på denne enheten» med listen over bildene og valg for å legge dem inn igjen. Tegner
 * ingenting når alt finnes.
 */
export function MissingMedia({ uses, church, onFound }: Props) {
  const t = useT()
  const { assets } = useWorkspace()
  const [items, setItems] = useState<MissingItem[]>([])
  const [open, setOpen] = useState(false)
  const [nonce, setNonce] = useState(0)
  const key = JSON.stringify(onlyRefs(uses).map((u) => [u.ref, u.where]))
  const had = useRef<ReadonlySet<string>>(new Set())
  const cb = useRef({ church, onFound })
  useEffect(() => {
    cb.current = { church, onFound }
  })

  // et bilde som er lagt inn et annet sted (Dine medier, en annen fane av appen), teller også som funnet
  useEffect(() => subscribeSettled(assets.revision, () => { if (had.current.size) setNonce((n) => n + 1) }, 300), [assets])

  useEffect(() => {
    let live = true
    const list = (JSON.parse(key) as [string, string][]).map(([ref, where]) => ({ ref, where }))
    void findMissing(list, assets, cb.current.church).then((next) => {
      if (!live) return
      const now = new Set(next.map((x) => x.ref))
      const used = new Set(list.map((x) => x.ref))
      const found = [...had.current].filter((r) => !now.has(r) && used.has(r))
      had.current = now
      setItems(next)
      if (!next.length) setOpen(false)
      if (found.length) cb.current.onFound(found)
    }, () => undefined)
    return () => {
      live = false
    }
  }, [key, assets, nonce])

  if (!items.length) return null
  return (
    <div className={s.bar} role="status" data-missing-media={items.length}>
      <span>{t(items.length === 1 ? 'missing.bar.one' : 'missing.bar', { n: items.length })}</span>
      <Button size="small" onClick={() => setOpen(true)} data-missing-open="">{t('missing.show')}</Button>
      {open && <MissingDialog items={items} onClose={() => setOpen(false)} retry={() => setNonce((n) => n + 1)} />}
    </div>
  )
}

function MissingDialog({ items, onClose, retry }: { items: MissingItem[]; onClose: () => void; retry: () => void }) {
  const t = useT()
  const { assets } = useWorkspace()
  const dialog = useRef<HTMLDialogElement>(null)
  const one = useRef<HTMLInputElement>(null)
  const many = useRef<HTMLInputElement>(null)
  const target = useRef<MissingItem | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  // filen er en annen enn den som mangler: brukeren bestemmer
  const [ask, setAsk] = useState<{ item: MissingItem; file: File } | null>(null)
  useEffect(() => {
    dialog.current?.showModal?.()
  }, [])
  async function run(fn: () => Promise<string>) {
    setBusy(true)
    setMsg('')
    setAsk(null)
    try {
      setMsg(await fn())
    } catch {
      setMsg(t('missing.failed'))
    } finally {
      setBusy(false)
      retry()
    }
  }
  const pickable = items.filter((x) => x.canPick)
  return (
    <dialog ref={dialog} className={s.dialog} onClose={onClose} aria-labelledby="missing-title" data-ml-popup="" data-missing-dialog="">
      <header className={s.head}>
        <h2 id="missing-title">{t('missing.title')}</h2>
        <Button size="small" onClick={() => dialog.current?.close()}>{t('missing.close')}</Button>
      </header>
      <p className={s.lead}>{t('missing.lead')}</p>
      <ul className={s.list}>
        {items.map((x) => (
          <li key={x.ref} data-missing-item={x.reason}>
            <span className={s.text}>
              <b>{x.name ?? t('missing.unknown')}</b>
              <span>{t('missing.where', { names: nameList(x.where) })}</span>
              <span>{t(WHY[x.reason])}</span>
            </span>
            {x.canPick
              ? <Button size="small" disabled={busy} aria-label={t('missing.pickFor', { name: x.name ?? nameList(x.where) })} data-missing-pick="" onClick={() => { target.current = x; one.current?.click() }}>{t('missing.pick')}</Button>
              : <Button size="small" disabled={busy} onClick={retry}>{t('missing.retry')}</Button>}
          </li>
        ))}
      </ul>
      {pickable.length > 1 && (
        <div className={s.many}>
          <span>{t('missing.many')}</span>
          <Button size="small" disabled={busy} onClick={() => many.current?.click()}>{t('missing.pickMany')}</Button>
        </div>
      )}
      <p role="status" className={s.lead} data-missing-msg="">{busy ? t('missing.busy') : msg}</p>
      {ask && !busy && (
        <div className={s.many} data-missing-ask="">
          <Button size="small" onClick={() => void run(async () => {
            await relinkOne(assets, ask.item, ask.file, true)
            return t('missing.added')
          })} data-missing-replace="">{t('missing.replace')}</Button>
          <Button size="small" onClick={() => { setAsk(null); setMsg('') }} data-missing-keep="">{t('missing.keep')}</Button>
        </div>
      )}
      <input ref={one} type="file" accept="image/*" hidden data-missing-file="" onChange={(e) => {
        const f = e.target.files?.[0]
        const x = target.current
        e.target.value = ''
        if (f && x) void run(async () => {
          if (await relinkOne(assets, x, f) === 'ok') return t('missing.added')
          setAsk({ item: x, file: f })
          return t(x.reason === 'folder' ? 'missing.differentFolder' : 'missing.different', { name: x.name ?? '' })
        })
      }} />
      <input ref={many} type="file" accept="image/*" multiple hidden data-missing-files="" onChange={(e) => {
        const f = [...(e.target.files ?? [])]
        e.target.value = ''
        if (f.length) void run(async () => {
          const n = await relinkMany(assets, pickable, f)
          return n === 1 ? t('missing.added') : n ? t('missing.addedMany', { n }) : t('missing.noMatch')
        })
      }} />
    </dialog>
  )
}
