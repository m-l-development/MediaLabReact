import { expect, it } from 'vitest'
import { freeSpot, loopClip, setLoopClip } from './clip'

it('et innlimt element skjuler ikke originalen, og beholder plassen på en annen slide', () => {
  const el = { text: 'A', x: 0.5, y: 0.3 }
  expect(freeSpot(el, [])).toEqual(el)
  const n = freeSpot(el, [el])
  expect(n.x).toBeCloseTo(0.53)
  expect(freeSpot(el, [el, n]).x).toBeCloseTo(0.56)
  expect(freeSpot({ x: 0.97, y: 0.97 }, [{ x: 0.97, y: 0.97 }])).toEqual({ x: 0.97, y: 0.97 })
})
it('en annen bruker ser ikke utklippet', () => {
  setLoopClip({ kind: 'ftext', el: { text: 'A' }, owner: 'a', stamp: 's' })
  expect(loopClip('b')).toBeNull()
  expect(loopClip('a')?.kind).toBe('ftext')
  setLoopClip(null)
})
