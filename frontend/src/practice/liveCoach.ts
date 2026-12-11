// The live coach: while an answer is being given, the habits heard and seen so far are tallied, and when one of them
// has piled up she stops the answer, says kindly what to change, and asks the question again.
// The words come from short stretches of the recording transcribed as you speak; the eyes from the camera, on the device.
import type { TimedWord } from './practiceApi'

export type Tally = { fillers: number; heard: Record<string, number>; fast: number; away: number; windows: number; touch: number; slouch: number; bodyWindows: number }
export const newTally = (): Tally => ({ fillers: 0, heard: {}, fast: 0, away: 0, windows: 0, touch: 0, slouch: 0, bodyWindows: 0 })

export const WINDOW_S = 8 // how often a stretch is listened back to
export const MAX_INTERRUPTIONS = 2 // per question: after that she lets you finish, and the scores say the rest
const FILLERS_TO_STOP = 4
const FAST_WPM = 195
const FAST_WINDOWS_TO_STOP = 2
const AWAY_SHARE = 0.45 // looking at the camera for less than this share of a stretch counts as looking away
const AWAY_WINDOWS_TO_STOP = 2

const SOUND = /^(u+h*m*|e+r+m*|a+h+|e+h+|h+m+|m+h*m+)$/
const norm = (w: string) => w.toLowerCase().replace(/[^a-z']/g, '')

/** Adds one transcribed stretch: filler sounds and phrases, and whether it was rushed. */
export function addWords(t: Tally, words: TimedWord[]): void {
  const said = words.map((w) => norm(w.text)).filter(Boolean)
  const note = (what: string) => ((t.fillers += 1), (t.heard[what] = (t.heard[what] ?? 0) + 1))
  said.forEach((w, i) => {
    if (SOUND.test(w)) note(w.startsWith('u') || w.startsWith('e') ? 'um' : w.startsWith('a') ? 'ah' : 'hmm')
    else if ((w === 'know' && said[i - 1] === 'you') || (w === 'mean' && said[i - 1] === 'i')) note(w === 'know' ? 'you know' : 'I mean')
  })
  const real = said.filter((w) => !SOUND.test(w)).length
  const seconds = words.length ? words[words.length - 1].end - words[0].start : 0
  if (real >= 14 && seconds > 3 && (real / seconds) * 60 > FAST_WPM) t.fast += 1
}

/** Adds one stretch of camera samples: the share of it spent looking at the camera. */
export function addLook(t: Tally, share: number): void {
  t.windows += 1
  if (share < AWAY_SHARE) t.away += 1
}

/** Adds one stretch of posture and hands: the share of it with a hand at the face, and the share spent sunk. */
export function addBody(t: Tally, touchShare: number, slouchShare: number): void {
  t.bodyWindows += 1
  if (touchShare > 0.3) t.touch += 1
  if (slouchShare > 0.6) t.slouch += 1
}

/** What she says when a habit has piled up, or null while all is well. One thing at a time, the kind way round. */
export function verdict(t: Tally): { kind: 'fillers' | 'pace' | 'eyes' | 'hands' | 'posture'; say: string; shown: string } | null {
  if (t.fillers >= FILLERS_TO_STOP) {
    const top = Object.entries(t.heard).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([w]) => `"${w}"`).join(' and ')
    return { kind: 'fillers', say: `You were making sense. I heard a few fillers back there, like ${top}. When you need a moment, try a short silent pause instead: it sounds confident.`, shown: `Fillers (${top}): pause silently instead.` }
  }
  if (t.fast >= FAST_WINDOWS_TO_STOP) return { kind: 'pace', say: 'You have good energy. You were going quite fast, though. Slow down a little, and let each sentence land before the next.', shown: 'Going fast: slow down and let each sentence land.' }
  if (t.away >= AWAY_WINDOWS_TO_STOP) return { kind: 'eyes', say: 'What you were saying was fine. Your eyes kept drifting away, though. Look at the camera as if it were me.', shown: 'Eyes drifting: look at the camera.' }
  if (t.touch >= 2) return { kind: 'hands', say: 'Your answer was on track. Your hand kept going to your face, though. Rest your hands on the desk, and use them only to make a point.', shown: 'Hand at your face: rest your hands on the desk.' }
  if (t.slouch >= 2) return { kind: 'posture', say: 'Good content so far. You have sunk down in your seat, though. Sit tall again, shoulders loose.', shown: 'Sinking in your seat: sit tall again.' }
  return null
}

/** The running tally, for the page while you speak. */
export function chips(t: Tally, camera: boolean): string[] {
  return [t.fillers ? `Fillers ${t.fillers}` : 'No fillers', t.fast ? 'A little fast' : 'Pace steady', ...(camera && t.windows ? [t.away ? 'Eyes drifting' : 'Eyes on camera'] : []), ...(camera && t.bodyWindows ? [t.touch ? 'Hand at face' : t.slouch ? 'Sinking' : 'Posture steady'] : [])]
}
