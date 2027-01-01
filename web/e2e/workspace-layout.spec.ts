import { expect, test, type Page } from '@playwright/test'

/** Editorene fyller vinduet under topplinjen (som Loop Studio): ingen siderulling, arbeidsflaten bruker høyden. */

const open: [string, (page: Page) => Promise<void>][] = [
  ['Photo Design', async (page) => { await page.goto('/app/photo-design'); await page.locator('[data-pd-lib-open]').click(); await page.locator('[data-tpl="photo"]').click(); await page.locator('[data-pd-view="edit"]').waitFor() }],
  ['Motion Design', async (page) => { await page.goto('/app/motion-design'); await page.getByRole('button', { name: 'Nytt prosjekt' }).click(); await page.locator('[data-format="wide"]').click(); await page.locator('[data-tpl="blank"]').click(); await page.locator('[data-md-canvas]').waitFor() }],
  ['Thumbnail Studio', async (page) => { await page.goto('/app/thumbnail-studio'); await page.getByRole('button', { name: /Søndagsmøte/ }).click(); await page.getByRole('button', { name: /Ny mal/ }).click(); await page.getByRole('dialog', { name: 'Ny mal' }).locator('[data-layout="base:main"]').click(); await page.locator('[data-ts-view="edit"]').waitFor() }],
  ['Mockups', async (page) => { await page.goto('/app/mockups?mockup=tv-wall'); await page.locator('[data-ml-workspace] canvas').first().waitFor({ timeout: 30_000 }) }],
  ['Loop Studio', async (page) => { await page.goto('/app/loop-studio'); await page.getByRole('link', { name: /Ukeprogram/ }).click(); await page.locator('[data-loop-canvas]').waitFor() }],
]

for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720]] as const) {
  test(`arbeidsflaten fyller ${w}×${h} uten siderulling`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'PC og bærbar; mobil har egne tester per verktøy')
    test.slow()
    await page.setViewportSize({ width: w, height: h })
    for (const [k, go] of open) {
      await go(page)
      // oppsettet (fonter, målinger) må ha satt seg før vi måler
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight), { message: `${k}: ingen loddrett siderulling` }).toBeLessThanOrEqual(h)
      const r = await page.evaluate(() => {
        const ws = document.querySelector('[data-ml-workspace]')?.getBoundingClientRect()
        const box = (q: string) => { const e = document.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } }
        return { sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, ws: ws ? { bottom: ws.bottom, h: ws.height } : null, credit: box('main > footer'), dock: box('[class*="_dock_"]'), back: box('a[class*="backPill"]') }
      })
      expect(r.sh, `${k}: ingen loddrett siderulling`).toBeLessThanOrEqual(h)
      expect(r.sw, `${k}: ingen vannrett siderulling`).toBeLessThanOrEqual(w)
      if (k === 'Loop Studio') continue
      expect(r.ws, `${k}: arbeidsflaten er merket`).not.toBeNull()
      expect(r.ws!.h, `${k}: bruker høyden (mellom topplinjen og bunnlinjen)`).toBeGreaterThan(h - 120)
      // verktøyutseendet: knappene til høyre og «← Media Lab» står på én smal linje over editoren, kreditten under den
      if (await page.locator('[data-ml-onebar]').count()) {
        // én menylinje: appens knapper står i verktøyets egen linje uten å dekke noe i den, og kreditten i statuslinjen
        const b = await page.evaluate(() => {
          const box = (e: Element | null | undefined) => { const x = e!.getBoundingClientRect(); return { left: x.left, right: x.right, top: x.top, bottom: x.bottom } }
          const btns = [...document.querySelectorAll('[data-ml-onebar] > header > button')].map(box)
          return { header: box(document.querySelector('[data-ml-onebar] > header')), menu: box(document.querySelector('[data-ml-tools] button')), first: Math.min(...btns.map((x) => x.left)), last: Math.max(...btns.map((x) => x.right)) }
        })
        expect(b.header.top, `${k}: menylinjen er øverst, med luft rundt`).toBe(8)
        expect(r.back!.bottom <= b.header.bottom && r.dock!.bottom <= b.header.bottom, `${k}: knappene står i menylinjen`).toBe(true)
        expect(b.menu.right, `${k}: «Verktøy» dekker ikke verktøyets knapper`).toBeLessThanOrEqual(b.first)
        expect(b.last, `${k}: «Eksporter» går klar av knappene til høyre`).toBeLessThanOrEqual(r.dock!.left)
        expect(r.credit && r.credit.top > h - 60 && r.credit.bottom <= h + 1, `${k}: «Design by …» står nederst`).toBe(true)
      } else if (await page.locator('[data-ml-workspace="pro"]').count()) {
        const top = await page.evaluate(() => document.querySelector('[data-ml-workspace]')!.getBoundingClientRect().top)
        for (const [name, b] of [['knappene til høyre', r.dock], ['«← Media Lab»', r.back]] as const) {
          expect(b && b.top >= 0 && b.bottom <= top + 1 && b.left >= 0 && b.right <= w, `${k}: ${name} står på linjen øverst`).toBe(true)
        }
        expect(r.back!.right, `${k}: ingen overlapp på linjen øverst`).toBeLessThan(r.dock!.left)
        expect(r.credit && r.credit.top >= r.ws!.bottom - 1 && r.credit.bottom <= h + 1, `${k}: «Design by …» står nederst`).toBe(true)
      } else {
      // bunnlinjen er der: kreditten under editoren, knappene i bunnlinjen og «← Media Lab» over editoren – ingen overlapp
      expect(r.credit, `${k}: «Design by …» vises`).not.toBeNull()
      expect(r.credit!.top, `${k}: kreditten ligger under editoren`).toBeGreaterThanOrEqual(r.ws!.bottom - 1)
      expect(r.credit!.bottom, `${k}: kreditten er innenfor vinduet`).toBeLessThanOrEqual(h + 1)
      expect(r.dock && r.dock.top >= r.ws!.bottom - 1, `${k}: knappene til høyre ligger i bunnlinjen`).toBe(true)
      expect(r.back && r.back.bottom <= r.ws!.bottom && r.back.bottom <= 60, `${k}: «← Media Lab» står i topplinjen`).toBe(true)
      }
      if (k === 'Motion Design') {
        const tl = await page.locator('[class*="tlWrap"]').boundingBox()
        const cv = await page.locator('[data-md-canvas]').boundingBox()
        expect(tl && tl.y + tl.height <= h, 'tidslinjen er synlig nederst').toBe(true)
        expect(cv && cv.height >= 180, 'forhåndsvisningen har plass').toBe(true)
      }
    }
  })
}

// Knappene i menylinjen kan trykkes: ingenting ligger oppå dem, heller ikke i et smalt vindu med alle appens runde knapper
// (som en Admin ser) eller når editoren står til høyre for sidelisten i Campaign Studio.
const bars: [string, (page: Page) => Promise<void>][] = [
  ['Photo Design med bakside', async (page) => {
    await open[0]![1](page)
    await page.getByRole('button', { name: /Legg til bakside|Lag bakside/ }).click()
    await expect(page.getByRole('button', { name: 'Bakside', exact: true }).last()).toBeVisible()
  }],
  ['Campaign Studio', async (page) => {
    await page.goto('/app/campaign-studio')
    await page.getByRole('button', { name: /Ny kampanje/ }).first().click()
    const d = page.getByRole('dialog', { name: 'Ny kampanje' })
    await d.locator('[data-cs-name]').fill('Sommerleir')
    await d.locator('[data-cs-gal^="library:"]').first().click()
    await page.locator('[data-cs-create-pages]').click()
    await page.locator('[data-cs-page]').first().waitFor()
    await page.locator('[data-cs-page]').first().locator('button').first().click()
    await page.locator('[data-cs-pages]').waitFor()
    await page.locator('[data-ml-onebar] [data-ml-artboard]').waitFor()
  }],
]
for (const [k, go] of bars) {
  test(`${k}: ingen knapper i menylinjen er dekket`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobil', 'gjelder menylinjen på PC')
    test.slow()
    await page.setViewportSize({ width: 1280, height: 720 })
    await go(page)
    await page.evaluate(() => { const dock = document.querySelector('[class*="_dock_"]')!; while (dock.children.length < 5) dock.append(dock.lastElementChild!.cloneNode(true)) })
    for (const width of [980, 1024, 1121, 1280, 1440]) {
      await page.setViewportSize({ width, height: 720 })
      await expect.poll(() => page.evaluate(() => {
        const all = [...document.querySelectorAll<HTMLElement>('[data-ml-onebar] > header button, [data-cs-pages], [data-ml-tools] button, a[class*="backPill"]')].filter((e) => e.offsetParent)
        return all.flatMap((e) => {
          const r = e.getBoundingClientRect()
          const ok = [0.15, 0.5, 0.85].every((f) => e.contains(document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2)))
          return ok ? [] : [e.textContent || e.title]
        })
      }), { message: `${k} ${width} px: dekkede knapper` }).toEqual([])
      await page.screenshot({ path: info.outputPath(`${width}.png`) })
    }
  })
}
