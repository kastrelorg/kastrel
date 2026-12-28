import type { XPost } from '../../../lib/chat-wire.ts'
import { sourceOf } from '../../../lib/idea-link.ts'
import { makeBudget } from '../../../lib/server/budget.ts'
import { ipOf, sameOrigin } from '../../../lib/server/origin.ts'
import { POST_USD, readPost } from '../../../lib/server/x-post.ts'

/** What a post on X says, for a link the user pasted. TradingView needs no route: its pictures load in the browser. */

const budget = makeBudget({ dayUsd: 1, visitorUsd: 0.1, questionsPerHour: 30, atOnce: 3 })
const seen = new Map<string, XPost>()
const KEEP = 300

const say = (status: number, body: object) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

export async function POST(req: Request) {
  if (!sameOrigin(req)) return say(403, { code: 'bad_request' })
  const body = await req.json().catch(() => null) as { link?: unknown } | null
  const post = typeof body?.link === 'string' && body.link.length < 300 ? sourceOf(body.link)?.found : undefined
  if (post?.from !== 'x') return say(400, { code: 'bad_request' })

  const known = seen.get(post.id)
  if (known) return say(200, known)

  const ip = ipOf(req)
  let key = process.env.X_BEARER_TOKEN || undefined
  let place = budget.enter(ip, true, key ? POST_USD : 0)
  if (place === 'budget' || place === 'your_budget') {
    key = undefined
    place = budget.enter(ip, true)
  }
  if (typeof place === 'string') return say(429, { code: 'too_fast' })
  const { spend, leave } = place
  try {
    const got = await readPost(post, key, () => spend(POST_USD))
    if (!got) return say(404, { code: 'gone' })
    if (seen.size >= KEEP) seen.delete(seen.keys().next().value!)
    seen.set(post.id, got)
    return say(200, got)
  } catch (e) {
    console.error('post on X not read', e)
    return say(502, { code: 'failed' })
  } finally {
    leave()
  }
}
