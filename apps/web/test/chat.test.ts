import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BIG_CAPS } from '@kastrel/paper-engine'
import { INDICATORS } from '../src/lib/chart/indicators.ts'
import { commandOf, understand } from '../src/lib/chat.ts'
import { fibSteps } from '../src/lib/read-chart.ts'
import { EXAMPLES } from '../src/lib/words.ts'

const kind = (s: string) => understand(s).kind

test('without Claude, the examples in Help that rules can answer still are', () => {
  assert.deepEqual(EXAMPLES.map(kind), ['order', 'wrong', 'unknown', 'news', 'go', 'last', 'fib', 'indicator'])
})

test('plain questions in two languages', () => {
  assert.equal(kind('read this chart'), 'read')
  assert.equal(kind('tolong analisa'), 'read')
  assert.equal(kind('ada berita apa?'), 'news')
  assert.equal(kind('saldo saya'), 'account')
  assert.equal(kind('help'), 'help')
  assert.equal(kind('?'), 'help')
  assert.equal(kind('What can you do?'), 'help')
  assert.equal(kind('clear your drawings'), 'clear')
  assert.equal(kind('buy 100 of btc'), 'order')
  assert.equal(kind('tell me a joke'), 'unknown')
})

test('words are explained, not acted on', () => {
  for (const q of ['what is RBS?', 'What does CHoCH mean', 'explain fib', 'what is a stop loss', 'apa itu liquidation', 'what\u2019s leverage']) assert.equal(kind(q), 'explain', q)
  const rsi = understand('what is RSI')
  assert.ok(rsi.kind === 'explain' && /70/.test(rsi.text))
})

test('indicators switch on and off by name', () => {
  assert.deepEqual(understand('add bollinger'), { kind: 'indicator', id: 'bollinger', on: true })
  assert.deepEqual(understand('hide the RSI please'), { kind: 'indicator', id: 'rsi', on: false })
  assert.deepEqual(understand('auto fib'), { kind: 'indicator', id: 'fib', on: true })
  // each one can be asked for by the name in the menu
  for (const i of INDICATORS) for (const f of [understand, commandOf]) assert.deepEqual(f(`show ${i.name}`), { kind: 'indicator', id: i.id, on: true }, i.name)
})

test('a coin or an interval moves the chart', () => {
  assert.deepEqual(understand('eth 4h'), { kind: 'go', coin: 'ETH', interval: '4h', read: false })
  assert.deepEqual(understand('analyze solana'), { kind: 'go', coin: 'SOL', interval: undefined, read: true })
  assert.deepEqual(understand('15m'), { kind: 'go', coin: undefined, interval: '15m', read: false })
})

test('only a plain command skips Claude', () => {
  for (const c of ['read this chart', 'read ETH on 1h', 'SOL 4h', '15m', 'draw a fib', 'Hide volume', 'clear', 'clear your drawings', 'help', '?', 'baca eth 1h', 'tolong analisa', 'hapus', 'buka SOL di 4h']) assert.ok(commandOf(c), c)
  for (const q of ['is RSI high?', 'why is volume low', 'will BTC go up', 'show RSI and MACD', 'compare btc and eth', 'read btc and tell me the trend', 'buy btc', 'what is a CHoCH?', 'remove my stop', 'close my eth', 'draw a fib from 44000 to 46000', 'hello', 'set an alert at 1h low', 'berita apa hari ini']) assert.equal(commandOf(q), null, q)
})

test('the fib runs from where the move started', () => {
  const H = 3_600_000
  const candles = Array.from({ length: 60 }, (_, i) => { const c = i < 50 ? 100 + i : 150 - (i - 50); return { t: i * H, o: c, h: c + 0.5, l: c - 0.5, c, v: 1 } })
  const a = { market: BIG_CAPS.BTC, interval: '1h' as const, barMs: H, now: 61 * H }
  const steps = fibSteps({ ...a, candles })
  assert.deepEqual(steps.map(s => s.tool), ['draw_on_chart', 'write_note', 'say'])
  const [d, n] = steps
  assert.ok(d.tool === 'draw_on_chart' && d.input.points[0].price === 99.5 && d.input.points[1].price === 150.5)
  assert.ok(n.tool === 'write_note' && n.input.text.length <= 280 && n.input.title.length <= 40 && n.input.wrong_if?.close === 'below')
  assert.deepEqual(fibSteps({ ...a, candles: candles.map(c => ({ ...c, o: 100, h: 100.1, l: 99.9, c: 100 })) }).map(s => s.tool), ['say'])
})
