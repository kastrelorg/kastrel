export interface DocPage {
  /** last part of the address; empty for the first page */
  slug: string
  title: string
  /** one or two sentences under the title, also the description search engines show */
  lead: string
  /** see md.ts for what it may contain */
  body: string
}

/** Table rows from data, so a list in the code never has a second copy here. */
export const rows = (xs: (string | number)[][]) => xs.map(r => `| ${r.join(' | ')} |`).join('\n')
