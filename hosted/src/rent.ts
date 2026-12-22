// Renting from the site itself, so it works from a phone with the PC off.
//
// The administrator presses Rent on a machine. The Worker checks every limit again on a fresh copy of that machine's offer,
// creates the instance, and from then on the machine sets itself up: its start-up script fetches the set-up files from
// here (authorised by a random per-rental key), installs the companion (remote/companion.sh: her voice and face, the same
// program as on the owner's PC, with no model key), and reports progress every 20 seconds. Her lines are written by the
// site's own models and sent to the machine as text. The download of her face model doubles as the speed test: a machine
// that downloads too slowly is destroyed and blocklisted. Idle and budget rules are enforced by rentals.ts on a schedule.
// (Until 2026-12-11 the machine ran the full-duplex Sophon v2 model behind a token gate instead; those scripts were removed
// 2026-12-13. The duplex model now runs beside the companion: remote/duplex.sh.)
import type { Env } from './index'
import { holderFor } from './pair'
import { IDLE_MINUTES, sealRentalKey } from './live'
import { clearRental, destroyRental, listRentals, registerCompanion, rentalById, rentalByReportKey, siteKeyRentals, slotOf, vastKeyOf, type Rental } from './rentals'
import { annotate, estimatedSessionCost, evaluate, hourlyRate, offerKey, offerType, rank, type Limits, type Offer } from './offers'
import agentSh from '../../remote/hosted_agent.sh'
import setupSh from '../../remote/companion.sh'
import bootpackPy from '../../remote/bootpack.py'
import { modelFile, packFile } from './machinefiles'
import { purposeOf } from './companion'
import { peekRentWish, takeRentWish } from './machinepurpose'
import { machineXfer } from './splatxfer'
import watchdogSh from '../../remote/watchdog.sh'
import portraitPng from '../assets/interviewer.png'

const VAST = 'https://console.vast.ai/api/v0'
const SITE = 'https://midsentence.joncastillo.dev'
const IMAGE = 'vastai/base-image:cuda-13.2.1-auto'
const LABEL = 'midsentence'
export const MODEL_BYTES = 8.6e9 // what the machine downloads: her face model (SoulX-FlashHead Lite and wav2vec)
const SETUP_MINUTES = 40 // a machine not ready by then is destroyed and its host blocked (user, 2026-12-12; was 60)
// A machine that was ready once and is loading again (its companion restarted) gets this long from that moment, and its
// host is not blocked (user, 2026-12-13: a restart counted from the rental's start and destroyed a working machine at once).
const RELOAD_MINUTES = 15
const UPDATE_MINUTES = 30 // after "Update this machine": the newest code, and any boot packs not unpacked before, fetched again
const START_MINUTES = 12 // Vast must have started the machine, and our set-up reported once, by then (the image is 7.4 GB)
const WARMUP_S = 90 // of downloading, before the speed is judged (the downloader starts with many small files)

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string) => json({ detail }, status)
const random = (bytes = 32) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')

// ---- limits ---------------------------------------------------------------------------------------------------

export type Duplex = 'none' | 'small' | 'mid' | 'large'
export type Settings = { vast: Limits & { min_sustained_mbps: number; max_site_machines: number }; lifecycle: { budget_cap_usd: number; idle_minutes: number }; companion: { max_duplex: Duplex } }

/**
 * config/default.yaml plus what the user set on 2026-12-11 (reliability 94%, bid ceiling $0.70) and 2026-12-12: only cards
 * that hold the full-duplex voice beside her face (RTX 5090 32 GB, RTX 6000 Ada 48 GB, RTX PRO 6000 96 GB), on demand,
 * at most $0.75 an hour, cheap download traffic, destroyed after 15 idle minutes.
 */
const DEFAULTS: Settings = {
  vast: {
    // Her face needs about 8 GB and a fast card to keep up with speech (measured on a 4090 only: 0.33 s to draw 0.96 s);
    // the smallest full-duplex model about 21 GB more (backend/midsentence/duplex.py picks the size from the card).
    gpu_names: ['RTX 5090', 'RTX 6000Ada', 'RTX PRO 6000 WS', 'RTX PRO 6000 S', 'RTX PRO 6000 Max-Q'], // Vast's own names (checked 2026-12-12)
    min_gpu_ram_gb: 31,
    num_gpus: 1,
    pricing_mode: 'on_demand',
    max_dph_total: 0.75,
    bid_margin: 0.15,
    max_bid_dph: 0.7,
    max_storage_cost_gb_month: 0.3,
    max_download_cost_gb: 0.005,
    max_upload_cost_gb: 0.01,
    disk_gb: 90, // the face (about 20 GB with its packages) and Sophon 4B (about 25 GB); the 29B builds need more
    min_reliability: 0.94,
    min_cuda: 13.0,
    min_host_inet_down_mbps: 500,
    preferred_regions: [],
    verified_only: true,
    planned_hours: 1,
    weights_gb: 22, // the face's 8.6 GB and Sophon 4B's 13 GB
    min_sustained_mbps: 400,
    max_site_machines: 3, // machines on the site's Vast key at once (user, 2026-12-12); a member's own key has no such ceiling
  },
  lifecycle: { budget_cap_usd: 10, idle_minutes: IDLE_MINUTES },
  // The largest full-duplex voice model a companion may run (it picks the largest its card holds, up to this).
  companion: { max_duplex: 'small' },
}

/**
 * "Duplex model size" in the rent dialog also picks the card (user, 2026-12-12): none on an RTX 4090 (24 GB, her face
 * only), small on an RTX 5090 (32 GB), medium on an RTX 6000 Ada (48 GB), large on an RTX PRO 6000 Blackwell (96 GB).
 * Disk and download size follow the model (backend/midsentence/duplex.py sizes them the same way).
 */
const CARDS: Record<string, { gpu_names: string[]; min_gpu_ram_gb: number; disk_gb: number; weights_gb: number; min_mbps?: number; duplex?: Duplex }> = {
  none: { gpu_names: ['RTX 4090'], min_gpu_ram_gb: 23, disk_gb: 60, weights_gb: 9 },
  // Compact (user, 2026-12-22: "can all now fit to 4090"): the small model beside the face on a 24 GB card, its memory
  // shares cut to one conversation (remote/duplex.sh, `tight` in duplex.py). Never run on a machine.
  compact: { gpu_names: ['RTX 4090'], min_gpu_ram_gb: 23, disk_gb: 90, weights_gb: 22, duplex: 'small' },
  small: { gpu_names: ['RTX 5090'], min_gpu_ram_gb: 31, disk_gb: 90, weights_gb: 22 },
  mid: { gpu_names: ['RTX 6000Ada'], min_gpu_ram_gb: 47, disk_gb: 120, weights_gb: 30 },
  // Ultra downloads about 82 GB (the 29B is 60.3 GB): at least 730 Mb/s, declared and measured, brings it in about 15
  // minutes (user, 2026-12-12). The others keep the administrator's minimum (400).
  large: { gpu_names: ['RTX PRO 6000 WS', 'RTX PRO 6000 S', 'RTX PRO 6000 Max-Q'], min_gpu_ram_gb: 94, disk_gb: 160, weights_gb: 70, min_mbps: 730 },
}
/** What the page may change, each with the range it must stay inside. Nothing else is writable from the page. */
const WRITABLE: Record<string, Record<string, [number, number] | 'bool' | string[]>> = {
  vast: {
    max_dph_total: [0.05, 3], max_bid_dph: [0.05, 3], max_download_cost_gb: [0, 0.2], max_upload_cost_gb: [0, 0.2], max_storage_cost_gb_month: [0, 5],
    min_reliability: [0.5, 1], min_host_inet_down_mbps: [0, 10000], min_sustained_mbps: [50, 10000], verified_only: 'bool', max_site_machines: [1, 10],
  },
  lifecycle: { budget_cap_usd: [0.5, 50], idle_minutes: [5, 240] },
  companion: { max_duplex: ['none', 'small', 'mid', 'large'] },
}

async function kv(env: Env, key: string, value?: string): Promise<string | null> {
  if (value !== undefined) {
    await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, value).run()
    return value
  }
  return (await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null
}

/** `size`: the duplex model the person chose for this rental (any member may choose; the other limits stay the administrator's). */
// A machine rented for splat training keeps room for clips (user, 2026-12-14: MiniMax H3 fetched on demand, about 50 GB,
// beside ComfyUI, the splat packs and the projects).
const STUDIO_DISK_GB = 150

export async function loadSettings(env: Env, size?: string | null, studio = false): Promise<Settings> {
  const saved = JSON.parse((await kv(env, 'settings')) ?? '{}') as Partial<Record<keyof Settings, Record<string, unknown>>>
  const companion = { ...DEFAULTS.companion, ...saved.companion } as Settings['companion']
  // A size names its card; the model it runs is the size itself unless the card's row says another (compact runs small).
  const sized = size && CARDS[size] ? size : null
  if (sized) companion.max_duplex = CARDS[sized].duplex ?? (sized as Duplex)
  const { min_mbps, duplex: _model, ...card } = CARDS[sized ?? companion.max_duplex] ?? CARDS.small
  const vast = { ...DEFAULTS.vast, ...saved.vast, ...card, pricing_mode: 'on_demand' } as Settings['vast']
  if (studio) vast.disk_gb = Math.max(vast.disk_gb, STUDIO_DISK_GB)
  // For a rental of a given size (offers, rent; not the limits editor, which must show the administrator's own values):
  // a size that needs a faster line raises both the declared speed an offer must list and the speed test's minimum.
  if (size !== undefined && min_mbps) {
    vast.min_sustained_mbps = Math.max(vast.min_sustained_mbps, min_mbps)
    vast.min_host_inet_down_mbps = Math.max(vast.min_host_inet_down_mbps, min_mbps)
  }
  return { vast, lifecycle: { ...DEFAULTS.lifecycle, ...saved.lifecycle }, companion } as Settings
}

async function patchSettings(request: Request, env: Env): Promise<Response> {
  const patch = (await request.json().catch(() => null)) as Record<string, Record<string, unknown>> | null
  if (!patch || typeof patch !== 'object') return fail(422, 'Expected the settings to change.')
  const saved = JSON.parse((await kv(env, 'settings')) ?? '{}') as Record<string, Record<string, unknown>>
  for (const [section, values] of Object.entries(patch)) {
    for (const [key, value] of Object.entries(values ?? {})) {
      const rule = WRITABLE[section]?.[key]
      if (!rule) return fail(422, `${section}.${key} cannot be changed here.`)
      const ok = rule === 'bool' ? typeof value === 'boolean' : typeof rule[0] === 'string' ? (rule as string[]).includes(value as string) : typeof value === 'number' && value >= (rule[0] as number) && value <= (rule[1] as number)
      if (!ok) return fail(422, `${section}.${key}: ${rule === 'bool' ? 'must be on or off' : typeof rule[0] === 'string' ? `must be one of ${(rule as string[]).join(', ')}` : `must be between ${rule[0]} and ${rule[1]}`}.`)
      ;(saved[section] ??= {})[key] = value
    }
  }
  await kv(env, 'settings', JSON.stringify(saved))
  return json(await loadSettings(env))
}

// ---- Vast ------------------------------------------------------------------------------------------------------

async function vast<T>(env: Env, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T | null; text: string }> {
  const r = await fetch(VAST + path, { method, headers: { Authorization: `Bearer ${env.VAST_API_KEY}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  let data: T | null = null
  try {
    data = JSON.parse(text) as T
  } catch {
    /* not JSON */
  }
  return { ok: r.ok, status: r.status, data, text: text.slice(0, 300) }
}

/**
 * One look at the market: on-demand offers only (user, 2026-12-12: never rent an interruptible machine, the host can take it
 * back mid-interview), each tagged with the search it came from (Vast's own is_bid is unreliable).
 */
async function search(env: Env, limits: Limits): Promise<Offer[]> {
  const looks = await Promise.all(
    (['ondemand'] as const).map(async (type) => {
      const r = await vast<{ offers?: Offer[] | Offer }>(env, 'POST', '/bundles/', {
        type, limit: 500, gpu_name: { in: limits.gpu_names }, num_gpus: { eq: limits.num_gpus }, gpu_ram: { gte: Math.floor(limits.min_gpu_ram_gb * 1000) },
        verified: { in: [true, false] }, rentable: { eq: true }, order: [['dph_total', 'asc']],
      })
      if (!r.ok) throw new Error(`Vast search failed (${r.status})`)
      const offers = r.data?.offers ?? []
      return (Array.isArray(offers) ? offers : [offers]).map((o) => ({ ...o, _type: 'on_demand' }))
    }),
  )
  return looks.flat()
}

async function blocklist(env: Env): Promise<Set<number>> {
  return new Set(((await env.DB.prepare('SELECT machine_id FROM midsentence_blocklist').all<{ machine_id: number }>()).results ?? []).map((r) => r.machine_id))
}

async function offers(env: Env, size: string | null, userId: number): Promise<Response> {
  const settings = await loadSettings(env, size, (await peekRentWish(env, userId)).purpose === 'studio')
  // Vast's search answers differently seconds apart, so two looks are merged.
  const seen = new Map<string, Offer>()
  for (let look = 0; look < 4; look++) for (const o of await search(env, settings.vast)) seen.set(offerKey(o), o)
  const raw = [...seen.values()]
  const block = await blocklist(env)
  const annotated = rank(raw, settings.vast).map((o) => annotate(o, settings.vast, block))
  const fetchedAt = new Date().toISOString()
  // The page sends back only a key; remember which machine each key meant, because ids change within minutes.
  await kv(env, 'last_offers', JSON.stringify(Object.fromEntries(raw.map((o) => [offerKey(o), [o.machine_id, o.num_gpus]]))))
  const groups = new Map<string, { gpu: string; type: string; rates: number[]; eligible: number }>()
  for (const a of annotated) {
    if (!Number.isFinite(a.rate)) continue
    const g = groups.get(`${a.gpu_name}|${a.type}`) ?? { gpu: String(a.gpu_name), type: a.type, rates: [], eligible: 0 }
    g.rates.push(a.rate)
    g.eligible += a.eligible ? 1 : 0
    groups.set(`${a.gpu_name}|${a.type}`, g)
  }
  await env.DB.batch(
    [...groups.values()].map((g) =>
      env.DB.prepare('INSERT INTO midsentence_price_history (fetched_at, gpu_name, offer_type, min_rate, avg_rate, n, n_eligible) VALUES (?,?,?,?,?,?,?)').bind(
        fetchedAt, g.gpu, g.type, Math.min(...g.rates), g.rates.reduce((a, b) => a + b, 0) / g.rates.length, g.rates.length, g.eligible,
      ),
    ),
  )
  return json({ fetched_at: fetchedAt, dry_run: false, offers: annotated, limits: { ...settings.vast, ...settings.lifecycle }, first_rental_confirmed: true })
}

const IDLE_STATUS = { phase: 'idle', message: '', dry_run: false, attempts: [], logs: [], rental: null }

/** The same machine's offer as Vast lists it now. Looks three times, because one miss proves nothing. */
async function fresh(env: Env, limits: Limits, type: string, machine: number, gpus: unknown): Promise<Offer | null> {
  for (let look = 0; look < 8; look++) {
    if (look) await new Promise((r) => setTimeout(r, 1500))
    const same = (await search(env, limits)).filter((o) => offerType(o) === type && o.machine_id === machine && o.num_gpus === gpus)
    if (same.length) return same.sort((a, b) => hourlyRate(a) - hourlyRate(b))[0]
  }
  return null
}

/** The start-up script of the machine: fetch the set-up files from the site, then run them. Under Vast's 4048 characters. */
const ONSTART = `#!/bin/bash
# MidSentence: this machine sets itself up and reports to the site. No account key and no model key is on this machine.
env | grep -E '^(CONTAINER_|VAST_|GPU_COUNT|PUBLIC_IPADDR)' >> /etc/environment
D=/root/midsentence; mkdir -p $D /workspace; cd $D; touch /tmp/midsentence_heartbeat
get() { for i in 1 2 3 4 5; do curl -fsS -m 60 -H "Authorization: Bearer $MS_REPORT_KEY" "$MS_SITE/api/machine/file/$1" -o "$2" && return 0; sleep 5; done; return 1; }
get companion.sh companion.sh; get interviewer.png interviewer.png; get watchdog.sh watchdog.sh; get hosted_agent.sh hosted_agent.sh
curl -fsS -m 60 -H "Authorization: Bearer $MS_REPORT_KEY" "$MS_SITE/api/machine/file/face.jpg" -o face.jpg || rm -f face.jpg
nohup bash watchdog.sh 10 > watchdog.log 2>&1 < /dev/null &
MS_MODEL_DIR=/root/SoulX-FlashHead/models nohup bash hosted_agent.sh > agent.log 2>&1 < /dev/null &
nohup bash companion.sh > setup.log 2>&1 < /dev/null &
`

// ---- Who may rent ------------------------------------------------------------------------------------------------
// Renting spends money on a Vast account, so every request for prices or a machine names the account: the member's own
// Vast key (X-Vast-Key), or the access code (X-Rent-Code, the RENT_CODE secret) that lets them use the site's key.

const CODE_TRIES = 10 // wrong codes a day, over all members, before the code is refused until tomorrow

function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

/** The Vast key this request may spend with, or the refusal. `own` is true when it is the member's key. */
async function rentKey(request: Request, env: Env): Promise<{ key: string; own: boolean } | Response> {
  const own = (request.headers.get('X-Vast-Key') ?? '').trim()
  if (own) return /^[A-Za-z0-9_-]{20,200}$/.test(own) ? { key: own, own: true } : fail(403, 'That does not look like a Vast API key.')
  const code = (request.headers.get('X-Rent-Code') ?? '').trim()
  if (!code) return fail(403, 'Enter your Vast API key or the access code first.')
  if (!env.RENT_CODE || !env.VAST_API_KEY) return fail(403, 'No access code is set up on the site. Use your own Vast API key.')
  const tries = `rent_code_fails:${new Date().toISOString().slice(0, 10)}`
  const failed = Number((await kv(env, tries)) ?? 0)
  if (failed >= CODE_TRIES) return fail(429, 'Too many wrong codes today. Try again tomorrow, or use your own Vast API key.')
  if (!sameText(code.toLowerCase(), env.RENT_CODE.trim().toLowerCase())) { // capitals ignored: phones capitalise the first letter
    await kv(env, tries, String(failed + 1))
    return fail(403, 'That access code is not right.')
  }
  return { key: env.VAST_API_KEY, own: false }
}

/** Checks the key or code once, so the page can say at once whether it was accepted. */
async function unlock(request: Request, env: Env): Promise<Response> {
  const who = await rentKey(request, env)
  if (who instanceof Response) return who
  if (who.own) {
    const me = await vast<{ id?: number }>({ ...env, VAST_API_KEY: who.key }, 'GET', '/users/current/')
    if (!me.ok || !me.data?.id) return fail(403, 'Vast refused that API key.')
  }
  return json({ ok: true, using: who.own ? 'own' : 'site' })
}

async function rent(request: Request, env: Env, own: boolean, userId: number): Promise<Response> {
  if (!env.VAST_API_KEY || !env.TUNNEL_TOKEN) return fail(503, 'Renting is not set up on the site (a key is missing).')
  const body = (await request.json().catch(() => null)) as { offer_key?: string; speedtest_only?: boolean; size?: string } | null
  // The PC has a "speed test only" button; here the model download is the speed test, so that request must not rent anything.
  if (body?.speedtest_only) return fail(409, 'On the site the model download is the speed test. Use Rent.')
  const known = JSON.parse((await kv(env, 'last_offers')) ?? '{}') as Record<string, [number, unknown]>
  const picked = body?.offer_key ? known[body.offer_key] : undefined
  if (!body?.offer_key || !picked) return fail(409, 'That offer is no longer listed.')
  // null, not undefined: the size's speed minimum applies. A rental for splat training gets the larger disk.
  const settings = await loadSettings(env, body.size ?? null, (await peekRentWish(env, userId)).purpose === 'studio')
  // Several machines may run at once (user, 2026-12-12); on the site's key no more than the ceiling.
  if (!own && (await siteKeyRentals(env)) >= settings.vast.max_site_machines)
    return fail(409, `${settings.vast.max_site_machines} machines are already running on the site's Vast key. Connect to one of them, or wait until one is destroyed.`)
  const type = body.offer_key.split(':')[0]
  const offer = await fresh(env, settings.vast, type, picked[0], picked[1])
  // "no longer on offer": the page then finds the next best machine and rents it by itself (user, 2026-12-12).
  if (!offer) return fail(409, 'That machine is no longer on offer.')

  // The gate: every limit, on the price Vast lists right now, immediately before spending.
  const rejections = evaluate(offer, settings.vast, await blocklist(env))
  if (rejections.length) return fail(409, 'That machine breaks a limit: ' + rejections.map((r) => `${r.limit} (is ${JSON.stringify(r.actual)}, allowed ${JSON.stringify(r.allowed)})`).join('; '))
  const estimate = estimatedSessionCost(offer, settings.vast)
  if (estimate > settings.lifecycle.budget_cap_usd) return fail(409, `Estimated session cost $${estimate.toFixed(2)} is above the cap of $${settings.lifecycle.budget_cap_usd.toFixed(2)}.`)
  const isBid = offerType(offer) === 'interruptible'
  if (isBid) return fail(409, 'Only on-demand machines are rented.')
  const bid = isBid ? Math.round(Number(offer.min_bid) * (1 + settings.vast.bid_margin) * 1e4) / 1e4 : null
  if (isBid && !(bid! > 0 && bid! <= settings.vast.max_bid_dph)) return fail(409, `The bid $${bid} is above the bid ceiling of $${settings.vast.max_bid_dph}.`)
  const me = await vast<{ credit?: number }>(env, 'GET', '/users/current/')
  if (!me.ok || !(Number(me.data?.credit) >= hourlyRate(offer))) return fail(409, 'The Vast balance is below one hour of this machine.')

  // What the machine is for (user, 2026-12-13): the (+) panel's "Rent a GPU for splat training" leaves a wish for the
  // next rental of this member (rentWish); without one it is for interviews.
  const purpose = await takeRentWish(env, userId)
  const reportKey = random()
  const label = `${LABEL}-${random(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`
  const made = await vast<{ success?: boolean; new_contract?: number }>(env, 'PUT', `/asks/${offer.id}/`, {
    image: IMAGE, disk: settings.vast.disk_gb, label, runtype: 'ssh_direct', onstart: ONSTART, cancel_unavail: true, ...(bid ? { price: bid } : {}),
    // No tunnel key of ours: the machine opens a throwaway tunnel of its own. MS_DUPLEX: the duplex ceiling chosen now, so
    // the machine starts that model's install and download at once, beside the face's (user, 2026-12-12).
    env: { MS_SITE: SITE, MS_REPORT_KEY: reportKey, MS_DUPLEX: settings.companion.max_duplex, MS_PURPOSE: purpose.purpose },
  })
  if (!made.ok || !made.data?.success || !made.data.new_contract) {
    // Taken by someone else between the check and the rent: worded so the page tries the next machine.
    if (/no_such_ask|no longer available|not available|unavailable/i.test(made.text)) return fail(409, 'That machine is no longer on offer.')
    return fail(502, `Vast did not create the machine: ${made.text}`)
  }
  const t = now()
  const details = JSON.stringify({
    gpu: offer.gpu_name, location: offer.geolocation, pricing: isBid ? 'interruptible' : 'on demand', download_usd_gb: offer.inet_down_cost ?? null, upload_usd_gb: offer.inet_up_cost ?? null,
    kind: 'companion', duplex: settings.companion.max_duplex, purpose, stage: 'starting', percent: null, machine_id: offer.machine_id, min_mbps: settings.vast.min_sustained_mbps, price_cap: isBid ? Math.min(settings.vast.max_dph_total, settings.vast.max_bid_dph) : settings.vast.max_dph_total,
  })
  // Whose machine it is, (for a member's own key) the key that can destroy it, and the renting device using it first.
  await env.DB.prepare(
    'INSERT OR REPLACE INTO midsentence_rentals (id, owner, own_key, report_key, dph, budget_usd, started_at, heartbeat_at, last_used_at, details, holder, holder_user, held_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
  )
    .bind(made.data.new_contract, userId, own ? await sealRentalKey(env, env.VAST_API_KEY!) : null, reportKey, hourlyRate(offer), settings.lifecycle.budget_cap_usd, t, t, t, details, await holderFor(userId), userId, t)
    .run()
  console.log('rented', made.data.new_contract, offer.gpu_name, offer.geolocation, hourlyRate(offer))
  return json(IDLE_STATUS)
}

// ---- the machine talks to the site ----------------------------------------------------------------------------------

const FILES: Record<string, string | ArrayBuffer> = { 'companion.sh': setupSh, 'bootpack.py': bootpackPy, 'watchdog.sh': watchdogSh, 'hosted_agent.sh': agentSh, 'interviewer.png': portraitPng }

const machineOf = (request: Request, env: Env): Promise<Rental | null> => rentalByReportKey(env, /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1])

/** Set-up files and progress reports. 410 tells a machine it is no longer wanted: its watchdog then destroys it. */
export async function machineRoute(path: string, request: Request, env: Env): Promise<Response> {
  const r = await machineOf(request, env)
  if (!r) return fail(410, 'This machine is not one of the site\'s rentals.')
  if (path === 'companion' && request.method === 'PUT') {
    // Its companion's throwaway tunnel and this run's token; back goes the duplex size chosen when it was rented.
    const b = (await request.json().catch(() => null)) as { url?: unknown; token?: unknown } | null
    const wrong = await registerCompanion(env, r, b?.url, b?.token)
    if (wrong) return fail(422, wrong)
    const d = JSON.parse(r.details || '{}') as { duplex?: string; purpose?: unknown }
    // purpose: what the card is for, as kept here; the machine follows it (a restart comes back the same).
    return json({ ok: true, max_duplex: d.duplex ?? (await loadSettings(env)).companion.max_duplex, purpose: purposeOf(d) })
  }
  if (path === 'purpose') return json(purposeOf(JSON.parse(r.details || '{}') as { purpose?: unknown })) // remote/companion.sh at start
  if (path.startsWith('xfer/')) return machineXfer(path.slice(5), request, env, r) // splat projects (splatxfer.ts)
  if (path === 'tunnel') {
    // One of the owner's own tunnels for this machine's companion (user, 2026-12-13); 404 when every one is in use.
    const s = await slotOf(env, r)
    return s ? new Response(JSON.stringify(s), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : fail(404, 'No tunnel is free')
  }
  if (path === 'file/face.jpg') {
    // The face the owner chose in the Interviewer tab, when there is one: the machine then animates it, not the built-in portrait.
    const own = await kv(env, 'face_jpg')
    return own ? new Response(Uint8Array.from(atob(own), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } }) : fail(404, 'No such file')
  }
  if (path === 'file/voice-sample') {
    // The chosen voice's sample, when the PC sent one: {id, title, audio: base64}. The machine copies the voice from it.
    const kept = await kv(env, 'voice_sample')
    return kept ? new Response(kept, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : fail(404, 'No such file')
  }
  if (path.startsWith('pack/')) return packFile(path.slice(5), request, env)
  if (path.startsWith('model/')) return modelFile(path.slice(6), request, env)
  if (path.startsWith('file/')) {
    const f = FILES[path.slice(5)]
    return f === undefined ? fail(404, 'No such file') : new Response(f, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } })
  }
  if (path !== 'report' || request.method !== 'POST') return fail(404, 'Not found')
  // bytes: everything the machine has received (its network counter; all downloads and installs run at once from the
  // start since 2026-12-12): the line's speed.
  // face_bytes: her face's alone, for the percentage (machines set up before 2026-12-12 send bytes only).
  // busy: splat training running there (user, 2026-12-13), which is use: the idle rule leaves the machine on meanwhile.
  const p = (await request.json().catch(() => ({}))) as { stage?: string; bytes?: number; face_bytes?: number; face?: string; detail?: string; busy?: string }
  const d = JSON.parse(r.details || '{}') as Record<string, unknown>
  const stage = String(p.stage ?? 'starting').slice(0, 60)
  const t = now()
  if (stage.startsWith('failed')) {
    // Its set-up gave up and will not try again: destroy it on this report, not when the set-up time runs out
    // (user, 2026-12-12: a failure must not keep billing; seen: "failed: weights" kept reporting for 40 minutes).
    // The host is not blocked: a set-up that fails is usually ours to fix (that one was our download command).
    await setupFailed(env, r, typeof p.detail === 'string' && p.detail.trim() ? `set-up ${stage}: ${p.detail.trim().slice(0, 240)}` : `set-up ${stage}`)
    return fail(410, 'Set-up failed; destroyed.')
  }
  if (stage === 'ready' && d.ready_at === undefined) d.ready_at = t // set-up reports count as use; a conversation is anything after this
  if (stage === 'ready') delete d.reloading_at
  else if (d.stage === 'ready') d.reloading_at = t // was ready, loading again: a restart, timed from now
  d.stage = stage
  d.percent = null
  if (typeof p.face === 'string' && p.face) d.face = p.face.slice(0, 60)
  // What is running right now, listed by the machine (user, 2026-12-12: "Installing" alone said too little).
  // Kept after ready too (user, 2026-12-12): the duplex voice model loads after her face, and the page must say so.
  d.detail = typeof p.detail !== 'string' ? null : p.detail.slice(0, 400) || null
  d.busy = typeof p.busy === 'string' && p.busy.trim() ? p.busy.trim().slice(0, 120) : null
  if (stage.startsWith('downloading') && typeof p.bytes === 'number') {
    const face = typeof p.face_bytes === 'number' ? p.face_bytes : p.bytes
    d.percent = Math.min(100, (face / MODEL_BYTES) * 100)
    // The download is the speed test: sustained rate since the download began, judged after a warm-up. Only for the first
    // set-up: after a restart ("Update this machine") the machine's byte counter starts again from zero, so the first
    // rental's starting point would read as a crawl and destroy a working machine.
    if (d.dl_t0 === undefined) Object.assign(d, { dl_t0: t, dl_b0: p.bytes })
    const seconds = t - Number(d.dl_t0)
    if (seconds >= WARMUP_S && d.ready_at === undefined) {
      d.mbps = Math.round(((p.bytes - Number(d.dl_b0)) * 8) / seconds / 1e6)
      if (Number(d.mbps) < Number(d.min_mbps ?? 0) && face < MODEL_BYTES * 0.97) {
        // The reason goes to the page like any other failure (user, 2026-12-12: the machine just vanished).
        const why = `download too slow: ${d.mbps} Mb/s, minimum ${d.min_mbps}`
        await env.DB.prepare('INSERT OR REPLACE INTO midsentence_blocklist (machine_id, mbps, at, location, gpu, reason) VALUES (?,?,?,?,?,?)').bind(Number(d.machine_id), Number(d.mbps), t, String(d.location ?? ''), String(d.gpu ?? ''), why).run()
        await kv(env, 'rental_failure', JSON.stringify({ reason: why, at: t, gpu: String(d.gpu ?? ''), location: String(d.location ?? '') }))
        await destroyRental(env, r, why)
        return fail(410, 'Too slow; destroyed.')
      }
    }
  }
  // Downloading and loading are not idleness: the idle rule starts counting once the model is ready.
  await env.DB.prepare(`UPDATE midsentence_rentals SET details = ?, heartbeat_at = ?${stage === 'ready' && !d.busy ? '' : ', last_used_at = ' + t} WHERE id = ?`).bind(JSON.stringify(d), t, r.id).run()
  return json({ ok: true })
}

/**
 * A rental that ended badly: the reason is kept for the page (shown for 30 minutes after), the host is kept out of later
 * searches, and the machine is destroyed.
 */
async function rentalFailed(env: Env, r: Rental, reason: string): Promise<void> {
  const d = JSON.parse(r.details || '{}') as { gpu?: string; location?: string; machine_id?: number }
  await kv(env, 'rental_failure', JSON.stringify({ reason, at: now(), gpu: d.gpu ?? '', location: d.location ?? '' }))
  if (d.machine_id) await env.DB.prepare('INSERT OR REPLACE INTO midsentence_blocklist (machine_id, mbps, at, location, gpu, reason) VALUES (?, 0, ?, ?, ?, ?)').bind(d.machine_id, now(), d.location ?? '', d.gpu ?? '', reason.slice(0, 200)).run()
  await destroyRental(env, r, reason)
}

/** A set-up that gave up: the reason is kept for the page and the machine destroyed, but its host is not blocked. */
async function setupFailed(env: Env, r: Rental, reason: string): Promise<void> {
  const d = JSON.parse(r.details || '{}') as { gpu?: string; location?: string }
  await kv(env, 'rental_failure', JSON.stringify({ reason, at: now(), gpu: d.gpu ?? '', location: d.location ?? '' }))
  await destroyRental(env, r, reason)
}

/** Why the last rental was destroyed by a fault, if that was in the last 30 minutes. */
export async function lastRentalFailure(env: Env): Promise<{ reason: string; at: number; gpu: string; location: string } | null> {
  const f = JSON.parse((await kv(env, 'rental_failure')) ?? 'null') as { reason: string; at: number; gpu: string; location: string } | null
  return f && now() - f.at < 30 * 60 ? f : null
}

/** While a new machine has not reported, the status page asks Vast at most once a minute instead of waiting for the schedule. */
export async function checkStarting(env: Env): Promise<void> {
  for (const r of await listRentals(env)) {
    if (r.heartbeat_at > r.started_at) continue
    const d = JSON.parse(r.details || '{}') as { vast_checked?: number }
    if (now() - (d.vast_checked ?? 0) >= 60) await enforceOne(env, r)
  }
}

/** Rules for the machines this site rented, run on the schedule: price as billed, set-up time, a machine that went quiet or vanished. */
export async function enforceRental(env: Env): Promise<void> {
  for (const r of await listRentals(env)) await enforceOne(env, r).catch((e) => console.error('rental check failed', r.id, e instanceof Error ? e.message : e))
}

async function enforceOne(env: Env, r: Rental): Promise<void> {
  const vastKey = await vastKeyOf(env, r)
  if (!vastKey) return
  env = { ...env, VAST_API_KEY: vastKey }
  const d = JSON.parse(r.details || '{}') as { stage?: string; price_cap?: number; vast_status?: string; vast_msg?: string; vast_checked?: number; ready_at?: number; reloading_at?: number; updating_at?: number }
  // "Update this machine" (machinepurpose.ts): a restart for new code is given longer, and Vast's brief "exited" meanwhile is not a failure.
  const updating = now() - (d.updating_at ?? 0) < UPDATE_MINUTES * 60
  const shown = await vast<{ instances?: { actual_status?: string; dph_total?: number; status_msg?: string | null } | null }>(env, 'GET', `/instances/${r.id}/`)
  const inst = shown.ok ? shown.data?.instances : undefined
  if (shown.ok && !inst) return void (await clearRental(env, r.id)) // gone (outbid, or destroyed elsewhere)
  // Until our set-up first reports, only Vast can say what is happening: keep its words for the page, and give up on a
  // host that cannot start the machine (seen 2026-12-12: an image that never began loading).
  const never = r.heartbeat_at <= r.started_at
  if (never && inst) {
    const status = String(inst.actual_status ?? ''), msg = String(inst.status_msg ?? '').slice(0, 300)
    await env.DB.prepare('UPDATE midsentence_rentals SET details = ? WHERE id = ?').bind(JSON.stringify({ ...d, vast_status: status, vast_msg: msg, vast_checked: now() }), r.id).run()
    if (/error|fail|unable|could not|cannot/i.test(msg)) return void (await rentalFailed(env, r, `Vast could not start the machine: ${msg}`))
    if (now() - r.started_at > START_MINUTES * 60) {
      return void (await rentalFailed(env, r, status === 'loading'
        ? `the host had not loaded the system image after ${START_MINUTES} minutes`
        : `the machine had not started after ${START_MINUTES} minutes (Vast says ${status || 'nothing'})`))
    }
  }
  if (inst && !updating && ['exited', 'unknown', 'offline'].includes(String(inst.actual_status))) return void (await rentalFailed(env, r, `the machine is ${inst.actual_status}`))
  if (inst && d.price_cap && Number(inst.dph_total) > d.price_cap * 1.001) return void (await destroyRental(env, r, `billing $${inst.dph_total}/h, above the cap`))
  if (d.stage !== 'ready' && d.ready_at !== undefined) {
    if (now() - (d.reloading_at ?? now()) > (updating ? UPDATE_MINUTES : RELOAD_MINUTES) * 60) return void (await destroyRental(env, r, `not ready again ${RELOAD_MINUTES} minutes after a restart (stuck at ${d.stage || 'starting'})`))
  } else if (d.stage !== 'ready' && now() - r.started_at > SETUP_MINUTES * 60) return void (await rentalFailed(env, r, `not ready after ${SETUP_MINUTES} minutes (stuck at ${d.stage || 'starting'})`))
  // A failed set-up is destroyed on its report; this catches one whose report was lost. Its reporter keeps running, so
  // waiting for it to go quiet (as before 2026-12-12) waited for the set-up time to run out.
  if (String(d.stage).startsWith('failed')) return void (await setupFailed(env, r, `set-up ${d.stage}`))
  if (now() - r.heartbeat_at > 15 * 60 && now() - r.started_at > 20 * 60) await destroyRental(env, r, 'the machine stopped reporting')
}

/** /api/vast/* and /api/config for the administrator: the same shapes the PC's screens already use. */
export async function vastRoute(path: string, request: Request, env: Env, who: { admin: boolean; operator?: boolean; userId: number }): Promise<Response> {
  try {
    if (path === '/api/config') {
      // The limits guard the owner's money and everyone's rentals: only the administrator changes them.
      if (request.method === 'PATCH') return who.admin ? await patchSettings(request, env) : fail(403, 'Only the administrator can change the limits.')
      return json(await loadSettings(env))
    }
    if (path === '/api/vast/status') return json(IDLE_STATUS)
    // What Vast says about the current rental (administrator): its state and last message, for when it has not reported yet.
    if (path === '/api/vast/machine' && who.admin) {
      const id = Number(new URL(request.url).searchParams.get('id'))
      const r = id ? await rentalById(env, id) : (await listRentals(env)).at(-1) ?? null
      if (!r) return json({ rented: false })
      const key = await vastKeyOf(env, r)
      if (!key) return fail(409, 'No Vast key is stored for this machine.')
      const shown = await vast<{ instances?: Record<string, unknown> | null }>({ ...env, VAST_API_KEY: key }, 'GET', `/instances/${r.id}/`)
      const i = shown.data?.instances ?? {}
      // The SSH address too (administrator only, user, 2026-12-12): to read a machine's own logs when it misbehaves.
      const pick = ['actual_status', 'intended_status', 'cur_state', 'status_msg', 'gpu_name', 'inet_down', 'disk_space', 'start_date', 'ssh_host', 'ssh_port', 'public_ipaddr']
      return json({ rented: true, since_s: now() - r.started_at, last_report_s: now() - r.heartbeat_at, vast: Object.fromEntries(pick.map((k) => [k, i[k] ?? null])) })
    }
    if (path.startsWith('/api/vast/blocklist/') && !who.admin) return fail(403, 'Only the administrator can do this.')
    let own = false
    if (!who.operator) {
      const pass = await rentKey(request, env)
      if (pass instanceof Response) return pass
      own = pass.own
      env = { ...env, VAST_API_KEY: pass.key }
    }
    if (path === '/api/vast/unlock' && request.method === 'POST') return await unlock(request, env)
    if (path === '/api/vast/offers') return await offers(env, new URL(request.url).searchParams.get('size'), who.userId)
    if (path === '/api/vast/history') return json((await env.DB.prepare('SELECT * FROM midsentence_price_history ORDER BY fetched_at DESC LIMIT 600').all()).results.reverse())
    if (path === '/api/vast/blocklist') return json(((await env.DB.prepare('SELECT machine_id, mbps, at, location, gpu, reason FROM midsentence_blocklist ORDER BY at DESC').all<{ machine_id: number; mbps: number; at: number; location: string | null; gpu: string | null; reason: string | null }>()).results ?? []).map((b) => ({ machine_id: b.machine_id, median_mbps: b.mbps, p10_mbps: b.mbps, reason: b.reason || 'model download too slow', location: b.location || '', gpu: b.gpu || '', created_at: new Date(b.at * 1000).toISOString() })))
    if (path.startsWith('/api/vast/blocklist/') && request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM midsentence_blocklist WHERE machine_id = ?').bind(Number(path.split('/').pop())).run()
      return json({ ok: true })
    }
    if (path === '/api/vast/rent' && request.method === 'POST') return await rent(request, env, own, who.userId)
    return fail(404, 'Not found')
  } catch (e) {
    console.log('vast route failed', path, String(e))
    return fail(502, e instanceof Error ? e.message : 'Vast did not answer.')
  }
}
