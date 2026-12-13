import type { AttemptResult, Score } from './practiceApi'

/**
 * The feedback on an answer drawn, like the advice (user, 2026-12-13: "the progress report should also be graphical"):
 * a dial for the average with the pass mark on it, a spider chart of the rubric, the attempts as a line against the pass
 * mark, what worked and what to change as cards, and the delivery as gauges. Used after an answer and in Progress.
 */

const tone = (n: number, pass: number) => (n >= pass ? 'good' : n >= pass - 1 ? 'improve' : 'bad')

/** The average as a ring out of 5, with a tick at the pass mark. */
function Dial({ value, pass, passed }: { value: number; pass: number; passed: boolean }) {
  const r = 42
  const c = 2 * Math.PI * r
  const at = (v: number) => Math.max(0, Math.min(1, v / 5))
  const tick = at(pass) * 2 * Math.PI - Math.PI / 2
  return (
    <figure className={`fv-dial ${tone(value, pass)}`} aria-label={`Average ${value.toFixed(1)} of 5; ${passed ? 'passed' : `${pass.toFixed(1)} passes`}`}>
      <svg viewBox="0 0 100 100">
        <circle className="fv-dial-track" cx="50" cy="50" r={r} />
        <circle className="fv-dial-fill" cx="50" cy="50" r={r} strokeDasharray={`${at(value) * c} ${c}`} transform="rotate(-90 50 50)" />
        <line className="fv-dial-tick" x1={50 + Math.cos(tick) * (r - 8)} y1={50 + Math.sin(tick) * (r - 8)} x2={50 + Math.cos(tick) * (r + 8)} y2={50 + Math.sin(tick) * (r + 8)} />
      </svg>
      <figcaption>
        <b>{value.toFixed(1)}</b>
        <small>{passed ? 'passed' : 'of 5'}</small>
        {!passed && <small>{pass.toFixed(1)} passes</small>}
      </figcaption>
    </figure>
  )
}

/** The rubric as a spider chart (three or more criteria), else as bars. */
function Spider({ scores, pass }: { scores: Score[]; pass: number }) {
  if (scores.length < 3)
    return (
      <div className="fv-bars">
        {scores.map((s) => (
          <div key={s.id} className={`fv-bar ${tone(s.score, pass)}`}>
            <span>{s.title}</span>
            <i style={{ width: `${(s.score / 5) * 100}%` }} />
            <b>{s.score}</b>
          </div>
        ))}
      </div>
    )
  const W = 340
  const H = 250
  const cx = W / 2
  const cy = H / 2 + 4
  const R = 82
  const n = scores.length
  const pt = (i: number, v: number) => {
    const a = (i / n) * 2 * Math.PI - Math.PI / 2
    return [cx + Math.cos(a) * R * (v / 5), cy + Math.sin(a) * R * (v / 5)] as const
  }
  const ring = (v: number) => scores.map((_, i) => pt(i, v).join(',')).join(' ')
  return (
    <svg className="fv-spider" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={scores.map((s) => `${s.title} ${s.score} of 5`).join(', ')}>
      {[1, 2, 3, 4, 5].map((v) => (
        <polygon key={v} className={`fv-ring${v === Math.round(pass) ? ' pass' : ''}`} points={ring(v)} />
      ))}
      {scores.map((_, i) => {
        const [x, y] = pt(i, 5)
        return <line key={i} className="fv-axis" x1={cx} y1={cy} x2={x} y2={y} />
      })}
      <polygon className="fv-shape" points={scores.map((s, i) => pt(i, Math.max(0.3, s.score)).join(',')).join(' ')} />
      {scores.map((s, i) => {
        const [x, y] = pt(i, Math.max(0.3, s.score))
        return <circle key={s.id} className={`fv-pt ${tone(s.score, pass)}`} cx={x} cy={y} r="5" />
      })}
      {scores.map((s, i) => {
        const [x, y] = pt(i, 6.1)
        const anchor = Math.abs(x - cx) < 8 ? 'middle' : x > cx ? 'start' : 'end'
        return (
          <text key={s.id} className="fv-label" x={x} y={y} textAnchor={anchor} dominantBaseline="middle">
            {s.title}
            <tspan className={`fv-label-n ${tone(s.score, pass)}`}> {s.score}</tspan>
          </text>
        )
      })}
    </svg>
  )
}

/** The attempts on this question as a line, against the pass mark. */
function Trend({ history, pass }: { history: number[]; pass: number }) {
  if (history.length < 2) return null
  const W = 180
  const H = 90
  const lo = Math.max(0, Math.floor(Math.min(pass, ...history) - 0.5)) // the line uses the height it needs
  const x = (i: number) => 16 + (i / (history.length - 1)) * (W - 32)
  const y = (v: number) => H - 8 - ((v - lo) / (5 - lo)) * (H - 26)
  return (
    <figure className="fv-trend">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Attempts: ${history.map((h) => h.toFixed(1)).join(', ')}`}>
        <line className="fv-trend-pass" x1="0" x2={W} y1={y(pass)} y2={y(pass)} />
        <polyline className="fv-trend-line" points={history.map((h, i) => `${x(i)},${y(h)}`).join(' ')} />
        {history.map((h, i) => (
          <g key={i}>
            <circle className={`fv-pt ${tone(h, pass)}`} cx={x(i)} cy={y(h)} r="4.5" />
            <text className="fv-trend-n" x={x(i)} y={y(h) - 9} textAnchor="middle">
              {h.toFixed(1)}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="muted small-text">Attempts (dashed: pass)</figcaption>
    </figure>
  )
}

export function ScoreBoard({ scores, average, pass, passed, history = [] }: { scores: Score[]; average: number; pass: number; passed: boolean; history?: number[] }) {
  return (
    <div className="fv-board">
      <div className="fv-board-side">
        <Dial value={average} pass={pass} passed={passed} />
        <Trend history={history} pass={pass} />
      </div>
      <Spider scores={scores} pass={pass} />
    </div>
  )
}

/** What worked and what to change, as two stacks of cards, each with its badge. */
export function KeepChange({ strengths, improvements, passed, example }: { strengths: string[]; improvements: string[]; passed: boolean; example?: string }) {
  return (
    <div className="fv-kc">
      <section className="fv-stack keep" aria-label="What worked">
        <span className="fv-stack-head">
          <i className="fv-badge">
            <svg viewBox="0 0 24 24">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </i>
          Keep doing
        </span>
        {strengths.map((t) => (
          <p key={t} className="fv-card">
            {t}
          </p>
        ))}
      </section>
      <section className="fv-stack change" aria-label="What to change">
        <span className="fv-stack-head">
          <i className="fv-badge">
            <svg viewBox="0 0 24 24">
              <path d="M5 12h14m-6-6 6 6-6 6" />
            </svg>
          </i>
          {passed ? 'Even better' : 'Change next time'}
        </span>
        {improvements.map((t) => (
          <p key={t} className="fv-card">
            {t}
          </p>
        ))}
      </section>
      {example && (
        <section className="fv-example">
          <span className="fv-stack-head">For example</span>
          <p>{example}</p>
        </section>
      )}
    </div>
  )
}

const GOOD_WPM: [number, number] = [120, 170] // hosted/src/delivery.ts

/** Pace as a speedometer from 60 to 240 words a minute, the good band in green. */
function Speedo({ wpm }: { wpm: number }) {
  const lo = 60
  const hi = 240
  const ang = (v: number) => Math.PI + ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * Math.PI
  const at = (v: number, r: number) => [60 + Math.cos(ang(v)) * r, 60 + Math.sin(ang(v)) * r] as const
  const arc = (a: number, b: number, r: number) => {
    const [x1, y1] = at(a, r)
    const [x2, y2] = at(b, r)
    return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`
  }
  const [nx, ny] = at(wpm, 40)
  const t = wpm >= GOOD_WPM[0] && wpm <= GOOD_WPM[1] ? 'good' : wpm < GOOD_WPM[0] - 25 || wpm > GOOD_WPM[1] + 30 ? 'bad' : 'improve'
  return (
    <figure className={`fv-gauge ${t}`}>
      <svg viewBox="0 0 120 70">
        <path className="fv-g-track" d={arc(lo, hi, 46)} />
        <path className="fv-g-good" d={arc(GOOD_WPM[0], GOOD_WPM[1], 46)} />
        <line className="fv-g-needle" x1="60" y1="60" x2={nx} y2={ny} />
        <circle className="fv-g-hub" cx="60" cy="60" r="4" />
      </svg>
      <figcaption>
        <b>{Math.round(wpm)}</b> words a minute
        <small>{t === 'good' ? 'easy to follow' : wpm < GOOD_WPM[0] ? 'a little slow' : 'a little fast'}</small>
      </figcaption>
    </figure>
  )
}

/** A count shown as a row of marks: one per filler (up to 12), or per long pause. */
function Marks({ n, label, sub, good }: { n: number; label: string; sub: string; good: boolean }) {
  return (
    <figure className={`fv-gauge fv-marks ${good ? 'good' : n > 6 ? 'bad' : 'improve'}`}>
      <div className="fv-marks-row" aria-hidden="true">
        {n === 0 ? <span className="fv-zero">0</span> : Array.from({ length: Math.min(12, n) }, (_, i) => <i key={i} />)}
        {n > 12 && <small>+{n - 12}</small>}
      </div>
      <figcaption>
        <b>{n}</b> {label}
        <small>{sub}</small>
      </figcaption>
    </figure>
  )
}

/** How long it ran against the target, as a bar with the target band. */
function Length({ seconds, target }: { seconds: number; target?: [number, number] }) {
  const [lo, hi] = target ?? [60, 120]
  const max = Math.max(hi * 1.5, seconds * 1.1)
  const t = seconds < lo * 0.8 || seconds > hi * 1.25 ? 'improve' : 'good'
  return (
    <figure className={`fv-gauge fv-length ${t}`}>
      <div className="fv-len-track">
        <span className="fv-len-band" style={{ left: `${(lo / max) * 100}%`, width: `${((hi - lo) / max) * 100}%` }} />
        <span className="fv-len-fill" style={{ width: `${(seconds / max) * 100}%` }} />
      </div>
      <figcaption>
        <b>{Math.round(seconds)} s</b> long
        <small>
          aim for {lo} to {hi} s
        </small>
      </figcaption>
    </figure>
  )
}

export function DeliveryGauges({ delivery: d, target }: { delivery: AttemptResult['delivery']; target?: [number, number] }) {
  const perMin = d.fillers_per_minute ?? (d.seconds ? (d.filler_total / d.seconds) * 60 : 0)
  const top = Object.entries(d.fillers)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([w, n]) => `"${w}" ${n}`)
    .join(', ')
  return (
    <div className="fv-gauges">
      <Speedo wpm={d.words_per_minute} />
      <Marks n={d.filler_total} label={d.filler_total === 1 ? 'filler' : 'fillers'} sub={d.filler_total ? `${perMin.toFixed(1)} a minute${top ? `: ${top}` : ''}` : 'none heard'} good={perMin <= 2} />
      <Marks n={d.long_pauses ?? 0} label={(d.long_pauses ?? 0) === 1 ? 'long pause' : 'long pauses'} sub={d.longest_pause_seconds ? `longest ${d.longest_pause_seconds.toFixed(1)} s` : 'none'} good={(d.long_pauses ?? 0) < 2} />
      <Length seconds={d.seconds} target={target} />
    </div>
  )
}
