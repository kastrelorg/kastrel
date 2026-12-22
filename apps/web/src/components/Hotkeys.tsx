'use client'
import { useEffect, useRef } from 'react'
import { readNow } from '../lib/agent.ts'
import { INTERVALS } from '../lib/live.ts'
import { signal, useSignal } from '../lib/signal.ts'
import { ticket, tool, view, type Tool } from '../lib/view.ts'
import { Icon } from './icons.tsx'

export const keysOpen = signal(false)

const DRAW: Record<string, [Tool, string]> = {
  t: ['trendline', 'Trend line'], h: ['level', 'Horizontal line'], z: ['zone', 'Zone'], f: ['fib', 'Fib retracement'], n: ['note', 'Note'], a: ['alert', 'Price alert'],
}

const LIST: [string, [string, string][]][] = [
  ['Chart', [['1 to 6', '1m to 1D'], ...Object.entries(DRAW).map(([k, [, name]]) => [k.toUpperCase(), name] as [string, string]), ['Delete', 'Remove what is selected'], ['Esc', 'Put the tool down']]],
  ['Order ticket', [['B', 'Long side'], ['S', 'Short side'], ['M', 'Margin'], ['L', 'Stop']]],
  ['Kastrel', [['R', 'Read this chart'], ['/', 'Write in the chat'], ['?', 'This list']]],
]

const focus = (target: string) => document.querySelector<HTMLInputElement>(`[data-agent-target="${target}"] input, input[data-agent-target="${target}"]`)?.focus()

/** No key sends an order: a slip of the finger should never cost anything. */
function press(k: string): boolean {
  const i = '123456'.indexOf(k)
  if (i >= 0) view.update(v => ({ ...v, interval: INTERVALS[i] }))
  else if (DRAW[k]) tool.update(t => (t === DRAW[k][0] ? 'cursor' : DRAW[k][0]))
  else if (k === 'b' || k === 's') ticket.update(t => ({ ...t, side: k === 'b' ? 'long' : 'short' }))
  else if (k === 'm') focus('order.margin')
  else if (k === 'l') focus('order.sl')
  else if (k === '/') focus('chat.input')
  else if (k === 'r') void readNow()
  else if (k === '?') keysOpen.update(o => !o)
  else return false
  return true
}

export function Hotkeys() {
  const open = useSignal(keysOpen)
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open && !box.current?.open) box.current?.showModal()
    if (!open && box.current?.open) box.current.close()
  }, [open])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.key.length !== 1) return
      if ((e.target as HTMLElement).closest('input, textarea, select')) return
      // an open dialog keeps its keys, apart from the one that closes this list
      if (document.querySelector('dialog[open]') && e.key !== '?') return
      if (press(e.key.toLowerCase())) e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return (
    <dialog ref={box} className="dialog keys-dialog" aria-label="Keyboard shortcuts" onClose={() => keysOpen.set(false)} onClick={e => { if (e.target === box.current) keysOpen.set(false) }}>
      <div className="dialog-in">
        <header><h2>Keyboard shortcuts</h2><button aria-label="Close" onClick={() => keysOpen.set(false)}>{Icon.close}</button></header>
        <div className="keys">{LIST.map(([name, keys]) => (
          <section key={name}><h3>{name}</h3><dl>{keys.map(([k, what]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}</dl></section>
        ))}</div>
        <p className="fine">No key sends an order.</p>
      </div>
    </dialog>
  )
}
