// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { claimClipboard, newStamp, readPaste } from './app-clipboard'
import { osKeys } from '../ui/shortcuts'

const TYPE = 'application/x-medialab'
const img = new File(['x'], 'bilde.png', { type: 'image/png' })
function paste(o: { stamp?: string; image?: boolean; text?: string }): ClipboardEvent {
  const e = new Event('paste', { cancelable: true }) as unknown as ClipboardEvent
  Object.defineProperty(e, 'clipboardData', {
    value: {
      getData: (t: string) => (t === TYPE ? (o.stamp ?? '') : (o.text ?? '')),
      items: o.image ? [{ kind: 'file', type: 'image/png', getAsFile: () => img }] : [],
    },
  })
  return e
}
afterEach(() => { document.body.innerHTML = '' })

describe('utklippstavlen: det som ble kopiert sist, limes inn', () => {
  it('merket til appens eget utklipp gir «own», et nyere bilde gir bildet', () => {
    expect(readPaste(paste({ stamp: 'a' }), 'a')).toBe('own')
    expect(readPaste(paste({ image: true }), 'a')).toBe(img)
    expect(readPaste(paste({ image: true }), null)).toBe(img)
  })
  it('noe kopiert i et annet verktøy sist, limer ikke inn noe eldre herfra', () => {
    expect(readPaste(paste({ stamp: 'side:1' }), 'lag:1')).toBeNull()
  })
  it('sperret utklippstavle (ikke noe merke): appens eget utklipp brukes', () => {
    expect(readPaste(paste({}), 'a')).toBe('own')
    expect(readPaste(paste({}), null)).toBeNull()
  })
  it('et tekstfelt med fokus beholder innlimingen, men en avkrysningsboks stopper den ikke', () => {
    document.body.innerHTML = '<input id="t"><input id="c" type="checkbox">'
    document.querySelector<HTMLElement>('#t')?.focus()
    expect(readPaste(paste({ stamp: 'a' }), 'a')).toBeNull()
    document.querySelector<HTMLElement>('#c')?.focus()
    expect(readPaste(paste({ stamp: 'a' }), 'a')).toBe('own')
  })
  it('merkene er ulike, og manglende execCommand kaster ikke', () => {
    expect(newStamp('x')).not.toBe(newStamp('x'))
    expect(() => claimClipboard('a', 'tekst')).not.toThrow()
    expect(document.querySelector('textarea')).toBeNull()
  })
})

it('tastene vises for maskinen brukeren har', () => {
  expect(osKeys('⌘D: dupliser', false)).toBe('Ctrl+D: dupliser')
  expect(osKeys('Gjør om (⇧⌘Z)', false)).toBe('Gjør om (Ctrl+Shift+Z)')
  expect(osKeys('Gjør om (Ctrl+Shift+Z)', true)).toBe('Gjør om (⇧⌘Z)')
})
