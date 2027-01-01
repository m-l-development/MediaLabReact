#!/usr/bin/env python3
"""Fotomalene til appen: gjør om det tegnede (docs.json fra gen.mjs) til web/src/.../templates/foto.json, bildene til
web/public/maler/*.webp, og katalogutdraget til web/src/shared/suggest/photo-catalog.json.

  python3 tools/maler/foto/til-app.py <docs.json> <mappe med bilder og utklipp>      (i web/)

Bildelagene får flatens størrelse med utsnittet i cz/cx/cy, så et eget bilde passer rett inn. Miniatyrene lages av mini.mjs.
"""
import json, os, re, sys, colorsys
from PIL import Image

docs = json.load(open(sys.argv[1])); src = sys.argv[2]
WEB = os.getcwd(); OUT = WEB + '/public/maler'; os.makedirs(OUT, exist_ok=True)
FMT = {'p': 'Instagram 4:5', 's': 'Story 9:16', 'q': 'Instagram 1:1', 'w': 'Bred 16:9'}
SERIF = {'Gloock', 'Instrument Serif', 'Libre Caslon Condensed'}
made = {}

def ref(f, cut=False):
    b = re.sub(r'^\d+-', '', os.path.splitext(f)[0])
    n = b + ('-f' if cut else '')
    if n not in made:
        im = Image.open(f'{src}/{f}')
        im.thumbnail((2000, 2000), Image.LANCZOS)
        p = f'{OUT}/{n}.webp'
        if cut: im.convert('RGBA').save(p, 'WEBP', quality=78, alpha_quality=90, method=6)
        else: im.convert('RGB').save(p, 'WEBP', quality=76, method=6)
        s = im.convert('RGB').resize((1, 1), Image.BOX).getpixel((0, 0))
        made[n] = (Image.open(f'{src}/{f}').size, s)
    return 't:' + n, made[n]

hx = lambda c: '#%02x%02x%02x' % tuple(round(v * 255) for v in c)
def tint(rgb, light):
    h, l, s = colorsys.rgb_to_hls(*[v / 255 for v in rgb])
    return hx(colorsys.hls_to_rgb(h, .93 if light else .13, min(s, .4)))
def lum(c):
    f = lambda v: v / 12.92 if v <= .03928 else ((v + .055) / 1.055) ** 2.4
    r, g, b = [f(int(c[i:i + 2], 16) / 255) for i in (1, 3, 5)]
    return .2126 * r + .7152 * g + .0722 * b
R = lambda v: round(v, 2)

lib, cat = [], []
for n in sorted(docs, key=int):
    t = docs[n]; d = t['doc']; W, H = d['w'], d['h']; id = f'F-{int(n):03d}'
    ph = round(H * .56) if t['lay'] == 'delt' else H
    layers = []; avg = (128, 128, 128); base = None; box = [L for L in d['layers'] if L['type'] == 'text']
    title = next(L for L in box if L['text'].replace('\n', ' ').split() == t['title'].replace('\n', ' ').split())
    light = lum(title['color']) < .18 if t['lay'] != 'delt' else False
    for i, L in enumerate(d['layers']):
        L = {k: v for k, v in L.items()}
        L['id'] = f'{"itsp"["image text shape".split().index(L["type"])]}{i + 1}'
        if L['type'] == 'image':
            cut = L['src'].endswith('.png')
            r, ((iw, ih), av) = ref(L['src'], cut)
            s = L['w'] / iw; cx = (L['w'] / 2 - L['x']) / s; cy = (L['h'] / 2 - L['y']) / s
            vw, vh = W / s, ph / s; mx, my = (iw - vw) / 2, (ih - vh) / 2
            L.update(src=r, x=W / 2, y=ph / 2, w=W, h=ph, cz=round(max(1, s / max(W / iw, ph / ih)), 4),
                     cx=round((cx - mx) / mx, 4) if mx > .5 else 0, cy=round((cy - my) / my, 4) if my > .5 else 0)
            assert abs(L['cx']) <= 1.01 and abs(L['cy']) <= 1.01, (n, L['cx'], L['cy'])
            if cut: L.update(name='Motiv foran teksten', cutOf=base['id'], cutSrc=base['src'], locked=True)
            else: base = L; avg = av
        elif L['type'] == 'text':
            L.update(x=R(L['x']), y=R(L['y']), ls=R(L['ls']))
            if t['lay'] != 'delt': L['autoC'] = L['color']
        else:
            if L['name'] == 'Toning':
                L['tone'] = 'full' if L['h'] >= H - 1 and not L.get('paint') else 'top' if L['y'] - L['h'] / 2 < 1 else 'low'
            elif L['name'] == 'Linje': L['autoC'] = L['fill']
            elif t['lay'] == 'delt': L['name'] = 'Flate'
        layers.append(L)
    bg = d['bg'] if t['lay'] == 'delt' else tint(avg, light)
    kat = t['cat']; txt = ' '.join([t['title'], *t['rest']]).replace('\n', ' ').replace(';', ' ')
    if kat.startswith('Kirkeårets merkedager'): kat = 'Arrangement og plakater' if re.search(r'leir', txt, re.I) else 'Kirkeårets merkedager'
    fm = FMT[t['fmt']]; name = re.sub(r'\s+', ' ', t['title'].replace('\n', ' '))
    lib.append({'id': id, 'name': name, 'cat': kat, 'format': f'{fm} · {W}×{H}',
                'doc': {'id': id, 'name': name, 'w': W, 'h': H, 'bg': bg, 'layers': layers, 'created': 0, 'updated': 0}})
    low = txt.lower(); ex = []
    if kat == 'Advent og jul' and not re.search(r'advent|jul|nyttår|konger', low): ex.append('jul')
    if kat == 'Faste og påske' and not re.search(r'påske|faste|askeonsdag', low): ex.append('påske')
    if kat == 'Bibelvers, sitat og typografi': ex.append('bibelvers')
    if t['lay'] == 'prog': ex.append('program')
    e = {'id': id, 'name': name, 'cat': kat, 'format': f'{fm} · {W}×{H}', 'stil': ('Elegant' if title['font'] in SERIF else 'Moderne') + (' / lys' if light else ' / mørk'),
         'ref': 'Foto over hele flaten' + (', tittelen bak motivet' if any(L.get('cutOf') for L in layers) else ''), 'bruk': re.sub(r'\s+', ' ', ', '.join([txt, *ex])),
         'fonter': ' · '.join(dict.fromkeys(L['font'] for L in box)), 'farger': f"Bakgrunn {bg} · Tekst {title['color']} · Støttefarge {hx([v / 255 for v in avg])}"}
    if kat in ('Advent og jul', 'Faste og påske', 'Kirkeårets merkedager', 'Kirkelige handlinger'):
        e['innhold'] = 'Bibelvers, sitat og typografi' if t['lay'] == 'vers' else 'Program, ukeplan og kalender' if t['lay'] == 'prog' else 'Arrangement og plakater'
    cat.append(e)
dump = lambda p, a: open(p, 'w').write('[' + ',\n'.join(json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in a) + ']\n')
dump(WEB + '/src/features/photo-design/engine/templates/foto.json', lib)
dump(WEB + '/src/shared/suggest/photo-catalog.json', cat)
print(len(lib), 'maler,', len(made), 'bilder')
