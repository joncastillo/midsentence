// Port of backend/midsentence/vast/offers.py: the hard limits, the cost estimate and the ranking.
// `pnpm run test` replays cases exported from the Python (scripts/export_offer_cases.py) and must match exactly.
// Every path here that rents goes through `evaluate` immediately before the create call. Change both files together.

export type Offer = Record<string, unknown> & { id: number; machine_id: number; _type?: string }

export type Limits = {
  gpu_names: string[]
  min_gpu_ram_gb: number
  num_gpus: number
  pricing_mode: 'on_demand' | 'interruptible'
  max_dph_total: number
  bid_margin: number
  max_bid_dph: number
  max_storage_cost_gb_month: number
  max_download_cost_gb: number
  max_upload_cost_gb: number
  disk_gb: number
  min_reliability: number
  min_cuda: number
  min_host_inet_down_mbps: number
  preferred_regions: string[]
  verified_only: boolean
  planned_hours: number
  weights_gb: number
}

export type Rejection = { limit: string; actual: unknown; allowed: unknown }

const HOURS_PER_MONTH = 730
const num = (v: unknown): number => (typeof v === 'number' ? v : 0)

export const offerType = (o: Offer) => (o._type === 'interruptible' ? 'interruptible' : 'on_demand')
export const hourlyRate = (o: Offer) => (typeof o.dph_total === 'number' && o.dph_total ? o.dph_total : Infinity)
export const offerKey = (o: Offer) => `${offerType(o)}:${o.id}`
export const reliability = (o: Offer) => num(o.reliability2) || num(o.reliability) || 0

export const BLOCKED_COUNTRIES = ['CN']

export function country(o: Offer): string {
  const code = o.geolocode
  const geo = String(o.geolocation ?? '')
  if (typeof code === 'string' && code.length === 2) return code.toUpperCase()
  return geo ? geo.slice(geo.lastIndexOf(',') + 1).trim().toUpperCase() : ''
}

/** Every limit this offer violates. An empty list means it may be rented under these limits. */
export function evaluate(o: Offer, cfg: Limits, blocklist: Set<number> = new Set()): Rejection[] {
  const out: Rejection[] = []
  const need = (ok: boolean, limit: string, actual: unknown, allowed: unknown) => {
    if (!ok) out.push({ limit, actual, allowed })
  }
  // Vast lists machines that cannot be rented at the moment; a create on one fails with "no_such_ask".
  need(o.rentable !== false, 'rentable', o.rentable ?? null, true)
  const rate = hourlyRate(o)
  need(cfg.gpu_names.includes(o.gpu_name as string), 'gpu_names', o.gpu_name ?? null, cfg.gpu_names)
  need(num(o.gpu_ram) >= cfg.min_gpu_ram_gb * 1000, 'min_gpu_ram_gb', Math.round(num(o.gpu_ram) / 100) / 10, cfg.min_gpu_ram_gb)
  need(o.num_gpus === cfg.num_gpus, 'num_gpus', o.num_gpus ?? null, cfg.num_gpus)
  const wanted = cfg.pricing_mode === 'interruptible' ? 'interruptible' : 'on_demand'
  need(offerType(o) === wanted, 'pricing_mode', offerType(o), wanted)
  need(rate <= cfg.max_dph_total, 'max_dph_total', rate, cfg.max_dph_total)
  if (offerType(o) === 'interruptible') need(rate <= cfg.max_bid_dph, 'max_bid_dph', rate, cfg.max_bid_dph)
  const within = (v: unknown, max: number) => typeof v === 'number' && v <= max
  need(within(o.storage_cost, cfg.max_storage_cost_gb_month), 'max_storage_cost_gb_month', o.storage_cost ?? null, cfg.max_storage_cost_gb_month)
  need(within(o.inet_down_cost, cfg.max_download_cost_gb), 'max_download_cost_gb', o.inet_down_cost ?? null, cfg.max_download_cost_gb)
  need(within(o.inet_up_cost, cfg.max_upload_cost_gb), 'max_upload_cost_gb', o.inet_up_cost ?? null, cfg.max_upload_cost_gb)
  need(num(o.disk_space) >= cfg.disk_gb, 'disk_gb', o.disk_space ?? null, cfg.disk_gb)
  need(reliability(o) >= cfg.min_reliability, 'min_reliability', Math.round(reliability(o) * 1e4) / 1e4, cfg.min_reliability)
  need(num(o.cuda_max_good) >= cfg.min_cuda, 'min_cuda', o.cuda_max_good ?? null, cfg.min_cuda)
  need(num(o.inet_down) >= cfg.min_host_inet_down_mbps, 'min_host_inet_down_mbps', o.inet_down ?? null, cfg.min_host_inet_down_mbps)
  if (cfg.preferred_regions.length) {
    const regions = cfg.preferred_regions.map((r) => r.toUpperCase())
    need(regions.includes(country(o)), 'preferred_regions', country(o), regions)
  }
  // Mainland China hosts cannot reach Hugging Face and reach GitHub only now and then (user, 2026-12-12). Never rented.
  need(!BLOCKED_COUNTRIES.includes(country(o)), 'blocked_country', country(o), 'not ' + [...BLOCKED_COUNTRIES].sort().join(', '))
  if (cfg.verified_only) need(o.verification === 'verified', 'verified_only', o.verification ?? null, 'verified')
  if (blocklist.has(o.machine_id)) out.push({ limit: 'blocklist', actual: o.machine_id, allowed: 'failed an earlier speed test' })
  return out
}

/** dph * hours + the model download + disk storage for the session, in USD. */
export function estimatedSessionCost(o: Offer, cfg: Limits): number {
  const down = cfg.weights_gb * num(o.inet_down_cost)
  const storage = ((cfg.disk_gb * num(o.storage_cost)) / HOURS_PER_MONTH) * cfg.planned_hours
  return hourlyRate(o) * cfg.planned_hours + down + storage
}

/** Cheapest estimated session first; ties by reliability, preferred-region order, then download speed. */
export function rank(offers: Offer[], cfg: Limits): Offer[] {
  const regions = cfg.preferred_regions.map((r) => r.toUpperCase())
  const regionRank = (o: Offer) => (regions.includes(country(o)) ? regions.indexOf(country(o)) : regions.length)
  const key = (o: Offer) => [Math.round(estimatedSessionCost(o, cfg) * 1000) / 1000, -reliability(o), regionRank(o), -num(o.inet_down)]
  return offers
    .map((o, i) => ({ o, i, k: key(o) }))
    .sort((a, b) => {
      for (let n = 0; n < 4; n++) if (a.k[n] !== b.k[n]) return a.k[n] < b.k[n] ? -1 : 1
      return a.i - b.i // stable, as Python's sort is
    })
    .map((x) => x.o)
}

const KEYS = ['id', 'machine_id', 'host_id', 'gpu_name', 'gpu_ram', 'num_gpus', 'dph_total', 'min_bid', 'storage_cost', 'inet_down_cost', 'inet_up_cost', 'inet_down', 'inet_up', 'cuda_max_good', 'disk_space', 'geolocation', 'verification', 'driver_version', 'cpu_name', 'cpu_cores_effective', 'cpu_ram', 'direct_port_count']

/** Trimmed offer for the page, with eligibility and cost attached. */
export function annotate(o: Offer, cfg: Limits, blocklist: Set<number> = new Set()) {
  const rejections = evaluate(o, cfg, blocklist)
  const out: Record<string, unknown> = {}
  for (const k of KEYS) out[k] = o[k] ?? null
  return {
    ...out,
    gpu_name: (o.gpu_name ?? null) as string | null,
    key: offerKey(o),
    type: offerType(o),
    rate: hourlyRate(o),
    reliability: reliability(o),
    country: country(o),
    est_session_cost: Math.round(estimatedSessionCost(o, cfg) * 1e4) / 1e4,
    eligible: rejections.length === 0,
    rejections,
  }
}
