// Posture and hands from the camera, next to the face signals (faceMetrics.ts). Everything is measured against the person's
// own first seconds of the answer, in units of their shoulder width, so camera distance and build do not matter.
// Thresholds are first guesses: none has been checked against a real webcam.

export type Point = { x: number; y: number }
export type BodySample = {
  /** seconds since the camera started */
  t: number
  /** shoulders and nose found */
  seen: boolean
  /** angle of the shoulder line in degrees, 0 = level */
  tiltDeg: number
  /** nose height above the shoulder line, in shoulder widths: falls when you sink or hunch */
  neck: number
  /** shoulder width as a share of the picture: grows when you lean in */
  width: number
  /** height of the shoulder line in the picture (0 top, 1 bottom): grows when you sink in the chair */
  midY: number
  /** hands in the picture */
  hands: number
  /** a hand at the face or hair */
  handOnFace: boolean
  /** fastest wrist, in shoulder widths per second since the last sample */
  handSpeed: number
}

export type BodySummary = {
  seenPct: number
  slouchPct: number
  tiltDeg: number
  handsVisiblePct: number
  handOnFacePct: number
  busyHandsPct: number
  notes: string[]
}

const SLOUCH_DROP = 0.82 // neck below this share of your own baseline counts as sunk
export const BUSY_SPEED = 1.4 // shoulder widths per second
const FACE_REACH = 0.75 // a hand closer to the nose than this many shoulder widths is at the face

/** One sample from MediaPipe's pose landmarks (0 nose, 11 and 12 shoulders) and each hand's landmarks (0 wrist, 8 index tip, 12 middle tip). */
export function bodySample(t: number, pose: readonly Point[] | undefined, hands: readonly (readonly Point[])[], before: { t: number; wrists: Point[] } | null): { sample: BodySample; wrists: Point[] } {
  const nose = pose?.[0]
  const l = pose?.[11]
  const r = pose?.[12]
  const wrists = hands.map((h) => h[0]).filter(Boolean)
  if (!nose || !l || !r) return { sample: { t, seen: false, tiltDeg: 0, neck: 0, width: 0, midY: 0, hands: hands.length, handOnFace: false, handSpeed: 0 }, wrists }
  const width = Math.hypot(l.x - r.x, l.y - r.y) || 1e-6
  const midY = (l.y + r.y) / 2
  // The picture is not mirrored: the person's left shoulder is on the right. Tilt is only ever reported as a size.
  const tiltDeg = (Math.atan2(l.y - r.y, Math.abs(l.x - r.x)) * 180) / Math.PI
  const near = (p: Point | undefined) => !!p && Math.hypot(p.x - nose.x, p.y - nose.y) / width < FACE_REACH
  const handOnFace = hands.some((h) => near(h[8]) || near(h[12]) || near(h[0]))
  let handSpeed = 0
  if (before && t > before.t)
    for (const w of wrists) {
      const closest = Math.min(...before.wrists.map((b) => Math.hypot(w.x - b.x, w.y - b.y)), Infinity)
      if (Number.isFinite(closest)) handSpeed = Math.max(handSpeed, closest / width / (t - before.t))
    }
  return { sample: { t, seen: true, tiltDeg, neck: (midY - nose.y) / width, width, midY, hands: hands.length, handOnFace, handSpeed }, wrists }
}

const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0)

/** Your own upright: the middle neck height of the first three seconds you were in view. */
export function baseline(samples: readonly BodySample[]): number {
  const seen = samples.filter((s) => s.seen)
  if (!seen.length) return 0
  return median(seen.filter((s) => s.t - seen[0].t <= 3).map((s) => s.neck))
}

export const isSlouching = (s: BodySample, base: number) => s.seen && base > 0 && s.neck < base * SLOUCH_DROP

const quantile = (v: number[], q: number) => (v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))] : 0)
const SINK = 0.25 // shoulders this many shoulder widths below your own usual height count as sunk in the chair
export const TILT_LIVE_DEG = 8

/**
 * Posture right now, judged against the whole camera session rather than the answer's first seconds (user, 2026-12-13:
 * "posture not working, it's always green"): the light was green outside answers, blind to sinking in the chair and to a
 * tilt, and took a slouched start as upright. Upright is your tallest usual neck (the 75th percentile), your usual shoulder
 * height the higher quarter. Nothing is judged until about three seconds of you have been seen.
 */
export function postureNow(s: BodySample, session: readonly BodySample[]): { seen: boolean; slouching: boolean; tilted: boolean } {
  const seen = session.filter((x) => x.seen)
  if (!s.seen || seen.length < 6) return { seen: s.seen, slouching: false, tilted: false }
  const tall = quantile(seen.map((x) => x.neck), 0.75)
  const usualY = quantile(seen.map((x) => x.midY), 0.25)
  const sunk = s.midY - usualY > SINK * s.width
  return { seen: true, slouching: isSlouching(s, tall) || sunk, tilted: Math.abs(s.tiltDeg) >= TILT_LIVE_DEG }
}

export function summariseBody(samples: readonly BodySample[]): BodySummary | null {
  if (samples.length < 8) return null
  const seen = samples.filter((s) => s.seen)
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0)
  const base = baseline(samples)
  const s: BodySummary = {
    seenPct: pct(seen.length, samples.length),
    slouchPct: pct(seen.filter((x) => isSlouching(x, base)).length, seen.length),
    tiltDeg: Math.round(median(seen.map((x) => Math.abs(x.tiltDeg)))),
    handsVisiblePct: pct(samples.filter((x) => x.hands > 0).length, samples.length),
    handOnFacePct: pct(seen.filter((x) => x.handOnFace).length, seen.length),
    busyHandsPct: pct(samples.filter((x) => x.handSpeed > BUSY_SPEED).length, samples.filter((x) => x.hands > 0).length),
    notes: [],
  }
  if (s.seenPct < 40) return { ...s, notes: ['Your shoulders were mostly out of the picture: sit back a little so the camera sees you from the chest up.'] }
  if (s.handOnFacePct >= 12) s.notes.push(`Your hand went to your face or hair for about ${s.handOnFacePct}% of the answer: rest it on the desk instead.`)
  if (s.slouchPct >= 35) s.notes.push('You started tall and sank as you went on: sit back up, shoulders loose.')
  if (s.tiltDeg >= 8) s.notes.push('Your shoulders sat at a tilt: square them to the camera.')
  if (s.busyHandsPct >= 40 && s.handsVisiblePct >= 20) s.notes.push('Your hands were on the move most of the time: let them rest between points, then gesture on the words that matter.')
  if (!s.notes.length) s.notes.push(s.handsVisiblePct >= 15 ? 'Steady posture, and your hands helped the story.' : 'Steady, upright posture throughout.')
  return s
}
