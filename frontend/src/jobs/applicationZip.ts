import { originalUrl } from './Replacement'
import { zipSync } from 'fflate'
import { jobsApi } from './jobsApi'
import { jobDescriptionPdf, letterDocx, researchPdf, resumeDocx, save } from './documents'

function component(value: string, fallback: string) {
  const safe = value.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g,' ')
    .replace(/\s+/g,' ').trim().replace(/^[. ]+|[. ]+$/g,'')
  // Keep space for the document type and date on Windows and UTF-8 filesystems.
  const encoder = new TextEncoder()
  let result = ''
  for (const char of safe) {
    if (encoder.encode(result + char).length > 72) break
    result += char
  }
  return result.trim() || fallback
}

export async function downloadApplication(username: string, id: number) {
  // Refresh after tailoring or editing so a previously opened card cannot supply stale files.
  const {application: job} = await jobsApi.application(id)
  const now = new Date()
  const date = [now.getDate(),now.getMonth()+1,now.getFullYear()].map(n=>String(n).padStart(2,'0')).join('')
  const stem = [component(username,'User'),component(job.company,'Company'),component(job.title,'Job')].join('_')
  const docs: {type:string; ext:string; read:()=>Promise<Blob>}[] = []
  const missing:string[] = []
  function posting(kind:'job_description'|'context',type:string,file:string|null|undefined,text:string) {
    const ext = file?.match(/\.(pdf|docx?|md|txt|text)$/i)?.[1].toLowerCase()
    if (ext) {
      docs.push({type,ext,read:async()=>{
        const response = await fetch(jobsApi.fileUrl(id,kind),{cache:'no-store'})
        if (!response.ok || !response.headers.get('content-disposition')?.startsWith('attachment'))
          throw new Error('Could not download the original '+type+' file. Refresh the job and try again.')
        return response.blob()
      }})
    } else if (text?.trim()) {
      docs.push({type,ext:'pdf',read:()=>kind==='context'
        ? researchPdf(text,job.company+' - '+job.title)
        : jobDescriptionPdf(text,job.title,job.company,job.url)})
    } else missing.push(type==='JD'?'job description':'research')
  }
  posting('job_description','JD',job.jd_file,job.job_description)
  for(const key of ['resume','cover_letter'] as const) {
    const type=key==='resume'?'Resume':'CoverLetter'
    const original=job.originals?.[key]
    const ext=original?.name.match(/\.(pdf|docx?|md|txt|text)$/i)?.[1].toLowerCase()
    if (original && ext) docs.push({type,ext,read:async()=>{
      const r=await fetch(originalUrl(id,key,original.digest),{cache:'no-store'})
      if(!r.ok || !r.headers.get('content-disposition')?.startsWith('attachment')) throw new Error('Could not read the uploaded '+type+' file.')
      return r.blob()
    }})
    else if(job[key]?.trim()) docs.push({type,ext:'docx',read:()=>key==='resume'?resumeDocx(job.resume):letterDocx(job.cover_letter)})
    else missing.push(key==='resume'?'resume':'cover letter')
  }
  posting('context','Research',job.context_file,job.context)
  if (!docs.length) throw new Error('No application documents are saved for this job yet.')
  if (missing.length && !window.confirm('Missing '+missing.join(', ')+'. Download the available documents anyway?')) return
  const files:Record<string,Uint8Array> = {}
  for (const doc of docs) {
    const blob = await doc.read()
    files[stem+'_'+doc.type+'_'+date+'.'+doc.ext] = new Uint8Array(await blob.arrayBuffer())
  }
  const zip = zipSync(files,{level:0})
  save(new Blob([new Uint8Array(zip)],{type:'application/zip'}),stem+'_'+date+'.zip')
}
