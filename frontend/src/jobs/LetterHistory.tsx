import { useJobModel } from './JobModels'
import { useEffect, useRef, useState } from 'react'
import { jobsApi, type LetterEntry } from './jobsApi'
import { downloadLetter } from './documents'
import { startWriting, useRunning } from './running'

type Props = {
  job:{id:number; title:string; company:string; cover_letter:string; originals?:{cover_letter?:unknown}}
  changed:(text:string)=>void
  busy:boolean
}

// What the judge found that must go, in words (hosted letterJudge.ts); the letter rules already answer in a sentence.
const FAULTS:Record<string,string>={
  unsupportedExperience:'Claims experience the resume, stories and projects do not show.',
  unsupportedCompanyClaim:'Says something about the employer or its team that the material does not support.',
  wrongRoleOrEmployer:'Names the wrong role or employer.',
  evaluationWork:'Mentions AI model evaluation work.',
  stockLanguage:'Uses stock or formulaic phrases.',
}

export function LetterHistory({job,changed,busy:blocked}:Props) {
  const where='applications'
  const live=useRunning().runs.find(r=>r.kind==='letter' && r.id===job.id)
  const running=live?.status==='running'
  const busy=blocked || running
  const progress=live?.step || live?.note || live?.error || ''
  const sent=useRef(false)
  const grading=useRef(false) // a graded older version stays on show
  const [own,setOwn]=useState<string|null>(null) // a letter being written or pasted
  const [entries,setEntries]=useState<LetterEntry[]>([])
  const [version,setVersion]=useState<number>()
  const [askOnly,setAskOnly]=useState(false)
  const [message,setMessage]=useState('')
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const letters=useJobModel('Letter')
  const judge=useJobModel('Judge')
  const locked=pending || busy || letters.saving
  const [refresh,setRefresh]=useState(0)
  const drafts=entries.filter(e=>e.draft)
  const latest=drafts.at(-1)
  const selected=drafts.find(e=>e.id===version) || latest
  const score=(e:LetterEntry)=>e.review_json?JSON.parse(e.review_json) as {target?:number; score:number; scores:Record<string,number>;feedback:string;judge:string;round?:number;rejected:string[]}:undefined
  const review=selected && score(selected)
  const older=selected && latest && selected.id!==latest.id
  const text=older ? selected.draft : job.cover_letter
  useEffect(()=>{
    if (!job.cover_letter && !progress) return
    let active=true
    jobsApi.letters(where,job.id).then(r=>{
      if (active) { setEntries(r.entries); setError('') }
    }).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[where,job.id,job.cover_letter,refresh,busy])
  useEffect(()=>{
    if (!live?.ended || live.status!=='done') return
    if (!grading.current) setVersion(undefined)
    grading.current=false
    if (sent.current) setMessage('')
    sent.current=false
  },[live?.ended])
  // Written on the site: it goes on when this page is left
  async function start(body:Record<string,unknown>) {
    setPending(true)
    setError('')
    try { await startWriting('letter',job.id,{model:letters.model(),judge:judge.model(),...body}) }
    catch(e) {sent.current=false;setError((e as Error).message)}
    finally {setPending(false)}
  }
  const grade=(id:number)=>{grading.current=true;return start({grade:true,version:id})}
  async function saveOwn() {
    if (!own?.trim() || locked) return
    setPending(true)
    setError('')
    try {
      const r=await jobsApi.ownLetter(job.id,own)
      setOwn(null)
      setVersion(undefined)
      changed(r.text)
      await grade(r.id)
      setRefresh(n=>n+1)
    } catch(e) {setError((e as Error).message)}
    finally {setPending(false)}
  }
  async function send(restore=false) {
    if (!selected || pending || busy || (!restore && !message.trim())) return
    if (!restore) {
      sent.current=true
      return start({version:selected.id,ask:message,askOnly})
    }
    setPending(true)
    setError('')
    try {
      const r=await jobsApi.restoreLetter(where,job.id,selected.id)
      setVersion(undefined)
      if (r.text!==job.cover_letter) changed(r.text)
      setRefresh(n=>n+1)
    } catch(e) {setError((e as Error).message)}
    finally {setPending(false)}
  }
  return <div className="letter-workspace">
    <section className="job-letter letter-layout" aria-label="Cover letter editor">
      <aside className="letter-history" aria-label="Version history">
        <strong>Version history</strong>
        <select aria-label="Cover letter version" value={selected?.id ?? ''} disabled={locked || !latest} onChange={e=>setVersion(Number(e.target.value))}>
          {!latest && <option value="">No drafts yet</option>}
          {drafts.map((e,i)=><option key={e.id} value={e.id}>Version {i+1}{e===latest?' · current':''} {score(e) && ' · '+score(e)?.score+'%'} {e.created_at && ' · '+new Date(e.created_at).toLocaleString()}</option>).reverse()}
        </select>
        {selected && <small className="muted">{selected.writer}{selected.created_at && ' · '+new Date(selected.created_at).toLocaleString()}</small>}
        {older && <>
          <button className="primary" disabled={locked} onClick={()=>void send(true)}>Restore this version</button>
          <button disabled={locked} onClick={()=>setVersion(undefined)}>Back to current</button>
        </>}
        <button disabled={locked} onClick={()=>{setVersion(undefined);void start({})}}>{running?'Working…':!job.cover_letter?'Generate cover letter':'Generate new cover letter'}</button>
        <button disabled={locked || own!==null} onClick={()=>setOwn('')}>Write cover letter</button>
        {selected && own===null && <button disabled={locked} onClick={()=>void grade(selected.id)}>{review?'Grade again':'Grade this letter'}</button>}
        {progress && <small role={live?.status==='failed'?'alert':'status'}>{running && <span className="spinner" aria-hidden="true" />} {progress}</small>}
        {running && <small className="muted">This continues if the page is left.</small>}
      {review && <details open={window.matchMedia("(min-width: 900px)").matches}>
        <summary><strong>{review.score}%</strong> · {review.rejected?.length?'Needs fixing':review.score>=(review.target??95)?'Target reached':'Below target'} ({review.target??95}%){review.round?' · Draft '+review.round:''} · {review.judge}</summary>
        {!!review.rejected?.length && <ul>{review.rejected.map(r=><li key={r}>{FAULTS[r] ?? r}</li>)}</ul>}
        <p>{review.feedback}</p>
        <div className="letter-scores">{Object.entries(review.scores).map(([label,value])=>
          <div key={label}>{label} <strong>{value}%</strong><meter min="0" max="100" value={value}/></div>)}</div>
      </details>}
      </aside>
      {own!==null ? <article className="letter-center">
        <div className="controls"><strong>Write cover letter</strong>
          <small className="muted">{own.trim()?own.trim().split(/\s+/).length:0} words</small>
        </div>
        <textarea className="letter-own" autoFocus aria-label="Cover letter" maxLength={8000} value={own} disabled={pending} onChange={e=>setOwn(e.target.value)} placeholder="Write or paste a cover letter here." />
        <div className="controls">
          <button className="primary" disabled={!own.trim() || locked} onClick={()=>void saveOwn()}>{pending?'Saving…':'Save and grade'}</button>
          <button disabled={pending} onClick={()=>{if(!own.trim() || window.confirm('Discard this letter?'))setOwn(null)}}>Cancel</button>
        </div>
        <small className="muted">Saved word for word as a new version. Grading never changes the letter.</small>
        {error && <p role="alert">{error}</p>}
      </article> : <article className="letter-center">
        <div className="controls"><strong>{older?'Version '+(drafts.indexOf(selected)+1)+' preview':'Current cover letter'}</strong>
          {text && <small className="muted">{text.trim().split(/\s+/).length} words</small>}
        </div>
        {older && <small>Preview only. Restore to make this the current letter, or edit to create a new version.</small>}
        <pre>{text || 'Your cover letter will appear here.'}</pre>
        {text && <div className="controls">
          {(!job.originals?.cover_letter || older) && <button onClick={()=>void downloadLetter(text,job.company,job.title)}>Download Word (.docx)</button>}
          <button onClick={()=>void navigator.clipboard.writeText(text).catch(()=>null)}>Copy</button>
        </div>}
      </article>}
      <aside className="letter-tools" aria-label="Chat and model settings">
        <div className="letter-chat">
          <strong>Cover letter chat</strong>
      <div className="letter-thread" role="log" ref={el=>{if(el)el.scrollTop=el.scrollHeight}}>
        {entries.map(e=>e.ask || e.reply || score(e)?.rejected.length ? <div key={e.id}>
          {!!score(e)?.rejected.length && <p>{score(e)?.round?'Draft '+score(e)?.round:'Version '+(drafts.indexOf(e)+1)} · {score(e)?.score}% {score(e)?.rejected.length?'· Rejected':''} · {score(e)?.feedback}</p>}
          {e.ask && <p><strong>You</strong> {e.ask}</p>}
          <p><strong>{e.writer}{e.draft?' · Version '+(drafts.indexOf(e)+1):''}</strong> {e.reply || (e.draft?'Draft updated.':'')}</p>
        </div>:null)}
      </div>
      {!latest && <p className="muted">Generate a letter to start editing.</p>}
      {latest && <form onSubmit={e=>{e.preventDefault();void send()}}>
        <label className="jobs-field">Ask a question or request an edit
          <textarea rows={2} maxLength={2000} value={message} disabled={pending || running} onChange={e=>setMessage(e.target.value)}
            placeholder="Could you lead with my embedded work and shorten the closing paragraph?" />
        </label>
        <label><input type="checkbox" disabled={pending} checked={askOnly} onChange={e=>setAskOnly(e.target.checked)} /> Ask only (leave the letter unchanged)</label>
        <button className="primary"  disabled={!selected || !message.trim() || locked}>{running?progress || 'Working…':pending?'Working…':askOnly?'Ask':'Apply changes'}</button>
      </form>}
        {error && <p role="alert">{error}</p>}
        </div>
        <div className="letter-settings">
          <strong>Model settings</strong>
          {letters.picker(locked)}
          {judge.picker(locked)}
          {letters.controls(locked)}
        </div>
      </aside>
    </section>
  </div>
}
