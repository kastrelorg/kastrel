# Research: APIs, chain, paper perps, custody

Snapshot taken 2026-12-18. Items marked **verify** come from secondary sources and must be checked against the primary docs before we build on them.

## 1. Elysium (where $KASTR launches)

| | |
|---|---|
| What it is | Kinetiq's Layer 2 for the Hyperliquid ecosystem, an Arbitrum Orbit chain that settles to HyperEVM (chain 999) |
| Mainnet | Live since 2026-11-09 |
| Chain ID | **99901, verified 2026-12-18**: `eth_chainId` on the public RPC returns `0x1863d`. Testnet 99801 (third-party sources) |
| Gas | HYPE. `eth_gasPrice` was 0.5 gwei, so a 200k-gas call costs about 0.0001 HYPE |
| Public RPC | `https://rpc.elysium.kinetiq.xyz`, testnet `https://testnet-rpc.elysium.kinetiq.xyz` |
| Explorer | `elysium.kinetiq.xyz/explorer` |
| Paid RPC | Alchemy, QuickNode, Dwellir, Chainstack all list it |
| DEX venues | Uniswap v4 and Aerodrome Slipstream pools are indexed by Bitquery |
| Launchpads | Montra (dominant by volume), Ascend, Navo, others |

Measured on the public RPC on 2026-12-18:

| | |
|---|---|
| Node | `nitro` (`web3_clientVersion`), so Arbitrum Nitro rules apply |
| Block time | 0.14 s on average over the last 100,000 blocks (block 27,268,621) |
| Finality | `safe` and `finalized` both sat 3,367 blocks (about 8 minutes) behind the head: the last batch posted to HyperEVM. Deposits are credited at `safe` |
| `eth_getLogs` | The cap is **10,000 logs per query** (error -32005); the indexer splits a range in halves when it hits it. No block-span limit was hit up to 100,000 blocks at first; since December 2026 a query without an address is limited to 2,000 blocks |
| Deployed standard contracts | ERC-4337 EntryPoint v0.7 (`0x0000000071727De22E5E9d8BAf0edAc6f37da032`) and v0.8, Multicall3, Permit2, the CREATE2 deployer `0x4e59…956C`, the Safe singleton factory |
| Quirk | PowerShell's `Invoke-RestMethod` timed out against this RPC from Windows while `curl` answered at once. Use a plain HTTP client |

Uniswap v4 on Elysium, found from swap logs on 2026-12-19 (head block 27,288,007). No official deployment list for this chain was found, so these are what the chain shows, not what Uniswap publishes:

| | |
|---|---|
| PoolManager candidates | `0x5c54a7293d96b11a29a0256ee8dfdbc3059637da`, about 26,000 swaps in the last 30,000 blocks; `0xe2e105d3f7209a9da11f83ccf3e7398a753823f1`, about 6,500. Both carry 24,009 bytes of code and answer v4's `unlock`, `swap`, `sync`, `settle`, `take`, `extsload`, `initialize` and `protocolFeeController`; `owner()` is zero on the first and `0xA9aE0c5eb238a519b7f5Af27415eb6Dd0744Da8D` on the second (checked 2026-12-22); all an owner can do in v4 is set the protocol fee, capped at 0.1% |
| Recent pools | native HYPE (currency0 = zero address) against new tokens, fee 0, tick spacing 200, hooks `0x8680965555DCEa2a4c0Ed3a29e59a8AA424E6acC`, most likely a launchpad's |
| Rechecked 2026-12-22 | `0xe2e1…` holds the busiest HYPE/USDC pool (no hook, fee 3000, tick spacing 60, USDC `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65`); `0x5c54…` holds the launchpad tokens. A wallet needs both |
| For us | The factory is fixed to both managers at deployment (`POOL_MANAGERS` in `packages/chain/src/elysium.ts`), and an owner approves pools per manager. `pnpm --filter @kastrel/chain simulate` swaps through each of them on live state |

Watch out: there are unrelated chains also called "Elysium" (chain 1338, 1339, an Avalanche L1 on 5782), and viem's `elysiumTestnet` export points at the unrelated one, so define the chain by hand. Elysium itself has no native token; anything selling an "Elysium token" is a scam per several sources.

Why it fits us: the users we want already live in the Hyperliquid ecosystem, and big-cap perp data from Hyperliquid is free (section 2).

## 2. Market data

| Source | Use | Key | Limits |
|---|---|---|---|
| **Hyperliquid `/info` + WS** | Primary feed for BTC, ETH, SOL, HYPE and other big caps. `candleSnapshot` for history (last 5000 candles), `candle` and `allMids` subscriptions for live | none | REST: 1200 weight/min per IP. WS: about 100 connections, 1000 subscriptions per IP (**verify**) |
| **Binance spot public** | Backup feed, deeper history via `data.binance.vision` | none | IP-weighted; a single WS connection lives 24h; 429 then 418 ban if you ignore backoff |
| **GeckoTerminal** | $KASTR pool candles once indexed | none | 30 calls/min, beta, "not for production polling". Elysium support **not confirmed** |
| **Elysium RPC directly** | $KASTR price of record: read pool state and swap logs, compute our own TWAP | none | Public RPC for dev, paid RPC in prod |

Decision: big caps come from Hyperliquid over one server-side WebSocket that fans out to clients (never one socket per browser). $KASTR mark price is computed by us from on-chain pool data, because it is the input to paper liquidations and must not depend on a third-party indexer.

## 3. Claude API (the agent)

- Model: `claude-opus-5-5` ($4 / $20 per MTok, 1M context). Thinking is always on; control depth with `output_config.effort` (default `medium`).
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
| **Coinbase CDP server wallets** | TEE keys, spend limits, allowlists | Built around Coinbase-supported networks; Elysium support unlikely, **verify** |

Chosen instead (2026-12-19): a wallet contract per user that the user's own key owns, with the agent as a swap-only operator inside on-chain daily caps (SYSTEM.md section 6). The limits then live in the contract rather than in a provider's policy engine, no third party holds a key, and chain 99901 needs no provider support. The providers above stay the fallback if account abstraction on Elysium turns out to be needed.

The earlier recommendation was Privy or Turnkey for the per-user vault, with the agent signing through a **separate, scoped key**. For live trading on Hyperliquid, the native **API (agent) wallet** fits: the master wallet approves an agent address once, and the agent can place orders. Third-party docs describe these as trade-only with no withdrawal rights; **verify** against Hyperliquid's own "approve an API wallet" docs, and set an expiry on every agent key.

Non-negotiables:

1. No raw private key ever touches our database or logs.
2. Limits (max leverage, max size, daily loss, market allowlist, chain ID) are enforced in code before signing. The prompt never enforces anything.
3. Kill switch revokes the agent key in one call.
4. Every tool call is journaled with the model's stated reason.

## 6. Card footage

The landing cards currently play loops rendered live on canvas: sharp at any size and a few KB. If we want MP4s (for social posts or the Vercel build), headless Edge and ffmpeg are installed locally, so `scripts/` can record each card loop to video. Free stock footage sources with permissive licenses: Pexels, Mixkit, Coverr. Every downloaded clip gets reviewed before it ships.

## Sources

- Elysium: [Kinetiq mainnet post](https://kinetiq.xyz/blog/elysium-mainnet-launch), [launch-day recap](https://airdropalert.com/blogs/elysium-launch-day/), [Bitquery Elysium pools](https://docs.bitquery.io/docs/blockchain/elysium/elysium-liquidity-pools-api/), [chain settings guide](https://titanlocker.com/articles/elysium-chain-id-rpc-add-to-wallet), [launchpad data](https://www.weex.com/learn/articles/what-is-a-crypto-launchpad-what-200000-montra-tokens-show-nsd0exghy4v32wxmd7200uro)
- Hyperliquid: [rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits), [WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions), [candleSnapshot](https://docs.chainstack.com/reference/hyperliquid-info-candle-snapshot), [approveAgent](https://docs.chainstack.com/reference/hyperliquid-exchange-approve-agent), [agent wallets](https://www.dynamic.xyz/docs/recipes/integrations/hyperliquid-agent-wallets)
- Binance: [WS streams](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams), [rate limits](https://developers.binance.com/docs/binance-spot-api-docs/websocket-api/rate-limits)
- GeckoTerminal: [keyless API](https://docs.coingecko.com/docs/keyless-public-api), [FAQ](https://apiguide.geckoterminal.com/faq)
- Custody: [Privy agentic wallets](https://docs.privy.io/recipes/wallets/agentic-wallets), [Privy Hyperliquid policies](https://docs.privy.io/recipes/hyperliquid/policies-and-offline-actions.md), [Coinbase server wallets](https://coinbase.com/cdp-wallets), [Alchemy session keys](https://www.alchemy.com/overviews/agent-wallets-session-permission-model)
- Perps math: [Bybit isolated liquidation](https://www.bybit.com/en/help-center/article/Liquidation-Price-Calculation-under-Isolated-Mode-Unified-Trading-Account), [OKX isolated margin](https://www.okx.com/en-us/help/iv-isolated-margin-mode)
