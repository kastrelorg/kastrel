import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_LIMITS, LIMIT_RANGE } from '@kastrel/agent/policy'
import { BIG_CAPS, DEFAULT_GUARDS, liquidationPrice, submitOpen, type Quote } from '@kastrel/paper-engine'
import { INTERVAL_MS, type Candle } from '@kastrel/market'
import { toolByName } from '@kastrel/agent/tools'
import { validate } from '@kastrel/agent/validate'
import { accountEquity, closedTrade, eligibleTrades, eligibleVolume, freshSnapshot, ME, replay, venueFrom } from '../src/lib/ledger.ts'
import { readChart, suggestTrade, verdict, type ReadArgs } from '../src/lib/read-chart.ts'
import { openPositions, roundTrips, xHandle, type Fill } from '../src/lib/public-history.ts'

const btc = BIG_CAPS.BTC
const MIN = 60_000
const t0 = Date.UTC(2026, 11, 18)
let n = 0
const id = () => `p${++n}`
const quote = (p: number, ts: number): Quote => ({ spot: p, mark: p, ts })

function withLong(o: { stopLoss?: number; takeProfit?: number; leverage?: number } = {}) {
  const v = venueFrom(freshSnapshot(100_000, t0))
  const e = submitOpen(v, { account: ME, market: 'BTC-PERP', side: 'long', margin: 100, leverage: o.leverage ?? 10, stopLoss: o.stopLoss, takeProfit: o.takeProfit, by: 'user' }, { market: btc, now: t0, id, quote: quote(50_000, t0) })
  assert.equal(e.type, 'opened')
  return v
}
const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({ t: t0 + i * MIN, o, h, l, c, v: 1 })

test('a closed trade adds up to exactly what the balance did', () => {
  const v = withLong({ stopLoss: 49_000 })
  const events = replay(v, btc, [bar(1, 50_000, 50_010, 48_900, 48_950)], MIN, [{ time: t0 + MIN, rate: 0.0001 }], id)
  const closed = events.find(e => e.type === 'closed')!
  const t = closedTrade(closed as never, btc)
  assert.equal(t.reason, 'stop_loss')
  assert.ok(t.funding > 0)
  assert.ok(Math.abs(v.state.balances.get(ME)! - (100_000 + t.net)) < 1e-9)
})

test('a missed stop fills at the stop, not at the bottom of the candle', () => {
  const v = withLong({ stopLoss: 49_000 })
  const closed = replay(v, btc, [bar(1, 50_000, 50_000, 45_000, 48_000)], MIN, [], id).find(e => e.type === 'closed')
  assert.ok(closed?.type === 'closed' && Math.abs(closed.fill - 49_000) < 1)
})

test('closing the tab does not dodge a liquidation', () => {
  const v = withLong({ leverage: 100 })
  const p = [...v.state.positions.values()][0]
  const liq = liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)
  const closed = replay(v, btc, [bar(1, 50_000, 50_100, liq - 500, 50_050)], MIN, [], id).find(e => e.type === 'closed')
  assert.ok(closed?.type === 'closed' && closed.reason === 'liquidation' && closed.payout === 0)
})

test('an order that fills while away is still managed inside the same candle', () => {
  const s = freshSnapshot(100_000, t0)
  s.orders.push({ id: 'o1', account: ME, market: 'BTC-PERP', side: 'long', kind: 'limit', trigger: 49_500, margin: 100, leverage: 10, stopLoss: 49_000, createdAt: t0, placedBy: 'user' })
  const v = venueFrom(s)
  const types = replay(v, btc, [bar(1, 50_000, 50_000, 48_500, 49_800)], MIN, [], id).map(e => e.type)
  assert.deepEqual(types, ['order_triggered', 'opened', 'closed'])
})

test('a snapshot survives a round trip, and an account that is out stays out', () => {
  const v = withLong()
  const s = { ...freshSnapshot(v.state.balances.get(ME)!, t0), positions: [...v.state.positions.values()], breach: 'daily_loss' as const }
  const back = venueFrom(JSON.parse(JSON.stringify(s)))
  assert.deepEqual([...back.state.positions.values()], JSON.parse(JSON.stringify(s.positions)))
  const e = submitOpen(back, { account: ME, market: 'BTC-PERP', side: 'long', margin: 10, leverage: 2, by: 'user' }, { market: btc, now: t0, id, quote: quote(50_000, t0) })
  assert.ok(e.type === 'rejected' && e.reason === 'season_out')
  assert.equal(accountEquity(s.balance, s.positions, () => undefined), null, 'no mark, no number')
})

test('volume counts both sides of eligible trades only', () => {
  const t = { qty: 1, entry: 100, exit: 110, eligible: true } as never
  assert.equal(eligibleVolume([t, { ...(t as object), eligible: false } as never]), 210)
})

test('a position closed in slices counts as one trade', () => {
  const t = (id: string, partOf?: string, eligible = true) => ({ id, partOf, eligible }) as never
  assert.equal(eligibleTrades([t('p1'), t('p2', 'p1'), t('p3', 'p1'), t('q1'), t('q2', 'q1', false), t('r1', undefined, false)]), 2)
})

/** A trending random walk with a fixed seed, long enough to hold swings, flips and gaps. */
function walk(seed: number, count = 400, barMs = INTERVAL_MS['1h']): Candle[] {
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const out: Candle[] = []
  let p = 45_000
  for (let i = 0; i < count; i++) {
    const o = p
    p = Math.max(1000, p + (r() - 0.49) * 400)
    out.push({ t: t0 + i * barMs, o, c: p, h: Math.max(o, p) + r() * 120, l: Math.min(o, p) - r() * 120, v: 10 + r() * 10 })
  }
  return out
}
const rates = JSON.parse(readFileSync(new URL('../../../docs/backtest/base-rates.json', import.meta.url), 'utf8'))
const args = (candles: Candle[]): ReadArgs => ({
  market: btc, interval: '1h', barMs: INTERVAL_MS['1h'], candles, rates, events: [], now: candles.at(-1)!.t + INTERVAL_MS['1h'], equity: 100_000, maxMargin: 500, maxLeverage: 20,
})

test('every step of a read is a valid tool call the agent could have made', () => {
  let notes = 0
  let orders = 0
  for (let seed = 1; seed <= 200; seed++) {
    const steps = readChart(args(walk(seed)))
    for (const s of steps) {
      if (s.tool === 'say') { assert.ok(s.text.length); continue }
      assert.deepEqual(validate(toolByName.get(s.tool)!.input_schema, JSON.parse(JSON.stringify(s.input))), [], `seed ${seed} ${s.tool}`)
      if (s.tool === 'write_note') notes++
      if (s.tool === 'propose_order') {
        orders++
        const { side, stop_loss, take_profit, margin, leverage } = s.input
        assert.ok(take_profit !== undefined && (side === 'long' ? stop_loss < take_profit : stop_loss > take_profit))
        assert.ok(margin <= 500 && leverage <= 20)
      }
    }
    assert.ok(steps.filter(s => s.tool === 'write_note').length <= 3, 'three notes at most')
  }
  assert.ok(notes > 200 && orders > 0, `notes ${notes}, orders ${orders}`)
})

test('a suggested size is one the engine takes, whatever the user allows', () => {
  let swings = 0
  for (let seed = 1; seed <= 60; seed++) for (const side of ['long', 'short'] as const) for (const [maxMargin, maxLeverage] of [[500, 20], [50, 2000], [20_000, 100], [10, 1]]) {
    const candles = walk(seed)
    const entry = candles.at(-1)!.c
    const s = suggestTrade({ ...args(candles), side, entry, maxMargin, maxLeverage })
    assert.ok('margin' in s, s.why)
    if (/last (dip|peak)/.test(s.why)) swings++
    assert.ok(s.margin <= maxMargin && s.leverage <= maxLeverage)
    const v = venueFrom(freshSnapshot(100_000, t0))
    const e = submitOpen(v, { account: ME, market: btc.id, side, margin: s.margin, leverage: s.leverage, stopLoss: s.stop, takeProfit: s.target, by: 'user' }, { market: btc, now: t0, id, quote: quote(entry, t0) })
    assert.equal(e.type, 'opened', JSON.stringify([seed, side, maxMargin, maxLeverage, s, e]))
  }
  assert.ok(swings > 100, `only ${swings} stops came from the chart`)
})

test('a suggested size keeps a stop the user already set, unless it is on the wrong side', () => {
  const candles = walk(3)
  const entry = candles.at(-1)!.c
  const a = { ...args(candles), side: 'long' as const, entry }
  const mine = suggestTrade({ ...a, stop: entry - 250 })
  assert.ok('stop' in mine && mine.stop === entry - 250 && mine.target > entry && /kept your stop/.test(mine.why))
  const wrong = suggestTrade({ ...a, stop: entry + 250 })
  assert.ok('stop' in wrong && wrong.stop < entry)
  assert.ok(!('margin' in suggestTrade({ ...a, candles: candles.slice(0, 20) })))
})

test('the user cannot allow more than the engine takes from anyone', () => {
  assert.equal(LIMIT_RANGE.maxLeverage[1], btc.maxLeverage)
  assert.ok(LIMIT_RANGE.maxOpenPositions[1] <= DEFAULT_GUARDS.maxOpenPositions)
  assert.ok(DEFAULT_LIMITS.markets.length)
})

test('a read never uses the candle that is still forming', () => {
  const c = walk(7)
  const a = args(c)
  const forming = { ...c.at(-1)!, t: a.now, o: 1, h: 999_999, l: 1, c: 999_999 }
  assert.deepEqual(readChart({ ...a, candles: [...c, forming] }), readChart(a))
})

test('too little history says so instead of guessing', () => {
  const steps = readChart(args(walk(1, 20)))
  assert.equal(steps.length, 1)
  assert.ok(steps[0].tool === 'say' && steps[0].text.includes('20 closed candles'))
})

test('a note is called wrong once, by a close and not by a wick', () => {
  const note = { wrongIf: { close: 'below' as const, price: 100 }, createdAt: t0 }
  const at = (l: number, c: number, i = 1) => ({ t: t0 + i * MIN, o: 105, h: 106, l, c, v: 1 })
  assert.equal(verdict(note, at(90, 101), MIN, 'BTC-PERP', '1m'), null)
  assert.match(verdict(note, at(90, 95), MIN, 'BTC-PERP', '1m')!, /closed at 95, below 100/)
  assert.equal(verdict({ ...note, brokenAt: 1 }, at(90, 95), MIN, 'BTC-PERP', '1m'), null)
  assert.equal(verdict(note, at(90, 95, -1), MIN, 'BTC-PERP', '1m'), null, 'candles from before the note do not count')
})

const fill = (o: Partial<Fill>): Fill => ({ coin: 'BTC', px: '100', sz: '1', side: 'B', time: 1, startPosition: '0', closedPnl: '0', fee: '0.1', tid: n++, ...o })

test('fills become trades: scaled in, scaled out, flipped, and already open before the window', () => {
  const trades = roundTrips([
    fill({ time: 1, px: '100', sz: '1' }),
    fill({ time: 2, px: '110', sz: '1', startPosition: '1' }),
    fill({ time: 3, px: '120', sz: '1', side: 'A', startPosition: '2', closedPnl: '15' }),
    // closes the last long and opens a short with the same fill
    fill({ time: 4, px: '130', sz: '3', side: 'A', startPosition: '1', closedPnl: '25' }),
    fill({ time: 5, px: '120', sz: '2', side: 'B', startPosition: '-2', closedPnl: '20' }),
    fill({ coin: 'ETH', time: 6, px: '50', sz: '2', side: 'A', startPosition: '2', closedPnl: '-10' }),
    fill({ coin: '@107', time: 7 }),
  ], '0xabcdef0123')
  assert.deepEqual(trades.map(t => [t.coin, t.side, t.entry, t.exit, +t.net.toFixed(2), t.openedAt]), [
    ['ETH', 'long', 55, 50, -10.1, undefined],
    ['BTC', 'short', 130, 120, 19.9, 4],
    ['BTC', 'long', 105, 125, 39.6, 1],
  ])
})

test('open positions and self-declared handles', () => {
  const [p] = openPositions([{ position: { coin: 'BTC', szi: '-2', entryPx: '100', positionValue: '190', unrealizedPnl: '10', returnOnEquity: '0.5', leverage: { value: 6 } } }], '0xabcdef0123')
  assert.deepEqual([p.side, p.size, p.leverage], ['short', 190, 6])
  assert.equal(xHandle('x.com/SilkBtc'), 'SilkBtc')
  assert.equal(xHandle('@cc416_'), 'cc416_')
  assert.equal(xHandle('maf.hl'), undefined)
  assert.equal(xHandle('mail me @ noon'), undefined)
})
