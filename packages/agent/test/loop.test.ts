import { test } from 'node:test'
import assert from 'node:assert/strict'
import type Anthropic from '@anthropic-ai/sdk'
import { begin, resume, type AgentEvent, type Deps, type JournalEntry, type Session } from '../src/loop.ts'
import { DEFAULT_LIMITS, type Limits } from '../src/policy.ts'

type Block = Record<string, unknown>
const reply = (stop_reason: string, ...content: Block[]) => ({ role: 'assistant', content, stop_reason })
const use = (id: string, name: string, input: Block) => ({ type: 'tool_use', id, name, input })

function harness(replies: ReturnType<typeof reply>[], limits: Limits = { ...DEFAULT_LIMITS }) {
  const requests: { messages: { role: string; content: unknown }[] }[] = []
  const events: AgentEvent[] = []
  const journal: JournalEntry[] = []
  const gated: string[] = []
  const client = {
    beta: {
      messages: {
        stream(body: { messages: unknown[] }) {
          requests.push(structuredClone(body) as never)
          const msg = replies.shift()
          return { on() { return this }, finalMessage: async () => msg }
        },
      },
    },
  } as unknown as Anthropic
  const deps: Deps = {
    client,
    limits: async () => limits,
    view: async () => ({ positions: [], orders: [], realizedToday: 0 }),
    runServer: async (_a, name) => ({ from: name }),
    runGated: async (_a, name) => { gated.push(name); return { filled: true } },
    journal: async e => { journal.push(e) },
    emit: e => { events.push(e) },
    save: async () => {},
  }
  const session: Session = { id: 's1', account: 'acc', messages: [], order: [], done: {}, pending: [] }
  return { deps, session, requests, events, journal, gated, limits }
}

const state = { level: 2, limits: 'max 20x', market: 'BTC-PERP', interval: '15m' }
const order = { market: 'BTC-PERP', side: 'long', type: 'market', margin: 100, leverage: 10, stop_loss: 60000, confidence: 0.8, thesis: 'x' }
const draw = { kind: 'level', points: [{ time: 1, price: 64000 }], label: 'Support', tone: 'support', basis: 'sr_3' }

test('a turn waits on the browser and the user, then resumes with every result in order', async () => {
  const h = harness([
    reply('tool_use', { type: 'text', text: 'Looking.' }, use('a', 'get_candles', { market: 'BTC-PERP', interval: '15m', limit: 100 }), use('b', 'draw_on_chart', draw), use('c', 'propose_order', order)),
    reply('end_turn', { type: 'text', text: 'Done.' }),
  ])
  assert.equal(await begin(h.session, h.deps, 'long BTC?', state), 'waiting')
  assert.deepEqual(h.session.pending.map(p => [p.id, p.waitFor]), [['b', 'client'], ['c', 'approval']])
  assert.deepEqual(h.events.map(e => e.type), ['client_call', 'approval'])
  assert.equal(h.gated.length, 0)

  // the browser answers first; still waiting on the tap
  assert.equal(await resume(h.session, h.deps, [{ id: 'b', output: { drawn: 'd1' } }]), 'waiting')
  assert.equal(await resume(h.session, h.deps, [{ id: 'c', approved: true }]), 'done')
  assert.deepEqual(h.gated, ['propose_order'])

  const second = h.requests[1].messages
  assert.deepEqual(second.map(m => m.role), ['user', 'system', 'assistant', 'user'])
  const results = second[3].content as { tool_use_id: string; is_error?: boolean }[]
  assert.deepEqual(results.map(r => r.tool_use_id), ['a', 'b', 'c'])
  assert.ok(results.every(r => !r.is_error))
  assert.deepEqual(h.journal.map(j => j.decision.kind), ['allow', 'allow', 'ask', 'approved'])
})

test('a replayed approval does nothing', async () => {
  const h = harness([reply('tool_use', use('c', 'propose_order', order)), reply('end_turn', { type: 'text', text: 'ok' })])
  await begin(h.session, h.deps, 'go', state)
  await resume(h.session, h.deps, [{ id: 'c', approved: true }])
  await resume(h.session, h.deps, [{ id: 'c', approved: true }])
  assert.deepEqual(h.gated, ['propose_order'])
})

test('approval is checked again: a kill switch hit while the card was open wins', async () => {
  const h = harness([reply('tool_use', use('c', 'propose_order', order)), reply('end_turn', { type: 'text', text: 'ok' })])
  await begin(h.session, h.deps, 'go', state)
  h.limits.killSwitch = true
  await resume(h.session, h.deps, [{ id: 'c', approved: true }])
  assert.equal(h.gated.length, 0)
  const r = (h.requests[1].messages.at(-1)!.content as { content: string; is_error: boolean }[])[0]
  assert.equal(r.is_error, true)
  assert.match(r.content, /kill_switch/)
})

test('invalid input never runs and is reported back', async () => {
  const h = harness([reply('tool_use', use('c', 'propose_order', { ...order, leverage: 9000 })), reply('end_turn', { type: 'text', text: 'ok' })])
  assert.equal(await begin(h.session, h.deps, 'go', state), 'done')
  assert.equal(h.gated.length, 0)
  const r = (h.requests[1].messages.at(-1)!.content as { content: string }[])[0]
  assert.match(r.content, /INVALID_INPUT/)
})

test('a refusal keeps nothing and leaves the history valid for the next turn', async () => {
  const h = harness([reply('refusal', use('x', 'get_account', {})), reply('end_turn', { type: 'text', text: 'hi' })])
  assert.equal(await begin(h.session, h.deps, 'something', state), 'done')
  assert.deepEqual(h.session.messages.map(m => m.role), ['user'])
  await begin(h.session, h.deps, 'hello', state)
  assert.deepEqual(h.requests[1].messages.map(m => m.role), ['user', 'user', 'system'])
})

test('tool calls cut off at max_tokens are not run', async () => {
  const h = harness([reply('max_tokens', use('c', 'propose_order', order)), reply('end_turn', { type: 'text', text: 'ok' })])
  await begin(h.session, h.deps, 'go', { ...state, level: 3 })
  assert.equal(h.gated.length, 0)
  assert.match((h.requests[1].messages.at(-1)!.content as { content: string }[])[0].content, /cut off/)
})
