import fs from 'node:fs'
import { pipeline, SamModel, AutoProcessor, RawImage, Tensor } from '@huggingface/transformers'
import sharp from 'sharp'
const M = process.env.M, [kind, id, dtype] = M.split('|')
const dir = 'coco128/images/train2017/'
const SET = '000036 000110 000165 000241 000294 000326 000328 000389 000395 000436 000446 000459 000474 000510 000529 000536'.split(' ')
const info = await (await fetch(`https://huggingface.co/api/models/${id}?blobs=true`)).json()
console.log('REPO', id, info.cardData?.license, JSON.stringify((info.siblings || []).filter((s) => s.rfilename.endsWith('.onnx')).map((s) => [s.rfilename, Math.round(s.size / 1e5) / 10])))
const name = (kind + '_' + id.split('/')[1] + '_' + dtype).replace(/[^\w-]/g, '')
const emit = async (q, a, w, h, W, H) => console.log('MASKE', name, q, (await sharp(Buffer.from(a), { raw: { width: w, height: h, channels: 1 } }).resize(W, H, { fit: 'fill' }).toColourspace('b-w').png().toBuffer()).toString('base64'))
const T = []
const t0 = Date.now()
let seg, sam, proc, det
if (kind === 'bg') seg = await pipeline('background-removal', id, { dtype })
if (kind === 'pan') seg = await pipeline('image-segmentation', id, { dtype })
if (kind === 'box') {
  det = await pipeline('object-detection', id, { dtype })
  sam = await SamModel.from_pretrained('Xenova/slimsam-77-uniform', { dtype: 'fp32' }); proc = await AutoProcessor.from_pretrained('Xenova/slimsam-77-uniform')
  console.log('INN', sam.sessions.prompt_encoder_mask_decoder.inputNames.join())
}
console.log('LASTET', name, Date.now() - t0)
for (const q of SET) {
  const im = (await RawImage.read(dir + '000000' + q + '.jpg')).rgb(), W = im.width, H = im.height
  const t = Date.now()
  if (kind === 'bg') {
    const r = await seg(im), o = Array.isArray(r) ? r[0] : r
    T.push(Date.now() - t)
    const a = new Uint8Array(W * H); for (let i = 0; i < a.length; i++) a[i] = o.data[i * 4 + 3]
    await emit(q, a, W, H, W, H)
  } else if (kind === 'pan') {
    const r = await seg(im, { threshold: 0.6 })
    T.push(Date.now() - t)
    console.log('DELER', q, r.map((s) => s.label + ':' + s.score?.toFixed(2)).join(' '))
    const a = new Uint8Array(W * H)
    for (const s of r) if (s.label === 'person') for (let i = 0; i < a.length; i++) if (s.mask.data[i]) a[i] = 255
    await emit(q, a, W, H, W, H)
  } else {
    const r = (await det(im, { threshold: 0.5 })).filter((b) => b.label === 'person')
    const inp = await proc(im), emb = await sam.get_image_embeddings(inp)
    const [rh, rw] = inp.reshaped_input_sizes[0]
    const a = new Uint8Array(W * H)
    for (const { box: b, score } of r) {
      const w = b.xmax - b.xmin, h = b.ymax - b.ymin, cx = (b.xmin + b.xmax) / 2
      // brystet, hodet og magen: punkter som nesten alltid ligger på personen
      const pts = [[cx, b.ymin + h * 0.15], [cx, b.ymin + h * 0.4], [cx, b.ymin + h * 0.65]]
      const o = await sam({ ...emb, input_points: new Tensor('float32', Float32Array.from(pts.flatMap(([x, y]) => [x / W * rw, y / H * rh])), [1, 1, 3, 2]), input_labels: new Tensor('int64', BigInt64Array.from([1n, 1n, 1n]), [1, 1, 3]) })
      const ms = await proc.post_process_masks(o.pred_masks, inp.original_sizes, inp.reshaped_input_sizes), k = ms[0][0]
      let best = -1, bi = 0
      for (let c = 0; c < 3; c++) {
        // den masken som passer best med rammen
        let inn = 0, ut = 0, x0 = W, x1 = 0, y0 = H, y1 = 0
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (k.data[c * W * H + y * W + x]) { if (x >= b.xmin && x <= b.xmax && y >= b.ymin && y <= b.ymax) { inn++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) } else ut++ }
        const s = inn ? ((x1 - x0) * (y1 - y0)) / (w * h) - 2 * ut / (inn + ut) : -9
        if (s > best) { best = s; bi = c }
      }
      for (let y = Math.max(0, b.ymin | 0); y < Math.min(H, b.ymax); y++) for (let x = Math.max(0, b.xmin | 0); x < Math.min(W, b.xmax); x++) if (k.data[bi * W * H + y * W + x]) a[y * W + x] = 255
    }
    T.push(Date.now() - t)
    console.log('DELER', q, r.length)
    await emit(q, a, W, H, W, H)
  }
}
T.sort((a, b) => a - b)
console.log('TID', name, T[T.length >> 1])
