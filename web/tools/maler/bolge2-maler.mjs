// Malbølge 2 (høytider, kirkeåret og menighetsliv): nye maler i Photo Design og Thumbnail Studio.
//   P2-01–45: Photo Design (alle formatene, komposisjon laget for hvert format)
//   B2-01–30: Thumbnail Studio (1280 × 720, laget for liten visning: få ord, stor tekst, høy kontrast)
//
//   node tools/maler/bolge2-maler.mjs   (i web/)  → tools/maler/p2-originaler.html, tools/maler/b2-originaler.html
//                                                    og oppføringene i docs/maler-katalog.json
//   så: ML_TEST_NO_BACKEND=1 npx vite --port 5195 --strictPort, og
//       ML_BASE=http://127.0.0.1:5195 npx tsx tools/maler/convert-photos.mjs --src=p2 --merge
//       ML_BASE=http://127.0.0.1:5195 npx tsx tools/maler/convert-thumbs.mjs --src=b2 --merge
//       node tools/maler/suggest-catalog.mjs
//   oversiktsbilde: ML_BASE=http://127.0.0.1:5195 node tools/maler/jul-preview.mjs ut.png --src=p2   (eller --src=b2)
//
// Kategorier (hver studio for seg):
//   Photo: høytidene og de kirkelige handlingene har egne kategorier («Advent og jul», «Faste og påske», «Kirkeårets
//   merkedager», «Kirkelige handlinger»); menighetsaktivitetene står i de eksisterende innholdskategoriene. Innholdstypen
//   for designforslagene (shared/suggest) står i «Innhold» i spesifikasjonen.
//   Thumbnail: «Jul» (finnes, nå også advent, nyttår og helligtrekongersdag), «Faste og påske», «Kirkeårets merkedager»,
//   «Kirkelige handlinger»; prekenserier og aktiviteter i de eksisterende kategoriene.
//
// Samme oppbygging som bølge 1: posisjonerte elementer, CSS og SVG, som konverteringen gjør om til vanlige lag (tekst,
// form, bildefelt). Ingen bilder er bakt inn. Flammene på lysene er egne lag, så brukeren kan tenne og slukke dem.
// NB: ingen tekstlinje begynner med «tall + punktum + mellomrom» (tekstlisten nummererer slike linjer på nytt).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '../..')

// ---------- hjelpere (som i bølge 1) ----------
const f1 = (n) => Math.round(n * 10) / 10
const circ = (cx, cy, r) => `M${f1(cx - r)} ${f1(cy)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0Z`
const ell = (cx, cy, rx, ry) => `M${f1(cx - rx)} ${f1(cy)}a${f1(rx)} ${f1(ry)} 0 1 0 ${f1(2 * rx)} 0a${f1(rx)} ${f1(ry)} 0 1 0 ${f1(-2 * rx)} 0Z`
const starP = (cx, cy, R, r, n = 5, rot = -90) => {
  let d = ''
  for (let i = 0; i < n * 2; i++) {
    const a = ((rot + (i * 180) / n) * Math.PI) / 180
    const k = i % 2 ? r : R
    d += `${i ? 'L' : 'M'}${f1(cx + Math.cos(a) * k)} ${f1(cy + Math.sin(a) * k)}`
  }
  return d + 'Z'
}
const leaf = (x1, y1, x2, y2, w) => {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1
  const nx = (-dy / L) * w, ny = (dx / L) * w
  return `M${f1(x1)} ${f1(y1)}Q${f1(mx + nx)} ${f1(my + ny)} ${f1(x2)} ${f1(y2)}Q${f1(mx - nx)} ${f1(my - ny)} ${f1(x1)} ${f1(y1)}Z`
}
const rect = (x, y, w, h) => `M${f1(x)} ${f1(y)}h${f1(w)}v${f1(h)}h${f1(-w)}Z`
const flame = (cx, by, h) => `M${f1(cx)} ${f1(by - h)}C${f1(cx + h * 0.32)} ${f1(by - h * 0.45)} ${f1(cx + h * 0.36)} ${f1(by - h * 0.05)} ${f1(cx)} ${f1(by)}C${f1(cx - h * 0.36)} ${f1(by - h * 0.05)} ${f1(cx - h * 0.32)} ${f1(by - h * 0.45)} ${f1(cx)} ${f1(by - h)}Z`
/** Latinsk kors (midt x, topp y, høyde h). */
const cross = (x, y, h, t = h * 0.12) => rect(x - t / 2, y, t, h) + rect(x - h * 0.3, y + h * 0.26, h * 0.6, t)
const heart = (x, y, s) => `M${f1(x)} ${f1(y + s * 0.3)}C${f1(x - s * 0.05)} ${f1(y)} ${f1(x - s * 0.5)} ${f1(y)} ${f1(x - s * 0.5)} ${f1(y + s * 0.32)}C${f1(x - s * 0.5)} ${f1(y + s * 0.6)} ${f1(x - s * 0.1)} ${f1(y + s * 0.75)} ${f1(x)} ${f1(y + s * 0.9)}C${f1(x + s * 0.1)} ${f1(y + s * 0.75)} ${f1(x + s * 0.5)} ${f1(y + s * 0.6)} ${f1(x + s * 0.5)} ${f1(y + s * 0.32)}C${f1(x + s * 0.5)} ${f1(y)} ${f1(x + s * 0.05)} ${f1(y)} ${f1(x)} ${f1(y + s * 0.3)}Z`
/** Ring (kontur) som fylt sti med hull: ytre og indre sirkel (evenodd). */
const ring = (cx, cy, r, t) => `${circ(cx, cy, r)}M${f1(cx - r + t)} ${f1(cy)}a${f1(r - t)} ${f1(r - t)} 0 1 1 ${f1(2 * (r - t))} 0a${f1(r - t)} ${f1(r - t)} 0 1 1 ${f1(-2 * (r - t))} 0Z`
const ringE = (cx, cy, rx, ry, t) => `${ell(cx, cy, rx, ry)}M${f1(cx - rx + t)} ${f1(cy)}a${f1(rx - t)} ${f1(ry - t)} 0 1 1 ${f1(2 * (rx - t))} 0a${f1(rx - t)} ${f1(ry - t)} 0 1 1 ${f1(-2 * (rx - t))} 0Z`
/** Palmeblad: stilk fra (x0, y0) til (x1, y1) med småblad på begge sider. */
const frond = (x0, y0, x1, y1, n = 14, L = 90) => {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len
  let d = leaf(x0, y0, x1, y1, len * 0.012)
  for (let i = 2; i <= n; i++) {
    const t = i / (n + 1), px = x0 + dx * t, py = y0 + dy * t, k = L * Math.sin(Math.PI * (0.25 + t * 0.7))
    for (const s of [1, -1]) {
      const a = Math.atan2(uy, ux) + s * 0.85
      d += leaf(px, py, px + Math.cos(a) * k, py + Math.sin(a) * k, k * 0.14)
    }
  }
  return d
}
/** Krone (konge): midt x, bunn y, bredde w. */
const crown = (x, by, w) => {
  const h = w * 0.62, l = x - w / 2
  return `M${f1(l)} ${f1(by)}L${f1(l)} ${f1(by - h * 0.55)}L${f1(l + w * 0.25)} ${f1(by - h * 0.25)}L${f1(x)} ${f1(by - h)}L${f1(l + w * 0.75)} ${f1(by - h * 0.25)}L${f1(l + w)} ${f1(by - h * 0.55)}L${f1(l + w)} ${f1(by)}Z` + circ(l, by - h * 0.6, w * 0.06) + circ(x, by - h * 1.06, w * 0.07) + circ(l + w, by - h * 0.6, w * 0.06)
}
/** Sky av sirkler: midt x, bunn y, bredde w. */
const cloud = (x, by, w) => circ(x - w * 0.28, by - w * 0.16, w * 0.2) + circ(x, by - w * 0.26, w * 0.27) + circ(x + w * 0.27, by - w * 0.15, w * 0.2) + rect(x - w * 0.48, by - w * 0.16, w * 0.96, w * 0.16)
/** Telt: midt x, bunn y, bredde w. */
const tent = (x, by, w) => `M${f1(x - w / 2)} ${f1(by)}L${f1(x)} ${f1(by - w * 0.7)}L${f1(x + w / 2)} ${f1(by)}Z`
const tentDoor = (x, by, w) => `M${f1(x - w * 0.14)} ${f1(by)}L${f1(x)} ${f1(by - w * 0.38)}L${f1(x + w * 0.14)} ${f1(by)}Z`
const fir = (x, by, h) => {
  const w = h * 0.5
  let d = ''
  for (let i = 0; i < 3; i++) {
    const t = by - h * 0.12 - i * h * 0.27, ww = w * (1 - i * 0.24)
    d += `M${f1(x - ww / 2)} ${f1(t)}L${f1(x)} ${f1(t - h * 0.42)}L${f1(x + ww / 2)} ${f1(t)}Z`
  }
  return d + rect(x - h * 0.03, by - h * 0.13, h * 0.06, h * 0.13)
}
/** Laurbærkrans: blad langs en bue rundt (cx, cy) med radius r, fra vinkel a0 til a1 (grader). */
const laurel = (cx, cy, r, a0, a1, n, L) => {
  let d = ''
  for (let i = 0; i < n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / (n - 1)) * Math.PI) / 180, b = a + Math.sign(a1 - a0) * 0.22
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r
    const ox = cx + Math.cos(b) * (r + L * 0.55), oy = cy + Math.sin(b) * (r + L * 0.55), ix = cx + Math.cos(b) * (r - L * 0.55), iy = cy + Math.sin(b) * (r - L * 0.55)
    d += leaf(px, py, ox, oy, L * 0.2) + leaf(px, py, ix, iy, L * 0.2)
  }
  return d
}
/** Lysestake (stearinlys): rett lys med veke; flammen er eget lag (cflame). */
const candle = (cx, top, w, h) => rect(cx - w / 2, top, w, h)
const wick = (cx, top, w) => rect(cx - w * 0.04, top - w * 0.22, w * 0.08, w * 0.24)
/** Due (flyvende, mot venstre, vingene løftet), viewBox 200 × 130. */
const DOVE = [
  'M30 92C50 78 90 74 130 82C150 86 165 92 176 100L198 90L188 108L198 124L172 114C150 122 110 126 78 118C56 112 38 104 30 92ZM12 90L24 83L25 96Z',
  'M70 90C58 52 70 20 98 0C100 18 106 28 118 34C116 46 122 58 134 64C126 76 108 86 88 94Z',
  'M98 86C112 52 140 32 182 24C172 40 170 52 174 62C158 72 132 82 112 90Z',
  circ(36, 88, 15),
]
/** Kalk (beger), viewBox 200 × 260. */
const CUP = 'M30 20H170C170 92 140 128 100 134C60 128 30 92 30 20Z' + rect(92, 130, 16, 72) + 'M48 238Q100 200 152 238V250H48Z'
/** Kontinenter på jordkloden (stilisert), viewBox 500 × 500. */
const LAND = 'M130 120Q180 80 230 110Q250 150 210 180Q170 200 150 250Q120 230 110 180Q100 140 130 120ZM260 230Q320 210 360 250Q370 320 320 380Q290 400 280 350Q290 300 260 280Z'
/** Åpen bok, viewBox 420 × 340 (som B1-09). */
const BOOK = [
  ['M210 60Q120 10 20 30L20 300Q120 280 210 330Z'], ['M210 60Q300 10 400 30L400 300Q300 280 210 330Z'],
  ['M210 72Q126 26 34 42L34 288Q126 272 206 316Z'], ['M214 72Q294 26 386 42L386 288Q294 272 214 316Z'],
]
/** Utjevner (lydstolper): n stolper fra x, bredde w, med bunnlinje by og høyder fra en fast rekke. */
const bars = (x, by, w, n, maxH, gap = 0.4) => {
  const H = [0.35, 0.6, 0.85, 0.5, 1, 0.7, 0.4, 0.9, 0.55, 0.75, 0.3, 0.65, 0.95, 0.45, 0.8, 0.5, 0.7, 0.35, 0.6, 0.9, 0.4, 0.75]
  const bw = w / n, d = []
  for (let i = 0; i < n; i++) { const h = maxH * H[i % H.length]; d.push(rect(x + i * bw, by - h, bw * (1 - gap), h)) }
  return d.join('')
}
/** Bølgelinje (fylt bånd) fra x0 til x1 rundt y. */
const wave = (x0, x1, y, amp, len, t) => {
  let top = `M${f1(x0)} ${f1(y)}`, bot = ''
  for (let x = x0; x < x1; x += len) top += `q${f1(len / 4)} ${f1(-amp)} ${f1(len / 2)} 0q${f1(len / 4)} ${f1(amp)} ${f1(len / 2)} 0`
  const n = Math.ceil((x1 - x0) / len)
  bot = `l0 ${f1(t)}`
  for (let i = 0; i < n; i++) bot += `q${f1(-len / 4)} ${f1(amp)} ${f1(-len / 2)} 0q${f1(-len / 4)} ${f1(-amp)} ${f1(-len / 2)} 0`
  return top + bot + 'Z'
}
/** Sjekkmerke i en sirkel (fylt), midt x, y, radius r. */
const check = (x, y, r) => `M${f1(x - r * 0.45)} ${f1(y)}l${f1(r * 0.3)} ${f1(r * 0.3)}l${f1(r * 0.55)} ${f1(-r * 0.6)}l${f1(r * 0.14)} ${f1(r * 0.13)}l${f1(-r * 0.69)} ${f1(r * 0.74)}l${f1(-r * 0.44)} ${f1(-r * 0.44)}Z`

const svg = (box, vb, parts) => `<svg style="position:absolute;${box}" viewBox="0 0 ${vb[0]} ${vb[1]}">${parts.map(([d, fill, op, rule]) => `<path d="${d}" fill="${fill}"${op != null ? ` fill-opacity="${op}"` : ''}${rule ? ' fill-rule="evenodd"' : ''}/>`).join('')}</svg>`
const div = (style, html = '') => `<div style="position:absolute;${style}">${html}</div>`
const glow = (x, y, r, c) => div(`left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:radial-gradient(circle,${c},transparent 68%)`)
// Photo: bildefelt som i originalmaterialet (.ph med etikett i data-l)
const ph = (style, label) => `<div class="ph" data-l="LEGG TIL BILDE · ${label.toUpperCase()}" style="${style}"></div>`
// Thumbnail: bildefelt som i julemalene (var(--ph) / var(--phd) og etiketten «Legg til bilde · …»)
const field = (style, label, bg = '#2a2420') => `<div style="position:absolute;${style};background:var(--ph),${bg};display:flex;align-items:center;justify-content:center"><span style="font:500 13px 'JetBrains Mono',monospace;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.32)">Legg til bilde · ${label}</span></div>`
const fieldL = (style, label, bg) => `<div style="position:absolute;${style};background:var(--phd),${bg};display:flex;align-items:center;justify-content:center"><span style="font:500 13px 'JetBrains Mono',monospace;letter-spacing:.12em;text-transform:uppercase;color:rgba(0,0,0,.3)">Legg til bilde · ${label}</span></div>`
/** Tekst midtstilt over hele bredden. */
const ctr = (top, font, color, html, extra = '') => div(`left:0;right:0;top:${top}px;text-align:center;font:${font};color:${color}${extra ? ';' + extra : ''}`, html)
/** Lys med veke og flamme (flammen er et eget lag per lys). */
const litCandles = (xs, top, w, h, lit, body, flameC, core) => [
  [xs.map((x) => candle(x, top, w, h)).join(''), body],
  [xs.map((x) => wick(x, top, w)).join(''), '#3b2a1a'],
  ...xs.slice(0, lit).flatMap((x) => [[flame(x, top - w * 0.12, w * 1.5), flameC], [flame(x, top - w * 0.16, w * 0.8), core]]),
]

// ======================================================================================================
// Photo Design (P2)
// ======================================================================================================
const P = []
/** id, navn, kategori, format (etikett), [w, h], spesifikasjon, farger { bg, tx, ac }, html */
const addP = (id, name, cat, fmt, [w, h], spec, c, html) => P.push({ id, name, cat, format: `${fmt} · ${w}×${h}`, w, h, spec, c, html })
const ARR = 'Arrangement og plakater', PRG = 'Program, ukeplan og kalender', FEST = 'Festival og konsert', BIB = 'Bibelvers, sitat og typografi', HV = 'Hverdag, kafé, info og sosiale medier'
const AJ = 'Advent og jul', FP = 'Faste og påske', KM = 'Kirkeårets merkedager', KH = 'Kirkelige handlinger'

// ---------- Advent og jul ----------
// P2-01 Første søndag i advent – kvadrat, krans med fire lys, ett tent
{
  let g1 = '', g2 = ''
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2, x = 540 + Math.cos(a) * 330, y = 700 + Math.sin(a) * 78
    const b = a + 0.5, x2 = 540 + Math.cos(b) * 380, y2 = 700 + Math.sin(b) * 100
    if (i % 2) g1 += leaf(x, y, x2, y2, 22); else g2 += leaf(x, y, x2, y2, 22)
  }
  addP('P2-01', 'Første søndag i advent', AJ, 'Instagram 1:1', [1080, 1080], {
    Stil: 'Illustrativ / mørk', Referanse: 'Adventskrans med fire lys der det første er tent, plommefarget natt', Bruk: 'første søndag i advent, adventstiden, gudstjeneste, lystenning',
    Fonter: 'Cinzel 600 · Cormorant Garamond 600 (110px) · Montserrat 500', Farger: 'Bakgrunn #2B1D3A · Tekst #F5ECDF · Støttefarge #C9A45C · Grønn #3E5B3F',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Krans av blader, fire lys med egne flammelag (tenn flere ved å vise flammene), glød', Innhold: ARR,
  }, { bg: '#2b1d3a', tx: '#f5ecdf', ac: '#c9a45c' }, [
    glow(330, 440, 260, 'rgba(242,176,74,.35)'),
    ctr(96, "600 30px/1 'Cinzel',serif", '#c9a45c', 'ADVENT', 'letter-spacing:.5em;padding-left:.5em'),
    ctr(150, "600 108px/1 'Cormorant Garamond',serif", '#f5ecdf', 'Første søndag<br>i advent'),
    svg('left:0;top:0;width:1080px;height:1080px', [1080, 1080], [
      [ell(540, 700, 360, 92), '#26352a'],
      ...litCandles([330, 470, 610, 750], 470, 56, 230, 1, '#ece0cc', '#f2b04a', '#fff1c4'),
      [g2, '#2f4a33'], [g1, '#4f7350'],
      [circ(400, 760, 10) + circ(690, 770, 10) + circ(250, 720, 9) + circ(840, 735, 9) + circ(545, 790, 10), '#b8323a'],
    ]),
    ctr(850, "500 30px/1.5 'Montserrat',sans-serif", '#f5ecdf', 'Gudstjeneste kl. 11:00 · Vi tenner det første lyset'),
    ctr(906, "600 30px/1.5 'Montserrat',sans-serif", '#c9a45c', 'Søndag 29. november · Nordre kirke'),
  ])
}

// P2-02 Adventstiden – A4 plakat med alle fire søndagene (lysene tennes ett for ett)
{
  const rows = [
    ['Første søndag i advent', 'Søndag 29. november · kl. 11:00', 'Høymesse med nattverd'],
    ['Andre søndag i advent', 'Søndag 6. desember · kl. 11:00', 'Familiegudstjeneste – barnekoret synger'],
    ['Tredje søndag i advent', 'Søndag 13. desember · kl. 17:00', 'Lysmesse med konfirmantene'],
    ['Fjerde søndag i advent', 'Søndag 20. desember · kl. 11:00', 'Vi synger julen inn'],
  ]
  addP('P2-02', 'Adventstiden – fire søndager', AJ, 'A4 plakat', [2480, 3508], {
    Stil: 'Tradisjonell / lys', Referanse: 'Plakat med de fire adventssøndagene; ved hver søndag er ett lys mer tent', Bruk: 'advent, adventstiden, gudstjenester i advent, oppslag',
    Fonter: 'Cormorant Garamond 600 (300px / 112px) · Montserrat 600/500/400', Farger: 'Bakgrunn #F3EEE6 · Tekst #2E2340 · Støttefarge #7A4E8C',
    Bildefelt: 'Ingen', Effekter: 'Fire grupper med lys (flammene er egne lag), tynne skillelinjer', Innhold: PRG,
  }, { bg: '#f3eee6', tx: '#2e2340', ac: '#7a4e8c' }, [
    ctr(300, "600 300px/1 'Cormorant Garamond',serif", '#2e2340', 'Adventstiden'),
    ctr(660, "500 66px/1 'Montserrat',sans-serif", '#7a4e8c', 'FIRE SØNDAGER MOT JUL', 'letter-spacing:.24em;padding-left:.24em'),
    ...rows.flatMap(([t, d, s], i) => {
      const y = 1000 + i * 520
      return [
        svg(`left:240px;top:${y}px;width:560px;height:380px`, [560, 380], litCandles([70, 200, 330, 460], 150, 48, 200, i + 1, '#7a4e8c', '#e3a33a', '#fff1c4')),
        div(`left:940px;top:${y + 70}px;font:600 112px/1 'Cormorant Garamond',serif;color:#2e2340`, t),
        div(`left:944px;top:${y + 210}px;font:600 56px/1 'Montserrat',sans-serif;color:#7a4e8c`, d),
        div(`left:944px;top:${y + 300}px;font:400 52px/1 'Montserrat',sans-serif;color:#5f566a`, s),
        ...(i < 3 ? [div(`left:240px;top:${y + 450}px;width:2000px;height:3px;background:#2e2340;opacity:.18`)] : []),
      ]
    }),
    ctr(3210, "italic 600 84px/1 'Cormorant Garamond',serif", '#7a4e8c', 'Velkommen til gudstjeneste i adventstiden'),
  ])
}

// P2-03 Lucia – Story, lys og varm: luciakrone med sju lys
{
  const xs = [300, 380, 460, 540, 620, 700, 780]
  const tops = xs.map((x) => 420 + Math.abs(x - 540) * 0.22)
  let g = ''
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2, x = 540 + Math.cos(a) * 290, y = 660 + Math.sin(a) * 58
    g += leaf(x, y, x + Math.cos(a + 1.2) * 70, y + Math.sin(a + 1.2) * 26, 14)
  }
  addP('P2-03', 'Lucia – luciatog', AJ, 'Story 9:16', [1080, 1920], {
    Stil: 'Elegant / lys', Referanse: 'Luciakrone med sju tente lys over en skriftlig tittel, lys og varm', Bruk: 'lucia, luciatog, advent, barnekor, 13. desember',
    Fonter: 'Montserrat 600/500 · Great Vibes (220px) · Cormorant Garamond 600 kursiv', Farger: 'Bakgrunn #FBF6EE · Tekst #2A3142 · Støttefarge #D9A441 · Grønn #4D6B4A',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Glød bak krona, lys med egne flammelag, tyttebær i kransen', Innhold: ARR,
  }, { bg: '#fbf6ee', tx: '#2a3142', ac: '#d9a441' }, [
    glow(540, 470, 420, 'rgba(242,190,90,.32)'),
    ctr(170, "600 30px/1 'Montserrat',sans-serif", '#b07e22', 'LUCIADAGEN · 13. DESEMBER', 'letter-spacing:.3em;padding-left:.3em'),
    svg('left:0;top:0;width:1080px;height:800px', [1080, 800], [
      ...xs.flatMap((x, i) => litCandles([x], tops[i], 40, 660 - tops[i], 1, '#efe4cf', '#f0a63a', '#fff3c8')),
      [ell(540, 664, 300, 46), '#3c5a3a'], [g, '#4d6b4a'],
      [circ(330, 690, 11) + circ(460, 708, 11) + circ(620, 706, 11) + circ(760, 688, 11) + circ(540, 712, 10), '#b8323a'],
    ]),
    ctr(820, "400 220px/1.1 'Great Vibes',cursive", '#2a3142', 'Luciatog'),
    ctr(1090, "italic 600 64px/1 'Cormorant Garamond',serif", '#b07e22', 'Barna går i lysende tog'),
    ctr(1280, "500 36px/1.55 'Montserrat',sans-serif", '#2a3142', 'Søndag 13. desember kl. 17:00<br>Nordre kirke · Gløgg og lussekatter etterpå'),
    div('left:470px;top:1520px;width:140px;height:3px;background:#d9a441'),
    ctr(1590, "italic 600 52px/1.25 'Cormorant Garamond',serif", '#2a3142', '«Folket som vandrer i mørket,<br>ser et stort lys»'),
    ctr(1740, "600 26px/1 'Montserrat',sans-serif", '#b07e22', 'JESAJA 9,1', 'letter-spacing:.2em;padding-left:.2em'),
  ])
}

// P2-04 Julaften – gudstjenester, 4:5, natteblå med stjerne og tidspunkter
addP('P2-04', 'Julaften – gudstjenester', AJ, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Elegant / mørk', Referanse: 'Stor stjerne over natteblått, julaftens gudstjenester i tre rader', Bruk: 'julaften, jul, julegudstjeneste, familiegudstjeneste',
  Fonter: 'DM Serif Display (170px / 64px) · Montserrat 600/500', Farger: 'Bakgrunn #0F1A2E · Tekst #F6EFE2 · Støttefarge #E8C26E',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Åttetakket stjerne med glød, små stjerner, skillelinjer', Innhold: PRG,
}, { bg: '#0f1a2e', tx: '#f6efe2', ac: '#e8c26e' }, [
  glow(540, 230, 260, 'rgba(232,194,110,.35)'),
  svg('left:0;top:0;width:1080px;height:420px', [1080, 420], [
    [starP(540, 230, 120, 26, 8, -90), '#e8c26e'], [starP(540, 230, 60, 14, 4, -45), '#fff4d6'],
    [starP(180, 120, 14, 4, 4) + starP(900, 90, 18, 5, 4) + starP(820, 300, 10, 3, 4) + starP(260, 330, 12, 3, 4) + starP(980, 220, 9, 3, 4) + starP(90, 260, 9, 3, 4), '#f6efe2', 0.8],
  ]),
  ctr(400, "400 170px/1 'DM Serif Display',serif", '#f6efe2', 'Julaften'),
  ctr(600, "600 28px/1 'Montserrat',sans-serif", '#e8c26e', 'VELKOMMEN TIL GUDSTJENESTE', 'letter-spacing:.24em;padding-left:.24em'),
  ...[['kl. 13:00', 'Familiegudstjeneste', 'med krybbespill'], ['kl. 15:00', 'Julegudstjeneste', 'med barnekoret'], ['kl. 16:30', 'Julegudstjeneste', 'juleevangeliet og kjente salmer']].flatMap(([t, a, b], i) => {
    const y = 700 + i * 140
    return [
      div(`left:150px;top:${y}px;font:400 64px/1 'DM Serif Display',serif;color:#e8c26e`, t),
      div(`left:470px;top:${y - 2}px;font:600 36px/1.3 'Montserrat',sans-serif;color:#f6efe2`, `${a}<br><span style="font-weight:500;font-size:30px;color:#b9c2d3">${b}</span>`),
      ...(i < 2 ? [div(`left:150px;top:${y + 112}px;width:780px;height:2px;background:#e8c26e;opacity:.3`)] : []),
    ]
  }),
  ctr(1190, "500 30px/1 'Montserrat',sans-serif", '#b9c2d3', 'Torsdag 24. desember · Nordre kirke'),
])

// P2-05 Familiegudstjeneste julaften – A3 plakat, fotografisk: bilde over toppen, dyp rød
addP('P2-05', 'Julaften – familiegudstjeneste', AJ, 'A3 plakat', [3508, 4961], {
  Stil: 'Fotografisk / mørk', Referanse: 'Stort foto øverst som tones ned i dyp julerød, kursiv tittel og håndskrift', Bruk: 'julaften, jul, familiegudstjeneste, krybbespill, plakat',
  Fonter: 'Cinzel 600 · Playfair Display 700 kursiv (300px) · Montserrat 600/500 · Caveat 700', Farger: 'Bakgrunn #7D1F24 · Tekst #FFF6EA · Støttefarge #F0C77A',
  Bildefelt: '1 felt, øverste del (3508×2900), tones nedover', Effekter: 'Toning over bildet, stjerner nederst', Innhold: ARR,
}, { bg: '#7d1f24', tx: '#fff6ea', ac: '#f0c77a' }, [
  ph('left:0;top:0;width:3508px;height:2900px', 'familie i kirken'),
  div('left:0;top:2000px;width:3508px;height:920px;background:linear-gradient(180deg,rgba(125,31,36,0) 0%,#7d1f24 90%)'),
  ctr(2640, "600 120px/1 'Cinzel',serif", '#f0c77a', 'JULAFTEN', 'letter-spacing:.4em;padding-left:.4em'),
  ctr(2840, "italic 700 300px/1.05 'Playfair Display',serif", '#fff6ea', 'Familiegudstjeneste'),
  ctr(3240, "500 120px/1 'Montserrat',sans-serif", '#f3d9c4', 'med krybbespill og barnekor'),
  div('left:1554px;top:3480px;width:400px;height:8px;background:#f0c77a'),
  ctr(3620, "600 130px/1 'Montserrat',sans-serif", '#fff6ea', 'Torsdag 24. desember kl. 14:00'),
  ctr(3830, "500 100px/1 'Montserrat',sans-serif", '#f3d9c4', 'Nordre kirke · Alle er hjertelig velkommen'),
  ctr(4160, "700 170px/1 'Caveat',cursive", '#f0c77a', 'Ta med deg noen – det er plass til alle!'),
  svg('left:0;top:4500px;width:3508px;height:300px', [3508, 300], [[starP(900, 150, 70, 22) + starP(1754, 130, 100, 30) + starP(2608, 150, 70, 22) + starP(1320, 200, 34, 11) + starP(2188, 200, 34, 11), '#f0c77a']]),
])

// P2-06 Julehilsen – 16:9, lys og elegant med bilde i bue
addP('P2-06', 'God jul – julehilsen', AJ, '16:9', [1920, 1080], {
  Stil: 'Elegant / lys', Referanse: 'Julehilsen med bilde i bueform til høyre, kristtorn og kursiv tittel', Bruk: 'jul, julehilsen, nettside, Facebook, nyhetsbrev',
  Fonter: 'Montserrat 600/500 · Fraunces 600 kursiv (112px) · Cormorant Garamond 600 kursiv', Farger: 'Bakgrunn #F5EFE4 · Tekst #23331F · Støttefarge #A8322D',
  Bildefelt: '1 felt, bue til høyre (820×900)', Effekter: 'Kristtorn med bær, tynn strek', Innhold: HV,
}, { bg: '#f5efe4', tx: '#23331f', ac: '#a8322d' }, [
  ph('left:1000px;top:90px;width:820px;height:900px;border-radius:410px 410px 24px 24px', 'kirken i snø'),
  div('left:140px;top:250px;font:600 26px/1 \'Montserrat\',sans-serif;letter-spacing:.3em;color:#a8322d', 'JULEHILSEN FRA MENIGHETEN'),
  div('left:134px;top:310px;font:600 112px/1.02 \'Fraunces\',serif;color:#23331f', 'God og<br>velsignet jul'),
  div('left:140px;top:580px;width:120px;height:4px;background:#a8322d'),
  div('left:140px;top:630px;font:italic 600 58px/1.1 \'Cormorant Garamond\',serif;color:#23331f', '«Det er født dere en frelser»'),
  div('left:142px;top:715px;font:600 24px/1 \'Montserrat\',sans-serif;letter-spacing:.2em;color:#a8322d', 'LUKAS 2,11'),
  svg('left:130px;top:800px;width:260px;height:150px', [260, 150], [[leaf(40, 110, 140, 40, 26) + leaf(130, 90, 240, 60, 24) + leaf(110, 110, 160, 140, 18), '#3c6b45'], [circ(120, 96, 14) + circ(146, 104, 13) + circ(128, 122, 12), '#a8322d']]),
  div('left:420px;top:870px;font:500 30px/1.4 \'Montserrat\',sans-serif;color:#5b6658', 'Takk for fellesskapet i året som gikk'),
])

// P2-07 Gudstjenester i julen – kirkeskjerm, mørk grønn og gull
addP('P2-07', 'Gudstjenester i julen – kirkeskjerm', AJ, 'Kirkeskjerm', [1920, 1080], {
  Stil: 'Elegant / mørk', Referanse: 'Kirkeskjerm med tittel til venstre og julens gudstjenester i fem rader til høyre', Bruk: 'jul, julaften, juledag, nyttårsaften, kirkeskjerm, kunngjøringer',
  Fonter: 'DM Serif Display (120px) · Inter 600/400', Farger: 'Bakgrunn #12261E · Tekst #F3ECDC · Støttefarge #D9B25F',
  Bildefelt: 'Ingen', Effekter: 'Stjerne, loddrett strek, glød', Innhold: PRG,
}, { bg: '#12261e', tx: '#f3ecdc', ac: '#d9b25f' }, [
  glow(420, 420, 520, 'rgba(217,178,95,.14)'),
  svg('left:120px;top:110px;width:120px;height:120px', [120, 120], [[starP(60, 60, 58, 14, 8, -90), '#d9b25f']]),
  div('left:116px;top:260px;font:400 120px/1.05 \'DM Serif Display\',serif;color:#f3ecdc', 'Gudstjenester<br>i julen'),
  div('left:122px;top:560px;font:400 36px/1.4 \'Inter\',sans-serif;color:#c9c3b2', 'Velkommen – det er plass til alle'),
  div('left:960px;top:150px;width:2px;height:780px;background:#d9b25f;opacity:.5'),
  ...[['JULAFTEN · TORSDAG 24.12.', 'kl. 14:00 og 16:00 · Julegudstjeneste'], ['FØRSTE JULEDAG · 25.12.', 'kl. 11:00 · Høytidsgudstjeneste'], ['ANDRE JULEDAG · 26.12.', 'kl. 18:00 · Julesangkveld'], ['NYTTÅRSAFTEN · 31.12.', 'kl. 16:00 · Takkegudstjeneste'], ['NYTTÅRSDAG · 1.1.', 'kl. 12:00 · Nyttårsgudstjeneste']].flatMap(([a, b], i) => [
    div(`left:1040px;top:${170 + i * 160}px;font:600 24px/1 'Inter',sans-serif;letter-spacing:.2em;color:#d9b25f`, a),
    div(`left:1040px;top:${210 + i * 160}px;font:400 36px/1.2 'Inter',sans-serif;color:#f3ecdc`, b),
  ]),
])

// P2-08 Romjulskveld – Story, varm og illustrativ med lysslynge
{
  const pts = Array.from({ length: 11 }, (_, i) => [60 + i * 96, 150 + Math.sin((i / 10) * Math.PI) * 90])
  const wire = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f1(x)} ${f1(y)}`).join('') + pts.slice().reverse().map(([x, y]) => `L${f1(x)} ${f1(y + 4)}`).join('') + 'Z'
  const col = ['#e7a95a', '#c9473a', '#6f9a5b']
  addP('P2-08', 'Romjulskveld', AJ, 'Story 9:16', [1080, 1920], {
    Stil: 'Illustrativ / varm', Referanse: 'Lysslynge øverst, varm tittel og håndskrift, bilde av fellesskapet nederst', Bruk: 'romjul, jul, julesangkveld, fellesskap, kafé',
    Fonter: 'Fraunces 800 (180px) · Caveat 700 (90px) · Montserrat 600/500', Farger: 'Bakgrunn #3A1F1A · Tekst #FBEEDD · Støttefarge #E7A95A',
    Bildefelt: '1 felt, avrundet nederst (800×520)', Effekter: 'Lysslynge med pærer i tre farger', Innhold: FEST,
  }, { bg: '#3a1f1a', tx: '#fbeedd', ac: '#e7a95a' }, [
    svg('left:0;top:0;width:1080px;height:320px', [1080, 320], [[wire, '#1f100c'], ...col.map((c, k) => [pts.filter((_, i) => i % 3 === k).map(([x, y]) => ell(x, y + 30, 16, 24)).join(''), c])]),
    div('left:90px;top:380px;font:800 180px/.95 \'Fraunces\',serif;letter-spacing:-.02em;color:#fbeedd', 'Romjuls-<br>kveld'),
    div('left:100px;top:760px;font:700 90px/1 \'Caveat\',cursive;color:#e7a95a;transform:rotate(-3deg);transform-origin:0 50%', 'vi synger julen ut'),
    div('left:100px;top:930px;font:600 46px/1.2 \'Montserrat\',sans-serif;color:#fbeedd', 'Mandag 28. desember kl. 19:00'),
    div('left:100px;top:1010px;font:500 36px/1.45 \'Montserrat\',sans-serif;color:#e5cdb8', 'Julesanger, gløgg og pepperkaker<br>i menighetssalen'),
    ph('left:140px;top:1240px;width:800px;height:520px;border-radius:40px', 'fellesskap'),
  ])
}

// P2-09 Godt nytt år – kvadrat, typografisk med stort årstall
addP('P2-09', 'Nyttår – Godt nytt år 2027', AJ, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Typografisk / mørk', Referanse: 'Stort årstall i gull med glimt, bibelord og nyttårsgudstjeneste', Bruk: 'nyttår, nyttårsdag, nyttårsaften, nyttårsgudstjeneste',
  Fonter: 'Montserrat 600/500 · Big Shoulders Display 900 (380px) · Cormorant Garamond 600 kursiv', Farger: 'Bakgrunn #101418 · Tekst #F2EDE4 · Støttefarge #D6B36A',
  Bildefelt: 'Ingen', Effekter: 'Firtakkede glimt rundt årstallet', Innhold: BIB,
}, { bg: '#101418', tx: '#f2ede4', ac: '#d6b36a' }, [
  ctr(130, "600 40px/1 'Montserrat',sans-serif", '#f2ede4', 'GODT NYTT ÅR', 'letter-spacing:.35em;padding-left:.35em'),
  ctr(200, "900 380px/1 'Big Shoulders Display',sans-serif", '#d6b36a', '2027'),
  svg('left:0;top:0;width:1080px;height:1080px', [1080, 1080], [[starP(150, 260, 40, 8, 4) + starP(930, 220, 30, 6, 4) + starP(980, 560, 22, 5, 4) + starP(110, 600, 26, 5, 4) + starP(860, 120, 14, 3, 4), '#d6b36a']]),
  ctr(660, "italic 600 72px/1 'Cormorant Garamond',serif", '#f2ede4', '«Se, jeg gjør alle ting nye»'),
  ctr(770, "600 26px/1 'Montserrat',sans-serif", '#d6b36a', 'JOHANNES’ ÅPENBARING 21,5', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(930, "500 30px/1.4 'Montserrat',sans-serif", '#a9adb3', 'Nyttårsgudstjeneste fredag 1. januar kl. 12:00'),
])

// P2-10 Helligtrekongersdag – 4:5, stjerne med lyskjegle over tre kroner
addP('P2-10', 'Helligtrekongersdag', AJ, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Illustrativ / mørk', Referanse: 'Stjerne med lyskjegle ned over tre kroner, indigo natt', Bruk: 'helligtrekongersdag, epifani, Kristi åpenbaringsdag, juletiden',
  Fonter: 'Montserrat 600/500 · Cormorant Garamond 600 (104px) og kursiv', Farger: 'Bakgrunn #1D2147 · Tekst #F6EFDF · Støttefarge #E9C46A',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Lyskjegle, stjerne med glød, tre kroner', Innhold: BIB,
}, { bg: '#1d2147', tx: '#f6efdf', ac: '#e9c46a' }, [
  glow(540, 190, 220, 'rgba(233,196,106,.4)'),
  svg('left:0;top:0;width:1080px;height:680px', [1080, 680], [
    ['M520 200L560 200L860 640L220 640Z', '#e9c46a', 0.12],
    [starP(540, 190, 86, 20, 8, -90), '#e9c46a'], [starP(540, 190, 40, 10, 4, -45), '#fff4d6'],
    [crown(370, 620, 140) + crown(540, 600, 160) + crown(710, 620, 140), '#e9c46a'],
  ]),
  ctr(700, "600 28px/1 'Montserrat',sans-serif", '#e9c46a', 'KRISTI ÅPENBARING', 'letter-spacing:.3em;padding-left:.3em'),
  ctr(750, "600 104px/1 'Cormorant Garamond',serif", '#f6efdf', 'Helligtrekongersdag'),
  ctr(900, "italic 600 52px/1.25 'Cormorant Garamond',serif", '#f6efdf', '«Vi har sett stjernen hans gå opp,<br>og vi er kommet for å hylle ham»'),
  ctr(1050, "600 24px/1 'Montserrat',sans-serif", '#e9c46a', 'MATTEUS 2,2', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(1190, "500 30px/1 'Montserrat',sans-serif", '#c6c8de', 'Onsdag 6. januar · Kveldsgudstjeneste kl. 19:00'),
])

// P2-11 Juleevangeliet – Story, typografisk
addP('P2-11', 'Juleevangeliet – Frykt ikke!', AJ, 'Story 9:16', [1080, 1920], {
  Stil: 'Typografisk / lys', Referanse: 'Englenes ord i stor serif, juleevangeliet i kursiv og rødt bånd nederst', Bruk: 'jul, juleevangeliet, julaften, bibelvers',
  Fonter: 'Gloock (260px) · Instrument Serif (58px) · Inter 600', Farger: 'Bakgrunn #F4EDE1 · Tekst #1F2A44 · Støttefarge #B8432F',
  Bildefelt: 'Ingen', Effekter: 'Stjerne, rødt bånd med gudstjenestetider', Innhold: BIB,
}, { bg: '#f4ede1', tx: '#1f2a44', ac: '#b8432f' }, [
  svg('left:800px;top:260px;width:180px;height:180px', [180, 180], [[starP(90, 90, 88, 20, 8, -90), '#b8432f']]),
  div('left:90px;top:300px;font:400 260px/.95 \'Gloock\',serif;color:#1f2a44', 'Frykt<br>ikke!'),
  div('left:96px;top:860px;font:400 58px/1.25 \'Instrument Serif\',serif;color:#1f2a44', 'Jeg forkynner dere en stor glede,<br>en glede for hele folket:<br>I dag er det født dere en frelser<br>i Davids by.'),
  div('left:98px;top:1200px;font:600 28px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#b8432f', 'LUKAS 2,10–11'),
  div('left:0;top:1640px;width:1080px;height:280px;background:#b8432f'),
  ctr(1710, "600 38px/1.45 'Inter',sans-serif", '#f4ede1', 'Julegudstjenester på julaften<br>kl. 14:00 og 16:00'),
])

// ---------- Faste og påske ----------
// P2-12 Fastelavn – kvadrat, leken med fastelavnsris
{
  const feathers = [['#e0457b', [[760, 520, 700, 430], [900, 470, 960, 400], [830, 610, 900, 560]]], ['#f6c344', [[800, 450, 790, 360], [880, 560, 960, 540], [730, 600, 670, 560]]], ['#2bb3a3', [[850, 420, 880, 340], [760, 690, 700, 660], [920, 640, 990, 640]]], ['#8a5cc7', [[720, 480, 650, 470], [960, 500, 1020, 460], [840, 700, 870, 640]]]]
  addP('P2-12', 'Fastelavn', FP, 'Instagram 1:1', [1080, 1080], {
    Stil: 'Illustrativ / leken', Referanse: 'Fastelavnsris med fargerike fjær i en krukke, stor tittel og håndskrift', Bruk: 'fastelavn, fastelavnssøndag, inngangen til fastetiden, familiegudstjeneste, barn',
    Fonter: 'Bricolage Grotesque 800 (150px) · Caveat 700 (76px) · Bricolage Grotesque 700/500', Farger: 'Bakgrunn #FFF3E3 · Tekst #3B2340 · Støttefarge #E0457B',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Ris med fjær i fire farger, krukke', Innhold: ARR,
  }, { bg: '#fff3e3', tx: '#3b2340', ac: '#e0457b' }, [
    div('left:80px;top:110px;font:800 150px/1 \'Bricolage Grotesque\',sans-serif;letter-spacing:-.03em;color:#3b2340', 'Fastelavn'),
    div('left:90px;top:290px;font:700 76px/1.05 \'Caveat\',cursive;color:#e0457b', 'boller, karneval<br>og familiegudstjeneste'),
    svg('left:0;top:0;width:1080px;height:1080px', [1080, 1080], [
      [leaf(840, 820, 760, 460, 4) + leaf(840, 820, 830, 400, 4) + leaf(840, 820, 900, 440, 4) + leaf(840, 820, 950, 560, 4) + leaf(840, 820, 720, 580, 4) + leaf(840, 820, 880, 680, 4), '#7a5a3a'],
      ...feathers.map(([c, L]) => [L.map(([a, b, x, y]) => leaf(a, b, x, y, 20)).join(''), c]),
      ['M740 800L940 800L910 1000Q840 1030 770 1000Z', '#3b2340'], [rect(740, 800, 200, 26), '#e0457b'],
    ]),
    div('left:90px;top:620px;font:700 42px/1.2 \'Bricolage Grotesque\',sans-serif;color:#3b2340', 'Søndag 7. februar kl. 11:00'),
    div('left:90px;top:690px;font:500 36px/1.45 \'Bricolage Grotesque\',sans-serif;color:#3b2340', 'Kom gjerne utkledd!<br>Boller med krem etterpå'),
    div('left:90px;top:880px;font:700 30px/1 \'Bricolage Grotesque\',sans-serif;color:#fff3e3;background:#e0457b;padding:16px 28px;border-radius:999px', 'For hele familien'),
  ])
}

// P2-13 Askeonsdag – Story, stille og grå med askekors
addP('P2-13', 'Askeonsdag', FP, 'Story 9:16', [1080, 1920], {
  Stil: 'Minimalistisk / lys', Referanse: 'Stort, mykt askekors på varm grå flate, stille typografi', Bruk: 'askeonsdag, fastetiden, faste, kveldsgudstjeneste',
  Fonter: 'Montserrat 600/500 · Cormorant Garamond 600 (130px) og kursiv', Farger: 'Bakgrunn #E7E4DF · Tekst #2B2A28 · Støttefarge #6D5B7B',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Askekors med uskarpe kanter (gjennomsiktige flekker)', Innhold: ARR,
}, { bg: '#e7e4df', tx: '#2b2a28', ac: '#6d5b7b' }, [
  ctr(170, "600 34px/1 'Montserrat',sans-serif", '#2b2a28', 'ASKEONSDAG', 'letter-spacing:.4em;padding-left:.4em'),
  svg('left:240px;top:320px;width:600px;height:620px', [600, 620], [
    [circ(300, 260, 250), '#4a4743', 0.05],
    [cross(300, 40, 540, 86), '#4a4743', 0.82],
  ]),
  ctr(1010, "600 130px/1 'Cormorant Garamond',serif", '#2b2a28', 'Fastetiden<br>begynner'),
  ctr(1320, "italic 600 54px/1.2 'Cormorant Garamond',serif", '#6d5b7b', '«Vend om til meg av hele ditt hjerte»'),
  ctr(1410, "600 26px/1 'Montserrat',sans-serif", '#6d5b7b', 'JOEL 2,12', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(1580, "500 36px/1.5 'Montserrat',sans-serif", '#2b2a28', 'Onsdag 10. februar kl. 19:00<br>Stille kveldsgudstjeneste'),
])

// P2-14 Fastetiden – 4:5, typografisk fiolett med stort tall
addP('P2-14', 'Fastetiden – 40 dager', FP, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Typografisk / mørk', Referanse: 'Stort tall 40 i Bodoni, fastetidens fiolett og samtalegrupper', Bruk: 'fastetiden, faste, samtalegrupper, påske, bønn',
  Fonter: 'Bodoni Moda 800 (520px) og kursiv · DM Serif Display (120px) · Inter 600/400', Farger: 'Bakgrunn #2C1B3D · Tekst #F2E9F5 · Støttefarge #C9A2E0',
  Bildefelt: 'Ingen', Effekter: 'Tynn strek', Innhold: BIB,
}, { bg: '#2c1b3d', tx: '#f2e9f5', ac: '#c9a2e0' }, [
  div('left:60px;top:30px;font:800 520px/1 \'Bodoni Moda\',serif;letter-spacing:-.04em;color:#c9a2e0', '40'),
  div('left:700px;top:390px;font:italic 500 110px/1 \'Bodoni Moda\',serif;color:#f2e9f5', 'dager'),
  div('left:80px;top:650px;font:400 120px/1 \'DM Serif Display\',serif;color:#f2e9f5', 'Fastetiden'),
  div('left:84px;top:820px;font:400 36px/1.45 \'Inter\',sans-serif;color:#ddd0e6', 'En vandring mot påske – med bønn,<br>stillhet og omsorg for andre'),
  div('left:84px;top:980px;width:120px;height:5px;background:#c9a2e0'),
  div('left:84px;top:1030px;font:600 34px/1.4 \'Inter\',sans-serif;color:#c9a2e0', 'Samtalegrupper onsdager kl. 19:00'),
  div('left:84px;top:1090px;font:400 30px/1.4 \'Inter\',sans-serif;color:#ddd0e6', 'Fra askeonsdag 10. februar til påskeaften'),
])

// P2-15 Palmesøndag – 4:5, illustrativ med palmegrener
addP('P2-15', 'Palmesøndag – Hosianna', FP, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Illustrativ / lys', Referanse: 'Palmegrener som krysser hverandre nederst, Hosianna i stor kursiv', Bruk: 'palmesøndag, påske, stille uke, familiegudstjeneste',
  Fonter: 'Montserrat 600/500 · Playfair Display 700 kursiv (150px) · Cormorant Garamond 600 kursiv', Farger: 'Bakgrunn #F2F0E4 · Tekst #1F3B2A · Støttefarge #C6893A',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Fire palmegrener i to grønne toner', Innhold: ARR,
}, { bg: '#f2f0e4', tx: '#1f3b2a', ac: '#c6893a' }, [
  ctr(140, "600 32px/1 'Montserrat',sans-serif", '#a46c22', 'PALMESØNDAG', 'letter-spacing:.35em;padding-left:.35em'),
  ctr(200, "italic 700 150px/1.1 'Playfair Display',serif", '#1f3b2a', 'Hosianna!'),
  ctr(420, "italic 600 56px/1.2 'Cormorant Garamond',serif", '#1f3b2a', '«Velsignet er han som kommer<br>i Herrens navn!»'),
  ctr(570, "600 26px/1 'Montserrat',sans-serif", '#a46c22', 'MATTEUS 21,9', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(650, "500 32px/1 'Montserrat',sans-serif", '#1f3b2a', 'Søndag 21. mars kl. 11:00 · Familiegudstjeneste'),
  svg('left:0;top:720px;width:1080px;height:630px', [1080, 630], [
    [frond(80, 640, 560, 120, 16, 110) + frond(1000, 640, 520, 110, 16, 110), '#3f7a4a'],
    [frond(260, 660, 440, 150, 13, 85) + frond(820, 660, 640, 160, 13, 85), '#6fa063'],
  ]),
])

// P2-16 Skjærtorsdag – Story, mørk med kalk og brød
addP('P2-16', 'Skjærtorsdag – nattverd', FP, 'Story 9:16', [1080, 1920], {
  Stil: 'Elegant / mørk', Referanse: 'Kalk og brød i varm glød på mørk flate, stille serif', Bruk: 'skjærtorsdag, påske, stille uke, nattverd, nattverdgudstjeneste',
  Fonter: 'Cormorant Garamond 600 (150px) og kursiv · Montserrat 500', Farger: 'Bakgrunn #1A1512 · Tekst #F3E7D6 · Støttefarge #C89B5A',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Glød, kalk og brødleiv', Innhold: ARR,
}, { bg: '#1a1512', tx: '#f3e7d6', ac: '#c89b5a' }, [
  glow(540, 620, 420, 'rgba(200,155,90,.25)'),
  svg('left:360px;top:330px;width:360px;height:468px', [200, 260], [[CUP, '#c89b5a'], [rect(40, 26, 120, 6), '#f3e7d6', 0.35]]),
  svg('left:150px;top:720px;width:300px;height:200px', [300, 200], [[ell(150, 120, 140, 70), '#a8743e'], [rect(110, 70, 8, 90) + rect(170, 66, 8, 90), '#1a1512', 0.4]]),
  ctr(960, "600 150px/1 'Cormorant Garamond',serif", '#f3e7d6', 'Skjærtorsdag'),
  ctr(1160, "italic 600 62px/1 'Cormorant Garamond',serif", '#c89b5a', '«Gjør dette til minne om meg»'),
  ctr(1260, "600 26px/1 'Montserrat',sans-serif", '#c89b5a', 'LUKAS 22,19', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(1430, "500 38px/1.5 'Montserrat',sans-serif", '#f3e7d6', 'Torsdag 25. mars kl. 19:00<br>Nattverdgudstjeneste'),
  ctr(1700, "500 32px/1 'Montserrat',sans-serif", '#a79a8a', 'Alle er velkommen til Herrens bord'),
])

// P2-17 Langfredag – A4, nøktern og verdig: tynt kors, stillhet
addP('P2-17', 'Langfredag', FP, 'A4 plakat', [2480, 3508], {
  Stil: 'Minimalistisk / mørk', Referanse: 'Nøktern plakat: et tynt kors og mye luft, lavmælt typografi', Bruk: 'langfredag, påske, stille uke, pasjonsgudstjeneste',
  Fonter: 'Cormorant Garamond 500 (300px) og kursiv · Montserrat 500/400', Farger: 'Bakgrunn #141414 · Tekst #E9E6E1 · Støttefarge #A8A39C',
  Bildefelt: 'Ingen', Effekter: 'Ingen pynt – bare et tynt kors', Innhold: ARR,
}, { bg: '#141414', tx: '#e9e6e1', ac: '#a8a39c' }, [
  svg('left:940px;top:420px;width:600px;height:1400px', [600, 1400], [[cross(300, 0, 1400, 26), '#e9e6e1']]),
  ctr(2120, "500 300px/1 'Cormorant Garamond',serif", '#e9e6e1', 'Langfredag'),
  ctr(2500, "italic 500 140px/1 'Cormorant Garamond',serif", '#a8a39c', '«Det er fullbrakt»'),
  ctr(2700, "500 56px/1 'Montserrat',sans-serif", '#a8a39c', 'JOHANNES 19,30', 'letter-spacing:.3em;padding-left:.3em'),
  ctr(2960, "400 64px/1 'Montserrat',sans-serif", '#e9e6e1', 'Fredag 26. mars kl. 11:00 · Pasjonsgudstjeneste'),
  ctr(3070, "400 56px/1 'Montserrat',sans-serif", '#8c8781', 'Lesning av lidelseshistorien, stillhet og bønn'),
])

// P2-18 Påskeaften – Story, fra mørke til lys: påskelyset
addP('P2-18', 'Påskeaften – påskenatt', FP, 'Story 9:16', [1080, 1920], {
  Stil: 'Elegant / mørk', Referanse: 'Høyt påskelys med glød, natt som går over i morgengry nederst', Bruk: 'påskeaften, påskenatt, påske, kveldsgudstjeneste ved levende lys',
  Fonter: 'DM Serif Display (150px) · Cormorant Garamond 600 kursiv · Montserrat 500', Farger: 'Bakgrunn #0D1426 · Tekst #FBF1E4 · Støttefarge #F2B866',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Gradient fra natt til morgengry, glød, påskelys med kors', Innhold: ARR,
}, { bg: '#0d1426', tx: '#fbf1e4', ac: '#f2b866' }, [
  div('inset:0;background:linear-gradient(180deg,#0d1426 0%,#1d2140 55%,#5a3a4a 85%,#a8634a 100%)'),
  glow(540, 380, 360, 'rgba(242,184,102,.35)'),
  svg('left:440px;top:260px;width:200px;height:820px', [200, 820], [
    [rect(40, 160, 120, 660), '#f4ead8'], [rect(124, 160, 36, 660), '#dccdb4'], [cross(100, 300, 150, 18), '#a8322d'],
    [wick(100, 160, 120), '#3b2a1a'], [flame(100, 146, 150), '#f2a33a'], [flame(100, 140, 80), '#fff0c2'],
  ]),
  ctr(1170, "400 150px/1 'DM Serif Display',serif", '#fbf1e4', 'Påskeaften'),
  ctr(1350, "italic 600 66px/1 'Cormorant Garamond',serif", '#f2b866', 'Fra mørke til lys'),
  ctr(1500, "500 36px/1.5 'Montserrat',sans-serif", '#fbf1e4', 'Lørdag 27. mars kl. 22:30<br>Påskenatt ved levende lys'),
])

// P2-19 Kristus er oppstanden – A3, fotografisk, lys
addP('P2-19', 'Påskedag – Kristus er oppstanden', FP, 'A3 plakat', [3508, 4961], {
  Stil: 'Fotografisk / lys', Referanse: 'Stort bilde med avrundede hjørner, påskehilsen med svar under', Bruk: 'første påskedag, påske, oppstandelse, høytidsgudstjeneste, påskefrokost',
  Fonter: 'Playfair Display 700 (260px) og kursiv 400 · Montserrat 600/500', Farger: 'Bakgrunn #FBF4E6 · Tekst #2A2418 · Støttefarge #D08A2E',
  Bildefelt: '1 felt, stort med marg (3008×2800)', Effekter: 'Kort strek i støttefargen', Innhold: ARR,
}, { bg: '#fbf4e6', tx: '#2a2418', ac: '#d08a2e' }, [
  ph('left:250px;top:250px;width:3008px;height:2800px;border-radius:60px', 'soloppgang'),
  ctr(3230, "700 260px/1 'Playfair Display',serif", '#2a2418', 'Kristus er oppstanden!'),
  ctr(3540, "italic 400 170px/1 'Playfair Display',serif", '#b3701c', 'Ja, han er sannelig oppstanden!'),
  div('left:1554px;top:3820px;width:400px;height:8px;background:#d08a2e'),
  ctr(3930, "600 110px/1 'Montserrat',sans-serif", '#2a2418', 'Første påskedag · Søndag 28. mars kl. 11:00'),
  ctr(4110, "500 80px/1.4 'Montserrat',sans-serif", '#6b5f4a', 'Høytidsgudstjeneste med kor og nattverd<br>Påskefrokost i menighetssalen fra kl. 9:30'),
])

// P2-20 Han lever! – kvadrat, moderne og knallgul
addP('P2-20', 'Påske – Han lever!', FP, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Moderne / lys', Referanse: 'Stor, tett tittel på knallgult med sol bak, kort info', Bruk: 'påskedag, påske, oppstandelse, sosiale medier',
  Fonter: 'Anton (330px) · Inter 700/500', Farger: 'Bakgrunn #FFD23F · Tekst #1B1B1B · Støttefarge #FFFFFF',
  Bildefelt: 'Ingen', Effekter: 'Hvit sol bak tittelen', Innhold: BIB,
}, { bg: '#ffd23f', tx: '#1b1b1b', ac: '#ffffff' }, [
  div('left:560px;top:-120px;width:680px;height:680px;border-radius:50%;background:#ffffff;opacity:.85'),
  div('left:64px;top:40px;font:400 330px/.9 \'Anton\',sans-serif;color:#1b1b1b', 'HAN<br>LEVER!'),
  div('left:72px;top:780px;font:700 40px/1.2 \'Inter\',sans-serif;color:#1b1b1b', 'Påskedag · Søndag 28. mars kl. 11:00'),
  div('left:72px;top:845px;font:500 36px/1.2 \'Inter\',sans-serif;color:#1b1b1b', 'Velkommen til påskefest i kirken!'),
  div('left:72px;top:960px;font:500 26px/1.2 \'Inter\',sans-serif;color:#5a4a10', '«Han er ikke her, han er stått opp» · Matteus 28,6'),
])

// P2-21 Påsken i kirken – flygeblad A5, alle gudstjenestene i den stille uke og påsken
addP('P2-21', 'Gudstjenester i påsken', FP, 'Flygeblad A5', [1748, 2480], {
  Stil: 'Tradisjonell / lys', Referanse: 'Flygeblad med påskens seks dager i rader: navn, dato og innhold', Bruk: 'påske, stille uke, palmesøndag, skjærtorsdag, langfredag, påskedag, program',
  Fonter: 'Cormorant Garamond 600 (170px / 76px) og kursiv · Montserrat 600/500/400', Farger: 'Bakgrunn #F7F3EA · Tekst #2C2A3A · Støttefarge #6A3F7A',
  Bildefelt: 'Ingen', Effekter: 'Kors med solskive, tynne skillelinjer', Innhold: PRG,
}, { bg: '#f7f3ea', tx: '#2c2a3a', ac: '#6a3f7a' }, [
  svg('left:814px;top:110px;width:120px;height:140px', [120, 140], [[ring(60, 60, 50, 6), '#d08a2e', null, true], [cross(60, 0, 140, 12), '#6a3f7a']]),
  ctr(270, "600 170px/1 'Cormorant Garamond',serif", '#2c2a3a', 'Påsken i kirken'),
  ctr(480, "500 40px/1 'Montserrat',sans-serif", '#6a3f7a', 'Gudstjenester i den stille uke og i påsken'),
  ...[['Palmesøndag', 'Søndag 21. mars · kl. 11:00', 'Familiegudstjeneste med palmegrener'], ['Skjærtorsdag', 'Torsdag 25. mars · kl. 19:00', 'Nattverdgudstjeneste'], ['Langfredag', 'Fredag 26. mars · kl. 11:00', 'Pasjonsgudstjeneste'], ['Påskeaften', 'Lørdag 27. mars · kl. 22:30', 'Påskenatt ved levende lys'], ['Første påskedag', 'Søndag 28. mars · kl. 11:00', 'Høytidsgudstjeneste og påskefrokost'], ['Andre påskedag', 'Mandag 29. mars · kl. 12:00', 'Emmausvandring fra kirken']].flatMap(([a, b, c], i) => {
    const y = 620 + i * 260
    return [
      div(`left:180px;top:${y}px;font:600 76px/1 'Cormorant Garamond',serif;color:#2c2a3a`, a),
      div(`right:180px;top:${y + 22}px;text-align:right;font:600 38px/1 'Montserrat',sans-serif;color:#6a3f7a`, b),
      div(`left:182px;top:${y + 106}px;font:400 38px/1 'Montserrat',sans-serif;color:#5d5868`, c),
      ...(i < 5 ? [div(`left:180px;top:${y + 200}px;width:1388px;height:2px;background:#2c2a3a;opacity:.15`)] : []),
    ]
  }),
  ctr(2240, "italic 600 64px/1 'Cormorant Garamond',serif", '#6a3f7a', 'Velkommen til påskens gudstjenester'),
])

// P2-22 Emmausvandring – Facebook-arrangement, foto til venstre med bølget kant
addP('P2-22', 'Emmausvandring – andre påskedag', FP, 'Facebook-arrangement', [1920, 1005], {
  Stil: 'Fotografisk / lys', Referanse: 'Arrangementsbilde: turfoto til venstre med bølget kant, tittel og praktisk info til høyre', Bruk: 'andre påskedag, påsketiden, påske, tur, Emmausvandring',
  Fonter: 'Inter 700/600/400 · Fraunces 700 (130px)', Farger: 'Bakgrunn #EEF1E6 · Tekst #22352A · Støttefarge #C0703A',
  Bildefelt: '1 felt, venstre del (1000×1005)', Effekter: 'Bølget kant mot bildet, blader', Innhold: ARR,
}, { bg: '#eef1e6', tx: '#22352a', ac: '#c0703a' }, [
  ph('left:0;top:0;width:1000px;height:1005px', 'tur'),
  svg('left:930px;top:0;width:100px;height:1005px', [100, 1005], [['M100 0L60 0Q0 125 60 250T60 500T60 750T60 1005L100 1005Z', '#eef1e6']]),
  div('left:1090px;top:200px;font:700 26px/1 \'Inter\',sans-serif;letter-spacing:.3em;color:#c0703a', 'ANDRE PÅSKEDAG'),
  div('left:1084px;top:250px;font:700 130px/1 \'Fraunces\',serif;color:#22352a;letter-spacing:-.02em', 'Emmaus-<br>vandring'),
  div('left:1090px;top:540px;font:400 34px/1.4 \'Inter\',sans-serif;color:#3d4d42', 'Vi går sammen og deler tanker<br>om påskens budskap'),
  div('left:1090px;top:700px;font:600 30px/1.4 \'Inter\',sans-serif;color:#22352a', 'Mandag 29. mars kl. 12:00 · Fra kirkebakken'),
  div('left:1090px;top:760px;font:400 28px/1.4 \'Inter\',sans-serif;color:#55665a', 'Ca. 5 km · Ta med niste og godt skotøy'),
  svg('left:1640px;top:820px;width:200px;height:140px', [200, 140], [[leaf(20, 120, 120, 30, 22) + leaf(80, 130, 190, 70, 20), '#6f9a5b']]),
])

// ---------- Kirkeårets merkedager ----------
// P2-23 Kristi himmelfartsdag – 4:5, lys himmel med skyer og stråler
{
  let rays = ''
  for (let i = 0; i < 12; i++) { const a = (-150 + i * 10) * Math.PI / 180, b = a + 0.05; rays += `M540 -60L${f1(540 + Math.cos(a) * 1400)} ${f1(-60 - Math.sin(a) * 1400)}L${f1(540 + Math.cos(b) * 1400)} ${f1(-60 - Math.sin(b) * 1400)}Z` }
  addP('P2-23', 'Kristi himmelfartsdag', KM, 'Instagram 4:5', [1080, 1350], {
    Stil: 'Elegant / lys', Referanse: 'Lys himmel med stråler ovenfra og skyer nederst, rolig serif', Bruk: 'Kristi himmelfartsdag, himmelfart, gudstjeneste',
    Fonter: 'Montserrat 600/500 · Cormorant Garamond 600 (120px) og kursiv', Farger: 'Bakgrunn #F6F1E8 · Tekst #1F3550 · Støttefarge #D6A84E',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Himmelgradient, lysstråler, skyer', Innhold: ARR,
  }, { bg: '#f6f1e8', tx: '#1f3550', ac: '#d6a84e' }, [
    div('inset:0;background:linear-gradient(180deg,#cfe3f3 0%,#f6f1e8 70%)'),
    svg('left:0;top:0;width:1080px;height:1350px', [1080, 1350], [[rays, '#ffffff', 0.35]]),
    ctr(220, "600 28px/1 'Montserrat',sans-serif", '#a77a1e', 'TORSDAG 6. MAI', 'letter-spacing:.3em;padding-left:.3em'),
    ctr(280, "600 120px/1 'Cormorant Garamond',serif", '#1f3550', 'Kristi<br>himmelfartsdag'),
    ctr(580, "italic 600 56px/1.2 'Cormorant Garamond',serif", '#1f3550', '«Jeg er med dere alle dager<br>inntil verdens ende»'),
    ctr(730, "600 26px/1 'Montserrat',sans-serif", '#a77a1e', 'MATTEUS 28,20', 'letter-spacing:.2em;padding-left:.2em'),
    ctr(820, "500 32px/1 'Montserrat',sans-serif", '#1f3550', 'Gudstjeneste kl. 11:00 · Kirkekaffe i hagen'),
    svg('left:0;top:950px;width:1080px;height:400px', [1080, 400], [[cloud(160, 400, 420) + cloud(560, 420, 520) + cloud(960, 400, 440), '#ffffff']]),
  ])
}

// P2-24 Pinse – Story, lys og moderne med due og vind
addP('P2-24', 'Pinse – Kirkens fødselsdag', KM, 'Story 9:16', [1080, 1920], {
  Stil: 'Moderne / lys', Referanse: 'Stor due i rødt med vindlinjer, kraftig tittel nederst', Bruk: 'pinse, første pinsedag, festgudstjeneste, kirkens fødselsdag',
  Fonter: 'Syne 800 (260px) · Space Grotesk 600/500 · Instrument Serif kursiv', Farger: 'Bakgrunn #FFF6EA · Tekst #B2321F · Støttefarge #F29A38',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Due, vindlinjer, myk oransje sirkel', Innhold: ARR,
}, { bg: '#fff6ea', tx: '#b2321f', ac: '#f29a38' }, [
  div('left:420px;top:160px;width:760px;height:760px;border-radius:50%;background:#f29a38;opacity:.18'),
  svg('left:0;top:250px;width:1080px;height:620px', [1080, 620], [
    [wave(60, 1020, 470, 26, 240, 8) + wave(160, 900, 540, 20, 200, 7) + wave(40, 700, 600, 16, 180, 6), '#f29a38'],
  ]),
  svg('left:160px;top:200px;width:760px;height:494px', [200, 130], [[DOVE[2], '#e4573f'], [DOVE[0], '#b2321f'], [DOVE[3], '#b2321f'], [DOVE[1], '#d0402a']]),
  div('left:80px;top:1020px;font:800 190px/1 \'Syne\',sans-serif;letter-spacing:-.03em;color:#b2321f', 'Pinse'),
  div('left:88px;top:1320px;font:600 60px/1 \'Space Grotesk\',sans-serif;color:#3a2a24', 'Kirkens fødselsdag'),
  div('left:88px;top:1430px;font:500 38px/1.45 \'Space Grotesk\',sans-serif;color:#3a2a24', 'Søndag 16. mai kl. 11:00<br>Festgudstjeneste og pinsekake'),
  div('left:88px;top:1640px;font:italic 400 50px/1.2 \'Instrument Serif\',serif;color:#b2321f', '«Dere skal få kraft når Den hellige ånd<br>kommer over dere»'),
  div('left:90px;top:1790px;font:600 24px/1 \'Space Grotesk\',sans-serif;letter-spacing:.2em;color:#c66a17', 'APOSTLENES GJERNINGER 1,8'),
])

// P2-25 God pinse – kirkeskjerm, fotografisk med flammer
addP('P2-25', 'God pinse – kirkeskjerm', KM, 'Kirkeskjerm', [1920, 1080], {
  Stil: 'Fotografisk / mørk', Referanse: 'Kirkeskjerm med foto over hele flaten, mørk toning fra venstre og flammer over tittelen', Bruk: 'pinse, festgudstjeneste, kirkeskjerm, velkomstskjerm',
  Fonter: 'DM Serif Display (170px) · Inter 700/500', Farger: 'Bakgrunn #2A0F0C · Tekst #FFF3E6 · Støttefarge #FF9A3D',
  Bildefelt: '1 felt, hele flaten (lovsang eller kirkerom)', Effekter: 'Toning fra venstre, tre flammer', Innhold: PRG,
}, { bg: '#2a0f0c', tx: '#fff3e6', ac: '#ff9a3d' }, [
  ph('left:0;top:0;width:1920px;height:1080px', 'lovsang'),
  div('inset:0;background:linear-gradient(90deg,#2a0f0c 0%,rgba(42,15,12,.85) 40%,rgba(42,15,12,0) 80%)'),
  svg('left:120px;top:190px;width:240px;height:170px', [240, 170], [[flame(50, 170, 120) + flame(120, 170, 165) + flame(190, 170, 120), '#ff9a3d'], [flame(50, 168, 64) + flame(120, 168, 90) + flame(190, 168, 64), '#ffd77a']]),
  div('left:116px;top:390px;font:400 170px/1 \'DM Serif Display\',serif;color:#fff3e6', 'God pinse!'),
  div('left:122px;top:600px;font:500 44px/1.3 \'Inter\',sans-serif;color:#fff3e6', 'Velkommen til festgudstjeneste'),
  div('left:122px;top:680px;font:700 36px/1.3 \'Inter\',sans-serif;color:#ff9a3d', 'Første pinsedag · kl. 11:00'),
])

// P2-26 Treenighetssøndag – kvadrat, minimalistisk med tre sirkler
addP('P2-26', 'Treenighetssøndag', KM, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Minimalistisk / lys', Referanse: 'Tre sirkler som griper inn i hverandre, enkel serif under', Bruk: 'treenighetssøndag, høymesse, gudstjeneste',
  Fonter: 'Fraunces 600 (92px) · Inter 600/500', Farger: 'Bakgrunn #F1EFE9 · Tekst #1C2B3A · Støttefarge #3C7A8C',
  Bildefelt: 'Ingen', Effekter: 'Tre sirkelringer', Innhold: BIB,
}, { bg: '#f1efe9', tx: '#1c2b3a', ac: '#3c7a8c' }, [
  svg('left:240px;top:110px;width:600px;height:560px', [600, 560], [
    [ring(300, 200, 170, 12), '#3c7a8c', null, true], [ring(210, 355, 170, 12), '#1c2b3a', null, true], [ring(390, 355, 170, 12), '#c48a3a', null, true],
  ]),
  ctr(720, "600 92px/1 'Fraunces',serif", '#1c2b3a', 'Treenighetssøndag'),
  ctr(845, "500 34px/1 'Inter',sans-serif", '#3c7a8c', 'Fader · Sønn · Hellig ånd', 'letter-spacing:.08em'),
  ctr(940, "500 28px/1 'Inter',sans-serif", '#5a6470', 'Søndag 23. mai kl. 11:00 · Høymesse'),
])

// P2-27 Allehelgensdag – 4:5, lys og rolig med telys
{
  const xs = [230, 330, 430, 540, 650, 750, 850]
  addP('P2-27', 'Allehelgensdag – vi minnes og takker', KM, 'Instagram 4:5', [1080, 1350], {
    Stil: 'Elegant / lys', Referanse: 'Rolig, lys plakat med en rekke tente telys nederst', Bruk: 'allehelgensdag, allehelgen, minnegudstjeneste, vi minnes, sorg',
    Fonter: 'Cormorant Garamond 600 (128px) og kursiv · Montserrat 600/400', Farger: 'Bakgrunn #F3EFE8 · Tekst #2E3338 · Støttefarge #9A7B4F',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Sju telys med egne flammelag, svak glød', Innhold: ARR,
  }, { bg: '#f3efe8', tx: '#2e3338', ac: '#9a7b4f' }, [
    glow(540, 1120, 420, 'rgba(240,180,90,.22)'),
    ctr(250, "600 128px/1 'Cormorant Garamond',serif", '#2e3338', 'Allehelgensdag'),
    ctr(410, "italic 600 66px/1 'Cormorant Garamond',serif", '#9a7b4f', 'Vi minnes og takker'),
    ctr(540, "400 30px/1.55 'Montserrat',sans-serif", '#2e3338', 'Ved gudstjenesten leses navnene på dem<br>som er gravlagt fra menigheten det siste året,<br>og vi tenner lys for dem.'),
    ctr(790, "600 34px/1 'Montserrat',sans-serif", '#2e3338', 'Søndag 7. november kl. 11:00'),
    svg('left:0;top:1000px;width:1080px;height:260px', [1080, 260], [
      [xs.map((x) => rect(x - 36, 150, 72, 40)).join(''), '#d9d1c3'], [xs.map((x) => rect(x - 30, 140, 60, 14)).join(''), '#f8f4ec'],
      [xs.map((x) => wick(x, 140, 50)).join(''), '#3b2a1a'], ...xs.map((x) => [flame(x, 132, 60), '#f0a63a']), [xs.map((x) => flame(x, 128, 30)).join(''), '#fff3c8'],
    ]),
    ctr(1270, "400 26px/1 'Montserrat',sans-serif", '#6a6e72', 'Alle er velkommen – også du som sørger'),
  ])
}

// P2-28 Reformasjonsdagen – 4:5, typografisk
addP('P2-28', 'Reformasjonsdagen – Av nåde ved tro', KM, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Typografisk / mørk', Referanse: 'Tung, stablet tittel i to farger, bibelord i kursiv', Bruk: 'reformasjonsdagen, gudstjeneste, tema-søndag',
  Fonter: 'Inter 700/500 · Archivo Black (170px) · Instrument Serif kursiv', Farger: 'Bakgrunn #1B1B1F · Tekst #F1EDE4 · Støttefarge #D0453A',
  Bildefelt: 'Ingen', Effekter: 'Tynn strek', Innhold: BIB,
}, { bg: '#1b1b1f', tx: '#f1ede4', ac: '#d0453a' }, [
  div('left:80px;top:140px;font:700 28px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#d0453a', 'REFORMASJONSDAGEN · 31. OKTOBER'),
  div('left:74px;top:220px;font:400 170px/1.05 \'Archivo Black\',sans-serif;color:#f1ede4', 'AV NÅDE'),
  div('left:74px;top:400px;font:400 170px/1.05 \'Archivo Black\',sans-serif;color:#d0453a', 'VED TRO'),
  div('left:80px;top:650px;font:italic 400 58px/1.2 \'Instrument Serif\',serif;color:#f1ede4', '«For av nåde er dere frelst, ved tro»'),
  div('left:82px;top:745px;font:700 24px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#d0453a', 'EFESERNE 2,8'),
  div('left:80px;top:1010px;width:920px;height:2px;background:#f1ede4;opacity:.25'),
  div('left:80px;top:1060px;font:500 32px/1.45 \'Inter\',sans-serif;color:#cfcac0', 'Søndag 31. oktober kl. 11:00<br>Vi markerer reformasjonsdagen med gudstjeneste<br>og samtale om nåden i kirkekaffen'),
])

// ---------- Kirkelige handlinger ----------
// P2-29 Dåp – invitasjon A5, lys med runde bølger
addP('P2-29', 'Dåp – invitasjon', KH, 'Invitasjon A5', [1748, 2480], {
  Stil: 'Elegant / lys', Referanse: 'Dåpsinvitasjon: rundt bilde med ring, vannringer, skrift og bibelord', Bruk: 'dåp, dåpsinvitasjon, dåpsgudstjeneste, familie',
  Fonter: 'Pinyon Script (150px) · Cormorant Garamond 600 (120px) og kursiv · Montserrat 500', Farger: 'Bakgrunn #F2F6F7 · Tekst #2A3D4A · Støttefarge #7FA6B8',
  Bildefelt: '1 felt, rundt (800×800)', Effekter: 'Ring rundt bildet, vannringer, dråper', Innhold: ARR,
}, { bg: '#f2f6f7', tx: '#2a3d4a', ac: '#7fa6b8' }, [
  svg('left:0;top:0;width:1748px;height:2480px', [1748, 2480], [[ringE(874, 2420, 700, 120, 6) + ringE(874, 2420, 500, 80, 6) + ringE(874, 2420, 300, 46, 6), '#7fa6b8', 0.5, true], [flame(260, 420, 90) + flame(1480, 760, 70) + flame(1420, 300, 50), '#7fa6b8', 0.6]]),
  div('left:444px;top:230px;width:860px;height:860px;border-radius:50%;border:6px solid #7fa6b8;box-sizing:border-box'),
  ph('left:474px;top:260px;width:800px;height:800px;border-radius:50%', 'barnet'),
  ctr(1160, "400 150px/1.1 'Pinyon Script',cursive", '#2a3d4a', 'Invitasjon til dåp'),
  ctr(1400, "600 120px/1 'Cormorant Garamond',serif", '#2a3d4a', 'Nora Nordmann'),
  div('left:774px;top:1580px;width:200px;height:3px;background:#7fa6b8'),
  ctr(1640, "500 44px/1.6 'Montserrat',sans-serif", '#4a5d6a', 'Søndag 18. april kl. 11:00 · Nordre kirke<br>Dåpslunsj hjemme hos oss etterpå'),
  ctr(1880, "italic 600 64px/1 'Cormorant Garamond',serif", '#557f93', '«La de små barna komme til meg»'),
  ctr(1980, "500 30px/1 'Montserrat',sans-serif", '#557f93', 'MARKUS 10,14', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(2120, "500 36px/1 'Montserrat',sans-serif", '#4a5d6a', 'Svar til Kari innen 10. april'),
])

// P2-30 Gratulerer med dåpen – 4:5, fotografisk
addP('P2-30', 'Dåp – gratulerer med dåpen', KH, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Fotografisk / lys', Referanse: 'Stort bilde øverst med bølget underkant, varm gratulasjon under', Bruk: 'dåp, gratulasjon, dåpsgudstjeneste, sosiale medier',
  Fonter: 'DM Serif Display (110px) · Montserrat 600/500', Farger: 'Bakgrunn #E9F1F2 · Tekst #1E3A46 · Støttefarge #E6A06B',
  Bildefelt: '1 felt, øverste del (1080×860)', Effekter: 'Bølget kant, dråpe', Innhold: HV,
}, { bg: '#e9f1f2', tx: '#1e3a46', ac: '#e6a06b' }, [
  ph('left:0;top:0;width:1080px;height:880px', 'dåpsbarnet'),
  svg('left:0;top:800px;width:1080px;height:120px', [1080, 120], [['M0 60Q135 0 270 60T540 60T810 60T1080 60L1080 120L0 120Z', '#e9f1f2']]),
  svg('left:500px;top:860px;width:80px;height:100px', [80, 100], [[flame(40, 98, 96), '#e6a06b']]),
  ctr(960, "400 110px/1.05 'DM Serif Display',serif", '#1e3a46', 'Gratulerer<br>med dåpen!'),
  ctr(1210, "500 34px/1.4 'Montserrat',sans-serif", '#3d5a66', 'I dag ble Oskar døpt i Nordre kirke'),
])

// P2-31 Bryllup – invitasjon A5, elegant med ringer og eukalyptus
addP('P2-31', 'Bryllup – invitasjon', KH, 'Invitasjon A5', [1748, 2480], {
  Stil: 'Elegant / lys', Referanse: 'Bryllupsinvitasjon med to ringer, eukalyptusblader i hjørnene og skrift', Bruk: 'bryllup, vielse, vigsel, invitasjon',
  Fonter: 'Great Vibes (170px) · Cinzel 600 (120px) · Montserrat 500/400 · Cormorant Garamond 600 kursiv', Farger: 'Bakgrunn #FAF6F0 · Tekst #3A2F2A · Støttefarge #B89366',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'To ringer, blader i hjørnene, tynn strek', Innhold: ARR,
}, { bg: '#faf6f0', tx: '#3a2f2a', ac: '#b89366' }, [
  svg('left:0;top:0;width:1748px;height:2480px', [1748, 2480], [
    [leaf(60, 60, 300, 140, 40) + leaf(80, 80, 200, 330, 40) + leaf(150, 150, 380, 300, 34) + leaf(1688, 2420, 1448, 2340, 40) + leaf(1668, 2400, 1548, 2150, 40) + leaf(1598, 2330, 1368, 2180, 34), '#9fb3a0'],
    [ring(824, 330, 90, 12) + ring(924, 330, 90, 12), '#b89366', null, true],
  ]),
  ctr(500, "400 170px/1.1 'Great Vibes',cursive", '#3a2f2a', 'Vi gifter oss'),
  ctr(760, "600 120px/1 'Cinzel',serif", '#3a2f2a', 'ANNA &amp; JONAS', 'letter-spacing:.1em;padding-left:.1em'),
  div('left:774px;top:930px;width:200px;height:3px;background:#b89366'),
  ctr(1000, "500 56px/1 'Montserrat',sans-serif", '#3a2f2a', 'Lørdag 12. juni 2027 kl. 14:00'),
  ctr(1110, "400 46px/1.6 'Montserrat',sans-serif", '#5e534c', 'Vielse i Nordre kirke<br>Middag og fest på Gamle prestegård'),
  ctr(1480, "italic 600 66px/1.25 'Cormorant Garamond',serif", '#8a6a40', '«Den tåler alt, tror alt,<br>håper alt, utholder alt»'),
  ctr(1680, "500 30px/1 'Montserrat',sans-serif", '#8a6a40', 'FØRSTE KORINTERBREV 13,7', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(2120, "500 40px/1 'Montserrat',sans-serif", '#5e534c', 'Svar innen 1. mai til anna@epost.no'),
])

// P2-32 Vielse – program A5
addP('P2-32', 'Bryllup – program for vielsen', KH, 'Gudstjenesteprogram A5', [1748, 2480], {
  Stil: 'Elegant / lys', Referanse: 'Program for vielsen med navnene i skrift og leddene i to kolonner', Bruk: 'bryllup, vielse, vigsel, program',
  Fonter: 'Pinyon Script (150px) · Montserrat 500 · Cormorant Garamond 600 og kursiv', Farger: 'Bakgrunn #FBF8F3 · Tekst #2F2A26 · Støttefarge #A7835A',
  Bildefelt: 'Ingen', Effekter: 'Ornamentstrek med ringer', Innhold: PRG,
}, { bg: '#fbf8f3', tx: '#2f2a26', ac: '#a7835a' }, [
  ctr(200, "400 150px/1.1 'Pinyon Script',cursive", '#2f2a26', 'Anna &amp; Jonas'),
  ctr(440, "500 34px/1 'Montserrat',sans-serif", '#a7835a', 'VIELSE I NORDRE KIRKE · 12. JUNI 2027', 'letter-spacing:.2em;padding-left:.2em'),
  svg('left:574px;top:510px;width:600px;height:60px', [600, 60], [[rect(0, 29, 220, 2) + rect(380, 29, 220, 2), '#a7835a'], [ring(282, 30, 24, 4) + ring(318, 30, 24, 4), '#a7835a', null, true]]),
  div('left:250px;top:640px;font:600 54px/1.7 \'Cormorant Garamond\',serif;color:#2f2a26', 'Preludium<br>Inngang<br>Inngangsord og bønn<br>Salme<br>Lesninger<br>Tale<br>Salme<br>Ekteskapsløftet<br>Ringene<br>Forbønn<br>Fadervår<br>Velsignelse<br>Utgang'),
  div('right:250px;top:652px;text-align:right;font:500 40px/2.295 \'Montserrat\',sans-serif;color:#6b6058', 'orgel<br>brudeparet<br>prest<br>alle<br>forlovere<br>prest<br>alle<br>brudeparet<br>prest og brudepar<br>prest<br>alle<br>prest<br>orgel'),
  ctr(2120, "italic 600 62px/1 'Cormorant Garamond',serif", '#a7835a', 'Takk for at dere deler dagen med oss'),
])

// P2-33 Gravferd – program A5, rolig og respektfull med portrett
addP('P2-33', 'Gravferd – program', KH, 'Gudstjenesteprogram A5', [1748, 2480], {
  Stil: 'Minimalistisk / lys', Referanse: 'Rolig program for gravferd: ovalt portrett, navn og leddene i to kolonner', Bruk: 'gravferd, begravelse, bisettelse, minnesamvær, program',
  Fonter: 'Cormorant Garamond 600 (130px) og kursiv · Montserrat 400', Farger: 'Bakgrunn #F5F4F1 · Tekst #2D2F33 · Støttefarge #7D8A94',
  Bildefelt: '1 felt, ovalt portrett (600×760)', Effekter: 'Tynn strek, ingen pynt', Innhold: PRG,
}, { bg: '#f5f4f1', tx: '#2d2f33', ac: '#7d8a94' }, [
  ph('left:574px;top:220px;width:600px;height:760px;border-radius:50%', 'portrett'),
  ctr(1060, "italic 600 70px/1 'Cormorant Garamond',serif", '#5f6c76', 'Til minne om'),
  ctr(1160, "600 130px/1 'Cormorant Garamond',serif", '#2d2f33', 'Ingrid Hansen'),
  ctr(1340, "400 44px/1 'Montserrat',sans-serif", '#5f6c76', 'Født 12. mars 1938 · Død 2. november 2026'),
  div('left:774px;top:1440px;width:200px;height:2px;background:#7d8a94'),
  div('left:330px;top:1500px;font:600 46px/1.8 \'Cormorant Garamond\',serif;color:#2d2f33', 'Preludium<br>Salme<br>Minneord<br>Lesning<br>Tale<br>Salme<br>Bønn og velsignelse<br>Postludium'),
  div('right:330px;top:1510px;text-align:right;font:400 36px/2.3 \'Montserrat\',sans-serif;color:#6a6e74', 'orgel<br>alle<br>familien<br>Salme 23<br>prest<br>alle<br>prest<br>orgel'),
  ctr(2290, "400 38px/1 'Montserrat',sans-serif", '#6a6e74', 'Minnesamvær i menighetssalen etterpå'),
])

// P2-34 Til minne om – 16:9 skjerm til minnesamvær, rolig og mørk
addP('P2-34', 'Gravferd – til minne om (skjerm)', KH, '16:9', [1920, 1080], {
  Stil: 'Minimalistisk / mørk', Referanse: 'Rolig skjermbilde til minnesamværet: portrett i bue til venstre, navn og bibelord til høyre', Bruk: 'gravferd, minnesamvær, skjerm, begravelse',
  Fonter: 'Cormorant Garamond 600 (140px) og kursiv · Montserrat 400/600', Farger: 'Bakgrunn #1E2226 · Tekst #ECE8E1 · Støttefarge #B9A88A',
  Bildefelt: '1 felt, portrett i bue (600×800)', Effekter: 'Tynn strek, ett lite lys', Innhold: HV,
}, { bg: '#1e2226', tx: '#ece8e1', ac: '#b9a88a' }, [
  ph('left:200px;top:140px;width:600px;height:800px;border-radius:300px 300px 0 0', 'portrett'),
  div('left:940px;top:290px;font:italic 600 64px/1 \'Cormorant Garamond\',serif;color:#b9a88a', 'Til minne om'),
  div('left:936px;top:370px;font:600 140px/1 \'Cormorant Garamond\',serif;color:#ece8e1', 'Ingrid Hansen'),
  div('left:942px;top:570px;font:400 34px/1 \'Montserrat\',sans-serif;color:#aeb3b8', 'Født 12. mars 1938 · Død 2. november 2026'),
  div('left:942px;top:660px;width:160px;height:2px;background:#b9a88a'),
  div('left:940px;top:710px;font:italic 600 52px/1.2 \'Cormorant Garamond\',serif;color:#ece8e1', '«Salige er de som sørger,<br>for de skal trøstes»'),
  div('left:942px;top:850px;font:600 24px/1 \'Montserrat\',sans-serif;letter-spacing:.2em;color:#b9a88a', 'MATTEUS 5,4'),
  svg('left:1700px;top:820px;width:80px;height:180px', [80, 180], [[rect(20, 70, 40, 110), '#e6dccb'], [wick(40, 70, 40), '#3b2a1a'], [flame(40, 62, 56), '#f0a63a'], [flame(40, 58, 28), '#fff3c8']]),
])

// P2-35 Gratulerer, konfirmanter! – 4:5, fotografisk og moderne
addP('P2-35', 'Konfirmasjon – gratulerer, konfirmanter!', KH, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Fotografisk / mørk', Referanse: 'Gruppebilde over hele flaten, mørk toning nederst og kraftig gratulasjon', Bruk: 'konfirmasjon, gratulasjon, konfirmanter, sosiale medier',
  Fonter: 'Inter 800/600 · Anton (140px)', Farger: 'Bakgrunn #14213D · Tekst #FFFFFF · Støttefarge #FCA311',
  Bildefelt: '1 felt, hele flaten (gruppebilde)', Effekter: 'Toning nederst, merkelapp', Innhold: HV,
}, { bg: '#14213d', tx: '#ffffff', ac: '#fca311' }, [
  ph('left:0;top:0;width:1080px;height:1350px', 'konfirmantene'),
  div('left:0;top:600px;width:1080px;height:750px;background:linear-gradient(180deg,rgba(20,33,61,0) 0%,#14213d 60%)'),
  div('left:70px;top:80px;font:800 26px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#14213d;background:#fca311;padding:16px 26px;border-radius:999px', 'KONFIRMASJON 2027'),
  div('left:66px;top:850px;font:400 140px/1 \'Anton\',sans-serif;color:#ffffff', 'GRATULERER,'),
  div('left:66px;top:1000px;font:400 140px/1 \'Anton\',sans-serif;color:#fca311', 'KONFIRMANTER!'),
  div('left:72px;top:1190px;font:600 30px/1.4 \'Inter\',sans-serif;color:#ffffff', 'Konfirmasjonsgudstjenester 8. og 9. mai · Nordre kirke'),
])

// ---------- Menighetsliv (i de eksisterende kategoriene) ----------
// P2-36 Bibelgruppe – kvadrat, minimalistisk med åpen bok
addP('P2-36', 'Bibelgruppe', HV, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Minimalistisk / lys', Referanse: 'Lys flate med åpen bok, stram grotesk og praktisk info', Bruk: 'bibelgruppe, husgruppe, samtalegruppe, bibel',
  Fonter: 'Space Grotesk 700 (120px) og 500 · Inter 500', Farger: 'Bakgrunn #EEF0EA · Tekst #1D2A22 · Støttefarge #4C7A5B',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Åpen bok med linjer', Innhold: HV,
}, { bg: '#eef0ea', tx: '#1d2a22', ac: '#4c7a5b' }, [
  div('left:80px;top:120px;font:700 120px/1 \'Space Grotesk\',sans-serif;letter-spacing:-.03em;color:#1d2a22', 'Bibelgruppe'),
  div('left:84px;top:280px;font:500 40px/1.3 \'Space Grotesk\',sans-serif;color:#4c7a5b', 'Vi leser Markusevangeliet sammen'),
  svg('left:560px;top:380px;width:440px;height:356px', [420, 340], [[BOOK[0][0], '#4c7a5b'], [BOOK[1][0], '#3d6449'], [BOOK[2][0], '#ffffff'], [BOOK[3][0], '#f6f7f3'], [rect(70, 90, 110, 6) + rect(70, 130, 110, 6) + rect(70, 170, 90, 6) + rect(240, 90, 110, 6) + rect(240, 130, 110, 6) + rect(240, 170, 80, 6), '#c9d2cb']]),
  div('left:84px;top:800px;font:500 36px/1.6 \'Inter\',sans-serif;color:#1d2a22', 'Onsdager kl. 19:30<br>Hjemme hos Ola og Kari<br>Kaffe og te – alle er velkomne'),
])

// P2-37 Bønnemøte – 4:5, stille og mørk
addP('P2-37', 'Bønnemøte', ARR, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Minimalistisk / mørk', Referanse: 'Stor sirkel med en liten flamme, stille serif og kort info', Bruk: 'bønnemøte, bønn, kapell, forbønn',
  Fonter: 'Instrument Serif (160px) og kursiv · Inter 600/400', Farger: 'Bakgrunn #0F2230 · Tekst #E8EEF2 · Støttefarge #8FC1D4',
  Bildefelt: 'Ingen', Effekter: 'Sirkel med flamme og glød', Innhold: ARR,
}, { bg: '#0f2230', tx: '#e8eef2', ac: '#8fc1d4' }, [
  glow(540, 320, 240, 'rgba(240,180,100,.22)'),
  svg('left:340px;top:120px;width:400px;height:400px', [400, 400], [[ring(200, 200, 190, 4), '#8fc1d4', null, true], [flame(200, 250, 130), '#f0a63a'], [flame(200, 246, 66), '#fff3c8']]),
  ctr(570, "400 160px/1 'Instrument Serif',serif", '#e8eef2', 'Bønnemøte'),
  ctr(770, "400 36px/1.4 'Inter',sans-serif", '#c3d0d8', 'Vi ber for byen, menigheten og verden'),
  ctr(840, "600 34px/1.4 'Inter',sans-serif", '#8fc1d4', 'Tirsdager kl. 19:00 i kapellet'),
  ctr(1090, "italic 400 60px/1 'Instrument Serif',serif", '#e8eef2', '«Be uten opphold»'),
  ctr(1190, "600 24px/1 'Inter',sans-serif", '#8fc1d4', 'FØRSTE TESSALONIKERBREV 5,17', 'letter-spacing:.2em;padding-left:.2em'),
])

// P2-38 Lovsangskveld – kvadrat, moderne og lys med lydstolper
addP('P2-38', 'Lovsangskveld – lydbølger', FEST, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Moderne / lys', Referanse: 'Bred tittel i Unbounded over lydstolper i lilla toner', Bruk: 'lovsangskveld, lovsang, konsert, musikk',
  Fonter: 'Unbounded 800 (110px) · Inter 700/500', Farger: 'Bakgrunn #F4F0FF · Tekst #1C1440 · Støttefarge #6B4CE6',
  Bildefelt: 'Ingen', Effekter: 'Lydstolper i to toner', Innhold: FEST,
}, { bg: '#f4f0ff', tx: '#1c1440', ac: '#6b4ce6' }, [
  div('left:80px;top:110px;font:800 110px/1.05 \'Unbounded\',sans-serif;letter-spacing:-.02em;color:#1c1440', 'Lovsangs-<br>kveld'),
  svg('left:80px;top:440px;width:920px;height:320px', [920, 320], [[bars(0, 320, 920, 22, 300), '#6b4ce6'], [bars(0, 320, 920, 22, 120), '#b9a8ff']]),
  div('left:84px;top:820px;font:700 42px/1.2 \'Inter\',sans-serif;color:#1c1440', 'Fredag 22. januar kl. 19:30'),
  div('left:84px;top:890px;font:500 34px/1.3 \'Inter\',sans-serif;color:#4a3f7a', 'Lovsangsteamet og gjester · Fri inngang'),
])

// P2-39 Sommerleir – Story, illustrativ med fjell, sjø og telt
addP('P2-39', 'Sommerleir – påmelding', ARR, 'Story 9:16', [1080, 1920], {
  Stil: 'Illustrativ / lys', Referanse: 'Sol, fjell, telt og vann under en stor, vennlig tittel; info i hvitt kort', Bruk: 'leir, sommerleir, barn, påmelding',
  Fonter: 'Bricolage Grotesque 800 (190px) · Caveat 700 (84px) · Bricolage Grotesque 600/500', Farger: 'Bakgrunn #DFF1F5 · Tekst #173B4A · Støttefarge #F26B3A',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Sol, fjell, granskog, telt og vann', Innhold: ARR,
}, { bg: '#dff1f5', tx: '#173b4a', ac: '#f26b3a' }, [
  div('left:780px;top:640px;width:220px;height:220px;border-radius:50%;background:#ffc94a'),
  div('left:80px;top:170px;font:800 190px/.95 \'Bricolage Grotesque\',sans-serif;letter-spacing:-.03em;color:#173b4a', 'Sommer-<br>leir'),
  div('left:90px;top:560px;font:700 84px/1 \'Caveat\',cursive;color:#f26b3a;transform:rotate(-3deg);transform-origin:0 50%', 'for barn 9–12 år'),
  svg('left:0;top:700px;width:1080px;height:780px', [1080, 780], [
    ['M0 420L220 160L380 320L560 90L800 380L960 230L1080 340L1080 780L0 780Z', '#8fb8a8'],
    ['M0 520L180 380L360 500L560 340L760 520L940 420L1080 500L1080 780L0 780Z', '#4f8a6f'],
    [fir(90, 620, 200) + fir(170, 640, 160) + fir(950, 620, 210) + fir(1030, 640, 150), '#2f5e4a'],
    [rect(0, 660, 1080, 120), '#5fb0c8'], [rect(0, 660, 1080, 10), '#8fd0e0'],
    [tent(480, 650, 260), '#f26b3a'], [tentDoor(480, 650, 260), '#a8401c'], [tent(720, 650, 180), '#ffc94a'], [tentDoor(720, 650, 180), '#c48a1a'],
  ]),
  div('left:80px;top:1540px;width:920px;height:290px;border-radius:40px;background:#ffffff'),
  div('left:130px;top:1590px;font:600 46px/1.3 \'Bricolage Grotesque\',sans-serif;color:#173b4a', 'Uke 27 · Fjellheim leirsted'),
  div('left:130px;top:1670px;font:500 38px/1.4 \'Bricolage Grotesque\',sans-serif;color:#3d5f6c', 'Bading, bål, bibeltimer og lek'),
  div('left:130px;top:1740px;font:700 38px/1.4 \'Bricolage Grotesque\',sans-serif;color:#f26b3a', 'Påmelding innen 1. mai'),
])

// P2-40 Menighetsseminar – A4, moderne og stram med bilde og program
addP('P2-40', 'Konferanse – menighetsseminar', ARR, 'A4 plakat', [2480, 3508], {
  Stil: 'Moderne / lys', Referanse: 'Stram plakat: stor tittel, bredt bilde, program i tre rader og blått bånd nederst', Bruk: 'konferanse, seminar, lederdag, fagdag, påmelding',
  Fonter: 'Inter 700/500 · Archivo Black (290px)', Farger: 'Bakgrunn #F2F2EE · Tekst #141414 · Støttefarge #2F5BEA',
  Bildefelt: '1 felt, bredt (2160×1100)', Effekter: 'Blått bånd, tynne linjer', Innhold: ARR,
}, { bg: '#f2f2ee', tx: '#141414', ac: '#2f5bea' }, [
  div('left:160px;top:220px;font:700 60px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#2f5bea', 'KONFERANSE 2027'),
  div('left:150px;top:340px;font:400 290px/1 \'Archivo Black\',sans-serif;letter-spacing:-.02em;color:#141414', 'Menighets-<br>seminar'),
  ph('left:160px;top:1060px;width:2160px;height:1100px', 'foredrag'),
  ...[['kl. 10:00', 'Velkommen og lovsang'], ['kl. 11:00', 'Foredrag: Kirke for hele byen'], ['kl. 13:00', 'Lunsj og verksteder']].flatMap(([a, b], i) => [
    div(`left:160px;top:${2300 + i * 220}px;width:2160px;height:3px;background:#141414;opacity:.2`),
    div(`left:160px;top:${2360 + i * 220}px;font:700 72px/1 'Inter',sans-serif;color:#2f5bea`, a),
    div(`left:640px;top:${2360 + i * 220}px;font:500 72px/1 'Inter',sans-serif;color:#141414`, b),
  ]),
  div('left:0;top:3160px;width:2480px;height:348px;background:#2f5bea'),
  ctr(3290, "700 70px/1 'Inter',sans-serif", '#ffffff', 'Lørdag 6. februar · Nordre kirke · Påmelding på nettsiden'),
])

// P2-41 Misjonssøndag – 4:5, illustrativ med jordklode
addP('P2-41', 'Misjonssøndag', ARR, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Illustrativ / varm', Referanse: 'Stilisert jordklode med lengdegrader, varm tittel og misjonsbefalingen', Bruk: 'misjon, misjonssøndag, misjonsprosjekt, gudstjeneste',
  Fonter: 'Fraunces 700 (110px) · Cormorant Garamond 600 kursiv · Montserrat 600/500', Farger: 'Bakgrunn #F6ECDC · Tekst #23364A · Støttefarge #D2672F',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Jordklode med kontinenter og ringer', Innhold: ARR,
}, { bg: '#f6ecdc', tx: '#23364a', ac: '#d2672f' }, [
  svg('left:290px;top:90px;width:500px;height:500px', [500, 500], [
    [circ(250, 250, 230), '#2f6f8f'],
    [LAND + 'M300 110Q350 100 390 130Q400 170 360 170Q320 160 300 110Z', '#8fbf7a'],
    [ringE(250, 250, 230, 80, 4) + ringE(250, 250, 90, 230, 4), '#cfe3ea', 0.5, true],
    [ring(250, 250, 248, 8), '#d2672f', null, true],
  ]),
  ctr(650, "700 110px/1 'Fraunces',serif", '#23364a', 'Misjonssøndag'),
  ctr(810, "italic 600 50px/1.2 'Cormorant Garamond',serif", '#23364a', '«Gå derfor ut og gjør alle folkeslag<br>til mine disipler»'),
  ctr(950, "600 26px/1 'Montserrat',sans-serif", '#b0531f', 'MATTEUS 28,19', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(1070, "500 32px/1.5 'Montserrat',sans-serif", '#23364a', 'Søndag 24. oktober kl. 11:00<br>Besøk fra misjonærene · Misjonslunsj etterpå'),
])

// P2-42 Bli besøksvenn – 16:9, diakoni med foto til høyre
addP('P2-42', 'Diakoni – bli besøksvenn', HV, '16:9', [1920, 1080], {
  Stil: 'Fotografisk / lys', Referanse: 'Varm vervetekst til venstre og bilde av to mennesker til høyre', Bruk: 'diakoni, besøksvenn, frivillighet, omsorg',
  Fonter: 'Inter 700/600/400 · Fraunces 700 (120px)', Farger: 'Bakgrunn #FDF6EC · Tekst #3A2A20 · Støttefarge #D4563C',
  Bildefelt: '1 felt, høyre halvdel (960×1080)', Effekter: 'Hjerte', Innhold: HV,
}, { bg: '#fdf6ec', tx: '#3a2a20', ac: '#d4563c' }, [
  ph('left:960px;top:0;width:960px;height:1080px', 'omsorg'),
  svg('left:120px;top:150px;width:70px;height:64px', [70, 64], [[heart(35, 0, 70), '#d4563c']]),
  div('left:120px;top:250px;font:700 26px/1 \'Inter\',sans-serif;letter-spacing:.25em;color:#d4563c', 'DIAKONI I MENIGHETEN'),
  div('left:114px;top:300px;font:700 120px/1 \'Fraunces\',serif;letter-spacing:-.02em;color:#3a2a20', 'Bli<br>besøksvenn'),
  div('left:120px;top:580px;font:400 36px/1.4 \'Inter\',sans-serif;color:#5a4a40', 'En time i uka kan bety mye for noen<br>som sitter mye alene.'),
  div('left:120px;top:740px;font:600 32px/1.4 \'Inter\',sans-serif;color:#3a2a20', 'Informasjonsmøte torsdag 4. februar kl. 18:00'),
  div('left:120px;top:800px;font:400 30px/1.4 \'Inter\',sans-serif;color:#5a4a40', 'Ta kontakt med diakonen'),
])

// P2-43 Påmelding – 4:5 med QR-felt
addP('P2-43', 'Påmelding er åpen – QR-kode', HV, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Moderne / mørk', Referanse: 'Påmeldingsplakat med stor tittel, sjekkliste og felt til QR-kode', Bruk: 'påmelding, invitasjon, konfirmasjon, QR-kode',
  Fonter: 'Bricolage Grotesque 800 (140px) og 600 · Inter 500', Farger: 'Bakgrunn #16233A · Tekst #F4F1EA · Støttefarge #7EE0B0',
  Bildefelt: '1 felt, kvadrat til QR-kode (320×320)', Effekter: 'Sjekkmerker, ramme rundt QR-feltet', Innhold: HV,
}, { bg: '#16233a', tx: '#f4f1ea', ac: '#7ee0b0' }, [
  div('left:80px;top:150px;font:800 140px/1 \'Bricolage Grotesque\',sans-serif;letter-spacing:-.03em;color:#f4f1ea', 'Påmelding<br>er åpen!'),
  div('left:84px;top:470px;font:600 50px/1.2 \'Bricolage Grotesque\',sans-serif;color:#7ee0b0', 'Konfirmasjonsåret 2027/28'),
  svg('left:80px;top:671px;width:60px;height:360px', [60, 360], [[circ(30, 30, 28) + circ(30, 152, 28) + circ(30, 274, 28), '#7ee0b0'], [check(30, 30, 28) + check(30, 152, 28) + check(30, 274, 28), '#16233a']]),
  div('left:160px;top:640px;font:500 36px/3.39 \'Inter\',sans-serif;color:#f4f1ea', 'Samlinger annenhver onsdag<br>Leir i oktober<br>Konfirmasjon i mai'),
  div('left:670px;top:740px;width:340px;height:340px;border-radius:28px;background:#f4f1ea'),
  ph('left:680px;top:750px;width:320px;height:320px;border-radius:20px', 'QR-kode'),
  div('left:80px;top:1180px;font:500 30px/1.45 \'Inter\',sans-serif;color:#c9cdd6', 'Skann koden eller meld deg på nettsiden<br>innen 15. august'),
])

// P2-44 Menighetsjubileum – A3, tradisjonell med laurbærkrans
addP('P2-44', 'Menighetsjubileum – 100 år', FEST, 'A3 plakat', [3508, 4961], {
  Stil: 'Tradisjonell / lys', Referanse: 'Stort tall i laurbærkrans, menighetens navn og årstall, jubileumshelg', Bruk: 'jubileum, menighetsjubileum, årsfest, festgudstjeneste',
  Fonter: 'Cormorant Garamond 600 (900px / 260px) og kursiv · Cinzel 600 · Montserrat 600/500', Farger: 'Bakgrunn #F5EFE2 · Tekst #23324A · Støttefarge #B38A3E',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Laurbærkrans, tynn strek', Innhold: FEST,
}, { bg: '#f5efe2', tx: '#23324a', ac: '#b38a3e' }, [
  svg('left:0;top:0;width:3508px;height:3000px', [3508, 3000], [[laurel(1754, 1650, 900, 110, 250, 22, 200) + laurel(1754, 1650, 900, 70, -70, 22, 200), '#b38a3e']]),
  ctr(1080, "600 900px/1 'Cormorant Garamond',serif", '#23324a', '100'),
  ctr(2120, "600 160px/1 'Cinzel',serif", '#b38a3e', 'ÅR', 'letter-spacing:.4em;padding-left:.4em'),
  ctr(2860, "600 260px/1 'Cormorant Garamond',serif", '#23324a', 'Nordre menighet'),
  ctr(3200, "600 140px/1 'Cinzel',serif", '#b38a3e', '1927 – 2027', 'letter-spacing:.2em;padding-left:.2em'),
  ctr(3560, "600 120px/1 'Montserrat',sans-serif", '#23324a', 'Jubileumshelg 4.–5. september'),
  ctr(3760, "500 90px/1 'Montserrat',sans-serif", '#4f5a6b', 'Festgudstjeneste, utstilling og jubileumsmiddag'),
  ctr(4250, "italic 600 150px/1 'Cormorant Garamond',serif", '#8a6a2c', 'Takk for hundre år med fellesskap'),
])

// P2-45 Søndagsskolen starter igjen – Story, leken
addP('P2-45', 'Søndagsskolen starter igjen', HV, 'Story 9:16', [1080, 1920], {
  Stil: 'Leken / lys', Referanse: 'Fargerike sirkler og stjerner, rund tittel, håndskrift og rundt bilde', Bruk: 'søndagsskole, barn, oppstart, familie',
  Fonter: 'Fredoka 700 (180px) · Caveat 700 (110px) · Nunito 800/700', Farger: 'Bakgrunn #FFF4DF · Tekst #2B3A8C · Støttefarge #FF6B4A',
  Bildefelt: '1 felt, rundt (620×620)', Effekter: 'Sirkler, stjerner, hjerte', Innhold: HV,
}, { bg: '#fff4df', tx: '#2b3a8c', ac: '#ff6b4a' }, [
  div('left:700px;top:-120px;width:520px;height:520px;border-radius:50%;background:#ffc93c'),
  div('left:-170px;top:960px;width:380px;height:380px;border-radius:50%;background:#2bb673;opacity:.85'),
  div('left:360px;top:880px;width:660px;height:660px;border-radius:50%;background:#2b3a8c'),
  ph('left:380px;top:900px;width:620px;height:620px;border-radius:50%', 'barn'),
  svg('left:0;top:0;width:1080px;height:1920px', [1080, 1920], [[starP(160, 200, 50, 20) + starP(980, 820, 40, 16) + starP(120, 1860, 34, 13) + starP(940, 1640, 44, 17), '#ff6b4a'], [heart(230, 860, 90), '#ff6b4a']]),
  div('left:80px;top:300px;font:700 180px/.98 \'Fredoka\',sans-serif;color:#2b3a8c', 'Søndags-<br>skolen'),
  div('left:90px;top:680px;font:700 110px/1 \'Caveat\',cursive;color:#ff6b4a;transform:rotate(-4deg);transform-origin:0 50%', 'starter igjen!'),
  div('left:80px;top:1610px;font:800 48px/1.2 \'Nunito\',sans-serif;color:#2b3a8c', 'Søndag 22. august kl. 11:00'),
  div('left:80px;top:1690px;font:700 36px/1.4 \'Nunito\',sans-serif;color:#5b4b3a', 'For barn fra 3 til 10 år<br>Sang, lek og bibelfortelling'),
])

// ======================================================================================================
// Thumbnail Studio (B2), 1280 × 720
// ======================================================================================================
const T = []
const addT = (code, name, cat, desc, spec, bg, html) => T.push({ code, name, cat, desc, spec, bg, html })
const TJ = 'Jul', TFP = 'Faste og påske', TKM = 'Kirkeårets merkedager', TKH = 'Kirkelige handlinger'

// B2-01 Adventssøndag – fire lys, to tent
addT('B2-01', 'Andre søndag i advent', TJ, 'Advent: prekenbilde for adventssøndagene – fire lys der flammene kan tennes én for én', {
  Stil: 'Elegant / mørk', Fonter: 'Cinzel 600 · DM Serif Display (150px) · Cormorant Garamond 600 kursiv · Montserrat 500', Farger: '#2a1a38 bakgrunn · #f5ecdf tekst · #d9b25f gull',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Fire lys med egne flammelag, glød',
}, '#2a1a38', [
  glow(900, 330, 330, 'rgba(242,176,74,.3)'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [...litCandles([780, 890, 1000, 1110], 300, 64, 330, 2, '#efe3cf', '#f2b04a', '#fff1c4'), [rect(720, 630, 450, 30), '#4f7350']]),
  div('left:80px;top:130px;font:600 26px/1 \'Cinzel\',serif;letter-spacing:.4em;color:#d9b25f', 'ADVENT'),
  div('left:74px;top:180px;font:400 150px/.95 \'DM Serif Display\',serif;color:#f5ecdf', 'Andre<br>søndag'),
  div('left:80px;top:480px;font:italic 600 76px/1 \'Cormorant Garamond\',serif;color:#d9b25f', 'i advent'),
  div('left:80px;top:590px;font:500 30px/1 \'Montserrat\',sans-serif;color:#d8cde2', 'Preken over Lukas 21,25–33'),
])

// B2-02 Lucia – lys og varm med rundt bilde
addT('B2-02', 'Luciatog i kirken', TJ, 'Advent: Lucia – lys og varm med skrift, luciakrone og rundt bilde av luciatoget', {
  Stil: 'Elegant / lys', Fonter: 'Great Vibes (210px) · Montserrat 700 · Montserrat 500', Farger: '#fbf5ea bakgrunn · #2a3142 tekst · #d9a441 gull',
  Bilde: 'Luciatoget, rund ramme til høyre', Overlay: 'Foto: ingen', Effekter: 'Gullring rundt bildet, luciakrone, glød',
}, '#fbf5ea', [
  glow(960, 360, 380, 'rgba(242,190,90,.35)'),
  div('left:740px;top:120px;width:480px;height:480px;border-radius:50%;background:#d9a441'),
  fieldL('left:760px;top:140px;width:440px;height:440px;border-radius:50%', 'luciatog', '#efe4cf'),
  svg('left:80px;top:90px;width:300px;height:120px', [300, 120], [...litCandles([40, 95, 150, 205, 260], 40, 22, 60, 5, '#efe4cf', '#f0a63a', '#fff3c8'), [ell(150, 102, 140, 16), '#4d6b4a']]),
  div('left:70px;top:200px;font:400 210px/1.1 \'Great Vibes\',cursive;color:#2a3142', 'Lucia'),
  div('left:82px;top:460px;font:700 44px/1 \'Montserrat\',sans-serif;color:#2a3142', 'Luciatog i kirken'),
  div('left:82px;top:530px;font:500 32px/1 \'Montserrat\',sans-serif;color:#9a6c18', 'Søndag 13. desember · kl. 17:00'),
])

// B2-03 Julaften direkte – stor stjerne
addT('B2-03', 'Julaften direkte', TJ, 'Jul: direktesending fra julaftens gudstjeneste med stor stjerne på natteblått', {
  Stil: 'Elegant / mørk', Fonter: 'Inter 800 · DM Serif Display (180px) · Inter 500', Farger: '#0d1630 bakgrunn · #f6efe2 tekst · #e8c26e gull · #ff3b30 direkte',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Åttetakket stjerne med glød, små stjerner, DIREKTE-merke',
}, '#0d1630', [
  glow(250, 340, 300, 'rgba(232,194,110,.4)'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[starP(250, 340, 170, 36, 8, -90), '#e8c26e'], [starP(250, 340, 80, 18, 4, -45), '#fff4d6'], [starP(1180, 90, 12, 3, 4) + starP(560, 620, 10, 3, 4) + starP(1120, 640, 14, 4, 4) + starP(620, 90, 9, 3, 4), '#f6efe2', 0.8]]),
  div('left:480px;top:130px;display:flex;align-items:center;gap:12px;font:800 24px/1 \'Inter\',sans-serif;letter-spacing:.14em;color:#ffffff;background:#ff3b30;padding:14px 22px;border-radius:8px', '<span style="width:14px;height:14px;border-radius:50%;background:#ffffff"></span>DIREKTE · KL. 16:00'),
  div('left:472px;top:230px;font:400 180px/1 \'DM Serif Display\',serif;color:#f6efe2', 'Julaften'),
  div('left:480px;top:460px;font:500 36px/1.35 \'Inter\',sans-serif;color:#c3cbe0', 'Julegudstjeneste fra Nordre kirke'),
])

// B2-04 Første juledag – taler i bue, dyp rød
addT('B2-04', 'Første juledag – Ordet ble menneske', TJ, 'Jul: prekenbilde til første juledag med taler i bue, dyp rød og gull', {
  Stil: 'Elegant / mørk', Fonter: 'Cinzel 600 · Playfair Display 700 kursiv (124px) · Montserrat 500', Farger: '#6e1b20 bakgrunn · #fff4e6 tekst · #f0c77a gull',
  Bilde: 'Taler, bue-ramme til høyre (400×600)', Overlay: 'Foto: ingen', Effekter: 'Gullkant rundt buen, stjerner',
}, '#6e1b20', [
  div('left:800px;top:100px;width:420px;height:620px;border-radius:210px 210px 0 0;background:#f0c77a'),
  field('left:810px;top:110px;width:400px;height:610px;border-radius:200px 200px 0 0', 'taler', '#4a1418'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[starP(720, 120, 26, 7, 4) + starP(690, 600, 16, 4, 4) + starP(80, 660, 14, 4, 4), '#f0c77a']]),
  div('left:80px;top:150px;font:600 26px/1 \'Cinzel\',serif;letter-spacing:.3em;color:#f0c77a', 'FØRSTE JULEDAG'),
  div('left:74px;top:200px;font:italic 700 124px/1 \'Playfair Display\',serif;color:#fff4e6', 'Ordet ble<br>menneske'),
  div('left:80px;top:480px;width:90px;height:3px;background:#f0c77a'),
  div('left:80px;top:510px;font:500 32px/1.4 \'Montserrat\',sans-serif;color:#f3d9c4', 'Preken over Johannes 1,1–14'),
])

// B2-05 Nyttårsaften – takk for året
addT('B2-05', 'Nyttårsaften – Takk for året', TJ, 'Nyttår: takkegudstjeneste på nyttårsaften med stor serif og gylne glimt', {
  Stil: 'Typografisk / mørk', Fonter: 'Instrument Serif (160px) · Inter 700 · Inter 500', Farger: '#0e1116 bakgrunn · #f2ede4 tekst · #d6b36a gull',
  Bilde: 'Ingen', Overlay: 'Ingen', Effekter: 'Firtakkede glimt i gull',
}, '#0e1116', [
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[starP(1050, 200, 70, 12, 4) + starP(1160, 340, 40, 7, 4) + starP(960, 400, 28, 5, 4) + starP(1120, 520, 22, 4, 4) + starP(1000, 110, 18, 3, 4), '#d6b36a']]),
  div('left:80px;top:130px;font:700 26px/1 \'Inter\',sans-serif;letter-spacing:.25em;color:#d6b36a', 'NYTTÅRSAFTEN'),
  div('left:74px;top:180px;font:400 160px/1 \'Instrument Serif\',serif;color:#f2ede4', 'Takk for året'),
  div('left:80px;top:390px;font:700 56px/1 \'Inter\',sans-serif;color:#d6b36a', 'Velkommen, 2027'),
  div('left:80px;top:500px;font:500 32px/1.4 \'Inter\',sans-serif;color:#a9adb3', 'Takkegudstjeneste kl. 16:00'),
])

// B2-06 Helligtrekongersdag – stjernen og tre kroner
addT('B2-06', 'Helligtrekongersdag – Vi så stjernen', TJ, 'Jul: helligtrekongersdag (epifani) med stjerne, lyskjegle og tre kroner', {
  Stil: 'Illustrativ / mørk', Fonter: 'Fraunces 700 (140px) · Montserrat 600', Farger: '#1b2a5a bakgrunn · #f6efdf tekst · #e9c46a gull',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Stjerne med glød, lyskjegle, tre kroner',
}, '#1b2a5a', [
  glow(1000, 180, 200, 'rgba(233,196,106,.4)'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [['M985 190L1015 190L1220 640L780 640Z', '#e9c46a', 0.12], [starP(1000, 180, 90, 20, 8, -90), '#e9c46a'], [starP(1000, 180, 40, 10, 4, -45), '#fff4d6'], [crown(880, 640, 110) + crown(1000, 625, 130) + crown(1120, 640, 110), '#e9c46a']]),
  div('left:74px;top:170px;font:700 140px/.98 \'Fraunces\',serif;letter-spacing:-.02em;color:#f6efdf', 'Vi så<br>stjernen'),
  div('left:80px;top:500px;font:600 30px/1.4 \'Montserrat\',sans-serif;color:#e9c46a', 'Helligtrekongersdag · Matteus 2,1–12'),
])

// B2-07 Fastelavn – leken
addT('B2-07', 'Fastelavn for hele familien', TFP, 'Faste: fastelavnssøndag med fastelavnsris, fargerike fjær og stor tittel', {
  Stil: 'Leken / lys', Fonter: 'Bricolage Grotesque 800 (150px) · Caveat 700 (76px) · Bricolage Grotesque 700', Farger: '#fff3e3 bakgrunn · #3b2340 tekst · #e0457b rosa · #f6c344 · #2bb3a3 · #8a5cc7',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Ris med fjær i krukke',
}, '#fff3e3', [
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [
    [leaf(1060, 520, 960, 170, 4) + leaf(1060, 520, 1040, 120, 4) + leaf(1060, 520, 1130, 150, 4) + leaf(1060, 520, 1200, 270, 4) + leaf(1060, 520, 920, 300, 4), '#7a5a3a'],
    [leaf(965, 210, 905, 120, 22) + leaf(1125, 190, 1185, 110, 22) + leaf(940, 320, 880, 280, 20), '#e0457b'],
    [leaf(1040, 160, 1030, 70, 22) + leaf(1190, 290, 1250, 250, 20), '#f6c344'],
    [leaf(1080, 260, 1120, 190, 20) + leaf(990, 260, 930, 200, 18), '#2bb3a3'],
    [leaf(1150, 230, 1220, 180, 20) + leaf(1010, 330, 960, 360, 18), '#8a5cc7'],
    ['M960 500L1160 500L1130 700L990 700Z', '#3b2340'], [rect(960, 500, 200, 24), '#e0457b'],
  ]),
  div('left:74px;top:170px;font:800 150px/1 \'Bricolage Grotesque\',sans-serif;letter-spacing:-.03em;color:#3b2340', 'Fastelavn'),
  div('left:84px;top:350px;font:700 76px/1 \'Caveat\',cursive;color:#e0457b', 'boller og karneval!'),
  div('left:80px;top:490px;font:700 34px/1 \'Bricolage Grotesque\',sans-serif;color:#fff3e3;background:#3b2340;padding:18px 30px;border-radius:999px', 'Familiegudstjeneste kl. 11:00'),
])

// B2-08 Askeonsdag – stille grå
addT('B2-08', 'Askeonsdag – Fastetiden begynner', TFP, 'Faste: askeonsdag med stort, mykt askekors og stille serif', {
  Stil: 'Minimalistisk / lys', Fonter: 'Cormorant Garamond 600 (130px) og kursiv · Montserrat 500', Farger: '#dcd8d2 bakgrunn · #2b2a28 tekst · #6d5b7b fiolett',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Askekors med uskarpe kanter',
}, '#dcd8d2', [
  svg('left:120px;top:90px;width:400px;height:540px', [400, 540], [[circ(200, 240, 200), '#4a4743', 0.05], [cross(200, 20, 500, 76), '#4a4743', 0.85]]),
  div('left:600px;top:200px;font:600 130px/1 \'Cormorant Garamond\',serif;color:#2b2a28', 'Askeonsdag'),
  div('left:604px;top:370px;font:italic 600 64px/1 \'Cormorant Garamond\',serif;color:#6d5b7b', 'Fastetiden begynner'),
  div('left:606px;top:490px;font:500 30px/1.4 \'Montserrat\',sans-serif;color:#4a4743', 'Kveldsgudstjeneste kl. 19:00'),
])

// B2-09 Prekenserie i fastetiden – Vend om
addT('B2-09', 'Prekenserie i fastetiden – Vend om', TFP, 'Faste: prekenserie i fastetiden (del 2 av 5) med taler i sirkel og stor kursiv', {
  Stil: 'Elegant / mørk', Fonter: 'Inter 700 · Bodoni Moda 800 kursiv (170px) · Inter 600 · Inter 500', Farger: '#2c1b3d bakgrunn · #f2e9f5 tekst · #c9a2e0 lilla',
  Bilde: 'Taler, rund ramme til høyre', Overlay: 'Foto: ingen', Effekter: 'Ring rundt bildet, seriemerke med fem prikker',
}, '#2c1b3d', [
  div('left:770px;top:130px;width:460px;height:460px;border-radius:50%;background:#c9a2e0'),
  field('left:785px;top:145px;width:430px;height:430px;border-radius:50%', 'taler', '#3e2a52'),
  div('left:80px;top:130px;font:700 24px/1 \'Inter\',sans-serif;letter-spacing:.25em;color:#c9a2e0', 'PREKENSERIE I FASTETIDEN'),
  div('left:70px;top:180px;font:italic 800 170px/1 \'Bodoni Moda\',serif;color:#f2e9f5', 'Vend om'),
  svg('left:80px;top:400px;width:200px;height:30px', [200, 30], [[circ(15, 15, 12) + circ(55, 15, 12), '#c9a2e0'], [circ(95, 15, 12) + circ(135, 15, 12) + circ(175, 15, 12), '#c9a2e0', 0.3]]),
  div('left:300px;top:400px;font:600 28px/1 \'Inter\',sans-serif;color:#c9a2e0', 'DEL 2 AV 5'),
  div('left:80px;top:480px;font:500 30px/1.4 \'Inter\',sans-serif;color:#ddd0e6', 'Joel 2,12–13<br>Sokneprest Ola Nordmann'),
])

// B2-10 Palmesøndag – Hosianna
addT('B2-10', 'Palmesøndag – Hosianna!', TFP, 'Påske: palmesøndag med store palmegrener og kursiv tittel', {
  Stil: 'Illustrativ / lys', Fonter: 'Montserrat 700 · Playfair Display 700 kursiv (140px) · Montserrat 500', Farger: '#e9efe0 bakgrunn · #1f3b2a tekst · #a46c22 gull',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Palmegrener i to grønne toner',
}, '#e9efe0', [
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[frond(-40, 720, 440, 40, 16, 110), '#3f7a4a'], [frond(40, 760, 260, 200, 12, 80) + frond(-60, 480, 360, 330, 12, 80), '#6fa063']]),
  div('left:560px;top:180px;font:700 28px/1 \'Montserrat\',sans-serif;letter-spacing:.3em;color:#a46c22', 'PALMESØNDAG'),
  div('left:552px;top:230px;font:italic 700 140px/1.1 \'Playfair Display\',serif;color:#1f3b2a', 'Hosianna!'),
  div('left:560px;top:430px;font:500 34px/1.4 \'Montserrat\',sans-serif;color:#1f3b2a', 'Familiegudstjeneste kl. 11:00'),
])

// B2-11 Skjærtorsdag – kalk og brød
addT('B2-11', 'Skjærtorsdag – nattverd', TFP, 'Påske: skjærtorsdag med kalk og brød i varm glød på mørk flate', {
  Stil: 'Elegant / mørk', Fonter: 'Cormorant Garamond 600 (116px) og kursiv · Montserrat 500', Farger: '#1a1512 bakgrunn · #f3e7d6 tekst · #c89b5a gull',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Glød, kalk og brød',
}, '#1a1512', [
  glow(300, 380, 320, 'rgba(200,155,90,.28)'),
  svg('left:200px;top:120px;width:260px;height:338px', [200, 260], [[CUP, '#c89b5a']]),
  svg('left:90px;top:420px;width:260px;height:160px', [260, 160], [[ell(130, 90, 120, 56), '#a8743e'], [rect(90, 50, 8, 80) + rect(150, 46, 8, 80), '#1a1512', 0.4]]),
  div('left:560px;top:210px;font:600 116px/1 \'Cormorant Garamond\',serif;color:#f3e7d6', 'Skjærtorsdag'),
  div('left:564px;top:370px;font:500 36px/1 \'Montserrat\',sans-serif;color:#c89b5a', 'Nattverdgudstjeneste kl. 19:00'),
  div('left:562px;top:450px;font:italic 600 48px/1.2 \'Cormorant Garamond\',serif;color:#d8cbb8', '«Gjør dette til minne om meg»'),
])

// B2-12 Langfredag – nøktern
addT('B2-12', 'Langfredag', TFP, 'Påske: langfredag – nøktern og verdig, et tynt kors og lavmælt typografi', {
  Stil: 'Minimalistisk / mørk', Fonter: 'Cormorant Garamond 500 (160px) · Montserrat 400', Farger: '#111111 bakgrunn · #e9e6e1 tekst · #9a958e grå',
  Bilde: 'Ingen', Overlay: 'Ingen', Effekter: 'Ingen pynt – bare et tynt kors',
}, '#111111', [
  svg('left:590px;top:60px;width:100px;height:240px', [100, 240], [[cross(50, 0, 240, 7), '#e9e6e1']]),
  ctr(330, "500 160px/1 'Cormorant Garamond',serif", '#e9e6e1', 'Langfredag'),
  ctr(540, "400 32px/1.4 'Montserrat',sans-serif", '#9a958e', 'Det er fullbrakt · Johannes 19,30'),
])

// B2-13 Påskedag – Han lever
addT('B2-13', 'Påskedag – Han lever!', TFP, 'Påske: påskedag med kraftig tittel på knallgult og rundt bilde', {
  Stil: 'Moderne / lys', Fonter: 'Anton (220px) · Inter 700', Farger: '#ffd23f bakgrunn · #1b1b1b tekst · #ffffff',
  Bilde: 'Påskemorgen, rund ramme til høyre', Overlay: 'Foto: ingen', Effekter: 'Hvit ring rundt bildet',
}, '#ffd23f', [
  div('left:730px;top:110px;width:500px;height:500px;border-radius:50%;background:#ffffff'),
  fieldL('left:750px;top:130px;width:460px;height:460px;border-radius:50%', 'påskemorgen', '#f2e2a0'),
  div('left:64px;top:70px;font:400 220px/.92 \'Anton\',sans-serif;color:#1b1b1b', 'HAN<br>LEVER!'),
  div('left:72px;top:560px;font:700 34px/1.3 \'Inter\',sans-serif;color:#1b1b1b', 'Påskedag · Festgudstjeneste kl. 11:00'),
])

// B2-14 Prekenserie i påsketiden
addT('B2-14', 'Prekenserie i påsketiden – Oppstandelsens vitner', TFP, 'Påske: prekenserie i påsketiden (del 1) med smalt talerfoto langs høyre kant', {
  Stil: 'Moderne / lys', Fonter: 'Inter 700 · Fraunces 700 (104px) · Inter 500', Farger: '#f4efe6 bakgrunn · #1f1a17 tekst · #c0703a oransje',
  Bilde: 'Taler, smalt felt langs høyre kant', Overlay: 'Foto: ingen', Effekter: 'Oransje strek, seriemerke',
}, '#f4efe6', [
  fieldL('left:1000px;top:0;width:280px;height:720px', 'taler', '#e3d9c8'),
  div('left:980px;top:0;width:20px;height:720px;background:#c0703a'),
  div('left:80px;top:130px;font:700 22px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#c0703a', 'PREKENSERIE I PÅSKETIDEN · DEL 1'),
  div('left:74px;top:180px;font:700 104px/1 \'Fraunces\',serif;letter-spacing:-.02em;color:#1f1a17', 'Oppstandelsens<br>vitner'),
  div('left:80px;top:430px;width:90px;height:6px;background:#c0703a'),
  div('left:80px;top:470px;font:500 32px/1.4 \'Inter\',sans-serif;color:#4a4038', 'Maria Magdalena<br>Johannes 20,11–18'),
])

// B2-15 Kristi himmelfart
addT('B2-15', 'Kristi himmelfartsdag', TKM, 'Kirkeåret: Kristi himmelfartsdag med lys himmel, stråler og skyer', {
  Stil: 'Elegant / lys', Fonter: 'Cormorant Garamond 600 (120px) og kursiv · Montserrat 600', Farger: '#f6f1e8 bakgrunn · #1f3550 tekst · #a77a1e gull · #cfe3f3 himmel',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Himmelgradient, stråler, skyer',
}, '#f6f1e8', [
  div('inset:0;background:linear-gradient(180deg,#cfe3f3 0%,#f6f1e8 75%)'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[Array.from({ length: 9 }, (_, i) => { const a = (-140 + i * 12) * Math.PI / 180, b = a + 0.05; return `M640 -40L${f1(640 + Math.cos(a) * 900)} ${f1(-40 - Math.sin(a) * 900)}L${f1(640 + Math.cos(b) * 900)} ${f1(-40 - Math.sin(b) * 900)}Z` }).join(''), '#ffffff', 0.4], [cloud(180, 720, 380) + cloud(640, 740, 460) + cloud(1110, 720, 380), '#ffffff']]),
  ctr(120, "600 120px/1 'Cormorant Garamond',serif", '#1f3550', 'Kristi himmelfart'),
  ctr(270, "italic 600 54px/1 'Cormorant Garamond',serif", '#1f3550', 'Jeg er med dere alle dager'),
  ctr(360, "600 30px/1 'Montserrat',sans-serif", '#a77a1e', 'TORSDAG KL. 11:00 · GUDSTJENESTE', 'letter-spacing:.14em;padding-left:.14em'),
])

// B2-16 Pinse – due
addT('B2-16', 'Pinse – Kirkens fødselsdag', TKM, 'Kirkeåret: pinse med hvit due på rød og oransje gradient, kraftig tittel', {
  Stil: 'Moderne / mørk', Fonter: 'Syne 800 (220px) · Space Grotesk 600 · Space Grotesk 500', Farger: '#d8432b bakgrunn · #ffffff tekst · #ffd8a8 lys',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Gradient, due, vindlinjer',
}, '#d8432b', [
  div('inset:0;background:linear-gradient(120deg,#b8321f 0%,#d8432b 45%,#f08a3c 100%)'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[wave(700, 1280, 470, 18, 160, 6) + wave(760, 1280, 530, 14, 140, 5), '#ffd8a8', 0.7]]),
  svg('left:820px;top:110px;width:400px;height:260px', [200, 130], [[DOVE[2], '#ffd8a8'], [DOVE[0], '#ffffff'], [DOVE[3], '#ffffff'], [DOVE[1], '#fff3e6']]),
  div('left:70px;top:200px;font:800 170px/1 \'Syne\',sans-serif;letter-spacing:-.03em;color:#ffffff', 'Pinse'),
  div('left:76px;top:440px;font:600 44px/1 \'Space Grotesk\',sans-serif;color:#ffd8a8', 'Kirkens fødselsdag'),
  div('left:76px;top:520px;font:500 32px/1.4 \'Space Grotesk\',sans-serif;color:#ffffff', 'Festgudstjeneste søndag kl. 11:00'),
])

// B2-17 Treenighetssøndag
addT('B2-17', 'Treenighetssøndag', TKM, 'Kirkeåret: treenighetssøndag med tre sirkler som griper inn i hverandre', {
  Stil: 'Minimalistisk / lys', Fonter: 'Fraunces 600 (110px) · Inter 500', Farger: '#f1efe9 bakgrunn · #1c2b3a tekst · #3c7a8c petrol · #c48a3a gull',
  Bilde: 'Ingen', Overlay: 'Ingen', Effekter: 'Tre sirkelringer',
}, '#f1efe9', [
  svg('left:90px;top:100px;width:460px;height:520px', [600, 560], [[ring(300, 200, 170, 14), '#3c7a8c', null, true], [ring(210, 355, 170, 14), '#1c2b3a', null, true], [ring(390, 355, 170, 14), '#c48a3a', null, true]]),
  div('left:600px;top:220px;font:600 110px/1 \'Fraunces\',serif;color:#1c2b3a', 'Treenighet'),
  div('left:604px;top:370px;font:500 36px/1 \'Inter\',sans-serif;color:#3c7a8c', 'Fader · Sønn · Hellig ånd'),
  div('left:604px;top:440px;font:500 30px/1 \'Inter\',sans-serif;color:#5a6470', 'Treenighetssøndag kl. 11:00'),
])

// B2-18 Allehelgensdag – rekke med lys
{
  const xs = [380, 510, 640, 770, 900]
  addT('B2-18', 'Allehelgensdag – Vi minnes', TKM, 'Kirkeåret: allehelgensdag – rolig og mørk med fem lys og varm glød', {
    Stil: 'Elegant / mørk', Fonter: 'Cormorant Garamond 600 (120px) og kursiv · Montserrat 400', Farger: '#12171c bakgrunn · #f3ece0 tekst · #c7b48a gull',
    Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Fem lys med egne flammelag, glød',
  }, '#12171c', [
    glow(640, 540, 380, 'rgba(255,190,110,.2)'),
    svg('left:0;top:0;width:1280px;height:720px', [1280, 720], litCandles(xs, 500, 44, 220, 5, '#efe6d4', '#f2a33a', '#fff0c2')),
    ctr(100, "600 120px/1 'Cormorant Garamond',serif", '#f3ece0', 'Allehelgensdag'),
    ctr(250, "italic 600 54px/1 'Cormorant Garamond',serif", '#c7b48a', 'Vi minnes dem vi har mistet'),
    ctr(340, "400 30px/1 'Montserrat',sans-serif", '#a9b0b6', 'Minnegudstjeneste kl. 18:00'),
  ])
}

// B2-19 Reformasjonsdagen
addT('B2-19', 'Reformasjonsdagen – Av nåde ved tro', TKM, 'Kirkeåret: reformasjonsdagen med tung, stablet tittel og kirkedør med oppslag', {
  Stil: 'Typografisk / mørk', Fonter: 'Inter 700 · Archivo Black (120px) · Inter 500', Farger: '#1b1b1f bakgrunn · #f1ede4 tekst · #d0453a rød',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Kirkedør med oppslag',
}, '#1b1b1f', [
  svg('left:860px;top:90px;width:320px;height:560px', [320, 560], [['M0 560L0 160Q0 0 160 0Q320 0 320 160L320 560Z', '#3a2f2a'], ['M24 560L24 166Q24 26 160 26Q296 26 296 166L296 560Z', '#5a463a'], [rect(156, 30, 8, 530), '#3a2f2a'], [rect(60, 210, 80, 110), '#f1ede4'], [rect(72, 230, 56, 5) + rect(72, 248, 56, 5) + rect(72, 266, 40, 5) + rect(72, 284, 56, 5), '#9a958e'], [circ(260, 360, 10), '#d0453a']]),
  div('left:80px;top:120px;font:700 24px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#d0453a', 'REFORMASJONSDAGEN'),
  div('left:74px;top:170px;font:400 120px/1.05 \'Archivo Black\',sans-serif;color:#f1ede4', 'AV NÅDE<br><span style="color:#d0453a">VED TRO</span>'),
  div('left:80px;top:470px;font:500 32px/1.4 \'Inter\',sans-serif;color:#cfcac0', 'Efeserne 2,8 · Gudstjeneste kl. 11:00'),
])

// B2-20 Dåpsgudstjeneste
addT('B2-20', 'Dåpsgudstjeneste', TKH, 'Dåp: dåpsgudstjeneste – lys og luftig med vannringer og rundt bilde', {
  Stil: 'Elegant / lys', Fonter: 'DM Serif Display (200px) · Montserrat 700 · Montserrat 500', Farger: '#e8f2f4 bakgrunn · #1e3a46 tekst · #5f97ad blå',
  Bilde: 'Dåpsfamilien, rund ramme til høyre', Overlay: 'Foto: ingen', Effekter: 'Vannringer, dråpe, ring rundt bildet',
}, '#e8f2f4', [
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[ringE(330, 690, 300, 50, 5) + ringE(330, 690, 200, 32, 5) + ringE(330, 690, 100, 16, 5), '#5f97ad', 0.5, true], [flame(470, 210, 90), '#5f97ad']]),
  div('left:740px;top:120px;width:480px;height:480px;border-radius:50%;background:#5f97ad'),
  fieldL('left:755px;top:135px;width:450px;height:450px;border-radius:50%', 'dåp', '#d3e4ea'),
  div('left:74px;top:150px;font:400 200px/1 \'DM Serif Display\',serif;color:#1e3a46', 'Dåp'),
  div('left:82px;top:400px;font:700 44px/1 \'Montserrat\',sans-serif;color:#1e3a46', 'Dåpsgudstjeneste'),
  div('left:82px;top:470px;font:500 32px/1 \'Montserrat\',sans-serif;color:#3d6a7b', 'Søndag kl. 11:00 · Velkommen!'),
])

// B2-21 Vielse
addT('B2-21', 'Vielse – Anna og Jonas', TKH, 'Bryllup: vielsen med brudeparet i bilde, skrift og to ringer', {
  Stil: 'Elegant / lys', Fonter: 'Great Vibes (110px) · Cinzel 600 · Montserrat 500', Farger: '#faf6f0 bakgrunn · #3a2f2a tekst · #a0784a gull',
  Bilde: 'Brudeparet, venstre del (560×720)', Overlay: 'Foto: ingen', Effekter: 'To ringer, tynn strek',
}, '#faf6f0', [
  fieldL('left:0;top:0;width:560px;height:720px', 'brudeparet', '#e9e0d2'),
  svg('left:860px;top:110px;width:140px;height:80px', [140, 80], [[ring(50, 40, 36, 6) + ring(90, 40, 36, 6), '#a0784a', null, true]]),
  div('left:640px;top:210px;font:400 110px/1.15 \'Great Vibes\',cursive;color:#3a2f2a', 'Anna &amp; Jonas'),
  div('left:680px;top:390px;width:440px;height:2px;background:#a0784a'),
  div('left:650px;top:430px;font:600 30px/1 \'Cinzel\',serif;letter-spacing:.18em;color:#a0784a', 'VIELSE · 12. JUNI 2027'),
  div('left:652px;top:500px;font:500 30px/1.4 \'Montserrat\',sans-serif;color:#5e534c', 'Hele vielsen fra Nordre kirke'),
])

// B2-22 Gravferd – direkte
addT('B2-22', 'Gravferd – til minne om', TKH, 'Gravferd og minne: rolig direkteoverføring fra gravferden med ovalt portrett', {
  Stil: 'Minimalistisk / mørk', Fonter: 'Inter 600 · Cormorant Garamond 600 (110px) og kursiv · Montserrat 400', Farger: '#1e2226 bakgrunn · #ece8e1 tekst · #b9a88a gull',
  Bilde: 'Portrett, oval ramme til venstre', Overlay: 'Foto: ingen', Effekter: 'Tynn strek, ingen pynt',
}, '#1e2226', [
  field('left:120px;top:90px;width:380px;height:540px;border-radius:50%', 'portrett', '#2c3237'),
  div('left:580px;top:140px;font:600 22px/1 \'Inter\',sans-serif;letter-spacing:.18em;color:#b9a88a', 'DIREKTE FRA GRAVFERDEN · FREDAG KL. 12:00'),
  div('left:578px;top:220px;font:italic 600 56px/1 \'Cormorant Garamond\',serif;color:#b9a88a', 'Til minne om'),
  div('left:574px;top:300px;font:600 110px/1 \'Cormorant Garamond\',serif;color:#ece8e1', 'Ingrid Hansen'),
  div('left:580px;top:450px;width:120px;height:2px;background:#b9a88a'),
  div('left:580px;top:490px;font:400 32px/1 \'Montserrat\',sans-serif;color:#aeb3b8', 'Født 1938 · Død 2026'),
])

// B2-23 Prekenserie – Bergprekenen
addT('B2-23', 'Prekenserie – Bergprekenen', 'Tale og gudstjeneste', 'Prekenserie: Bergprekenen (del 3) med kondensert tittel, talerfoto og seriemerke', {
  Stil: 'Moderne / mørk', Fonter: 'Bebas Neue (170px) · Inter 600 · Inter 500', Farger: '#10302e bakgrunn · #f4efe4 tekst · #e3b65a gull',
  Bilde: 'Taler, høyre del (440×720), tones mot venstre', Overlay: 'Foto: ingen', Effekter: 'Toning mot venstre, seriemerke med fem streker',
}, '#10302e', [
  field('left:840px;top:0;width:440px;height:720px', 'taler', '#1d4744'),
  div('left:780px;top:0;width:260px;height:720px;background:linear-gradient(90deg,#10302e 10%,rgba(16,48,46,0))'),
  div('left:76px;top:130px;font:400 170px/1 \'Bebas Neue\',sans-serif;letter-spacing:.01em;color:#f4efe4', 'Bergprekenen'),
  div('left:80px;top:330px;font:600 40px/1.2 \'Inter\',sans-serif;color:#e3b65a', 'Del 3 · Salige er de saktmodige'),
  div('left:80px;top:410px;font:500 30px/1.4 \'Inter\',sans-serif;color:#b9cbc8', 'Matteus 5,1–12 · Pastor Kari Nordmann'),
  svg('left:80px;top:540px;width:300px;height:16px', [300, 16], [[rect(0, 0, 50, 16) + rect(62, 0, 50, 16) + rect(124, 0, 50, 16), '#e3b65a'], [rect(186, 0, 50, 16) + rect(248, 0, 50, 16), '#e3b65a', 0.3]]),
])

// B2-24 Prekenserie – Salmene
addT('B2-24', 'Prekenserie – Salmene', 'Tale og gudstjeneste', 'Prekenserie: Salmenes bok (del 1) – typografisk og lys med harpestrenger', {
  Stil: 'Typografisk / lys', Fonter: 'Inter 700 · Gloock (200px) · Instrument Serif kursiv · Inter 600', Farger: '#efe9dd bakgrunn · #1f2a44 tekst · #b8432f rød',
  Bilde: 'Ingen', Overlay: 'Ingen', Effekter: 'Harpe av streker, seriepille',
}, '#efe9dd', [
  svg('left:960px;top:110px;width:240px;height:500px', [240, 500], [['M20 0Q240 40 220 500L200 500Q210 70 20 24Z', '#1f2a44'], [rect(40, 30, 4, 470) + rect(72, 36, 4, 464) + rect(104, 44, 4, 456) + rect(136, 56, 4, 444) + rect(168, 76, 4, 424) + rect(196, 110, 4, 390), '#b8432f'], [rect(20, 480, 200, 20), '#1f2a44']]),
  div('left:80px;top:110px;font:700 24px/1 \'Inter\',sans-serif;letter-spacing:.18em;color:#ffffff;background:#b8432f;padding:12px 20px;border-radius:999px', 'PREKENSERIE · DEL 1'),
  div('left:70px;top:190px;font:400 200px/1 \'Gloock\',serif;color:#1f2a44', 'Salmene'),
  div('left:80px;top:420px;font:italic 400 64px/1 \'Instrument Serif\',serif;color:#b8432f', 'Bønner for hele livet'),
  div('left:82px;top:530px;font:600 32px/1 \'Inter\',sans-serif;color:#1f2a44', 'Salme 23 · Herren er min hyrde'),
])

// B2-25 Konferanse
addT('B2-25', 'Konferanse – Sammen for byen', 'Promo', 'Konferanse: menighetskonferanse med kraftig tittel på blått, bilde og påmelding', {
  Stil: 'Moderne / mørk', Fonter: 'Inter 800 · Archivo Black (120px) · Inter 700', Farger: '#2f5bea bakgrunn · #ffffff tekst · #ffd84d gul',
  Bilde: 'Talere eller sal, høyre del med avrundet hjørne', Overlay: 'Foto: ingen', Effekter: 'Gul pille, rutenett av prikker',
}, '#2f5bea', [
  field('left:820px;top:80px;width:400px;height:560px;border-radius:200px 24px 24px 24px', 'talere', '#2448b8'),
  svg('left:700px;top:520px;width:140px;height:140px', [140, 140], [[Array.from({ length: 16 }, (_, i) => circ(15 + (i % 4) * 36, 15 + Math.floor(i / 4) * 36, 6)).join(''), '#ffd84d']]),
  div('left:80px;top:130px;font:800 26px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#ffd84d', 'KONFERANSE 2027'),
  div('left:74px;top:180px;font:400 120px/1.02 \'Archivo Black\',sans-serif;color:#ffffff', 'Sammen<br>for byen'),
  div('left:80px;top:470px;font:700 32px/1 \'Inter\',sans-serif;color:#1a1a1a;background:#ffd84d;padding:18px 28px;border-radius:999px', 'Lørdag 6. februar · Påmelding åpen'),
])

// B2-26 Sommerleir – påmelding
addT('B2-26', 'Sommerleir – påmelding', 'Promo', 'Leir: påmelding til sommerleir med sol, fjell, telt og vann', {
  Stil: 'Illustrativ / lys', Fonter: 'Bricolage Grotesque 800 (140px) · Bricolage Grotesque 700 · 500', Farger: '#dff1f5 bakgrunn · #173b4a tekst · #f26b3a oransje · #ffc94a gul',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Sol, fjell, gran, telt og vann',
}, '#dff1f5', [
  div('left:1040px;top:60px;width:180px;height:180px;border-radius:50%;background:#ffc94a'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [
    ['M640 520L800 300L900 400L1040 230L1200 420L1280 360L1280 720L640 720Z', '#8fb8a8'],
    ['M600 600L760 470L900 560L1060 440L1280 560L1280 720L600 720Z', '#4f8a6f'],
    [fir(700, 640, 140) + fir(1220, 640, 150), '#2f5e4a'],
    [rect(0, 640, 1280, 80), '#5fb0c8'],
    [tent(900, 640, 200), '#f26b3a'], [tentDoor(900, 640, 200), '#a8401c'], [tent(1080, 640, 140), '#ffc94a'], [tentDoor(1080, 640, 140), '#c48a1a'],
  ]),
  div('left:70px;top:120px;font:800 140px/1 \'Bricolage Grotesque\',sans-serif;letter-spacing:-.03em;color:#173b4a', 'Sommerleir'),
  div('left:80px;top:310px;font:700 36px/1 \'Bricolage Grotesque\',sans-serif;color:#ffffff;background:#f26b3a;padding:18px 30px;border-radius:999px', 'Påmelding er åpen!'),
  div('left:82px;top:430px;font:500 34px/1.3 \'Bricolage Grotesque\',sans-serif;color:#173b4a', 'Uke 27 · 9–12 år · Fjellheim'),
])

// B2-27 Misjon – hilsen fra feltet
addT('B2-27', 'Misjon – Hilsen fra Tanzania', 'Generell video', 'Misjon: hilsen fra misjonsprosjektet med stort bilde og liten jordklode', {
  Stil: 'Fotografisk / lys', Fonter: 'Inter 700 · Fraunces 700 (96px) · Inter 500', Farger: '#f6ecdc bakgrunn · #23364a tekst · #d2672f oransje',
  Bilde: 'Misjonærene eller prosjektet, venstre halvdel', Overlay: 'Foto: ingen', Effekter: 'Liten jordklode, oransje strek',
}, '#f6ecdc', [
  fieldL('left:0;top:0;width:620px;height:720px', 'misjonsprosjektet', '#e5d8c2'),
  div('left:620px;top:0;width:14px;height:720px;background:#d2672f'),
  svg('left:1090px;top:90px;width:110px;height:110px', [500, 500], [[circ(250, 250, 230), '#2f6f8f'], [LAND, '#8fbf7a']]),
  div('left:700px;top:170px;font:700 24px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#d2672f', 'MISJONSPROSJEKTET'),
  div('left:694px;top:220px;font:700 96px/1 \'Fraunces\',serif;letter-spacing:-.02em;color:#23364a', 'Hilsen fra<br>Tanzania'),
  div('left:700px;top:460px;font:500 30px/1.4 \'Inter\',sans-serif;color:#4a5a6a', 'Misjonærene forteller<br>om året som gikk'),
])

// B2-28 Lovsangskveld
addT('B2-28', 'Lovsangskveld', 'Musikk', 'Lovsang: lovsangskveld med stor kondensert tittel og lydstolper i lilla', {
  Stil: 'Moderne / mørk', Fonter: 'Anton (220px) · Inter 700 · Inter 500', Farger: '#1c1440 bakgrunn · #ffffff tekst · #b9a8ff lilla · #6b4ce6',
  Bilde: 'Ingen', Overlay: 'Ingen', Effekter: 'Lydstolper i to toner, glød',
}, '#1c1440', [
  glow(900, 560, 420, 'rgba(107,76,230,.35)'),
  svg('left:620px;top:300px;width:600px;height:340px', [600, 340], [[bars(0, 340, 600, 16, 330), '#6b4ce6'], [bars(0, 340, 600, 16, 140), '#b9a8ff']]),
  div('left:66px;top:110px;font:400 220px/1 \'Anton\',sans-serif;color:#ffffff', 'LOVSANG'),
  div('left:76px;top:400px;font:700 44px/1 \'Inter\',sans-serif;color:#b9a8ff', 'Fredag kl. 19:30'),
  div('left:76px;top:470px;font:500 32px/1.4 \'Inter\',sans-serif;color:#d4ccf5', 'Hele kvelden på YouTube'),
])

// B2-29 Besøksvenn
addT('B2-29', 'Diakoni – Bli besøksvenn', 'Promo', 'Diakoni: verving av besøksvenner med varm tittel, hjerte og avrundet bilde', {
  Stil: 'Fotografisk / lys', Fonter: 'Inter 700 · Fraunces 700 (110px) · Inter 500', Farger: '#fdf6ec bakgrunn · #3a2a20 tekst · #d4563c rød',
  Bilde: 'To mennesker i samtale, avrundet felt til høyre', Overlay: 'Foto: ingen', Effekter: 'Hjerte',
}, '#fdf6ec', [
  fieldL('left:760px;top:80px;width:440px;height:560px;border-radius:40px', 'besøk', '#efe2cf'),
  svg('left:700px;top:520px;width:120px;height:110px', [120, 110], [[heart(60, 0, 120), '#d4563c']]),
  div('left:80px;top:120px;font:700 26px/1 \'Inter\',sans-serif;letter-spacing:.22em;color:#d4563c', 'DIAKONI I MENIGHETEN'),
  div('left:74px;top:170px;font:700 110px/1 \'Fraunces\',serif;letter-spacing:-.02em;color:#3a2a20', 'Bli<br>besøksvenn'),
  div('left:80px;top:440px;font:500 34px/1.4 \'Inter\',sans-serif;color:#5a4a40', 'En time i uka betyr mye'),
])

// B2-30 Bibelgruppe – samtaleopplegg
addT('B2-30', 'Bibelgruppe – Markus 4', 'Bibelvideo', 'Bibelgruppe: samtaleopplegg for husgruppene (uke 3) med åpen bok', {
  Stil: 'Minimalistisk / lys', Fonter: 'Inter 700 · Space Grotesk 700 (110px) · Space Grotesk 500', Farger: '#eef0ea bakgrunn · #1d2a22 tekst · #4c7a5b grønn',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Åpen bok, rutenett',
}, '#eef0ea', [
  div('left:0;top:0;width:1280px;height:720px;background-image:linear-gradient(rgba(0,0,0,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(0,0,0,.05) 1px,transparent 1px);background-size:80px 80px'),
  svg('left:800px;top:210px;width:400px;height:324px', [420, 340], [[BOOK[0][0], '#4c7a5b'], [BOOK[1][0], '#3d6449'], [BOOK[2][0], '#ffffff'], [BOOK[3][0], '#f6f7f3'], [rect(70, 90, 110, 6) + rect(70, 130, 110, 6) + rect(70, 170, 90, 6) + rect(240, 90, 110, 6) + rect(240, 130, 110, 6), '#c9d2cb']]),
  div('left:80px;top:150px;font:700 26px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#4c7a5b', 'UKE 3 · MARKUS 4'),
  div('left:74px;top:200px;font:700 110px/1 \'Space Grotesk\',sans-serif;letter-spacing:-.03em;color:#1d2a22', 'Bibelgruppe'),
  div('left:80px;top:360px;font:500 36px/1.4 \'Space Grotesk\',sans-serif;color:#3a4a40', 'Lignelsen om såmannen<br>Spørsmål til samtale i gruppen'),
])

// ---------- skriv kildefilene og katalogen ----------
const photoOrig = fs.readFileSync(path.join(HERE, 'photo-originaler.html'), 'utf8')
const pHead = photoOrig.slice(0, photoOrig.indexOf('<body>') + 6).replace(/<!--[^]*?-->/, `<!-- Malbølge 2 (${P.length} Photo Design-maler): generert av web/tools/maler/bolge2-maler.mjs (ikke rediger for hånd). Samme oppbygging som originalmaterialet (ekte pikselstørrelse). -->`)
const pBody = P.map((t) => `<section class="tpl" data-id="${t.id}">\n<div class="t" style="width:${t.w}px;height:${t.h}px;--bg:${t.c.bg};--tx:${t.c.tx};--ac:${t.c.ac};--phs:${Math.round(Math.max(t.w, t.h) / 50)}px;">\n${t.html.join('\n')}\n</div>\n</section>`).join('\n')
fs.writeFileSync(path.join(HERE, 'p2-originaler.html'), `${pHead}\n${pBody}\n</body></html>\n`)

const thumbOrig = fs.readFileSync(path.join(HERE, 'thumbnail-originaler.html'), 'utf8')
const tHead = thumbOrig.slice(0, thumbOrig.indexOf('<body>') + 6).replace(/<!--[^]*?-->/, `<!-- Malbølge 2 (${T.length} Thumbnail-maler): generert av web/tools/maler/bolge2-maler.mjs (ikke rediger for hånd). Samme format og stil som originalmaterialet (1280 × 720). -->`)
const tBody = T.map((t) => `<section class="tpl" data-id="${t.code.toLowerCase()}" data-code="${t.code}" data-part="6">\n<div style="position:absolute;left:0;top:0;width:1280px;height:720px;overflow:hidden;background:${t.bg}">\n${t.html.join('\n')}\n</div>\n</section>`).join('\n')
fs.writeFileSync(path.join(HERE, 'b2-originaler.html'), `${tHead}\n${tBody}\n</body></html>\n`)

const katPath = path.join(WEB, '../docs/maler-katalog.json')
const kat = JSON.parse(fs.readFileSync(katPath, 'utf8'))
kat.photo = kat.photo.filter((t) => !t.id.startsWith('P2-')).concat(P.map((t) => ({ id: t.id, name: t.name, cat: t.cat, format: t.format, spec: t.spec })))
kat.thumbs = kat.thumbs.filter((t) => !t.code.startsWith('B2-')).concat(T.map((t) => ({ id: t.code.toLowerCase(), code: t.code, part: 6, cat: t.cat, name: t.name, desc: t.desc, spec: t.spec })))
fs.writeFileSync(katPath, JSON.stringify(kat, null, 1))
console.log(`${P.length} Photo-maler → tools/maler/p2-originaler.html, ${T.length} Thumbnail-maler → tools/maler/b2-originaler.html, og docs/maler-katalog.json`)
