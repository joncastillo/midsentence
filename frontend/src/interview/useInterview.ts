import { useCallback, useEffect, useRef, useState } from 'react'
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
 * Runs one interview on the PC app (backend/midsentence/interview/session.py, /ws/interview): the microphone goes to the
 * backend, captions and turn events come back. With the animated face on, her voice arrives with the video
 * (NeuralInterviewer, /ws/avatar). With it off (voice only), her voice arrives here as PCM16 frames and is played in order;
 * an interruption drops whatever has not been played yet. Echo cancellation is on so her voice from the speakers does not
 * come back in through the microphone and interrupt her. (The site's interview is TurnInterview.)
 */
export function useInterview() {
  const [phase, setPhase] = useState<InterviewPhase>('idle')
  const [standIn, setStandIn] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const stopRef = useRef<() => void>(() => {})

  const stop = useCallback(() => stopRef.current(), [])
  useEffect(() => () => stopRef.current(), [])

  const start = useCallback(async () => {
    setError(null)
    setTurns([])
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
    let peak = 0
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const frame = e.data
      for (let i = 0; i < frame.length; i += 16) peak = Math.max(peak, Math.abs(frame[i]))
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send(frame as Float32Array<ArrayBuffer>)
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
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return play(e.data as ArrayBuffer)
      const m = JSON.parse(e.data)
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
  }, [])

  return { phase, standIn, turns, level, error, start, stop }
}
