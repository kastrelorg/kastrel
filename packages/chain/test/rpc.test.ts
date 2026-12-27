import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPublicClient, custom } from 'viem'
import { eitherOf, patient } from '../src/rpc.ts'

/** a node that gives these answers one after the other, and says how often it was asked */
function node(...answers: (string | Error)[]) {
  let asked = 0
  const client = createPublicClient({ transport: patient(custom({
    request: async () => {
      const a = answers[Math.min(asked++, answers.length - 1)]
      if (a instanceof Error) throw a
      return a
    },
  }, { retryCount: 0 }), { wait: 1 }) })
  return { client, asked: () => asked }
}
const behind = Object.assign(new Error('unsupported block number 147576145'), { code: -32000 })
const refused = Object.assign(new Error('execution reverted'), { code: 3 })

test('a machine that lags behind is asked again', async () => {
  const n = node(behind, behind, '0x5')
  assert.equal(await n.client.getBalance({ address: '0x00000000000000000000000000000000000a11ce' }), 5n)
  assert.equal(n.asked(), 3)
})

test('one that stays behind is an error, not an endless wait', async () => {
  const n = node(behind)
  await assert.rejects(n.client.getBalance({ address: '0x00000000000000000000000000000000000a11ce' }))
  assert.equal(n.asked(), 4)
})

/** two nodes, and what each of them was asked */
function pair(first: (method: string) => Promise<unknown>) {
  const seen: [string[], string[]] = [[], []]
  const make = (i: 0 | 1, answer: (method: string) => Promise<unknown>) => custom({ request: ({ method }) => (seen[i].push(method), answer(method)) }, { retryCount: 0 })
  const client = createPublicClient({ transport: eitherOf(make(0, first), make(1, async () => '0x2'), { within: 20 }) })
  return { ask: () => client.getBalance({ address: '0x00000000000000000000000000000000000a11ce' }), seen }
}

test('where the first node cannot be reached, only the first question waits for it', async () => {
  const p = pair(() => new Promise(() => {}))
  assert.deepEqual(await Promise.all([p.ask(), p.ask()]), [2n, 2n])
  assert.equal(await p.ask(), 2n)
  assert.deepEqual(p.seen, [['eth_chainId'], ['eth_getBalance', 'eth_getBalance', 'eth_getBalance']])
})

test('a first node that answers is used, and the second only when it fails', async () => {
  const p = pair(async () => '0x1')
  assert.equal(await p.ask(), 1n)
  assert.deepEqual(p.seen[1], [])
  const q = pair(async m => { if (m !== 'eth_chainId') throw new Error('gone'); return '0x1' })
  assert.equal(await q.ask(), 2n)
})

test('a refusal by the contract is not taken to the second node', async () => {
  const p = pair(async m => { if (m !== 'eth_chainId') throw refused; return '0x1' })
  await assert.rejects(p.ask())
  assert.deepEqual(p.seen[1], [])
})

test('what the contract refuses is not asked twice', async () => {
  const n = node(refused, '0x5')
  await assert.rejects(n.client.getBalance({ address: '0x00000000000000000000000000000000000a11ce' }))
  assert.equal(n.asked(), 1)
})
