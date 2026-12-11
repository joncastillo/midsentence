// The interviewer's voice from the companion when no face is loaded (user, 2026-12-12, for `make text`): Kokoro on that
// computer's processor with a clone of the chosen Fish voice (`/speak`, one WAV a sentence). Asked first, before Kokoro in
// this browser and the device's own speech. The next sentence is made while the current one plays.

import { bridge, companionLink } from '../interview/companion'
import { playback } from '../phoneAudio'

let ctx: AudioContext | null = null
let run = 0
let playing: AudioBufferSourceNode | null = null
let wake: (() => void) | null = null

const sentences = (text: string) => (text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text]).map((s) => s.trim()).filter(Boolean)

/** A companion is connected without a face but with a voice of its own. */
export const companionSpeaks = () => {
  const l = companionLink()
  return l.found && !l.face && !!l.voice
}

export function stopCompanionVoice(): void {
  run++
  try {
    playing?.stop()
  } catch {
    /* already ended */
  }
  playing = null
  wake?.()
}

async function clip(text: string): Promise<ArrayBuffer | null> {
  try {
    const r = await fetch(`${bridge.base}/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 1500) }),
      signal: AbortSignal.timeout(20000),
    })
    return r.ok ? await r.arrayBuffer() : null
  } catch {
    return null
  }
}

/**
 * Says the text with the companion's voice. Returns '' when it was all said (or cut off), the words still unsaid when the
 * companion stopped answering part way, or null when not a sound came, so the caller says it another way.
 */
export async function sayOnCompanion(text: string): Promise<string | null> {
  stopCompanionVoice()
  const id = run
  const parts = sentences(text)
  ctx ??= new AudioContext()
  playback() // an iPhone may still be on the earpiece from the microphone
  void ctx.resume()
  const audio = ctx
  let next = clip(parts[0])
  for (let i = 0; i < parts.length; i++) {
    const wav = await next
    if (id !== run) return ''
    let buffer: AudioBuffer | null = null
    try {
      buffer = wav ? await audio.decodeAudioData(wav) : null
    } catch {
      buffer = null
    }
    if (!buffer) return i === 0 ? null : parts.slice(i).join(' ')
    if (i + 1 < parts.length) next = clip(parts[i + 1])
    await new Promise<void>((done) => {
      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(audio.destination)
      const finish = () => {
        if (wake === finish) wake = null
        if (playing === source) playing = null
        done()
      }
      source.onended = finish
      wake = finish
      playing = source
      source.start()
    })
    if (id !== run) return ''
  }
  return ''
}
