import { DAILY_TRADE_CAP, DEFAULT_REFERRAL, DEFAULT_RULES, DEFAULT_WEIGHTS, REWARD_SUPPLY_BPS } from '@kastrel/campaign'
import { BIG_CAPS } from '@kastrel/paper-engine'
import { pct, usd } from '../lib/format.ts'
import type { DocPage } from './page.ts'

const { startBalanceUsd, entry, risk } = DEFAULT_RULES
const w = DEFAULT_WEIGHTS
const r = DEFAULT_REFERRAL
const volume = usd(entry.minVolumeUsd, 0)
const pool = pct(REWARD_SUPPLY_BPS / 10_000, 0)

export const seasonPages: DocPage[] = [
  {
    slug: 'season',
    title: 'Season rules',
    lead: 'A season is a contest on practice money, with rewards in $KASTR for steady trading. The start date of the first one follows.',
    body: `
The final version of these rules is published here before a season opens.

## Taking part

1. **Join** the season with your account.
2. **Keep at least ${usd(entry.minDepositUsd, 0)} deposited** in your own wallet. It is an entry ticket, not a stake: it stays yours, and losses on practice money never touch it. What counts is what you put in less what you take out.
3. **Start with ${usd(startBalanceUsd, 0)}** of practice money, the same for everyone. There are no refills.
4. **Trade at least ${volume}** in total size, opening and closing both counted, over at least ${entry.minEligibleTrades} trades that count.

${volume} sounds like a lot. At 10x, a ${usd(5000, 0)} margin is a ${usd(50_000, 0)} position, so opening and closing it adds ${usd(100_000, 0)}. A hundred of those is enough. Fees take about ${usd(entry.minVolumeUsd * BIG_CAPS.BTC.takerFee, 0)} of your practice money along the way.

## When you are out

| Line | What happens |
| ${pct(risk.maxDailyLoss, 0)} down in one UTC day | Counted from your equity at the start of that day. |
| ${pct(risk.maxDrawdown, 0)} below your highest equity | Counted from your best moment in the season. |

Open positions count, not only closed ones. Cross either line and your season ends at once: positions are closed and new orders are refused.

You are also out, after a review, for:

- more than one account per person
- trading against yourself, or between linked accounts
- teaming up to move the ranking
- using a bug or a wrong price
- scripts that dodge the limits

Every exclusion is published with its reason.

## How the ranking works

| Part | Weight | What it looks at |
| Consistency | ${pct(w.consistency, 0)} | The share of days you were active, and trades that count, up to ${DAILY_TRADE_CAP} a day. |
| Return against risk | ${pct(w.riskAdjusted, 0)} | Your return divided by your deepest fall. |
| Discipline | ${pct(w.discipline, 0)} | The share of trades with a stop, less oversized trades and revenge trades. |

In each part you are ranked against everyone else who qualified, and only the rank counts. An enormous return earns no more than first place in that one part, so a lucky trade at 2000x does not win a season.

It also means that you can be ranked in a season you lost money in, as long as you stayed inside the lines.

## Rewards

${pool} of the $KASTR supply is set aside for all seasons together. How it is split, how many seasons there are, and how rewards unlock over time is not decided.

## Try it now

Your practice account already follows these rules. The [Season page](/app/season) shows how close you are to each line. Practice runs earn nothing.

We tested the rules on 64 made-up traders and 17 days of real prices. Careful traders got all of the rewards. Bots that flip in seconds, wash traders, lottery-ticket traders and idle accounts got none.
`,
  },
  {
    slug: 'referral',
    title: 'Inviting friends',
    lead: 'The plan for invites. They start together with the first season.',
    body: `
## How it is meant to work

- You get a six character code. Letters and digits that look alike are left out, so it can be read aloud.
- Your friend uses it when they sign up, before their first trade. It cannot be changed later.
- When your friend qualifies, you earn **${pct(r.rate, 0)} of their points**, and they get **${pct(r.refereeBoost, 0)} extra** on their own.

## When a friend counts

They have to meet the [season rules](/docs/season) themselves, stay inside the loss lines, and be active on at least ${r.minActiveDays} days.

## The limits

- Invite points can add at most ${pct(r.capOfOwn, 0)} of your own points. Someone who only invites and never trades earns nothing.
- One level only. You earn nothing from the friends of your friends.
- You cannot invite yourself, a linked account, or somebody who invited you.
- Nobody loses points because they were invited.
`,
  },
  {
    slug: 'token',
    title: '$KASTR and Robinhood Chain',
    lead: 'What is planned for the token, and what is still open.',
    body: `
$KASTR has not launched. Its contract address will be on this page first. There is no presale.

## What is planned

| Item | Plan |
| Network | Robinhood Chain, a Layer 2 built with Arbitrum technology |
| Chain ID | 4663 |
| Gas token | ETH |
| Settles to | Ethereum |
| Season rewards | ${pool} of supply |
| KASTR market in the app | Opens when a pool exists. Until then the KASTR tab says "No pool yet". |

Kastrel is an independent project. Robinhood does not run it, back it or endorse it; we build on their public network, as anyone can.

## What is still open

The final name and ticker, the total supply, how it launches, the date, and how rewards unlock. They will be listed here when they are, and not before.

## Trading KASTR on paper

Once there is a pool, KASTR gets a practice market like the others, with a few differences, because a new pool is easy to push around:

- The mark price is an average over 5 minutes, so one big swap cannot liquidate everybody.
- If the pool price jumps too far from that average, the market pauses until it settles.
- The order book is worked out from the liquidity in the pool.
- Funding comes from how many people are long and short on paper.
`,
  },
]
