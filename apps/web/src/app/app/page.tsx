import type { Metadata } from 'next'
import { AgentCursor } from '../../components/AgentCursor.tsx'
import { AgentPanel } from '../../components/AgentPanel.tsx'
import { BookPanel } from '../../components/BookPanel.tsx'
import { BottomTabs } from '../../components/BottomTabs.tsx'
import { ChartPane } from '../../components/ChartPane.tsx'
import { Hotkeys } from '../../components/Hotkeys.tsx'
import { MarketBar } from '../../components/MarketBar.tsx'
import { Ticket } from '../../components/Ticket.tsx'

export const metadata: Metadata = { title: 'Trade' }

export default function Trade() {
  return (
    <main className="trade">
      <MarketBar />
      <ChartPane />
      <AgentPanel />
      <aside className="side">
        <Ticket />
        <BookPanel />
      </aside>
      <BottomTabs />
      <AgentCursor />
      <Hotkeys />
    </main>
  )
}
