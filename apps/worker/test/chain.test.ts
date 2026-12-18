import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeFunctionData, encodeFunctionResult, type Hex } from 'viem'
import { recheck, scanOnce, TRANSFER_TOPIC, type IndexerDeps } from '../src/indexer.ts'
import { kstrWatcher, poolQuoteUsd, STATE_VIEW } from '../src/kstr.ts'
import { hex, type Rpc } from '../src/rpc.ts'
import { memoryStore } from '../src/store.ts'

const KSTR = '0x00000000000000000000000000000000000000a1'
const OTHER = '0x00000000000000000000000000000000000000b2'
const VAULT = '0x00000000000000000000000000000000000000c3'
const STRANGER = '0x00000000000000000000000000000000000000d4'
const topic = (addr: string) => `0x${addr.slice(2).padStart(64, '0')}`

function chain() {
  const logs: { address: string; to: string; amount: bigint; block: number; tx: string; index: number; hash: string }[] = []
  const state = { head: 100 }
  const getLogsCalls: [number, number][] = []
  const rpc: Rpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === 'eth_blockNumber') return hex(state.head) as T
      if (method === 'eth_getLogs') {
        const f = params[0] as { fromBlock: string; toBlock: string; address: string[] }
        const [from, to] = [parseInt(f.fromBlock, 16), parseInt(f.toBlock, 16)]
        getLogsCalls.push([from, to])
        return logs
          .filter(l => l.block >= from && l.block <= to && f.address.includes(l.address))
          .map(l => ({
            address: l.address, topics: [TRANSFER_TOPIC, topic(STRANGER), topic(l.to)], data: hex(Number(l.amount)),
            blockNumber: hex(l.block), blockHash: l.hash, transactionHash: l.tx, logIndex: hex(l.index),
          })) as T
      }
      if (method === 'eth_getTransactionReceipt') {
        const l = logs.find(x => x.tx === params[0])
        return (l ? { blockHash: l.hash } : null) as T
      }
      throw new Error(`unexpected ${method}`)
    },
  }
  return { rpc, logs, state, getLogsCalls }
}

function indexer() {
  const c = chain()
  const mem = memoryStore()
  mem.addVault(VAULT, 'acct1')
  const credits: [string, number, string][] = []
  const seen = new Set<string>()
  let failCredits = 0
  const deps: IndexerDeps = {
    rpc: c.rpc, store: mem.store,
    priceUsd: async () => 0.5,
    // idempotent by reference, like the writer
    async credit(account, usd, ref) {
      if (failCredits > 0 && failCredits--) throw new Error('writer busy')
      if (seen.has(ref)) return
      seen.add(ref)
      credits.push([account, usd, ref])
    },
  }
  const cfg = { chainId: 99901, tokens: [{ address: KSTR, symbol: 'KSTR', decimals: 18 }], confirmations: 12, maxRange: 50 }
  return { ...c, mem, deps, cfg, credits, failNext: (n: number) => (failCredits = n) }
}

test('a deposit is credited once, in USD, only after enough confirmations', async () => {
  const x = indexer()
  x.state.head = 50
  await x.mem.store.setCursor('deposits', 30)
  x.logs.push({ address: KSTR, to: VAULT, amount: 200n * 10n ** 18n, block: 45, tx: '0x01', index: 0, hash: '0xh45' })
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.credits.length, 0, 'block 45 is only 5 deep')
  x.state.head = 60
  await scanOnce(x.cfg, x.deps)
  await x.mem.store.setCursor('deposits', 30)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.credits, [['acct1', 100, '99901:0x01:0']])
})

test('transfers to strangers and from unknown tokens are ignored', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.logs.push({ address: KSTR, to: STRANGER, amount: 10n ** 18n, block: 20, tx: '0x02', index: 0, hash: '0xh20' })
  x.logs.push({ address: OTHER, to: VAULT, amount: 10n ** 18n, block: 21, tx: '0x03', index: 0, hash: '0xh21' })
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.credits.length, 0)
})

test('one scan never asks the node for more than maxRange blocks', async () => {
  const x = indexer()
  x.state.head = 1000
  await x.mem.store.setCursor('deposits', 100)
  await scanOnce(x.cfg, x.deps)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.getLogsCalls, [[100, 149], [150, 199]])
})

test('a credit that fails half way is retried into exactly one credit', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.logs.push({ address: KSTR, to: VAULT, amount: 10n ** 18n, block: 20, tx: '0x04', index: 0, hash: '0xh20' })
  x.failNext(1)
  await assert.rejects(scanOnce(x.cfg, x.deps), /writer busy/)
  assert.equal(await x.mem.store.cursor('deposits'), 10, 'the cursor stays put so the block is read again')
  await scanOnce(x.cfg, x.deps)
  await x.mem.store.setCursor('deposits', 10)
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.credits.length, 1)
})

test('a deposit whose block was replaced is reversed once', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.logs.push({ address: KSTR, to: VAULT, amount: 4n * 10n ** 18n, block: 20, tx: '0x05', index: 0, hash: '0xh20' })
  await scanOnce(x.cfg, x.deps)
  assert.equal(await recheck(x.deps, 600), 0)
  x.logs[0].hash = '0xother'
  assert.equal(await recheck(x.deps, 600), 1)
  assert.equal(await recheck(x.deps, 600), 0)
  assert.deepEqual(x.credits.map(c => c[1]), [2, -2])
})

const sqrtX96 = (price: number) => BigInt(Math.round(Math.sqrt(price) * 2 ** 96))

test('pool price and depth come out in USD, inverted when KSTR is token1', () => {
  const same = { decimals0: 18, decimals1: 18, invert: false }
  const a = poolQuoteUsd(sqrtX96(1), 10n ** 18n, same, 30)
  assert.ok(Math.abs(a.price - 30) < 1e-9)
  assert.ok(Math.abs(a.liquidity - Math.sqrt(30)) < 1e-9)
  const b = poolQuoteUsd(sqrtX96(4), 10n ** 18n, { ...same, invert: true }, 30)
  assert.ok(Math.abs(b.price - 7.5) < 1e-9)
})

test('the KSTR watcher reads StateView, marks at the TWAP and halts on a sudden move', async () => {
  let price = 0.02
  const rpc: Rpc = {
    async call<T>(_m: string, params: unknown[]): Promise<T> {
      const { functionName } = decodeFunctionData({ abi: STATE_VIEW, data: (params[0] as { data: Hex }).data })
      if (functionName === 'getSlot0') return encodeFunctionResult({ abi: STATE_VIEW, functionName, result: [sqrtX96(price), 0, 0, 3000] }) as T
      return encodeFunctionResult({ abi: STATE_VIEW, functionName: 'getLiquidity', result: 10n ** 24n }) as T
    },
  }
  const cfg = { stateView: KSTR as Hex, poolId: `0x${'11'.repeat(32)}` as Hex, decimals0: 18, decimals1: 18, invert: false, twapMs: 300_000, maxDeviation: 0.05 }
  let usd: number | undefined
  const read = kstrWatcher(rpc, cfg, () => usd)
  assert.equal(await read(0), null, 'no HYPE price yet means no quote at all')
  usd = 1
  const first = (await read(1000))!
  assert.ok(Math.abs(first.spot - 0.02) < 1e-12 && !first.halted)
  assert.ok(first.book!.asks.length > 0)
  price = 0.024
  const jumped = (await read(61_000))!
  assert.ok(Math.abs(jumped.spot - 0.024) < 1e-12)
  assert.ok(Math.abs(jumped.mark - 0.02) < 1e-9, 'the mark lags at the TWAP')
  assert.equal(jumped.halted, true)
})
