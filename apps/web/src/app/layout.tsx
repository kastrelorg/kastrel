import type { Metadata, Viewport } from 'next'
import { Google_Sans_Flex } from 'next/font/google'
import type { ReactNode } from 'react'
import '../styles/base.css'
import '../styles/chart.css'
import '../styles/trade.css'
import '../styles/pages.css'

const sans = Google_Sans_Flex({ subsets: ['latin'], axes: ['opsz'], variable: '--font-sans' })

export const metadata: Metadata = {
  metadataBase: new URL('https://kastrel.org'),
  alternates: { canonical: './' }, // each page names its own address, also when opened on the vercel.app one
  title: { default: 'Kastrel', template: '%s | Kastrel' },
  description: 'A trading chart with an agent that reads it with you, leaves its notes on the candles, and says so when it was wrong.',
}
export const viewport: Viewport = { themeColor: '#0d0d0d', width: 'device-width', initialScale: 1 }

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={sans.variable}>
      <body>{children}</body>
    </html>
  )
}
