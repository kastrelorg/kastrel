# market

Market data and what the agent reads from it. No state; the Hyperliquid client takes `fetch` as an argument so tests never touch the network.

| File | Holds |
|---|---|
| `src/structure.ts` | Swings confirmed only after the pivot bars, BOS and CHoCH, support and resistance clustered by ATR, RBS/SBR flips, fair value gaps and when they fill. Every item has a time-based id the agent cites when it draws |
| `src/indicators.ts` | ATR, SMA, EMA, RSI (Wilder), MACD, Bollinger bands, ADX with +DI and -DI (Wilder), daily VWAP, relative volume. Each value uses only its own candle and earlier ones |
| `src/sessions.ts` | New York clock and killzones (Asia, London, New York AM, lunch, New York PM), daylight saving handled |
| `src/liquidity.ts` | Liquidity sweeps (a swing taken and reclaimed within 3 candles) and the position in the recent range (premium or discount) |
| `src/filters.ts` | The nine entry filters, defined once and shared by the backtest that measured them and the agent that reports them |
| `src/calendar.ts` | Economic calendar: the weekly feed parsed to UTC with unreadable rows reported, release kinds (CPI, PPI, PMI, jobs, rates...), relevance for crypto, surprise against forecast, the event guard window, and chart markers per candle including upcoming releases |
| `src/fred.ts` | Actual values for the main US releases from FRED, as known on the release day, read only once FRED has published that day |
| `src/hyperliquid.ts` | Info API client: candles (paged), funding history, book, asset contexts. Errors are thrown, never returned as empty data |
| `src/pool.ts` | Uniswap v4 price from `sqrtPriceX96` or a tick, a time-weighted average, and the breaker that halts a market when spot runs away from it |

Structure is causal: nothing computed on a prefix of candles changes when later candles arrive, which a test checks. That is what keeps the backtest honest.

Tests: `pnpm test`.
