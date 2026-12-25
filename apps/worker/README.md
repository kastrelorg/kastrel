# worker

The long-lived process. Vercel cannot hold a WebSocket open, so prices, the engine, the wallet indexer and funding live here. The Hyperliquid feed itself is `packages/market/src/feed.ts`, which the web app uses too.

It keeps its state in memory for now, so it only starts when told that this is fine:

```sh
WORKER_STORE=memory pnpm --filter @kastrel/worker start
```

In PowerShell: `$env:WORKER_STORE = 'memory'; pnpm --filter @kastrel/worker start`.

| File | Holds |
|---|---|
| `src/writer.ts` | The single writer. Every change to paper state goes through one queue; a failed write stops it for good |
| `src/store.ts` | What the writer needs from Postgres, and an in-memory version for tests and local runs |
| `src/kastr.ts` | Reads the KASTR pool through Uniswap v4's StateView, keeps a 5 minute TWAP as mark, halts on a sudden move |
| `src/indexer.ts` | Posts what happens in users' wallet contracts once the node's `safe` block covers it: deposits (ERC20 transfers in, native ETH through `NativeReceived`), the owner's withdrawals (`Withdrawn`) and swaps (`Swapped`, two legs), each in token units with its USD value. A swap's own payout is not taken for a deposit. Never touches the paper balance. Idempotent, splits log queries at the RPC's caps on logs and blocks, and reverses replaced blocks |
| `src/calendar.ts` | The economic calendar: the weekly feed every 30 minutes, actual values from FRED every 10 minutes when `FRED_API_KEY` is set, published on the bus for chart markers |
| `src/scheduler.ts` | Clock-aligned jobs and hourly paper funding |
| `src/main.ts` | Wiring from env. Runs on memory only with `WORKER_STORE=memory`, and never in production |

Not done yet: the Postgres store and publishing the bus over Redis to the web app. The KASTR reader is tested against encoded call results only, since the pool does not exist yet.

Tests: `pnpm test`.
