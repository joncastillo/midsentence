/**
 * iPhones: opening the microphone switches the page to "play and record", which sends sound to the quiet earpiece and
 * can pause audio that was already playing (the face's voice), and nothing switched it back (user, 2026-12-12: the face
 * moved but could not be heard). Safari 16.4+ lets a page say which it needs (`navigator.audioSession`); elsewhere these
 * do nothing.
 */
type Session = { type: string }
const session = (): Session | undefined => (navigator as unknown as { audioSession?: Session }).audioSession

/** Before asking for the microphone. */
export function recording(): void {
  try {
    const s = session()
    if (s) s.type = 'play-and-record'
  } catch {
    /* not offered here */
  }
}

/** After the microphone is released: sound back to the loudspeaker. */
export function playback(): void {
  try {
    const s = session()
    if (s) s.type = 'playback'
  } catch {
    /* not offered here */
  }
}

/** Keeps an audio clock running: a phone pauses it ("interrupted", "suspended") around the microphone. */
export function keepRunning(audio: AudioContext): () => void {
  const wake = () => {
    if (audio.state !== 'running' && audio.state !== 'closed') void audio.resume().catch(() => {})
  }
  audio.addEventListener('statechange', wake)
  const timer = setInterval(wake, 1000)
  return () => {
    audio.removeEventListener('statechange', wake)
    clearInterval(timer)
  }
}
