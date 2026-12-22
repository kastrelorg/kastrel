import { begin, connect, costOf, DEFAULT_LIMITS, lengthOf, resume, setup, troubleOf, WEB_PROMPT, WEB_TOOLS, type Deps, type Session, type TurnState } from '@kastrel/agent'
import { MAX_QUESTION, MAX_RESULT, type ChatAnswer, type ChatEvent, type ChatRequest, type ChatTrouble } from '../../../lib/chat-wire.ts'
import { duration } from '../../../lib/format.ts'
import { makeBudget } from '../../../lib/server/budget.ts'
import { thisWeek } from '../../../lib/server/calendar.ts'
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

const usd = (name: string, otherwise: number) => {
  const n = Number(process.env[name])
  return process.env[name] && n >= 0 ? n : otherwise
}
const budget = makeBudget({ dayUsd: usd('AGENT_DAY_USD', 15), visitorUsd: usd('AGENT_VISITOR_USD', 2), questionsPerHour: 40, atOnce: 2 })
const web = setup(WEB_PROMPT, WEB_TOOLS, 'low')

const refuse = (status: number, code: ChatTrouble) => Response.json({ code }, { status, headers: { 'cache-control': 'no-store' } })

/** Only our own pages: a browser always sends its origin with a POST. */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin')
  try {
    return !!origin && new URL(origin).host === req.headers.get('host')
  } catch {
    return false
  }
}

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
  const asks = typeof b.text === 'string' && b.text.trim().length > 0 && b.text.length <= MAX_QUESTION
  const answers = Array.isArray(b.answers) && b.answers.length > 0 && b.answers.length <= 40 && b.answers.every(a => a && typeof a.id === 'string')
  return asks !== answers ? b : null
}

/** The operator's own words to Claude, made here from checked values: nothing the visitor typed gets in. */
async function stateOf(b: ChatRequest): Promise<TurnState> {
  const l = DEFAULT_LIMITS
  const state: TurnState = {
    level: b.level, market: `${b.coin}-PERP`, interval: b.interval,
    limits: `up to ${l.maxLeverage}x leverage, $${l.maxMarginPerTrade} margin per trade and ${l.maxOpenPositions} open positions; no new orders after losing $${l.dailyLossStop} in a day; the user approves every order`,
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

const trim = (a: ChatAnswer): ChatAnswer =>
  JSON.stringify(a.output ?? null).length > MAX_RESULT ? { id: a.id, output: 'The result was too long to send. Ask for less.', failed: true } : { id: a.id, output: a.output, failed: a.failed === true }

export async function POST(req: Request) {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return refuse(503, 'off')
  if (!sameOrigin(req)) return refuse(403, 'bad_request')
  const raw = await req.text()
  const b = raw.length <= MAX_BODY ? parse(raw) : null
  if (!b) return refuse(400, 'bad_request')

  let session: Session = { id: crypto.randomUUID(), account: 'web', messages: [], order: [], done: {}, pending: [] }
  if (b.session) {
    let kept: Session | null = null
    try {
      kept = unseal<Session>(b.session, key)
    } catch (e) {
      console.error('chat session did not open', e)
    }
    // an old tab can still ask: the question starts over. Results without their conversation mean nothing.
    if (!kept && b.answers) return refuse(409, 'session')
    if (kept) session = kept
  } else if (b.answers) return refuse(409, 'session')

  const ip = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local'
  const no = budget.enter(ip, !!b.text)
  if (no) return refuse(429, no)

  const text = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      let open = true
      const send = (e: ChatEvent) => {
        if (open) out.enqueue(text.encode(`${JSON.stringify(e)}\n`))
      }
      let tokens = 0
      const deps: Deps = {
        client: connect(key), setup: web, inBrowser: true, signal: req.signal,
        spent(u) {
          budget.spend(ip, costOf(u))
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
        const how = b.text ? await begin(session, deps, b.text.trim(), await stateOf(b)) : await resume(session, deps, b.answers!.map(trim))
        send({ type: 'end', session: seal(session, key), waiting: how === 'waiting', full: tokens > FULL_AT })
      } catch (e) {
        const code = troubleOf(e)
        if (code !== 'gone') {
          console.error('chat step failed', e)
          send({ type: 'error', code })
        }
      } finally {
        budget.leave(ip)
        open = false
        try {
          out.close()
        } catch {
          // the browser left first
        }
      }
    },
  })
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } })
}
