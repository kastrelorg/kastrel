'use client'
import { useEffect, useLayoutEffect, useState } from 'react'
import { surprise, type EconEvent, type Impact, type Marker } from '@kestrel/market'
import type { Project } from '../lib/chart/drawings.ts'
import { duration, when } from '../lib/format.ts'
import { Icon } from './icons.tsx'

/** A globe on the time axis for every candle with a macro release in it, past or still to come. */

const CARD_W = 264
const APART = 24
const RANK: Record<Impact, number> = { high: 3, medium: 2, low: 1, holiday: 0 }

export function placeNews(layer: HTMLElement, p: Project, height: number) {
  // zoomed out, a week of releases lands within a few pixels: those share the first one's globe
  let lead: { el: HTMLElement; x: number; n: number; impact: Impact; times: string[] } | null = null
  const settle = () => {
    if (!lead) return
    // while the chart is dragged the groups stay the same, and writing them again would cost a layout
    const times = lead.times.join(',')
    if (lead.el.dataset.times === times) return
    lead.el.dataset.times = times
    lead.el.dataset.impact = lead.impact
    lead.el.querySelector('small')!.textContent = lead.n > 1 ? String(lead.n) : ''
  }
  for (const el of layer.querySelectorAll<HTMLElement>('.news')) {
    const x = p.x(+el.dataset.time!)
    const near = lead !== null && x !== null && x - lead.x < APART
    const gone = x === null || x < 8 || x > p.width - 8 || near
    el.classList.toggle('gone', gone)
    const impact = el.dataset.base as Impact
    if (near) {
      lead!.n += +el.dataset.n!
      lead!.times.push(el.dataset.time!)
      if (RANK[impact] > RANK[lead!.impact]) lead!.impact = impact
    }
    if (gone) continue
    settle()
    lead = { el, x, n: +el.dataset.n!, impact, times: [el.dataset.time!] }
    el.style.transform = `translate3d(${Math.round(x) - 11}px,${height - 26}px,0)`
  }
  settle()
  const card = layer.querySelector<HTMLElement>('.news-card')
  const x = card && p.x(+card.dataset.time!)
  if (card && x !== null) {
    card.classList.toggle('gone', x < 8 || x > p.width - 8)
    card.style.maxHeight = `${Math.min(260, height - 40)}px`
    card.style.transform = `translate3d(${Math.round(Math.max(4, Math.min(x - CARD_W / 2, p.width - CARD_W - 4)))}px,${height - 32}px,0) translateY(-100%)`
  }
}

export function NewsLayer({ markers, onPlace }: { markers: Marker[]; onPlace(): void }) {
  const [open, setOpen] = useState<number[]>([])
  const shown = markers.filter(m => open.includes(m.time / 1000)).flatMap(m => m.events)
  useLayoutEffect(() => onPlace(), [open, markers, onPlace])
  useEffect(() => {
    if (!open.length) return
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.news, .news-card')) setOpen([]) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen([]) }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <>
      {markers.map(x => {
        const time = x.time / 1000
        return (
          <button key={time} className={`news ${x.upcoming ? 'next' : ''}`} data-time={time} data-base={x.impact} data-n={x.events.length} aria-expanded={open[0] === time}
            aria-label={`${x.events.map(e => e.title).join(', ')}, ${x.upcoming ? 'upcoming' : 'released'}`}
            onClick={e => setOpen(open[0] === time ? [] : (e.currentTarget.dataset.times ?? String(time)).split(',').map(Number))}>
            {Icon.globe}<small />
          </button>
        )
      })}
      {shown.length > 0 && <div className="news-card" data-time={open[0]} role="dialog" aria-label="Economic releases">{shown.map(e => <Release key={e.id} e={e} />)}</div>}
    </>
  )
}

function Release({ e }: { e: EconEvent }) {
  const left = e.at - Date.now()
  const s = surprise(e)
  return (
    <div className="release">
      <header><span className={`imp ${e.impact}`}>{e.impact}</span><b>{e.country} {e.title}</b></header>
      <p>{when(e.at)} UTC{left > 0 ? `, in ${duration(left)}` : ''}</p>
      <dl>
        <div><dt>Actual</dt><dd className={s?.dir === 'above' ? 'up' : s?.dir === 'below' ? 'down' : 'mute'} title={e.actual || left > 0 ? undefined : 'This calendar does not carry the released number'}>{e.actual?.raw ?? (left > 0 ? 'Not yet' : 'No data')}</dd></div>
        <div><dt>Forecast</dt><dd>{e.forecast?.raw ?? 'None'}</dd></div>
        <div><dt>Previous</dt><dd>{e.previous?.raw ?? 'None'}</dd></div>
      </dl>
    </div>
  )
}
