# Research: APIs, chain, paper perps, custody

Snapshot taken 2026-12-18, the chain in section 1 on 2026-12-25. Items marked **verify** come from secondary sources and have to be checked against the primary docs before anything is built on them.

## 1. Robinhood Chain (where the wallet lives and $KASTR launches)

| | |
|---|---|
| What it is | A Layer 2 built with Arbitrum technology that settles to Ethereum |
| Chain ID | **4663, verified 2026-12-25** with `eth_chainId` |
| Gas | ETH, about 0.02 gwei. Deploying the factory takes 2.95M gas, about 0.00006 ETH; a swap costs about a cent |
| Public RPC | `https://rpc.mainnet.chain.robinhood.com`, open to browsers. The docs call it rate limited and not meant for production |
| Spare RPC | `https://4663.rpc.thirdweb.com`, no key, but its log queries reach back 1,000 blocks only |
| Explorer | `robinhoodchain.blockscout.com` |
| Getting ETH there | The canonical Arbitrum bridge (deposits about 10 minutes, withdrawals about 7 days, per third-party guides), or a service such as Relay, whose API quotes this chain |

Measured on the public RPC on 2026-12-25:

| | |
|---|---|
| Block time | about 0.117 s (head near 146.3 million) |
| Finality | `safe` about 760 s behind the head, `finalized` about 1,165 s. Deposits are credited at `safe` |
| `eth_getLogs` | At most 10,000,000 blocks and 10,000 logs per query, each refused with its own message (-32000 "logs matched by query exceeds limit of 10000"). A range that starts at block 0 gives "Invalid parameters" |
| Log times | `blockTimestamp` in logs is always zero here, so times come from the blocks |
| Opcodes and contracts | Transient storage works. The CREATE2 deployer `0x4e59…956C` and Multicall3 are there |

Uniswap v4 on this chain:

| | |
|---|---|
| PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951`, the canonical bytecode apart from its own address |
| V4Quoter | `0x8dc178efb8111bb0973dd9d722ebeff267c98f94`, which names that manager |
| USDG | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`, 6 decimals, issued by Paxos |

ETH/USDG pools, native ETH as currency0. Prices are USDG per ETH at the same moment, ETH being about $1,597:

| Pool | Fee and spacing | Hook | 0.01 ETH | 3 ETH | 100 ETH |
|---|---|---|---|---|---|
| `0xbac3aa3b…` | dynamic, 10 | `0x06a8…6080`: before initialize, before swap. Source on Sourcify, no proxy | 1596.50 | 1595.98 | 1577.73 |
| `0xa791e516…` | dynamic, 1 | `0x987E…BCC0`: before and after initialize, add liquidity and swap. An upgradeable proxy | 1597.38 | 1595.56 | 1538 |
| `0x24107d15…` | 0.01%, 1 | none | about the same | 2.35% worse | too thin |

Neither hook has a "returns delta" flag, so it can change the fee or refuse a swap and nothing else. That is fixed in its address.

**Lighter**, for real perps later: an order book on this chain with USDG as collateral. BTC and ETH up to 50x, smallest order $10, no trading fee shown for standard accounts. An API key can be limited to named markets, after which everything but trading fails, and can carry an end date and an IP list. The owner's own key signs that limit, and a contract wallet cannot. It refuses some countries by location, the US by its terms; whether a given country is allowed has to be checked before we build on it. REST `https://api.rh.lighter.xyz`, socket `wss://api.rh.lighter.xyz/stream`.

Why it fits us: deep ETH pools for the wallet, an order book for real perps on the same chain, and gas in a coin people already have.

## 2. Market data

| Source | Use | Key | Limits |
|---|---|---|---|
| **Hyperliquid `/info` + WS** | Primary feed for BTC, ETH, SOL, HYPE and other big caps. `candleSnapshot` for history (last 5000 candles), `candle` and `allMids` subscriptions for live | none | REST: 1200 weight/min per IP. WS: about 100 connections, 1000 subscriptions per IP (**verify**) |
| **Binance spot public** | Backup feed, deeper history via `data.binance.vision` | none | IP-weighted; a single WS connection lives 24h; 429 then 418 ban if you ignore backoff |
| **GeckoTerminal** | $KASTR pool candles once indexed | none | 30 calls/min, beta, "not for production polling". Lists pools on Robinhood Chain |
| **The chain directly** | $KASTR price of record: read pool state and swap logs, compute our own TWAP | none | Public RPC for dev, paid RPC in prod |

Decision: big caps come from Hyperliquid over one server-side WebSocket that fans out to clients (never one socket per browser). $KASTR mark price is computed by us from on-chain pool data, because it is the input to paper liquidations and must not depend on a third-party indexer.

## 3. Claude API (the agent)

- Model: `claude-opus-5-6` ($4 / $20 per MTok, 1M context). Thinking is always on; control depth with `output_config.effort` (default `medium`).
- Shape: Messages API with a **manual tool loop**, streamed to the browser. A manual loop is the documented choice when a human must approve actions mid-loop, and our UI tools (draw, move cursor, type) run in the browser, not on a server.
- Forced `tool_choice` returns 400 on this model: use `auto`, `strict: true` tools, and steer from the system prompt.
- Turn on server-side refusal fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`).
- Cost control: prompt caching on the frozen system prompt and tool list; call Claude on **events** (a structure change, a user message, an alert), never on every tick; per-user daily token budget.
- Alternative: Managed Agents (Anthropic hosts the loop) fits a scheduled background watcher better than the interactive chart. Keep it in mind for phase 3 alerts.

Tool surface (implemented in `packages/agent/src/tools.ts`, design in [SYSTEM.md](SYSTEM.md#3-the-agent)):

| Runs in | Tool | Notes |
|---|---|---|
| server | `get_market`, `get_candles`, `get_orderbook`, `get_account`, `get_kol_feed`, `set_alert` | read-only, answered at once |
| server | `detect_structure` | deterministic code finds swings, S/R, RBS/SBR, CHoCH/BOS, FVG. The model reasons over these numbers instead of guessing levels from pixels, and cites their ids when it draws |
| browser | `switch_view`, `point_at`, `draw_on_chart`, `clear_drawings`, `type_in_field` | drive the visible cursor, drawings and typing |
| gated | `propose_order`, `close_position`, `set_stop`, `cancel_order` | policy decides allow, ask (approval card) or deny |

There is no withdraw, transfer or key tool. Approvals are not a tool either: the loop saves the turn and resumes when the user taps.

## 4. Paper perps on $KASTR

There is no canonical formula. Every venue documents its own, so we pick one and publish it.

- **Margin mode**: isolated only (simplest to explain, no cross-position contagion).
- **Leverage**: up to 2000x, with notional caps that shrink as leverage grows (see [SYSTEM.md](SYSTEM.md#4-paper-engine)).
- **Liquidation**: maintenance rate `m = min(0.5%, 0.5 / L)`, so it never eats more than half the initial margin even at 2000x. Long `entry × (1 − 1/L) ÷ (1 − m)`, short `entry × (1 + 1/L) ÷ (1 + m)`, checked against the **mark price**, never the last trade. Implemented and tested in `packages/paper-engine/src/math.ts`.
- **Mark price**: 5 minute TWAP of the $KASTR pool, plus a circuit breaker that freezes liquidations when the spot price jumps more than a set percent inside one block window. A thin, newly launched pool is easy to push around, and paper rewards make that worth doing.
- **Funding**: hourly, from the paper open-interest skew (crowded side pays). Funding moves margin, so it also moves the liquidation price.
- **Fees**: simulated taker fee so the scoreboard is not won by churn.
- **Ledger**: Postgres. Every fill, funding payment and liquidation is an append-only row, so season scores can be recomputed from scratch.

## 5. Wallets and custody

| Option | Strength | Caveat |
|---|---|---|
| **Privy** server/embedded wallets | Policy engine evaluated before signing (allow/deny per method and field), key quorums for big transactions | Chain restriction is not a policy condition: enforce chain ID in our code |
| **Turnkey** | Policy engine runs inside the enclave, raw EVM signing works on any chain ID | Lower-level, more glue code |
| **Coinbase CDP server wallets** | TEE keys, spend limits, allowlists | Built around Coinbase-supported networks; support for our chain not checked |

Chosen instead (2026-12-19): a wallet contract per user that the user's own key owns, with the agent as a swap-only operator inside on-chain daily caps (SYSTEM.md section 6). The limits then live in the contract rather than in a provider's policy engine, no third party holds a key, and the chain needs no provider support. The providers above stay the fallback if account abstraction turns out to be needed.

For live trading on Hyperliquid, the native **API (agent) wallet** fits: the master wallet approves an agent address once, and the agent can place orders. Third-party docs describe these as trade-only with no withdrawal rights; **verify** against Hyperliquid's own "approve an API wallet" docs, and set an expiry on every agent key.

Non-negotiables:

1. No raw private key ever touches our database or logs.
2. Limits (max leverage, max size, daily loss, market allowlist, chain ID) are enforced in code before signing. The prompt never enforces anything.
3. Kill switch revokes the agent key in one call.
4. Every tool call is journaled with the model's stated reason.

## Sources

- Robinhood Chain: [Bitquery, chain id and RPC](https://docs.bitquery.io/docs/blockchain/robinhood/robinhood-chain-rpc-chain-id/), [QuickNode, what it is](https://www.quicknode.com/guides/robinhood/what-is-robinhood-chain), [DEXTools, bridging](https://www.dextools.io/tutorials/robinhood-chain-explained-how-to-bridge-eth-2026)
- Hyperliquid: [rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits), [WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions), [candleSnapshot](https://docs.chainstack.com/reference/hyperliquid-info-candle-snapshot), [approveAgent](https://docs.chainstack.com/reference/hyperliquid-exchange-approve-agent), [agent wallets](https://www.dynamic.xyz/docs/recipes/integrations/hyperliquid-agent-wallets)
- Binance: [WS streams](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams), [rate limits](https://developers.binance.com/docs/binance-spot-api-docs/websocket-api/rate-limits)
- GeckoTerminal: [keyless API](https://docs.coingecko.com/docs/keyless-public-api), [FAQ](https://apiguide.geckoterminal.com/faq)
- Custody: [Privy agentic wallets](https://docs.privy.io/recipes/wallets/agentic-wallets), [Privy Hyperliquid policies](https://docs.privy.io/recipes/hyperliquid/policies-and-offline-actions.md), [Coinbase server wallets](https://coinbase.com/cdp-wallets), [Alchemy session keys](https://www.alchemy.com/overviews/agent-wallets-session-permission-model)
- Perps math: [Bybit isolated liquidation](https://www.bybit.com/en/help-center/article/Liquidation-Price-Calculation-under-Isolated-Mode-Unified-Trading-Account), [OKX isolated margin](https://www.okx.com/en-us/help/iv-isolated-margin-mode)
