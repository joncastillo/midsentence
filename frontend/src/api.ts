export type Health = {
  ok: boolean
  version: string
  schema_version: number
  secrets_present: Record<string, boolean>
  vast_dry_run: boolean
}

export type AppConfig = Record<string, Record<string, unknown>>

export type Rejection = { limit: string; actual: unknown; allowed: unknown }

export type Offer = {
  key: string
  id: number
  machine_id: number
  gpu_name: string
  gpu_ram: number
  type: 'on_demand' | 'interruptible'
  rate: number
  dph_total: number
  min_bid: number | null
  storage_cost: number | null
  inet_down_cost: number | null
  inet_up_cost: number | null
  inet_down: number | null
  inet_up: number | null
  cuda_max_good: number | null
  disk_space: number | null
  geolocation: string | null
  country: string
  verification: string | null
  reliability: number
  est_session_cost: number
  eligible: boolean
  rejections: Rejection[]
}

export type OffersResponse = {
  fetched_at: string
  dry_run: boolean
  offers: Offer[]
  limits: Record<string, unknown>
  first_rental_confirmed: boolean
}

export type HistoryRow = {
  fetched_at: string
  gpu_name: string
  offer_type: string
  min_rate: number
  avg_rate: number
  n: number
  n_eligible: number
}

export type Attempt = {
  machine_id: number
  instance_id?: number
  outcome: string
  status?: string
  minutes?: number
  cost_usd: number
  speed?: { median_mbps?: number; p10_mbps?: number; passed?: boolean; reason?: string } | null
}

export type RentalStatus = {
  phase: string
  message: string
  dry_run: boolean
  attempts: Attempt[]
  logs: string[]
  rental: null | {
    instance_id: number
    label: string
    gpu_name: string
    geolocation: string | null
    type: string
    rate: number
    elapsed_s: number
    cost: { compute: number; download: number; storage: number; total: number }
    projected_hour_usd: number
    budget_cap_usd: number
    budget_remaining_usd: number
    gpu: null | { util_pct: number; vram_used_mb: number; vram_total_mb: number }
    speed: null | { median_mbps?: number; p10_mbps?: number; passed?: boolean; live_mbps?: number; t?: number; of?: number }
    download_usd_gb?: number | null
    upload_usd_gb?: number | null
    watchdog: string
    idle_action: string
    idle_remaining_s: number | null
    external?: boolean // rented by another program on this PC: shown here, not managed by this app
    state?: string
  }
}

export type SophonStatus = { running: boolean; kind?: 'companion' | 'duplex' | null; starting: boolean; starting_for_s: number | null; error: string | null; model: string; voice: string }
export type AvatarStatus = {
  neural: {
    worker_running: boolean
    connected: boolean
    starting_for_s: number | null
    hello: { fps: number; slice_frames: number; sample_rate: number; width: number; height: number } | null
    slices: number
    last_gen_ms: number | null
    last_stop_ms: number | null
    error: string | null
  }
}

export type Orphan = { id: number; label: string; actual_status: string; gpu_name: string; dph_total: number }
export type Blocked = { machine_id: number; median_mbps: number; p10_mbps: number; reason: string; location?: string; gpu?: string; created_at: string }

// On the site, prices and renting need the member's own Vast key or the access code, sent only with the renting requests.
// The access code is remembered by this browser (user, 2026-12-12; `ms.rentcode`, forgotten when the site refuses it);
// a Vast API key is kept in memory only (gone on reload, never written to storage).
export type RentPass = { key: string } | { code: string }
const CODE_KEY = 'ms.rentcode'
let rentPass: RentPass | null = (() => {
  try {
    const code = localStorage.getItem(CODE_KEY)
    return code ? { code } : null
  } catch {
    return null
  }
})()
const forgetCode = () => {
  try {
    localStorage.removeItem(CODE_KEY)
  } catch {
    /* storage blocked */
  }
}
export const hasRentPass = () => rentPass !== null
const passHeaders = (p: RentPass | null): Record<string, string> => (!p ? {} : 'key' in p ? { 'X-Vast-Key': p.key } : { 'X-Rent-Code': p.code })
/** Asks the site whether this key or code is accepted, and keeps it for this visit when it is. */
export async function unlockRent(p: RentPass): Promise<void> {
  await json<{ ok: boolean }>('/api/vast/unlock', { method: 'POST', headers: passHeaders(p) })
  rentPass = p
  try {
    if ('code' in p) localStorage.setItem(CODE_KEY, p.code)
  } catch {
    /* storage blocked: kept for this visit only */
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  if (rentPass && path.startsWith('/api/vast/')) init = { ...init, headers: { ...passHeaders(rentPass), ...(init?.headers as Record<string, string> | undefined) } }
  const r = await fetch(path, init)
  if (!r.ok) {
    let detail = await r.text()
    try {
      const d = JSON.parse(detail).detail
      detail = typeof d === 'string' ? d : JSON.stringify(d)
    } catch {
      /* keep raw text */
    }
    if (r.status === 403 && /access code/i.test(detail) && rentPass && 'code' in rentPass) {
      rentPass = null // the code was changed on the site: ask for it again
      forgetCode()
    }
    throw new Error(detail)
  }
  return r.json() as Promise<T>
}

const post = <T>(path: string, body?: unknown) =>
  json<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })

export const api = {
  health: () => json<Health>('/api/health'),
  config: () => json<AppConfig>('/api/config'),
  patchConfig: (patch: AppConfig) =>
    json<AppConfig>('/api/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  offers: (size?: string) => json<OffersResponse>(size ? `/api/vast/offers?size=${encodeURIComponent(size)}` : '/api/vast/offers'),
  history: () => json<HistoryRow[]>('/api/vast/history'),
  status: () => json<RentalStatus>('/api/vast/status'),
  rent: (offer_key: string | null, speedtest_only: boolean, confirmed: boolean, size?: string) =>
    post<RentalStatus>('/api/vast/rent', { offer_key, speedtest_only, confirmed, ...(size ? { size } : {}) }),
  keepalive: () => post<RentalStatus>('/api/vast/keepalive'),
  shutdown: (action: 'destroy' | 'stop') => post<RentalStatus>('/api/vast/shutdown', { action }),
  orphans: () => json<Orphan[]>('/api/vast/orphans'),
  destroyOrphan: (id: number) => post<{ ok: boolean }>(`/api/vast/orphans/${id}/destroy`),
  avatarStatus: () => json<AvatarStatus>('/api/avatar/status'),
  avatarStart: () => post<unknown>('/api/avatar/start'),
  sophonStatus: () => json<SophonStatus>('/api/sophon/status'),
  sophonStart: () => post<SophonStatus>('/api/sophon/start'),
  sophonStop: (id?: number) => post<SophonStatus>('/api/sophon/stop', { id }),
  sophonKeep: (keep: boolean, id?: number) => post<SophonStatus>('/api/sophon/keep', { keep, id }),
  /** Connect this device to a rented machine (hosted rentals.ts): a free one, or `in_use` when someone else is using it (ask, then evict). */
  useRental: async (id?: number, evict = false): Promise<{ ok: true; id: number } | { in_use: true; id: number; detail: string }> => {
    const r = await fetch('/api/rentals/use', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, evict }) })
    const d = (await r.json().catch(() => ({}))) as { ok?: boolean; in_use?: boolean; id?: number; detail?: string }
    if (r.ok) return { ok: true, id: Number(d.id) }
    if (r.status === 409 && d.in_use) return { in_use: true, id: Number(d.id), detail: d.detail ?? '' }
    throw new Error(d.detail ?? `The site answered ${r.status}`)
  },
  releaseRental: () => post<{ ok: boolean }>('/api/rentals/release'),
  avatarStop: () => post<unknown>('/api/avatar/stop'),
  avatarTestSpeech: () => post<unknown>('/api/avatar/test-speech'),
  avatarInterrupt: () => post<unknown>('/api/avatar/interrupt'),
  blocklist: () => json<Blocked[]>('/api/vast/blocklist'),
  unblock: (machine_id: number) => json<{ ok: boolean }>(`/api/vast/blocklist/${machine_id}`, { method: 'DELETE' }),
}

export const usd = (v: number | null | undefined, digits = 2) => (v == null ? '-' : `$${v.toFixed(digits)}`)

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}
