'use client'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, type CSSProperties } from 'react'
import { access } from '../lib/account.ts'
import { chartSettled, opened } from '../lib/intro.ts'
import { useSignal } from '../lib/signal.ts'

const LEAST = 1150 // the build-up in ms: a fast load still shows all of it
const MOST = 6000 // past this the screen below explains the wait better than a logo can

// a candle on each point of the mark, as [x, middle, height]
const BARS = [[14, 74, 20], [28, 63, 26], [42, 50, 18], [56, 38, 24], [70, 50, 20], [84, 63, 26], [98, 74, 20]]

/** Shown once, on the way into the app: candles climb to a peak, the peak opens its wings, and the mark flies to the top bar. */
export function Intro() {
  const gone = useSignal(opened)
  const root = useRef<HTMLDivElement>(null)
  const path = usePathname()

  useEffect(() => {
    const el = root.current
    if (!el) return
    // the animation runs from the first paint, before any of this code has loaded
    const played = Number(el.querySelector('.intro-bob')!.getAnimations()[0]?.currentTime ?? LEAST)
    const start = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      const ready = access.get() !== 'loading' && (path !== '/app' || chartSettled.get())
      clearTimeout(timer)
      timer = setTimeout(leave, (ready ? LEAST : MOST) - played - (performance.now() - start))
    }
    const off = [access.subscribe(check), chartSettled.subscribe(check)]
    const stop = () => {
      clearTimeout(timer)
      for (const fn of off) fn()
    }
    function leave() {
      stop()
      void land(el!).finally(() => opened.set(true))
    }
    check()
    return stop
  }, [path])

  if (gone) return null
  return (
    <div className="intro" ref={root} role="status" aria-label="Opening Kastrel">
      <div className="intro-back" />
      <div className="intro-mark" aria-hidden="true">
        <div className="intro-bars">
          {BARS.map(([x, y, h], i) => <i key={x} style={{ '--x': `${x}px`, '--y': `${y}px`, '--h': `${h}px`, '--i': i } as CSSProperties} />)}
        </div>
        <div className="intro-bob"><Wing side="left" /><Wing side="right" /></div>
        <i className="intro-ping" />
        <i className="intro-dot" />
      </div>
      <p>Still connecting</p>
    </div>
  )
}

/** Half of the mark, cut at the peak, so each side can beat. */
const Wing = ({ side }: { side: 'left' | 'right' }) => (
  <svg className={`wing ${side}`} viewBox="0 0 32 32">
    <defs><linearGradient id={`wing-${side}`} gradientUnits="userSpaceOnUse" x1="0" y1="8.45" x2="0" y2="21.6"><stop offset="0" stopColor="#ffdcae" /><stop offset="1" stopColor="#e08a33" /></linearGradient></defs>
    <path d={side === 'left' ? 'M3 20 13.5 9.5A3.5 3.5 0 0 1 16 8.45V13L7.2 21.6Z' : 'M29 20 18.5 9.5A3.5 3.5 0 0 0 16 8.45V13L24.8 21.6Z'} fill={`url(#wing-${side})`} />
    <circle cx="16" cy="10.72" r="2.25" fill={`url(#wing-${side})`} />
  </svg>
)

/** Levels the wings and puts the mark exactly where the top bar draws it, while the app shows from behind. */
async function land(el: HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return el.animate({ opacity: [1, 0] }, { duration: 120, fill: 'forwards' }).finished
  const mark = el.querySelector<HTMLElement>('.intro-mark')!
  const logo = document.querySelector<SVGElement>('.brand svg')
  el.classList.add('leaving')
  // from wherever the beat is, so nothing jumps
  for (const part of mark.querySelectorAll<HTMLElement>('.wing, .intro-bob')) {
    const now = getComputedStyle(part).transform
    part.style.animation = 'none'
    part.animate({ transform: [now, 'none'] }, { duration: 200, easing: 'ease-out' })
  }
  const from = mark.getBoundingClientRect()
  const to = logo?.getBoundingClientRect() ?? from
  if (logo) logo.style.visibility = 'hidden'
  const flight = mark.animate({
    transform: ['none', `translate(${to.x + to.width / 2 - from.x - from.width / 2}px, ${to.y + to.height / 2 - from.y - from.height / 2}px) scale(${to.width / from.width})`],
  }, { duration: 520, easing: 'cubic-bezier(.6, 0, .1, 1)', fill: 'forwards' })
  const fade = el.querySelector('.intro-back')!.animate({ opacity: [1, 0] }, { duration: 340, delay: 150, fill: 'forwards' })
  await Promise.all([flight.finished, fade.finished])
  if (logo) logo.style.visibility = ''
}
