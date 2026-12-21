import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage, BetaMessageParam, BetaToolResultBlockParam, BetaToolUseBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { authorize, type AccountView, type Decision, type Limits } from './policy.ts'
import { SYSTEM_PROMPT, stateMessage, type TurnState } from './prompt.ts'
import { toApiTools, toolByName } from './tools.ts'
import { validate } from './validate.ts'

/*
 * Manual tool loop rather than the SDK runner: some calls must wait for the browser to animate them,
 * others for the user to approve, and both can take longer than one HTTP request. A turn that hits
 * one of those is saved and picked up again by resume().
 *
 * Claude is called on events (a user message, an alert crossing, a position nearing liquidation,
 * a fill), never on a timer. That keeps cost proportional to what actually happens.
 */

export const MODEL = 'claude-opus-5-5'
const MAX_STEPS = 12
const API_TOOLS = toApiTools()

export interface PendingCall {
  id: string
  name: string
  input: Record<string, unknown>
  waitFor: 'client' | 'approval'
}

export interface Session {
  id: string
  account: string
  messages: BetaMessageParam[]
  /** tool_use ids of the last assistant turn, in order, so results go back in the same order */
  order: string[]
  /** results already settled for that turn */
  done: Record<string, BetaToolResultBlockParam>
  pending: PendingCall[]
}

export type AgentEvent =
  | { type: 'text'; delta: string }
  | { type: 'client_call'; id: string; name: string; input: unknown }
  | { type: 'approval'; id: string; name: string; input: unknown; reason: string }
  | { type: 'notice'; message: string }
  | { type: 'done'; stop: string }

export interface JournalEntry {
  session: string
  account: string
  tool: string
  input: unknown
  decision: Decision | { kind: 'invalid'; errors: string[] } | { kind: 'approved' } | { kind: 'declined' }
  result?: unknown
  at: number
}

export interface Deps {
  client: Anthropic
  limits(account: string): Promise<Limits>
  view(account: string): Promise<AccountView>
  /** read-only tools: market data, structure scan, account, wallet, KOL feed, alerts */
  runServer(account: string, name: string, input: Record<string, unknown>): Promise<unknown>
  /**
   * Position and order changes go through the paper engine's single writer and its bot guards.
   * wallet_swap is signed by the agent's operator key and sent to the user's wallet contract.
   */
  runGated(account: string, name: string, input: Record<string, unknown>): Promise<unknown>
  journal(entry: JournalEntry): Promise<void>
  /** streamed to the browser over SSE */
  emit(e: AgentEvent): void
  save(s: Session): Promise<void>
}

const result = (id: string, content: unknown, isError = false): BetaToolResultBlockParam => ({
  type: 'tool_result',
  tool_use_id: id,
  content: typeof content === 'string' ? content : JSON.stringify(content),
  ...(isError ? { is_error: true } : {}),
})

/** Start a turn from a user message or an event. The state rides in a system message, so the cached prefix stays intact. */
export async function begin(s: Session, deps: Deps, text: string | null, state: TurnState): Promise<'done' | 'waiting'> {
  s.messages.push({ role: 'user', content: text ?? '(No message. You were woken by the event below.)' })
  s.messages.push({ role: 'system', content: stateMessage(state) })
  return run(s, deps)
}

export async function run(s: Session, deps: Deps): Promise<'done' | 'waiting'> {
  let retries = 0
  for (let step = 0; step < MAX_STEPS; step++) {
    const stream = deps.client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      tools: API_TOOLS,
      messages: s.messages,
    })
    stream.on('text', delta => deps.emit({ type: 'text', delta }))

    let msg: BetaMessage
    try {
      msg = await stream.finalMessage()
      retries = 0
    } catch (err) {
      // unparseable tool input or a dropped connection: re-issue; API errors are real and go up
      if (err instanceof Anthropic.APIError || retries++ >= 2) throw err
      continue
    }

    if (msg.stop_reason === 'refusal') {
      // a refused turn can end mid tool call, so none of it is kept or run. A system message must be
      // followed by an assistant turn, so the state message of this turn goes too; the next turn sends a fresh one.
      while (s.messages.at(-1)?.role === 'system') s.messages.pop()
      deps.emit({ type: 'notice', message: 'Kastrel declined this request.' })
      deps.emit({ type: 'done', stop: 'refusal' })
      await deps.save(s)
      return 'done'
    }

    // the full content goes back unedited: thinking and fallback blocks included
    s.messages.push({ role: 'assistant', content: msg.content })
    if (msg.stop_reason === 'pause_turn') continue

    const calls = msg.content.filter((b): b is BetaToolUseBlock => b.type === 'tool_use')
    if (!calls.length) {
      deps.emit({ type: 'done', stop: msg.stop_reason ?? 'end_turn' })
      await deps.save(s)
      return 'done'
    }
    if (msg.stop_reason === 'max_tokens') {
      // the last tool input may be cut short and still parse; never act on it
      s.messages.push({ role: 'user', content: calls.map(c => result(c.id, 'Output was cut off before this call finished. Nothing was run.', true)) })
      continue
    }

    s.order = calls.map(c => c.id)
    s.done = {}
    s.pending = []
    const [limits, view] = await Promise.all([deps.limits(s.account), deps.view(s.account)])

    for (const call of calls) {
      const input = call.input as Record<string, unknown>
      const def = toolByName.get(call.name)
      if (!def) {
        s.done[call.id] = result(call.id, `Unknown tool ${call.name}.`, true)
        continue
      }
      const errors = validate(def.input_schema, input)
      if (errors.length) {
        await deps.journal({ session: s.id, account: s.account, tool: call.name, input, decision: { kind: 'invalid', errors }, at: Date.now() })
        s.done[call.id] = result(call.id, { INVALID_INPUT: errors }, true)
        continue
      }
      const decision = authorize(def, input, limits, view)
      await deps.journal({ session: s.id, account: s.account, tool: call.name, input, decision, at: Date.now() })

      if (decision.kind === 'deny') {
        s.done[call.id] = result(call.id, `Denied: ${decision.reason}.`, true)
      } else if (decision.kind === 'ask') {
        s.pending.push({ id: call.id, name: call.name, input, waitFor: 'approval' })
        deps.emit({ type: 'approval', id: call.id, name: call.name, input, reason: decision.reason })
      } else if (def.runs === 'client') {
        s.pending.push({ id: call.id, name: call.name, input, waitFor: 'client' })
        deps.emit({ type: 'client_call', id: call.id, name: call.name, input })
      } else {
        s.done[call.id] = await execute(deps, s.account, call.id, def.runs, call.name, input)
      }
    }

    if (s.pending.length) {
      await deps.save(s)
      return 'waiting'
    }
    flush(s)
  }
  deps.emit({ type: 'notice', message: 'Stopped after too many steps in one turn.' })
  deps.emit({ type: 'done', stop: 'step_limit' })
  await deps.save(s)
  return 'done'
}

async function execute(deps: Deps, account: string, id: string, runs: string, name: string, input: Record<string, unknown>) {
  try {
    const out = runs === 'server' ? await deps.runServer(account, name, input) : await deps.runGated(account, name, input)
    return result(id, out ?? 'ok')
  } catch (err) {
    // the engine's own rejections (bot guards, stale quote, liquidation-side stop) are reported, not thrown
    return result(id, `Failed: ${err instanceof Error ? err.message : String(err)}`, true)
  }
}

/** All results of a turn go back in one user message, in the order the calls were made. */
function flush(s: Session) {
  s.messages.push({ role: 'user', content: s.order.map(id => s.done[id]) })
  s.order = []
  s.done = {}
  s.pending = []
}

export interface Answer {
  id: string
  /** what the browser reports after animating a client call */
  output?: unknown
  /** the user's tap on an approval card */
  approved?: boolean
}

/**
 * Called by the authenticated route that belongs to the session owner. Pending ids are single-use:
 * once answered they leave the list, so a replayed approval does nothing.
 */
export async function resume(s: Session, deps: Deps, answers: Answer[]): Promise<'done' | 'waiting'> {
  const byId = new Map(answers.map(a => [a.id, a]))
  if (!s.pending.some(p => byId.has(p.id))) return s.pending.length ? 'waiting' : 'done'
  const still: PendingCall[] = []
  // limits may have changed while the card sat there, or the kill switch was hit, so decide again
  const [limits, view] = await Promise.all([deps.limits(s.account), deps.view(s.account)])

  for (const p of s.pending) {
    const a = byId.get(p.id)
    if (!a) {
      still.push(p)
      continue
    }
    if (p.waitFor === 'client') {
      s.done[p.id] = result(p.id, a.output ?? 'done')
      continue
    }
    if (!a.approved) {
      await deps.journal({ session: s.id, account: s.account, tool: p.name, input: p.input, decision: { kind: 'declined' }, at: Date.now() })
      s.done[p.id] = result(p.id, 'The user declined.', true)
      continue
    }
    const again = authorize(toolByName.get(p.name)!, p.input, limits, view)
    if (again.kind === 'deny') {
      s.done[p.id] = result(p.id, `Denied after approval: ${again.reason}.`, true)
      continue
    }
    await deps.journal({ session: s.id, account: s.account, tool: p.name, input: p.input, decision: { kind: 'approved' }, at: Date.now() })
    s.done[p.id] = await execute(deps, s.account, p.id, 'gated', p.name, p.input)
  }

  s.pending = still
  if (still.length) {
    await deps.save(s)
    return 'waiting'
  }
  flush(s)
  return run(s, deps)
}
