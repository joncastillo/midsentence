// Her own voice (Kokoro, emma) made in the browser, for when no companion is connected. The device's built-in speech stays
// the last resort: while the model is still arriving, where it is switched off, and on a device too slow to keep up.

// Off unless switched on in the companion's box: measured 2026-12-11 on a 32-core desktop without the graphics card, a
// sentence took twice as long to make as to say (5.8 s before a 2.4 s line began), and the graphics-card path is unproven.
const KEY = 'midsentence_browser_voice' // 'on' | anything else = off
const FIRST_SOUND_MS = 6000 // longer than this for the first sentence and the device's speech says the line instead

type Out = { type: 'ready' } | { type: 'failed'; why: string } | { type: 'audio'; id: number; n: number; rate: number; audio: Float32Array; ms: number } | { type: 'error'; id: number; why: string }

let state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
let worker: Worker | null = null
let ctx: AudioContext | null = null
let run = 0
let slow = 0
let onAudio: ((m: Out) => void) | null = null
let playing: AudioBufferSourceNode[] = []

export function browserVoiceWanted(): boolean {
  return typeof Worker !== 'undefined' && typeof AudioContext !== 'undefined' && localStorage.getItem(KEY) === 'on'
}
export function setBrowserVoice(on: boolean): void {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  if (on) loadBrowserVoice()
  else stopBrowserVoice()
}
export const browserVoiceState = () => (browserVoiceWanted() ? state : 'off')
export const browserVoiceReady = () => state === 'ready' && browserVoiceWanted()

/** Starts fetching the model, once. Safe to call often. */
export function loadBrowserVoice(): void {
  if (state !== 'idle' || !browserVoiceWanted()) return
  state = 'loading'
  try {
    worker = new Worker(new URL('./kokoroWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    state = 'failed'
    return
  }
  worker.onmessage = (e: MessageEvent<Out>) => {
    const m = e.data
    if (m.type === 'ready') state = 'ready'
    else if (m.type === 'failed') state = 'failed'
    else onAudio?.(m)
  }
  worker.onerror = () => (state = 'failed')
  // The graphics card where the browser offers one (several times faster), else plain WebAssembly.
  worker.postMessage({ type: 'load', device: 'gpu' in navigator ? 'webgpu' : 'wasm' })
}

export function stopBrowserVoice(): void {
  run++
  worker?.postMessage({ type: 'cancel', id: run })
  playing.forEach((s) => {
    try {
      s.stop()
    } catch {
      // already ended
    }
  })
  playing = []
  onAudio?.({ type: 'error', id: -1, why: 'stopped' })
}

const sentences = (text: string) => (text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text]).map((s) => s.trim()).filter(Boolean)

/**
 * Says the text in her voice, sentence by sentence. Resolves true when she has finished or was cut off; false when this
 * device could not produce the first sound in time, so the caller says the line with the device's speech instead.
 */
export function sayInBrowser(text: string): Promise<boolean> {
  if (!worker || state !== 'ready') return Promise.resolve(false)
  stopBrowserVoice()
  const id = run
  const parts = sentences(text)
  ctx ??= new AudioContext()
  void ctx.resume()
  const audio = ctx
  return new Promise((resolve) => {
    let next = 0 // when the next sentence may begin, on the audio clock
    let got = 0
    const end = (spoke: boolean) => {
      clearTimeout(wait)
      if (onAudio === hear) onAudio = null
      resolve(spoke)
    }
    const wait = setTimeout(() => {
      if (got) return
      if (++slow >= 2) state = 'failed' // too slow here: the device's speech from now on
      stopBrowserVoice()
      end(false)
    }, FIRST_SOUND_MS)
    const hear = (m: Out) => {
      if (m.type === 'error') return end(m.id === -1 || got > 0) // cut off counts as said; a failure before any sound does not
      if (m.type !== 'audio' || m.id !== id || id !== run) return
      got++
      const buffer = audio.createBuffer(1, m.audio.length, m.rate)
      buffer.copyToChannel(m.audio as Float32Array<ArrayBuffer>, 0)
      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(audio.destination)
      next = Math.max(next, audio.currentTime + 0.02)
      source.start(next)
      next += buffer.duration
      playing.push(source)
      if (m.n === parts.length - 1) source.onended = () => id === run && end(true)
    }
    onAudio = hear
    parts.forEach((part, n) => worker!.postMessage({ type: 'say', id, n, text: part }))
  })
}
