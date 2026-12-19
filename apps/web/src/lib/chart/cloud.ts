import type { IChartApiBase, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, Time } from 'lightweight-charts'
import { alpha, C } from './theme.ts'

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0]

/** The Ichimoku cloud: filled between two lines that run past the last candle, which no series can do. */
export class Cloud implements ISeriesPrimitive<Time> {
  private a: number[] = []
  private b: number[] = []
  private chart: IChartApiBase<Time>
  private toY: (price: number) => number | null
  private request: () => void = () => {}
  private views: IPrimitivePaneView[]

  constructor(chart: IChartApiBase<Time>, toY: (price: number) => number | null) {
    this.chart = chart
    this.toY = toY
    const renderer = { draw: (t: Target) => t.useMediaCoordinateSpace(s => this.draw(s.context as CanvasRenderingContext2D)) }
    this.views = [{ zOrder: () => 'bottom', renderer: () => renderer }]
  }

  attached(p: { requestUpdate: () => void }) {
    this.request = p.requestUpdate
  }

  detached() {
    this.request = () => {}
  }

  /** Both spans by bar index, already moved ahead. Empty takes the cloud away. */
  set(a: number[], b: number[]) {
    if (!a.length && !this.a.length) return
    this.a = a
    this.b = b
    this.request()
  }

  paneViews() {
    return this.views
  }

  private draw(c: CanvasRenderingContext2D) {
    const ts = this.chart.timeScale()
    const seen = ts.getVisibleLogicalRange()
    if (!seen || !this.a.length) return
    const from = Math.max(0, Math.floor(seen.from) - 1)
    const to = Math.min(this.a.length - 1, Math.ceil(seen.to) + 1)
    let run: { x: number; a: number; b: number }[] = []
    let up = true
    const flush = () => {
      if (run.length > 1) {
        c.beginPath()
        run.forEach((p, i) => (i ? c.lineTo(p.x, p.a) : c.moveTo(p.x, p.a)))
        for (let i = run.length - 1; i >= 0; i--) c.lineTo(run[i].x, run[i].b)
        c.fillStyle = alpha(up ? C.up : C.down, 0.1)
        c.fill()
      }
      // the next colour starts where this one ended, so there is no hole at the crossing
      run = run.slice(-1)
    }
    for (let i = from; i <= to; i++) {
      const x = ts.logicalToCoordinate(i as Logical)
      const a = Number.isNaN(this.a[i]) ? null : this.toY(this.a[i])
      const b = Number.isNaN(this.b[i]) ? null : this.toY(this.b[i])
      if (x === null || a === null || b === null) continue
      const above = this.a[i] >= this.b[i]
      if (run.length && above !== up) {
        run.push({ x, a, b })
        flush()
      } else run.push({ x, a, b })
      up = above
    }
    flush()
    c.lineWidth = 1
    for (const [xs, color] of [[this.a, C.up], [this.b, C.down]] as const) {
      c.beginPath()
      let pen = false
      for (let i = from; i <= to; i++) {
        const x = ts.logicalToCoordinate(i as Logical)
        const y = Number.isNaN(xs[i]) ? null : this.toY(xs[i])
        if (x === null || y === null) continue
        if (pen) c.lineTo(x, y)
        else c.moveTo(x, y)
        pen = true
      }
      c.strokeStyle = alpha(color, 0.35)
      c.stroke()
    }
  }
}
