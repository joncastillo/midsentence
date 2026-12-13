import { useEffect, useRef, useState } from 'react'
import stickerList from '../stickers.json'
import painted from '../stickerList.json'

/**
 * The advice drawn rather than written (user, 2026-12-13: "advice should be graphical... less text", "more diagrams and
 * images beyond the memory map"): a memory map of the model answer (its core in the middle, the beats around it in order,
 * each with a sticker and a one-line cue), a time budget for the beats, the advice points as picture cards that open to
 * their sentence, and what the interviewer listens for as a checklist.
 */
export type AdviceMap = { center: string; steps: { title: string; cue: string; seconds?: number; picture: string }[]; tips?: { headline: string; picture: string }[] }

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

/** The advice points as picture cards; a tap opens the full sentence. */
function TipCards({ map, advice }: { map: AdviceMap; advice: string[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const tips = map.tips?.length ? map.tips : null
  if (!tips) return null
  return (
    <div className="tip-cards">
      {advice.map((text, i) => {
        const t = tips[i] ?? { headline: text.split(/[.:;]/)[0].slice(0, 40), picture: 'star' }
        return (
          <button key={i} type="button" className={`tip-card${open === i ? ' open' : ''}`} aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
            <Sticker name={t.picture} size="md" />
            <b>{t.headline}</b>
            {open === i && <small>{text}</small>}
          </button>
        )
      })}
    </div>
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
          <MemoryMap map={map} />
          <TimeBudget map={map} target={target} />
          <TipCards map={map} advice={advice} />
        </>
      ) : (
        <p className="muted">This advice was written before the pictures: Regenerate draws its memory map.</p>
      )}
      <ListenFor items={listenFor} />
    </div>
  )
}
