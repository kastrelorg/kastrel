'use client'
import { useState, type ReactNode } from 'react'
import { price } from '../lib/format.ts'
import { board, openNote, selected, visible, type Mark } from '../lib/marks.ts'
import { useSignal } from '../lib/signal.ts'
import { marketId, showMarks, view } from '../lib/view.ts'
import { Icon } from './icons.tsx'

const PLAIN: Record<Mark['kind'], string> = { level: 'Line', zone: 'Zone', trendline: 'Trend line', bos: 'BOS', choch: 'CHoCH', rbs: 'RBS', sbr: 'SBR', fvg: 'FVG', fib: 'Fib', label: 'Label' }
const iconOf = (k: Mark['kind']) => (k === 'trendline' ? Icon.trend : k === 'fib' ? Icon.fib : k === 'zone' || k === 'fvg' ? Icon.zone : k === 'bos' || k === 'choch' ? Icon.chart : Icon.level)

interface Leaf { id: string; name: string; icon: ReactNode; price: number; note: boolean; off: boolean }

/** Everything on the chart as a list, so a drawing can be found by name and not only by its line. */
export function ChartTree() {
  const { coin, interval } = useSignal(view)
  const b = useSignal(board)
  const sel = useSignal(selected)
  const open = useSignal(openNote)
  const [shown, setShown] = useState(false)
  const [folded, setFolded] = useState<string[]>([])
  const market = marketId(coin)

  const here = <T extends { by: 'agent' | 'user'; market: string; interval: string }>(xs: T[]) => xs.filter(x => visible(x, market, interval))
  const marks = here(b.marks).map(m => ({ by: m.by, id: m.id, name: m.label || PLAIN[m.kind], icon: iconOf(m.kind), price: m.points[0].price, note: false, off: false }))
  const notes = here(b.notes).map(n => ({ by: n.by, id: n.id, name: n.title, icon: Icon.note, price: n.at.price, note: true, off: n.brokenAt !== undefined }))
  const groups: { name: string; leaves: Leaf[] }[] = [
    { name: 'Structure', leaves: marks.filter(x => x.by === 'agent') },
    { name: 'Notes', leaves: notes.filter(x => x.by === 'agent') },
    { name: 'Yours', leaves: [...marks, ...notes].filter(x => x.by === 'user') },
  ].filter(g => g.leaves.length)

  function pick(l: Leaf) {
    showMarks.set(true)
    if (l.note) openNote.set(open === l.id ? null : l.id)
    else selected.set(sel === l.id ? null : l.id)
  }

  if (!groups.length) return null
  return (
    <section className={`tree ${shown ? 'scroll open' : ''}`} aria-label="On this chart">
      <button className="fold root" aria-expanded={shown} onClick={() => setShown(!shown)}>{Icon.fold}<span>On this chart</span><small>{groups.reduce((n, g) => n + g.leaves.length, 0)}</small></button>
      {shown && groups.map(g => {
        const shut = folded.includes(g.name)
        return (
          <div key={g.name}>
            <button className="fold" aria-expanded={!shut} onClick={() => setFolded(shut ? folded.filter(x => x !== g.name) : [...folded, g.name])}>{Icon.fold}<span>{g.name}</span><small>{g.leaves.length}</small></button>
            {!shut && (
              <ul>{g.leaves.map(l => (
                <li key={l.id}><button className={l.off ? 'off' : ''} aria-pressed={l.id === (l.note ? open : sel)} title={l.off ? `${l.name}: proved wrong` : l.name} onClick={() => pick(l)}>{l.icon}<span>{l.name}</span><small>{price(market, l.price)}</small></button></li>
              ))}</ul>
            )}
          </div>
        )
      })}
    </section>
  )
}
