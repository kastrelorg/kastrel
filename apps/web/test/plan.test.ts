import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toolByName } from '@kastrel/agent/tools'
import { validate } from '@kastrel/agent/validate'
import { formOf, isChanged, planOf } from '../src/lib/plan.ts'
import type { OrderInput } from '../src/lib/read-chart.ts'

const order: OrderInput = { market: 'BTC-PERP', side: 'long', type: 'market', margin: 480, leverage: 20, stop_loss: 94210.5, take_profit: 96000, confidence: 0.34, thesis: 'x' }

test('an order the user did not touch comes back as it was', () => {
  assert.deepEqual(planOf(order, formOf(order)), order)
  assert.equal(isChanged(formOf(order), order), false)
  const limit: OrderInput = { ...order, type: 'limit', price: 95000, take_profit: undefined }
  const { take_profit: _, ...rest } = limit
  assert.deepEqual(planOf(limit, formOf(limit)), rest)
  assert.equal(isChanged(formOf(limit), limit), false)
})

test('the user changes the numbers and nothing else', () => {
  const form = { ...formOf(order), margin: '1,200.5', leverage: '55', tp: '' }
  const mine = planOf(order, form)
  assert.ok(typeof mine !== 'string' && isChanged(form, order))
  const { take_profit: _, ...rest } = order
  assert.deepEqual(mine, { ...rest, margin: 1200.5, leverage: 55 })
  assert.deepEqual(validate(toolByName.get('propose_order')!.input_schema, JSON.parse(JSON.stringify(mine))), [])
})

test('a field that is not a number says so, and is never guessed', () => {
  const bad = (change: object, o = order) => assert.equal(typeof planOf(o, { ...formOf(o), ...change }), 'string', JSON.stringify(change))
  for (const change of [{ margin: '' }, { margin: '0' }, { margin: '-5' }, { margin: '5e3' }, { leverage: '' }, { leverage: '0.5' }, { leverage: '10x' }, { sl: '' }, { sl: '0' }, { tp: 'up' }]) bad(change)
  bad({ price: '' }, { ...order, type: 'limit', price: 95000 })
})
