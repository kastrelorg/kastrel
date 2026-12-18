import { test } from 'node:test'
import assert from 'node:assert/strict'
import { client, type Fetch } from '../src/hyperliquid.ts'
import { createTwap, markFromPool, priceFromSqrtX96, priceFromTick, twapTick } from '../src/pool.ts'

test('TWAP weighs each price by how long it held, and one swap barely moves it', () => {
  const tw = createTwap(300_000)
  assert.equal(tw.value(0), null)
  tw.push(1, 0)
  tw.push(2, 200_000)
  assert.equal(tw.value(300_000), (1 * 200_000 + 2 * 100_000) / 300_000)
  // a push to 10x lasting 3 seconds moves a 5 minute average by about 9%
  const t2 = createTwap(300_000)
  t2.push(1, 0)
  t2.push(10, 297_000)
  assert.ok(Math.abs(t2.value(300_000)! - 1.09) < 1e-9)
  // only the window counts: 2 held from 700k to 900k, then 3 until 1,000k
  tw.push(3, 900_000)
  assert.equal(tw.value(1_000_000), (2 * 200_000 + 3 * 100_000) / 300_000)
})
import { atr } from '../src/indicators.ts'

test('pool prices from sqrtPriceX96 and ticks', () => {
  assert.equal(priceFromSqrtX96(2n ** 96n, 18, 18), 1)
  assert.equal(priceFromSqrtX96(2n ** 97n, 18, 18), 4)
  assert.ok(Math.abs(priceFromSqrtX96(2n ** 96n, 18, 6) - 1e12) < 1)
  assert.equal(priceFromTick(0, 18, 18), 1)
  assert.ok(Math.abs(priceFromTick(-23028, 18, 18) - 0.1) < 1e-4)
})

test('TWAP tick rounds toward negative infinity', () => {
  assert.equal(twapTick(0n, 600n, 300), 2)
  assert.equal(twapTick(0n, -601n, 300), -3)
  assert.equal(twapTick(0n, -600n, 300), -2)
})

test('the market halts when spot runs away from the TWAP', () => {
  assert.deepEqual(markFromPool(1.02, 1, 0.05), { mark: 1, halted: false })
  assert.deepEqual(markFromPool(1.2, 1, 0.05), { mark: 1, halted: true })
})

test('ATR is the smoothed true range', () => {
  const a = atr([
    { t: 0, o: 10, h: 11, l: 9, c: 10, v: 0 },
    { t: 1, o: 10, h: 14, l: 10, c: 13, v: 0 },
  ], 14)
  assert.deepEqual(a, [2, 3])
})

test('candles page forward and parse numbers', async () => {
  const H = 3_600_000
  const calls: { startTime: number }[] = []
  const fake: Fetch = async (_url, init) => {
    const req = JSON.parse(init.body).req
    calls.push(req)
    const start = req.startTime
    const n = calls.length === 1 ? 5000 : 3
    const rows = Array.from({ length: n }, (_, i) => ({ t: start + i * H, o: '1', h: '2', l: '0.5', c: '1.5', v: '10' }))
    return { ok: true, status: 200, json: async () => rows }
  }
  const out = await client(fake).candles('BTC', '1h', 0, 6000 * H)
  assert.equal(out.length, 5003)
  assert.equal(calls[1].startTime, 5000 * H)
  assert.deepEqual(out[0], { t: 0, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 })
})

test('errors from the API are thrown, never turned into empty data', async () => {
  const fake: Fetch = async () => ({ ok: false, status: 429, json: async () => ({}) })
  await assert.rejects(client(fake).candles('BTC', '1h', 0, 1), /429/)
})
