import type { Metadata, Viewport } from 'next'
import { Anybody, Geist, Geist_Mono, Instrument_Serif } from 'next/font/google'
import type { ReactNode } from 'react'
import '../styles/base.css'
import '../styles/chart.css'
import '../styles/trade.css'
import '../styles/pages.css'

const sans = Geist({ subsets: ['latin'], variable: '--font-sans' })
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono' })
const display = Anybody({ subsets: ['latin'], variable: '--font-display' })
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif' })

export const metadata: Metadata = {
  title: { default: 'Kestrel', template: '%s | Kestrel' },
  description: 'A trading chart with an agent that reads it with you, leaves its notes on the candles, and says so when it was wrong.',
}
export const viewport: Viewport = { themeColor: '#0a0f14', width: 'device-width', initialScale: 1 }

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${display.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  )
}
