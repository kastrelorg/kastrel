import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decimal } from '../src/lib/amount.ts'
import { MAX_COST } from '../src/lib/swap-rules.ts'
import { amountOf, bestOf, buys, costOf, most, show, spans, tooDear, type Me } from '../src/lib/wallet.ts'

const ETH = 10n ** 18n
const USDG = 10n ** 6n
const me = (outside: bigint, inside = 0n): Me => ({
  owner: '0x0000000000000000000000000000000000000001', wallet: null,
  inside: { ETH: inside, USDG: 7n * USDG }, outside: { ETH: outside, USDG: 5n * USDG },
})

test('typed amounts become exact base units', () => {
  assert.deepEqual(amountOf('1,250.50', 'USDG', 9_999n * USDG), { amount: 1_250_500_000n })
  assert.deepEqual(amountOf('.1', 'ETH', ETH), { amount: ETH / 10n })
  assert.deepEqual(amountOf('0.000000000000000001', 'ETH', ETH), { amount: 1n })
  assert.deepEqual(amountOf(' 5 ', 'USDG', 5n * USDG), { amount: 5n * USDG })
})

test('a comma is a decimal sign, unless it can only be a thousands mark', () => {
  assert.deepEqual(amountOf('0,5', 'ETH', ETH), { amount: ETH / 2n })
  assert.deepEqual(amountOf('0,125', 'ETH', ETH), { amount: ETH / 8n })
  assert.deepEqual(amountOf(',5', 'ETH', ETH), { amount: ETH / 2n })
  // 1250 or 1.25? With real money that is not ours to decide
  for (const t of ['1,250', '1.000,50', '1,2,3', '12,34,567', '1,', ',']) assert.ok('why' in amountOf(t, 'USDG', 10n ** 15n), t)
  // the ticket shows prices as 65,000 and takes them back that way
  assert.equal(decimal('65,000'), '65000')
  assert.equal(decimal('1,5'), '1.5')
  assert.equal(decimal('-5'), null)
})

test('anything unclear is refused, never guessed', () => {
  for (const t of ['', 'abc', '-1', '1e3', '0x10', '1.2.3', '.', '0', '0.0', '1.0000001', '5.000001']) {
    assert.ok('why' in amountOf(t, 'USDG', 5n * USDG), t)
  }
})

test('a balance is never rounded up', () => {
  assert.equal(show(1_999_999n, 'USDG'), '1.99')
  assert.equal(show(ETH - 1n, 'ETH'), '0.99999')
  assert.equal(show(0n, 'ETH'), '0')
})

test('what a swap costs is measured against the market, in both directions', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)
  // 2 ETH at 1,600 is worth 3,200, and the pool pays 3,184
  near(costOf('ETH', 2n * ETH, 3_184n * USDG, 1600), 0.005)
  near(costOf('USDG', 3_200n * USDG, 2n * ETH, 1600), 0)
  near(costOf('USDG', 3_200n * USDG, ETH, 1600), 0.5)
  assert.ok(costOf('ETH', ETH, 1_601n * USDG, 1600) < 0, 'better than the market is not a cost')
  assert.equal(buys(buys('ETH')), 'ETH')
})

test('a swap that costs more than the limit is refused in words', () => {
  assert.equal(tooDear(MAX_COST), null)
  assert.match(tooDear(0.0512)!, /5\.1%.*2% is the limit/)
  // no price at all must never pass for free
  assert.ok(tooDear(costOf('ETH', ETH, 1_600n * USDG, NaN)))
})

test('a swap can use all that is inside, and nothing that is outside', () => {
  assert.equal(most(me(5n * ETH, ETH), 'swap', 'ETH'), ETH)
  assert.equal(most(me(5n * ETH, ETH), 'swap', 'USDG'), 7n * USDG)
})

test('all of the ETH leaves the fee behind on a deposit, and nothing behind on a withdrawal', () => {
  assert.equal(most(me(ETH), 'deposit', 'ETH'), ETH - 2n * 10n ** 14n)
  assert.equal(most(me(10n ** 14n), 'deposit', 'ETH'), 0n)
  assert.equal(most(me(0n, ETH), 'withdraw', 'ETH'), ETH)
  assert.equal(most(me(0n), 'deposit', 'USDG'), 5n * USDG)
})

test('the pool that pays most wins, and one that refuses does not stop the others', () => {
  const pays = (gets: bigint) => ({ status: 'fulfilled', value: { gets } }) as const
  const refuses = (why: string) => ({ status: 'rejected', reason: new Error(why) }) as const
  assert.equal(bestOf([pays(5n), pays(9n), pays(7n)]).gets, 9n)
  assert.equal(bestOf([refuses('the hook says no'), pays(4n), refuses('empty')]).gets, 4n)
  assert.throws(() => bestOf([refuses('the hook says no'), refuses('too small')]), /too small/)
})

test('a long history is read in stretches that meet and never overlap', () => {
  assert.deepEqual(spans(100n, 125n, 10n), [{ fromBlock: 116n, toBlock: 125n }, { fromBlock: 106n, toBlock: 115n }, { fromBlock: 100n, toBlock: 105n }])
  assert.deepEqual(spans(100n, 109n, 10n), [{ fromBlock: 100n, toBlock: 109n }])
  assert.deepEqual(spans(100n, 100n), [{ fromBlock: 100n, toBlock: 100n }])
})
