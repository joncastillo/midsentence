// Splat projects carried between the owner's PC and a rented machine (user, 2026-12-13: "id like to rent one for training
// splat"), through this Worker and our private bucket (BOOT, under xfer/<id>/, never served by /api/machine/pack/).
//
//   send:  the PC packs the project (backend/midsentence/splatsync.py bundle) and uploads it here in parts; the machine is
//          told, downloads it with its rental key and places it (receive), and its Splat Studio carries on with it.
//   fetch: the machine packs its trained rounds (results) and uploads them; the PC downloads them and adds them to its own
//          copy of the project (merge), where the Interviewer tab's splat and its scores then are.
//
// Who may do what: the page (administrator) starts a transfer; the PC companion speaks with the operator key, the machine
// with its rental key and only for a transfer made for that machine; each side may only upload what it sends and
// download what it receives. The object is deleted as soon as the other side has placed it, or when it fails, and the
// schedule deletes anything older than a day.
import type { Env } from './index'
import { isOperator } from './live'
import { atRental, pcCompanion, purposeOf } from './companion'
import { serveObject } from './machinefiles'
import { xferRefusal } from './purpose'
import { destroyRental, listRentals, rentalById, rentalHeldBy, touchRental, type Rental } from './rentals'

const KEEP_S = 86400 // a transfer's record and object live a day at most
const PART_MAX = 50 * 1024 * 1024 // a part is 32 MB (splatsync.PART); a Worker request body may be 100 MB
const TOTAL_MAX = 4.5 * 1024 ** 3
const PROJECT = /^[a-z0-9_]{1,60}$/
const ID = /^[0-9a-f]{32}$/

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string) => json({ detail }, status)

type Way = 'send' | 'fetch'
export type Xfer = {
  id: string
  rental: number
  project: string
  way: Way
  state: 'asked' | 'packing' | 'uploading' | 'sent' | 'downloading' | 'placing' | 'received' | 'failed'
  done: number
  total: number
  bytes: number
  sha256: string
  note: string
  at: number
  updated: number
  result?: Record<string, unknown>
}
const kindOf = (x: Xfer) => (x.way === 'send' ? 'bundle' : 'results')
const objectKey = (x: Xfer) => `xfer/${x.id}/${kindOf(x)}.tar`
const recKey = (id: string) => `splatxfer:${id}`

async function load(env: Env, id: string): Promise<Xfer | null> {
  if (!ID.test(id)) return null
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(recKey(id)).first<{ value: string }>()
  return row ? (JSON.parse(row.value) as Xfer) : null
}
async function save(env: Env, x: Xfer): Promise<void> {
  x.updated = now()
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(recKey(x.id), JSON.stringify(x)).run()
}
async function all(env: Env): Promise<Xfer[]> {
  const rows = (await env.DB.prepare("SELECT value FROM midsentence_settings WHERE key LIKE 'splatxfer:%'").all<{ value: string }>()).results ?? []
  return rows.map((r) => JSON.parse(r.value) as Xfer).sort((a, b) => b.at - a.at)
}
const finished = (x: Xfer) => x.state === 'received' || x.state === 'failed'

/** The companion on the side that sends (`upload`) or receives a transfer. */
async function side(env: Env, x: Xfer, upload: boolean) {
  const machineSends = x.way === 'fetch'
  if (upload === machineSends) {
    const r = await rentalById(env, x.rental)
    return r ? atRental(env, r) : null
  }
  return pcCompanion(env)
}

async function kick(env: Env, x: Xfer, upload: boolean): Promise<string | null> {
  const to = await side(env, x, upload)
  if (!to) return upload === (x.way === 'fetch') ? 'The rented machine is gone.' : 'The PC companion is not running.'
  try {
    const r = await to.fetch(`/splat/xfer/${upload ? 'upload' : 'download'}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ id: x.id, project: x.project, kind: kindOf(x), sha256: x.sha256 }),
    })
    if (r.ok) return null
    const said = (await r.json().catch(() => null)) as { detail?: unknown } | null
    return r.status === 404 ? 'That companion is too old for splat projects (update it first).' : typeof said?.detail === 'string' ? said.detail : `The companion answered ${r.status}.`
  } catch {
    return 'The companion did not answer.'
  }
}

async function failed(env: Env, x: Xfer, why: string): Promise<void> {
  x.state = 'failed'
  x.note = why.slice(0, 300)
  await save(env, x)
  if (env.BOOT) await env.BOOT.delete(objectKey(x)).catch(() => null)
}

/**
 * The two companions' side: `<id>/progress`, `<id>/<kind>.tar` (?op=create|part|complete to upload, GET to download),
 * `<id>/sent`, `<id>/received`, `<id>/failed`. `machine` is the rental asking (its key checked), else the PC (operator key).
 */
async function sideRoute(path: string, request: Request, env: Env, machine: Rental | null): Promise<Response> {
  if (!env.BOOT) return fail(503, 'The bucket is not set up.')
  const m = /^([0-9a-f]{32})\/(progress|sent|received|failed|(bundle|results)\.tar)$/.exec(path)
  if (!m) return fail(404, 'Not found')
  const x = await load(env, m[1])
  if (!x) return fail(404, 'No such transfer.')
  if (machine && x.rental !== machine.id) return fail(403, 'That transfer is not for this machine.')
  const sends = machine ? x.way === 'fetch' : x.way === 'send' // whether the side asking is the one that uploads
  const op = m[2]
  if (machine) await touchRental(env, machine.id) // carrying a project is use
  if (finished(x) && op !== 'failed') return fail(410, x.state === 'failed' ? `That transfer failed: ${x.note}` : 'That transfer is finished.')
  if (op === 'progress' && request.method === 'POST') {
    const b = ((await request.json().catch(() => null)) ?? {}) as { state?: unknown; done?: unknown; total?: unknown }
    const allowed = sends ? ['packing', 'uploading'] : ['downloading', 'placing']
    if (typeof b.state === 'string' && allowed.includes(b.state)) x.state = b.state as Xfer['state']
    if (Number.isFinite(Number(b.done))) x.done = Math.max(0, Number(b.done))
    if (Number.isFinite(Number(b.total))) x.total = Math.max(0, Number(b.total))
    await save(env, x)
    return json({ ok: true })
  }
  if (op === 'failed' && request.method === 'POST') {
    const b = ((await request.json().catch(() => null)) ?? {}) as { why?: unknown }
    await failed(env, x, typeof b.why === 'string' ? b.why : 'The companion gave up.')
    return json({ ok: true })
  }
  if (op === 'sent' && request.method === 'POST') {
    const no = xferRefusal(x.way, !!machine, 'sent')
    if (no) return fail(403, no)
    const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const head = await env.BOOT.head(objectKey(x))
    if (!head) return fail(409, 'Nothing was uploaded.')
    x.bytes = head.size
    x.sha256 = typeof b.sha256 === 'string' && /^[0-9a-f]{64}$/.test(b.sha256) ? b.sha256 : ''
    x.state = 'sent'
    x.done = x.total = head.size
    x.result = { clips: b.clips, rounds: b.rounds, trained: b.trained }
    await save(env, x)
    const why = await kick(env, x, false) // the other side downloads it now
    if (why) await failed(env, x, why)
    return json({ ok: true })
  }
  if (op === 'received' && request.method === 'POST') {
    const no = xferRefusal(x.way, !!machine, 'received')
    if (no) return fail(403, no)
    const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    x.state = 'received'
    x.result = { ...x.result, ...b }
    await save(env, x)
    await env.BOOT.delete(objectKey(x)) // placed: the bucket keeps no copy
    return json({ ok: true })
  }
  if (m[3]) {
    if (m[3] !== kindOf(x)) return fail(404, 'Not found')
    const key = objectKey(x)
    if (request.method === 'GET' || request.method === 'HEAD') {
      const no = xferRefusal(x.way, !!machine, 'download')
      if (no) return fail(403, no)
      return serveObject(env.BOOT, key, request)
    }
    const no = xferRefusal(x.way, !!machine, 'upload')
    if (no) return fail(403, no)
    const q = new URL(request.url).searchParams
    const opn = q.get('op')
    if (opn === 'create' && request.method === 'POST') {
      const up = await env.BOOT.createMultipartUpload(key)
      x.state = 'uploading'
      await save(env, x)
      return json({ upload: up.uploadId })
    }
    const uploadId = q.get('upload') ?? ''
    if (!uploadId) return fail(422, 'upload is required')
    const up = env.BOOT.resumeMultipartUpload(key, uploadId)
    if (opn === 'part' && request.method === 'PUT') {
      const n = Number(q.get('n'))
      const size = Number(request.headers.get('Content-Length') ?? NaN)
      if (!(n >= 1 && n <= 10000) || !(size > 0 && size <= PART_MAX) || !request.body) return fail(422, 'A part of at most 50 MB, numbered from 1, is expected.')
      if (n * PART_MAX > TOTAL_MAX + PART_MAX) return fail(413, 'The project is too large.')
      const part = await up.uploadPart(n, request.body)
      return json({ partNumber: part.partNumber, etag: part.etag })
    }
    if (opn === 'complete' && request.method === 'POST') {
      const b = ((await request.json().catch(() => null)) ?? {}) as { parts?: { partNumber: number; etag: string }[] }
      if (!Array.isArray(b.parts) || !b.parts.length) return fail(422, 'parts is required')
      await up.complete(b.parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })))
      return json({ ok: true })
    }
    return fail(405, 'Method not allowed')
  }
  return fail(405, 'Method not allowed')
}

/** /api/machine/xfer/... (the caller found the rental by its key). */
export const machineXfer = (path: string, request: Request, env: Env, r: Rental) => sideRoute(path, request, env, r)

/** /api/splatxfer/... for the owner's PC companion (operator key). */
export function pcXfer(path: string, request: Request, env: Env): Promise<Response> | Response {
  if (!isOperator(request, env)) return fail(403, 'Not allowed')
  return sideRoute(path, request, env, null)
}

/** The rented machine set to train splats for this member: the one it holds when that is for Studio, else any for Studio. */
async function studioMachine(env: Env, holder: string, id?: number): Promise<Rental | null> {
  const studio = (r: Rental | null) => !!r && purposeOf(JSON.parse(r.details || '{}') as { purpose?: unknown }).purpose === 'studio'
  if (id) {
    const r = await rentalById(env, id)
    return studio(r) ? r : null
  }
  const held = await rentalHeldBy(env, holder)
  if (studio(held)) return held
  return (await listRentals(env)).find((r) => studio(r)) ?? null
}

/**
 * /api/splat/transfer for the page (administrator). GET: the recent transfers, the Studio machine, and the PC's projects
 * (to choose what to send). POST {way: send|fetch, project, rental?}: starts one.
 */
export async function transferRoute(request: Request, env: Env, who: { holder: string; isAdmin: boolean }): Promise<Response> {
  if (!who.isAdmin) return fail(403, 'Only the administrator makes splats.')
  if (!env.BOOT) return fail(503, 'The bucket is not set up.')
  if (request.method === 'GET') {
    const machine = await studioMachine(env, who.holder)
    const d = machine ? (JSON.parse(machine.details || '{}') as { gpu?: string; location?: string }) : null
    let pcProjects: unknown = null
    const pc = await pcCompanion(env)
    if (pc && new URL(request.url).searchParams.get('pc') === '1') {
      pcProjects = await pc.fetch('/splat/api/projects', { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null), () => null)
    }
    const recent = (await all(env)).filter((x) => now() - x.at < KEEP_S).slice(0, 12)
    return json({ machine: machine ? { id: machine.id, gpu: d?.gpu ?? null, location: d?.location ?? null } : null, pc: !!pc, pc_projects: pcProjects, transfers: recent })
  }
  if (request.method !== 'POST') return fail(405, 'Method not allowed')
  const b = ((await request.json().catch(() => null)) ?? {}) as { way?: unknown; project?: unknown; rental?: unknown }
  const way: Way | null = b.way === 'send' || b.way === 'fetch' ? b.way : null
  if (!way || typeof b.project !== 'string' || !PROJECT.test(b.project)) return fail(422, 'way (send or fetch) and a project are required.')
  const machine = await studioMachine(env, who.holder, Number(b.rental) || undefined)
  if (!machine) return fail(409, 'No rented GPU is set to Studio. Switch one to Studio in its details first.')
  const made = await startXfer(env, machine, way, b.project)
  return typeof made === 'string' ? fail(409, made) : json({ ok: true, transfer: made })
}

/** Starts a transfer; a string says why it could not. Used by the page and by the finish-and-destroy job below. */
async function startXfer(env: Env, machine: Rental, way: Way, project: string): Promise<Xfer | string> {
  if (!(await pcCompanion(env))) return 'The PC companion is not running: the project lives on the PC.'
  const busy = (await all(env)).find((x) => x.project === project && !finished(x) && now() - x.updated < 1800)
  if (busy) return `${project} is already being carried (${busy.state}).`
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((v) => v.toString(16).padStart(2, '0')).join('')
  const x: Xfer = { id, rental: machine.id, project, way, state: 'asked', done: 0, total: 0, bytes: 0, sha256: '', note: '', at: now(), updated: now() }
  await save(env, x)
  await touchRental(env, machine.id)
  const why = await kick(env, x, true)
  if (why) {
    await failed(env, x, why)
    return why
  }
  return x
}

// Destroy the rented GPU when training is done (user, 2026-12-13: "a checkmark under generate splat to auto destroy vast
// when done training"). Kept in the rental's details as `finish`. The schedule watches the machine's report: once training
// has run (`busy`) and stopped, it brings the trained rounds to the PC, and destroys the machine only after they have
// arrived there; a bring-back that fails is tried three times, then the machine is left (the idle rule as usual) and the
// page says why, so a training is never lost to the destroy.
type Finish = { project: string; on_at: number; seen_busy?: boolean; xfer?: string; tries?: number; note?: string }
// The machine reports what Splat Studio is doing as "splat training: <project> (<step>)": only the step `train` counts.
// The cut-out (`capture`) also shows as busy, and after it the machine waits for the cut-outs to be approved: not done.
const training = (busy: string | null | undefined) => !!busy && /\(train\)\s*$/.test(busy)
const finishOf = (r: Rental): Finish | null => ((JSON.parse(r.details || '{}') as { finish?: Finish | null }).finish ?? null)
async function saveFinish(env: Env, id: number, f: Finish | null): Promise<void> {
  await env.DB.prepare("UPDATE midsentence_rentals SET details = json_set(details, '$.finish', json(?)) WHERE id = ?").bind(JSON.stringify(f), id).run()
}

/** POST /api/splat/finish {rental, project, on}: the page's checkbox. GET ?rental=: its state. */
export async function finishRoute(request: Request, env: Env, who: { holder: string; isAdmin: boolean }): Promise<Response> {
  if (!who.isAdmin) return fail(403, 'Only the administrator makes splats.')
  if (request.method === 'GET') {
    const r = await rentalById(env, Number(new URL(request.url).searchParams.get('rental')))
    return json({ finish: r ? finishOf(r) : null })
  }
  if (request.method !== 'POST') return fail(405, 'Method not allowed')
  const b = ((await request.json().catch(() => null)) ?? {}) as { rental?: unknown; project?: unknown; on?: unknown }
  const machine = await studioMachine(env, who.holder, Number(b.rental) || undefined)
  if (!machine) return fail(409, 'No rented GPU is set to Studio.')
  if (b.on !== true) {
    await saveFinish(env, machine.id, null)
    return json({ finish: null })
  }
  if (typeof b.project !== 'string' || !PROJECT.test(b.project)) return fail(422, 'Which project?')
  const f: Finish = { project: b.project, on_at: now(), seen_busy: training((JSON.parse(machine.details || '{}') as { busy?: string | null }).busy) }
  await saveFinish(env, machine.id, f)
  return json({ finish: f })
}

/** The schedule's part: each rental with `finish` set moves one step (see above). */
export async function finishTrainings(env: Env): Promise<void> {
  for (const r of await listRentals(env)) {
    const f = finishOf(r)
    if (!f) continue
    const d = JSON.parse(r.details || '{}') as { busy?: string | null; stage?: string }
    if (training(d.busy)) {
      if (!f.seen_busy) await saveFinish(env, r.id, { ...f, seen_busy: true, note: '' })
      continue
    }
    if (d.busy) continue // the cut-out or another step: not done
    if (!f.seen_busy) continue // training has not started yet
    const x = f.xfer ? await load(env, f.xfer) : null
    if (x?.state === 'received') {
      console.log('training done and brought to the PC; destroying', r.id)
      await destroyRental(env, r, `splat training done; ${f.project} brought to the PC`)
      continue
    }
    if (x && !finished(x)) continue // bringing it back
    const tries = (f.tries ?? 0) + (x?.state === 'failed' ? 1 : 0)
    if (tries >= 3) {
      if (!f.note) await saveFinish(env, r.id, { ...f, tries, note: `The results could not be brought to the PC (${x?.note || 'no answer'}), so the machine was not destroyed.` })
      continue
    }
    const made = await startXfer(env, r, 'fetch', f.project)
    await saveFinish(env, r.id, typeof made === 'string' ? { ...f, tries: tries + 1, xfer: undefined, note: made } : { ...f, tries, xfer: made.id, note: '' })
  }
}

/** The schedule: transfers and their objects older than a day go (a side that vanished halfway leaves nothing behind). */
export async function sweepTransfers(env: Env): Promise<void> {
  if (!env.BOOT) return
  for (const x of await all(env)) {
    if (now() - x.at < KEEP_S) continue
    await env.BOOT.delete(objectKey(x)).catch(() => null)
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(recKey(x.id)).run()
  }
  const listed = await env.BOOT.list({ prefix: 'xfer/', limit: 200 })
  const old = listed.objects.filter((o) => Date.now() - o.uploaded.getTime() > KEEP_S * 1000).map((o) => o.key)
  if (old.length) await env.BOOT.delete(old)
}
