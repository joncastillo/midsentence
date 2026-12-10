import { useCallback, useEffect, useRef, useState } from 'react'
import type { FaceFeed, Hello } from './NeuralInterviewer'

export type InterviewPhase = 'idle' | 'connecting' | 'live' | 'ended'
export type Turn = { text: string; interrupted: boolean; done: boolean }

const FRAME = 640 // 40 ms at 16 kHz: the voice model takes float32 mono at 16 kHz and nothing else

// Collects microphone samples into fixed frames on the audio thread.
const WORKLET = `
class MicFrames extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0 }
  process(inputs) {
    const x = inputs[0][0]
    if (!x) return true
    for (let i = 0; i < x.length; i++) {
      this.buf[this.n++] = x[i]
      if (this.n === ${FRAME}) { this.port.postMessage(this.buf.slice(0)); this.n = 0 }
    }
    return true
  }
}
registerProcessor('mic-frames', MicFrames)`

/**
 * Runs one interview: the microphone goes to the backend, captions and turn events come back.
 * With the animated face on, her voice arrives with the video (NeuralInterviewer). With it off (voice only), her voice
 * arrives here as PCM16 frames and is played in order; an interruption drops whatever has not been played yet.
 * Echo cancellation is on so her voice from the speakers does not come back in through the microphone and interrupt her.
 */
const TEXT_EVENTS = new Set(['response.output_audio_transcript.delta', 'response.output_text.delta', 'response.text.delta'])
const toBase64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer as ArrayBuffer

/**
 * `direct`: the hosted address. There is no backend of ours between the page and the model, only a relay, so the page
 * speaks the model's own protocol (the same events backend/midsentence/sophon/realtime.py handles on the PC).
 */
export function useInterview(direct = false) {
  const [phase, setPhase] = useState<InterviewPhase>('idle')
  const [standIn, setStandIn] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const stopRef = useRef<() => void>(() => {})
  // Hosted address: when the rented machine also runs her face, picture and voice arrive on this socket as slices.
  const face = useRef<FaceFeed>({ hello: null, onSlice: null, onFlush: null }).current
  const [hasFace, setHasFace] = useState(false)

  const stop = useCallback(() => stopRef.current(), [])
  useEffect(() => () => stopRef.current(), [])

  const start = useCallback(async () => {
    setError(null)
    setTurns([])
    face.hello = null
    setHasFace(false)
    setPhase('connecting')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    } catch {
      setPhase('idle')
      setError('The microphone is blocked. Allow it for this page in the browser, then start again.')
      return
    }
    const audio = new AudioContext({ sampleRate: 16000 })
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
    await audio.audioWorklet.addModule(url)
    URL.revokeObjectURL(url)
    const node = new AudioWorkletNode(audio, 'mic-frames')
    audio.createMediaStreamSource(stream).connect(node)

    let setup: { instructions: string; voice: string; language: string } | null = null
    if (direct) {
      try {
        const r = await fetch('/api/interview/setup')
        if (!r.ok) throw new Error()
        setup = await r.json()
      } catch {
        stream.getTracks().forEach((t) => t.stop())
        void audio.close()
        setPhase('idle')
        setError('Could not prepare the interview. Try again.')
        return
      }
    }
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/interview`)
    ws.binaryType = 'arraybuffer'
    // Voice-only playback: frames are queued back to back on their own audio clock.
    const out = new AudioContext()
    let voiceRate = 24000
    let playAt = 0
    let playing: AudioBufferSourceNode[] = []
    const play = (pcm: ArrayBuffer) => {
      const samples = new Int16Array(pcm)
      if (!samples.length) return
      const buffer = out.createBuffer(1, samples.length, voiceRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < samples.length; i++) data[i] = samples[i] / 32768
      const source = out.createBufferSource()
      source.buffer = buffer
      source.connect(out.destination)
      playAt = Math.max(playAt, out.currentTime + 0.03)
      source.start(playAt)
      playAt += buffer.duration
      playing.push(source)
      source.onended = () => (playing = playing.filter((s) => s !== source))
    }
    const hush = () => {
      playing.forEach((s) => s.stop())
      playing = []
      playAt = 0
    }
    let live = false // direct mode: the model has accepted the session
    let peak = 0
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const frame = e.data
      for (let i = 0; i < frame.length; i += 16) peak = Math.max(peak, Math.abs(frame[i]))
      if (ws.readyState !== WebSocket.OPEN) return
      if (!direct) ws.send(frame as Float32Array<ArrayBuffer>)
      else if (live)
        ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: toBase64(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength)), format: 'pcm_f32le', sample_rate_hz: 16000 }))
    }
    const meter = setInterval(() => {
      setLevel(peak)
      peak = 0
    }, 100)

    const edit = (change: (last: Turn) => Turn) =>
      setTurns((all) => {
        const last = all[all.length - 1]
        if (!last || last.done) return [...all, change({ text: '', interrupted: false, done: false })]
        return [...all.slice(0, -1), change(last)]
      })

    const interrupted = () => {
      hush()
      setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, done: true, interrupted: true } : t)))
    }
    if (direct) {
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              modalities: ['audio', 'text'],
              input_audio_format: 'pcm_f32le',
              output_audio_format: 'pcm16',
              voice: setup!.voice,
              instructions: setup!.instructions,
              turn_detection: { type: 'server_vad' },
              extra_body: { auto_response: true, language: setup!.language, history: [] },
            },
          }),
        )
      const keepAlive = setInterval(() => void fetch('/api/sophon/touch', { method: 'POST' }).catch(() => {}), 60_000)
      ws.addEventListener('close', () => clearInterval(keepAlive))
    }
    const onModelEvent = (m: { type: string; delta?: string; sample_rate_hz?: number; action?: string; response?: { status?: string }; error?: { message?: string } | string; message?: string }) => {
      if (m.type === 'face.hello') {
        face.hello = m as unknown as Hello
        setHasFace(true)
      } else if (m.type === 'face.flush') face.onFlush?.((m as unknown as { epoch: number }).epoch)
      else if (m.type === 'session.created') {
        live = true
        setPhase('live')
        setStandIn(false)
      } else if (m.type === 'response.output_audio.delta' && m.delta) {
        voiceRate = m.sample_rate_hz ?? 24000
        play(fromBase64(m.delta))
      } else if (TEXT_EVENTS.has(m.type)) edit((t) => ({ ...t, text: t.text + (m.delta ?? '') }))
      else if (m.type === 'response.done' && m.response?.status === 'cancelled') interrupted() // v2's signal that the candidate cut in
      else if (m.type === 'response.done') setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, done: true } : t)))
      else if (m.type === 'audio.cancelled' || (m.type === 'overlap.decision' && m.action === 'barge_in')) interrupted()
      else if (m.type === 'error') setError(typeof m.error === 'string' ? m.error : (m.error?.message ?? m.message ?? 'The model reported an error.'))
    }
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return face.hello ? face.onSlice?.(e.data as ArrayBuffer) : play(e.data as ArrayBuffer)
      const m = JSON.parse(e.data)
      if (direct) return onModelEvent(m)
      if (m.type === 'voice') voiceRate = m.rate
      else if (m.type === 'state') {
        setPhase(m.value)
        setStandIn(!!m.stand_in)
      } else if (m.type === 'caption') edit((t) => ({ ...t, text: t.text + m.text }))
      else if (m.type === 'turn_done') setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, done: true } : t)))
      else if (m.type === 'interrupted') interrupted()
      else if (m.type === 'error') setError(m.message)
    }
    let stopped = false
    const shutdown = () => {
      if (stopped) return
      stopped = true
      clearInterval(meter)
      if (direct && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'session.close' }))
      ws.close()
      stream.getTracks().forEach((t) => t.stop())
      void audio.close()
      hush()
      void out.close()
      setLevel(0)
      setPhase('ended')
    }
    ws.onclose = shutdown
    stopRef.current = shutdown
  }, [direct, face])

  return { phase, standIn, turns, level, error, start, stop, face: hasFace ? face : null }
}
