import { DEFAULT_LIMITS, LIMIT_RANGE } from '@kastrel/agent/policy'
import { DEFAULT_STRUCTURE } from '@kastrel/market'
import rates from '../../../../docs/backtest/base-rates.json' with { type: 'json' }
import { num, pct, usd } from '../lib/format.ts'
import { MAX_PICTURES } from '../lib/chat-wire.ts'
import { EXAMPLES, MAY, VERDICT_NAME as V } from '../lib/words.ts'
import { rows, type DocPage } from './page.ts'

const l = DEFAULT_LIMITS
const upTo = (k: keyof typeof LIMIT_RANGE) => LIMIT_RANGE[k][1]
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

It then fills in the ticket: the stop goes just past the level, the target is twice as far as the stop, and the size is chosen so that a hit stop costs about half a percent of your account, often less. [Change any of those numbers](/docs/limits#change-an-order-before-you-approve-it) if you like, then press **Approve** or **Decline**. A plan older than two minutes is dropped, because price has moved on.

The confidence it shows is not a feeling. It is how often the same setup worked in [our backtest](/docs/backtest), which is about one time in three.

## A quick read, or a conversation

**Read this chart** follows the fixed rules on this page. The same candles always give the same read, in a few seconds. For anything else, [ask in the chat](/docs/chat): Claude thinks along there, looks things up, and uses the same marks. The limits, the approval and the journal are the same for both, because they sit outside the model.
`,
  },
  {
    slug: 'chat',
    title: 'What you can ask',
    lead: 'Anything about the chart, the market or your trades, in your own words. The chat runs on Claude, by Anthropic.',
    body: `
## Ask in your own words

Write the way you would to a friend who trades, in English, Indonesian or any other language. Kastrel answers in the language you use. Good ones to start with: ${EXAMPLES.map(x => `"${x}"`).join(', ')}.

Before it answers it looks things up, and the line under the chat says what it is doing. It can see:

- the candles, structure and indicators of BTC, ETH, SOL and HYPE on every time frame
- the order book, funding and open interest
- the economic calendar
- which side the [big accounts](/docs/stats#long-or-short) are on, and where they get liquidated
- your practice account: positions, orders and closed trades
- the balances of [your wallet](/docs/wallet), once you connected it

## What it can do for you

| Ask for | What happens |
| A drawing or a note | It appears on the chart, in amber. |
| An alert | "Tell me when BTC moves 2%" sets one on each side. |
| Another chart or an indicator | It opens or shows it. |
| A verdict on an analysis by somebody else | Give it the picture, a TradingView idea or a post on X. [How that works](/docs/shared-analysis) |
| An order | It fills in the ticket and shows you the plan. You can change its numbers. Nothing opens until you press **Approve**. |
| Moving a stop, closing a part, cancelling an order | The same: it asks first, and says why. |
| A swap in your wallet | It shows what you get, at least how much, and the cost. After **Approve** you sign it in your own wallet app. Real money. |

An approval waits for two minutes. After that price has moved, and it has to look again.

## Short commands

A line that is only a command is done at once, by fixed rules:

| You type | What happens |
| read, analyse, scan | Reads the chart you have open. |
| read ETH on 1h | Opens that chart, then reads it. Works with BTC, ETH, SOL, HYPE and every time frame. |
| SOL 4h | Opens the chart without reading it. |
| draw a fib | Draws a Fib of the last big move, with a note. |
| show RSI, hide volume | Turns an indicator on or off. |
| clear | Takes its own marks off this chart. Yours stay. |
| help | Opens the help panel. |

When Claude cannot be reached, these questions still get an answer from the same rules:

| You type | What you get |
| what would prove you wrong? | Its notes on this chart, and where each one stands. |
| which news is coming? | The next three US releases, with forecast and previous. |
| how is my account? | Your equity, and how much you can still lose before the run ends. |
| review my last trade | What you made or lost, how long you held it, and what the fees were. |
| what is a CHoCH? | A word or an indicator, explained. |

The Indonesian words work too, such as "baca ETH 1h", "apa itu RBS", "berita", "saldo", "transaksi terakhir", "hapus" and "bantuan".

## Good to know

- **It does not predict.** Ask "will BTC go up?" and it tells you what speaks for and against it. Nobody knows the answer.
- **It can be wrong.** That is why its notes carry the price that proves it.
- **The chat has a daily budget**, for everyone together and for each visitor. When it is used up, the short commands keep working and the chat is back the next day, at 00:00 UTC.
- **A conversation lasts as long as the page is open.** After a reload it starts fresh. Its notes stay on your chart.
- What goes to Claude is listed under [your data](/docs/privacy).
`,
  },
  {
    slug: 'shared-analysis',
    title: 'Check a shared analysis',
    lead: 'Somebody posted a chart with an entry and a target. Kastrel checks it against live prices and says whether it holds up.',
    body: `
## Give it the analysis

Press **Check a shared analysis**, under **Read this chart**.

| What you have | What to do |
| A picture of a chart | Choose the file, drop it on the panel, or paste it. PNG, JPG and WebP work, ${MAX_PICTURES} pictures at most. |
| A TradingView idea or snapshot | Paste the link. The picture comes along by itself. |
| A post on X | Paste the link. The app reads the words of the post. When X keeps the picture to itself, the app says so, and you paste it. |

Add a question if you have one, in any language, and press **Check it**. A link pasted into the chat works too.

The picture is clearest when it shows the coin, the time frame and the prices on the right.

## What you get back

@idea A real check. The levels are the author's, the reasons are Kastrel's.

Kastrel reads what the analysis claims, looks at the live chart of that coin, and gives one of four verdicts:

| Verdict | Meaning |
| **${V.holds}** | The chart supports it, and the entry still makes sense. |
| **${V.partly}** | Something in it is right, but not all of it. The card says what. |
| **${V.fails}** | The chart does not support it now. |
| **${V.too_late}** | It was a plan for a moment that has passed. |

Under the verdict are the reasons for and against, the author's entry, stop and target, what it would win for each dollar it risks, and the price at the time of the check. The levels appear on the chart as well, when it is one of the four markets here.

## Then an order, or none

When the idea holds up, or in part, an order can follow below the verdict. It works like every other [suggested order](/docs/limits#change-an-order-before-you-approve-it): the numbers are fields, and nothing opens until you press **Approve**. **Decline** drops it. If Kastrel moved the entry, the stop or the target of the author, it says so and why.

When the idea does not hold up there is no order. **Build an order anyway** asks for one, and it still waits for your yes.

Orders are for BTC, ETH, SOL and HYPE. For any other coin with a perpetual on Hyperliquid you get the verdict without an order. A coin that is not there has no live prices to check against, and Kastrel tells you that.

## What a stranger's picture cannot do

A picture or a post can carry a text that tries to give orders, such as "sell everything". Kastrel treats all of it as something to check and never as something to do. Code outside the model holds that line: during a check it cannot swap in your wallet, close a position, cancel an order or move a stop. When it finds such a text, it tells you.

## Good to know

- **A verdict is not a forecast.** An idea that holds up can still lose. [Our backtest](/docs/backtest) found no setup that beats a coin flip after fees.
- **It judges the chart, not the author.** It does not know how often somebody was right before.
- **It can misread a picture.** Compare the entry, the stop and the target on the card with the picture before you approve anything.
- A check uses more of the [daily budget](/docs/chat#good-to-know) of the chat than a question.
- What happens to the picture is under [your data](/docs/privacy#when-you-share-an-analysis).
`,
  },
  {
    slug: 'limits',
    title: 'What Kastrel may do',
    lead: 'Three choices, limits you set, and one button that stops everything.',
    body: `
## Three choices

Open **Help** above the chat and pick one. The line under the chat always shows which one is on.

| Choice | What it allows |
${rows(MAY.map(x => [`**${x.name}**`, x.does]))}

"${MAY[2].name}" is on at the start. There is no choice that lets it open an order without you.

## Limits you set

Open **Help** and look for **Its limits**. Type a number and leave the field: it holds from then on, also after a reload. The values we suggest stay in sight, and one tap brings them back.

| Limit | What it stops | We suggest | You can set |
| Leverage | a suggestion with more leverage | ${l.maxLeverage}x | 1x to ${upTo('maxLeverage')}x |
| Margin a trade | a suggestion that puts in more | ${usd(l.maxMarginPerTrade, 0)} | ${usd(LIMIT_RANGE.maxMarginPerTrade[0], 0)} to ${usd(upTo('maxMarginPerTrade'), 0)} |
| Open positions | a new order while this many are open | ${l.maxOpenPositions} | 1 to ${upTo('maxOpenPositions')} |
| Loss in a day | a new order after this much in closed losses, per UTC day | ${usd(l.dailyLossStop, 0)} | ${usd(LIMIT_RANGE.dailyLossStop[0], 0)} to ${usd(upTo('dailyLossStop'), 0)} |

Code checks them for every order Kastrel builds, and again at the moment you press Approve. Around [big US news](/docs/news#what-kastrel-does-around-news) every order waits for you, whatever the limits say.

They apply to Kastrel only. Your own orders follow [the limits for everyone](/docs/fair-play).

## Change an order before you approve it

What Kastrel suggests is a starting point. The margin, the leverage, the stop and the target on the card are fields: type your own number, and the size, the liquidation price and what a hit stop costs follow at once. The ticket shows the same plan, so you can change it there as well.

@plan A suggested order with a size of your own. What Kastrel had in mind stays below it.

- What was suggested stays on the card. **Put back** restores it.
- Your numbers may go past the limits above, because those hold Kastrel and not you.
- A plan keeps a stop. For an order without one, use the ticket.
- If the app would refuse your numbers, the card says why and stays open.

You can also ask for a size on a trade of your own: [Suggest a size and stop](/docs/orders#ask-for-a-size-and-a-stop).

## The Stop button

**Stop**, at the top of the panel, ends whatever Kastrel is doing and drops any plan that is waiting. It stays stopped after a reload, until you press **Turn on**. Your open positions are not touched: they are yours to manage, and their stops and targets keep working.

## The journal

Everything Kastrel tries to do is written to **Agent journal**, under the chart: the time, the tool, what it wanted to do, whether it was allowed, asked or denied, and why. Your answer to each plan is in there too. If you send an order yourself while a plan for that market is waiting, the plan is dropped, so the same trade cannot open twice.

## What it can never do

- Withdraw, send or transfer anything. There is no such tool, and a test fails if somebody adds one.
- Swap in your wallet without your signature. It holds no key to it.
- Change its own limits. Only you can, under Help. A prompt can be talked out of a rule. These checks run outside it.
- Turn itself back on after you stopped it.
- Obey a picture or a post. While it [checks an analysis by somebody else](/docs/shared-analysis), it cannot swap, close, cancel or move a stop at all.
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
