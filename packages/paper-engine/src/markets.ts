import type { Market } from './types.ts'

/** Every paper perp shares one rule set. Notional caps shrink as leverage grows so 2000x stays a small bet. USD throughout. */
const perp = (id: string): Market => ({
  id,
  maxLeverage: 2000,
  minNotional: 10,
  takerFee: 0.0005,
  degenFrom: 100,
  degenProfitFee: 0.1,
  minHoldMs: 60_000,
  tiers: [
    { maxLeverage: 20, maxNotional: 250_000 },
    { maxLeverage: 100, maxNotional: 50_000 },
    { maxLeverage: 500, maxNotional: 20_000 },
    { maxLeverage: 2000, maxNotional: 5_000 },
  ],
})

export const KASTR_PERP = perp('KASTR-PERP')

/** Big caps price from Hyperliquid; the key is the coin name there. */
export const BIG_CAPS = { BTC: perp('BTC-PERP'), ETH: perp('ETH-PERP'), SOL: perp('SOL-PERP'), HYPE: perp('HYPE-PERP') }

export const MARKETS = new Map([KASTR_PERP, ...Object.values(BIG_CAPS)].map(m => [m.id, m]))
