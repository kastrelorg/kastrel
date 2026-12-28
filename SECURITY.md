# Security

## Reporting a problem

Please do not open a public issue. Use **Report a vulnerability** under this repository's **Security** tab: it opens a private thread with the maintainers.

Tell us what you found, how to repeat it, and what somebody could do with it. We answer as soon as we can, fix first, publish after, and name you if you want.

## What matters most

| Part | Where |
|---|---|
| The wallet contracts and their factory | `packages/chain/contracts` |
| Anything that makes the app show a wrong deposit address, amount or swap | `apps/web/src/lib/wallet.ts`, `packages/chain/src` |
| A way past the agent's limits, or around the owner's signature | `packages/agent/src/policy.ts`, `apps/web/src/lib/agent-tools.ts` |
| The chat's budget and sessions | `apps/web/src/app/api/agent` |
| A picture or a post that makes the agent do something | `apps/web/src/lib/agent.ts`, `apps/web/src/lib/server/idea.ts` |

Try it on your own accounts, with your own funds, or in a local copy. Please leave other people's data alone, and do not flood the live site.

## Where things stand

- Only the owner's key can take funds out of a wallet. Kastrel holds no key to it, and the agent has no tool that withdraws or sends.
- The contracts had an [internal review](docs/AUDIT.md). There has been no outside audit yet.
- Secrets live in the hosting provider's settings, never in this repository. `.env.example` lists the names.

We never ask for a seed phrase, a private key or a password. Anyone who does is not us.
