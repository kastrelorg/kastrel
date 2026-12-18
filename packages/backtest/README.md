# backtest

Replays real Hyperliquid candles and funding through the same structure detection, paper engine, guards and campaign code the app runs, then writes [docs/BACKTEST.md](../../docs/BACKTEST.md) and the base rates the agent anchors its confidence to.

```
pnpm backtest
```

The first run fetches about 80,000 candles from the public info API, paced under its rate limit (a few minutes), and caches them in `data/` (ignored by git). Later runs take seconds.

| File | Holds |
|---|---|
| `src/strategies.ts` | The setups as mechanical rules (CHoCH retest, RBS/SBR flip retest, FVG retrace) and a seeded random baseline |
| `src/path.ts` | The price path inside a bar, stop side first, with every trigger crossing inserted |
| `src/sim.ts` | One account through the real engine: signal at close, fill at the next open, funding hourly, risk or margin sizing |
| `src/metrics.ts` | Wilson intervals, the interval of average R, drawdown, Sharpe |
| `src/filters.ts` | Whether each indicator filter improves the setups: kept against removed trades, a multiple-test-corrected in-sample interval, an out-of-sample check, coin flips as the control |
| `src/season.ts` | A crowd of synthetic traders (careful, degen, churners, wash pairs, lazy, underfunded, not joined) through the real venue, scored by the real campaign code |
| `src/report.ts` | The markdown report; verdicts are computed, not written by hand |
| `src/cli.ts` | Fetches, runs everything, writes the report and JSON |

Rules are fixed in code and never tuned on this data, so the out-of-sample column stays out of sample.
