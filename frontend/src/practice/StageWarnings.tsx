import { useEffect, useRef, useState, type RefObject } from 'react'
import { findHerFace, type HerLayout } from './useFaceSignals'

/**
 * Warnings drawn on the interviewer while the candidate answers (user, 2026-12-13: instead of the row of lights, where
 * the eyes already are): boxes on her eyes for eyes drifting, orange hands above her shoulders for hands at the face or
 * busy, arrows rising above her shoulders for sinking in the seat, a speedometer in the red for pace, a crossed-out "um"
 * by her mouth for fillers. Placed from her own face, found in her still picture; the moving face is the same picture.
 */
export type Warn = 'warn' | 'bad' | null
export type StageWarningsState = {
  eyes: Warn
  hands: Warn // a hand at the face
  fidget: Warn // hands busy
  posture: Warn
  smile: Warn // no smile for a long while (camera on)
  /** What the coach just stopped the answer for, in a few words, drawn on her for a few seconds (replaces a line of text). */
  note?: string | null
  fast: number // stretches heard too fast so far
  fillerCount: number // fillers heard so far
  fillerWord?: string
}

// Where a face usually sits in a portrait, for a picture the model could not read.
const USUAL: HerLayout = {
  eyes: [
    { x: 0.37, y: 0.36, w: 0.09, h: 0.035 },
    { x: 0.54, y: 0.36, w: 0.09, h: 0.035 },
  ],
  mouth: { x: 0.5, y: 0.5 },
  face: { x: 0.33, y: 0.22, w: 0.34, h: 0.38 },
}

const layouts = new Map<string, HerLayout>()

/** Shown for a few seconds each time a count goes up (a new filler, another fast stretch); stronger from `bad` on. */
function useFresh(count: number, bad: number, showMs = 4000): Warn {
  const [shown, setShown] = useState<Warn>(null)
  const last = useRef(count)
  useEffect(() => {
    const before = last.current
    last.current = count
    if (count <= before) return void (count < before && setShown(null))
    setShown(count >= bad ? 'bad' : 'warn')
    const t = setTimeout(() => setShown(null), showMs)
    return () => clearTimeout(t)
  }, [count, bad, showMs])
  return shown
}

/** A warning shows once it has held for a moment, and stays a little while after, so a glance does not flicker it. */
function useSteady(value: Warn, onAfterMs = 700, holdMs = 2000): Warn {
  const [shown, setShown] = useState<Warn>(null)
  const since = useRef(0)
  useEffect(() => {
    if (value) {
      since.current ||= performance.now()
      const wait = Math.max(0, onAfterMs - (performance.now() - since.current))
      const t = setTimeout(() => setShown(value), wait)
      return () => clearTimeout(t)
    }
    since.current = 0
    const t = setTimeout(() => setShown(null), holdMs)
    return () => clearTimeout(t)
  }, [value, onAfterMs, holdMs])
  return shown
}

export function StageWarnings({ stage, state }: { stage: RefObject<HTMLDivElement | null>; state: StageWarningsState }) {
  const [layout, setLayout] = useState<HerLayout>(USUAL)
  const [frame, setFrame] = useState<{ w: number; h: number; map: (x: number, y: number) => [number, number]; scale: number } | null>(null)
  const eyes = useSteady(state.eyes, 900)
  const hands = useSteady(state.hands)
  const fidget = useSteady(state.fidget)
  const posture = useSteady(state.posture)
  const smile = useSteady(state.smile, 0, 2500)
  const pace = useFresh(state.fast, 2)
  const fillers = useFresh(state.fillerCount, 3)

  // Her picture's place in the stage (object-fit: cover, object-position 50% 20%) and her face in it.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    let img: HTMLImageElement | null = null
    const measure = () => {
      img = el.querySelector('img')
      const w = el.clientWidth
      const h = el.clientHeight
      const nw = img?.naturalWidth || 768
      const nh = img?.naturalHeight || 1024
      const scale = Math.max(w / nw, h / nh)
      const dx = (w - nw * scale) * 0.5
      const dy = (h - nh * scale) * 0.2
      setFrame({ w, h, scale: (nw * scale) / 768, map: (x, y) => [dx + x * nw * scale, dy + y * nh * scale] })
    }
    const read = () => {
      measure()
      if (!img?.complete || !img.naturalWidth) return
      const known = layouts.get(img.src)
      if (known) return setLayout(known)
      const src = img.src
      void findHerFace(img)
        .then((found) => {
          if (!found) return
          layouts.set(src, found)
          setLayout(found)
        })
        .catch(() => {})
    }
    read()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    el.addEventListener('load', read, true) // the picture arriving or changing
    return () => (ro.disconnect(), el.removeEventListener('load', read, true))
  }, [stage])

  if (!frame || !(eyes || hands || fidget || posture || smile || pace || fillers || state.note)) return null
  const { map, w, h } = frame
  const P = (x: number, y: number) => map(x, y)
  const [fx0, fy0] = P(layout.face.x, layout.face.y)
  const [fx1, fy1] = P(layout.face.x + layout.face.w, layout.face.y + layout.face.h)
  const faceW = fx1 - fx0
  const faceH = fy1 - fy0
  const cx = (fx0 + fx1) / 2
  const u = Math.max(14, faceW / 6) // the size of a hand or an arrow
  // Shoulders: a little under the chin, a little under one face width either side of the middle.
  const shoulderY = Math.min(h - 10, fy1 + faceH * 0.45)
  const shoulders: [number, number][] = [
    [Math.max(u * 1.4, cx - faceW * 0.85), shoulderY],
    [Math.min(w - u * 1.4, cx + faceW * 0.85), shoulderY],
  ]
  const tag = (x: number, y: number, text: string, level: Warn) => (
    <g className={`sw-tag ${level}`} transform={`translate(${Math.max(6, Math.min(w - 6, x))} ${Math.max(14, y)})`}>
      <text textAnchor="middle" dy="0.35em">
        {text}
      </text>
    </g>
  )
  const [mx, my] = P(layout.mouth.x, layout.mouth.y)
  return (
    <svg className="stage-warnings" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-live="polite">
      {eyes && (
        <g className={`sw sw-eyes ${eyes}`}>
          {layout.eyes.map((e, i) => {
            const [x0, y0] = P(e.x, e.y)
            const [x1, y1] = P(e.x + e.w, e.y + e.h)
            const pad = (x1 - x0) * 0.35
            return <rect key={i} x={x0 - pad} y={y0 - pad * 1.1} width={x1 - x0 + pad * 2} height={y1 - y0 + pad * 2.2} rx={pad * 0.6} />
          })}
          {tag(cx, P(0, layout.eyes[0].y)[1] - faceH * 0.22, 'Eyes drifting', eyes)}
        </g>
      )}
      {(hands || fidget) && (
        <g className={`sw sw-hands ${hands ?? fidget}`}>
          {shoulders.map(([x, y], i) => (
            <g key={i} transform={`translate(${x} ${y - u * 1.2}) scale(${u / 12}) ${i ? '' : 'scale(-1 1)'}`}>
              <Hand />
            </g>
          ))}
          {tag(cx, shoulderY - u * 3.3 < fy1 ? shoulderY + u * 0.6 : shoulderY - u * 3.3, hands ? 'Hands off the face' : 'Still hands', hands ?? fidget)}
        </g>
      )}
      {posture && (
        <g className={`sw sw-posture ${posture}`}>
          {shoulders.map(([x, y], i) => (
            <g key={i} transform={`translate(${x + (i ? -1 : 1) * u * 1.6} ${y - u * 0.4})`}>
              {[0, 1, 2].map((k) => (
                <path key={k} className="sw-chevron" style={{ animationDelay: `${k * 0.18}s` }} d={`M ${-u * 0.8} ${-k * u * 0.7} L 0 ${-k * u * 0.7 - u * 0.7} L ${u * 0.8} ${-k * u * 0.7}`} />
              ))}
            </g>
          ))}
          {tag(cx, shoulderY + u * 0.9, 'Sit tall', posture)}
        </g>
      )}
      {smile && (
        <g className={`sw sw-smile ${smile}`}>
          <path className="sw-smile-arc" d={`M ${mx - faceW * 0.2} ${my - faceH * 0.02} Q ${mx} ${my + faceH * 0.16} ${mx + faceW * 0.2} ${my - faceH * 0.02}`} />
          {tag(mx, my + faceH * 0.22, 'Smile', smile)}
        </g>
      )}
      {state.note && (
        <g className="sw sw-note bad">
          {tag(w / 2, Math.max(18, fy0 - faceH * 0.18), state.note, 'bad')}
        </g>
      )}
      {pace && (
        <g className={`sw sw-pace ${pace}`} transform={`translate(${w - u * 2.6} ${u * 2.4})`}>
          <path className="sw-dial" d={`M ${-u * 1.8} 0 A ${u * 1.8} ${u * 1.8} 0 0 1 ${u * 1.8} 0`} />
          <path className="sw-dial-red" d={`M ${u * 1.8 * Math.cos(Math.PI / 4)} ${-u * 1.8 * Math.sin(Math.PI / 4)} A ${u * 1.8} ${u * 1.8} 0 0 1 ${u * 1.8} 0`} />
          <line className="sw-needle" x1="0" y1="0" x2={u * 1.5 * Math.cos(Math.PI / 7)} y2={-u * 1.5 * Math.sin(Math.PI / 7)} />
          <circle className="sw-hub" r={u * 0.22} />
          {tag(0, u * 0.9, 'Slow down', pace)}
        </g>
      )}
      {fillers && (
        <g className={`sw sw-fillers ${fillers}`} transform={`translate(${Math.min(w - u * 3.2, mx + faceW * 0.75)} ${my - u * 1.4})`}>
          <path className="sw-bubble" d={`M ${-u * 0.2} ${u * 0.5} L ${-u * 1.2} ${u * 1.1} L ${-u * 0.1} ${u * 0.1} Z`} />
          <rect className="sw-bubble" x={-u * 0.4} y={-u * 1.1} width={u * 3.4} height={u * 1.8} rx={u * 0.6} />
          <text className="sw-um" x={u * 1.3} y={-u * 0.2} textAnchor="middle" dy="0.35em" style={{ fontSize: u * 0.95 }}>
            {(state.fillerWord ?? 'um').slice(0, 7)}
          </text>
          <line className="sw-strike" x1={u * 0.1} y1={u * 0.25} x2={u * 2.5} y2={-u * 0.65} />
          {state.fillerCount > 1 ? (
            <text className="sw-count" x={u * 3.2} y={-u * 1.1} textAnchor="middle" dy="0.35em" style={{ fontSize: u * 0.7 }}>
              x{state.fillerCount}
            </text>
          ) : null}
        </g>
      )}
    </svg>
  )
}

/** An open hand, palm towards the viewer, in a 24 by 24 box with its wrist at the bottom middle. */
function Hand() {
  return (
    <g className="sw-hand" transform="translate(-12 -24)">
      <rect x="5" y="10" width="13" height="12" rx="4" />
      <rect x="5.2" y="3" width="2.8" height="10" rx="1.4" />
      <rect x="8.6" y="1.2" width="2.8" height="11" rx="1.4" />
      <rect x="12" y="1.8" width="2.8" height="10.5" rx="1.4" />
      <rect x="15.3" y="3.6" width="2.6" height="9" rx="1.3" />
      <rect x="1.2" y="11" width="2.8" height="8" rx="1.4" transform="rotate(-35 2.6 15)" />
    </g>
  )
}
