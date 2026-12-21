# chain

Elysium (chain 99901, gas HYPE) and the contracts that hold users' real funds. Later also the KASTR token and the season claim.

## The wallet

Each account gets one `KastrelWallet`, deployed by `KastrelWalletFactory` at an address known in advance (CREATE2, salted by the owner). The user deposits to it, and only the user can take anything out.

| Role | Who | Can |
|---|---|---|
| owner | the user's own sign-in wallet | withdraw anything anywhere, approve pools, set the agent's daily allowance per token, enable or remove the agent |
| operator | the agent's signer | `swap` only: exact input, through the Uniswap v4 PoolManager fixed at deployment, in pools the owner approved, inside the owner's daily allowance (zero until set); the output always lands back in the wallet |
| guardian | the platform, on the factory | pause every operator at once; nothing else |

Owner actions can also be relayed: the owner signs an EIP-712 `Relay(bytes data,uint256 nonce,uint256 deadline)` and anyone may submit it, so a user with no HYPE for gas can still withdraw.

What it guards against:

- **The agent's key leaking.** The holder can only swap, only in approved pools, and only up to that day's allowance per token. Because the caller picks `minOut`, a thief could sell the allowance at a bad price, so the allowance is the most a leak can cost per token per day. Nothing can leave the wallet.
- **Bad fills.** After every swap the wallet compares real balances: at most `amountIn` gone, at least `minOut` arrived, or the whole swap reverts.
- **Bounced HYPE.** Each wallet is a full contract, not a proxy, so `receive()` fits in the 2300 gas a Solidity `transfer` forwards.
- **Signature replay.** The relay signature binds the call, the wallet's nonce, a deadline, the chain id and the wallet address. Malleable signatures (high s) are refused, and an owner that is itself a contract is checked with ERC-1271.

## Files

| Path | Holds |
|---|---|
| `contracts/KastrelWallet.sol` | the wallet |
| `contracts/KastrelWalletFactory.sol` | CREATE2 deployment, `predict`, the guardian pause |
| `contracts/IPoolManager.sol` | the slice of Uniswap v4 the wallet calls |
| `contracts/test/` | Foundry tests against a mock pool manager that keeps v4's delta accounting |
| `src/abi.ts` | the ABIs, checked by a test against the functions, events and errors the Solidity declares |
| `src/wallet.ts` | pool keys and ids, swap direction, spot quote and minimum output, swap and withdraw calldata, relay typed data, event decoding for the indexer |
| `src/elysium.ts` | the chain definition for viem (viem's own `elysiumTestnet` is an unrelated chain) |

## Tests

```
pnpm test             # TypeScript side
pnpm test:contracts   # forge test, needs Foundry
```

The Foundry suite has not been run yet. Before any deploy: run it, fork-test a real swap against Elysium's PoolManager (see `docs/RESEARCH.md`, section 1), and have the contracts audited.
