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

export interface Day { net: number; trades: number }

/** Net result per UTC day a trade closed on, keyed like 2026-12-22. */
export function byDay(history: ClosedTrade[]): Map<string, Day> {
  const out = new Map<string, Day>()
  for (const t of history) {
    const key = new Date(t.closedAt).toISOString().slice(0, 10)
    const d = out.get(key) ?? { net: 0, trades: 0 }
    out.set(key, { net: d.net + t.net, trades: d.trades + 1 })
  }
  return out
}

/** The days of a month in weeks that start on Monday, with null where another month's days would be. */
export function monthGrid(year: number, month: number): (string | null)[] {
  const lead = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(Date.UTC(year, month, i + 1)).toISOString().slice(0, 10)),
  ]
  while (cells.length % 7) cells.push(null)
  return cells
}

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
