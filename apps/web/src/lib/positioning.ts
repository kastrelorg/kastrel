import type { Crowd } from '@kastrel/market'

/** How many of the largest active accounts are read. */
export const BIG_ACCOUNTS = 200

/** What the largest active accounts on Hyperliquid hold, as /api/positioning answers it. */
export interface Positioning {
  asOf: number
  /** accounts the server tried to read */
  asked: number
  /** accounts that answered; the split covers these only */
  read: number
  /** the smallest account in the list, so the page can say who counts as big */
  minAccountValue: number
  crowd: Crowd
}

export async function loadPositioning(): Promise<Positioning> {
  const r = await fetch('/api/positioning')
  if (!r.ok) throw new Error(`positioning ${r.status}`)
  return (await r.json()) as Positioning
}

/** The long share of what is held, or null when nothing is. */
export const longShare = (long: number, short: number) => (long + short > 0 ? long / (long + short) : null)
