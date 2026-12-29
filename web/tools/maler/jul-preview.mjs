// Oversiktsbilde av malene slik de er tegnet i kildefilen (før konverteringen), med appens egne fonter.
//   ML_BASE=http://127.0.0.1:5173 node tools/maler/jul-preview.mjs <ut.png> [JUL-01,JUL-02 …] [--src=jul]   (utviklingsserveren må kjøre)
// --src=<navn> leser tools/maler/<navn>-originaler.html (standard jul; f.eks. b1 eller p1 for malbølge 1). Hver mal
// skaleres inn i en rute på 576 × 324 (Photo-maler i andre formater får plass i hele ruten).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const BASE = process.env.ML_BASE ?? 'http://localhost:5181'
const argv = process.argv.slice(2)
const SRC = (argv.find((a) => a.startsWith('--src=')) ?? '--src=jul').slice(6)
const [out, list] = argv.filter((a) => !a.startsWith('--'))
const fonts = JSON.parse(fs.readFileSync(path.join(WEB, 'src/shared/fonts/catalog.json'), 'utf8'))
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 2400, height: 1400 } })
await page.goto(`${BASE}/app/tools/maler/${SRC}-originaler.html`, { waitUntil: 'networkidle' })
const used = await page.evaluate(() => [...new Set([...document.querySelectorAll('.tpl *')].map((e) => getComputedStyle(e).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '')))])
for (const fam of used) {
  const f = fonts.find((x) => x.name.toLowerCase() === fam.toLowerCase())
  if (f) await page.addStyleTag({ url: f.css })
  else console.log('mangler font:', fam)
}
await page.evaluate(async (only) => {
  const keep = only ? only.split(',') : null
  const secs = [...document.querySelectorAll('.tpl')].filter((s) => !keep || keep.includes(s.dataset.code ?? s.dataset.id))
  const grid = document.createElement('div')
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(4,576px);gap:12px;padding:12px;background:#222'
  for (const s of secs) {
    const st = s.firstElementChild
    const w = st.offsetWidth || 1280, h = st.offsetHeight || 720
    const k = Math.min(576 / w, 324 / h)
    const cell = document.createElement('div')
    cell.style.cssText = 'width:576px;height:324px;overflow:hidden;position:relative;background:#333'
    const box = document.createElement('div')
    box.style.cssText = `position:absolute;left:${(576 - w * k) / 2}px;top:${(324 - h * k) / 2}px;width:${w * k}px;height:${h * k}px;overflow:hidden`
    s.style.cssText += `;transform:scale(${k});transform-origin:0 0;margin:0;width:${w}px;height:${h}px`
    box.appendChild(s)
    cell.appendChild(box)
    const tag = document.createElement('div')
    tag.textContent = s.dataset.code ?? s.dataset.id
    tag.style.cssText = 'position:absolute;left:4px;top:4px;font:700 12px monospace;color:#fff;background:#000a;padding:2px 4px'
    cell.appendChild(tag)
    grid.appendChild(cell)
  }
  document.body.replaceChildren(grid)
  for (const e of document.querySelectorAll('*')) if (e.textContent.trim()) void document.fonts.load(`${getComputedStyle(e).fontStyle} ${getComputedStyle(e).fontWeight} 40px ${getComputedStyle(e).fontFamily}`)
  await document.fonts.ready
}, list ?? null)
await page.waitForTimeout(800)
await page.locator('body > div').screenshot({ path: out })
await browser.close()
console.log('→', out)
