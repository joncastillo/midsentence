// What Assist makes of a transcript before it is shown (ported from Agent_Assist's core/text_cleanup.py and settings.py).

const norm = (text: string) => (text.toLowerCase().match(/\w+/g) ?? []).join(' ')

/** Whisper writes these over silence and noise. Dropped only from a very short stretch, where they are not real speech. */
const SILENCE_GHOSTS = new Set(['you', 'thank you', 'thanks', 'thanks for watching', 'thank you for watching', 'bye', 'bye bye', 'okay', 'oh', 'uh', 'um', 'hmm', 'mm'])

/** Removes adjacent repeated phrases of at least two words ("so I led the so I led the migration"). */
export function removeRepeats(text: string): string {
  const words = text.split(/\s+/).filter(Boolean)
  const out: string[] = []
  let changed = false
  for (const w of words) {
    out.push(w)
    for (let size = Math.min(12, Math.floor(out.length / 2)); size > 1; size--) {
      if (norm(out.slice(-2 * size, -size).join(' ')) !== '' && norm(out.slice(-2 * size, -size).join(' ')) === norm(out.slice(-size).join(' '))) {
        out.splice(-size)
        changed = true
        break
      }
    }
  }
  return changed ? out.join(' ') : text
}

/** The text worth showing, or '' when the stretch was only noise. */
export function tidy(text: string, seconds: number): string {
  const t = removeRepeats(text.replace(/[嗯。]/g, '').replace(/\s+/g, ' ').trim())
  if (!norm(t)) return ''
  if (seconds < 1.6 && SILENCE_GHOSTS.has(norm(t))) return ''
  return t
}

const similar = (a: string, b: string) => {
  // Dice coefficient on word pairs: cheap, and enough to tell the same sentence heard twice from two different ones.
  const pairs = (s: string) => {
    const w = s.split(' ')
    const out = new Map<string, number>()
    for (let i = 0; i < w.length - 1; i++) out.set(`${w[i]} ${w[i + 1]}`, (out.get(`${w[i]} ${w[i + 1]}`) ?? 0) + 1)
    return out
  }
  const x = pairs(a)
  const y = pairs(b)
  let shared = 0
  let total = 0
  for (const n of x.values()) total += n
  for (const n of y.values()) total += n
  for (const [k, n] of x) shared += Math.min(n, y.get(k) ?? 0)
  return total ? (2 * shared) / total : 0
}

/**
 * The same line caught by the call's sound and by the microphone (speakers, no headset). The call's copy is the one kept:
 * a microphone copy arriving second is dropped, one that arrived first is taken back (`replaces` is its line's id).
 */
export class RecentLines {
  private items: { at: number; source: string; text: string; line?: number }[] = []
  private readonly windowS: number
  constructor(windowS = 8) {
    this.windowS = windowS
  }
  check(text: string, source: string, now = performance.now() / 1000): { dup: boolean; replaces?: number } {
    const n = norm(text)
    this.items = this.items.filter((i) => now - i.at <= this.windowS)
    const hit = n.length >= 18 ? this.items.find((i) => i.source !== source && Math.abs(n.length - i.text.length) <= Math.max(10, n.length * 0.3) && similar(n, i.text) >= 0.7) : undefined
    if (hit && source === 'speaker') {
      this.items = this.items.filter((i) => i !== hit)
      this.items.push({ at: now, source, text: n })
      return { dup: false, replaces: hit.line }
    }
    if (!hit) this.items.push({ at: now, source, text: n })
    return { dup: !!hit }
  }
  isDuplicate(text: string, source: string, now?: number): boolean {
    return this.check(text, source, now).dup
  }
  /** Says which line of the transcript the last text became, so a later copy from the call can take its place. */
  tag(line: number): void {
    const last = this.items[this.items.length - 1]
    if (last) last.line = line
  }
}
