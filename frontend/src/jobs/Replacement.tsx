import { useState } from 'react'
import { jobsApi, type ApplicationFull } from './jobsApi'
import { useJobModel } from './JobModels'
import { startWriting } from './running'

export function originalUrl(id:number,kind:'resume'|'cover_letter',digest:string) {
  return '/api/applications/'+id+'/file?kind='+kind+'&digest='+encodeURIComponent(digest)
}

async function wordText(file:File) {
  const {unzipSync,strFromU8}=await import('fflate')
  const path='word/document.xml'
  const xml=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:item=>item.name===path && item.originalSize<=10000000})[path]
  if (!xml) throw new Error('Could not read the Word document.')
  const doc=new DOMParser().parseFromString(strFromU8(xml),'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('Invalid Word document.')
  return Array.from(doc.getElementsByTagNameNS('*','p'),p=>
    Array.from(p.getElementsByTagNameNS('*','*'),n=>n.localName==='t'?n.textContent:n.localName==='tab'?'\t':n.localName==='br'?'\n':'').join('')
  ).join('\n')
}

export function Replacement({job,kind,disabled,refresh}:{job:ApplicationFull;kind:'resume'|'cover_letter';disabled:boolean;refresh:()=>Promise<void>}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const name=kind==='resume'?'resume':'cover letter'
  const original=job.originals?.[kind]
  const letters=useJobModel('Letter')
  const judge=useJobModel('Judge')
  async function replace(file:File) {
    if (job[kind] && !window.confirm('Replace the '+name+' for '+job.company+' with '+file.name+'? The previous version stays in history.')) return
    setBusy(true)
    setError('')
    try {
      if(file.size>4000000) throw new Error('Choose a file up to 4 MB.')
      const text=/\.docx$/i.test(file.name)?await wordText(file):''
      await jobsApi.upload(job.id,kind,file,text)
      // An uploaded letter is graded at once (user, 2026-12-22)
      if (kind==='cover_letter') await startWriting('letter',job.id,{grade:true,model:letters.model(),judge:judge.model()})
        .catch(e=>setError('Uploaded, but not graded: '+(e as Error).message))
      await refresh()
    } catch(e) { setError((e as Error).message) }
    finally {setBusy(false)}
  }
  return <div className="controls replacement">
    <label className="upload-button">
      {busy?'Uploading…':'Upload '+name+(kind==='cover_letter'?' and grade':'')}
      <input aria-label={'Upload '+name} type="file" className="visually-hidden" disabled={disabled||busy}
        accept=".pdf,.doc,.docx,.txt,.md" onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(file) void replace(file)
        }}/>
    </label>
    {original && original.name !== 'Custom resume.docx' && <a className="button" href={originalUrl(job.id,kind,original.digest)} download>Download original {name}</a>}
    <small className="muted">PDF, DOC, DOCX, TXT or MD · 4 MB max</small>
    {error && <span role="alert">{error}</span>}
  </div>
}
