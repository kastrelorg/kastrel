import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Candle } from '@kastrel/market'

const store = new Map<string, string>()
globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as unknown as Storage
const { addMark, addNote, board, boardError, checkNotes, clearAgent, comment, loadBoard, standing, visible } = await import('../src/lib/marks.ts')

const M = 'BTC-PERP'
const BAR = 900_000
const at = { time: 1_800_000_000, price: 50_000 }
const draft = { at, title: 'Support', text: 'Held twice.', basis: 'lvl-1', wrong_if: { close: 'below' as const, price: 49_500 } }
const closing = (c: number, t = Date.now()): Candle => ({ t, o: c, h: c, l: c, c, v: 1 })

beforeEach(() => {
  store.clear()
  board.set({ marks: [], notes: [] })
})

test('Kastrel comments once, on the first close that proves its note wrong', () => {
  const n = addNote('agent', M, '15m', draft)
  checkNotes(M, '15m', [closing(49_900)], BAR)
  assert.equal(board.get().notes[0].comments.length, 0)
  checkNotes(M, '15m', [closing(49_400), closing(49_300)], BAR)
  checkNotes(M, '15m', [closing(49_200)], BAR)
  const now = board.get().notes.find(x => x.id === n.id)!
  assert.equal(now.comments.length, 1)
  assert.match(now.comments[0].text, /This read was wrong/)
  assert.ok(now.brokenAt)
  assert.match(standing(now, 49_200), /already wrong/)
})

test('a note is judged only on its own market and interval, and never on the past', () => {
  addNote('agent', M, '15m', draft)
  checkNotes('ETH-PERP', '15m', [closing(1)], BAR)
  checkNotes(M, '1h', [closing(1)], BAR * 4)
  checkNotes(M, '15m', [closing(1, Date.now() - 2 * BAR)], BAR)
  assert.equal(board.get().notes[0].brokenAt, undefined)
})

test('a new read clears the old one but keeps what the user wrote and answered', () => {
  addMark('agent', M, '15m', { kind: 'level', points: [at], label: 'S', tone: 'support', basis: 'x' })
  addMark('user', M, '15m', { kind: 'level', points: [at], label: '', tone: 'neutral', basis: 'manual' })
  addNote('agent', M, '15m', draft)
  const answered = addNote('agent', M, '15m', draft)
  comment(answered.id, 'user', 'why?')
  const mine = addNote('user', M, '15m', draft)
  const other = addNote('agent', M, '1h', draft)
  clearAgent(M, '15m')
  assert.deepEqual(board.get().marks.map(m => m.by), ['user'])
  assert.deepEqual(board.get().notes.map(n => n.id), [answered.id, mine.id, other.id])
})

test('user notes show on every interval, Kastrel notes only where they were read', () => {
  assert.ok(visible({ by: 'user', market: M, interval: '15m' }, M, '4h'))
  assert.ok(!visible({ by: 'agent', market: M, interval: '15m' }, M, '4h'))
})

test('a board that cannot be read says so instead of looking empty', () => {
  store.set('kastrel.marks.v1', '{broken')
  const error = console.error
  console.error = () => {}
  loadBoard()
  console.error = error
  assert.match(boardError.get()!, /could not be read/)
})

test('notes saved under the old name are still there, and the new save wins from then on', () => {
  store.clear()
  store.set('kestrel.marks.v1', JSON.stringify({ marks: [], notes: [{ id: 'n1', by: 'user', market: M, interval: '15m', at, title: 'Mine', text: '', basis: '', createdAt: 1, comments: [] }] }))
  loadBoard()
  assert.equal(board.get().notes[0]!.title, 'Mine')
  store.set('kastrel.marks.v1', JSON.stringify({ marks: [], notes: [] }))
  loadBoard()
  assert.equal(board.get().notes.length, 0)
})
