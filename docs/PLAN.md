# Plan

Kastrel is an agentic trading chart: a Claude agent watches big caps and $KASTR, draws structure on the chart with a visible cursor, talks with the user, and trades only inside limits the user signs. "$KASTR" is a working ticker.

## Architecture

```
browser (apps/web)                         server (apps/web API routes + worker)
-------------------------------           ----------------------------------------
landing  /                                 /api/agent    Claude manual tool loop, SSE
dapp     /app                              /api/market   proxy + cache for candles
  chart (lightweight-charts)  <---- SSE -- worker       one Hyperliquid WS, fans out
  agent overlay: cursor, drawings          paper-engine  fills, funding, liquidations
  chat + proposal cards  ---- approve ---> policy engine (limits, allowlist, chain ID)
  wallet panel                             relayer       gas for owner-signed actions
                                           Robinhood     a wallet contract per user: the owner signs, the agent can only offer a swap
                                           Postgres      ledger, journal, season scores
```

Browser-side tools (`point_at`, `draw_on_chart`, `write_note`, `type_in_field`, `switch_view`) come back from the agent loop as tool calls, the client animates them, then returns the result. That is what makes the agent look alive: every cursor move is a real tool call, not a canned animation.

The full design (screen anatomy, agent turn, engine, anti-bot, wallets, campaign, referral, own and public position history, routes) is in [SYSTEM.md](SYSTEM.md).

## Repo layout

| Path | Holds |
|---|---|
| `apps/web` | Next.js app on Vercel: landing at `/`, dapp at `/app`, API routes. Practice account in the browser, chat on Claude, wallet with swaps signed by the owner |
| `apps/worker` | Long-lived process: Hyperliquid feed, the single engine writer, KASTR pool watcher, wallet indexer, economic calendar, funding |
| `packages/agent` | System prompt, tool schemas, input validation, policy, the tool loop, server tools |
| `packages/market` | Market structure detection, Hyperliquid info client, Uniswap v4 pool math and TWAP |
| `packages/paper-engine` | Pure TypeScript perps simulator: math, virtual order book, bot guards, engine, venue |
| `packages/campaign` | Season scoring, entry rules and allocation, referral rules, sybil clusters, rules for public positions and mirroring |
| `packages/backtest` | Replays real Hyperliquid data through the engine and campaign code; writes `docs/BACKTEST.md` |
| `packages/db` | Postgres schema |
| `packages/chain` | Robinhood Chain config, the per-user wallet contract and its factory (Foundry), their ABI and calldata helpers; later the $KASTR token and season claim |
| `design/landing` | The landing page, one self-contained file; `apps/web` copies it to `/` on every build |
| `scripts` | One-off tooling (card video export, data backfills) |
| `docs` | This plan, research, security notes |

## Phases

| # | Ship | Done when |
|---|---|---|
| 0 | Landing page artifact | Design signed off |
| 1 | Landing on Vercel | Ported to Next.js, Lighthouse 90+, no horizontal scroll at 360px |
| 2 | Dapp shell, paper only | Live chart from Hyperliquid, agent chats, draws and moves its cursor through real tool calls |
| 3 | Paper engine + $KASTR perps | Isolated margin up to 2000x, TWAP mark, funding, liquidations, order book, bot guards, ledger, history and share cards |
| 4 | Wallets | Wallet contract tested and audited, factory deployed, deposits indexed, owner withdrawals and relays, agent swaps within caps, kill switch, journal |
| 5 | Token + season | $KASTR on Robinhood Chain, 2% season pool, referrals, verified X link for the KOL badge, Merkle claim with vesting |
| 6 | Live trading | Gated behind an external audit and legal review |

Paper comes first on purpose: it is the campaign, and it lets the agent prove itself on leverage before it touches real funds.

## Decisions needed from you

1. Final ticker (working: $KASTR).
2. Token launch path: our own contract on Robinhood Chain, or a launchpad there, with locked liquidity.
3. Total supply, so the 2% season pool becomes a real number.
4. Where live auto-trading happens later: Lighter's perps on Robinhood Chain fit best: a key can be limited to trading, to named markets and to an end date (RESEARCH.md section 1). Hyperliquid through an agent wallet is the other candidate.
5. Season length, number of seasons and the final split of the 2% (placeholder: 1% and 1%).
6. Legal review before live trading: an agent placing leveraged trades, plus token rewards, is regulated in many places.

Settled: max leverage 2000x; every balance in USD; Robinhood Chain, 4663, since 2026-12-25 (measured on the public RPC, see RESEARCH.md); season entry is joining, a $100 deposit, $10M of eligible volume and 5 eligible trades; everyone starts with $100,000 of paper USD, no refills; out of the season at 30% below peak or 10% down in a day, or for conduct (SYSTEM.md sections 4, 5 and 7); custody is a wallet contract per user that only the user's key can withdraw from, with the agent as a swap-only operator inside daily caps the user sets, instead of Privy or Turnkey (SYSTEM.md section 6).

## Security baseline for the public repo

- Secrets only in Vercel env vars and `.env.local`; `.env.example` lists names, never values.
- GitHub's secret scanning and push protection on; Dependabot on; tests and typecheck on every push.
- Auth by wallet signature (SIWE); rate limits and a per-user Claude token budget on `/api/agent`.
- Treat token names, news and chat content as untrusted input to the model. The policy engine, not the prompt, is the boundary.
- `SECURITY.md` says how to report a problem in private.
