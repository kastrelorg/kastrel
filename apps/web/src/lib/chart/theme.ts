/** The same values as globals.css, for canvas, which cannot read CSS variables cheaply. */
export const C = {
  bg: '#0e151c',
  grid: '#151e27',
  line: '#1b2530',
  ink: '#e9eef3',
  mute: '#8d99a6',
  faint: '#566472',
  flame: '#ff6a3d',
  up: '#3ecf8e',
  down: '#ef5b8a',
  amber: '#e8b04a',
  ema50: '#6ea8fe',
  ema200: '#b48cf2',
  vwap: '#e8b04a',
  band: '#5b7a94',
}

export const alpha = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`
