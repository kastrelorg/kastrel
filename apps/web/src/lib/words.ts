import type { VERDICTS } from '@kastrel/agent/tools'

/** The words that show up on the chart and the ticket, for someone who has never traded. */
export const WORDS: { name: string; match: RegExp; text: string }[] = [
  { name: 'BOS', match: /\bbos\b|break of structure/, text: 'Break of structure. Price closed past its last peak or dip, in the direction it was already going.' },
  { name: 'CHoCH', match: /\bchoch\b|change of character/, text: 'Change of character. Price closed past its last peak or dip against the trend. The first hint of a turn, not proof of one.' },
  { name: 'Support', match: /\bsupport\b|\bresistance\b/, text: 'A price where falls stopped before. Resistance is the same thing above: a price where rises stopped.' },
  { name: 'RBS, SBR', match: /\brbs\b|\bsbr\b|\bflip\b/, text: 'RBS: an old resistance that price broke, came back to, and held as support. SBR is the mirror image.' },
  { name: 'FVG', match: /\bfvg\b|fair value gap|\bgap\b/, text: 'Fair value gap. Price moved so fast that it left a hole between candles. Some traders wait for it to come back there.' },
  { name: 'Fib', match: /\bfib/, text: 'Fibonacci retracement. It shows how much of a move price has given back. Many people watch the part between 50% and 61.8%.' },
  { name: 'Stop', match: /\bstop(?:[- ]?loss)?\b/, text: 'The price where you admit the idea was wrong. The position closes there by itself, so one bad trade stays small.' },
  { name: 'Leverage', match: /\bleverage\b/, text: 'Trading a bigger size than the money you put in. At 10x, a 1% move is 10% of your margin, both ways.' },
  { name: 'Liquidation', match: /\bliquidat/, text: 'The price where the loss has eaten your margin and the position is closed for you. The higher the leverage, the closer it is.' },
  { name: 'Funding', match: /\bfunding\b/, text: 'A small fee between longs and shorts, every hour. When it is positive, longs pay shorts.' },
]

/** What the user can allow here. Level 3, orders without a tap, exists in the policy but is not offered. */
export const MAY = [
  { name: 'Only talk', does: 'Answers here and leaves your chart alone.', line: 'Only talks, draws nothing.' },
  { name: 'Draw', does: 'Also marks levels and pins notes on your chart.', line: 'Draws, but never builds orders.' },
  { name: 'Suggest orders', does: 'Also fills in an order. You approve every single one.', line: 'Asks you before every order.' },
]

/** What Kastrel can say about somebody else's analysis. */
export const VERDICT_NAME: Record<(typeof VERDICTS)[number], string> = { holds: 'Holds up', partly: 'Holds up in part', fails: 'Does not hold up', too_late: 'Too late' }

/** Offered in Help and in the docs. Most go to Claude; the short ones are done by rule. */
export const EXAMPLES = ['Is this a good place to go long?', 'What would prove you wrong?', 'Which side are the big accounts on?', 'Which news is coming?', 'Tell me when BTC moves 2%', 'Review my last trade', 'Draw a fib', 'Show RSI']
