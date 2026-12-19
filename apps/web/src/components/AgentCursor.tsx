'use client'
import { useLayoutEffect, useRef } from 'react'
import { cursor } from '../lib/agent.ts'
import { useSignal } from '../lib/signal.ts'
import { now } from '../lib/view.ts'

/** Shows where Kestrel is working, so nothing on the screen changes without a visible cause. */
export function AgentCursor() {
  const c = useSignal(cursor)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    if (!c) return void el.classList.remove('on')
    let at = c.at ? now.stage?.clientXY(c.at) ?? null : null
    if (!at) {
      const r = document.querySelector(`[data-agent-target="${c.target}"]`)?.getBoundingClientRect()
      if (!r) return void el.classList.remove('on')
      at = { x: r.left + Math.min(r.width / 2, 120), y: r.top + r.height / 2 }
    }
    const first = !el.classList.contains('on')
    // the first appearance fades in where it is needed instead of flying in from a corner
    if (first) el.style.transition = 'opacity .2s'
    el.style.transform = `translate3d(${Math.round(at.x)}px,${Math.round(at.y)}px,0)`
    if (first) void el.offsetWidth
    el.style.transition = ''
    el.classList.add('on')
  }, [c])
  return (
    <div ref={ref} className="agent-cursor" aria-hidden="true">
      <svg viewBox="0 0 18 18" width="20" height="20"><path d="M2.5 2l12.5 6.2-5.2 1.5L7.2 15z" fill="#ff6a3d" stroke="#0a0f14" strokeWidth="1.2" strokeLinejoin="round" /></svg>
      <span>Kestrel</span>
    </div>
  )
}
