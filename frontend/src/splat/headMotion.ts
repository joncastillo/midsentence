// Natural head movement for the talking splat (user, 2026-12-13: "can we do natural head movements?", "yes improve it").
// wav2arkit gives the face only, so the head is moved here from how the voice goes, the way people move while they talk:
//
//  - a small nod on each stressed syllable (the jaw opening fast after being nearly closed), at most one every 0.55 s;
//  - a new resting turn and tilt for each phrase (a pause of about 0.22 s in the voice starts the next one);
//  - before speaking after a silence, a short glance up and to one side, as if thinking;
//  - a settling nod at the end of a line;
//  - while not speaking (the candidate answering), a listener's slow nods every few seconds and a held head tilt;
//  - under all of it, a slow drift, so it is never perfectly still.
//
// A kick is a push in radians a second: the spring turns it into about a fifth of that in radians at its peak.
// Every move goes through a spring (slightly underdamped, so it overshoots a touch like a real head) and is held to a few
// degrees: the head turns as one piece about the face, and big turns show the cut edge at the neck. Angles in radians;
// pitch positive looks down (three.js X rotation), yaw positive turns to her left, roll positive tilts.

export type HeadPose = {
  yaw: number
  pitch: number
  roll: number
  /** A glance: eyes up (0..1) and to one side (-1..1, the sign picks the side). */
  eyesUp: number
  eyesSide: number
}

const LIMIT = { yaw: 0.21, pitch: 0.14, roll: 0.1 } // about 12, 8 and 6 degrees (user, 2026-12-13: at 3 the head looked static)
const K = 26 // spring stiffness
const DAMP = 2 * Math.sqrt(K) * 0.82
type Axis = 'yaw' | 'pitch' | 'roll'
const AXES: Axis[] = ['yaw', 'pitch', 'roll']

export class HeadMotion {
  private pos = { yaw: 0, pitch: 0, roll: 0 }
  private vel = { yaw: 0, pitch: 0, roll: 0 }
  private target = { yaw: 0, pitch: 0, roll: 0 }
  private fast = 0
  private slow = 0
  private quiet = 0
  private sinceNod = 9
  private wasTalking = false
  private silentFor = 9
  private glance = 0
  private glanceSide = 1
  private nextListen = 3
  private nextTilt = 5
  private t = 0

  private rand: () => number
  constructor(rand: () => number = Math.random) {
    this.rand = rand
  }

  private between(a: number, b: number): number {
    return a + (b - a) * this.rand()
  }

  private kick(axis: Axis, amount: number): void {
    this.vel[axis] += amount
  }

  private newPhrase(scale: number): void {
    this.target.yaw = this.between(-0.15, 0.15) * scale
    this.target.roll = this.between(-0.07, 0.07) * scale
    this.target.pitch = this.between(-0.04, 0.05) * scale
  }

  /**
   * One frame. `talking`: a line is playing; `energy`: how open the jaw is now against its trained opening (0 to 1),
   * which follows the loudness of the voice closely enough for the timing of nods and pauses.
   */
  update(dt: number, talking: boolean, energy: number): HeadPose {
    dt = Math.min(Math.max(dt, 0), 0.1)
    this.t += dt
    this.fast += (energy - this.fast) * Math.min(1, dt * 18)
    this.slow += (energy - this.slow) * Math.min(1, dt * 1.6)
    this.sinceNod += dt

    if (talking && !this.wasTalking) {
      // Starting to speak: a fresh pose, and after a real silence a quick thinking glance first.
      this.newPhrase(1)
      if (this.silentFor > 1.5) {
        this.glance = 0.5
        this.glanceSide = this.rand() < 0.5 ? -1 : 1
        this.kick('yaw', 0.25 * this.glanceSide)
      }
      this.quiet = 0
    }
    if (!talking && this.wasTalking) {
      // The end of a line: a settling nod, then an attentive listening pose.
      this.kick('pitch', 0.5)
      this.target.yaw = this.between(-0.06, 0.06)
      this.target.pitch = 0.03
      this.target.roll = this.between(-0.08, 0.08)
      this.nextListen = this.t + this.between(2.5, 5)
    }
    this.silentFor = talking ? 0 : this.silentFor + dt

    if (talking) {
      // A stressed syllable: the jaw opens quickly well past its recent level.
      if (this.fast > 0.14 && this.fast > this.slow * 1.55 && this.sinceNod > 0.55) {
        this.kick('pitch', 0.25 + 0.3 * Math.min(1, this.fast)) // about 3 to 6 degrees at its peak
        this.kick('yaw', this.between(-0.14, 0.14))
        this.sinceNod = 0
      }
      // A pause in the voice: the next phrase gets its own turn and tilt.
      if (this.fast < 0.05) {
        this.quiet += dt
        if (this.quiet >= 0.22 && this.quiet - dt < 0.22) this.newPhrase(0.8)
      } else this.quiet = 0
    } else {
      // Listening: a slow nod now and then, and the tilt changes every so often.
      if (this.t >= this.nextListen) {
        this.kick('pitch', this.between(0.3, 0.5))
        this.nextListen = this.t + this.between(3.5, 8)
      }
      if (this.t >= this.nextTilt) {
        this.target.roll = this.between(-0.09, 0.09)
        this.target.yaw = this.between(-0.07, 0.07)
        this.nextTilt = this.t + this.between(5, 11)
      }
    }
    this.wasTalking = talking

    for (const a of AXES) {
      const acc = K * (this.target[a] - this.pos[a]) - DAMP * this.vel[a]
      this.vel[a] += acc * dt
      this.pos[a] += this.vel[a] * dt
    }
    this.glance = Math.max(0, this.glance - dt)

    // The slow drift on top (incommensurate rates, so it never repeats visibly).
    const t = this.t
    const drift = {
      yaw: 0.025 * Math.sin(t * 0.31) + 0.012 * Math.sin(t * 0.83 + 1.3),
      pitch: 0.016 * Math.sin(t * 0.47 + 0.7) + 0.008 * Math.sin(t * 1.13),
      roll: 0.012 * Math.sin(t * 0.37 + 2.1),
    }
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v))
    const g = this.glance > 0 ? Math.sin((Math.min(this.glance, 0.5) / 0.5) * Math.PI) : 0
    return {
      yaw: clamp(this.pos.yaw + drift.yaw, LIMIT.yaw),
      pitch: clamp(this.pos.pitch + drift.pitch, LIMIT.pitch),
      roll: clamp(this.pos.roll + drift.roll, LIMIT.roll),
      eyesUp: 0.45 * g,
      eyesSide: 0.4 * g * this.glanceSide,
    }
  }
}
