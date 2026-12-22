import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ClosedTrade } from '../src/lib/ledger.ts'
import { myStats, volumeOf } from '../src/lib/my-stats.ts'
import { signedUsdShort } from '../src/lib/format.ts'
import { longShare } from '../src/lib/positioning.ts'

const H = 3_600_000
let n = 0
const trade = (o: Partial<ClosedTrade>): ClosedTrade => ({
  id: `t${++n}`, market: 'BTC-PERP', side: 'long', leverage: 10, degen: false, openedBy: 'user',
  entry: 100, exit: 110, qty: 1, margin: 10, fees: 0.1, funding: 0, net: 9.9, roe: 0.99,
  openedAt: 0, closedAt: H, reason: 'user', forfeited: false, eligible: true, ...o,
})

test('your stats split by side, by who opened, and by market', () => {
  const s = myStats([
    trade({ net: 30, roe: 0.3, margin: 100, leverage: 10 }),
    trade({ side: 'short', net: -10, roe: -0.1, margin: 100, leverage: 30, fees: 1, funding: 0.5, openedBy: 'agent', closedAt: 3 * H }),
    trade({ market: 'ETH-PERP', net: -20, roe: -0.2, margin: 200, leverage: 5, entry: 10, exit: 9, qty: 10 }),
  ])
  assert.equal(s.all.trades, 3)
  assert.equal(s.all.wins, 1)
  assert.equal(s.all.net, 0)
  assert.equal(s.all.volume, 210 + 210 + 190)
  assert.equal(s.long.trades, 2)
  assert.equal(s.short.net, -10)
  assert.equal(s.short.held, 3 * H)
  assert.equal(s.agent.trades, 1)
  assert.equal(s.user.trades, 2)
  assert.deepEqual(s.markets.map(m => [m.market, m.trades]), [['BTC-PERP', 2], ['ETH-PERP', 1]])
  assert.equal(s.avgWin, 30)
  assert.equal(s.avgLoss, -15)
  assert.equal(s.profitFactor, 1)
  assert.equal(s.leverage, (100 * 10 + 100 * 30 + 200 * 5) / 400)
  assert.ok(Math.abs(s.costs - 1.7) < 1e-12)
  assert.equal(s.best!.net, 30)
  assert.equal(s.worst!.net, -20)
})

test('with nothing lost there is no profit factor, and nothing traded is all zeros', () => {
  const s = myStats([trade({ net: 5 })])
  assert.equal(s.profitFactor, null)
  assert.equal(s.avgLoss, null)
  const none = myStats([])
  assert.deepEqual(none.all, { trades: 0, wins: 0, net: 0, volume: 0, roe: 0, held: 0 })
  assert.equal(none.best, null)
  assert.equal(none.leverage, 0)
  assert.equal(volumeOf(trade({ qty: 2, entry: 5, exit: 6 })), 22)
})

test('the long share needs something held', () => {
  assert.equal(longShare(30, 70), 0.3)
  assert.equal(longShare(0, 0), null)
})

test('a calendar square gets a number short enough to fit', () => {
  assert.deepEqual([-51.19, 5.23, 1234, -12_345, 123_456, 0].map(signedUsdShort), ['\u2212$51', '+$5.2', '+$1.2K', '\u2212$12K', '+$123K', '$0'])
})
