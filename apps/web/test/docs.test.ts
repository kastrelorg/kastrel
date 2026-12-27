import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import robots from '../src/app/robots.ts'
import sitemap from '../src/app/sitemap.ts'
import { PAGES } from '../src/docs/index.ts'
import { inline, parse, words } from '../src/docs/md.ts'
import { find, hrefOf, sectionsOf } from '../src/docs/search.ts'
import { INDICATORS } from '../src/lib/chart/indicators.ts'
import { commandOf, understand } from '../src/lib/chat.ts'

const bodyOf = (slug: string) => PAGES.find(p => p.slug === slug)!.body

test('blocks and inline marks', () => {
  const b = parse('## A **b**\n\ntext with `code` and [a link](/app)\n\n- one\n- two\n\n1. first\n2. second\n\n| h | i |\n| 1 | 2 |\n\n> tip\n\n! warn\n\n@trading a caption')
  assert.deepEqual(b.map(x => x.kind), ['h2', 'p', 'ul', 'ol', 'table', 'tip', 'warn', 'figure'])
  assert.deepEqual(b[0], { kind: 'h2', id: 'a-b', text: 'A **b**' })
  assert.deepEqual(inline('x **y** `z` [l](/q)').map(x => x.kind), ['text', 'bold', 'text', 'code', 'text', 'link'])
  assert.throws(() => parse('| a | b |\n| 1 |'), /table row/)
  assert.throws(() => parse('## Same\n\n## Same'), /share the link/)
})

test('every page parses, has its own address, and no long dashes or gaps', () => {
  assert.equal(new Set(PAGES.map(p => p.slug)).size, PAGES.length)
  for (const p of PAGES) {
    const text = [p.title, p.lead, ...parse(p.body).map(words)].join('\n')
    assert.doesNotMatch(text, /[\u2013\u2014]/, p.slug)
    assert.doesNotMatch(p.body, /undefined|NaN|\[object|Infinity/, p.slug)
    // marks that were meant to be formatting must not reach the reader
    assert.doesNotMatch(text, /\*\*|\]\(/, p.slug)
  }
})

/** the only places outside the docs may send a reader: both show what is on the chain */
const OUTSIDE = ['https://repo.sourcify.dev/4663/0x', 'https://robinhoodchain.blockscout.com/address/0x']

test('every link in the docs leads somewhere', () => {
  const targets = new Set(PAGES.flatMap(p => [hrefOf(p.slug), ...parse(p.body).flatMap(b => (b.kind === 'h2' || b.kind === 'h3' ? [`${hrefOf(p.slug)}#${b.id}`] : []))]))
  for (const p of PAGES) {
    for (const [, href] of p.body.matchAll(/\]\(([^)]+)\)/g)) {
      if (href.startsWith('/docs') || href.startsWith('#')) assert.ok(targets.has(href[0] === '#' ? hrefOf(p.slug) + href : href), `${p.slug || 'first page'} links to ${href}`)
      else if (!href.startsWith('/')) assert.ok(OUTSIDE.some(o => href.startsWith(o)), `${p.slug} links to ${href}`)
      else assert.ok(existsSync(new URL(`../src/app${href}/page.tsx`, import.meta.url)), `${p.slug} links to ${href}`)
    }
  }
})

test('every figure exists', () => {
  const source = readFileSync(new URL('../src/components/docs/Figures.tsx', import.meta.url), 'utf8')
  for (const p of PAGES) for (const b of parse(p.body)) {
    if (b.kind !== 'figure' || b.name === 'structure') continue
    assert.match(source, new RegExp(`^  ${b.name}: \\{ w:`, 'm'))
    assert.ok(existsSync(new URL(`../public/shots/${b.name}.webp`, import.meta.url)), b.name)
  }
})

test('the docs and the app agree', () => {
  for (const i of INDICATORS) assert.ok(bodyOf('indicators').includes(`**${i.name}**`), i.name)
  // what the chat page lists as a short command has to work without Claude
  const commands = bodyOf('chat').split('## Short commands')[1].split('##')[0]
  const [done, answered] = parse(commands).filter(b => b.kind === 'table')
  for (const [typed] of done.rows) for (const line of typed.split(', ')) assert.ok(commandOf(line), line)
  for (const [typed] of answered.rows) assert.ok(!commandOf(typed) && understand(typed).kind !== 'unknown', typed)
  const indonesian = commands.split('The Indonesian words')[1]
  for (const [, line] of indonesian.matchAll(/"([^"]+)"/g)) assert.notEqual(understand(line).kind, 'unknown', line)
  assert.equal(understand('will BTC go up?').kind === 'read', false)
})

test('search finds the right place first', () => {
  const all = PAGES.flatMap(sectionsOf)
  const top = (q: string) => find(all, q)[0]?.href
  assert.equal(top('funding'), '/docs/leverage#funding')
  assert.equal(top('order types'), '/docs/orders#order-types')
  assert.equal(top('kol badge'), '/docs/history#what-the-kol-badge-means')
  assert.ok(all.every(s => !/\.\.|\.,/.test(s.text)), 'table cells joined into clean sentences')
  assert.deepEqual(find(all, '   '), [])
  assert.deepEqual(find(all, 'zzzz'), [])
  const [hit] = find(all, 'liquidation price')
  assert.ok((hit.before + hit.match + hit.after).length < 260)
  // an excerpt never stops inside a word
  for (const h of ['news', 'stop', 'fee', 'margin'].flatMap(q => find(all, q))) {
    const end = h.after.replace(/ \.\.\.$/, '')
    assert.match(h.text.slice(h.text.indexOf(h.match + end) + (h.match + end).length), /^(\s|$)/, h.href)
  }
})

test('the sitemap names every page once, and nothing that is not there', () => {
  const paths = sitemap().map(e => new URL(e.url).pathname)
  assert.equal(new Set(paths).size, paths.length)
  for (const p of PAGES) assert.ok(paths.includes(hrefOf(p.slug)), p.slug)
  for (const p of paths.filter(p => p.startsWith('/app'))) assert.ok(existsSync(new URL(`../src/app${p}/page.tsx`, import.meta.url)), p)
  assert.equal(robots().sitemap, 'https://kastrel.org/sitemap.xml')
})
