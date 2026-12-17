import {lazy,Suspense,useState,useEffect} from 'react'
import type {TechnicalJob,Offer} from './exercises'
import './room.css'
import {practiceApi} from '../practiceApi'
export function LiveInterviews({jobs}:{jobs:()=>void}){
  const [job,setJob]=useState<TechnicalJob|null>()
  const [error,setError]=useState(false)
  useEffect(()=>{
    let active=true
    practiceApi.course().then(data=>{if(active)setJob(data.technical??null)}).catch(()=>{if(active)setError(true)})
    return ()=>{active=false}
  },[])
  return <section className="live-home">
    <small>CODING AND SYSTEM DESIGN</small>
    {job?.rounds.length?<><h2>{job.company} · {job.title}</h2>
      <p>{job.rounds.some(r=>!r.general)?'Rounds marked From research were found in the interview research for this role. ':'The interview research has not confirmed a coding or system design round for this role. Both can still be practised. '}Each runs with Live voice, or turn by turn with coaching on the normal companion.</p>
      <Launch job={job} description={job.description}/>
    </>:error?<p role="alert">Could not load interview research. Reopen this tab to retry.</p>:job===undefined?<p>Checking interview research...</p>:<>
      <h2>No live rounds confirmed</h2><p>Select a shortlisted job and run interview research. Live rounds appear here when the research identifies one for that role.</p>
      <button onClick={jobs}>Open Shortlisted</button></>}
  </section>
}
const Room=lazy(()=>import('./Room'))
export function Launch({job,description}:{job:TechnicalJob;description:string}){
  const [offer,open]=useState<Offer>()
  return <div className="tech-launch">
    {job.rounds.map(r=><button key={r.kind} onClick={()=>open(r)}>
      <svg width="32" height="32" viewBox="0 0 32 32" stroke="currentColor" fill="none" strokeWidth="2" aria-hidden="true">
        {r.kind==='coding'?<path d="M10 9 3 16l7 7M22 9l7 7-7 7M19 4l-6 24"/>:<path d="M10 2h12v8H10zM16 10v6M6 22v-6h20v6M1 22h10v8H1zM21 22h10v8H21z"/>}
      </svg><span><small>{r.general?'GENERAL PRACTICE':'FROM RESEARCH'}, {r.minutes} MIN</small><strong>{r.label}</strong></span>↗</button>)}
    {offer&&<Suspense fallback={<span>Opening...</span>}><Room {...{job,description,offer}} close={()=>open(undefined)}/></Suspense>}
  </div>
}
