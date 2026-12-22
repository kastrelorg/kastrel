import type { Metadata } from 'next'
import { StatsView } from '../../../components/StatsView.tsx'

export const metadata: Metadata = { title: 'Stats' }

export default function Stats() {
  return <main className="page stats-page"><StatsView /></main>
}
