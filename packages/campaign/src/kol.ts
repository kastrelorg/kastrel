export type Visibility = 'live' | 'delayed' | 'closed_only' | 'private'

export const DELAY_MS = 15 * 60_000

export interface FeedPosition {
  id: string
  market: string
  side: 'long' | 'short'
  leverage: number
  entry: number
  openedAt: number
  closedAt?: number
  exit?: number
  roe?: number
}

/**
 * What a follower may see of a KOL's positions. Closed trades are always shown once visible at all,
 * losses included: the tracker is only worth following if nobody can hide a bad trade.
 */
export function visibleFeed(positions: FeedPosition[], v: Visibility, now: number): FeedPosition[] {
  if (v === 'private') return []
  return positions.filter(p => {
    if (p.closedAt !== undefined) return v !== 'delayed' || now - p.closedAt >= DELAY_MS
    if (v === 'closed_only') return false
    return v === 'live' || now - p.openedAt >= DELAY_MS
  })
}

export interface MirrorLimits {
  maxLeverage: number
  maxMargin: number
  /** follower margin as a share of the KOL's margin-to-equity ratio */
  sizeRatio: number
}

/**
 * Turns a KOL trade into a proposal for a follower, scaled to the follower's equity and clipped to
 * their limits. It is only a proposal: it goes through the agent policy like any other order.
 */
export function mirrorProposal(
  kol: { margin: number; equity: number; leverage: number },
  follower: { equity: number },
  limits: MirrorLimits,
): { margin: number; leverage: number } | null {
  if (kol.equity <= 0 || follower.equity <= 0) return null
  const share = (kol.margin / kol.equity) * limits.sizeRatio
  const margin = Math.min(limits.maxMargin, follower.equity * share)
  const leverage = Math.min(limits.maxLeverage, kol.leverage)
  return margin > 0 ? { margin, leverage } : null
}
