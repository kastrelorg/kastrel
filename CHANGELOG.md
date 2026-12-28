# Changelog

By day, newest first. Kastrel was called Kestrel until 2026-12-21.

## 2026-12-28

- **Check a shared analysis**: give Kastrel a chart picture, a TradingView link or a post on X. It checks the idea against live prices, gives a verdict with reasons for and against, and builds an order only when the idea holds up, at least in part. The order waits for your yes, like every other.
- Kastrel can look at any coin with a perpetual on Hyperliquid. Orders stay with BTC, ETH, SOL and HYPE.
- Text inside a picture or a post has no say: during a check, code refuses swaps, closes, cancels and moved stops.
- Names of levels on the chart no longer hide behind the names of order lines.

## 2026-12-27

- You set the limits for what Kastrel may suggest: leverage, margin, open positions, and the loss that ends its day.
- The numbers on an order it suggests are fields. Change them on the card or in the ticket before you approve.
- **Suggest a size and stop** in the ticket, for a trade of your own.
- Raising the allowed leverage no longer makes a suggested order smaller.
- The first wallet on Robinhood Chain went through its whole life with real money: create, deposit, swap there and back, withdraw. [The transactions](packages/chain/README.md#the-first-wallet-2026-12-27).
- The wallet page works where a provider blocks Robinhood's public node.
- The code is public, and the source of the contracts is [verified on Sourcify](https://repo.sourcify.dev/4663/0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A).

## 2026-12-25, v0.1.0

- The wallet moved from Elysium to **Robinhood Chain**. The factory is live at `0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A`.
- Swaps are between ETH and USDG. Three Uniswap v4 pools are asked, and the best answer is taken.
- A wallet's address is worked out in the browser, never taken from a node.
- `robots.txt` and a sitemap for the site.
- The worker keeps state in memory only when it is told to.
- License, security policy, contribution guide, roadmap, and checks on every push.

## 2026-12-22

- The chat runs on Claude, with a daily budget and one per visitor.
- A wallet of your own: create, deposit, swap, withdraw. Every step is signed by its owner.
- Second version of the contracts: owner actions cancel waiting relays, swaps carry a deadline, addresses are the same on every chain.
- Risk sizing, partial closes, trailing stops, price alerts, and lines you can drag on the chart.
- A statistics page: volume, funding, and which side the large accounts are on.
- The landing page replays real candles and shows real public trades instead of samples.
- An [internal security review](docs/AUDIT.md), with what is still open.

## 2026-12-21

- **Kestrel is now Kastrel**, at [kastrel.org](https://kastrel.org).
- User docs with search, at `/docs`.
- The logo opens the app. Preview images for shared links.

## 2026-12-19

- The first screen: live chart, practice account, agent notes, public history.
- Economic calendar on the chart, for the agent, and as a guard on new orders.
- Sixteen indicators in one menu, and a fib tool.
- One button and one input for the agent instead of four modes.
- A wallet contract per user, with the agent limited to swaps.

## 2026-12-18

- First commit. Paper perpetuals up to 2000x, market structure, season scoring, the agent's tools and policy, and a backtest that runs the app's own code on real data.
