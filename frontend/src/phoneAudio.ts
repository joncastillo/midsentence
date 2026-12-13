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
    if (judge(Math.sqrt(sum / samples.length), performance.now() - began)) finish(true)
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
export function cutInJudge(): (level: number, ms: number) => boolean {
  let room = 0.02
  let echo = 0
  let onset = -1 // when the interviewer's voice began
  const learnt: number[] = []
  let loud = 0
  return (level, ms) => {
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
    loud = level > Math.max(0.05, echo * 3) ? loud + 50 : 0
    return loud >= 500
  }
}
