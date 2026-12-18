import type { Market } from './types.ts'

/** Paper perp on our own token. Notional caps shrink as leverage grows so 2000x stays a small bet. */
export const KSTR_PERP: Market = {
  id: 'KSTR-PERP',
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
}
