import type { Env } from './index'
import { activeApp } from './jobs.ts'
import { storeFile } from './jobFiles.ts'
import { withoutQuestions } from './reported.ts'

type DB = Env['DB']
const latest = '(SELECT MAX(id) FROM midsentence_research_versions WHERE user_id=? AND application_id=?)'

// Called inside the same batch as the document write. Keep the original bytes, including large multipart PDFs.
export function snapshot(db:DB, user:number, id:number, question:string, reply:string, initial=false) {
  const insert=db.prepare(`INSERT INTO midsentence_research_versions(user_id,application_id,body,name,type,question,reply,created_at)
    SELECT a.user_id,a.id,a.context,COALESCE(f.name,''),COALESCE(f.type,''),?,?,a.updated_at
    FROM midsentence_applications a LEFT JOIN midsentence_job_files f
    ON f.user_id=a.user_id AND f.application_id=a.id AND f.kind='context'
    WHERE a.user_id=? AND a.id=? AND a.context!='' ${initial ? 'AND '+latest+' IS NULL' : ''}`)
    .bind(question,reply,user,id,...(initial?[user,id]:[]))
  const parts=db.prepare(`INSERT INTO midsentence_research_parts(version_id,seq,data_b64)
    SELECT ${latest},seq,data_b64 FROM (
      SELECT 0 AS seq,data_b64 FROM midsentence_job_files WHERE user_id=? AND application_id=? AND kind='context'
      UNION ALL SELECT seq,data_b64 FROM midsentence_job_file_parts WHERE user_id=? AND application_id=? AND kind='context'
    ) WHERE changes()=1`).bind(user,id,user,id,user,id)
  return [insert,parts]
}

export function applyResearchEdits(body:string, edits:unknown) {
  if (!Array.isArray(edits) || edits.length>100) throw Error()
  const changes=edits.map(e=>{
    if (typeof e?.before!=='string' || !e.before || typeof e.after!=='string') throw Error()
    const start=body.indexOf(e.before)
    if (start<0 || start!==body.lastIndexOf(e.before)) throw Error()
    return {start,end:start+e.before.length,text:e.after}
  }).sort((a,b)=>b.start-a.start)
  let end=body.length
  for(const edit of changes) {
    if(edit.end>end) throw Error()
    body=body.slice(0,edit.start)+edit.text+body.slice(edit.end)
    end=edit.start
  }
  if(!body.trim() || body.length>200000) throw Error()
  return body
}

type Writer=(model:string,prompt:string)=>Promise<{edits?:unknown;reply?:unknown}>
export async function researchHistory(env:Env,user:number,id:number,req:Request,write:Writer) {
  const db=env.DB
  const fail=(detail:string,status=409)=>Response.json({detail},{status})
  const app=await db.prepare('SELECT context,company,title,updated_at FROM midsentence_applications WHERE user_id=? AND id=?')
    .bind(user,id).first<{context:string;company:string;title:string;updated_at:string}>()
  if(!app)return fail('Role not found.',404)
  const versions=(await db.prepare('SELECT id,question,reply,created_at FROM midsentence_research_versions WHERE user_id=? AND application_id=? ORDER BY id')
    .bind(user,id).all<{id:number;question:string;reply:string;created_at:string}>()).results
  if(req.method==='GET'){
    const preview=new URL(req.url).searchParams.get('version')
    if(preview){
      const row=await db.prepare('SELECT v.body,v.name,EXISTS(SELECT 1 FROM midsentence_research_parts p WHERE p.version_id=v.id) AS kept FROM midsentence_research_versions v WHERE v.user_id=? AND v.application_id=? AND v.id=?')
        .bind(user,id,Number(preview)).first<{body:string;name:string;kept:number}>()
      if(!row)return fail('Version not found.',404)
      const pdf=!!row.kept && /\.pdf$/i.test(row.name)
      if(new URL(req.url).searchParams.get('file')!=='1')return Response.json({body:row.body,pdf})
      // The PDF as it was kept with that version
      if(!pdf)return fail('No PDF was kept with this version.',404)
      const parts=(await db.prepare('SELECT data_b64 FROM midsentence_research_parts WHERE version_id=? ORDER BY seq').bind(Number(preview)).all<{data_b64:string}>()).results
      return new Response(Uint8Array.from(atob(parts.map(p=>p.data_b64).join('')),c=>c.charCodeAt(0)),{headers:{'Content-Type':'application/pdf','Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
    }
    if(!versions.length && app.context) versions.push({id:0,question:'',reply:'Original research',created_at:app.updated_at})
    return Response.json({versions})
  }
  if(req.method!=='POST')return fail('Method not allowed.',405)
  const b=await req.json<{version:number;restore?:number;question?:string;model?:string}>()
  if(!app.context || b.version!==(versions.at(-1)?.id??0))return fail('Research changed. Reload this job first.')
  if(typeof b.restore==='number'){
    const row=await db.prepare('SELECT body,name,type FROM midsentence_research_versions WHERE user_id=? AND application_id=? AND id=?')
      .bind(user,id,b.restore).first<{body:string;name:string;type:string}>()
    if(!row)return fail('Version not found.',404)
    const parts=(await db.prepare('SELECT data_b64 FROM midsentence_research_parts WHERE version_id=? ORDER BY seq')
      .bind(b.restore).all<{data_b64:string}>()).results
    const stamp=new Date().toISOString()
    const statements=[db.prepare('UPDATE midsentence_applications SET context=?,updated_at=? WHERE user_id=? AND id=?').bind(row.body,stamp,user,id)]
    if(await activeApp(env,user)===id) statements.push(db.prepare('UPDATE midsentence_profiles SET context=? WHERE user_id=?').bind(row.body,user))
    if(parts.length){
      const bytes=Uint8Array.from(atob(parts.map(p=>p.data_b64).join('')),c=>c.charCodeAt(0))
      statements.push(...storeFile(db,user,id,'context',new File([],row.name,{type:row.type}),bytes.buffer,stamp))
    } else statements.push(db.prepare("DELETE FROM midsentence_job_files WHERE user_id=? AND application_id=? AND kind='context'").bind(user,id))
    statements.push(...snapshot(db,user,id,'','Restored version '+(versions.findIndex(v=>v.id===b.restore)+1)))
    await db.batch(statements)
    return Response.json({ok:true})
  }
  const question=typeof b.question==='string'?b.question.trim():''
  if(!question || question.length>2000)return fail('Enter an edit request up to 2,000 characters.',422)
  try {
    const result=await write(typeof b.model==='string'?b.model:'',JSON.stringify({
      company:app.company,title:app.title,history:versions.slice(-6),research:withoutQuestions(app.context,25000),request:question,
    }))
    const body=applyResearchEdits(app.context,result.edits)
    const reply=String(result.reply??'').slice(0,1200)
    if(body===app.context)return fail(reply || 'No research changes were suggested.')
    return Response.json({body,reply,stamp:app.updated_at})
  } catch {return fail('The writer could not make a precise edit. Try a smaller change. The research is unchanged.')}
}
