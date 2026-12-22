// The companion on the owner's PC (backend/midsentence/companion.py): Claude Code for her replies, and her animated face
// with her own voice. A page open on that PC talks to it directly; a page anywhere else asks through the site.
import { useSyncExternalStore } from 'react'
import type { FaceFeed, Hello } from './NeuralInterviewer'

// Where this device looks for the companion: this computer unless another address was saved here (the header's companion
// box). A page served over https may only reach http addresses on this computer or, where the browser allows it, on the
// local network; and the companion itself listens on 127.0.0.1 only.
const ADDRESS_KEY = 'midsentence_companion_address'
export const DEFAULT_HERE = (import.meta.env.VITE_BRIDGE as string | undefined) ?? 'http://127.0.0.1:8766'
const okAddress = (a: string | null): a is string => !!a && /^https?:\/\/[A-Za-z0-9.-]+(:\d{2,5})?$/.test(a)
const savedAddress = typeof localStorage === 'undefined' ? null : localStorage.getItem(ADDRESS_KEY)
export const HERE = okAddress(savedAddress) ? savedAddress : DEFAULT_HERE // the companion (or the plain bridge)
/** Saves the address this device uses (empty: back to this computer). False when it is not an address. The page must reload. */
export function saveCompanionAddress(address: string): boolean {
  const a = address.trim().replace(/\/+$/, '')
  if (!a || a === DEFAULT_HERE) localStorage.removeItem(ADDRESS_KEY)
  else if (okAddress(a)) localStorage.setItem(ADDRESS_KEY, a)
  else return false
  return true
}
export const AWAY = '/api/companion' // the same companion, asked through the site: a page open on a phone
/** Where the companion was last found. */
export const bridge = { base: HERE }
export const faceSocket = () => (bridge.base === AWAY ? `${location.origin.replace(/^http/, 'ws')}/ws/companion/face` : `${bridge.base.replace('http', 'ws')}/face`)
export type Duplex = { chosen?: string; running?: boolean; stage?: string }
export type BridgeHealth = { ok?: boolean; model?: string | null; models?: string[]; face?: object; where?: 'pc' | 'vast'; replies?: 'claude' | 'site'; duplex?: Duplex; voice?: CompanionVoice; drawing_faces?: number }
/** The voice the companion speaks with when no face is loaded (`/speak`): a clone of the chosen Fish voice, or Emma. */
export type CompanionVoice = { name: string; cloned: boolean; clone?: string }

/**
 * Where the companion is, as the site rules it: a machine rented from the site when there is one (never the PC as well:
 * her voice and face come from one place at a time), else this computer, else the owner's PC through the site.
 * Throws when none answers.
 */
export async function bridgeHealth(waitMs: number): Promise<BridgeHealth> {
  const ask = async (base: string, wait: number) => {
    try {
      const d = (await (await fetch(`${base}/health`, { signal: AbortSignal.timeout(wait) })).json()) as BridgeHealth
      return d.ok ? d : null
    } catch {
      return null // not there
    }
  }
  const [here, away] = await Promise.all([ask(HERE, waitMs), ask(AWAY, 8000)])
  const use = (base: string, d: BridgeHealth) => ((bridge.base = base), d)
  if (away?.where === 'vast') return use(AWAY, away)
  if (here) return use(HERE, here)
  if (away) return use(AWAY, away)
  throw new Error('no companion')
}

const post = async <T,>(path: string): Promise<T> => {
  const r = await fetch(`${bridge.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'The companion answered with an error.')
  return r.json() as Promise<T>
}

export type CompanionFace = {
  feed: FaceFeed
  /** She says it with her own voice and face; resolves when she has finished or was cut off. */
  say(text: string): Promise<void>
  /** Cuts her off. */
  hush(): void
  /** Closes the connection; `unload` also gives the graphics memory back (about 8 GB). */
  close(unload?: boolean): void
}

/** Her face falls behind on the PC while the companion itself is drawing new faces in ComfyUI (user, 2026-12-13: the
 * other-program wording showed while only the drawing used the card). */
export const GPU_DRAWING = "GPU busy: new faces are being drawn on the PC's graphics card, so the interviewer's face and voice cannot keep up until the drawing finishes. It passes by itself; press Disconnect to carry on with this device's voice and the still picture meanwhile."
/** Her face falls behind on the PC: another program is using its graphics card. */
export const GPU_BUSY = "GPU busy: another program is using the PC's graphics card, so the interviewer's face and voice cannot keep up. Stop the other program (ComfyUI, a game, another model), or press Disconnect to carry on with this device's voice and the still picture."
/** The same on a rented machine (user, 2026-12-12: the PC's wording showed there): nothing of the person's to stop. */
export function gpuBusyRented(duplexLoading: boolean, duplexRunning = false): string {
  if (duplexLoading)
    return "GPU busy: the rented machine cannot keep up with the interviewer's face while its duplex voice model loads beside it. It should pass once that is ready; press Disconnect to carry on with this device's voice and the still picture meanwhile."
  // Seen 2026-12-12 on an RTX 5090 with the small model: even listening to silence it takes the card to 90-99 % every
  // few seconds, and the face's slices fall behind while a live conversation is open.
  if (duplexRunning)
    return "The interviewer's face is arriving late: on the rented machine the live voice model and the face share one graphics card, and the live voice is taking most of it. Turn off Live voice in Options for a smooth face, or press Disconnect to carry on with this device's voice and the still picture."
  return "The interviewer's face is arriving late from the rented machine (its graphics card or the connection is behind). Press Disconnect to carry on with this device's voice and the still picture."
}
/** When this device itself is the slow part (user, 2026-12-12: the camera's checks on an iPhone made the face late and the page
 * blamed the rented machine). */
export const DEVICE_BUSY = "This device is too busy to keep up with the interviewer's face: the camera's eye, posture and hand checks run on it. Turn the camera off in Options, or use a faster device."

// How late this page runs (user, 2026-12-12): a timer due every 250 ms that fires much later means the page itself is busy,
// so slices arriving late are this device's doing, not the machine's. The average lateness of the last 3 s.
let lateness: number[] = []
if (typeof window !== 'undefined') {
  let due = performance.now() + 250
  setInterval(() => {
    const t = performance.now()
    lateness = [...lateness.slice(-11), Math.max(0, t - due)]
    due = t + 250
  }, 250)
}
/** True when this page's own timers run more than 150 ms late on average. */
export function deviceBusy(): boolean {
  return lateness.length >= 8 && lateness.reduce((a, b) => a + b, 0) / lateness.length > 150
}

/** Loads her face on the companion's graphics card (about twenty seconds the first time) and opens the connection to it. */
export async function openCompanionFace(wanted: () => boolean = () => true, onLost: (why?: string) => void = () => {}, onPace: (slow: boolean) => void = () => {}): Promise<CompanionFace | null> {
  type State = { connected: boolean; error: string | null }
  let face = await post<State>('/face/start')
  const began = Date.now()
  while (!face.connected) {
    if (!wanted()) return null
    if (face.error || Date.now() - began > 75000) {
      // Usually the graphics card is full (another program holds it): stop trying, so it is not left half loaded.
      void fetch(`${bridge.base}/face/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {})
      throw new Error(face.error ?? "GPU busy: the face took too long to load. Another program is probably using the PC's graphics card (ComfyUI, a game, another model). Stop it and connect again.")
    }
    await new Promise((r) => setTimeout(r, 1500))
    face = ((await (await fetch(`${bridge.base}/health`)).json()) as { face: State }).face
  }
  const feed: FaceFeed = { hello: null, onSlice: null, onFlush: null }
  const ws = new WebSocket(faceSocket())
  ws.binaryType = 'arraybuffer'
  let said = false // she has been given all of her line; the next silent slice means she has finished saying it
  let done: (() => void) | null = null
  // She sends a slice of 0.96 s about every 0.96 s, speaking or not. When they come much slower, the graphics card is being
  // shared with something heavy and she cannot be heard properly: the page says so (GPU_BUSY) until the pace returns.
  let last = 0
  let gaps: number[] = []
  let slow = false
  const judge = (now: boolean) => now !== slow && onPace((slow = now))
  const pace = () => {
    const t = performance.now()
    if (last) gaps = [...gaps.slice(-3), t - last]
    last = t
    if (gaps.length >= 3) judge(gaps.reduce((a, b) => a + b, 0) / gaps.length > 1500)
  }
  const watch = setInterval(() => last && performance.now() - last > 4000 && judge(true), 1000)
  // Through the site this may be a rented machine, destroyed after a while without use: her face being connected is use.
  const inUse = bridge.base === AWAY ? setInterval(() => void fetch('/api/sophon/touch', { method: 'POST' }).catch(() => {}), 60_000) : undefined
  await new Promise<void>((resolve, reject) => {
    ws.onerror = () => reject(new Error('The connection to the face failed.'))
    ws.onclose = () => {
      clearInterval(watch)
      clearInterval(inUse)
      done?.()
      reject(new Error('The connection to the face closed.'))
    }
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const m = JSON.parse(e.data) as { type: string; epoch?: number }
        if (m.type === 'hello') {
          feed.hello = m as unknown as Hello
          resolve()
        } else if (m.type === 'flush') feed.onFlush?.(m.epoch ?? 0)
        else if (m.type === 'said') said = true
        return
      }
      const data = e.data as ArrayBuffer
      pace()
      feed.onSlice?.(data)
      if (said && done) {
        const n = new DataView(data).getUint32(0, true)
        if (!(JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n))) as { speech: boolean }).speech) {
          said = false
          done()
        }
      }
    }
  })
  ws.onclose = (e) => {
    clearInterval(watch)
    clearInterval(inUse)
    done?.()
    // 4409: a rented machine moved to someone else (they connected and chose to take it over).
    onLost(e.code === 4409 ? 'Someone else connected to this companion, so it was taken from this device. Connect again to take it back.' : undefined)
  }
  return {
    feed,
    say: (text) =>
      new Promise<void>((resolve) => {
        done?.()
        if (ws.readyState !== WebSocket.OPEN || !text.trim()) return resolve()
        const guard = setTimeout(() => done?.(), 5000 + text.length * 110) // never wait for ever
        done = () => {
          clearTimeout(guard)
          done = null
          resolve()
        }
        said = false
        ws.send(JSON.stringify({ type: 'say', text }))
      }),
    hush: () => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }))
      done?.()
    },
    close: (unload = true) => {
      done?.()
      clearInterval(watch)
      clearInterval(inUse)
      ws.onclose = null
      ws.close()
      if (unload) void fetch(`${bridge.base}/face/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {})
    },
  }
}

// One connection for the whole page, switched on from the header: Practice and the mock interview both use it, and her
// face stays loaded while you move between them. It ends when you disconnect, or when the page goes away.
export type Link = {
  found: boolean // a companion (or the plain bridge) answered
  model: string | null // the model it uses when the page names none
  models: string[] // what it offers: Claude Code's sonnet, opus, fable, haiku, and codex when that is signed in
  hasFace: boolean // it can animate her (the plain bridge cannot)
  where: 'pc' | 'vast' | null // the owner's PC, or a machine rented from the site (voice and face only: the site writes her lines)
  face: CompanionFace | null // loaded and connected
  waking: boolean
  slow: boolean // her face is connected but far behind: the graphics card is busy with something else
  slowHere: boolean // ...and this device's own page was running late when that was judged
  drawing: boolean // ...and the companion was drawing faces then (GPU_DRAWING)
  note: string | null // why the last try failed, in words for the person
  duplex: Duplex | null // the full-duplex voice model on the companion (a rented machine only): which, and whether it is running
  voice: CompanionVoice | null // its own voice without the face (older companions have none)
}
let link: Link = { found: false, model: null, models: [], hasFace: false, where: null, face: null, waking: false, slow: false, slowHere: false, drawing: false, note: null, duplex: null, voice: null }
const watchers = new Set<() => void>()
const set = (next: Partial<Link>) => {
  link = { ...link, ...next }
  watchers.forEach((w) => w())
}
export const companionLink = () => link
export const useCompanion = () =>
  useSyncExternalStore(
    (w) => {
      watchers.add(w)
      return () => watchers.delete(w)
    },
    companionLink,
  )

/** Looks for the companion. A short wait is the quiet look at page load; a long one leaves time to answer the browser's question. */
export async function findCompanion(waitMs: number): Promise<boolean> {
  // Disconnected on this device (user, 2026-12-11): it is not looked for until Connect is pressed.
  if (companionOff()) {
    set({ found: false, model: null, models: [], hasFace: false, note: null })
    return false
  }
  try {
    const d = await bridgeHealth(waitMs)
    // A companion that writes no replies (a rented machine, or one started with --replies none) offers no models.
    const speaksOnly = d.replies === 'site'
    set({ found: true, model: speaksOnly ? null : (d.model ?? 'sonnet'), models: speaksOnly ? [] : d.models?.length ? d.models : [d.model ?? 'sonnet'], hasFace: !!d.face, where: d.where ?? 'pc', note: null, duplex: d.duplex ?? null, voice: d.voice ?? null })
    return true
  } catch {
    if (waitMs <= 5000) return false
    let state = ''
    try {
      state = (await navigator.permissions.query({ name: 'local-network-access' as PermissionName })).state
    } catch {
      /* a browser without that permission */
    }
    set({
      found: false,
      note:
        state === 'denied'
          ? 'This browser is blocking the site from reaching this computer. Click the icon at the left of the address bar, open Site settings, set "Local network access" to Allow, then reload.'
          : 'No companion answered. Start it on the PC (make companion) and, if the browser asks, allow the site to reach this computer.',
    })
    return false
  }
}

/**
 * Asks Windows to start the companion through the midsentence:// link (scripts/register_companion_link.py registers it).
 * Where the link is not registered nothing happens. Never on a phone: there is no companion to start there.
 */
export function launchCompanion() {
  if (/iPhone|iPad|Android/i.test(navigator.userAgent)) return
  if (/Chrome\//.test(navigator.userAgent)) {
    location.href = 'midsentence://start' // Chromium stays on the page and shows its own "Open MidSentence?" question
    return
  }
  const frame = document.createElement('iframe') // other browsers would leave the page for an error
  frame.style.display = 'none'
  frame.src = 'midsentence://start'
  document.body.appendChild(frame)
  setTimeout(() => frame.remove(), 3000)
}

/** Set while this browser is connected to her (user, 2026-12-11): a reload connects again by itself; Disconnect clears it. */
const STAY = 'midsentence_companion_on'
export const companionWanted = () => localStorage.getItem(STAY) === '1'

let waking: Promise<CompanionFace | null> | null = null
let retries = 0
function reconnectSoon() {
  if (retries >= 5) return
  retries += 1
  setTimeout(() => {
    if (link.face || waking || companionOff() || !companionWanted()) return
    void findCompanion(4000)
      .then((found) => (found ? wakeFace() : Promise.reject(new Error('not there yet'))))
      .then(() => (retries = 0))
      .catch(() => reconnectSoon())
  }, 3000 * retries)
}
/** Loads her face (once: a second caller waits for the same one). Throws with a message when it cannot. */
export function wakeFace(): Promise<CompanionFace | null> {
  if (link.face) return Promise.resolve(link.face)
  if (waking) return waking
  set({ waking: true, note: null })
  waking = openCompanionFace(
    undefined,
    (why) => {
      if (why) localStorage.removeItem(STAY) // taken over: a reload must not take it back without asking
      set({ face: null, slow: false, ...(why ? { note: why } : {}) })
      // Lost without being taken over (the companion restarted, or the tunnel dropped): connect again by itself while this
      // device still wants her (user, 2026-12-12: no face and no voice after a restart until Connect was pressed).
      if (!why) reconnectSoon()
    },
    (slow) => {
      set({ slow, slowHere: slow && deviceBusy(), drawing: false })
      // Is it the companion's own drawing that holds the card? Asked once each time the face falls behind.
      if (slow) void bridgeHealth(3000).then((h) => link.slow && set({ drawing: (h.drawing_faces ?? 0) > 0 })).catch(() => {})
    },
  )
    .then((face) => {
      set({ face, waking: false })
      if (face) localStorage.setItem(STAY, '1')
      return face
    })
    .catch((e: Error) => {
      set({ waking: false, note: e.message })
      throw e
    })
    .finally(() => (waking = null))
  return waking
}
/**
 * An interview or a practice question starts (user, 2026-12-13: "when an interview starts it must evict unused models so
 * it works in full"): the companion's unused models leave the graphics card (an idle ComfyUI's, Ollama's, a running splat
 * training is paused), then the face loads when `face` is asked and this device has not switched the companion off.
 * Returns what was let go, in words, or null when nothing answered.
 */
export async function readyForInterview(face: boolean): Promise<{ freed: string[]; still: string[] } | null> {
  if (companionOff() || !link.found || link.where === 'vast') {
    if (face && link.found && link.hasFace && !link.face && !companionOff()) await wakeFace().catch(() => null)
    return null
  }
  const room = await post<{ freed: string[]; still: string[] }>('/prepare').catch(() => null)
  if (face && link.hasFace && !link.face) await wakeFace().catch(() => null)
  return room
}
/** Lets her go and gives the graphics memory back. */
const OFF = 'midsentence_companion_off'
/** This device was told not to use the companion: nothing is asked of it, and the site's own models write and score. */
export const companionOff = () => localStorage.getItem(OFF) === '1'
/** Disconnect: unloads her face if it is loaded and stops using the companion from this device until Connect. */
export function disconnectCompanion() {
  localStorage.setItem(OFF, '1')
  sleepFace()
  set({ found: false, model: null, models: [], hasFace: false, note: null })
}
/** Connect was pressed: the companion may be used again. */
export const reconnectCompanion = () => localStorage.removeItem(OFF)

export function sleepFace() {
  localStorage.removeItem(STAY)
  link.face?.close(true)
  set({ face: null, slow: false })
}
// Leaving the page (a reload, another address, a closed tab) only hangs up: she stays loaded on the companion, which
// unloads her itself after ten minutes with no page. Only Disconnect unloads her at once.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => link.face?.close(false))

const SOPHON: Record<string, string> = { small: 'Small duplex (Sophon 4B)', mid: 'Medium duplex (Sophon 29B, 4-bit)', large: 'Full duplex (Sophon 29B)' }
/** The full-duplex voice in a few words: which model and how far it has got. */
export function duplexText(d: { chosen?: string; running?: boolean; stage?: string } | null): string {
  if (!d || !d.chosen || d.chosen === 'none') return 'Off: not enough graphics memory here (needs a rented 24 GB card or larger)'
  const name = SOPHON[d.chosen] ?? d.chosen
  if (d.running) return `${name}, ready`
  return `${name}, ${d.stage && d.stage !== 'off' ? d.stage : 'starting'}`
}
