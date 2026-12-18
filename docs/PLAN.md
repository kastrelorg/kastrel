# Plan

Kestrel is an agentic trading chart: a Claude agent watches big caps and $KSTR, draws structure on the chart with a visible cursor, talks with the user, and trades only inside limits the user signs. "Kestrel" and "$KSTR" are working names.

## Architecture

```
browser (apps/web)                         server (apps/web API routes + worker)
-------------------------------           ----------------------------------------
landing  /                                 /api/agent    Claude manual tool loop, SSE
dapp     /app                              /api/market   proxy + cache for candles
  chart (lightweight-charts)  <---- SSE -- worker       one Hyperliquid WS, fans out
  agent overlay: cursor, drawings          paper-engine  fills, funding, liquidations
  chat + proposal cards  ---- approve ---> policy engine (limits, allowlist, chain ID)
  vault panel                              signer        wallet provider (enclave keys)
                                           Postgres      ledger, journal, season scores
```

Browser-side tools (`draw_on_chart`, `point_at`, `type_in_chat`, `switch_market`) come back from the agent loop as tool calls, the client animates them, then returns the result. That is what makes the agent look alive: every cursor move is a real tool call, not a canned animation.

## Repo layout

| Path | Holds |
|---|---|
| `apps/web` | Next.js app on Vercel: landing at `/`, dapp at `/app`, API routes |
| `packages/agent` | System prompt, tool schemas, the tool loop, autonomy levels |
| `packages/paper-engine` | Pure TypeScript perps simulator, fully unit tested |
| `packages/chain` | Elysium config, $KSTR token and season claim contracts (Foundry) |
| `design/landing` | Standalone landing page, the review artifact before porting |
| `scripts` | One-off tooling (card video export, data backfills) |
| `docs` | This plan, research, security notes |

## Phases

| # | Ship | Done when |
|---|---|---|
| 0 | Landing page artifact | Design signed off |
| 1 | Landing on Vercel | Ported to Next.js, Lighthouse 90+, no horizontal scroll at 360px |
| 2 | Dapp shell, paper only | Live chart from Hyperliquid, agent chats, draws and moves its cursor through real tool calls |
| 3 | Paper engine + $KSTR perps | Isolated margin, TWAP mark, funding, liquidations, ledger, season scoring |
| 4 | Vaults | Create wallet, deposit, policy engine, agent key, kill switch, journal |
| 5 | Token + season | $KSTR on Elysium, 2% season pool, Merkle claim with vesting |
| 6 | Live trading | Gated behind an external audit and legal review |

Paper comes first on purpose: it is the campaign, and it lets the agent prove itself on leverage before it touches real funds.

## Decisions needed from you

1. Final name and ticker (working: Kestrel, $KSTR).
2. Token launch path: our own contract on Elysium, or a launchpad (Montra, Ascend) with locked liquidity.
3. Total supply, so the 2% season pool becomes a real number.
4. Wallet provider: Privy or Turnkey (both need a check that they sign for chain 99901).
5. Where live auto-trading happens later: Hyperliquid perps through an agent wallet is the natural fit.
6. Paper max leverage (landing says up to 20x) and season length.
7. Legal review before live trading: a custodial agent placing leveraged trades, plus token rewards, is regulated in many places.

## Security baseline for the public repo

- Secrets only in Vercel env vars and `.env.local`; `.env.example` lists names, never values.
- Secret scanning (gitleaks) in pre-commit and CI; Dependabot on.
- Auth by wallet signature (SIWE); rate limits and a per-user Claude token budget on `/api/agent`.
- Treat token names, news and chat content as untrusted input to the model. The policy engine, not the prompt, is the boundary.
- `SECURITY.md` with a disclosure contact before the repo goes public.
