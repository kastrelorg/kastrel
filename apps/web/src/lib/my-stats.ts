import type { ClosedTrade } from './ledger.ts'

/** One slice of the practice history: all of it, one side, one market, or who opened it. */
export interface Slice { trades: number; wins: number; net: number; volume: number; /** mean return on margin */ roe: number; /** mean time held */ held: number }

export interface MyStats {
  all: Slice
  long: Slice
  short: Slice
  user: Slice
  agent: Slice
  markets: (Slice & { market: string })[]
  avgWin: number | null
  avgLoss: number | null
  /** money won over money lost; null until something was lost */
  profitFactor: number | null
  /** leverage weighted by margin */
  leverage: number
  costs: number
  best: ClosedTrade | null
  worst: ClosedTrade | null
}

/** Opening and closing both count, the way the season measures volume. */
export const volumeOf = (t: ClosedTrade) => t.qty * (t.entry + t.exit)

function slice(rows: ClosedTrade[]): Slice {
  const n = rows.length
  const sum = (f: (t: ClosedTrade) => number) => rows.reduce((a, t) => a + f(t), 0)
  return {
    trades: n,
    wins: rows.filter(t => t.net > 0).length,
    net: sum(t => t.net),
    volume: sum(volumeOf),
    roe: n ? sum(t => t.roe) / n : 0,
    held: n ? sum(t => t.closedAt - t.openedAt) / n : 0,
  }
}

export function myStats(history: ClosedTrade[]): MyStats {
  const won = history.filter(t => t.net > 0)
  const lost = history.filter(t => t.net < 0)
  const gain = won.reduce((a, t) => a + t.net, 0)
  const loss = -lost.reduce((a, t) => a + t.net, 0)
  const margin = history.reduce((a, t) => a + t.margin, 0)
  const byMarket = new Map<string, ClosedTrade[]>()
  for (const t of history) byMarket.set(t.market, [...(byMarket.get(t.market) ?? []), t])
  return {
    all: slice(history),
    long: slice(history.filter(t => t.side === 'long')),
    short: slice(history.filter(t => t.side === 'short')),
    user: slice(history.filter(t => t.openedBy === 'user')),
    agent: slice(history.filter(t => t.openedBy === 'agent')),
    markets: [...byMarket].map(([market, rows]) => ({ market, ...slice(rows) })).sort((a, b) => b.volume - a.volume),
    avgWin: won.length ? gain / won.length : null,
    avgLoss: lost.length ? -loss / lost.length : null,
    profitFactor: loss > 0 ? gain / loss : null,
    leverage: margin > 0 ? history.reduce((a, t) => a + t.leverage * t.margin, 0) / margin : 0,
    costs: history.reduce((a, t) => a + t.fees + t.funding, 0),
    best: history.reduce<ClosedTrade | null>((b, t) => (!b || t.net > b.net ? t : b), null),
    worst: history.reduce<ClosedTrade | null>((w, t) => (!w || t.net < w.net ? t : w), null),
  }
}
