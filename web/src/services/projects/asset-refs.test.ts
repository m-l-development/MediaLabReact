import { describe, expect, it } from 'vitest'
import { assetIdsOf as pdAssets } from '../../features/photo-design/repo'
import { assetIdsOf as tsAssets } from '../../features/thumbnail-studio/repo'
import { CAMPAIGN_SCHEMA, addVersion, newCampaign, newPage, validateCampaign } from '../../features/campaign-studio/model'
import { applyExternalized, externalize } from '../../features/campaign-studio/version-chunks'
import { newDoc, type PdDoc } from '../../features/photo-design/engine/model'
import { memChunkStore } from './chunk-store'
import { collectAssetRefs } from './asset-refs'

/** S-P-08: alle steder et bilde fra Dine medier kan være referert, regnes som «i bruk». */
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`.slice(-36)
const A = (n: number) => `m:${id(n)}`

describe('collectAssetRefs', () => {
  it('finner referanser hvor som helst, men ikke i data-URL-er eller lengre tekst', () => {
    const v = { a: [{ b: { c: A(1) } }], t: `tekst ${A(2)}`, d: `data:image/png;base64,${A(3)}`, e: A(4) }
    expect([...collectAssetRefs(v)].sort()).toEqual([id(1), id(4)])
  })
})

describe('Photo: assetIdsOf', () => {
  const base = newDoc(1080, 1080, 'blank') as PdDoc
  it.each([
    ['bildelag', { layers: [{ id: 'i', type: 'image', src: A(1) }] }],
    ['bildefyll i tekst', { layers: [{ id: 't', type: 'text', text: 'x', textStyle: { effect: { type: 'imagefill', image: A(1) } } }] }],
    ['tekst med fillSrc', { layers: [{ id: 't', type: 'text', text: 'x', fillSrc: A(1) }] }],
    ['panoramakilder', { layers: [{ id: 'i', type: 'image', src: null, pano: { v: 1, srcs: [A(1)] } }] }],
    ['bildeserie', { batch: { items: [{ src: A(1) }] } }],
    ['baksiden', { back: { layers: [{ id: 'i', type: 'image', src: A(1) }] } }],
  ])('%s', (_l, extra) => {
    expect(pdAssets({ ...base, ...(extra as Partial<PdDoc>) } as PdDoc)).toEqual([id(1)])
  })
})

describe('Thumbnail: assetIdsOf', () => {
  it('bildelag, original, bakgrunn og bildefyll i tekst', () => {
    const doc = { v: 1, bg: { src: A(3), orig: A(4) }, vig: {}, layers: [{ id: 'i', type: 'image', src: A(1), orig: A(2) }, { id: 't', type: 'text', textStyle: { effect: { type: 'imagefill', image: A(5) } } }] }
    expect(tsAssets(doc as never).sort()).toEqual([1, 2, 3, 4, 5].map(id).sort())
  })
})

describe('Campaign: CAMPAIGN_SCHEMA.assetsOf', () => {
  const page = (src: string) => {
    const d = newDoc(1080, 1080, 'blank')
    return newPage({ ...d, layers: [{ id: 'i', type: 'image', src } as never] }, 'S')
  }
  it('sider, gruppemaler, versjoner i dokumentet og versjoner i versjonslageret', async () => {
    let c = newCampaign('K')
    c.pages = [page(A(1))]
    c.groups = [{ id: 'g0', name: 'G', themeId: null, tplDoc: { ...newDoc(1080, 1080, 'blank'), layers: [{ id: 'x', type: 'image', src: A(2) } as never] } }]
    c = addVersion(c, 'manual', 'V1', 1)
    c.pages = [page(A(3))]
    c = addVersion(c, 'manual', 'V2', 2)
    c.pages = [page(A(4))]
    expect(CAMPAIGN_SCHEMA.assetsOf(c).sort()).toEqual([1, 2, 3, 4].map(id).sort())
    // versjonene flyttes til lageret: bildene i dem er fortsatt «i bruk»
    const store = memChunkStore()
    const out = applyExternalized(c, await externalize(c, store))
    expect(out.versions.every((v) => v.pages.length === 0 && v.assets?.length)).toBe(true)
    expect(CAMPAIGN_SCHEMA.assetsOf(out).sort()).toEqual([1, 2, 3, 4].map(id).sort())
    const back = validateCampaign(structuredClone(out))
    expect(back.ok && CAMPAIGN_SCHEMA.assetsOf(back.value).sort()).toEqual([1, 2, 3, 4].map(id).sort())
    // versjonen slettet: bildet som bare fantes der, trengs ikke lenger
    const fewer = { ...out, versions: out.versions.filter((v) => v.name !== 'V1') }
    expect(CAMPAIGN_SCHEMA.assetsOf(fewer)).not.toContain(id(1))
  })
})
