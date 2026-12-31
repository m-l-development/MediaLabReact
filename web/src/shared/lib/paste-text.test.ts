// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { readPasteText } from './app-clipboard'
import { cleanPasted, fitPasted, wrapLines } from './paste-text'

const img = new File(['x'], 'b.png', { type: 'image/png' })
const paste = (d: Record<string, string>, image = false) => {
  const e = new Event('paste', { cancelable: true }) as unknown as ClipboardEvent
  Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: [...Object.keys(d), ...(image ? ['Files'] : [])], items: image ? [{ kind: 'file', type: 'image/png', getAsFile: () => img }] : [] } })
  return e
}

describe('tekst limt inn utenfra', () => {
  it('ren tekst blir tekst, et eldre lag i appen limes ikke inn i stedet', () => {
    expect(readPasteText(paste({ 'text/plain': 'Hei  \r\nalle ' }), 'lag')).toEqual({ text: 'Hei\nalle' })
    expect(readPasteText(paste({ 'text/plain': '  ' }), null)).toBeNull()
  })
  it('eget lag går foran teksten som følger det', () => {
    expect(readPasteText(paste({ 'application/x-medialab': 'lag', 'text/plain': 'x' }), 'lag')).toBe('own')
  })
  it('Word legger ved et bilde av teksten: teksten gjelder; bilde fra nettside eller fil gir bildet', () => {
    expect(readPasteText(paste({ 'text/plain': 'Hei', 'text/html': '<p>Hei</p>' }, true), null)).toEqual({ text: 'Hei' })
    expect(readPasteText(paste({ 'text/html': '<img>' }, true), null)).toBe(img)
    expect(readPasteText(paste({ 'text/plain': 'https://eksempel.no/a.png', 'text/html': '<img>' }, true), null)).toBe(img)
    expect(readPasteText(paste({ 'text/plain': 'bilde.png' }, true), null)).toBe(img)
  })
  it('lang tekst deles i linjer og får plass i bildet; ingen ord går tapt', () => {
    const s = cleanPasted('Velkommen til gudstjeneste på søndag klokken elleve. '.repeat(12))
    const f = fitPasted(s, 1080, 1080)
    expect(f.text.replace(/\s+/g, ' ')).toBe(s)
    const l = f.text.split('\n')
    expect(Math.max(...l.map((x) => x.length)) * f.size * 0.6).toBeLessThanOrEqual(1080 * 0.9 + 1)
    expect(l.length * f.size * 1.15).toBeLessThanOrEqual(1080 * 0.9 + 1)
    expect(wrapLines('kort', 24)).toBe('kort')
    expect(cleanPasted('a'.repeat(5000)).length).toBe(2000)
  })
  it('en fil som ikke er et bilde, blir ikke tekst; et tegn deles aldri i to', () => {
    expect(readPasteText(paste({ 'text/plain': 'rapport.pdf', Files: '' }), null)).toBe(null)
    expect(cleanPasted('a'.repeat(1999) + '😀')).toBe('a'.repeat(1999))
  })
})
