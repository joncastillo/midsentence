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

/** After the microphone is released: sound back to the loudspeaker, and players told so (see `onMicClosed`). */
export function playback(): void {
  try {
    const s = session()
    if (s && s.type !== 'playback') {
      s.type = 'playback'
      setTimeout(() => dispatchEvent(new Event(MIC_CLOSED)), 60) // after the phone has switched
    }
  } catch {
    /* not offered here */
  }
}

const MIC_CLOSED = 'ms-mic-closed'
/** Called after the microphone was released on a phone that switches its sound for it. Returns the unsubscribe. */
export function onMicClosed(callback: () => void): () => void {
  addEventListener(MIC_CLOSED, callback)
  return () => removeEventListener(MIC_CLOSED, callback)
}

/** Called on any tap or key press: a phone lets a paused audio clock start again only then. */
export function onTap(callback: () => void): () => void {
  const opts = { capture: true, passive: true }
  for (const type of ['pointerdown', 'touchend', 'keydown']) addEventListener(type, callback, opts)
  return () => {
    for (const type of ['pointerdown', 'touchend', 'keydown']) removeEventListener(type, callback, opts)
  }
}

let shared: AudioContext | null = null
/**
 * One audio clock for the voices made on the page (Kokoro here, the companion's /speak). A phone starts a clock made
 * outside a tap paused and lets it run only from a tap (user, 2026-12-12), so it is made at the first tap and woken
 * again by every later one.
 */
export function pageAudio(): AudioContext {
  shared ??= new AudioContext()
  if (shared.state !== 'running') void shared.resume().catch(() => {})
  return shared
}
if (typeof window !== 'undefined' && typeof AudioContext !== 'undefined') {
  onTap(() => {
    const first = !shared
    pageAudio()
    if (first && shared) keepRunning(shared)
  })
}

/**
 * How loud the interviewer is playing right now (user, 2026-12-14: questions still cut off on a desktop, the page taking
 * the interviewer's voice from the loudspeakers for the candidate's). Every voice the page plays goes through
 * `voiceOut(context)` instead of straight to the speakers; the cut-in judge compares the microphone with this level, so a
 * voice coming back louder or softer as it goes never counts as someone talking. Device speech cannot be measured.
 */
const taps = new WeakMap<BaseAudioContext, AudioNode>()
const meters = new Set<{ ctx: BaseAudioContext; analyser: AnalyserNode; data: Float32Array<ArrayBuffer> }>()
export function voiceOut(ctx: BaseAudioContext): AudioNode {
  let tap = taps.get(ctx)
  if (!tap) {
    const gain = ctx.createGain()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    gain.connect(ctx.destination)
    gain.connect(analyser)
    const meter = { ctx, analyser, data: new Float32Array(analyser.fftSize) }
    meters.add(meter)
    ctx.addEventListener('statechange', () => ctx.state === 'closed' && meters.delete(meter))
    taps.set(ctx, (tap = gain))
  }
  return tap
}
/** The loudest voice the page is playing at this moment (RMS, 0 to 1). */
export function voiceLevel(): number {
  let top = 0
  for (const m of meters) {
    if (m.ctx.state !== 'running') continue
    m.analyser.getFloatTimeDomainData(m.data)
    let sum = 0
    for (const v of m.data) sum += v * v
    top = Math.max(top, Math.sqrt(sum / m.data.length))
  }
  return top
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

/**
 * Cut-in (user, 2026-12-12): while the interviewer is still asking, the microphone listens for you; once you have spoken
 * for about a third of a second she stops and your answer starts. The level that counts as you follows the room, her
 * voice coming back through the loudspeaker included (echo cancellation removes most of it). Calls `heard` once with the
 * open microphone, which the answer then records from; `stop()` closes it when nobody spoke.
 */
export async function listenForCutIn(heard: (stream: MediaStream) => void, from?: MediaStream): Promise<() => void> {
  // `from`: a microphone already open (the live voice's, cloned), so a phone is not asked for a second one.
  if (!from) recording()
  let stream: MediaStream
  try {
    stream = from ?? (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }))
  } catch {
    playback()
    return () => {}
  }
  const audio = new AudioContext()
  void audio.resume().catch(() => {})
  const analyser = audio.createAnalyser()
  analyser.fftSize = 512
  audio.createMediaStreamSource(stream).connect(analyser)
  const samples = new Uint8Array(analyser.fftSize)
  const judge = cutInJudge()
  let done = false
  const began = performance.now()
  const tick = setInterval(() => {
    analyser.getByteTimeDomainData(samples)
    let sum = 0
    for (const v of samples) sum += ((v - 128) / 128) ** 2
    if (judge(Math.sqrt(sum / samples.length), performance.now() - began, voiceLevel())) finish(true)
  }, 50)
  const finish = (spoke: boolean) => {
    if (done) return
    done = true
    clearInterval(tick)
    void audio.close().catch(() => {})
    if (spoke) heard(stream)
    else {
      stream.getTracks().forEach((t) => t.stop())
      if (!from) playback()
    }
  }
  return () => finish(false)
}

/**
 * Whether the candidate has started talking over the interviewer, fed the microphone's level every 50 ms with the time
 * since it opened. On a phone's loudspeaker the microphone mostly hears the interviewer's own voice, which echo
 * cancellation does not remove (user, 2026-12-13: a question was cut off after a few words, the page taking that voice
 * for the candidate's). So: the room for half a second; then, from the moment sound rises (the interviewer starting,
 * which can be a second or more in), 1.5 s learn how loud that voice gets (its loud end, not its average); after that
 * only something three times as loud, held for half a second, counts. The level keeps learning slowly, upward only.
 */
export function cutInJudge(): (level: number, ms: number, out?: number) => boolean {
  let room = 0.02
  let echo = 0
  let onset = -1 // when the interviewer's voice began
  const learnt: number[] = []
  let loud = 0
  let loudOld = 0
  // With the voice measured (`out`, from voiceOut): how much of it comes back into the microphone, learnt over the first
  // 3 s of it playing (the loud end of mic / voice), against the loudest the voice was over the last half second (the
  // sound takes a moment to come back). Then someone talking is a microphone level three times what that voice alone
  // would give (two and a half times), held for about half a second; while the voice is silent, three times the room.
  const recent: number[] = []
  const ratios: number[] = []
  let gain = 0
  let heardFor = 0
  let measured = false
  const byLevel = (level: number, ms: number): boolean => {
    if (ms < 500) return void (room = Math.max(0.008, room * 0.8 + level * 0.2)), false
    if (onset < 0) {
      if (level > Math.max(0.02, room * 2.5)) onset = ms
      else if (ms > 6000) onset = ms - 1500 // no voice in 6 s: the room is all there is to compare with
      else return void (room = Math.max(0.008, room * 0.95 + level * 0.05)), false
    }
    if (ms - onset < 1500) {
      learnt.push(level)
      const sorted = [...learnt].sort((x, y) => x - y)
      echo = Math.max(room * 2, sorted[Math.floor(sorted.length * 0.9)] ?? level)
      return false
    }
    if (!echo) echo = room * 2
    if (level < echo * 3) echo = Math.max(echo, echo * 0.98 + level * 0.02)
    loudOld = level > Math.max(0.05, echo * 3) ? loudOld + 50 : 0
    return loudOld >= 500
  }
  return (level, ms, out) => {
    const old = byLevel(level, ms)
    if (out === undefined) return old
    recent.push(out)
    if (recent.length > 10) recent.shift()
    const voice = Math.max(...recent)
    if (voice > 0.02) measured = true
    if (!measured) return old // nothing measured is playing yet (or the device's own speech): the level rule
    if (ms < 500) return false
    if (voice > 0.02 && heardFor < 3000) {
      heardFor += 50
      ratios.push(Math.max(0, level - room * 2) / voice) // the room's own noise is not her voice coming back
      const sorted = [...ratios].sort((x, y) => x - y)
      gain = sorted[Math.floor(sorted.length * 0.9)] ?? 0
      loud = 0
      return false
    }
    const expected = voice > 0.005 ? gain * voice : 0
    // A voice talking over her dips between syllables: a dip takes back a little instead of starting again.
    const over = level > Math.max(0.05, room * 3, expected * 2.5)
    loud = over ? loud + 50 : Math.max(0, loud - 100)
    // The room follows steady noise as it changes (user, 2026-12-14: headphones on, loud PC fans, questions still cut
    // off; the browser's automatic microphone level also turns steady noise up over a few seconds): slowly up, quickly
    // down, and only from levels nowhere near someone talking.
    if (!over && level < room * 2.5) room += (level - room) * (level > room ? 0.03 : 0.1)
    return loud >= 500
  }
}
