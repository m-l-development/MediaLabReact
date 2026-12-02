// Malbølge 1 (L5, docs/plan-videreutvikling-2026-12.md punkt 9): nye maler på tvers av kategorier og formater.
//   P1-01–20: Photo Design (de nye formatene: A5, diplom, kirkeskjerm, presentasjon, nyhetsbrev, kanalbanner …)
//   B1-01–10: Thumbnail Studio (1280 × 720)
//
//   node tools/maler/bolge1-maler.mjs   (i web/)  → tools/maler/p1-originaler.html, tools/maler/b1-originaler.html
//                                                    og oppføringene i docs/maler-katalog.json
//   så: ML_TEST_NO_BACKEND=1 npx vite --port 5181 --strictPort, og
//       node tools/maler/convert-photos.mjs --src=p1 --merge
//       node tools/maler/convert-thumbs.mjs --src=b1 --merge
//   oversiktsbilde: node tools/maler/jul-preview.mjs ut.png --src=p1   (eller --src=b1)
//
// Samme oppbygging som originalmaterialet og julemalene: posisjonerte elementer, CSS og SVG, som konverteringen gjør om
// til vanlige lag (tekst, form, bildefelt). Ingen bilder er bakt inn; bildefeltene fylles av brukeren.
// NB: ingen tekstlinje begynner med «tall + punktum + mellomrom» (tekstlisten nummererer slike linjer på nytt).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '../..')

// ---------- hjelpere ----------
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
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
const note = (x, y, s) => `${circ(x, y, 6.5 * s)}${rect(x + 4.5 * s, y - 46 * s, 2.6 * s, 46 * s)}M${f1(x + 7 * s)} ${f1(y - 46 * s)}c${f1(10 * s)} ${f1(6 * s)} ${f1(16 * s)} ${f1(12 * s)} ${f1(12 * s)} ${f1(26 * s)}c${f1(-1 * s)} ${f1(-8 * s)} ${f1(-5 * s)} ${f1(-14 * s)} ${f1(-12 * s)} ${f1(-17 * s)}Z`
/** Latinsk kors (midt x, topp y, høyde h). */
const cross = (x, y, h, t = h * 0.12) => rect(x - t / 2, y, t, h) + rect(x - h * 0.3, y + h * 0.26, h * 0.6, t)
/** Norsk flagg (22 : 16) med øvre venstre hjørne i x, y og bredde w: [rød, hvit, blå]. */
const flag = (x, y, w) => {
  const u = w / 22
  return [rect(x, y, w, 16 * u), rect(x + 6 * u, y, 4 * u, 16 * u) + rect(x, y + 6 * u, w, 4 * u), rect(x + 7 * u, y, 2 * u, 16 * u) + rect(x, y + 7 * u, w, 2 * u)]
}
/** Hjerte (midt x, topp y, bredde s). */
const heart = (x, y, s) => `M${f1(x)} ${f1(y + s * 0.3)}C${f1(x - s * 0.05)} ${f1(y)} ${f1(x - s * 0.5)} ${f1(y)} ${f1(x - s * 0.5)} ${f1(y + s * 0.32)}C${f1(x - s * 0.5)} ${f1(y + s * 0.6)} ${f1(x - s * 0.1)} ${f1(y + s * 0.75)} ${f1(x)} ${f1(y + s * 0.9)}C${f1(x + s * 0.1)} ${f1(y + s * 0.75)} ${f1(x + s * 0.5)} ${f1(y + s * 0.6)} ${f1(x + s * 0.5)} ${f1(y + s * 0.32)}C${f1(x + s * 0.5)} ${f1(y)} ${f1(x + s * 0.05)} ${f1(y)} ${f1(x)} ${f1(y + s * 0.3)}Z`
/** Kornaks: stilk og korn (blader) langs en linje fra (x, y) opp mot (x + dx, y - h). */
const wheat = (x, y, h, dx = 0, g = 9) => {
  let d = `M${f1(x - 2)} ${f1(y)}Q${f1(x + dx * 0.4)} ${f1(y - h * 0.5)} ${f1(x + dx)} ${f1(y - h)}L${f1(x + dx + 3)} ${f1(y - h)}Q${f1(x + dx * 0.4 + 4)} ${f1(y - h * 0.5)} ${f1(x + 2)} ${f1(y)}Z`
  for (let i = 0; i < g; i++) {
    const t = 0.55 + (i / g) * 0.45, px = x + dx * t, py = y - h * t, L = h * 0.09
    d += leaf(px, py, px - L * 0.8, py - L, L * 0.22) + leaf(px, py, px + L * 0.8, py - L, L * 0.22)
  }
  const tx = x + dx, ty = y - h
  return d + leaf(tx, ty, tx + dx * 0.02, ty - h * 0.1, h * 0.02)
}
const svg = (box, vb, parts) => `<svg style="position:absolute;${box}" viewBox="0 0 ${vb[0]} ${vb[1]}">${parts.map(([d, fill, op]) => `<path d="${d}" fill="${fill}"${op != null ? ` fill-opacity="${op}"` : ''}/>`).join('')}</svg>`
const div = (style, html = '') => `<div style="position:absolute;${style}">${html}</div>`
const glow = (x, y, r, c) => div(`left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:radial-gradient(circle,${c},transparent 68%)`)
// Photo: bildefelt som i originalmaterialet (.ph med etikett i data-l)
const ph = (style, label) => `<div class="ph" data-l="LEGG TIL BILDE · ${label.toUpperCase()}" style="${style}"></div>`
// Thumbnail: bildefelt som i julemalene (var(--ph) / var(--phd) og etiketten «Legg til bilde · …»)
const field = (style, label, bg = '#2a2420') => `<div style="position:absolute;${style};background:var(--ph),${bg};display:flex;align-items:center;justify-content:center"><span style="font:500 13px 'JetBrains Mono',monospace;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.32)">Legg til bilde · ${label}</span></div>`
const fieldL = (style, label, bg) => `<div style="position:absolute;${style};background:var(--phd),${bg};display:flex;align-items:center;justify-content:center"><span style="font:500 13px 'JetBrains Mono',monospace;letter-spacing:.12em;text-transform:uppercase;color:rgba(0,0,0,.3)">Legg til bilde · ${label}</span></div>`
const grain = (op = 0.3, blend = 'overlay') => `<div style="position:absolute;inset:0;background-image:var(--grain);mix-blend-mode:${blend};opacity:${op};pointer-events:none"></div>`

// ======================================================================================================
// Photo Design (P1)
// ======================================================================================================
const P = []
/** id, navn, kategori, format (etikett), [w, h], spesifikasjon, farger { bg, tx, ac }, html, grain */
const addP = (id, name, cat, fmt, [w, h], spec, c, html, gr = false) => P.push({ id, name, cat, format: `${fmt} · ${w}×${h}`, w, h, spec, c, html, gr })
const ARR = 'Arrangement og plakater', PRG = 'Program, ukeplan og kalender', FEST = 'Festival og konsert', BIB = 'Bibelvers, sitat og typografi', HV = 'Hverdag, kafé, info og sosiale medier'

// P1-01 Påskemorgen – lys og elegant: soloppgang bak et kors på en høyde
seed = 101
{
  let rays = ''
  for (let i = 0; i < 18; i++) {
    const a = (-180 + (i + 0.5) * 10) * Math.PI / 180, b = a + 0.05
    rays += `M540 560L${f1(540 + Math.cos(a) * 760)} ${f1(560 + Math.sin(a) * 760)}L${f1(540 + Math.cos(b) * 760)} ${f1(560 + Math.sin(b) * 760)}Z`
  }
  addP('P1-01', 'Påskemorgen', ARR, 'Instagram 4:5', [1080, 1350], {
    Stil: 'Elegant / lys', Referanse: 'Soloppgang bak et kors på en høyde – påskemorgen', Bruk: 'påskedag, høytidsgudstjeneste, påskefrokost',
    Fonter: 'Cinzel 600 · Cormorant Garamond 600 (136px) · Montserrat 500', Farger: 'Bakgrunn #F8EBD6 · Tekst #FBEEDB · Støttefarge #F2AE55 · Grønn #3F5A3A',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Solstråler, sol med glød, høyder og kors i silhuett',
  }, { bg: '#f8ebd6', tx: '#2f3d2c', ac: '#f2ae55' }, [
    div('inset:0;background:linear-gradient(180deg,#fbe1bd 0%,#f8ebd6 55%)'),
    svg('left:0;top:0;width:1080px;height:900px', [1080, 900], [[rays, '#f2ae55', 0.28]]),
    glow(540, 560, 330, 'rgba(242,174,85,.55)'),
    div('left:330px;top:350px;width:420px;height:420px;border-radius:50%;background:#f4b860'),
    div('left:0;right:0;top:96px;text-align:center;font:600 30px/1 \'Cinzel\',serif;letter-spacing:.4em;padding-left:.4em;color:#7a5a2a', 'PÅSKEMORGEN'),
    svg('left:0;top:560px;width:1080px;height:790px', [1080, 790], [
      ['M0 170Q270 60 540 110T1080 120L1080 790L0 790Z', '#9db58a'],
      [cross(540, -20, 240, 24), '#3f5a3a'],
      ['M0 300Q300 200 600 250T1080 230L1080 790L0 790Z', '#3f5a3a'],
    ]),
    div('left:0;right:0;top:920px;text-align:center;font:600 136px/.95 \'Cormorant Garamond\',serif;color:#fbeedb', 'Han er<br>oppstanden!'),
    div('left:0;right:0;top:1196px;text-align:center;font:500 30px/1.45 \'Montserrat\',sans-serif;color:#f4c98a', 'Første påskedag · Høytidsgudstjeneste kl. 11:00<br>Påskefrokost i menighetssalen etterpå'),
  ])
}

// P1-02 Konfirmasjon – invitasjon A5, elegant: portrett i bue med gullramme
addP('P1-02', 'Konfirmasjon – invitasjon', ARR, 'Invitasjon A5', [1748, 2480], {
  Stil: 'Elegant / lys', Referanse: 'Invitasjonskort med portrett i bue og tynn gullramme', Bruk: 'konfirmasjon, dåp, jubileum, bryllup',
  Fonter: 'Great Vibes (120px) · Cinzel 600 (118px) · Cormorant Garamond 600 kursiv · Montserrat 500/400', Farger: 'Bakgrunn #F4F1EA · Tekst #2D2A26 · Støttefarge #B8955A',
  Bildefelt: '1 felt, portrett med bue-topp (1000×1180)', Effekter: 'Tynn gullbue rundt bildet, kvister i hjørnene',
}, { bg: '#f4f1ea', tx: '#2d2a26', ac: '#b8955a' }, [
  div('left:334px;top:190px;width:1080px;height:1300px;border:4px solid #b8955a;border-radius:540px 540px 0 0;box-sizing:border-box'),
  ph('left:374px;top:230px;width:1000px;height:1220px;border-radius:500px 500px 0 0', 'konfirmant'),
  svg('left:0;top:0;width:1748px;height:2480px', [1748, 2480], [[
    leaf(120, 340, 230, 200, 22) + leaf(150, 420, 280, 340, 22) + leaf(110, 520, 250, 500, 20) + leaf(1628, 340, 1518, 200, 22) + leaf(1598, 420, 1468, 340, 22) + leaf(1638, 520, 1498, 500, 20) +
    rect(118, 180, 4, 380) + rect(1626, 180, 4, 380), '#b8955a', 0.8]]),
  div('left:0;right:0;top:1560px;text-align:center;font:400 120px/1 \'Great Vibes\',cursive;color:#b8955a', 'Invitasjon til'),
  div('left:0;right:0;top:1720px;text-align:center;font:600 118px/1 \'Cinzel\',serif;letter-spacing:.12em;padding-left:.12em;color:#2d2a26', 'KONFIRMASJON'),
  div('left:0;right:0;top:1880px;text-align:center;font:italic 600 100px/1 \'Cormorant Garamond\',serif;color:#2d2a26', 'Emma Nordmann'),
  div('left:774px;top:2030px;width:200px;height:3px;background:#b8955a'),
  div('left:0;right:0;top:2090px;text-align:center;font:500 46px/1.5 \'Montserrat\',sans-serif;color:#5a544c', 'Søndag 6. juni kl. 11:00 · Nordre kirke<br><span style="font-weight:400;font-size:38px">Middag i menighetssalen etterpå · Svar til Kari innen 20. mai</span>'),
])

// P1-03 Dugnad – flygeblad A5, illustrativt og lekent
seed = 103
addP('P1-03', 'Dugnad i kirken', ARR, 'Flygeblad A5', [1748, 2480], {
  Stil: 'Illustrativ / leken', Referanse: 'Lyst flygeblad med blader, blomster og en sjekkliste', Bruk: 'dugnad, vårrengjøring, frivillighet',
  Fonter: 'Bricolage Grotesque 800 (330px) · Caveat 700 (190px) · Bricolage Grotesque 700/500', Farger: 'Bakgrunn #FFF4D6 · Tekst #1F4D3A · Støttefarge #E0662F',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Blader og blomster i hjørnene, sjekkpunkter, avrundet datoblokk',
}, { bg: '#fff4d6', tx: '#1f4d3a', ac: '#e0662f' }, [
  div('left:1180px;top:-140px;width:760px;height:760px;border-radius:50%;background:#ffe39a'),
  svg('left:1230px;top:40px;width:480px;height:448px', [600, 560], [
    [leaf(300, 520, 160, 300, 40) + leaf(300, 520, 470, 330, 40) + leaf(300, 520, 300, 240, 36) + rect(296, 360, 8, 180), '#3f8a5a'],
    [circ(160, 280, 56) + circ(470, 310, 50) + circ(300, 210, 60), '#e0662f'],
    [circ(160, 280, 20) + circ(470, 310, 18) + circ(300, 210, 22), '#ffd45a'],
  ]),
  div('left:130px;top:220px;font:800 330px/1 \'Bricolage Grotesque\',sans-serif;letter-spacing:-.03em;color:#1f4d3a', 'Dugnad'),
  div('left:150px;top:560px;font:700 190px/1 \'Caveat\',cursive;color:#e0662f;transform:rotate(-4deg);transform-origin:0 50%', 'i kirken!'),
  div('left:130px;top:860px;width:1488px;height:300px;border-radius:48px;background:#1f4d3a'),
  div('left:220px;top:930px;font:700 88px/1 \'Bricolage Grotesque\',sans-serif;color:#fff4d6', 'Lørdag 24. april'),
  div('left:220px;top:1050px;font:500 58px/1 \'Bricolage Grotesque\',sans-serif;color:#ffd45a', 'kl. 10:00–14:00 · Kirkebakken'),
  svg('left:130px;top:1290px;width:120px;height:640px', [120, 640], [[circ(50, 50, 40) + circ(50, 210, 40) + circ(50, 370, 40) + circ(50, 530, 40), '#e0662f'], [
    'M30 50l14 14l24 -28l8 7l-32 36l-22 -22Z' + 'M30 210l14 14l24 -28l8 7l-32 36l-22 -22Z' + 'M30 370l14 14l24 -28l8 7l-32 36l-22 -22Z' + 'M30 530l14 14l24 -28l8 7l-32 36l-22 -22Z', '#fff4d6']]),
  div('left:290px;top:1290px;font:700 64px/2.5 \'Bricolage Grotesque\',sans-serif;color:#1f4d3a', 'Raking og hagearbeid<br>Vindusvask og rydding<br>Maling av gjerdet<br>Vafler og kaffe til alle'),
  svg('left:0;top:2060px;width:1748px;height:420px', [1748, 420], [
    [leaf(80, 420, 40, 200, 40) + leaf(120, 420, 230, 230, 36) + leaf(1668, 420, 1708, 210, 40) + leaf(1620, 420, 1520, 240, 36), '#3f8a5a'],
    [circ(300, 360, 40) + circ(1440, 370, 34), '#e0662f'],
  ]),
  div('left:0;right:0;top:2140px;text-align:center;font:500 54px/1.4 \'Bricolage Grotesque\',sans-serif;color:#1f4d3a', 'Ta med arbeidshansker – alle kan bidra!<br><span style="font-weight:700;color:#e0662f">Meld deg gjerne på i kirkens app</span>'),
])

// P1-04 Kurs – Facebook-arrangement, moderne og mørk
addP('P1-04', 'Kurskveld – Tro og tvil', ARR, 'Facebook-arrangement', [1920, 1005], {
  Stil: 'Moderne / mørk', Referanse: 'Arrangementsbilde med tekst til venstre og foto som tones inn fra høyre', Bruk: 'kurs, seminar, samtalekveld, Alpha',
  Fonter: 'Fraunces 700 (168px) · Inter 400/600/700', Farger: 'Bakgrunn #10213A · Tekst #FFFFFF · Støttefarge #FFCF5A',
  Bildefelt: '1 felt, høyre del (900×1005), tones mot venstre', Effekter: 'Toning fra bakgrunnen over bildet, gul strek og pille',
}, { bg: '#10213a', tx: '#ffffff', ac: '#ffcf5a' }, [
  ph('left:1020px;top:0;width:900px;height:1005px', 'samtale'),
  div('left:980px;top:0;width:940px;height:1005px;background:linear-gradient(90deg,#10213a 0%,rgba(16,33,58,.75) 28%,rgba(16,33,58,0) 70%)'),
  div('left:120px;top:150px;font:700 28px/1 \'Inter\',sans-serif;letter-spacing:.22em;color:#10213a;background:#ffcf5a;padding:16px 28px;border-radius:999px', 'KURS · TRE KVELDER'),
  div('left:112px;top:270px;font:700 168px/1 \'Fraunces\',serif;color:#ffffff;letter-spacing:-.02em', 'Tro og tvil'),
  div('left:120px;top:470px;font:400 46px/1.35 \'Inter\',sans-serif;color:#c9d4e6', 'Et samtalekurs om de store<br>spørsmålene i livet'),
  div('left:120px;top:660px;width:120px;height:6px;background:#ffcf5a'),
  div('left:120px;top:710px;font:600 40px/1.5 \'Inter\',sans-serif;color:#ffffff', 'Tirsdager i mars kl. 19:00 · Menighetshuset<br><span style="color:#ffcf5a">Gratis · Påmelding på nettsiden</span>'),
])

// P1-05 Gudstjenesteprogram A5 – tradisjonelt, dobbel ramme og liturgiens ledd
addP('P1-05', 'Gudstjenesteprogram', PRG, 'Gudstjenesteprogram A5', [1748, 2480], {
  Stil: 'Tradisjonell / lys', Referanse: 'Program med dobbel ramme, kors og liturgiens ledd i to kolonner', Bruk: 'høymesse, familiegudstjeneste, konfirmasjon',
  Fonter: 'Cormorant Garamond 600 (180px) og 500 · Montserrat 500/600', Farger: 'Bakgrunn #FBF8F2 · Tekst #2B2420 · Støttefarge #6B1F2A',
  Bildefelt: 'Ingen', Effekter: 'Dobbel ramme, lite kors, ornamentstrek',
}, { bg: '#fbf8f2', tx: '#2b2420', ac: '#6b1f2a' }, [
  div('left:90px;top:90px;width:1568px;height:2300px;border:5px solid #6b1f2a;box-sizing:border-box'),
  div('left:120px;top:120px;width:1508px;height:2240px;border:2px solid #6b1f2a;box-sizing:border-box;opacity:.6'),
  svg('left:824px;top:200px;width:100px;height:140px', [100, 140], [[cross(50, 0, 140, 14), '#6b1f2a']]),
  div('left:0;right:0;top:370px;text-align:center;font:600 180px/1 \'Cormorant Garamond\',serif;color:#2b2420', 'Høymesse'),
  div('left:0;right:0;top:580px;text-align:center;font:500 44px/1 \'Montserrat\',sans-serif;letter-spacing:.06em;color:#6b1f2a', 'Andre søndag i påsketiden · kl. 11:00'),
  svg('left:574px;top:680px;width:600px;height:40px', [600, 40], [[rect(0, 19, 250, 2) + rect(350, 19, 250, 2) + starP(300, 20, 18, 7, 4, -90), '#6b1f2a']]),
  div('left:250px;top:780px;font:600 54px/1.6 \'Cormorant Garamond\',serif;color:#2b2420', 'Preludium<br>Inngangsord<br>Salme<br>Samlingsbønn<br>Syndsbekjennelse<br>Kyrie og Gloria<br>Lesninger<br>Preken<br>Trosbekjennelsen<br>Forbønn<br>Nattverd<br>Velsignelse<br>Postludium'),
  div('right:250px;top:792px;text-align:right;font:500 40px/2.16 \'Montserrat\',sans-serif;color:#6b6058', 'orgel<br>liturg<br>salme 742<br>alle<br>alle<br>kor og menighet<br>Johannes 21,15–19<br>sokneprest<br>alle står<br>medliturg<br>alle er velkommen<br>liturg<br>orgel'),
  div('left:0;right:0;top:2010px;text-align:center;font:500 36px/1.6 \'Montserrat\',sans-serif;color:#6b6058', 'Prest: Ola Nordmann · Organist: Kari Hansen · Kirkevert: Per Olsen'),
  div('left:0;right:0;top:2140px;text-align:center;font:italic 600 64px/1 \'Cormorant Garamond\',serif;color:#6b1f2a', 'Velkommen til kirkekaffe i menighetssalen'),
])

// P1-06 Kirkeskjerm – velkommen, minimalistisk og mørk
addP('P1-06', 'Velkommen – kirkeskjerm', PRG, 'Kirkeskjerm', [1920, 1080], {
  Stil: 'Minimalistisk / mørk', Referanse: 'Velkomstbilde på skjermen før gudstjenesten, dagens informasjon til høyre', Bruk: 'kirkeskjerm, storskjerm, venteskjerm',
  Fonter: 'DM Serif Display (230px / 120px) · Inter 400/600', Farger: 'Bakgrunn #0E1116 · Tekst #F4EFE6 · Støttefarge #C9A96E',
  Bildefelt: 'Ingen', Effekter: 'Svak gyllen glød, tynn loddrett strek',
}, { bg: '#0e1116', tx: '#f4efe6', ac: '#c9a96e' }, [
  glow(520, 520, 620, 'rgba(201,169,110,.16)'),
  div('left:140px;top:250px;font:600 30px/1 \'Inter\',sans-serif;letter-spacing:.3em;color:#c9a96e', 'GOD SØNDAG'),
  div('left:128px;top:300px;font:400 196px/1 \'DM Serif Display\',serif;color:#f4efe6;letter-spacing:-.01em', 'Velkommen'),
  div('left:136px;top:510px;font:400 120px/1 \'DM Serif Display\',serif;color:#c9a96e', 'til gudstjeneste'),
  div('left:1290px;top:250px;width:2px;height:580px;background:#c9a96e;opacity:.6'),
  div('left:1350px;top:260px;font:600 24px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#c9a96e', 'PREKENTEKST'),
  div('left:1350px;top:304px;font:400 42px/1.3 \'Inter\',sans-serif;color:#f4efe6', 'Johannes 15,1–8'),
  div('left:1350px;top:450px;font:600 24px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#c9a96e', 'ETTERPÅ'),
  div('left:1350px;top:494px;font:400 42px/1.3 \'Inter\',sans-serif;color:#f4efe6', 'Kirkekaffe i<br>menighetssalen'),
  div('left:1350px;top:690px;font:600 24px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#c9a96e', 'NETT FOR GJESTER'),
  div('left:1350px;top:734px;font:400 42px/1.3 \'Inter\',sans-serif;color:#f4efe6', 'Kirken-Gjest'),
  div('left:140px;top:900px;font:400 30px/1 \'Inter\',sans-serif;color:#8a8f99', 'Slå gjerne av lyden på mobilen – takk!'),
])

// P1-07 Presentasjon – kunngjøringer, moderne og lys, tre kort
addP('P1-07', 'Kunngjøringer – presentasjon', PRG, 'Presentasjon 16:9', [1920, 1080], {
  Stil: 'Moderne / lys', Referanse: 'Lysbilde med tittel og tre kort for ukens aktiviteter', Bruk: 'kunngjøringer, presentasjon, kirkeskjerm, menighetsmøte',
  Fonter: 'Space Grotesk 700 (120px / 56px) · Inter 400/600', Farger: 'Bakgrunn #F3F1EC · Tekst #151515 · Støttefarge #FF6A3D · #2F6FDB · #1E9E6A',
  Bildefelt: 'Ingen', Effekter: 'Hvite kort med myk skygge og fargestripe øverst',
}, { bg: '#f3f1ec', tx: '#151515', ac: '#ff6a3d' }, [
  div('left:140px;top:110px;font:700 120px/1 \'Space Grotesk\',sans-serif;letter-spacing:-.03em;color:#151515', 'Kunngjøringer'),
  div('left:1500px;top:146px;font:600 34px/1 \'Inter\',sans-serif;color:#ffffff;background:#ff6a3d;padding:16px 32px;border-radius:999px', 'Denne uken'),
  ...[['#ff6a3d', 'Kirkekaffe', 'Etter gudstjenesten<br>i dag. Alle er hjertelig<br>velkommen!', 'I dag · kl. 12:30'], ['#2f6fdb', 'Babysang', 'Sang, rim og regler<br>for de minste – med<br>en voksen.', 'Tirsdag · kl. 11:00'], ['#1e9e6a', 'Bønnemøte', 'Vi samles til bønn<br>for byen og for<br>menigheten.', 'Torsdag · kl. 19:00']].flatMap(([c, t, b, d], i) => {
    const x = 140 + i * 560
    return [
      div(`left:${x}px;top:320px;width:520px;height:600px;border-radius:32px;background:#ffffff;box-shadow:0 24px 50px rgba(0,0,0,.08);overflow:hidden`, `<div style="height:22px;background:${c}"></div>`),
      div(`left:${x + 50}px;top:400px;font:700 60px/1 'Space Grotesk',sans-serif;color:#151515`, t),
      div(`left:${x + 50}px;top:500px;font:400 34px/1.45 'Inter',sans-serif;color:#4a4a4a`, b),
      div(`left:${x + 50}px;top:820px;font:600 32px/1 'Inter',sans-serif;color:${c}`, d),
    ]
  }),
])

// P1-08 Nyhetsbrev – topbilde for e-post, lys med foto til høyre
addP('P1-08', 'Nyhetsbrev – toppbilde', PRG, 'Nyhetsbrev', [1200, 628], {
  Stil: 'Elegant / lys', Referanse: 'Toppbilde i nyhetsbrevet: tittel til venstre, foto til høyre', Bruk: 'nyhetsbrev, e-post, menighetsblad, nettside',
  Fonter: 'Fraunces 600 (72px) · Inter 700/400', Farger: 'Bakgrunn #FDFBF7 · Tekst #1D1A17 · Støttefarge #8B2E3C',
  Bildefelt: '1 felt, høyre halvdel (560×628)', Effekter: 'Knapp i støttefarge',
}, { bg: '#fdfbf7', tx: '#1d1a17', ac: '#8b2e3c' }, [
  ph('left:640px;top:0;width:560px;height:628px', 'menigheten'),
  div('left:640px;top:0;width:10px;height:628px;background:#8b2e3c'),
  div('left:64px;top:84px;font:700 20px/1 \'Inter\',sans-serif;letter-spacing:.3em;color:#8b2e3c', 'MENIGHETSBLADET'),
  div('left:60px;top:130px;font:600 72px/1.02 \'Fraunces\',serif;color:#1d1a17;letter-spacing:-.01em', 'Nytt fra<br>menigheten'),
  div('left:64px;top:310px;font:400 26px/1.45 \'Inter\',sans-serif;color:#5a534c', 'Desember: advent, julekonserter<br>og takk til alle frivillige'),
  div('left:64px;top:450px;font:700 24px/1 \'Inter\',sans-serif;color:#ffffff;background:#8b2e3c;padding:18px 30px;border-radius:999px', 'Les hele brevet'),
])

// P1-09 Vårkonsert – Story, elegant og mørk med foto øverst
seed = 109
addP('P1-09', 'Vårkonsert med koret', FEST, 'Story 9:16', [1080, 1920], {
  Stil: 'Elegant / mørk', Referanse: 'Konsertplakat for Story: korfoto øverst som tones ned i mørk fiolett, noter i gull', Bruk: 'konsert, kor, musikkgudstjeneste',
  Fonter: 'Playfair Display 700 kursiv (176px) · Montserrat 500/600', Farger: 'Bakgrunn #1B1430 · Tekst #FFFFFF · Støttefarge #F2D48A',
  Bildefelt: '1 felt, øverste del (1080×1120), tones nedover', Effekter: 'Toning over bildet, notelinjer med noter',
}, { bg: '#1b1430', tx: '#ffffff', ac: '#f2d48a' }, [
  ph('left:0;top:0;width:1080px;height:1120px', 'korfoto'),
  div('left:0;top:600px;width:1080px;height:540px;background:linear-gradient(180deg,rgba(27,20,48,0) 0%,#1b1430 92%)'),
  div('left:0;right:0;top:1060px;text-align:center;font:500 34px/1 \'Montserrat\',sans-serif;letter-spacing:.14em;padding-left:.14em;color:#f2d48a', 'MENIGHETSKORET INVITERER TIL'),
  div('left:0;right:0;top:1120px;text-align:center;font:italic 700 176px/1.1 \'Playfair Display\',serif;color:#ffffff', 'Vårkonsert'),
  div('left:0;right:0;top:1370px;text-align:center;font:600 50px/1 \'Montserrat\',sans-serif;color:#ffffff', 'Søndag 25. april kl. 18:00'),
  div('left:0;right:0;top:1450px;text-align:center;font:500 36px/1.4 \'Montserrat\',sans-serif;color:#c9c2dd', 'Nordre kirke · Billetter 150 kr · Barn gratis'),
  svg('left:0;top:1600px;width:1080px;height:200px', [1080, 200], [
    [rect(0, 60, 1080, 2) + rect(0, 85, 1080, 2) + rect(0, 110, 1080, 2) + rect(0, 135, 1080, 2) + rect(0, 160, 1080, 2), '#f2d48a', 0.45],
    [note(150, 135, 1.3) + note(290, 110, 1.3) + note(430, 148, 1.3) + note(650, 98, 1.3) + note(790, 122, 1.3) + note(930, 85, 1.3), '#f2d48a'],
  ]),
])

// P1-10 17. mai – Instagram 1:1, illustrativ med flagg og vimpler
{
  let bunt = ['', '', '']
  for (let i = 0; i < 14; i++) {
    const x = i * 80, y = 30 + Math.sin((i / 13) * Math.PI) * 50
    bunt[i % 3] += `M${f1(x)} ${f1(y)}L${f1(x + 76)} ${f1(y + 6)}L${f1(x + 38)} ${f1(y + 90)}Z`
  }
  const [r1, w1, b1] = flag(300, 690, 200), [r2, w2, b2] = flag(580, 690, 200)
  addP('P1-10', 'Gratulerer med dagen – 17. mai', FEST, 'Instagram 1:1', [1080, 1080], {
    Stil: 'Illustrativ / lys', Referanse: 'Festlig nasjonaldagsplakat med vimpler og to flagg', Bruk: '17. mai, nasjonaldag, familiegudstjeneste, folkefest',
    Fonter: 'DM Serif Display (150px) · Montserrat 700/500', Farger: 'Bakgrunn #FFFFFF · Rød #C8102E · Blå #00205B',
    Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Vimpelrekke i rødt, hvitt og blått, flagg på stang',
  }, { bg: '#ffffff', tx: '#00205b', ac: '#c8102e' }, [
    svg('left:0;top:0;width:1080px;height:200px', [1080, 200], [[`M0 30Q540 140 1080 30L1080 34Q540 144 0 34Z`, '#00205b'], [bunt[0], '#c8102e'], [bunt[1], '#00205b'], [bunt[2], '#e8ecf4']]),
    div('left:0;right:0;top:200px;text-align:center;font:700 34px/1 \'Montserrat\',sans-serif;letter-spacing:.24em;padding-left:.24em;color:#00205b', 'NASJONALDAGEN 17. MAI'),
    div('left:0;right:0;top:262px;text-align:center;font:400 150px/.98 \'DM Serif Display\',serif;color:#c8102e', 'Gratulerer<br>med dagen!'),
    svg('left:0;top:0;width:1080px;height:1080px', [1080, 1080], [
      [rect(292, 680, 8, 240) + rect(572, 680, 8, 240) + circ(296, 676, 9) + circ(576, 676, 9), '#7a6a58'],
      [r1 + r2, '#c8102e'], [w1 + w2, '#ffffff'], [b1 + b2, '#00205b'],
    ]),
    div('left:0;right:0;top:960px;text-align:center;font:500 30px/1.35 \'Montserrat\',sans-serif;color:#00205b', 'Familiegudstjeneste kl. 10:00 · Barnetog kl. 11:30 · Is og kaker i hagen'),
  ])
}

// P1-11 Ungdomskveld – TikTok, moderne og mørk med neon
addP('P1-11', 'Ungdomskveld', FEST, 'TikTok', [1080, 1920], {
  Stil: 'Moderne / mørk', Referanse: 'Energisk ungdomsplakat med skrått foto, neonflekker og stor tittel', Bruk: 'ungdomsklubb, tensing, ungdomsgudstjeneste, leir',
  Fonter: 'Anton (220px) · Space Grotesk 700/500', Farger: 'Bakgrunn #0D0D12 · Tekst #FFFFFF · Støttefarge #C8FF3D · #FF3DA8',
  Bildefelt: '1 felt, skrått kort (800×900)', Effekter: 'Uskarpe neonflekker, merkelapp',
}, { bg: '#0d0d12', tx: '#ffffff', ac: '#c8ff3d' }, [
  div('left:-160px;top:120px;width:700px;height:700px;border-radius:50%;background:#ff3da8;filter:blur(120px);opacity:.55'),
  div('left:560px;top:900px;width:700px;height:600px;border-radius:50%;background:#3dd6ff;filter:blur(130px);opacity:.45'),
  ph('left:140px;top:240px;width:800px;height:900px;border-radius:40px;transform:rotate(-3deg)', 'ungdom'),
  div('left:700px;top:180px;font:700 44px/1 \'Space Grotesk\',sans-serif;color:#0d0d12;background:#c8ff3d;padding:20px 34px;border-radius:999px;transform:rotate(6deg)', 'FREDAG!'),
  div('left:80px;top:1200px;font:400 220px/.92 \'Anton\',sans-serif;color:#ffffff', 'UNGDOMS-<br>KVELD'),
  div('left:84px;top:1630px;font:700 44px/1 \'Space Grotesk\',sans-serif;color:#c8ff3d', 'Lovsang · Spill · Pizza · Andakt'),
  div('left:84px;top:1710px;font:500 38px/1 \'Space Grotesk\',sans-serif;color:#ffffff', 'kl. 19:30 i kjelleren · 13–18 år'),
])

// P1-12 Pinse – typografisk, rød med flammer
addP('P1-12', 'Pinse – Ånden er gitt', BIB, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Typografisk / mørk', Referanse: 'Stor tittel over flammer, bibelsitat i kursiv', Bruk: 'pinse, pinsegudstjeneste, bibelvers',
  Fonter: 'Big Shoulders Display 900 (380px) · Fraunces kursiv 400 (66px) · Inter 600/500', Farger: 'Bakgrunn #C8321F · Tekst #FFFFFF · Støttefarge #FFD8A8',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Tre flammer i gult og oransje, glød',
}, { bg: '#c8321f', tx: '#ffffff', ac: '#ffd8a8' }, [
  div('inset:0;background:radial-gradient(ellipse 70% 50% at 50% 60%,#e0532c,#c8321f 70%)'),
  div('left:0;right:0;top:110px;text-align:center;font:900 380px/1 \'Big Shoulders Display\',sans-serif;letter-spacing:.02em;color:#ffd8a8', 'PINSE'),
  glow(540, 650, 220, 'rgba(255,214,120,.5)'),
  svg('left:340px;top:500px;width:400px;height:300px', [400, 300], [
    [flame(110, 290, 200) + flame(200, 290, 270) + flame(290, 290, 200), '#ff9f1c'],
    [flame(110, 288, 110) + flame(200, 288, 150) + flame(290, 288, 110), '#ffe066'],
  ]),
  div('left:0;right:0;top:860px;text-align:center;font:italic 400 66px/1.2 \'Fraunces\',serif;color:#ffffff', '«Alle ble fylt av<br>Den hellige ånd»'),
  div('left:0;right:0;top:1040px;text-align:center;font:600 28px/1 \'Inter\',sans-serif;letter-spacing:.2em;padding-left:.2em;color:#ffd8a8', 'APOSTLENES GJERNINGER 2,4'),
  div('left:0;right:0;top:1220px;text-align:center;font:500 34px/1 \'Inter\',sans-serif;color:#ffffff', 'Første pinsedag · Festgudstjeneste kl. 11:00'),
])

// P1-13 Høsttakkefest – illustrativ og varm, kornaks og epler
seed = 113
addP('P1-13', 'Høsttakkefest', BIB, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Illustrativ / varm', Referanse: 'Kornaks, blader og epler over en varm tittel', Bruk: 'høsttakkefest, takkegudstjeneste, innhøsting',
  Fonter: 'Fraunces 800 (130px) · Caveat 700 (72px) · Montserrat 500', Farger: 'Bakgrunn #F3E3C3 · Tekst #5A3418 · Støttefarge #C58B2B · Rød #B3402A',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Kornaks i vifte, epler og blader',
}, { bg: '#f3e3c3', tx: '#5a3418', ac: '#c58b2b' }, [
  svg('left:240px;top:40px;width:600px;height:520px', [600, 520], [
    [wheat(300, 500, 440, -170) + wheat(300, 500, 470, -80) + wheat(300, 500, 480, 0) + wheat(300, 500, 470, 80) + wheat(300, 500, 440, 170), '#c58b2b'],
    [leaf(260, 470, 120, 420, 26) + leaf(340, 470, 480, 420, 26) + leaf(270, 490, 160, 520, 20) + leaf(330, 490, 440, 520, 20), '#6b7d3a'],
    [circ(230, 470, 46) + circ(370, 470, 46) + circ(300, 490, 50), '#b3402a'],
    [rect(296, 430, 6, 20) + rect(226, 412, 6, 16) + rect(366, 412, 6, 16), '#5a3418'],
  ]),
  div('left:0;right:0;top:600px;text-align:center;font:800 130px/1 \'Fraunces\',serif;color:#5a3418;letter-spacing:-.02em', 'Høsttakkefest'),
  div('left:0;right:0;top:756px;text-align:center;font:700 72px/1 \'Caveat\',cursive;color:#b3402a', 'Takk for jordens grøde'),
  div('left:0;right:0;top:880px;text-align:center;font:500 32px/1.45 \'Montserrat\',sans-serif;color:#5a3418', 'Søndag 26. september kl. 11:00<br>Ta gjerne med frukt og grønt til alteret'),
])

// P1-14 Allehelgen – Story, mørk og stille, levende lys
addP('P1-14', 'Allehelgensdag – vi minnes', BIB, 'Story 9:16', [1080, 1920], {
  Stil: 'Elegant / mørk', Referanse: 'Stille minneplakat med ett levende lys og varm glød', Bruk: 'allehelgen, minnegudstjeneste, sorggruppe',
  Fonter: 'Cormorant Garamond 600 (136px) og kursiv 500 · Montserrat 400', Farger: 'Bakgrunn #0F1418 · Tekst #F3ECE0 · Støttefarge #C7B48A',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Glød rundt flammen, stearinlys',
}, { bg: '#0f1418', tx: '#f3ece0', ac: '#c7b48a' }, [
  glow(540, 560, 460, 'rgba(255,190,110,.22)'), glow(540, 500, 170, 'rgba(255,210,140,.55)'),
  svg('left:440px;top:380px;width:200px;height:700px', [200, 700], [
    [rect(50, 200, 100, 500), '#efe6d4'], [rect(120, 200, 30, 500), '#d8ccb4'], [ell(100, 200, 50, 12), '#f8f1e2'],
    [flame(100, 186, 130), '#f2a33a'], [flame(100, 180, 68), '#fff0c2'], [rect(98, 172, 4, 26), '#3b2a1a'],
  ]),
  div('left:0;right:0;top:1180px;text-align:center;font:600 136px/1 \'Cormorant Garamond\',serif;color:#f3ece0', 'Allehelgensdag'),
  div('left:0;right:0;top:1340px;text-align:center;font:italic 500 66px/1 \'Cormorant Garamond\',serif;color:#c7b48a', 'Vi minnes dem vi har mistet'),
  div('left:0;right:0;top:1500px;text-align:center;font:400 34px/1.55 \'Montserrat\',sans-serif;color:#a9b0b6', 'Minnegudstjeneste søndag 7. november kl. 18:00<br>Navnene på dem som er døde det siste året<br>leses opp, og vi tenner lys for dem.'),
])

// P1-15 Diplom – A4 liggende, tradisjonelt med dobbel ramme og segl
{
  const corners = [[260, 260], [3248, 260], [260, 2220], [3248, 2220]].map(([x, y]) => starP(x, y, 60, 18, 4, -90)).join('')
  addP('P1-15', 'Diplom – søndagsskolen', HV, 'Diplom A4 liggende', [3508, 2480], {
    Stil: 'Tradisjonell / lys', Referanse: 'Klassisk diplom med dobbel ramme, navnelinje, segl og to underskriftslinjer', Bruk: 'diplom, søndagsskole, kor, konfirmasjon, frivillig',
    Fonter: 'Cinzel 700 (300px) · Great Vibes (150px) · Cormorant Garamond 600 og kursiv · Montserrat 500', Farger: 'Bakgrunn #FBF6EA · Tekst #1F3B5C · Støttefarge #B8955A',
    Bildefelt: 'Ingen', Effekter: 'Dobbel ramme med hjørnestjerner, segl med stjerne',
  }, { bg: '#fbf6ea', tx: '#1f3b5c', ac: '#b8955a' }, [
    div('left:120px;top:120px;width:3268px;height:2240px;border:18px solid #1f3b5c;box-sizing:border-box'),
    div('left:190px;top:190px;width:3128px;height:2100px;border:5px solid #b8955a;box-sizing:border-box'),
    svg('left:0;top:0;width:3508px;height:2480px', [3508, 2480], [[corners, '#b8955a']]),
    div('left:0;right:0;top:400px;text-align:center;font:700 300px/1 \'Cinzel\',serif;letter-spacing:.2em;padding-left:.2em;color:#1f3b5c', 'DIPLOM'),
    div('left:0;right:0;top:760px;text-align:center;font:400 150px/1 \'Great Vibes\',cursive;color:#b8955a', 'tildeles'),
    div('left:0;right:0;top:960px;text-align:center;font:italic 600 220px/1 \'Cormorant Garamond\',serif;color:#2b2420', 'Navn Navnesen'),
    div('left:854px;top:1250px;width:1800px;height:5px;background:#b8955a'),
    div('left:0;right:0;top:1340px;text-align:center;font:600 110px/1 \'Cormorant Garamond\',serif;color:#1f3b5c', 'for trofast deltakelse i søndagsskolen'),
    div('left:0;right:0;top:1510px;text-align:center;font:500 64px/1 \'Montserrat\',sans-serif;letter-spacing:.1em;padding-left:.1em;color:#6b6058', 'SKOLEÅRET 2026–2027'),
    div('left:520px;top:1980px;width:900px;height:4px;background:#1f3b5c'),
    div('left:2088px;top:1980px;width:900px;height:4px;background:#1f3b5c'),
    div('left:520px;top:2020px;width:900px;text-align:center;font:500 52px/1 \'Montserrat\',sans-serif;color:#6b6058', 'Sted og dato'),
    div('left:2088px;top:2020px;width:900px;text-align:center;font:500 52px/1 \'Montserrat\',sans-serif;color:#6b6058', 'Underskrift'),
    svg('left:1584px;top:1780px;width:340px;height:340px', [340, 340], [[starP(170, 170, 170, 140, 24, -90), '#b8955a'], [circ(170, 170, 120), '#1f3b5c'], [starP(170, 170, 70, 28, 5, -90), '#b8955a']]),
  ])
}

// P1-16 Kirkekaffe – Instagram 1:1, lys og koselig med kaffekopp
addP('P1-16', 'Kirkekaffe', HV, 'Instagram 1:1', [1080, 1080], {
  Stil: 'Illustrativ / lys', Referanse: 'Stor kaffekopp med damp, varm tittel og hva som serveres', Bruk: 'kirkekaffe, kafé, åpent hus, fellesskap',
  Fonter: 'Fraunces 800 (150px) · Caveat 700 (70px) · Montserrat 500', Farger: 'Bakgrunn #EFE4D6 · Tekst #3B2A20 · Støttefarge #C0573E',
  Bildefelt: 'Ingen (illustrasjon)', Effekter: 'Kopp og skål, damp, hjerte på koppen',
}, { bg: '#efe4d6', tx: '#3b2a20', ac: '#c0573e' }, [
  div('left:0;right:0;top:90px;text-align:center;font:800 150px/1 \'Fraunces\',serif;color:#3b2a20;letter-spacing:-.02em', 'Kirkekaffe'),
  div('left:0;right:0;top:256px;text-align:center;font:700 70px/1 \'Caveat\',cursive;color:#c0573e', 'etter gudstjenesten'),
  svg('left:290px;top:360px;width:500px;height:500px', [500, 500], [
    [leaf(190, 150, 200, 30, 16) + leaf(260, 150, 280, 10, 16) + leaf(330, 150, 330, 40, 16), '#c9b49c'],
    [ell(250, 440, 230, 40), '#d9c7b1'],
    ['M80 170L420 170L400 360Q390 430 320 430L180 430Q110 430 100 360Z', '#c0573e'],
    ['M418 210Q500 210 490 290Q480 360 400 350L404 320Q458 322 462 286Q466 240 414 242Z', '#c0573e'],
    [heart(250, 240, 110), '#efe4d6'],
  ]),
  div('left:0;right:0;top:900px;text-align:center;font:500 34px/1.45 \'Montserrat\',sans-serif;color:#3b2a20', 'Kaffe, te og saft · Vafler med syltetøy<br>Alle er hjertelig velkommen!'),
])

// P1-17–19 Innsamling – Instagram-karusell i tre bilder (1/3, 2/3, 3/3), moderne
const swipe = (c) => [
  div(`right:150px;top:1236px;font:600 30px/1 'Inter',sans-serif;color:${c}`, 'Sveip'),
  svg('right:80px;top:1232px;width:56px;height:40px', [56, 40], [['M0 17h40l-12 -12l5 -5l20 20l-20 20l-5 -5l12 -12h-40Z', c]]),
]
const dots = (n, c) => div(`left:80px;top:1240px;font:700 30px/1 'Inter',sans-serif;letter-spacing:.1em;color:${c}`, `${n}/3`)
addP('P1-17', 'Innsamling – karusell 1/3', HV, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Moderne / mørk', Referanse: 'Første bilde i en karusell: aksjonen presenteres, med foto', Bruk: 'innsamling, aksjon, byggeprosjekt (bilde 1 av 3)',
  Fonter: 'Fraunces 800 (150px) · Inter 700/600/500', Farger: 'Bakgrunn #0F3D3E · Tekst #F6EFE5 · Støttefarge #F2A541',
  Bildefelt: '1 felt, nederste del (920×420), avrundet', Effekter: 'Sidetall og «Sveip»-pil',
}, { bg: '#0f3d3e', tx: '#f6efe5', ac: '#f2a541' }, [
  div('left:80px;top:100px;font:700 28px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#f2a541', 'INNSAMLINGSAKSJON 2027'),
  div('left:76px;top:170px;font:500 56px/1 \'Inter\',sans-serif;color:#f6efe5', 'Sammen bygger vi'),
  div('left:72px;top:250px;font:800 150px/.98 \'Fraunces\',serif;color:#f6efe5;letter-spacing:-.02em', 'Nytt tak<br>på kirken'),
  ph('left:80px;top:690px;width:920px;height:460px;border-radius:36px', 'kirken'),
  dots(1, '#f6efe5'), ...swipe('#f2a541'),
])
addP('P1-18', 'Innsamling – karusell 2/3', HV, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Moderne / lys', Referanse: 'Andre bilde i karusellen: slik kan du gi, tre rader med ikon', Bruk: 'innsamling, givertjeneste, Vipps (bilde 2 av 3)',
  Fonter: 'Fraunces 800 (120px) · Inter 700/400', Farger: 'Bakgrunn #F6EFE5 · Tekst #0F3D3E · Støttefarge #F2A541',
  Bildefelt: 'Ingen', Effekter: 'Runde ikoner, skillelinjer, sidetall og «Sveip»-pil',
}, { bg: '#f6efe5', tx: '#0f3d3e', ac: '#f2a541' }, [
  div('left:80px;top:100px;font:700 28px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#c2711a', 'INNSAMLINGSAKSJON 2027'),
  div('left:72px;top:160px;font:800 120px/1 \'Fraunces\',serif;color:#0f3d3e;letter-spacing:-.02em', 'Slik kan du gi'),
  svg('left:80px;top:400px;width:140px;height:760px', [140, 760], [[circ(60, 60, 60) + circ(60, 330, 60) + circ(60, 600, 60), '#0f3d3e'], [
    rect(38, 30, 44, 60) + rect(44, 36, 32, 40) + heart(60, 300, 64) + rect(28, 580, 64, 44) + rect(28, 568, 64, 8), '#f2a541']]),
  div('left:250px;top:410px;font:700 54px/1 \'Inter\',sans-serif;color:#0f3d3e', 'Vipps'),
  div('left:250px;top:480px;font:400 38px/1.3 \'Inter\',sans-serif;color:#3d5f5f', 'til 123 456 – merk «Tak»'),
  div('left:80px;top:595px;width:920px;height:2px;background:#0f3d3e;opacity:.15'),
  div('left:250px;top:680px;font:700 54px/1 \'Inter\',sans-serif;color:#0f3d3e', 'Fast giver'),
  div('left:250px;top:750px;font:400 38px/1.3 \'Inter\',sans-serif;color:#3d5f5f', 'Meld deg på i kirkens app'),
  div('left:80px;top:865px;width:920px;height:2px;background:#0f3d3e;opacity:.15'),
  div('left:250px;top:950px;font:700 54px/1 \'Inter\',sans-serif;color:#0f3d3e', 'Bankoverføring'),
  div('left:250px;top:1020px;font:400 38px/1.3 \'Inter\',sans-serif;color:#3d5f5f', 'Kontonummer 1234 56 78901'),
  dots(2, '#0f3d3e'), ...swipe('#c2711a'),
])
addP('P1-19', 'Innsamling – karusell 3/3', HV, 'Instagram 4:5', [1080, 1350], {
  Stil: 'Moderne / mørk', Referanse: 'Siste bilde i karusellen: målet, hvor langt vi har kommet og takk', Bruk: 'innsamling, status, takk (bilde 3 av 3)',
  Fonter: 'Fraunces 800 (170px) · Inter 700/500 · Caveat 700 (96px)', Farger: 'Bakgrunn #0F3D3E · Tekst #F6EFE5 · Støttefarge #F2A541',
  Bildefelt: 'Ingen', Effekter: 'Fremdriftslinje, sidetall',
}, { bg: '#0f3d3e', tx: '#f6efe5', ac: '#f2a541' }, [
  div('left:80px;top:100px;font:700 28px/1 \'Inter\',sans-serif;letter-spacing:.24em;color:#f2a541', 'INNSAMLINGSAKSJON 2027'),
  div('left:80px;top:250px;font:500 52px/1 \'Inter\',sans-serif;color:#f6efe5', 'Målet er'),
  div('left:72px;top:330px;font:800 170px/1 \'Fraunces\',serif;color:#f2a541;letter-spacing:-.02em', '750 000 kr'),
  div('left:80px;top:600px;width:920px;height:48px;border-radius:24px;background:#235556'),
  div('left:80px;top:600px;width:560px;height:48px;border-radius:24px;background:#f2a541'),
  div('left:80px;top:690px;font:500 40px/1.4 \'Inter\',sans-serif;color:#f6efe5', 'Samlet inn så langt: 456 000 kr'),
  div('left:0;right:0;top:900px;text-align:center;font:700 96px/1 \'Caveat\',cursive;color:#f6efe5;transform:rotate(-3deg)', 'Takk for at du er med!'),
  dots(3, '#f6efe5'),
])

// P1-20 YouTube kanalbanner – tekst i det trygge området (1546 × 423 midt på), foto over hele flaten
addP('P1-20', 'YouTube kanalbanner', HV, 'YouTube kanalbanner', [2560, 1440], {
  Stil: 'Moderne / mørk', Referanse: 'Kanalbanner med foto over hele flaten; navn og sendetid innenfor det trygge området midt på', Bruk: 'YouTube-kanal, strømming, nettside',
  Fonter: 'Fraunces 700 (170px) · Inter 600/500', Farger: 'Bakgrunn #12202B · Tekst #FFFFFF · Støttefarge #F2C66D',
  Bildefelt: '1 felt, hele flaten (kirkerom)', Effekter: 'Mørk toning over bildet, gul strek og sirkler utenfor det trygge området',
}, { bg: '#12202b', tx: '#ffffff', ac: '#f2c66d' }, [
  ph('left:0;top:0;width:2560px;height:1440px', 'kirkerom'),
  div('inset:0;background:linear-gradient(90deg,rgba(18,32,43,.55) 0%,rgba(18,32,43,.85) 30%,rgba(18,32,43,.85) 70%,rgba(18,32,43,.55) 100%)'),
  div('left:40px;top:470px;width:500px;height:500px;border-radius:50%;border:4px solid #f2c66d;opacity:.4;box-sizing:border-box'),
  div('left:2060px;top:300px;width:440px;height:440px;border-radius:50%;border:4px solid #f2c66d;opacity:.3;box-sizing:border-box'),
  div('left:0;right:0;top:540px;text-align:center;font:700 170px/1 \'Fraunces\',serif;color:#ffffff;letter-spacing:-.01em', 'Nordre menighet'),
  div('left:1180px;top:752px;width:200px;height:5px;background:#f2c66d'),
  div('left:0;right:0;top:800px;text-align:center;font:500 52px/1 \'Inter\',sans-serif;color:#f2c66d', 'Gudstjeneste direkte hver søndag kl. 11:00'),
])

// ======================================================================================================
// Thumbnail Studio (B1), 1280 × 720
// ======================================================================================================
const T = []
const addT = (code, name, cat, desc, spec, bg, html) => T.push({ code, name, cat, desc, spec, bg, html })

// B1-01 Påskedag – preken, taler i bue og soloppgang
addT('B1-01', 'Påskedag – Graven er tom', 'Tale og gudstjeneste', 'Prekenbilde til påskedag: taler i bue og varm soloppgang', {
  Stil: 'Elegant / mørk', Fonter: 'Cinzel 600 · DM Serif Display (124px) · Montserrat 500', Farger: '#1c1a2e bakgrunn · #f4b860 gull · #fbf3e6 tekst',
  Bilde: 'Taler, bue-ramme til høyre (440×600)', Overlay: 'Foto: ingen', Effekter: 'Soloppgang med glød bak bildet',
}, '#1c1a2e', [
  div('inset:0;background:linear-gradient(180deg,#1c1a2e 0%,#3b2a3e 70%,#6a3f3a 100%)'),
  glow(1000, 620, 380, 'rgba(244,184,96,.45)'),
  field('left:780px;top:120px;width:440px;height:600px;border-radius:220px 220px 0 0', 'taler', '#3a3048'),
  div('left:80px;top:150px;font:600 24px/1 \'Cinzel\',serif;letter-spacing:.4em;color:#f4b860', 'PÅSKEDAG'),
  div('left:74px;top:196px;font:400 124px/1 \'DM Serif Display\',serif;color:#fbf3e6', 'Graven<br>er tom'),
  div('left:80px;top:478px;width:90px;height:3px;background:#f4b860'),
  div('left:80px;top:510px;font:500 30px/1.45 \'Montserrat\',sans-serif;color:#e8dccb', 'Preken over Johannes 20,1–18<br><span style="color:#f4b860">Første påskedag</span>'),
])

// B1-02 Pinse – direktesending, foto over hele flaten med rød toning
addT('B1-02', 'Pinsegudstjeneste direkte', 'Direktesending', 'Direktesending fra pinsegudstjenesten med rød toning og stor tittel', {
  Stil: 'Moderne / mørk', Fonter: 'Anton (250px) · Inter 800 · Inter 600', Farger: '#2a0b0b bakgrunn · #ff3b30 direkte · #ffffff tekst · #ffd166',
  Bilde: 'Kirkerom eller lovsang, hele flaten', Overlay: 'Foto: F04 Fargelag #c8321f, multiply 55 %', Effekter: 'Mørk toning nederst, DIREKTE-merke med prikk',
}, '#2a0b0b', [
  field('left:0;top:0;width:1280px;height:720px', 'kirkerom', '#4a1a14'),
  div('inset:0;background:linear-gradient(180deg,rgba(42,11,11,.1) 20%,rgba(42,11,11,.9) 90%)'),
  div('left:64px;top:60px;display:flex;align-items:center;gap:12px;font:800 26px/1 \'Inter\',sans-serif;letter-spacing:.14em;color:#ffffff;background:#ff3b30;padding:14px 22px;border-radius:8px', '<span style="width:14px;height:14px;border-radius:50%;background:#ffffff"></span>DIREKTE'),
  div('left:56px;top:310px;font:400 250px/1 \'Anton\',sans-serif;color:#ffffff', 'PINSE'),
  div('left:64px;top:600px;font:600 36px/1 \'Inter\',sans-serif;color:#ffd166', 'Festgudstjeneste · Søndag kl. 11:00'),
])

// B1-03 17. mai – arrangement, vimpler og rundt foto
{
  let bunt = ['', '', '']
  for (let i = 0; i < 17; i++) {
    const x = i * 78, y = 10 + Math.sin((i / 16) * Math.PI) * 40
    bunt[i % 3] += `M${f1(x)} ${f1(y)}L${f1(x + 74)} ${f1(y + 4)}L${f1(x + 37)} ${f1(y + 70)}Z`
  }
  const [r, w, b] = flag(150, 520, 150)
  addT('B1-03', 'Hipp hurra for 17. mai', 'Arrangement', 'Festlig nasjonaldag med vimpler, flagg og rundt foto av barnetoget', {
    Stil: 'Illustrativ / lys', Fonter: 'DM Serif Display (112px) · Montserrat 800 · Montserrat 600', Farger: '#ffffff bakgrunn · #c8102e rød · #00205b blå',
    Bilde: 'Barnetog, rund ramme', Overlay: 'Foto: ingen', Effekter: 'Vimpelrekke, flagg, rød ring rundt bildet',
  }, '#ffffff', [
    svg('left:0;top:0;width:1280px;height:120px', [1280, 120], [[bunt[0], '#c8102e'], [bunt[1], '#00205b'], [bunt[2], '#dfe5f0']]),
    div('left:780px;top:150px;width:440px;height:440px;border-radius:50%;background:#c8102e'),
    fieldL('left:800px;top:170px;width:400px;height:400px;border-radius:50%', 'barnetog', '#e3e8f2'),
    div('left:72px;top:160px;font:800 26px/1 \'Montserrat\',sans-serif;letter-spacing:.24em;color:#00205b', 'NASJONALDAGEN'),
    div('left:66px;top:200px;font:400 112px/1 \'DM Serif Display\',serif;color:#c8102e', 'Hipp hurra<br>for 17. mai!'),
    svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[rect(144, 515, 6, 170), '#7a6a58'], [r, '#c8102e'], [w, '#ffffff'], [b, '#00205b']]),
    div('left:350px;top:540px;font:600 30px/1.45 \'Montserrat\',sans-serif;color:#00205b', 'Familiegudstjeneste kl. 10:00<br>Barnetog og is i hagen'),
  ])
}

// B1-04 Konfirmasjon – tale og gudstjeneste, elegant og lys med gruppebilde
addT('B1-04', 'Konfirmasjonsgudstjeneste', 'Tale og gudstjeneste', 'Elegant opptak fra konfirmasjonen med bredt gruppebilde', {
  Stil: 'Elegant / lys', Fonter: 'Cormorant Garamond 600 (92px) · Great Vibes (64px) · Montserrat 500', Farger: '#f4f1ea bakgrunn · #2d2a26 tekst · #b8955a gull',
  Bilde: 'Gruppebilde av konfirmantene, bredt felt øverst', Overlay: 'Foto: ingen', Effekter: 'Tynn gullramme rundt bildet',
}, '#f4f1ea', [
  div('left:60px;top:40px;width:1160px;height:400px;border:3px solid #b8955a;box-sizing:border-box'),
  fieldL('left:80px;top:60px;width:1120px;height:360px', 'konfirmantene', '#e2dccf'),
  div('left:0;right:0;top:450px;text-align:center;font:400 64px/1 \'Great Vibes\',cursive;color:#b8955a', 'Velkommen til'),
  div('left:0;right:0;top:520px;text-align:center;font:600 92px/1 \'Cormorant Garamond\',serif;color:#2d2a26', 'Konfirmasjonsgudstjeneste'),
  div('left:0;right:0;top:640px;text-align:center;font:500 28px/1 \'Montserrat\',sans-serif;letter-spacing:.14em;padding-left:.14em;color:#6b6058', 'NORDRE KIRKE · VÅREN 2027'),
])

// B1-05 Høsttakkefest – arrangement, varm og illustrativ
seed = 205
addT('B1-05', 'Høsttakkefest for hele familien', 'Arrangement', 'Varm høstplakat med kornaks, blader og stor tittel', {
  Stil: 'Illustrativ / varm', Fonter: 'Fraunces 800 (130px) · Caveat 700 (60px) · Montserrat 600', Farger: '#c8642a bakgrunn · #fff1dc tekst · #5a2a12 brun · #f2c14e gull',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Kornaks i vifte, fallende blader',
}, '#c8642a', [
  div('inset:0;background:radial-gradient(ellipse 80% 90% at 70% 60%,#d9773a,#b5541f 80%)'),
  svg('left:760px;top:120px;width:440px;height:560px', [440, 560], [
    [wheat(220, 540, 460, -140, 10) + wheat(220, 540, 500, -50, 10) + wheat(220, 540, 510, 40, 10) + wheat(220, 540, 470, 130, 10), '#f2c14e'],
    [rect(150, 470, 140, 22), '#5a2a12'],
  ]),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[leaf(640, 80, 700, 130, 18) + leaf(80, 640, 140, 600, 18) + leaf(700, 600, 650, 660, 16) + leaf(1180, 80, 1230, 140, 16), '#5a2a12', 0.7]]),
  div('left:80px;top:150px;font:700 60px/1 \'Caveat\',cursive;color:#f2c14e', 'Velkommen til'),
  div('left:74px;top:220px;font:800 130px/.96 \'Fraunces\',serif;color:#fff1dc;letter-spacing:-.02em', 'Høsttakke-<br>fest'),
  div('left:80px;top:500px;font:600 30px/1.45 \'Montserrat\',sans-serif;color:#fff1dc', 'For hele familien · Søndag kl. 11:00<br>Suppe og eplekake etterpå'),
])

// B1-06 Bønnekveld – direktesending, stille og mørk med lys
addT('B1-06', 'Bønnekveld direkte', 'Direktesending', 'Stille direktesending fra bønnekvelden, mørk blå med levende lys', {
  Stil: 'Minimalistisk / mørk', Fonter: 'Instrument Serif (150px) · Inter 700 · Inter 500', Farger: '#0c1424 bakgrunn · #f3ead8 tekst · #e8b25c lys',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Tre lys med glød, DIREKTE-merke',
}, '#0c1424', [
  glow(960, 420, 320, 'rgba(232,178,92,.25)'),
  svg('left:820px;top:200px;width:300px;height:460px', [300, 460], [
    [rect(40, 200, 60, 260) + rect(120, 150, 60, 310) + rect(200, 230, 60, 230), '#efe6d4'],
    [flame(70, 192, 70) + flame(150, 142, 80) + flame(230, 222, 66), '#e8b25c'],
    [flame(70, 188, 34) + flame(150, 138, 40) + flame(230, 218, 32), '#fff0c2'],
  ]),
  div('left:80px;top:90px;display:flex;align-items:center;gap:10px;font:700 22px/1 \'Inter\',sans-serif;letter-spacing:.16em;color:#f3ead8;border:2px solid #f3ead8;padding:12px 18px;border-radius:999px', '<span style="width:12px;height:12px;border-radius:50%;background:#ff4d4d"></span>DIREKTE'),
  div('left:74px;top:230px;font:400 150px/1 \'Instrument Serif\',serif;color:#f3ead8;letter-spacing:-.02em', 'Bønnekveld'),
  div('left:80px;top:410px;font:500 32px/1.5 \'Inter\',sans-serif;color:#a9b4c8', 'Stillhet, lovsang og forbønn<br>Torsdag kl. 20:00 fra kapellet'),
])

// B1-07 Korkonsert – musikk, foto til venstre og typografi til høyre
seed = 207
addT('B1-07', 'Korkonsert med ungdomskoret', 'Musikk', 'Konsertopptak: korfoto til venstre, tittel i gull på svart, noter', {
  Stil: 'Typografisk / mørk', Fonter: 'Bodoni Moda 800 (120px) · Montserrat 600 · Montserrat 500', Farger: '#111111 bakgrunn · #e8c27a gull · #ffffff tekst',
  Bilde: 'Korfoto, venstre halvdel', Overlay: 'Foto: ingen', Effekter: 'Toning mot høyre, noter i gull',
}, '#111111', [
  field('left:0;top:0;width:640px;height:720px', 'korfoto', '#2a2622'),
  div('left:440px;top:0;width:240px;height:720px;background:linear-gradient(90deg,rgba(17,17,17,0),#111111)'),
  svg('left:700px;top:70px;width:500px;height:110px', [500, 110], [[note(30, 90, 1.1) + note(130, 70, 1) + note(230, 96, 1.1) + note(340, 60, 0.9) + note(440, 84, 1), '#e8c27a', 0.9]]),
  div('left:700px;top:200px;font:800 120px/.98 \'Bodoni Moda\',serif;color:#ffffff', 'Kor-<br>konsert'),
  div('left:704px;top:460px;font:600 32px/1 \'Montserrat\',sans-serif;letter-spacing:.12em;color:#e8c27a', 'MED UNGDOMSKORET'),
  div('left:704px;top:530px;font:500 28px/1.5 \'Montserrat\',sans-serif;color:#d6d0c4', 'Hele konserten fra Nordre kirke<br>Gospel, salmer og nye sanger'),
])

// B1-08 Søndagsskolen – promo, leken og fargerik
addT('B1-08', 'Søndagsskolen', 'Promo', 'Leken promo for søndagsskolen med fargerike former og rundt foto', {
  Stil: 'Leken / lys', Fonter: 'Fredoka 700 (110px) · Nunito 800 · Nunito 700', Farger: '#fff7e8 bakgrunn · #2b59c3 blå · #ff7a59 korall · #ffc93c gul · #2bb673 grønn',
  Bilde: 'Barn i aktivitet, rund ramme', Overlay: 'Foto: ingen', Effekter: 'Fargerike sirkler, stjerner og hjerte',
}, '#fff7e8', [
  div('left:820px;top:-80px;width:520px;height:520px;border-radius:50%;background:#ffc93c'),
  div('left:540px;top:610px;width:240px;height:240px;border-radius:50%;background:#2bb673;opacity:.9'),
  div('left:800px;top:170px;width:400px;height:400px;border-radius:50%;background:#2b59c3'),
  fieldL('left:820px;top:190px;width:360px;height:360px;border-radius:50%', 'barn', '#dfe7f7'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[starP(760, 140, 34, 14) + starP(1210, 620, 28, 11) + starP(600, 640, 22, 9), '#ff7a59'], [heart(740, 560, 70), '#ff7a59']]),
  div('left:80px;top:150px;font:800 28px/1 \'Nunito\',sans-serif;letter-spacing:.2em;color:#ff7a59', 'HVER SØNDAG KL. 11'),
  div('left:74px;top:196px;font:700 110px/1 \'Fredoka\',sans-serif;color:#2b59c3', 'Søndags-<br>skolen'),
  div('left:80px;top:450px;font:800 26px/1 \'Nunito\',sans-serif;color:#ffffff;background:#2bb673;padding:16px 28px;border-radius:999px', 'Sang · Lek · Bibelfortelling'),
  div('left:80px;top:540px;font:700 28px/1.35 \'Nunito\',sans-serif;color:#5b4b3a', 'For barn fra 3 til 10 år –<br>foreldre er også velkommen!'),
])

// B1-09 Bibelkurs – bibelvideo, minimalistisk med åpen bok
addT('B1-09', 'Bibelkurs – Hvordan lese Bibelen?', 'Bibelvideo', 'Minimalistisk forside til en kursvideo med åpen bok og stor tittel', {
  Stil: 'Minimalistisk / lys', Fonter: 'Space Grotesk 700 (104px) · Space Grotesk 500 · Inter 600', Farger: '#eef0eb bakgrunn · #16201b tekst · #3b7d5a grønn',
  Bilde: 'Ingen (illustrasjon)', Overlay: 'Ingen', Effekter: 'Åpen bok med linjer, rutenett',
}, '#eef0eb', [
  div('left:0;top:0;width:1280px;height:720px;background-image:linear-gradient(rgba(0,0,0,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(0,0,0,.05) 1px,transparent 1px);background-size:80px 80px'),
  svg('left:780px;top:190px;width:420px;height:340px', [420, 340], [
    ['M210 60Q120 10 20 30L20 300Q120 280 210 330Z', '#3b7d5a'], ['M210 60Q300 10 400 30L400 300Q300 280 210 330Z', '#2f6a4b'],
    ['M210 72Q126 26 34 42L34 288Q126 272 206 316Z', '#ffffff'], ['M214 72Q294 26 386 42L386 288Q294 272 214 316Z', '#f6f7f3'],
    [rect(70, 90, 110, 6) + rect(70, 130, 110, 6) + rect(70, 170, 90, 6) + rect(70, 210, 110, 6) + rect(240, 90, 110, 6) + rect(240, 130, 110, 6) + rect(240, 170, 80, 6), '#c9d2cb'],
  ]),
  div('left:80px;top:150px;font:600 26px/1 \'Inter\',sans-serif;letter-spacing:.2em;color:#3b7d5a', 'BIBELKURS · DEL 1'),
  div('left:74px;top:200px;font:700 104px/1 \'Space Grotesk\',sans-serif;color:#16201b;letter-spacing:-.03em', 'Hvordan lese<br>Bibelen?'),
  div('left:80px;top:460px;font:500 32px/1.45 \'Space Grotesk\',sans-serif;color:#4a5750', 'Fire enkle grep for å komme i gang<br>med bibellesning hjemme'),
])

// B1-10 Bli frivillig – promo, gul og varm med foto
addT('B1-10', 'Bli frivillig!', 'Promo', 'Vervevideo for frivillige: gul bakgrunn, avrundet foto og oppgaver som merkelapper', {
  Stil: 'Moderne / lys', Fonter: 'Bricolage Grotesque 800 (130px) · Bricolage Grotesque 600 · 500', Farger: '#ffd84d bakgrunn · #1a1a1a tekst · #e2462f rød · #ffffff',
  Bilde: 'Frivillige i arbeid, avrundet felt til høyre', Overlay: 'Foto: ingen', Effekter: 'Hjerter, merkelapper med oppgaver',
}, '#ffd84d', [
  fieldL('left:760px;top:80px;width:440px;height:560px;border-radius:40px', 'frivillige', '#f0c93a'),
  svg('left:0;top:0;width:1280px;height:720px', [1280, 720], [[heart(720, 90, 60) + heart(1230, 600, 50), '#e2462f']]),
  div('left:80px;top:110px;font:600 32px/1 \'Bricolage Grotesque\',sans-serif;color:#1a1a1a', 'Vi trenger deg!'),
  div('left:74px;top:160px;font:800 130px/1 \'Bricolage Grotesque\',sans-serif;color:#1a1a1a;letter-spacing:-.04em', 'Bli frivillig'),
  ...[['Kirkekaffe', 80, 350], ['Teknikk', 330, 350], ['Barnekor', 80, 440], ['Dugnad', 330, 440]].map(([t, x, y]) => div(`left:${x}px;top:${y}px;font:600 30px/1 'Bricolage Grotesque',sans-serif;color:#ffffff;background:#1a1a1a;padding:16px 26px;border-radius:999px`, t)),
  div('left:80px;top:560px;font:500 30px/1.4 \'Bricolage Grotesque\',sans-serif;color:#1a1a1a', 'Meld deg på etter gudstjenesten<br>eller i kirkens app'),
])

// ---------- skriv kildefilene og katalogen ----------
const photoOrig = fs.readFileSync(path.join(HERE, 'photo-originaler.html'), 'utf8')
const pHead = photoOrig.slice(0, photoOrig.indexOf('<body>') + 6).replace(/<!--[^]*?-->/, `<!-- Malbølge 1 (${P.length} Photo Design-maler): generert av web/tools/maler/bolge1-maler.mjs (ikke rediger for hånd). Samme oppbygging som originalmaterialet (ekte pikselstørrelse). -->`)
const pBody = P.map((t) => `<section class="tpl" data-id="${t.id}">\n<div class="t${t.gr ? ' grain' : ''}" style="width:${t.w}px;height:${t.h}px;--bg:${t.c.bg};--tx:${t.c.tx};--ac:${t.c.ac};--phs:${Math.round(Math.max(t.w, t.h) / 50)}px;">\n${t.html.join('\n')}\n</div>\n</section>`).join('\n')
fs.writeFileSync(path.join(HERE, 'p1-originaler.html'), `${pHead}\n${pBody}\n</body></html>\n`)

const thumbOrig = fs.readFileSync(path.join(HERE, 'thumbnail-originaler.html'), 'utf8')
const tHead = thumbOrig.slice(0, thumbOrig.indexOf('<body>') + 6).replace(/<!--[^]*?-->/, `<!-- Malbølge 1 (${T.length} Thumbnail-maler): generert av web/tools/maler/bolge1-maler.mjs (ikke rediger for hånd). Samme format og stil som originalmaterialet (1280 × 720). -->`)
const tBody = T.map((t) => `<section class="tpl" data-id="${t.code.toLowerCase()}" data-code="${t.code}" data-part="5">\n<div style="position:absolute;left:0;top:0;width:1280px;height:720px;overflow:hidden;background:${t.bg}">\n${t.html.join('\n')}\n</div>\n</section>`).join('\n')
fs.writeFileSync(path.join(HERE, 'b1-originaler.html'), `${tHead}\n${tBody}\n</body></html>\n`)

const katPath = path.join(WEB, '../docs/maler-katalog.json')
const kat = JSON.parse(fs.readFileSync(katPath, 'utf8'))
kat.photo = kat.photo.filter((t) => !t.id.startsWith('P1-')).concat(P.map((t) => ({ id: t.id, name: t.name, cat: t.cat, format: t.format, spec: t.spec })))
kat.thumbs = kat.thumbs.filter((t) => !t.code.startsWith('B1-')).concat(T.map((t) => ({ id: t.code.toLowerCase(), code: t.code, part: 5, cat: t.cat, name: t.name, desc: t.desc, spec: t.spec })))
fs.writeFileSync(katPath, JSON.stringify(kat, null, 1))
console.log(`${P.length} Photo-maler → tools/maler/p1-originaler.html, ${T.length} Thumbnail-maler → tools/maler/b1-originaler.html, og docs/maler-katalog.json`)
