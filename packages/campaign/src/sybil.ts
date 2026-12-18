/**
 * Accounts that share a signal (device, funding wallet, withdrawal address, IP block) are joined
 * into one cluster. Returns account -> cluster root.
 */
export function clusters(accounts: string[], links: [string, string][]): Map<string, string> {
  const parent = new Map(accounts.map(a => [a, a]))
  const find = (a: string): string => {
    let r = a
    while (parent.get(r) !== r) r = parent.get(r)!
    for (let c = a; parent.get(c) !== r; ) {
      const next = parent.get(c)!
      parent.set(c, r)
      c = next
    }
    return r
  }
  for (const [a, b] of links) {
    if (!parent.has(a)) parent.set(a, a)
    if (!parent.has(b)) parent.set(b, b)
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }
  return new Map([...parent.keys()].map(a => [a, find(a)]))
}

export interface OpenRecord {
  account: string
  market: string
  side: 'long' | 'short'
  notional: number
  openedAt: number
}

/**
 * Two linked accounts opening opposite sides of the same market, at a similar size, within
 * seconds of each other: one of them always wins, which is how paired accounts farm a leaderboard.
 */
export function mirroredPairs(opens: OpenRecord[], clusterOf: Map<string, string>, windowMs = 10_000, tolerance = 0.1): [OpenRecord, OpenRecord][] {
  const sorted = [...opens].sort((a, b) => a.openedAt - b.openedAt)
  const out: [OpenRecord, OpenRecord][] = []
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length && sorted[j].openedAt - a.openedAt <= windowMs; j++) {
      const b = sorted[j]
      if (a.account === b.account || a.market !== b.market || a.side === b.side) continue
      const ca = clusterOf.get(a.account) ?? a.account
      const cb = clusterOf.get(b.account) ?? b.account
      if (ca !== cb) continue
      if (Math.abs(a.notional - b.notional) / Math.max(a.notional, b.notional) <= tolerance) out.push([a, b])
    }
  }
  return out
}
