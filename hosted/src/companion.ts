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

const PC = 'http://127.0.0.1:8001' // as seen from the PC, at the far end of the tunnel
const KEY = 'companion'
const FRESH_S = 150
// voice, voice/list, voice/use: the administrator choosing her voice from a phone (her faces stay on the PC's own page).
const PATHS = new Set(['health', 'warm', 'reply', 'ask', 'face/start', 'face/stop', 'voice', 'voice/list', 'voice/use'])
const READS = new Set(['health', 'voice', 'voice/list'])
const RENTED_PATHS = new Set(['health', 'face/start', 'face/stop']) // a rented machine writes no replies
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

/** Whether the companion that would answer now is the rented machine's (any member may use that one). */
export const companionIsRented = async (env: Env) => !!(await registered(env))?.rented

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
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(KEY).run()
    return json({ ok: true })
  }
  if (request.method !== 'PUT') return json({ detail: 'Method not allowed' }, 405)
  const rental = await loadRuntime(env)
  if (rental && rental.instance_id > 0) {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(KEY).run()
    return json({ detail: 'A rented machine is using the tunnel.' }, 409)
  }
  const b = (await request.json().catch(() => null)) as { token?: unknown; model?: unknown } | null
  if (!b || typeof b.token !== 'string' || b.token.length < 24 || b.token.length > 200) return json({ detail: 'a token of at least 24 characters is required' }, 422)
  const value: Registration = { token: b.token, model: String(b.model ?? '').slice(0, 40), at: now() }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(KEY, JSON.stringify(value)).run()
  // The ceiling on the full-duplex voice model, so the companion never runs a larger one than the site allows.
  const saved = JSON.parse((await env.DB.prepare("SELECT value FROM midsentence_settings WHERE key = 'settings'").first<{ value: string }>())?.value ?? '{}') as { companion?: { max_duplex?: string } }
  return json({ ok: true, max_duplex: saved.companion?.max_duplex ?? 'large' })
}

/** health | warm | reply | face/start | face/stop, passed to the PC with its token. The caller has checked who is asking. */
export async function companionRoute(sub: string, request: Request, env: Env): Promise<Response> {
  if (!PATHS.has(sub)) return json({ detail: 'Not found' }, 404)
  const isHealth = sub === 'health'
  const reads = READS.has(sub)
  if (request.method !== (reads ? 'GET' : 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const reg = await registered(env)
  if (!reg) return isHealth ? json({ ok: false }) : json({ detail: 'The companion is not running.' }, 503)
  if (reg.rented && !RENTED_PATHS.has(sub)) return json({ detail: "The rented machine only gives her a voice and a face: her lines are written by the site's models." }, 409)
  if (reg.rented && sub === 'face/start') await touch(env) // loading her face is use: the idle rule counts from here
  const body = reads ? undefined : await request.text()
  if (body && body.length > MAX_BODY) return json({ detail: 'Too large' }, 413)
  try {
    const r = await env.GPU.fetch(`${PC}/${sub}${sub === 'voice/list' ? new URL(request.url).search.slice(0, 400) : ''}`, {
      method: request.method,
      headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(isHealth ? 6000 : 95000),
    })
    if (isHealth && !r.ok) return json({ ok: false })
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  } catch {
    return isHealth ? json({ ok: false }) : json({ detail: reg.rented ? 'The rented machine did not answer.' : 'The PC did not answer.' }, 502)
  }
}

/** Her voice and frames from the PC, and "say this" / "stop" to it, joined to the page's socket untouched. */
export async function companionFace(request: Request, env: Env): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await registered(env)
  if (!reg) return json({ detail: 'The companion is not running.' }, 503)
  if (reg.rented) await touch(env)
  return env.GPU.fetch(`${PC}/face`, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${reg.token}` } })
}

/**
 * The coach, written by the model on the owner's PC (Claude Code through the companion's /ask), in the shape coach.ts asks
 * its model in. Null when no such companion is registered (none, or a rented machine, which writes nothing). The caller
 * falls back to the free Llama when this one fails, and uses it for the administrator only: it is the owner's own account.
 */
export async function companionCoach(env: Env): Promise<{ run: (model: string, inputs: Record<string, unknown>) => Promise<unknown> } | null> {
  const reg = await registered(env)
  if (!reg || reg.rented || !reg.model) return null
  return {
    run: async (_model, inputs) => {
      const messages = (inputs.messages ?? []) as { role: string; content: string }[]
      const schema = (inputs.response_format as { json_schema?: unknown } | undefined)?.json_schema
      const instructions = `${messages.find((m) => m.role === 'system')?.content ?? ''}\n\nAnswer with one JSON object and nothing else (no code fence, no commentary). It must match this JSON schema:\n${JSON.stringify(schema)}`
      const r = await env.GPU.fetch(`${PC}/ask`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ instructions, prompt: messages.find((m) => m.role === 'user')?.content ?? '' }),
        signal: AbortSignal.timeout(40000),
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
export async function companionHear(env: Env, audio: Uint8Array, isAdmin: boolean): Promise<{ text: string; words: { text: string; start: number; end: number }[] } | null> {
  try {
    const reg = await registered(env)
    if (!reg || (!reg.rented && !isAdmin)) return null
    const r = await env.GPU.fetch(`${PC}/transcribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/octet-stream' },
      body: audio,
      signal: AbortSignal.timeout(25000),
    })
    if (!r.ok) return null
    const d = (await r.json()) as { text?: unknown; words?: { text?: unknown; start?: unknown; end?: unknown }[] }
    if (typeof d.text !== 'string' || !Array.isArray(d.words) || d.words.length > 3000) return null
    const words = d.words.map((w) => ({ text: String(w.text ?? '').slice(0, 60), start: Number(w.start), end: Number(w.end) }))
    return words.every((w) => w.start >= 0 && w.start <= w.end && w.end <= 3600) ? { text: d.text.slice(0, 20000), words } : null
  } catch {
    return null
  }
}
/** Whether an answer from this person would be heard by the companion as things stand (for the page's (i)). */
export async function companionWouldHear(env: Env, isAdmin: boolean): Promise<boolean> {
  const reg = await registered(env).catch(() => null)
  return !!reg && (!!reg.rented || isAdmin)
}
