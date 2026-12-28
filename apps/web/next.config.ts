import { join } from 'node:path'
import type { NextConfig } from 'next'

// the workspace packages and docs/backtest live above this folder
const repo = join(import.meta.dirname, '..', '..')

/*
 * Where the pages may load from and talk to. Inline scripts have to stay: Next starts the app with them
 * and the landing page is one file. What this stops is sending anything to a host that is not listed.
 */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  // the last two hold the pictures of ideas and posts a user pastes a link to
  "connect-src 'self' https://api.hyperliquid.xyz wss://api.hyperliquid.xyz https://rpc.mainnet.chain.robinhood.com https://4663.rpc.thirdweb.com https://s3.tradingview.com https://pbs.twimg.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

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
      // the dev server needs eval and its own socket
      ...(process.env.NODE_ENV === 'production' ? [{ key: 'Content-Security-Policy', value: POLICY }] : []),
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    ],
  }],
}

export default config
