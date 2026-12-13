import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { IctModel } from './lsplat/ict'
import { SplatHead } from './lsplat/splatHead'
import { HeadMotion } from './headMotion'
import { voiceOut } from '../phoneAudio'
import { splatApi, splatBytes } from './splatApi'
import type { SplatSpeaker } from './interviewerSplat'

// A trained splat head speaking interview lines (user, 2026-12-13: "demo midsentence using this avatar", "including this
// demo" inside MidSentence). The companion makes each line (Kokoro, then wav2arkit for the face weights, 30 a second);
// here the head is drawn with WebGL and its mouth follows the weights while the line plays. Each weight is held to how far
// the training frames went (`limits`): driven past that, a splat smears (the ghosting seen on 2026-12-13).

type Line = { audio: string; fps: number; names: string[]; frames: number[][] }
const SAMPLES = [
  'Hi, thanks for coming in today. I will be the interviewer.',
  'To start, tell me a bit about yourself, and what brings you to this role.',
  'Tell me about a time something broke in production. What did you do?',
  'That is great. What would you say was the hardest part of that?',
  'Thank you. Do you have any questions for me?',
]
const MOUTH = /^(jaw|mouth)/
// wav2arkit opens the jaw timidly (about 0.13 at most on a plain line, user 2026-12-13: "the mouth does not move as much
// as i want"), while the training frames open to about 0.6. Each line is scaled so its wide-open moments (95th
// percentile of jawOpen) reach this share of the trained opening; the slider multiplies on top, the cap still holds.
const OPEN_TO = 0.45 // 0.75 was too much (user, 2026-12-13: "too exaggerated maybe something in between")
const MAX_GAIN = 3.5

let ict: Promise<IctModel | null> | null = null
const loadIct = () => (ict ??= IctModel.load('/splat/ict'))

/** ARKit names (mouthSmileLeft) to the head's ICT ones (mouthSmile_L); a shape ICT has only as one side drives both. */
function toIct(names: string[], ictNames: readonly string[]): number[][] {
  return names.map((n) => {
    const side = /Left$/.test(n) ? '_L' : /Right$/.test(n) ? '_R' : ''
    const base = n.replace(/(Left|Right)$/, '')
    const one = ictNames.indexOf(base + side)
    if (one >= 0) return [one]
    return [ictNames.indexOf(base + '_L'), ictNames.indexOf(base + '_R'), ictNames.indexOf(base)].filter((i) => i >= 0)
  })
}

/** Long text in pieces the companion takes (600 characters at most): whole sentences, up to about 300 characters each. */
function pieces(text: string): string[] {
  const out: string[] = []
  for (const s of text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]*\s*/g) ?? []) {
    const last = out.at(-1)
    if (last !== undefined && last.length + s.length <= 300) out[out.length - 1] = last + s
    else out.push(s.slice(0, 590))
  }
  return out.map((p) => p.trim()).filter(Boolean)
}

/**
 * The talking splat. `bare`: only the head (the question screen, where it is the interviewer); it then hands a speaker
 * to `onSpeaker` once loaded, and null when it goes.
 */
export function TalkingSplat({ avatar, limits, bare, onSpeaker }: { avatar: string; limits: Record<string, number> | null; bare?: boolean; onSpeaker?: (s: SplatSpeaker | null) => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [error, setError] = useState('')
  const [caption, setCaption] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [mouth, setMouth] = useState(1)
  const [sway, setSway] = useState(true)
  // Steady colours (user, 2026-12-13: "the hair is flashing"): the splat's view-dependent colour is worked out as seen
  // from the front whatever way the head turns. Where the training frames disagreed (hair cut at a different place each
  // frame), training hides that in this term, and the colour then flips as the head turns. On by default, kept on the device.
  const [steady, setSteady] = useState(() => localStorage.getItem('ms.splat.steady') !== 'off')
  const live = useRef({ mouth: 1, sway: true, steady: true })
  live.current = { mouth, sway, steady }
  const talk = useRef<{ say: (line: Line) => Promise<void>; hush: () => void } | null>(null)

  useEffect(() => {
    let gone = false
    let renderer: THREE.WebGLRenderer | null = null
    let head: SplatHead | null = null
    let audio: AudioContext | null = null
    let current: { line: Line; map: number[][]; start: number; src: AudioBufferSourceNode; gain: number; wide: number[] } | null = null
    let watch: ResizeObserver | null = null
    const box = stage.current!
    ;(async () => {
      const [model, bytes] = await Promise.all([loadIct(), splatBytes(avatar)])
      if (!model) throw new Error('The face model (/splat/ict) did not load.')
      if (gone) return
      head = await SplatHead.load(bytes, model)
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true })
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      renderer.setClearColor(0x000000, 0)
      box.appendChild(renderer.domElement)
      const scene = new THREE.Scene()
      scene.add(head.object)
      const { fovY, distance } = head.preferredCamera
      const camera = new THREE.PerspectiveCamera(fovY, 1, distance * 0.05, distance * 20)
      camera.position.set(0, 0, distance * 1.08)
      camera.lookAt(0, -0.005, 0)
      const fit = () => {
        const { clientWidth: w, clientHeight: h } = box
        if (!w || !h || !renderer) return
        renderer.setSize(w, h, false)
        renderer.domElement.style.width = `${w}px`
        renderer.domElement.style.height = `${h}px`
        camera.aspect = w / h
        camera.updateProjectionMatrix()
      }
      watch = new ResizeObserver(fit)
      watch.observe(box)
      fit()

      const names = model.expressionNames
      const idx = (n: string) => names.indexOf(n)
      const cap = names.map((n) => (limits && limits[n] !== undefined ? Math.max(0.05, limits[n]) : 1))
      const weights = new Float32Array(names.length)
      const t0 = performance.now()
      let blinkAt = 2.5
      const motion = new HeadMotion()
      let lastT = 0
      const euler = new THREE.Euler()
      const quat = new THREE.Quaternion()
      talk.current = {
        async say(line) {
          audio ??= new AudioContext()
          await audio.resume()
          current?.src.stop()
          const raw = Uint8Array.from(atob(line.audio), (c) => c.charCodeAt(0))
          const buf = await audio.decodeAudioData(raw.buffer)
          const src = audio.createBufferSource()
          src.buffer = buf
          src.connect(voiceOut(audio))
          const start = audio.currentTime + 0.05
          src.start(start)
          const jaw = line.names.indexOf('jawOpen')
          const opens = jaw < 0 ? [] : line.frames.map((f) => f[jaw]).sort((a, b) => a - b)
          const p95 = opens.length ? opens[Math.floor(opens.length * 0.95)] : 0
          const gain = p95 > 0.01 ? Math.min(MAX_GAIN, Math.max(1, (OPEN_TO * cap[idx('jawOpen')]) / p95)) : 1
          // Each mouth shape's wide moments in this line (95th percentile), for the curve below.
          const wide = line.names.map((_, j) => {
            const v = line.frames.map((f) => f[j]).sort((a, b) => a - b)
            return Math.max(0.01, v[Math.floor(v.length * 0.95)] ?? 0)
          })
          const mine = { line, map: toIct(line.names, names), start, src, gain, wide }
          current = mine
          await new Promise<void>((done) => {
            src.onended = () => {
              if (current === mine) current = null
              done()
            }
          })
        },
        hush() {
          current?.src.stop()
          current = null
        },
      }
      renderer.setAnimationLoop(() => {
        if (!head || !renderer) return
        const t = (performance.now() - t0) / 1000
        for (let i = 0; i < weights.length; i++) weights[i] *= 0.7 // ease back to rest, then lay the line's frame on top
        if (current && audio) {
          // Between two frames of the line (30 a second) the weights are blended, so the mouth does not step.
          const at = (audio.currentTime - current.start) * current.line.fps
          const last = current.line.frames.length - 1
          const k = Math.max(0, Math.min(last, Math.floor(at)))
          const f = current.line.frames[k]
          const g = current.line.frames[Math.min(last, k + 1)]
          const u = Math.max(0, Math.min(1, at - k))
          if (at >= 0 && f)
            current.line.names.forEach((n, j) => {
              let v = Math.max(0, f[j] * (1 - u) + g[j] * u)
              // The boost grows with the opening (user, 2026-12-14: "In" was said with the mouth full open): a small
              // opening, against this line's wide moments, keeps most of its own size; the wide ones get the whole gain.
              if (MOUTH.test(n)) v *= current!.gain * live.current.mouth * Math.pow(Math.min(1, v / current!.wide[j]), 0.7)
              for (const i of current!.map[j]) weights[i] = Math.max(weights[i], v)
            })
        }
        weights[idx('mouthSmile_L')] = Math.max(weights[idx('mouthSmile_L')], 0.1)
        weights[idx('mouthSmile_R')] = Math.max(weights[idx('mouthSmile_R')], 0.1)
        if (t > blinkAt) {
          const b = Math.min(1, (t - blinkAt) / 0.07) * (1 - Math.max(0, (t - blinkAt - 0.1) / 0.1))
          weights[idx('eyeBlink_L')] = weights[idx('eyeBlink_R')] = Math.max(0, b)
          if (t - blinkAt > 0.2) blinkAt = t + 2.5 + Math.random() * 3
        }
        // The head moves with the voice (headMotion.ts): nods on stressed syllables, a new pose each phrase, a thinking
        // glance before speaking, a listener's nods between lines. The jaw's opening stands in for the voice's loudness.
        const jaw = idx('jawOpen')
        const pose = motion.update(t - lastT, !!current, jaw >= 0 ? Math.min(1, weights[jaw] / Math.max(0.05, cap[jaw])) : 0)
        lastT = t
        if (live.current.sway && pose.eyesUp > 0) {
          const side = pose.eyesSide
          const set = (n: string, v: number) => idx(n) >= 0 && (weights[idx(n)] = Math.max(weights[idx(n)], v))
          set('eyeLookUp_L', pose.eyesUp)
          set('eyeLookUp_R', pose.eyesUp)
          set(side > 0 ? 'eyeLookOut_L' : 'eyeLookIn_L', Math.abs(side))
          set(side > 0 ? 'eyeLookIn_R' : 'eyeLookOut_R', Math.abs(side))
        }
        for (let i = 0; i < weights.length; i++) weights[i] = Math.min(weights[i], cap[i])
        head.setDriven(weights)
        if (live.current.sway) {
          euler.set(pose.pitch, pose.yaw, pose.roll, 'YXZ')
          quat.setFromEuler(euler)
          head.setHeadRotation(quat.x, quat.y, quat.z, quat.w)
        } else head.setHeadRotation(0, 0, 0, 1)
        head.mesh.steady = live.current.steady
        head.update()
        renderer.render(scene, camera)
      })
      setState('ready')
      if (onSpeaker) {
        // Each piece is made on the companion while the one before it plays; hush() drops whatever is still coming.
        let token = 0
        onSpeaker({
          async say(text) {
            const mine = ++token
            const parts = pieces(text)
            let next = parts.length ? splatApi<Line>('say', { text: parts[0] }) : null
            for (let i = 0; i < parts.length && next; i++) {
              const line = await next
              next = i + 1 < parts.length ? splatApi<Line>('say', { text: parts[i + 1] }) : null
              next?.catch(() => undefined)
              if (mine !== token) return
              await talk.current?.say(line)
              if (mine !== token) return
            }
          },
          hush() {
            token++
            talk.current?.hush()
          },
        })
      }
    })().catch((e: Error) => {
      if (gone) return
      setError(e.message)
      setState('failed')
    })
    return () => {
      gone = true
      onSpeaker?.(null)
      watch?.disconnect()
      talk.current?.hush()
      talk.current = null
      renderer?.setAnimationLoop(null)
      renderer?.dispose()
      renderer?.domElement.remove()
      head?.dispose()
      void audio?.close()
    }
  }, [avatar, limits, onSpeaker])

  const say = async (words: string) => {
    if (!talk.current || !words.trim()) return
    setBusy(true)
    setError('')
    try {
      const line = await splatApi<Line>('say', { text: words.trim() })
      setCaption(words.trim())
      setBusy(false)
      await talk.current?.say(line)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (bare)
    return (
      <div className="talking-stage bare" ref={stage} title={state === 'failed' ? error : undefined}>
        {state === 'loading' && <p className="talking-note muted">Loading the splat...</p>}
        {state === 'failed' && <p className="talking-note muted">The splat did not load: {error}</p>}
      </div>
    )
  return (
    <div className="talking-splat">
      <div className="talking-stage" ref={stage}>
        {state === 'loading' && <p className="talking-note muted">Loading the splat (about 20 MB)...</p>}
      </div>
      <p className="talking-caption" aria-live="polite">{caption}</p>
      <div className="talking-lines">
        {SAMPLES.map((s, i) => (
          <button key={i} disabled={state !== 'ready' || busy} onClick={() => void say(s)} title={s}>
            {i === 0 ? 'Greeting' : i === SAMPLES.length - 1 ? 'Closing' : `Question ${i}`}
          </button>
        ))}
      </div>
      <form
        className="talking-say"
        onSubmit={(e) => {
          e.preventDefault()
          void say(text)
        }}
      >
        <input value={text} maxLength={600} onChange={(e) => setText(e.target.value)} placeholder="A line for the interviewer to say" aria-label="A line to say" />
        <button className="primary" disabled={state !== 'ready' || busy || !text.trim()}>{busy ? 'Making...' : 'Say it'}</button>
      </form>
      <div className="talking-knobs">
        <label title="How wide the mouth opens; past the training frames it is held back">
          Mouth <input type="range" min={0.5} max={2} step={0.1} value={mouth} onChange={(e) => setMouth(Number(e.target.value))} /> {mouth.toFixed(1)}
        </label>
        <label>
          <input type="checkbox" checked={sway} onChange={(e) => setSway(e.target.checked)} /> Head moves
        </label>
        <label title="Colours stay as seen from the front while the head turns: stops hair flashing">
          <input type="checkbox" checked={steady} onChange={(e) => (setSteady(e.target.checked), localStorage.setItem('ms.splat.steady', e.target.checked ? 'on' : 'off'))} /> Steady colours
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
