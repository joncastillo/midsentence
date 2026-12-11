import { pageAudio, playback } from '../phoneAudio'
// Her own voice (Kokoro, emma) made in the browser, for when no companion is connected. The device's built-in speech stays
// the last resort: while the model is still arriving, where it is switched off, and on a device too slow to keep up.

// The second of three voices (user, 2026-12-11): the companion's, then Kokoro on the device, then the system's voice.
// On by default, phones included (user, 2026-12-11: 90 MB there, 310 MB on a computer with WebGPU); a device asking to
// save data fetches the model only when it is switched on in the companion's box. Measured on a 32-core desktop without the graphics card: 5.8 s to make a 2.4 s
// sentence, so a device that misses the first sound once uses the system's voice for the rest of the visit.
const KEY = 'midsentence_browser_voice' // 'on' | 'off'; unset = on for computers
const FIRST_SOUND_MS = 3500 // longer than this for the first sentence and the device's speech says the line instead

type Out = { type: 'ready' } | { type: 'failed'; why: string } | { type: 'progress'; loaded: number; total: number } | { type: 'audio'; id: number; n: number; rate: number; audio: Float32Array; ms: number } | { type: 'error'; id: number; why: string }

let state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
let failure = '' // why it gave way, for the (i)
let got = { loaded: 0, total: 0 } // the model's download so far
let stall: ReturnType<typeof setTimeout> | undefined
const STALL_MS = 120_000 // no progress for this long while loading: it gave up (Safari can drop a big download quietly)
const MB = (n: number) => Math.round(n / 1e6)
let worker: Worker | null = null
let misses = 0 // first sentences too slow in a row
const MISSES_TO_GIVE_UP = 2
let run = 0
let onAudio: ((m: Out) => void) | null = null
let playing: AudioBufferSourceNode[] = []

const phone = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820
const saving = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData

export function browserVoiceWanted(): boolean {
  const saved = localStorage.getItem(KEY)
  return typeof Worker !== 'undefined' && typeof AudioContext !== 'undefined' && (saved ? saved === 'on' : !saving())
}
export function setBrowserVoice(on: boolean): void {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  if (on) loadBrowserVoice()
  else stopBrowserVoice()
}
export const browserVoiceState = () => (browserVoiceWanted() ? state : 'off')
export const browserVoiceReady = () => state === 'ready' && browserVoiceWanted()
/** Why Kokoro in this browser is not speaking, in words for the (i), or '' when it is. */
export const browserVoiceNote = () =>
  !browserVoiceWanted()
    ? 'switched off on this device'
    : state === 'ready'
      ? ''
      : state === 'failed'
        ? failure || 'could not load here'
        : got.total && got.loaded >= got.total
          ? `downloaded ${MB(got.total)} MB, setting up`
          : got.total
            ? `still downloading, ${MB(got.loaded)} of ${MB(got.total)} MB`
            : 'still downloading (about 90 MB, once)'

/** Starts fetching the model, once. Safe to call often. */
export function loadBrowserVoice(): void {
  if (state !== 'idle' || !browserVoiceWanted()) return
  state = 'loading'
  try {
    worker = new Worker(new URL('./kokoroWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    state = 'failed'
    failure = 'this browser cannot run it'
    return
  }
  const giveUp = () => {
    if (state !== 'loading') return
    state = 'failed'
    failure = got.total && got.loaded >= got.total ? 'downloaded, but this device could not set it up' : `the download stopped${got.total ? ` at ${MB(got.loaded)} of ${MB(got.total)} MB` : ''}`
    worker?.terminate()
  }
  const watch = () => {
    clearTimeout(stall)
    stall = setTimeout(giveUp, STALL_MS)
  }
  watch()
  worker.onmessage = (e: MessageEvent<Out>) => {
    const m = e.data
    if (m.type === 'progress') return (got = { loaded: m.loaded, total: m.total }), watch()
    if (m.type === 'ready' || m.type === 'failed') clearTimeout(stall)
    if (m.type === 'ready') state = 'ready'
    else if (m.type === 'failed') (state = 'failed'), (failure = `could not load here (${m.why.slice(0, 80)})`)
    else onAudio?.(m)
  }
  worker.onerror = () => ((state = 'failed'), (failure = 'could not load here'))
  // The graphics card where the browser offers one (several times faster), else plain WebAssembly.
  // A phone always takes the small build (90 MB): the graphics-card build is 310 MB.
  worker.postMessage({ type: 'load', device: 'gpu' in navigator && !phone() ? 'webgpu' : 'wasm' })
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
  playback() // an iPhone may still be on the earpiece from the microphone
  const audio = pageAudio()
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
      // Too slow for this line: the system's voice says it. Twice in a row and it is the system's voice for the visit
      // (user, 2026-12-12: one slow first sentence on an iPhone used to switch Kokoro off at once).
      if (++misses >= MISSES_TO_GIVE_UP) {
        state = 'failed'
        failure = `too slow on this device (the first sentence took over ${FIRST_SOUND_MS / 1000} s, twice)`
      }
      stopBrowserVoice()
      end(false)
    }, FIRST_SOUND_MS)
    const hear = (m: Out) => {
      if (m.type === 'error') return end(m.id === -1 || got > 0) // cut off counts as said; a failure before any sound does not
      if (m.type !== 'audio' || m.id !== id || id !== run) return
      got++
      misses = 0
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
