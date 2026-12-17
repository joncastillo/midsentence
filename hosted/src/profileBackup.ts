import type { Env } from './index'
import { changes, emptyBackup, fingerprint, MAX_FILE, parseBackup, type ProfileBackup } from '../../frontend/src/profile/backup.ts'

const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

async function readProfile(env: Env, id: number): Promise<ProfileBackup> {
  const [master, versions, stories, projects] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT resume, resume_name FROM midsentence_profiles WHERE user_id = ?').bind(id),
    env.DB.prepare("SELECT name, text FROM midsentence_documents WHERE user_id = ? AND kind = 'resume' ORDER BY id").bind(id),
    env.DB.prepare('SELECT title, story, advice, included FROM midsentence_stories WHERE user_id = ? ORDER BY id').bind(id),
    env.DB.prepare('SELECT name, url, description, readme FROM midsentence_projects WHERE user_id = ? ORDER BY id').bind(id),
  ])
  const main = master.results[0]
  return parseBackup({
    ...emptyBackup(String(main?.resume ?? ''), String(main?.resume_name ?? '')),
    versions: versions.results, projects: projects.results,
    stories: stories.results.map(s => ({ ...s, included: !!s.included, advice: s.advice ? JSON.parse(String(s.advice)) : null })),
  })
}

export async function profileBackup(request: Request, env: Env, id: number) {
  if (request.method === 'GET') return response(await readProfile(env, id))
  if (request.method !== 'POST') return response({ detail: 'Method not allowed.' }, 405)
  if (!request.headers.get('content-type')?.startsWith('application/json')) return response({ detail: 'Expected JSON.' }, 415)
  if (Number(request.headers.get('content-length')) > MAX_FILE) return response({ detail: 'Profile is too large.' }, 413)
  const input = await request.json<{ profile: unknown; before: string; useResume: boolean }>().catch(() => null)
  if (!input || typeof input.useResume !== 'boolean') return response({ detail: 'Invalid import.' }, 422)
  const current = await readProfile(env, id)
  if (input.before !== await fingerprint(current)) return response({ detail: 'Your saved profile changed. Preview the file again.' }, 409)
  let data, plan
  try {
    data = parseBackup(input.profile)
    plan = changes(current, data, input.useResume)
  } catch (e) {
    return response({ detail: e instanceof Error ? e.message : 'Invalid profile.' }, 422)
  }
  const stamp = new Date().toISOString()
  const writes: D1PreparedStatement[] = []
  if (plan.resume) {
    writes.push(env.DB.prepare('INSERT INTO midsentence_profiles (user_id, resume, resume_name, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET resume = excluded.resume, resume_name = excluded.resume_name, updated_at = excluded.updated_at')
      .bind(id, data.resume, data.resume_name, stamp))
    writes.push(env.DB.prepare('DELETE FROM midsentence_advice WHERE user_id = ?').bind(id))
  }
  for (const v of plan.versions) writes.push(env.DB.prepare("INSERT INTO midsentence_documents (user_id, kind, name, text, updated_at) VALUES (?, 'resume', ?, ?, ?)").bind(id, v.name, v.text, stamp))
  for (const s of plan.stories) writes.push(env.DB.prepare('INSERT INTO midsentence_stories (user_id, title, story, advice, updated_at, included) VALUES (?, ?, ?, ?, ?, ?)').bind(id, s.title, s.story, s.advice ? JSON.stringify(s.advice) : '', stamp, Number(s.included)))
  for (const p of plan.projects) writes.push(env.DB.prepare('INSERT INTO midsentence_projects (user_id, name, url, description, readme, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, p.name, p.url, p.description, p.readme, stamp))
  if (writes.length) await env.DB.batch(writes)
  return response({ ok: true })
}
