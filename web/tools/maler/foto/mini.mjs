// Miniatyrene til fotomalene: tegner foto.json med appens egen motor og skriver public/maler/mini/<id>.webp.
//   npx vite --port 5195     og så:  node tools/maler/foto/mini.mjs [mappe for store kontrollbilder]      (i web/)
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire(import.meta.url)('@playwright/test')
const big = process.argv[2]
const lib = JSON.parse(fs.readFileSync('src/features/photo-design/engine/templates/foto.json', 'utf8'))
fs.mkdirSync('public/maler/mini', { recursive: true })
if (big) fs.mkdirSync(big, { recursive: true })
const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
const p = await b.newPage()
p.on('pageerror', (e) => console.log('FEIL', e.message))
await p.route('**/blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<link rel=stylesheet href=/fonts/fonts.css><body>' }))
await p.goto('http://127.0.0.1:5195/app/blank.html')
await p.evaluate(async () => {
  window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true
  window.R = await import('/app/src/features/photo-design/engine/render.ts')
  window.B = await import('/app/src/features/photo-design/engine/bundled.ts')
  window.M = { media: new Map(), masks: new Map() }
})
const save = (f, u) => fs.writeFileSync(f, Buffer.from(u.split(',')[1], 'base64'))
for (const t of lib) {
  const [mini, stor] = await p.evaluate(async ([doc, wantBig]) => {
    await window.R.docFonts(doc); await document.fonts.ready
    for (const L of doc.layers) if (L.type === 'image' && !window.M.media.has(L.src)) window.M.media.set(L.src, await window.R.loadImg(await window.B.openBundled(L.src)))
    const draw = (k) => { const c = document.createElement('canvas'); c.width = Math.round(doc.w * k); c.height = Math.round(doc.h * k); window.R.render(c.getContext('2d'), doc, k, window.M, { full: true }); return c }
    const a = draw(720 / Math.max(doc.w, doc.h)), m = document.createElement('canvas')
    m.width = Math.round(a.width / 2); m.height = Math.round(a.height / 2)
    const g = m.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(a, 0, 0, m.width, m.height)
    return [m.toDataURL('image/webp', 0.8), wantBig ? draw(540 / Math.min(doc.w, doc.h)).toDataURL('image/jpeg', 0.9) : '']
  }, [t.doc, !!big])
  save(`public/maler/mini/${t.id}.webp`, mini)
  if (big) save(`${big}/${t.id}.jpg`, stor)
}
await b.close()
console.log(lib.length, 'miniatyrer')
