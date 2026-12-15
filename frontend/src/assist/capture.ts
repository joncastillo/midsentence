// Assist's ears (user, 2026-12-14; after Agent_Assist's audio loop): the sound of a call, from a shared tab or screen, and
// optionally the microphone. Each is cut into utterances by loudness (a stretch of speech ends after a short silence)
// and handed over as a 16 kHz mono WAV, ready for /api/practice/transcribe. Nothing is recorded beyond the utterance
// being cut. A browser can only share a call's sound from Chrome or Edge on a computer.

export type Source = 'speaker' | 'mic'
export type Utterance = { source: Source; wav: Blob; seconds: number; at: number }
export type CaptureHandlers = {
  onUtterance: (u: Utterance) => void
  onLevel?: (source: Source, level: number) => void
  /** The share was stopped from the browser's own bar, or a device went away. */
  onEnded?: (source: Source) => void
}

const RATE = 16000
const FRAME = 1600 // 100 ms
const END_SILENCE_S = 0.7 // Agent_Assist: 0.6 to 0.8 s of silence ends an utterance
const MIN_SPEECH_S = 0.4 // shorter is a click or a cough
const MAX_UTTERANCE_S = 25 // one long speech is cut here and carries on
const PRE_ROLL_FRAMES = 3 // the 0.3 s before the loudness crossed the line, so a first word is not clipped

const WORKLET = `
class AssistTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0 }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0 }
    }
    return true
  }
}
registerProcessor('assist-tap', AssistTap)
`

/** 16 kHz mono 16-bit WAV from float samples. */
export function wavOf(frames: Float32Array[]): Blob {
  const samples = frames.reduce((n, f) => n + f.length, 0)
  const out = new DataView(new ArrayBuffer(44 + samples * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  out.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVEfmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true) // PCM
  out.setUint16(22, 1, true) // mono
  out.setUint32(24, RATE, true)
  out.setUint32(28, RATE * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  text(36, 'data')
  out.setUint32(40, samples * 2, true)
  let at = 44
  for (const f of frames)
    for (let i = 0; i < f.length; i++, at += 2) out.setInt16(at, Math.max(-1, Math.min(1, f[i])) * 32767, true)
  return new Blob([out], { type: 'audio/wav' })
}

/** Cuts a stream of 100 ms frames into utterances. The loudness line follows the room's own noise, so a fan is not speech. */
export class Segmenter {
  private floor = 0
  private preRoll: Float32Array[] = []
  private heard: Float32Array[] = []
  private speaking = false
  private quiet = 0 // seconds of silence since the last loud frame
  private loud = 0 // seconds of speech in this utterance
  private since = 0 // seconds into the utterance
  private startedAt = 0

  private readonly source: Source
  private readonly minLevel: number // the quietest line: a loopback's silence is exactly zero, a microphone's is not
  private readonly emit: (u: Utterance) => void
  private readonly clock: () => number

  constructor(source: Source, minLevel: number, emit: (u: Utterance) => void, clock: () => number) {
    this.source = source
    this.minLevel = minLevel
    this.emit = emit
    this.clock = clock
  }

  feed(frame: Float32Array): number {
    let sum = 0
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
    const level = Math.sqrt(sum / frame.length)
    const line = Math.max(this.minLevel, this.floor * 3)
    const loud = level >= line
    const step = frame.length / RATE
    if (!loud) this.floor = this.floor === 0 ? level : this.floor * 0.98 + level * 0.02 // learnt from the quiet frames only
    if (loud) {
      if (!this.speaking) {
        this.speaking = true
        this.heard = [...this.preRoll]
        this.loud = 0
        this.since = this.heard.length * step
        this.startedAt = this.clock() - this.since
      }
      this.quiet = 0
      this.loud += step
    } else if (this.speaking) this.quiet += step
    if (this.speaking) {
      this.heard.push(frame)
      this.since += step
      if (this.quiet >= END_SILENCE_S || this.since >= MAX_UTTERANCE_S) this.finish()
    } else {
      this.preRoll.push(frame)
      if (this.preRoll.length > PRE_ROLL_FRAMES) this.preRoll.shift()
    }
    return level
  }

  /** Ends the utterance in hand (the sharing stopped, or Stop was pressed). */
  flush(): void {
    if (this.speaking) this.finish()
  }

  private finish(): void {
    const frames = this.heard
    const spoke = this.loud
    this.heard = []
    this.speaking = false
    this.quiet = 0
    this.preRoll = []
    if (spoke < MIN_SPEECH_S) return
    this.emit({ source: this.source, wav: wavOf(frames), seconds: frames.length * (FRAME / RATE), at: this.startedAt })
  }
}

export type Capture = { stop: () => void; sources: Source[]; /** A picture of the shared screen or tab now, or null when only the microphone is listened to. */ snapshot: () => Promise<Blob | null> }

const SHOT_EDGE = 1600 // the longest side of a screenshot sent for explaining

/** A picture (a file, a paste, a video frame) as a JPEG no larger than SHOT_EDGE on its longest side. */
export async function shotOf(source: Blob | HTMLVideoElement): Promise<Blob> {
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : null
  const w = bitmap?.width ?? (source as HTMLVideoElement).videoWidth
  const h = bitmap?.height ?? (source as HTMLVideoElement).videoHeight
  if (!w || !h) throw new Error('The picture was empty.')
  const k = Math.min(1, SHOT_EDGE / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * k)
  canvas.height = Math.round(h * k)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff' // a transparent picture would turn black as a JPEG
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage((bitmap ?? source) as CanvasImageSource, 0, 0, canvas.width, canvas.height)
  bitmap?.close()
  return await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made.'))), 'image/jpeg', 0.85))
}

/** One frame of a shared stream: the video is played only for the moment it takes. */
async function frameOf(shared: MediaStream): Promise<Blob> {
  const video = document.createElement('video')
  video.muted = true
  video.srcObject = new MediaStream(shared.getVideoTracks())
  try {
    await video.play()
    if (!video.videoWidth) await new Promise<void>((ok) => (video.onloadeddata = () => ok()))
    await new Promise((ok) => setTimeout(ok, 150)) // a frame must have been painted
    return await shotOf(video)
  } finally {
    video.pause()
    video.srcObject = null
  }
}

/** What the call's share asks for. Options a browser does not know are ignored (Firefox and Safari offer no system audio). */
export const SYSTEM_AUDIO_SHARE = {
  video: { frameRate: 1, displaySurface: 'monitor' }, // the picker opens on Entire screen
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false, restrictOwnAudio: true },
  systemAudio: 'include', // offer "Also share system audio" (Chrome and Edge on Windows and ChromeOS)
  windowAudio: 'system', // where a browser can share a window's sound, take the whole system's
  monitorTypeSurfaces: 'include',
  selfBrowserSurface: 'exclude', // never this tab: it would only hear itself
  surfaceSwitching: 'exclude',
  preferCurrentTab: false,
} as DisplayMediaStreamOptions

/**
 * Starts listening. `speaker` asks the browser to share the screen with the system's sound (Entire screen, "Also share system audio");
 * `mic` opens the microphone. Rejects with a sentence the page can show. Call from a tap.
 */
export async function startCapture(want: { speaker: boolean; mic: boolean }, h: CaptureHandlers): Promise<Capture> {
  if (!want.speaker && !want.mic) throw new Error('Choose what to listen to.')
  const streams: MediaStream[] = []
  const stopStreams = () => streams.forEach((s) => s.getTracks().forEach((t) => t.stop()))
  try {
    let call: MediaStream | null = null
    if (want.speaker) {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("This browser cannot share a call's sound. Use Chrome or Edge on a computer, or listen with the microphone.")
      let shared: MediaStream
      try {
        // System audio (user, 2026-12-15: a Teams call in its desktop app was not heard). A window share carries no sound in
        // Chrome or Edge, and a tab share only that tab's, so the picker opens on Entire screen with "Also share system
        // audio" offered: every app's sound, Teams, Zoom or a browser tab alike. This page's own sound is left out where the
        // browser can (restrictOwnAudio), so a spoken answer is not heard back as the interviewer.
        // The picture is only for a screenshot taken on request: one frame a second is all it needs.
        shared = await navigator.mediaDevices.getDisplayMedia(SYSTEM_AUDIO_SHARE)
      } catch (e) {
        throw new Error((e as DOMException).name === 'NotAllowedError' ? 'Sharing was cancelled.' : `Sharing failed: ${(e as Error).message}`)
      }
      streams.push(shared)
      if (!shared.getAudioTracks().length) {
        const surface = (shared.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface
        throw new Error(surface === 'window'
          ? 'A window cannot share its sound. Press Start again, choose Entire screen and tick "Also share system audio".'
          : 'That share had no sound. Press Start again, choose Entire screen and tick "Also share system audio".')
      }
      call = new MediaStream(shared.getAudioTracks())
    }
    let mine: MediaStream | null = null
    if (want.mic) {
      try {
        mine = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      } catch {
        throw new Error('The microphone is blocked or in use by another app.')
      }
      streams.push(mine)
    }

    const audio = new AudioContext({ sampleRate: RATE })
    void audio.resume()
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
    await audio.audioWorklet.addModule(url)
    URL.revokeObjectURL(url)
    const began = performance.now()
    const clock = () => (performance.now() - began) / 1000
    const silent = audio.createGain() // the shared sound must not play back here: it is already playing where it comes from
    silent.gain.value = 0
    silent.connect(audio.destination)
    const segmenters: Segmenter[] = []
    const sources: Source[] = []
    const tap = (stream: MediaStream, source: Source, minLevel: number) => {
      const seg = new Segmenter(source, minLevel, h.onUtterance, clock)
      segmenters.push(seg)
      sources.push(source)
      const node = new AudioWorkletNode(audio, 'assist-tap')
      let last = 0
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const level = seg.feed(e.data)
        const now = performance.now()
        if (h.onLevel && now - last > 150) (h.onLevel(source, level), (last = now))
      }
      audio.createMediaStreamSource(stream).connect(node)
      node.connect(silent)
      stream.getAudioTracks().forEach((t) => (t.onended = () => h.onEnded?.(source)))
    }
    if (call) tap(call, 'speaker', 0.004)
    if (mine) tap(mine, 'mic', 0.012)
    const sharedStream = streams[0] && want.speaker ? streams[0] : null
    return {
      sources,
      snapshot: async () => (sharedStream?.getVideoTracks().some((t) => t.readyState === 'live') ? await frameOf(sharedStream) : null),
      stop: () => {
        segmenters.forEach((s) => s.flush())
        stopStreams()
        void audio.close()
      },
    }
  } catch (e) {
    stopStreams()
    throw e
  }
}
