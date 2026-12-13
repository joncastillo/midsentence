import { useSyncExternalStore } from 'react'
import { browserVoiceWanted, setBrowserVoice } from './practice/kokoroVoice'

/**
 * Which voice speaks the interviewer's lines, in order (user, 2026-12-13, after the writers): the live (full-duplex) voice,
 * the companion's voice (the face's, or the voice a text companion makes, cloned from the chosen Fish voice), Kokoro made
 * in this browser, then the device's own speech. The first that can speak at that moment does. Kept on this device: two of
 * the four exist only here.
 */
export type VoiceKind = 'duplex' | 'companion' | 'browser' | 'system'
export type VoiceOrder = { order: VoiceKind[]; off: VoiceKind[] }

export const VOICE_LABEL: Record<VoiceKind, string> = {
  duplex: 'Live voice (full duplex)',
  companion: 'Companion voice',
  browser: 'Kokoro in this browser',
  system: 'Device voice',
}
export const VOICE_BLURB: Record<VoiceKind, string> = {
  duplex: 'A speech model on a companion that hears while it talks, so the candidate can cut in. Practice and the Live interview only',
  companion: "Made on the companion: with the face connected, the face's own voice (its Fish voice, else Kokoro); without one, Kokoro cloned from the chosen Fish voice",
  browser: 'Kokoro (Emma) made on this device. A 90 to 330 MB download, once; too slow on most phones',
  system: "The device's built-in speech. Always there, the plainest of the four",
}

const KEY = 'ms.voiceorder'
const ALL: VoiceKind[] = ['duplex', 'companion', 'browser', 'system']

function read(): VoiceOrder {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as VoiceOrder | null
    if (saved?.order) {
      const order = saved.order.filter((k) => ALL.includes(k))
      return { order: [...order, ...ALL.filter((k) => !order.includes(k))], off: (saved.off ?? []).filter((k) => ALL.includes(k)) }
    }
  } catch {
    /* unreadable: start afresh */
  }
  // The switches that came before the order.
  const off: VoiceKind[] = []
  if (localStorage.getItem('ms.livevoice') === 'off') off.push('duplex')
  if (!browserVoiceWanted()) off.push('browser')
  return { order: ALL, off }
}

let now = read()
const seen = new Set<() => void>()
export const voiceOrder = () => now

export function saveVoiceOrder(next: VoiceOrder): void {
  now = { order: next.order, off: next.off }
  localStorage.setItem(KEY, JSON.stringify(now))
  // Kept in step for the code that still reads them.
  localStorage.setItem('ms.livevoice', now.off.includes('duplex') ? 'off' : 'on')
  if (now.off.includes('browser') === browserVoiceWanted()) setBrowserVoice(!now.off.includes('browser'))
  seen.forEach((f) => f())
}

export const useVoiceOrder = () =>
  useSyncExternalStore(
    (f) => (seen.add(f), () => void seen.delete(f)),
    () => now,
  )

export const voiceOn = (k: VoiceKind, o: VoiceOrder = now) => !o.off.includes(k)

/** The voices to try, in order, leaving out those switched off and the live voice (a session of its own, not a line). */
export const lineVoices = (o: VoiceOrder = now) => o.order.filter((k) => k !== 'duplex' && voiceOn(k, o))

/**
 * Whether the live voice should be used now: switched on, running, and no voice ranked above it able to speak.
 * `ready` says which of the others could speak at this moment.
 */
export function duplexFirst(ready: Partial<Record<VoiceKind, boolean>>, o: VoiceOrder = now): boolean {
  if (!voiceOn('duplex', o) || !ready.duplex) return false
  for (const k of o.order) {
    if (k === 'duplex') return true
    if (voiceOn(k, o) && ready[k]) return false
  }
  return true
}
