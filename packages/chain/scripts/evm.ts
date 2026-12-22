import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Common, Hardfork, Mainnet } from '@ethereumjs/common'
import { createEVM, type EVM, type EVMResult, type ExecResult, type Message } from '@ethereumjs/evm'
import { MerkleStateManager } from '@ethereumjs/statemanager'
import { Account, bytesToHex, createAddressFromString, hexToBytes, type Address } from '@ethereumjs/util'
import { decodeErrorResult, decodeFunctionData, encodeFunctionData, encodeFunctionResult, keccak256, parseSignature, size, slice, toHex, type Hex } from 'viem'
import { privateKeyToAccount, privateKeyToAddress } from 'viem/accounts'
import { build } from './solidity.ts'

/*
 * Runs Foundry tests in a JavaScript EVM, so the contracts are tested on any machine with Node. It
 * implements only the cheatcodes Base.sol declares, with Foundry's meaning: prank and expectRevert
 * apply to the next call the test contract makes.
 */

const CHEATS = createAddressFromString(slice(keccak256(toHex('hevm cheat code')), 12))
const SELF = createAddressFromString('0x7fa9385be102ac3eac297483dd6233d62b3e1496')
const GAS = 1_000_000_000n
const { contracts } = build()

interface Frame { expect?: Hex | null }

/** `code` is put at those addresses before anything runs. */
async function host(code: Record<string, Hex>) {
  const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun })
  const stateManager = new MerkleStateManager({ common })
  const header = { number: 1n, coinbase: createAddressFromString(`0x${'c0'.repeat(20)}`), timestamp: 1n, difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: GAS, baseFeePerGas: 0n, getBlobGasPrice: () => 1n }
  const block = { header } as never

  let prank: Address | undefined
  let expect: Hex | null | undefined
  let logs: [Uint8Array, Uint8Array[], Uint8Array][] | undefined
  const frames: Frame[] = []
  const failures: string[] = []

  const cheat = async (data: Hex): Promise<Hex> => {
    const abi = contracts.Vm.abi
    const { functionName, args = [] } = decodeFunctionData({ abi, data })
    const reply = (result: unknown) => encodeFunctionResult({ abi, functionName, result } as never)
    switch (functionName) {
      case 'prank': prank = createAddressFromString(args[0] as string); return '0x'
      case 'etch': await stateManager.putCode(createAddressFromString(args[0] as string), hexToBytes(args[1] as Hex)); return '0x'
      case 'warp': header.timestamp = args[0] as bigint; return '0x'
      case 'expectRevert': expect = args[0] as Hex; return '0x'
      case 'recordLogs': logs = []; return '0x'
      case 'deal': {
        const who = createAddressFromString(args[0] as string)
        const a = (await stateManager.getAccount(who)) ?? new Account()
        a.balance = args[1] as bigint
        await stateManager.putAccount(who, a)
        return '0x'
      }
      case 'addr': return reply(privateKeyToAddress(toHex(args[0] as bigint, { size: 32 })))
      case 'sign': {
        const s = parseSignature(await privateKeyToAccount(toHex(args[0] as bigint, { size: 32 })).sign({ hash: args[1] as Hex }))
        return reply([Number(s.v ?? BigInt(27 + s.yParity)), s.r, s.s])
      }
      case 'getRecordedLogs': {
        const seen = (logs ?? []).map(([emitter, topics, d]) => ({ topics: topics.map(t => bytesToHex(t)), data: bytesToHex(d), emitter: bytesToHex(emitter) }))
        logs = []
        return reply(seen)
      }
      default: throw new Error(`cheatcode ${functionName} is not implemented`)
    }
  }

  const evm = await createEVM({
    common, stateManager, allowUnlimitedContractSize: true, allowUnlimitedInitCodeSize: true,
    customPrecompiles: [{
      address: CHEATS,
      function: async ({ data }): Promise<ExecResult> => ({ executionGasUsed: 0n, returnValue: hexToBytes(await cheat(bytesToHex(data))) }),
    }],
  }) as EVM
  // Solidity checks that an address has code before calling it
  await stateManager.putCode(CHEATS, hexToBytes('0x00'))
  for (const [at, runtime] of Object.entries(code)) await stateManager.putCode(createAddressFromString(at), hexToBytes(runtime))

  evm.events!.on('beforeMessage', (m: Message, next?: () => void) => {
    const f: Frame = {}
    if (m.depth === 1 && !m.to?.equals(CHEATS)) {
      if (prank && !m.delegatecall) m.caller = prank
      f.expect = expect
      prank = expect = undefined
    }
    frames.push(f)
    next?.()
  })
  evm.events!.on('afterMessage', (r: EVMResult, next?: () => void) => {
    const f = frames.pop()!
    const x = r.execResult
    if (frames.length === 1 && logs) logs.push(...((x.logs ?? []) as typeof logs))
    if (f.expect != null) {
      const got = bytesToHex(x.returnValue)
      if (!x.exceptionError) failures.push(`expected revert ${f.expect}, but the call succeeded`)
      else if (got !== f.expect) failures.push(`expected revert ${f.expect}, got ${got}`)
      x.exceptionError = undefined
      x.returnValue = new Uint8Array(8192)
    }
    next?.()
  })

  const run = async (o: { to?: Address; data: Hex }) => {
    const r = await evm.runCall({ caller: SELF, origin: SELF, block, gasLimit: GAS, to: o.to, data: hexToBytes(o.data) })
    if (expect != null) failures.push(`expected revert ${expect}, but no call followed`)
    if (r.execResult.exceptionError) failures.push(reason(bytesToHex(r.execResult.returnValue)) || r.execResult.exceptionError.error)
    return r
  }
  return { run, failures, stateManager }
}

function reason(data: Hex): string {
  if (size(data) < 4) return ''
  try {
    const e = decodeErrorResult({ abi: contracts.KastrelWallet.abi, data })
    return `${e.errorName}(${(e.args ?? []).join(', ')})`
  } catch {
    return data
  }
}

/** One node test for every test_ function of the named contract. */
export function run(name: string, code: Record<string, Hex> = {}) {
  const c = contracts[name]
  for (const { name: fn } of c.abi.filter(f => f.type === 'function' && f.name.startsWith('test_')) as { name: string }[]) {
    test(`${name}: ${fn.slice(5).replaceAll('_', ' ')}`, async () => {
      const h = await host(code)
      const made = await h.run({ data: c.bytecode })
      assert.deepEqual(h.failures, [], 'deploying the test contract')
      const to = made.createdAddress!
      const self = (await h.stateManager.getAccount(to))!
      self.balance = 2n ** 96n - 1n
      await h.stateManager.putAccount(to, self)
      await h.run({ to, data: encodeFunctionData({ abi: c.abi, functionName: 'setUp' }) })
      assert.deepEqual(h.failures, [], 'setUp')
      await h.run({ to, data: encodeFunctionData({ abi: c.abi, functionName: fn }) })
      assert.deepEqual(h.failures, [])
    })
  }
}
