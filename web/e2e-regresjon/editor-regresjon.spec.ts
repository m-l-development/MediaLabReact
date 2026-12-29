import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

/**
 * Regresjonsporten for editoren, del 2 av 2 (EDITOR trinn 0, plan/editor.md §6; del 1 er src/features/editor-regresjon.test.ts).
 *
 * 1. Gjengivelse: alle Photo-maler (165 + Photos egne), alle Thumbnail-maler (211 + oppsett og grunnoppsett) og de lagrede
 *    referansedokumentene (NORDLYS RAMMEN, 10 dokumenter der fontpopupen er brukt) tegnes med appens egne renderere i
 *    skala 1 og 0,25, og hvert lag alene i skala 0,5. SHA-256 per dokument og per lag sammenlignes med fasiten
 *    (fixtures/render-baseline.json, per nettleser og plattform). Krav: 0 avvik. Ved avvik sier rapporten hvilke maler og
 *    hvilke lag (data endret og/eller tegning endret), og med REG_REF_DIR lages avvikskart.
 * 2. Vakt: ingen endring i Motion, Loop eller components/fontpicker mot grenen porten startet fra.
 * 3. (REG_MALING=1) Måling: flytter eldre Thumbnail-tekst seg når fontpopupen gir laget en stil (plan A4)?
 *
 * Ny fasit (bare etter godkjent endring av malenes utseende, f.eks. V6): REG_UPDATE=1.
 */
/** Det spesifikasjonen bruker fra src/test/regresjon/harness.ts (lastes i nettleseren; typene står her, så tsconfig.node ikke må kompilere appen). */
type Kind = 'photo' | 'thumb'
interface CaseHash { key: string; kind: Kind; w: number; h: number; s1: string; s025: string; layers: { i: number; name: string; type: string; data: string; px: string }[]; png?: string; settle: number; first?: string }
interface Shift { key: string; i: number; name: string; dx: number; dy: number; dTop: number; dBottom: number; dh: number; empty: boolean }
interface Harness {
  hashRange(R: unknown[], from: number, to: number, o: { png?: boolean; pngFull?: boolean; layerScale?: number; only?: string; layerPx?: boolean }): Promise<{ total: number; items: CaseHash[] }>
  cases(R: unknown[]): Promise<{ key: string; kind: Kind }[]>
  hashCase(c: unknown, o: { layerScale?: number; layerPx?: boolean }): Promise<CaseHash>
  diffMap(a: string, b: string): Promise<{ url: string; share: number; maxD: number }>
  probe(): Promise<string>
  classify(a: string, b: string): Promise<{ verdict: 'lik' | 'ufarlig' | 'reell'; ulike: number; overTerskel: number; maksAvvik: number; maksFlate: number }>
  thumbShift(from: number, to: number): Promise<{ total: number; items: Shift[] }>
}

const FIX = path.join(import.meta.dirname, 'fixtures')
const BASELINE = path.join(FIX, 'render-baseline.json')
const UPDATE = process.env.REG_UPDATE === '1'
const BATCH = 12
/** REG_ONLY=<regex på nøkkelen> tegner og sammenligner bare disse dokumentene (f.eks. '^photo:00[17]$'). */
const ONLY = process.env.REG_ONLY || ''

type Ref = { key: string; kind: Kind; doc: unknown }
type Row = [w: number, h: number, s1: string, s025: string, layers: [name: string, type: string, data: string, px: string][]]
interface Baseline { meta: Record<string, string>; env: Record<string, Record<string, Row>> }

const refs = (): Ref[] => [
  ...(JSON.parse(fs.readFileSync(path.join(FIX, 'nordlys-rammen.json'), 'utf8')) as Ref[]),
  ...(JSON.parse(fs.readFileSync(path.join(FIX, 'popup-dokumenter.json'), 'utf8')) as Ref[]),
]

const fname = (key: string) => key.replace(/[^\w.-]+/g, '_') + '.png'
const toRow = (c: CaseHash): Row => [c.w, c.h, c.s1, c.s025, c.layers.map((l) => [l.name, l.type, l.data, l.px])]

async function hashAll(page: Page, R: Ref[], png: boolean, layerPx: boolean): Promise<CaseHash[]> {
  const out: CaseHash[] = []
  let total = Infinity
  for (let from = 0; from < total; from += BATCH) {
    const r = await page.evaluate(async (q) => {
      const H = (await import('/app/src/test/regresjon/harness.ts' as string)) as Harness
      return H.hashRange(q.R, q.from, q.to, { png: q.png, pngFull: q.pngFull, layerPx: q.layerPx, ...(q.only ? { only: q.only } : {}) })
    }, { R, from, to: from + BATCH, png, pngFull: process.env.REG_PNG_FULL === '1', only: ONLY, layerPx })
    total = r.total
    out.push(...r.items)
    if (process.env.REG_PROGRESS) console.log(`REG ${out.length}/${total}`)
  }
  return out
}

/** Avvik mot fasiten, med lagene som skiller seg ut (data = feltene uten id, px = laget tegnet alene). */
function compare(base: Record<string, Row>, now: CaseHash[]) {
  const lines: string[] = []
  const bad: { key: string; what: string[] }[] = []
  const seen = new Set<string>()
  for (const c of now) {
    seen.add(c.key)
    const b = base[c.key]
    if (!b) {
      bad.push({ key: c.key, what: ['ny (finnes ikke i fasiten)'] })
      continue
    }
    const what: string[] = []
    if (b[0] !== c.w || b[1] !== c.h) what.push(`format ${b[0]}×${b[1]} → ${c.w}×${c.h}`)
    if (b[2] !== c.s1) what.push('skala 1')
    if (b[3] !== c.s025) what.push('skala 0,25')
    const bl = b[4]
    if (bl.length !== c.layers.length) what.push(`antall lag ${bl.length} → ${c.layers.length}`)
    for (let i = 0; i < Math.max(bl.length, c.layers.length); i++) {
      const x = bl[i]
      const y = c.layers[i]
      if (!x || !y) continue
      const d: string[] = []
      if (x[2] !== y.data) d.push('data')
      if (x[3] !== y.px && x[3] !== '-' && y.px !== '-') d.push('tegning')
      if (d.length) what.push(`lag ${i} «${y.name || x[0]}» (${y.type}): ${d.join(' + ')}`)
    }
    if (what.length) bad.push({ key: c.key, what })
  }
  for (const k of Object.keys(base)) if (!seen.has(k) && (!ONLY || new RegExp(ONLY).test(k))) bad.push({ key: k, what: ['mangler (finnes i fasiten, ble ikke tegnet)'] })
  for (const b of bad) lines.push(`${b.key}: ${b.what.join('; ')}`)
  return { bad, lines }
}

test.describe('regresjonsport: gjengivelse', () => {
  test('alle maler og referansedokumenter tegnes likt som i fasiten (0 avvik)', async ({ page, browserName }, info) => {
    const env = `${browserName}-${process.platform}`
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('/app/')
    const R = refs()
    const pngDir = process.env.REG_PNG_DIR
    const refDir = process.env.REG_REF_DIR
    const t0 = Date.now()
    // lagene tegnet alene: i Chromium som standard; WebKit er 10–20 ganger tregere per lag, så der bare med REG_LAYERS=1
    const layerPx = browserName === 'chromium' || process.env.REG_LAYERS === '1'
    const now = await hashAll(page, R, !!(pngDir || refDir), layerPx)
    const secs = (Date.now() - t0) / 1000
    const nLayers = now.reduce((s, c) => s + c.layers.length, 0)
    console.log(`REG ${env}: ${now.length} dokumenter, ${nLayers} lag, ${secs.toFixed(0)} s`)
    // første tegning ≠ ferdig tegning: en font ble lastet under selve tegningen (dagens oppførsel, AK5/N-03). Fasiten er den
    // ferdige tegningen; listen er karakterisering og skal bli tom når docFonts leser textStyle (del A trinn 5).
    const first = now.filter((c) => c.first).map((c) => c.key)
    fs.writeFileSync(info.outputPath('forste-tegning.json'), JSON.stringify(first, null, 1))
    console.log(`REG ${env}: første tegning ≠ ferdig tegning for ${first.length} dokumenter: ${first.join(', ')}`)
    const unstable = now.filter((c) => c.settle >= 5).map((c) => c.key)
    expect(unstable, 'dokumenter som aldri tegnes likt to ganger på rad').toEqual([])
    if (pngDir) {
      fs.mkdirSync(path.join(pngDir, env), { recursive: true })
      for (const c of now) if (c.png) fs.writeFileSync(path.join(pngDir, env, fname(c.key)), Buffer.from(c.png.split(',')[1] ?? '', 'base64'))
    }
    // kjøringens hasher, til sammenligning mellom kjøringer (determinisme) og til ny fasit
    const rows = Object.fromEntries(now.map((c) => [c.key, toRow(c)]))
    fs.writeFileSync(info.outputPath('render-hashes.json'), JSON.stringify(rows))
    // delta-kjøring (e2e-regresjon/delta.sh): hashene til en fast fil, så to trær kan sammenlignes direkte
    if (process.env.REG_HASH_OUT) fs.writeFileSync(process.env.REG_HASH_OUT, JSON.stringify(rows))
    if (process.env.REG_RUN_DIR) {
      fs.mkdirSync(process.env.REG_RUN_DIR, { recursive: true })
      fs.writeFileSync(path.join(process.env.REG_RUN_DIR, `${env}-${Date.now()}.json`), JSON.stringify(rows))
    }

    const probe = await page.evaluate(async () => ((await import('/app/src/test/regresjon/harness.ts' as string)) as Harness).probe())
    console.log(`REG ${env}: rasteriseringsprobe ${probe}`)
    const all: Baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as Baseline : { meta: {}, env: {} }
    if (UPDATE) {
      let commit = ''
      try {
        commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
      } catch {
        // uten git: fasiten får ingen commit
      }
      all.meta[env] = `${new Date().toISOString().slice(0, 10)} ${commit} ${page.context().browser()?.version() ?? ''}`.trim()
      all.meta[env + '#probe'] = probe
      // med REG_ONLY oppdateres bare de valgte dokumentene
      all.env[env] = ONLY ? { ...(all.env[env] ?? {}), ...rows } : rows
      // ett dokument per linje, så endringer i fasiten kan leses i git diff
      const body = Object.entries(all.env).map(([e, r]) => `    ${JSON.stringify(e)}: {\n` + Object.entries(r).map(([k, v]) => `      ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n    }').join(',\n')
      fs.writeFileSync(BASELINE, `{\n  "meta": ${JSON.stringify(all.meta)},\n  "env": {\n${body}\n  }\n}\n`)
      console.log(`REG ${env}: ny fasit skrevet (${now.length} dokumenter)`)
      return
    }
    const base = all.env[env]
    // uten fasit for miljøet FEILER porten (en hoppet-over test kan forveksles med bestått). Ingen hopp, ingen unntak.
    if (!base) throw new Error(`REGRESJONSPORTEN ER IKKE KJØRT: ingen fasit for «${env}» i fixtures/render-baseline.json (finnes: ${Object.keys(all.env).join(', ') || 'ingen'}). Lag fasit på grunnlags-commiten (ikke på en endret branch) med REG_UPDATE=1, eller kjør i et miljø med fasit.`)
    // fasit fra et annet tekstmiljø: stopp tydelig (ikke hundrevis av tekstavvik som ser ut som endringer i malene)
    const want = all.meta[env + '#probe']
    if (!want) throw new Error(`REGRESJONSPORTEN ER IKKE KJØRT: fasiten for «${env}» mangler rasteriseringsprobe. Lag fasit på nytt fra connecthub a66e711 med REG_UPDATE=1.`)
    if (want !== probe) throw new Error(`INKOMPATIBELT MILJØ: tekstrasteriseringen her (probe ${probe}) er ikke den fasiten ble laget med (${want}). Avvik i tekstlag ville ikke vist endringer i malene. Bruk e2e-regresjon/delta.sh (grunnlag og tre i samme miljø), eller lag fasit på nytt fra connecthub a66e711.`)
    const { bad, lines } = compare(base as Record<string, Row>, now)
    fs.writeFileSync(info.outputPath('avvik.json'), JSON.stringify(bad, null, 2))
    if (bad.length && refDir) {
      // avvikskart: skissen fra referansekjøringen (REG_PNG_DIR på grunnlaget) mot skissen nå
      for (const b of bad) {
        const cur = now.find((c) => c.key === b.key)
        const ref = path.join(refDir, env, fname(b.key))
        if (!cur?.png || !fs.existsSync(ref)) continue
        const m = await page.evaluate(async (q) => {
          const H = (await import('/app/src/test/regresjon/harness.ts' as string)) as Harness
          return H.diffMap(q.a, q.b)
        }, { a: 'data:image/png;base64,' + fs.readFileSync(ref).toString('base64'), b: cur.png })
        fs.writeFileSync(info.outputPath('avvikskart-' + fname(b.key)), Buffer.from(m.url.split(',')[1] ?? '', 'base64'))
        b.what.push(`avvikskart: ${(m.share * 100).toFixed(2)} % av pikslene (skisse), største avvik ${m.maxD}`)
      }
      fs.writeFileSync(info.outputPath('avvik.json'), JSON.stringify(bad, null, 2))
    }
    if (lines.length) await info.attach('avvik', { body: lines.join('\n'), contentType: 'text/plain' })
    expect(errors, 'feil i siden under tegningen').toEqual([])
    expect(lines.length, `${lines.length} avvik mot fasiten (${env}):\n${lines.slice(0, 80).join('\n')}${lines.length > 80 ? `\n… (${lines.length - 80} til, se avvik.json)` : ''}`).toBe(0)
  })

  test('samme kjøring: en ny tegning av et utvalg gir samme hasher (determinisme i økten)', async ({ page }) => {
    await page.goto('/app/')
    const R = refs()
    const pick = async () => page.evaluate(async (refsIn) => {
      const H = (await import('/app/src/test/regresjon/harness.ts' as string)) as Harness
      const all = await H.cases(refsIn)
      const sample = [...all.filter((c) => c.kind === 'photo').filter((_, i) => i % 23 === 0), ...all.filter((c) => c.kind === 'thumb').filter((_, i) => i % 29 === 0), ...all.filter((c) => c.key.startsWith('nordlys') || c.key.startsWith('popup'))]
      const out: [string, string, string][] = []
      for (const c of sample) {
        const h = await H.hashCase(c, { layerPx: false })
        out.push([c.key, h.s1, h.s025])
      }
      return out
    }, R)
    const a = await pick()
    const b = await pick()
    expect(a.length).toBeGreaterThan(20)
    expect(b).toEqual(a)
  })
})

test.describe('regresjonsport: vakt', () => {
  test('Motion, Loop og components/fontpicker er urørt mot grenen porten startet fra', ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'Git-sjekken trenger bare én nettleser')
    const root = path.resolve(import.meta.dirname, '../..')
    const git = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim()
    const ref = process.env.REG_BASE || 'connecthub'
    const base = git('merge-base', ref, 'HEAD')
    const paths = ['web/src/features/motion-design', 'web/src/features/loop-studio', 'web/src/components/fontpicker']
    // committede og ikke-committede endringer mot grunnlaget, og nye filer som ikke er lagt til
    const changed = [...git('diff', '--name-only', base, '--', ...paths).split('\n'), ...git('ls-files', '--others', '--exclude-standard', '--', ...paths).split('\n')].filter(Boolean)
    expect(changed, `endret mot ${ref} (${base.slice(0, 7)})`).toEqual([])
  })
})

/**
 * VERKTØY for fasitbytte (ikke en del av porten): klassifiserer bildene i REG_KLASS_B mot referansen REG_KLASS_A
 * (skala 1, laget med REG_PNG_FULL=1 REG_PNG_DIR=…) som «lik», «ufarlig» (bare kantutjevning) eller «reell».
 * Kjøres bare når begge miljøvariablene er satt; ellers rapporteres testen som hoppet over (ikke bestått).
 */
test.describe('verktøy: klassifiser forskjeller mellom to tegninger', () => {
  test('klassifiser REG_KLASS_B mot REG_KLASS_A', async ({ page }, info) => {
    const A = process.env.REG_KLASS_A
    const B = process.env.REG_KLASS_B
    test.skip(!A || !B, 'Verktøy: bare med REG_KLASS_A og REG_KLASS_B')
    await page.goto('/app/')
    const out: Record<string, unknown> = {}
    for (const f of fs.readdirSync(A as string).filter((x) => x.endsWith('.png'))) {
      const fb = path.join(B as string, f)
      if (!fs.existsSync(fb)) { out[f] = 'mangler i B'; continue }
      out[f] = await page.evaluate(async (q) => {
        const H = (await import('/app/src/test/regresjon/harness.ts' as string)) as Harness
        return H.classify(q.a, q.b)
      }, { a: 'data:image/png;base64,' + fs.readFileSync(path.join(A as string, f)).toString('base64'), b: 'data:image/png;base64,' + fs.readFileSync(fb).toString('base64') })
    }
    fs.writeFileSync(info.outputPath('klassifisering.json'), JSON.stringify(out, null, 1))
    if (process.env.REG_KLASS_OUT) fs.writeFileSync(process.env.REG_KLASS_OUT, JSON.stringify(out, null, 1))
    const sum: Record<string, number> = {}
    for (const v of Object.values(out)) { const k = typeof v === 'string' ? v : (v as { verdict: string }).verdict; sum[k] = (sum[k] ?? 0) + 1 }
    console.log('KLASS', JSON.stringify(sum))
  })
})

test.describe('måling: Thumbnail-flytt ved konvertering (plan A4)', () => {
  test('eldre tekstlag før og etter at fontpopupen gir det en stil', async ({ page, browserName }, info) => {
    test.skip(process.env.REG_MALING !== '1', 'Bare med REG_MALING=1')
    await page.goto('/app/')
    const items: Shift[] = []
    let total = Infinity
    for (let from = 0; from < total; from += 40) {
      const r = await page.evaluate(async (q) => {
        const H = (await import('/app/src/test/regresjon/harness.ts' as string)) as Harness
        return H.thumbShift(q.from, q.from + 40)
      }, { from })
      total = r.total
      items.push(...r.items)
    }
    const real = items.filter((x) => !x.empty)
    const within = (v: number) => real.filter((x) => Math.abs(x.dy) <= v && Math.abs(x.dx) <= v).length
    const sum = {
      env: `${browserName}-${process.platform}`, lag: items.length, tomme: items.length - real.length,
      innen1px: within(1), innen2px: within(2), innen5px: within(5),
      maksDy: Math.max(0, ...real.map((x) => Math.abs(x.dy))), maksDx: Math.max(0, ...real.map((x) => Math.abs(x.dx))),
      verst: [...real].sort((a, b) => Math.abs(b.dy) - Math.abs(a.dy)).slice(0, 25),
    }
    fs.writeFileSync(info.outputPath('thumb-flytt.json'), JSON.stringify({ sum, items }, null, 1))
    console.log('THUMB-FLYTT', JSON.stringify({ ...sum, verst: sum.verst.slice(0, 8) }))
    expect(items.length).toBeGreaterThan(0)
  })
})
