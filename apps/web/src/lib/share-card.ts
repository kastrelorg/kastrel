import { duration, num, price, signedPct, signedUsd, when } from './format.ts'
import { signal } from './signal.ts'

/*
 * The picture of one trade, drawn in the browser. Nothing is uploaded: the user copies or saves it.
 * It always says the money was practice money, because the picture travels without this app.
 */

export interface Shared {
  market: string
  side: 'long' | 'short'
  leverage: number
  entry: number
  /** the price it closed at, or the mark while it is open */
  exit: number
  net: number
  margin: number
  openedAt: number
  closedAt?: number
  openedBy: 'user' | 'agent'
}

export const sharing = signal<Shared | null>(null)

export const W = 1200
export const H = 675
const AMBER = '#f0a24c'
const UP = '#5cc8b0'
const DOWN = '#ee7480'

const roe = (t: Shared) => (t.margin > 0 ? t.net / t.margin : 0)

export const captionOf = (t: Shared) =>
  `${t.side === 'long' ? 'Long' : 'Short'} ${t.market} at ${num(t.leverage, 0)}x, ${signedPct(roe(t), 1)} on practice money. Charting with Kastrel.`

export function drawCard(canvas: HTMLCanvasElement, t: Shared, showMoney: boolean) {
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')
  if (!c) throw new Error('this browser gives no canvas')
  const font = getComputedStyle(document.body).fontFamily
  const say = (s: string, x: number, y: number, size: number, color: string, o: { weight?: number; align?: CanvasTextAlign; spacing?: number } = {}) => {
    c.font = `${o.weight ?? 500} ${size}px ${font}`
    c.letterSpacing = `${o.spacing ?? 0}px`
    c.fillStyle = color
    c.textAlign = o.align ?? 'left'
    c.fillText(s, x, y)
    return c.measureText(s).width
  }
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(240,162,76,0)')
    c.fillStyle = g
    c.fillRect(0, 0, W, H)
  }
  const wing = new Path2D('M3 20 13.5 9.5a3.5 3.5 0 0 1 5 0L29 20l-4.2 1.6L16 13l-8.8 8.6Z')
  const mark = (x: number, y: number, scale: number, fill: string | CanvasGradient) => {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    c.fillStyle = fill
    c.fill(wing)
    c.beginPath()
    c.arc(16, 24, 3, 0, Math.PI * 2)
    c.fill()
    c.restore()
  }

  c.fillStyle = '#0d0d0d'
  c.fillRect(0, 0, W, H)
  glow(1000, -60, 760, 'rgba(240,162,76,.34)')
  glow(180, 760, 560, 'rgba(240,162,76,.12)')

  // the mark again, large and fading behind the numbers
  const fade = c.createLinearGradient(0, 6, 0, 26)
  fade.addColorStop(0, 'rgba(255,220,174,.24)')
  fade.addColorStop(1, 'rgba(224,138,51,.02)')
  mark(690, 90, 17, fade)

  mark(62, 50, 1.7, AMBER)
  say('Kastrel', 130, 91, 34, '#fff', { spacing: -1 })

  let x = 66
  x += say(t.side === 'long' ? 'Long' : 'Short', x, 222, 36, t.side === 'long' ? UP : DOWN) + 16
  x += say(t.market, x, 222, 36, '#fff') + 16
  say(`${num(t.leverage, 0)}x`, x, 222, 36, '#98938e')

  const r = roe(t)
  say(signedPct(r, Math.abs(r) >= 10 ? 0 : 2), 58, 380, 148, t.net >= 0 ? UP : DOWN, { spacing: -6 })
  if (showMoney) say(`${signedUsd(t.net)} after fees and funding`, 66, 436, 30, '#c4bfba', { weight: 400 })

  const until = t.closedAt ?? Date.now()
  const cells: [string, string][] = [
    ['Entry', price(t.market, t.entry)],
    [t.closedAt ? 'Exit' : 'Price now', price(t.market, t.exit)],
    ['Held', duration(until - t.openedAt)],
    ['Opened by', t.openedBy === 'agent' ? 'Kastrel' : 'Me'],
  ]
  for (const [i, [name, value]] of cells.entries()) {
    say(name, 66 + i * 206, 522, 22, '#98938e', { weight: 400 })
    say(value, 66 + i * 206, 558, 30, '#fff')
  }

  c.fillStyle = 'rgba(255,236,216,.12)'
  c.fillRect(66, 594, W - 132, 1)
  say(`Practice account, ${when(until)} UTC`, 66, 636, 22, '#98938e', { weight: 400 })
  say('kastrel.org', W - 66, 636, 22, AMBER, { align: 'right' })
}
