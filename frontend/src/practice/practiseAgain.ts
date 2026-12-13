// "Practise this question" in Progress (user, 2026-12-13: "a button to try that specific question that automatically
// runs it"): the question is handed to the question tab it belongs to, which opens it and starts it at once.

export type Wanted = { section: string; group: string; question: string }

/** The fixed course's sections (Generic Questions); every other section is a written one (Bespoke Questions). */
export const GENERIC_SECTIONS = new Set(['elevator_pitch', 'behavioral'])

const EVENT = 'ms:practise'
let wanted: Wanted | null = null

/** Asks the right question tab to open and start this question; App switches to that tab. */
export function practiseAgain(w: Wanted): void {
  wanted = w
  window.dispatchEvent(new CustomEvent(EVENT, { detail: w }))
}

/** The question waiting for this tab, once: null when none, or when it belongs to the other tab. */
export function takeWanted(generic: boolean): Wanted | null {
  if (!wanted || GENERIC_SECTIONS.has(wanted.section) !== generic) return null
  const w = wanted
  wanted = null
  return w
}

export function onPractise(handle: (w: Wanted) => void): () => void {
  const on = (e: Event) => handle((e as CustomEvent<Wanted>).detail)
  window.addEventListener(EVENT, on)
  return () => window.removeEventListener(EVENT, on)
}
