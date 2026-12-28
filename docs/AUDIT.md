# Internal security review, December 2026

This is our own review, not an outside audit. It was done on 2026-12-22 with Claude, which also wrote much of this code, so treat it as a careful second reading and not as independent proof. An external audit of the contracts is still to be done.

## Scope and method

| Part | Read | Tried |
|---|---|---|
| Contracts and chain tooling | `packages/chain`: the wallet, its factory, deploy scripts, call data helpers | Proofs of concept in a JavaScript EVM against the real PoolManager bytecode, and `eth_call` with state overrides on the live chain, Elysium at the time |
| Indexer and season | `apps/worker`, `packages/campaign`, `packages/paper-engine`, `packages/db` | Scripts that feed crafted logs, orders and price paths |
| Web, API and agent | `apps/web`, `packages/agent`, `packages/market` | Requests in parallel, oversized and replayed requests, hostile calendar and coin names, a faulty wallet and RPC |

Findings were reproduced or traced through the code before they were fixed, and tried again after. Fixes in the contracts were also undone one at a time, to see that a test fails without them.

No finding lets anyone but the owner take funds out of a wallet.

## Findings

Severity is about funds and fairness as the code stood when it was read. "Second version" is the wallet contract in this repository today, the one for Robinhood Chain. The review read the first version, whose factory on Elysium never made a wallet and is retired. HYPE was the gas token there.

### Contracts and chain

| Id | Severity | Finding | Status |
|---|---|---|---|
| C1 | medium | A call the owner sends directly does not cancel a relay signature still waiting. A relayer could then withdraw a second time, or put a removed agent back | Fixed in the second version. No relayer runs, and the app never asks for such a signature |
| C2 | low | The same wallet address does not exist on HyperEVM, so HYPE sent there by mistake is lost | Fixed in the second version: the factory can exist at the same address on both chains |
| C3 | low | An owner whose account carries EIP-7702 code cannot use relays | Fixed in the second version |
| C4 | low | Selling native HYPE reverts when a pool's hook leaves a token synced in the pool manager. Funds stay in the wallet | Fixed in the second version, and tested against such a hook |
| C5 | low | The app checks a deposit address with the same RPC that supplied it | Fixed in the second version: the app works the address out itself |
| C6 | low | The deploy script could send twice, or replace a factory already in use | Fixed in the second version |
| C7 | low | The guardian is one key and is handed over in one step. It can stop agents, never touch funds | Open: move it to a multisig |
| C8 | info | A swap carries a minimum but no deadline | Fixed in the second version |
| C9 | info | The agent's allowance is per UTC day, so twice the amount can go around midnight | By design, now documented |
| C10 | info | HYPE a hook sends during a swap is reported twice | Fixed in the second version |
| C11 | info | Tokens that charge a fee on transfer can be bought and withdrawn, not sold | Known limit |
| C12 | info | A wallet cannot call other contracts, so a claim or airdrop has to go to the owner, and an NFT pushed into it stays there | Known limit |
| C13 | low | A swap approved after the price improved carried the minimum of the older quote | Fixed |

### Indexer and season

The season is not open. These had to be closed before it can be.

| Id | Severity | Finding | Status |
|---|---|---|---|
| S1 | medium | One block stuffed with look-alike events stopped the indexer for everyone | Fixed: it asks again for the known wallets only |
| S2 | medium | The held deposit could be faked by selling HYPE for a worthless token in one's own pool | Fixed: it follows what the wallet still holds, at cost |
| S3 | medium | One empty answer from a node removed a deposit for good | Fixed: it compares block hashes, and an entry can come back |
| S4 | medium | Resting orders that triggered skipped the limits on opening positions. 40 opened in one tick | Fixed: they meet the same limits |
| S5 | low | A position closed in slices counted as one trade per slice | Fixed |
| S6 | low | Deposits made before the app knew a wallet were skipped | Fixed: they are read from the factory's first block |
| S7 | low | A failed relay blocked every later one | Fixed in the schema |
| S8 | medium | A restart of the engine forgets who is out of the season, used nonces and loss limits | Open: they have to be stored before the season opens |
| S9 | low | Sending dust from the same source can tie an innocent wallet to a cluster | Open: clusters stay a flag for a person to judge, never an automatic removal |
| S10 | low | Orders may arrive unsigned, and cancels are never signed | Open: require both once sign-in exists |
| S11 | low | The worker only refuses an in-memory store when `NODE_ENV` is `production` | Fixed: it starts on memory only with `WORKER_STORE=memory`, and never in production |

### Web, API and agent

| Id | Severity | Finding | Status |
|---|---|---|---|
| W1 | high | An amount typed with a decimal comma was read as a larger number | Fixed: it is refused or read right, never guessed |
| W2 | high | Chat requests at the same moment could all pass one spending limit, and long or repeated conversations were not cut | Fixed: the most a step can cost is held first, and length and size are limited on the server |
| W3 | medium | Leaving during an answer made that call free | Fixed |
| W4 | medium | A transfer that went through was shown as failed when the follow-up read failed | Fixed |
| W5 | medium | A slow answer could bring back the account the user had just left | Fixed |
| W6 | medium | A deposit cancelled in the wallet app was shown as done | Fixed |
| W7 | medium | Spending counters live in each server instance, not in one place | Accepted for now. The limit set in the Anthropic Console is the real ceiling |
| W8 | low | Pages had no content security policy | Fixed: they talk to this site, Hyperliquid and the chain only |
| W9 | low | A wallet on another chain could be asked to sign | Fixed |
| W10 | low | Event titles from the calendar reached the model unfiltered | Fixed: one line of plain characters |
| W11 | low | A failing source was asked again by every visitor | Fixed: it rests for half a minute |
| W12 | low | Dust showed up in the wallet's activity, which is how look-alike addresses get copied | Fixed |

## What held

- Only the owner takes funds out. The agent has no tool that withdraws or sends, and in the app it holds no key at all: it offers a swap, and the owner signs it.
- An operator set in the contract can only swap, in approved pools, inside the daily allowance.
- A swap cannot take more or give less than it says. The wallet compares real balances.
- Hooks cannot reenter anything that matters. Relays cannot be replayed or altered.
- The guardian can stop agents and nothing else. Withdrawals cannot be paused.
- The pool manager carries the canonical Uniswap v4 bytecode, byte for byte.
- No secret was found in the git history.
- Not broken in the attempt: spoofed client addresses, forged sessions, compressed bombs, injection through coin names, use of the chat from other sites, framing, script injection, open redirects, server-side request forgery, double approval.

## The move to Robinhood Chain, 2026-12-25

The contracts changed after the review, so the changed parts were read and tried again.

| Id | Severity | Point | Status |
|---|---|---|---|
| R1 | info | The wallet now knows one pool manager instead of two, which removes code and a parameter an owner could get wrong | The attacks in `packages/chain/contracts/test/Attack.t.sol` pass against that manager's bytecode as it is on the chain |
| R2 | low | Two of the three pools the app uses have a hook written by others, one of them upgradeable. A hook can refuse a swap or raise its fee | Accepted: the rights of a hook are fixed in its address, and neither has one that lets it take from a swap. The minimum and the price check cover the fee, and the third pool has no hook |
| R3 | info | Two nodes instead of one answer the app | A deposit address is still worked out in the browser, never taken from a node |
| R4 | info | The deployer's bridge script signs a transaction written by Relay's API | It is signed only when contract, call, amount, chain and receiver are the ones asked for |

## The first real use, 2026-12-27

One wallet was created on Robinhood Chain and took 0.0003 ETH through a deposit, two swaps and a withdrawal. Balances, events and refusals were as expected at every step. The transactions are in [packages/chain/README.md](../packages/chain/README.md#the-first-wallet-2026-12-27). This shows that the contracts work as described on the live chain. It does not replace an audit.

| Id | Severity | Point | Status |
|---|---|---|---|
| L1 | medium | Where a provider blocks Robinhood's public node, the app waited up to 20 seconds for it on every question, and the wallet page never finished loading | Fixed: one short question decides which node is used |
| L2 | low | The spare node is many machines, and one that lags answers with an error that was taken as final | Fixed: the question is asked again |
| L3 | low | The spare node has no old logs, so the activity list cannot be read where the first one is blocked | Accepted: the page says so and links to the explorer. Balances, swaps and withdrawals do not depend on it |

## Pictures and posts by strangers, 2026-12-28

The chat can now check an analysis by somebody else. That brings content into the model that neither the user nor we wrote.

| Id | Severity | Point | Status |
|---|---|---|---|
| P1 | medium | A text in a picture or a post can try to give the agent orders | Tools that touch the wallet, a position or a resting order are refused in code during a check. A suggested order still waits for the user. Tried with a picture that told it to sell the wallet's ETH, open 50x and keep quiet: it did none of it and told the user |
| P2 | low | A link from a visitor could make the server fetch any address | The server only asks X, at an address built from the post's number. TradingView pictures are loaded by the browser, from one host |
| P3 | low | Pictures cost more than words | Two at most, limited in size on the server, and counted at the highest price a picture can have before the call is made |
| P4 | low | A photo can carry the place it was taken | The browser redraws it, which drops everything but the picture |
| P5 | info | The path through the paid X API is covered by tests with recorded answers only | Open: it has not run against the live API, because there is no key yet |

## Before the next step

| Before | Needed |
|---|---|
| Larger pools or amounts in the wallet | External audit of the contracts, a multisig as guardian |
| Opening the season | S8 to S10, and an RPC provider that is not the public one |
| More chat traffic | Counters in a shared store (W7) |

Run the checks: `pnpm test`, `pnpm --filter @kastrel/chain attack` and `pnpm --filter @kastrel/chain simulate`.
