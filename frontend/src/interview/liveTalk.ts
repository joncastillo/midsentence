// The page's end of the live conversation with the companion's full-duplex model (/ws/companion/duplex, duplex_live.py):
// the microphone goes up as PCM16 at 16 kHz in 60 ms pieces, her voice comes back as PCM16 (24 kHz unless the model says
// otherwise) and is played in order. When the candidate cuts in, the model says so and whatever of her voice has not been
// played yet is dropped.

const FRAME = 960 // 60 ms at 16 kHz
const WORKLET = `
class LiveMic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(${FRAME}); this.n = 0 }
  process(inputs) {
    const x = inputs[0][0]
    if (!x) return true
    for (let i = 0; i < x.length; i++) {
      const v = Math.max(-1, Math.min(1, x[i]))
      this.buf[this.n++] = v < 0 ? v * 32768 : v * 32767
      if (this.n === ${FRAME}) { this.port.postMessage(this.buf.slice(0)); this.n = 0 }
    }
    return true
  }
}
registerProcessor('live-mic', LiveMic)`

export type LiveEvents = {
  /** `update`: the same line again, longer (the duplex model sends her words as they come, one piece at a time). */
  onCaption: (role: 'candidate' | 'interviewer', text: string, interrupted: boolean, update?: boolean) => void
  onLevel: (peak: number) => void
  onState: (state: 'connecting' | 'live') => void
  /** Her voice, for a face that wants to move with it. Without one, it is played here. */
  onVoice?: (samples: Float32Array, rate: number) => void
  onHush?: () => void
  onEnd: (error?: string) => void
}

/**
 * Starts a live conversation; resolves with the function that ends it. Call from a tap (microphone and sound need one).
 * `via`: where to talk (`url`) and the first message (`start`).
 */
export async function startLive(ev: LiveEvents, via: { url: string; start: object }): Promise<() => void> {
  ev.onState('connecting')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
  const mic = new AudioContext({ sampleRate: 16000 })
  const out = new AudioContext()
  void out.resume()
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
  await mic.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)
  const node = new AudioWorkletNode(mic, 'live-mic')
  mic.createMediaStreamSource(stream).connect(node)

  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${via.url}`)
  ws.binaryType = 'arraybuffer'
  let live = false
  let over = false
  let voiceRate = 24000
  let line: string | null = null // her current reply, built from the duplex model's pieces; null between replies
  const playing = new Set<AudioBufferSourceNode>()
  let next = 0

  const hush = () => {
    for (const n of playing) n.stop()
    playing.clear()
    next = 0
    ev.onHush?.()
  }
  const end = (error?: string) => {
    if (over) return
    over = true
    hush()
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }))
    ws.close()
    stream.getTracks().forEach((t) => t.stop())
    void mic.close()
    void out.close()
    ev.onLevel(0)
    ev.onEnd(error)
  }

  node.port.onmessage = (e: MessageEvent<Int16Array>) => {
    let peak = 0
    for (const v of e.data) peak = Math.max(peak, Math.abs(v) / 32768)
    ev.onLevel(peak)
    if (live && ws.readyState === WebSocket.OPEN) ws.send(e.data.buffer as ArrayBuffer)
  }
  ws.onopen = () => ws.send(JSON.stringify(via.start))
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') {
      const pcm = new Int16Array(e.data as ArrayBuffer)
      const samples = new Float32Array(pcm.length)
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768
      if (ev.onVoice) return ev.onVoice(samples, voiceRate)
      const buffer = out.createBuffer(1, samples.length, voiceRate)
      buffer.copyToChannel(samples, 0)
      const src = out.createBufferSource()
      src.buffer = buffer
      src.connect(out.destination)
      const at = Math.max(out.currentTime + 0.05, next)
      next = at + buffer.duration
      playing.add(src)
      src.onended = () => playing.delete(src)
      src.start(at)
      return
    }
    const m = JSON.parse(e.data) as { type: string; role?: 'candidate' | 'interviewer'; text?: string; message?: string; voice_rate?: number; state?: string }
    if (m.type === 'started') {
      live = true
      voiceRate = m.voice_rate ?? 24000
      ev.onState('live')
    } else if (m.type === 'reply') {
      if (m.state === 'started') line = null
      else if (m.state === 'cancelled' && line) ev.onCaption('interviewer', line, true, true)
      if (m.state !== 'started') line = null
    } else if (m.type === 'caption' && m.role === 'interviewer' && m.text) {
      // The companion's captions are pieces of one reply: one line that grows, not a line a word.
      const fresh = line === null
      line = (line ?? '') + m.text
      if (line.trim()) ev.onCaption('interviewer', line.trimStart(), false, !fresh)
      else line = fresh ? null : line
    } else if (m.type === 'caption' && m.role === 'candidate' && m.text) {
      ev.onCaption('candidate', m.text, false) // what the service heard (Fish Audio reports it; the companion's model does not)
    } else if (m.type === 'interrupted') {
      hush()
      if (line) ev.onCaption('interviewer', line.trimStart(), true, true)
      line = null
    }
    else if (m.type === 'error') end(m.message ?? 'The live conversation stopped.')
  }
  ws.onclose = () => end(live ? undefined : 'The live conversation could not start.')
  ws.onerror = () => end('The live conversation could not connect.')
  return () => end()
}
