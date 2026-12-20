// Practice over the full-duplex voice model on the companion (a rented machine with a 32 GB card or larger; user,
// 2026-12-12). The microphone stays open for the whole question: it goes up as PCM16 at 16 kHz in 60 ms pieces, and the
// model hears you while it talks. Its voice comes back through her face when that is loaded, else here.
// Protocol: backend/midsentence/duplex_live.py.

import { playback, recording, voiceOut } from '../phoneAudio'

const FRAME = 960 // 60 ms at 16 kHz
export const MIC_WORKLET = `
class DuplexMic extends AudioWorkletProcessor {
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
registerProcessor('duplex-mic', DuplexMic)`

export type DuplexEvents = {
  onFrame?: (pcm: Int16Array) => void
  /** You started or stopped talking, as the model hears it. */
  onYou?: (state: 'started' | 'stopped') => void
  /** The model began a reply of its own (it decided your turn is over), or finished one. */
  onReply?: (state: 'started' | 'done' | 'cancelled') => void
  onInterrupted?: () => void
  onEnd?: (problem?: string) => void
}

export type DuplexSession = {
  /** The open microphone; record an answer from a clone of it (stopping the clone leaves this one running). */
  stream: MediaStream
  /** She says these words; resolves when she has finished or was talked over. */
  say: (text: string) => Promise<void>
  /** Stops what she is saying. */
  cancel: () => void
  close: () => void
}

/** Opens the conversation; rejects when the microphone is blocked or the model is not there. Call from a tap. */
export async function openDuplex(instructions: string, ev: DuplexEvents, opts: { listenOnly?: boolean; signal?:AbortSignal; url?: string } = {}): Promise<DuplexSession> {
  recording()
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
  if(opts.signal?.aborted){stream.getTracks().forEach(t=>t.stop());playback();throw new Error('Cancelled')}
  const mic = new AudioContext({ sampleRate: 16000 })
  const out = new AudioContext()
  void out.resume()
  const url = URL.createObjectURL(new Blob([MIC_WORKLET], { type: 'application/javascript' }))
  try {
    await mic.audioWorklet.addModule(url)
    if(opts.signal?.aborted)throw new Error('Cancelled')
  }catch(error){
    stream.getTracks().forEach(t=>t.stop())
    void mic.close();void out.close();playback()
    throw error
  }finally{URL.revokeObjectURL(url)}
  const node = new AudioWorkletNode(mic, 'duplex-mic')
  mic.createMediaStreamSource(stream).connect(node)
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${opts.url ?? '/ws/companion/duplex'}`)
  ws.binaryType = 'arraybuffer'

  let over = false
  let voiceRate = 24000
  let faceLag = 0 // her face plays the voice about 1.4 s behind the model: a say() ends when she has finished there
  const playing = new Set<AudioBufferSourceNode>()
  let next = 0
  let saying: (() => void) | null = null // resolves the current say()
  const settle = () => {
    saying?.()
    saying = null
  }
  const silence = () => {
    for (const n of playing) n.stop()
    playing.clear()
    next = 0
  }
  const close = (problem?: string) => {
    if (over) return
    over = true
    settle()
    silence()
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }))
    ws.close()
    stream.getTracks().forEach((t) => t.stop())
    void mic.close()
    void out.close()
    playback()
    ev.onEnd?.(problem)
  }

  node.port.onmessage = (e: MessageEvent<Int16Array>) => {
    if (ws.readyState === WebSocket.OPEN) {
      ev.onFrame?.(e.data)
      ws.send(e.data.buffer as ArrayBuffer)
    }
  }
  await new Promise<void>((resolve, reject) => {
    const fail = (why: string) => {
      cleanup()
      close(why)
      reject(new Error(why))
    }
    const abort=()=>fail('Cancelled')
    opts.signal?.addEventListener('abort',abort,{once:true})
    const timer=window.setTimeout(()=>fail('Live voice took too long to connect.'),30000)
    const cleanup=()=>{clearTimeout(timer);opts.signal?.removeEventListener('abort',abort)}
    ws.onopen = () => ws.send(JSON.stringify({ type: 'start', instructions, listen_only: !!opts.listenOnly }))
    ws.onerror = () => fail('The live voice could not connect.')
    ws.onclose = () => fail('The live voice closed.')
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return
      const m = JSON.parse(e.data) as { type: string; message?: string; voice_rate?: number; face?: boolean }
      if (m.type === 'started') {
        cleanup()
        voiceRate = m.voice_rate ?? 24000
        faceLag = m.face ? 1.5 : 0
        resolve()
      } else if (m.type === 'error') fail(m.message ?? 'The live voice refused.')
    }
  })

  ws.onclose = (e) => close(over ? undefined : whyClosed(e))
  ws.onerror = null
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') {
      // Her voice, when her face is not loaded (with it, the voice comes with the picture through /face).
      const pcm = new Int16Array(e.data as ArrayBuffer)
      const samples = new Float32Array(pcm.length)
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768
      const buffer = out.createBuffer(1, samples.length, voiceRate)
      buffer.copyToChannel(samples, 0)
      const src = out.createBufferSource()
      src.buffer = buffer
      src.connect(voiceOut(out))
      const at = Math.max(out.currentTime + 0.05, next)
      next = at + buffer.duration
      playing.add(src)
      src.onended = () => playing.delete(src)
      src.start(at)
      return
    }
    const m = JSON.parse(e.data) as { type: string; state?: string; message?: string }
    if (m.type === 'you' && (m.state === 'started' || m.state === 'stopped')) ev.onYou?.(m.state)
    else if (m.type === 'reply' && (m.state === 'started' || m.state === 'done' || m.state === 'cancelled')) {
      if (m.state !== 'started') {
        // The words still queued here finish first.
        const left = Math.max(0, next - out.currentTime) + (m.state === 'done' ? faceLag : 0)
        const pending=saying
        setTimeout(()=>{if(pending===saying)settle()}, left * 1000)
      }
      ev.onReply?.(m.state)
    } else if (m.type === 'interrupted') {
      silence()
      settle()
      ev.onInterrupted?.()
    } else if (m.type === 'error') close(m.message ?? 'The live voice stopped.')
  }

  return {
    stream,
    say: (text) =>
      new Promise<void>((resolve) => {
        settle()
        if (over || ws.readyState !== WebSocket.OPEN) return resolve()
        saying = resolve
        ws.send(JSON.stringify({ type: 'say', text }))
      }),
    cancel: () => {
      silence()
      settle()
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'cancel' }))
    },
    close: () => close(),
  }
}

/** What she is told for a practice session: the page decides every word, she only says them and listens. */
export const PRACTICE_INSTRUCTIONS =
  'You are a friendly, professional job interviewer in a practice session. You will be told exactly what to say; say it ' +
  'word for word. While the candidate answers, listen and do not speak. When the candidate has clearly finished an ' +
  'answer, say only: "Thank you." Never ask questions of your own and never give feedback unless you are told to say it.'

/**
 * Why the live voice's connection closed, in words (user, 2026-12-13: "The live voice stopped" said nothing about why).
 * 4409: another page took it; 1001 and 1012: the far end went away or restarted (a site update, the companion restarting);
 * 1006: the connection dropped without a word (the network, a phone locking, a site update).
 */
export function whyClosed(e: { code: number; reason?: string }): string {
  if (e.code === 4409) return 'Another page took the live voice.'
  if (e.code === 1001 || e.code === 1012) return 'The live voice went away: the site was updated or the companion restarted.'
  if (e.code === 1006) return 'The connection to the live voice dropped (the network, the phone locking, or a site update).'
  return `The live voice stopped (code ${e.code}${e.reason ? `: ${e.reason.slice(0, 80)}` : ''}).`
}
