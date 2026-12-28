import { DEFAULT_GUARDS } from '@kastrel/paper-engine'
import { pct } from '../lib/format.ts'
import { MAX_COST } from '../lib/swap-rules.ts'
import type { DocPage } from './page.ts'

export const safetyPages: DocPage[] = [
  {
    slug: 'wallet',
    title: 'Wallet and security',
    lead: 'A wallet that only you can empty. Kastrel can offer you a trade in it, and nothing happens until you sign.',
    body: `
## The idea

Every user gets a wallet contract of their own on Robinhood Chain. It belongs to the key you connect, and we hold no key to it. You can deposit, swap between ETH and USDG, and withdraw. USDG is a dollar stablecoin issued by Paxos. This is real money, apart from the practice account.

## Using it

1. **Connect** your browser wallet on the [Wallet page](/app/wallet), for example MetaMask or Rabby. The page adds the Robinhood Chain network for you.
2. **Create** your wallet. That is one transaction, and you pay only the network fee, in ETH.
3. **Deposit** ETH or USDG, from the page or by sending it to your address on Robinhood Chain. The address is shown on that page and nowhere else.
4. **Swap** between ETH and USDG. What you buy lands in the same wallet.
5. **Withdraw** whenever you want. The page sends it back to the account that owns the wallet.

Every deposit, swap and withdrawal is listed under **Activity**, read from the chain itself.

You need a little ETH on Robinhood Chain for the first step. ETH on Ethereum or another network is not the same balance: move it with a bridge first, for example Relay, to the account you connect here.

## Before you sign a swap

| Line | What it means |
| **You get about** | The same swap, tried on the chain a moment ago without sending it. The pool's fee is in it. |
| **At least** | Half a percent below that. If the price moves further, the contract cancels the swap and you keep what you had. |
| **Cost against Hyperliquid** | What you lose compared with the live ETH price there, with fee and price impact in it. Above ${pct(MAX_COST, 0)} the app refuses. |

The app asks three Uniswap pools each time and takes the one that pays most. When we measured them on 25 December 2026, selling 3 ETH moved the price by about 0.1% and selling 100 ETH by about 1.2%. The cost line shows what yours does.

## Asking Kastrel for a swap

Once your wallet is connected, you can write "sell 0.1 of my ETH for USDG" in the chat. Kastrel looks at the wallet, works out the same three lines and shows you a card. **Approve** opens your own wallet app, and only your signature there sends anything. It never offers a swap by itself.

## Who can do what

| Action | You | Kastrel | The platform |
| Withdraw | Always | Never | Never |
| Swap one token for another | Yes | Can offer one, you sign it | Never |
| Give an agent a key of its own | Only you, and it is off | No | Never |
| Stop Kastrel | Any time | No | Can pause agent keys, cannot move funds |

## Why the agent cannot take your money

- It has no key to your wallet. Your own wallet app signs everything.
- It has no tool that withdraws or sends. The only thing it can prepare is a swap inside your wallet.
- What you buy goes back into the same wallet. The contract compares the balances before and after, and cancels the swap if you got less than agreed.
- The contract also knows an agent key, for later. It is switched off. If you ever turn one on, it can only swap, in pools you approve, up to a daily amount you set.

## If something goes wrong

**Kastrel is wrong, or somebody tricks it.** The worst it can do is show you a card for a swap you did not want. Read the card, and press **Decline**.

**Your own key leaks.** Whoever has it owns the wallet, as with any wallet you hold yourself. We cannot reverse that.

**We disappear.** The wallet is a contract on the chain. You can withdraw without us.

## How we check it

- The contracts have their own set of tests, run before every release. They cover each role, the daily limits, signatures, and pools that try to cheat.
- We break the code on purpose, one line at a time, to see that a test notices.
- Before a deployment the whole life of a wallet, from the first deposit through a swap to the last withdrawal, runs against the live state of Robinhood Chain without sending anything.
- The deployment tool compares the code on the chain with the code in the repository, byte for byte, before the app will use it.
- You can check that yourself. [Sourcify](https://repo.sourcify.dev/4663/0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A), an independent service, compiled the public source again and found the same code on the chain.
- On 27 December 2026 the first wallet went through all of it with real ETH: created, filled, swapped both ways and emptied. [See it on Blockscout](https://robinhoodchain.blockscout.com/address/0x1913F25a9643fBe5E2342C2BB938Db3fA17c786e).

## Limits outside the model

The same idea runs through the whole product. What Kastrel may do is decided by ordinary code that checks every single call, never by asking the model to behave. Read [what it may do](/docs/limits).
`,
  },
  {
    slug: 'privacy',
    title: 'Your data',
    lead: 'You need no account, so almost everything stays on your device.',
    body: `
## Kept in your browser

- your practice account, its history and the agent journal
- your drawings and notes, and Kastrel's
- the chart, time frame and indicators you had open
- your price alerts
- what Kastrel may do, and whether it is stopped
- who you follow in the public history

We keep no copy of it. The other side of that: we cannot restore it. Clearing the site data in your browser, or using a private window, starts you from zero. Download your history as CSV if you want to keep it.

## Requests your browser makes

| To | What for |
| Hyperliquid | Prices, candles, the order book and trades. They see your IP address, as with any website. |
| Our own server | The economic calendar, the big accounts and the public history. It gets no information about your account for those. |
| Claude, through our server | Only when you use the chat. See below. |
| TradingView | Only when you share a link to an idea: the public picture of that idea. They see your IP address. |
| X | Only when you share a link to a post. Our server asks for the words, so X does not see you. Pictures, when X hands them over, load straight from X. |
| Robinhood Chain | On the Wallet page, and when you ask the chat about your wallet: balances, quotes and activity of the account you connect. |
| Google Fonts | The typeface on the landing page only. |

## When you use the chat

Your question goes through our server to Claude, by Anthropic, together with what Claude looks up to answer it: the chart you have open, and your practice positions, orders and recent trades. When you ask about your wallet, its ETH and USDG balances go along too, never the address. Anthropic handles it under its own terms and keeps it for a limited time.

Our server does not store the conversation. It is handed back to your browser and is gone when you close the page. To hold everyone to a fair share, the server counts questions per IP address, in memory only.

The short commands and **Read this chart** never leave your browser.

## When you share an analysis

A picture you give to [Check a shared analysis](/docs/shared-analysis) goes the same way, to Claude through our server, and we do not store it. Your browser draws it anew first, which leaves out what a phone hides in its photos, such as the place and the time. What can be seen in the picture stays in it, so cut off anything you would not show.

## No tracking

There are no ads, no trackers and no analytics scripts. Our hosting provider keeps ordinary access logs.

## Public history

The accounts listed there are public on Hyperliquid. We show the address, the name the owner chose, and their fills. Nothing about you appears there.

## Later

Sign-in and seasons will need a database. This page will change before they open.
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

## Your wallet is real money

Swaps there are final. ETH can fall while you hold it, a big swap gets a worse price than a small one, a stablecoin can lose its dollar, and a contract can have a mistake nobody found yet. Put in what you can afford to lose.

## Three habits that help

1. **Always set a stop.** Decide where you are wrong before you open.
2. **Risk little per trade.** Kastrel plans with ${pct(0.005, 1)} of the account or less. Ten losses in a row are then an annoyance and not the end.
3. **Write down why.** Pin a note when you open. Read it when you close.

Kastrel is software, not financial advice. Nothing in the app or in these pages is a recommendation to buy or sell anything.
`,
  },
]
