import { test } from 'node:test'
import assert from 'node:assert/strict'
import { equity, liquidationPrice, maintenanceRate, worstOf } from '../src/math.ts'
import type { Position } from '../src/types.ts'

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`)

test('maintenance is 0.5% up to 100x, half the initial margin above', () => {
  near(maintenanceRate(5), 0.005)
  near(maintenanceRate(100), 0.005)
  near(maintenanceRate(500), 0.001)
  near(maintenanceRate(2000), 0.00025)
})

test('liquidation matches the landing page calculator', () => {
  const e = 0.0412
  const qty = 500 / e
  near(liquidationPrice('long', e, qty, 100, 5), (e * 0.8) / 0.995)
  near(liquidationPrice('short', e, qty, 100, 5), (e * 1.2) / 1.005)
})

test('2000x liquidates about 0.025% away', () => {
  const e = 100
  const qty = 5_000 / e
  const liq = liquidationPrice('long', e, qty, 2.5, 2000)
  near((e - liq) / e, 0.00025, 1e-6)
})

test('equity at the liquidation price equals maintenance', () => {
  const p = { side: 'short', entry: 50, qty: 10, margin: 5, leverage: 100 } as Position
  const liq = liquidationPrice('short', 50, 10, 5, 100)
  near(equity(p, liq), maintenanceRate(100) * liq * 10, 1e-9)
})

test('worst-of fills against the trader in every direction', () => {
  assert.equal(worstOf('long', 'open', 100, 101), 101)
  assert.equal(worstOf('long', 'close', 100, 101), 100)
  assert.equal(worstOf('short', 'open', 100, 101), 100)
  assert.equal(worstOf('short', 'close', 100, 101), 101)
})
