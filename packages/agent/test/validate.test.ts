import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validate } from '../src/validate.ts'
import { TOOLS, toApiTools, toolByName } from '../src/tools.ts'

const order = toolByName.get('propose_order')!.input_schema
const good = { market: 'BTC-PERP', side: 'long', type: 'market', margin: 100, leverage: 10, stop_loss: 60000, confidence: 0.72, thesis: 'Reclaimed range low; wrong below 60k.' }

test('a well formed order passes', () => {
  assert.deepEqual(validate(order, good), [])
})

test('a stop loss is required', () => {
  const { stop_loss, ...noStop } = good
  assert.deepEqual(validate(order, noStop), ['$.stop_loss: required'])
})

test('bounds, enums, types and unknown keys are rejected', () => {
  const errs = validate(order, { ...good, leverage: 5000, side: 'up', margin: '100', extra: 1 })
  assert.ok(errs.includes('$.leverage: above 2000'))
  assert.ok(errs.some(e => e.startsWith('$.side: must be one of')))
  assert.ok(errs.includes('$.margin: expected number'))
  assert.ok(errs.includes('$.extra: not allowed'))
})

test('nested arrays are checked', () => {
  const draw = toolByName.get('draw_on_chart')!.input_schema
  const errs = validate(draw, { kind: 'zone', points: [{ time: 1.5, price: 1 }, { time: 2, price: 2 }, { time: 3, price: 3 }], label: 'x', tone: 'support', basis: 'manual' })
  assert.ok(errs.includes('$.points: at most 2 items'))
  assert.ok(errs.includes('$.points[0].time: expected integer'))
})

test('a note needs a place and a basis; wrong_if and reply_to are optional', () => {
  const note = toolByName.get('write_note')!
  assert.equal(note.runs, 'client')
  assert.equal(note.minLevel, 1)
  const base = { at: { time: 1797588000, price: 45120 }, title: 'Held as support', text: 'Old resistance held on the retest.', basis: 'rbs:1797588000' }
  assert.deepEqual(validate(note.input_schema, base), [])
  assert.deepEqual(validate(note.input_schema, { ...base, wrong_if: { close: 'below', price: 44980 }, reply_to: 'n1' }), [])
  assert.ok(validate(note.input_schema, { ...base, wrong_if: { close: 'under', price: 1 } }).length)
  assert.ok(validate(note.input_schema, { ...base, text: 'x'.repeat(281) }).length)
})

test('the agent has no way to move funds out', () => {
  for (const t of TOOLS) assert.doesNotMatch(t.name, /withdraw|transfer|send|export|key|address/)
  // the one tool that touches real funds takes no destination: the contract keeps the proceeds
  const swap = toolByName.get('wallet_swap')!
  assert.deepEqual(Object.keys(swap.input_schema.properties!), ['pool', 'sell', 'amount', 'max_slippage_bps', 'reason'])
  assert.equal(swap.runs, 'gated')
})

test('API copies are strict and carry bounds as text only', () => {
  const api = toApiTools()
  assert.equal(api.length, TOOLS.length)
  const json = JSON.stringify(api)
  assert.doesNotMatch(json, /"(minimum|maximum|minLength|maxLength|minItems|maxItems)"/)
  for (const t of api) {
    assert.equal(t.strict, true)
    assert.equal(t.input_schema.additionalProperties, false)
  }
  const lev = toolByName.get('propose_order')!.input_schema.properties!.leverage
  assert.equal(lev.maximum, 2000) // the validator's copy is untouched
})
