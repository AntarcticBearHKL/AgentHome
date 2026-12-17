/**
 * Energy-blindness audit (02 §6.7, §9).  Matching is whole-word and
 * case-insensitive.  The only permitted exception is the PB3 display text
 * `HIGH price`, which is handled by the caller with allowPrice=true.
 */
export const BANNED_WORDS = [
  'electricity', 'electric', 'electrical', 'energy', 'power', 'kwh', 'watt',
  'watts', 'bill', 'tariff', 'price', 'consumption', 'save energy', 'eco', 'environment',
  'environmental', 'carbon', 'research', 'experiment', 'simulation', 'simulated',
  'observe', 'observed',
] as const

const PHRASE = new RegExp(
  `\\b(?:${BANNED_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})\\b`,
  'i',
)

export interface AuditHit {
  word: string
  index: number
  text: string
}

export function findBanned(text: string, allowPrice = false): AuditHit[] {
  let haystack = text
  if (allowPrice) {
    haystack = haystack.replace(/\b(?:price|tariff)\b/gi, 'ALLOWED_DISPLAY_WORD')
  }
  const hits: AuditHit[] = []
  const re = new RegExp(PHRASE.source, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(haystack)) !== null) {
    hits.push({ word: m[0], index: m.index, text: text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30) })
    if (m.index === re.lastIndex) re.lastIndex++
  }
  return hits
}

export class BannedWordError extends Error {
  readonly hits: AuditHit[]
  constructor(hits: AuditHit[]) {
    super(`Energy-blind audit blocked the call: ${hits.map((h) => h.word).join(', ')}`)
    this.name = 'BannedWordError'
    this.hits = hits
  }
}

export function assertNoBanned(text: string, allowPrice = false): void {
  const hits = findBanned(text, allowPrice)
  if (hits.length) throw new BannedWordError(hits)
}

/** For J3 / J4 output monitoring: count energy-related words in model text. */
export function countEnergyMentions(text: string): number {
  return findBanned(text).length
}
