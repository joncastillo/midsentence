import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { GaussianAvatarController } from './vendor/avatar/GaussianAvatarController'
import { Wav2ArkitLipsync } from './vendor/audio/wav2arkit/liveLipsync'
import { getSharedWav2ArkitEngine } from './vendor/audio/wav2arkit/inferenceEngine'
import { createNeutralWeights } from './vendor/constants/arkit'
import { voiceOut } from '../phoneAudio'

// The interviewer as a Gaussian-splat head drawn on this device (WebGL), her mouth driven from her voice by a small model
// that also runs here (wav2arkit, ONNX in WebAssembly). No GPU server. The caller hands over her voice as PCM; this plays
// it VOICE_DELAY_S late so the mouth, which needs 200 ms of sound before it can move, stays in step.

export const VOICE_DELAY_S = 0.3
const IDLE_AFTER_MS = 400

export type SplatHandle = {
  /** Her voice, mono float samples at `rate`. Played and lip-synced in the order given. */
  speak: (samples: Float32Array, rate: number) => void
  /** Stop her at once (the candidate cut in). */
  hush: () => void
  /** Call from a tap: browsers start sound only after one. */
  unlock: () => void
}
export type SplatStats = { state: 'loading' | 'ready' | 'failed'; avatar: number; model: number; error?: string; jaw: number; frames: number }

export const SplatInterviewer = forwardRef<SplatHandle, { avatarUrl: string; modelBaseUrl?: string; onStats?: (s: SplatStats) => void }>(
  function SplatInterviewer({ avatarUrl, modelBaseUrl, onStats }, ref) {
    const box = useRef<HTMLDivElement>(null)
    const controller = useRef<GaussianAvatarController | null>(null)
    const lipsync = useRef<Wav2ArkitLipsync | null>(null)
    const audio = useRef<AudioContext | null>(null)
    const playing = useRef<{ nodes: Set<AudioBufferSourceNode>; timers: Set<ReturnType<typeof setTimeout>>; next: number }>({ nodes: new Set(), timers: new Set(), next: 0 })
    const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
    const stats = useRef<SplatStats>({ state: 'loading', avatar: 0, model: 0, jaw: 0, frames: 0 })
    const [, redraw] = useState(0)
    const report = (patch: Partial<SplatStats>) => {
      stats.current = { ...stats.current, ...patch }
      onStats?.(stats.current)
      if (patch.state || patch.avatar !== undefined || patch.model !== undefined) redraw((n) => n + 1)
    }

    useEffect(() => {
      if (!box.current) return
      let alive = true
      const c = new GaussianAvatarController(box.current, avatarUrl, { onLoadProgress: (p) => alive && report({ avatar: p }) })
      controller.current = c
      const engine = getSharedWav2ArkitEngine({ modelBaseUrl, onModelDownloadProgress: (p) => alive && report({ model: p }) })
      const l = new Wav2ArkitLipsync({
        modelBaseUrl,
        onFrame: (weights) => {
          c.updateBlendshapes(weights)
          report({ jaw: weights.jawOpen ?? 0, frames: stats.current.frames + 1 })
        },
      })
      lipsync.current = l
      Promise.all([c.start(), engine.warmup()])
        .then(() => alive && report({ state: 'ready', avatar: 1, model: 1 }))
        .catch((e: unknown) => alive && report({ state: 'failed', error: e instanceof Error ? e.message : String(e) }))
      return () => {
        alive = false
        if (idle.current) clearTimeout(idle.current)
        l.stop()
        c.dispose()
        void audio.current?.close()
        audio.current = null
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [avatarUrl, modelBaseUrl])

    // She has stopped: the mouth model repeats its last frame for ever, so stop it and close her mouth.
    const rest = () => {
      lipsync.current?.stop()
      controller.current?.updateBlendshapes(createNeutralWeights())
      controller.current?.setChatState('Idle')
    }

    useImperativeHandle(ref, () => ({
      unlock: () => {
        audio.current ??= new AudioContext()
        void audio.current.resume()
      },
      speak: (samples, rate) => {
        const ctx = (audio.current ??= new AudioContext())

        const buffer = ctx.createBuffer(1, samples.length, rate)
        buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
        const node = ctx.createBufferSource()
        node.buffer = buffer
        node.connect(voiceOut(ctx))
        const p = playing.current
        const at = Math.max(ctx.currentTime + VOICE_DELAY_S, p.next)
        p.next = at + buffer.duration
        p.nodes.add(node)
        node.onended = () => p.nodes.delete(node)
        node.start(at)
        // The mouth model wants sound at the speed it is spoken (it drops a backlog), while a voice service sends in bursts:
        // hand each 100 ms piece over VOICE_DELAY_S before it is heard.
        const piece = Math.round(rate * 0.1)
        for (let i = 0; i < samples.length; i += piece) {
          const wait = (at + i / rate - VOICE_DELAY_S - ctx.currentTime) * 1000
          const t = setTimeout(() => {
            p.timers.delete(t)
            lipsync.current?.pushAudio(samples.subarray(i, i + piece), rate)
            controller.current?.setChatState('Responding')
            if (idle.current) clearTimeout(idle.current)
            idle.current = setTimeout(rest, IDLE_AFTER_MS + VOICE_DELAY_S * 1000)
          }, Math.max(0, wait))
          p.timers.add(t)
        }      },
      hush: () => {
        const p = playing.current
        for (const n of p.nodes) n.stop()
        p.nodes.clear()
        for (const t of p.timers) clearTimeout(t)
        p.timers.clear()
        p.next = 0
        lipsync.current?.stop()
        controller.current?.updateBlendshapes(createNeutralWeights())
        controller.current?.setChatState('Idle')
      },
    }))

    const s = stats.current
    return (
      <div className="stream neural splat">
        <div ref={box} className="splat-canvas" />
        {s.state === 'loading' && <p className="splat-note">Getting her ready... {Math.round(((s.avatar + s.model) / 2) * 100)}%</p>}
        {s.state === 'failed' && <p className="splat-note error">Her face could not be drawn on this device ({s.error}).</p>}
      </div>
    )
  },
)
