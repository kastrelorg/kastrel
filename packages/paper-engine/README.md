# paper-engine

Pure TypeScript perps simulator. No I/O: the worker feeds it quotes and persists the events it returns.

| File | Holds |
|---|---|
| `src/math.ts` | Maintenance rate, liquidation price up to 2000x, PnL, funding rate, worst-of pricing |
| `src/book.ts` | Virtual order book from pool liquidity, walking the book for fills, price grouping |
| `src/guards.ts` | Anti-bot checks: rate, cooldown, stale or diverging quotes, nonces, minimum hold, churn |
| `src/engine.ts` | Open, close, tick (liquidation, stop, target, resting orders), place, cancel, funding. A halted quote freezes the tick |
| `src/venue.ts` | The only way in: runs the guards in a fixed order before the engine, keeps per-account rate and cooldown state. Closes skip rate limits but not the stale price check |
| `src/markets.ts` | KASTR-PERP and the big caps (BTC, ETH, SOL, HYPE), all on the same leverage tiers up to 2000x |

Design: [docs/SYSTEM.md](../../docs/SYSTEM.md#4-paper-engine). Tests: `pnpm test`.
