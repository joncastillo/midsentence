const JOB_FILE_MAX = 1_400_000

export function fileParts(db: D1Database, userId: number, id: number, kind: string) {
    return db.prepare(
      'SELECT name, type, data_b64, 0 AS seq FROM midsentence_job_files WHERE user_id=? AND application_id=? AND kind=? UNION ALL ' +
      "SELECT '', '', data_b64, seq FROM midsentence_job_file_parts WHERE user_id=? AND application_id=? AND kind=? ORDER BY seq"
    ).bind(userId, id, kind, userId, id, kind).all<{ name: string; type: string; data_b64: string; seq: number }>()
}

export function storeFile(db: D1Database, userId: number, id: number, kind: string, file: File, bytes: ArrayBuffer, stamp: string) {
  const stmts = []
  // Split one base64 stream only at quartet boundaries. D1 batches replace both representations atomically.
  let bin = ''
  const u = new Uint8Array(bytes)
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000))
  const encoded = btoa(bin)
  stmts.push(db.prepare('DELETE FROM midsentence_job_file_parts WHERE user_id=? AND application_id=? AND kind=?').bind(userId, id, kind))
  stmts.push(db.prepare('INSERT OR REPLACE INTO midsentence_job_files (user_id, application_id, kind, name, type, data_b64, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(userId, id, kind, file.name.slice(0, 190) + (/\.pdf$/i.test(file.name) && file.name.length > 190 ? '.pdf' : ''), /\.pdf$/i.test(file.name) ? 'application/pdf' : file.type || 'application/octet-stream', encoded.slice(0, JOB_FILE_MAX), stamp))
  for (let i = JOB_FILE_MAX; i < encoded.length; i += JOB_FILE_MAX)
    stmts.push(db.prepare('INSERT INTO midsentence_job_file_parts (user_id, application_id, kind, seq, data_b64) VALUES (?,?,?,?,?)')
      .bind(userId, id, kind, i / JOB_FILE_MAX, encoded.slice(i, i + JOB_FILE_MAX)))
  return stmts
}

export type UploadKind = 'resume' | 'cover_letter'

export async function digest(text:string) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
}

// Tie an original file to its extracted text. Editing the text invalidates the original
// automatically, and restoring that version makes its original available again.
export async function uploadStatements(db:D1Database,user:number,id:number,kind:UploadKind,text:string,file:File,bytes:ArrayBuffer) {
  const key=await digest(text)
  const data=new Uint8Array(bytes)
  let bin=''
  for(let i=0;i<data.length;i+=32768) bin+=String.fromCharCode(...data.subarray(i,i+32768))
  const encoded=btoa(bin)
  const statements=[db.prepare('DELETE FROM midsentence_application_uploads WHERE user_id=? AND application_id=? AND kind=? AND digest=?').bind(user,id,kind,key)]
  for(let i=0;i<encoded.length;i+=JOB_FILE_MAX) {
    statements.push(db.prepare('INSERT INTO midsentence_application_uploads (user_id,application_id,kind,digest,seq,name,data_b64) VALUES (?,?,?,?,?,?,?)')
      .bind(user,id,kind,key,i/JOB_FILE_MAX,file.name.slice(-190),encoded.slice(i,i+JOB_FILE_MAX)))
  }
  return statements
}

export async function currentFiles(db:D1Database,user:number,id:number,resume:string,letter:string) {
  const [r,c]=await Promise.all([digest(resume),digest(letter)])
  const {results}=await db.prepare("SELECT kind,name,digest FROM midsentence_application_uploads WHERE user_id=? AND application_id=? AND seq=0 AND ((kind='resume' AND digest=?) OR (kind='cover_letter' AND digest=?))")
    .bind(user,id,r,c).all<{kind:string;name:string;digest:string}>()
  const files=Object.fromEntries(results.map(f=>[f.kind,{name:f.name,digest:f.digest}]))
  if (resume && !files.resume) {
    const match=await masterFile(db,user,r)
    if (match) files.resume=match
  }
  return files
}

export function masterFile(db:D1Database,user:number,key:string) {
  return db.prepare('SELECT digest,name FROM midsentence_resume_files WHERE user_id=? AND seq=0 AND (digest=? OR layout_digest=?) ORDER BY rowid DESC LIMIT 1')
    .bind(user,key,key).first<{digest:string;name:string}>()
}
export async function masterStatements(db:D1Database,user:number,text:string,file:File) {
  const key=await digest(text)
  const bytes=new Uint8Array(await file.arrayBuffer())
  const statements=[db.prepare('DELETE FROM midsentence_resume_files WHERE user_id=? AND digest=?').bind(user,key)]
  const chunk=JOB_FILE_MAX*3/4
  for(let i=0;i<bytes.length;i+=chunk){
    let bin=''
    const part=bytes.subarray(i,i+chunk)
    for(let j=0;j<part.length;j+=32768) bin+=String.fromCharCode(...part.subarray(j,j+32768))
    statements.push(db.prepare('INSERT INTO midsentence_resume_files(user_id,digest,seq,name,data_b64) VALUES(?,?,?,?,?)')
      .bind(user,key,i/chunk,file.name,btoa(bin)))
  }
  return statements
}
export async function masterDownload(db:D1Database,user:number,key:string) {
  const {results}=await db.prepare('SELECT name,data_b64 FROM midsentence_resume_files WHERE user_id=? AND digest=? ORDER BY seq')
    .bind(user,key).all<{name:string;data_b64:string}>()
  if (!results.length) return new Response(null,{status:404})
  const bytes=Uint8Array.from(atob(results.map(p=>p.data_b64).join('')),c=>c.charCodeAt(0))
  return new Response(bytes,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store',
    'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(results[0].name).replace(/'/g,'%27')}})
}
