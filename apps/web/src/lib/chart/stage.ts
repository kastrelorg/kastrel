import {
  CandlestickSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineSeries, LineStyle, LineType,
  type IChartApi, type IPriceLine, type ISeriesApi, type Logical, type MouseEventParams, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import { adx, atr, bollinger, ema, givenBack, ichimoku, ICHIMOKU_SHIFT, lastLeg, macd, pivots, rsi, stochastic, supertrend, vwap, type Candle } from '@kastrel/market'
import { clock, num, when } from '../format.ts'
import type { Mark } from '../marks.ts'
import type { Point } from '../read-chart.ts'
import { Cloud } from './cloud.ts'
import { AUTO, Countdown, Drawings, type Project } from './drawings.ts'
import { INDICATORS, type IndicatorId } from './indicators.ts'
import { alpha, C, FONT } from './theme.ts'

/*
 * The chart itself, outside React: candles, indicators, drawings, and where things sit on screen.
 * React draws the toolbars around it and is told only about clicks and frames.
 */

export interface Hover { candle: Candle; prev?: Candle; values: Partial<Record<IndicatorId, number[]>> }
export interface PriceLine { id: string; price: number; color: string; title: string; dashed?: boolean; /** the user can move it */ drag?: boolean }

export interface StageEvents {
  hover(h: Hover): void
  move(p: Point | null): void
  click(p: Point, hit: string | null): void
  frame(p: Project): void
  /** what a line says while it is being moved, for example what a stop there would cost */
  dragging(id: string, price: number): { title: string; color: string }
  dropped(id: string, price: number): void
  needOlder(): void
}

const sec = (ms: number) => Math.floor(ms / 1000) as UTCTimestamp
const BARS = 130
const ROOM = 9

interface Plot {
  series: ISeriesApi<SeriesType>[]
  /** one list per series, in the same order; extra lists feed the cloud */
  values: (c: Candle[]) => number[][]
  color?: (series: number, i: number, v: number[][]) => string | undefined
  /** how many of the values the legend shows */
  shown?: number
}

export class Stage {
  private chart: IChartApi
  private candles: ISeriesApi<'Candlestick'>
  private on: StageEvents
  private list: Candle[] = []
  private barMs: number
  private plots = new Map<IndicatorId, Plot>()
  private cache = new Map<IndicatorId, number[][]>()
  private drawings: Drawings
  private cloud: Cloud
  private decimals: number
  private countdown: Countdown
  private priceLines = new Map<string, { line: IPriceLine; key: string }>()
  private tick: ReturnType<typeof setInterval>
  private asking = false
  private lastBar = 0
  private flipped = false
  private box: HTMLElement

  constructor(el: HTMLElement, decimals: number, barMs: number, on: StageEvents) {
    this.on = on
    this.box = el
    this.barMs = barMs
    this.decimals = decimals
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' }, textColor: C.mute, fontSize: 11.5, fontFamily: FONT,
        panes: { separatorColor: C.line, separatorHoverColor: alpha(C.mute, 0.2), enableResize: true },
      },
      localization: { timeFormatter: (t: UTCTimestamp) => (barMs < 86_400_000 ? when(t * 1000) : when(t * 1000).slice(0, 6)) },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: C.faint, width: 1, style: LineStyle.Dashed, labelBackgroundColor: C.tag },
        horzLine: { color: C.faint, width: 1, style: LineStyle.Dashed, labelBackgroundColor: C.tag },
      },
      rightPriceScale: { borderColor: C.line, scaleMargins: { top: 0.12, bottom: 0.2 }, minimumWidth: 68 },
      timeScale: { borderColor: C.line, timeVisible: barMs < 86_400_000, secondsVisible: false, rightOffset: ROOM, minBarSpacing: 1.5 },
    })
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false,
      priceLineColor: C.last, priceLineStyle: LineStyle.Dotted,
      priceFormat: { type: 'custom', minMove: 10 ** -decimals, formatter: (x: number) => num(x, decimals) },
    })
    this.drawings = new Drawings(() => this.project(), () => this.frame(), x => num(x, decimals))
    this.candles.attachPrimitive(this.drawings)
    this.cloud = new Cloud(this.chart, p => this.candles.priceToCoordinate(p))
    this.candles.attachPrimitive(this.cloud)
    this.countdown = new Countdown(p => this.candles.priceToCoordinate(p))
    this.candles.attachPrimitive(this.countdown)

    this.chart.subscribeCrosshairMove(p => this.moved(p))
    el.addEventListener('pointerdown', this.pressed)
    el.addEventListener('pointerup', this.released)
    el.addEventListener('pointermove', this.passed)
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => {
      if (r && r.from < 40 && this.list.length && !this.asking) {
        this.asking = true
        on.needOlder()
      }
    })
    this.tick = setInterval(() => this.clockTick(), 1000)
  }

  destroy() {
    clearInterval(this.tick)
    this.box.removeEventListener('pointerdown', this.pressed)
    this.box.removeEventListener('pointerup', this.released)
    this.box.removeEventListener('pointermove', this.passed)
    this.letGo()
    this.chart.remove()
  }

  // ---- data

  setCandles(list: Candle[]) {
    const first = !this.list.length
    const grewBy = first ? 0 : list.findIndex(c => c.t === this.list[0].t)
    const range = this.chart.timeScale().getVisibleLogicalRange()
    this.list = list
    this.asking = false
    this.candles.setData(list.map(bar))
    this.cache.clear()
    for (const id of this.plots.keys()) this.fill(id)
    this.overlays()
    if (first) this.reset()
    else if (grewBy > 0 && range) this.chart.timeScale().setVisibleLogicalRange({ from: range.from + grewBy, to: range.to + grewBy })
    this.clockTick()
    this.hoverLast()
  }

  /** The newest candle, changed or new. Only its own point is sent to the chart. */
  updateLast(list: Candle[]) {
    this.list = list
    const i = list.length - 1
    const time = sec(list[i].t)
    const grew = time !== this.lastBar
    this.lastBar = time
    this.candles.update(bar(list[i]))
    this.cache.clear()
    for (const [id, p] of this.plots) {
      const v = this.valuesOf(id)
      // a flip also changes the point before it, which only a full refill can repaint
      const flipped = id === 'supertrend' && v[1][i] !== v[1][i - 1]
      if (id === 'supertrend' && (grew || flipped !== this.flipped)) {
        this.flipped = flipped
        this.fill(id)
        continue
      }
      p.series.forEach((s, k) => {
        if (!Number.isNaN(v[k][i])) s.update({ time, value: v[k][i], color: p.color?.(k, i, v) })
      })
    }
    this.overlays()
    this.clockTick()
    if (!this.hovering) this.hoverLast()
  }

  noOlder() {
    // the venue has nothing earlier: stop asking for this view
    this.asking = true
  }

  reset() {
    const n = this.list.length
    const bars = Math.min(BARS, Math.max(50, Math.round(this.box.clientWidth / 8)))
    this.chart.priceScale('right').applyOptions({ autoScale: true })
    this.chart.timeScale().setVisibleLogicalRange({ from: n - bars, to: n + ROOM })
  }

  // ---- indicators

  setIndicators(on: IndicatorId[]) {
    for (const [id, p] of [...this.plots]) {
      if (on.includes(id)) continue
      for (const s of p.series) this.chart.removeSeries(s)
      this.plots.delete(id)
      this.cache.delete(id)
    }
    for (const { id } of INDICATORS) if (on.includes(id) && !this.plots.has(id)) {
      this.plots.set(id, this.make(id))
      this.fill(id)
    }
    this.overlays()
    const panes = this.chart.panes()
    panes.forEach((p, i) => p.setStretchFactor(i === 0 ? 5 : 1.2))
    this.hoverLast()
  }

  private line(color: string, o: { pane?: number; step?: boolean; dashed?: boolean; quiet?: boolean } = {}) {
    const { pane = 0 } = o
    return this.chart.addSeries(LineSeries, {
      color, lineWidth: 1, priceLineVisible: false, lastValueVisible: pane > 0 && !o.quiet, crosshairMarkerVisible: false,
      lineType: o.step ? LineType.WithSteps : LineType.Simple, lineStyle: o.dashed ? LineStyle.Dashed : LineStyle.Solid,
      // a far-off average must not squash the candles
      ...(pane === 0 ? { autoscaleInfoProvider: () => null } : { priceFormat: { type: 'price' as const, precision: this.decimals, minMove: 10 ** -this.decimals } }),
    }, pane)
  }

  /** A 0 to 100 scale with the lines people read it against. */
  private gauge(s: ISeriesApi<'Line'>, marks: number[], fixed?: [number, number]) {
    for (const price of marks) s.createPriceLine({ price, color: C.line, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' })
    s.applyOptions({ priceFormat: { type: 'price', precision: 1, minMove: 0.1 }, ...(fixed && { autoscaleInfoProvider: () => ({ priceRange: { minValue: fixed[0], maxValue: fixed[1] } }) }) })
    return s
  }

  private make(id: IndicatorId): Plot {
    const closes = (c: Candle[]) => c.map(k => k.c)
    const pane = this.chart.panes().length
    switch (id) {
      case 'ema20': return { series: [this.line(C.ema20)], values: c => [ema(closes(c), 20)] }
      case 'ema50': return { series: [this.line(C.ema50)], values: c => [ema(closes(c), 50)] }
      case 'ema200': return { series: [this.line(C.ema200)], values: c => [ema(closes(c), 200)] }
      case 'vwap': return { series: [this.line(C.vwap)], values: c => [vwap(c)] }
      case 'bollinger': return {
        series: [this.line(alpha(C.band, 0.9)), this.line(alpha(C.band, 0.5)), this.line(alpha(C.band, 0.9))],
        values: c => { const b = bollinger(c); return [b.upper, b.mid, b.lower] },
      }
      case 'supertrend': return {
        series: [this.line(C.up)], shown: 1,
        values: c => { const s = supertrend(c); return [s.line, s.dir] },
        // a point colours the piece that starts at it, and the jump to the other side of price is not part of the line
        color: (_, i, v) => (i + 1 < v[1].length && v[1][i + 1] !== v[1][i] ? 'transparent' : v[1][i] > 0 ? C.up : C.down),
      }
      case 'ichimoku': return {
        series: [this.line(C.conversion), this.line(C.base)], shown: 2,
        values: c => { const k = ichimoku(c); return [k.conversion, k.base, k.spanA, k.spanB] },
      }
      case 'pivots': return {
        series: [this.line(C.fib, { step: true }), ...[C.down, C.up, C.down, C.up].map((x, i) => this.line(alpha(x, i < 2 ? 0.7 : 0.4), { step: true }))], shown: 1,
        values: c => { const p = pivots(c, this.barMs); return [p.p, p.r1, p.s1, p.r2, p.s2] },
      }
      case 'prev': return {
        series: [this.line(C.prev, { step: true, dashed: true }), this.line(C.prev, { step: true, dashed: true })],
        values: c => { const p = pivots(c, this.barMs); return [p.high, p.low] },
      }
      case 'fib': return {
        // drawn with the other drawings; here it only has a number for the legend
        series: [], shown: 1,
        values: c => { const leg = lastLeg(c); return [new Array(c.length).fill(leg ? givenBack(leg, c.at(-1)!.c) : NaN)] },
      }
      case 'volume': {
        const s = this.chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false })
        s.priceScale().applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } })
        return { series: [s], values: c => [c.map(k => k.v)], color: (_, i) => alpha(this.list[i].c >= this.list[i].o ? C.up : C.down, 0.28) }
      }
      case 'atr': return { series: [this.line(C.base, { pane })], values: c => [atr(c)] }
      case 'rsi': return { series: [this.gauge(this.line(C.ema50, { pane }), [30, 70], [15, 85])], values: c => [rsi(c)] }
      case 'stoch': return {
        series: [this.gauge(this.line(C.ema20, { pane }), [20, 80], [0, 100]), this.gauge(this.line(C.vwap, { pane, quiet: true }), [], [0, 100])],
        values: c => { const s = stochastic(c); return [s.k, s.d] },
      }
      case 'adx': return {
        series: [this.gauge(this.line(C.ema50, { pane }), [20]), this.gauge(this.line(alpha(C.up, 0.7), { pane, quiet: true }), []), this.gauge(this.line(alpha(C.down, 0.7), { pane, quiet: true }), [])],
        values: c => { const d = adx(c); return [d.adx, d.plusDi, d.minusDi] },
      }
      case 'macd': {
        const hist = this.chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'price', precision: this.decimals, minMove: 10 ** -this.decimals } }, pane)
        return {
          series: [hist, this.line(C.ema50, { pane }), this.line(C.vwap, { pane })],
          values: c => { const m = macd(c); return [m.hist, m.macd, m.signal] },
          color: (k, i, v) => (k ? undefined : alpha(v[0][i] >= 0 ? C.up : C.down, 0.5)),
        }
      }
    }
  }

  private fill(id: IndicatorId) {
    const p = this.plots.get(id)!
    const v = this.valuesOf(id)
    p.series.forEach((s, k) => s.setData(this.list.flatMap((c, i) => (Number.isNaN(v[k][i]) ? [] : [{ time: sec(c.t), value: v[k][i], color: p.color?.(k, i, v) }]))))
  }

  /** What is painted around the candles and not as a series. */
  private overlays() {
    const spans = this.plots.has('ichimoku') && this.list.length ? this.valuesOf('ichimoku').slice(2) : []
    const ahead = (xs: number[] = []) => (xs.length ? [...new Array(ICHIMOKU_SHIFT).fill(NaN), ...xs] : [])
    this.cloud.set(ahead(spans[0]), ahead(spans[1]))
    const leg = this.plots.has('fib') ? lastLeg(this.list) : null
    this.drawings.setAuto(leg && {
      id: AUTO, by: 'user', market: '', interval: '', kind: 'fib', label: '', tone: 'neutral', basis: 'manual', createdAt: 0,
      points: [leg.from, leg.to].map(p => ({ time: sec(p.time), price: p.price })),
    })
  }

  /** Computed once per data change, then read for every crosshair move. */
  private valuesOf(id: IndicatorId): number[][] {
    let v = this.cache.get(id)
    if (!v) this.cache.set(id, (v = this.plots.get(id)!.values(this.list)))
    return v
  }

  private valuesAt(i: number): Hover['values'] {
    const out: Hover['values'] = {}
    for (const [id, p] of this.plots) out[id] = this.valuesOf(id).slice(0, p.shown).map(v => v[i])
    return out
  }

  // ---- drawings and lines

  setMarks(marks: Mark[], selected: string | null, draft: Mark | null = null) {
    this.drawings.set(marks, selected, draft)
  }

  setPriceLines(lines: PriceLine[]) {
    this.lines = lines
    this.drawings.setTags(lines.filter(l => l.title))
    const keep = new Set(lines.map(l => l.id))
    for (const [id, { line }] of this.priceLines) if (!keep.has(id)) {
      this.candles.removePriceLine(line)
      this.priceLines.delete(id)
    }
    for (const l of lines) {
      const key = `${l.price}|${l.title}|${l.color}`
      const opts = { price: l.price, color: l.color, title: l.title, lineWidth: 1 as const, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true }
      const had = this.priceLines.get(l.id)
      if (!had) this.priceLines.set(l.id, { line: this.candles.createPriceLine(opts), key })
      else if (had.key !== key) {
        had.line.applyOptions(opts)
        had.key = key
      }
    }
  }

  // Moving a line by hand. The chart must not scroll meanwhile, so its own handling is off until the release.

  private lines: PriceLine[] = []
  private held: { id: string; from: number; price: number | null; ghost: IPriceLine | null } | null = null
  /** off while a drawing tool is picked: a click there starts a drawing */
  canDrag = true

  private lineAt(x: number, y: number, reach: number): PriceLine | undefined {
    if (!this.canDrag || x < 0 || y < 0 || y > this.mainHeight || x > this.box.clientWidth) return undefined
    let best: PriceLine | undefined
    let gap = reach
    for (const l of this.lines) {
      const at = l.drag ? this.candles.priceToCoordinate(l.price) : null
      if (at !== null && Math.abs(at - y) <= gap) {
        best = l
        gap = Math.abs(at - y)
      }
    }
    return best
  }

  private grab(l: PriceLine, y: number) {
    this.held = { id: l.id, from: y, price: null, ghost: null }
    this.chart.applyOptions({ handleScroll: false, handleScale: false })
    addEventListener('pointermove', this.pulled)
    addEventListener('pointerup', this.dropped)
    addEventListener('pointercancel', this.letGo)
  }

  private pulled = (e: PointerEvent) => {
    const h = this.held
    if (!h) return
    const y = Math.max(0, Math.min(this.mainHeight, e.clientY - this.box.getBoundingClientRect().top))
    if (!h.ghost && Math.abs(y - h.from) < 4) return
    const raw = this.candles.coordinateToPrice(y)
    if (raw === null) return
    h.price = +raw.toFixed(this.decimals)
    const opts = { price: h.price, ...this.on.dragging(h.id, h.price), lineWidth: 2 as const, lineStyle: LineStyle.Solid, axisLabelVisible: true }
    if (h.ghost) h.ghost.applyOptions(opts)
    else h.ghost = this.candles.createPriceLine(opts)
  }

  private dropped = () => {
    const h = this.held
    this.letGo()
    if (h && h.price !== null && h.price > 0) this.on.dropped(h.id, h.price)
  }

  private letGo = () => {
    removeEventListener('pointermove', this.pulled)
    removeEventListener('pointerup', this.dropped)
    removeEventListener('pointercancel', this.letGo)
    if (!this.held) return
    if (this.held.ghost) this.candles.removePriceLine(this.held.ghost)
    this.held = null
    this.chart.applyOptions({ handleScroll: true, handleScale: true })
  }

  private over = false
  private passed = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || this.held) return
    const r = this.box.getBoundingClientRect()
    const over = !!this.lineAt(e.clientX - r.left, e.clientY - r.top, 5)
    if (over !== this.over) this.box.classList.toggle('grab', (this.over = over))
  }

  // ---- where things are

  /** Bar index for a time. Times past the last candle, or before the first, keep counting in bars. */
  private logicalOf(time: number): number {
    const t = time * 1000
    const n = this.list.length
    const first = this.list[0].t
    const last = this.list[n - 1].t
    if (t >= last) return n - 1 + Math.floor((t - last) / this.barMs)
    if (t <= first) return Math.floor((t - first) / this.barMs)
    let lo = 0
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.list[mid].t <= t) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  private project(): Project | null {
    if (!this.list.length) return null
    const ts = this.chart.timeScale()
    return {
      x: time => ts.logicalToCoordinate(this.logicalOf(time) as Logical),
      y: price => this.candles.priceToCoordinate(price),
      width: ts.width(),
    }
  }

  private frame() {
    const p = this.project()
    if (p) this.on.frame(p)
  }

  /** Where the pane of an indicator starts, for the legend in it. */
  paneTop(id: IndicatorId): number {
    const pane = this.plots.get(id)?.series[0].getPane().paneIndex() ?? 0
    // one pixel of separator between panes
    return this.chart.panes().slice(0, pane).reduce((y, p) => y + p.getHeight() + 1, 0)
  }

  /** Height of the candle pane alone, so pins never slide over the RSI. */
  get mainHeight() {
    return this.chart.panes()[0].getHeight()
  }

  /** Where a point is in the window, for the agent's cursor. Null when it is scrolled out of view. */
  clientXY(at: Point): { x: number; y: number } | null {
    const p = this.project()
    const x = p?.x(at.time) ?? null
    const y = p?.y(at.price) ?? null
    if (!p || x === null || y === null || x < 0 || x > p.width || y < 0 || y > this.mainHeight) return null
    const r = this.box.getBoundingClientRect()
    return { x: r.left + x, y: r.top + y }
  }

  // The library drops a second click that comes within half a second of the first, which is exactly
  // how people draw a short line, so clicks are told apart from drags here instead.
  private press: { x: number; y: number } | null = null
  private pressed = (e: PointerEvent) => {
    this.press = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
    if (!this.press) return
    const r = this.box.getBoundingClientRect()
    const line = this.lineAt(e.clientX - r.left, e.clientY - r.top, e.pointerType === 'mouse' ? 5 : 14)
    if (line) this.grab(line, e.clientY - r.top)
  }
  private released = (e: PointerEvent) => {
    const from = this.press
    this.press = null
    if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) return
    const r = this.box.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const at = this.pointAt(x, y)
    if (at) this.on.click(at, this.drawings.hitTest(x, y)?.externalId ?? null)
  }

  /** The candle and price under a spot on the candle pane. Null on the axes and the other panes. */
  private pointAt(x: number, y: number): Point | null {
    const ts = this.chart.timeScale()
    if (!this.list.length || x < 0 || x > ts.width() || y < 0 || y > this.mainHeight) return null
    const logical = ts.coordinateToLogical(x)
    const price = this.candles.coordinateToPrice(y)
    if (logical === null || price === null) return null
    const i = Math.round(logical)
    const n = this.list.length
    const t = this.list[i]?.t ?? (i < 0 ? this.list[0].t + i * this.barMs : this.list[n - 1].t + (i - n + 1) * this.barMs)
    return { time: Math.floor(t / 1000), price: +price.toPrecision(7) }
  }

  // ---- hover and clock

  private hovering = false

  private moved(p: MouseEventParams) {
    const i = p.logical === undefined ? -1 : Math.round(p.logical)
    const c = p.point ? this.list[i] : undefined
    this.hovering = !!c
    if (c) this.on.hover({ candle: c, prev: this.list[i - 1], values: this.valuesAt(i) })
    else this.hoverLast()
    this.on.move(p.point && (p.paneIndex ?? 0) === 0 ? this.pointAt(p.point.x, p.point.y) : null)
  }

  private hoverLast() {
    const i = this.list.length - 1
    if (i >= 0) this.on.hover({ candle: this.list[i], prev: this.list[i - 1], values: this.valuesAt(i) })
  }

  private clockTick() {
    const c = this.list.at(-1)
    if (c) this.countdown.set(clock(c.t + this.barMs - Date.now()), c.c, c.c >= c.o)
  }
}

const bar = (c: Candle) => ({ time: sec(c.t), open: c.o, high: c.h, low: c.l, close: c.c })
