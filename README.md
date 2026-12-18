# Kestrel

An agentic trading chart. A Claude agent watches the big caps and $KSTR, draws structure on your chart with its own cursor, explains what it sees, and trades only inside limits you sign.

> Working name. Early stage: landing page under review; the core logic packages are built and tested, the app is not.

## Layout

```
apps/web               Next.js app: landing, dapp, API routes
packages/agent         Claude tools, policy, prompt, tool loop
packages/paper-engine  paper perps up to 2000x: math, order book, bot guards
packages/campaign      season scoring, referral, sybil checks, KOL feed
packages/db            Postgres schema
packages/chain         Elysium config and contracts
design/landing         landing page prototype
scripts                tooling
docs                   plan, system design, research
```

## Docs

- [Plan](docs/PLAN.md): architecture, phases, open decisions
- [System design](docs/SYSTEM.md): trading screen, agent, engine, anti-bot, wallets, campaign, referral, history, KOL tracker
- [Research](docs/RESEARCH.md): data APIs, Elysium, paper perps math, custody

## Develop

Node 22.18 or newer runs the TypeScript sources directly.

```
pnpm install
pnpm test        # every package
pnpm typecheck
```

Open `design/landing/index.html` in a browser to preview the landing page. No build step.

## Security

Never commit secrets. Copy `.env.example` to `.env.local`. Report vulnerabilities privately (contact to be added in `SECURITY.md` before the repo goes public).
