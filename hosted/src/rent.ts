// Renting from the site itself, so it works from a phone with the PC off.
//
// The administrator presses Rent on a machine. The Worker checks every limit again on a fresh copy of that machine's offer,
// creates the instance, and from then on the machine sets itself up: its start-up script fetches the set-up files from
// here (authorised by a random per-rental key), downloads the model, starts it behind the gate and the private tunnel, and
// reports progress every 20 seconds. The model download doubles as the speed test: a machine that downloads too slowly
// is destroyed and blocklisted. Idle and budget rules are enforced by live.ts on a schedule.
import type { Env } from './index'
import { clearRuntime, destroyRental, IDLE_MINUTES, loadRuntime, type Runtime } from './live'
import { annotate, estimatedSessionCost, evaluate, hourlyRate, offerKey, offerType, rank, type Limits, type Offer } from './offers'
import agentSh from '../../remote/hosted_agent.sh'
import gatePy from '../../remote/gate.py'
import setupSh from '../../remote/sophon_v2.sh'
import watchdogSh from '../../remote/watchdog.sh'
import faceSh from '../../remote/face.sh'
import faceWorkerPy from '../../avatar_worker/flashhead_worker.py'
import portraitPng from '../assets/interviewer.png'
import voiceWav from '../assets/clone_emmainterviewer.wav'

const VAST = 'https://console.vast.ai/api/v0'
const SITE = 'https://midsentence.joncastillo.dev'
const IMAGE = 'vastai/base-image:cuda-13.2.1-auto'
const LABEL = 'midsentence'
export const VOICE = 'clone_emmainterviewer'
export const MODEL_BYTES = 57.5e9 // what the machine downloads: the 29B model
const SETUP_MINUTES = 60 // a machine that is not ready by then is destroyed
const WARMUP_S = 90 // of downloading, before the speed is judged (the downloader starts with many small files)

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string) => json({ detail }, status)
const random = (bytes = 32) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')

// ---- limits ---------------------------------------------------------------------------------------------------

export type Settings = { vast: Limits & { min_sustained_mbps: number }; lifecycle: { budget_cap_usd: number; idle_minutes: number } }

/** config/default.yaml plus what the user set on 2026-12-11 (reliability 94%, bid ceiling $0.70, idle 30 minutes). */
const DEFAULTS: Settings = {
  vast: {
    gpu_names: ['RTX PRO 6000 WS', 'RTX PRO 6000 S', 'RTX PRO 6000 Max-Q'],
    min_gpu_ram_gb: 90,
    num_gpus: 1,
    pricing_mode: 'on_demand',
    max_dph_total: 1.2,
    bid_margin: 0.15,
    max_bid_dph: 0.7,
    max_storage_cost_gb_month: 0.3,
    max_download_cost_gb: 0.01,
    max_upload_cost_gb: 0.01,
    disk_gb: 150,
    min_reliability: 0.94,
    min_cuda: 13.0,
    min_host_inet_down_mbps: 500,
    preferred_regions: [],
    verified_only: true,
    planned_hours: 1,
    weights_gb: 57,
    min_sustained_mbps: 400,
  },
  lifecycle: { budget_cap_usd: 10, idle_minutes: IDLE_MINUTES },
}
/** What the page may change, each with the range it must stay inside. Nothing else is writable from the page. */
const WRITABLE: Record<string, Record<string, [number, number] | 'bool' | string[]>> = {
  vast: {
    max_dph_total: [0.05, 3], max_bid_dph: [0.05, 3], max_download_cost_gb: [0, 0.2], max_upload_cost_gb: [0, 0.2], max_storage_cost_gb_month: [0, 5],
    min_reliability: [0.5, 1], min_host_inet_down_mbps: [0, 10000], min_sustained_mbps: [50, 10000], verified_only: 'bool', pricing_mode: ['on_demand', 'interruptible'],
  },
  lifecycle: { budget_cap_usd: [0.5, 50], idle_minutes: [5, 240] },
}

async function kv(env: Env, key: string, value?: string): Promise<string | null> {
  if (value !== undefined) {
    await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, value).run()
    return value
  }
  return (await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null
}

export async function loadSettings(env: Env): Promise<Settings> {
  const saved = JSON.parse((await kv(env, 'settings')) ?? '{}') as Partial<Record<keyof Settings, Record<string, unknown>>>
  return { vast: { ...DEFAULTS.vast, ...saved.vast }, lifecycle: { ...DEFAULTS.lifecycle, ...saved.lifecycle } } as Settings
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

/** One look at the market: both kinds of offer, each tagged with the search it came from (Vast's own is_bid is unreliable). */
async function search(env: Env, limits: Limits): Promise<Offer[]> {
  const looks = await Promise.all(
    (['ondemand', 'bid'] as const).map(async (type) => {
      const r = await vast<{ offers?: Offer[] | Offer }>(env, 'POST', '/bundles/', {
        type, limit: 500, gpu_name: { in: limits.gpu_names }, num_gpus: { eq: limits.num_gpus }, gpu_ram: { gte: Math.floor(limits.min_gpu_ram_gb * 1000) },
        verified: { in: [true, false] }, rentable: { eq: true }, order: [['dph_total', 'asc']],
      })
      if (!r.ok) throw new Error(`Vast search failed (${r.status})`)
      const offers = r.data?.offers ?? []
      return (Array.isArray(offers) ? offers : [offers]).map((o) => ({ ...o, _type: type === 'bid' ? 'interruptible' : 'on_demand' }))
    }),
  )
  return looks.flat()
}

async function blocklist(env: Env): Promise<Set<number>> {
  return new Set(((await env.DB.prepare('SELECT machine_id FROM midsentence_blocklist').all<{ machine_id: number }>()).results ?? []).map((r) => r.machine_id))
}

async function offers(env: Env): Promise<Response> {
  const settings = await loadSettings(env)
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
# MidSentence: this machine sets itself up and reports to the site. No account key is on this machine.
env | grep -E '^(CONTAINER_|VAST_|GPU_COUNT|PUBLIC_IPADDR)' >> /etc/environment
D=/root/midsentence; mkdir -p $D/voices /workspace; cd $D; touch /tmp/midsentence_heartbeat
get() { for i in 1 2 3 4 5; do curl -fsS -m 60 -H "Authorization: Bearer $MS_REPORT_KEY" "$MS_SITE/api/machine/file/$1" -o "$2" && return 0; sleep 5; done; return 1; }
get sophon_v2.sh sophon_v2.sh; get gate.py gate.py; get face.sh face.sh; get flashhead_worker.py flashhead_worker.py; get interviewer.png interviewer.png; get watchdog.sh watchdog.sh; get hosted_agent.sh hosted_agent.sh; get voice.wav voices/${VOICE}.wav
nohup bash watchdog.sh 10 > watchdog.log 2>&1 < /dev/null &
nohup bash hosted_agent.sh > agent.log 2>&1 < /dev/null &
nohup bash sophon_v2.sh > setup.log 2>&1 < /dev/null &
`

async function rent(request: Request, env: Env): Promise<Response> {
  if (!env.VAST_API_KEY || !env.TUNNEL_TOKEN) return fail(503, 'Renting is not set up on the site (a key is missing).')
  if (await loadRuntime(env)) return fail(409, 'A machine is already rented. Destroy it first.')
  const body = (await request.json().catch(() => null)) as { offer_key?: string; speedtest_only?: boolean } | null
  // The PC has a "speed test only" button; here the model download is the speed test, so that request must not rent anything.
  if (body?.speedtest_only) return fail(409, 'On the site the model download is the speed test. Use Rent.')
  const known = JSON.parse((await kv(env, 'last_offers')) ?? '{}') as Record<string, [number, unknown]>
  const picked = body?.offer_key ? known[body.offer_key] : undefined
  if (!body?.offer_key || !picked) return fail(409, 'That offer is no longer listed. Refresh the offers.')
  const settings = await loadSettings(env)
  const type = body.offer_key.split(':')[0]
  const offer = await fresh(env, settings.vast, type, picked[0], picked[1])
  if (!offer) return fail(409, 'That machine is no longer on offer. Refresh and pick another.')

  // The gate: every limit, on the price Vast lists right now, immediately before spending.
  const rejections = evaluate(offer, settings.vast, await blocklist(env))
  if (rejections.length) return fail(409, 'That machine breaks a limit: ' + rejections.map((r) => `${r.limit} (is ${JSON.stringify(r.actual)}, allowed ${JSON.stringify(r.allowed)})`).join('; '))
  const estimate = estimatedSessionCost(offer, settings.vast)
  if (estimate > settings.lifecycle.budget_cap_usd) return fail(409, `Estimated session cost $${estimate.toFixed(2)} is above the cap of $${settings.lifecycle.budget_cap_usd.toFixed(2)}.`)
  const isBid = offerType(offer) === 'interruptible'
  const bid = isBid ? Math.round(Number(offer.min_bid) * (1 + settings.vast.bid_margin) * 1e4) / 1e4 : null
  if (isBid && !(bid! > 0 && bid! <= settings.vast.max_bid_dph)) return fail(409, `The bid $${bid} is above the bid ceiling of $${settings.vast.max_bid_dph}.`)
  const me = await vast<{ credit?: number }>(env, 'GET', '/users/current/')
  if (!me.ok || !(Number(me.data?.credit) >= hourlyRate(offer))) return fail(409, 'The Vast balance is below one hour of this machine.')

  const gate = random()
  const reportKey = random()
  const label = `${LABEL}-${random(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`
  const made = await vast<{ success?: boolean; new_contract?: number }>(env, 'PUT', `/asks/${offer.id}/`, {
    image: IMAGE, disk: settings.vast.disk_gb, label, runtype: 'ssh_direct', onstart: ONSTART, cancel_unavail: true, ...(bid ? { price: bid } : {}),
    env: { MS_SITE: SITE, MS_REPORT_KEY: reportKey, GATE_TOKEN: gate, TUNNEL_TOKEN: env.TUNNEL_TOKEN },
  })
  if (!made.ok || !made.data?.success || !made.data.new_contract) return fail(502, `Vast did not create the machine: ${made.text}`)
  const t = now()
  const details = JSON.stringify({
    gpu: offer.gpu_name, location: offer.geolocation, pricing: isBid ? 'interruptible' : 'on demand', download_usd_gb: offer.inet_down_cost ?? null, upload_usd_gb: offer.inet_up_cost ?? null,
    stage: 'starting', percent: null, machine_id: offer.machine_id, min_mbps: settings.vast.min_sustained_mbps, price_cap: isBid ? Math.min(settings.vast.max_dph_total, settings.vast.max_bid_dph) : settings.vast.max_dph_total,
  })
  await env.DB.prepare(
    'INSERT OR REPLACE INTO midsentence_runtime (id, url, token, model, voice, instance_id, dph, budget_usd, started_at, heartbeat_at, last_used_at, details, report_key) VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?)',
  )
    .bind('tunnel', gate, 'Sophon-Realtime v2 29B', VOICE, made.data.new_contract, hourlyRate(offer), settings.lifecycle.budget_cap_usd, t, t, t, details, reportKey)
    .run()
  console.log('rented', made.data.new_contract, offer.gpu_name, offer.geolocation, hourlyRate(offer))
  return json(IDLE_STATUS)
}

// ---- the machine talks to the site ----------------------------------------------------------------------------------

const FILES: Record<string, string | ArrayBuffer> = { 'sophon_v2.sh': setupSh, 'gate.py': gatePy, 'watchdog.sh': watchdogSh, 'hosted_agent.sh': agentSh, 'voice.wav': voiceWav, 'face.sh': faceSh, 'flashhead_worker.py': faceWorkerPy, 'interviewer.png': portraitPng }

async function machineOf(request: Request, env: Env): Promise<Runtime | null> {
  const key = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  const r = await loadRuntime(env)
  return r && key && r.report_key && key.length === r.report_key.length && key === r.report_key ? r : null
}

/** Set-up files and progress reports. 410 tells a machine it is no longer wanted: its watchdog then destroys it. */
export async function machineRoute(path: string, request: Request, env: Env): Promise<Response> {
  const r = await machineOf(request, env)
  if (!r) return fail(410, 'This machine is not the current rental.')
  if (path.startsWith('file/')) {
    const f = FILES[path.slice(5)]
    return f === undefined ? fail(404, 'No such file') : new Response(f, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } })
  }
  if (path !== 'report' || request.method !== 'POST') return fail(404, 'Not found')
  const p = (await request.json().catch(() => ({}))) as { stage?: string; bytes?: number; face?: string }
  const d = JSON.parse(r.details || '{}') as Record<string, unknown>
  const stage = String(p.stage ?? 'starting').slice(0, 60)
  const t = now()
  if (stage === 'ready' && d.ready_at === undefined) d.ready_at = t // set-up reports count as use; a conversation is anything after this
  d.stage = stage
  d.percent = null
  if (typeof p.face === 'string' && p.face) d.face = p.face.slice(0, 60)
  if (stage.startsWith('downloading') && typeof p.bytes === 'number') {
    d.percent = Math.min(100, (p.bytes / MODEL_BYTES) * 100)
    // The download is the speed test: sustained rate since the download began, judged after a warm-up.
    if (d.dl_t0 === undefined) Object.assign(d, { dl_t0: t, dl_b0: p.bytes })
    const seconds = t - Number(d.dl_t0)
    if (seconds >= WARMUP_S) {
      d.mbps = Math.round(((p.bytes - Number(d.dl_b0)) * 8) / seconds / 1e6)
      if (Number(d.mbps) < Number(d.min_mbps ?? 0) && p.bytes < MODEL_BYTES * 0.97) {
        await env.DB.prepare('INSERT OR REPLACE INTO midsentence_blocklist (machine_id, mbps, at) VALUES (?,?,?)').bind(Number(d.machine_id), Number(d.mbps), t).run()
        await destroyRental(env, `download too slow: ${d.mbps} Mb/s, minimum ${d.min_mbps}`)
        return fail(410, 'Too slow; destroyed.')
      }
    }
  }
  // Downloading and loading are not idleness: the idle rule starts counting once the model is ready.
  await env.DB.prepare(`UPDATE midsentence_runtime SET details = ?, heartbeat_at = ?${stage === 'ready' ? '' : ', last_used_at = ' + t} WHERE id = 1`).bind(JSON.stringify(d), t).run()
  return json({ ok: true })
}

/** Rules for a machine this site rented, run on the schedule: price as billed, set-up time, a machine that went quiet or vanished. */
export async function enforceRental(env: Env): Promise<void> {
  const r = await loadRuntime(env)
  if (!r || !r.report_key || !env.VAST_API_KEY) return
  const d = JSON.parse(r.details || '{}') as { stage?: string; price_cap?: number }
  const shown = await vast<{ instances?: { actual_status?: string; dph_total?: number } | null }>(env, 'GET', `/instances/${r.instance_id}/`)
  const inst = shown.ok ? shown.data?.instances : undefined
  if (shown.ok && !inst) return void (await clearRuntime(env)) // gone (outbid, or destroyed elsewhere)
  if (inst && ['exited', 'unknown', 'offline'].includes(String(inst.actual_status))) return void (await destroyRental(env, `machine is ${inst.actual_status}`))
  if (inst && d.price_cap && Number(inst.dph_total) > d.price_cap * 1.001) return void (await destroyRental(env, `billing $${inst.dph_total}/h, above the cap`))
  if (d.stage !== 'ready' && now() - r.started_at > SETUP_MINUTES * 60) return void (await destroyRental(env, `not ready after ${SETUP_MINUTES} minutes`))
  if (String(d.stage).startsWith('failed') && now() - r.heartbeat_at > 60) return void (await destroyRental(env, String(d.stage)))
  if (now() - r.heartbeat_at > 15 * 60 && now() - r.started_at > 20 * 60) await destroyRental(env, 'the machine stopped reporting')
}

/** /api/vast/* and /api/config for the administrator: the same shapes the PC's screens already use. */
export async function vastRoute(path: string, request: Request, env: Env): Promise<Response> {
  try {
    if (path === '/api/config') return request.method === 'PATCH' ? await patchSettings(request, env) : json(await loadSettings(env))
    if (path === '/api/vast/offers') return await offers(env)
    if (path === '/api/vast/history') return json((await env.DB.prepare('SELECT * FROM midsentence_price_history ORDER BY fetched_at DESC LIMIT 600').all()).results.reverse())
    if (path === '/api/vast/blocklist') return json(((await env.DB.prepare('SELECT machine_id, mbps, at FROM midsentence_blocklist').all<{ machine_id: number; mbps: number; at: number }>()).results ?? []).map((b) => ({ machine_id: b.machine_id, median_mbps: b.mbps, p10_mbps: b.mbps, reason: 'model download too slow', created_at: new Date(b.at * 1000).toISOString() })))
    if (path.startsWith('/api/vast/blocklist/') && request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM midsentence_blocklist WHERE machine_id = ?').bind(Number(path.split('/').pop())).run()
      return json({ ok: true })
    }
    if (path === '/api/vast/status') return json(IDLE_STATUS)
    if (path === '/api/vast/rent' && request.method === 'POST') return await rent(request, env)
    return fail(404, 'Not found')
  } catch (e) {
    console.log('vast route failed', path, String(e))
    return fail(502, e instanceof Error ? e.message : 'Vast did not answer.')
  }
}
