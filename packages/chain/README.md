# chain

Robinhood Chain (chain 4663, gas ETH) and the contracts that hold users' real funds. Later also the KASTR token and the season claim.

## The wallet

Each account gets one `KastrelWallet`, deployed by `KastrelWalletFactory` at an address known in advance (CREATE2, salted by the owner). The user deposits to it, and only the user can take anything out.

| Role | Who | Can |
|---|---|---|
| owner | the user's own sign-in wallet | withdraw anything anywhere, approve pools, set the agent's daily allowance per token, enable or remove the agent |
| operator | the agent's signer | `swap` only: exact input, through the Uniswap v4 PoolManager fixed at deployment, in pools the owner approved, inside the owner's daily allowance (zero until set); the output always lands back in the wallet |
| guardian | the platform, on the factory | pause every operator at once; nothing else |

Owner actions can also be relayed: the owner signs an EIP-712 `Relay(bytes data,uint256 nonce,uint256 deadline)` and anyone may submit it, so a user with no ETH for gas can still withdraw. Any call the owner sends directly cancels every signature still waiting.

What it guards against:

- **The agent's key leaking.** The holder can only swap, only in approved pools, and only up to that day's allowance per token. Because the caller picks `minOut`, a thief could sell the allowance at a bad price, so the allowance is the most a leak can cost per token per day. Nothing can leave the wallet.
- **Bad fills.** After every swap the wallet compares real balances: at most `amountIn` gone, at least `minOut` arrived, or the whole swap reverts.
- **A swap that gets stuck.** It carries a deadline and does nothing after it.
- **A lying node.** Every wallet has the same creation code, so the app works out the deposit address from the owner alone (`walletFor`) and refuses any other answer.
- **ETH sent on the wrong chain.** The factory comes from the CREATE2 deployer, so it and the wallets can be put at the same addresses on another chain, and what arrived there taken out.
- **Bounced ETH.** Each wallet is a full contract, not a proxy, so `receive()` fits in the 2300 gas a Solidity `transfer` forwards.
- **Signature replay.** The relay signature binds the call, the wallet's nonce, a deadline, the chain id and the wallet address. Malleable signatures (high s) are refused, and an owner that is itself a contract is checked with ERC-1271.

## Files

| Path | Holds |
|---|---|
| `contracts/KastrelWallet.sol` | the wallet |
| `contracts/KastrelWalletFactory.sol` | CREATE2 deployment, `predict`, the guardian pause |
| `contracts/IPoolManager.sol` | the slice of Uniswap v4 the wallet calls |
| `contracts/test/` | Solidity tests against a mock pool manager that keeps v4's delta accounting, and the mainnet probe |
| `scripts/solidity.ts` | compiles with the official compiler's JavaScript build, same settings as `foundry.toml` |
| `scripts/simulate.ts` | the life of a wallet against Robinhood Chain's live pools, inside one `eth_call` |
| `scripts/attack.ts` | hostile hooks and callers against the real PoolManager bytecode, read from Robinhood Chain and run here |
| `scripts/evm.ts` | the JavaScript EVM the Solidity tests run in |
| `scripts/factory.ts` | the deployment itself: the transaction, the address it leads to, the byte for byte check of what landed, writing `deployments/robinhood.json` |
| `scripts/deploy.ts` | deploys the factory from your browser wallet |
| `scripts/bridge.ts` | HYPE on HyperEVM to ETH on Robinhood Chain through Relay, signed only when the transaction is exactly what was asked for |
| `scripts/deployer.ts` | the same from a throwaway account kept outside the repo, encrypted by Windows |
| `scripts/tryout.ts` | a wallet's whole life with a little real money: create, deposit, swap there and back, withdraw, and what must be refused in between |
| `scripts/sourcify.ts` | hands the source to Sourcify, which compiles it again and compares it with the code on the chain |
| `src/abi.ts` | the ABIs, checked by a test against the compiler's own output |
| `src/wallet.ts` | pool keys and ids, swap direction, spot quote and minimum output, swap and withdraw calldata, relay typed data, event decoding for the indexer |
| `src/robinhood.ts` | the chain, the PoolManager, USDG, the ETH/USDG pools the app may use, and where the factory is |
| `src/rpc.ts` | what to do when a node lags behind or cannot be reached |

## Tests

```
pnpm test             # TypeScript and Solidity, needs only Node
pnpm simulate         # factory, deposit, agent swaps and withdrawal on Robinhood Chain's live state; sends nothing
pnpm attack           # attacks through the real Uniswap v4 bytecode; sends nothing
```

`test/solidity.test.ts` runs the Foundry tests in a JavaScript EVM with the few cheatcodes they use, so they also run with `forge test` where Foundry is installed.

## Deploy

```
pnpm simulate         # must end with four "ok"
pnpm attack           # must pass
pnpm deploy:factory   # opens a page on localhost:4010, your wallet signs one transaction (about 0.0001 ETH)
```

Without a browser wallet at hand, on Windows:

```
pnpm run deployer create    # makes a throwaway account, prints the address to fund
pnpm run deployer status    # balances and cost
pnpm run deployer bridge    # when there is HYPE on HyperEVM: turns 0.02 of it into ETH on Robinhood Chain
pnpm run deployer deploy --guardian 0x...
```

Then once with real money, about 0.0004 ETH including fees, most of which comes back:

```
pnpm run deployer tryout
```

If it stops halfway, run it again. `tryout --out` only takes everything back out. A node that turns the questions away can be swapped with `ROBINHOOD_RPC_URL`.

Deploying twice is safe: the address follows from the code and the guardian, so there is never a second factory. A factory that has made wallets is not replaced.

Then `pnpm run verify` lets [Sourcify](https://sourcify.dev) compare the source with the code on the chain. For a wallet, add its address and the transaction that created it.

The account that signs becomes the guardian, unless `--guardian` names another. Hand that role to a multisig with `setGuardian` when there is one. Commit `deployments/robinhood.json` afterwards: the app opens its wallet page once a factory is named there.

## Pools

The app asks three ETH/USDG pools and takes the best answer. Two of them have a hook, a contract the pool calls on every swap. What a hook may do is written into the last bits of its address: these two can set the fee or refuse the swap, and neither has a flag that would let it take from one. One of them is an upgradeable proxy, and its address, and so its rights, cannot change. The minimum in every swap and the check against Hyperliquid's price cover the rest. `pnpm simulate` refuses to run when a pool in the list breaks that rule.

## Status

On Robinhood Chain since 2026-12-25, at the address in `deployments/robinhood.json`. Tested, simulated against the live chain, and used once with real money. Not reviewed by anyone outside. Get an external audit before inviting real deposits.

Sourcify found an exact match for [the factory](https://repo.sourcify.dev/4663/0xeD1858DD8E337858c5963cEA3653Bb3f0a232a4A) and for [the first wallet](https://repo.sourcify.dev/4663/0x1913F25a9643fBe5E2342C2BB938Db3fA17c786e). That says which source runs there. It does not say that the source is free of mistakes.

### The first wallet, 2026-12-27

[`0x1913F25a9643fBe5E2342C2BB938Db3fA17c786e`](https://robinhoodchain.blockscout.com/address/0x1913F25a9643fBe5E2342C2BB938Db3fA17c786e), made and used with `scripts/tryout.ts`.

| Step | Result | Fee in ETH | Transaction |
|---|---|---|---|
| Create | at the address worked out before | 0.0000444 | [0x0b181d65](https://robinhoodchain.blockscout.com/tx/0x0b181d6549653642ddce7c82d60897c481ae61e24ca96f0608a60d1c9399db0e) |
| Deposit | 0.0003 ETH in | 0.0000005 | [0xda07c66b](https://robinhoodchain.blockscout.com/tx/0xda07c66b946cb3d104737921dda4cadb160bbcc37a60c338a351d12a805a47f3) |
| Swap | 0.00015 ETH to 0.239393 USDG, 0.04% off Hyperliquid's price | 0.0000031 | [0x6ccaf9bb](https://robinhoodchain.blockscout.com/tx/0x6ccaf9bb5713bf26149b1907e9e5d42b03587f26dacff2c117f49bf1e2c19001) |
| Swap back | 0.239393 USDG to 0.000149955789245567 ETH | 0.0000031 | [0xb84784f3](https://robinhoodchain.blockscout.com/tx/0xb84784f360e687f88af7e8fabddf81e2551e4b17d86a3aac08789332fb9b6bf9) |
| Withdraw | everything out, the wallet is empty | 0.0000008 | [0xe20d6aa8](https://robinhoodchain.blockscout.com/tx/0xe20d6aa84fa97687557bad380e694e033069231e7130f689d886e5f92b8dad88) |

With the money inside, the chain was also asked what must never work. It refused all of it, with the error that belongs to it: a stranger withdrawing, swapping, or making themselves the agent; the factory withdrawing; a relay with a made-up signature; a second wallet for the same owner; a swap after its deadline or under its minimum; and taking out more than there is.

Not tried with real money: an agent set as operator, relays, and the guardian's pause. Those are covered by the tests and the simulation.

Two earlier factories are on Elysium (chain 99901): `0x10454D9D03916b18EEe04527775445958Fb7e186` and `0x07C16cB3698611e9a524892D6c474a312f779De4`. Neither ever made a wallet, and nothing uses them.
