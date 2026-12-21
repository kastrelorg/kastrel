import Link from 'next/link'
import type { ReactNode } from 'react'
import { DocsMenu } from '../../components/docs/DocsMenu.tsx'
import { DocsSearch } from '../../components/docs/DocsSearch.tsx'
import { Logo } from '../../components/icons.tsx'
import { GROUPS } from '../../docs/index.ts'
import { hrefOf } from '../../docs/search.ts'
import '../../styles/docs.css'

const groups = GROUPS.map(g => ({ name: g.name, pages: g.pages.map(p => ({ href: hrefOf(p.slug), title: p.title })) }))

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="docs">
      <header className="docs-top">
        {/* the landing page is a static file outside the app router */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="brand" href="/" aria-label="Kestrel home"><Logo /><span>Kestrel</span></a>
        <Link className="docs-tag" href="/docs">Docs</Link>
        <DocsSearch />
        <Link className="btn primary launch" href="/app">Launch app</Link>
      </header>
      <div className="docs-grid">
        <DocsMenu groups={groups} />
        {children}
      </div>
    </div>
  )
}
