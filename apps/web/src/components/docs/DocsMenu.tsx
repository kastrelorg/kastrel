'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

/** All pages. A column on a wide screen, a sheet behind the Menu button on a phone. */
export function DocsMenu({ groups }: { groups: { name: string; pages: { href: string; title: string }[] }[] }) {
  const path = usePathname()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [path])
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [open])
  return (
    <>
      <button className="btn menu-btn" aria-expanded={open} aria-controls="docs-menu" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Menu'}</button>
      <nav id="docs-menu" className={`docs-menu ${open ? 'open' : ''}`} aria-label="Docs">
        {groups.map(g => (
          <div key={g.name}>
            <p>{g.name}</p>
            <ul>{g.pages.map(p => <li key={p.href}><Link href={p.href} aria-current={path === p.href ? 'page' : undefined} onClick={() => setOpen(false)}>{p.title}</Link></li>)}</ul>
          </div>
        ))}
      </nav>
    </>
  )
}
