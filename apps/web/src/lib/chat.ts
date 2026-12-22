import type { Interval } from '@kastrel/market'
import { INDICATORS, type IndicatorId } from './chart/indicators.ts'
import type { Coin } from './live.ts'
import { WORDS } from './words.ts'

/*
 * What a typed line means, by plain rules: for short commands, and for when Claude cannot be reached.
 * Anything it does not know comes back as unknown, so the chat can say so instead of guessing.
 * Understands English and the most likely Indonesian words; its own replies are in English.
 */

export type Intent =
  | { kind: 'read' | 'wrong' | 'news' | 'account' | 'last' | 'fib' | 'help' | 'clear' | 'order' | 'unknown' }
  | { kind: 'explain'; name: string; text: string }
  | { kind: 'indicator'; id: IndicatorId; on: boolean }
  | { kind: 'go'; coin?: Coin; interval?: Interval; read: boolean }

const COIN: [Coin, RegExp][] = [['BTC', /\b(btc|bitcoin)\b/], ['ETH', /\b(eth|ethereum)\b/], ['SOL', /\b(sol|solana)\b/], ['HYPE', /\b(hype|hyperliquid)\b/]]
const INTERVAL: [Interval, RegExp][] = [
  ['1m', /\b1 ?m(in)?\b/], ['5m', /\b5 ?m(in)?\b/], ['15m', /\b15 ?m(in)?\b/], ['1h', /\b(1 ?h|hourly)\b/], ['4h', /\b4 ?h\b/], ['1d', /\b(1 ?d|daily)\b/],
]
const NAMES: [IndicatorId, RegExp][] = [
  ['ema20', /\bema ?20\b/], ['ema50', /\bema ?50\b/], ['ema200', /\bema ?200\b/], ['supertrend', /\bsuper ?trend\b/], ['ichimoku', /\bichimoku\b/],
  ['fib', /\bauto ?fib/], ['pivots', /\bpivots?\b/], ['prev', /\b(previous|prev|yesterday'?s?) (day'?s? )?(high|low)|\bpd[hl]\b/], ['vwap', /\bvwap\b/],
  ['bollinger', /\bbollinger\b/], ['volume', /\bvolume\b/], ['atr', /\batr\b/], ['rsi', /\brsi\b/], ['macd', /\bmacd\b/], ['stoch', /\bstoch(astic)?\b/], ['adx', /\badx\b/],
]
const OFF = /\b(hide|remove|turn off|switch off|without|hapus|sembunyikan|matikan)\b/
const ASKS_MEANING = /\b(what'?s|what (is|are|does)|explain|means?|meaning|apa (itu|arti|maksud)|jelaskan|artinya)\b/
const READ = /\b(read|analy[sz]e|analysis|scan|setups?|baca|analisa|analisis)\b/

/** What may stand around the names in a plain command, "RSI 14" included. One word more, and it is a sentence. */
const GLUE = /^(show|hide|add|remove|delete|erase|clear|turn|switch|on|off|open|go|to|read|analy[sz]e|analysis|scan|draw|a|an|the|this|my|your|all|of|in|with|without|please|charts?|drawings?|notes?|fib(onacci)?|retracement|bands?|points?|cloud|high|low|and|buka|lihat|tampilkan|sembunyikan|matikan|hapus|bersihkan|baca|analisa|analisis|tolong|gambar|buat|di|pada|ke|grafik|ini|semua|\d{1,2})$/
const COMMANDS = ['read', 'go', 'fib', 'clear', 'indicator']

const first = <T>(xs: [T, RegExp][], s: string) => xs.find(([, re]) => re.test(s))?.[0]

/** A line that is a command and nothing else, so it can be done at once. "Is RSI high?" is not one, and neither is "show RSI and MACD". */
export function commandOf(line: string): Intent | null {
  if (/^\W*(help|bantuan|menu|\?+)\W*$/i.test(line.trim())) return { kind: 'help' }
  const i = understand(line)
  if (!COMMANDS.includes(i.kind) || line.includes('?')) return null
  let rest = line.toLowerCase()
  for (const group of [COIN, INTERVAL, NAMES]) {
    const hits = group.filter(([, re]) => re.test(rest))
    if (hits.length > 1) return null
    if (hits[0]) rest = rest.replace(hits[0][1], ' ')
  }
  return (rest.match(/[\p{L}\p{N}]+/gu) ?? []).every(w => GLUE.test(w)) ? i : null
}

export function understand(line: string): Intent {
  const s = line.toLowerCase().replace(/[\u2018\u2019]/g, "'").trim()
  if (/^(help|\?+|bantuan|menu|hi|hello|halo)\b|^\?+$|what can (you|i)|bisa apa|how (does|do) (this|it|you) work/.test(s)) return { kind: 'help' }

  const name = first(NAMES, s)
  if (ASKS_MEANING.test(s)) {
    const w = WORDS.find(x => x.match.test(s))
    if (w) return { kind: 'explain', name: w.name, text: w.text }
    const i = INDICATORS.find(x => x.id === name)
    if (i) return { kind: 'explain', name: i.name, text: i.hint }
  }
  if (name && OFF.test(s)) return { kind: 'indicator', id: name, on: false }
  if (/\b(clear|delete|remove|erase|hapus|bersihkan)\b/.test(s)) return { kind: 'clear' }
  if (/\bwrong\b|invalid|\bsalah\b/.test(s)) return { kind: 'wrong' }
  if (/\blast trade\b|\bmy trades?\b|\breview\b|(trade|transaksi|posisi) terakhir/.test(s)) return { kind: 'last' }
  if (/\b(news|calendar|cpi|ppi|pmi|fomc|payrolls?|berita|kalender|rilis)\b/.test(s)) return { kind: 'news' }
  if (/\b(account|equity|balance|saldo|akun)\b/.test(s)) return { kind: 'account' }
  if (name) return { kind: 'indicator', id: name, on: true }
  if (/\bfib/.test(s)) return { kind: 'fib' }
  if (/\b(buy|sell|long|short|beli|jual)\b/.test(s)) return { kind: 'order' }

  const coin = first(COIN, s)
  const interval = first(INTERVAL, s)
  const read = READ.test(s)
  if (coin || interval) return { kind: 'go', coin, interval, read }
  return { kind: read ? 'read' : 'unknown' }
}
