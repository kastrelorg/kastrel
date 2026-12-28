<div align="center">

<a href="https://kastrel.org"><img src="marketing/banners/github.jpg" alt="Kastrel" width="100%"></a>

<h3>A trading chart with an agent that works on it beside you</h3>

<p>It reads the market, draws on your chart, writes down why, and waits for your yes.</p>

<p>
<a href="https://kastrel.org"><img alt="Website" src="https://img.shields.io/badge/kastrel.org-F0A24C?style=for-the-badge&logo=googlechrome&logoColor=0D0D0D&labelColor=F0A24C"></a>
<a href="https://kastrel.org/app"><img alt="Open the app" src="https://img.shields.io/badge/Open_the_app-0D0D0D?style=for-the-badge&logo=vercel&logoColor=F0A24C"></a>
<a href="https://kastrel.org/docs"><img alt="User docs" src="https://img.shields.io/badge/User_docs-0D0D0D?style=for-the-badge&logo=gitbook&logoColor=F0A24C"></a>
</p>

<!--
  Social badges. Put the real names in and take this line and the closing one away.
<p>
<a href="https://x.com/NAME"><img alt="X" src="https://img.shields.io/badge/@NAME-0D0D0D?style=for-the-badge&logo=x&logoColor=FFFFFF"></a>
<a href="https://t.me/NAME"><img alt="Telegram" src="https://img.shields.io/badge/Telegram-0D0D0D?style=for-the-badge&logo=telegram&logoColor=26A5E4"></a>
<a href="https://discord.gg/NAME"><img alt="Discord" src="https://img.shields.io/badge/Discord-0D0D0D?style=for-the-badge&logo=discord&logoColor=5865F2"></a>
</p>
-->

<p>
<a href="LICENSE"><img alt="License: BUSL 1.1" src="https://img.shields.io/badge/license-BUSL_1.1-F0A24C?style=flat-square&labelColor=1A1714"></a>
<a href="packages/chain"><img alt="Robinhood Chain, 4663" src="https://img.shields.io/badge/Robinhood_Chain-4663-F0A24C?style=flat-square&logo=ethereum&logoColor=F0A24C&labelColor=1A1714"></a>
<a href="packages/chain/contracts"><img alt="Solidity 0.8.28" src="https://img.shields.io/badge/Solidity-0.8.28-F0A24C?style=flat-square&logo=solidity&logoColor=F0A24C&labelColor=1A1714"></a>
<a href="https://repo.sourcify.dev/4663/0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A"><img alt="Contract source verified on Sourcify" src="https://img.shields.io/badge/source-verified_on_Sourcify-F0A24C?style=flat-square&logo=ethereum&logoColor=F0A24C&labelColor=1A1714"></a>
<img alt="Uniswap v4" src="https://img.shields.io/badge/Uniswap-v4-F0A24C?style=flat-square&labelColor=1A1714">
<img alt="Claude" src="https://img.shields.io/badge/agent-Claude-F0A24C?style=flat-square&logo=claude&logoColor=F0A24C&labelColor=1A1714">
</p>
<p>
<img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-F0A24C?style=flat-square&logo=typescript&logoColor=F0A24C&labelColor=1A1714">
<img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-F0A24C?style=flat-square&logo=nextdotjs&logoColor=F0A24C&labelColor=1A1714">
<img alt="React 19" src="https://img.shields.io/badge/React-19-F0A24C?style=flat-square&logo=react&logoColor=F0A24C&labelColor=1A1714">
<img alt="Node 22.18 or newer" src="https://img.shields.io/badge/Node-22.18+-F0A24C?style=flat-square&logo=nodedotjs&logoColor=F0A24C&labelColor=1A1714">
<img alt="pnpm 11" src="https://img.shields.io/badge/pnpm-11-F0A24C?style=flat-square&logo=pnpm&logoColor=F0A24C&labelColor=1A1714">
<a href="https://github.com/kastrelorg/kastrel/actions/workflows/ci.yml"><img alt="Tests and types" src="https://github.com/kastrelorg/kastrel/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="SECURITY.md"><img alt="Security policy" src="https://img.shields.io/badge/security-policy-F0A24C?style=flat-square&logo=shieldsdotio&logoColor=F0A24C&labelColor=1A1714"></a>
</p>

</div>

<br>

![The Kastrel chart, with levels and a note the agent wrote](apps/web/public/shots/trading.webp)

## What it does

| | |
|---|---|
| **Reads the chart with you** | Structure, levels, fair value gaps, indicators, news and what the big accounts hold. It uses its own cursor, so you see what it looks at. |
| **Writes down why** | Notes pinned to the candle they are about, each with the price that would prove it wrong. When a read changes, it answers its own note. |
| **Checks what others post** | Give it a chart picture, a TradingView idea or a post on X. It compares the claim with live prices and says whether it holds up, with reasons for and against. |
| **Asks first** | Every order it builds waits for you. Change the size, the leverage or the stop first if you like. You also set the limits for what it may suggest, and code outside the model enforces them. |
| **Practises on real prices** | A paper account with up to 2000x leverage, an order book, funding and liquidations that follow the live market. |
| **Keeps your money yours** | A wallet contract per user on Robinhood Chain that swaps between ETH and USDG. Only your key can take anything out. Kastrel holds none. |

## How it fits together

```mermaid
flowchart LR
  prices[(Live prices)] --> chart[Your chart]
  chart --> agent[Agent on Claude]
  agent -- proposes --> limits{Limits you set}
  limits -- draws, writes --> chart
  limits -- an order --> yes([Your yes])
  yes --> paper[Paper account]
  yes -- signed by your key --> wallet

  subgraph chain [Robinhood Chain]
    wallet[Your wallet contract] <--> pools[Uniswap v4 pools]
  end
```

The model only ever proposes. Each tool call is checked by ordinary code before it does anything, and nothing reaches the chain without your signature.

## Layout

| Path | What is in it |
|---|---|
| [`apps/web`](apps/web) | The site: landing page, user docs, the app and its API routes |
| [`apps/worker`](apps/worker) | Market feed, engine writer, pool watcher, wallet indexer |
| [`packages/agent`](packages/agent) | Claude's tools, the policy, the prompt and the tool loop |
| [`packages/market`](packages/market) | Market structure, indicators, Hyperliquid client, pool math |
| [`packages/paper-engine`](packages/paper-engine) | Perpetuals on paper: margin, funding, liquidation, order book, bot guards |
| [`packages/campaign`](packages/campaign) | Season scores, entry rules, referrals, sybil checks |
| [`packages/backtest`](packages/backtest) | Replays real data through the engine |
| [`packages/chain`](packages/chain) | The wallet contracts, their tests and tools |
| [`packages/db`](packages/db) | Postgres schema |
| [`design`](design), [`marketing`](marketing) | The landing page, the logo, banners and posters |

## Run it

You need Node 22.18 or newer, which runs the TypeScript sources directly, and pnpm.

```sh
pnpm install
pnpm --filter @kastrel/web dev     # http://localhost:3000, the app at /app
```

It starts without any key. For free chat, put `ANTHROPIC_API_KEY` in `apps/web/.env.local`; without it the short commands still work. All settings are listed in [`.env.example`](.env.example).

```sh
pnpm test                               # every package, the Solidity tests too
pnpm typecheck
pnpm backtest                           # fetches public data, rewrites docs/BACKTEST.md
pnpm --filter @kastrel/chain simulate   # a wallet's whole life against the live chain, sends nothing
pnpm --filter @kastrel/chain attack     # hostile hooks and callers against the real Uniswap bytecode
```

## Read more

| | |
|---|---|
| [System design](docs/SYSTEM.md) | How each part works, and why |
| [Backtest](docs/BACKTEST.md) | What the setups did on real data. None of them clearly beat a coin flip after fees, and the agent says so |
| [Security review](docs/AUDIT.md) | What we found in our own code, what was fixed and what is open |
| [Research](docs/RESEARCH.md) | Data sources, the chain, the math |
| [Roadmap](docs/ROADMAP.md) | What works, what comes next, what is undecided |
| [Changelog](CHANGELOG.md) | What changed, day by day |

## Security

Found something? Please report it in private: [SECURITY.md](SECURITY.md). The contracts are tested, simulated against the live chain, reviewed by us, and [used once with real money](packages/chain/README.md#the-first-wallet-2026-12-27). Nobody outside has audited them yet. The factory that makes the wallets is at [`0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A`](https://robinhoodchain.blockscout.com/address/0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A) on Robinhood Chain. Its code is what [`packages/chain`](packages/chain) compiles to, byte for byte, and [Sourcify](https://repo.sourcify.dev/4663/0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A) has confirmed that on its own.

## Contributing

Bug reports and small fixes are welcome, and for anything larger an issue comes first. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, the checks and how we write code.

## Who builds it

[kastrelorg](https://github.com/kastrelorg), together with [Claude](https://claude.com/claude-code). Commits Claude worked on name it as co-author.

## License

[Business Source License 1.1](LICENSE). Read it, run it for yourself, change it and test it freely. Offering it to others, or something built from it, needs our permission until 25 December 2030. From then on it is MIT. Files with an MIT header are MIT today.

The name Kastrel, the logo and the pictures in `design/brand` and `marketing` are not part of that license. Charts are drawn with [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) (Apache 2.0).

<sub>Kastrel is independent. It is not run, backed or endorsed by Robinhood, Uniswap, Hyperliquid, Paxos or Anthropic; their names say what it works with. Nothing here is financial advice.</sub>
