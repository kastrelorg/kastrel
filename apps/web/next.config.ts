import { join } from 'node:path'
import type { NextConfig } from 'next'

// the workspace packages and docs/backtest live above this folder
const repo = join(import.meta.dirname, '..', '..')

const config: NextConfig = {
  transpilePackages: ['@kastrel/agent', '@kastrel/campaign', '@kastrel/chain', '@kastrel/market', '@kastrel/paper-engine'],
  turbopack: { root: repo },
  outputFileTracingRoot: repo,
  poweredByHeader: false,
  // the landing page is one static file; it keeps the bare domain
  rewrites: async () => ({ beforeFiles: [{ source: '/', destination: '/landing.html' }], afterFiles: [], fallback: [] }),
  headers: async () => [{
    source: '/:path*',
    headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    ],
  }],
}

export default config
