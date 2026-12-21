import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  concat, decodeFunctionData, encodeAbiParameters, encodeEventTopics, hashTypedData, keccak256, padHex,
  recoverTypedDataAddress, toEventSelector, toFunctionSelector, toHex, type Address, type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { FACTORY_ABI, WALLET_ABI } from '../src/abi.ts'
import {
  decodeWalletLog, minOut, NATIVE, poolId, poolKey, relayTypedData, sellsZero, spotOut, swapCall, WALLET_TOPICS,
} from '../src/wallet.ts'

const KASTR = '0x00000000000000000000000000000000000000a1' as Address
const HOOKS = '0x8680965555DCEa2a4c0Ed3a29e59a8AA424E6acC' as Address
const WALLET = '0x00000000000000000000000000000000000000c3' as Address

/** Canonical signatures of the external functions, events and errors one contract declares. */
function declared(file: string, contract: string) {
  const src = readFileSync(new URL(`../contracts/${file}`, import.meta.url), 'utf8')
  const body = src.slice(src.indexOf(`contract ${contract} `))
  const canon = (params: string) =>
    params.split(',').map(p => p.trim()).filter(Boolean)
      .map(p => (p.split(/\s+/)[0] === 'PoolKey' ? '(address,address,uint24,int24,address)' : p.split(/\s+/)[0]))
      .join(',')
  const out = { functions: [] as string[], events: [] as string[], errors: [] as string[] }
  for (const m of body.matchAll(/function\s+(\w+)\(([^)]*)\)([^{;]*)[{;]/g)) {
    if (/\b(external|public)\b/.test(m[3])) out.functions.push(`${m[1]}(${canon(m[2])})`)
  }
  for (const m of body.matchAll(/event\s+(\w+)\(([^)]*)\);/g)) out.events.push(`${m[1]}(${canon(m[2].replace(/\bindexed\b/g, ''))})`)
  for (const m of body.matchAll(/error\s+(\w+)\(([^)]*)\);/g)) out.errors.push(`${m[1]}(${canon(m[2])})`)
  return out
}

function assertMirrors(abi: readonly unknown[], file: string, contract: string) {
  const d = declared(file, contract)
  const items = abi as { type: string; name: string }[]
  const have = (type: string, selector: (x: never) => string) =>
    new Set(items.filter(i => i.type === type).map(i => selector(i as never)))
  const fns = have('function', toFunctionSelector)
  const events = have('event', toEventSelector)
  const errors = have('error', toFunctionSelector)
  // a regex that stopped matching would otherwise pass by checking nothing
  assert.ok(d.functions.length >= 4 && d.events.length >= 3 && d.errors.length >= 3, `parsed too little from ${file}`)
  for (const f of d.functions) assert.ok(fns.has(toFunctionSelector(f)), `${contract}.${f} missing from the TS ABI`)
  for (const e of d.events) assert.ok(events.has(toEventSelector(e)), `${contract} event ${e} differs in the TS ABI`)
  for (const e of d.errors) assert.ok(errors.has(toFunctionSelector(e)), `${contract} error ${e} differs in the TS ABI`)
}

test('the TS ABIs match the functions, events and errors the Solidity declares', () => {
  assertMirrors(WALLET_ABI, 'KastrelWallet.sol', 'KastrelWallet')
  assertMirrors(FACTORY_ABI, 'KastrelWalletFactory.sol', 'KastrelWalletFactory')
})

test('a pool key orders its currencies, so native HYPE is always currency0', () => {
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
  const typed = relayTypedData(WALLET, 99901, data, 7n, 1_900_000_000n)
  const typeHash = (s: string) => keccak256(toHex(s))
  const domain = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
    [typeHash('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'), typeHash('KastrelWallet'), typeHash('1'), 99901n, WALLET],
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
  const sellKastr = decodeFunctionData({ abi: WALLET_ABI, data: swapCall(key, KASTR, 5n, 4n) })
  assert.equal(sellKastr.functionName, 'swap')
  assert.deepEqual(sellKastr.args.slice(1), [false, 5n, 4n])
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
