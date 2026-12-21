import { DEFAULT_RULES } from '@kastrel/campaign'
import { pct, usd } from '../lib/format.ts'
import type { DocPage } from './page.ts'

const { startBalanceUsd, risk } = DEFAULT_RULES
const start = usd(startBalanceUsd, 0)

export const startPages: DocPage[] = [
  {
    slug: '',
    title: 'What Kastrel is',
    lead: 'Kastrel is a trading chart with an agent that reads it with you. It marks what it sees, says why in plain words, and says so when it was wrong.',
    body: `
@trading The trading screen: Kastrel on the left, the chart in the middle, the order ticket and the order book on the right.

## What you can do today

- **Watch live prices** for BTC, ETH, SOL and HYPE, straight from Hyperliquid.
- **Let Kastrel read the chart.** It draws levels and pins short notes on the candles, each with the price that would prove it wrong.
- **Trade with practice money.** You start with ${start}, and can go long or short with up to 2000x leverage. Nothing real is at risk.
- **Look back.** Your closed trades are listed with fees and funding taken off, next to the public history of real Hyperliquid accounts.

You need no account and no wallet. [Open the chart](/app) and it works.

## What is not open yet

| Part | Where it stands |
| Sign-in | Not open. What you do is kept in your browser, so it does not follow you to another device. |
| Deposits and withdrawals | Closed. The wallet contract is written, but its tests have not been run, and it is not reviewed or deployed. |
| Free chat with Claude | Not connected. Today Kastrel follows fixed rules. [What it understands](/docs/chat) |
| Seasons and rewards | The rules are drafted, there is no start date. [Season rules](/docs/season) |
| $KASTR | Not launched. There is no contract, no pool and no sale. |
| Share cards, linking X, price alerts, invites | Planned, not built into the app. |

! There is no $KASTR token and no deposit address today. If someone offers you either one, it is a scam.

## Where to go next

- New here? Follow the [quick start](/docs/quick-start). It takes about five minutes.
- Want to know what the amber marks mean? Read [how Kastrel reads a chart](/docs/agent).
- Want to know if it makes money? Read [what our backtest found](/docs/backtest). The short answer is no.
- New to trading words? Keep the [glossary](/docs/glossary) open.
`,
  },
  {
    slug: 'quick-start',
    title: 'Quick start',
    lead: 'From the first look at the chart to your first practice trade, in six steps.',
    body: `
## Six steps

1. **Open the chart.** Go to [the app](/app). On your first visit Kastrel reads the BTC chart by itself, so there is something to look at right away.
2. **Tap a note.** Each amber note says what Kastrel sees and the price that would prove it wrong. You can write a comment under it and it answers.
3. **Pick a market and a time frame.** Markets are above the chart. The buttons from 1m to 1D set how much time one candle covers. Then press **Read this chart** again.
4. **Fill in the ticket.** Choose Long if you think price goes up, Short if you think it goes down. Set the margin and the leverage. The margin, with the fees, is the most this trade can lose. 5x to 10x is plenty to learn with.
5. **Set a stop, then send it.** The stop is the price where you admit the idea was wrong. The position closes there by itself.
6. **Follow it under Positions.** Click the target or the stop to change it. Press Close when you are done. The result moves to History.

> Kastrel may fill in the ticket for you when it finds a fresh setup. It is still only a suggestion: nothing opens until you press Approve.

## The parts of the screen

| Part | What it is for |
| Market bar | Switch between BTC, ETH, SOL and HYPE. Shows the mark price, the 24 hour volume, open interest and funding. |
| Kastrel | Read this chart, ask a question, open Help, or stop the agent. |
| Chart | Candles, your drawings, Kastrel's drawings and notes, indicators and news. |
| Order ticket | Build and send an order. The lines under it show the size, the liquidation price and the fee before you send. |
| Order book and trades | Live orders waiting on Hyperliquid, and the trades going through. Click a price in the book to use it in the ticket. |
| Bottom tabs | Your positions, resting orders, closed trades, and the journal of everything Kastrel tried to do. |

On a phone the same parts are stacked, with the chart on top.

## Your practice account

- It starts with ${start} of practice money. It cannot be withdrawn, because it is not money.
- It lives in this browser. Clear the browser data and it is gone.
- It runs in one tab at a time. A second tab shows prices but does not trade.
- **Closing the tab does not pause it.** When you come back, Kastrel replays the candles you missed. A stop, a target or a liquidation that was reached in the meantime has happened.
- It follows the season rules already. Lose ${pct(risk.maxDailyLoss, 0)} in one day, or fall ${pct(risk.maxDrawdown, 0)} from your highest point, and the run is over. You can start a new one on the [Season page](/app/season).
`,
  },
]
