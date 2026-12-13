import { HERE } from '../interview/companion'

// The splat maker's requests (user, 2026-12-13): Splat Studio on the companion given the "Splat training" job. Through the
// site (/api/companion/splat/..., which relays to that companion); a page on the PC whose companion holds the job asks it
// directly instead (no tunnel, and the 20 MB splats come straight off the disk).

export type SplatClip = { id: string; state: string; detail: string; pct: number; action: string; motion: string; peek: string; video: string; used_in: number | null }
export type SplatRound = {
  n: number
  iters: number
  clips: number
  clip_ids: string[]
  opts: { hair?: string; full_frame?: boolean; mouth?: number }
  approved: boolean
  imported: boolean
  made?: number
  init: string
  cutouts?: string
  avatar: string
  previews: string
  metrics: Record<string, number>
  capture: { pct: number; says: string }
  train: { pct: number; says: string }
  log: string[]
}
export type SplatProject = {
  slug: string
  name: string
  step: string
  says: string
  error: string
  running: string
  note: string
  waiting: string
  run: boolean
  clips: SplatClip[]
  rounds: SplatRound[]
  used: string[]
  log?: string[]
}
export type SplatSettings = { free_card: boolean; gpu: string; free_gb: number | null; busy: [string, string] | null; waiting: [string, number] | null }

let base: Promise<string> | null = null
let baseAt = 0

/** Where the requests go: the PC's companion directly when it is the one with the splat job and it answers here. Asked
 *  again after a minute: the job moves to a rented GPU when one is rented for splat training, with no step on this page
 *  (user, 2026-12-14: the pill never showed for a rented GPU's cut-outs, since it kept asking the PC). */
function where(): Promise<string> {
  if (Date.now() - baseAt > 60_000) base = null
  base ??= ((baseAt = Date.now()), (async () => {
    const jobs = await fetch('/api/companion/jobs').then((r) => (r.ok ? (r.json() as Promise<{ jobs?: { splat?: string | null } }>) : null), () => null)
    if (jobs?.jobs?.splat && jobs.jobs.splat !== 'pc') return '/api/companion/splat/'
    const h = await fetch(`${HERE}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => (r.ok ? (r.json() as Promise<{ splat?: unknown }>) : null), () => null)
    return h?.splat ? `${HERE}/splat/` : '/api/companion/splat/'
  })())
  return base
}

/** Forgets where the requests go, after the splat job moved to another companion (Training on, in the splat maker). */
export function resetSplatTarget(): void {
  base = null
  for (const u of urls.values()) URL.revokeObjectURL(u)
  urls.clear()
}

export async function splatApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch((await where()) + path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = (await r.json().catch(() => ({}))) as T & { detail?: unknown; error?: unknown }
  if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : typeof d.error === 'string' ? d.error : `The splat trainer refused that (${r.status}).`)
  return d
}

/** A file of Splat Studio's (its paths start /files/...) as bytes. */
export async function splatBytes(file: string): Promise<ArrayBuffer> {
  const r = await fetch((await where()) + file.replace(/^\//, ''))
  if (!r.ok) throw new Error(`Could not load ${file.split('?')[0].split('/').pop()} (${r.status}).`)
  return r.arrayBuffer()
}

const urls = new Map<string, string>()
/** A file of Splat Studio's as an address an <img> or <video> can show (the companion answers only requests that name the
 *  page, which a picture's own request does not). Kept per path, so a list does not fetch the same file twice. */
export async function splatUrl(file: string, type: string): Promise<string> {
  const had = urls.get(file)
  if (had) return had
  const url = URL.createObjectURL(new Blob([await splatBytes(file)], { type }))
  urls.set(file, url)
  return url
}
