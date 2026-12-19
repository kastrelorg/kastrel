# @kestrel/web

The landing page at `/` and the app at `/app`. A preview: everything a visitor does stays in their browser.

```
pnpm --filter @kestrel/web dev      # http://localhost:3000
pnpm --filter @kestrel/web test
pnpm --filter @kestrel/web build
```

| Path | What |
|---|---|
| `src/lib/live.ts` | Prices, book and trades from Hyperliquid; candles with gaps refilled |
| `src/lib/ledger.ts`, `account.ts` | The practice account: the real paper venue, replay of missed time, loss lines |
| `src/lib/read-chart.ts`, `agent.ts` | The rule-based read, and how its steps pass policy and reach the screen |
| `src/lib/marks.ts` | Drawings, notes and comments, and the check that says when a note was wrong |
| `src/lib/chart/` | The chart outside React: series, drawings, where things sit |
| `src/lib/public-history.ts` | Trades rebuilt from public fills; X handles read from account names |
| `src/components/` | One file per piece of the screen |
| `scripts/landing.mjs` | Copies `design/landing/` (the page and its images) into `public/` before dev and build |
| `scripts/traders.mjs` | Rebuilds the list of public accounts from Hyperliquid's leaderboard |

Deployed on Vercel with `apps/web` as the root directory. No environment variables.

Charts by [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) (Apache 2.0); its logo on the chart is the attribution the license asks for.
