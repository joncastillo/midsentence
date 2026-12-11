import { pageAudio, playback } from '../phoneAudio'
// Her own voice (Kokoro, emma) made in the browser, for when no companion is connected. The device's built-in speech stays
// the last resort: while the model is still arriving, where it is switched off, and on a device too slow to keep up.

// The second of three voices (user, 2026-12-11): the companion's, then Kokoro on the device, then the system's voice.
// On by default, phones included (user, 2026-12-11: 90 MB there, 310 MB on a computer with WebGPU); a device asking to
// save data fetches the model only when it is switched on in the companion's box. Measured on a 32-core desktop without the graphics card: 5.8 s to make a 2.4 s
// sentence, so a device that misses the first sound once uses the system's voice for the rest of the visit.
const KEY = 'midsentence_browser_voice' // 'on' | 'off'; unset = on for computers
const FIRST_SOUND_MS = 3500 // longer than this for the first sentence and the device's speech says the line instead

type Out = { type: 'ready' } | { type: 'built' } | { type: 'failed'; why: string } | { type: 'progress'; loaded: number; total: number } | { type: 'audio'; id: number; n: number; rate: number; audio: Float32Array; ms: number } | { type: 'error'; id: number; why: string }

let state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
let failure = '' // why it gave way, for the (i)
let got = { loaded: 0, total: 0 } // the model's download so far
let built = false // the model is in memory, the test line is being made
type Engine = 'webgpu' | 'wasm'
let engine: Engine = 'wasm'
// An engine that could not set Kokoro up on this device is not tried again for a week (user, 2026-12-12: an iPhone 14
// downloaded the 92 MB processor build and never finished setting it up, two minutes each visit).
const BROKEN = 'ms.kokoro.broken'
const WEEK = 7 * 864e5
const broken = (): Partial<Record<Engine, number>> => {
  try {
    return JSON.parse(localStorage.getItem(BROKEN) ?? '{}')
  } catch {
    return {}
  }
}
const markBroken = (e: Engine) => localStorage.setItem(BROKEN, JSON.stringify({ ...broken(), [e]: Date.now() }))
const usable = (e: Engine) => Date.now() - (broken()[e] ?? 0) > WEEK
// Set while a downloaded model is being set up, cleared when that ends either way. Still set at the next start means the
// page died during set-up (user, 2026-12-12: the 326 MB graphics build crashed Safari on an iPhone 14, "A problem
// repeatedly occurred"), so that engine is skipped like a failed one and the crash cannot repeat.
const SETTING_UP = 'ms.kokoro.settingup'
const phone = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820
const ENGINE_WORDS: Record<Engine, string> = { webgpu: 'the graphics chip', wasm: 'the processor' }
let stall: ReturnType<typeof setTimeout> | undefined
const STALL_MS = 120_000 // no progress for this long while loading: it gave up (Safari can drop a big download quietly)
const MB = (n: number) => Math.round(n / 1e6)
let worker: Worker | null = null
let misses = 0 // first sentences too slow in a row
const MISSES_TO_GIVE_UP = 2
let run = 0
let onAudio: ((m: Out) => void) | null = null
let playing: AudioBufferSourceNode[] = []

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
        : built
          ? `set up on ${ENGINE_WORDS[engine]}, making a test line`
          : got.total && got.loaded >= got.total
            ? `downloaded ${MB(got.total)} MB, setting up on ${ENGINE_WORDS[engine]}`
            : got.total
              ? `still downloading for ${ENGINE_WORDS[engine]}, ${MB(got.loaded)} of ${MB(got.total)} MB`
              : `still downloading for ${ENGINE_WORDS[engine]} (${engine === 'webgpu' ? 'about 330' : 'about 90'} MB, once)`

/** Starts fetching the model, once. Safe to call often. */
export function loadBrowserVoice(): void {
  if (state !== 'idle' || !browserVoiceWanted()) return
  const died = localStorage.getItem(SETTING_UP) as Engine | null
  if (died) markBroken(died), localStorage.removeItem(SETTING_UP)
  // The graphics chip where a computer's browser offers one (WebGPU, 326 MB once), else the processor (WebAssembly, 92 MB),
  // each tried in turn. Never the graphics build on a phone: it crashed Safari on an iPhone 14 (user, 2026-12-12).
  const engines = (['webgpu', 'wasm'] as Engine[]).filter((e) => (e === 'wasm' || ('gpu' in navigator && !phone())) && usable(e))
  const reasons: string[] = []
  const attempt = (i: number) => {
    if (i >= engines.length) {
      state = 'failed'
      failure = reasons.join('; ') || 'could not be set up on this device before (tried again in a week)'
      return
    }
    engine = engines[i]
    got = { loaded: 0, total: 0 }
    built = false
    state = 'loading'
    let w: Worker
    try {
      w = new Worker(new URL('./kokoroWorker.ts', import.meta.url), { type: 'module' })
    } catch {
      state = 'failed'
      failure = 'this browser cannot run it'
      return
    }
    worker = w
    const fail = (why: string) => {
      if (worker !== w || state !== 'loading') return
      localStorage.removeItem(SETTING_UP)
      clearTimeout(stall)
      w.terminate()
      worker = null
      markBroken(engine)
      reasons.push(`${ENGINE_WORDS[engine]}: ${why}`)
      attempt(i + 1)
    }
    const giveUp = () =>
      fail(built ? 'set up, but the test line never finished' : got.total && got.loaded >= got.total ? 'downloaded, but could not set it up' : `the download stopped${got.total ? ` at ${MB(got.loaded)} of ${MB(got.total)} MB` : ''}`)
    const watch = () => {
      clearTimeout(stall)
      stall = setTimeout(giveUp, STALL_MS)
    }
    watch()
    w.onmessage = (e: MessageEvent<Out>) => {
      const m = e.data
      if (m.type === 'progress') {
        got = { loaded: m.loaded, total: m.total }
        if (m.loaded >= m.total) localStorage.setItem(SETTING_UP, engine) // set-up is where memory runs out
        return watch()
      }
      if (m.type === 'built') return (built = true), watch()
      if (m.type === 'ready') return clearTimeout(stall), localStorage.removeItem(SETTING_UP), (state = 'ready')
      if (m.type === 'failed') return fail(`could not load (${m.why.slice(0, 80)})`)
      onAudio?.(m)
    }
    w.onerror = () => fail('could not load')
    w.postMessage({ type: 'load', device: engine })
  }
  attempt(0)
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
