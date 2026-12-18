import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectStructure, findBreaks, findSwings } from '../src/structure.ts'
import type { Candle } from '../src/types.ts'

const H = 3_600_000
const k = (i: number, o: number, h: number, l: number, c: number): Candle => ({ t: i * H, o, h, l, c, v: 1 })
/** Each candle opens at the previous close and wicks 0.1 past its body. */
const fromCloses = (closes: number[]): Candle[] =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    return k(i, o, Math.max(o, c) + 0.1, Math.min(o, c) - 0.1, c)
  })

const zigzag = fromCloses([10, 12, 11, 13, 12, 14, 13, 11, 12, 10, 11, 9, 10, 12, 11, 13, 15])

test('swings are confirmed only after the pivot bars', () => {
  const sw = findSwings(zigzag, 1)
  assert.deepEqual(sw.map(s => [s.kind, s.index, s.price]), [
    ['high', 1, 12.1], ['high', 3, 13.1], ['high', 5, 14.1], ['low', 7, 10.9], ['low', 9, 9.9], ['low', 11, 8.9], ['high', 13, 12.1],
  ])
  assert.ok(sw.every(s => s.confirmedAt === s.index + 1))
})

test('breaks: continuation is BOS, a break against the trend is CHoCH', () => {
  const { breaks, trend } = findBreaks(zigzag, findSwings(zigzag, 1))
  assert.deepEqual(breaks.map(b => [b.kind, b.dir, b.index]), [
    ['bos', 'up', 3], ['bos', 'up', 5], ['choch', 'down', 9], ['bos', 'down', 11], ['choch', 'up', 15],
  ])
  assert.equal(trend, 'up')
})

test('a level broken, retested and held becomes support', () => {
  const c = [
    k(0, 10, 10.5, 9.5, 10), k(1, 10, 12, 9.8, 11.5), k(2, 11.5, 11.6, 10.5, 11), k(3, 11, 12.05, 10.8, 11.8),
    k(4, 11.8, 11.9, 10.6, 10.8), k(5, 10.8, 11, 10, 10.5), k(6, 10.5, 11.5, 10.4, 11.4), k(7, 11.4, 13, 11.3, 12.9),
    k(8, 12.9, 13.6, 12.7, 13.5), k(9, 13.5, 13.6, 12.1, 12.8), k(10, 12.8, 13.4, 12.7, 13.3),
  ]
  const s = detectStructure(c, { pivot: 1 })
  const rbs = s.flips.find(f => f.kind === 'rbs')
  assert.ok(rbs, 'expected an RBS flip')
  assert.equal(rbs.index, 9)
  assert.equal(rbs.brokeAt, 7)
  assert.ok(Math.abs(rbs.price - 12.05) < 1e-9)
  const lv = s.levels.find(l => l.id === rbs.levelId)!
  assert.equal(lv.touches, 3)
  assert.equal(lv.role, 'support')
})

test('fair value gaps and when they fill', () => {
  const c = fromCloses([10, 10.5, 13, 13.5, 12.4, 12, 10.4])
  const gap = detectStructure(c, { pivot: 1 }).gaps.find(g => g.index === 3)!
  assert.equal(gap.dir, 'up')
  assert.ok(Math.abs(gap.bottom - 10.6) < 1e-9 && Math.abs(gap.top - 12.9) < 1e-9)
  assert.equal(gap.filledAt, 6)
})

test('nothing computed on a prefix changes when later candles arrive', () => {
  let x = 100
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const closes = Array.from({ length: 400 }, () => (x *= 1 + (rnd() - 0.5) * 0.02))
  const full = fromCloses(closes)
  const all = detectStructure(full)
  for (const i of [60, 150, 299]) {
    const part = detectStructure(full.slice(0, i + 1))
    assert.deepEqual(part.breaks, all.breaks.filter(b => b.index <= i))
    const strip = (g: { filledAt?: number }) => ({ ...g, filledAt: g.filledAt !== undefined && g.filledAt <= i ? g.filledAt : undefined })
    assert.deepEqual(part.gaps.map(strip), all.gaps.filter(g => g.index <= i).map(strip))
  }
})

test('too few candles gives an empty structure', () => {
  assert.deepEqual(detectStructure(zigzag.slice(0, 4)).breaks, [])
})
