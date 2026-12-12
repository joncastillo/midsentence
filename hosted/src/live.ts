// The live conversation on the hosted address: a rented GPU runs the model, and this Worker relays the visitor's audio to it.
//
// The rented machine runs the model on 127.0.0.1 only. In front of it sits a small gate that demands a random per-rental
// token, published through a Cloudflare quick tunnel (a random https address; no credential of ours is on that machine).
// The PC that rented the machine tells this Worker the address and token (PUT /api/runtime, authorised by RUNTIME_KEY).
// The Worker enforces the cost rules by itself (scheduled()): destroy after IDLE_MINUTES without a conversation, and at
// the budget cap. It only ever destroys the one instance it was told about, after checking the instance's label.
import type { Env } from './index'

export const IDLE_MINUTES = 15 // user, 2026-12-12
const LABEL_PREFIX = 'midsentence' // the only instances this code may destroy
const GATE = 'http://127.0.0.1:8001' // as seen from the rented machine, at the far end of the tunnel
const VAST = 'https://console.vast.ai/api/v0'

export type Runtime = {
  url: string
  token: string
  model: string
  voice: string
  instance_id: number
  dph: number
  budget_usd: number
  started_at: number
  heartbeat_at: number
  last_used_at: number
  details: string // JSON: gpu, location, pricing, download and upload price per GB, stage, percent, measured Mb/s
  report_key: string | null // set when the site rented the machine itself: the machine's own key for reports and files
}

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

export const loadRuntime = (env: Env) => env.DB.prepare('SELECT * FROM midsentence_runtime WHERE id = 1').first<Runtime>()
export const clearRuntime = (env: Env) =>
  env.DB.batch([env.DB.prepare('DELETE FROM midsentence_runtime WHERE id = 1'), env.DB.prepare("DELETE FROM midsentence_settings WHERE key IN ('rental_key', 'rental_owner', 'rental_pair')")])

// A member can rent with their own Vast key. The site needs that key again to destroy the machine (budget cap, idle rule),
// so it is kept, encrypted, only while that machine exists, and is never logged or sent to a page.
async function sealKey(env: Env): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('midsentence rental key:' + (env.TUNNEL_TOKEN ?? '')))
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)))
export async function sealRentalKey(env: Env, vastKey: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(env), new TextEncoder().encode(vastKey))
  return hex(iv) + ':' + hex(new Uint8Array(out))
}
/** Reads back something sealed with sealRentalKey; null when it cannot be read (the sealing secret changed). */
export async function unseal(env: Env, sealed: string): Promise<string | null> {
  try {
    const [iv, data] = sealed.split(':')
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unhex(iv) }, await sealKey(env), unhex(data)))
  } catch {
    return null
  }
}
/**
 * The Vast key the current rental was made with: the member's own (stored sealed) or the site's. Null when a member's
 * key was used and cannot be read back: the site's key must never stand in for it, because Vast would answer "no such
 * machine" and the rental would be forgotten while it is still running on the member's account.
 */
export async function rentalVastKey(env: Env): Promise<string | null> {
  const sealed = (await env.DB.prepare("SELECT value FROM midsentence_settings WHERE key = 'rental_key'").first<{ value: string }>())?.value
  if (!sealed) return env.VAST_API_KEY ?? null
  try {
    const [iv, data] = sealed.split(':')
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unhex(iv) }, await sealKey(env), unhex(data)))
  } catch {
    return null
  }
}
export const rentalOwner = async (env: Env) => Number((await env.DB.prepare("SELECT value FROM midsentence_settings WHERE key = 'rental_owner'").first<{ value: string }>())?.value ?? 0)

function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}
/** The renting PC (and automated tests) authenticate with a shared secret instead of a person's session. */
export const isOperator = (request: Request, env: Env) => {
  const given = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  return !!env.RUNTIME_KEY && !!given && same(given, env.RUNTIME_KEY)
}

export const costSoFar = (r: Runtime) => ((now() - r.started_at) / 3600) * r.dph

/** What the page shows: is a model up, how long has it been rented, what has it cost, when will it be destroyed. */
export function publicStatus(r: Runtime | null, idleMinutes = IDLE_MINUTES) {
  if (!r) return { running: false, kind: null, activity: 'none', percent: null, starting: false, starting_for_s: null, error: null, model: '', voice: '', rental: null }
  const never = r.heartbeat_at <= r.started_at // our set-up has not reported yet: Vast is still starting the machine
  const alive = never || now() - r.heartbeat_at < 180
  const d = JSON.parse(r.details || '{}') as { vast_status?: string; stage?: string; percent?: number | null; gpu?: string; location?: string; pricing?: string; download_usd_gb?: number | null; upload_usd_gb?: number | null; mbps?: number; ready_at?: number; face?: string; keep?: boolean }
  const ready = alive && (d.stage ?? 'ready') === 'ready' && !!r.token
  // What the machine is doing, in words a person can read at a glance.
  const activity = !alive ? 'not answering' : never ? (d.vast_status === 'loading' ? 'loading the system image' : 'starting the machine') : !ready ? (d.stage ?? 'starting') : now() - r.last_used_at < 90 && r.last_used_at > (d.ready_at ?? 0) ? 'in conversation' : 'idle'
  return {
    running: ready,
    // What the machine runs: 'companion' (her voice and face; the site writes her lines) or the older full-duplex model.
    kind: (d as { kind?: string }).kind === 'companion' ? 'companion' : 'duplex',
    activity,
    percent: ready ? null : (d.percent ?? null),
    starting: alive && !ready,
    starting_for_s: alive && !ready ? now() - r.started_at : null,
    error: alive ? null : 'The rented machine has stopped answering.',
    model: r.model,
    voice: r.voice,
    rental: r.instance_id <= 0 ? null : {
      gpu: d.gpu ?? '',
      location: d.location ?? '',
      pricing: d.pricing ?? 'on demand',
      download_usd_gb: d.download_usd_gb ?? null,
      upload_usd_gb: d.upload_usd_gb ?? null,
      download_mbps: d.mbps ?? null,
      face: d.face ?? null, // her animated face on the same machine: installing | downloading | starting | ready | failed: ...
      started_at: r.started_at,
      dph: r.dph,
      cost_usd: Math.round(costSoFar(r) * 1000) / 1000,
      budget_usd: r.budget_usd,
      keep: !!d.keep, // Keep pressed: the idle rule is off; the budget cap and the safety rules still hold
      idle_destroy_in_s: d.keep ? null : Math.max(0, idleMinutes * 60 - (now() - r.last_used_at)),
    },
  }
}

/** PUT sets the runtime, POST is a heartbeat, DELETE forgets it (the PC destroyed the machine itself). Operator only. */
export async function runtimeRoute(request: Request, env: Env): Promise<Response> {
  if (!isOperator(request, env)) return json({ detail: 'Not allowed' }, 403)
  if (request.method === 'GET') {
    const r = await loadRuntime(env)
    return json(r ? { ...publicStatus(r), instance_id: r.instance_id } : publicStatus(null))
  }
  if (request.method === 'DELETE') {
    await clearRuntime(env)
    return json({ ok: true })
  }
  if (request.method === 'POST') {
    // Heartbeat, optionally with progress: {stage: 'downloading models', percent: 42}
    const p = (await request.json().catch(() => null)) as { stage?: unknown; percent?: unknown } | null
    const r = await loadRuntime(env)
    if (r && p && typeof p.stage === 'string') {
      const d = { ...JSON.parse(r.details || '{}'), stage: p.stage.slice(0, 40), percent: Number.isFinite(Number(p.percent)) && p.percent !== null ? Math.max(0, Math.min(100, Number(p.percent))) : null }
      await env.DB.prepare('UPDATE midsentence_runtime SET details = ? WHERE id = 1').bind(JSON.stringify(d)).run()
      // Downloading and loading are not idleness: the 30-minute rule starts counting once the model is ready.
      if (p.stage !== 'ready') await touch(env)
    }
    await env.DB.prepare('UPDATE midsentence_runtime SET heartbeat_at = ? WHERE id = 1').bind(now()).run()
    return json(publicStatus(await loadRuntime(env)))
  }
  if (request.method !== 'PUT') return json({ detail: 'Method not allowed' }, 405)
  const b = (await request.json().catch(() => null)) as Partial<Runtime> | null
  // While the machine is still being set up there is no address yet: url and token may both be empty then.
  // While the machine is still being set up the gate is not running yet: the token is empty then.
  const setup = b?.token === ''
  if (!b || (!setup && (typeof b.token !== 'string' || b.token.length < 24))) return json({ detail: 'a gate token of at least 24 characters is required' }, 422)
  b.url = 'tunnel'
  const dph = Number(b.dph)
  const budget = Number(b.budget_usd)
  const id = Number(b.instance_id)
  if (!(dph > 0 && dph < 5) || !(budget > 0 && budget <= 50) || !Number.isInteger(id)) return json({ detail: 'dph, budget_usd and instance_id are required' }, 422)
  const t = now()
  const d = (b as { details?: Record<string, unknown> }).details ?? {}
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null)
  const details = JSON.stringify({
    gpu: String(d.gpu ?? '').slice(0, 60),
    location: String(d.location ?? '').slice(0, 60),
    pricing: d.pricing === 'interruptible' ? 'interruptible' : 'on demand',
    download_usd_gb: num(d.download_usd_gb),
    upload_usd_gb: num(d.upload_usd_gb),
    stage: setup ? String(d.stage ?? 'starting').slice(0, 40) : 'ready',
    percent: setup ? num(d.percent) : null,
  })
  await env.DB.prepare(
    'INSERT OR REPLACE INTO midsentence_runtime (id, url, token, model, voice, instance_id, dph, budget_usd, started_at, heartbeat_at, last_used_at, details) VALUES (1,?,?,?,?,?,?,?,?,?,?,?)',
  )
    .bind(b.url, b.token, String(b.model ?? ''), String(b.voice ?? ''), id, dph, budget, Number(b.started_at) || t, t, t, details)
    .run()
  return json(publicStatus(await loadRuntime(env)))
}

/** Relays one conversation: the visitor's socket is joined to the model's, through the gate, untouched. */
export async function relay(request: Request, env: Env): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const r = await loadRuntime(env)
  if (!r || !publicStatus(r).running) return json({ detail: 'The conversation model is not running.' }, 503)
  await env.DB.prepare('UPDATE midsentence_runtime SET last_used_at = ? WHERE id = 1').bind(now()).run()
  return env.GPU.fetch(`${GATE}/v1/stage`, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${r.token}` } })
}
/** The page calls this every minute while a conversation is open, so an interview in progress is never "idle". */
export const touch = (env: Env) => env.DB.prepare('UPDATE midsentence_runtime SET last_used_at = ? WHERE id = 1').bind(now()).run()

/** Destroys the rented machine this Worker was told about, after checking it carries our label. */
export async function destroyRental(env: Env, reason: string): Promise<{ ok: boolean; detail: string }> {
  const r = await loadRuntime(env)
  if (!r) return { ok: true, detail: 'Nothing is rented.' }
  const vastKey = await rentalVastKey(env)
  if (!vastKey) return { ok: false, detail: 'No Vast key is stored, so the machine cannot be destroyed from here.' }
  const auth = { Authorization: `Bearer ${vastKey}` }
  const shown = await fetch(`${VAST}/instances/${r.instance_id}/`, { headers: auth })
  const inst = shown.ok ? ((await shown.json()) as { instances?: { label?: string } | null }).instances : null
  if (shown.ok && !inst) {
    await clearRuntime(env) // already gone
    return { ok: true, detail: 'The machine was already gone.' }
  }
  if (!inst || !(inst.label ?? '').startsWith(LABEL_PREFIX)) return { ok: false, detail: 'That instance does not carry the MidSentence label; it was not touched.' }
  const gone = await fetch(`${VAST}/instances/${r.instance_id}/`, { method: 'DELETE', headers: auth })
  if (!gone.ok) return { ok: false, detail: `Vast refused the destroy (${gone.status}).` }
  console.log('rental destroyed', r.instance_id, reason, 'cost about', costSoFar(r).toFixed(3))
  await clearRuntime(env)
  return { ok: true, detail: `Destroyed (${reason}).` }
}

/** Runs every five minutes: the idle rule and the budget cap hold even when no page and no PC is watching. Keep (user,
 *  2026-12-12) switches off the idle rule only: the budget cap always destroys. */
export async function enforceLimits(env: Env, idleMinutes?: number): Promise<void> {
  const r = await loadRuntime(env)
  if (!r) return
  const idle = idleMinutes ?? IDLE_MINUTES
  const keep = !!(JSON.parse(r.details || '{}') as { keep?: boolean }).keep
  if (costSoFar(r) >= r.budget_usd) await destroyRental(env, 'budget cap')
  else if (!keep && now() - r.last_used_at >= idle * 60) await destroyRental(env, `idle ${idle} minutes`)
}

/** Keep the rented machine through idle time, or let the idle rule have it again (counting from now). */
export async function keepRental(env: Env, keep: boolean): Promise<void> {
  const r = await loadRuntime(env)
  if (!r) return
  const d = { ...JSON.parse(r.details || '{}'), keep }
  // Letting go counts the idle time from now (not from before it was kept); keeping it is not use.
  if (keep) await env.DB.prepare('UPDATE midsentence_runtime SET details = ? WHERE id = 1').bind(JSON.stringify(d)).run()
  else await env.DB.prepare('UPDATE midsentence_runtime SET details = ?, last_used_at = ? WHERE id = 1').bind(JSON.stringify(d), now()).run()
}
