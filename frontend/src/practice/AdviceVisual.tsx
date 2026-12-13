import { useEffect, useRef, useState } from 'react'
import stickerList from '../stickers.json'
import painted from '../stickerList.json'

/**
 * The advice drawn rather than written (user, 2026-12-13: "advice should be graphical... less text", "more diagrams and
 * images beyond the memory map"): a memory map of the model answer (its core in the middle, the beats around it in order,
 * each with a sticker and a one-line cue), a time budget for the beats, the advice points as picture cards that open to
 * their sentence, and what the interviewer listens for as a checklist.
 */
export type AdviceMap = { center: string; steps: { title: string; cue: string; seconds?: number; picture: string; part?: string }[]; tips?: { headline: string; picture: string; kind?: string }[] }

const PAINTED = new Set<string>((painted as { names?: string[] }).names ?? [])
const ABOUT = (stickerList as { stickers: Record<string, string> }).stickers

/** A sticker: the painted picture when there is one, else the step's number in a coloured disc. */
function Sticker({ name, n, size = 'md' }: { name: string; n?: number; size?: 'sm' | 'md' | 'lg' }) {
  const has = PAINTED.has(name)
  if (!has && n === undefined) return null // no picture and no number: nothing to show
  return (
    <span className={`sticker ${size}${has ? '' : ' plain'}`} title={ABOUT[name]?.split(',')[0]}>
      {has ? <img src={`/art/stickers/${name}.jpg`} alt="" loading="lazy" /> : <b>{n ?? ''}</b>}
      {has && n !== undefined && <i className="sticker-n">{n}</i>}
    </span>
  )
}

/** The memory map: radial on a wide panel, a winding trail when narrow. */
function MemoryMap({ map }: { map: AdviceMap }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const n = map.steps.length
  if (w < 520) {
    return (
      <div ref={box} className="mmap trail">
        <div className="mmap-center">{map.center}</div>
        <ol>
          {map.steps.map((s, i) => (
            <li key={i} className={i % 2 ? 'right' : 'left'} style={{ ['--i' as string]: i }}>
              <Sticker name={s.picture} n={i + 1} size="lg" />
              <span className="mmap-words">
                <b>{s.title}</b>
                <small>{s.cue}</small>
              </span>
            </li>
          ))}
        </ol>
      </div>
    )
  }
  // Steps on an ellipse around the middle, the first at the top left, going clockwise like a clock face read in order.
  const H = Math.max(380, Math.min(520, w * 0.62))
  const cx = w / 2
  const cy = H / 2
  const rx = w * 0.36
  const ry = H * 0.36
  const at = map.steps.map((_, i) => {
    const a = -Math.PI / 2 - Math.PI / n + ((i + 0.5) * 2 * Math.PI) / n
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }
  })
  return (
    <div ref={box} className="mmap radial" style={{ height: H }}>
      <svg className="mmap-lines" width={w} height={H} aria-hidden="true">
        {at.map((p, i) => {
          const mx = (cx + p.x) / 2 + (p.y - cy) * 0.18
          const my = (cy + p.y) / 2 - (p.x - cx) * 0.18
          return <path key={i} d={`M ${cx} ${cy} Q ${mx} ${my} ${p.x} ${p.y}`} style={{ ['--i' as string]: i }} />
        })}
        {at.map((p, i) => {
          if (i === at.length - 1) return null
          const q = at[i + 1]
          return <path key={`r${i}`} className="mmap-route" d={`M ${p.x} ${p.y} Q ${(p.x + q.x) / 2 + (cx - (p.x + q.x) / 2) * -0.25} ${(p.y + q.y) / 2 + (cy - (p.y + q.y) / 2) * -0.25} ${q.x} ${q.y}`} />
        })}
      </svg>
      <div className="mmap-center" style={{ left: cx, top: cy }}>
        {map.center}
      </div>
      {map.steps.map((s, i) => (
        <div key={i} className="mmap-node" style={{ left: at[i].x, top: at[i].y, ['--i' as string]: i }}>
          <Sticker name={s.picture} n={i + 1} size="lg" />
          <b>{s.title}</b>
          <small>{s.cue}</small>
        </div>
      ))}
    </div>
  )
}

const STAR = [
  ['situation', 'S', 'Situation', 'Set the scene, briefly'],
  ['task', 'T', 'Task', 'What was yours to do'],
  ['action', 'A', 'Action', 'What I did, step by step'],
  ['result', 'R', 'Result', 'What changed, with a number'],
] as const
/** A STAR answer: every beat names its part, and all four parts are there in order. */
const isStar = (map: AdviceMap) => {
  const order = map.steps.map((s) => STAR.findIndex(([k]) => k === s.part))
  return order.every((o, i) => o >= 0 && (i === 0 || o >= order[i - 1])) && STAR.every((_, i) => order.includes(i))
}

/**
 * The model answer drawn as STAR (user, 2026-12-13: "answer in the STAR format, so the mental picture should be drawn
 * that way"): the core line on top, then four lanes, Situation, Task, Action, Result, each headed by its letter with the
 * seconds it takes, and the answer's beats under the part they belong to; one bar below shares the time out by part.
 */
function StarMap({ map, target }: { map: AdviceMap; target: [number, number] }) {
  let n = 0
  const lanes = STAR.map(([k, letter, name, hint]) => {
    const steps = map.steps.filter((s) => s.part === k).map((s) => ({ ...s, n: ++n }))
    return { k, letter, name, hint, steps, secs: steps.reduce((a, s) => a + (s.seconds ?? 0), 0) }
  })
  const total = lanes.reduce((a, l) => a + l.secs, 0)
  return (
    <figure className="star-map">
      <div className="mmap-center star-core">{map.center}</div>
      <div className="star-lanes">
        {lanes.map((l) => (
          <section key={l.k} className={`star-lane ${l.k}`} aria-label={l.name}>
            <header>
              <span className="star-letter">{l.letter}</span>
              <span className="star-name">
                <b>{l.name}</b>
                <small>{l.secs ? `about ${l.secs} s` : l.hint}</small>
              </span>
            </header>
            <ol>
              {l.steps.map((s) => (
                <li key={s.n}>
                  <Sticker name={s.picture} n={s.n} size="md" />
                  <span className="mmap-words">
                    <b>{s.title}</b>
                    <small>{s.cue}</small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      {total > 0 && (
        <figcaption className="star-time">
          <div className="star-bar">
            {lanes.map((l) => (
              <span key={l.k} className={`star-seg ${l.k}`} style={{ flexGrow: Math.max(1, l.secs) }} title={`${l.name}: about ${l.secs} s`}>
                {l.letter} <small>{l.secs} s</small>
              </span>
            ))}
          </div>
          <span className="muted small-text">
            About {total} s in all; aim for {target[0]} to {target[1]} s, most of it on Action.
          </span>
        </figcaption>
      )}
    </figure>
  )
}

/** How long each beat takes, as one bar the length of the target. */
function TimeBudget({ map, target }: { map: AdviceMap; target: [number, number] }) {
  const secs = map.steps.map((s) => s.seconds ?? 0)
  const total = secs.reduce((a, b) => a + b, 0)
  if (total <= 0) return null
  return (
    <figure className="time-budget">
      <figcaption>
        Time budget <span className="muted">about {total} s (aim for {target[0]} to {target[1]} s)</span>
      </figcaption>
      <div className="tb-bar">
        {map.steps.map((s, i) => (
          <span key={i} className={`tb-part c${i % 5}`} style={{ flexGrow: Math.max(1, secs[i]) }} title={`${s.title}: about ${secs[i]} s`}>
            <b>{i + 1}</b>
            <small>{secs[i]} s</small>
          </span>
        ))}
      </div>
    </figure>
  )
}

/** The four kinds of advice point, each its own colour, drawing and label (user, 2026-12-13: "concise... fun and graphical"). */
const KINDS = {
  shape: { label: 'The shape', draw: <path d="M6 30h8v-8h8v-8h8V6" />, extra: <circle cx="30" cy="6" r="3" /> },
  bring: { label: 'Bring this', draw: <path d="M18 4l4.2 8.6 9.4 1.4-6.8 6.6 1.6 9.4L18 25.6 9.6 30l1.6-9.4L4.4 14l9.4-1.4z" /> },
  listen: { label: 'They listen for', draw: <path d="M22 8a10 10 0 0 0-14 9c0 5 4 5 4 10a4 4 0 0 0 8 0M28 6a14 14 0 0 1 0 22M24.5 10a8 8 0 0 1 0 14" /> },
  avoid: { label: 'Skip this', draw: <path d="M8 8l20 20M28 8L8 28" />, extra: <circle cx="18" cy="18" r="14" /> },
} as const
type TipKind = keyof typeof KINDS
const ORDER: TipKind[] = ['shape', 'bring', 'listen', 'avoid'] // the order the writer was asked for, for advice kept from before

/** The advice points as bright cards, one per kind: a drawing, a label, the headline and the one-line point. */
function TipCards({ map, advice }: { map: AdviceMap; advice: string[] }) {
  if (!advice.length) return null
  const tips = map.tips ?? []
  return (
    <section className="tip-cards" aria-label="How to answer it">
      <span className="listen-head">How to answer it</span>
      <ol>
        {advice.map((text, i) => {
          const t = tips[i]
          const kind: TipKind = (t?.kind && t.kind in KINDS ? t.kind : ORDER[i] ?? 'bring') as TipKind
          const k = KINDS[kind]
          return (
            <li key={i} className={`tip-card k-${kind}`} style={{ ['--tilt' as string]: `${i % 2 ? 1 : -1}deg` }}>
              <span className="tip-badge" aria-hidden="true">
                <svg viewBox="0 0 36 36">
                  {k.draw}
                  {'extra' in k && k.extra}
                </svg>
              </span>
              <span className="tip-words">
                <i className="tip-kind">{k.label}</i>
                {t?.headline && <b>{t.headline}</b>}
                <small>{text}</small>
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** What a strong answer contains, from the question itself: ticks to aim for. */
function ListenFor({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <div className="listen-for">
      <span className="listen-head">The interviewer listens for</span>
      <ul>
        {items.map((x) => (
          <li key={x}>
            <span className="tick" aria-hidden="true" />
            {x}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AdviceVisual({ map, advice, listenFor, target }: { map: AdviceMap | undefined; advice: string[]; listenFor: string[]; target: [number, number] }) {
  return (
    <div className="advice-visual">
      {map ? (
        <>
          {isStar(map) ? (
            <StarMap map={map} target={target} />
          ) : (
            <>
              <MemoryMap map={map} />
              <TimeBudget map={map} target={target} />
            </>
          )}
          <TipCards map={map} advice={advice} />
        </>
      ) : (
        <p className="muted">This advice was written before the pictures: Regenerate draws its memory map.</p>
      )}
      <ListenFor items={listenFor} />
    </div>
  )
}
