import { BIG_CAPS, DEFAULT_GUARDS, liquidationPrice, tierFor } from '@kastrel/paper-engine'
import { num, pct, REASONS, usd } from '../lib/format.ts'
import { BIG_ACCOUNTS } from '../lib/positioning.ts'
import { rows, type DocPage } from './page.ts'

const m = BIG_CAPS.BTC
const g = DEFAULT_GUARDS
const sec = (ms: number) => ms / 1000
const fee = pct(m.takerFee, 2)
const cut = pct(m.degenProfitFee, 0)
const hold = sec(m.minHoldMs)

/** Room to liquidation for a long opened at 100, from the engine's own formula. */
const room = (lev: number) => (100 - liquidationPrice('long', 100, 1, 100 / lev, lev)) / 100
const roomText = (lev: number) => { const x = room(lev); return pct(x, x < 0.001 ? 3 : 2) }

const EXAMPLE = { margin: 100, lev: 10, move: 0.03 }
const size = EXAMPLE.margin * EXAMPLE.lev
const gain = size * EXAMPLE.move
const fees = size * m.takerFee + size * (1 + EXAMPLE.move) * m.takerFee

export const tradingPages: DocPage[] = [
  {
    slug: 'orders',
    title: 'Placing orders',
    lead: 'The ticket, the three order types, and how a price is decided.',
    body: `
@ticket The ticket. The three lines above the button change as you type.

## Fill in the ticket

| Field | What it means |
| Long, Short | Long earns when price rises. Short earns when price falls. |
| Margin | What you put into this trade. Together with the fees, it is the most this trade can lose. |
| Leverage | How many times bigger than the margin the position is. |
| Target | Closes the position in profit. Optional. |
| Stop | Closes the position at a loss you chose. Optional, but [use one](/docs/risks#three-habits-that-help). |
| Size | Margin times leverage, and the most you may open at this leverage. |
| Liquidation | The price where the margin is used up. |

## Order types

| Type | When it opens |
| Market | Now, at the price the order book gives. |
| Limit | When price reaches a better price than now: lower for a long, higher for a short. |
| Stop | When price reaches a worse price than now: higher for a long, lower for a short. Used to join a breakout. |

A resting order does not hold any of your money. The balance is checked when it opens, so with too little free balance at that moment it is dropped. Waiting orders are under **Orders**, where you can cancel them.

A limit order waits, but once it triggers it fills like a market order and pays the same fee.

## Which price you get

- The fill uses the worse of two prices for you: the middle of the order book, or the mark. That stops anyone from trading against a price that lags behind.
- Then the order walks through the real order book on Hyperliquid. The bigger the order, the worse the average price, as it would be for real.
- If the visible book is too thin for the size, the order is refused.

Your order never reaches Hyperliquid. It is filled on paper against live prices.

## Closing

Under **Positions**, click the target or stop to change it, or press **Close** to close the whole position now. Closing in parts is not possible yet.

Stops, targets and liquidations watch the **mark price**, not the last trade. On every update the liquidation is checked first, then the stop, then the target. A stop is filled at the market, so in a fast move it can end a little worse than the price you set.
`,
  },
  {
    slug: 'leverage',
    title: 'Leverage, liquidation and fees',
    lead: 'How far price can go against you at each leverage, and what a trade costs.',
    body: `
## A worked example

You put in ${usd(EXAMPLE.margin, 0)} at ${EXAMPLE.lev}x, so your position is ${usd(size, 0)}. Price rises ${pct(EXAMPLE.move, 0)}. You make ${usd(gain, 0)}, which is ${pct(gain / EXAMPLE.margin, 0)} of your margin, less ${usd(fees)} in fees. If price had fallen ${pct(EXAMPLE.move, 0)} you would have lost the same ${usd(gain, 0)}, plus the fees.

## Room before liquidation

When the loss has used up almost all of the margin, the position is closed for you and the margin is gone. This is how far price has to move for that, and how big a position may be:

| Leverage | Price moves against you | Biggest position |
${rows([2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].map(x => [`${x}x`, roomText(x), usd(tierFor(m, x)!.maxNotional, 0)]))}

At 2000x the room is ${roomText(2000)}. BTC can move that much in seconds, so treat it as a lottery ticket. The size limit is there to keep it a small one.

Each position risks only its own margin. A bad trade cannot take money from another one.

## Fees

| Leverage | To open | To close |
| Up to ${m.degenFrom}x | ${fee} of the size | ${fee} of the size |
| Above ${m.degenFrom}x | nothing | ${cut} of the profit, nothing on a loss |

The fee is counted on the size, not on the margin. At 100x, opening and closing costs about ${pct(m.takerFee * 2 * 100, 0)} of your margin before price has moved at all.

## Above ${m.degenFrom}x

- A win that is closed within ${hold} seconds does not count: you get the margin back, without the profit.
- A loss always counts.
- A stop often does not fit. If it is past the liquidation price, it would never be reached, and the order is refused.

## Funding

Once an hour one side pays the other a small amount, at the rate shown in the market bar. When it is positive, longs pay shorts. When it is negative, shorts pay longs. It is the live Hyperliquid rate, counted on the size of the position. Funding changes your margin, so it also moves the liquidation price a little.
`,
  },
  {
    slug: 'fair-play',
    title: 'Limits for everyone',
    lead: 'A few rules keep bots and lagging prices out of the results. They also explain most refused orders.',
    body: `
## The rules

| Rule | Value |
| New positions | ${g.maxOpensPerMinute} per minute |
| Actions | ${g.maxActionsPerDay} per UTC day |
| Open positions | ${g.maxOpenPositions} at once |
| Opening again after a close | wait ${sec(g.reopenCooldownMs)} seconds in the same market |
| Smallest position | ${usd(m.minNotional, 0)} |
| Leverage | 1x to ${m.maxLeverage}x |
| Old price | no trading when the last price is more than ${sec(g.maxQuoteAgeMs)} seconds old |
| Split price | no trading when the middle of the book and the mark are more than ${pct(g.maxDivergence, 0)} apart |
| Quick wins | above ${m.degenFrom}x, profit within ${hold} seconds does not count |

**Closing is never limited.** Only an old price can delay it, because closing on a price that is no longer true is the trick these rules exist for.

## Trades that count for a season

A trade counts when it was held for at least ${hold} seconds and was worth at least ${usd(m.minNotional, 0)}. Others still change your balance, but add nothing to your volume.

## If an order is refused

The ticket says why, in one of these sentences:

${['stale_price', 'price_divergence', 'rate_limited', 'daily_action_cap', 'cooldown', 'too_many_positions', 'above_tier_notional', 'below_min_notional', 'insufficient_balance', 'insufficient_depth', 'bad_take_profit', 'bad_stop_loss', 'stop_beyond_liquidation', 'season_out', 'other_tab'].map(k => `- ${REASONS[k]}`).join('\n')}

"The stop sits past the liquidation price" is the one people meet most. Lower the leverage, or bring the stop closer.
`,
  },
  {
    slug: 'history',
    title: 'Position history',
    lead: 'Your closed trades, and the trades of real accounts that anyone can check.',
    body: `
## Yours

[History](/app/history) lists every position you closed: size, entry, exit, how long you held it, fees and funding, how it closed, and the net result. Trades that Kastrel opened with your approval are marked.

- **Net** is after all fees and funding. It is what the trade did to your balance.
- The percentage next to it is the result against your margin.
- **Download CSV** saves everything as a file for a spreadsheet.

It is kept in your browser, up to 2,000 trades.

## Public

The Public tab shows real accounts on Hyperliquid. Every trade is rebuilt from their public fills of the last 7 days, up to the 60 newest for each account. The owner does not choose which ones, so losses are in there too.

- **Everyone, KOL, Following** choose whose trades you see. The star next to a name follows it.
- **Closed** and **Open now** switch between finished trades and what they still hold.
- Click a name to see one trader: the net result, the share of winners, and a link to the account on the Hyperliquid explorer.
- If an account could not be read, the page names it. Its trades are missing then, not absent.

## What the KOL badge means

The owner of that account put an X handle in their own account name. **We have not checked that the handle is theirs.** Anybody can type any name. Linking an X account through a real sign-in is planned.

The public list is not a ranking and not advice. A week is short, and a large account can lose money for months and still look good for seven days.

## Not built yet

Share cards for X and Telegram, alerts when someone you follow trades, and copying a trade as a suggestion for your own account.
`,
  },
  {
    slug: 'stats',
    title: 'Stats',
    lead: 'The whole Hyperliquid market on one page, and how your own trading adds up.',
    body: `
## Market

[Stats](/app/stats) reads every perp on Hyperliquid's main market. Prices, volume and funding refresh every 30 seconds while the page is open.

| Number | What it means |
| Volume, 24h | Dollars traded across every market in the last 24 hours. |
| Open interest | Dollars held in open positions right now, at the mark price. |
| Big accounts, long | The share of what the big accounts hold that is long. See below. |
| Funding, per year | The hourly funding of every market, weighted by open interest and shown per year. Above zero, longs pay shorts. |

## Long or short

Every long on an exchange has a short on the other side, so the market as a whole is always half long and half short. What does tell you something is **which side the big accounts chose**.

The page reads the ${BIG_ACCOUNTS} largest accounts that traded on Hyperliquid in the last 30 days and adds up their positions. You see the split overall and per coin, how many accounts are on each side, their leverage weighted by size, and their open profit or loss. The server reads them again every 5 minutes.

- The very largest accounts on Hyperliquid are bridges and treasuries that never trade. Only accounts with volume in the last 30 days count.
- Hyperliquid's own vault, HLP, is left out. Its job is to take the other side of trades, so it would only mirror everyone else.
- Some big accounts hedge coins they hold elsewhere. A short is not always a bet on a fall.
- If some accounts could not be read, the page says how many. The split then covers only the ones that answered.

## Volume by market

Every market, biggest volume first, with price, the move over 24 hours, volume, open interest, funding and the highest leverage Hyperliquid allows. Click a column name to sort by it, and again to turn the order around. **Chart** opens the coins Kastrel charts. The bar shows volume against the busiest market, and the number next to it is that market's share of all volume.

## Moves and funding

- **Biggest moves** lists the five markets up most and down most over 24 hours. Markets with less than $1M of volume are left out, because a thin market jumps on nothing.
- **Funding** lists where longs pay the most and where shorts pay the most, on markets with at least $1M open. A side that pays a lot is crowded. About +11% a year is the resting rate on all three exchanges: what longs pay when neither side is crowded.
- The Binance and Bybit columns are the next rate on those exchanges as Hyperliquid reports it. They charge every 8 hours and Hyperliquid every hour, so every rate is shown per year to compare. **Not listed** means that exchange does not trade the coin.

## Yours

The Yours tab adds up the practice trades kept in this browser: volume, trades, the share you won, and your net. Then the same split long against short, trades you opened against trades the agent opened, and per market. At the bottom are the average win and loss, the profit factor (money won for every dollar lost), your leverage weighted by margin, fees and funding, and your best and worst trade.

Volume counts opening and closing, the way a [season](/docs/season) measures it.

> None of these numbers say where price goes next. They tell you where the crowd stands, and the crowd is often wrong.
`,
  },
]
