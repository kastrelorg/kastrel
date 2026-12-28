import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, PrimitiveHoveredItem, PrimitivePaneViewZOrder, Time,
} from 'lightweight-charts'
import { FIB, FIB_TARGETS, FIB_ZONE, fibPrice } from '@kastrel/market'
import type { Mark } from '../marks.ts'
import type { Point } from '../read-chart.ts'
import { alpha, C, FONT } from './theme.ts'

/*
 * Draws every level, zone, line and structure marker in one canvas pass on the candle pane. The
 * chart calls it on each frame it paints, so drawings can never lag behind the candles.
 */

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0]
type Ctx2D = CanvasRenderingContext2D

export interface Project { x(time: number): number | null; y(price: number): number | null; width: number }

interface Shape { m: Mark; color: string; x1: number; y1: number; x2: number; y2: number; leg?: [number, number] }

/** the id of the fib the chart keeps up to date by itself, as an indicator */
export const AUTO = 'auto-fib'
const GROW_MS = 420
const HIT = 6
const ease = (t: number) => 1 - (1 - t) ** 3

/** Who drew it, as on the landing page: the label already says support or resistance */
const colorOf = (m: Mark) => (m.id === AUTO ? C.fib : m.by === 'user' ? C.ink : C.accent)
const isArea = (m: Mark) => m.kind === 'zone' || m.kind === 'fvg'
/** levels and flips run to the right edge, the way a ray does on a trading chart */
const isRay = (m: Mark) => m.kind === 'level' || m.kind === 'rbs' || m.kind === 'sbr'

/** where a label sits: x, the baseline y and the width, with how close the next one may come */
interface Spot { x: number; y: number; w: number; gap: number }
const clash = (taken: Spot[], x: number, y: number, w: number) => taken.some(t => Math.abs(t.y - y) < t.gap && x < t.x + t.w + 4 && t.x < x + w + 4)

export class Drawings implements ISeriesPrimitive<Time> {
  private marks: Mark[] = []
  private draft: Mark | null = null
  private auto: Mark | null = null
  private shapes: Shape[] = []
  private tags: { price: number; title: string }[] = []
  private tagged: { y: number; title: string }[] = []
  private selected: string | null = null
  private grown = new Map<string, number>()
  private project: () => Project | null
  private onFrame: () => void
  private text: (price: number) => string
  private request: () => void = () => {}
  private raf = 0
  private views = [
    this.view('bottom', c => {
      this.layout()
      this.areas(c)
    }),
    this.view('normal', (c, w) => this.lines(c, w)),
  ]

  constructor(project: () => Project | null, onFrame: () => void, text: (price: number) => string) {
    this.project = project
    this.text = text
    this.onFrame = onFrame
  }

  attached(p: { requestUpdate: () => void }) {
    this.request = p.requestUpdate
  }

  detached() {
    cancelAnimationFrame(this.raf)
    this.request = () => {}
  }

  set(marks: Mark[], selected: string | null, draft: Mark | null = null) {
    const now = performance.now()
    for (const m of marks) {
      // only a mark made just now draws itself in; saved ones are simply there
      if (!this.grown.has(m.id)) this.grown.set(m.id, m.by === 'agent' && Date.now() - m.createdAt < 1000 ? now : -Infinity)
    }
    this.marks = marks
    this.selected = selected
    this.draft = draft
    this.request()
    this.animate()
  }

  /** The library puts the names of price lines over everything at the right edge. Ours step aside. */
  setTags(tags: { price: number; title: string }[]) {
    this.tags = tags
    this.request()
  }

  setAuto(m: Mark | null) {
    if (!m && !this.auto) return
    this.auto = m
    this.request()
  }

  private animate() {
    cancelAnimationFrame(this.raf)
    if (![...this.grown.values()].some(t => performance.now() - t < GROW_MS)) return
    this.raf = requestAnimationFrame(() => {
      this.request()
      this.animate()
    })
  }

  /**
   * Runs once per paint, as the first thing drawn. The library calls updateAllViews several times
   * for one mouse move, so anything done there is done again and again for a single frame.
   */
  private layout() {
    const p = this.project()
    this.shapes = []
    this.tagged = p ? this.tags.flatMap(t => { const y = p.y(t.price); return y === null ? [] : [{ y, title: t.title }] }) : []
    if (p) {
      const now = performance.now()
      for (const m of [this.auto, ...this.marks, this.draft]) {
        if (!m) continue
        const a = m.points[0]
        const b: Point = m.points[1] ?? a
        let x1 = p.x(a.time)
        let x2 = p.x(b.time)
        const y1 = p.y(a.price)
        const y2 = p.y(b.price)
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue
        // a level the user placed has no start: it spans the chart
        if (m.kind === 'level' && m.by === 'user') x1 = 0
        if (isRay(m)) x2 = p.width
        if (isArea(m) && x2 < x1) [x1, x2] = [x2, x1]
        const leg: Shape['leg'] = m.kind === 'fib' ? [x1, x2] : undefined
        if (leg) [x1, x2] = [Math.min(x1, x2), p.width]
        const grow = ease(Math.min(1, (now - (this.grown.get(m.id) ?? -Infinity)) / GROW_MS))
        this.shapes.push({ m, color: colorOf(m), x1, y1, x2: x1 + (x2 - x1) * grow, y2: isArea(m) || leg ? y2 : y1 + (y2 - y1) * grow, leg })
      }
    }
    this.onFrame()
  }

  paneViews(): IPrimitivePaneView[] {
    return this.views
  }

  private view(z: PrimitivePaneViewZOrder, draw: (c: Ctx2D, width: number) => void): IPrimitivePaneView {
    const renderer = { draw: (t: Target) => t.useMediaCoordinateSpace(s => draw(s.context as Ctx2D, s.mediaSize.width)) }
    return { zOrder: () => z, renderer: () => renderer }
  }

  private areas(c: Ctx2D) {
    for (const s of this.shapes) {
      if (s.leg) {
        const [a, b] = FIB_ZONE.map(r => s.y2 + (s.y1 - s.y2) * r)
        c.fillStyle = alpha(s.color, s.m.id === this.selected ? 0.16 : 0.08)
        c.fillRect(s.x1, Math.min(a, b), s.x2 - s.x1, Math.abs(a - b))
      }
      if (!isArea(s.m)) continue
      const top = Math.min(s.y1, s.y2)
      c.fillStyle = alpha(s.color, s.m.id === this.selected ? 0.2 : 0.1)
      c.fillRect(s.x1, top, s.x2 - s.x1, Math.max(1, Math.abs(s.y2 - s.y1)))
    }
  }

  private lines(c: Ctx2D, width: number) {
    c.font = `500 11px ${FONT}`
    c.textBaseline = 'alphabetic'
    const taken: Spot[] = this.tagged.map(t => {
      const w = c.measureText(t.title).width + 14
      return { x: width - w, y: t.y + 4, w, gap: 15 }
    })
    const beside = Math.min(width, ...taken.map(t => t.x))
    for (const s of this.shapes) {
      if (s.leg) continue
      const on = s.m.id === this.selected
      c.strokeStyle = on ? s.color : alpha(s.color, 0.8)
      c.lineWidth = on ? 2 : 1
      c.setLineDash(s.m.kind === 'rbs' || s.m.kind === 'sbr' || s.m.kind === 'choch' ? [5, 4] : [])
      const crisp = (y: number) => Math.round(y) + 0.5
      const area = isArea(s.m)
      const flat = !area && s.m.kind !== 'trendline'
      c.beginPath()
      if (area) {
        c.strokeStyle = alpha(s.color, on ? 0.9 : 0.35)
        const top = Math.min(s.y1, s.y2)
        c.rect(Math.round(s.x1) + 0.5, crisp(top), s.x2 - s.x1, Math.max(1, Math.abs(s.y2 - s.y1)))
      } else {
        c.moveTo(s.x1, flat ? crisp(s.y1) : s.y1)
        c.lineTo(s.x2, flat ? crisp(s.y1) : s.y2)
      }
      c.stroke()
      c.setLineDash([])

      if (on && !area) for (const [x, y] of [[s.x1, s.y1], [s.x2, flat ? s.y1 : s.y2]]) {
        c.fillStyle = C.bg
        c.beginPath()
        c.arc(Math.min(Math.max(x, 4), width - 4), y, 3.5, 0, 7)
        c.fill()
        c.stroke()
      }

      if (!s.m.label) continue
      const w = c.measureText(s.m.label).width
      // rays carry their name at the right edge, events over the middle of their line
      const xs = isRay(s.m) ? [width - w - 8, beside - w - 8] : [area ? s.x1 + 5 : (s.x1 + s.x2) / 2 - w / 2]
      const above = area ? Math.min(s.y1, s.y2) + 12 : (flat ? s.y1 : (s.y1 + s.y2) / 2) - 5
      // a label with no room on either side is left out; the line and the note still say it
      const spots = xs.flatMap(x => [above, above + 16].map(y => ({ x, y }))).filter(p => !clash(taken, p.x, p.y, w))
      // best where no price line runs through the letters
      const spot = spots.find(p => !this.tagged.some(t => t.y > p.y - 10 && t.y < p.y + 3)) ?? spots[0]
      if (!spot || spot.x + w < 0 || spot.x > width) continue
      const { x, y } = spot
      taken.push({ x, y, w, gap: 12 })
      c.fillStyle = s.color
      c.fillText(s.m.label, x, y)
    }
    for (const s of this.shapes) if (s.leg) this.fib(c, s, taken)
  }

  private fib(c: Ctx2D, s: Shape, taken: Spot[]) {
    const on = s.m.id === this.selected
    const [from, to] = s.m.points
    const at = (r: number) => s.y2 + (s.y1 - s.y2) * r
    c.lineWidth = on ? 1.5 : 1
    for (const r of [...FIB, ...FIB_TARGETS]) {
      const main = r === 0 || r === 1 || FIB_ZONE.includes(r as never)
      c.strokeStyle = alpha(s.color, (main ? 0.75 : 0.38) + (on ? 0.2 : 0))
      c.setLineDash(r < 0 ? [2, 4] : [])
      const y = Math.round(at(r)) + 0.5
      c.beginPath()
      c.moveTo(s.x1, y)
      c.lineTo(s.x2, y)
      c.stroke()
    }
    c.setLineDash([3, 4])
    c.strokeStyle = alpha(s.color, 0.5)
    c.beginPath()
    c.moveTo(s.leg![0], s.y1)
    c.lineTo(s.leg![1], s.y2)
    c.stroke()
    c.setLineDash([])
    if (on) for (const [x, y] of [[s.leg![0], s.y1], [s.leg![1], s.y2]]) {
      c.fillStyle = C.bg
      c.beginPath()
      c.arc(x, y, 3.5, 0, 7)
      c.fill()
      c.stroke()
    }
    // the levels people look for get their label first; one with no room is left out
    for (const r of [0.618, 0.5, 0, 1, 0.382, 0.786, 0.236, ...FIB_TARGETS]) {
      const text = `${r < 0 ? +(1 - r).toFixed(3) : r}  ${this.text(fibPrice({ from, to }, r))}`
      const w = c.measureText(text).width
      const x = s.x2 - w - 8
      const y = at(r) - 4
      if (clash(taken, x, y, w)) continue
      taken.push({ x, y, w, gap: 12 })
      c.fillStyle = alpha(s.color, r < 0 ? 0.6 : 0.95)
      c.fillText(text, x, y)
    }
  }

  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    for (const s of [...this.shapes].reverse()) {
      if (s.m === this.draft || s.m === this.auto) continue
      if (s.leg) {
        const level = x >= s.x1 && FIB.some(r => Math.abs(y - s.y2 - (s.y1 - s.y2) * r) < HIT - 1)
        if (level || toSegment(x, y, s.leg[0], s.y1, s.leg[1], s.y2) < HIT) return { externalId: s.m.id, cursorStyle: 'pointer', zOrder: 'normal' }
        continue
      }
      const near = isArea(s.m)
        ? x >= s.x1 && x <= s.x2 && y >= Math.min(s.y1, s.y2) && y <= Math.max(s.y1, s.y2)
        : toSegment(x, y, s.x1, s.y1, s.x2, s.m.kind === 'trendline' ? s.y2 : s.y1) < HIT
      if (near) return { externalId: s.m.id, cursorStyle: 'pointer', zOrder: 'normal' }
    }
    return null
  }
}

function toSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len)) : 0
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

/** Time left in the candle, on the price axis under the last price. The chart keeps the two from overlapping. */
export class Countdown implements ISeriesPrimitive<Time> {
  private text = ''
  private price: number | null = null
  private color = C.up
  private toY: (price: number) => number | null
  private request: () => void = () => {}
  private axis: ISeriesPrimitiveAxisView[]

  constructor(toY: (price: number) => number | null) {
    this.toY = toY
    this.axis = [{
      coordinate: () => (this.price === null ? -100 : (this.toY(this.price) ?? -100) + 1),
      text: () => this.text,
      textColor: () => C.bg,
      backColor: () => this.color,
      visible: () => !!this.text && this.price !== null,
      tickVisible: () => false,
    }]
  }

  attached(p: { requestUpdate: () => void }) {
    this.request = p.requestUpdate
  }

  detached() {
    this.request = () => {}
  }

  set(text: string, price: number, up: boolean) {
    if (text === this.text && price === this.price) return
    this.text = text
    this.price = price
    this.color = up ? C.up : C.down
    this.request()
  }

  priceAxisViews() {
    return this.axis
  }
}
