import { useEffect, useState, type ReactNode } from 'react'
import { jobsApi, type ApplicationFull } from './jobsApi'
import { ResearchPdf } from './ResearchPdf'

type Version = Awaited<ReturnType<typeof jobsApi.researchVersions>>['versions'][number]
type Props = {
  job: ApplicationFull
  busy: boolean
  model: () => string
  save: (body:string, edit:{question:string;reply:string;stamp:string})=>Promise<void>
  refresh: ()=>Promise<void>
  run: (work:()=>Promise<void>)=>Promise<void>
  title: string
  name: string
  children: ReactNode
}

export function ResearchHistory({job,busy,model,save,refresh,run,title,name,children}:Props) {
  const [versions,setVersions]=useState<Version[]>([])
  const [selected,setSelected]=useState<number>()
  const [preview,setPreview]=useState<{body:string;pdf?:boolean}|null>(null)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const current=versions.at(-1)
  const older=selected!==undefined && selected!==current?.id
  useEffect(()=>{
    let active=true
    setSelected(undefined)
    jobsApi.researchVersions(job.id).then(({versions})=>{
      if(active){setVersions(versions);setError('')}
    }).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[job.id,job.updated_at])
  useEffect(()=>{
    if(!older || selected===undefined)return
    let active=true
    setPreview(null)
    jobsApi.researchPreview(job.id,selected).then(got=>{if(active)setPreview(got)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[selected,older,job.id])
  const send=()=>run(async()=>{
    if (!current || !message.trim() || older) return
    const question=message.trim()
    const {body,reply,stamp}=await jobsApi.editResearch(job.id,current.id,question,model())
    await save(body,{question,reply,stamp})
    setMessage('')
    await refresh()
  })
  return <div className="letter-workspace">
    <section className="letter-layout" aria-label="Research editor">
      <aside className="letter-history">
        <strong>Version history</strong>
        <select aria-label="Research version" disabled={!current || busy} value={selected??current?.id??''}
          onChange={e=>setSelected(Number(e.target.value))}>
          {!current && <option value="">No research yet</option>}
          {versions.map((v,i)=><option key={v.id} value={v.id}>Version {i+1}{v===current?' · current':''} · {new Date(v.created_at).toLocaleString()}</option>).reverse()}
        </select>
        {older && current && selected!==undefined && <>
          <button className="primary" disabled={busy || !preview} onClick={()=>void run(async()=>{
            await jobsApi.restoreResearch(job.id,current.id,selected)
            await refresh()
            setSelected(undefined)
          })}>Restore this version</button>
          <button disabled={busy} onClick={()=>setSelected(undefined)}>Back to current</button>
        </>}
        {error && <p role="alert">{error}</p>}
      </aside>
      <article className="letter-center">{older?<><strong>Research preview</strong>{preview?<ResearchPdf title={title} name={name} text={preview.body} url={preview.pdf?jobsApi.researchVersionUrl(job.id,selected!):undefined}/>:<p role="status">Loading...</p>}</>:children}</article>
      <aside className="letter-tools">
        <div className="letter-chat">
          <strong>Research chat</strong>
          <div className="letter-thread" role="log" ref={el=>{if(el)el.scrollTop=el.scrollHeight}}>
            {versions.map(v=>v.question && <div key={v.id}><p><strong>You</strong> {v.question}</p><p>{v.reply}</p></div>)}
          </div>
          {!current && <p>Save research first to edit it in chat.</p>}
          {older && <small>Restore this version to edit it.</small>}
          <form onSubmit={e=>{e.preventDefault();void send()}}>
            <label className="jobs-field">Request a research edit
              <textarea rows={3} maxLength={2000} disabled={busy||older||!current} value={message}
                onChange={e=>setMessage(e.target.value)} placeholder="Shorten the summary and keep the source links."/>
            </label>
            <button className="primary" disabled={busy||older||!current||!message.trim()}>Apply changes</button>
          </form>
        </div>
      </aside>
    </section>
  </div>
}
