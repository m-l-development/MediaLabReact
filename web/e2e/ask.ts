import type { Page } from '@playwright/test'

/** Appens egne vinduer (shared/ui/dialogs.ts), med samme grep som Playwrights `Dialog`. */
export interface Ask { type(): string; message(): string; accept(value?: string): Promise<void>; dismiss(): Promise<void> }
type Handler = (d: Ask) => unknown

const pages = new WeakMap<Page, { once: Handler[]; on: Handler | null }>()

function of(page: Page) {
  const had = pages.get(page)
  if (had) return had
  const q: { once: Handler[]; on: Handler | null } = { once: [], on: null }
  pages.set(page, q)
  void (async () => {
    const box = page.locator('dialog[data-ml-ask]')
    while (!page.isClosed()) {
      await box.waitFor({ timeout: 0 })
      const h = q.once.shift() ?? q.on
      if (!h) { await page.waitForTimeout(50); continue }
      const kind = await box.getAttribute('data-ml-ask')
      const text = (await box.locator('h2, p').allInnerTexts()).join('\n\n')
      const id = await box.getAttribute('aria-labelledby')
      let done: Promise<void> | null = null
      h({
        type: () => (kind === 'text' ? 'prompt' : kind ?? ''),
        message: () => text,
        accept: (v) => (done = (async () => {
          if (v !== undefined && kind === 'text') await box.locator('input').fill(v)
          await box.locator('[data-ml-ask-ok]').click()
        })()),
        dismiss: () => (done = box.locator(kind === 'alert' ? '[data-ml-ask-ok]' : '[data-ml-ask-no]').click()),
      })
      await done
      await page.locator(`dialog[aria-labelledby="${id}"]`).waitFor({ state: 'detached', timeout: 0 })
    }
  })().catch(() => undefined) // siden er lukket
  return q
}

/** Svarer på neste spørsmål. */
export function onceAsk(page: Page, h: Handler): void {
  of(page).once.push(h)
}

/** Svarer på alle spørsmål, også nettleserens eget ved lukking av siden. */
export function onAsk(page: Page, h: Handler): void {
  of(page).on = h
  page.on('dialog', (d) => void h(d))
}

/** Spørsmålet er besvart og vinduet borte. Brukes når testen ellers går videre før svaret er gitt. */
export async function answered(page: Page): Promise<void> {
  await page.locator('dialog[data-ml-ask]').waitFor({ state: 'detached' })
}

/** Forkaster ulagrede endringer fra et tidligere besøk, og lar siden lukkes eller lastes på nytt. */
export function discardUnsaved(page: Page): void {
  onAsk(page, (d) => void (d.type() === 'beforeunload' ? d.accept() : d.dismiss()))
}
