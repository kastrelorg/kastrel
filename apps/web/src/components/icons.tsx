import type { ReactNode } from 'react'

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

export const Icon = {
  cursor: svg(<path d="M4 3l10 5.5-4.4 1.2L7.4 14z" />),
  trend: svg(<><path d="M4.6 13.4l8.8-8.8" /><circle cx="3.6" cy="14.4" r="1.4" /><circle cx="14.4" cy="3.6" r="1.4" /></>),
  level: svg(<><path d="M2 9h4.6M11.4 9H16" /><circle cx="9" cy="9" r="1.8" /></>),
  zone: svg(<><rect x="3" y="5" width="12" height="8" rx=".5" /><path d="M6 13l5-8M10 13l4-6.4" opacity=".5" /></>),
  fib: svg(<><path d="M2.6 3.6h12.8M2.6 8h12.8M2.6 11h12.8M2.6 14.4h12.8" /><path d="M4.6 14.4l8.8-10.8" opacity=".5" /></>),
  note: svg(<><path d="M3 4h12v8H9l-3 3v-3H3z" /><path d="M6 7h6M6 9.4h3.6" /></>),
  bell: svg(<><path d="M4.4 12.4V8a4.6 4.6 0 019.2 0v4.4l1.2 1.4H3.2z" /><path d="M7.6 15.6h2.8" /></>),
  share: svg(<><path d="M9 11V2.8M6 5.6l3-2.8 3 2.8" /><path d="M4.4 8.4H3.2v6.8h11.6V8.4h-1.2" /></>),
  keys: svg(<><rect x="2" y="4.6" width="14" height="9" rx="1.6" /><path d="M5 7.6h.1M8 7.6h.1M11 7.6h.1M13.4 7.6h.1M5.6 10.8h6.8" /></>),
  eye: svg(<><path d="M1.8 9S4.4 4.4 9 4.4 16.2 9 16.2 9 13.6 13.6 9 13.6 1.8 9 1.8 9z" /><circle cx="9" cy="9" r="2" /></>),
  eyeOff: svg(<><path d="M3 3l12 12M7.2 4.7A7 7 0 019 4.4c4.6 0 7.2 4.6 7.2 4.6a12 12 0 01-2 2.5M4.5 6A12 12 0 001.8 9s2.6 4.6 7.2 4.6a7 7 0 002.6-.5" /></>),
  trash: svg(<path d="M3.5 5h11M7 5V3.4h4V5M5 5l.6 9.6h6.8L13 5M7.6 7.8v4M10.4 7.8v4" />),
  reset: svg(<><path d="M3.6 9a5.4 5.4 0 101.8-4" /><path d="M5.4 2.4V5H8" /></>),
  full: svg(<path d="M3 7V3h4M11 3h4v4M15 11v4h-4M7 15H3v-4" />),
  chart: svg(<><path d="M2.6 12.6l3.8-4.2 3 2.6 6-6.6" /><path d="M2.6 15.4h12.8" opacity=".5" /></>),
  globe: svg(<><circle cx="9" cy="9" r="6" /><path d="M3 9h12M9 3c2 1.8 2.6 3.8 2.6 6S11 13.2 9 15c-2-1.8-2.6-3.8-2.6-6S7 4.8 9 3z" /></>),
  check: svg(<path d="M4 9.6l3.2 3.2L14 5.6" />),
  close: svg(<path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />),
  fold: svg(<path d="M4 6.6l5 5 5-5" />),
  star: svg(<path d="M9 2.6l1.9 4 4.4.6-3.2 3 .8 4.3L9 12.4l-3.9 2.1.8-4.3-3.2-3 4.4-.6z" />),
  help: svg(<><circle cx="9" cy="9" r="6.4" /><path d="M7 7.2a2 2 0 113 1.7c-.7.4-1 .8-1 1.5" /><path d="M9 12.6v.1" /></>),
  send: svg(<path d="M3 9h11M9.6 4.6L14 9l-4.4 4.4" />),
  picture: svg(<><rect x="2.4" y="3.4" width="13.2" height="11.2" rx="1.8" /><path d="M2.6 12.2l3.6-3.6 2.8 2.6 3-3.4 3.4 3.6" /><circle cx="6" cy="6.6" r=".9" /></>),
  power: svg(<><path d="M9 2.6v5.8" /><path d="M5.2 4.8a5.6 5.6 0 107.6 0" /></>),
}

/** The kastrel mark, as on the landing page. */
export const Logo = ({ size = 26 }: { size?: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
    <defs><linearGradient id="kastrel-amber" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffdcae" /><stop offset="1" stopColor="#e08a33" /></linearGradient></defs>
    <path d="M3 20 13.5 9.5a3.5 3.5 0 0 1 5 0L29 20l-4.2 1.6L16 13l-8.8 8.6Z" fill="url(#kastrel-amber)" />
    <circle cx="16" cy="24" r="3" fill="var(--accent)" />
  </svg>
)
