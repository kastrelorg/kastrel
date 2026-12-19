import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adx, bollinger, ema, ichimoku, macd, pivots, relVolume, rsi, sma, stochastic, supertrend, vwap } from '../src/indicators.ts'
import { fibPrice, givenBack, lastLeg } from '../src/fib.ts'
import { findSweeps, rangePosition } from '../src/liquidity.ts'
import { killzone, newYorkClock } from '../src/sessions.ts'
import { computeSeries, checkFilters, FILTERS } from '../src/filters.ts'
import { findSwings } from '../src/structure.ts'
import type { Candle } from '../src/types.ts'

const H = 3_600_000
const bar = (i: number, c: number, spread = 1, v = 100): Candle => ({ t: i * H, o: c, h: c + spread, l: c - spread, c, v })
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('sma and ema: warm-up is NaN, ema is seeded with the sma', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5])
  const e = ema([1, 2, 3, 4, 5], 3)
  assert.ok(Number.isNaN(e[1]))
  assert.equal(e[2], 2)
  assert.equal(e[3], 3) // 4 * 0.5 + 2 * 0.5
  assert.equal(e[4], 4)
  assert.ok(ema([5, 5, 5, 5, 5, 5], 3).slice(2).every(x => x === 5))
})

test('rsi: 100 on a straight rise, 0 on a straight fall, 50 on an even zigzag', () => {
  const up = Array.from({ length: 30 }, (_, i) => bar(i, 100 + i))
  const down = Array.from({ length: 30 }, (_, i) => bar(i, 100 - i))
  const zig = Array.from({ length: 30 }, (_, i) => bar(i, 100 + (i % 2)))
  assert.ok(Number.isNaN(rsi(up)[13]))
  assert.equal(rsi(up)[14], 100)
  assert.equal(rsi(down).at(-1), 0)
  close(rsi(zig, 2)[2], 50)
})

test('macd turns positive in a rise; bollinger bands collapse on a flat close', () => {
  const up = Array.from({ length: 80 }, (_, i) => bar(i, 100 + i * 0.5))
  assert.ok(macd(up).macd.at(-1)! > 0)
  const flat = Array.from({ length: 30 }, (_, i) => bar(i, 50))
  const b = bollinger(flat)
  assert.equal(b.upper.at(-1), 50)
  assert.equal(b.lower.at(-1), 50)
})

test('adx is high in a clean trend, low in chop, and +DI leads in a rise', () => {
  const trend = Array.from({ length: 80 }, (_, i) => bar(i, 100 + i * 2))
  const chop = Array.from({ length: 80 }, (_, i) => bar(i, 100 + (i % 2 ? 1 : -1)))
  const t = adx(trend)
  assert.ok(Number.isNaN(t.adx[26]))
  assert.ok(!Number.isNaN(t.adx[27]))
  assert.ok(t.adx.at(-1)! > 50, `${t.adx.at(-1)}`)
  assert.ok(t.plusDi.at(-1)! > t.minusDi.at(-1)!)
  assert.ok(adx(chop).adx.at(-1)! < 20, `${adx(chop).adx.at(-1)}`)
})

test('vwap restarts at UTC midnight; relative volume compares with the bars before', () => {
  const day = [bar(22, 10, 0, 1), bar(23, 20, 0, 3), bar(24, 30, 0, 1)]
  const w = vwap(day)
  assert.equal(w[1], (10 + 60) / 4)
  assert.equal(w[2], 30)
  const vols = [...Array.from({ length: 20 }, (_, i) => bar(i, 1, 1, 100)), bar(20, 1, 1, 250)]
  assert.equal(relVolume(vols).at(-1), 2.5)
  assert.ok(Number.isNaN(relVolume(vols)[19]))
})

test('stochastic: warm-up is NaN, the top of the range is 100 and a flat market is 50', () => {
  const up = Array.from({ length: 40 }, (_, i) => bar(i, 100 + i, 0))
  const { k, d } = stochastic(up)
  assert.equal(k.length, 40)
  assert.equal(d.length, 40)
  assert.deepEqual([Number.isNaN(k[14]), k[15]], [true, 100])
  assert.deepEqual([Number.isNaN(d[16]), d[17]], [true, 100])
  assert.equal(stochastic(up.map((c, i) => bar(i, 50, 0))).k.at(-1), 50)
  assert.equal(stochastic(up.slice(0, 5)).d.length, 5)
})

test('supertrend trails under a rise, flips over price after a fall, and never loosens', () => {
  const rise = Array.from({ length: 40 }, (_, i) => bar(i, 100 + i * 2))
  const fall = Array.from({ length: 40 }, (_, i) => bar(40 + i, 178 - i * 3))
  const s = supertrend([...rise, ...fall])
  assert.equal(s.dir[39], 1)
  assert.ok(s.line[39] < 178)
  for (let i = 11; i < 40; i++) assert.ok(s.line[i] >= s.line[i - 1])
  assert.equal(s.dir.at(-1), -1)
  assert.ok(s.line.at(-1)! > fall.at(-1)!.c)
})

test('ichimoku lines are the middle of their own window', () => {
  const up = Array.from({ length: 60 }, (_, i) => bar(i, i, 0))
  const c = ichimoku(up)
  assert.equal(c.conversion[59], (59 + 51) / 2)
  assert.equal(c.base[59], (59 + 34) / 2)
  assert.equal(c.spanB[59], (59 + 8) / 2)
  assert.ok(Number.isNaN(c.spanB[50]) && !Number.isNaN(c.spanB[51]))
})

test('pivots come from the whole day before, and stay unknown when that day is cut off', () => {
  // three days of hours: the second has high 30, low 10, and closes at 20
  const day2 = (i: number) => ({ t: i * H, o: 20, h: i === 30 ? 30 : 21, l: i === 35 ? 10 : 19, c: 20, v: 1 })
  const all = [...Array.from({ length: 24 }, (_, i) => bar(i, 20)), ...Array.from({ length: 24 }, (_, i) => day2(24 + i)), ...Array.from({ length: 5 }, (_, i) => bar(48 + i, 22))]
  const p = pivots(all, H)
  assert.ok(Number.isNaN(p.p[23]))
  assert.deepEqual([p.p.at(-1), p.r1.at(-1), p.s1.at(-1), p.r2.at(-1), p.s2.at(-1), p.high.at(-1), p.low.at(-1)], [20, 30, 10, 40, 0, 30, 10])
  const cut = pivots(all.slice(26), H)
  assert.ok(Number.isNaN(cut.p.at(-1)))
  // day candles use the week from Monday: 1970-01-05 was one
  const days = Array.from({ length: 15 }, (_, i) => ({ ...bar(0, 10 + i, 1), t: (4 + i) * 24 * H }))
  const w = pivots(days, 24 * H)
  assert.deepEqual([Number.isNaN(w.p[6]), w.high[7], w.low[7], w.high[13], w.high[14]], [true, 17, 9, 17, 24])
})

test('the last leg runs between the extremes in the order they came, and ignores noise', () => {
  const up = [...Array.from({ length: 30 }, (_, i) => bar(i, 100 + i, 0.5)), ...Array.from({ length: 10 }, (_, i) => bar(30 + i, 128 - i, 0.5))]
  const leg = lastLeg(up)!
  assert.equal(leg.dir, 'up')
  assert.deepEqual([leg.from.price, leg.to.price, leg.from.index, leg.to.index], [99.5, 129.5, 0, 29])
  assert.equal(fibPrice(leg, 0.5), 114.5)
  close(givenBack(leg, 114.5), 0.5)
  const down = lastLeg(up.map(c => ({ ...c, o: -c.o, h: -c.l, l: -c.h, c: -c.c })).map(c => ({ ...c, o: c.o + 300, h: c.h + 300, l: c.l + 300, c: c.c + 300 })))!
  assert.equal(down.dir, 'down')
  close(givenBack(down, down.from.price), 1)
  assert.equal(lastLeg(Array.from({ length: 40 }, (_, i) => bar(i, 100 + (i % 2) * 0.1))), null)
})

test('killzones follow New York daylight saving', () => {
  // 12:30 UTC is 07:30 in January (UTC-5) and 08:30 in July (UTC-4): New York AM either way
  assert.equal(killzone(Date.UTC(2026, 0, 15, 12, 30)), 'ny_am')
  assert.equal(killzone(Date.UTC(2026, 6, 15, 12, 30)), 'ny_am')
  // 11:30 UTC is 06:30 in winter, before the window, but 07:30 in summer, inside it
  assert.equal(killzone(Date.UTC(2026, 0, 15, 11, 30)), null)
  assert.equal(killzone(Date.UTC(2026, 6, 15, 11, 30)), 'ny_am')
  assert.equal(killzone(Date.UTC(2026, 0, 15, 7, 0)), 'london')
  assert.equal(killzone(Date.UTC(2026, 0, 15, 17, 0)), 'ny_lunch')
  assert.equal(newYorkClock(Date.UTC(2026, 2, 8, 7, 0)).minute, 3 * 60) // the spring-forward hour
})

test('a wick under a swing low that closes back above is a sweep; a close below is a break', () => {
  const prices = [10, 9, 8, 7, 8, 9, 10, 11, 10]
  const base = prices.map((c, i) => bar(i, c, 0.2))
  const a = base.map(() => 1)
  // swing low at index 3 (6.8), confirmed at 6. Index 8 wicks to 6.5 and closes at 7.5: a sweep
  const swept = [...base, { ...bar(9, 7.5, 0.2), l: 6.5 }]
  const s = findSweeps(swept, findSwings(swept, 3), a.concat(1))
  assert.equal(s.length, 1)
  assert.equal(s[0].side, 'sell_side')
  assert.equal(s[0].reclaimedAt, 9)
  close(s[0].extreme, 6.5)
  // same wick, but closes stay under 6.8 for the next three bars: a break
  const broke = [...base, { ...bar(9, 6.5, 0.2), l: 6.3 }, bar(10, 6.4, 0.2), bar(11, 6.2, 0.2)]
  assert.equal(findSweeps(broke, findSwings(broke, 3), broke.map(() => 1)).length, 0)
})

test('range position: 0 at the low, 1 at the high', () => {
  const cs = [bar(0, 10, 0), bar(1, 20, 0), bar(2, 15, 0)]
  assert.equal(rangePosition(cs, 2), 0.5)
  assert.equal(rangePosition(cs, 1), 1)
})

test('every series is causal: a prefix gives the same values as the full history', () => {
  let x = 100
  let seed = 9
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const walk = Array.from({ length: 400 }, (_, i) => {
    const o = x
    x += (rand() - 0.5) * 2
    return { t: i * H, o, h: Math.max(o, x) + rand(), l: Math.min(o, x) - rand(), c: x, v: 50 + rand() * 100 }
  })
  const full = computeSeries(walk, H)
  const part = computeSeries(walk.slice(0, 300), H)
  for (const k of ['ema50', 'ema200', 'rsi', 'adx', 'plusDi', 'minusDi', 'macdHist', 'atr', 'vwap', 'relVol'] as const) {
    for (let i = 0; i < 300; i++) assert.ok(Object.is(full[k][i], part[k][i]) || Math.abs(full[k][i] - part[k][i]) < 1e-9, `${k}[${i}]`)
  }
  const extra = (c: Candle[]) => ({ ...stochastic(c), ...supertrend(c), ...ichimoku(c), ...pivots(c, H) })
  const [f, p] = [extra(walk), extra(walk.slice(0, 300))] as Record<string, number[]>[]
  for (const k of Object.keys(f)) for (let i = 0; i < 300; i++) assert.ok(Object.is(f[k][i], p[k][i]) || Math.abs(f[k][i] - p[k][i]) < 1e-9, `${k}[${i}]`)
  assert.ok(full.sweeps.length > 0)
  assert.deepEqual(part.sweeps, full.sweeps.filter(s => s.reclaimedAt < 300))
  for (let i = 250; i < 300; i++) assert.deepEqual(checkFilters(part, i, 'long'), checkFilters(full, i, 'long'))
})

test('filters: unknown before warm-up, mirrored for long and short', () => {
  // accelerating, so the MACD histogram stays clearly above zero
  const rise = Array.from({ length: 260 }, (_, i) => bar(i, 100 + i * 0.5 + i * i * 0.001, 0.3))
  const s = computeSeries(rise, H)
  assert.equal(checkFilters(s, 100, 'long').trend_ema200, null)
  const long = checkFilters(s, 259, 'long')
  const short = checkFilters(s, 259, 'short')
  assert.equal(long.trend_ema200, true)
  assert.equal(short.trend_ema200, false)
  assert.equal(long.macd_agrees, true)
  assert.equal(long.rsi_room, false) // a straight rise is as stretched as RSI gets
  assert.equal(short.rsi_room, true)
  assert.equal(Object.keys(long).length, FILTERS.length)
})
