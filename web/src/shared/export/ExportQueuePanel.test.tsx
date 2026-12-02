import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ExportQueuePanel } from './ExportQueuePanel'
import { createExportQueue } from './queue'

describe('ExportQueuePanel', () => {
  it('er skjult uten jobber, viser status og kan avbryte og prøve igjen', async () => {
    const q = createExportQueue({ doneTtl: 0 })
    const { container } = render(<ExportQueuePanel queue={q} />)
    expect(container.innerHTML).toBe('')
    await act(async () => {
      q.add({ name: 'plakat-4k.tiff', format: 'TIFF', task: () => new Promise(() => undefined) })
    })
    expect(screen.getByText('plakat-4k.tiff')).toBeTruthy()
    expect(container.querySelector('[data-export-job="running"]')).toBeTruthy()
    await act(async () => fireEvent.click(container.querySelector('[data-export-cancel]') as Element))
    expect(container.querySelector('[data-export-job="canceled"]')).toBeTruthy()
    expect(container.querySelector('[data-export-retry]')).toBeTruthy()
  })
})
