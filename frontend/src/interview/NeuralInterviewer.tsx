import { useEffect, useRef, useState } from 'react'
import { keepRunning, onMicClosed, onTap, voiceOut } from '../phoneAudio'

export type Hello = { fps: number; slice_frames: number; sample_rate: number; width: number; height: number }
/** The face from the companion's own socket (its /face, or /ws/companion/face through the site); companion.ts hands it over through this. */
export type FaceFeed = { hello: Hello | null; onSlice: ((data: ArrayBuffer) => void) | null; onFlush: ((epoch: number) => void) | null }
type SliceHeader = { slice: number; frames: number[]; audio_bytes: number; gen_ms: number; speech: boolean; epoch?: number }
type Frame = { at: number; image: ImageBitmap }

export type PlayerStats = { slices: number; bufferedMs: number; lateMs: number; genMs: number | null }

const LEAD_S = 0.12 // slack between a slice arriving and its first frame, absorbs render-time jitter
const MAX_BEHIND_S = 0.5 // how far past the lead the queue may run before silent slices are dropped

/**
 * The neural interviewer. Each message from the backend is one slice: its audio and its frames. They are scheduled
 * together on the audio clock, so lips and voice stay in sync whatever the network or render time does.
 * The voice plays here, in the browser, so echo cancellation can remove it from the microphone.
 */
export function NeuralInterviewer({
  onStats,
  autoStart = false,
  off = false,
  feed,
}: {
  feed?: FaceFeed // given: play what the companion's face socket delivers instead of opening /ws/avatar
  onStats?: (s: PlayerStats) => void
  autoStart?: boolean
  off?: boolean // the interviewer is not running: say so instead of waiting for video that will not come
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'live'>('idle')
  const [started, setStarted] = useState(autoStart) // autoStart needs an earlier click on the page, or audio stays suspended
  const statsCb = useRef(onStats)
  useEffect(() => {
    statsCb.current = onStats
  }, [onStats])

  useEffect(() => {
    if (!started) return
    let audio = new AudioContext({ latencyHint: 'interactive' })
    let gain = audio.createGain()
    gain.connect(voiceOut(audio))
    let unkeep = keepRunning(audio) // a phone pauses it while the microphone is open
    const frames: Frame[] = []
    const sources = new Set<AudioBufferSourceNode>()
    let hello: Hello | null = null
    let nextAt = 0
    let epoch = 0
    let slices = 0
    let lateMs = 0
    let genMs: number | null = null
    let closed = false
    let raf = 0
    let ws: WebSocket | null = null
    let retry: ReturnType<typeof setTimeout> | undefined

    const flush = (newEpoch: number) => {
      epoch = newEpoch
      const now = audio.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setValueAtTime(gain.gain.value, now)
      gain.gain.linearRampToValueAtTime(0, now + 0.015) // 15 ms fade: instant to the ear, no click
      for (const s of sources) s.stop(now + 0.02)
      sources.clear()
      gain.gain.setValueAtTime(1, now + 0.03)
      // The pictures queued for that voice go too, and the clock starts over (user, 2026-12-12: after a cut her mouth
      // kept moving for seconds with no sound, the frames of a voice already stopped).
      for (let i = frames.length - 1; i >= 0; i--) if (frames[i].at > now) frames.splice(i, 1)[0].image.close()
      nextAt = 0
    }

    const onSlice = async (data: ArrayBuffer) => {
      if (!hello) return
      const view = new DataView(data)
      const headerLen = view.getUint32(0, true)
      const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, headerLen))) as SliceHeader
      let pos = 4 + headerLen
      const pcm = new Int16Array(data.slice(pos, pos + header.audio_bytes))
      pos += header.audio_bytes
      const images = await Promise.all(
        header.frames.map((size) => {
          const blob = new Blob([new Uint8Array(data, pos, size)], { type: 'image/jpeg' })
          pos += size
          return createImageBitmap(blob)
        }),
      )
      if (closed) return images.forEach((i) => i.close())

      const now = audio.currentTime
      // Behind (the card was busy, then the slices come in a burst): a silent slice is dropped, so the queue catches up
      // instead of everything she says playing later and later (user, 2026-12-12: 6 to 9 s behind and growing on a
      // rented card with the live voice beside her face). Speech is never dropped.
      if (!header.speech && nextAt - now > LEAD_S + MAX_BEHIND_S) {
        images.forEach((i) => i.close())
        slices += 1
        genMs = header.gen_ms
        return
      }
      if (nextAt < now + 0.02) {
        if (nextAt > 0) lateMs = (now - nextAt) * 1000 // the previous slice ran out before this one arrived
        nextAt = now + LEAD_S
      }
      const at = nextAt
      nextAt += images.length / hello.fps
      // Her picture may be nudged against her voice on this device (the companion's box): earphones and phones differ.
      const nudge = Number(localStorage.getItem('midsentence_lipsync_ms') ?? 0) / 1000 || 0
      images.forEach((image, i) => frames.push({ at: at + nudge + i / hello!.fps, image }))

      // A slice cut before an interruption still shows its frames, but its voice was already stopped.
      if (header.speech && (header.epoch ?? 0) >= epoch && pcm.length) {
        const buffer = audio.createBuffer(1, pcm.length, hello.sample_rate)
        const channel = buffer.getChannelData(0)
        for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768
        const source = audio.createBufferSource()
        source.buffer = buffer
        source.connect(gain)
        source.onended = () => sources.delete(source)
        sources.add(source)
        source.start(at)
      }
      slices += 1
      genMs = header.gen_ms
    }

    const connect = () => {
      if (closed) return
      setPhase('connecting')
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/avatar`)
      ws.binaryType = 'arraybuffer'
      let chain = Promise.resolve() // decode in arrival order
      ws.onmessage = (e) => {
        if (typeof e.data === 'string') {
          const m = JSON.parse(e.data)
          if (m.type === 'hello') {
            hello = m as Hello
            setPhase('live')
          } else if (m.type === 'flush') flush(m.epoch)
          return
        }
        chain = chain.then(() => onSlice(e.data as ArrayBuffer)).catch(() => {})
      }
      ws.onclose = () => {
        hello = null
        if (!closed) retry = setTimeout(connect, 1500)
      }
    }
    if (feed) {
      let chain = Promise.resolve()
      hello = feed.hello
      if (hello) setPhase('live')
      feed.onSlice = (data) => void (chain = chain.then(() => onSlice(data)).catch(() => {}))
      feed.onFlush = flush
      void audio.resume() // a phone may start it suspended
    } else connect()

    // An iPhone can leave an audio clock silent for good once the microphone has been open (user, 2026-12-12: her voice
    // was gone after answering). When the microphone closes, a fresh one takes over; any tap wakes the current one.
    const rebuild = () => {
      if (closed) return
      for (const s of sources) s.stop()
      sources.clear()
      frames.splice(0).forEach((f) => f.image.close())
      unkeep()
      void audio.close().catch(() => {})
      audio = new AudioContext({ latencyHint: 'interactive' })
      gain = audio.createGain()
      gain.connect(voiceOut(audio))
      unkeep = keepRunning(audio)
      nextAt = 0
      void audio.resume().catch(() => {})
    }
    const offMic = onMicClosed(rebuild)
    const offTap = onTap(() => {
      if (audio.state !== 'running') void audio.resume().catch(() => {})
    })

    const draw = () => {
      raf = requestAnimationFrame(draw)
      const now = audio.currentTime
      let current: Frame | null = null
      while (frames.length && frames[0].at <= now) {
        current?.image.close()
        current = frames.shift()!
      }
      const c = canvas.current
      if (current && c) {
        if (c.width !== current.image.width) {
          c.width = current.image.width
          c.height = current.image.height
        }
        c.getContext('2d')!.drawImage(current.image, 0, 0)
        current.image.close()
      }
    }
    raf = requestAnimationFrame(draw)
    const report = setInterval(
      () => statsCb.current?.({ slices, bufferedMs: Math.max(0, (nextAt - audio.currentTime) * 1000), lateMs, genMs }),
      500,
    )

    return () => {
      closed = true
      unkeep()
      offMic()
      offTap()
      if (feed) feed.onSlice = feed.onFlush = null
      clearTimeout(retry)
      clearInterval(report)
      cancelAnimationFrame(raf)
      ws?.close()
      frames.forEach((f) => f.image.close())
      void audio.close()
    }
  }, [started, feed])

  return (
    <div className="stream neural">
      <svg className="stream-ghost" viewBox="0 0 100 100" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
        <circle cx="50" cy="34" r="19" fill="currentColor" />
        <path d="M12 100c0-22 17-36 38-36s38 14 38 36Z" fill="currentColor" />
      </svg>
      <canvas ref={canvas} className="stream-canvas" role="img" aria-label="Interviewer" />
      {!started && (
        <button className="stream-overlay primary" onClick={() => setStarted(true)}>
          Show the interviewer
        </button>
      )}
      {started && phase !== 'live' && (
        <div className="stream-overlay" role="status">
          {off ? (
            'Your interviewer is off. Read the question below; your feedback will be written.'
          ) : (
            <>
              <span className="spinner" aria-hidden="true" />
              Waiting for the interviewer...
            </>
          )}
        </div>
      )}
    </div>
  )
}
