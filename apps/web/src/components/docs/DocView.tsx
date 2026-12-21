import Link from 'next/link'
import { GROUPS, PAGES } from '../../docs/index.ts'
import { inline, parse, plain, type Block } from '../../docs/md.ts'
import type { DocPage } from '../../docs/page.ts'
import { hrefOf } from '../../docs/search.ts'
import { Figure } from './Figures.tsx'
import { OnThisPage } from './OnThisPage.tsx'

const Text = ({ s }: { s: string }) => inline(s).map((x, i) => {
  switch (x.kind) {
    case 'bold': return <b key={i}>{x.text}</b>
    case 'code': return <code key={i}>{x.text}</code>
    case 'link': return x.href.startsWith('/') ? <Link key={i} href={x.href}>{x.text}</Link> : <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">{x.text}</a>
    default: return x.text
  }
})

function Part({ b }: { b: Block }) {
  switch (b.kind) {
    case 'h2': return <h2 id={b.id}><a href={`#${b.id}`}><Text s={b.text} /></a></h2>
    case 'h3': return <h3 id={b.id}><Text s={b.text} /></h3>
    case 'p': return <p><Text s={b.text} /></p>
    case 'tip': return <p className="box"><Text s={b.text} /></p>
    case 'warn': return <p className="box warn" role="note"><Text s={b.text} /></p>
    case 'ul': return <ul>{b.items.map((x, i) => <li key={i}><Text s={x} /></li>)}</ul>
    case 'ol': return <ol>{b.items.map((x, i) => <li key={i}><Text s={x} /></li>)}</ol>
    case 'figure': return <Figure name={b.name} caption={b.caption} />
    case 'table': return (
      // sentences in three columns do not fit a phone, short values do
      <div className={b.head.length > 2 && b.rows.flat().some(x => plain(x).length > 40) ? 'doc-table long' : 'doc-table'} data-cols={b.head.length} tabIndex={0} role="region" aria-label={`Table: ${b.head.map(plain).join(', ')}`}>
        <table>
          <thead><tr>{b.head.map((x, i) => <th key={i}><Text s={x} /></th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((x, k) => <td key={k}><Text s={x} /></td>)}</tr>)}</tbody>
        </table>
      </div>
    )
  }
}

export function DocView({ page }: { page: DocPage }) {
  const blocks = parse(page.body)
  const at = PAGES.indexOf(page)
  const before = PAGES[at - 1]
  const next = PAGES[at + 1]
  return (
    <>
      <main className="doc">
        <p className="where">{GROUPS.find(g => g.pages.includes(page))!.name}</p>
        <h1>{page.title}</h1>
        <p className="lead">{page.lead}</p>
        {blocks.map((b, i) => <Part key={i} b={b} />)}
        <nav className="turn" aria-label="Previous and next page">
          {before ? <Link href={hrefOf(before.slug)}><small>Previous</small>{before.title}</Link> : <span />}
          {next && <Link className="next" href={hrefOf(next.slug)}><small>Next</small>{next.title}</Link>}
        </nav>
      </main>
      <OnThisPage key={page.slug} heads={blocks.flatMap(b => (b.kind === 'h2' ? [{ id: b.id, text: plain(b.text) }] : []))} />
    </>
  )
}
