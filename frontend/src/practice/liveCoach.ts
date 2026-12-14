// The live coach: while an answer is being given, the habits heard and seen so far are tallied, and when one of them
// has piled up she stops the answer, says kindly what to change, and asks the question again.
// The words come from short stretches of the recording transcribed as you speak; the eyes from the camera, on the device.
import type { TimedWord } from "./practiceApi";

export type Tally = {
  fillers: number;
  heard: Record<string, number>;
  // Every filler heard in this answer, never cleared by a stop: the evaluation shows it when the transcript of the whole
  // answer has fewer (user, 2026-12-13: "Filler words: None heard but i was flagged a couple of times").
  heardAll: Record<string, number>;
  fast: number;
  away: number;
  touch: number;
  slouch: number;
  fidget: number;
  // Likeable and convincing (user, 2026-12-12): hedges, harsh words about other people, "we" with no "I", proof, a smile.
  hedges: number;
  hedged: Record<string, number>;
  harsh: number;
  harshHeard: string;
  we: number;
  me: number;
  words: number;
  proof: number;
  smileWindows: number;
  smiled: boolean;
  /** The question asks about something the candidate did: only then do "we" with no "I" and a missing number or result matter (user, 2026-12-14: the coach said senseless things). */
  about: boolean;
};
export const newTally = (about = false): Tally => ({
  fillers: 0,
  heard: {},
  heardAll: {},
  fast: 0,
  away: 0,
  touch: 0,
  slouch: 0,
  fidget: 0,
  hedges: 0,
  hedged: {},
  harsh: 0,
  harshHeard: "",
  we: 0,
  me: 0,
  words: 0,
  proof: 0,
  smileWindows: 0,
  smiled: false,
  about,
});

export const WINDOW_S = 8; // how often a stretch is listened back to
// The camera is judged more often than the words (user, 2026-12-12: eyes, fidgeting and posture should be corrected at
// once, not after 16 s): two 3 s stretches of a habit, about 6 s, are enough for her to step in.
export const CAMERA_WINDOW_S = 3;
export const MAX_INTERRUPTIONS = 2; // per question: after that she lets you finish, and the scores say the rest
// Fillers (user, 2026-12-13: "must allow a few fillers. like 2-3. reasonable thresholds"): three are always let go; past
// that it stops only when they are dense, about one in 25 words, counted over at least 75 words (about 30 s). So 4 early
// fillers stop it, but a 2-minute answer may carry 8 or so.
const FREE_FILLERS = 3;
const FILLERS_PER_100_WORDS = 4;
const fillersPileUp = (t: { fillers: number; words: number }) =>
  t.fillers > FREE_FILLERS && (t.fillers * 100) / Math.max(t.words, 75) >= FILLERS_PER_100_WORDS;
const FAST_WPM = 195;
const FAST_WINDOWS_TO_STOP = 2;
const AWAY_SHARE = 0.45; // looking at the camera for less than this share of a stretch counts as looking away
const AWAY_WINDOWS_TO_STOP = 3; // about 9 s of camera with the eyes away (was 2: a glance to think counted)

// Likeable and convincing. Thresholds are guesses, like the rest: tried on made-up words only.
const HEDGES_TO_STOP = 4; // "I think" is common in a good answer (was 3)
const HARSH_TO_STOP = 2;
const WORDS_FOR_OWNERSHIP = 60; // about 25 s of a story before "we" with no "I" counts
const WORDS_FOR_PROOF = 110; // about 45 s with no number or result
export const NO_SMILE_WINDOWS = 10; // about 30 s of camera (3 s stretches) with no smile at all
// Two-word hedges are matched on the word and the one before it; single words on their own.
const HEDGE_PAIRS: Record<string, string> = {
  "i think": "I think",
  "i guess": "I guess",
  "i suppose": "I suppose",
  "kind of": "kind of",
  "sort of": "sort of",
  "not sure": "not sure",
  "i feel": "I feel",
  "a bit": "a bit",
};
const HEDGE_WORDS = new Set([
  "maybe",
  "probably",
  "hopefully",
  "perhaps",
  "somewhat",
  "sorry",
]);
const HARSH = new Set([
  "hated",
  "hate",
  "terrible",
  "awful",
  "horrible",
  "stupid",
  "useless",
  "incompetent",
  "lazy",
  "idiot",
  "idiots",
  "toxic",
  "clueless",
  "pathetic",
  "worst",
  "blame",
  "blamed",
  "fault",
]);
const WE = new Set(["we", "we're", "we've", "our", "us"]);
const ME = new Set(["i", "i'm", "i've", "i'd", "my", "me", "myself"]);
const NUMBER_WORDS = new Set([
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "twenty",
  "fifty",
  "hundred",
  "thousand",
  "million",
  "billion",
  "percent",
  "double",
  "doubled",
  "half",
  "halved",
  "triple",
  "tripled",
  "dozen",
]);
const RESULT_WORDS = new Set([
  "increased",
  "reduced",
  "saved",
  "cut",
  "grew",
  "improved",
  "raised",
  "lowered",
  "won",
  "shipped",
  "launched",
  "delivered",
  "result",
  "resulted",
  "outcome",
]);

const SOUND = /^(u+h*m*|e+r+m*|a+h+|e+h+|h+m+|m+h*m+)$/;
// The same words the evaluation counts (delivery.py / delivery.ts), under the same names, so the live count and the
// scored count can be put side by side (user, 2026-12-13: "actually is a filler word that should be detected").
const FILLER_PAIRS = new Set(["you know", "i mean", "sort of", "kind of", "so yeah", "or something"]);
const CRUTCHES = new Set(["basically", "literally", "actually", "honestly", "obviously"]);
const NOT_FILLER_BEFORE_LIKE = new Set(["i", "would", "looks", "feels", "seems", "felt", "looked", "you", "we", "they"]);
const norm = (w: string) => w.toLowerCase().replace(/[^a-z']/g, "");

/** Adds one transcribed stretch: filler sounds and phrases, whether it was rushed, hedges, harsh words, "we" and "I", proof. */
export function addWords(t: Tally, words: TimedWord[]): void {
  const said = words.map((w) => norm(w.text)).filter(Boolean);
  const raw = words.map((w) => w.text);
  said.forEach((w, i) => {
    const pair = HEDGE_PAIRS[`${said[i - 1]} ${w}`];
    const hedge = pair ?? (HEDGE_WORDS.has(w) ? w : null);
    if (hedge)
      ((t.hedges += 1), (t.hedged[hedge] = (t.hedged[hedge] ?? 0) + 1));
    if (HARSH.has(w)) ((t.harsh += 1), (t.harshHeard ||= w));
    if (WE.has(w)) t.we += 1;
    if (ME.has(w)) t.me += 1;
    if (NUMBER_WORDS.has(w) || RESULT_WORDS.has(w) || /\d/.test(raw[i] ?? ""))
      t.proof += 1;
  });
  t.words += said.filter((w) => !SOUND.test(w)).length;
  const note = (what: string) => (
    (t.fillers += 1),
    (t.heard[what] = (t.heard[what] ?? 0) + 1),
    (t.heardAll[what] = (t.heardAll[what] ?? 0) + 1)
  );
  // `said` drops nothing but empty words, so its positions match `words` and `raw` once those are filtered the same way.
  const timed = words.filter((w) => norm(w.text));
  const spoken = timed.map((w) => w.text.trim());
  let skip = -1;
  said.forEach((w, i) => {
    if (i <= skip) return;
    if (SOUND.test(w))
      note(
        w.startsWith("u") || w.startsWith("e")
          ? "um"
          : w.startsWith("a")
            ? "ah"
            : "hmm",
      );
    else if (i + 1 < said.length && FILLER_PAIRS.has(`${w} ${said[i + 1]}`)) {
      note(`${w} ${said[i + 1]}`);
      skip = i + 1;
    } else if (CRUTCHES.has(w)) note(w);
    else if (w === "like") {
      // A filler "like" is set off by commas or pauses; "I like", "looks like" usually is not (as delivery.ts).
      const setOff = spoken[i].endsWith(",") || (i > 0 && spoken[i - 1].endsWith(","));
      const paused =
        (i > 0 && timed[i].start - timed[i - 1].end > 0.25) ||
        (i + 1 < timed.length && timed[i + 1].start - timed[i].end > 0.25);
      if (setOff || (paused && !NOT_FILLER_BEFORE_LIKE.has(said[i - 1] ?? ""))) note("like");
    }
  });
  const real = said.filter((w) => !SOUND.test(w)).length;
  const seconds = words.length
    ? words[words.length - 1].end - words[0].start
    : 0;
  if (real >= 14 && seconds > 3 && (real / seconds) * 60 > FAST_WPM)
    t.fast += 1;
}

/** Adds one stretch of camera samples: the share of it spent looking at the camera. */
export function addLook(t: Tally, share: number): void {
  if (share < AWAY_SHARE) t.away += 1;
}

/** Adds one stretch of camera samples: the share of it spent smiling. */
export function addSmile(t: Tally, share: number): void {
  t.smileWindows += 1;
  if (share > 0.08) t.smiled = true;
}

/** Adds one stretch of posture and hands: the share of it with a hand at the face, and the share spent sunk. */
export function addBody(
  t: Tally,
  touchShare: number,
  slouchShare: number,
  fidgetShare = 0,
): void {
  if (touchShare > 0.3) t.touch += 1;
  if (slouchShare > 0.6) t.slouch += 1;
  if (fidgetShare > 0.35) t.fidget += 1; // hands moving fast for over a third of the stretch
}

/**
 * The second time a habit comes up in a question (user, 2026-12-13): a short cue said over the answer, which goes on,
 * instead of the full explanation and starting again.
 */
export const NUDGE: Record<Kind, string> = {
  eyes: "Eyes on the camera.",
  hands: "Hands down.",
  fidget: "Still hands.",
  posture: "Sit tall.",
  fillers: "Pause, no fillers.",
  pace: "Slow down.",
  hedging: "Say it plainly.",
  harsh: "Keep it neutral.",
  ownership: "Say I, not we.",
  proof: "Give a number.",
  warmth: "Smile.",
};

/** After a cue, that habit counts from nothing again, so it is not repeated every few seconds. */
export function clearKind(t: Tally, kind: Kind): void {
  if (kind === "eyes") t.away = 0;
  else if (kind === "hands") t.touch = 0;
  else if (kind === "fidget") t.fidget = 0;
  else if (kind === "posture") t.slouch = 0;
  else if (kind === "fillers") ((t.fillers = 0), (t.heard = {}));
  else if (kind === "pace") t.fast = 0;
  else if (kind === "hedging") ((t.hedges = 0), (t.hedged = {}));
  else if (kind === "harsh") ((t.harsh = 0), (t.harshHeard = ""));
  else if (kind === "ownership") t.we = 0;
  else if (kind === "proof") t.words = 0;
  else if (kind === "warmth") t.smileWindows = 0;
}

/** The habits the live coach watches for. */
export type Kind =
  | "harsh"
  | "hedging"
  | "ownership"
  | "proof"
  | "fillers"
  | "pace"
  | "eyes"
  | "warmth"
  | "hands"
  | "fidget"
  | "posture";

/**
 * One of several ways to say a stop, never the one said last for that habit (user, 2026-12-13: the eye stop was always the
 * same sentence). Fixed lines, said at once: a model would make the stop come seconds later.
 */
const lastSaid: Partial<Record<Kind, number>> = {};
function pick(kind: Kind, lines: string[]): string {
  let i = Math.floor(Math.random() * lines.length);
  if (lines.length > 1 && i === lastSaid[kind]) i = (i + 1) % lines.length;
  lastSaid[kind] = i;
  return lines[i];
}

/**
 * What she says when a habit has piled up, or null while all is well: one short line, what to do instead (user,
 * 2026-12-14: "can the coach just say its comments concisely?"). One thing at a time. Likeable and convincing come first (user, 2026-12-12): how the answer lands matters more
 * than a filler.
 */
export function verdict(
  t: Tally,
): { kind: Kind; say: string; shown: string } | null {
  if (t.harsh >= HARSH_TO_STOP)
    return {
      kind: "harsh",
      say: pick("harsh", [
        `"${t.harshHeard}" sounds harsh. Describe the problem plainly, then what you did.`,
        `Skip "${t.harshHeard}". Keep it factual and move to your part.`,
      ]),
      shown: `Harsh words ("${t.harshHeard}"): state the problem plainly, then what you did.`,
    };
  if (t.hedges >= HEDGES_TO_STOP) {
    const top = Object.entries(t.hedged)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([w]) => `"${w}"`)
      .join(" and ");
    return {
      kind: "hedging",
      say: pick("hedging", [
        `Drop ${top}. Say it as a fact.`,
        `Less ${top}. You did this work: own it.`,
      ]),
      shown: `Hedging (${top}): say it plainly.`,
    };
  }
  if (t.about && t.words >= WORDS_FOR_OWNERSHIP && t.we >= 4 && t.me === 0)
    return {
      kind: "ownership",
      say: pick("ownership", [
        "Too much we. Say what you did, with I.",
        "Which part was yours? Say it with I.",
      ]),
      shown: '"We" but never "I": say what you did yourself.',
    };
  if (t.about && t.words >= WORDS_FOR_PROOF && t.proof === 0)
    return {
      kind: "proof",
      say: pick("proof", [
        "Give one number or a concrete result.",
        "Put a figure on it: how much, how many, how long?",
      ]),
      shown: "No proof yet: give a number or a concrete result.",
    };
  if (fillersPileUp(t)) {
    const top = Object.entries(t.heard)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([w]) => `"${w}"`)
      .join(" and ");
    return {
      kind: "fillers",
      say: pick("fillers", [
        `Fewer ${top}. Pause silently instead.`,
        `${top} again. Take a breath instead.`,
      ]),
      shown: `Fillers (${top}): pause silently instead.`,
    };
  }
  if (t.fast >= FAST_WINDOWS_TO_STOP)
    return {
      kind: "pace",
      say: pick("pace", [
        "Slow down a little.",
        "A bit slower. Let each point land.",
      ]),
      shown: "Going fast: slow down and let each sentence land.",
    };
  if (t.away >= AWAY_WINDOWS_TO_STOP)
    return {
      kind: "eyes",
      say: pick("eyes", [
        "Eyes on the camera.",
        "Look at the camera when you speak.",
      ]),
      shown: "Eyes drifting: look at the camera.",
    };
  if (t.smileWindows >= NO_SMILE_WINDOWS && !t.smiled)
    return {
      kind: "warmth",
      say: pick("warmth", [
        "Let a smile in.",
        "A little warmth: smile now and then.",
      ]),
      shown: "No smile yet: show a little warmth.",
    };
  if (t.touch >= 2)
    return {
      kind: "hands",
      say: pick("hands", [
        "Hands away from your face.",
        "Rest your hands on the desk.",
      ]),
      shown: "Hand at your face: rest your hands on the desk.",
    };
  if (t.fidget >= 2)
    return {
      kind: "fidget",
      say: pick("fidget", [
        "Keep your hands still.",
        "Settle your hands. One gesture for a key point.",
      ]),
      shown: "Fidgeting: keep your hands still, gesture only to make a point.",
    };
  if (t.slouch >= 2)
    return {
      kind: "posture",
      say: pick("posture", [
        "Sit up tall.",
        "Sit back up, shoulders loose.",
      ]),
      shown: "Sinking in your seat: sit tall again.",
    };
  return null;
}
