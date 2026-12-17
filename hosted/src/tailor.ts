import type { Layout } from './resumeTemplate.ts'
import { digest, uploadStatements } from './jobFiles.ts'
// Tailored resumes (user, 2026-12-16): the resume in Profile is the member's master resume; each job (a scanned role or an
// application) can have its own copy, written by AI from the master to match that job's description. Before writing, the
// writer asks about what the job wants that the master does not show (the only way a new fact gets in); after, each
// version lists what changed and why, and the member asks for more changes in a conversation, undoes one, or edits by hand.
// Table midsentence_tailored (migrations/tailored_2026-12-16.sql), one row a job, `owner` 'job:<id>' or 'app:<id>'.
// Every query filters on the member's own user_id. The model calls come in through `deps` (index.ts), so this file and its
// tests need no model.
import type { Env } from './index'
import type { ResumeChange, ResumeQuestion } from './coach'

export type Version = { layout?: Layout; resume: string; changes: ResumeChange[]; note: string; reply: string; by: string; at: string }
export type Tailored = {
  master_hash: string // the master resume the questions and the first version were made from
  summary: string // how well the master already fits, from the questions step
  questions: ResumeQuestion[]
  answers: Record<string, string> // by question id; 'No' = has not done it
  used: Record<string, string> // the answers as the current version was written from them
  versions: Version[] // oldest first; the last is the current one
  chat: { q: string; a: string; by: string }[]
}
type Job = { title: string; company: string; description: string; context: string; resume?: string }
type Answer = { need: string; ask: string; answer: string }
export type TailorDeps = {
  master: () => Promise<{ resume: string; resume_name: string }>
  projects: () => Promise<string>
  /** Runs one writing job with the member's writers, then the free Llama; `by` names who wrote it. */
  gaps: (master: string, job: Job, projects: string) => Promise<{ questions: ResumeQuestion[]; summary: string; by: string; why?: string }>
  write: (master: string, job: Job, projects: string, answers: Answer[], revise?: { layout?: Layout; current: string; request: string; history: { q: string; a: string }[] }) =>
    Promise<{ buffer?: ArrayBuffer; layout?: Layout; resume: string; changes: ResumeChange[]; reply: string; questions: ResumeQuestion[]; by: string; why?: string }>
}

const MAX_VERSIONS = 12
const MAX_CHAT = 30
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } })
const EMPTY: Tailored = { master_hash: '', summary: '', questions: [], answers: {}, used: {}, versions: [], chat: [] }

export async function hashOf(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.trim()))
  return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function loadTailored(env: Env, userId: number, owner: string): Promise<Tailored | null> {
  const row = await env.DB.prepare('SELECT state_json FROM midsentence_tailored WHERE user_id = ? AND owner = ?').bind(userId, owner).first<{ state_json: string }>().catch(() => null)
  if (!row) return null
  try {
    return { ...EMPTY, ...(JSON.parse(row.state_json) as Partial<Tailored>) }
  } catch {
    return null
  }
}

function saveStatement(env: Env, userId: number, owner: string, t: Tailored) {
  t.versions = t.versions.slice(-MAX_VERSIONS)
  t.chat = t.chat.slice(-MAX_CHAT)
  return env.DB.prepare('INSERT INTO midsentence_tailored (user_id, owner, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, owner) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at')
    .bind(userId, owner, JSON.stringify(t), new Date().toISOString())
}

export async function uploadResume(env:Env,userId:number,id:number,text:string,attachments:D1PreparedStatement[]) {
  const owner='app:'+id
  const row=await env.DB.prepare('SELECT resume FROM midsentence_applications WHERE user_id=? AND id=?').bind(userId,id).first<{resume:string}>()
  if (!row) return false
  const t=await loadTailored(env,userId,owner) ?? structuredClone(EMPTY)
  const version=(resume:string,note:string):Version=>({resume,note,changes:[],reply:'',by:'you',at:new Date().toISOString()})
  if (!t.versions.length && row.resume.trim()) t.versions.push(version(row.resume,'Previous application resume'))
  t.versions.push(version(text,'Uploaded resume'))
  await env.DB.batch([...attachments,saveStatement(env,userId,owner,t),
    env.DB.prepare("UPDATE midsentence_applications SET resume=?,resume_name='Uploaded resume',updated_at=? WHERE user_id=? AND id=?")
      .bind(text,new Date().toISOString(),userId,id)])
  return true
}

/** The tailored resume in use for this job now, or '' when none was written. */
export const currentResume = (t: Tailored | null) => t?.versions.at(-1)?.resume ?? ''

/** A role's tailored resume goes with it when the member applies, and back again when they undo applying. Quiet when the
 *  table is not there yet (the migration not run): nothing to move then. */
export async function moveTailored(env: Env, userId: number, from: string, to: string): Promise<void> {
  await env.DB.prepare('DELETE FROM midsentence_tailored WHERE user_id = ? AND owner = ? AND EXISTS (SELECT 1 FROM midsentence_tailored WHERE user_id = ? AND owner = ?)').bind(userId, to, userId, from).run().catch(() => null)
  await env.DB.prepare('UPDATE midsentence_tailored SET owner = ? WHERE user_id = ? AND owner = ?').bind(to, userId, from).run().catch(() => null)
}
export const dropTailored = (env: Env, userId: number, owner: string) =>
  env.DB.prepare('DELETE FROM midsentence_tailored WHERE user_id = ? AND owner = ?').bind(userId, owner).run().catch(() => null)
/** Tailored resumes of roles no longer in the member's list (stale roles are deleted in bulk). */
export const pruneTailored = (env: Env, userId: number) =>
  env.DB.prepare("DELETE FROM midsentence_tailored WHERE user_id = ? AND owner LIKE 'job:%' AND CAST(substr(owner, 5) AS INTEGER) NOT IN (SELECT id FROM midsentence_jobs WHERE user_id = ?)").bind(userId, userId).run().catch(() => null)

const answered = (t: Tailored): Answer[] =>
  t.questions.map((q) => ({ need: q.need, ask: q.ask, answer: (t.answers[q.id] ?? '').trim() })).filter((a) => a.answer)

/** Answers as sent: kept only for questions on the list, at most 2000 characters each. */
function cleanAnswers(raw: unknown, t: Tailored): Record<string, string> {
  const out: Record<string, string> = { ...t.answers }
  if (raw && typeof raw === 'object')
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (t.questions.some((q) => q.id === k) && typeof v === 'string') out[k] = v.trim().slice(0, 2000)
  for (const k of Object.keys(out)) if (!t.questions.some((q) => q.id === k)) delete out[k]
  return out
}

/** New questions join the list (an answer already given stays with its question); at most 16 kept. */
function addQuestions(t: Tailored, qs: ResumeQuestion[]): void {
  for (const q of qs) if (!t.questions.some((x) => x.id === q.id)) t.questions.push(q)
  t.questions = t.questions.slice(-16)
}

/**
 * /api/tailor/<job|app>/<id>: GET the state (null when none yet) and whether the master changed since; POST /questions
 * asks the writer what to ask; PUT /answers {answers}; POST /write {answers?} writes it afresh from the master; POST /chat
 * {ask, answers?} revises the current copy; PUT /resume {resume} keeps a hand edit as a version; POST /undo goes back one
 * version; DELETE removes it.
 */
export async function tailorRoute(kind: 'job' | 'app', id: number, sub: string, request: Request, env: Env, userId: number, deps: TailorDeps): Promise<Response> {
  const owner = `${kind}:${id}`
  const row = kind === 'job'
    ? await env.DB.prepare('SELECT title, company, description, \'\' AS context FROM midsentence_jobs WHERE id = ? AND user_id = ?').bind(id, userId).first<Job>()
    : await env.DB.prepare('SELECT title, company, job_description AS description, context, resume FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(id, userId).first<Job>()
  if (!row) return json({ detail: 'That job is no longer in your list.' }, 404)
  const m = request.method
  const b = m === 'GET' || m === 'DELETE' ? null : ((await request.json().catch(() => null)) as Record<string, unknown> | null)
  const t = (await loadTailored(env, userId, owner)) ?? structuredClone(EMPTY)
  const master = await deps.master()
  // An application keeps a copy of the resume sent: the current tailored one, or the master again when it is removed
  const store = async (buffer?: ArrayBuffer) => {
    const statements = []
    const latest = t.versions.at(-1)
    if (kind === 'app' && latest?.layout && buffer) {
      latest.layout.digest = await digest(latest.resume)
      statements.push(...await uploadStatements(env.DB,userId,id,'resume',latest.resume,new File([],'Custom resume.docx'),buffer))
    }
    statements.push(saveStatement(env, userId, owner, t))
    if (kind === 'app' && currentResume(t))
      statements.push(env.DB.prepare('UPDATE midsentence_applications SET resume = ?, resume_name = ?, updated_at = ? WHERE id = ? AND user_id = ?').bind(currentResume(t), `Tailored for ${row.company}`.slice(0, 200), new Date().toISOString(), id, userId))
    await env.DB.batch(statements)
  }
  const out = async (extra: Record<string, unknown> = {}) => json({ tailored: t.versions.length || t.questions.length ? t : null, master_changed: !!t.master_hash && t.master_hash !== (await hashOf(master.resume)), master_name: master.resume_name, master: master.resume, ...extra })

  if (sub === '' && m === 'GET') return out()
  if (sub === '' && m === 'DELETE') {
    await dropTailored(env, userId, owner)
    if (kind === 'app') await env.DB.prepare('UPDATE midsentence_applications SET resume = ?, resume_name = ? WHERE id = ? AND user_id = ?').bind(master.resume, master.resume_name, id, userId).run()
    return json({ tailored: null, master_changed: false, master_name: master.resume_name })
  }
  if (sub === '/restore' && m === 'POST') {
    const chosen=typeof b?.index==='number' ? t.versions[b.index] : undefined
    if (!chosen || chosen.at!==b?.at) return json({detail:'Version changed. Reopen the resume.'},409)
    t.versions.push({...chosen,at:new Date().toISOString(),note:'Restored version '+(Number(b?.index)+1),by:'you'})
    await store()
    return out()
  }
  const preserveInitial = () => {
    const resume = row.resume || master.resume
    if (!t.versions.length && resume.trim()) t.versions.push({ resume, changes: [], note: 'Original resume', reply: '', by: 'you', at: new Date().toISOString() })
  }
  const needsMaster = sub === '/questions' || sub === '/write'
  if (needsMaster && master.resume.trim().length < 200) return json({ detail: 'Add your master resume in Profile first.' }, 409)
  if (needsMaster && !row.description.trim()) return json({ detail: 'This job has no job description yet. Add it first: the resume is matched to it.' }, 409)

  if (sub === '/questions' && m === 'POST') {
    const got = await deps.gaps(master.resume, row, await deps.projects())
    t.master_hash = await hashOf(master.resume)
    t.summary = got.summary
    // Asked again: the new list, with any answer already given to the same question kept
    t.answers = Object.fromEntries(Object.entries(t.answers).filter(([k]) => got.questions.some((q) => q.id === k)))
    t.questions = got.questions
    await store()
    return out({ by: got.by, why: got.why })
  }
  if (sub === '/answers' && m === 'PUT') {
    t.answers = cleanAnswers(b?.answers, t)
    await store()
    return out()
  }
  if (sub === '/write' && m === 'POST') {
    t.answers = cleanAnswers(b?.answers, t)
    const got = await deps.write(master.resume, row, await deps.projects(), answered(t))
    t.master_hash = await hashOf(master.resume)
    if (row.resume) preserveInitial()
    t.versions.push({ layout: got.layout, resume: got.resume, changes: got.changes, note: t.versions.length ? 'Written again from the master resume' : 'First draft', reply: got.reply, by: got.by, at: new Date().toISOString() })
    t.used = { ...t.answers }
    addQuestions(t, got.questions)
    await store(got.buffer)
    return out({ by: got.by, why: got.why })
  }
  if (sub === '/chat' && m === 'POST') {
    const ask = typeof b?.ask === 'string' ? b.ask.trim().slice(0, 2000) : ''
    if (!ask) return json({ detail: 'Say what to change.' }, 422)
    const current = currentResume(t) || row.resume || master.resume
    if (!current) return json({ detail: 'Write the tailored resume first.' }, 409)
    t.answers = cleanAnswers(b?.answers, t)
    const got = await deps.write(master.resume || current, row, await deps.projects(), answered(t), { layout:t.versions.at(-1)?.layout, current, request: ask, history: t.chat })
    const same = got.resume.trim() === current.trim()
    if (!same) preserveInitial()
    if (!same) t.versions.push({ layout: got.layout, resume: got.resume, changes: got.changes, note: ask.slice(0, 200), reply: got.reply, by: got.by, at: new Date().toISOString() })
    t.chat.push({ q: ask, a: got.reply || (same ? 'Nothing changed.' : 'Done.'), by: got.by })
    t.used = { ...t.answers }
    addQuestions(t, got.questions)
    await store(got.buffer)
    return out({ by: got.by, why: got.why })
  }
  if (sub === '/resume' && m === 'PUT') {
    const text = typeof b?.resume === 'string' ? b.resume.trim().slice(0, 30000) : ''
    if (!text) return json({ detail: 'The resume is empty.' }, 422)
    if (text === currentResume(t).trim()) return out()
    preserveInitial()
    t.versions.push({ resume: text, changes: [], note: 'Edited by hand', reply: '', by: 'you', at: new Date().toISOString() })
    await store()
    return out()
  }
  if (sub === '/undo' && m === 'POST') {
    if (t.versions.length < 2) return json({ detail: 'There is no earlier version.' }, 409)
    t.versions.pop()
    await store()
    return out()
  }
  return json({ detail: 'Not found' }, 404)
}
