import { PAGES } from '../../../docs/index.ts'
import { sectionsOf } from '../../../docs/search.ts'

export const dynamic = 'force-static'

/** The text of every page, made once at build time. The search box loads it when it is first used. */
export const GET = () => Response.json(PAGES.flatMap(sectionsOf))
