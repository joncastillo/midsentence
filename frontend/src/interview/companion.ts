// The companion on the owner's PC (backend/midsentence/companion.py): Claude Code for her replies, and her animated face
// with her own voice. A page open on that PC talks to it directly; a page anywhere else asks through the site.
import type { FaceFeed, Hello } from './NeuralInterviewer'

export const HERE = (import.meta.env.VITE_BRIDGE as string | undefined) ?? 'http://127.0.0.1:8766' // the companion (or the plain bridge) on this computer
export const AWAY = '/api/companion' // the same companion, asked through the site: a page open on a phone
/** Where the companion was last found. */
export const bridge = { base: HERE }
export const faceSocket = () => (bridge.base === AWAY ? `${location.origin.replace(/^http/, 'ws')}/ws/companion/face` : `${bridge.base.replace('http', 'ws')}/face`)
export type BridgeHealth = { ok?: boolean; model?: string; face?: object }

/** This computer first; failing that, the owner's PC through the site. Throws when neither answers. */
export async function bridgeHealth(waitMs: number): Promise<BridgeHealth> {
  try {
    const d = (await (await fetch(`${HERE}/health`, { signal: AbortSignal.timeout(waitMs) })).json()) as BridgeHealth
    if (d.ok) {
      bridge.base = HERE
      return d
    }
  } catch {
    /* not on this computer */
  }
  const d = (await (await fetch(`${AWAY}/health`, { signal: AbortSignal.timeout(8000) })).json()) as BridgeHealth
  if (!d.ok) throw new Error('no companion')
  bridge.base = AWAY
  return d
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

/** Loads her face on the PC's graphics card (about twenty seconds the first time) and opens the connection to it. */
export async function openCompanionFace(wanted: () => boolean = () => true): Promise<CompanionFace | null> {
  type State = { connected: boolean; error: string | null }
  let face = await post<State>('/face/start')
  const began = Date.now()
  while (!face.connected) {
    if (!wanted()) return null
    if (face.error || Date.now() - began > 180000) throw new Error(face.error ?? 'Her face took too long to start.')
    await new Promise((r) => setTimeout(r, 1500))
    face = ((await (await fetch(`${bridge.base}/health`)).json()) as { face: State }).face
  }
  const feed: FaceFeed = { hello: null, onSlice: null, onFlush: null }
  const ws = new WebSocket(faceSocket())
  ws.binaryType = 'arraybuffer'
  let said = false // she has been given all of her line; the next silent slice means she has finished saying it
  let done: (() => void) | null = null
  await new Promise<void>((resolve, reject) => {
    ws.onerror = () => reject(new Error('The connection to her face failed.'))
    ws.onclose = () => {
      done?.()
      reject(new Error('The connection to her face closed.'))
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
      ws.onclose = null
      ws.close()
      if (unload) void fetch(`${bridge.base}/face/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {})
    },
  }
}

// Practice keeps her face loaded between questions: leaving one question and opening the next must not cost twenty seconds.
let kept: { face: CompanionFace; timer: ReturnType<typeof setTimeout> | null } | null = null
export const keptFace = () => {
  if (kept?.timer) clearTimeout(kept.timer)
  if (kept) kept.timer = null
  return kept?.face ?? null
}
export const keepFace = (face: CompanionFace) => {
  kept = { face, timer: null }
}
/** Nobody is looking at her now: unload after a minute unless she is wanted again. `now` unloads (or just lets go) at once. */
export function releaseFace(now = false, unload = true) {
  if (!kept) return
  if (kept.timer) clearTimeout(kept.timer)
  const mine = kept
  const end = () => {
    mine.face.close(unload)
    if (kept === mine) kept = null
  }
  if (now) end()
  else mine.timer = setTimeout(end, 60000)
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => releaseFace(true))
