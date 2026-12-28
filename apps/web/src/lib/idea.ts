import { access } from './account.ts'
import { helpOpen, limits, row, stopRun } from './agent.ts'
import { MAX_PICTURE, MAX_PICTURES, type XPost } from './chat-wire.ts'
import { sourceOf, type Source } from './idea-link.ts'
import { signal } from './signal.ts'

/*
 * Somebody else's analysis, on its way into the chat: a picture the user has, or a link to one. The
 * picture is drawn anew before it leaves this browser. That makes it small enough to send, and drops
 * what a phone writes into its photos, such as where they were taken.
 */

export interface Draft {
  link: string
  source?: Source
  by?: string
  words?: string
  /** data URLs of JPEGs, as they will be sent */
  pictures: string[]
  question: string
  loading: boolean
  /** what is still missing, and how to get it */
  hint?: string
  problem?: string
}

const EMPTY: Draft = { link: '', pictures: [], question: '', loading: false }
export const draft = signal<Draft | null>(null)
const change = (c: Partial<Draft>) => draft.update(d => d && { ...d, ...c })

/** Goes up whenever the form is about something else, so a slow download cannot land in the next one. */
let round = 0
export function openDraft() {
  helpOpen.set(false)
  if (!draft.get()) draft.set(EMPTY)
}
export function closeDraft() {
  round++
  draft.set(null)
}

// ---- pictures

const MAX_SIDE = 2000
const MIN_SIDE = 160
const HEAD = 'data:image/jpeg;base64,'

class Unreadable extends Error {}

async function redraw(file: Blob): Promise<string> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Unreadable('I cannot open that as a picture. PNG, JPG and WebP work.')
  })
  try {
    const { width, height } = image
    if (Math.min(width, height) < MIN_SIDE) throw new Unreadable('That picture is too small to read the prices on it.')
    const canvas = document.createElement('canvas')
    const pen = canvas.getContext('2d')
    if (!pen) throw new Error('no canvas')
    for (let scale = Math.min(1, MAX_SIDE / Math.max(width, height)); ; scale *= 0.8) {
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
      // JPEG has no transparency, and dark text on black would be lost
      pen.fillStyle = '#fff'
      pen.fillRect(0, 0, canvas.width, canvas.height)
      pen.drawImage(image, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/jpeg', 0.88)
      if (url.length - HEAD.length <= MAX_PICTURE) return url
    }
  } finally {
    image.close()
  }
}

export async function addFiles(files: Iterable<File>) {
  const list = [...files].slice(0, MAX_PICTURES)
  if (!list.length) return
  openDraft()
  const mine = round
  change({ loading: true, problem: undefined })
  try {
    const got = await Promise.all(list.map(redraw))
    if (mine !== round) return
    // the newest stay when there are too many
    draft.update(d => d && { ...d, loading: false, hint: undefined, pictures: [...d.pictures, ...got].slice(-MAX_PICTURES) })
  } catch (e) {
    if (mine !== round) return
    if (!(e instanceof Unreadable)) console.error(e)
    change({ loading: false, problem: e instanceof Unreadable ? e.message : 'That picture did not load. Try another one.' })
  }
}

export const dropPicture = (i: number) => draft.update(d => d && { ...d, pictures: d.pictures.filter((_, k) => k !== i) })

// ---- links

async function download(url: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), referrerPolicy: 'no-referrer' })
  if (!r.ok) throw new Unreadable(String(r.status))
  return redraw(await r.blob())
}

const ADD_IT = 'Save or copy the picture there, and drop or paste it here.'

export async function useLink(text: string) {
  const mine = ++round
  const found = sourceOf(text)?.found
  // pictures belong to the link they came with
  draft.update(d => d && { ...EMPTY, question: d.question, link: text, pictures: d.source ? [] : d.pictures })
  if (!found) return change({ problem: text.trim() ? 'I can open links to a TradingView idea or snapshot, and to a post on X.' : undefined })
  if (found.from === 'unusable') return change({ problem: found.why })
  change({ source: found, link: found.link, loading: true })
  const done = (c: Partial<Draft>) => {
    if (mine === round) change({ loading: false, ...c })
  }

  if (found.from === 'tradingview') {
    try {
      const picture = await download(found.picture)
      return done({ pictures: [picture] })
    } catch (e) {
      console.error('tradingview picture', e)
      return done({ hint: `TradingView did not give me the picture of that idea. ${ADD_IT}` })
    }
  }

  let post: XPost
  try {
    const r = await fetch('/api/post', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link: found.link }) })
    if (r.status === 404) return done({ problem: 'There is no such post, or not everyone may see it.' })
    if (r.status === 429) return done({ hint: `You opened many links in one hour, so I cannot load this one. ${ADD_IT}` })
    if (!r.ok) throw new Error(`post ${r.status}`)
    post = await r.json() as XPost
  } catch (e) {
    console.error(e)
    return done({ hint: `I could not reach X. ${ADD_IT}` })
  }
  const got = await Promise.allSettled(post.pictures.slice(0, MAX_PICTURES).map(download))
  const pictures = got.flatMap(g => (g.status === 'fulfilled' ? [g.value] : []))
  const missing = post.held || pictures.length < got.length
  done({
    by: post.by ?? found.name, words: post.words, pictures,
    hint: pictures.length ? undefined : missing ? `X gives me the words of this post, not its picture. ${ADD_IT}` : 'This post has no picture. I can go by its words, or you add one.',
  })
}

// ---- and off it goes

export const isReady = (d: Draft) => !d.loading && (d.pictures.length > 0 || !!d.words?.trim())
export const labelOf = (d: Draft) => (d.source?.from === 'tradingview' ? `TradingView, ${d.source.title}` : d.source?.from === 'x' ? `Post on X${d.by ? ` by @${d.by}` : ''}` : 'Your picture')

export async function checkDraft() {
  const d = draft.get()
  if (!d || !isReady(d)) return
  if (limits.get().killSwitch) return void row('stop', 'I am stopped. Turn me back on first.')
  if (access.get() === 'other-tab') return void row('say', 'Trading is open in another tab, so I only work there.')
  closeDraft()
  // a new idea replaces whatever was still going on, an open order card included
  stopRun()
  const question = d.question.trim()
  row('user', question || 'Check this for me', { pictures: d.pictures, label: labelOf(d) })
  const { chat, SORRY } = await import('./claude.ts')
  const trouble = await chat(question, { from: d.source?.from ?? 'picture', link: d.source?.link, by: d.by, words: d.words || undefined, pictures: d.pictures.map(p => p.slice(HEAD.length)) })
  if (trouble === null) return
  // unlike a question, a picture has no answer by rule. It stays here to try again.
  if (!draft.get()) draft.set(d)
  row('say', `${SORRY[trouble] ?? 'I cannot reach Claude right now.'} I need it to look at a picture, so I kept yours in the form. Read this chart still works.`)
}

/** A line in the chat with a link in it: the rest of the line is the question. */
export async function askWithLink(link: string, question: string) {
  closeDraft()
  openDraft()
  change({ question })
  await useLink(link)
  const d = draft.get()
  if (d?.link === link && d.pictures.length) await checkDraft()
}
