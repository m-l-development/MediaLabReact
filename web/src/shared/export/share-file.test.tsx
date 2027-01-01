import { act } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { offerShare } from './share-file'

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'
const png = () => new Blob(['x'], { type: 'image/png' })
const button = (k: string) => document.querySelector<HTMLButtonElement>(`[data-ml-share-pick="${k}"]`)

function device(ua: string, share: (d: ShareData) => Promise<void> = () => Promise.resolve()) {
  vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: 5, share, canShare: () => true })
}

const press = (k: string) => act(async () => { button(k)?.click(); await Promise.resolve() })

describe('lagre i Bilder på iPhone', () => {
  afterEach(async () => {
    await press('close')
    vi.unstubAllGlobals()
  })

  it('andre enheter og andre filtyper laster ned som før', () => {
    device('Mozilla/5.0 (Windows NT 10.0) Chrome/140')
    expect(offerShare(png(), 'a.png', () => undefined)).toBe(false)
    device(PHONE)
    expect(offerShare(new Blob(['x'], { type: 'application/zip' }), 'a.zip', () => undefined)).toBe(false)
  })

  it('samler flere filer og deler dem sammen', async () => {
    const share = vi.fn<(d: ShareData) => Promise<void>>(() => Promise.resolve())
    device(PHONE, share)
    await act(async () => {
      expect(offerShare(png(), 'a.png', () => undefined)).toBe(true)
      expect(offerShare(png(), 'b.png', () => undefined)).toBe(true)
    })
    await press('share')
    expect(share.mock.calls[0]?.[0].files?.map((f) => f.name)).toEqual(['a.png', 'b.png'])
    expect(button('share')).toBeNull()
  })

  it('lukket delingsmeny mister ikke filen, og vanlig nedlasting virker', async () => {
    const save = vi.fn()
    device(PHONE, () => Promise.reject(Object.assign(new Error('lukket'), { name: 'AbortError' })))
    await act(async () => { offerShare(png(), 'a.png', save) })
    await press('share')
    expect(button('file')).not.toBeNull()
    await press('file')
    expect(save).toHaveBeenCalledOnce()
    expect(button('file')).toBeNull()
  })
})
