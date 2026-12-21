import type { Metadata } from 'next'
import { DocView } from '../../components/docs/DocView.tsx'
import { PAGES } from '../../docs/index.ts'

export const metadata: Metadata = { title: 'Docs', description: PAGES[0].lead }

export default function DocsHome() {
  return <DocView page={PAGES[0]} />
}
