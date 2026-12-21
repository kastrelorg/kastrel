# agent

The Claude side of Kastrel: tool definitions, input validation, the policy that decides what the agent may do, the system prompt, and the tool loop.

| File | Holds |
|---|---|
| `src/tools.ts` | Every tool, where it runs (server, browser, gated) and from which autonomy level. No tool can move funds out: `wallet_swap` trades inside the user's wallet contract, which keeps the proceeds. |
| `src/validate.ts` | Checks each tool input against its schema before anything runs |
| `src/policy.ts` | `authorize()`: allow, ask the user, or deny, from the user's limits and account state |
| `src/prompt.ts` | Frozen system prompt (cached) and the per-turn state message |
| `src/loop.ts` | Streaming manual loop. Browser calls and approvals pause the turn; `resume()` picks it up |
| `src/server-tools.ts` | Runs the read tools against injected sources: compact candles, book with mid and spread, structure with cited ids and backtested base rates, indicators and the filter checklist on the last closed candle with what each filter did in the backtest, the caller's own account and wallet |

Design: [docs/SYSTEM.md](../../docs/SYSTEM.md#3-the-agent). Tests: `pnpm test` (the loop test drives the real SDK types with a fake client, no API key needed).
