import { DEFAULT_LIMITS } from '@kastrel/agent/policy'
import { DEFAULT_STRUCTURE } from '@kastrel/market'
import rates from '../../../../docs/backtest/base-rates.json' with { type: 'json' }
import { num, pct, usd } from '../lib/format.ts'
import { EXAMPLES, MAY } from '../lib/words.ts'
import { rows, type DocPage } from './page.ts'

const l = DEFAULT_LIMITS
const SETUP: Record<string, string> = { choch_retest: 'CHoCH retest', flip_retest: 'RBS or SBR retest', fvg_retrace: 'Return into an FVG' }
const r2 = (x: number) => `${x < 0 ? '\u2212' : '+'}${num(Math.abs(x))}R`
const hits = rates.map(r => r.winRate)

export const agentPages: DocPage[] = [
  {
    slug: 'agent',
    title: 'How Kastrel reads a chart',
    lead: 'What happens after you press Read this chart, what the amber marks mean, and when it suggests an order.',
    body: `
## One read, step by step

It looks at up to 500 closed candles of the chart you have open. The candle that is still moving is left out, because it can change its mind. It needs at least 60 candles.

1. **Who is in control.** It finds the last break of structure, draws it, and says what would end that story.
2. **A level that changed sides.** An old resistance that now holds as support, or the reverse.
3. **The nearest support and resistance** that price turned around at least twice.
4. **The nearest gap** that price has not come back to.
5. **Context in words.** The 200 EMA, RSI, ADX, how much of the last big move was given back, and the next big US release.
6. **An order, or none.** Only while a setup is fresh. Most of the time the answer is "no fresh setup here", and that is a real answer.

A new read replaces its old marks on that chart. Notes you replied to stay.

## What the marks mean

@structure Sample candles. Amber is what Kastrel would draw.

| Mark | Meaning | The exact rule |
| **BOS** | Break of structure. The trend goes on. | A candle closes past the last swing, with the trend. |
| **CHoCH** | Change of character. The first hint of a turn, not proof of one. | A candle closes past the last swing, against the trend. |
| **Support, Resistance** | A price where moves stopped before. "x3" means three touches. | Swings that sit within ${DEFAULT_STRUCTURE.levelTol} of an average candle of each other. |
| **RBS** | Resistance became support. SBR is the mirror image. | Price closed through a level, came back, and held it from the other side. |
| **FVG** | Fair value gap. Price moved so fast that it left a hole between candles. | The wicks of the first and the third candle do not overlap. |

A swing is a candle that is higher, or lower, than the ${DEFAULT_STRUCTURE.pivot} candles on each side. That is why a swing is only known ${DEFAULT_STRUCTURE.pivot} candles later.

## Notes that can be wrong

@note A note says what Kastrel sees, and the close that would prove it wrong.

Every note has a **Wrong if** line. When a candle closes past that price, Kastrel strikes the note through and writes under it that the read was wrong. It does this even if you never look.

Reply under a note and it answers with where the note stands now: how far price is from the line that would end it.

## When it suggests an order

All of these have to be true:

- A level changed sides within the last 3 candles, or character changed within the last 10 and price is still close to that level.
- The chart is on 15m, 1h or 4h. Those are the time frames we have tested, so on the others it draws but never suggests an order.
- The stop is neither too tight nor too far to make sense.
- It is allowed to. See [what it may do](/docs/limits).

It then fills in the ticket: the stop goes just past the level, the target is twice as far as the stop, and the size is chosen so that a hit stop costs about half a percent of your account, often less. You press **Approve** or **Decline**. A plan older than two minutes is dropped, because price has moved on.

The confidence it shows is not a feeling. It is how often the same setup worked in [our backtest](/docs/backtest), which is about one time in three.

## Rules today, Claude later

Today a fixed set of rules does the reading. The same candles always give the same read, and it knows nothing beyond what is on these pages. The plan is to let Claude do the reasoning once there is sign-in. The limits, the approval and the journal stay as they are, because they sit outside the model.
`,
  },
  {
    slug: 'chat',
    title: 'What you can ask',
    lead: 'The box under Read this chart understands a fixed set of questions. This is all of them.',
    body: `
## Things to type

| You type | What happens |
| read, analyse, scan | Reads the chart you have open. |
| read ETH on 1h | Opens that chart, then reads it. Works with BTC, ETH, SOL, HYPE and every time frame. |
| SOL 4h | Opens the chart without reading it. |
| what would prove you wrong? | Goes through its notes on this chart and says where each one stands. |
| which news is coming? | The next three US releases, with forecast and previous. |
| how is my account? | Your equity, and how much you can still lose before the run ends. |
| review my last trade | What you made or lost, how long you held it, and what the fees were. |
| draw a fib | Draws a Fib of the last big move, with a note. |
| show RSI, hide volume | Turns an indicator on or off. |
| what is a CHoCH? | Explains a word or an indicator. |
| clear | Takes its own marks off this chart. Yours stay. |
| help | Opens the help panel. |

Good ones to start with: ${EXAMPLES.map(x => `"${x}"`).join(', ')}.

## In Indonesian

It also understands the most likely Indonesian words, such as "baca ETH 1h", "apa itu RBS", "berita", "saldo", "transaksi terakhir", "hapus" and "bantuan". It answers in English for now.

## What it does not do

- **It takes no orders from the chat.** Type "buy BTC" and it points you to the ticket. An order you did not see written out is too easy to get wrong.
- **It does not guess.** If it does not understand a line, it says so.
- **It does not predict.** Ask "will BTC go up?" and it cannot answer, and neither can anybody else.
`,
  },
  {
    slug: 'limits',
    title: 'What Kastrel may do',
    lead: 'Three choices, a few hard limits, and one button that stops everything.',
    body: `
## Three choices

Open **Help** above the chat and pick one. The line under the chat always shows which one is on.

| Choice | What it allows |
${rows(MAY.map(x => [`**${x.name}**`, x.does]))}

"${MAY[2].name}" is on at the start. There is no choice that lets it open an order without you.

## Limits it cannot cross

These are checked by code for every order it builds, and again at the moment you press Approve.

| Limit | Value |
| Leverage | ${l.maxLeverage}x at most |
| Margin for one trade | ${usd(l.maxMarginPerTrade, 0)} at most |
| Open positions | no new order while ${l.maxOpenPositions} are open |
| Bad day | no new order after ${usd(l.dailyLossStop, 0)} of closed losses in one UTC day |
| Big US news | every order waits for you, [news guard](/docs/news#what-kastrel-does-around-news) |

They apply to Kastrel only. Your own orders follow [the limits for everyone](/docs/fair-play). They cannot be changed in the app yet.

## The Stop button

**Stop**, at the top of the panel, ends whatever Kastrel is doing and drops any plan that is waiting. It stays stopped after a reload, until you press **Turn on**. Your open positions are not touched: they are yours to manage, and their stops and targets keep working.

## The journal

Everything Kastrel tries to do is written to **Agent journal**, under the chart: the time, the tool, what it wanted to do, whether it was allowed, asked or denied, and why. Your answer to each plan is in there too. If you send an order yourself while a plan for that market is waiting, the plan is dropped, so the same trade cannot open twice.

## What it can never do

- Withdraw, send or transfer anything. There is no such tool, and a test fails if somebody adds one.
- Change its own limits. A prompt can be talked out of a rule. These checks run outside it.
- Turn itself back on after you stopped it.
`,
  },
  {
    slug: 'backtest',
    title: 'Does it work? The backtest',
    lead: 'We ran the setups Kastrel looks for over real Hyperliquid prices. None of them beat a coin flip after fees.',
    body: `
## The short answer

Three setups, four coins, three time frames, thousands of trades. Each trade aimed for twice what it risked. Counting fees, that has to work a bit more than one time in three to break even, and the setups reached between ${pct(Math.min(...hits), 0)} and ${pct(Math.max(...hits), 0)}. Random entries with the same stop and target did about as well.

! Kastrel is not a way to make money by itself. Use it to see structure, to keep a plan, and to be told when you were wrong.

## The numbers

"R" is what one trade risks. An average of ${r2(-0.1)} means that the typical trade lost a tenth of its risk once fees were paid.

| Setup | Time frame | Trades | Reached the target | Average result |
${rows(rates.map(r => [SETUP[r.setup] ?? r.setup, r.interval, num(r.n, 0), pct(r.winRate, 1), r2(r.avgR)]))}

The single plus in the table is too small to tell from luck. On newer data that had been kept apart, the same setup lost.

## Do indicators help?

We tried nine filters on the same trades: only trade with the 200 EMA, only when ADX shows a trend, only in the London and New York sessions, and so on. For a filter to count, the trades it keeps have to beat the ones it removes, by more than luck explains, on old and new data. **None passed.** Three of them, RSI, a liquidity sweep first, and discount or premium, removed better trades than they kept.

So Kastrel uses indicators to describe the market and never to sound more sure.

## What high leverage did

On the same signals without a stop, every account at 100x ended below a tenth of its start, and so did 11 of 12 at 50x. With a stop at a sensible place, almost nothing can be opened above 100x, because the liquidation price is closer than the stop.

## What this test cannot tell

- It covers 52 days on 15m, 208 days on 1h and about two years on 4h. Another market could look different.
- Orders were filled without slippage beyond the fee.
- The rules were fixed before the test and not tuned to it, which is why the numbers are not pretty.
- $KASTR has no price history, so nothing here is about $KASTR.
`,
  },
]
