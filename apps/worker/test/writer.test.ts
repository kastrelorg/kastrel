import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MARKETS, type EngineEvent, type Order } from '@kestrel/paper-engine'
import { settleFunding } from '../src/scheduler.ts'
import { memoryStore, type WriterEvent } from '../src/store.ts'
import { createWriter } from '../src/writer.ts'

function setup() {
  const mem = memoryStore()
  const published: WriterEvent[] = []
  let n = 0
  const clock = { t: 1_000_000 }
  const writer = createWriter({ markets: MARKETS, store: mem.store, publish: e => published.push(...e), now: () => clock.t, id: () => `id${++n}` })
  const price = (market: string, p: number) => writer.quote(market, { spot: p, mark: p, ts: clock.t })
  return { mem, writer, published, clock, price }
}

const open = (account: string, side: 'long' | 'short' = 'long') =>
  ({ kind: 'open' as const, req: { account, market: 'BTC-PERP', side, margin: 100, leverage: 10, by: 'user' as const } })

test('a liquidation and a user close that arrive together settle the position exactly once', async () => {
  const { writer, price, mem } = setup()
  await price('BTC-PERP', 50_000)
  await writer.submit({ kind: 'credit', account: 'a', amount: 1000, reason: 'seed' })
  const { position } = (await writer.submit(open('a'))) as Extract<EngineEvent, { type: 'opened' }>
  const [, close] = await Promise.all([
    price('BTC-PERP', 44_000),
    writer.submit({ kind: 'close', market: 'BTC-PERP', account: 'a', positionId: position.id, by: 'user' }),
  ])
  assert.equal((close as EngineEvent).type, 'rejected')
  const closes = mem.events.filter(e => e.type === 'closed')
  assert.equal(closes.length, 1)
  assert.equal((closes[0] as Extract<EngineEvent, { type: 'closed' }>).reason, 'liquidation')
})

test('a failed write stops the writer: nothing after it is accepted', async () => {
  const { mem, writer, price } = setup()
  await price('BTC-PERP', 50_000)
  mem.failNextAppend()
  await assert.rejects(writer.submit({ kind: 'credit', account: 'a', amount: 1000, reason: 'seed' }), /database unavailable/)
  assert.ok(writer.stopped)
  await assert.rejects(writer.submit({ kind: 'credit', account: 'a', amount: 5, reason: 'later' }), /writer stopped/)
  await assert.rejects(price('BTC-PERP', 50_001), /writer stopped/)
  assert.equal(mem.events.length, 0)
})

test('a restarted writer rebuilds balances, positions, funding and resting orders from the store', async () => {
  const { mem, writer, price, clock } = setup()
  await price('BTC-PERP', 50_000)
  await writer.submit({ kind: 'credit', account: 'a', amount: 1000, reason: 'seed' })
  await writer.submit(open('a'))
  const placed = (await writer.submit({ kind: 'place', order: { account: 'a', market: 'BTC-PERP', side: 'long', kind: 'limit', trigger: 45_000, margin: 50, leverage: 5, placedBy: 'user' } })) as Order
  const kept = (await writer.submit({ kind: 'place', order: { account: 'a', market: 'BTC-PERP', side: 'long', kind: 'limit', trigger: 44_000, margin: 50, leverage: 5, placedBy: 'user' } })) as Order
  assert.equal(await writer.submit({ kind: 'cancel', market: 'BTC-PERP', account: 'a', orderId: placed.id }), true)
  clock.t += 3_600_000
  await price('BTC-PERP', 50_000)
  await settleFunding(writer, ['BTC-PERP'])

  const again = createWriter({ markets: MARKETS, store: mem.store, publish: () => {} })
  await again.restore()
  assert.equal(again.venue.state.balances.get('a'), writer.venue.state.balances.get('a'))
  assert.deepEqual([...again.venue.state.orders.keys()], [kept.id])
  const [live] = writer.venue.state.positions.values()
  const [back] = again.venue.state.positions.values()
  assert.ok(live.fundingPaid > 0, 'a lone long pays funding')
  assert.equal(back.margin, live.margin)
  assert.equal(back.fundingPaid, live.fundingPaid)
})

test('a credit reference moves money once, however often it is retried', async () => {
  const { writer, mem } = setup()
  await writer.submit({ kind: 'credit', account: 'a', amount: 100, reason: '99901:0xabc:0' })
  assert.equal(await writer.submit({ kind: 'credit', account: 'a', amount: 100, reason: '99901:0xabc:0' }), false)
  assert.equal(writer.venue.state.balances.get('a'), 100)
  assert.equal(mem.events.length, 1)
})

test('funding: the crowded side pays, a balanced book pays nothing', async () => {
  const { writer, price } = setup()
  await price('BTC-PERP', 50_000)
  for (const a of ['a', 'b']) await writer.submit({ kind: 'credit', account: a, amount: 1000, reason: `seed:${a}` })
  await writer.submit(open('a'))
  assert.ok((await settleFunding(writer, ['BTC-PERP'])).get('BTC-PERP')! > 0)
  await writer.submit(open('b', 'short'))
  assert.equal((await settleFunding(writer, ['BTC-PERP'])).get('BTC-PERP'), 0)
})

test('a market with no price refuses work instead of guessing one', async () => {
  const { writer } = setup()
  await writer.submit({ kind: 'credit', account: 'a', amount: 1000, reason: 'seed' })
  assert.deepEqual(await writer.submit(open('a')), { type: 'rejected', at: 1_000_000, reason: 'no_price' })
})
