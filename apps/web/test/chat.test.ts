import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BIG_CAPS } from '@kestrel/paper-engine'
import { INDICATORS } from '../src/lib/chart/indicators.ts'
import { understand } from '../src/lib/chat.ts'
import { fibSteps } from '../src/lib/read-chart.ts'

const kind = (s: string) => understand(s).kind

test('every example in Help is understood', async () => {
  // EXAMPLES lives beside browser code, so the list is read from the source
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/lib/agent.ts', import.meta.url), 'utf8')
  const list = JSON.parse(src.match(/EXAMPLES = (\[.*\])/)![1].replaceAll("'", '"')) as string[]
  assert.deepEqual(list.map(kind), ['wrong', 'news', 'fib', 'indicator', 'account', 'last', 'go'])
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
  for (const i of INDICATORS) assert.deepEqual(understand(`show ${i.name}`), { kind: 'indicator', id: i.id, on: true }, i.name)
})

test('a coin or an interval moves the chart', () => {
  assert.deepEqual(understand('eth 4h'), { kind: 'go', coin: 'ETH', interval: '4h', read: false })
  assert.deepEqual(understand('analyze solana'), { kind: 'go', coin: 'SOL', interval: undefined, read: true })
  assert.deepEqual(understand('15m'), { kind: 'go', coin: undefined, interval: '15m', read: false })
})

test('the fib runs from where the move started, and says it proves nothing', () => {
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
