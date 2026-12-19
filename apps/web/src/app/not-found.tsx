import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="lost">
      <h1>Nothing here</h1>
      <p>This address does not lead anywhere.</p>
      <Link className="btn primary" href="/app">Open the chart</Link>
    </main>
  )
}
