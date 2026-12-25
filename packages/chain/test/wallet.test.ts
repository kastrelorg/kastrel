import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  concat, decodeFunctionData, encodeAbiParameters, encodeEventTopics, hashTypedData, keccak256, padHex,
  recoverTypedDataAddress, toHex, type Address, type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { build } from '../scripts/solidity.ts'
import { FACTORY_ABI, WALLET_ABI } from '../src/abi.ts'
import { checked } from '../scripts/bridge.ts'
import { ETH_USDG, FACTORY, ROBINHOOD, USDG, walletFor } from '../src/robinhood.ts'
import deployed from '../deployments/robinhood.json' with { type: 'json' }
import {
  decodeWalletLog, minOut, NATIVE, poolId, poolKey, relayTypedData, sellsZero, spotOut, swapCall, WALLET_TOPICS,
} from '../src/wallet.ts'

const KASTR = '0x00000000000000000000000000000000000000a1' as Address
const HOOKS = '0x8680965555DCEa2a4c0Ed3a29e59a8AA424E6acC' as Address
const WALLET = '0x00000000000000000000000000000000000000c3' as Address

/** Type, name and types of every entry; parameter names and state mutability are not part of the ABI on the wire. */
const shape = (abi: readonly unknown[]) =>
  (abi as { type: string; name?: string; inputs?: { type: string; indexed?: boolean; components?: { type: string }[] }[]; outputs?: { type: string }[] }[])
    .filter(i => i.name)
    .map(i => `${i.type} ${i.name}(${(i.inputs ?? []).map(p => `${p.components ? `(${p.components.map(c => c.type)})` : p.type}${p.indexed ? ' indexed' : ''}`)}) ${(i.outputs ?? []).map(o => o.type)}`)
    .sort()

test('the TS ABIs are what the compiler says the contracts have', () => {
  const { contracts } = build()
  assert.deepEqual(shape(WALLET_ABI), shape(contracts.KastrelWallet.abi))
  assert.deepEqual(shape(FACTORY_ABI), shape(contracts.KastrelWalletFactory.abi))
})

test('the factory on chain makes the wallet in this repo, and its address follows from the owner', { skip: FACTORY ? false : 'no factory yet' }, () => {
  const { bytecode } = build().contracts.KastrelWallet
  assert.equal(deployed.walletCodeHash, keccak256(bytecode), 'contracts/ was edited after the deployment')
  const at = walletFor(KASTR)
  assert.equal(at.toLowerCase(), `0x${keccak256(concat(['0xff', FACTORY!, padHex(KASTR, { size: 32 }), keccak256(bytecode)])).slice(26)}`)
  assert.notEqual(at, walletFor(WALLET))
})

test('a pool key orders its currencies, so native ETH is always currency0', () => {
  const a = poolKey(KASTR, NATIVE, 0, 200, HOOKS)
  const b = poolKey(NATIVE, KASTR, 0, 200, HOOKS)
  assert.deepEqual(a, b)
  assert.equal(a.currency0, NATIVE)
  assert.throws(() => poolKey(KASTR, KASTR, 0, 200), /two different/)
  assert.equal(sellsZero(a, NATIVE), true)
  assert.equal(sellsZero(a, KASTR), false)
  assert.throws(() => sellsZero(a, WALLET), /not in this pool/)
})

test('the pool id is keccak of the five ABI words, as v4 and the wallet compute it', () => {
  const key = poolKey(NATIVE, KASTR, 3000, 60, HOOKS)
  const words = concat([
    padHex(key.currency0, { size: 32 }), padHex(key.currency1, { size: 32 }), toHex(3000, { size: 32 }), toHex(60, { size: 32 }), padHex(HOOKS, { size: 32 }),
  ])
  assert.equal(poolId(key), keccak256(words))
  // a negative tick spacing is sign-extended to a full word, as abi.encode does with int24
  const neg = { ...key, tickSpacing: -1 }
  assert.equal(poolId(neg), keccak256(concat([words.slice(0, 2 + 64 * 3) as Hex, `0x${'f'.repeat(64)}`, padHex(HOOKS, { size: 32 })])))
})

test("the relay digest is the wallet's own formula, and a viem signature passes the wallet's checks", async () => {
  const data = '0x1234abcd' as Hex
  const typed = relayTypedData(WALLET, 4663, data, 7n, 1_900_000_000n)
  const typeHash = (s: string) => keccak256(toHex(s))
  const domain = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
    [typeHash('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'), typeHash('KastrelWallet'), typeHash('1'), 4663n, WALLET],
  ))
  const struct = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'uint256' }],
    [typeHash('Relay(bytes data,uint256 nonce,uint256 deadline)'), keccak256(data), 7n, 1_900_000_000n],
  ))
  assert.equal(hashTypedData(typed), keccak256(concat(['0x1901', domain, struct])))

  const owner = privateKeyToAccount(`0x${'1'.padStart(64, '0')}`)
  const sig = await owner.signTypedData(typed)
  assert.equal(await recoverTypedDataAddress({ ...typed, signature: sig }), owner.address)
  // the wallet takes only 65 bytes, v of 27 or 28, and s in the lower half
  assert.equal((sig.length - 2) / 2, 65)
  assert.ok(['1b', '1c'].includes(sig.slice(-2)))
  assert.ok(BigInt(`0x${sig.slice(66, 130)}`) <= 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n)
})

test('spot output follows the pool price and takes the LP fee off', () => {
  const one = 1n << 96n
  assert.equal(spotOut(one, true, 1_000_000n, 0), 1_000_000n)
  assert.equal(spotOut(one * 2n, true, 1_000_000n, 0), 4_000_000n, 'price 4: one token0 buys four token1')
  assert.equal(spotOut(one * 2n, false, 1_000_000n, 0), 250_000n)
  assert.equal(spotOut(one, true, 1_000_000n, 3000), 997_000n)
  assert.throws(() => spotOut(0n, true, 1n, 0), /no price/)
})

test('the minimum output is the quote less slippage, and never zero', () => {
  assert.equal(minOut(1000n, 100), 990n)
  assert.equal(minOut(1000n, 0), 1000n)
  assert.throws(() => minOut(1n, 100), /too small/)
  assert.throws(() => minOut(1000n, 10_000), /basis points/)
  assert.throws(() => minOut(1000n, 1.5), /basis points/)
})

test('swap calldata sells the named currency', () => {
  const key = poolKey(NATIVE, KASTR, 0, 200, HOOKS)
  const sellKastr = decodeFunctionData({ abi: WALLET_ABI, data: swapCall(key, KASTR, 5n, 4n, 9n) })
  assert.equal(sellKastr.functionName, 'swap')
  assert.deepEqual(sellKastr.args.slice(1), [false, 5n, 4n, 9n])
  assert.equal((sellKastr.args[0] as { hooks: string }).hooks, HOOKS)
})

test('wallet logs decode into the three events the indexer reads, and nothing else', () => {
  const swapped = {
    topics: encodeEventTopics({ abi: WALLET_ABI, eventName: 'Swapped', args: { by: WALLET, currencyIn: NATIVE, currencyOut: KASTR } }) as string[],
    data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [10n, 20n]),
  }
  assert.equal(swapped.topics[0], WALLET_TOPICS.Swapped)
  assert.deepEqual(decodeWalletLog(swapped), { name: 'Swapped', by: WALLET, currencyIn: NATIVE, currencyOut: KASTR, amountIn: 10n, amountOut: 20n })
  const relayed = { topics: encodeEventTopics({ abi: WALLET_ABI, eventName: 'Relayed' }) as string[], data:encodeAbiParameters([{ type: 'uint256' }], [1n]) }
  assert.equal(decodeWalletLog(relayed), null)
})

test('every pool the app may use sells ETH for USDG, and no hook in them can take from a swap', () => {
  assert.equal(new Set(ETH_USDG.map(poolId)).size, ETH_USDG.length)
  for (const k of ETH_USDG) {
    assert.deepEqual([k.currency0, k.currency1], [NATIVE, USDG])
    assert.equal(BigInt(k.hooks) & 0b1111n, 0n, `${k.hooks} returns a delta`)
  }
  // the ids the explorers show for the two deep ones
  assert.deepEqual(ETH_USDG.slice(0, 2).map(poolId), ['0xbac3aa3b91584a53a579b3c999a56756e954e59247e497bad1d25a4334bde551', '0xa791e5169faf703c0b63fd9552c33ec1128a773a00f5dc33a640da62a022cd35'])
})

test('the bridge signs what it asked for and nothing else', () => {
  const amount = 20n
  const other = `0x${'9'.repeat(40)}` as Address
  const good = () => ({
    steps: [{ kind: 'transaction', items: [{ data: { from: WALLET, to: '0x4cd00e387622c35bddb9b4c962c136462338bc31' as Address, data: concat(['0x49290c1c', padHex(WALLET, { size: 32 }), padHex('0x7', { size: 32 })]), value: '20', chainId: 999 } }] }],
    details: { recipient: WALLET, currencyIn: { amountUsd: '2' }, currencyOut: { amountUsd: '1.9', minimumAmount: '7', currency: { chainId: ROBINHOOD.id as number, address: NATIVE } } },
  })
  const ok = checked(good(), WALLET, amount)
  assert.equal(ok.least, 7n)
  assert.ok(Math.abs(ok.lost - 0.05) < 1e-9)
  type Q = ReturnType<typeof good>
  const bad: [string, (q: Q) => void][] = [
    ['another contract', q => { q.steps[0].items[0].data.to = other }],
    ['another amount', q => { q.steps[0].items[0].data.value = '21' }],
    ['another chain', q => { q.steps[0].items[0].data.chainId = 1 }],
    ['another call', q => { q.steps[0].items[0].data.data = concat(['0xa9059cbb', padHex(WALLET, { size: 32 }), padHex('0x7', { size: 32 })]) }],
    ['credited to someone else', q => { q.steps[0].items[0].data.data = concat(['0x49290c1c', padHex(other, { size: 32 }), padHex('0x7', { size: 32 })]) }],
    ['paid to someone else', q => { q.details.recipient = other }],
    ['paid out on another chain', q => { q.details.currencyOut.currency.chainId = 1 }],
    ['paid out in a token', q => { q.details.currencyOut.currency.address = other }],
    ['a second transaction', q => { q.steps.push(q.steps[0]) }],
    ['something to sign that is no transaction', q => { q.steps.push({ kind: 'signature', items: [] }) }],
  ]
  for (const [what, change] of bad) {
    const q = good()
    change(q)
    assert.throws(() => checked(q, WALLET, amount), /Relay/, what)
  }
  assert.throws(() => checked({ message: 'no routes' }, WALLET, amount), /no routes/)
})
