import {useCallback,useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {useCompanion,duplexText} from '../../interview/companion'
import {NeuralInterviewer} from '../../interview/NeuralInterviewer'
import {TaskModel} from '../../jobs/JobModels'
import {extra,exercise,phases,preferredLanguage,starters,type Challenge,type TechnicalJob,type Offer,type Language,type Review,type Turn} from './exercises'
import {initial,RoundSession} from './session'
import {Board} from './Board'
import {Editor} from './Editor'
import './room.css'

function Brief({task}:{task:Challenge}){
  return <section className="tech-brief">
    <h2>{task.name}</h2><p>{task.prompt}</p>
    <div className="tech-scale">{task.scale}</div>
    {task.tests?<div className="tech-sample"><code>{task.example}</code></div>:
      <div className="tech-flow">{task.example.split(' → ').map((step,i)=>
        <div key={step}>
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            {i===0?<><rect x="3" y="5" width="26" height="18" rx="3"/><path d="M10 27h12M16 23v4M8 12h15M8 16h9"/></>:
              i===1?<><circle cx="16" cy="16" r="12"/><path d="M16 8v8l6 4"/></>:
              <><rect x="7" y="2" width="18" height="28" rx="4"/><path d="m11 15 4 4 7-8M14 26h4"/></>}
          </svg>{step}
        </div>)}</div>}
  </section>
}

function Report({review:r,history,task}:{review:Review;history:Turn[];task:string}){
  const [status,setStatus]=useState('')
  const total=r.scores.reduce((a,b)=>a+b,0)
  const lines=r.criteria.map((c,i)=>c+' ('+r.scores[i]+'/4) · '+r.notes[i])
  const review=[task,total+' / 20',r.summary,...lines,r.next,'Reviewed by '+r.writer+(r.visual?' with whiteboard':'')].join('\n\n')
  async function save(){
    setStatus('Saving…')
    try{
      const res=await fetch('/api/saved/interview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({history:history.slice(-80),review})})
      if(!res.ok)throw Error()
      setStatus('Saved in Progress')
    }catch{setStatus('Save failed. Try again.')}
  }
  return <section className="tech-report">
    <small>ASSESSMENT · {r.writer}{r.visual?' · Whiteboard reviewed':''}</small>
    <h2>{total} / 20</h2><p>{r.summary}</p>
    {r.criteria.map((c,i)=><div key={c}><strong>{c} · {r.scores[i]}/4</strong><progress max={4} value={r.scores[i]}/><p>{r.notes[i]}</p></div>)}
    <h3>Next attempt</h3><p>{r.next}</p>
    {history.some(t=>t.role==='candidate') && <button disabled={status.startsWith('Sav')&&!status.includes('failed')} onClick={()=>void save()}>Save transcript and review to Progress</button>}
    <p role="status">{status}</p>
  </section>
}

export default function Room({job,offer,description,close}:{job:TechnicalJob;offer:Offer;description:string;close:()=>void}){
  const link=useCompanion()
  const design=offer.kind==='design'
  const [language,setLanguage]=useState<Language>(preferredLanguage(job.title+'\n'+description))
  const [model,setModel]=useState('')
  const [vision,setVision]=useState('')
  const [variant,setVariant]=useState(0)
  const task=exercise(offer.kind,job.title+' '+description,variant)
  const [state,set]=useState(initial)
  const [typed,setTyped]=useState('')
  const [dirty,setDirty]=useState(false)
  const [pane,setPane]=useState<'work'|'talk'>('work')
  const [notes,setNotes]=useState('')
  const [started,setStarted]=useState(false)
  const ref=useRef<HTMLDialogElement>(null)
  const log=useRef<HTMLDivElement>(null)
  const room=useRef<RoundSession|null>(null)
  const work=useRef({code:'',tests:'',notes:'',image:():string=>''})
  const snapshot=useCallback((f:()=>string)=>{work.current.image=f},[])
  const onWork=useCallback((code:string,tests:string)=>{Object.assign(work.current,{code,tests})},[])
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    const stop=()=>room.current?.dispose()
    window.addEventListener('pagehide',stop)
    return ()=>{stop();dialog.close();window.removeEventListener('pagehide',stop)}
  },[])
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[state.history,pane])
  useEffect(()=>{if(state.live)setStarted(true)},[state.live])
  function exit(){
    if((state.live||state.busy||started) && !window.confirm('Leave this round? Unsaved work and conversation will be lost.'))return
    room.current?.dispose()
    close()
  }
  async function start(){
    room.current?.dispose()
    if(!started)work.current.code=starters[language]
    const session=new RoundSession({job,offer,challenge:task,language:design?'':language,model,vision},work.current,set)
    room.current=session
    await session.start()
  }
  const left=Math.floor(state.clock/60)+':'+String(state.clock%60).padStart(2,'0')
  const ready=!!link.duplex?.running
  const disabled=!state.live||state.busy
  const share=()=>{setDirty(false);void room.current?.submit('',true)}
  return createPortal(<dialog ref={ref} className="tech-room" aria-label={offer.label+' interview'} onCancel={e=>{e.preventDefault();exit()}}>
    <header className="tech-title">
      <div><small>{job.company} · {job.title}</small><strong>{offer.label} interview</strong></div>
      {started && <><span className="tech-voice" role="status">{state.muted?'Mic muted · ':''}{state.status}</span>
        <b className={state.clock<300?'tech-low':''}>{left}</b></>}
      {state.live && <button onClick={()=>room.current?.mute()}>{state.muted?'Unmute':'Mute'}</button>}
      {state.live && <button className="primary" onClick={()=>{if(window.confirm('End the live round and assess your work now?'))void room.current?.finish()}}>Finish</button>}
      <button onClick={exit} aria-label="Leave interview">Close</button>
    </header>
    {!started && !state.live ? <section className="tech-lobby">
      <small>LIVE DUPLEX · {offer.minutes} MINUTES</small>
      <h2>{design?'Design a production system':'Solve a programming challenge'}</h2>
      <p>{design?'Clarify requirements, sketch an architecture and defend it through a failure scenario.':'Talk through a solution, implement it, test edge cases and defend language and framework decisions.'}</p>
      <blockquote><strong>From this job’s research</strong><br/>{offer.evidence}</blockquote>
      <p>This is an original simulation. The research describes the format, not a guaranteed question.</p>
      <div className="tech-config">
        {!design && <label className="job-model">Language<select value={language} onChange={e=>setLanguage(e.target.value as Language)}>{Object.keys(starters).map(l=><option key={l}>{l}</option>)}</select></label>}
        <label className="job-model">Practice set<select value={variant} onChange={e=>setVariant(Number(e.target.value))}><option value={0}>Role match</option>{[1,2,3].map(n=><option key={n} value={n}>Alternative {n}</option>)}{!design&&extra.map((e,i)=><option key={e.name} value={4+i}>{e.name}</option>)}</select></label>
        <TaskModel task="Interviewer" value={model} onChange={setModel} disabled={state.busy}/>
        {design && <TaskModel task="Vision" value={vision} onChange={setVision} disabled={state.busy}/>}
      </div>
      <p>Use headphones. The microphone stays live and you can interrupt. Speech is transcribed and the writer receives the conversation, job requirements and current work. {design?'Sharing or finishing sends the board to a vision writer. Use Claude Code or a compatible API model.':'Python and JavaScript run local examples. Other languages receive a code review.'}</p>
      <p className="tech-connection">{ready?'Live voice ready':duplexText(link.duplex)}{!ready?' · Connect a companion running Live voice to start.':''}</p>
      {state.error && <p role="alert">{state.error}</p>}
      <button className="primary" disabled={!ready||state.busy} onClick={()=>void start()}>{state.busy?state.status:'Start live interview'}</button>
    </section>:<>
      <nav className="tech-phases" aria-label="Interview progress">
        {phases[offer.kind].map((s,i)=><span key={s} aria-current={state.phase===i?'step':undefined}>{i+1} · {s}</span>)}
      </nav>
      <div className="tech-mobile"><button aria-pressed={pane==='work'} onClick={()=>setPane('work')}>Workspace</button><button aria-pressed={pane==='talk'} onClick={()=>setPane('talk')}>Conversation</button></div>
      <div className="tech-stage" data-pane={pane}>
        <section className="tech-work">
          <Brief task={task}/>
          {design?<><Board snapshot={snapshot} changed={()=>setDirty(true)}/>
            <textarea aria-label="Design notes" rows={3} value={notes} placeholder="Capacity estimates, contracts and assumptions…" onChange={e=>{work.current.notes=e.target.value;setNotes(e.target.value)}}/></>:
            <Editor language={language} tests={task.tests!} initial={starters[language]} onWork={onWork}/>}
          {state.live && <button disabled={disabled} onClick={share}>{design?(dirty?'Share updated whiteboard':'Share whiteboard'):'Discuss my code'}</button>}
        </section>
        <aside className="tech-conversation">
          {link.face && state.live && <div className="tech-face"><NeuralInterviewer feed={link.face.feed} autoStart/></div>}
          <strong>Conversation</strong>
          <div role="log" ref={log}>{state.history.map((turn,i)=><div key={i} className={turn.role}><small>{turn.role==='candidate'?'You':'Interviewer'}</small><p>{turn.text}</p></div>)}</div>
          {state.writer && <small>{state.writer}{state.visual?' · Diagram reviewed':''}</small>}
          {state.live && <form onSubmit={e=>{e.preventDefault();if(typed.trim()&&!disabled){void room.current?.submit(typed);setTyped('')}}}>
            <input value={typed} aria-label="Type a clarification" onChange={e=>setTyped(e.target.value)} maxLength={1800} placeholder="Or type a clarification…"/>
            <button disabled={disabled||!typed.trim()}>Send</button>
          </form>}
        </aside>
      </div>
      {state.error && <div className="tech-retry" role="alert">{state.error}
        {state.live && <button onClick={()=>void room.current?.submit('',state.error.includes('vision'))}>Retry</button>}
        {!state.live && <button onClick={()=>void room.current?.finish()}>Retry assessment</button>}
        {design && state.ended && <button onClick={()=>void room.current?.finish(true)}>Assess without image</button>}
      </div>}
      {state.review && <div className="tech-results"><Report review={state.review} history={state.history} task={job.company+' · '+task.name}/></div>}
    </>}
  </dialog>,document.body)
}

