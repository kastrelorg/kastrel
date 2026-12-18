# campaign

Season rewards and the social layer around them. Pure functions, no I/O.

| File | Holds |
|---|---|
| `src/rules.ts` | The season's rules in one place: $100,000 equal start; entry (joined, $100 deposited, $10M volume, 5 trades) with `missing()` saying what is left; loss lines (30% from peak, 10% in a day) checked live by `watchRisk` and again at scoring by `breaches()`; conduct reasons; pools as basis points of supply (1% and 1% placeholder, 2% cap) |
| `src/points.ts` | Score components, percentile ranking over ranked accounts only, exact allocation of the pool in token base units |
| `src/referral.ts` | Codes, X vanity handles, binding rules, qualification (ranked in the season plus 3 active days), referral bonus with cap |
| `src/sybil.ts` | Joining linked accounts into clusters, detecting paired accounts that trade against each other |
| `src/kol.ts` | What followers may see of a trader's positions, and sizing a mirrored trade |

Design: [docs/SYSTEM.md](../../docs/SYSTEM.md#7-campaign). Tests: `pnpm test`.
