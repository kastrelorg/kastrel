/*
 * Rebuilds src/data/traders.json: the accounts shown in the public position history.
 *
 *   node scripts/traders.mjs [leaderboard.json]
 *
 * Every row comes from Hyperliquid's public leaderboard, with the display name its owner set there.
 * A name that is also an X handle is picked up by the app, and is self-declared: anyone can type
 * any name, so the app says so next to it. The leaderboard is about 40 MB, which is why it is read
 * here once and not at runtime.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const NAMES = [
  'x.com/SilkBtc', '@cc416_', '@lecrypcapital', '@cryptonovice6 X.com',
  'GordonGekkko', 'maf.hl', 'z3ro2', 'defienjoyer.hl', '0xsanuxo', 'hypurrET', 'fluffcatto.hl', 'ahdpv.eth',
]

const file = process.argv[2]
const raw = file
  ? JSON.parse(readFileSync(file, 'utf8'))
  : await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard').then(r => {
    if (!r.ok) throw new Error(`leaderboard ${r.status}`)
    return r.json()
  })

const out = NAMES.map(name => {
  const found = raw.leaderboardRows.filter(r => r.displayName === name)
  if (found.length !== 1) throw new Error(`${name}: ${found.length} accounts carry this name`)
  return { address: found[0].ethAddress, name }
})

writeFileSync(fileURLToPath(new URL('../src/data/traders.json', import.meta.url)), `${JSON.stringify(out, null, 2)}\n`)
console.log(`${out.length} traders written`)
