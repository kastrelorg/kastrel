import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hyperliquidFeed, type WsLike } from '../src/feed.ts'

class FakeWs implements WsLike {
  static all: FakeWs[] = []
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  url: string
  constructor(url: string) {
    this.url = url
    FakeWs.all.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.onclose?.()
  }
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) })
  }
}

test('without a mids handler the slow allMids channel is not subscribed', t => {
  FakeWs.all = []
  const feed = hyperliquidFeed(['ETH'], { ctx: () => {} }, { WebSocketImpl: FakeWs, delay: () => {} })
  t.after(() => feed.stop())
  FakeWs.all[0].onopen!()
  assert.deepEqual(FakeWs.all[0].sent.map(s => JSON.parse(s).subscription.type), ['activeAssetCtx'], 'only what has a handler')
})

test('subscribes on open, parses every channel, reconnects with backoff and resubscribes', t => {
  FakeWs.all = []
  const got: Record<string, unknown[]> = { mids: [], ctx: [], book: [], trades: [] }
  const waits: number[] = []
  const later: (() => void)[] = []
  const feed = hyperliquidFeed(['BTC'], {
    mids: m => got.mids.push(m.get('BTC')),
    ctx: (coin, c) => got.ctx.push([coin, c.mark, c.mid, c.funding]),
    book: (coin, b) => got.book.push([coin, b.bids[0], b.asks[0]]),
    trades: (coin, list) => got.trades.push([coin, list[0]]),
  }, {
    WebSocketImpl: FakeWs,
    delay: (fn, ms) => {
      waits.push(ms)
      later.push(fn)
    },
  })
  t.after(() => feed.stop()) // or a failed assertion leaves the ping timer running and the run hangs

  const ws = FakeWs.all[0]
  ws.onopen!()
  const subs = ws.sent.map(s => JSON.parse(s).subscription.type)
  assert.deepEqual(subs, ['allMids', 'l2Book', 'trades', 'activeAssetCtx'], 'no candle handler, no candle subscription')

  ws.push('allMids', { mids: { BTC: '44800.5' } })
  // shape copied from a live message
  ws.push('activeAssetCtx', { coin: 'BTC', ctx: { funding: '0.0000125', openInterest: '100', prevDayPx: '44000', dayNtlVlm: '1', premium: '0.0001', oraclePx: '44799', markPx: '44801', midPx: '44800.5', impactPxs: ['44800', '44801'], dayBaseVlm: '1' } })
  ws.push('l2Book', { coin: 'BTC', time: 1, levels: [[{ px: '44800', sz: '2.5', n: 3 }], [{ px: '44801', sz: '1', n: 1 }]] })
  ws.push('trades', [{ coin: 'BTC', side: 'A', px: '44800', sz: '0.1', time: 7 }])
  assert.deepEqual(got.mids, [44800.5])
  assert.deepEqual(got.ctx, [['BTC', 44801, 44800.5, 0.0000125]])
  assert.deepEqual(got.book, [['BTC', { price: 44800, size: 2.5 }, { price: 44801, size: 1 }]])
  assert.deepEqual(got.trades, [['BTC', { side: 'sell', price: 44800, size: 0.1, time: 7 }]])
  assert.ok(feed.lastMessageAt > 0)

  ws.close()
  later.shift()!()
  FakeWs.all[1].close()
  later.shift()!()
  assert.deepEqual(waits, [1000, 2000])
  const again = FakeWs.all[2]
  again.onopen!()
  assert.equal(again.sent.length, 4, 'a new socket resubscribes to everything')

  feed.stop()
  assert.equal(later.length, 0, 'a stopped feed does not come back')
})
