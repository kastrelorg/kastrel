import { userLimits } from '@kastrel/agent/policy'
import { toolByName } from '@kastrel/agent/tools'
import { DOING, runTool } from './agent-tools.ts'
import { appendTo, cursor, doing, limits, row, startTurn } from './agent.ts'
import { MAX_RESULT, type ChatAnswer, type ChatEvent, type ChatRequest, type ChatTrouble, type SharedIdea } from './chat-wire.ts'
import { view } from './view.ts'

/*
 * The chat with Claude, from the browser's side: send a question, show the words as they arrive,
 * do what it asks for, send back what happened, until it is done.
 */

/** The conversation, signed by the server. Gone after a reload, like the log on screen. */
let session: string | undefined
let startFresh = false

export const forget = () => { session = undefined }

type Call = Extract<ChatEvent, { type: 'client_call' }>
class Trouble extends Error {
  code: ChatTrouble
  constructor(code: ChatTrouble) {
    super(code)
    this.code = code
  }
}

async function* lines(res: Response): AsyncGenerator<ChatEvent> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const parts = (rest + value).split('\n')
    rest = parts.pop()!
    for (const p of parts) if (p) yield JSON.parse(p) as ChatEvent
  }
  if (rest) yield JSON.parse(rest) as ChatEvent
}

type Said = Pick<ChatRequest, 'text' | 'answers' | 'idea'>

async function post(body: Said, signal: AbortSignal): Promise<Response> {
  const { coin, interval } = view.get()
  const l = limits.get()
  const req: ChatRequest = { ...body, session, coin, interval, level: l.level, limits: userLimits(l) ?? undefined }
  const res = await fetch('/api/agent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal })
  if (res.ok && res.body) return res
  const code = await res.json().then((x: { code?: ChatTrouble }) => x.code, () => undefined)
  throw new Trouble(code ?? 'failed')
}

/** Words arrive in small pieces many times a second; the screen gets them in batches it can keep up with. */
function writer(here: () => boolean) {
  let id: number | null = null
  let held = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (!held || !here()) return
    if (id === null) id = row('say', held.trimStart())
    else appendTo(id, held)
    held = ''
  }
  return {
    add(s: string) {
      if (id === null && !(held + s).trim()) return
      held += s
      timer ??= setTimeout(flush, 60)
    },
    /** the next words start a new line in the log */
    end() {
      flush()
      id = null
      held = ''
    },
  }
}

const cut = (r: { output: unknown; failed?: boolean }): { output: unknown; failed?: boolean } =>
  JSON.stringify(r.output ?? null).length > MAX_RESULT ? { output: 'That was too long to send. Ask for less.', failed: true } : r

async function runAll(calls: Call[], here: () => boolean, shared: boolean): Promise<ChatAnswer[]> {
  // reads do not wait for each other; what happens on screen goes one by one, so the user can follow it
  const isRead = (c: Call) => toolByName.get(c.name)?.runs === 'server'
  const reads = new Map(calls.filter(isRead).map(c => [c.id, runTool(c.name, c.input, here, shared)]))
  const out: ChatAnswer[] = []
  for (const c of calls) {
    doing.set(DOING[c.name] ?? null)
    const r = here() ? await (reads.get(c.id) ?? runTool(c.name, c.input, here, shared)) : { output: 'The user stopped this.', failed: true }
    out.push({ id: c.id, ...cut(r) })
  }
  return out
}

/**
 * Answers one question. Returns why not when nothing could be answered at all, so the caller can fall
 * back to the rules. A failure halfway is said here instead: part of the answer is already on screen.
 * With an analysis by somebody else it starts a new conversation: the pictures travel along with every step.
 */
export async function chat(question: string, idea?: SharedIdea): Promise<ChatTrouble | null> {
  const stop = new AbortController()
  const turn = startTurn(() => stop.abort())
  const { here } = turn
  const write = writer(here)
  let shown = false
  if (startFresh || idea) {
    session = undefined
    startFresh = false
    if (!idea) row('act', 'That conversation got long, so I start a new one here. My notes are still on the chart.')
  }
  try {
    let body: Said = { text: question || undefined, idea }
    for (;;) {
      doing.set(body.idea ? 'Looking at it' : 'Thinking')
      const calls: Call[] = []
      let waiting = false
      let ended = false
      for await (const e of lines(await post(body, stop.signal))) {
        if (!here()) return null
        if (e.type === 'text') {
          if (e.delta.trim()) doing.set(null)
          write.add(e.delta)
          shown = true
        } else if (e.type === 'progress') {
          write.end()
          row('act', e.text)
          shown = true
        } else if (e.type === 'notice') {
          write.end()
          row('say', e.message)
          shown = true
        } else if (e.type === 'client_call') calls.push(e)
        else if (e.type === 'error') throw new Trouble(e.code)
        else {
          session = e.session
          startFresh = e.full
          waiting = e.waiting
          ended = true
        }
      }
      write.end()
      if (!ended) throw new Trouble('failed')
      if (!waiting) return null
      const answers = await runAll(calls, here, !!idea)
      cursor.set(null)
      if (!here()) return null
      shown = true
      body = { answers }
    }
  } catch (e) {
    if (!here()) return null
    write.end()
    const code = e instanceof Trouble ? e.code : 'failed'
    if (!(e instanceof Trouble)) console.error(e)
    if (code === 'session') forget()
    if (!shown) return code
    row('say', SORRY[code] ?? 'I lost the connection halfway. Ask me again.')
    return null
  } finally {
    turn.end()
  }
}

export const SORRY: Partial<Record<ChatTrouble, string>> = {
  budget: 'The chat has used up its budget for today.',
  your_budget: 'You have used up your share of the chat for today.',
  too_fast: 'That is a lot of questions in one hour.',
  too_many: 'Another tab is still waiting for an answer.',
  busy: 'Claude is busy right now.',
}
