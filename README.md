# Kastrel

An agentic trading chart. A Claude agent watches the big caps and $KASTR, draws structure on your chart with its own cursor, explains what it sees, and trades only inside limits you sign.

Live at [kastrel.org](https://kastrel.org): live prices, a practice account kept in your browser, and a chat that runs on Claude. The wallet factory is on Elysium mainnet. You can deposit, swap between HYPE and USDC, and withdraw, and you sign each step yourself. The contracts have tests, a simulation against the live chain and an [internal review](docs/AUDIT.md), and no outside audit.

## Layout

```
apps/web               Next.js app: landing, user docs, dapp, API routes
apps/worker            market feed, engine writer, KASTR pool watcher, deposit indexer
packages/agent         Claude tools, policy, prompt, tool loop, server tools
packages/market        market structure, Hyperliquid client, pool math
packages/paper-engine  paper perps up to 2000x: math, order book, bot guards, venue
packages/campaign      season scoring, entry rules, referral, sybil checks, public position rules
packages/backtest      replays real data through the engine and the campaign
packages/db            Postgres schema
packages/chain         Elysium config and contracts
design/landing         landing page, served at / by the web app
scripts                tooling
docs                   plan, system design, research
```

## Docs

For users: `/docs` on the site, written in `apps/web/src/docs`. For developers:

- [Plan](docs/PLAN.md): architecture, phases, open decisions
- [System design](docs/SYSTEM.md): trading screen, agent, engine, anti-bot, wallets, campaign, referral, own and public history
- [Research](docs/RESEARCH.md): data APIs, Elysium, paper perps math, custody
- [Backtest](docs/BACKTEST.md): the setups, leverage and season rules on real Hyperliquid data
- [Internal security review](docs/AUDIT.md): what was found, what was fixed, what is still open

## Develop

Node 22.18 or newer runs the TypeScript sources directly.

```
pnpm install
pnpm --filter @kastrel/web dev        # http://localhost:3000, app at /app, docs at /docs
pnpm test        # every package
pnpm typecheck
pnpm backtest    # fetches public Hyperliquid data (cached), rewrites docs/BACKTEST.md
pnpm --filter @kastrel/worker start   # live feed into the paper engine, in memory
```

The web app starts without keys. It reads public Hyperliquid data and a public economic calendar. The chat needs `ANTHROPIC_API_KEY` in `apps/web/.env.local`; without it the short commands still work.

The Wallet page uses the factory named in `packages/chain/deployments/elysium.json`. How it got there: [packages/chain](packages/chain/README.md#deploy).

## Security

Never commit secrets. Copy `.env.example` to `.env.local`. Report vulnerabilities privately (contact to be added in `SECURITY.md` before the repo goes public).
