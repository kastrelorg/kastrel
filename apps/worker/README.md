# worker

The long-lived process. Vercel cannot hold a WebSocket open, so prices, the engine, deposits and funding live here.

```
pnpm --filter @kestrel/worker start
```

| File | Holds |
|---|---|
| `src/feed.ts` | One WebSocket to Hyperliquid: asset contexts (about once a second, the source of quotes), books, trades, candles. Pings to stay alive, reconnects with backoff, resubscribes |
| `src/writer.ts` | The single writer. Every change to paper state goes through one queue; a failed write stops it for good |
| `src/store.ts` | What the writer needs from Postgres, and an in-memory version for tests and local runs |
| `src/kstr.ts` | Reads the KSTR pool through Uniswap v4's StateView, keeps a 5 minute TWAP as mark, halts on a sudden move |
| `src/indexer.ts` | Credits ERC20 deposits into vaults in USD once 12 blocks deep, idempotently, and reverses replaced blocks |
| `src/scheduler.ts` | Clock-aligned jobs and hourly paper funding |
| `src/main.ts` | Wiring from env. Refuses to run in production until the Postgres store exists |

Not done yet: the Postgres store, publishing the bus over Redis to the web app, and native HYPE deposits (an open decision). The KSTR reader is tested against encoded call results only, since the pool does not exist yet.

Tests: `pnpm test`.
