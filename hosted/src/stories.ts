// The candidate's own stories (user, 2026-12-13): situations told in their words ("Back when I was working at AMD, I got a
// call at around 2 am..."), any number, each with a short title. The advice, the coach, the follow-up questions, the
// interview hints and the interviewer read them, beside the projects; the questions are never written from them (Bespoke
// Questions are written for the role only). Kept with the account, table midsentence_stories.
import type { Env } from './index'

const MAX_STORIES = 30
const MAX_STORY = 6000
const MAX_TITLE = 80

type Row = { included: number; id: number; title: string; story: string; updated_at: string; advice: string }
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } })
const rows = async (env: Env, userId: number) =>
  (await env.DB.prepare('SELECT id, title, story, updated_at, advice, included FROM midsentence_stories WHERE user_id = ? ORDER BY id').bind(userId).all<Row>()).results
/** For the page: the advice kept with each story, parsed (null until asked for). */
const list = async (env: Env, userId: number) => (await rows(env, userId)).map((r) => ({ ...r, included: !!r.included, advice: r.advice ? (JSON.parse(r.advice) as object) : null }))
/** One story of this person's, for its advice. */
export const storyOf = (env: Env, userId: number, id: number) =>
  env.DB.prepare('SELECT id, title, story, updated_at, advice, included FROM midsentence_stories WHERE id = ? AND user_id = ?').bind(id, userId).first<Row>()
/** Keeps the advice written for a story; the list comes back. */
export async function keepStoryAdvice(env: Env, userId: number, id: number, advice: object) {
  await env.DB.prepare('UPDATE midsentence_stories SET advice = ? WHERE id = ? AND user_id = ?').bind(JSON.stringify(advice), id, userId).run()
  return list(env, userId)
}

/** GET list, POST add, PUT /<id> change, DELETE /<id> remove. Each person sees only their own. */
export async function storiesRoute(sub: string, request: Request, env: Env, userId: number): Promise<Response> {
  const id = /^\/(\d+)$/.exec(sub)?.[1]
  if (sub === '' && request.method === 'GET') return json({ stories: await list(env, userId) })
  if (id && request.method === 'PATCH') {
    const b = await request.json<{included?:unknown}>().catch(()=>null)
    if (typeof b?.included !== 'boolean') return json({detail:'Choose whether to include this story.'},422)
    const r = await env.DB.prepare('UPDATE midsentence_stories SET included=? WHERE id=? AND user_id=?')
      .bind(Number(b.included),Number(id),userId).run()
    return r.meta.changes ? json({included:b.included}) : json({detail:'Unknown story.'},404)
  }
  if (id && request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_stories WHERE id = ? AND user_id = ?').bind(Number(id), userId).run()
    return json({ stories: await list(env, userId) })
  }
  if (!((sub === '' && request.method === 'POST') || (id && request.method === 'PUT'))) return json({ detail: 'Not found' }, 404)
  const b = (await request.json().catch(() => null)) as { title?: unknown; story?: unknown; included?: unknown } | null
  const story = typeof b?.story === 'string' ? b.story.trim() : ''
  if (!story) return json({ detail: 'Write the story first.' }, 422)
  if (story.length > MAX_STORY) return json({ detail: `A story can be at most ${MAX_STORY} characters.` }, 422)
  const given = typeof b?.title === 'string' ? b.title.trim() : ''
  const title = (given || story.split(/[.!?\n]/)[0]).slice(0, MAX_TITLE)
  const stamp = new Date().toISOString()
  if (id) {
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(story))), b=>b.toString(16).padStart(2,'0')).join('')
    await env.DB.prepare("UPDATE midsentence_stories SET title=?,story=?,updated_at=?,advice=CASE WHEN advice='' THEN '' WHEN json_extract(advice,'$.pending.for')=? THEN json_extract(advice,'$.pending') ELSE json_remove(advice,'$.pending') END WHERE id=? AND user_id=?")
      .bind(title,story,stamp,hash,Number(id),userId).run()
  } else {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM midsentence_stories WHERE user_id = ?').bind(userId).first<{ n: number }>()
    if ((n?.n ?? 0) >= MAX_STORIES) return json({ detail: `At most ${MAX_STORIES} stories. Remove one first.` }, 409)
    const created = await env.DB.prepare('INSERT INTO midsentence_stories (user_id, title, story, updated_at, included) VALUES (?,?,?,?,?)').bind(userId, title, story, stamp, b?.included === false ? 0 : 1).run()
    return json({ id: created.meta.last_row_id, stories: await list(env, userId) })
  }
  return json({ stories: await list(env, userId) })
}

/** The stories as reference text for a prompt, within `room` characters, each cut evenly so one long story cannot crowd out the rest. */
export async function storiesContext(env: Env, userId: number, room: number): Promise<string> {
  const stories = (await env.DB.prepare('SELECT title, story FROM midsentence_stories WHERE user_id=? AND included=1 ORDER BY id')
    .bind(userId).all<Pick<Row,'title'|'story'>>()).results
  if (!stories.length) return ''
  const each = Math.max(300, Math.floor(room / stories.length) - 60)
  let out = ''
  for (const s of stories) {
    const entry = `\nCandidate's story "${s.title}" (a real situation, in their own words):\n${s.story.slice(0, each)}\n`
    if (entry.length > room) break
    room -= entry.length
    out += entry
  }
  return out
}
