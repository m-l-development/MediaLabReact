'use no memo'
// Komponentene leser fra kontrolleren (c.selL(), c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { dialogs } from '../../shared/ui/dialogs'
import { downloadBlob } from '../../shared/export/download'
import { useEffect, useRef, useState } from 'react'
import { sendTargets } from '../../app/send-targets'
import { useServices } from '../../app/services'
import { activeChurch, legacyDefaults } from '../../services/shared-setup'
import { listParted, mutateParted } from '../../services/shared-parts'
import { displayName } from '../../domain/account'
import { fitUpload } from '../../shared/media/upload-fit'
import type { ToolProps } from '../../app/tools'
import { useWorkspace } from '../../app/workspace-factory'
import type { AssetId } from '../../domain/ids'
import type { ToolId } from '../../domain/tool'
import { userStore } from '../../infrastructure/local-user'
import { readPaste, readPasteText } from '../../shared/lib/app-clipboard'
import { askLeave } from '../../shared/ui/ask-leave'
import { useStore } from '../../shared/lib/store'
import { CloudPicker } from '../cloud-picker/CloudPicker'
import { AssetPicker } from '../media-library/AssetPicker'
import { PhotoController, type Pt, type SharedPd } from './controller'
import { Editor } from './Editor'
import { isBundled, openBundled } from './engine/bundled'
import { PhotoCutout } from './engine/cutout'
import { FillRunner } from '../isolate-subject/engine/fill'
import { clearFxCache } from '../../shared/fx/fx'
import { Home } from './Home'
import { PdRepo, type PdStore } from './repo'
import { tr, useTx, type Phrase, type Vars } from './texts'
import { ConflictDialog } from '../cloud-projects/ConflictDialog'
import { PanoDialog } from './PanoDialog'
import { backupPhoto, importLegacyPhoto, restorePhoto } from './transfer'
import { useLang, useT } from '../../shared/i18n/i18n'
import { toolTitleKey } from '../../shared/i18n/messages'
import s from './PhotoDesign.module.css'
import { foreignKind, FOREIGN_ACCEPT, OpenFileError } from '../../shared/file-open/kind'
import { heicToJpeg, openPdf, psdImage, readPsd } from '../../shared/file-open/open'
import { planPsd } from '../../shared/file-open/psd-plan'
import { isIos } from '../../services/ai/transformers'
import { CloneDialog } from './CloneDialog'
import { OpenDialog, type OpenAsk } from './OpenDialog'
import { copyImage } from '../../shared/lib/clipboard'
import { popupOpen } from '../../shared/lib/popup'
import { useMockupPopup } from '../mockups/useMockupPopup'
import { useIsolatePopup } from '../isolate-subject/useIsolatePopup'

const M_ID = (src: string) => src.slice(2) as AssetId

const download = (b: Blob, name: string) => downloadBlob(b, name, 4000)

/**
 * Innbygging (Campaign Studio): et annet prosjektlager (`repo`), og `embedded.onHome` i stedet for startsiden. Uten
 * `embedded` er dette hele Photo Design som før (PhotoDesign.tsx er et tynt skall rundt denne komponenten).
 */
export interface PhotoWorkspaceProps {
  query?: ToolProps['query']
  registerLifecycle?: ToolProps['registerLifecycle']
  /** Prosjektlageret: standard er Photo Designs egne prosjekter (PdRepo). */
  repo?: (projects: ConstructorParameters<typeof PdRepo>[0]) => PdStore
  embedded?: {
    /** Editoren gikk tilbake til startsiden (lukk / tilbake): verten tar over. */
    onHome(): void
    /** Kontrolleren er klar (verten åpner en side med c.open(id)). */
    onReady(c: PhotoController): void
    /** Navnet eksportfilene får for den åpne siden (`projectId`); null/mangler = dokumentets navn (N-01). */
    fileBase?(projectId: string | null): string | null
  }
}

/** På iPhone og iPad gjør Safari HEIC om til JPG selv når HEIC ikke står i listen. Det er raskere enn å gjøre det her. */
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,' + (isIos() ? '.pdf,application/pdf,.psd' : FOREIGN_ACCEPT)
/** Flere lag enn dette åpnes som ett bilde. */
const PSD_MAX = 150

/** Photo Design (PD-01–PD-17): bilder for sosiale medier og trykk. Også innebygd i Campaign Studio (se PhotoWorkspaceProps). */
export default function PhotoWorkspace({ query = {}, registerLifecycle, repo: makeRepo, embedded }: PhotoWorkspaceProps) {
  const tx = useTx()
  const lang = useLang()
  const tApp = useT()
  const { router, auth, files, churchSettings } = useServices()
  // «Bruk i …» (SHR-02): resultatet lagres i Dine medier og åpnes i det andre verktøyet
  const sendTo = sendTargets(embedded ? 'campaign-studio' : 'photo-design', 'image').map((tool) => ({ id: tool.id, label: tApp('share.useIn', { tool: tApp(toolTitleKey(tool.id)) }) }))
  const { assets, projects, userId } = useWorkspace()
  const langRef = useRef(lang)
  useEffect(() => {
    langRef.current = lang
  }, [lang])
  const fileInput = useRef<HTMLInputElement>(null)
  const restoreInput = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<string | undefined>(undefined)
  const openingRef = useRef(false)
  const [opening, setOpening] = useState(false)
  const [asking, setAsk] = useState<OpenAsk | null>(null)

  // «Isoler motiv …»: popupen med hele Isolate Subject (kontrolleren når den gjennom en ref)
  const iso = useIsolatePopup()
  const mock = useMockupPopup()
  const isoOpen = useRef(iso.open)
  useEffect(() => {
    isoOpen.current = iso.open
  }, [iso.open])
  const [parts] = useState(() => {
    const repo: PdStore = makeRepo ? makeRepo(projects) : new PdRepo(projects)
    const cutout = new PhotoCutout()
    const filler = new FillRunner()
    const say = (p: Phrase, v?: Vars) => tr(langRef.current, p, v)
    const st = auth.state.get()
    const me = () => { const a = auth.state.get(); return a.status === 'ready' ? a.me : null }
    const c = new PhotoController({
      legacyDefaults: legacyDefaults(st.status === 'ready' ? st.me : null),
      repo,
      openMedia: (src) => (isBundled(src) ? openBundled(src).catch(() => null) : src.startsWith('m:') ? assets.open(M_ID(src)).catch(() => null) : Promise.resolve(null)),
      isolate: (blob, name, apply) => isoOpen.current(blob, name, apply),
      async putImage(blob, name) {
        const a = await assets.register(blob, { name })
        return `m:${a.id}`
      },
      // menighetens delte maler (TB-A43E52): felles oppsett «photodesign:tpls», bilder i menighetens Fellesmappe
      sharedTpls: {
        available: () => !!activeChurch(me())?.id && churchSettings.available() && files.available(),
        async list() {
          const ch = activeChurch(me())?.id
          if (!ch) return []
          // L6: listen kan fortsette i «photodesign:tpls-2», «-3» … når ett oppsett blir fullt (se services/shared-parts)
          const l = await listParted<SharedPd>(churchSettings, ch, 'photodesign:tpls')
          return l.filter((x) => x && typeof x.id === 'string' && x.doc)
        },
        async mutate(fn) {
          const ch = activeChurch(me())?.id
          if (!ch) throw new Error('church')
          return mutateParted<SharedPd>(churchSettings, ch, 'photodesign:tpls', fn)
        },
        async upload(blob, name) {
          const ch = activeChurch(me())?.id
          if (!ch) throw new Error('church')
          const f = await files.upload(await fitUpload(blob, name, { keepAlpha: true }), { churchId: ch, folder: 'bilder' })
          return 'ch:' + f.id
        },
        blob: (ref) => (ref.startsWith('ch:') ? files.blob(ref.slice(3)) : Promise.resolve(null)),
        by: () => { const m = me(); return m ? displayName(m) : '' },
      },
      cutout: (src, kind, onProgress) => cutout.run(src, kind, onProgress),
      selectObject: (image, x, y) => cutout.select(image, x, y),
      cutEdge: (image, mask) => cutout.edge(image, mask),
      aiFill: (rgba, W, H, mask, opt, onProgress) => filler.fill(rgba, W, H, mask, opt, onProgress),
      cancelAi: () => {
        cutout.cancel()
        filler.cancel()
      },
      storage: { get: (k) => userStore.get(k), set: (k, v) => void userStore.set(k, v), remove: (k) => userStore.remove(k) },
      confirm: (p, v) => dialogs.confirm(say(p, v)),
      rescue: (p, v) => dialogs.rescue(say(p, v)),
      askLeave: () => askLeave(langRef.current),
      owner: () => userId ?? '',
      prompt: (p, def) => dialogs.text(say(p), def),
      t: say,
      // N-01: Campaign navngir eksporten etter siden (fast for komponentens levetid, som embedded ellers)
      ...(embedded?.fileBase ? { fileBase: embedded.fileBase } : {}),
    })
    return { c, repo, cutout, filler }
  })
  const { c, repo } = parts
  // Photo Designs egne prosjekter (sikkerhetskopi, gjenoppretting, startsiden); null når editoren er innebygd med et annet lager
  const pdRepo = repo instanceof PdRepo ? repo : null
  const S = useStore(c.state)

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      // startsiden vises straks; gamle prosjekter fra dagens app hentes i bakgrunnen og legges til når de er klare
      await c.refresh()
      if (embedded) {
        embedded.onReady(c)
        return
      }
      if (!(repo instanceof PdRepo)) return
      // S-P-04: et nytt prosjekt som aldri ble lagret, men tatt vare på da fanen ble lukket
      void c.offerRescue('pd.new', null)
      const n = await importLegacyPhoto(userId, assets, repo).catch(() => {
        c.flash('Prosjektene fra forrige versjon kunne ikke hentes nå. De ligger urørt og prøves igjen neste gang du åpner verktøyet.')
        return 0
      })
      if (n) {
        await c.refresh()
        c.flash('{n} prosjekter er hentet fra forrige versjon av Photo Design.', { n })
      }
    })()
    // embedded og repo er faste for komponentens levetid (verten monterer en ny editor for et annet lager)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, repo, userId, assets])

  // innebygd: tilbake til startsiden = verten tar over; ved avmontering frigjøres alt som når verktøyet lukkes
  // (bare etter at editoren har vært åpen: rett etter start står kontrolleren på startsiden før verten åpner en side)
  const onHome = embedded?.onHome
  const wasEdit = useRef(false)
  useEffect(() => {
    if (S.view === 'edit') wasEdit.current = true
    else if (onHome && S.ready && wasEdit.current) {
      wasEdit.current = false
      onHome()
    }
  }, [onHome, S.ready, S.view])
  // frigjøres først når komponenten virkelig er borte (StrictMode i utvikling monterer, rydder og monterer på nytt)
  const mounted = useRef(false)
  useEffect(() => {
    if (!embedded) return
    mounted.current = true
    return () => {
      mounted.current = false
      setTimeout(() => {
        if (mounted.current) return
        c.dispose()
        parts.cutout.dispose()
        parts.filler.dispose()
        clearFxCache()
      }, 0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, parts])

  useEffect(() => {
    if (!registerLifecycle) return
    registerLifecycle({
      save: async () => {
        if (c.s.view === 'edit' && c.s.doc && c.dirty) await c.saveNow()
        if (c.s.view === 'edit' && c.s.doc && c.dirty) throw new Error('unsaved')
      },
      isBusy: () => !!c.s.busy,
      dispose: () => {
        c.dispose()
        parts.cutout.dispose()
        parts.filler.dispose()
        clearFxCache()
      },
    })
  }, [registerLifecycle, c, parts])

  // «Åpne i Photo Design» fra Dine medier (?asset=…)
  const assetParam = query.asset
  useEffect(() => {
    if (!assetParam) return
    let live = true
    Promise.all([assets.get(assetParam as AssetId), assets.open(assetParam as AssetId)]).then(([a, b]) => {
      if (!live) return
      if (c.s.view === 'edit') void c.addBlob(b, a?.name ?? 'bilde', null, `m:${assetParam}`)
      else {
        c.create('blank')
        setTimeout(() => void c.addBlob(b, a?.name ?? 'bilde', null, `m:${assetParam}`), 60)
      }
    }, () => undefined)
    return () => {
      live = false
    }
  }, [assetParam, assets, c])

  // «Fortsett» på forsiden (?p=…): prosjektet åpnes, og adressen ryddes så omlasting ikke åpner det en gang til
  const projectParam = embedded ? undefined : query.p
  useEffect(() => {
    if (!projectParam) return
    const r = router.route.get()
    if (r.name !== 'tool' || r.query.p !== projectParam) return
    const { p: _p, ...rest } = r.query
    router.navigate({ ...r, query: rest }, { replace: true })
    if (c.s.view !== 'edit') void c.open(projectParam)
  }, [projectParam, router, c])

  // Smal skjerm: arbeidsflaten øverst, panelene under
  useEffect(() => {
    const on = () => c.ui({ narrow: window.innerWidth < 980 })
    on()
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [c])

  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (c.dirty && c.s.view === 'edit') {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', before)
    // S-P-04: lukking/omlasting: ulagrede endringer skrives til nødlageret (synkront) og tilbys ved neste åpning
    const hide = () => {
      c.rescueNow()
    }
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('beforeunload', before)
      window.removeEventListener('pagehide', hide)
    }
  }, [c])

  // Tastatur og innliming
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (popupOpen() || (c.s.view === 'edit' && c.s.busy === 'load')) return
      // maskedialogen («Finjuster masken») og menyer har egne taster: dokumentet bak skal ikke angre/slette samtidig
      if (c.s.view !== 'edit' || c.s.picker || c.s.maskEdit || c.s.clone || document.querySelector('[data-ctx-menu]')) return
      const t = e.target as HTMLElement | null
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 's') {
        e.preventDefault()
        // et tallfelt tar verdien i bruk når det forlates: det siste som er skrevet, skal med
        if (t?.matches?.('[data-num-input]')) t.blur()
        void c.saveNow().then(() => !c.dirty && c.flash('Prosjektet er lagret.'))
        return
      }
      if (typing && (t as HTMLInputElement).type !== 'range') return
      if (mod && k === 'z') {
        e.preventDefault()
        if (e.shiftKey) c.redo()
        else c.undo()
        return
      }
      if (mod && k === 'y') {
        e.preventDefault()
        c.redo()
        return
      }
      // lag: kopier / klipp ut / lim inn (tekstmarkering og bilder i utklippstavlen går til nettleseren / innlimingen)
      if (!typing && mod && !e.altKey && (k === 'c' || k === 'x')) {
        if (String(window.getSelection?.() ?? '')) return
        if (c.copyLayers(k === 'x')) e.preventDefault()
        return
      }
      // Ctrl/⌘+V avgjøres i innlimingen under: det som ble kopiert sist (lag her, eller et bilde et annet sted)
      if (mod && k === 'v') return
      if (mod && k === 'd') {
        e.preventDefault()
        c.dup()
        return
      }
      if (k === 'escape') {
        c.ui({ sel: null, multi: [], tool: 'move', expOpen: false })
        return
      }
      // visning (som i Figma: Shift+1 tilpass, Shift+0 100 %; + / − zoom; 0 tilpass). Ikke Ctrl+± / Ctrl+0: nettleserens zoom
      if (!mod && !e.altKey) {
        if (k === '0' || (e.shiftKey && e.code === 'Digit1')) {
          e.preventDefault()
          c.ui({ zoom: 1 })
          return
        }
        if (e.shiftKey && e.code === 'Digit0') {
          e.preventDefault()
          c.ui({ zoom: Math.min(8, Math.max(0.1, 1 / (c.s.fit || 1))) })
          return
        }
        if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
          e.preventDefault()
          const f = e.key === '+' || e.key === '=' ? 1.25 : 1 / 1.25
          c.ui({ zoom: Math.min(8, Math.max(0.1, c.s.zoom * f)) })
          return
        }
      }
      // bildeserie: ← → bytter bilde; lagoperasjonene (slett, dupliser, flytt …) gjelder ikke bildet
      if (c.s.doc?.batch) {
        if (!typing && !mod && (k === 'arrowleft' || k === 'arrowright')) {
          e.preventDefault()
          c.batchStep(k === 'arrowleft' ? -1 : 1)
        }
        return
      }
      if (mod && k === 'a') {
        e.preventDefault()
        c.selectAll()
        return
      }
      if (mod && k === 'g') {
        e.preventDefault()
        if (e.shiftKey) c.ungroup()
        else c.group()
        return
      }
      if (!c.selIds().length) return
      if (k === 'delete' || k === 'backspace') {
        e.preventDefault()
        c.del()
        return
      }
      if (k.startsWith('arrow')) {
        e.preventDefault()
        const st = e.shiftKey ? 10 : 1
        c.nudge(k === 'arrowleft' ? -st : k === 'arrowright' ? st : 0, k === 'arrowup' ? -st : k === 'arrowdown' ? st : 0)
        return
      }
      const L = c.selL()
      if (L?.type === 'image' && L.src && !mod) {
        if (k === 'b') c.ui({ tool: c.s.tool === 'brush' ? 'move' : 'brush', tab: 'cut' })
        if (k === 'c') c.ui({ tool: c.s.tool === 'crop' ? 'move' : 'crop', tab: 'layer' })
        if (k === 'v') c.ui({ tool: 'move' })
      }
    }
    const paste = (e: ClipboardEvent) => {
      if (popupOpen() || (c.s.view === 'edit' && c.s.busy === 'load') || c.s.picker || c.s.maskEdit || c.s.clone || document.querySelector('[data-ctx-menu]')) return
      const got = c.s.view === 'edit' && !c.s.doc?.batch ? readPasteText(e, c.clipStamp()) : readPaste(e, null)
      if (!got) return
      e.preventDefault()
      if (got === 'own') c.pasteLayers()
      else if (!(got instanceof File)) c.addPastedText(got.text)
      else c.receive(got, got.name)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('paste', paste)
    }
  }, [c])

  const pickFile = (replace?: string) => {
    replaceRef.current = replace
    const f = fileInput.current
    if (f) {
      f.value = ''
      f.click()
    }
  }

  /** «Vis i mockup …»: designet slik det er nå, i Mockups over editoren. Resultatet kan settes inn som et nytt lag. */
  async function showMockup() {
    if (c.s.busy) return
    const exp = c.s.exp
    const docId = c.s.doc?.id
    c.set({ busy: 'exp', expOpen: false, exp: { fmt: 'png', scale: 1, t: false } })
    try {
      const b = await c.outBlob()
      if (b) mock.open(b, c.s.doc?.name || 'design', (img, name) => { if (c.s.doc?.id === docId) void c.addBlob(img, name) })
    } catch {
      c.flash('Eksporten feilet.')
    } finally {
      c.set({ busy: '', exp })
    }
  }

  async function onExport(kind: 'download' | 'copy' | 'media', to?: ToolId) {
    if (c.s.busy) return
    // kopier: utklippstavlen skrives straks i trykket (Safari), bildet lages mens den venter (shared/lib/clipboard)
    if (kind === 'copy') {
      c.set({ busy: 'exp' })
      const r = await copyImage(() => c.outBlob())
      if (r === 'ok') c.flash('Bildet er kopiert. Lim inn med Ctrl+V.')
      else if (r === 'denied') c.flash('Nettleseren tillot ikke kopiering.')
      c.set({ busy: '' })
      return
    }
    if (kind === 'download' && c.s.exp.fmt === 'pdf') {
      c.ui({})
      c.set({ busy: 'exp' })
      try {
        const b = await c.printPdf()
        if (b) {
          download(b, c.fname().replace(/\.\w+$/, '') + '-trykk.pdf')
          c.flash(c.s.doc?.bleed ? 'PDF til trykk er lastet ned (CMYK, 300 dpi, 3 mm utfallende).' : 'PDF er lastet ned (CMYK, 300 dpi). Slå på utfallende hvis trykkeriet krever det.')
        }
      } catch {
        c.flash('Kunne ikke lage PDF.')
      } finally {
        c.set({ busy: '' })
      }
      return
    }
    c.set({ busy: 'exp' })
    try {
      const b = await c.outBlob()
      if (!b) return
      if (kind === 'download') download(b, c.fname())
      else {
        const a = await assets.register(b, { name: c.fname(), origin: { type: 'generated', tool: 'photo-design' } })
        if (to) void router.navigate({ name: 'tool', tool: to, query: { asset: a.id } })
        else c.flash('Bildet er lagret i Dine medier.')
      }
    } catch {
      c.flash('Eksporten feilet.')
    } finally {
      c.set({ busy: '' })
    }
  }

  /**
   * Filer inn i Photo (valgt eller sluppet). HEIC blir JPG, PDF-sider blir bilder, og en Photoshop-fil kan åpnes med lag.
   * Vanlige bilder går rett inn, som før.
   */
  async function bringIn(files: File[], at: Pt | null, rep?: string) {
    const put = (list: File[]) => {
      if (!list.length) return
      if (c.s.view !== 'edit') {
        c.create('blank')
        setTimeout(() => list.forEach((x) => void c.addBlob(x, x.name)), 60)
      } else if (c.s.doc?.batch) void c.addBatchFiles(list.map((x) => ({ blob: x, name: x.name })))
      else list.forEach((x, i) => void c.addBlob(x, x.name, i === 0 ? at : null, undefined, i === 0 ? rep : undefined))
    }
    if (!files.some((f) => foreignKind(f))) return put(files)
    if (openingRef.current) return c.flash('Vent til filen som åpnes, er ferdig.')
    openingRef.current = true
    const docId = c.s.view === 'edit' ? c.s.doc?.id : null
    // et nytt prosjekt åpnes bare fra startsiden (ikke inne i en kampanjeside, en bildeserie eller «Bytt bilde»)
    const home = c.s.view !== 'edit'
    const single = files.length === 1
    const out: File[] = []
    const same = () => (c.s.view === 'edit' ? c.s.doc?.id : null) === docId
    setOpening(true)
    try {
      for (const f of files) {
        const kind = foreignKind(f)
        const base = f.name.replace(/\.[a-z0-9]+$/i, '')
        if (!kind) out.push(f)
        else if (kind === 'heic') out.push(new File([await heicToJpeg(f)], `${base}.jpg`, { type: 'image/jpeg' }))
        else if (kind === 'pdf') {
          const pdf = await openPdf(f)
          try {
            const many = !rep && !(home && single)
            const pages = pdf.pages > 1 ? await ask<number[]>((done) => ({ kind: 'pdf', name: f.name, pdf, many, done })) : [1]
            for (const n of pages ?? []) {
              const p = await pdf.page(n)
              const file = new File([p.blob], `${base}${pdf.pages > 1 ? ` side ${n}` : ''}.png`, { type: 'image/png' })
              if (home && single) {
                if (same()) await c.openImage(file, file.name, same)
              } else out.push(file)
            }
          } finally {
            pdf.close()
          }
        } else {
          const psd = await readPsd(f)
          const plain = !!embedded || !!rep || !!c.s.doc?.batch || !single || !psd.children?.length
          const how = plain && !home ? 'image' : home && psd.children?.length ? 'layers' : home ? 'image' : await ask<'layers' | 'image'>((done) => ({ kind: 'psd', name: f.name, done }))
          if (!how) continue
          const plan = how === 'layers' ? planPsd(psd) : null
          if (plan?.layers.length && plan.layers.length <= PSD_MAX) {
            if (!same()) return
            // arbeidet i prosjektet som er åpent, lagres først, også det som ble endret mens lagene ble lest; går det ikke, blir det stående
            const ready = async () => {
              for (let i = 0; i < 3 && same(); i++) {
                if (home || !c.dirty) return true
                await c.saveNow()
              }
              return same() && !c.dirty
            }
            if (!(await ready())) return
            if (!(await c.openPsd(f.name, psd.width, psd.height, plan, ready))) return
            if (plan.lossy) c.flash('Noen effekter fra Photoshop følger ikke med. «Sett inn som ett bilde» gir det nøyaktige utseendet.')
            continue
          }
          const img = await psdImage(psd)
          if (!img) throw new OpenFileError('unsupported')
          const file = new File([img], `${base}.png`, { type: 'image/png' })
          if (home && single) await c.openImage(file, file.name, same)
          else out.push(file)
          if (plan && plan.layers.length > PSD_MAX) c.flash('Filen har for mange lag og ble satt inn som ett bilde.')
        }
      }
      // har brukeren åpnet noe annet imens, skal bildene ikke havne der
      if (same()) put(out)
    } catch (e) {
      const code = e instanceof OpenFileError ? e.code : 'corrupt'
      c.flash(code === 'password' ? 'PDF-en er låst med passord. Lagre en kopi uten passord, og prøv igjen.' : code === 'large' ? 'Filen er for stor til å åpnes her.'
        : code === 'load' ? 'Kunne ikke hente det som trengs for å åpne filen. Sjekk nettet, og prøv igjen.' : code === 'unsupported' ? 'Denne varianten av filen støttes ikke. Lagre den som PNG eller JPG, og prøv igjen.' : 'Filen kunne ikke leses.')
      if (same()) put(out)
    } finally {
      openingRef.current = false
      setOpening(false)
      setAsk(null)
    }
  }
  const ask = <T,>(make: (done: (v: T | null) => void) => OpenAsk) => new Promise<T | null>((res) => setAsk(make((v) => {
    setAsk(null)
    res(v)
  })))

  const picker = S.picker
  const pt = (e: { clientX: number; clientY: number }): Pt | null => {
    const w = document.querySelector<HTMLElement>('[data-pd-wrap]')
    if (!w) return null
    const r = w.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null
    return [(e.clientX - r.left) / c.sc(), (e.clientY - r.top) / c.sc()]
  }
  return (
    // mens en annen side lastes, tar editoren ikke imot endringer (de ville hørt til siden som er på vei ut)
    <div className={s.tool} data-pd-view={S.ready ? S.view : 'loading'} inert={S.view === 'edit' && S.busy === 'load'}
      onDragOver={(e) => {
        if (![...(e.dataTransfer.types || [])].includes('Files')) return
        e.preventDefault()
        // hendelser i en popup (Mockups, Isolate) når hit gjennom React, men gjelder ikke designet bak
        if (popupOpen()) return
        if (!S.dragOver) c.ui({ dragOver: true })
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        c.ui({ dragOver: false })
      }}
      onDrop={(e) => {
        e.preventDefault()
        if (popupOpen()) return
        c.ui({ dragOver: false })
        const f = [...(e.dataTransfer.files || [])].filter((x) => /^image\//.test(x.type) || foreignKind(x))
        if (f.length) void bringIn(f, c.s.view === 'edit' ? pt(e) : null)
      }}>
      {iso.popup}
      {mock.popup}
      {!S.ready && <div className={s.loading}>{tx('LASTER …')}</div>}
      {S.ready && S.view === 'home' && !embedded && pdRepo && (
        <Home c={c} S={S} tx={tx}
          onBackup={async () => {
            c.flash('Lager sikkerhetskopi …')
            try {
              if (!pdRepo) return
              download(await backupPhoto(pdRepo, assets), `photo-design-sikkerhetskopi-${new Date().toISOString().slice(0, 10)}.json`)
              c.flash('Sikkerhetskopien er lastet ned.')
            } catch {
              c.flash('Kunne ikke lage sikkerhetskopi.')
            }
          }}
          onRestore={() => restoreInput.current?.click()}
          onOpenFile={() => pickFile()} onBatch={() => c.createBatch()} />
      )}
      {S.view === 'edit' && S.doc && <Editor c={c} S={S} tx={tx} {...(embedded ? { home: 'Alle sider' as const } : {})} pickFile={pickFile} onExport={(k, to) => void onExport(k, to)} onMockup={() => void showMockup()} sendTo={sendTo}
        onZip={(z) => download(z, c.fname().replace(/\.\w+$/, '') + '.zip')} />}
      {S.pano && <PanoDialog c={c} S={S} tx={tx} />}
      {picker?.kind === 'media' && (
        <AssetPicker kinds={['image']} onClose={() => c.closePicker()} onPick={(a) => {
          c.closePicker()
          void assets.open(a.id).then((b) => c.addBlob(b, a.name, null, `m:${a.id}`, picker.target.replace))
        }} />
      )}
      {picker?.kind === 'cloud' && (
        <CloudPicker title={picker.target.logo ? 'cloud.pickLogo' : 'cloud.pickImage'} start={picker.start === 'samarbeid' ? 'felles' : (picker.start ?? 'faste')} dropbox
          onClose={() => c.closePicker()} onPick={(p) => {
            c.closePicker()
            void c.addBlob(p.blob, p.name, null, undefined, picker.target.replace, { logo: !!picker.target.logo })
          }} />
      )}
      {S.pdConflict && (
        // S-P-03: samme prosjekt endret i en annen fane; mine er alt lagret som kopi
        <ConflictDialog title={tx('Endret både her og i en annen fane')} attr="pd"
          intro={tx('Det samme er endret både her og i en annen fane. Dine endringer er allerede lagret som en egen kopi («{name}»), så ingenting går tapt om fanen lukkes.', { name: `${S.pdConflict.name} (min versjon)` })}
          note={tx('«Behold begge»: du fortsetter i kopien, og den andre fanens versjon blir liggende. «Bruk mine»: dine endringer skrives over den andre fanens. «Bruk deres»: kopien slettes, og den andre fanens versjon åpnes.')}
          items={[]} labels={{ both: tx('Behold begge'), mine: tx('Bruk mine'), theirs: tx('Bruk deres'), here: tx('Endret her'), there: tx('Endret der') }}
          onPick={(ch) => void c.resolvePdConflict(ch)} />
      )}
      {opening && !asking && <div className={s.busy} role="status" data-ml-solid="" data-pd-opening=""><span>{tx('Åpner filen …')}</span></div>}
      {S.clone && <CloneDialog key={S.clone.id} c={c} image={S.clone.image} busy={S.busy === 'share'} />}
      {asking && <OpenDialog ask={asking} />}
      {S.toast && <div className={s.toast} role="status" data-ml-solid="">{tx(S.toast.p, S.toast.v)}</div>}
      <input ref={fileInput} type="file" hidden multiple accept={IMAGE_ACCEPT} data-pd-file="" onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        const rep = replaceRef.current
        replaceRef.current = undefined
        if (files.length) void bringIn(files, null, rep)
      }} />
      <input ref={restoreInput} type="file" hidden accept=".json,application/json" onChange={async (e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (!f) return
        try {
          if (!pdRepo) return
          const n = await restorePhoto(f, pdRepo, assets)
          c.flash('Gjenopprettet: {n}', { n })
          void c.refresh()
        } catch (er) {
          const m = er instanceof Error ? er.message : ''
          c.flash(m === 'file' ? 'Velg en sikkerhetskopi (JSON).' : m === 'read' ? 'Filen kunne ikke leses.' : m === 'format' ? 'Filen er ikke en sikkerhetskopi fra Photo Design.' : 'Kunne ikke gjenopprette. Nettleseren kan være full.')
        }
      }} />
    </div>
  )
}
