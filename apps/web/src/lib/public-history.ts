/*
 * Public position history from real Hyperliquid accounts. Every fill there is public, so a trade is
 * rebuilt from the fills themselves and nobody can leave a loss out.
 */

export interface Trader {
  address: string
  /** the name the owner set on Hyperliquid */
  name: string
  /** an X handle the owner typed into that name. Self-declared: nobody has checked it */
  x?: string
}

export interface Fill {
  coin: string
  px: string
  sz: string
  side: 'A' | 'B'
  time: number
  startPosition: string
  closedPnl: string
  fee: string
  tid: number
}

export interface PublicTrade {
  id: string
  trader: string
  coin: string
  side: 'long' | 'short'
  /** USD closed, at the entry price */
  size: number
  entry: number
  exit: number
  /** after the fees seen in the window */
  net: number
  /** missing when the position was opened before the window */
  openedAt?: number
  closedAt: number
}

export interface PublicPosition {
  id: string
  trader: string
  coin: string
  side: 'long' | 'short'
  size: number
  entry: number
  leverage: number
  pnl: number
  roe: number
}

export interface PublicHistory {
  asOf: number
  windowDays: number
  traders: Trader[]
  trades: PublicTrade[]
  open: PublicPosition[]
  /** names that could not be read this time, so a gap is never mistaken for no trades */
  failed: string[]
}

const flat = (x: number) => Math.abs(x) < 1e-9

/** From flat back to flat (or through it) is one trade. Spot fills are skipped. */
export function roundTrips(fills: Fill[], trader: string): PublicTrade[] {
  interface Leg { long: boolean; qty: number; entry: number; exit: number; pnl: number; fees: number; openedAt?: number }
  const legs = new Map<string, Leg>()
  const out: PublicTrade[] = []
  const start = (long: boolean, openedAt?: number): Leg => ({ long, qty: 0, entry: 0, exit: 0, pnl: 0, fees: 0, openedAt })

  for (const f of [...fills].sort((a, b) => a.time - b.time || a.tid - b.tid)) {
    if (f.coin.startsWith('@') || f.coin.includes('/')) continue
    const px = +f.px
    const before = +f.startPosition
    const change = (f.side === 'B' ? 1 : -1) * +f.sz
    const after = before + change
    let leg = legs.get(f.coin)
    if (flat(before)) leg = start(change > 0, f.time)
    else leg ??= start(before > 0)
    leg.fees += +f.fee

    if (!flat(before) && Math.sign(before) !== Math.sign(change)) {
      const closed = Math.min(Math.abs(before), Math.abs(change))
      const pnl = +f.closedPnl
      leg.qty += closed
      leg.exit += closed * px
      // the venue's own average entry, read back from the pnl it reports
      leg.entry += closed * (leg.long ? px - pnl / closed : px + pnl / closed)
      leg.pnl += pnl
      if (flat(after) || Math.sign(after) !== Math.sign(before)) {
        out.push({
          id: `${trader.slice(2, 8)}-${f.coin}-${f.tid}`, trader, coin: f.coin, side: leg.long ? 'long' : 'short',
          size: leg.entry, entry: leg.entry / leg.qty, exit: leg.exit / leg.qty, net: leg.pnl - leg.fees,
          openedAt: leg.openedAt, closedAt: f.time,
        })
        if (flat(after)) {
          legs.delete(f.coin)
          continue
        }
        leg = start(after > 0, f.time)
      }
    }
    legs.set(f.coin, leg)
  }
  return out.sort((a, b) => b.closedAt - a.closedAt)
}

interface RawPosition { position: { coin: string; szi: string; entryPx: string; positionValue: string; unrealizedPnl: string; returnOnEquity: string; leverage: { value: number } } }

export const openPositions = (raw: RawPosition[], trader: string): PublicPosition[] =>
  raw.map(({ position: p }) => ({
    id: `${trader.slice(2, 8)}-${p.coin}`, trader, coin: p.coin, side: +p.szi > 0 ? 'long' as const : 'short' as const,
    size: +p.positionValue, entry: +p.entryPx, leverage: p.leverage.value, pnl: +p.unrealizedPnl, roe: +p.returnOnEquity,
  }))

/** "x.com/name" or a leading "@name" in a public display name. */
export function xHandle(name: string): string | undefined {
  return (/(?:x|twitter)\.com\/@?(\w{1,15})/i.exec(name) ?? /^@(\w{1,15})/.exec(name))?.[1]
}
