import type { Page } from '@playwright/test'

/**
 * De 165 eldre Photo-malene i galleriene i stedet for fotomalene. De vises ikke i appen lenger, men lagrede kampanjer og
 * prosjekter er laget med dem, så testene som passer på dem, kjører fortsatt på de samme malene.
 */
export async function oldTemplates(page: Page): Promise<void> {
  const swap = (from: RegExp, to: string) => page.route(from, async (r) => r.fulfill({ response: await r.fetch({ url: new URL(to, r.request().url()).href }) }))
  await swap(/\/engine\/templates\/foto\.json/, '/app/src/test/gamle-maler/photos.json?import')
  await swap(/\/shared\/suggest\/photo-catalog\.json/, '/app/src/test/gamle-maler/katalog.json?import')
}

/** Alle Photos egne, tegnede maler under «Start fra» (appen viser bare «Bilde med tittel»), for testene av dem og fargevalget. */
export async function drawnTemplates(page: Page): Promise<void> {
  await page.route(/\/photo-design\/engine\/templates\/index\.ts/, async (r) => {
    const res = await r.fetch()
    const all = ['card2', 'photo', 'bold', 'split', 'news', 'thanks', 'facts', 'staff', 'quote', 'verse', 'minimal', 'event', 'series', 'countdown', 'week', 'day', 'weekday', 'poster']
    const body = (await res.text()).replace(/START_TPLS = \[[^\]]*\]/, `START_TPLS = ${JSON.stringify(all)}`)
    await r.fulfill({ response: res, body })
  })
}
