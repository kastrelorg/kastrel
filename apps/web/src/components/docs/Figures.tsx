/** Pictures in the docs: real screenshots of the app, and one drawing that explains the marks. */

const SHOTS: Record<string, { w: number; h: number; alt: string; narrow?: boolean }> = {
  trading: { w: 2160, h: 1350, alt: 'The trading screen with a BTC chart, amber marks and notes from Kastrel, the order ticket and the order book' },
  menu: { w: 1336, h: 1120, alt: 'The Indicators menu, open over the chart, with sixteen indicators in four groups' },
  note: { w: 1300, h: 780, alt: 'An open note from Kastrel on the chart, with the line that says when it would be wrong and a reply under it' },
  ticket: { w: 568, h: 938, alt: 'The order ticket with side, order type, margin, leverage, target and stop', narrow: true },
  plan: { w: 616, h: 841, alt: 'An order suggested by Kastrel, with the margin, the leverage, the stop and the target in fields, and Decline and Approve below', narrow: true },
  idea: { w: 616, h: 913, alt: 'The verdict on a shared BTC idea: it holds up in part, with reasons for and against, and the entry, stop and target of the author', narrow: true },
}

type Bar = [open: number, high: number, low: number, close: number]
interface Panel { name: string; says: string; bars: Bar[]; line?: [price: number, from: number, to: number]; zone?: [top: number, bottom: number, from: number] }

const PANELS: Panel[] = [
  { name: 'BOS', says: 'Up, and still up', line: [58, 2, 7], bars: [[20, 30, 16, 28], [28, 42, 26, 40], [40, 58, 38, 50], [50, 54, 38, 42], [42, 46, 32, 36], [36, 48, 34, 46], [46, 56, 44, 54], [54, 74, 52, 72], [72, 82, 68, 78]] },
  { name: 'CHoCH', says: 'Down, then maybe not', line: [70, 2, 7], bars: [[84, 88, 74, 76], [76, 78, 58, 62], [62, 70, 60, 68], [68, 69, 50, 52], [52, 54, 34, 38], [38, 42, 28, 32], [32, 52, 30, 50], [50, 78, 48, 76], [76, 84, 72, 80]] },
  { name: 'RBS', says: 'The ceiling became a floor', line: [56, 1, 8], bars: [[30, 44, 28, 42], [42, 56, 40, 50], [50, 52, 36, 40], [40, 56, 38, 48], [48, 50, 42, 46], [46, 72, 44, 70], [70, 76, 64, 66], [66, 68, 55, 60], [60, 80, 58, 78]] },
  { name: 'FVG', says: 'Too fast to trade', zone: [56, 40, 2], bars: [[24, 32, 20, 30], [30, 36, 28, 34], [34, 40, 32, 38], [38, 74, 37, 72], [72, 84, 56, 80], [80, 88, 74, 78], [78, 82, 70, 74], [74, 78, 66, 76], [76, 86, 72, 84]] },
]
const X = (i: number) => 18 + i * 23
const Y = (p: number) => 128 - p * 1.25

function Drawing({ p }: { p: Panel }) {
  const [price, from, to] = p.line ?? [p.zone![0], p.zone![2], 8]
  const wide = p.name.length * 7.4 + 14
  return (
    <figure>
      <svg viewBox="0 0 220 128" role="img" aria-label={`${p.name}: ${p.says}`}>
        {p.zone && <rect x={X(p.zone[2])} y={Y(p.zone[0])} width={X(8) + 14 - X(p.zone[2])} height={Y(p.zone[1]) - Y(p.zone[0])} className="fz" />}
        {p.bars.map(([o, h, l, c], i) => (
          <g key={i} className={c >= o ? 'fu' : 'fd'}>
            <path d={`M${X(i)} ${Y(h)}V${Y(l)}`} />
            <rect x={X(i) - 5} y={Y(Math.max(o, c))} width="10" height={Math.max(1.5, Math.abs(o - c) * 1.25)} rx="1" />
          </g>
        ))}
        {p.line && <path className="fl" d={`M${X(from)} ${Y(price)}H${X(to) + 9}`} />}
        <rect className="ft" x={X(from) - 5} y={Y(price) - 21} width={wide} height="17" rx="5" />
        <text x={X(from) - 5 + wide / 2} y={Y(price) - 8.6} textAnchor="middle">{p.name}</text>
      </svg>
      <figcaption>{p.says}</figcaption>
    </figure>
  )
}

export const FIGURES = [...Object.keys(SHOTS), 'structure']

export function Figure({ name, caption }: { name: string; caption: string }) {
  if (name === 'structure') return <div className="four-marks"><div>{PANELS.map(p => <Drawing key={p.name} p={p} />)}</div><p className="cap">{caption}</p></div>
  const s = SHOTS[name]
  if (!s) throw new Error(`no figure called ${name}`)
  return (
    <figure className={`shot ${s.narrow ? 'narrow' : ''}`}>
      <img src={`/shots/${name}.webp`} width={s.w} height={s.h} alt={s.alt} loading={name === 'trading' ? 'eager' : 'lazy'} decoding="async" />
      <figcaption className="cap">{caption}</figcaption>
    </figure>
  )
}
