import type { Metadata, Viewport } from 'next'
import { Google_Sans_Flex } from 'next/font/google'
import type { ReactNode } from 'react'
import '../styles/base.css'
import '../styles/chart.css'
import '../styles/trade.css'
import '../styles/pages.css'
import '../styles/stats.css'

const sans = Google_Sans_Flex({ subsets: ['latin'], axes: ['opsz'], variable: '--font-sans', adjustFontFallback: false }) // Next has no metrics for this font yet

export const metadata: Metadata = {
  metadataBase: new URL('https://kastrel.org'),
  alternates: { canonical: './' }, // each page names its own address, also when opened on the vercel.app one
  title: { default: 'Kastrel', template: '%s | Kastrel' },
  description: 'A trading chart with an agent that reads it with you, leaves its notes on the candles, and says so when it was wrong.',
  openGraph: { siteName: 'Kastrel', type: 'website', images: [{ url: '/og.jpg', width: 1200, height: 630, alt: 'Kastrel: the chart has a mind of its own' }] },
  twitter: { card: 'summary_large_image' },
}
export const viewport: Viewport = { themeColor: '#0d0d0d', width: 'device-width', initialScale: 1 }

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={sans.variable}>
      <body>{children}</body>
    </html>
  )
}
