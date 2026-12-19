'use client'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { replyToNote } from '../lib/agent.ts'
import type { Project } from '../lib/chart/drawings.ts'
import { price, when } from '../lib/format.ts'
import { addNote, openNote, removeItem, type Note } from '../lib/marks.ts'
import type { Point } from '../lib/read-chart.ts'
import { useSignal } from '../lib/signal.ts'
import { Icon } from './icons.tsx'

/*
 * Notes pinned to candles. React decides what exists; placeNotes decides where it is, on every
 * frame the chart paints, with transforms only.
 */

const GAP = 30
const CHIP_H = 24
/** Levels write their price at the right edge, so chips stay out of it unless their candle is there. */
const GUTTER = 88
const sizes = new WeakMap<Element, { w: number; h: number }>()

/** Text decides the size of a chip or card, and it rarely changes: measured when it does, never per frame. */
function measure(el: HTMLElement | null) {
  if (el) sizes.set(el, { w: el.offsetWidth, h: el.offsetHeight })
}

const move = (el: HTMLElement, x: number, y: number) => (el.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`)

export function placeNotes(layer: HTMLElement, p: Project, height: number) {
  const placed: { x: number; y: number; w: number }[] = []
  for (const el of layer.querySelectorAll<HTMLElement>('.pin')) {
    const x = p.x(+el.dataset.time!)
    const y = p.y(+el.dataset.price!)
    const gone = x === null || y === null || x < 0 || x > p.width || y < 0 || y > height
    el.classList.toggle('gone', gone)
    if (gone) continue
    const [dot, stem, chip] = el.children as unknown as HTMLElement[]
    const { w } = sizes.get(chip) ?? { w: 150 }
    const edge = Math.min(p.width - 4, Math.max(p.width - GUTTER, x + 12))
    const cx = Math.max(4, Math.min(x - 12, edge - w))
    // notes that break downward hang under their price, the others stand above it
    let dir = el.dataset.below ? 1 : -1
    let cy = dir > 0 ? y + GAP : y - GAP - CHIP_H
    const hits = () => placed.some(o => Math.abs(o.y - cy) < CHIP_H + 4 && cx < o.x + o.w + 4 && o.x < cx + w + 4)
    if (cy < 4 || cy > height - CHIP_H - 4) {
      dir = -dir
      cy = dir > 0 ? y + GAP : y - GAP - CHIP_H
    }
    for (let i = 0; i < 6 && hits(); i++) cy += dir * (CHIP_H + 6)
    cy = Math.max(4, Math.min(cy, height - CHIP_H - 4))
    placed.push({ x: cx, y: cy, w })
    move(dot, x, y)
    move(chip, cx, cy)
    const from = cy > y ? y : cy + CHIP_H
    stem.style.transform = `translate3d(${Math.round(x)}px,${Math.round(from)}px,0) scaleY(${Math.max(0, cy > y ? cy - y : y - cy - CHIP_H)})`
  }
  for (const card of layer.querySelectorAll<HTMLElement>('.note-card')) {
    const x = p.x(+card.dataset.time!)
    const y = p.y(+card.dataset.price!)
    if (x === null || y === null) continue
    const { w, h } = sizes.get(card) ?? { w: 288, h: 200 }
    const right = x + 22 + w < p.width
    const left = x - 22 - w > 4
    const cx = right ? x + 22 : left ? x - 22 - w : Math.max(4, (p.width - w) / 2)
    move(card, cx, Math.max(4, Math.min(y - h / 2, height - h - 4)))
  }
}

export function NoteLayer({ notes, market, interval, composer, onPlace, onDone }: {
  notes: Note[]; market: string; interval: string; composer: Point | null; onPlace(): void; onDone(): void
}) {
  const open = useSignal(openNote)
  const current = notes.find(n => n.id === open)
  return (
    <>
      {notes.map(n => <Pin key={n.id} n={n} on={n.id === open} onPlace={onPlace} />)}
      {current && <Card key={current.id} n={current} onPlace={onPlace} />}
      {composer && <Composer key={`${composer.time}:${composer.price}`} at={composer} market={market} interval={interval} onPlace={onPlace} onDone={onDone} />}
    </>
  )
}

function Pin({ n, on, onPlace }: { n: Note; on: boolean; onPlace(): void }) {
  const chip = useRef<HTMLButtonElement>(null)
  const replies = n.comments.length
  useLayoutEffect(() => {
    measure(chip.current)
    onPlace()
  }, [n.title, replies, n.brokenAt, onPlace])
  return (
    <div className={`pin ${n.by} ${on ? 'on' : ''} ${n.brokenAt ? 'broken' : ''}`} data-time={n.at.time} data-price={n.at.price} data-below={n.wrongIf?.close === 'below' ? '1' : undefined}>
      <i className="pin-dot" /><i className="pin-stem" />
      <button ref={chip} className="pin-chip" aria-expanded={on} onClick={() => openNote.set(on ? null : n.id)}>
        <span>{n.title}</span>{replies > 0 && <small>{replies}</small>}
      </button>
    </div>
  )
}

/** Size of a card follows its content, so it is measured again whenever that changes. */
function useCardSize(ref: React.RefObject<HTMLElement | null>, onPlace: () => void) {
  useLayoutEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => {
      measure(el)
      onPlace()
    })
    measure(el)
    onPlace()
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, onPlace])
}

function Card({ n, onPlace }: { n: Note; onPlace(): void }) {
  const ref = useRef<HTMLElement>(null)
  const thread = useRef<HTMLOListElement>(null)
  const [reply, setReply] = useState('')
  const [fresh] = useState(() => n.by === 'agent' && Date.now() - n.createdAt < 1500)
  useCardSize(ref, onPlace)
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight
  }, [n.comments.length])
  return (
    <article ref={ref} className={`note-card ${n.by}`} data-time={n.at.time} data-price={n.at.price} aria-label={`Note: ${n.title}`}>
      <header>
        <b>{n.by === 'agent' ? 'Kestrel' : 'You'}</b><span>{n.interval} · {when(n.createdAt)} UTC</span>
        <button aria-label="Delete note" title="Delete note" onClick={() => removeItem(n.id)}>{Icon.trash}</button>
        <button aria-label="Close note" title="Close" onClick={() => openNote.set(null)}>{Icon.close}</button>
      </header>
      <h3>{n.title}</h3>
      {n.text && n.text !== n.title && <p>{fresh ? n.text.split(' ').map((w, i) => <span key={i} className="word" style={{ animationDelay: `${i * 22}ms` }}>{w} </span>) : n.text}</p>}
      {n.wrongIf && (
        <div className={`wrong ${n.brokenAt ? 'broken' : ''}`}>
          <span>{n.brokenAt ? 'Proved wrong' : 'Wrong if'}</span> {n.interval} closes {n.wrongIf.close} <b className="num">{price(n.market, n.wrongIf.price)}</b>
        </div>
      )}
      {n.comments.length > 0 && (
        <ol ref={thread} className="thread">
          {n.comments.map(c => <li key={c.id} className={c.by}><b>{c.by === 'agent' ? 'Kestrel' : 'You'}</b><time>{when(c.at)}</time><p>{c.text}</p></li>)}
        </ol>
      )}
      <form onSubmit={e => { e.preventDefault(); replyToNote(n, reply); setReply('') }}>
        <input value={reply} maxLength={280} placeholder="Comment" aria-label="Comment on this note" onChange={e => setReply(e.target.value)} />
        <button aria-label="Send comment" disabled={!reply.trim()}>{Icon.send}</button>
      </form>
    </article>
  )
}

function Composer({ at, market, interval, onPlace, onDone }: { at: Point; market: string; interval: string; onPlace(): void; onDone(): void }) {
  const ref = useRef<HTMLFormElement>(null)
  const [text, setText] = useState('')
  useCardSize(ref, onPlace)
  function save() {
    const clean = text.trim()
    if (!clean) return
    const first = clean.split('\n')[0]
    const title = first.length > 40 ? `${first.slice(0, 37).replace(/[\s.,;:]+$/, '')}...` : first
    addNote('user', market, interval, { at, title, text: clean, basis: 'manual' })
    onDone()
  }
  return (
    <form ref={ref} className="note-card user compose" data-time={at.time} data-price={at.price} onSubmit={e => { e.preventDefault(); save() }}>
      <header><b>Your note</b><span className="num">{price(market, at.price)}</span><button type="button" aria-label="Cancel" onClick={onDone}>{Icon.close}</button></header>
      <textarea autoFocus rows={3} maxLength={280} value={text} placeholder="What do you see here?" aria-label="Note" onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') onDone(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save() }} />
      <button className="btn" disabled={!text.trim()}>Pin note</button>
    </form>
  )
}
