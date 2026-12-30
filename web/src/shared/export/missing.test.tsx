import { render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MissingNotice } from './MissingNotice'
import { missingFonts, nameList } from './missing'

describe('F-10: kontroll før eksport', () => {
  it('samler like navn og korter av lange lister', () => {
    expect(nameList(['Bilde', 'Person', 'Bilde'])).toBe('Bilde (2), Person')
    expect(nameList(['a', 'b', 'c', 'd'], 2)).toBe('a, b … +2')
  })

  it('melder bare biblioteksfonter som ikke lar seg laste, én gang per font', async () => {
    const load = vi.fn((name: string) => Promise.resolve(name !== 'Anton'))
    const list = [{ font: 'Anton', weight: 400 }, { font: 'Anton', weight: 700 }, { font: 'Archivo' }, { font: 'Helvetica' }]
    expect(await missingFonts(list, load)).toEqual(['Anton'])
    expect(load).not.toHaveBeenCalledWith('Helvetica', expect.anything(), expect.anything())
  })

  it('viser ingenting når alt er på plass, og hvert funn for seg når noe mangler', async () => {
    const ok = render(<MissingNotice missing={{ empty: [], lost: [] }} fonts={[]} />)
    expect(ok.container.textContent).toBe('')
    ok.unmount()
    // testmiljøet har ingen fonter å laste (document.fonts mangler), så biblioteksfonten meldes
    const { container } = render(<MissingNotice missing={{ empty: ['Bilde'], lost: ['Logo'] }} fonts={[{ font: 'Anton' }]} />)
    expect(container.querySelector('[data-export-empty]')?.textContent).toContain('Bilde')
    expect(container.querySelector('[data-export-lost]')?.textContent).toContain('Logo')
    await waitFor(() => expect(container.querySelector('[data-export-fonts]')?.textContent).toContain('Anton'))
  })
})
