import type { Env } from './index'

type Entry = { review_json?: string; id: number; draft: string; ask: string; reply: string; writer: string; created_at: string }
export async function letterState(env: Env, userId: number, which: 'job'|'application', id: number) {
  const job = which === 'job'
  const owner = (job ? 'job:' : 'app:') + id
  const table = job ? 'midsentence_jobs' : 'midsentence_applications'
  const stamp = job ? 'cover_letter_at' : 'updated_at'
  const row = await env.DB.prepare('SELECT cover_letter FROM '+table+' WHERE user_id=? AND id=?')
    .bind(userId,id).first<{cover_letter:string}>()
  if (!row) return null
  const {results} = await env.DB.prepare('SELECT id,draft,ask,reply,writer,created_at,review_json FROM midsentence_letters WHERE user_id=? AND owner=? ORDER BY id')
    .bind(userId,owner).all<Entry>()
  // Preserve letters that predate history without guessing their generation date.
  const previous = row.cover_letter
  const legacy = previous && [...results].reverse().find(e=>e.draft)?.draft !== previous
  if (legacy) results.push({id:0,draft:previous,ask:'',reply:'',writer:'Previously saved',created_at:''})
  const save = async (draft:string,ask:string,reply:string,writer:string, rounds: {draft:string;reply:string;writer:string;review:string}[] = [], review = "", attachments:D1PreparedStatement[] = []) => {
    const now = new Date().toISOString()
    const insert = (text:string,q:string,a:string,by:string,date:string,meta="") => env.DB.prepare(
      'INSERT INTO midsentence_letters (user_id,owner,draft,ask,reply,writer,created_at,review_json) SELECT ?,?,?,?,?,?,?,? FROM '+table+' WHERE user_id=? AND id=? AND cover_letter=?')
      .bind(userId,owner,text,q,a,by,date,meta,userId,id,previous)
    const actions = [...attachments]
    if (legacy) actions.push(insert(previous,'','','Previously saved',''))
    for (const item of rounds) actions.push(insert(item.draft,'',item.reply,item.writer,now,item.review))
    actions.push(insert(draft,ask,reply,writer,now,review))
    if (draft) actions.push(env.DB.prepare('UPDATE '+table+' SET cover_letter=?, '+stamp+'=? WHERE user_id=? AND id=? AND cover_letter=?')
      .bind(draft,now,userId,id,previous))
    const saved = await env.DB.batch(actions)
    return saved.at(-1)?.meta?.changes !== 0
  }
  /** The judge's result for a letter as it stands (user, 2026-12-22: written, pasted or uploaded ones too). Its words are never changed. */
  const review = async (entry:Entry, result:string) => {
    const now = await (entry.id === 0
      ? env.DB.prepare('INSERT INTO midsentence_letters (user_id,owner,draft,ask,reply,writer,created_at,review_json) SELECT ?,?,?,?,?,?,?,? FROM '+table+' WHERE user_id=? AND id=? AND cover_letter=?')
        .bind(userId,owner,entry.draft,'','',entry.writer,'',result,userId,id,entry.draft)
      : env.DB.prepare('UPDATE midsentence_letters SET review_json=? WHERE id=? AND user_id=? AND owner=? AND draft=?').bind(result,entry.id,userId,owner,entry.draft)).run()
    return now.meta.changes > 0
  }
  return { entries:results, previous, save, review }
}
