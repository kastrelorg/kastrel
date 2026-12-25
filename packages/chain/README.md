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
| `src/abi.ts` | the ABIs, checked by a test against the compiler's own output |
| `src/wallet.ts` | pool keys and ids, swap direction, spot quote and minimum output, swap and withdraw calldata, relay typed data, event decoding for the indexer |
| `src/robinhood.ts` | the chain, the PoolManager, USDG, the ETH/USDG pools the app may use, and where the factory is |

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

Running either one twice is safe: the address follows from the code and the guardian, so there is never a second factory. A factory that has made wallets is not replaced.

The account that signs becomes the guardian, unless `--guardian` names another. Hand that role to a multisig with `setGuardian` when there is one. Commit `deployments/robinhood.json` afterwards: the app opens its wallet page once a factory is named there.

## Pools

The app asks three ETH/USDG pools and takes the best answer. Two of them have a hook, a contract the pool calls on every swap. What a hook may do is written into the last bits of its address: these two can set the fee or refuse the swap, and neither has a flag that would let it take from one. One of them is an upgradeable proxy, and its address, and so its rights, cannot change. The minimum in every swap and the check against Hyperliquid's price cover the rest. `pnpm simulate` refuses to run when a pool in the list breaks that rule.

## Status

On Robinhood Chain since 2026-12-25, at the address in `deployments/robinhood.json`. Tested, and simulated against the live chain right before. Not reviewed by anyone outside. Get an external audit before inviting real deposits.

Two earlier factories are on Elysium (chain 99901): `0x10454D9D03916b18EEe04527775445958Fb7e186` and `0x07C16cB3698611e9a524892D6c474a312f779De4`. Neither ever made a wallet, and nothing uses them.
