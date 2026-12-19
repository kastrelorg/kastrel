import type { Metadata } from 'next'
import { SeasonView } from '../../../components/SeasonView.tsx'

export const metadata: Metadata = { title: 'Season' }

export default function Season() {
  return <main className="page"><SeasonView /></main>
}
