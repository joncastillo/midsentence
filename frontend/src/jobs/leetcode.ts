import { useEffect, useState, useSyncExternalStore } from 'react'
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import type { LeetSet } from '../practice/technical/leetcode'

// Collecting a company's LeetCode problems (user, 2026-12-25). The MidSentence Jobs extension reads them in this Chrome's own
// signed-in LeetCode; the page then keeps them with the job (hosted/src/leetcode.ts). It lives outside any screen, so
// leaving the job does not stop it. Only the page itself must stay open.
export type Choice = { name: string; slug: string; questionCount: number }
type Fetching = { step: string; error: string; note: string; choices: Choice[] }
type Kept = { name: string; at: string } | null
type Answer = { set?: LeetSet; here?: { name: string; slug: string }; error?: string; name?: string; count?: number; choices?: Choice[] }
let state: Record<number, Fetching> = {}
let here: string[] = [] // the companies whose problems the site already has, no older than three months
const seen = new Set<() => void>()
const put = (id: number, f: Partial<Fetching>) => { state = { ...state, [id]: { step: '', error: '', note: '', choices: [], ...f } }; seen.forEach((g) => g()) }
const path = (id: number) => `/api/applications/${id}/leetcode`

/** What is being collected for a job, and what is kept for it (undefined while that is asked). */
export function useLeetCode(id: number) {
  const now = useSyncExternalStore((f) => (seen.add(f), () => void seen.delete(f)), () => state[id])
  const [kept, setKept] = useState<Kept>()
  const running = !!now?.step
  useEffect(() => {
    if (running) return
    let active = true
    fetch(path(id) + '?info=1').then((r) => (r.ok ? (r.json() as Promise<{ kept: Kept; here: string[] }>) : null)).then((k) => { if (k) here = k.here; if (active) setKept(k?.kept ?? null) }).catch(() => { if (active) setKept(null) })
    return () => { active = false }
  }, [id, running])
  return { ...(now ?? { step: '', error: '', note: '', choices: [] }), kept }
}
export async function loadLeetCode(id: number): Promise<LeetSet> {
  const r = await fetch(path(id))
  if (!r.ok) throw new Error('The LeetCode problems could not be loaded.')
  return JSON.parse(strFromU8(gunzipSync(new Uint8Array(await r.arrayBuffer())))) as LeetSet
}

const EXTENSION = 'This needs desktop Chrome with the MidSentence Jobs extension 1.7 or later. Open chrome://extensions, reload it (or load the chrome-jobs folder), then refresh this page.'
const why = (a: Answer): string => ({
  signin: 'LeetCode is not signed in. Sign in on the LeetCode tab that opened, then try again.',
  premium: `LeetCode shows a company's problems to Premium accounts only. It lists ${a.count ?? 'some'} for ${a.name ?? 'this company'}.`,
  empty: `LeetCode lists no problems for ${a.name ?? 'this company'}.`,
  company: a.choices?.length ? 'No company on LeetCode has exactly this name. Choose the right one:' : 'LeetCode has no company with this name. Try another name.',
  access: 'Chrome did not let the extension read leetcode.com. Check its site access in chrome://extensions.',
  closed: 'The LeetCode tab closed before the problems were read. Try again and leave it open.',
}[a.error ?? ''] ?? 'LeetCode did not answer. Open leetcode.com in this Chrome, check that it loads, then try again.')

async function keep(id: number, set: LeetSet): Promise<number> {
  // One job keeps 4 MB: the least asked go first when a very large company does not fit
  for (let problems = set.problems; ; problems = problems.slice(0, Math.floor(problems.length * 0.8))) {
    const body = gzipSync(strToU8(JSON.stringify({ ...set, problems })))
    if (body.length > 3_900_000 && problems.length > 1) continue
    const r = await fetch(`${path(id)}?company=${encodeURIComponent(set.company.slug)}${set.stopped ? '&partial=1' : ''}&name=${encodeURIComponent(`${set.company.name}, ${problems.length} problem${problems.length === 1 ? '' : 's'}`)}`, { method: 'PUT', headers: { 'Content-Type': 'application/gzip' }, body: new Uint8Array(body) })
    if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'The problems could not be saved.')
    return problems.length
  }
}
/** Call it from a click: the extension answers only to one. quiet: beside a research search, where nothing should pop up. */
export function collectLeetCode(id: number, company: string, { slug = '', quiet = false } = {}): void {
  if (state[id]?.step) return
  const key = 'ms-leetcode-' + crypto.randomUUID()
  const status = (e: Event) => put(id, { step: (e as CustomEvent<string>).detail })
  document.addEventListener(key + '-status', status)
  document.addEventListener(key, (e) => {
    document.removeEventListener(key + '-status', status)
    const a = JSON.parse((e as CustomEvent<string>).detail) as Answer
    if (a.here) {
      put(id, { step: 'Taking the problems already collected' })
      fetch(`${path(id)}?company=${encodeURIComponent(a.here.slug)}`, { method: 'POST' }).then(async (r) => {
        if (r.ok) return put(id, {})
        here = here.filter((s) => s !== a.here!.slug) // out of date since the page opened: the next press collects them
        put(id, { error: ((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'The problems could not be loaded.' })
      }, () => put(id, { error: 'The site did not answer. Try again.' }))
      return
    }
    if (!a.set) return put(id, { [quiet && a.error !== 'company' ? 'note' : 'error']: why(a), choices: a.choices ?? [] })
    const set = a.set
    put(id, { step: 'Saving the problems' })
    keep(id, set).then((n) => put(id, { note: n < set.total ? `${n} of ${set.total} problems were kept, the most asked first.${set.stopped ? ' LeetCode stopped answering before the end.' : ''}` : '' }), (x: Error) => put(id, { error: x.message }))
  }, { once: true })
  const unheard = document.dispatchEvent(new CustomEvent('ms-leetcode', { cancelable: true, detail: JSON.stringify({ id: key, company, slug, quiet, here }) }))
  if (unheard) {
    document.removeEventListener(key + '-status', status)
    put(id, { [quiet ? 'note' : 'error']: EXTENSION })
  } else put(id, { step: 'Opening LeetCode' })
}
