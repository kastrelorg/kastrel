/*
 * Which shared analysis a link points at. Only the shapes below are known, and every address we ask for
 * is built here from an id, so a link never decides which host gets a request.
 */

export type Source =
  | { from: 'tradingview'; link: string; title: string; picture: string }
  /** the name is missing in links of the form x.com/i/status/... */
  | { from: 'x'; link: string; id: string; name?: string }
export type Found = Source | { from: 'unusable'; why: string }

const LINK = /(?:https?:\/\/|(?<![\w./-]))(?:[a-z0-9-]+\.)?(?:tradingview|x|twitter)\.com(?:\/[^\s<>"']*)?/i
const HANDLE = /^\w{1,15}$/

/** The first link in a text that we know, and the text without it. */
export function sourceOf(text: string): { found: Found; rest: string } | null {
  const hit = LINK.exec(text)
  if (!hit) return null
  const raw = hit[0].replace(/[).,!?\]]+$/, '')
  let u: URL
  try {
    u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  const parts = u.pathname.split('/').filter(Boolean)
  const found = u.hostname.endsWith('tradingview.com') ? tradingview(parts) : x(parts)
  return { found, rest: `${text.slice(0, hit.index)} ${text.slice(hit.index + raw.length)}`.replace(/\s+/g, ' ').trim() }
}

function tradingview(parts: string[]): Found {
  const [kind, ...more] = parts
  if (kind === 'x' && /^[A-Za-z0-9]{8}$/.test(more[0] ?? '')) {
    const id = more[0]
    return { from: 'tradingview', link: `https://www.tradingview.com/x/${id}/`, title: 'Chart snapshot', picture: `https://s3.tradingview.com/snapshots/${id[0].toLowerCase()}/${id}.png` }
  }
  if (kind !== 'chart') return { from: 'unusable', why: 'That TradingView page is not an idea. Open the idea itself and copy its link.' }
  // /chart/BTCUSD/AbCd1234-What-it-says/ is an idea, /chart/AbCd1234/ somebody's own layout
  const idea = more.slice(1).map(p => /^([A-Za-z0-9]{8})(?:-(.*))?$/.exec(p)).findLast(m => m !== null)
  if (!idea) return { from: 'unusable', why: 'That is a chart layout, which only its owner can open. In TradingView, press the camera and copy the link to the picture.' }
  const [slug, id, says] = idea
  const symbol = more[parts.indexOf(slug) - 2]
  return {
    from: 'tradingview', link: `https://www.tradingview.com/chart/${symbol}/${slug}/`,
    title: `${symbol}${says ? `: ${says.replaceAll('-', ' ')}` : ''}`.slice(0, 120), picture: `https://s3.tradingview.com/${id[0].toLowerCase()}/${id}_big.png`,
  }
}

function x(parts: string[]): Found {
  const at = parts.findIndex(p => p === 'status' || p === 'statuses')
  const id = parts[at + 1]
  if (at < 1 || !/^\d{1,20}$/.test(id ?? '')) return { from: 'unusable', why: 'That is not a link to one post. Open the post and copy its link.' }
  const name = parts[0] !== 'i' && HANDLE.test(parts[0]) ? parts[0] : undefined
  return { from: 'x', link: `https://x.com/${name ?? 'i'}/status/${id}`, id, name }
}
