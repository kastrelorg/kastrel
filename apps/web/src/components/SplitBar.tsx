import { pct, usdCompact } from '../lib/format.ts'
import { longShare } from '../lib/positioning.ts'

/**
 * One whole split into long and short. Long always sits on the left, and the shares are written out, so
 * the two colours never have to carry the meaning alone.
 */
export function SplitBar({ long, short, tall }: { long: number; short: number; tall?: boolean }) {
  const s = longShare(long, short)
  if (s === null) return <span className="mute">Nothing held</span>
  const label = `Long ${usdCompact(long)}, ${pct(s, 0)}. Short ${usdCompact(short)}, ${pct(1 - s, 0)}.`
  // a block too narrow for its words prints none; the label above and the table still carry it
  const room = (x: number) => tall && x >= 0.14
  return (
    <div className={`split-bar${tall ? ' tall' : ''}`} role="img" aria-label={label} title={label}>
      {s > 0 && <i className="long" style={{ flexGrow: s }}>{room(s) && <b>Long {pct(s, 0)}</b>}</i>}
      {s < 1 && <i className="short" style={{ flexGrow: 1 - s }}>{room(1 - s) && <b>Short {pct(1 - s, 0)}</b>}</i>}
    </div>
  )
}
