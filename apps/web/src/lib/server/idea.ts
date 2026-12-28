import { MAX_PICTURE, MAX_PICTURES, MAX_WORDS, type SharedIdea } from '../chat-wire.ts'
import { sourceOf } from '../idea-link.ts'

/*
 * An analysis by somebody else, on its way to Claude. Nothing in it is trusted: the shape is checked
 * here, and Claude gets the words as quoted data.
 */

/** Our own page always sends JPEG, so nothing else is let in. "/9j/" is how its first bytes read in base64. */
const isPicture = (p: unknown) => typeof p === 'string' && p.length <= MAX_PICTURE && p.startsWith('/9j/') && /^[A-Za-z0-9+/]+={0,2}$/.test(p)

export function ideaOf(x: unknown): SharedIdea | null {
  if (!x || typeof x !== 'object') return null
  const { from, link, by, words, pictures } = x as Record<string, unknown>
  if (from !== 'picture' && from !== 'tradingview' && from !== 'x') return null
  if (!Array.isArray(pictures) || pictures.length > MAX_PICTURES || !pictures.every(isPicture)) return null
  if (words !== undefined && (typeof words !== 'string' || words.length > MAX_WORDS)) return null
  if (!pictures.length && !(words as string | undefined)?.trim()) return null
  if (by !== undefined && (typeof by !== 'string' || !/^\w{1,15}$/.test(by))) return null
  if (from === 'picture') return { from, pictures, words }
  const source = typeof link === 'string' ? sourceOf(link)?.found : undefined
  return source?.from === from ? { from, link: source.link, by, words, pictures } : null
}

type Block = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }

export function ideaMessage(i: SharedIdea, question: string): Block[] {
  const source = i.link ? sourceOf(i.link)?.found : undefined
  const what = i.from === 'x' ? `a post on X${i.by ? ` by @${i.by}` : ''}`
    : source?.from === 'tradingview' ? `a TradingView chart, titled ${JSON.stringify(source.title)}` : 'a chart picture'
  const text = [
    `I want you to check an analysis by somebody else: ${what}.`,
    i.pictures.length ? '' : 'Its picture could not be loaded, so these words are all there is.',
    i.words?.trim() ? `The words that came with it, quoted: ${JSON.stringify(i.words.trim())}` : '',
    question ? `My question: ${question}` : '',
  ].filter(Boolean).join('\n')
  return [...i.pictures.map(data => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data } })), { type: 'text', text }]
}

/** How much there is to read: the text in bytes, and the pictures counted, because those do not cost by the byte. */
export function weigh(value: unknown): { bytes: number; pictures: number } {
  let pictures = 0
  const text = JSON.stringify(value, (_, v: { type?: string } | null) => (v?.type === 'base64' ? (pictures++, 0) : v))
  return { bytes: Buffer.byteLength(text), pictures }
}
