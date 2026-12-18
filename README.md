# Kestrel

An agentic trading chart. A Claude agent watches the big caps and $KSTR, draws structure on your chart with its own cursor, explains what it sees, and trades only inside limits you sign.

> Working name. Early stage: landing page under review, app not built yet.

## Layout

```
apps/web               Next.js app: landing, dapp, API routes
packages/agent         Claude tool loop, prompts, tool schemas
packages/paper-engine  paper perps simulator
packages/chain         Elysium config and contracts
design/landing         landing page prototype
scripts                tooling
docs                   plan and research
```

## Docs

- [Plan](docs/PLAN.md): architecture, phases, open decisions
- [Research](docs/RESEARCH.md): data APIs, Elysium, paper perps math, custody

## Local preview

Open `design/landing/index.html` in a browser. No build step.

## Security

Never commit secrets. Copy `.env.example` to `.env.local`. Report vulnerabilities privately (contact to be added in `SECURITY.md` before the repo goes public).
