# System design

How the app works end to end: the trading screen, the agent, the paper engine, wallets, the season campaign, referrals, and position history, yours and public. Parts marked **built** exist as tested code; everything else is the design the code will follow. Every balance, fee and payout is in USD.

| Piece | Where | State |
|---|---|---|
| Perps math, virtual order book, bot guards, engine, venue | `packages/paper-engine` | built |
| Market structure (swings, BOS, CHoCH, levels, RBS/SBR, FVG), indicators, sessions, sweeps, economic calendar, Hyperliquid client and live feed, pool math and TWAP | `packages/market` | built |
| Season rules and scoring, allocation, referral, sybil clusters, KOL feed rules | `packages/campaign` | built |
| Agent tools, input validation, policy, system prompt, tool loop, server tools | `packages/agent` | built |
| Backtest on real Hyperliquid data, filter study, season simulation, base rates | `packages/backtest` | built, results in [BACKTEST.md](BACKTEST.md) |
| Wallet contract and factory (Solidity), their ABI and calldata helpers | `packages/chain` | on Robinhood Chain, simulated and used once with real money |
| Worker: market feed, single writer, KASTR pool watcher, wallet indexer, calendar, funding | `apps/worker` | built on an in-memory store |
| Database | `packages/db/schema.sql` | written, not yet migrated; the Postgres store is not written |
| Web app | `apps/web` | built: chart, notes, chat on Claude, practice account, wallet, statistics, public history, user docs. No sign-in, database or worker behind it yet, see "The preview" |
| Claim contract | `packages/chain` | designed below |

## 1. Map

```
browser  /app                          Vercel (Next.js)                       worker (long-lived)
-----------------------                ---------------------------            ------------------------------
chart + agent overlay   <--- SSE ----  /api/stream  prices, positions  <----  market feed: 1 Hyperliquid WS,
order book, trades tape                                                         KASTR pool watcher (per block)
order ticket           ---- POST --->  /api/orders  auth, nonce, rate  ---->  one engine writer for every market
agent panel            <--- SSE ----   /api/agent   tool loop          ---->  Claude API
  approval cards       ---- POST --->  /api/agent/answer                      indexer: wallet contracts on Robinhood Chain
wallet page            ---- POST --->  /api/relay  owner's signature   ---->  relayer pays gas, wallet checks the signature
                                       Postgres (ledger, journal)  Redis (rate limits, fan-out, nonces)
```

Every price a user sees and every fill the engine makes come from the same worker feed, so the chart, the book and the fills never disagree.

### The preview

What `apps/web` runs today, until sign-in, the database and a hosted worker exist:

- **Prices** come from Hyperliquid straight into each browser (`src/lib/live.ts`), one socket per visitor.
- **The practice account** runs the real venue from `packages/paper-engine` in the browser and is kept in localStorage. One tab holds it at a time. When it opens again, the candles it missed are replayed, so closing the tab never dodges a liquidation. Nothing in it counts for a season.
- **The agent** answers through `POST /api/agent`, which runs Claude with a budget per day and per visitor in place of sign-in. The short commands and **Read this chart** use the rule-based read in `src/lib/read-chart.ts`: the same tool calls, built from `detectStructure`. Both go through `validate` and `authorize` and into the journal.
- **A shared analysis** is a picture, a TradingView link or a link to a post on X, checked by the same agent (`src/lib/idea.ts`). The browser redraws every picture as a JPEG of at most 2000 px, loads TradingView's public preview picture itself, and asks `POST /api/post` for the words of a post, which come from X's oEmbed. With `X_BEARER_TOKEN` set, the paid X API adds the post's pictures. Addresses are built from the ids in a link, so nothing a visitor types becomes an address to fetch. Each check starts a new session marked `shared`. In such a session `decide()` refuses `wallet_swap`, `close_position`, `set_stop` and `cancel_order` until the user writes something themselves, because the content comes from a stranger.
- **The wallet is live.** The page creates a wallet, deposits, swaps ETH and USDG, and withdraws, each signed by the owner in their own wallet app. The chat can offer a swap (`wallet_swap`); the browser runs it, so the server never sees a signature or an address.
- **The user docs** at `/docs` are text in `src/docs/*.ts`. Limits, fees, leverage steps, indicator names and backtest results are read from the packages when the site is built, so a page cannot keep an old number. `test/docs.test.ts` checks the links, the figures, and that the chat understands every phrase the docs promise. The search runs in the browser on `/docs/search.json`.
- **Routes that exist:** `/`, `/docs`, `/docs/[page]`, `/docs/search.json`, `/app`, `/app/history`, `/app/season`, `/app/stats`, `/app/wallet`, `POST /api/agent`, `POST /api/post`, `GET /api/calendar`, `GET /api/positioning`, `GET /api/public-history`.

## 2. The trading screen

```
+-- header: market | mark  index  spot | 24h | funding 0.0012%  in 41:20 | OI | long/short ------------+
|                                                  | order book          | order ticket                |
|  chart                                           |  asks (depth bars)  |  Market  Limit  Stop        |
|  + agent overlay: cursor, drawings, labels       |  spread  mid        |  Long / Short               |
|                                                  |  bids               |  margin, leverage 1 to 2000 |
|                                                  |---------------------|  TP / SL, reduce-only       |
|                                                  | trades tape         |  preview: fill, liq, fee    |
|                                                  |  + liquidations     |---------------------------- |
+-- tabs: Positions  Orders  History  Funding  Journal --------------------+ agent panel                 |
|                                                                          |  chat, level 0 to 3, limits |
|                                                                          |  kill switch                |
+--------------------------------------------------------------------------+-----------------------------+
```

**Header.** Mark, index and spot side by side, because liquidations use mark and users should see why. Funding shows the current hourly rate and a countdown. Open interest and the long/short ratio are paper figures from our own engine.

**Chart.** TradingView's open-source lightweight-charts (Apache 2.0, keep its attribution link). Laid out the way traders expect: drawing tools in a rail on the left (trend line, horizontal line, zone, Fib retracement, note), intervals and one Indicators menu on top, the OHLC and indicator values in the corner following the crosshair, the candle's countdown on the price axis. Drawings are painted by a series primitive (`src/lib/chart/drawings.ts`) in the chart's own frame, so they cannot lag behind the candles. Everything the agent draws is amber and everything the user draws is white, so it is always clear who drew what.

**Notes.** The agent writes on the chart with `write_note`: at most three per read, each pinned to a candle, each with the structure id it rests on and, where there is one, the close that would prove it wrong. The app watches that line. When a candle closes past it, the agent comments under its own note that the read was wrong, and the pin is struck through. Users reply under any note and pin their own; under its own notes the agent answers with where the note stands against the price now. A new read replaces the agent's old marks on that market and interval, except notes the user replied to.

**Indicators.** One menu above the chart: sixteen indicators in four groups, each with one plain line that says what it is for. Trend: 20, 50 and 200 EMA, Supertrend, the Ichimoku cloud. Levels: Auto Fib, pivot points, the previous day's high and low, VWAP. Volatility and volume: Bollinger bands, volume, ATR. Momentum: RSI, MACD, stochastic, ADX. ATR and the momentum ones get a pane of their own. The 50 and 200 EMA and volume are on by default, the rest is opt-in so the chart starts clean. Auto Fib measures the biggest move of the last 120 candles (`lastLeg()` in `packages/market/src/fib.ts`) and follows it; the agent draws the same one on request. Killzone bands are not drawn yet. Every line comes from `packages/market/src/indicators.ts`, the same code the agent reads through `get_indicators`, so what the user sees and what the agent cites never disagree.

**Economic calendar on the chart.** Small markers along the bottom of the price pane, one per candle that has a release, built by `chartMarkers()` in `packages/market/src/calendar.ts`:
- Which releases: every US release of high or medium impact, and high-impact releases elsewhere (rate decisions, CPI, GDP of the big economies).
- The icon is a small globe, rose for high impact and peach for medium. Releases in one candle, or too close together to tell apart when zoomed out, share one globe with a count.
- Past releases sit on their candle. Upcoming releases sit beyond the last candle, at their scheduled time, as an outlined marker, so the user sees what is coming before it lands.
- A tap opens a card per release: time in UTC, country, title, and actual, forecast and previous. The actual is colored against the forecast (above or below) only when both exist. An upcoming release shows forecast and previous and a countdown.
- From 30 minutes before a high-impact US release until 15 minutes after, a thin band marks the window on the chart and the order ticket says that agent orders wait for approval.
- On intervals of 4h and above, markers group by candle as on any other interval; on 1d a week of releases can share a few markers.

Sources and their limits: the weekly feed at `nfs.faireconomy.media` gives time, impact, forecast and previous for the current week only, so history on the chart starts from the day the worker begins storing it, and next week's releases appear when the feed rolls over at the weekend. It is an unofficial feed, polled every 30 minutes. Actual values come from FRED (free key, `FRED_API_KEY`) for the main US series only: CPI, core CPI, PPI, core PPI, payrolls, unemployment rate, retail sales, jobless claims, core PCE and GDP. PMI has no free official source for actuals, so a PMI marker shows forecast and previous only.

**Order book.**
- Big caps: Hyperliquid's real `l2Book` stream, aggregated to the selected tick (grouping control). Paper orders never touch that liquidity. Fills are simulated by walking the book, and the user's own resting paper orders show as a small marker on their price row, not as added depth.
- KASTR-PERP: a virtual book built from the on-chain pool's liquidity (`ammBook` in the engine, levels from 0.1% to 10% away), labeled "Depth from pool". It refreshes on every swap.
- Cumulative depth bars, spread in price and basis points, mid price. Rows update at most 10 times a second and only through transforms and text, never by rebuilding the list.

**Trades tape.** Big caps from Hyperliquid's trade stream; KASTR from pool swap events. A second feed lists paper liquidations across the platform (account hidden unless it trades in public).

**Order ticket.**
- Market, limit and stop tabs. Long and short. Margin as an amount or as 25, 50, 75 or 100 percent of free margin.
- Leverage on a log slider from 1 to 2000 with 10x, 100x, 500x and 2000x presets. Above 100x a degen badge explains the fee and the 60 second rule before the user can submit.
- Take profit and stop loss. Reduce-only for resting orders.
- Live preview: expected fill including book impact, liquidation price and its distance in percent, the fee (or 10% of profit in degen), and the notional cap for the chosen leverage.

**Account strip.** Equity, free margin, unrealized PnL, today's PnL, season rank.

**Bottom tabs.** Positions (with inline TP/SL edit and 25/50/100% close), resting orders, history (section 9), funding payments, and the agent journal: every tool call the agent made, what policy decided, and why.

**Agent panel.** Chat, the level selector, the limits editor, approval cards, and the kill switch, which stays visible at every level and stops all agent actions in one tap.

**Mobile.** Chart full width; book and trades behind a tab; the ticket opens as a bottom sheet; the agent panel is a drawer. When the agent points at something that is off screen, the UI opens that panel first, then moves the cursor.

## 3. The agent

### Levels

| Level | Name | The agent may |
|---|---|---|
| 0 | Observe | read data, answer, set alerts |
| 1 | Annotate | also draw on the chart |
| 2 | Propose | also build orders; every order waits for the user's tap |
| 3 | Delegate | orders inside the user's limits go through when its stated confidence meets the user's threshold |

Four levels in a row of buttons confused new users, so the app shows three plain choices under Help (only talk, draw, suggest orders), which are levels 0 to 2, with the third as the default. Level 3 stays in the policy and is not offered in the preview: nothing the rule-based reader finds is sure enough to act on alone, and a saved level 3 is read back as 2.

Beside the level and the stop button there are numbers: market allowlist, max leverage, max margin per trade, max open positions, daily loss stop, confidence threshold. The user sets the four about size and loss in the app, under Help, inside `LIMIT_RANGE`; `DEFAULT_LIMITS` (`packages/agent/src/policy.ts`) holds what we suggest. Until there are accounts the browser keeps them, and sends them along with each chat request, where they are checked and told to the model as text. The table `agent_limits` is ready for later.

The limits bind the agent, not the user. On the approval card the user can change margin, leverage, stop and target, also past the limits; then only the engine's own rules apply, the journal says the user changed it, and the model is told which numbers were used.

### Tools

Defined in `packages/agent/src/tools.ts`. Every tool is sent on every request, whatever the level, so the cached prompt prefix never changes; the level is enforced by policy.

| Runs | Tools | From level |
|---|---|---|
| server | `get_market`, `get_candles`, `get_orderbook`, `detect_structure`, `get_indicators`, `get_calendar`, `get_account`, `get_wallet`, `get_kol_feed`, `set_alert` | 0 |
| browser | `switch_view`, `point_at`, `rate_idea` | 0 |
| browser | `draw_on_chart`, `write_note`, `clear_drawings` | 1 |
| browser | `type_in_field` | 2 |
| gated | `propose_order` (stop loss required), `close_position`, `set_stop`, `cancel_order`, `wallet_swap` | 2 |

There is no tool that withdraws, transfers, exports a key or names a destination, and a test fails if one is added. `wallet_swap` is the only tool that touches real funds, and its input has no address field: the wallet contract builds the swap itself and keeps the proceeds (section 6).

`rate_idea` puts the verdict on a shared analysis on screen: one of four outcomes, the author's levels, and up to four reasons, each for or against. What follows from the numbers is worked out in the app (`src/lib/verdict.ts`): reward to risk, and whether price is already past the stop or the target.

Server tools run in `packages/agent/src/server-tools.ts`. Candles go to the model as columns, not objects, to save tokens; the book carries mid and spread; `get_account` always reads the caller, never an account named in the input. `detect_structure` returns each swing, break, level, flip and gap with a stable id the agent cites when it draws, and attaches the backtested base rate for every setup it finds (hit rate, 95% interval, number of cases). The rates are passed in through `Sources.baseRates`; the web app loads them from `docs/backtest/base-rates.json`, which `pnpm backtest` rewrites. The prompt tells the agent to start its confidence from that number and move it only for a reason it can name.

`get_indicators` reads the last closed candle (a forming candle can flip every reading before it closes): 50 and 200 EMA, RSI, MACD histogram, ADX with +DI and -DI, ATR, daily VWAP, Bollinger bands, Supertrend, stochastic, the Ichimoku cloud, pivot points, a Fib of the last big move, relative volume, position in the 50-bar range, the New York session, recent liquidity sweeps, and the nine-filter checklist for a long and a short. The indicators and filters live in `packages/market` and are the same code the backtest measured. Each result says what the filters did in the backtest, from `docs/backtest/filter-evidence.json` (`Sources.filterEvidence`). In the current run none of them improved the setups after fees, so the agent uses them to describe the market and never to raise its confidence. Supertrend, stochastic, the cloud, pivots and the Fib were never run through the backtest; the result lists them under `notBacktested` so the agent cannot pass them off as tested. If a filter holds in a later run, `detect_structure` carries the base rate with that filter applied, and the agent may use that rate instead.

`get_calendar` lists the releases around now with forecast, previous and, when known, the actual and whether it beat the forecast, and reports whether the event guard is on. The guard is enforced by policy, not by the prompt: while a high-impact US release is between 30 minutes away and 15 minutes past, `authorize()` answers every `propose_order` with ask (`high_impact_event`), at level 3 too. Closing and tightening a stop are never held back. The per-turn state message names the next high-impact release so the agent knows about it without a tool call.

### Policy

`authorize()` in `packages/agent/src/policy.ts` returns allow, ask or deny:

- Kill switch on: deny everything except reads.
- Below the tool's level: deny.
- `propose_order`: deny outside the market allowlist, over max leverage or margin, at max open positions, or after the daily loss stop. Then ask, whatever the level, while the event guard is on (a high-impact US release from 30 minutes ahead to 15 minutes past). Otherwise level 2 asks; level 3 allows if confidence meets the threshold, otherwise asks.
- `close_position`, `cancel_order`: only the user's own; level 3 allows, level 2 asks. Closing works even after the daily loss stop, because it only reduces risk.
- `set_stop`: tightening a stop is allowed at level 3 (that is how it trails a winner); loosening one always asks.
- `wallet_swap`: deny without a deployed wallet, while the guardian has paused operators, when the user has not made the agent the wallet's operator, outside the pools the user approved, for a token not in that pool, for zero, over the balance, or over what is left of today's allowance for the token sold. Then level 2 asks and level 3 allows: the allowance the owner set on chain is the delegation. The contract checks every one of these again, so policy is only there to refuse early with a reason the agent can explain.

### One turn

1. **Trigger.** A user message, or an event: an alert crossing, a position whose remaining margin falls under 20%, a fill, a TP or SL hit, a followed KOL opening a trade with mirror on. Events are debounced per account so a choppy market cannot wake the agent every second.
2. **Request.** The server appends the user message and a `role: "system"` state message (level, limits, the market on screen, the event). The frozen system prompt and tool list carry a cache breakpoint, and the growing conversation is cached automatically. Model `claude-opus-5-5`, effort `medium`, streaming, server-side refusal fallbacks on.
3. **Stream.** Text deltas go to the browser over SSE as they arrive.
4. **Tool calls.** Each one is validated against its schema, authorized, and written to the journal. Server tools run at once. Browser tools and approvals are sent to the browser, and the turn is saved.
5. **Browser.** The overlay moves the agent cursor along a curve to the target (a `data-agent-target` element or a chart coordinate), draws, or types into the ticket one character at a time, then posts the result back. The browser never executes a gated tool; it only shows the card.
6. **Approval card.** Thesis, entry estimate, stop, target, liquidation price and distance, confidence against the threshold. Approve or decline.
7. **Resume.** `resume()` authorizes again with fresh limits (the kill switch may have been hit while the card was open), runs approved calls through the engine, returns every result in one message in the original order, and the loop continues. Pending ids are single-use, so a replayed approval does nothing.

SSE events from `/api/agent`:

| Event | Meaning |
|---|---|
| `text` | a piece of the agent's reply |
| `client_call` | animate this cursor move, drawing or typing, then post the result |
| `approval` | show an approval card |
| `notice` | a refusal or a step limit, shown as a quiet line |
| `done` | the turn ended |

### Making it look alive

Every cursor move is a real tool call, not a canned animation. Between calls the cursor drifts slightly near the last thing it touched. While the model is thinking and no text has arrived, the panel shows a slow pulse. Drawings fade in along their length. Typing runs at a human pace. The agent never moves the user's own pointer.

### Cost

Claude is called on events, not on price ticks. The cached prefix (tools and system prompt) is read at a tenth of the input price on later calls. Sessions roll over daily; the new one starts from a short summary of open positions built from the database, not from the old transcript. Each account has a daily turn budget. Measure real cost per turn from the `usage` fields before setting the budget.

### Safety

- The boundary is the policy and the engine, not the prompt. For real funds it is the wallet contract itself.
- Tool results, KOL names, notes and bios are framed as data. Even a successful injection can only produce a proposal that policy and the user still have to pass.
- The journal is append-only and visible to the user.
- `/api/agent` is rate limited per account and per IP, and requires a signed-in session.
- For live trading later: a separate, expiring Hyperliquid agent key per user, revoked by the kill switch.

## 4. Paper engine

**Built** in `packages/paper-engine`, run by `apps/worker`. One writer serves every market through a single queue, so a close and a liquidation of the same position can never race; paper volume is far below what one queue handles. Each command writes its fills, events and ledger rows in one transaction. If a write fails the writer refuses all further work and the process restarts from the database, so memory never runs ahead of what is stored.

The venue (`venue.ts`) is the only way in: it runs the guards in a fixed order (nonce, halted market, stale or diverging price, rate, cooldown, open position cap) before the engine sees an open. Closes skip the rate limits, because reducing risk should never be blocked, but are still refused on a stale price.

- **Prices.** Big caps use Hyperliquid's mark and book from one WebSocket. KASTR will trade on a Uniswap v4 pool on Robinhood Chain. v4 keeps no price oracle, so the worker reads spot and liquidity through the StateView contract every second and keeps its own 5 minute time-weighted average as the mark. When spot runs more than 5% from that average the market halts: no opens, no stops, no liquidations until it settles. A pool pushed for one block cannot liquidate anyone.
- **Orders.** Market, limit, stop; attached TP and SL; reduce-only; partial closes.
- **Fills.** The worse of spot and mark for the side taking liquidity, then the price impact of walking the book for the order's size. An order the book cannot fill is rejected. A close that runs past the book fills at the deepest level. A liquidation fills at the liquidation price with nothing returned.
- **Each tick.** Liquidation is checked first, then stop loss, then take profit, then resting orders.
- **Funding.** Hourly, from the paper long/short skew, capped at 0.05%. The crowded side pays, and funding moves margin and therefore the liquidation price.

### Leverage up to 2000x

Maintenance rate `m = min(0.5%, 0.5 / L)`, so maintenance never takes more than half the initial margin. Long liquidation `entry × (1 − 1/L) ÷ (1 − m)`, short `entry × (1 + 1/L) ÷ (1 + m)`.

| Leverage | Liquidation distance | Max notional (KASTR-PERP) | Fee |
|---|---|---|---|
| 10x | 9.55% | $250,000 | 0.05% of notional |
| 20x | 4.52% | 250,000 | 0.05% |
| 100x | 0.50% | 50,000 | 0.05% |
| 500x | 0.100% | 20,000 | 10% of profit, 60 s minimum hold |
| 2000x | 0.025% | 5,000 | 10% of profit, 60 s minimum hold |

**Degen mode** is everything above 100x: no notional fee, 10% of any profit instead, and profit is forfeited on positions closed within 60 seconds (losses always stand). At 2000x a 0.025% move liquidates, so this is a lottery ticket, and the scoring makes sure it pays no better than careful trading.

The backtest shows what the caps do. With a structural stop, almost nothing can be opened above 100x, because the stop sits past the liquidation price and the engine refuses it. Without stops, accounts at 50x and 100x were wiped out; at 2000x they survive only because the $5,000 notional cap keeps each ticket to about $2.50 of margin.

### Paper balance

All balances are in USD. Deposits are valued in USD when credited (USDG at 1, ETH at Hyperliquid's mid, KASTR at the pool's TWAP mark, so a deposit cannot be inflated by pushing the pool for one block).

**Equal start, decided.** Every account that joins a season gets the same $100,000 of paper USD (`DEFAULT_RULES.startBalanceUsd`). There are no refills. The real deposit is the entry ticket: it qualifies the account for rewards and is never at risk, because paper losses never touch it. A size-based balance (where the deposit's value became the paper balance) was dropped for three reasons:

- Rank never depends on how much someone could afford to deposit.
- $100,000 makes the $10M volume rule a coherent 100 times the start. About 5% of that volume goes to taker fees, which the season simulation shows careful traders can carry.
- It is close to real trading sizes, so the leverage tiers and notional caps behave in the season as they would in practice.

## 5. Anti-bot

| Layer | Rule | Code |
|---|---|---|
| Request | signed-in session, unique nonce, request time within 60 s; replays rejected | `checkNonce` |
| Rate | 6 opens per minute, 400 actions per day, 20 open positions; a resting order that triggers meets the same limits and waits its turn | `checkRate`, `onQuote` |
| Re-entry | 5 s cooldown before reopening a market just closed | `checkCooldown` |
| Price | quote older than 3 s, or spot and mark more than 2% apart: trading pauses | `checkQuote` |
| Hold | degen profit forfeited under 60 s; trades held under 60 s or under the minimum notional do not score; a position closed in slices is one trade | `forfeits`, `scoringEligible`, `partOf` |
| Churn | high share of sub-minute closes raises a flag | `churnRatio` |
| Fees | taker fee on notional, or 10% of profit in degen | engine |
| Clusters | accounts sharing a device, funding wallet, withdrawal address or IP block are joined | `clusters` |
| Wash pairs | linked accounts opening opposite sides at similar size within 10 s | `mirroredPairs` |
| Entry | joined the season, $100 deposited, $10M of eligible volume, 5 eligible trades | `missing` |
| Loss lines | 30% below peak equity, or 10% below the day's opening equity: out of the season at once, positions closed at mark, no new opens | `watchRisk`, venue `out` |
| Conduct | multi-account, wash trading, collusion, exploiting a fault, scripted evasion of the guards: out after review | `breaches` |
| Scoring | per-component percentile ranks, at most 10 trades a day counted | `scoreSeason` |
| Human check | Turnstile at sign-up and claim; passkey for claims | web |
| Review | flags are reviewed before the snapshot; exclusions are published with a reason code | admin |

Signals are stored as hashes only (`account_signals`) and never shown to anyone.

## 6. Wallets, deposits, withdrawals

**Sign-in.** The user signs in with their own wallet (SIWE). That wallet's key owns everything below.

**The wallet is a contract the user owns.** Each account gets one `KastrelWallet` on Robinhood Chain (`packages/chain/contracts`), deployed by `KastrelWalletFactory` at an address known in advance (CREATE2, salted by the owner). It replaces the embedded-wallet provider of the earlier design: no third party holds a key to it, and neither do we.

| Role | Who | Can |
|---|---|---|
| owner | the user's sign-in wallet | Everything: withdraw any token anywhere at any time, approve pools, set the agent's daily allowance per token, enable or remove the agent. Nothing can pause the owner. |
| operator | the agent's signer, once the owner sets it | `swap` only: exact input, through the Uniswap v4 PoolManager fixed at deployment, in a pool the owner approved, within the owner's daily allowance for the token sold (zero until set). The wallet builds the swap itself and takes the output back to itself. No operator path sends anything out. |
| guardian | the platform, on the factory | Stop every operator at once (`setPaused`). It cannot touch funds or settings. |

**Why a full contract per user, not a proxy.** A proxy's delegatecall costs more than the 2300 gas a Solidity `transfer` forwards, so ETH sent that way from an exchange or a contract would bounce. The wallet's `receive()` reads no storage and fits.

**What a swap checks.** After the pool manager settles, the wallet compares real balances and reverts if more than `amountIn` left or less than `minOut` arrived. The server sets `minOut` from the pool's spot price less the agent's slippage allowance (`spotOut` and `minOut` in `packages/chain/src/wallet.ts`), so a swap that would move a thin pool too far reverts instead of filling badly. Both sides of the pool delta are settled whatever their sign, so a hook that charges on the other side cannot leave a debt open.

**If the agent's key leaks.** Whoever holds it can only swap, only in the approved pools, and only up to that day's allowance per token. Because the caller sets `minOut`, they could sell that allowance into a bad price, so the allowance is the most a leak can cost per token per UTC day, which means up to twice that within minutes around midnight. Nothing leaves the wallet. The guardian pause stops every operator at once while owners remove it, and the operator key is held apart from every other server secret.

**Create.** The user's own account calls `factory.create(owner)` from the Wallet page and pays the gas; anyone else may pay for it, and the result is the same. The page shows the address only once the contract is there: ETH sent to an address with no code yet arrives without the `NativeReceived` event. The owner can still withdraw it, but it would not be counted.

**Deposit.**
1. The wallet page shows the wallet address and a QR code, with the accepted tokens (ETH, KASTR, USDG on Robinhood Chain).
2. The indexer in the worker (**built**, `apps/worker/src/indexer.ts`) reads up to the node's `safe` block, the last one posted to Ethereum (about 13 minutes behind the head on Robinhood Chain's 0.12 s blocks). A range that hits one of the RPC's caps, 10,000 logs or 10 million blocks, is split in halves until it fits, and a single block that still does not fit is asked for again with the wallets named, so nobody can stop the indexer by filling a block with look-alike events. What happened in a wallet before the app knew it is read once it does.
3. ERC20 deposits are `Transfer` logs into a wallet. Native ETH is the wallet's own `NativeReceived` event. A transfer from the wallet to itself, and the pool manager's payout inside the wallet's own swap (the same transaction as its `Swapped` event), are not deposits.
4. Each entry is valued in USD (the TWAP mark for KASTR, so a one-block pump cannot inflate it) and written with its ledger row in one transaction, keyed by chain, transaction and log index. Posting twice is a no-op.
5. Entries from the last 15,000 blocks (about 30 minutes) are re-checked every minute. If the block at that height has another hash, the entry is marked `reorged`, a negated ledger row is posted and the blocks are read again. A node that gives no answer changes nothing.

**Deposits and the season.** The deposit does not fund paper trading: everyone starts a season with the same $100,000 (section 4). The deposit is the entry ticket. What counts is the USD paid in, at the time of each deposit, for what is still in the wallet (`heldDepositUsd` in `apps/worker/src/store.ts`). A price fall changes nothing. A withdrawal takes its share along, so an empty wallet holds nothing. A swap moves the paid amount to the bought token but never more than that token was worth, less an allowance of 5% of all deposits for honest costs: selling ETH for junk in a pool of one's own counts as taking it out.

**Withdraw.**
1. Only the owner can withdraw: `withdraw(token, to, amount)`, signed with the user's own key in their own wallet app.
2. A user with no ETH for gas signs an EIP-712 `Relay` message instead, and our relayer submits it and pays the gas (`relays`). The signature covers the exact call, a nonce and a deadline, so the relayer can delay a relay but never change it. Any call the user sends directly cancels every signature still waiting ([AUDIT.md](AUDIT.md), C1). No relayer runs yet.
3. The indexer posts the wallet's `Withdrawn` event as a negative entry. The destination joins the sybil signals (section 5).
4. The agent has no path into any of this: no tool, no address field, and the contract refuses every operator call except `swap`.

The passkey, the 24-hour address delay and manual review from the earlier design protected funds a provider held for the user. With a wallet only the user can withdraw from, they no longer apply. A stolen sign-in key is the user's risk, as with any self-custody wallet, and the app says so at sign-up.

**Reconciliation.** An hourly job compares ledger sums per token with each wallet's on-chain balance. More on chain than in the ledger (a token we do not list, or ETH that arrived without an event) is reported, never credited. Less on chain than in the ledger means an outflow was missed: the account's season entry is held and the team is paged.

**Status.** The Solidity suite passes (`pnpm --filter @kastrel/chain test`), and `pnpm --filter @kastrel/chain simulate` runs a whole wallet life against Robinhood Chain's live pools. The factory has been live there since 2026-12-25, at the address in `packages/chain/deployments/robinhood.json`. Every swap is quoted by running it in three pools on the chain without sending it, goes to the one that pays most, carries a minimum 0.5% below that quote, and is refused when it costs more than 2% against Hyperliquid's ETH price. No operator is set on any wallet, so the agent path of the contract is unused. Still open: the agent's signer, the relayer and the indexer against live wallets, a multisig as guardian, and an external audit before inviting real deposits.

## 7. Campaign

**Built** in `packages/campaign/src/rules.ts` (what it takes to enter and what takes you out) and `points.ts` (scoring).

- **Lifecycle.** upcoming → live → scoring → published (72 hour dispute window) → claimable → closed.
- **Pool.** 2% of supply in total, set as basis points per season (`SEASON_POOLS`). The code starts from 1% for season 1 and 1% for season 2; the final split is not decided. `validatePools` refuses a split that adds up to more than 2%, and each pool is rounded down to token base units.
- **Start.** $100,000 of paper USD for everyone, no refills (section 4).
- **Score components.**
  - Consistency (40%): share of season days active, plus counted trades per day up to 10.
  - Risk-adjusted return (35%): return divided by max drawdown, with the drawdown floored at 5% so a lucky small sample cannot explode.
  - Discipline (25%): share of trades with a stop loss, minus limit breaches and revenge re-entries.
- **Ranking.** Each component is ranked as a percentile across the field before weighting, so no single metric can be pushed to infinity: the best return in the season is worth exactly as much as the best consistency.
- **Entry.** To qualify an account must join the season, keep at least $100 deposited, reach $10M of eligible volume (opens and closes both count, trades held under 60 s or under the minimum notional do not), and close at least 5 eligible trades. `missing()` lists exactly which rule an account still fails, so the dashboard can tell the user what is left. Accounts that fail score zero and do not shift anyone else's rank.
- **Out of the season.** Two loss lines, checked live on every mark by `watchRisk` against equity including open PnL:
  - 30% below the account's peak equity in the season.
  - 10% below that UTC day's opening equity.

  Crossing either ends the season for the account at once, as on a prop-firm challenge: its positions are closed at mark, the venue refuses new opens and orders (`season_out`), and closing stays possible. Conduct findings also end it, after review: several accounts for one person, wash trading between linked accounts, collusion, exploiting a bug or a wrong price, and scripts that dodge the rate limits or the minimum hold. Every exclusion is published with its reason code. Final scoring re-checks both lists (`breaches()`), so an account the live check missed is still left out.
- **Why 30% and 10%.** Prop-firm challenges commonly use 10% overall and 5% a day. On this product's backtest data that line removes 13 of 16 careful traders, because even disciplined setup trading draws down after fees on 17 days of real prices. At 20% and 10% two careful traders go out; at 30% and 10% none do. The table is in [BACKTEST.md](BACKTEST.md).
- **Who the $10M volume leaves out.** Degen-only play (tiny tickets at 500x to 2000x) reached $1.6M on average in the simulation, so a player who only takes lottery tickets cannot qualify. That is intended: rewards go to people who trade a real book.
- **Tested against farming.** The season simulation in [BACKTEST.md](BACKTEST.md) plays 64 synthetic traders through the real venue on real prices. Churners, wash pairs, lazy accounts, underfunded accounts and accounts that never joined all got nothing. Without the protections, the careful traders would have received 27% of the pool instead of all of it.
- **Losing traders still rank.** Scores are relative, so the pool is paid out to the qualified field even in a season where most of it lost money, provided they stayed inside the loss lines.
- **Allocation.** Referral bonuses are applied, then the pool is split by score in token base units with largest-remainder rounding, so the sum is exact to the last unit.
- **Claim.** The snapshot becomes a Merkle tree of (wallet address, amount); its root goes to a claim contract on Robinhood Chain. Claims vest: part at claim, the rest linear (schedule is an open decision).
- **Transparency.** Scores, the method and every exclusion reason are published, so anyone can recompute the result.

## 8. Referral

**Built** in `packages/campaign/src/referral.ts`.

- **Codes.** Six characters from an alphabet without 0, O, 1, I and L, because codes get read aloud and typed from screenshots. Once an X account is linked, the handle also works as a vanity link: `kastrel.org/@handle`.
- **Binding.** First touch, at sign-up and before the first trade, and permanent. No self-referral, no referrer in the same cluster, no cycles.
- **Qualifying.** The referee must meet the season's entry rules (joined, $100 deposited, $10M volume, 5 eligible trades), stay inside the loss lines, and be active on at least 3 days.
- **Reward.** The referrer earns 10% of each qualified referee's score, capped at half of the referrer's own score; the referee gets a 5% boost. Someone who only recruits and never trades earns nothing. One level only.
- **Dashboard.** Invited, qualified, and what each pending invite still needs, plus an estimate of the bonus.

## 9. Position history and sharing

**History row.** Market, side, leverage, degen flag, opened by (you, or the agent with or without approval), entry, exit, size, margin, gross PnL, fees, funding, net PnL, ROE, hold time, best and worst unrealized PnL during the trade, close reason, every fill with its book impact, the agent's thesis linked to its journal entry, and whether it counted toward the season (and if not, why).

**Views.** Filters by market, side, date, opened by and outcome; CSV export; a detail drawer with a small chart showing entry, exit and the drawings the agent had on screen when it opened.

**Share card.** A 1200 × 630 image rendered on the server: market, side, leverage, ROE after fees, entry and exit, hold time, who opened it, the optional X handle, and the user's referral link. Size and balance are hidden unless the user turns them on, and the wallet address never appears. Every share gets a page at `/s/{slug}` with Open Graph tags so the image unfolds in posts. Share buttons: X (`x.com/intent/post`), Telegram (`t.me/share/url`), copy link, download PNG. Losing trades can be shared too.

## 10. Public position history

There is no separate KOL page. Public history is one tab of position history, and a trader with an X handle carries a KOL badge in it. Filters: everyone, KOL, following; closed or open now. A name opens that trader's own rows with their net, win rate and open size on top.

**Built, preview.** Until Kastrel has accounts of its own, the rows are real Hyperliquid accounts (`apps/web/src/data/traders.json`, rebuilt by `scripts/traders.mjs`). Each trade is rebuilt from public fills over the last 7 days, fees included, so nobody can leave a loss out, and an account that could not be read is named on the page. The X handle is the one the owner typed into their own account name. It is self-declared and the page says so.

**Next,** once there is sign-in. The feed and mirror rules are built in `packages/campaign/src/kol.ts`.

- **Link X.** OAuth 2.0 with PKCE and read-only scopes (`users.read`, `tweet.read`). We read the profile once (id, handle, name, avatar, follower count) and drop the token. Relinking refreshes it. Kastrel never posts for the user.
- **Verified by the ledger.** Public rows then come from our engine, so they cannot be faked like a screenshot.
- **Visibility,** chosen by the trader: live, delayed 15 minutes (default), closed trades only, or private. Once a trade is visible it stays visible, losses included.
- **Order.** Newest first. Public history can be narrowed to a trader but is not a ranking; ranking belongs to the season. X follower count is never used for either.
- **Follow.** Alerts when a followed trader opens or closes, in app, by Telegram or by web push.
- **Mirror.** Off, propose (the agent builds an order sized to the follower's own equity and limits, and the follower approves), or auto (level 3 only, inside the follower's limits). A delayed trader cannot be mirrored in real time; that is what the delay is for.

## 11. Supporting features

| Feature | Notes |
|---|---|
| Auth | SIWE sign-in plus passkeys; sessions in HTTP-only cookies |
| Notifications | in-app, Telegram bot, web push: fills, liquidation warnings, approvals waiting, alerts, KOL trades, deposits, withdrawals |
| Alerts | price alerts set by the user or the agent; they also wake the agent |
| Languages | English and Indonesian from day one |
| Admin console | seasons, risk flag review, reconciliation reports, pause a market, stop all agents, pause wallet operators (the guardian) |
| Observability | error tracking, structured logs, metrics for model cost per turn, fill latency and feed lag |
| Rate limiting | Redis based, per account and per IP, on every write route |
| Status page | feed health, engine lag, Claude availability |
| Feature flags | degen mode, mirror auto, new markets |
| Legal pages | terms, risk disclosure, privacy, season rules |
| CI | type check, tests, secret scanning, dependency updates |
| Backups | point-in-time recovery on Postgres |

## 12. Infrastructure and routes

| Part | Host |
|---|---|
| Web app, API routes, share images | Vercel |
| Worker: market feed, engine writer, indexer, scheduler | Fly.io or Railway (needs long-lived connections) |
| Postgres | Neon or Supabase |
| Redis: rate limits, nonces, fan-out | Upstash |
| Share images | Vercel Blob |

Routes:

- Auth: `POST /api/auth/siwe/nonce`, `POST /api/auth/siwe/verify`, passkey register and verify
- Market: `GET /api/market/:id/candles`, `/book`, `/trades`; `GET /api/stream` (SSE: prices, positions, orders)
- Trading: `POST /api/orders`, `DELETE /api/orders/:id`, `POST /api/positions/:id/close`, `PATCH /api/positions/:id`
- Own history: `GET /api/history`, `GET /api/history.csv`, `POST /api/share`, `GET /s/:slug`, `GET /api/og/:slug`
- Agent: `POST /api/agent/chat` (SSE), `POST /api/agent/answer`, `PATCH /api/agent/limits`, `POST /api/agent/kill`
- Wallet: `GET /api/wallet` (address, balances, agent settings), `POST /api/wallet` (deploy), `GET /api/wallet/entries`, `POST /api/relay` (a signed owner action, submitted for the user)
- Season: `GET /api/season`, `GET /api/season/leaderboard`, `GET /api/season/me`, `GET /api/claim/proof`
- Referral: `GET /api/referral`, `POST /api/referral/bind`
- Public history: `GET /api/public-history`, `POST /api/follow`, `PATCH /api/follow/:id`, `GET /api/auth/x/start`, `GET /api/auth/x/callback`, `DELETE /api/social/x`
- Admin: `/api/admin/*`, separate auth and an append-only action log

## 13. What the backtest says

Full tables in [BACKTEST.md](BACKTEST.md); regenerate with `pnpm backtest`.

- **No setup has an edge on its own.** CHoCH retests, RBS/SBR flips and FVG retraces, traded mechanically on BTC, ETH, SOL and HYPE at 15m, 1h and 4h, either lose after fees or cannot be told apart from a coin flip with the same stop and target. Fees hurt most on short bars, where stops are tight.
- **Indicator filters do not fix that.** Nine standard filters were tested on the same trades: 200 EMA trend, ADX, RSI, VWAP, MACD, a liquidity sweep first, killzones, discount and premium, relative volume. None cleared a test corrected for running 36 comparisons and still held out of sample. The 200 EMA trend filter pointed the right way, but coin-flip entries improved about as much, so it describes the market rather than confirming a setup. Requiring RSI room, a prior sweep, or a discount entry removed better trades than it kept.
- **So the agent must not oversell.** Its confidence starts from these base rates, which sit around one in three for a 2R target. With a sensible threshold, level 3 should rarely act on a setup alone. That is the honest behaviour, and the product copy should promise a disciplined assistant, not profits.
- **The leverage caps work as designed.** See section 4.
- **The season rules pay the people they are meant to.** See section 7.

## 14. Settled, open, and to verify

Settled: equal $100,000 start with no refills; $10M minimum eligible volume; loss lines of 30% overall and 10% a day, plus the conduct reasons; 2% of supply for rewards, a wallet contract per user instead of an embedded-wallet provider, with native ETH counted from its `NativeReceived` event.

Open, besides what the [roadmap](ROADMAP.md) lists:

1. Final pool split, number of seasons and their length (the code takes any split up to 2%).
2. Claim vesting schedule.
3. Daily agent budget per account, and whether holders get more.
4. Default agent allowance the wallet page suggests (the contract starts at zero), and which pools it offers to approve.

To verify before building on it:

- The wallet contracts: an external audit. The suite and the mainnet simulation pass.
- The KASTR pool reader against the real Uniswap v4 deployment on Robinhood Chain: the StateView address, the pool id, and which side KASTR sits on. It is tested against encoded call results only, since the pool does not exist yet.
- X API access tier and cost for OAuth sign-in with `users.read`.
- Hyperliquid agent wallets being trade-only, before any live trading.
