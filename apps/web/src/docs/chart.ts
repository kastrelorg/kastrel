import { EVENT_GUARD, FIB, FIB_TARGETS } from '@kastrel/market'
import { GROUPS, INDICATORS, type IndicatorId } from '../lib/chart/indicators.ts'
import { pct } from '../lib/format.ts'
import { rows, type DocPage } from './page.ts'

const min = (ms: number) => ms / 60_000

/** How each one is worked out, and how people usually read it. The type makes a new indicator need a line here. */
const MORE: Record<IndicatorId, [how: string, read: string]> = {
  ema20: ['Average close of about 20 candles, newest ones count most.', 'Price above it: the last few hours or days lean up.'],
  ema50: ['The same over 50 candles.', 'Often used as the line a healthy trend pulls back to.'],
  ema200: ['The same over 200 candles.', 'Above it people call the market up, below it down.'],
  supertrend: ['A line three average candles away from price. It only moves in the direction of the trend.', 'Changes side and colour when a candle closes through it.'],
  ichimoku: ['Midpoints of the last 9, 26 and 52 candles. The cloud between two of them is drawn 26 candles ahead.', 'Above the cloud is strong, below it is weak, inside it is undecided.'],
  fib: ['The biggest move of the last 120 candles, cut into Fibonacci shares.', 'Shows how much of that move has been given back.'],
  pivots: ["One middle level and two on each side, from yesterday's high, low and close.", 'Levels many day traders have on their chart. On 1D they come from last week.'],
  prev: ['The high and the low of yesterday, or of last week on 1D.', 'Stops tend to sit just past them.'],
  vwap: ['Average price of the day, weighted by volume. Starts again at 00:00 UTC.', 'Above it, the average buyer of today is in profit.'],
  bollinger: ['A 20 candle average with a band two standard deviations away on each side.', 'Narrow bands mean a quiet market, wide bands a wild one.'],
  volume: ['How much changed hands in each candle.', 'A break with little volume behind it convinces fewer people.'],
  atr: ['The average size of a candle over 14 candles, gaps included.', 'Helps to place a stop outside the normal noise.'],
  rsi: ['Compares the average gain and the average loss of 14 candles, from 0 to 100.', 'Over 70 is called stretched up, under 30 stretched down. It can stay there for a long time.'],
  macd: ['The distance between a 12 and a 26 candle average, with a 9 candle average of that.', 'The bars cross zero when momentum turns.'],
  stoch: ['Where the close sits between the high and the low of the last 14 candles, smoothed.', 'Over 80 is near the top of the range, under 20 near the bottom.'],
  adx: ['How strongly price moves in one direction, from 0 to 100. It does not say which one.', 'Over 20 is called trending, under 20 drifting.'],
}

const share = (x: number) => pct(Math.abs(x), 1).replace('.0%', '%')

export const chartPages: DocPage[] = [
  {
    slug: 'chart',
    title: 'The chart and its tools',
    lead: 'Moving around, drawing, writing notes, and telling your marks from Kastrel\'s.',
    body: `
## One colour, one meaning

- **Amber** is Kastrel: its lines, its notes, its cursor.
- **White** is you: your lines, your notes, the entry of your positions.
- **Teal and rose** are money: up and down, targets and stops.
- **Peach** is a warning, such as a liquidation price.

## Moving around

- Drag the chart to go back in time. Older candles load by themselves.
- Scroll or pinch to zoom. Drag the price scale to stretch it.
- The top left corner shows the open, high, low and close of the candle under your pointer, and the value of each indicator there.
- The round arrow resets the view. The corner icon makes the chart full screen.

Time frames are 1m, 5m, 15m, 1h, 4h and 1D. All times are UTC. Candles come from Hyperliquid.

## Drawing

The tools are in the column on the left of the chart.

| Tool | How to use it |
| Select | Click a drawing to select it. |
| Trend line | Click where it starts, then where it ends. |
| Horizontal line | Click the price to mark. |
| Zone | Click one corner, then the other. |
| Fib retracement | Click where the move starts, then where it ends. |
| Note | Click the candle it is about, then write. |
| Price alert | Click the price you want to hear about. |

- **Escape** drops the tool you are holding.
- **Delete** removes the selected drawing.
- The eye hides everything drawn, without deleting it.
- The bin removes what is selected. With nothing selected it clears the market, yours and Kastrel's, and asks for a second click first.

## Notes

A note is pinned to a candle and can hold 280 characters. Anyone can be wrong later, so notes keep their date. Click one to open it, comment under it, or delete it.

## Where your marks show up

Your drawings and notes show on every time frame of that market. Kastrel's only show on the time frame it read, because a level from the 4h chart means little on 1m. Both are saved in your browser.

**On this chart**, above the chat, lists everything drawn. Use it to find a mark by name.

## Your trades on the chart

An open position draws its entry, stop, target and liquidation price. Resting orders and alerts draw a dashed line. When Kastrel suggests an order, its planned stop and target show up too, until you answer.

**Drag a line to move it.** While you drag a stop or a target, the line shows what the trade would end at. Pull the entry line to make a new stop or target, depending on which side of the price you let go. The liquidation price cannot be dragged.

## Price alerts

Pick the bell and click a price, or tell Kastrel in the chat, for example "tell me when BTC moves 2%". An alert rings once, with a sound and a message, and stays under **Alerts** with the time it rang.

Alerts are watched by the open page. Keep Kastrel open in a tab; it may be in the background. There you can also allow notifications, so an alert reaches you while you look at something else.

## Keyboard shortcuts

| Key | What it does |
| 1 to 6 | Time frame, from 1m to 1D |
| T, H, Z, F, N, A | Trend line, horizontal line, zone, Fib, note, alert |
| B, S | Long or short in the ticket |
| M, L | Jump to the margin or the stop |
| R | Read this chart |
| / | Write in the chat |
| ? | Show this list in the app |

No key sends an order.
`,
  },
  {
    slug: 'indicators',
    title: 'Indicators',
    lead: `All ${INDICATORS.length} indicators in the menu, how each one is worked out, and what our own test says about them.`,
    body: `
Open **Indicators** above the chart and tick what you want. EMA 50, EMA 200 and volume are on at the start. You can also type "show RSI" or "hide volume" to Kastrel.

@menu Every indicator has one plain line that says what it is for.

${GROUPS.map(g => `## ${g}

| Indicator | How it is worked out | How people read it |
${rows(INDICATORS.filter(i => i.group === g).map(i => [`**${i.name}**`, ...MORE[i.id]]))}`).join('\n\n')}

## Fib levels

A Fibonacci retracement shows how much of a move price has given back. The chart marks ${FIB.map(share).join(', ').replace(/, ([^,]+)$/, ' and $1')}, and shades the part between 50% and 61.8% that most people watch. Past the end of the move it marks two targets, ${FIB_TARGETS.map(x => share(1 - x)).join(' and ')} of the move.

There are three ways to get one:

- **Auto Fib** in the menu finds the biggest move of the last 120 candles and follows it.
- **Draw a fib**, typed to Kastrel, draws the same one in amber with a note on it.
- **The Fib tool** lets you choose both ends yourself.

## Do they work?

We ran nine common filters over thousands of past setups: the 200 EMA, ADX, RSI, VWAP, MACD, a liquidity sweep, trading sessions, discount and premium, and relative volume. **None of them improved the results after fees.** The numbers are in [the backtest](/docs/backtest#do-indicators-help).

Supertrend, stochastic, the Ichimoku cloud, pivot points and Fib levels were not part of that test. They are in the menu because many traders watch them.

> More is not better here. Two or three you understand beat sixteen you do not. Above six lines over the candles, their names fold away to keep the chart readable.
`,
  },
  {
    slug: 'news',
    title: 'News on the chart',
    lead: 'Rate decisions, inflation and job numbers move crypto too. A small globe marks the candle each one lands on.',
    body: `
## Reading the globes

- They sit along the bottom of the chart, on the candle in which the release came out.
- **Rose** is high impact, **peach** is medium.
- A globe to the right of the last candle is still to come, so you see it before it lands.
- A number on a globe means that several releases share the spot. Zoom in to separate them.

Click a globe for the release time in UTC, the forecast and the previous number. The **News** button above the chart hides them all.

## Which releases are shown

Every US release of high or medium impact, such as CPI, PPI, PMI, payrolls and FOMC decisions. From other countries only the high-impact ones.

## What the calendar cannot do yet

- It covers the current week. Next week appears when the source rolls over at the weekend.
- It does not carry the released number, so **Actual** says "No data" after a release. The forecast and the previous number are there.
- It is a free public source. If it does not load, Kastrel says so and treats every moment as if news were close.

## What Kastrel does around news

From ${min(EVENT_GUARD.beforeMs)} minutes before a high-impact US release until ${min(EVENT_GUARD.afterMs)} minutes after it, the news guard is on: any order Kastrel builds waits for you, whatever else is allowed, and it tells you why. Spreads widen and stops slip in those minutes.

Your own orders are never held back. Check the globes yourself before you trade.
`,
  },
]
