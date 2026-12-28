# Roadmap

What works today, what comes next, and what is still undecided. There are no dates for things that are not done. What changed and when is in the [changelog](../CHANGELOG.md), how it works in [SYSTEM.md](SYSTEM.md).

## Works today

| Part | State |
|---|---|
| Chart | Live Hyperliquid candles, sixteen indicators, fib tool, notes pinned to candles, economic calendar |
| Agent | Runs on Claude. Reads the chart, draws, writes notes, checks analyses by others, builds orders. Every order waits for your yes |
| Practice account | $100,000 of paper USD, up to 2000x, order book, funding, liquidation, partial closes, trailing stops. Kept in your browser |
| Public history and statistics | Positions of public Hyperliquid accounts, market volume, which side the large accounts are on |
| Wallet | A contract per user on Robinhood Chain, live since 2026-12-25. Swaps between ETH and USDG, signed by the owner |

## Next

1. **Sign-in and a database.** Sign in with a wallet, and keep the practice account on the server instead of in one browser. The schema is written; the Postgres store is not.
2. **The season.** Scoring, entry rules, referrals and sybil checks exist as tested code. It opens after sign-in, and after the open points S8 to S10 in the [security review](AUDIT.md).
3. **$KASTR.** The token and its paper perpetual on Robinhood Chain, then the claim contract for the season.
4. **Live perpetuals.** Lighter on Robinhood Chain is the first candidate, because a key there can be limited to trading, to named markets and to an end date. Not before an outside audit and a legal review.

Paper comes first on purpose. It lets the agent prove itself on leverage before it touches anyone's money.

## Not decided yet

- The token's supply, its launch path and the final ticker.
- How long a season runs, how many there are, and how the 2% of supply is split between them. The code starts from 1% each for two.
- How season rewards vest.
- Who holds the guardian role, the one that can stop agents and never touch funds. It should be a multisig.

Something missing? Open an [issue](https://github.com/kastrelorg/kastrel/issues).
