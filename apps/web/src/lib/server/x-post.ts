import type { XPost } from '../chat-wire.ts'

/*
 * One post on X, by the two ways X offers. The API gives the text and the pictures, for a key and half a
 * cent a post. The embed service is free and needs no key, but only gives the text: then the user adds
 * the picture. X asks everything else to stay out, so there is no third way.
 */

export type Get = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Price of one post read on the API, in USD. */
export const POST_USD = 0.005

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: ', ', ndash: '-', hellip: '...' }
const decode = (s: string) => s.replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|([a-z]+));/gi, (all, dec, hex, name) =>
  (name ? ENTITY[name.toLowerCase()] ?? all : String.fromCodePoint(Math.min(parseInt(dec ?? hex, dec ? 10 : 16), 0x10ffff))))
/** X puts a short link to the pictures at the end of the text. */
const PICTURE_LINK = /\s*(?:https?:\/\/)?pic\.(?:x|twitter)\.com\/\w+/g
const tidy = (s: string) => s.replace(PICTURE_LINK, '').replace(/\s*https:\/\/t\.co\/\w+\s*$/, '').trim().slice(0, 2000)

export function fromEmbed(raw: unknown): XPost {
  const { html, author_url } = raw as { html?: unknown; author_url?: unknown }
  if (typeof html !== 'string') throw new Error('oembed: no html')
  const body = /<p[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1]
  if (body === undefined) throw new Error('oembed: no text in the html')
  const text = decode(body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
  return { by: /\/(\w{1,15})$/.exec(String(author_url))?.[1], words: tidy(text), pictures: [], held: text.search(PICTURE_LINK) >= 0 }
}

export function fromApi(raw: unknown, by?: string): XPost | null {
  const { data, includes } = raw as { data?: { text?: string; note_tweet?: { text?: string } }; includes?: { media?: { type?: string; url?: string }[] } }
  // a post that is gone or private comes back as a success without data
  if (!data) return null
  const pictures = (includes?.media ?? []).flatMap(m => (m.type === 'photo' && m.url?.startsWith('https://pbs.twimg.com/media/') ? [`${m.url}?name=large`] : []))
  return { by, words: tidy(decode(data.note_tweet?.text ?? data.text ?? '')), pictures, held: false }
}

/** Null when there is no such post, or not for everyone. */
export async function readPost(p: { id: string; link: string; name?: string }, key: string | undefined, paid: () => void, get: Get = fetch): Promise<XPost | null> {
  const ask = (url: string, headers: Record<string, string> = {}) => get(url, { headers, signal: AbortSignal.timeout(8000) })
  if (key) {
    const r = await ask(`https://api.x.com/2/tweets/${p.id}?tweet.fields=note_tweet&expansions=attachments.media_keys&media.fields=type,url`, { authorization: `Bearer ${key}` })
    if (r.ok) {
      paid()
      return fromApi(await r.json(), p.name)
    }
    // no credit left or a bad key: the words alone are still better than nothing
    console.error(`x api ${r.status}, using the embed instead`)
  }
  const r = await ask(`https://publish.x.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(p.link)}`)
  if (r.status === 404 || r.status === 403) return null
  if (!r.ok) throw new Error(`oembed ${r.status}`)
  return fromEmbed(await r.json())
}
