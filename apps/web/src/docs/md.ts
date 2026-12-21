/*
 * The small part of Markdown the docs use. Pages are plain text with numbers filled in from the
 * code, and the page, its table of contents and the search all read the same parsed blocks.
 *
 *   ## and ###        headings, each with an id to link to
 *   - and 1.          lists, one line per item
 *   | a | b |         table, first row is the head
 *   > text            a tip
 *   ! text            a warning
 *   @name caption     a figure from components/docs/Figures.tsx
 */

export type Block =
  | { kind: 'h2' | 'h3'; id: string; text: string }
  | { kind: 'p' | 'tip' | 'warn'; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'figure'; name: string; caption: string }

export type Inline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; href: string }

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g

export function inline(s: string): Inline[] {
  const out: Inline[] = []
  let at = 0
  for (const m of s.matchAll(INLINE)) {
    if (m.index > at) out.push({ kind: 'text', text: s.slice(at, m.index) })
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] })
    else if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] })
    else out.push({ kind: 'link', text: m[3], href: m[4] })
    at = m.index + m[0].length
  }
  if (at < s.length) out.push({ kind: 'text', text: s.slice(at) })
  return out
}

export const plain = (s: string) => inline(s).map(x => x.text).join('')
export const slugOf = (s: string) => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const cells = (line: string) => line.replace(/^\||\|$/g, '').split('|').map(c => c.trim())

export function parse(src: string): Block[] {
  const seen = new Set<string>()
  return src.trim().split(/\n\s*\n/).map(chunk => {
    const lines = chunk.split('\n').map(l => l.trim())
    const all = lines.join(' ')
    const h = /^(##|###) (.+)$/.exec(all)
    if (h) {
      const id = slugOf(h[2])
      if (seen.has(id)) throw new Error(`two headings share the link #${id}`)
      seen.add(id)
      return { kind: h[1] === '##' ? 'h2' : 'h3', id, text: h[2] }
    }
    if (lines[0].startsWith('|')) {
      const [head, ...rows] = lines.map(cells)
      const odd = rows.find(r => r.length !== head.length)
      if (odd) throw new Error(`table row with ${odd.length} cells under ${head.length} heads: ${odd.join(' | ')}`)
      return { kind: 'table', head, rows }
    }
    if (lines.every(l => l.startsWith('- '))) return { kind: 'ul', items: lines.map(l => l.slice(2)) }
    if (lines.every(l => /^\d+\. /.test(l))) return { kind: 'ol', items: lines.map(l => l.replace(/^\d+\. /, '')) }
    if (all.startsWith('> ')) return { kind: 'tip', text: all.slice(2) }
    if (all.startsWith('! ')) return { kind: 'warn', text: all.slice(2) }
    const f = /^@(\S+)\s*(.*)$/.exec(all)
    if (f) return { kind: 'figure', name: f[1], caption: f[2] }
    return { kind: 'p', text: all }
  })
}

/** What a reader could search for in a block. */
export function words(b: Block): string {
  switch (b.kind) {
    case 'ul': case 'ol': return b.items.map(plain).join(' ')
    case 'table': return b.rows.map(r => `${r.map(x => plain(x).replace(/\.$/, '')).join(', ')}.`).join(' ')
    case 'figure': return plain(b.caption)
    default: return plain(b.text)
  }
}
