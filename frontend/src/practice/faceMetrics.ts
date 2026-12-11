/**
 * Pure maths for the camera delivery signals: no DOM, no MediaPipe imports, so this file runs under plain node.
 *
 * Privacy: these functions only ever see numbers (blendshape scores and one 4x4 matrix per frame). No frames,
 * images or landmarks are stored or sent anywhere; the only thing that leaves the hook is the numeric FaceSummary.
 *
 * Sign conventions, all from the candidate's own point of view (their left = left), whatever the self-view shows:
 *   yawDeg   > 0  head turned to the candidate's left      gazeX > 0  eyes to the candidate's left
 *   pitchDeg > 0  head tilted up                           gazeY > 0  eyes up
 * NOT VERIFIED ON A REAL WEBCAM. If left/right or up/down come out swapped, flip YAW_SIGN / PITCH_SIGN /
 * GAZE_X_SIGN below; nothing else depends on the signs.
 */

export type FaceSample = {
  /** seconds since start() */
  t: number
  facePresent: boolean
  /** head pose from the transformation matrix, 0 = facing the camera */
  yawDeg: number
  pitchDeg: number
  /** eye direction from blendshapes, -1..1, 0 = at camera */
  gazeX: number
  gazeY: number
  /** head pose and gaze both within thresholds */
  lookingAtCamera: boolean
  /** 0..1 */
  smile: number
  browRaise: number
  browFurrow: number
  /** 0..1 (1 - eyeBlink average) */
  eyeOpen: number
  /** jawOpen */
  mouthOpen: number
}

export type FaceSummary = {
  seconds: number
  framesAnalysed: number
  facePresentPct: number
  /** share of face-present time looking at the camera */
  eyeContactPct: number
  /** times gaze left the camera for longer than 1.0 s */
  gazeAwayEvents: number
  longestGazeAwaySeconds: number
  /** seconds of all time spent looking away, by main direction (candidate's own left/right) */
  gazeAwayDirections: { left: number; right: number; up: number; down: number }
  /** std-dev of yaw+pitch in degrees: fidgeting vs frozen */
  headMovement: number
  /** share of time smile > 0.3 */
  smilePct: number
  blinkRatePerMin: number
  /** 0..1 from variance of brow/smile/mouth signals */
  expressiveness: number
  /** 0-3 short plain-English coaching observations */
  notes: string[]
  /** posture and hands, when the device could read them too (bodyMetrics.ts) */
  body?: import('./bodyMetrics').BodySummary
}

/** One blendshape score as MediaPipe reports it (`faceBlendshapes[0].categories[i]`). */
export type BlendshapeScore = { categoryName: string; score: number }

export type Direction = 'left' | 'right' | 'up' | 'down'

// ---- "Looking at the camera" thresholds -------------------------------------------------------------------------
// Starting values only: THEY NEED TUNING ON A REAL WEBCAM. A camera above a large monitor makes "looking at the
// screen" read as a few degrees of downward pitch/gaze, so the vertical limits in particular may need widening.

/** Head turned left/right by less than this many degrees. */
export const MAX_YAW_DEG = 15
/** Head tilted up/down by less than this many degrees. */
export const MAX_PITCH_DEG = 12
/** Horizontal eye direction (-1..1) within this of centre. */
export const MAX_GAZE_X = 0.35
/** Vertical eye direction (-1..1) within this of centre. */
export const MAX_GAZE_Y = 0.35

// ---- Summary constants ------------------------------------------------------------------------------------------

/** A look away counts as an event once it lasts longer than this. */
export const GAZE_AWAY_EVENT_SECONDS = 1.0
/** Smile score above this counts as smiling. */
export const SMILE_THRESHOLD = 0.3
/** A blink starts when eyeOpen falls below CLOSED and ends when it rises above OPEN (hysteresis against jitter). */
export const BLINK_CLOSED_BELOW = 0.45
export const BLINK_OPEN_ABOVE = 0.6
/** Eyes closed for longer than this is not a blink (looking down also lowers the lids). */
export const BLINK_MAX_SECONDS = 0.5
/** A gap between samples longer than this (tab hidden, camera stall) is not counted as observed time. */
export const MAX_SAMPLE_GAP_SECONDS = 0.5
/** Mean std-dev of the expression signals that maps to expressiveness 1.0. A guess: needs tuning. */
export const EXPRESSIVENESS_FULL_SCALE = 0.15
/** No coaching notes for answers shorter than this: too little to go on. */
export const MIN_SECONDS_FOR_NOTES = 3

// Flip these if a real webcam shows a direction reversed (see header).
const YAW_SIGN = 1
const PITCH_SIGN = 1
const GAZE_X_SIGN = 1

const RAD_TO_DEG = 180 / Math.PI

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

export function blendshapeMap(categories: readonly BlendshapeScore[]): Record<string, number> {
  const map: Record<string, number> = {}
  for (const c of categories) map[c.categoryName] = c.score
  return map
}

/**
 * Eye direction from the eight eyeLook* blendshapes, both eyes averaged.
 * "Left"/"Right" in the names are the person's own eyes, so the left eye looking *out* and the right eye looking
 * *in* both mean "towards the candidate's left".
 */
export function gazeFromBlendshapes(b: Record<string, number>): { gazeX: number; gazeY: number } {
  const g = (name: string) => b[name] ?? 0
  const leftEyeX = g('eyeLookOutLeft') - g('eyeLookInLeft')
  const rightEyeX = g('eyeLookInRight') - g('eyeLookOutRight')
  const up = (g('eyeLookUpLeft') + g('eyeLookUpRight')) / 2
  const down = (g('eyeLookDownLeft') + g('eyeLookDownRight')) / 2
  return {
    gazeX: clamp((GAZE_X_SIGN * (leftEyeX + rightEyeX)) / 2, -1, 1),
    gazeY: clamp(up - down, -1, 1),
  }
}

/**
 * Yaw and pitch from MediaPipe's facial transformation matrix (4x4, column-major, 16 numbers).
 * The face's forward axis is the third column; the camera space has x to the image right, y up and z towards the
 * camera, and the raw (unmirrored) image has the candidate's left on its right. Scale is divided out.
 */
export function headPoseFromMatrix(m: ArrayLike<number>): { yawDeg: number; pitchDeg: number } {
  if (m.length < 16) return { yawDeg: 0, pitchDeg: 0 }
  const fx = m[8]
  const fy = m[9]
  const fz = m[10]
  const len = Math.hypot(fx, fy, fz)
  if (!(len > 0)) return { yawDeg: 0, pitchDeg: 0 }
  return {
    yawDeg: YAW_SIGN * Math.atan2(fx, fz) * RAD_TO_DEG,
    pitchDeg: PITCH_SIGN * Math.asin(clamp(fy / len, -1, 1)) * RAD_TO_DEG,
  }
}

export function isLookingAtCamera(yawDeg: number, pitchDeg: number, gazeX: number, gazeY: number): boolean {
  return (
    Math.abs(yawDeg) < MAX_YAW_DEG &&
    Math.abs(pitchDeg) < MAX_PITCH_DEG &&
    Math.abs(gazeX) < MAX_GAZE_X &&
    Math.abs(gazeY) < MAX_GAZE_Y
  )
}

/** The sample for a frame with no face in it. */
export function absentSample(t: number): FaceSample {
  return {
    t,
    facePresent: false,
    yawDeg: 0,
    pitchDeg: 0,
    gazeX: 0,
    gazeY: 0,
    lookingAtCamera: false,
    smile: 0,
    browRaise: 0,
    browFurrow: 0,
    eyeOpen: 0,
    mouthOpen: 0,
  }
}

/** The sample for a frame with a face: blendshape scores plus the transformation matrix (may be missing). */
export function sampleFromFace(
  t: number,
  categories: readonly BlendshapeScore[],
  matrix: ArrayLike<number> | undefined,
): FaceSample {
  const b = blendshapeMap(categories)
  const g = (name: string) => b[name] ?? 0
  const { gazeX, gazeY } = gazeFromBlendshapes(b)
  const { yawDeg, pitchDeg } = matrix ? headPoseFromMatrix(matrix) : { yawDeg: 0, pitchDeg: 0 }
  return {
    t,
    facePresent: true,
    yawDeg,
    pitchDeg,
    gazeX,
    gazeY,
    lookingAtCamera: isLookingAtCamera(yawDeg, pitchDeg, gazeX, gazeY),
    smile: clamp((g('mouthSmileLeft') + g('mouthSmileRight')) / 2, 0, 1),
    browRaise: clamp((g('browInnerUp') + g('browOuterUpLeft') + g('browOuterUpRight')) / 3, 0, 1),
    browFurrow: clamp((g('browDownLeft') + g('browDownRight')) / 2, 0, 1),
    eyeOpen: clamp(1 - (g('eyeBlinkLeft') + g('eyeBlinkRight')) / 2, 0, 1),
    mouthOpen: clamp(g('jawOpen'), 0, 1),
  }
}

/**
 * Which way a not-at-camera sample points. Head and eyes are each scaled by their own threshold and added, so a
 * head turned slightly left with the eyes far left reads as "left"; the larger axis wins.
 */
export function awayDirection(s: FaceSample): Direction {
  const x = s.yawDeg / MAX_YAW_DEG + s.gazeX / MAX_GAZE_X
  const y = s.pitchDeg / MAX_PITCH_DEG + s.gazeY / MAX_GAZE_Y
  if (Math.abs(x) >= Math.abs(y)) return x >= 0 ? 'left' : 'right'
  return y >= 0 ? 'up' : 'down'
}

/**
 * Seconds each sample stands for: the time to the next sample, capped so a stall is not counted as observation.
 * The last sample gets the median interval.
 */
export function sampleWeights(samples: readonly FaceSample[]): number[] {
  const n = samples.length
  if (n === 0) return []
  const gaps: number[] = []
  for (let i = 0; i + 1 < n; i++) gaps.push(clamp(samples[i + 1].t - samples[i].t, 0, MAX_SAMPLE_GAP_SECONDS))
  const sorted = gaps.toSorted((a, b) => a - b)
  const median = sorted.length ? sorted[sorted.length >> 1] : 1 / 12
  gaps.push(median)
  return gaps
}

/**
 * Blinks in a series of samples: eyeOpen dips below BLINK_CLOSED_BELOW and comes back above BLINK_OPEN_ABOVE within
 * BLINK_MAX_SECONDS. At 10-15 analysed frames a second a fast blink can fall between two frames, so this
 * undercounts; treat the rate as a rough figure.
 */
export function countBlinks(samples: readonly FaceSample[]): number {
  let blinks = 0
  let closedSince: number | null = null
  for (const s of samples) {
    if (!s.facePresent) {
      closedSince = null
      continue
    }
    if (closedSince === null) {
      if (s.eyeOpen < BLINK_CLOSED_BELOW) closedSince = s.t
    } else if (s.eyeOpen > BLINK_OPEN_ABOVE) {
      if (s.t - closedSince <= BLINK_MAX_SECONDS) blinks++
      closedSince = null
    }
  }
  return blinks
}

function weightedStd(values: readonly number[], weights: readonly number[]): number {
  let total = 0
  let mean = 0
  for (let i = 0; i < values.length; i++) {
    total += weights[i]
    mean += values[i] * weights[i]
  }
  if (!(total > 0)) return 0
  mean /= total
  let variance = 0
  for (let i = 0; i < values.length; i++) variance += weights[i] * (values[i] - mean) ** 2
  return Math.sqrt(variance / total)
}

type AwayRun = { seconds: number; byDirection: Record<Direction, number> }

function mainDirection(run: AwayRun): Direction {
  let best: Direction = 'left'
  for (const d of ['right', 'up', 'down'] as const) if (run.byDirection[d] > run.byDirection[best]) best = d
  return best
}

function round(x: number, digits: number): number {
  const k = 10 ** digits
  return Math.round(x * k) / k
}

/** Summarise the samples of one answer. Percentages are 0..100 and weighted by time, not by frame count. */
export function summarise(samples: FaceSample[]): FaceSummary {
  const w = sampleWeights(samples)
  const directions = { left: 0, right: 0, up: 0, down: 0 }
  let seconds = 0
  let present = 0
  let contact = 0
  let smiling = 0
  let events = 0
  let longest: AwayRun | null = null
  let run: AwayRun | null = null

  const closeRun = () => {
    if (!run) return
    if (run.seconds > GAZE_AWAY_EVENT_SECONDS) events++
    if (!longest || run.seconds > longest.seconds) longest = run
    run = null
  }

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    seconds += w[i]
    if (!s.facePresent) {
      closeRun() // out of frame is reported as face-present time, not as a look away
      continue
    }
    present += w[i]
    if (s.smile > SMILE_THRESHOLD) smiling += w[i]
    if (s.lookingAtCamera) {
      contact += w[i]
      closeRun()
      continue
    }
    const d = awayDirection(s)
    directions[d] += w[i]
    run ??= { seconds: 0, byDirection: { left: 0, right: 0, up: 0, down: 0 } }
    run.seconds += w[i]
    run.byDirection[d] += w[i]
  }
  closeRun()

  const seen = samples.filter((s) => s.facePresent)
  const seenW = w.filter((_, i) => samples[i].facePresent)
  const std = (pick: (s: FaceSample) => number) => weightedStd(seen.map(pick), seenW)
  const headMovement = Math.hypot(
    std((s) => s.yawDeg),
    std((s) => s.pitchDeg),
  )
  const expressionStd =
    (std((s) => s.browRaise) + std((s) => s.browFurrow) + std((s) => s.smile) + std((s) => s.mouthOpen)) / 4
  const longestRun = longest as AwayRun | null // assigned inside closeRun, which control-flow analysis cannot see

  const summary: FaceSummary = {
    seconds: round(seconds, 1),
    framesAnalysed: samples.length,
    facePresentPct: seconds > 0 ? round((100 * present) / seconds, 1) : 0,
    eyeContactPct: present > 0 ? round((100 * contact) / present, 1) : 0,
    gazeAwayEvents: events,
    longestGazeAwaySeconds: round(longestRun?.seconds ?? 0, 1),
    gazeAwayDirections: {
      left: round(directions.left, 1),
      right: round(directions.right, 1),
      up: round(directions.up, 1),
      down: round(directions.down, 1),
    },
    headMovement: round(headMovement, 1),
    smilePct: present > 0 ? round((100 * smiling) / present, 1) : 0,
    blinkRatePerMin: present > 0 ? round((60 * countBlinks(samples)) / present, 1) : 0,
    expressiveness: round(clamp(expressionStd / EXPRESSIVENESS_FULL_SCALE, 0, 1), 2),
    notes: [],
  }
  summary.notes = coachingNotes(summary, longestRun ? mainDirection(longestRun) : null)
  return summary
}

/**
 * Up to three observations, most useful first. They say what the camera saw and never guess why (notes placed
 * below the camera look exactly like "looking down"), and never comment on how anyone looks.
 */
export function coachingNotes(s: FaceSummary, longestAwayDirection: Direction | null): string[] {
  if (s.seconds < MIN_SECONDS_FOR_NOTES || s.framesAnalysed === 0) return []
  const notes: string[] = []

  if (s.facePresentPct < 80) {
    notes.push(
      `The camera could see your face for about ${Math.round(s.facePresentPct)}% of this answer, so these numbers are rough. A quick check of the camera angle will help.`,
    )
  }

  if (s.longestGazeAwaySeconds >= 2 && longestAwayDirection) {
    const where =
      longestAwayDirection === 'up' || longestAwayDirection === 'down'
        ? longestAwayDirection
        : `to your ${longestAwayDirection}`
    notes.push(`You looked ${where} for about ${Math.round(s.longestGazeAwaySeconds)} seconds at one point while answering.`)
  }

  if (s.facePresentPct >= 50) {
    const pct = Math.round(s.eyeContactPct)
    if (pct >= 70) {
      notes.push(`Your eyes were on the camera for about ${pct}% of the answer. That is steady eye contact: keep it.`)
    } else if (pct < 45) {
      notes.push(
        `Your eyes were on the camera for about ${pct}% of the answer. Coming back to the lens as you finish each point is an easy way to raise that.`,
      )
    }
  }

  if (s.headMovement > 12) {
    notes.push('Your head moved around quite a bit. Settling between points can make what you say land more firmly.')
  } else if (s.headMovement < 1.5 && s.seconds >= 20) {
    notes.push('Your head stayed very still throughout. The odd nod as you make a point is fine and reads as natural.')
  }

  if (s.smilePct >= 15) {
    notes.push(`You smiled for about ${Math.round(s.smilePct)}% of the answer, which comes across as warm.`)
  }

  return notes.slice(0, 3)
}
