// Shared pieces for rented machines and members' keys: how a machine's status is put to a page (publicStatus, read by
// rentals.ts), the operator's bearer check (RUNTIME_KEY) and the sealing of keys kept in midsentence_settings.
// (Until 2026-12-13 this file also held the older rented-interview path: PUT /api/runtime, table midsentence_runtime and
// the /ws/interview relay. Nothing sent PUT /api/runtime any more, so they were removed.)
import type { Env } from './index'

export const IDLE_MINUTES = 15 // user, 2026-12-12

/** The shape publicStatus reads (rentals.ts's asRuntime makes one from a rented machine's row). */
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

// A member can rent with their own Vast key. The site needs that key again to destroy the machine (budget cap, idle rule),
// so it is kept, encrypted (own_key in midsentence_rentals), only while that machine exists, and is never logged or sent
// to a page. Members' GitHub tokens and API keys are sealed the same way.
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

function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}
/** The owner's PC companion (PUT /api/companion) and the operator's automated tests authenticate with a shared secret
 *  instead of a person's session. */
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
  const d = JSON.parse(r.details || '{}') as { vast_status?: string; stage?: string; percent?: number | null; gpu?: string; location?: string; pricing?: string; download_usd_gb?: number | null; upload_usd_gb?: number | null; mbps?: number; ready_at?: number; face?: string; keep?: boolean; detail?: string | null }
  const ready = alive && (d.stage ?? 'ready') === 'ready' && !!r.token
  // What the machine is doing, in words a person can read at a glance.
  // Splat work counts as use too (it refreshes last_used_at), so it is named before "in conversation" (user, 2026-12-13:
  // a machine training read "in conversation"). The machine reports "splat training: <project> (<step>)".
  const step = /\((\w+)\)\s*$/.exec((d as { busy?: string | null }).busy ?? '')?.[1]
  const splat = step === 'train' ? 'in training' : step === 'capture' ? 'making cut-outs' : step ? `splat work (${step})` : null
  const studio = ((d as { purpose?: { purpose?: string } }).purpose?.purpose ?? '') === 'studio'
  const activity = !alive ? 'not answering' : never ? (d.vast_status === 'loading' ? 'loading the system image' : 'starting the machine') : !ready ? (d.stage ?? 'starting') : splat ? splat : !studio && now() - r.last_used_at < 90 && r.last_used_at > (d.ready_at ?? 0) ? 'in conversation' : 'idle'
  return {
    running: ready,
    // What the machine runs: 'companion' (her voice and face; the site writes her lines) or the older full-duplex model.
    kind: (d as { kind?: string }).kind === 'companion' ? 'companion' : 'duplex',
    activity,
    percent: ready ? null : (d.percent ?? null),
    detail: d.detail ?? null, // after ready: the duplex voice model's stage while it loads; what the machine is doing right now, e.g. "downloading her face's model, 3.1 of 8.5 GB; installing the app's packages"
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
