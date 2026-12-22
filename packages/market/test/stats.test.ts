import { test } from 'node:test'
import assert from 'node:assert/strict'
import { client, type Fetch } from '../src/hyperliquid.ts'
import { change, crowd, fundingExtremes, movers, parseLeaderboard, parsePredictedFundings, pickTraders, totals, yearly, type MarketRow } from '../src/stats.ts'

const row = (coin: string, o: Partial<MarketRow> = {}): MarketRow => ({ coin, mark: 100, prevDay: 100, dayVolume: 1e6, openInterest: 1e6, funding: 0, maxLeverage: 10, ...o })

test('totals add up, and funding is weighted by what is held', () => {
  const t = totals([row('A', { dayVolume: 3e6, openInterest: 9e6, funding: 0.0001 }), row('B', { dayVolume: 0, openInterest: 1e6, funding: -0.001 })])
  assert.equal(t.volume, 3e6)
  assert.equal(t.openInterest, 10e6)
  assert.equal(t.markets, 2)
  assert.equal(t.traded, 1)
  // a small market at an extreme rate does not flip the mood
  assert.ok(Math.abs(t.funding - (0.0001 * 9e6 - 0.001 * 1e6) / 10e6) < 1e-15)
  assert.equal(totals([]).funding, 0)
  assert.ok(Math.abs(yearly(0.0001) - 0.876) < 1e-12)
})

test('a move needs a price a day ago, and volume to count', () => {
  assert.equal(change({ mark: 110, prevDay: 100 })!.toFixed(6), '0.100000')
  assert.equal(change({ mark: 110, prevDay: 0 }), null)
  const rows = [
    row('UP', { mark: 120 }), row('UP2', { mark: 105 }), row('THIN', { mark: 300, dayVolume: 10 }),
    row('DOWN', { mark: 80 }), row('DOWN2', { mark: 99 }), row('FLAT'), row('NEW', { prevDay: 0 }),
  ]
  const m = movers(rows, 1000)
  assert.deepEqual(m.up.map(r => r.coin), ['UP', 'UP2'])
  assert.deepEqual(m.down.map(r => r.coin), ['DOWN', 'DOWN2'])
  assert.equal(movers(rows, 1000, 1).up.length, 1)
})

test('funding extremes skip markets nobody holds', () => {
  const rows = [row('HOT', { funding: 0.001 }), row('WARM', { funding: 0.0002 }), row('TINY', { funding: 0.01, openInterest: 5 }), row('COLD', { funding: -0.0005 }), row('ZERO')]
  const f = fundingExtremes(rows, 1000)
  assert.deepEqual(f.longsPay.map(r => r.coin), ['HOT', 'WARM'])
  assert.deepEqual(f.shortsPay.map(r => r.coin), ['COLD'])
})

test('funding on other venues becomes hourly, and a missing venue stays missing', () => {
  const m = parsePredictedFundings([
    ['BTC', [['BinPerp', { fundingRate: '0.00008', fundingIntervalHours: 8 }], ['HlPerp', { fundingRate: '0.00001', fundingIntervalHours: 1 }], ['BybitPerp', null]]],
    ['HYPE', [['HlPerp', { fundingRate: '-0.00002' }], ['SomeNewVenue', { fundingRate: '1', fundingIntervalHours: 1 }]]],
  ])
  assert.deepEqual(m.get('BTC'), { binance: 0.00001, hyperliquid: 0.00001 })
  assert.deepEqual(m.get('HYPE'), { hyperliquid: -0.00002 })
  assert.throws(() => parsePredictedFundings({} as never), /not a list/)
})

test('the leaderboard picks big accounts that still trade, minus the ones to skip', () => {
  const perf = (month: string) => [['day', { vlm: '1' }], ['month', { vlm: month }]]
  const rows = parseLeaderboard({
    leaderboardRows: [
      { ethAddress: '0xBRIDGE', accountValue: '9000000000', windowPerformances: perf('0') },
      { ethAddress: '0xWhale', accountValue: '50000000', windowPerformances: perf('120000000') },
      { ethAddress: '0xvault', accountValue: '40000000', windowPerformances: perf('5') },
      { ethAddress: '0xsmall', accountValue: '1000', windowPerformances: perf('10') },
      { ethAddress: '0xmid', accountValue: '2000000', windowPerformances: perf('10') },
    ],
  })
  assert.equal(rows[1].address, '0xwhale')
  assert.equal(rows[1].monthVolume, 120e6)
  assert.deepEqual(pickTraders(rows, 2, new Set(['0xvault'])).map(r => r.address), ['0xwhale', '0xmid'])
  assert.throws(() => parseLeaderboard({}), /no rows/)
  assert.throws(() => parseLeaderboard(null), /no rows/)
})

test('the crowd sums each side, counts accounts once a side, and weighs leverage by size', () => {
  const c = crowd([
    [{ coin: 'BTC', size: 2, value: 200, pnl: 10, leverage: 10, liquidation: 91 }, { coin: 'ETH', size: -1, value: 100, pnl: -5, leverage: 5, liquidation: 119 }],
    [{ coin: 'BTC', size: 1, value: 100, pnl: 4, leverage: 40, liquidation: 98.5 }, { coin: 'SOL', size: 3, value: 30, pnl: 0, leverage: 3, liquidation: null }],
    [{ coin: 'BTC', size: -4, value: 400, pnl: 7, leverage: 2, liquidation: 900 }],
    [],
    [{ coin: 'DOGE', size: 0, value: 0, pnl: 0, leverage: 1, liquidation: null }],
  ])
  assert.equal(c.holders, 3)
  assert.deepEqual(c.long, { size: 330, accounts: 2, pnl: 14, leverage: (200 * 10 + 100 * 40 + 30 * 3) / 330 })
  assert.deepEqual(c.short, { size: 500, accounts: 2, pnl: 2, leverage: (100 * 5 + 400 * 2) / 500 })
  assert.deepEqual(c.coins.map(x => x.coin), ['BTC', 'ETH', 'SOL'])
  assert.deepEqual(c.coins[0].long, { size: 300, accounts: 2, pnl: 14, leverage: 20 })
  assert.deepEqual(c.coins[0].short, { size: 400, accounts: 1, pnl: 7, leverage: 2 })
  // 9% and 1.5% below the mark; the short at 800% away is too far to count
  assert.deepEqual(c.coins[0].liquidations.filter(b => b.long || b.short), [{ from: 0, to: 0.02, long: 100, short: 0 }, { from: 0.05, to: 0.1, long: 200, short: 0 }])
  assert.deepEqual(c.coins.find(x => x.coin === 'ETH')!.liquidations.filter(b => b.long || b.short), [{ from: 0.15, to: 0.2, long: 0, short: 100 }])
  assert.ok(c.coins.find(x => x.coin === 'SOL')!.liquidations.every(b => !b.long && !b.short))
  assert.deepEqual(crowd([]), { long: { size: 0, accounts: 0, pnl: 0, leverage: 0 }, short: { size: 0, accounts: 0, pnl: 0, leverage: 0 }, holders: 0, coins: [] })
})

test('the client reads markets, positions and vault accounts, and refuses a shape it does not know', async () => {
  const answers: Record<string, unknown> = {
    metaAndAssetCtxs: [
      { universe: [{ name: 'BTC', maxLeverage: 40 }, { name: 'OLD', maxLeverage: 3, isDelisted: true }] },
      [{ markPx: '50000', funding: '0.00001', openInterest: '2', dayNtlVlm: '1000000', prevDayPx: '49000' }, { markPx: '1', funding: '0', openInterest: '0', dayNtlVlm: '0', prevDayPx: '1' }],
    ],
    clearinghouseState: { assetPositions: [{ position: { coin: 'ETH', szi: '-3', positionValue: '9000', unrealizedPnl: '-12.5', liquidationPx: '3400.5', leverage: { type: 'cross', value: 20 } } }] },
    vaultDetails: { relationship: { type: 'parent', data: { childAddresses: ['0xAB', '0xcd'] } } },
  }
  const fake: Fetch = async (_url, init) => ({ ok: true, status: 200, json: async () => answers[JSON.parse(init.body).type] })
  const hl = client(fake)
  assert.deepEqual(await hl.markets(), [{ coin: 'BTC', mark: 50000, prevDay: 49000, dayVolume: 1e6, openInterest: 100000, funding: 0.00001, maxLeverage: 40 }])
  assert.deepEqual(await hl.positions('0x1'), [{ coin: 'ETH', size: -3, value: 9000, pnl: -12.5, leverage: 20, liquidation: 3400.5 }])
  assert.deepEqual(await hl.vaultChildren('0xv'), ['0xab', '0xcd'])

  answers.vaultDetails = { relationship: { type: 'normal' } }
  await assert.rejects(hl.vaultChildren('0xv'), /no child accounts/)
  answers.metaAndAssetCtxs = [{ universe: [{ name: 'BTC', maxLeverage: 40 }] }, []]
  await assert.rejects(hl.markets(), /1 names, 0 contexts/)
})
