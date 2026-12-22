import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeed, parseValue, type Candle } from '@kastrel/market'
import { makeServerTools, type Sources } from '../src/server-tools.ts'

// releases around the fake clock (79 * H + 1000): CPI 20 minutes ahead, PPI an hour back with its actual
const NOW = 79 * 3_600_000 + 1000
const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '+00:00')
const releases = parseFeed([
  { title: 'PPI m/m', country: 'USD', date: iso(NOW - 3_600_000), impact: 'High', forecast: '0.2%', previous: '0.3%' },
  { title: 'CPI m/m', country: 'USD', date: iso(NOW + 20 * 60_000), impact: 'High', forecast: '0.3%', previous: '0.2%' },
  { title: 'Empire State Manufacturing Index', country: 'USD', date: iso(NOW + 20 * 60_000), impact: 'Low', forecast: '10', previous: '8' },
]).events.map(e => (e.title === 'PPI m/m' ? { ...e, actual: parseValue('0.4%') } : e))

const H = 3_600_000
// a wavy downtrend that turns into an uptrend: at least one change of character
const closes = Array.from({ length: 80 }, (_, i) => (i < 40 ? 100 - i * 0.5 : 80 + (i - 40) * 0.7) + 3 * Math.sin(i / 2))
const candles: Candle[] = closes.map((c, i) => {
  const o = i ? closes[i - 1] : c
  return { t: i * H, o, h: Math.max(o, c) + 0.1, l: Math.min(o, c) - 0.1, c, v: 100 }
})

const sources = (): Sources => ({
  candles: async (_m, _i, limit) => candles.slice(-limit),
  book: async () => ({ bids: [{ price: 99.9, size: 2 }], asks: [{ price: 100.1, size: 3 }] }),
  stats: async () => ({ mark: 100 }),
  account: async a => ({ account: a }),
  wallet: async a => ({ wallet: a }),
  kolFeed: async () => [],
  positioning: async m => ({ market: m, longUsd: 1 }),
  setAlert: async () => ({ id: 'al1' }),
  baseRates: [{ setup: 'choch_retest', interval: '1h', n: 120, winRate: 0.41, ci: [0.33, 0.5], avgR: 0.18 }],
  filterEvidence: [{ filter: 'killzone', holds: false, heldFor: [], outOfSampleKeptR: -0.07, outOfSampleRemovedR: -0.08 }],
  calendar: async (from, to) => releases.filter(e => e.at >= from && e.at <= to),
  // the last of the 80 candles is still forming
  now: () => 79 * H + 1000,
})

test('indicators read the last closed candle and say what the backtest showed', async () => {
  const run = makeServerTools(sources())
  const r = (await run('a', 'get_indicators', { market: 'BTC-PERP', interval: '1h' })) as {
    asOf: number; close: number; ema200: number | null; rsi14: number; filters: { long: Record<string, boolean | null> }; backtest: string; session: { killzone: string }
  }
  assert.equal(r.asOf, 78 * 3600)
  assert.equal(r.close, +closes[78].toPrecision(6))
  assert.equal(r.ema200, null) // 79 closed candles are not enough for a 200 EMA, and it says so instead of guessing
  assert.equal(r.filters.long.trend_ema200, null)
  assert.ok(r.rsi14 > 0 && r.rsi14 < 100)
  assert.match(r.backtest, /None of these filters improved/)
  assert.ok(r.session.killzone)
})

test('the calendar shows what moved and what is coming, and flags the guard window', async () => {
  const run = makeServerTools(sources())
  const r = (await run('a', 'get_calendar', { hours_back: 2, hours_ahead: 2 })) as {
    eventGuard: { active: boolean; release?: string; minutes?: number }
    releases: { title: string; inMinutes: number; actual: string | null; versusForecast: string | null; forecast: string }[]
  }
  assert.deepEqual(r.eventGuard.active && [r.eventGuard.release, r.eventGuard.minutes], ['USD CPI m/m', 20])
  // the low-impact release is left out
  assert.deepEqual(r.releases.map(x => x.title), ['PPI m/m', 'CPI m/m'])
  assert.deepEqual([r.releases[0].actual, r.releases[0].versusForecast, r.releases[0].inMinutes], ['0.4%', 'above', -60])
  assert.deepEqual([r.releases[1].actual, r.releases[1].forecast], [null, '0.3%'])
  // asking for no history still reports the guard from the release ahead
  const ahead = (await run('a', 'get_calendar', { hours_back: 0, hours_ahead: 1 })) as { releases: { title: string }[] }
  assert.deepEqual(ahead.releases.map(x => x.title), ['CPI m/m'])
})

test('indicators refuse a thin series and admit missing evidence', async () => {
  const thin = { ...sources(), candles: async () => candles.slice(0, 30) }
  await assert.rejects(makeServerTools(thin)('a', 'get_indicators', { market: 'BTC-PERP', interval: '1h' }), /only \d+ closed 1h candles/)
  const blind = makeServerTools({ ...sources(), filterEvidence: [] })
  const r = (await blind('a', 'get_indicators', { market: 'BTC-PERP', interval: '1h' })) as { backtest: string }
  assert.match(r.backtest, /No backtest evidence/)
})

test('detect_structure returns cited ids and the base rate for each setup', async () => {
  const run = makeServerTools(sources())
  const s = (await run('a', 'detect_structure', { market: 'BTC-PERP', interval: '1h', lookback: 200 })) as {
    trend: string; breaks: { id: string; kind: string; baseRate?: { hitRate: number; cases: number } }[]
  }
  const choch = s.breaks.filter(b => b.kind === 'choch')
  assert.ok(choch.length > 0)
  assert.match(choch[0].id, /^choch:\d+$/)
  assert.deepEqual(choch[0].baseRate && [choch[0].baseRate.hitRate, choch[0].baseRate.cases], [0.41, 120])
  assert.ok(s.breaks.filter(b => b.kind === 'bos').every(b => b.baseRate === undefined))
})

test('candles are compacted and the book gets mid and spread', async () => {
  const run = makeServerTools(sources())
  const c = (await run('a', 'get_candles', { market: 'BTC-PERP', interval: '1h', limit: 2 })) as { columns: string[]; rows: number[][] }
  assert.deepEqual(c.columns, ['t', 'o', 'h', 'l', 'c', 'v'])
  assert.equal(c.rows.length, 2)
  const b = (await run('a', 'get_orderbook', { market: 'BTC-PERP', depth: 5 })) as { mid: number; spreadBps: number }
  assert.equal(b.mid, 100)
  assert.equal(b.spreadBps, 20.02)
})

test('the account and wallet tools read the caller, never an account named in the input', async () => {
  const run = makeServerTools(sources())
  assert.deepEqual(await run('me', 'get_account', { account: 'someone_else' }), { account: 'me' })
  assert.deepEqual(await run('me', 'get_wallet', { account: 'someone_else' }), { wallet: 'me' })
})

test('positioning passes the market through', async () => {
  assert.deepEqual(await makeServerTools(sources())('a', 'get_positioning', { market: 'ETH-PERP' }), { market: 'ETH-PERP', longUsd: 1 })
})

test('gated and browser tools are refused here', async () => {
  const run = makeServerTools(sources())
  await assert.rejects(run('a', 'propose_order', {}), /not a server tool/)
  await assert.rejects(run('a', 'wallet_swap', {}), /not a server tool/)
  await assert.rejects(run('a', 'draw_on_chart', {}), /not a server tool/)
})

test('readings that were never backtested are named as such, and unknown ones are null', async () => {
  const run = makeServerTools(sources())
  const r = (await run('a', 'get_indicators', { market: 'BTC-PERP', interval: '1h' })) as Record<string, unknown> & {
    notBacktested: string[]; fibLastMove: { givenBack: number; levels: Record<string, number>; from: { price: number }; to: { price: number } } | null; stochastic14: { k: number }
  }
  for (const k of r.notBacktested) assert.ok(k in r, k)
  assert.ok(r.stochastic14.k >= 0 && r.stochastic14.k <= 100)
  if (r.fibLastMove) {
    assert.equal(r.fibLastMove.levels['0'], r.fibLastMove.to.price)
    assert.equal(r.fibLastMove.levels['1'], r.fibLastMove.from.price)
    assert.ok(r.fibLastMove.givenBack >= 0 && r.fibLastMove.givenBack <= 1)
  }
  assert.ok(!JSON.stringify(r).includes('NaN'))
})
