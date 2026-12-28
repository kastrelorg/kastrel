import { DEFAULT_RULES } from '@kastrel/campaign'
import { pct } from '../lib/format.ts'
import { WORDS } from '../lib/words.ts'
import type { DocPage } from './page.ts'

const { risk } = DEFAULT_RULES

const MORE: [string, string][] = [
  ['Ask, bid', 'The lowest price somebody sells at, and the highest price somebody buys at. The gap between them is the spread.'],
  ['Backtest', 'Running a rule over old prices to see what it would have done.'],
  ['Basis point, bps', 'A hundredth of a percent. 5 bps is 0.05%.'],
  ['Candle', 'One slice of time on the chart: where price opened, how high and low it went, and where it closed.'],
  ['Drawdown', 'How far an account has fallen from its highest point.'],
  ['Equity', 'Your free balance plus what your open positions are worth right now.'],
  ['KOL', 'Key opinion leader. Here: a public account whose owner put an X handle in its name.'],
  ['Long, short', 'Long earns when price rises. Short earns when price falls.'],
  ['Margin', 'The money you put into one trade.'],
  ['Mark price', 'The fair price the exchange works out. Stops, targets and liquidations follow it, so one odd trade cannot trigger them.'],
  ['Open interest', 'The size of all positions open in a market.'],
  ['Order book', 'All the buy and sell orders waiting at each price.'],
  ['Perp', 'A perpetual future. It follows the price of a coin, never expires, and you do not own the coin.'],
  ['R', 'What one trade risks, from the entry to the stop. Winning 2R means winning twice that.'],
  ['Slippage', 'The difference between the price you saw and the price you got.'],
  ['Swing', 'A peak or a dip that stands out from the candles on both sides.'],
  ['Wick', 'The thin line of a candle: prices that were reached but not held.'],
]

const glossary = [...WORDS.map(w => [w.name, w.text] as const), ...MORE].sort((a, b) => a[0].localeCompare(b[0], 'en'))

export const helpPages: DocPage[] = [
  {
    slug: 'faq',
    title: 'Questions and problems',
    lead: 'Short answers to what people ask first, and what to do when something does not work.',
    body: `
## Is this real money?

The chart and the order ticket trade with practice money, on real prices. The [Wallet page](/app/wallet) is real: what you deposit and swap there is your own ETH and USDG.

## Do I need a wallet or an account?

Not for the chart: [open it](/app) and start. You need a browser wallet, such as MetaMask or Rabby, only for swaps with [your own wallet](/docs/wallet).

## Is Kastrel an AI?

Yes. The chat runs on Claude, by Anthropic, with tools to look at the market and your practice account. Only the quick read behind **Read this chart** follows fixed rules. [How it reads a chart](/docs/agent)

## Will it make me money?

Do not count on it. [Our own test](/docs/backtest) found no setup that beats a coin flip after fees.

## Can it trade by itself?

No. It can suggest an order or a swap, and you approve every single one. A swap also needs your signature in your own wallet app.

## When does $KASTR launch?

There is no date yet. Its contract address will be on the [token page](/docs/token) first.

## My account is gone

It lives in the browser you used. Look there, on the same device, outside a private window. If the site data was cleared, it cannot be restored.

## It says trading is open in another tab

The practice account runs in one tab at a time. Close the other tab and this one takes over.

## It says it is still catching up

It is replaying the candles you missed while you were away. That market trades again once they are loaded.

## A position closed while I was away

A stop, a target or the liquidation price was reached. It is under History with the time and the price.

## Kastrel does not suggest an order

That is normal. After a read it only does while a setup is fresh, and only on 15m, 1h and 4h. You can also ask for one in the chat, with your own stop and size. Check that it is on "Suggest orders" under Help, and that it is not stopped.

## The chat says its budget is used up

It has a budget per day, for everyone together and for each visitor. The short commands, such as "read ETH on 1h" or "draw a fib", keep working. [All of them](/docs/chat#short-commands)

## It cannot open the link to an analysis

It opens ideas and snapshots on TradingView, and single posts on X. A private or removed one stays closed, and X often keeps the picture back. Save the picture or take a screenshot, and paste it. [All the ways](/docs/shared-analysis#give-it-the-analysis)

## My alert did not ring

Alerts are watched by the open page. If every tab with Kastrel was closed, or the computer slept, nobody was watching. The sound also needs one click on the page first; browsers ask for that.

## My order is refused

The ticket says why. [All the reasons](/docs/fair-play#if-an-order-is-refused)

## My run is over

You crossed a loss line: ${pct(risk.maxDailyLoss, 0)} in one day, or ${pct(risk.maxDrawdown, 0)} from the top. Press **Start over** on the [Season page](/app/season) for a new run. It erases the old one, so download the history first if you want to keep it.

## The candles or prices do not load

They come straight from Hyperliquid. Press **Try again**. If it stays empty, a firewall, a VPN or a blocker may stop the connection to hyperliquid.xyz.

## The chart is full of lines

Untick a few indicators, or press the eye on the left to hide all drawings. "clear", typed to Kastrel, removes its own marks.
`,
  },
  {
    slug: 'glossary',
    title: 'Glossary',
    lead: 'Trading words in one or two plain sentences. You can also ask Kastrel "what is a CHoCH?".',
    body: `
| Word | What it means |
${glossary.map(([a, b]) => `| **${a}** | ${b} |`).join('\n')}
`,
  },
]
