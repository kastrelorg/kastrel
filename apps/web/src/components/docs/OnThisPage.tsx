'use client'
import { useEffect, useState } from 'react'

/** The headings of a page, with the one being read marked. */
export function OnThisPage({ heads }: { heads: { id: string; text: string }[] }) {
  const [now, setNow] = useState(heads[0]?.id)
  useEffect(() => {
    const els = heads.map(h => document.getElementById(h.id)!)
    let frame = 0
    function mark() {
      frame = 0
      // The reading line sits near the top. The last headings cannot scroll up to it, so near the end it comes down to them.
      const left = document.documentElement.scrollHeight - innerHeight - scrollY
      const end = Math.max(0, 1 - left / 120)
      const line = innerHeight * (0.22 + 0.78 * end)
      const asked = end > 0 && els.find(e => `#${e.id}` === location.hash && e.getBoundingClientRect().top >= 0)
      setNow((asked || els.findLast(e => e.getBoundingClientRect().top < line) || els[0])?.id)
    }
    const soon = () => { frame ||= requestAnimationFrame(mark) }
    soon()
    addEventListener('scroll', soon, { passive: true })
    addEventListener('hashchange', soon)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', soon)
      removeEventListener('hashchange', soon)
    }
  }, [heads])
  if (heads.length < 2) return null
  return (
    <aside className="on-page" aria-label="On this page">
      <p>On this page</p>
      <ul>{heads.map(h => <li key={h.id}><a href={`#${h.id}`} aria-current={h.id === now ? 'true' : undefined}>{h.text}</a></li>)}</ul>
    </aside>
  )
}
