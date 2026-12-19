/** The same values as base.css, for canvas, which cannot read CSS variables cheaply. */
export const C = {
  bg: '#110f0d',
  grid: '#1a1613',
  line: '#26201b',
  ink: '#f4efe9',
  mute: '#98938e',
  faint: '#6f6862',
  tag: '#3a2a1c',
  last: '#8a6238',
  accent: '#f0a24c',
  up: '#5cc8b0',
  down: '#ee7480',
  warn: '#f6c29a',
  ema20: '#8fb8e8',
  ema50: '#c9a2f5',
  ema200: '#8f74c9',
  vwap: '#d8bfa4',
  band: '#8a7768',
  conversion: '#8fb8e8',
  base: '#e3a58a',
  fib: '#e6cfa8',
  prev: '#b9b0a6',
}

export const FONT = '"Google Sans Flex", system-ui, sans-serif'
export const alpha = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`
