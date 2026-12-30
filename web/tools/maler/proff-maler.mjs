// Nye tegninger av Photo-malene (samme numre som før, nytt utseende): én tydelig idé per mal, stor typografi, få farger,
// ingen glød, clip-art eller ørsmå tekster. Malene ser ferdige ut også uten bilde.
//
//   node tools/maler/proff-maler.mjs   (i web/)  → tools/maler/proff-originaler.html
//   så: ML_BASE=http://127.0.0.1:5195 node tools/maler/convert-photos.mjs --src=proff --merge
//
// NB: ingen tekstlinje begynner med «tall + punktum + mellomrom» (tekstlisten nummererer slike linjer på nytt).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const P = []
const add = (id, [w, h], c, html) => P.push({ id, w, h, c, html })
const div = (style, txt = '') => `<div class="a" style="${style}">${txt}</div>`
/** Tekst: venstre kant x (eller høyre kant med r), topp y. */
const T = (x, y, font, color, txt, extra = '') => div(`left:${x}px;top:${y}px;white-space:nowrap;font:${font};color:${color};${extra}`, txt)
const R = (r, y, font, color, txt, extra = '') => div(`right:${r}px;top:${y}px;white-space:nowrap;text-align:right;font:${font};color:${color};${extra}`, txt)
const box = (x, y, w, h, bg, extra = '') => div(`left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${bg};${extra}`)
const disc = (cx, cy, r, bg) => box(cx - r, cy - r, 2 * r, 2 * r, bg, 'border-radius:50%')
const svg = (w, h, paths) => `<svg class="a" style="left:0;top:0;width:${w}px;height:${h}px" viewBox="0 0 ${w} ${h}">${paths.map(([d, f]) => `<path d="${d}" fill="${f}"/>`).join('')}</svg>`

// Påske: steinen er rullet til side
add('P1-01', [1080, 1350], { bg: '#c9daf0', tx: '#12372a', ac: '#ffffff' }, [
  disc(372, 830, 340, '#ffffff'),
  disc(800, 830, 340, '#12372a'),
  T(64, 48, "400 218px/.88 'Instrument Serif',serif", '#12372a', 'Han er<br>oppstanden', 'letter-spacing:-.025em'),
  T(64, 1210, "600 36px/1.35 'Schibsted Grotesk',sans-serif", '#12372a', 'Første påskedag kl. 11.00<br>Høytidsgudstjeneste og påskefrokost'),
])

// Nyttår: årstallet er hele plakaten
add('P2-09', [1080, 1080], { bg: '#1f3fe0', tx: '#ffffff', ac: '#ffb8d2' }, [
  T(36, -40, "900 560px/1 'Unbounded',sans-serif", '#ffb8d2', '20', 'letter-spacing:-.05em'),
  T(36, 404, "900 560px/1 'Unbounded',sans-serif", '#ffffff', '27', 'letter-spacing:-.05em'),
  T(56, 984, "700 38px/1 'Archivo',sans-serif", '#ffffff', 'Godt nytt år'),
  R(56, 984, "500 38px/1 'Archivo',sans-serif", '#ffffff', 'Nyttårsgudstjeneste fredag kl. 12.00'),
])

// Pinse: tunger av ild som rene former
{
  const tongue = (x, top, w, by = 1350) => `M${x} ${by}L${x} ${top + w * 1.15}Q${x} ${top + w * 0.35} ${x + w} ${top}L${x + w} ${by}Z`
  const cols = ['#ff9d2e', '#f7c6d9', '#ff5a36', '#ffd23f', '#ff9d2e', '#f7c6d9']
  const tops = [820, 640, 900, 560, 740, 470]
  add('P1-12', [1080, 1350], { bg: '#b3122a', tx: '#ffffff', ac: '#ffd23f' }, [
    svg(1080, 1350, tops.map((t, i) => [tongue(i * 180, t, 180), cols[i]])),
    T(56, 20, "800 330px/1 'Bricolage Grotesque',sans-serif", '#ffffff', 'Pinse', 'letter-spacing:-.05em'),
    T(66, 368, "600 40px/1.3 'Bricolage Grotesque',sans-serif", '#ffffff', 'Første pinsedag kl. 11.00<br>Festgudstjeneste'),
  ])
}

// Kirkekaffe: koppen sett ovenfra
add('P1-16', [1080, 1080], { bg: '#f4c430', tx: '#3a1d12', ac: '#ffffff' }, [
  disc(700, 720, 420, '#ffffff'),
  box(330, 670, 260, 100, '#e2492f', 'border-radius:50px'),
  disc(700, 720, 270, '#e2492f'),
  disc(700, 720, 222, '#3a1d12'),
  T(56, 34, "700 214px/1 'Familjen Grotesk',sans-serif", '#3a1d12', 'Kirkekaffe', 'letter-spacing:-.055em'),
  T(64, 916, "700 38px/1.3 'Familjen Grotesk',sans-serif", '#3a1d12', 'Hver søndag<br>kl. 12.15'),
])

// Lovsangskveld: ordet vokser i styrke
add('P2-38', [1080, 1080], { bg: '#bda6ff', tx: '#120a24', ac: '#120a24' }, [
  T(52, 40, "400 300px/1 'Anton',sans-serif", '#120a24', 'LOV', 'transform:scaleY(.62);transform-origin:0 0'),
  T(52, 214, "400 300px/1 'Anton',sans-serif", '#120a24', 'SANGS', 'transform:scaleY(1);transform-origin:0 0'),
  T(52, 480, "400 300px/1 'Anton',sans-serif", '#120a24', 'KVELD', 'transform:scaleY(1.95);transform-origin:0 0'),
  R(56, 66, "700 38px/1.3 'Archivo',sans-serif", '#120a24', 'Fredag 22. januar<br>kl. 19.30'),
  div('right:52px;top:1024px;transform-origin:100% 0;transform:rotate(90deg);white-space:nowrap;font:700 38px/1 \'Archivo\',sans-serif;color:#120a24', 'Fri inngang, alle er velkommen'),
])

// Sommerleir: ett stort telt
add('P2-39', [1080, 1920], { bg: '#0e4a37', tx: '#ffffff', ac: '#ff6f3c' }, [
  disc(850, 640, 150, '#ffd873'),
  svg(1080, 1920, [
    ['M-260 1500L540 640L540 1500Z', '#ff6f3c'],
    ['M540 640L1340 1500L540 1500Z', '#d94f1f'],
    ['M540 640L700 1500L380 1500Z', '#0a2f24'],
  ]),
  box(0, 1500, 1080, 420, '#ffffff'),
  T(60, 150, "800 244px/.88 'Gabarito',sans-serif", '#ffffff', 'Sommer-<br>leir', 'letter-spacing:-.045em'),
  T(64, 1560, "800 54px/1.2 'Gabarito',sans-serif", '#0e4a37', 'Uke 27<br>Fjellheim leirsted'),
  T(64, 1722, "500 46px/1.3 'Gabarito',sans-serif", '#0e4a37', 'For barn 9–12 år'),
  R(64, 1560, "800 54px/1.2 'Gabarito',sans-serif", '#d94f1f', 'Meld deg på<br>innen 1. mai'),
])

// Etter mørket: refleksbånd over natten
add('015', [1080, 1350], { bg: '#0f1720', tx: '#ffffff', ac: '#dcf527' }, [
  box(-300, 560, 1700, 230, '#dcf527', 'transform:rotate(-24deg)'),
  box(-300, 635, 1700, 80, '#d3d8dd', 'transform:rotate(-24deg)'),
  T(56, 44, "800 196px/.9 'Schibsted Grotesk',sans-serif", '#ffffff', 'Etter<br>mørket', 'letter-spacing:-.05em'),
  R(60, 1010, "800 60px/1.15 'Schibsted Grotesk',sans-serif", '#ffffff', 'Torsdager kl. 19.30<br>Byparken'),
  R(60, 1168, "500 38px/1.35 'Schibsted Grotesk',sans-serif", '#ffffff', 'Gåtur med samtale, 5 km.<br>Refleksvest får du av oss.'),
])

// Månedens arrangementer: liste med store datoer
{
  const rows = [['02', 'Lovsang', 'fredag 19.30'], ['07', 'Felles frokost', 'lørdag 10.00'], ['08', 'Gudstjeneste', 'søndag 11.00'], ['15', 'Konsert med koret', 'søndag 18.00'], ['29', 'Familiegudstjeneste', 'søndag 11.00']]
  add('022', [1080, 1350], { bg: '#ffffff', tx: '#111111', ac: '#e4002b' }, [
    T(50, 10, "700 330px/1 'Inter Tight',sans-serif", '#e4002b', 'Mars', 'letter-spacing:-.065em'),
    ...rows.flatMap(([d, n, t], i) => [
      box(60, 392 + i * 168, 960, 6, '#111111'),
      T(54, 412 + i * 168, "700 132px/1 'Inter Tight',sans-serif", '#111111', d, 'letter-spacing:-.05em'),
      T(290, 424 + i * 168, "700 58px/1 'Inter Tight',sans-serif", '#111111', n, 'letter-spacing:-.02em'),
      T(292, 494 + i * 168, "500 38px/1 'Inter Tight',sans-serif", '#111111', t),
    ]),
    box(60, 1232, 960, 6, '#111111'),
    T(60, 1264, "600 34px/1 'Inter Tight',sans-serif", '#111111', 'Nordre kirke'),
    R(60, 1264, "600 34px/1 'Inter Tight',sans-serif", '#111111', 'menigheten.no'),
  ])
}

// Langfredag: korset er større enn arket
add('P2-17', [2480, 3508], { bg: '#5d1019', tx: '#f1d9d3', ac: '#14080a' }, [
  box(1390, 0, 520, 3508, '#14080a'),
  box(0, 820, 2480, 520, '#14080a'),
  T(140, 2480, "400 470px/1 'EB Garamond',serif", '#f1d9d3', 'Langfredag', 'letter-spacing:-.03em'),
  T(165, 3060, "400 104px/1.3 'EB Garamond',serif", '#f1d9d3', 'Pasjonsgudstjeneste<br>26. mars kl. 11.00'),
])

// Første søndag i advent: fire lys, ett er tent
{
  const X = [592, 706, 820, 934]
  add('P2-01', [1080, 1080], { bg: '#3a1a5e', tx: '#ffffff', ac: '#ffc53d' }, [
    ...X.map((x, i) => box(x, i ? 380 : 470, 90, i ? 700 : 610, i ? '#7f56b8' : '#e9dbff')),
    svg(1080, 1080, [['M637 210C690 300 706 340 706 376A69 69 0 0 1 568 376C568 340 584 300 637 210Z', '#ffc53d']]),
    T(56, 48, "400 116px/.98 'Young Serif',serif", '#ffffff', 'Første<br>søndag<br>i advent', 'letter-spacing:-.03em'),
    T(62, 918, "600 38px/1.35 'Schibsted Grotesk',sans-serif", '#ffffff', '29. november kl. 11.00<br>Nordre kirke'),
  ])
}

// Velkommen: kirkeskjerm som leses fra bakerste benk
add('P1-06', [1920, 1080], { bg: '#5a1029', tx: '#ffc9d0', ac: '#ffc9d0' }, [
  T(62, 60, "400 468px/1 'Instrument Serif',serif", '#ffc9d0', 'Velkommen', 'letter-spacing:-.045em'),
  box(80, 700, 1760, 4, '#ffc9d0'),
  ...[['Tekst', 'Johannes 15,1–8'], ['Etterpå', 'Kirkekaffe i salen'], ['Wifi', 'Kirken-Gjest']].flatMap(([a, b], i) => [
    T(80 + i * 620, 744, "500 46px/1 'Schibsted Grotesk',sans-serif", '#ffc9d0', a),
    T(80 + i * 620, 812, "700 64px/1.1 'Schibsted Grotesk',sans-serif", '#ffffff', b, 'letter-spacing:-.02em'),
  ]),
])

// Dugnad: haken på lista
add('P1-03', [1748, 2480], { bg: '#ffc4d6', tx: '#0b5a37', ac: '#0b5a37' }, [
  svg(1748, 2480, [['M104 1230L330 1004L680 1354L1420 614L1646 840L680 1806Z', '#0b5a37']]),
  T(84, 50, "800 440px/1 'Rethink Sans',sans-serif", '#0b5a37', 'Dugnad', 'letter-spacing:-.055em'),
  T(104, 1910, "800 92px/1.2 'Rethink Sans',sans-serif", '#0b5a37', 'Lørdag 24. april<br>kl. 10–14', 'letter-spacing:-.02em'),
  T(104, 2170, "600 62px/1.3 'Rethink Sans',sans-serif", '#0b5a37', 'Kirkebakken'),
  T(960, 1910, "600 62px/1.42 'Rethink Sans',sans-serif", '#0b5a37', 'Raking og hagearbeid<br>Vindusvask og rydding<br>Maling av gjerdet<br>Vafler til alle'),
])

const orig = fs.readFileSync(path.join(HERE, 'photo-originaler.html'), 'utf8')
const head = orig.slice(0, orig.indexOf('<body>') + 6).replace(/<!--[^]*?-->/, '<!-- Generert av web/tools/maler/proff-maler.mjs (ikke rediger for hånd). -->')
const body = P.map((t) => `<section class="tpl" data-id="${t.id}">\n<div class="t" style="width:${t.w}px;height:${t.h}px;--bg:${t.c.bg};--tx:${t.c.tx};--ac:${t.c.ac};--phs:${Math.round(Math.max(t.w, t.h) / 50)}px;">\n${t.html.join('\n')}\n</div>\n</section>`).join('\n')
fs.writeFileSync(path.join(HERE, 'proff-originaler.html'), `${head}\n${body}\n</body></html>\n`)
console.log(`${P.length} maler → tools/maler/proff-originaler.html`)
