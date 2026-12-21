import type { Candle } from '@kastrel/market'
import { price } from './format.ts'
import { verdict, type DrawInput, type NoteInput, type Point, type WrongIf } from './read-chart.ts'
import { saved } from './saved.ts'
import { signal } from './signal.ts'

/*
 * Everything written on the charts: the user's drawings and notes, and Kastrel's. Kept in this
 * browser. Kastrel's marks belong to the interval they were read on; the user's show on all of them.
 */

export type By = 'agent' | 'user'
export type Tone = DrawInput['tone']

export interface Mark {
  id: string
  by: By
  market: string
  interval: string
  kind: DrawInput['kind']
  points: Point[]
  label: string
  tone: Tone
  basis: string
  createdAt: number
}

export interface Comment { id: string; by: By; text: string; at: number }

export interface Note {
  id: string
  by: By
  market: string
  interval: string
  at: Point
  title: string
  text: string
  basis: string
  wrongIf?: WrongIf
  /** when a candle closed past wrongIf */
  brokenAt?: number
  createdAt: number
  comments: Comment[]
}

interface Board { marks: Mark[]; notes: Note[] }

const KEY = 'kastrel.marks.v1'
const MAX_NOTES = 200
const MAX_COMMENTS = 30

export const board = signal<Board>({ marks: [], notes: [] })
export const openNote = signal<string | null>(null)
/** what the pointer or the agent has selected on the canvas */
export const selected = signal<string | null>(null)
/** set when the board could not be read or written, so a lost note is never a silent one */
export const boardError = signal<string | null>(null)

const newId = (p: string) => `${p}${crypto.randomUUID().slice(0, 8)}`

export function loadBoard() {
  try {
    const raw = saved(KEY)
    if (raw) board.set(JSON.parse(raw) as Board)
  } catch (e) {
    console.error(e)
    boardError.set('Your saved notes could not be read in this browser.')
  }
}

function change(fn: (b: Board) => Board) {
  board.update(fn)
  try {
    localStorage.setItem(KEY, JSON.stringify(board.get()))
    boardError.set(null)
  } catch (e) {
    console.error(e)
    boardError.set('This browser has no room left, so new notes will be gone after a reload.')
  }
}

export const visible = (x: { by: By; market: string; interval: string }, market: string, interval: string) =>
  x.market === market && (x.by === 'user' || x.interval === interval)

export function addMark(by: By, market: string, interval: string, input: DrawInput): Mark {
  const m: Mark = { id: newId('d'), by, market, interval, ...input, createdAt: Date.now() }
  change(b => ({ ...b, marks: [...b.marks, m] }))
  return m
}

export function addNote(by: By, market: string, interval: string, input: NoteInput): Note {
  const n: Note = {
    id: newId('n'), by, market, interval, at: input.at, title: input.title, text: input.text, basis: input.basis,
    wrongIf: input.wrong_if, createdAt: Date.now(), comments: [],
  }
  change(b => ({ ...b, notes: [...b.notes, n].slice(-MAX_NOTES) }))
  return n
}

export function comment(noteId: string, by: By, text: string) {
  const c: Comment = { id: newId('c'), by, text: text.slice(0, 280), at: Date.now() }
  change(b => ({ ...b, notes: b.notes.map(n => (n.id === noteId ? { ...n, comments: [...n.comments, c].slice(-MAX_COMMENTS) } : n)) }))
}

export function removeItem(id: string) {
  change(b => ({ marks: b.marks.filter(m => m.id !== id), notes: b.notes.filter(n => n.id !== id) }))
  if (openNote.get() === id) openNote.set(null)
  if (selected.get() === id) selected.set(null)
}

/** A new read replaces Kastrel's old one on the same view. A note the user replied to is kept. */
export function clearAgent(market: string, interval: string) {
  const old = (x: { by: By; market: string; interval: string }) => x.by === 'agent' && x.market === market && x.interval === interval
  change(b => ({ marks: b.marks.filter(m => !old(m)), notes: b.notes.filter(n => !old(n) || n.comments.some(c => c.by === 'user')) }))
  if (!board.get().notes.some(n => n.id === openNote.get())) openNote.set(null)
}

export function clearAll(market: string) {
  change(b => ({ marks: b.marks.filter(m => m.market !== market), notes: b.notes.filter(n => n.market !== market) }))
  openNote.set(null)
  selected.set(null)
}

/** Run on closed candles: Kastrel comments under its own note when a close proves it wrong. */
export function checkNotes(market: string, interval: string, closed: Candle[], barMs: number) {
  for (const n of board.get().notes) {
    if (n.by !== 'agent' || n.market !== market || n.interval !== interval || n.brokenAt !== undefined) continue
    for (const c of closed) {
      const text = verdict(n, c, barMs, market, interval)
      if (!text) continue
      change(b => ({ ...b, notes: b.notes.map(x => (x.id === n.id ? { ...x, brokenAt: c.t + barMs } : x)) }))
      comment(n.id, 'agent', text)
      break
    }
  }
}

/** What Kastrel answers under its own note: where the note stands against the price now. */
export function standing(n: Note, last: number): string {
  const px = (x: number) => price(n.market, x)
  if (n.brokenAt !== undefined) return `This note is already wrong, so do not lean on it. Price is ${px(last)} now. Ask for a new read.`
  if (!n.wrongIf) return `Price is ${px(last)} now. This note has no line that would prove it wrong.`
  const gap = (Math.abs(last - n.wrongIf.price) / last) * 100
  return `Still standing. Price is ${px(last)}, ${gap.toFixed(2)}% from ${px(n.wrongIf.price)}. A ${n.interval} close ${n.wrongIf.close} that proves me wrong.`
}
