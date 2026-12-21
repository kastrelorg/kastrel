import { DEFAULT_GUARDS } from '@kastrel/paper-engine'
import { pct } from '../lib/format.ts'
import type { DocPage } from './page.ts'

export const safetyPages: DocPage[] = [
  {
    slug: 'wallet',
    title: 'Wallet and security',
    lead: 'How deposits are designed to work: a wallet that only you can empty, and an agent that can trade in it but never take.',
    body: `
! Deposits are closed. The contract below is written, but its tests have not been run, nobody outside has reviewed it, and it is not deployed. The app shows no address on purpose. Do not send anything to an address that claims to be Kastrel.

## The idea

Every user gets a wallet contract of their own on Elysium. It belongs to the key you sign in with. We hold no key to it.

| Action | You | Kastrel | The platform |
| Withdraw | Always | Never | Never |
| Swap one token for another | Yes | In pools you approve, up to a daily amount you set | Never |
| Change limits and pools | Yes | Never | Never |
| Stop the agent | Any time | No | Can pause every agent, cannot move funds |

## Why the agent cannot take your money

- Its key can call one function: swap. Nothing it can call sends anything out.
- It can only use pools you approved, and what it buys goes back into the same wallet.
- The daily amount is zero until you set one.
- The contract compares the balances before and after, and cancels the swap if you got less than agreed.

## If something goes wrong

**Kastrel's key leaks.** Whoever has it can only swap, in your approved pools, up to that day's amount. They could do that at a bad price, so the daily amount is the most you can lose per token per day. Set it low.

**Your own key leaks.** Whoever has it owns the wallet, as with any wallet you hold yourself. We cannot reverse that.

**We disappear.** The wallet is a contract on the chain. You can withdraw without us.

## What has to happen before it opens

1. The contract tests are run and pass.
2. Swaps are tried against a copy of the real chain.
3. An outside review.
4. Sign-in, so that a wallet can belong to you.
5. Deployment, with the source published so you can check the address.

## Limits outside the model

The same idea runs through the whole product. What Kastrel may do is decided by ordinary code that checks every single call, never by asking the model to behave. Read [what it may do](/docs/limits).
`,
  },
  {
    slug: 'privacy',
    title: 'Your data',
    lead: 'There is no account today, so almost everything stays on your device.',
    body: `
## Kept in your browser

- your practice account, its history and the agent journal
- your drawings and notes, and Kastrel's
- the chart, time frame and indicators you had open
- what Kastrel may do, and whether it is stopped
- who you follow in the public history

None of this is sent to us. The other side of that: we cannot restore it. Clearing the site data in your browser, or using a private window, starts you from zero. Download your history as CSV if you want to keep it.

## Requests your browser makes

| To | What for |
| Hyperliquid | Prices, candles, the order book and trades. They see your IP address, as with any website. |
| Our own server | The economic calendar and the public history. It gets no information about your account. |
| Google Fonts | The typeface on the landing page only. |

There are no ads, no trackers and no analytics scripts. Our hosting provider keeps ordinary access logs.

## Public history

The accounts listed there are public on Hyperliquid. We show the address, the name the owner chose, and their fills. Nothing about you appears there.

## Later

Sign-in, deposits and seasons will need a database, and this page will change before they open.
`,
  },
  {
    slug: 'risks',
    title: 'Risks, in plain words',
    lead: 'Read this before you use anything you learn here with real money.',
    body: `
## Practice is easier than real trading

- Your orders do not move the market, and always find the visible book waiting.
- Losing practice money does not hurt. That changes how people decide more than anything else on this page.
- The practice account trades on live prices, but it is not a proof of what a real account would have done.

## Leverage works both ways

At 100x, a move of half a percent takes your whole margin. BTC does that on an ordinary afternoon. In [our own test](/docs/backtest#what-high-leverage-did), every account at 100x without a stop lost nearly everything.

## Kastrel can be wrong

It says so itself, under its notes. Its setups do not beat a coin flip after fees. Treat a note as a second pair of eyes and not as a reason to trade.

## Things can break

- The price feed can stop. Orders wait then, and a price older than ${DEFAULT_GUARDS.maxQuoteAgeMs / 1000} seconds is not traded on.
- The news calendar is a free source and can be late or missing.
- This is a preview. Expect bugs.

## Three habits that help

1. **Always set a stop.** Decide where you are wrong before you open.
2. **Risk little per trade.** Kastrel plans with ${pct(0.005, 1)} of the account or less. Ten losses in a row are then an annoyance and not the end.
3. **Write down why.** Pin a note when you open. Read it when you close.

Kastrel is software, not financial advice. Nothing in the app or in these pages is a recommendation to buy or sell anything.
`,
  },
]
