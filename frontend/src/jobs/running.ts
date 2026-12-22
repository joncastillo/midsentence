import { useSyncExternalStore } from 'react'
import { jobsApi, type WritingRun } from './jobsApi'
import { isEmpty, type Updates } from './updates'

// What is being made for the shortlisted jobs (user, 2026-12-17: generating goes on while switching tabs). It lives here,
// outside any screen. Cover letters and custom resumes are written on the site (hosted/src/writing.ts): this only asks how
// they are going. An interview research search runs on the companion; which one belongs to which job is kept on the device,
// so a reload finds it again, and its report waits here until it is saved or discarded.
// A check for updates (user, 2026-12-22) is followed the same way: `checking` tells it from a whole search, `updates` is what it found.
export type Search = { status: 'running' | 'done' | 'failed'; text: string; by: string; error: string; checking?: boolean; updates?: Updates }
let state: { runs: WritingRun[]; searches: Record<number, Search> } = { runs: [], searches: {} }
const seen = new Set<() => void>()
const set = (change: Partial<typeof state>) => { state = { ...state, ...change }; seen.forEach((f) => f()) }
export const useRunning = () => useSyncExternalStore((f) => (seen.add(f), () => void seen.delete(f)), () => state)

let timer: ReturnType<typeof setTimeout> | null = null
let asked = 0 // an answer that comes back after a newer one is dropped
function take(runs: WritingRun[]) {
  set({ runs })
  if (timer) clearTimeout(timer)
  timer = runs.some((r) => r.status === 'running') ? setTimeout(() => void refreshRuns(), 3000) : null
}
export async function refreshRuns(): Promise<void> {
  const n = ++asked
  const got = await jobsApi.writing().catch(() => null)
  if (n === asked) take(got?.runs ?? state.runs)
}
/** Starts one; it resolves once the site has it, not when it is written. */
export async function startWriting(kind: WritingRun['kind'], id: number, body: Record<string, unknown>): Promise<void> {
  const got = await jobsApi.startWriting(kind, id, body)
  asked++
  take(got.runs)
}

const KEY = 'ms.research.searches'
const kept = (): Record<string, string> => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string> | null) ?? {}
  } catch {
    return {}
  }
}
const keep = (id: number, report: string | null) => {
  const all = kept()
  if (report) all[id] = report
  else delete all[id]
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch { /* storage is off: the search is still followed until the page is reloaded */ }
}
const put = (id: number, s: Search | null) => {
  const searches = { ...state.searches }
  if (s) searches[id] = s
  else delete searches[id]
  set({ searches })
}
const RUNNING: Search = { status: 'running', text: '', by: '', error: '' }

const CHECK = 'updates:' // before the report's id on the device, for a check for updates
async function follow(id: number, stored: string) {
  const checking = stored.startsWith(CHECK)
  const report = checking ? stored.slice(CHECK.length) : stored
  put(id, { ...RUNNING, checking })
  const end = Date.now() + 45 * 60_000
  let misses = 0
  let error = 'The search did not finish in time.'
  while (Date.now() < end) {
    try {
      const r = await jobsApi.report(report)
      misses = 0
      if (r.status !== 'running') {
        if (r.result?.text) {
          const updates = r.result.updates
          // Nothing new, so nothing to decide on: the check counts from now
          if (updates && isEmpty(updates) && (await jobsApi.updatesSeen(id, updates).then(() => true, () => false))) keep(id, null)
          return put(id, { status: 'done', text: r.result.text, by: r.result.by, error: '', checking, updates })
        }
        error = r.error || 'The search found nothing to show.'
        break
      }
    } catch (e) {
      error = (e as Error).message
      if (++misses > 20 || /no longer available/i.test(error)) break
    }
    await new Promise((f) => setTimeout(f, 3000))
  }
  keep(id, null)
  put(id, { status: 'failed', text: '', by: '', error, checking })
}
export async function startSearch(id: number, model: string, checking = false): Promise<void> {
  if (state.searches[id]?.status === 'running') return
  put(id, { ...RUNNING, checking })
  try {
    const r = await jobsApi.research(id, model, checking)
    const stored = (checking ? CHECK : '') + r.id
    keep(id, stored)
    void follow(id, stored)
  } catch (e) {
    put(id, { status: 'failed', text: '', by: '', error: (e as Error).message })
  }
}
export function dropSearch(id: number) {
  keep(id, null)
  put(id, null)
}
/** After a reload: the searches started from this device are followed again. */
export function resumeSearches() {
  for (const [id, report] of Object.entries(kept())) if (!state.searches[Number(id)]) void follow(Number(id), report)
}

// A hidden page's timers are slowed down by the browser: ask at once when it is looked at again.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.runs.some((r) => r.status === 'running')) void refreshRuns()
})
