// The companion (backend/midsentence/companion.py), reached through this Worker and the private tunnel. It is one program
// in one of two places, never both at once (the tunnel has one far end):
//   - the owner's PC: her face and voice, and replies written by the owner's Claude Code. Administrator only.
//   - a machine rented from the site (remote/companion.sh): her face and voice only. It holds no model key: her lines are
//     written here, by the site's own models. Any member may use it. It registers with that rental's key
//     (/api/machine/companion, see rent.ts) and counts only while that rental exists.
//
// The companion starts the tunnel itself and tells us a random token made for that run (PUT /api/companion every minute,
// authorised by RUNTIME_KEY). Only the administrator may use it: her replies are written by the owner's own Claude Code
// account and her face is drawn by the owner's graphics card. The tunnel has one far end at a time, so the companion is
// refused while a machine is rented, and it lets go of the tunnel when it hears that.
import type { Env } from './index'
import { isOperator, loadRuntime, touch } from './live'
import { heldPairing, holdsRental } from './pair'

const PC = 'http://127.0.0.1:8001' // as seen from the PC, at the far end of the tunnel
const KEY = 'companion'
const FRESH_S = 150
// voice, voice/list, voice/use: the administrator choosing her voice from a phone (her faces stay on the PC's own page).
const PATHS = new Set(['duplex', 'health', 'warm', 'reply', 'ask', 'face/start', 'face/stop', 'voice', 'voice/list', 'voice/use', 'describe', 'speak'])
const DESCRIBED = /^describe\/[0-9a-f]{16}$/ // GET: how a project description from its code is getting on
const READS = new Set(['duplex', 'health', 'voice', 'voice/list'])
const RENTED_PATHS = new Set(['duplex', 'health', 'face/start', 'face/stop']) // a rented machine writes no replies
const MAX_BODY = 200_000

type Registration = { token: string; model: string; at: number; rented?: boolean }

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function registered(env: Env): Promise<Registration | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(KEY).first<{ value: string }>()
  if (!row) return null
  const r = JSON.parse(row.value) as Registration
  if (now() - r.at >= FRESH_S) return null
  const rental = await loadRuntime(env)
  // One place at a time: a rented machine's companion counts only while that machine exists, the PC's only while none does.
  return !!r.rented === !!(rental && rental.instance_id > 0) ? r : null
}

/** Who is asking: the signed-in device (pair.ts), whether it is the administrator's, or the operator's own test. */
export type Who = { holder: string; isAdmin: boolean; operator?: boolean }
type Target = { rented: boolean; model: string; fetch: (path: string, init?: RequestInit) => Promise<Response> }

/**
 * The companion this device may use, first match:
 *  1. the rented machine, for the device that holds its pairing code and nobody else;
 *  2. a member's own companion, for the device that entered its code (reached at its own tunnel);
 *  3. the owner's PC, for the administrator, while no machine is rented.
 */
async function target(env: Env, who: Who): Promise<Target | null> {
  const auth = (token: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } })
  const reg = await registered(env)
  if (reg?.rented && (who.operator || (await holdsRental(env, who.holder)))) return { rented: true, model: '', fetch: (path, init) => env.GPU.fetch(PC + path, auth(reg.token, init)) }
  // A member's own paired companion has its own tunnel: a rental elsewhere does not take it away (it used to return null here).
  const mine = await heldPairing(env, who.holder)
  if (mine) return { rented: false, model: mine.model, fetch: (path, init) => fetch(mine.url + path, auth(mine.token, init)) }
  if (reg && !reg.rented && (who.isAdmin || who.operator)) return { rented: false, model: reg.model, fetch: (path, init) => env.GPU.fetch(PC + path, auth(reg.token, init)) }
  return null
}

/** The rented machine's companion says it is there (rent.ts has checked that the caller is the current rental). */
export async function machineCompanion(request: Request, env: Env, maxDuplex: string): Promise<Response> {
  const b = (await request.json().catch(() => null)) as { token?: unknown } | null
  if (!b || typeof b.token !== 'string' || b.token.length < 24 || b.token.length > 200) return json({ detail: 'a token of at least 24 characters is required' }, 422)
  const value: Registration = { token: b.token, model: '', at: now(), rented: true }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(KEY, JSON.stringify(value)).run()
  return json({ ok: true, max_duplex: maxDuplex })
}

/** The companion says it is there (PUT, repeated as a heartbeat) or has stopped (DELETE). Operator only. */
export async function companionRegister(request: Request, env: Env): Promise<Response> {
  if (!isOperator(request, env)) return json({ detail: 'Not allowed' }, 403)
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ? AND value NOT LIKE ?').bind(KEY, '%"rented":true%').run() // never the rental's
    return json({ ok: true })
  }
  if (request.method !== 'PUT') return json({ detail: 'Method not allowed' }, 405)
  const rental = await loadRuntime(env)
  if (rental && rental.instance_id > 0) {
    // Only the PC's own registration goes: the rented machine registers under the same key, and deleting it here (the
    // PC companion asks every minute) left the rental reachable for a few seconds a minute.
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ? AND value NOT LIKE ?').bind(KEY, '%"rented":true%').run()
    return json({ detail: 'A rented machine is using the tunnel.' }, 409)
  }
  const b = (await request.json().catch(() => null)) as { token?: unknown; model?: unknown } | null
  if (!b || typeof b.token !== 'string' || b.token.length < 24 || b.token.length > 200) return json({ detail: 'a token of at least 24 characters is required' }, 422)
  const value: Registration = { token: b.token, model: String(b.model ?? '').slice(0, 40), at: now() }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(KEY, JSON.stringify(value)).run()
  // The ceiling on the full-duplex voice model, so the companion never runs a larger one than the site allows.
  const saved = JSON.parse((await env.DB.prepare("SELECT value FROM midsentence_settings WHERE key = 'settings'").first<{ value: string }>())?.value ?? '{}') as { companion?: { max_duplex?: string } }
  return json({ ok: true, max_duplex: saved.companion?.max_duplex ?? 'small' })
}

/** health | warm | reply | face/start | face/stop, passed to the PC with its token. The caller has checked who is asking. */
export async function companionRoute(sub: string, request: Request, env: Env, who: Who): Promise<Response> {
  if (!PATHS.has(sub) && !DESCRIBED.test(sub)) return json({ detail: 'Not found' }, 404)
  const isHealth = sub === 'health'
  const reads = READS.has(sub) || DESCRIBED.test(sub)
  if (request.method !== (reads ? 'GET' : 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const reg = await target(env, who)
  if (!reg) return isHealth ? json({ ok: false }) : json({ detail: 'No companion is connected to this device. Start one, or enter its pairing code.' }, 503)
  if (reg.rented && !RENTED_PATHS.has(sub)) return json({ detail: "The rented machine only gives the interviewer a voice and a face: the lines are written by the site's models." }, 409)
  if (reg.rented && sub === 'face/start') await touch(env) // loading her face is use: the idle rule counts from here
  const body = reads ? undefined : await request.text()
  if (body && body.length > MAX_BODY) return json({ detail: 'Too large' }, 413)
  try {
    const r = await reg.fetch(`/${sub}${sub === 'voice/list' ? new URL(request.url).search.slice(0, 400) : ''}`, {
      method: request.method,
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(isHealth ? 6000 : 95000),
    })
    if (isHealth && !r.ok) return json({ ok: false })
    // /speak answers with a WAV file; everything else is JSON.
    const type = sub === 'speak' && r.ok ? 'audio/wav' : 'application/json'
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } })
  } catch {
    return isHealth ? json({ ok: false }) : json({ detail: reg.rented ? 'The rented machine did not answer.' : 'The PC did not answer.' }, 502)
  }
}

/** Her voice and frames from the PC, and "say this" / "stop" to it, joined to the page's socket untouched. */
export async function companionFace(request: Request, env: Env, who: Who): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await target(env, who)
  if (!reg) return json({ detail: 'No companion is connected to this device.' }, 503)
  if (reg.rented) await touch(env)
  return reg.fetch('/face', { headers: { Upgrade: 'websocket' } })
}

/** A full-duplex conversation with the voice model on this device's companion (duplex_live.py), joined untouched. */
export async function companionDuplex(request: Request, env: Env, who: Who): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await target(env, who)
  if (!reg) return json({ detail: 'No companion is connected to this device.' }, 503)
  if (reg.rented) await touch(env)
  return reg.fetch('/duplex/talk', { headers: { Upgrade: 'websocket' } })
}

/**
 * The coach, written by the model on the owner's PC (Claude Code through the companion's /ask), in the shape coach.ts asks
 * its model in. Null when no such companion is registered (none, or a rented machine, which writes nothing). The caller
 * falls back to the free Llama when this one fails, and uses it for the administrator only: it is the owner's own account.
 */
/**
 * Asked now, not assumed: which model on this device's companion would write, or null when it cannot (none tied to the
 * device, a rented machine, one started without replies, or one that does not answer within five seconds).
 */
export async function companionWriter(env: Env, who: Who, model = ''): Promise<string | null> {
  if (model === 'off') return null // the device pressed Disconnect
  const reg = await target(env, who).catch(() => null)
  if (!reg || reg.rented || !reg.model) return null
  try {
    const r = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) })
    if (!r.ok) return null
    const h = (await r.json()) as { model?: string | null; models?: string[]; replies?: string }
    if (h.replies !== 'claude' || !h.model) return null
    return (h.models ?? []).includes(model) ? model : h.model
  } catch {
    return null
  }
}

/** The companion's /health for this device, or null (none, or no answer within five seconds). For the page's (i). */
export async function companionHealth(env: Env, who: Who): Promise<{ model?: string | null; replies?: string; duplex?: { running?: boolean; chosen?: string | null }; voice?: { name?: string; cloned?: boolean }; face?: object | null } | null> {
  const reg = await target(env, who).catch(() => null)
  if (!reg) return null
  try {
    const r = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) })
    return r.ok ? ((await r.json()) as never) : null
  } catch {
    return null
  }
}

/** `model`: the Claude Code model the page asked for (sonnet, opus, fable, haiku, codex); the companion's usual one when empty or unknown. */
export async function companionCoach(env: Env, who: Who, model = '', waitMs = 0): Promise<{ run: (model: string, inputs: Record<string, unknown>) => Promise<unknown> } | null> {
  if (model === 'off') return null // the device pressed Disconnect
  const reg = await target(env, who)
  if (!reg || reg.rented || !reg.model) return null
  return {
    run: async (_model, inputs) => {
      const messages = (inputs.messages ?? []) as { role: string; content: string }[]
      const schema = (inputs.response_format as { json_schema?: unknown } | undefined)?.json_schema
      const instructions = `${messages.find((m) => m.role === 'system')?.content ?? ''}\n\nAnswer with one JSON object and nothing else (no code fence, no commentary). It must match this JSON schema:\n${JSON.stringify(schema)}`
      const r = await reg.fetch('/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instructions, prompt: messages.find((m) => m.role === 'user')?.content ?? '', ...(/^(sonnet|opus|fable|haiku|codex)$/.test(model) ? { model } : {}) }),
        signal: AbortSignal.timeout(waitMs || (model === 'opus' || model === 'fable' ? 90000 : 40000)),
      })
      if (!r.ok) throw new Error(`the companion answered ${r.status}`)
      return { response: ((await r.json()) as { reply?: string }).reply ?? '', usage: { neurons: 0 } }
    },
  }
}

/**
 * Whisper on the companion (the owner's PC for the administrator; a rented machine for any member), so an answer is heard
 * without spending the site's daily allowance. Null when there is no such companion or it fails: the site's own model
 * then hears it. The audio is passed on and never stored or logged.
 */
export async function companionHear(env: Env, audio: Uint8Array, who: Who): Promise<{ text: string; words: { text: string; start: number; end: number }[] } | null> {
  try {
    const reg = await target(env, who)
    if (!reg) return null
    const r = await reg.fetch('/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: audio,
      signal: AbortSignal.timeout(60000), // a --text companion hears on the processor: slower than the card
    })
    if (!r.ok) {
      console.log('companion hearing refused:', r.status, (await r.text().catch(() => '')).slice(0, 160))
      return null
    }
    const d = (await r.json()) as { text?: unknown; words?: { text?: unknown; start?: unknown; end?: unknown }[] }
    if (typeof d.text !== 'string' || !Array.isArray(d.words) || d.words.length > 3000) return null
    const words = d.words.map((w) => ({ text: String(w.text ?? '').slice(0, 60), start: Number(w.start), end: Number(w.end) }))
    return words.every((w) => w.start >= 0 && w.start <= w.end && w.end <= 3600) ? { text: d.text.slice(0, 20000), words } : null
  } catch (e) {
    console.log('companion hearing failed:', e instanceof Error ? `${e.name} ${e.message.slice(0, 160)}` : 'error')
    return null
  }
}
/** Whether an answer from this person would be heard by the companion as things stand (for the page's (i)). */
export async function companionWouldHear(env: Env, who: Who): Promise<boolean> {
  return !!(await target(env, who).catch(() => null))
}
