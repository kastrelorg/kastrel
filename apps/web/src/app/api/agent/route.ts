import { begin, connect, costOf, DEFAULT_LIMITS, lengthOf, mostOf, resume, setup, troubleOf, userLimits, WEB_PROMPT, WEB_TOOLS, type Deps, type Session, type TurnState } from '@kastrel/agent'
import { MAX_QUESTION, MAX_RESULT, MAX_RESULTS, type ChatAnswer, type ChatEvent, type ChatRequest, type ChatTrouble } from '../../../lib/chat-wire.ts'
import { duration } from '../../../lib/format.ts'
import { makeBudget } from '../../../lib/server/budget.ts'
import { thisWeek } from '../../../lib/server/calendar.ts'
import { ideaMessage, ideaOf, weigh } from '../../../lib/server/idea.ts'
import { ipOf, sameOrigin } from '../../../lib/server/origin.ts'
import { seal, unseal } from '../../../lib/server/sealed.ts'

/*
 * One step of Claude per request. The practice account lives in the browser, so every tool runs
 * there: this route validates the input, passes the call on, and gets the result in the next request.
 */

export const maxDuration = 120

const COINS = ['BTC', 'ETH', 'SOL', 'HYPE']
const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d']
const TOP_LEVEL = 2
const MAX_BODY = 2_500_000
/** past this many tokens a conversation costs more than it remembers */
const FULL_AT = 70_000
/** and past this many not even the turn it is in goes on */
const STOP_AT = 150_000
/** a step has to fit in maxDuration, or it is cut off before its cost is known */
const MAX_TOKENS = 8_000

const usd = (name: string, otherwise: number) => {
  const n = Number(process.env[name])
  return process.env[name] && n >= 0 ? n : otherwise
}
const budget = makeBudget({ dayUsd: usd('AGENT_DAY_USD', 15), visitorUsd: usd('AGENT_VISITOR_USD', 2), questionsPerHour: 40, atOnce: 2 })
const web = setup(WEB_PROMPT, WEB_TOOLS, 'low', MAX_TOKENS)
/** a picture full of small numbers, to be held against the market, takes more thought than a question */
const careful = setup(WEB_PROMPT, WEB_TOOLS, 'medium', MAX_TOKENS)
const PREFIX = JSON.stringify(web).length

/** tokens is how long it was after the last step */
type Kept = Session & { tokens?: number; shared?: boolean }

const refuse = (status: number, code: ChatTrouble) => Response.json({ code }, { status, headers: { 'cache-control': 'no-store' } })

function parse(raw: string): ChatRequest | null {
  let b: ChatRequest
  try {
    b = JSON.parse(raw) as ChatRequest
  } catch {
    return null
  }
  if (!b || typeof b !== 'object') return null
  if (!COINS.includes(b.coin) || !INTERVALS.includes(b.interval) || !Number.isInteger(b.level) || b.level < 0 || b.level > TOP_LEVEL) return null
  if (b.session !== undefined && typeof b.session !== 'string') return null
  if (b.limits !== undefined && !userLimits(b.limits)) return null
  const asks = typeof b.text === 'string' && b.text.trim().length > 0 && b.text.length <= MAX_QUESTION
  const answers = Array.isArray(b.answers) && b.answers.length > 0 && b.answers.length <= 40 && b.answers.every(a => a && typeof a.id === 'string')
  if (b.idea !== undefined) {
    const idea = ideaOf(b.idea)
    return idea && !b.answers && (asks || !b.text) ? { ...b, idea, session: undefined } : null
  }
  return asks !== answers ? b : null
}

/** The operator's own words to Claude, made here from checked values: nothing the visitor typed gets in. */
async function stateOf(b: ChatRequest): Promise<TurnState> {
  const l = userLimits(b.limits) ?? DEFAULT_LIMITS
  const state: TurnState = {
    level: b.level, market: `${b.coin}-PERP`, interval: b.interval, shared: !!b.idea,
    limits: `up to ${l.maxLeverage}x leverage, $${l.maxMarginPerTrade} margin per trade and ${l.maxOpenPositions} open positions; no new orders after losing $${l.dailyLossStop} in a day; the user approves every order and can change its numbers first`,
  }
  try {
    const now = Date.now()
    const next = (await thisWeek()).find(e => e.country === 'USD' && e.impact === 'high' && e.at > now && e.at - now < 24 * 3_600_000)
    if (next) state.nextRelease = `USD ${next.title} in ${duration(next.at - now)}${next.forecast ? `, forecast ${next.forecast.raw}` : ''}`
  } catch (e) {
    console.error(e)
    state.nextRelease = 'unknown, the calendar did not load here; get_calendar says more'
  }
  return state
}

/** Cuts what is too long, one by one and all together. */
function fit(answers: ChatAnswer[]): ChatAnswer[] {
  let room = MAX_RESULTS
  return answers.map(a => {
    const size = Buffer.byteLength(JSON.stringify(a.output ?? null))
    if (size > Math.min(room, MAX_RESULT)) return { id: a.id, output: 'The result was too long to send. Ask for less.', failed: true }
    room -= size
    return { id: a.id, output: a.output, failed: a.failed === true }
  })
}

export async function POST(req: Request) {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return refuse(503, 'off')
  if (!sameOrigin(req)) return refuse(403, 'bad_request')
  const raw = await req.text()
  const b = raw.length <= MAX_BODY ? parse(raw) : null
  if (!b) return refuse(400, 'bad_request')

  let session: Kept = { id: crypto.randomUUID(), account: 'web', messages: [], order: [], done: {}, pending: [], shared: !!b.idea }
  if (b.session) {
    let kept: Kept | null = null
    try {
      kept = unseal<Kept>(b.session, key)
    } catch (e) {
      console.error('chat session did not open', e)
    }
    // the browser starts over by itself when it hears "full"; this holds when it does not
    if (kept && (kept.tokens ?? 0) > (b.answers ? STOP_AT : FULL_AT)) kept = null
    // an old tab can still ask: the question starts over. Results without their conversation mean nothing.
    if (!kept && b.answers) return refuse(409, 'session')
    if (kept) session = kept
  } else if (b.answers) return refuse(409, 'session')

  const said = b.idea ? ideaMessage(b.idea, b.text?.trim() ?? '') : b.text?.trim()
  const answers = b.answers && fit(b.answers)
  const { bytes, pictures } = weigh([session.messages, answers ?? said])
  const place = budget.enter(ipOf(req), !!said, mostOf(PREFIX + bytes, MAX_TOKENS, pictures))
  if (typeof place === 'string') return refuse(429, place)

  const text = new TextEncoder()
  let open = true
  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (e: ChatEvent) => {
        if (open) out.enqueue(text.encode(`${JSON.stringify(e)}\n`))
      }
      let tokens = session.tokens ?? 0
      const deps: Deps = {
        client: connect(key), setup: session.shared ? careful : web, inBrowser: true, signal: req.signal,
        spent(u) {
          place.spend(costOf(u))
          tokens = lengthOf(u)
          // what the chat costs, for the server log; never who asked or what
          console.info(`chat step: ${tokens} tokens, ${u.cache_read_input_tokens ?? 0} cached, $${costOf(u).toFixed(4)}`)
        },
        emit(e) {
          if (e.type === 'text' || e.type === 'progress' || e.type === 'notice') send(e)
          else if (e.type === 'client_call') send({ ...e, input: e.input as Record<string, unknown> })
        },
        limits: async () => { throw new Error('limits live in the browser') },
        view: async () => { throw new Error('the account lives in the browser') },
        runServer: async name => { throw new Error(`${name} runs in the browser`) },
        runGated: async name => { throw new Error(`${name} runs in the browser`) },
        journal: async () => {},
        save: async () => {},
      }
      try {
        const how = said ? await begin(session, deps, said, await stateOf(b)) : await resume(session, deps, answers!)
        send({ type: 'end', session: seal({ ...session, tokens }, key), waiting: how === 'waiting', full: tokens > FULL_AT })
      } catch (e) {
        const code = troubleOf(e)
        if (code !== 'gone') {
          console.error('chat step failed', e)
          send({ type: 'error', code })
        }
      } finally {
        place.leave()
        open = false
        try {
          out.close()
        } catch {
          // the browser left first
        }
      }
    },
    // the reader left. The step runs to its end, so its cost is counted, and says nothing more.
    cancel() {
      open = false
    },
  })
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } })
}
