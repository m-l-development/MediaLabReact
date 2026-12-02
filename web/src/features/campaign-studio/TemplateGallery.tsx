'use no memo'
import { useEffect, useMemo, useState } from 'react'
import { useServices } from '../../app/services'
import { useWorkspace } from '../../app/workspace-factory'
import { listParted } from '../../services/shared-parts'
import { activeChurch } from '../../services/shared-setup'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS, type PdDoc } from '../photo-design/engine/model'
import { LIB_CATS, loadLibrary, type LibPhoto } from '../photo-design/engine/templates'
import { PdRepo } from '../photo-design/repo'
import { pickKey, type TplPick } from './compose'
import { builtinRef, themeFromTemplate } from './derive-theme'
import { buildPage, layoutById, themeFonts } from './layouts'
import type { Phrase, Tx } from './texts'
import { THEMES } from './themes'
import { DocPreview } from './ui'
import s from './CampaignStudio.module.css'

type Src = 'builtin' | 'library' | 'own' | 'shared'
interface Card { key: string; name: string; sub: string; doc: PdDoc; pick: () => TplPick }

const SQ = FORMATS[0] as (typeof FORMATS)[number]

/** Kortene for de innebygde kampanjemalene: temaets forside (samme byggefunksjon som sidene). */
function builtinCards(): Card[] {
  const lay = layoutById('forside-typo')
  return THEMES.map((t) => ({
    key: `builtin:${t.id}`, name: t.name, sub: t.desc,
    doc: lay ? buildPage(t, lay, SQ) : { id: t.id, name: t.name, w: 1080, h: 1080, bg: t.colors[0], layers: [], created: 0, updated: 0 },
    pick: () => ({ ref: builtinRef(t), theme: t, doc: null }),
  }))
}

const docCard = (kind: Src, id: string, name: string, sub: string, doc: PdDoc): Card => ({
  key: `${kind}:${id}`, name, sub, doc,
  pick: () => {
    const ref = { kind: kind as Exclude<Src, 'builtin'>, id, name }
    return { ref, theme: themeFromTemplate(doc, ref), doc }
  },
})

/**
 * Malgalleriet: innebygde kampanjemaler, Photo-biblioteket, egne maler og menighetens delte maler – med ekte
 * forhåndsvisninger. Malen brukeren velger, bestemmer identiteten (farger, fonter, bakgrunn og pynt); det finnes ingen
 * egen temavelger.
 */
export function TemplateGallery({ tx, selected, onPick }: { tx: Tx; selected: string | null; onPick: (p: TplPick) => void }) {
  const { projects } = useWorkspace()
  const { auth, churchSettings } = useServices()
  const [src, setSrc] = useState<Src>('builtin')
  const [cat, setCat] = useState<string>(LIB_CATS[0])
  const [lib, setLib] = useState<LibPhoto[] | null>(null)
  const [own, setOwn] = useState<Card[] | null>(null)
  const [shared, setShared] = useState<Card[] | null>(null)
  const [tick, setTick] = useState(0)
  const st = auth.state.get()
  const church = st.status === 'ready' ? activeChurch(st.me)?.id ?? null : null
  const canShared = !!church && churchSettings.available()

  useEffect(() => {
    let live = true
    void loadFonts(THEMES.flatMap(themeFonts)).then(() => live && setTick((x) => x + 1), () => undefined)
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    let live = true
    if (src === 'library' && !lib) loadLibrary().then((l) => live && setLib(l), () => live && setLib([]))
    if (src === 'own' && !own) {
      const repo = new PdRepo(projects)
      void repo.list().then(async (rows) => {
        const out: Card[] = []
        for (const r of rows.filter((x) => x.tpl).slice(0, 60)) {
          try {
            out.push(docCard('own', r.id, r.name, r.cat ?? '', (await repo.open(r.id)).doc))
          } catch {
            // en mal som ikke kan leses, hoppes over
          }
        }
        if (live) setOwn(out)
      }, () => live && setOwn([]))
    }
    if (src === 'shared' && !shared && church) {
      void listParted<{ id: string; name: string; cat: string; doc: PdDoc }>(churchSettings, church, 'photodesign:tpls').then(
        (l) => live && setShared(l.filter((x) => x && typeof x.id === 'string' && x.doc).map((x) => docCard('shared', x.id, x.name, x.cat, x.doc))),
        () => live && setShared([]),
      )
    }
    return () => {
      live = false
    }
  }, [src, lib, own, shared, projects, church, churchSettings])

  const cards = useMemo<Card[] | null>(() => {
    void tick
    if (src === 'builtin') return builtinCards()
    if (src === 'library') return lib ? lib.filter((t) => t.cat === cat).map((t) => docCard('library', t.id, t.name, t.format, t.doc)) : null
    if (src === 'own') return own
    return shared
  }, [src, lib, own, shared, cat, tick])

  const srcs: [Src, Phrase][] = [['builtin', 'Kampanjemaler'], ['library', 'Photo-maler'], ['own', 'Egne maler'], ...(canShared ? [['shared', 'Menighetens maler']] as [Src, Phrase][] : [])]
  return (
    <div className={s.gallery} data-cs-gallery="">
      <div className={s.tabs} role="tablist" aria-label={tx('Maler')}>
        {srcs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={src === k} className={s.tab} onClick={() => setSrc(k)} data-cs-gal-src={k}>{tx(l)}</button>)}
      </div>
      {src === 'library' && (
        <div className={s.rowWrap} role="group" aria-label={tx('Kategori')}>
          {LIB_CATS.map((k) => <button key={k} type="button" className={s.chip} aria-pressed={cat === k} onClick={() => setCat(k)}>{tx(k as Phrase)}</button>)}
        </div>
      )}
      {cards == null && <p className={s.note}>{tx('Laster …')}</p>}
      {cards?.length === 0 && <p className={s.note}>{tx(src === 'own' ? 'Du har ingen egne maler i Photo Design ennå.' : 'Ingen maler her ennå.')}</p>}
      <div className={s.galGrid}>
        {(cards ?? []).map((c) => (
          <button key={c.key} type="button" className={s.galCard} aria-pressed={selected === c.key} onClick={() => onPick(c.pick())} data-cs-gal={c.key}>
            <span className={s.optThumb}><DocPreview doc={c.doc} max={150} label={tx('Bilde')} lazy /></span>
            <b>{c.name}</b>
            <small>{c.sub}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

export { pickKey }
