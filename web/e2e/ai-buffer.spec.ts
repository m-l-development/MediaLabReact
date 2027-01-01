import { expect, test } from '@playwright/test'

/** Svarer serveren med innloggingssiden i stedet for modellen, skal siden ikke huskes som modellen neste gang. */
test('utklipp: en feil side huskes ikke som modellen for mennesker', async ({ page }, info) => {
  test.skip(info.project.name === 'mobil', 'samme kode på mobil')
  let bad = true
  let asked = 0
  await page.context().route('**/app/ai/personer-1.onnx', async (r) => {
    asked++
    if (!bad) return r.continue()
    return r.fulfill({ headers: { 'cache-control': 'no-store', 'content-type': 'text/html' }, body: '<!doctype html><title>Logg inn</title>' })
  })
  await page.goto('/app/')
  const load = () => page.evaluate(async () => {
    const path = '/app/src/features/isolate-subject/engine/segmenter.ts'
    const ai = '/app/src/services/ai/transformers.ts'
    const { Segmenter } = await import(/* @vite-ignore */ path) as { Segmenter: new () => { loadPeople(t: unknown, pct: () => void): Promise<unknown> } }
    const { loadTransformers } = await import(/* @vite-ignore */ ai) as { loadTransformers: () => Promise<unknown> }
    return new Segmenter().loadPeople(await loadTransformers(), () => undefined).then(() => 'ok', () => 'feil')
  })
  expect(await load()).toBe('feil')
  // neste besøk, innlogget igjen
  bad = false
  await page.reload()
  expect(await load()).toBe('ok')
  expect(asked).toBe(2)
  // og en riktig modell huskes
  expect(await load()).toBe('ok')
  expect(asked).toBe(2)
})
