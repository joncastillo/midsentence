// The companion on the owner's PC (backend/midsentence/companion.py), reached from a page that is open somewhere else:
// a phone asks this Worker, and the Worker asks the PC through the same private tunnel a rented machine would use.
//
// The companion starts the tunnel itself and tells us a random token made for that run (PUT /api/companion every minute,
// authorised by RUNTIME_KEY). Only the administrator may use it: her replies are written by the owner's own Claude Code
// account and her face is drawn by the owner's graphics card. The tunnel has one far end at a time, so the companion is
// refused while a machine is rented, and it lets go of the tunnel when it hears that.
import type { Env } from './index'
import { isOperator, loadRuntime } from './live'

const PC = 'http://127.0.0.1:8001' // as seen from the PC, at the far end of the tunnel
const KEY = 'companion'
const FRESH_S = 150
const PATHS = new Set(['health', 'warm', 'reply', 'ask', 'face/start', 'face/stop'])
const MAX_BODY = 200_000

type Registration = { token: string; model: string; at: number }

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function registered(env: Env): Promise<Registration | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(KEY).first<{ value: string }>()
  if (!row) return null
  const r = JSON.parse(row.value) as Registration
  return now() - r.at < FRESH_S ? r : null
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
  return json({ ok: true })
}

/** health | warm | reply | face/start | face/stop, passed to the PC with its token. The caller has checked who is asking. */
export async function companionRoute(sub: string, request: Request, env: Env): Promise<Response> {
  if (!PATHS.has(sub)) return json({ detail: 'Not found' }, 404)
  const isHealth = sub === 'health'
  if (request.method !== (isHealth ? 'GET' : 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const reg = await registered(env)
  if (!reg) return isHealth ? json({ ok: false }) : json({ detail: 'The companion on the PC is not running.' }, 503)
  const body = isHealth ? undefined : await request.text()
  if (body && body.length > MAX_BODY) return json({ detail: 'Too large' }, 413)
  try {
    const r = await env.GPU.fetch(`${PC}/${sub}`, {
      method: request.method,
      headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(isHealth ? 6000 : 95000),
    })
    if (isHealth && !r.ok) return json({ ok: false })
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  } catch {
    return isHealth ? json({ ok: false }) : json({ detail: 'The PC did not answer.' }, 502)
  }
}

/** Her voice and frames from the PC, and "say this" / "stop" to it, joined to the page's socket untouched. */
export async function companionFace(request: Request, env: Env): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await registered(env)
  if (!reg) return json({ detail: 'The companion on the PC is not running.' }, 503)
  return env.GPU.fetch(`${PC}/face`, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${reg.token}` } })
}
