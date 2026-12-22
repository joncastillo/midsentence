import { useEffect, useState } from 'react'
import { duplexText, type Duplex } from './interview/companion'

/**
 * Where the live (full-duplex) voice comes from (user, 2026-12-20: "allow inputting a fish audio key for duplex"): the
 * duplex model on a companion when one is running, else Fish Audio's Duplex service on the member's own key, kept sealed
 * on the site (`/api/livevoice`, hosted/src/fish.ts). Both speak the same protocol to the page.
 */
export const FISH_LIVE = 'Fish Audio (live-3)'
export const FISH_COST = 'Fish Audio bills the key 1.00 US dollar for each hour a live conversation is open, silence included; a conversation ends by itself at 30 minutes'

let stored: boolean | null = null
let voice = '' // the Fish voice id the member chose; '' is Fish Audio's own default
let loading: Promise<void> | null = null
const listeners = new Set<(on: boolean) => void>()
const voiceListeners = new Set<(v: string) => void>()
const set = (on: boolean) => {
  stored = on
  listeners.forEach((f) => f(on))
}
const setVoice = (v: string) => {
  voice = v
  voiceListeners.forEach((f) => f(v))
}

function refresh(): Promise<void> {
  loading ??= fetch('/api/livevoice', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<{ fish?: boolean; voice?: string }>) : null))
    .then((d) => {
      setVoice(d?.voice ?? '')
      set(!!d?.fish)
    })
    .catch(() => {})
    .finally(() => (loading = null))
  return loading
}

/** Whether a Fish Audio key is stored for this account (false until the site has answered, and in the PC app). */
export function useFishKey(): boolean {
  const [on, setOn] = useState(!!stored)
  useEffect(() => {
    listeners.add(setOn)
    if (stored === null) void refresh()
    return () => void listeners.delete(setOn)
  }, [])
  return on
}

/** Stores (or with '' forgets) the key; the site checks it with Fish Audio first. Returns an error to show, or null. */
export async function saveFishKey(key: string): Promise<string | null> {
  const r = await fetch('/api/livevoice/key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }).catch(() => null)
  if (!r?.ok) return ((await r?.json().catch(() => ({}))) as { detail?: string } | undefined)?.detail ?? 'The key was not saved.'
  set(!!key)
  return null
}

/** The Fish voice id the live voice speaks with ('' = Fish Audio's default). */
export function useFishVoice(): string {
  const [v, setV] = useState(voice)
  useEffect(() => {
    voiceListeners.add(setV)
    if (stored === null) void refresh()
    return () => void voiceListeners.delete(setV)
  }, [])
  return v
}

/** Stores the voice id ('' goes back to the default); the site checks it with Fish Audio. Returns an error to show, or null. */
export async function saveFishVoice(id: string): Promise<string | null> {
  const r = await fetch('/api/livevoice/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice: id }) }).catch(() => null)
  if (!r?.ok) return ((await r?.json().catch(() => ({}))) as { detail?: string } | undefined)?.detail ?? 'The voice was not saved.'
  setVoice(id)
  return null
}

export type LiveVia = { url: string; name: string; fish: boolean }

// Which of the two speaks when both could (user, 2026-12-22: "make both an option"): a companion's own model unless the
// member prefers Fish Audio on this device.
const FIRST = 'ms.livevia'
const firstListeners = new Set<(on: boolean) => void>()
export const fishFirst = (): boolean => {
  try {
    return localStorage.getItem(FIRST) === 'fish'
  } catch {
    return false
  }
}
export function setFishFirst(on: boolean): void {
  try {
    if (on) localStorage.setItem(FIRST, 'fish')
    else localStorage.removeItem(FIRST)
  } catch {
    // private mode: the choice lasts for the visit
  }
  firstListeners.forEach((f) => f(on))
}
/** Whether Fish Audio is preferred over a companion's model here; redraws when the choice changes. */
export function useFishFirst(): boolean {
  const [on, setOn] = useState(fishFirst)
  useEffect(() => {
    firstListeners.add(setOn)
    return () => void firstListeners.delete(setOn)
  }, [])
  return on
}

/**
 * The live voice to open now: a companion's running duplex model, or Fish Audio with a stored key; with both, the
 * companion's unless Fish Audio is preferred (`first`); with neither, null.
 */
export function liveVia(duplex: Duplex | null, fish: boolean, first: boolean = fishFirst()): LiveVia | null {
  if (duplex?.running && !(first && fish)) return { url: '/ws/companion/duplex', name: duplexText(duplex), fish: false }
  return fish ? { url: '/ws/live/fish', name: FISH_LIVE, fish: true } : null
}
