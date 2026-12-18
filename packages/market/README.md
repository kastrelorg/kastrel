# market

Market data and what the agent reads from it. No state; the Hyperliquid client takes `fetch` as an argument so tests never touch the network.

| File | Holds |
|---|---|
| `src/structure.ts` | Swings confirmed only after the pivot bars, BOS and CHoCH, support and resistance clustered by ATR, RBS/SBR flips, fair value gaps and when they fill. Every item has a time-based id the agent cites when it draws |
| `src/indicators.ts` | Wilder ATR |
| `src/hyperliquid.ts` | Info API client: candles (paged), funding history, book, asset contexts. Errors are thrown, never returned as empty data |
| `src/pool.ts` | Uniswap v4 price from `sqrtPriceX96` or a tick, a time-weighted average, and the breaker that halts a market when spot runs away from it |

Structure is causal: nothing computed on a prefix of candles changes when later candles arrive, which a test checks. That is what keeps the backtest honest.

Tests: `pnpm test`.
