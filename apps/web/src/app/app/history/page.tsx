import type { Metadata } from 'next'
import { HistoryView } from '../../../components/HistoryView.tsx'

export const metadata: Metadata = { title: 'Position history' }

export default function History() {
  return <main className="page"><HistoryView /></main>
}
