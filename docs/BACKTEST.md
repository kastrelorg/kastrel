# Backtest

Generated 2026-12-18 16:53 UTC by `pnpm backtest`. Regenerate it rather than editing it.

Real Hyperliquid candles and funding, replayed through the same paper engine, guards and campaign code the app runs. Signals come from the bar that just closed and fill at the next open; inside a bar the price is assumed to hit the stop side first. Fees are the paper taker fee (0.05% a side); funding is Hyperliquid's hourly rate where history exists.

## Data

| Coin | Interval | From | To | Candles |
|---|---|---|---|---|
| BTC | 15m | 2026-10-27 | 2026-12-18 | 5000 |
| BTC | 1h | 2026-05-24 | 2026-12-18 | 5000 |
| BTC | 4h | 2024-09-06 | 2026-12-18 | 5000 |
| ETH | 15m | 2026-10-27 | 2026-12-18 | 5000 |
| ETH | 1h | 2026-05-24 | 2026-12-18 | 5000 |
| ETH | 4h | 2024-09-06 | 2026-12-18 | 5000 |
| SOL | 15m | 2026-10-27 | 2026-12-18 | 5000 |
| SOL | 1h | 2026-05-24 | 2026-12-18 | 5000 |
| SOL | 4h | 2024-09-06 | 2026-12-18 | 5000 |
| HYPE | 15m | 2026-10-27 | 2026-12-18 | 5000 |
| HYPE | 1h | 2026-05-24 | 2026-12-18 | 5000 |
| HYPE | 4h | 2024-12-05 | 2026-12-18 | 4459 |
| BTC | 5m | 2026-12-01 | 2026-12-18 | 5000 |
| ETH | 5m | 2026-12-01 | 2026-12-18 | 5000 |
| SOL | 5m | 2026-12-01 | 2026-12-18 | 5000 |
| HYPE | 5m | 2026-12-01 | 2026-12-18 | 5000 |

## Setups

Sized to risk 1% of equity per trade at 10x, target 2R. "random" is a coin flip with the same stop and target shape at the same pace; a setup is only interesting if it beats it. Out-of-sample is the last 40% of each series. R is net of fees and funding, so a 2R target needs a bit more than a one-in-three hit rate to break even. Verdict reads the 95% interval of the average R: edge when it sits above zero, loses when it sits below zero, no edge shown when it straddles zero.

| Setup | Interval | Trades | Win rate (95% CI) | Avg R (95% CI) | Out-of-sample avg R | Profit factor | Avg return per coin | Avg max drawdown | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| choch_retest | 15m | 440 | 31.8% (27.6% to 36.3%) | -0.27 (-0.40 to -0.14) | -0.14 (183) | 0.66 | -26.0% | 29.9% | loses |
| flip_retest | 15m | 1176 | 33.4% (30.8% to 36.2%) | -0.22 (-0.30 to -0.14) | -0.16 (577) | 0.71 | -47.5% | 50.9% | loses |
| fvg_retrace | 15m | 517 | 35.8% (31.8% to 40.0%) | -0.12 (-0.24 to 0.01) | 0.00 (236) | 0.83 | -14.7% | 23.7% | no edge shown |
| random | 15m | 2949 | 33.7% (32.1% to 35.5%) | -0.21 (-0.26 to -0.16) | -0.19 (1256) | 0.74 | -26.5% | 31.7% | baseline |
| choch_retest | 1h | 449 | 35.2% (30.9% to 39.7%) | -0.07 (-0.21 to 0.06) | 0.00 (205) | 0.88 | -8.7% | 21.3% | no edge shown |
| flip_retest | 1h | 1154 | 34.6% (31.9% to 37.4%) | -0.09 (-0.17 to -0.01) | -0.03 (503) | 0.87 | -22.9% | 36.7% | loses |
| fvg_retrace | 1h | 496 | 31.9% (27.9% to 36.1%) | -0.16 (-0.29 to -0.04) | -0.12 (205) | 0.78 | -19.0% | 26.9% | loses |
| random | 1h | 2916 | 33.7% (32.0% to 35.4%) | -0.13 (-0.18 to -0.08) | -0.04 (1221) | 0.83 | -16.7% | 26.2% | baseline |
| choch_retest | 4h | 478 | 32.4% (28.4% to 36.7%) | -0.08 (-0.21 to 0.04) | -0.06 (201) | 0.89 | -9.0% | 21.6% | no edge shown |
| flip_retest | 4h | 1190 | 32.6% (30.0% to 35.3%) | -0.07 (-0.15 to 0.01) | -0.07 (474) | 0.90 | -19.6% | 32.8% | no edge shown |
| fvg_retrace | 4h | 489 | 35.8% (31.7% to 40.1%) | 0.03 (-0.10 to 0.16) | -0.09 (216) | 1.03 | 2.9% | 15.3% | no edge shown |
| random | 4h | 3013 | 34.6% (32.9% to 36.3%) | -0.02 (-0.07 to 0.03) | -0.00 (1289) | 0.97 | -2.6% | 20.7% | baseline |

## Indicator filters

Nine common filters, fixed before the test with textbook settings and the same code the agent runs (`packages/market/src/filters.ts`). Every setup trade above is tagged with each filter's verdict on the bar that gave the signal. A filter is useful only if the trades it keeps do better than the trades it removes. In-sample (first 60% of each series) the difference must clear a 95% interval widened for the 36 tests run at once (z = 3.20 instead of 1.96), because among that many tests some look good by luck. Out-of-sample (last 40%) the kept trades must still beat the removed ones. Coin-flip entries go through the same filters as a control: a filter that lifts them as much as the setups is a market filter, not a confirmation of the setup.

| Filter | Rule |
|---|---|
| trend_ema200 | Close on the trade side of the 200 EMA, and the 200 EMA sloping that way over the last 10 bars. |
| adx_trending | ADX(14) at 20 or above: the market is trending, whichever way. |
| rsi_room | RSI(14) not stretched toward the trade: below 70 for a long, above 30 for a short. |
| vwap_side | Close on the trade side of the day's VWAP (anchored at 00:00 UTC). |
| macd_agrees | MACD(12, 26, 9) histogram on the trade side of zero. |
| sweep_first | Liquidity taken against the trade and reclaimed in the last 20 bars: a swing low swept before a long, a swing high before a short. |
| killzone | Entry inside the London (02:00 to 05:00), New York AM (07:00 to 10:00) or New York PM (13:30 to 16:00) window, New York time. |
| discount_premium | Long from the lower half of the range of the last 50 bars (discount), short from the upper half (premium). |
| rel_volume | Signal bar volume at or above the average of the 20 bars before it. |

All three setups pooled, every coin and interval. R is net of fees and funding.

| Filter | Kept / removed (in-sample) | Avg R kept / removed (in-sample) | Difference (corrected 95% interval) | Avg R kept / removed (out-of-sample) | Same filter on coin flips (in-sample difference) | Holds |
|---|---|---|---|---|---|---|
| trend_ema200 | 1967 / 1622 | -0.145 / -0.168 | +0.023 (-0.129 to +0.176) | -0.047 / -0.114 | +0.040 | no |
| adx_trending | 2347 / 1242 | -0.147 / -0.171 | +0.024 (-0.135 to +0.184) | -0.075 / -0.083 | -0.034 | no |
| rsi_room | 3335 / 254 | -0.169 / +0.027 | -0.196 (-0.497 to +0.105) | -0.085 / +0.036 | -0.057 | no |
| vwap_side | 2495 / 1094 | -0.144 / -0.181 | +0.036 (-0.128 to +0.200) | -0.090 / -0.051 | -0.034 | no |
| macd_agrees | 2856 / 733 | -0.140 / -0.213 | +0.073 (-0.112 to +0.258) | -0.085 / -0.050 | +0.032 | no |
| sweep_first | 1997 / 1592 | -0.161 / -0.149 | -0.012 (-0.164 to +0.141) | -0.083 / -0.071 | -0.035 | no |
| killzone | 1283 / 2306 | -0.114 / -0.178 | +0.064 (-0.095 to +0.223) | -0.075 / -0.079 | +0.009 | no |
| discount_premium | 975 / 2614 | -0.203 / -0.138 | -0.065 (-0.234 to +0.103) | -0.092 / -0.072 | +0.028 | no |
| rel_volume | 1905 / 1684 | -0.146 / -0.166 | +0.019 (-0.132 to +0.171) | -0.097 / -0.056 | -0.003 | no |

What this says:

- No filter held, for any single setup or for all of them pooled. None of these indicators measurably improved the setups on this data, so they must not raise the agent's stated confidence.
- Pointing the right way in and out of sample, without clearing the corrected test: trend_ema200 (coin flips improve about as much, so this is the market, not the setup), adx_trending, killzone.
- Removing better trades than it keeps, in and out of sample: rsi_room, sweep_first, discount_premium. The textbook reading of these did not fit this data.
- No filtered set of trades has an out-of-sample average R above zero at 95%. Filtering does not turn these setups into an edge after fees.

## Leverage

The same 1h signals across all four coins, with 10% of equity as margin at each leverage. With structural stops, any trade whose stop sits beyond the liquidation price is refused by the engine. Without stops, the position rides to the target or to liquidation.

| Leverage | Stops | Signals | Taken | Refused (stop past liquidation) | Liquidations | Win rate | Avg return | Worst drawdown | Accounts below 10% of start |
|---|---|---|---|---|---|---|---|---|---|
| 2x | none | 164 | 164 | 0 | 13 | 85.4% | -6.6% | 21.1% | 0 of 12 |
| 2x | structural | 2048 | 2048 | 0 | 0 | 34.1% | -2.4% | 11.9% | 0 of 12 |
| 5x | none | 323 | 323 | 0 | 40 | 84.5% | -2.8% | 31.7% | 0 of 12 |
| 5x | structural | 2048 | 2048 | 0 | 0 | 34.1% | -6.0% | 27.5% | 0 of 12 |
| 10x | none | 568 | 568 | 0 | 124 | 76.4% | -9.7% | 68.2% | 0 of 12 |
| 10x | structural | 2101 | 2099 | 2 | 0 | 34.1% | -14.7% | 50.0% | 0 of 12 |
| 20x | none | 1030 | 1030 | 0 | 369 | 64.1% | -31.9% | 88.6% | 0 of 12 |
| 20x | structural | 2129 | 2108 | 21 | 0 | 34.1% | -29.8% | 73.4% | 0 of 12 |
| 50x | none | 2031 | 1910 | 0 | 1096 | 42.6% | -86.9% | 100.0% | 11 of 12 |
| 50x | structural | 2740 | 2050 | 690 | 3 | 34.9% | -42.6% | 94.1% | 0 of 12 |
| 100x | none | 3359 | 1753 | 0 | 1373 | 21.7% | -99.8% | 100.0% | 12 of 12 |
| 100x | structural | 3555 | 544 | 3011 | 5 | 34.0% | -20.2% | 82.2% | 0 of 12 |
| 500x | none | 3543 | 3301 | 0 | 3107 | 5.9% | -53.5% | 100.0% | 4 of 12 |
| 500x | structural | 3705 | 1 | 3704 | 0 | 0.0% | -0.0% | 0.2% | 0 of 12 |
| 2000x | none | 3658 | 3658 | 0 | 3579 | 2.2% | -3.2% | 8.1% | 0 of 12 |
| 2000x | structural | 3706 | 0 | 3706 | 0 | 0.0% | 0.0% | 0.0% | 0 of 12 |

## Season simulation

17 days of 5m candles on four markets. A crowd of synthetic traders, each type one way people farm reward programs, plays through the real venue and guards; the season is then scored with the real campaign code. Every account starts with $100,000 of paper balance. Entry rules: joined, $100 deposited, $10M of eligible volume, 5 eligible trades. Out of the season: a 30% drawdown from peak, a 10% loss inside one day, or a conduct finding such as wash trading. "Without protections" scores the same crowd with no entry rules, no loss lines, no minimum hold and no sybil filter.

| Trader type | Accounts | Qualified | Flagged as paired | Avg return | Avg max drawdown | Avg worst day | Avg eligible volume | Avg eligible trades | Pool share | Pool share without protections | Most common reason left out |
|---|---|---|---|---|---|---|---|---|---|---|---|
| careful | 16 | 16 | 0 | -11.3% | 14.4% | 3.3% | $20M | 53.9 | 100.0% | 27.4% | - |
| degen | 16 | 0 | 0 | -0.4% | 0.5% | 0.1% | $1.6M | 79.0 | 0.0% | 29.4% | volume_below_min (16) |
| churner | 8 | 0 | 0 | -100.0% | 100.0% | 55.5% | $0 | 0.0 | 0.0% | 3.8% | volume_below_min (8) |
| wash | 8 | 0 | 8 | -0.1% | 0.1% | 0.0% | $660,000 | 66.0 | 0.0% | 13.7% | volume_below_min (8) |
| lazy | 8 | 0 | 0 | -0.9% | 2.2% | 1.1% | $1.1M | 2.6 | 0.0% | 11.2% | volume_below_min (8) |
| underfunded | 4 | 0 | 0 | -11.8% | 14.7% | 3.9% | $21M | 53.5 | 0.0% | 7.0% | deposit_below_min (4) |
| not_joined | 4 | 0 | 0 | -13.2% | 16.8% | 4.3% | $25M | 63.3 | 0.0% | 7.5% | not_joined (4) |

Paired trades detected: 264. Guard refusals: insufficient_balance 84, cooldown 20810, rate_limited 2183, daily_action_cap 7039, below_min_notional 9672.

### Choosing the loss lines

The same season played under different disqualification lines. Prop-firm challenges commonly use 10% overall and 5% in a day; on this data that removes most careful traders, because even disciplined setup trading drifts down after fees here.

| Overall drawdown line | Daily loss line | Careful traders still ranked | Accounts out for drawdown or daily loss |
|---|---|---|---|
| 10% | 5% | 3 of 16 | 38 |
| 20% | 10% | 14 of 16 | 21 |
| 30% | 10% | 16 of 16 | 16 |
| 50% | 20% | 16 of 16 | 16 |

## Base rates for the agent

Written to `docs/backtest/base-rates.json`. When the agent cites a setup, these numbers are what its stated confidence should be anchored to, not a feeling.

| Setup | Interval | Cases | Hit 2R before stop | 95% interval | Avg R | With a filter that held |
|---|---|---|---|---|---|---|
| choch_retest | 15m | 440 | 31.8% | 27.6% to 36.3% | -0.27 | - |
| flip_retest | 15m | 1176 | 33.4% | 30.8% to 36.2% | -0.22 | - |
| fvg_retrace | 15m | 517 | 35.8% | 31.8% to 40.0% | -0.12 | - |
| choch_retest | 1h | 449 | 35.2% | 30.9% to 39.7% | -0.07 | - |
| flip_retest | 1h | 1154 | 34.6% | 31.9% to 37.4% | -0.09 | - |
| fvg_retrace | 1h | 496 | 31.9% | 27.9% to 36.1% | -0.16 | - |
| choch_retest | 4h | 478 | 32.4% | 28.4% to 36.7% | -0.08 | - |
| flip_retest | 4h | 1190 | 32.6% | 30.0% to 35.3% | -0.07 | - |
| fvg_retrace | 4h | 489 | 35.8% | 31.7% to 40.1% | 0.03 | - |

## Limits of this test

- Hyperliquid serves only the latest 5000 candles per interval, so 15m covers about 52 days, 1h about 208, 4h about 833. Short windows mean wide intervals.
- Funding history is fetched from the start of the 1h data; older 4h bars carry no funding.
- Fills assume no slippage beyond the paper taker fee. Real fills on big caps at these sizes would be close; on KASTR they will not, which is why KASTR fills walk the pool book.
- The rules are fixed, not tuned to this data. Tuning them here would turn the out-of-sample column into in-sample.
- KASTR has no history yet, so nothing here says how the setups behave on a new, thin token.
