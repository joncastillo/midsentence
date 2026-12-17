import {useEffect,useRef,useState} from 'react'
import {jobsApi,type ApplicationFull,type ApplicationTurn} from './jobsApi'
import {useJobModel} from './JobModels'

export function ApplicationChat({job,visible}:{job:ApplicationFull;visible:boolean}) {
  const model=useJobModel('Chat')
  const [turns,setTurns]=useState<ApplicationTurn[]>()
  const [draft,setDraft]=useState('')
  const [pending,setPending]=useState('')
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const log=useRef<HTMLDivElement>(null)
  const id=job.id
  const [reload,setReload]=useState(0)
  useEffect(()=>{
    if(!visible || turns)return
    let active=true
    setError('')
    jobsApi.conversation(id).then(data=>{if(active)setTurns(data.turns)})
      .catch(()=>{if(active)setError('Could not load this conversation.')})
    return ()=>{active=false}
  },[visible,id,reload,turns])
  useEffect(()=>{
    if(visible && log.current)log.current.scrollTop=log.current.scrollHeight
  },[visible,turns,pending])
  async function send(){
    const question=draft.trim()
    if(!turns || !question || busy)return
    setPending(question)
    setDraft('')
    setError('')
    setBusy('Reading application and profile…')
    try{
      const result=await jobsApi.ask(id,question,turns.at(-1)?.id ?? 0,model.model(),setBusy)
      setTurns(result.turns)
    }catch(e){
      setError((e as Error).message)
      setDraft(question)
    }finally{setBusy('');setPending('')}
  }
  return <div hidden={!visible}>
    <section className="application-chat" aria-label="Application chat">
      <div className="chat-heading"><strong>Chat about {job.company}</strong>{model.picker(!!busy)}</div>
      <details><summary>What the model can read</summary>
        <p>Each message shares this conversation, the current job description, resume, cover letter, research, other job documents, role notes and job fit answers with the writer. It also includes your master resume, contact details, projects and included stories. Files are read as extracted text. Chat leaves your documents unchanged.</p>
      </details>
      <div ref={log} role="log" className="application-thread">
        {turns?.length===0 && !pending && <div className="chat-starters">
          <strong>What would you like to explore?</strong>
          {['Which requirements are least supported by my resume?', 'Which of my stories would work best in this interview?', 'Compare my cover letter with the research and flag any unsupported claims.'].map(q=>
            <button key={q} onClick={()=>setDraft(q)}>{q}</button>)}
        </div>}
        {turns?.map(turn=><article key={turn.id}>
          <p className="chat-question">{turn.question}</p>
          <small>{turn.writer} · {new Date(turn.created_at).toLocaleString()}</small>
          <p>{turn.answer}</p>
        </article>)}
        {pending && <p className="chat-question">{pending}</p>}
        {busy && <p role="status">{busy}</p>}
      </div>
      {error && <div role="alert">{error} <button onClick={()=>{setTurns(undefined);setReload(v=>v+1)}}>Reload chat</button></div>}
      <form onSubmit={e=>{e.preventDefault();void send()}}>
        <textarea rows={3} aria-label="Question about this application" placeholder="Ask about this application…" value={draft} maxLength={6000} disabled={!!busy}
          onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();void send()}
          }}/>
        <button className="primary" disabled={!turns || !draft.trim() || !!busy}>Send</button>
      </form>
    </section>
  </div>
}
