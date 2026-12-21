import { agentPages } from './agent.ts'
import { chartPages } from './chart.ts'
import { helpPages } from './help.ts'
import type { DocPage } from './page.ts'
import { safetyPages } from './safety.ts'
import { seasonPages } from './season.ts'
import { startPages } from './start.ts'
import { tradingPages } from './trading.ts'

/** The docs in reading order: the menu, the next and previous links, and the search all follow it. */
export const GROUPS: { name: string; pages: DocPage[] }[] = [
  { name: 'Start', pages: startPages },
  { name: 'The chart', pages: chartPages },
  { name: 'Kestrel, the agent', pages: agentPages },
  { name: 'Trading', pages: tradingPages },
  { name: 'Season and token', pages: seasonPages },
  { name: 'Safety', pages: safetyPages },
  { name: 'Help', pages: helpPages },
]
export const PAGES: DocPage[] = GROUPS.flatMap(g => g.pages)
