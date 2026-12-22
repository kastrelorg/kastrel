import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import type { Abi, Hex } from 'viem'

/*
 * Compiles contracts/ with the official Solidity compiler built to JavaScript, so nothing but Node
 * is needed. The settings are foundry.toml's: both must produce the same bytecode.
 */

const ROOT = join(import.meta.dirname, '..')
const CACHE = join(ROOT, 'out', 'solidity.json')

export interface Artifact { abi: Abi; bytecode: Hex; runtime: Hex }
export interface Build { solc: string; input: object; contracts: Record<string, Artifact> }

const SETTINGS = {
  evmVersion: 'cancun',
  optimizer: { enabled: true, runs: 10_000 },
  outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith('.sol') ? [join(dir, f.name)] : []))

interface Solc { compile(input: string): string; version(): string }
interface Output {
  errors?: { severity: string; formattedMessage: string }[]
  contracts: Record<string, Record<string, { abi: Abi; evm: { bytecode: { object: string }; deployedBytecode: { object: string } } }>>
}

/** `tests: false` leaves the test contracts out, which is what an explorer needs to verify a deployment. */
export function build({ tests = true } = {}): Build {
  const sources = Object.fromEntries(files(join(ROOT, 'contracts')).sort()
    .map(f => [relative(ROOT, f).replaceAll('\\', '/'), { content: readFileSync(f, 'utf8').replaceAll('\r\n', '\n') }] as const)
    .filter(([name]) => tests || !name.includes('/test/')))
  const input = { language: 'Solidity', sources, settings: SETTINGS }
  const text = JSON.stringify(input)
  const hash = createHash('sha256').update(text).digest('hex')
  if (existsSync(CACHE)) {
    const c = JSON.parse(readFileSync(CACHE, 'utf8')) as { hash: string; build: Build }
    if (c.hash === hash) return c.build
  }

  const solc = createRequire(import.meta.url)('solc') as Solc
  const out = JSON.parse(solc.compile(text)) as Output
  const errors = (out.errors ?? []).filter(e => e.severity === 'error')
  if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join('\n'))
  // the test contract is far over the deployment size limit, which does not matter for a test
  for (const w of out.errors ?? []) if (!w.formattedMessage.includes('contracts/test/')) console.warn(w.formattedMessage)
  const contracts = Object.fromEntries(Object.values(out.contracts).flatMap(file => Object.entries(file).map(([name, c]): [string, Artifact] =>
    [name, { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, runtime: `0x${c.evm.deployedBytecode.object}` }])))
  const b: Build = { solc: solc.version(), input, contracts }
  if (tests) {
    mkdirSync(dirname(CACHE), { recursive: true })
    writeFileSync(CACHE, JSON.stringify({ hash, build: b }))
  }
  return b
}
