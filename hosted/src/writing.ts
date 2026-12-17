// Cover letters and custom resumes written on the server (user, 2026-12-17: "should continue to work even when i switch
// tabs"). The page starts one and may leave; the WriteWorkflow (index.ts) does the writing and saves it where it always was
// saved. How each run is going is one row in midsentence_settings, `writing:<user>:<kind>:<application>`, the newest only.
// Never holds the letter, the resume or what was asked.
import type { Env } from './index'

export type WritingKind = 'letter' | 'resume'
export type WritingRun = { kind: WritingKind; id: number; at: string; instance: string; status: 'running' | 'done' | 'failed'; step: string; updated: string; ended: string; error: string; note: string }
export type Outcome = { ok: boolean; error?: string; note?: string }

const keyOf = (userId: number, kind: WritingKind, id: number) => `writing:${userId}:${kind}:${id}`
const SHOWN_MS = 60 * 60_000 // a finished run is reported for an hour
const QUIET_MS = 5 * 60_000 // then the Workflow is asked whether the run still exists (one model call takes up to 2 minutes)
const DEAD_MS = 35 * 60_000 // a step ends after 30

const put = (env: Env, userId: number, run: WritingRun) =>
  env.DB.prepare('INSERT INTO midsentence_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(keyOf(userId, run.kind, run.id), JSON.stringify(run)).run()

async function read(env: Env, userId: number, kind: WritingKind, id: number): Promise<WritingRun | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(keyOf(userId, kind, id)).first<{ value: string }>()
  return row ? (JSON.parse(row.value) as WritingRun) : null
}

/** A run that stopped without saying so is reported as failed, so it never blocks the next one. */
async function checked(env: Env, run: WritingRun): Promise<WritingRun> {
  const quiet = Date.now() - Date.parse(run.updated)
  if (run.status !== 'running' || quiet < QUIET_MS) return run
  if (quiet < DEAD_MS) {
    const st = await env.WRITE.get(run.instance).then((i) => i.status()).catch(() => null)
    if (st && !['errored', 'terminated', 'complete'].includes(st.status)) return run
  }
  return { ...run, status: 'failed', step: '', ended: run.updated, error: 'Writing stopped before it finished. Check the version history before trying again.' }
}

/** The member's runs: those going on, and those that ended in the last hour. */
export async function writingRuns(env: Env, userId: number): Promise<WritingRun[]> {
  const { results } = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key >= ? AND key < ?').bind(`writing:${userId}:`, `writing:${userId};`).all<{ value: string }>()
  const runs = await Promise.all(results.map((r) => checked(env, JSON.parse(r.value) as WritingRun)))
  return runs.filter((r) => r.status === 'running' || Date.now() - Date.parse(r.ended) < SHOWN_MS)
}

/** Starts one for the member's own application. A string is why it cannot start. */
export async function startWriting(env: Env, user: { id: number; name: string; is_admin: boolean; holder?: string }, b: { kind?: unknown; id?: unknown; body?: unknown } | null): Promise<string | null> {
  const kind = b?.kind === 'letter' || b?.kind === 'resume' ? b.kind : null
  const id = Number(b?.id)
  const body = b?.body && typeof b.body === 'object' && !Array.isArray(b.body) ? (b.body as Record<string, unknown>) : null
  if (!kind || !Number.isInteger(id) || !body) return 'Choose a job and what to write.'
  if (JSON.stringify(body).length > 60_000) return 'That request is too long.'
  const own = await env.DB.prepare('SELECT id FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(id, user.id).first()
  if (!own) return 'That job is no longer in the list.'
  const old = await read(env, user.id, kind, id)
  if (old && (await checked(env, old)).status === 'running') return kind === 'letter' ? 'The cover letter for this job is already being written.' : 'The resume for this job is already being written.'
  const at = new Date().toISOString()
  const run: WritingRun = { kind, id, at, instance: crypto.randomUUID(), status: 'running', step: 'Starting', updated: at, ended: '', error: '', note: '' }
  await put(env, user.id, run)
  try {
    await env.WRITE.create({ id: run.instance, params: { user, kind, id, body, instance: run.instance } })
  } catch {
    await put(env, user.id, { ...run, status: 'failed', step: '', ended: at, error: 'Writing could not be started. Please try again.' })
  }
  return null
}

/** Does the work of one run, saying each step; an older run never writes over a newer one's state. */
export async function runWriting(env: Env, userId: number, p: { kind: WritingKind; id: number; instance: string }, work: (report: (step: string) => void) => Promise<Outcome>): Promise<void> {
  const set = async (change: Partial<WritingRun>) => {
    const now = await read(env, userId, p.kind, p.id)
    if (now?.instance === p.instance && now.status === 'running') await put(env, userId, { ...now, ...change, updated: new Date().toISOString() })
  }
  let told: Promise<unknown> = Promise.resolve() // one after another, so a late step cannot follow the end
  const report = (step: string) => { told = told.then(() => set({ step })).catch(() => null) }
  const r = await work(report).catch((): Outcome => ({ ok: false, error: 'Writing was interrupted. Check the version history before trying again.' }))
  await told
  await set({ status: r.ok ? 'done' : 'failed', step: '', ended: new Date().toISOString(), error: r.ok ? '' : (r.error || 'Writing failed. Please try again.').slice(0, 1000), note: (r.note ?? '').slice(0, 400) })
}
