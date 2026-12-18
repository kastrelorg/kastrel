# System design

How the app works end to end: the trading screen, the agent, the paper engine, wallets, the season campaign, referrals, history and sharing, and the KOL tracker. Parts marked **built** exist as tested code; everything else is the design the code will follow. Every balance, fee and payout is in USD.

| Piece | Where | State |
|---|---|---|
| Perps math, virtual order book, bot guards, engine, venue | `packages/paper-engine` | built, 31 tests |
| Market structure (swings, BOS, CHoCH, levels, RBS/SBR, FVG), Hyperliquid client, pool math and TWAP | `packages/market` | built, 13 tests |
| Season scoring, entry rules, allocation, referral, sybil clusters, KOL feed rules | `packages/campaign` | built, 17 tests |
| Agent tools, input validation, policy, system prompt, tool loop, server tools | `packages/agent` | built, 25 tests |
| Backtest on real Hyperliquid data, season simulation, base rates | `packages/backtest` | built, 6 tests, results in [BACKTEST.md](BACKTEST.md) |
| Worker: market feed, single writer, KSTR pool watcher, deposit indexer, funding | `apps/worker` | built on an in-memory store, 14 tests |
| Database | `packages/db/schema.sql` | written, not yet migrated; the Postgres store is not written |
| Web app, claim contract | `apps/web`, `packages/chain` | designed below |

## 1. Map

```
browser  /app                          Vercel (Next.js)                       worker (long-lived)
-----------------------                ---------------------------            ------------------------------
chart + agent overlay   <--- SSE ----  /api/stream  prices, positions  <----  market feed: 1 Hyperliquid WS,
order book, trades tape                                                         KSTR pool watcher (per block)
order ticket           ---- POST --->  /api/orders  auth, nonce, rate  ---->  one engine writer for every market
agent panel            <--- SSE ----   /api/agent   tool loop          ---->  Claude API
  approval cards       ---- POST --->  /api/agent/answer                      indexer: deposits on Elysium
wallet page            ---- POST --->  /api/withdrawals  passkey       ---->  signer (wallet provider policy)
                                       Postgres (ledger, journal)  Redis (rate limits, fan-out, nonces)
```

Every price a user sees and every fill the engine makes come from the same worker feed, so the chart, the book and the fills never disagree.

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

**Chart.** TradingView's open-source lightweight-charts (Apache 2.0, keep its attribution link). The agent overlay is a separate layer above it: one cursor sprite plus SVG drawings placed through the chart's time and price to pixel conversion, so drawings stay pinned while the user pans and zooms. Agent drawings use the flame color, the user's own drawings use ink.

**Indicators.** A toggle row above the chart: 50 and 200 EMA, VWAP and Bollinger bands drawn on price; RSI, MACD and ADX in a pane below; killzone bands shaded behind the candles in New York time. Every line comes from `packages/market/src/indicators.ts`, the same code the agent reads through `get_indicators`, so what the user sees and what the agent cites never disagree.

**Economic calendar on the chart.** Small markers along the bottom of the price pane, one per candle that has a release, built by `chartMarkers()` in `packages/market/src/calendar.ts`:
- Which releases: every US release of high or medium impact, and high-impact releases elsewhere (rate decisions, CPI, GDP of the big economies).
- The icon is a small circle with the release kind's letter (C for CPI, P for PPI, M for PMI, J for jobs, R for rates, and so on), filled by impact: flame for high, amber for medium. Several releases in one candle share one marker with a count.
- Past releases sit on their candle. Upcoming releases sit beyond the last candle, at their scheduled time, as an outlined marker, so the user sees what is coming before it lands.
- Hover or tap opens a card per release: time in New York and local time, country, title, and actual, forecast and previous. The actual is colored against the forecast (above or below) only when both exist. An upcoming release shows forecast and previous and a countdown.
- From 30 minutes before a high-impact US release until 15 minutes after, a thin band marks the window on the chart and the order ticket says that agent orders wait for approval.
- On intervals of 4h and above, markers group by candle as on any other interval; on 1d a week of releases can share a few markers.

Sources and their limits: the weekly feed at `nfs.faireconomy.media` gives time, impact, forecast and previous for the current week only, so history on the chart starts from the day the worker begins storing it, and next week's releases appear when the feed rolls over at the weekend. It is an unofficial feed, polled every 30 minutes. Actual values come from FRED (free key, `FRED_API_KEY`) for the main US series only: CPI, core CPI, PPI, core PPI, payrolls, unemployment rate, retail sales, jobless claims, core PCE and GDP. PMI has no free official source for actuals, so a PMI marker shows forecast and previous only.

**Order book.**
- Big caps: Hyperliquid's real `l2Book` stream, aggregated to the selected tick (grouping control). Paper orders never touch that liquidity. Fills are simulated by walking the book, and the user's own resting paper orders show as a small marker on their price row, not as added depth.
- KSTR-PERP: a virtual book built from the on-chain pool's liquidity (`ammBook` in the engine, levels from 0.1% to 10% away), labeled "Depth from pool". It refreshes on every swap.
- Cumulative depth bars, spread in price and basis points, mid price. Rows update at most 10 times a second and only through transforms and text, never by rebuilding the list.

**Trades tape.** Big caps from Hyperliquid's trade stream; KSTR from pool swap events. A second feed lists paper liquidations across the platform (account hidden unless it belongs to a public KOL).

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

Limits the user sets: market allowlist, max leverage (default 20x, can be raised to 2000x), max margin per trade, max open positions, daily loss stop, confidence threshold, kill switch. They live in `agent_limits` and are read by the server on every call; the model only ever sees them as text.

### Tools

Defined in `packages/agent/src/tools.ts`. Every tool is sent on every request, whatever the level, so the cached prompt prefix never changes; the level is enforced by policy.

| Runs | Tools | From level |
|---|---|---|
| server | `get_market`, `get_candles`, `get_orderbook`, `detect_structure`, `get_indicators`, `get_calendar`, `get_account`, `get_kol_feed`, `set_alert` | 0 |
| browser | `switch_view`, `point_at` | 0 |
| browser | `draw_on_chart`, `clear_drawings` | 1 |
| browser | `type_in_field` | 2 |
| gated | `propose_order` (stop loss required), `close_position`, `set_stop`, `cancel_order` | 2 |

There is no tool that withdraws, transfers, exports a key or edits withdrawal addresses, and a test fails if one is added.

Server tools run in `packages/agent/src/server-tools.ts`. Candles go to the model as columns, not objects, to save tokens; the book carries mid and spread; `get_account` always reads the caller, never an account named in the input. `detect_structure` returns each swing, break, level, flip and gap with a stable id the agent cites when it draws, and attaches the backtested base rate for every setup it finds (hit rate, 95% interval, number of cases). The rates are passed in through `Sources.baseRates`; the web app loads them from `docs/backtest/base-rates.json`, which `pnpm backtest` rewrites. The prompt tells the agent to start its confidence from that number and move it only for a reason it can name.

`get_indicators` reads the last closed candle (a forming candle can flip every reading before it closes): 50 and 200 EMA, RSI, MACD histogram, ADX with +DI and -DI, ATR, daily VWAP, Bollinger bands, relative volume, position in the 50-bar range, the New York session, recent liquidity sweeps, and the nine-filter checklist for a long and a short. The indicators and filters live in `packages/market` and are the same code the backtest measured. Each result says what the filters did in the backtest, from `docs/backtest/filter-evidence.json` (`Sources.filterEvidence`). In the current run none of them improved the setups after fees, so the agent uses them to describe the market and never to raise its confidence. If a filter holds in a later run, `detect_structure` carries the base rate with that filter applied, and the agent may use that rate instead.

`get_calendar` lists the releases around now with forecast, previous and, when known, the actual and whether it beat the forecast, and reports whether the event guard is on. The guard is enforced by policy, not by the prompt: while a high-impact US release is between 30 minutes away and 15 minutes past, `authorize()` answers every `propose_order` with ask (`high_impact_event`), at level 3 too. Closing and tightening a stop are never held back. The per-turn state message names the next high-impact release so the agent knows about it without a tool call.

### Policy

`authorize()` in `packages/agent/src/policy.ts` returns allow, ask or deny:

- Kill switch on: deny everything except reads.
- Below the tool's level: deny.
- `propose_order`: deny outside the market allowlist, over max leverage or margin, at max open positions, or after the daily loss stop. Then ask, whatever the level, while the event guard is on (a high-impact US release from 30 minutes ahead to 15 minutes past). Otherwise level 2 asks; level 3 allows if confidence meets the threshold, otherwise asks.
- `close_position`, `cancel_order`: only the user's own; level 3 allows, level 2 asks. Closing works even after the daily loss stop, because it only reduces risk.
- `set_stop`: tightening a stop is allowed at level 3 (that is how it trails a winner); loosening one always asks.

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

- The boundary is the policy and the engine, not the prompt.
- Tool results, KOL names, notes and bios are framed as data. Even a successful injection can only produce a proposal that policy and the user still have to pass.
- The journal is append-only and visible to the user.
- `/api/agent` is rate limited per account and per IP, and requires a signed-in session.
- For live trading later: a separate, expiring Hyperliquid agent key per user, revoked by the kill switch.

## 4. Paper engine

**Built** in `packages/paper-engine`, run by `apps/worker`. One writer serves every market through a single queue, so a close and a liquidation of the same position can never race; paper volume is far below what one queue handles. Each command writes its fills, events and ledger rows in one transaction. If a write fails the writer refuses all further work and the process restarts from the database, so memory never runs ahead of what is stored.

The venue (`venue.ts`) is the only way in: it runs the guards in a fixed order (nonce, halted market, stale or diverging price, rate, cooldown, open position cap) before the engine sees an open. Closes skip the rate limits, because reducing risk should never be blocked, but are still refused on a stale price.

- **Prices.** Big caps use Hyperliquid's mark and book from one WebSocket. KSTR trades on a Uniswap v4 pool on Elysium. v4 keeps no price oracle, so the worker reads spot and liquidity through the StateView contract every second and keeps its own 5 minute time-weighted average as the mark. When spot runs more than 5% from that average the market halts: no opens, no stops, no liquidations until it settles. A pool pushed for one block cannot liquidate anyone.
- **Orders.** Market, limit, stop; attached TP and SL; reduce-only; partial closes.
- **Fills.** The worse of spot and mark for the side taking liquidity, then the price impact of walking the book for the order's size. An order the book cannot fill is rejected. A close that runs past the book fills at the deepest level. A liquidation fills at the liquidation price with nothing returned.
- **Each tick.** Liquidation is checked first, then stop loss, then take profit, then resting orders.
- **Funding.** Hourly, from the paper long/short skew, capped at 0.05%. The crowded side pays, and funding moves margin and therefore the liquidation price.

### Leverage up to 2000x

Maintenance rate `m = min(0.5%, 0.5 / L)`, so maintenance never takes more than half the initial margin. Long liquidation `entry × (1 − 1/L) ÷ (1 − m)`, short `entry × (1 + 1/L) ÷ (1 + m)`.

| Leverage | Liquidation distance | Max notional (KSTR-PERP) | Fee |
|---|---|---|---|
| 10x | 9.55% | $250,000 | 0.05% of notional |
| 20x | 4.52% | 250,000 | 0.05% |
| 100x | 0.50% | 50,000 | 0.05% |
| 500x | 0.100% | 20,000 | 10% of profit, 60 s minimum hold |
| 2000x | 0.025% | 5,000 | 10% of profit, 60 s minimum hold |

**Degen mode** is everything above 100x: no notional fee, 10% of any profit instead, and profit is forfeited on positions closed within 60 seconds (losses always stand). At 2000x a 0.025% move liquidates, so this is a lottery ticket, and the scoring makes sure it pays no better than careful trading.

The backtest shows what the caps do. With a structural stop, almost nothing can be opened above 100x, because the stop sits past the liquidation price and the engine refuses it. Without stops, accounts at 50x and 100x were wiped out; at 2000x they survive only because the $5,000 notional cap keeps each ticket to about $2.50 of margin.

### Paper balance

All balances are in USD. Deposits are valued in USD when credited (USDC at 1, HYPE at Hyperliquid's mid, KSTR at the pool's TWAP mark, so a deposit cannot be inflated by pushing the pool for one block).

**Equal start, decided.** Every account that joins a season gets the same $100,000 of paper USD (`DEFAULT_RULES.startBalanceUsd`). There are no refills. The real deposit is the entry ticket: it qualifies the account for rewards and is never at risk, because paper losses never touch it. A size-based balance (where the deposit's value became the paper balance) was dropped for three reasons:

- Rank never depends on how much someone could afford to deposit.
- $100,000 makes the $10M volume rule a coherent 100 times the start. About 5% of that volume goes to taker fees, which the season simulation shows careful traders can carry.
- It is close to real trading sizes, so the leverage tiers and notional caps behave in the season as they would in practice.

## 5. Anti-bot

| Layer | Rule | Code |
|---|---|---|
| Request | signed-in session, unique nonce, request time within 60 s; replays rejected | `checkNonce` |
| Rate | 6 opens per minute, 400 actions per day, 20 open positions | `checkRate` |
| Re-entry | 5 s cooldown before reopening a market just closed | `checkCooldown` |
| Price | quote older than 3 s, or spot and mark more than 2% apart: trading pauses | `checkQuote` |
| Hold | degen profit forfeited under 60 s; trades held under 60 s or under the minimum notional do not score | `forfeits`, `scoringEligible` |
| Churn | high share of sub-minute closes raises a flag | `churnRatio` |
| Fees | taker fee on notional, or 10% of profit in degen | engine |
| Clusters | accounts sharing a device, funding wallet, withdrawal address or IP block are joined | `clusters` |
| Wash pairs | linked accounts opening opposite sides at similar size within 10 s | `mirroredPairs` |
| Entry | joined the season, $100 deposited, $10M of eligible volume, 5 eligible trades | `missing` |
| Loss lines | 30% below peak equity, or 10% below the day's opening equity: out of the season at once, positions closed at mark, no new opens | `watchRisk`, venue `out` |
| Conduct | multi-account, wash trading, collusion, exploiting a fault, scripted evasion of the guards: out after review | `breaches` |
| Scoring | per-component percentile ranks, at most 10 trades a day counted | `scoreSeason` |
| Human check | Turnstile at sign-up and claim; passkey for withdrawals and claims | web |
| Review | flags are reviewed before the snapshot; exclusions are published with a reason code | admin |

Signals are stored as hashes only (`account_signals`) and never shown to anyone.

## 6. Wallets, deposits, withdrawals

**Sign-in.** The user signs in with their own wallet (SIWE) and adds a passkey.

**Create wallet.** On first sign-in the server asks the wallet provider (Privy or Turnkey) for an embedded wallet bound to the account. We store its address and provider id, never a key. The provider policy allows outbound transfers only to the user's allowlisted addresses; chain 99901 is enforced in our signer code as well, since not every provider can express it.

**Deposit.**
1. The wallet page shows the vault address and a QR code, with the accepted tokens (KSTR, HYPE, USDC on Elysium).
2. The indexer in the worker (**built**, `apps/worker/src/indexer.ts`) reads deposits once their block is at or below the node's `safe` block, the last one posted to HyperEVM (about 8 minutes behind the head on Elysium's 0.14 s blocks). A range that hits the RPC's 10,000-log cap is split in halves until it fits.
3. Each transfer is valued in USD and credited under the key chain, transaction and log index. The ledger's unique key makes posting twice a no-op, and the credit is posted before the deposit row is written, so a crash between the two retries into a no-op instead of losing the deposit.
4. Deposits from the last 15,000 blocks (about 30 minutes) are re-checked every minute. If a block was replaced, the deposit is reversed with its own ledger row and marked `reorged`.
5. Native HYPE sends emit no transfer log and are not credited yet. Either the indexer tracks balances, or deposits take wrapped HYPE only; this is an open decision.

**Withdraw.**
1. Adding a withdrawal address needs a passkey and becomes usable 24 hours later. The user is notified on every add.
2. A withdrawal needs a passkey, stays under the daily cap, and goes to manual review above a threshold.
3. The signer builds the transaction; the provider policy checks the destination; the result is confirmed on chain and posted to the ledger.
4. The agent has no path into any of this: no tool, and the withdrawal routes reject agent sessions.

**Reconciliation.** An hourly job compares ledger sums with on-chain balances for every vault. A mismatch freezes withdrawals for that account and pages the team.

## 7. Campaign

**Built** in `packages/campaign/src/rules.ts` (what it takes to enter and what takes you out) and `points.ts` (scoring).

- **Lifecycle.** upcoming → live → scoring → published (72 hour dispute window) → claimable → closed.
- **Pool.** 2% of supply in total, set as basis points per season (`SEASON_POOLS`). The placeholder is 1% for season 1 and 1% for season 2; the owner sets the final split. `validatePools` refuses a split that adds up to more than 2%, and each pool is rounded down to token base units.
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
- **Claim.** The snapshot becomes a Merkle tree of (vault address, amount); its root goes to a claim contract on Elysium. Claims vest: part at claim, the rest linear (schedule is an open decision).
- **Transparency.** Scores, the method and every exclusion reason are published, so anyone can recompute the result.

## 8. Referral

**Built** in `packages/campaign/src/referral.ts`.

- **Codes.** Six characters from an alphabet without 0, O, 1, I and L, because codes get read aloud and typed from screenshots. Once an X account is linked, the handle also works as a vanity link: `kestrel.app/@handle`.
- **Binding.** First touch, at sign-up and before the first trade, and permanent. No self-referral, no referrer in the same cluster, no cycles.
- **Qualifying.** The referee must meet the season's entry rules (joined, $100 deposited, $10M volume, 5 eligible trades), stay inside the loss lines, and be active on at least 3 days.
- **Reward.** The referrer earns 10% of each qualified referee's score, capped at half of the referrer's own score; the referee gets a 5% boost. Someone who only recruits and never trades earns nothing. One level only.
- **Dashboard.** Invited, qualified, and what each pending invite still needs, plus an estimate of the bonus.

## 9. Position history and sharing

**History row.** Market, side, leverage, degen flag, opened by (you, or the agent with or without approval), entry, exit, size, margin, gross PnL, fees, funding, net PnL, ROE, hold time, best and worst unrealized PnL during the trade, close reason, every fill with its book impact, the agent's thesis linked to its journal entry, and whether it counted toward the season (and if not, why).

**Views.** Filters by market, side, date, opened by and outcome; CSV export; a detail drawer with a small chart showing entry, exit and the drawings the agent had on screen when it opened.

**Share card.** A 1200 × 630 image rendered on the server: market, side, leverage, ROE after fees, entry and exit, hold time, who opened it, the optional X handle, and the user's referral link. Size and balance are hidden unless the user turns them on, and the vault address never appears. Every share gets a page at `/s/{slug}` with Open Graph tags so the image unfolds in posts. Share buttons: X (`x.com/intent/post`), Telegram (`t.me/share/url`), copy link, download PNG. Losing trades can be shared too.

## 10. KOL position tracker

**Built** (feed and mirror rules) in `packages/campaign/src/kol.ts`.

- **Link X.** OAuth 2.0 with PKCE and read-only scopes (`users.read`, `tweet.read`). We read the profile once (id, handle, name, avatar, follower count) and drop the token. Relinking refreshes it. Kestrel never posts for the user.
- **Verified by the ledger.** Positions on a KOL page come from our engine, so they cannot be faked like a screenshot.
- **Visibility,** chosen by the trader: live, delayed 15 minutes (default), closed trades only, or private. Once a trade is visible it stays visible, losses included.
- **Board.** Ranked by season score, with 30 day ROE, win rate, average hold and max drawdown. X follower count is shown but never used for ranking.
- **Profile.** Stats, equity curve, open positions as visibility allows, full history.
- **Follow.** Alerts when a followed trader opens or closes, in app, by Telegram or by web push.
- **Mirror.** Off, propose (the agent builds an order sized to the follower's own equity and limits, and the follower approves), or auto (level 3 only, inside the follower's limits). A delayed trader cannot be mirrored in real time; that is what the delay is for.

## 11. Supporting features

| Feature | Notes |
|---|---|
| Auth | SIWE sign-in plus passkeys; sessions in HTTP-only cookies |
| Notifications | in-app, Telegram bot, web push: fills, liquidation warnings, approvals waiting, alerts, KOL trades, deposits, withdrawals |
| Alerts | price alerts set by the user or the agent; they also wake the agent |
| Languages | English and Indonesian from day one |
| Admin console | seasons, risk flag review, withdrawal review, pause a market, stop all agents |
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
- History: `GET /api/history`, `GET /api/history.csv`, `POST /api/share`, `GET /s/:slug`, `GET /api/og/:slug`
- Agent: `POST /api/agent/chat` (SSE), `POST /api/agent/answer`, `PATCH /api/agent/limits`, `POST /api/agent/kill`
- Wallet: `GET /api/vault`, `POST /api/vault`, `GET /api/deposits`, `POST /api/withdraw-addresses`, `POST /api/withdrawals`
- Season: `GET /api/season`, `GET /api/season/leaderboard`, `GET /api/season/me`, `GET /api/claim/proof`
- Referral: `GET /api/referral`, `POST /api/referral/bind`
- KOL: `GET /api/kol`, `GET /api/kol/:handle`, `POST /api/follow`, `PATCH /api/follow/:id`, `GET /api/auth/x/start`, `GET /api/auth/x/callback`, `DELETE /api/social/x`
- Admin: `/api/admin/*`, separate auth and an append-only action log

## 13. What the backtest says

Full tables in [BACKTEST.md](BACKTEST.md); regenerate with `pnpm backtest`.

- **No setup has an edge on its own.** CHoCH retests, RBS/SBR flips and FVG retraces, traded mechanically on BTC, ETH, SOL and HYPE at 15m, 1h and 4h, either lose after fees or cannot be told apart from a coin flip with the same stop and target. Fees hurt most on short bars, where stops are tight.
- **Indicator filters do not fix that.** Nine standard filters were tested on the same trades: 200 EMA trend, ADX, RSI, VWAP, MACD, a liquidity sweep first, killzones, discount and premium, relative volume. None cleared a test corrected for running 36 comparisons and still held out of sample. The 200 EMA trend filter pointed the right way, but coin-flip entries improved about as much, so it describes the market rather than confirming a setup. Requiring RSI room, a prior sweep, or a discount entry removed better trades than it kept.
- **So the agent must not oversell.** Its confidence starts from these base rates, which sit around one in three for a 2R target. With a sensible threshold, level 3 should rarely act on a setup alone. That is the honest behaviour, and the product copy should promise a disciplined assistant, not profits.
- **The leverage caps work as designed.** See section 4.
- **The season rules pay the people they are meant to.** See section 7.

## 14. Open decisions and things to verify

Decisions:

Settled: equal $100,000 start with no refills; $10M minimum eligible volume; loss lines of 30% overall and 10% a day, plus the conduct reasons; 2% of supply for rewards, 1% and 1% as the placeholder split.

1. Final pool split, number of seasons and their length (the code takes any split up to 2%).
2. Native HYPE deposits: track balances, or accept wrapped HYPE only.
3. Claim vesting schedule.
4. Daily agent budget per account, and whether holders get more.
5. Wallet provider, token launch path, total supply, final name and ticker (from PLAN.md).

To verify before building on it:

- The KSTR pool reader against a real Uniswap v4 deployment on Elysium: the StateView address, the pool id, and which side KSTR sits on. It is tested against encoded call results only, since the pool does not exist yet.
- Privy or Turnkey signing on chain 99901.
- X API access tier and cost for OAuth sign-in with `users.read`.
- Hyperliquid agent wallets being trade-only, before any live trading.
