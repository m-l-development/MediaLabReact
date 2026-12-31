'use no memo'
import { useEffect, useMemo, useState } from 'react'
import { useServices } from '../../app/services'
import { useWorkspace } from '../../app/workspace-factory'
import { listParted } from '../../services/shared-parts'
import { activeChurch } from '../../services/shared-setup'
import { loadFonts } from '../../shared/fonts/loader'
import { FORMATS, type PdDoc } from '../photo-design/engine/model'
import { LIB_CATS, loadLibrary } from '../photo-design/engine/templates'
import { TplThumb } from '../photo-design/TplThumb'
import { FAV, PHOTO_FAVS, useFavs } from '../../shared/templates/favorites'
import { FavStar } from '../../shared/templates/FavStar'
import tplCss from '../../shared/templates/Templates.module.css'
import { useT } from '../../shared/i18n/i18n'
import { loadPhotoCatalog } from '../../shared/suggest'
import { campaignCompat, filterEntries, libraryEntries, type LibEntry, type Shape } from './catalog'
import { PdRepo } from '../photo-design/repo'
import { pickKey, type TplPick } from './compose'
import { builtinRef, themeFromTemplate } from './derive-theme'
import { buildPage, layoutById, themeFonts } from './layouts'
import type { Phrase, Tx } from './texts'
import { THEMES } from './themes'
import { DocPreview } from './ui'
import s from './CampaignStudio.module.css'

type Src = 'builtin' | 'library' | 'own' | 'shared'
interface Card { key: string; thumb?: string; name: string; sub: string; doc: PdDoc; pick: () => TplPick }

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
  // Photo-biblioteket er standard: alle kompatible Photo-maler (også nye) er kampanjegrunnlag
  const [src, setSrc] = useState<Src>('library')
  const [cat, setCat] = useState<string>('*')
  const [q, setQ] = useState('')
  const [shape, setShape] = useState<Shape>('alle')
  const [lib, setLib] = useState<LibEntry[] | null>(null)
  const [own, setOwn] = useState<Card[] | null>(null)
  const [shared, setShared] = useState<Card[] | null>(null)
  const { favs, toggle } = useFavs(PHOTO_FAVS)
  const t = useT()
  const nFav = lib ? lib.filter((x) => favs.has(x.id)).length : 0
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
    if (src === 'library' && !lib) {
      void Promise.all([loadLibrary(), loadPhotoCatalog().catch(() => [])]).then(([l, c]) => live && setLib(libraryEntries(l, c)), () => live && setLib([]))
    }
    if (src === 'own' && !own) {
      const repo = new PdRepo(projects)
      void repo.list().then(async (rows) => {
        const out: Card[] = []
        for (const r of rows.filter((x) => x.tpl)) {
          try {
            const d = (await repo.open(r.id)).doc
            if (campaignCompat(d).ok) out.push(docCard('own', r.id, r.name, r.cat ?? '', d))
          } catch {
            // en mal som ikke kan leses, hoppes over
          }
        }
        if (live) setOwn(out)
      }, () => live && setOwn([]))
    }
    if (src === 'shared' && !shared && church) {
      void listParted<{ id: string; name: string; cat: string; doc: PdDoc }>(churchSettings, church, 'photodesign:tpls').then(
        (l) => live && setShared(l.filter((x) => x && typeof x.id === 'string' && x.doc && campaignCompat(x.doc).ok).map((x) => docCard('shared', x.id, x.name, x.cat, x.doc))),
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
    if (src === 'library') return lib ? filterEntries(cat === FAV ? lib.filter((x) => favs.has(x.id)) : lib, { cat: cat === FAV ? '*' : cat, q, shape }).map((t) => ({ ...docCard('library', t.id, t.name, `${tx(t.cat as Phrase)} · ${t.format}`, t.doc), thumb: t.id })) : null
    if (src === 'own') return own
    return shared
  }, [src, lib, own, shared, cat, q, shape, tick, tx, favs])

  const srcs: [Src, Phrase][] = [['library', 'Photo-maler'], ['own', 'Egne maler'], ...(canShared ? [['shared', 'Menighetens maler']] as [Src, Phrase][] : []), ['builtin', 'Enkle grunnoppsett']]
  return (
    <div className={s.gallery} data-cs-gallery="">
      <div className={s.tabs} role="tablist" aria-label={tx('Maler')}>
        {srcs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={src === k} className={s.tab} onClick={() => setSrc(k)} data-cs-gal-src={k}>{tx(l)}</button>)}
      </div>
      {src === 'library' && (
        <>
          <div className={s.rowWrap}>
            <input className={s.grow} type="search" value={q} placeholder={tx('Søk: høytid, arrangement, stil …')} aria-label={tx('Søk i malene')} onChange={(e) => setQ(e.target.value)} data-cs-gal-search="" />
            <select value={shape} aria-label={tx('Format')} onChange={(e) => setShape(e.target.value as Shape)} data-cs-gal-shape="">
              <option value="alle">{tx('Alle formater')}</option><option value="kvadrat">{tx('Kvadrat')}</option><option value="staende">{tx('Stående')}</option><option value="liggende">{tx('Liggende')}</option>
            </select>
          </div>
          <div className={s.rowWrap} role="group" aria-label={tx('Kategori')}>
            <button type="button" className={s.chip} aria-pressed={cat === '*'} onClick={() => setCat('*')} data-cs-gal-cat="*">{tx('Alle')}{lib ? ` · ${lib.length}` : ''}</button>
            <button type="button" className={s.chip} aria-pressed={cat === FAV} onClick={() => setCat(FAV)} data-cs-gal-cat="fav">{t('tpl.favs')}{nFav ? ` · ${nFav}` : ''}</button>
            {LIB_CATS.map((k) => <button key={k} type="button" className={s.chip} aria-pressed={cat === k} onClick={() => setCat(k)} data-cs-gal-cat={k}>{tx(k as Phrase)}</button>)}
          </div>
        </>
      )}
      {cards == null && <p className={s.note}>{tx('Laster …')}</p>}
      {cards?.length === 0 && <p className={s.note}>{src === 'library' && cat === FAV && !nFav ? t('tpl.favNone') : tx(src === 'own' ? 'Du har ingen egne maler i Photo Design ennå.' : 'Ingen maler her ennå.')}</p>}
      <div className={s.galGrid}>
        {(cards ?? []).map((c) => {
          const card = <button key={c.key} type="button" className={s.galCard} aria-pressed={selected === c.key} onClick={() => onPick(c.pick())} data-cs-gal={c.key}>
            <span className={s.optThumb}>{c.thumb ? <TplThumb id={c.thumb} w={c.doc.w} h={c.doc.h} max={148} /> : <DocPreview doc={c.doc} max={150} label={tx('Bilde')} lazy />}</span>
            <b>{c.name}</b>
            <small>{c.sub}</small>
          </button>
          return c.thumb ? <div key={c.key} className={tplCss.cell}>{card}<FavStar id={c.thumb} name={c.name} on={favs.has(c.thumb)} onToggle={toggle} /></div> : card
        })}
      </div>
    </div>
  )
}

export { pickKey }
