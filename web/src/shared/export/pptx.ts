import { zipParts } from '../lib/zip'
import { contain } from './pages-pdf'

/**
 * PowerPoint-fil der hver side er ett bilde som fyller lysbildet, så det ser likt ut på alle maskiner uten at skriftene er
 * installert. Teksten på siden ligger som alternativ tekst (søk og skjermleser) og som notat.
 */
export interface SlideImage { jpeg: Uint8Array; w: number; h: number; name: string; text: string }

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] ?? c)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CT = 'application/vnd.openxmlformats-officedocument.presentationml'
const rels = (l: [string, string, string][]) => `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([id, t, to]) => `<Relationship Id="${id}" Type="${REL}/${t}" Target="${to}"/>`).join('')}</Relationships>`
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'

function theme(): string {
  const c = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const ln = `<a:ln w="9525">${fill}</a:ln>`
  const font = (n: string) => `<a:${n}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${n}>`
  return `${X}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="MediaLab"><a:themeElements><a:clrScheme name="MediaLab">${c('dk1', '000000')}${c('lt1', 'FFFFFF')}${c('dk2', '222222')}${c('lt2', 'EEEEEE')}${['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'].map((v, i) => c(`accent${i + 1}`, v)).join('')}${c('hlink', '0563C1')}${c('folHlink', '954F72')}</a:clrScheme><a:fontScheme name="MediaLab">${font('majorFont')}${font('minorFont')}</a:fontScheme><a:fmtScheme name="MediaLab"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${ln.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
}

/** `size` = den første sidens mål; lysbildet får samme form, 33,9 cm på den lengste siden. */
export function pptx(slides: readonly SlideImage[], size: { w: number; h: number }): Blob {
  const LONG = 12192000
  const k = LONG / Math.max(size.w, size.h)
  const cx = Math.round(size.w * k)
  const cy = Math.round(size.h * k)
  const enc = new TextEncoder()
  const files: { name: string; data: Uint8Array }[] = []
  const add = (name: string, data: string | Uint8Array) => files.push({ name, data: typeof data === 'string' ? enc.encode(data) : data })
  const part = (path: string, type: string) => `<Override PartName="/ppt/${path}" ContentType="${CT}.${type}+xml"/>`
  const N = slides.map((_, i) => i + 1)
  add('[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/>${part('presentation.xml', 'presentation.main')}${part('slideMasters/slideMaster1.xml', 'slideMaster')}${part('slideLayouts/slideLayout1.xml', 'slideLayout')}${part('notesMasters/notesMaster1.xml', 'notesMaster')}${[1, 2].map((n) => `<Override PartName="/ppt/theme/theme${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`).join('')}${N.map((n) => part(`slides/slide${n}.xml`, 'slide') + part(`notesSlides/notesSlide${n}.xml`, 'notesSlide')).join('')}</Types>`)
  add('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]))
  add('ppt/presentation.xml', `${X}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${N.map((n) => `<p:sldId id="${255 + n}" r:id="rId${n + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`)
  add('ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'notesMaster', 'notesMasters/notesMaster1.xml'], ['rId3', 'theme', 'theme/theme1.xml'], ...N.map((n): [string, string, string] => [`rId${n + 3}`, 'slide', `slides/slide${n}.xml`])]))
  add('ppt/theme/theme1.xml', theme())
  add('ppt/theme/theme2.xml', theme())
  add('ppt/slideMasters/slideMaster1.xml', `${X}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld>${MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`)
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]))
  add('ppt/slideLayouts/slideLayout1.xml', `${X}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Tom"><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]))
  add('ppt/notesMasters/notesMaster1.xml', `${X}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld>${MAP}</p:notesMaster>`)
  add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme2.xml']]))
  slides.forEach((s, i) => {
    const n = i + 1
    const b = contain(s.w, s.h, 0, 0, cx, cy)
    const r = Math.round
    add(`ppt/media/image${n}.jpeg`, s.jpeg)
    add(`ppt/slides/slide${n}.xml`, `${X}<p:sld ${NS}><p:cSld name="${esc(s.name)}"><p:spTree>${TREE}<p:pic><p:nvPicPr><p:cNvPr id="2" name="${esc(s.name)}" descr="${esc(s.text || s.name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${r(b.x)}" y="${r(b.y)}"/><a:ext cx="${r(b.w)}" cy="${r(b.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    add(`ppt/slides/_rels/slide${n}.xml.rels`, rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', `../media/image${n}.jpeg`], ['rId3', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]]))
    const paras = s.text.split('\n').map((l) => `<a:p><a:r><a:rPr lang="nb-NO"/><a:t>${esc(l)}</a:t></a:r></a:p>`).join('')
    add(`ppt/notesSlides/notesSlide${n}.xml`, `${X}<p:notes ${NS}><p:cSld><p:spTree>${TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notat"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`)
    add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${n}.xml`]]))
  })
  return new Blob(zipParts(files, new Date(), true) as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
}
