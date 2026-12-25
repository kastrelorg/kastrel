# worker

The long-lived process. Vercel cannot hold a WebSocket open, so prices, the engine, the wallet indexer and funding live here.

```
pnpm --filter @kastrel/worker start
```

| File | Holds |
|---|---|
| `src/feed.ts` | One WebSocket to Hyperliquid: asset contexts (about once a second, the source of quotes), books, trades, candles. Pings to stay alive, reconnects with backoff, resubscribes |
| `src/writer.ts` | The single writer. Every change to paper state goes through one queue; a failed write stops it for good |
| `src/store.ts` | What the writer needs from Postgres, and an in-memory version for tests and local runs |
| `src/kastr.ts` | Reads the KASTR pool through Uniswap v4's StateView, keeps a 5 minute TWAP as mark, halts on a sudden move |
| `src/indexer.ts` | Posts what happens in users' wallet contracts once the node's `safe` block covers it: deposits (ERC20 transfers in, native ETH through `NativeReceived`), the owner's withdrawals (`Withdrawn`) and swaps (`Swapped`, two legs), each in token units with its USD value. A swap's own payout is not taken for a deposit. Never touches the paper balance. Idempotent, splits log queries at the RPC's caps on logs and blocks, and reverses replaced blocks |
| `src/calendar.ts` | The economic calendar: the weekly feed every 30 minutes, actual values from FRED every 10 minutes when `FRED_API_KEY` is set, published on the bus for chart markers |
| `src/scheduler.ts` | Clock-aligned jobs and hourly paper funding |
| `src/main.ts` | Wiring from env. Refuses to run in production until the Postgres store exists |

Not done yet: the Postgres store and publishing the bus over Redis to the web app. The KASTR reader is tested against encoded call results only, since the pool does not exist yet.

Tests: `pnpm test`.
