# campaign

Season rewards and the social layer around them. Pure functions, no I/O.

| File | Holds |
|---|---|
| `src/points.ts` | Entry rules (joined, $100 deposited, minimum volume, 5 trades) with `missing()` saying which one fails, score components, percentile ranking, exact allocation of the pool in token base units |
| `src/referral.ts` | Codes, X vanity handles, binding rules, qualification (season entry plus 3 active days), referral bonus with cap |
| `src/sybil.ts` | Joining linked accounts into clusters, detecting paired accounts that trade against each other |
| `src/kol.ts` | What followers may see of a trader's positions, and sizing a mirrored trade |

Design: [docs/SYSTEM.md](../../docs/SYSTEM.md#7-campaign). Tests: `pnpm test`.
