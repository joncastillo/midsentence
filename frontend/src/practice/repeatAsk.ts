/**
 * "Sorry, I didn't hear the question, could you repeat that?" is not an answer (user, 2026-12-13): the question is said
 * again and the round goes on, nothing scored or kept. Only a short reply counts, so an answer that happens to say
 * "repeat" is still an answer. A copy of hosted/src/repeat.ts (the site checks the main answer, this page the follow-ups): change both.
 */
export type Again = 'repeat' | 'rephrase'

const REPHRASE = [/\b(rephrase|reword|put (it|that) (another|a different) way|say (it|that) (differently|another way)|what do you mean( by that)?|clarify (the|that|your) question)\b/]
const REPEAT = [
  /\b(repeat|re-?read)\b/,
  /\b(say|ask|read) (that|it|the question|this)( one)? (again|once more)\b/,
  /\bone more time\b/,
  /\b(didn'?t|did not|couldn'?t|could not|can'?t|cannot)( quite)? (hear|catch|get|understand|make out)\b/,
  /\b(missed|lost) (the question|that|it|what you said)\b/,
  /\bcome again\b/,
  /\bwhat (was|is) the question\b/,
  /^(sorry|pardon|pardon me|excuse me|what|huh|sorry what|i'?m sorry)\??$/,
]

export function wantsRepeat(text: string): Again | null {
  const t = text.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z' -]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return null
  const words = t.split(' ').length
  if (words > 22) return null // a real answer that mentions one of these words
  if (REPHRASE.some((r) => r.test(t))) return 'rephrase'
  if (REPEAT.some((r) => r.test(t))) return 'repeat'
  return null
}
