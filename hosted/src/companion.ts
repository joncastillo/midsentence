// The companion (backend/midsentence/companion.py), reached through this Worker. Three kinds, all at once (user, 2026-12-12):
//   - the owner's PC, through the private tunnel: her face and voice, and replies written by the owner's Claude Code.
//     Administrator only. It tells us a random token made for that run (PUT /api/companion every minute, RUNTIME_KEY).
//   - a member's own companion, through its throwaway tunnel and pairing code (pair.ts).
//   - machines rented from the site (rentals.ts): her face and voice only, each through a throwaway tunnel of its own. They
//     hold no model key: her lines are written here, by the site's own models. One device at a time uses each.
import type { Env } from './index'
import { isOperator } from './live'
import { heldPairing } from './pair'
import { companionThere, listRentals, rentalHeldBy, touchRental, type Rental } from './rentals'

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
const touch = (env: Env, reg: Target) => (reg.rentalId ? touchRental(env, reg.rentalId) : Promise.resolve(null))

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function registered(env: Env): Promise<Registration | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(KEY).first<{ value: string }>()
  if (!row) return null
  const r = JSON.parse(row.value) as Registration
  // The owner's PC only (a rented machine registered here before 2026-12-12; such a row is ignored).
  return now() - r.at < FRESH_S && !r.rented ? r : null
}

/** Who is asking: the signed-in device (pair.ts), whether it is the administrator's, or the operator's own test. */
export type Who = { holder: string; isAdmin: boolean; operator?: boolean }
type Target = { rented: boolean; rentalId?: number; model: string; fetch: (path: string, init?: RequestInit) => Promise<Response> }

const auth = (token: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } })
const atRental = (r: Rental): Target => ({ rented: true, rentalId: r.id, model: '', fetch: (path, init) => fetch(r.cf_url + path, auth(r.cf_token, init)) })

/**
 * The companion this device may use, first match:
 *  1. the rented machine this device is using (rentals.ts: rented here, or connected to and maybe taken over);
 *  2. a member's own companion, for the device that entered its code (reached at its own tunnel);
 *  3. the owner's PC, for the administrator. The operator's own tests use the newest rented machine, else the PC.
 */
async function target(env: Env, who: Who, job: Job = 'face'): Promise<Target | null> {
  if (job === 'write') return ownCompanion(env, who)
  if (job === 'hear') {
    // Hearing goes where the device chose (user, 2026-12-12): its own companion (the PC) unless it picked the rented one.
    const [own, face] = await Promise.all([ownCompanion(env, who), target(env, who, 'face')])
    return (await hearWhere(env, who.holder)) === 'rented' ? (face?.rented ? face : own ?? face) : own ?? face
  }
  const held = await rentalHeldBy(env, who.holder)
  if (held && companionThere(held)) return atRental(held)
  if (who.operator) {
    const newest = (await listRentals(env)).filter((r) => !r.own_key && companionThere(r)).at(-1) // never a member's private machine
    if (newest) return atRental(newest)
  }
  return ownCompanion(env, who)
}

/**
 * Jobs are split between machines (user, 2026-12-12): the face, its voice and the live voice stay together on the rented
 * machine when the device holds one (the live voice feeds the face there); the lines are always written by the device's
 * own companion (Claude Code never goes to a rented machine); hearing goes where the device chose.
 */
type Job = 'face' | 'write' | 'hear'

/** The device's own companion: one it paired with, else the owner's PC for the administrator. Never a rented machine. */
async function ownCompanion(env: Env, who: Who): Promise<Target | null> {
  const mine = await heldPairing(env, who.holder)
  if (mine) return { rented: false, model: mine.model, fetch: (path, init) => fetch(mine.url + path, auth(mine.token, init)) }
  const reg = await registered(env)
  if (reg && (who.isAdmin || who.operator)) return { rented: false, model: reg.model, fetch: (path, init) => env.GPU.fetch(PC + path, auth(reg.token, init)) }
  return null
}

const hearKey = (holder: string) => `hear:${holder}`
/** Where this device wants its answers heard: 'pc' (its own companion, the default) or 'rented'. */
async function hearWhere(env: Env, holder: string): Promise<'pc' | 'rented'> {
  if (!holder) return 'pc'
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(hearKey(holder)).first<{ value: string }>()
  return row?.value === 'rented' ? 'rented' : 'pc'
}

/** The companion says it is there (PUT, repeated as a heartbeat) or has stopped (DELETE). Operator only. */
export async function companionRegister(request: Request, env: Env): Promise<Response> {
  if (!isOperator(request, env)) return json({ detail: 'Not allowed' }, 403)
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(KEY).run()
    return json({ ok: true })
  }
  if (request.method !== 'PUT') return json({ detail: 'Method not allowed' }, 405)
  // Rented machines no longer use this tunnel (each has its own), so the PC is never refused for one.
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
  if (sub === 'hear') {
    // GET: where this device's answers are heard; POST {hear: 'pc' | 'rented'}: change it.
    if (request.method === 'POST') {
      const b = (await request.json().catch(() => null)) as { hear?: unknown } | null
      if (b?.hear !== 'pc' && b?.hear !== 'rented') return json({ detail: "hear must be 'pc' or 'rented'" }, 422)
      await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(hearKey(who.holder), b.hear).run()
    } else if (request.method !== 'GET') return json({ detail: 'Method not allowed' }, 405)
    const [there, own, face] = await Promise.all([target(env, who, 'hear'), ownCompanion(env, who), target(env, who, 'face')])
    // own: the device's own companion (the PC) is online; rented: it uses a rented machine. The switch needs both.
    const paired = !!(await heldPairing(env, who.holder))
    return json({ hear: await hearWhere(env, who.holder), at: there ? (there.rented ? 'rented' : 'pc') : null, own: !!own, own_kind: own ? (paired ? 'paired' : 'pc') : null, rented: !!face?.rented })
  }
  if (!PATHS.has(sub) && !DESCRIBED.test(sub)) return json({ detail: 'Not found' }, 404)
  const isHealth = sub === 'health'
  const reads = READS.has(sub) || DESCRIBED.test(sub)
  if (request.method !== (reads ? 'GET' : 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const writing = sub === 'reply' || sub === 'ask' || sub === 'describe' || DESCRIBED.test(sub)
  const reg = await target(env, who, writing ? 'write' : 'face')
  if (!reg) return isHealth ? json({ ok: false }) : json({ detail: 'No companion is connected to this device. Start one, or enter its pairing code.' }, 503)
  if (reg.rented && !RENTED_PATHS.has(sub)) return json({ detail: "The rented machine only gives the interviewer a voice and a face: the lines are written by the site's models." }, 409)
  if (reg.rented && sub === 'face/start') await touch(env, reg) // loading her face is use: the idle rule counts from here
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
  if (reg.rented) await touch(env, reg)
  return reg.fetch('/face', { headers: { Upgrade: 'websocket' } })
}

/** A full-duplex conversation with the voice model on this device's companion (duplex_live.py), joined untouched. */
export async function companionDuplex(request: Request, env: Env, who: Who): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await target(env, who)
  if (!reg) return json({ detail: 'No companion is connected to this device.' }, 503)
  if (reg.rented) await touch(env, reg)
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
  const reg = await target(env, who, 'write').catch(() => null)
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
export async function companionHealth(env: Env, who: Who, job: Job = 'face'): Promise<{ model?: string | null; replies?: string; where?: string; duplex?: { running?: boolean; chosen?: string | null; stage?: string | null }; voice?: { name?: string; cloned?: boolean }; face?: object | null } | null> {
  const reg = await target(env, who, job).catch(() => null)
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
  const reg = await target(env, who, 'write')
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
    const reg = await target(env, who, 'hear')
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
export async function companionWouldHear(env: Env, who: Who): Promise<'pc' | 'rented' | null> {
  const reg = await target(env, who, 'hear').catch(() => null)
  return reg ? (reg.rented ? 'rented' : 'pc') : null
}
