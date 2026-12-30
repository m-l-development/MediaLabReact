import { pasteElsewhere, pastedImage } from './paste'
import { cleanPasted } from './paste-text'

/**
 * Appens egen utklippstavle (lag, sider, slides, klipp) sammen med systemets. Når noe kopieres i appen, legges et merke på
 * systemets utklippstavle. Kopierer brukeren et bilde et annet sted etterpå, er merket borte, og Ctrl/⌘+V gir bildet – ikke
 * laget som ble kopiert før. Innholdet selv ligger i appen; merket sier bare hva som ble kopiert sist.
 */
const TYPE = 'application/x-medialab'
let seq = 0
/** Kom det siste merket på systemets utklippstavle (også fra før omlasting)? Da betyr et manglende merke at noe nyere er kopiert et annet sted. */
let written = true

export const newStamp = (kind: string): string => `${kind}:${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 7)}`

/** Skriver merket (og eventuell tekst til andre programmer). Må kalles i selve tastetrykket eller klikket. */
export function claimClipboard(stamp: string, text = ''): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
  let ok = false
  written = false
  const on = (e: ClipboardEvent) => {
    if (!e.clipboardData) return
    e.clipboardData.setData(TYPE, stamp)
    if (text) e.clipboardData.setData('text/plain', text)
    e.preventDefault()
    e.stopImmediatePropagation()
    ok = true
  }
  document.addEventListener('copy', on, true)
  try {
    document.execCommand('copy')
    if (!ok) {
      // Safari kopierer bare når noe er merket: et skjult felt et øyeblikk, og fokus tilbake dit det var
      const back = document.activeElement
      const t = document.createElement('textarea')
      t.value = ' '
      t.setAttribute('readonly', '')
      t.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
      document.body.append(t)
      t.select()
      document.execCommand('copy')
      t.remove()
      if (back instanceof HTMLElement && back !== document.body) back.focus({ preventScroll: true })
    }
  } catch {
    // utklippstavlen er sperret: innliming i appen virker likevel
  } finally {
    document.removeEventListener('copy', on, true)
  }
  written = ok
  return ok
}

/** Merket på utklippstavlen i en innliming: hva som ble kopiert sist i appen (null = noe utenfra). */
export const pasteStamp = (e: ClipboardEvent): string | null => e.clipboardData?.getData?.(TYPE) || null

/**
 * Hva en innliming gjelder: 'own' (det som ble kopiert her), et bilde utenfra, eller null (noe annet, eller et felt eller en
 * dialog har fokus). `stamp` er merket til det verktøyet har kopiert, eller null når det ikke har noe.
 */
export function readPaste(e: ClipboardEvent, stamp: string | null): 'own' | File | null {
  if (pasteElsewhere(e)) return null
  const last = pasteStamp(e)
  // kopiert i et annet verktøy sist (f.eks. en kampanjeside): ikke lim inn noe eldre herfra
  if (last) return last === stamp ? 'own' : null
  const img = pastedImage(e)
  if (img) return img
  // noe nyere uten bilde (f.eks. tekst fra Word) ligger der: ikke lim inn det gamle. Er tavlen sperret eller tom, brukes appens eget.
  if (written && e.clipboardData?.types?.length) return null
  return stamp ? 'own' : null
}

/**
 * Som readPaste, for verktøy som også tar imot tekst utenfra. Word, Excel o.l. legger både tekst og et bilde av teksten på
 * utklippstavlen: da gjelder teksten. Et bilde fra en nettside eller en fil gir bildet.
 */
export function readPasteText(e: ClipboardEvent, stamp: string | null): 'own' | File | { text: string } | null {
  const got = readPaste(e, stamp)
  if (got === 'own' || pasteElsewhere(e) || pasteStamp(e)) return got
  const types = [...(e.clipboardData?.types ?? [])]
  // en fil som ikke er et bilde (PDF o.l.): teksten er bare filnavnet
  if (!got && types.includes('Files') && !types.includes('text/html')) return null
  const text = cleanPasted(e.clipboardData?.getData?.('text/plain') ?? '')
  if (got && !(text && !/^https?:\/\/\S+$/.test(text) && types.includes('text/html'))) return got
  return text ? { text } : null
}
