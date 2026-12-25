import {useCallback,useEffect,useEffectEvent,useMemo,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {useCompanion,duplexText} from '../../interview/companion'
import {liveVia,useFishFirst,useFishKey} from '../../liveVoice'
import {NeuralInterviewer} from '../../interview/NeuralInterviewer'
import {TaskModel} from '../../jobs/JobModels'
import {template,canRun} from './drivers'
import {service} from './remote'
import {Submissions,useSubmissions,type Submission} from './Submissions'
import {extra,exercise,phases,preferredLanguage,languages,plainCall,type Challenge,type TechnicalJob,type Offer,type Language,type Review,type Turn} from './exercises'
import {initial,RoundSession,type Mode,type Replies} from './session'
import {Board} from './Board'
import {Editor} from './Editor'
import {Statement} from './Statement'
import {challengeOf,type LeetProblem} from './leetcode'
import type {Check} from './mistakes'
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
  const coached=history.filter(t=>t.role==='coach')
  const total=r.scores.reduce((a,b)=>a+b,0)
  const lines=r.criteria.map((c,i)=>c+' ('+r.scores[i]+'/4) · '+r.notes[i])
  const review=[task,total+' / 20',r.summary,...lines,r.next,'Reviewed by '+r.writer+(r.visual?' with whiteboard':''),...(coached.length?['Coaching during the round',...coached.map(t=>t.text)]:[])].join('\n\n')
  async function save(){
    setStatus('Saving...')
    try{
      const res=await fetch('/api/saved/interview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({history:history.filter(t=>t.role!=='coach').slice(-80),review})})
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

const MODE='ms.technical.mode'
const PRESSURE='ms.technical.pressure' // how readily the interviewer cuts in (40, 90; 0 = never)
const LANGUAGE='ms.technical.language'
const modes:{id:Mode;name:string;what:string}[]=[
  {id:'live',name:'Live voice',what:'Both sides can talk at once and interrupt. The interviewer also fills a long quiet with suggestions, hints and time pressure. Needs a companion running Live voice, usually a rented GPU, or a Fish Audio key stored in Companion settings.'},
  {id:'turns',name:'Turn by turn, with coaching',what:'The interviewer replies after each answer, with a short written coaching note. Runs on the normal companion, or with the voice of this device.'},
]

export default function Room({job,offer,description,problem,close}:{job:TechnicalJob;offer:Offer;description:string;problem?:LeetProblem;close:()=>void}){
  const link=useCompanion()
  const design=offer.kind==='design'
  const leet=useMemo(()=>problem&&challengeOf(problem),[problem])
  const [language,setLanguage]=useState<Language>(()=>{
    const kept=localStorage.getItem(LANGUAGE) as Language|null
    return kept&&languages.includes(kept)?kept:preferredLanguage(job.title+'\n'+description)
  })
  const [model,setModel]=useState('')
  const [vision,setVision]=useState('')
  const [variant,setVariant]=useState(0)
  const task=leet??exercise(offer.kind,job.title+' '+description,variant)
  const templateOf=(l:Language)=>leet?.starters?.[l]||template(l,task.call??plainCall)
  const starting=templateOf(language)
  // Each language keeps what was written in it, so changing over and back loses nothing
  const drafts=useRef<Partial<Record<Language,string>>>({})
  function switchTo(next:Language){
    drafts.current[language]=work.current.code
    work.current.code=drafts.current[next]??templateOf(next)
    work.current.tests=''
    localStorage.setItem(LANGUAGE,next)
    room.current?.speak(next)
    setLanguage(next)
  }
  const [state,set]=useState(initial)
  // Submissions: kept a problem, so the same one at another company shows them too
  const {items:submitted,error:unsaved,save,remove}=useSubmissions(design?'':problem?.slug??'practice-'+task.name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),problem?problem.id+'. '+problem.title:task.name,job.company)
  const ran=useRef<{code:string;check:Check}|null>(null)
  const onSubmit=useCallback((code:string,check:Check)=>{
    ran.current={code,check}
    save({language,code,passed:check.passed,total:check.total,kind:check.kind,text:check.text})
  },[save,language])
  const [loaded,setLoaded]=useState(0)
  function takeCode(s:Submission){
    const now=started?work.current.code:''
    if(now.trim()&&now.trim()!==starting.trim()&&now!==s.code&&!window.confirm('Replace the code in the editor with this submission?'))return
    drafts.current[language]=now||undefined
    drafts.current[s.language]=s.code
    work.current.code=s.code
    work.current.tests=''
    localStorage.setItem(LANGUAGE,s.language)
    room.current?.speak(s.language)
    setLanguage(s.language)
    setLoaded(n=>n+1)
  }
  const [typed,setTyped]=useState('')
  const [dirty,setDirty]=useState(false)
  const [pane,setPane]=useState<'work'|'talk'>('work')
  const [notes,setNotes]=useState('')
  const [started,setStarted]=useState(false)
  const liveWay=liveVia(link.duplex,useFishKey(),useFishFirst())
  const ready=!!liveWay
  const [chosen,setChosen]=useState(()=>localStorage.getItem(MODE) as Mode|null)
  const mode:Mode=chosen??(ready?'live':'turns')
  const turns=mode==='turns'
  const [replies,setReplies]=useState<Replies>('pause')
  const [pressure,setPressure]=useState(()=>{const n=Number(localStorage.getItem(PRESSURE)??40);return [0,40,90].includes(n)?n:40})
  const ref=useRef<HTMLDialogElement>(null)
  const log=useRef<HTMLDivElement>(null)
  const room=useRef<RoundSession|null>(null)
  const work=useRef({code:'',tests:'',notes:'',image:():string=>''})
  const snapshot=useCallback((f:()=>string)=>{work.current.image=f},[])
  const onCheck=useCallback((check:Check)=>room.current?.check(check),[])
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
  // The end of a round is a submission too: saved at once, then again with its assessment (the same code stays one entry)
  const keepEnd=useEffectEvent(()=>{
    const code=work.current.code
    if(design||!state.ended||!code.trim()||code.trim()===starting.trim())return
    const r=state.review, check=ran.current?.code===code?ran.current.check:null
    save({language,code,passed:check?.passed??0,total:check?.total??0,kind:check?.kind??'',text:check?.text??'',...(r&&{review:{score:r.scores.reduce((a,b)=>a+b,0),summary:r.summary,next:r.next}})})
  })
  useEffect(()=>{keepEnd()},[state.ended,state.review])
  function exit(){
    if((state.live||state.busy||started) && !window.confirm('Leave this round? Unsaved work and conversation will be lost.'))return
    room.current?.dispose()
    close()
  }
  async function start(){
    room.current?.dispose()
    if(!started&&!design)work.current.code=drafts.current[language]??starting
    const session=new RoundSession({job,offer,challenge:task,language:design?'':language,model,vision,mode,replies,liveUrl:liveWay?.url,pressure},work.current,set)
    room.current=session
    await session.start()
  }
  const left=Math.floor(state.clock/60)+':'+String(state.clock%60).padStart(2,'0')
  const disabled=!state.live||state.busy
  const share=()=>{setDirty(false);void room.current?.submit('',true)}
  return createPortal(<dialog ref={ref} className="tech-room" aria-label={offer.label+' interview'} onCancel={e=>{e.preventDefault();exit()}}>
    <header className="tech-title">
      <div><small>{job.company} · {job.title}</small><strong>{offer.label} interview</strong></div>
      {started && <><span className="tech-voice" role="status">{state.muted?'Mic muted · ':''}{state.status}</span>
        <b className={state.clock<300?'tech-low':''}>{left}</b></>}
      {state.live && state.status==='Interviewer speaking' && <button onClick={()=>room.current?.skip()}>Skip voice</button>}
      {state.live && turns && state.status!=='Interviewer speaking' && <button className="primary" disabled={disabled} title="Ask the interviewer to reply now" onClick={()=>void room.current?.submit()}>Reply</button>}
      {state.live && <button onClick={()=>room.current?.mute()}>{state.muted?'Unmute':'Mute'}</button>}
      {state.live && <button className={turns?undefined:'primary'} onClick={()=>{if(window.confirm('End the round and assess the work now?'))void room.current?.finish()}}>Finish</button>}
      <button onClick={exit} aria-label="Leave interview">Close</button>
    </header>
    {!started && !state.live ? <section className="tech-lobby">
      <small>{offer.minutes} MINUTES</small>
      <h2>{design?'Design a production system':'Solve a programming challenge'}</h2>
      <p>{design?'Clarify requirements, sketch an architecture and defend it through a failure scenario.':'Talk through a solution, implement it, test edge cases and defend language and framework decisions.'}</p>
      {problem?<blockquote><strong>LeetCode {problem.id}. {problem.title}</strong><br/>{problem.difficulty}, tagged with this company on LeetCode{problem.recent&&', asked in the last '+problem.recent}.{!leet?.tests&&' Its examples cannot be run here, so the interviewer reviews the code.'}</blockquote>:
        <blockquote><strong>{offer.general?'General practice':'From the interview research'}</strong><br/>{offer.evidence}</blockquote>}
      {!offer.general && !problem && <p>This is an original simulation. The research describes the format, not a guaranteed question.</p>}
      <div className="tech-modes" role="group" aria-label="Conversation">{modes.map(m=><button key={m.id} aria-pressed={mode===m.id} disabled={state.busy} onClick={()=>{localStorage.setItem(MODE,m.id);setChosen(m.id)}}><strong>{m.name}</strong><span>{m.what}</span></button>)}</div>
      <div className="tech-config">
        {!design && <label className="job-model">Language<select value={language} onChange={e=>{localStorage.setItem(LANGUAGE,e.target.value);setLanguage(e.target.value as Language)}}>{languages.map(l=><option key={l}>{l}</option>)}</select></label>}
        {!problem && <label className="job-model">Practice set<select value={variant} onChange={e=>{drafts.current={};setLoaded(0);setVariant(Number(e.target.value))}}><option value={0}>Role match</option>{[1,2,3].map(n=><option key={n} value={n}>Alternative {n}</option>)}{!design&&extra.map((e,i)=><option key={e.name} value={4+i}>{e.name}</option>)}</select></label>}
        {turns && <label className="job-model">Interviewer replies<select value={replies} onChange={e=>setReplies(e.target.value as Replies)}><option value="pause">After a 4 second pause</option><option value="ask">When Reply is pressed</option></select></label>}
        {(!turns||!design) && <label className="job-model" title={(design?'':'The examples run at each pause in the typing. When mistakes pile up, the interviewer cuts in with a question about them. Code that cannot be run here is read by the interviewer instead, at most every 45 seconds. ')+(turns?'':'With the live voice a long quiet also brings a suggestion, an edge case or the time left. ')+'Each one is a request to the writer.'}>Interviewer cuts in<select value={pressure} onChange={e=>{const n=Number(e.target.value);localStorage.setItem(PRESSURE,String(n));setPressure(n)}}><option value={40}>Often: {[!design&&'after 3 mistakes',!turns&&'after 40 seconds of quiet'].filter(Boolean).join(', or ')}</option><option value={90}>Sometimes: {[!design&&'after 5 mistakes',!turns&&'after 90 seconds of quiet'].filter(Boolean).join(', or ')}</option><option value={0}>Only when spoken to</option></select></label>}
        <TaskModel task="Interviewer" value={model} onChange={setModel} disabled={state.busy}/>
        {design && <TaskModel task="Vision" value={vision} onChange={setVision} disabled={state.busy}/>}
      </div>
      <p>{turns?'The microphone stays open except while the interviewer speaks, so thinking aloud is heard. The clock stops while a reply is prepared.':'Use headphones. The microphone stays live and interrupting works.'} Speech is transcribed and the writer receives the conversation, job requirements and current work. {design?'Sharing or finishing sends the board to a vision writer. Use Claude Code or a compatible API model.':!canRun(language,task.call??plainCall,task.tests,starting)?'The examples cannot be run in this language, so the interviewer reads the code instead.':service(language)?'The code is compiled and run by '+service(language)+', a public service that receives it.':'The code runs in this browser.'+(language==='TypeScript'?' Types are not checked.':'')}</p>
      <Submissions items={submitted} error={unsaved} use={takeCode} remove={remove}/>
      {loaded>0 && <p role="status">The round starts with that submission in the editor.</p>}
      <p className="tech-connection">{turns?(link.found?'Companion connected'+(link.face?', face ready':link.hasFace?', the face loads at the start':''):'No companion connected: this device speaks, and the next available writer replies'):
        liveWay?'Live voice ready: '+liveWay.name:duplexText(link.duplex)+'. Connect a companion running Live voice, store a Fish Audio key in Companion settings, or choose Turn by turn.'}</p>
      {state.error && <p role="alert">{state.error}</p>}
      <button className="primary" disabled={(!turns&&!ready)||state.busy} onClick={()=>void start()}>{state.busy?state.status:'Start interview'}</button>
    </section>:<>
      <nav className="tech-phases" aria-label="Interview progress">
        {phases[offer.kind].map((s,i)=><span key={s} aria-current={state.phase===i?'step':undefined}>{i+1} · {s}</span>)}
      </nav>
      <div className="tech-mobile"><button aria-pressed={pane==='work'} onClick={()=>setPane('work')}>Workspace</button><button aria-pressed={pane==='talk'} onClick={()=>setPane('talk')}>Conversation</button></div>
      <div className="tech-stage" data-pane={pane}>
        <section className={'tech-work'+(problem?' tech-split':'')}>
          {problem?<Statement problem={problem}/>:<Brief task={task}/>}
          {design?<><Board snapshot={snapshot} changed={()=>setDirty(true)}/>
            <textarea aria-label="Design notes" rows={3} value={notes} placeholder="Capacity estimates, contracts and assumptions..." onChange={e=>{work.current.notes=e.target.value;setNotes(e.target.value)}}/></>:
            <div><Editor key={language+loaded} language={language} change={switchTo} tests={task.tests??[]} call={task.call} initial={starting} draft={drafts.current[language]} onWork={onWork} onCheck={onCheck} onSubmit={onSubmit}/>
              {state.live && <button disabled={disabled} onClick={share}>Discuss my code</button>}
              <Submissions items={submitted} error={unsaved} use={takeCode} remove={remove}/></div>}
          {design && state.live && <button disabled={disabled} onClick={share}>{dirty?'Share updated whiteboard':'Share whiteboard'}</button>}
        </section>
        <aside className="tech-conversation">
          {link.face && state.live && <div className="tech-face"><NeuralInterviewer feed={link.face.feed} autoStart/></div>}
          <strong>Conversation</strong>
          <div role="log" ref={log}>{state.history.map((turn,i)=><div key={i} className={turn.role}><small>{turn.role==='candidate'?'Candidate':turn.role==='coach'?'Coaching':'Interviewer'}</small><p>{turn.text}</p></div>)}</div>
          {state.writer && <small>{state.writer}{state.visual?' · Diagram reviewed':''}</small>}
          {state.live && <form onSubmit={e=>{e.preventDefault();if(typed.trim()&&!disabled){void room.current?.submit(typed);setTyped('')}}}>
            <input value={typed} aria-label="Type a clarification" onChange={e=>setTyped(e.target.value)} maxLength={1800} placeholder={design?'Or type a clarification...':'Or type a question, or ask for a clue...'}/>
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

