// How an answer was delivered: filler words, pace and pauses. A line-for-line port of
// backend/midsentence/practice/delivery.py; hosted/test/delivery.test.mjs checks both give the same results.
// Change the two together.

export type Word = { text: string; start: number; end: number }
export type Delivery = {
  words: number
  seconds: number
  words_per_minute: number
  fillers: Record<string, number>
  filler_total: number
  fillers_per_minute: number
  long_pauses: number
  longest_pause_seconds: number
  start_delay_seconds: number
  length: 'ok' | 'short' | 'long'
  cadence: number[] // words a minute in CADENCE_S steps from the first word
  filler_times: number[] // when each filler came, seconds from the first word
  score: number
  notes: string[]
}
export type Target = [number, number] | null

const SOUNDS = new Set(['um', 'umm', 'uhm', 'uh', 'uhh', 'er', 'erm', 'ah', 'ahh', 'eh', 'hmm', 'hm', 'mm', 'mhm'])
const PHRASES = new Set(['you know', 'i mean', 'sort of', 'kind of', 'so yeah', 'or something'])
const CRUTCHES = new Set(['basically', 'literally', 'actually', 'honestly', 'obviously'])
const NOT_FILLER_BEFORE_LIKE = new Set(['i', 'would', 'looks', 'feels', 'seems', 'felt', 'looked', 'you', 'we', 'they'])
const LONG_PAUSE_S = 2.0
const GOOD_WPM: [number, number] = [120, 170]
const CADENCE_S = 5.0 // the pace line in the evaluation (user, 2026-12-13)

const norm = (text: string) => text.toLowerCase().replace(/[^a-z']/g, '')

/**
 * Python's round(): correct for the number's exact binary value, and an exact half goes to the even neighbour.
 * toFixed is exact too but sends halves upward, so only the exact-half case needs handling.
 */
export function pyRound(value: number, digits = 0): number {
  const exact = Math.abs(value).toFixed(60)
  const tail = exact.slice(exact.indexOf('.') + 1 + digits)
  if (/^50*$/.test(tail)) {
    const down = Number(exact.slice(0, exact.indexOf('.') + 1 + digits)) // truncated
    const lastDigit = Number(exact[exact.indexOf('.') + digits - (digits ? 0 : 1)])
    const magnitude = lastDigit % 2 === 0 ? down : down + 10 ** -digits
    return Math.sign(value) * Number(magnitude.toFixed(digits))
  }
  return Number(value.toFixed(digits))
}

/** Words a minute in CADENCE_S steps (the last step counts at least half a step) and when each filler came. */
function cadence(words: Word[], spoken: Word[], duration: number, fillerAt: number[]): { cadence: number[]; filler_times: number[] } {
  if (!spoken.length) return { cadence: [], filler_times: [] }
  const t0 = spoken[0].start
  const n = Math.max(1, Math.ceil(duration / CADENCE_S))
  const counts = new Array<number>(n).fill(0)
  for (const w of spoken) counts[Math.min(n - 1, Math.max(0, Math.floor((w.start - t0) / CADENCE_S)))] += 1
  const span = (k: number) => (k < n - 1 ? CADENCE_S : Math.max(duration - CADENCE_S * (n - 1), CADENCE_S / 2))
  return { cadence: counts.map((c, k) => pyRound((c * 60) / span(k))), filler_times: fillerAt.map((i) => pyRound(words[i].start - t0, 1)) }
}

export function analyse(words: Word[], target: Target = null): Delivery {
  const tokens = words.map((w) => norm(w.text))
  const counts = new Map<string, number>()
  const fillerAt: number[] = [] // the word each filler starts at
  let at = 0
  const add = (key: string) => (counts.set(key, (counts.get(key) ?? 0) + 1), fillerAt.push(at))

  let skip = -1
  tokens.forEach((token, i) => {
    if (i <= skip || !token) return
    at = i
    if (SOUNDS.has(token)) {
      add(token.startsWith('u') || token === 'er' || token === 'erm' ? 'um' : token.startsWith('a') || token.startsWith('e') ? 'ah' : 'hmm')
    } else if (i + 1 < tokens.length && PHRASES.has(`${token} ${tokens[i + 1]}`)) {
      add(`${token} ${tokens[i + 1]}`)
      skip = i + 1
    } else if (CRUTCHES.has(token)) {
      add(token)
    } else if (token === 'like' && isFillerLike(words, i)) {
      add('like')
    }
  })

  const spoken = words.filter((_, i) => tokens[i])
  const duration = spoken.length ? spoken[spoken.length - 1].end - spoken[0].start : 0
  const pauses: number[] = []
  for (let i = 1; i < spoken.length; i++) {
    const gap = spoken[i].start - spoken[i - 1].end
    if (gap >= LONG_PAUSE_S) pauses.push(pyRound(gap, 2))
  }
  const minutes = Math.max(duration, 1.0) / 60.0
  const fillers = Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1])) // stable, like Python's sorted
  const fillerTotal = [...counts.values()].reduce((a, b) => a + b, 0)
  const result: Delivery = {
    words: spoken.length,
    seconds: pyRound(duration, 1),
    words_per_minute: spoken.length ? pyRound(spoken.length / minutes) : 0,
    fillers,
    filler_total: fillerTotal,
    fillers_per_minute: spoken.length ? pyRound(fillerTotal / minutes, 1) : 0,
    long_pauses: pauses.length,
    longest_pause_seconds: pauses.length ? Math.max(...pauses) : 0,
    start_delay_seconds: spoken.length ? pyRound(spoken[0].start, 1) : 0,
    length: lengthVerdict(duration, target),
    ...cadence(words, spoken, duration, fillerAt),
    score: 0,
    notes: [],
  }
  result.score = score(result)
  result.notes = notes(result, target)
  return result
}

/** 'like' as a filler is usually set off by commas or pauses; 'I like', 'looks like', 'like a' usually is not. */
function isFillerLike(words: Word[], i: number): boolean {
  const raw = words[i].text.trim()
  const before = i ? words[i - 1].text.trim() : ''
  const setOff = raw.endsWith(',') || before.endsWith(',')
  const paused = (i > 0 && words[i].start - words[i - 1].end > 0.25) || (i + 1 < words.length && words[i + 1].start - words[i].end > 0.25)
  return setOff || (paused && !NOT_FILLER_BEFORE_LIKE.has(norm(before)))
}

function lengthVerdict(seconds: number, target: Target): Delivery['length'] {
  if (!target || seconds === 0) return 'ok'
  return seconds < target[0] * 0.75 ? 'short' : seconds > target[1] * 1.25 ? 'long' : 'ok'
}

export function score(d: Delivery): number {
  if (d.words < 8) return 1
  let value = 5.0
  const rate = d.fillers_per_minute
  value -= rate <= 2 ? 0 : rate <= 5 ? 1 : rate <= 9 ? 2 : 3
  const wpm = d.words_per_minute
  if (wpm < GOOD_WPM[0] - 25 || wpm > GOOD_WPM[1] + 30) value -= 1
  else if (wpm < GOOD_WPM[0] || wpm > GOOD_WPM[1]) value -= 0.5
  if (d.long_pauses >= 3 || d.longest_pause_seconds >= 5) value -= 1
  else if (d.long_pauses >= 1) value -= 0.5
  if (d.length !== 'ok') value -= 0.5
  return Math.max(1, Math.min(5, pyRound(value)))
}

export function notes(d: Delivery, target: Target): string[] {
  const out: string[] = []
  if (d.filler_total) {
    const top = Object.entries(d.fillers)
      .slice(0, 3)
      .map(([k, v]) => `"${k}" x${v}`)
      .join(', ')
    out.push(`${d.filler_total} filler words (${top}). A silent pause sounds more confident than a filler.`)
  } else {
    out.push('No filler words. That sounds composed.')
  }
  const wpm = d.words_per_minute
  if (wpm && wpm < GOOD_WPM[0]) out.push(`Pace was ${wpm} words a minute, a little slow. Aim for ${GOOD_WPM[0]}-${GOOD_WPM[1]}.`)
  else if (wpm > GOOD_WPM[1]) out.push(`Pace was ${wpm} words a minute, a little fast. Aim for ${GOOD_WPM[0]}-${GOOD_WPM[1]} and breathe between points.`)
  if (d.long_pauses) out.push(`${d.long_pauses} long pause(s), the longest ${pyRound(d.longest_pause_seconds)} seconds.`)
  if (target && d.length === 'short') out.push(`The answer ran ${pyRound(d.seconds)} seconds; ${target[0]}-${target[1]} gives you room for specifics.`)
  else if (target && d.length === 'long') out.push(`The answer ran ${pyRound(d.seconds)} seconds; try to land it within ${target[1]}.`)
  return out
}

export type FaceSummary = { framesAnalysed?: number; eyeContactPct?: number; longestGazeAwaySeconds?: number; expressiveness?: number; notes?: unknown[] }

/** Camera summary (computed in the browser) -> a 1-5 score. Null when the camera was off. */
export function presenceScore(face: FaceSummary | null): [number, string[]] | null {
  if (!face || !face.framesAnalysed) return null
  const eye = Number(face.eyeContactPct ?? 0)
  let value = eye >= 80 ? 5 : eye >= 65 ? 4 : eye >= 50 ? 3 : eye >= 35 ? 2 : 1
  if (Number(face.longestGazeAwaySeconds ?? 0) >= 5 && value > 1) value -= 1
  if (Number(face.expressiveness ?? 0.5) < 0.12 && value > 1) value -= 1
  let found = (face.notes ?? []).map(String).slice(0, 3)
  if (!found.length) found = [`You looked at the camera ${pyRound(eye)}% of the time.`]
  return [value, found]
}
