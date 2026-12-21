import { parse, words } from './md.ts'
import type { DocPage } from './page.ts'

/** One heading and everything under it: the unit a search leads to. */
export interface Section { page: string; heading: string; href: string; text: string }

export const hrefOf = (slug: string) => (slug ? `/docs/${slug}` : '/docs')

export function sectionsOf(p: DocPage): Section[] {
  const out: Section[] = [{ page: p.title, heading: '', href: hrefOf(p.slug), text: p.lead }]
  for (const b of parse(p.body)) {
    if (b.kind === 'h2' || b.kind === 'h3') out.push({ page: p.title, heading: words(b), href: `${hrefOf(p.slug)}#${b.id}`, text: '' })
    else out.at(-1)!.text += ` ${words(b)}`
  }
  return out.map(s => ({ ...s, text: s.text.trim() }))
}

export interface Hit extends Section { before: string; match: string; after: string }

const AROUND = 54

/** Sections holding every word, those with the words in a heading first. */
export function find(sections: Section[], query: string, max = 8): Hit[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  const scored: { score: number; hit: Hit }[] = []
  for (const s of sections) {
    const [title, heading, text] = [s.page, s.heading, s.text].map(x => x.toLowerCase())
    let score = 0
    for (const t of terms) {
      const here = (heading.includes(t) ? 6 : 0) + (title.includes(t) ? (s.heading ? 2 : 5) : 0) + (text.includes(t) ? 1 : 0)
      if (!here) { score = 0; break }
      score += here
    }
    if (!score) continue
    const first = terms.map(t => ({ t, i: text.indexOf(t) })).filter(x => x.i >= 0).sort((a, b) => a.i - b.i)[0]
    const at = first?.i ?? 0
    const len = first?.t.length ?? 0
    const from = at <= AROUND ? 0 : s.text.indexOf(' ', at - AROUND) + 1
    const end = at + len + AROUND * 2
    const to = end >= s.text.length ? s.text.length : Math.max(at + len, s.text.lastIndexOf(' ', end))
    scored.push({
      score,
      hit: { ...s, before: (from ? '... ' : '') + s.text.slice(from, at), match: s.text.slice(at, at + len), after: s.text.slice(at + len, to) + (to < s.text.length ? ' ...' : '') },
    })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, max).map(x => x.hit)
}
