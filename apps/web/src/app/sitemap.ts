import type { MetadataRoute } from 'next'
import { PAGES } from '../docs/index.ts'
import { hrefOf } from '../docs/search.ts'

const APP = ['/app', '/app/stats', '/app/history', '/app/season', '/app/wallet']

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', ...APP, ...PAGES.map(p => hrefOf(p.slug))].map(path => ({ url: `https://kastrel.org${path}` }))
}
