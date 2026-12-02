import { describe, expect, it } from 'vitest'
import type { PdDoc, TextLayer } from '../photo-design/engine/model'
import {
  addVersion, applyEventUpdate, CAMPAIGN_SCHEMA, copyCampaign, copyPage, eventValue, fillPage, guessBinds, MAX_AUTO, newCampaign, newPage, planEventUpdate, restoreVersion,
  type Campaign, type EventInfo,
} from './model'

const txt = (id: string, text: string, size: number): TextLayer => ({
  id, name: text, type: 'text', x: 500, y: 500, rot: 0, op: 1, blend: 'source-over', hidden: false, locked: false,
  text, font: 'Archivo', weight: 700, size, color: '#000000', align: 'center', lh: 1.1, ls: 0, upper: false, strokeC: '#000000', strokeW: 0, shadow: 0,
})
const doc = (layers: TextLayer[]): PdDoc => ({ id: 'p1', name: 'Mal', w: 1080, h: 1080, bg: '#ffffff', layers, created: 1, updated: 1 })
const EV: EventInfo = { title: 'Påskekonsert', date: 'Søndag 12. april', time: '19:00', place: 'Kirken', desc: '', contact: '' }

function campaignWith(...docs: PdDoc[]): Campaign {
  const c = newCampaign('Påske', 1000)
  c.event = { ...EV }
  c.pages = docs.map((d) => fillPage(newPage(structuredClone(d)), EV))
  return c
}

describe('Campaign Studio: arrangementsinformasjon', () => {
  it('«når» = dato og klokkeslett', () => {
    expect(eventValue(EV, 'when')).toBe('Søndag 12. april · kl. 19:00')
    expect(eventValue({ ...EV, time: 'kl. 18' }, 'when')).toBe('Søndag 12. april · kl. 18')
  })

  it('kobler største tekst til tittel og datoaktig tekst til «når», og fyller inn', () => {
    const d = doc([txt('a', 'Konsert', 120), txt('b', 'Lørdag 1. mai kl. 18:00', 40), txt('c', 'Velkommen', 30)])
    expect(guessBinds(d, EV)).toEqual({ a: 'title', b: 'when' })
    const p = fillPage(newPage(d), EV)
    const t = (id: string) => (p.stored.doc.layers.find((L) => L.id === id) as TextLayer).text
    expect(t('a')).toBe('Påskekonsert')
    expect(t('b')).toBe('Søndag 12. april · kl. 19:00')
    expect(t('c')).toBe('Velkommen')
    expect(p.applied).toEqual({ a: 'Påskekonsert', b: 'Søndag 12. april · kl. 19:00' })
  })

  it('endring: manuelt endrede tekster merkes, og bare valgte lag oppdateres', () => {
    const c = campaignWith(doc([txt('a', 'x', 100), txt('b', '1. mai kl. 18', 40)]), doc([txt('a', 'y', 90)]))
    // side 2: tittelen er endret for hånd
    const p2 = c.pages[1]!
    p2.stored.doc.layers = p2.stored.doc.layers.map((L) => (L.type === 'text' ? { ...L, text: 'Egen tittel' } : L))
    const ev2 = { ...EV, title: 'Påskekonsert 2027' }
    const plan = planEventUpdate(c, ev2)
    expect(plan.map((x) => [x.pageId === p2.id ? 2 : 1, x.key, x.edited])).toEqual([[1, 'title', false], [2, 'title', true]])
    const next = applyEventUpdate(c, ev2, new Set([`${c.pages[0]!.id}:a`]))
    expect((next.pages[0]!.stored.doc.layers[0] as TextLayer).text).toBe('Påskekonsert 2027')
    expect((next.pages[1]!.stored.doc.layers[0] as TextLayer).text).toBe('Egen tittel')
    expect(next.event.title).toBe('Påskekonsert 2027')
    // originalen er urørt
    expect((c.pages[0]!.stored.doc.layers[0] as TextLayer).text).toBe('Påskekonsert')
  })
})

describe('Campaign Studio: versjoner og kopier', () => {
  it('automatiske versjoner har tak; manuelle beholdes; gjenoppretting lagrer tilstanden før', () => {
    let c = campaignWith(doc([txt('a', 'x', 100)]))
    for (let i = 0; i < MAX_AUTO + 4; i++) c = addVersion(c, 'auto', null, 2000 + i)
    c = addVersion(c, 'manual', 'Før trykk', 3000)
    expect(c.versions.filter((v) => v.kind === 'auto')).toHaveLength(MAX_AUTO)
    expect(c.versions.filter((v) => v.kind === 'manual')).toHaveLength(1)
    const manual = c.versions.find((v) => v.kind === 'manual')!
    const changed: Campaign = { ...c, pages: [] }
    const back = restoreVersion(changed, manual.id, 4000)
    expect(back.pages).toHaveLength(1)
    expect(back.versions.some((v) => v.name === 'Før gjenoppretting' && v.pages.length === 0)).toBe(true)
    expect(back.versions.some((v) => v.id === manual.id)).toBe(true)
  })

  it('kopier får nye ID-er; lag-ID-ene og koblingene følger med', () => {
    const c = campaignWith(doc([txt('a', 'x', 100)]))
    const p = copyPage(c.pages[0]!)
    expect(p.id).not.toBe(c.pages[0]!.id)
    expect(p.stored.doc.id).not.toBe(c.pages[0]!.stored.doc.id)
    expect(p.binds).toEqual(c.pages[0]!.binds)
    const k = copyCampaign(c, 5000)
    expect(k.id).not.toBe(c.id)
    expect(k.pages[0]!.id).not.toBe(c.pages[0]!.id)
    expect(k.versions).toEqual([])
  })

  it('validering: gyldig kampanje overlever lagring; søppel avvises', () => {
    const c = campaignWith(doc([txt('a', 'x', 100)]))
    const r = CAMPAIGN_SCHEMA.validate(JSON.parse(JSON.stringify(c)))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.pages[0]!.binds).toEqual(c.pages[0]!.binds)
    expect(CAMPAIGN_SCHEMA.validate({ v: 2 }).ok).toBe(false)
    expect(CAMPAIGN_SCHEMA.validate(null).ok).toBe(false)
  })
})
