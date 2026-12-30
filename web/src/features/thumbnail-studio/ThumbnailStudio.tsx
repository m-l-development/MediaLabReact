'use no memo'
// Komponentene leser fra kontrolleren (c.selL(), c.s …); kompilatorens mellomlagring ville gitt utdaterte verdier.
import { useEffect, useRef, useState } from 'react'
import { sendTargets } from '../../app/send-targets'
import { useServices } from '../../app/services'
import { SendToChurch } from '../parish/SendToChurch'
import type { ToolProps } from '../../app/tools'
import { useWorkspace } from '../../app/workspace-factory'
import type { AssetId } from '../../domain/ids'
import type { ToolId } from '../../domain/tool'
import { legacyDefaults, SharedSetup } from '../../services/shared-setup'
import { readPaste, readPasteText } from '../../shared/lib/app-clipboard'
import { askLeave } from '../../shared/ui/ask-leave'
import { useLang, useT } from '../../shared/i18n/i18n'
import { toolTitleKey } from '../../shared/i18n/messages'
import { userStore } from '../../infrastructure/local-user'
import { useStore } from '../../shared/lib/store'
import { fitUpload } from '../../shared/media/upload-fit'
import { CloudPicker } from '../cloud-picker/CloudPicker'
import { AssetPicker } from '../media-library/AssetPicker'
import { isDropboxRef } from '../../services/dropbox'
import { ThumbController, type AddTarget, type SharedTpl } from './controller'
import { displayName } from '../../domain/account'
import { listParted, mutateParted } from '../../services/shared-parts'
import { ContextMenu, CropDialog, ExportDialog, LayoutDialog, MaskDialog, NewDialog, SaveDialog } from './Dialogs'
import { Editor } from './Editor'
import { backup, restore } from './engine/backup'
import { Cutout } from './engine/cutout'
import { ImageCache } from './engine/images'
import { Renderer } from './engine/render'
import { importLegacyThumb } from './legacy'
import { CategoryView, Home, SendDialog } from './Pages'
import { ThumbRepo } from './repo'
import { ConflictDialog } from '../cloud-projects/ConflictDialog'
import { tr, useTx, type Phrase, type Vars } from './texts'
import s from './ThumbnailStudio.module.css'
import { copyImage } from '../../shared/lib/clipboard'
import { ExportQueuePanel } from '../../shared/export/ExportQueuePanel'
import { exportQueue } from '../../shared/export/queue'
import { popupOpen } from '../../shared/lib/popup'
import { useIsolatePopup } from '../isolate-subject/useIsolatePopup'

const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp'
const M_ID = (src: string) => src.slice(2) as AssetId

function download(b: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = name
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 60000)
}

/** Thumbnail Studio (TS-01–TS-19): kategorier, maler, editor, eksport og sikkerhetskopi. */
export default function ThumbnailStudio({ query, registerLifecycle }: ToolProps) {
  const tx = useTx()
  const t = useT()
  const lang = useLang()
  const services = useServices()
  // «Bruk i …» (SHR-02): eksporten lagres i Dine medier og åpnes i det andre verktøyet
  const sendTo = sendTargets('thumbnail-studio', 'image').map((tool) => ({ id: tool.id, label: t('share.useIn', { tool: t(toolTitleKey(tool.id)) }) }))
  const { files, auth, churchSettings, router } = services
  const ws = useWorkspace()
  const { assets, projects, settings, userId } = ws
  const authState = useStore(auth.state)
  const me = authState.status === 'ready' ? authState.me : null
  const langRef = useRef(lang)
  useEffect(() => {
    langRef.current = lang
  }, [lang])

  const fileTarget = useRef<AddTarget>({ mode: 'add' })
  // «Isoler motiv …»: popupen med hele Isolate Subject (kontrolleren når den gjennom en ref)
  const iso = useIsolatePopup()
  const isoOpen = useRef(iso.open)
  useEffect(() => {
    isoOpen.current = iso.open
  }, [iso.open])
  const fileInput = useRef<HTMLInputElement>(null)
  const [parts] = useState(() => {
    const images = new ImageCache(async (src) => {
      if (src.startsWith('m:')) return assets.open(M_ID(src)).catch(() => null)
      if (src.startsWith('ch:')) return files.blob(src.slice(3)).catch(() => null)
      return null
    })
    const renderer = new Renderer(images)
    const repo = new ThumbRepo(projects, settings)
    const cutout = new Cutout()
    const say = (p: Phrase, v?: Vars) => tr(langRef.current, p, v)
    let shared: SharedSetup<{ cats: unknown[] }> | null = null
    const c: ThumbController = new ThumbController({
      legacyDefaults: legacyDefaults(me),
      images, renderer, repo,
      pickFile(target) {
        fileTarget.current = target
        const f = fileInput.current
        if (f) {
          f.value = ''
          f.click()
        }
      },
      async putImage(file, name) {
        const a = await assets.register(file, { name })
        return `m:${a.id}`
      },
      async isolate(src, apply) {
        const m = src.startsWith('m:')
        const blob = m ? await assets.open(M_ID(src)).catch(() => null) : src.startsWith('ch:') ? await files.blob(src.slice(3)).catch(() => null) : null
        const a = m ? await assets.get(M_ID(src)).catch(() => null) : null
        if (blob) isoOpen.current(blob, (a?.name ?? 'bilde').replace(/\.[^.]+$/, ''), apply)
      },
      async toLocal(src) {
        if (src.startsWith('m:')) return src
        const blob = src.startsWith('ch:') ? await files.blob(src.slice(3)).catch(() => null) : null
        if (!blob) return null
        const a = await assets.register(blob, { name: 'bilde' + (blob.type === 'image/png' ? '.png' : '.jpg') })
        return `m:${a.id}`
      },
      async cutout(src, kind, onProgress) {
        const id = M_ID(src)
        const [a, blob] = await Promise.all([assets.get(id), assets.open(id)])
        const png = await cutout.run(blob, kind, onProgress)
        const d = await assets.derive(id, png, { name: 'cutout', params: { kind } }, 'thumbnail-studio', `${(a?.name ?? 'bilde').replace(/\.[^.]+$/, '')}-utklipp.png`)
        return `m:${d.id}`
      },
      cancelAi: () => cutout.cancel(),
      maskEdit: {
        // felles maskeredigering: original + maske fra utklippet, ny versjon i Dine medier, «Velg objekt» med SlimSAM
        async open(orig, cut) {
          const [o, k] = await Promise.all([assets.open(M_ID(orig)), assets.open(M_ID(cut))])
          return cutout.maskOf(o, k)
        },
        async save(orig, image, mask) {
          const id = M_ID(orig)
          const a = await assets.get(id)
          const png = await cutout.apply(image, mask)
          const d = await assets.derive(id, png, { name: 'cutout', params: { kind: 'edit' } }, 'thumbnail-studio', `${(a?.name ?? 'bilde').replace(/\.[^.]+$/, '')}-utklipp.png`)
          return `m:${d.id}`
        },
        select: (image, x, y) => cutout.select(image, x, y),
      },
      get shared() {
        return shared
      },
      // andre faner med Thumbnail Studio for samme bruker leser grunnoppsettene på nytt etter en lagring her
      catsBus: typeof BroadcastChannel === 'undefined' ? undefined : (() => {
        const ch = new BroadcastChannel('ml-thumbstudio-cats:' + String(userId ?? ''))
        return {
          post: () => ch.postMessage('cats'),
          listen: (fn: () => void) => {
            ch.onmessage = () => fn()
            return () => ch.close()
          },
        }
      })(),
      async shareImage(src) {
        const church = shared?.church
        if (!church) throw new Error('church')
        const blob = await assets.open(M_ID(src))
        const f = await files.upload(await fitUpload(blob, `Grunnoppsett${blob.type === 'image/png' ? '.png' : '.jpg'}`, { keepAlpha: true }), { churchId: church.id, folder: 'bilder' })
        return `ch:${f.id}`
      },
      // send mal til et medlem (TB-09177E): samme menighet som grunnoppsettene
      shares: {
            available: () => !!shared?.church && !!services.shares?.available(),
            peers: async () => (shared?.church && services.shares ? services.shares.peers(shared.church.id) : []),
            send: async (to, name, payload) => {
              if (!shared?.church || !services.shares) throw new Error('church')
              return services.shares.send(shared.church.id, to, name, payload)
            },
            incoming: async () => (services.shares ? services.shares.incoming() : []),
            respond: async (id, accept) => {
              if (!services.shares) throw new Error('shares')
              return services.shares.respond(id, accept)
            },
      },
      // menighetens delte maler (TB-A43E52): samme felles oppsett som grunnoppsettene, egen nøkkel
      sharedTpls: {
        available: () => !!shared?.church && churchSettings.available(),
        async list() {
          const ch = shared?.church
          if (!ch) return []
          // L6: listen kan fortsette i «thumbstudio:tpls-2», «-3» … når ett oppsett blir fullt (se services/shared-parts)
          const l = await listParted<SharedTpl>(churchSettings, ch.id, 'thumbstudio:tpls')
          return l.filter((x) => x && typeof x.id === 'string' && x.doc)
        },
        async mutate(fn) {
          const ch = shared?.church
          if (!ch) throw new Error('church')
          return mutateParted<SharedTpl>(churchSettings, ch.id, 'thumbstudio:tpls', fn)
        },
        by: () => (me ? displayName(me) : ''),
      },
      storage: { get: (k) => userStore.get(k), set: (k, v) => void userStore.set(k, v) },
      confirm: (p, v) => window.confirm(say(p, v)),
      askLeave: () => askLeave(langRef.current),
      prompt: (p, def) => window.prompt(say(p), def),
      t: say,
      onLocation: (loc, replace) => void router.navigate({ name: 'tool', tool: 'thumbnail-studio', query: { ...loc } }, { replace }),
    })
    const makeShared = (m: typeof me) => {
      if (!churchSettings.available() || shared) return
      shared = new SharedSetup<{ cats: unknown[] }>(churchSettings, m, 'thumbstudio:cats', {
        onRemote: (d, info) => c.applyShared(d, false, info.merged),
        onStatus: (st) => {
          if (st.state !== 'saving' && st.state !== 'saved') c.flashRaw(t(st.text, st.fields ? { fields: st.fields } : undefined))
        },
      })
    }
    return { images, renderer, cutout, c, makeShared }
  })
  const { c, images, renderer } = parts
  const S = useStore(c.state)
  const restoreInput = useRef<HTMLInputElement>(null)

  // Oppstart: kategorier, maler, import fra dagens app og menighetens grunnoppsett
  const [loc] = useState(() => ({ ...(query.cat ? { cat: query.cat } : {}), ...(query.tpl ? { tpl: query.tpl } : {}), ...(query.base ? { base: query.base } : {}) }))
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    parts.makeShared(me)
    void c.init(loc, () => importLegacyThumb(userId, assets, new ThumbRepo(projects, settings), settings))
  }, [parts, c, loc, me, userId, assets, projects, settings])

  useEffect(() => {
    registerLifecycle({
      save: async () => {
        await c.saveForUpdate()
        if (c.s.view === 'edit' && c.s.doc && c.s.dirty) throw new Error('unsaved')
      },
      isBusy: () => !!c.s.ai || c.s.expBusy,
      dispose: () => {
        c.dispose()
        parts.cutout.dispose()
        images.dispose()
      },
    })
  }, [registerLifecycle, c, parts, images])

  // Nettleserens tilbake/fram mellom start, kategori og mal
  const qCat = query.cat
  const qTpl = query.tpl
  const qBase = query.base
  useEffect(() => {
    void c.followLocation({ ...(qCat ? { cat: qCat } : {}), ...(qTpl ? { tpl: qTpl } : {}), ...(qBase ? { base: qBase } : {}) })
  }, [c, qCat, qTpl, qBase])

  // «Åpne i Thumbnail Studio» fra Dine medier / «Bruk i …» (?asset=…). Bildet tas imot én gang og forkastes bare hvis
  // verktøyet lukkes: Thumbnail skriver selv om adressen (kategori, mal), og brukeren kan velge en kategori før bildet er
  // hentet – da forsvant ?asset, og bildet ble stille borte.
  const assetParam = query.asset
  const mounted = useRef(true)
  const taken = useRef<string | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!assetParam || taken.current === assetParam) return
    taken.current = assetParam
    assets.open(assetParam as AssetId).then((b) => mounted.current && c.receive(b), () => undefined)
  }, [assetParam, assets, c])

  // Smal skjerm: enkel visning (bytte person, navn, tema og bakgrunn)
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 760px)')
    if (!mq) return
    const on = () => c.ui({ narrow: mq.matches, sel: null, multi: [] })
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [c])

  // Varsle før siden lukkes med ulagrede endringer
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (c.s.view === 'edit' && c.s.dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', before)
    // S-P-04: lukking/omlasting: ulagrede endringer i nødlageret (tilbys når malen åpnes igjen)
    const hide = () => {
      c.rescueNow()
    }
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('beforeunload', before)
      window.removeEventListener('pagehide', hide)
    }
  }, [c])

  // Tastatur (samme snarveier som dagens app) og innliming av bilder
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (popupOpen()) return
      const st = c.s
      // maskedialogen («Finjuster utklippet») og menyer har egne taster: malen bak skal ikke angre/slette samtidig
      if (st.view !== 'edit' || st.maskEdit || document.querySelector('[data-ctx-menu]')) return
      const tg = e.target as HTMLElement | null
      const typing = !!tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable)
      const mod = e.metaKey || e.ctrlKey
      const k = e.key
      if (mod && (k === 'z' || k === 'Z')) {
        if (typing) return
        e.preventDefault()
        if (e.shiftKey) c.redo()
        else c.undo()
        return
      }
      if (mod && k === 'y') {
        if (typing) return
        e.preventDefault()
        c.redo()
        return
      }
      if (st.cropId) {
        if (k === 'Escape') c.closeCrop(false)
        else if (k === 'Enter') {
          e.preventDefault()
          c.closeCrop(true)
        }
        return
      }
      if (mod && !e.altKey && (k === 's' || k === 'S')) {
        // som «Lagre mal»: en mal som finnes, lagres rett over; en ny får navn i dialogen
        e.preventDefault()
        if (st.exp || st.save || st.newOpen || st.picker) return
        if (st.baseEdit) void c.saveBase()
        else if (st.tplId) void c.doSave('over')
        else c.ui({ save: true })
        return
      }
      if (typing || st.exp || st.save || st.newOpen || st.picker) return
      if (k === 'Escape' && (st.ctx || st.viewMenu || st.lcOpen)) {
        c.ui({ ctx: null, viewMenu: false, lcOpen: false, lcDraft: null })
        return
      }
      if (mod && !e.altKey && (k === 'c' || k === 'C' || k === 'x' || k === 'X')) {
        if (String(window.getSelection?.() ?? '')) return
        if (c.copyLayers(k === 'x' || k === 'X')) e.preventDefault()
        return
      }
      // Ctrl/⌘+V avgjøres i innlimingen under: det som ble kopiert sist (lag her, eller et bilde et annet sted)
      if (mod && (k === 'v' || k === 'V')) return
      if (mod && !e.altKey && (k === 'a' || k === 'A')) {
        e.preventDefault()
        c.selectAll()
        return
      }
      if (mod && !e.altKey && (k === 'g' || k === 'G')) {
        e.preventDefault()
        if (e.shiftKey) c.ungroup()
        else c.group()
        return
      }
      // visning (som i Figma: Shift+1 tilpass, Shift+0 100 %; + / − zoom; 0 tilpass). Ikke Ctrl+± / Ctrl+0: nettleserens zoom
      if (!mod && !e.altKey && (k === '0' || k === '+' || k === '=' || k === '-' || k === '_' || (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit0')))) {
        e.preventDefault()
        if (k === '+' || k === '=') c.zoomIn()
        else if (k === '-' || k === '_') c.zoomOut()
        else c.setZoom(1)
        return
      }
      const id = st.sel
      if (!id) return
      if (e.shiftKey && !mod && !e.altKey && /^[hHvV]$/.test(k)) {
        e.preventDefault()
        c.flipSel(k === 'V' || k === 'v' ? 'y' : 'x')
        return
      }
      const l = c.layer(id)
      if (!l) return
      const grp = st.multi.length > 1
      if (k === 'Delete' || k === 'Backspace') {
        e.preventDefault()
        if (grp) c.delGroup()
        else if (st.barSel === id && l.type === 'text' && l.bar) {
          c.setL(id, { bar: false })
          c.ui({ barSel: null })
        } else c.delLayer(id)
      } else if (k === 'Escape') c.ui({ sel: null, multi: [] })
      else if (mod && (k === 'd' || k === 'D')) {
        e.preventDefault()
        c.dupSel()
      } else if (/^Arrow/.test(k) && !l.lock) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0
        const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0
        if (grp) c.moveGroup(dx, dy)
        else c.setL(id, { x: l.x + dx, y: l.y + dy }, `nudge:${id}`)
      }
    }
    const paste = (e: ClipboardEvent) => {
      if (popupOpen()) return
      const st = c.s
      if (st.exp || st.save || st.newOpen || st.picker || st.maskEdit || st.cropId || document.querySelector('[data-ctx-menu]')) return
      const got = st.view === 'edit' ? readPasteText(e, c.clipStamp()) : readPaste(e, null)
      if (!got) return
      e.preventDefault()
      if (got === 'own') c.pasteLayers(null)
      else if (!(got instanceof File)) c.addPastedText(got.text)
      else c.receive(got)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('paste', paste)
    }
  }, [c])

  const pickFile = (target: AddTarget) => {
    c.openPicker('file', target)
  }

  async function doBackup() {
    if (c.s.backupBusy) return
    c.setBackupBusy(true)
    try {
      const b = await backup(c.s.cats, c.s.tpls, (src) => (src.startsWith('m:') ? assets.open(M_ID(src)) : Promise.resolve(null)))
      download(b, `thumbnail-studio-${new Date().toISOString().slice(0, 10)}.json`)
      c.flash('Sikkerhetskopien er lastet ned.')
    } catch {
      c.flash('Klarte ikke å lage sikkerhetskopien.')
    }
    c.setBackupBusy(false)
  }

  async function doRestore(f: File) {
    // en fil som ikke er en sikkerhetskopi, avvises før spørsmålet om å erstatte alt
    let isJson = false
    try {
      isJson = typeof JSON.parse(await f.text()) === 'object'
    } catch {
      /* ikke JSON */
    }
    if (!isJson) {
      c.flash('Filen kunne ikke leses. Velg en sikkerhetskopi fra Thumbnail Studio.')
      return
    }
    if (!window.confirm(tx('Gjenopprette fra filen? Kategoriene og malene i denne nettleseren blir erstattet.'))) return
    try {
      const r = await restore(f, async (blob, key) => {
        const a = await assets.register(blob, { name: `thumbnail-${key}` })
        return `m:${a.id}`
      })
      await c.replaceAll(r.cats, r.tpls)
      c.flash('Gjenopprettet: {cats} kategorier og {tpls} maler.', { cats: r.cats.length, tpls: r.tpls.length })
    } catch {
      c.flash('Filen kunne ikke leses. Velg en sikkerhetskopi fra Thumbnail Studio.')
    }
  }

  // «Send til menighet»: plakaten lages med valgt oppløsning/format og sendes til menighetens innboks
  const [sendChurch, setSendChurch] = useState(false)

  async function doExport() {
    c.setExpBusy(true)
    try {
      // gjennom eksportkøen: én tung eksport om gangen, med avbryt og nytt forsøk i køpanelet
      const name = c.exportName()
      const b = await exportQueue.run({
        name, format: S.expFmt.toUpperCase(),
        task: async (ctx) => {
          const r = await c.exportBlob({ signal: ctx.signal, onProgress: ctx.progress })
          if (c.exportName(r) !== name) {
            ctx.rename(c.exportName(r))
            ctx.note(tr('no', 'Nettleseren kan ikke lage WebP. Filen ble lagret som PNG.'))
          }
          return r
        },
      })
      const fell = c.exportName(b) !== name
      download(b, c.exportName(b))
      c.setExpBusy(false)
      c.closeExport()
      if (fell) c.flash('Nettleseren kan ikke lage WebP. Filen ble lagret som PNG.')
      else c.flash('Lastet ned · {size}', { size: `${(b.size / 1048576).toFixed(1).replace('.', lang === 'en' ? '.' : ',')} MB` })
    } catch (e) {
      c.setExpBusy(false)
      c.flash(e instanceof DOMException && e.name === 'AbortError' ? 'Eksporten ble avbrutt.' : 'Eksporten feilet. Prøv 1080p eller JPG.')
    }
  }

  async function copyExport() {
    // utklippstavlen skrives straks i trykket (Safari), bildet lages mens den venter (shared/lib/clipboard)
    const r = await copyImage(() => c.exportBlob())
    c.flash(r === 'ok' ? 'Bildet er kopiert. Lim inn med Ctrl+V.' : 'Nettleseren tillot ikke kopiering.')
  }

  async function saveExportToMedia(to?: ToolId) {
    try {
      const b = await c.exportBlob()
      const a = await assets.register(b, { name: c.exportName(b), origin: { type: 'generated', tool: 'thumbnail-studio' } })
      if (to) void router.navigate({ name: 'tool', tool: to, query: { asset: a.id } })
      else c.flash('Bildet er lagret i Dine medier.')
    } catch {
      c.flash('Eksporten feilet. Prøv 1080p eller JPG.')
    }
  }

  const picker = S.picker
  return (
    <div className={s.tool} data-ts-view={S.ready ? S.view : 'loading'}>
      {!S.ready && <div className={s.loading}>{tx('LASTER …')}</div>}
      {iso.popup}
      {S.ready && S.view === 'home' && <Home c={c} S={S} tx={tx} onBackup={() => void doBackup()} onRestore={() => restoreInput.current?.click()} />}
      {S.ready && S.view === 'cat' && <CategoryView c={c} tx={tx} />}
      {S.ready && S.view === 'edit' && S.doc && <Editor c={c} S={S} tx={tx} images={images} renderer={renderer} pickFile={pickFile} />}

      {S.newOpen && <NewDialog c={c} S={S} tx={tx} />}
      {S.exp && <ExportDialog c={c} S={S} tx={tx} onDownload={() => void doExport()} onCopy={() => void copyExport()} onSaveMedia={(to) => void saveExportToMedia(to)} sendTo={sendTo}
        onSendChurch={services.parish ? () => { setSendChurch(true); c.closeExport() } : undefined} />}
      {sendChurch && <SendToChurch files={async () => {
        const b = await c.exportBlob()
        return [Object.assign(b, { name: c.exportName(b) })]
      }} onClose={() => setSendChurch(false)} />}
      {S.save && <SaveDialog c={c} S={S} tx={tx} />}
      {/* på mobil står køen i editoren, over ikonlinjen (Editor.tsx) */}
      {!(S.narrow && S.view === 'edit' && S.doc) && <ExportQueuePanel />}
      {S.cropId && <CropDialog c={c} S={S} tx={tx} images={images} />}
      {S.sendFor && <SendDialog c={c} S={S} tx={tx} />}
      {S.maskEdit && <MaskDialog c={c} S={S} tx={tx} />}
      {S.lcOpen && <LayoutDialog c={c} S={S} tx={tx} />}
      {S.ctx && <ContextMenu c={c} S={S} tx={tx} />}
      {picker?.kind === 'media' && (
        <AssetPicker kinds={['image']} onClose={() => c.closePicker()} onPick={(a) => void c.placeExisting(`m:${a.id}`, picker.target)} />
      )}
      {picker?.kind === 'cloud' && (
        <CloudPicker title={picker.target.mode === 'add' && picker.target.logo ? 'cloud.pickLogo' : 'cloud.pickImage'} start={picker.target.mode === 'add' && picker.target.logo ? 'ressurser' : 'faste'} dropbox
          onClose={() => c.closePicker()} onPick={(p) => {
            // Dropbox: bildet kopieres til Dine medier, så malen virker også uten Dropbox
            if (isDropboxRef(p.ref)) {
              c.closePicker()
              void c.addFile(new File([p.blob], p.name, { type: p.blob.type }), picker.target)
            } else void c.placeExisting(p.ref, picker.target)
          }} />
      )}
      {S.tsConflict && (
        // S-P-03: samme mal endret i en annen fane; mine er alt lagret som kopi
        <ConflictDialog title={tx('Endret både her og i en annen fane')} attr="ts"
          intro={tx('Den samme malen er endret både her og i en annen fane. Dine endringer er allerede lagret som en egen kopi («… (min versjon)»), så ingenting går tapt om fanen lukkes.')}
          note={tx('«Behold begge»: du fortsetter i kopien, og den andre fanens mal blir liggende. «Bruk mine»: dine endringer skrives over den andre fanens. «Bruk deres»: kopien slettes.')}
          items={S.tsConflict.map((x) => ({ key: x.copyId, tag: x.name, label: x.name }))}
          labels={{ both: tx('Behold begge'), mine: tx('Bruk mine'), theirs: tx('Bruk deres'), here: tx('Endret her'), there: tx('Endret der') }}
          onPick={(ch) => void c.resolveTsConflict(ch)} />
      )}
      {S.msg && <div className={s.toast} role="status">{S.msg.raw ? S.msg.p : tx(S.msg.p, S.msg.v)}</div>}
      <input ref={fileInput} type="file" hidden accept={IMAGE_TYPES} onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (f) void c.addFile(f, fileTarget.current)
        else c.clearPendingLink()
      }} />
      <input ref={restoreInput} type="file" hidden accept=".json,application/json" onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (f) void doRestore(f)
      }} />
    </div>
  )
}
