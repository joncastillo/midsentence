import {useCallback,useEffect,useRef,useState} from 'react'
import type {Language} from './exercises'

// What was submitted for a problem (user, 2026-12-26), kept with the account: hosted/src/codinghistory.ts.
export type Submission={at:string;language:Language;code:string;passed:number;total:number;kind:string;text:string;company:string;review?:{score:number;summary:string;next:string}}
const API='/api/practice/coding'
const query=(problem:string,at='')=>API+'?problem='+encodeURIComponent(problem)+(at&&'&at='+encodeURIComponent(at))
async function ask(url:string,init?:RequestInit){
  const r=await fetch(url,init)
  const body=await r.json().catch(()=>null) as {items?:Submission[];detail?:string}|null
  if(!r.ok||!body?.items)throw new Error(body?.detail??'The submissions could not be reached.')
  return body.items
}
export type Tried=Record<string,{tries:number;solved:boolean}>
export const triedProblems=async():Promise<Tried>=>{const r=await fetch(API);return r.ok?((await r.json()) as {problems?:Tried}).problems??{}:{}}

export function useSubmissions(problem:string,name:string,company:string){
  const [items,setItems]=useState<Submission[]>([])
  const [error,setError]=useState('')
  const now=useRef(problem)
  const last=useRef<Promise<unknown>>(Promise.resolve())
  // One at a time: each save reads the row the one before it wrote
  const change=useCallback((work:()=>Promise<Submission[]>,failed:string)=>{
    last.current=last.current.then(work).then(list=>{if(now.current===problem){setItems(list);setError('')}}).catch((e:Error)=>{if(now.current===problem)setError(failed+e.message)})
  },[problem])
  useEffect(()=>{
    now.current=problem
    setItems([])
    setError('')
    if(problem)change(()=>ask(query(problem)),'')
  },[problem,change])
  const save=useCallback((s:Omit<Submission,'at'|'company'>)=>{
    if(problem)change(()=>ask(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...s,problem,name,company})}),'This submission was not saved. ')
  },[problem,name,company,change])
  const remove=useCallback((at:string)=>change(()=>ask(query(problem,at),{method:'DELETE'}),'It was not deleted. '),[problem,change])
  return {items,error,save,remove}
}

const said=(s:Submission)=>!s.total?(s.kind==='syntax'?'Does not compile':'Not run'):!s.kind||s.passed===s.total?'Passed':s.kind==='syntax'?'Does not compile':s.kind==='timeout'?'Ran too long':s.passed+' / '+s.total+' passed'
export function Submissions({items,error,use,remove}:{items:Submission[];error:string;use:(s:Submission)=>void;remove:(at:string)=>void}){
  if(!items.length&&!error)return null
  return <div className="tech-history">
    {error && <p role="alert">{error}</p>}
    {items.length>0 && <details><summary>Submissions ({items.length})</summary>
      <ol>{items.map(s=><li key={s.at}><details>
        <summary><strong className={said(s)==='Passed'?'passed':undefined}>{said(s)}</strong> {s.language}, {new Date(s.at).toLocaleString([],{dateStyle:'medium',timeStyle:'short'})}{s.review&&', assessed '+s.review.score+' / 20'}</summary>
        {s.text && <pre>{s.text}</pre>}
        <pre className="code">{s.code}</pre>
        {s.review && <p>{s.review.summary}<br/><strong>Next:</strong> {s.review.next}</p>}
        <div className="tech-tools"><button onClick={()=>use(s)}>Use this code</button><button onClick={()=>{if(window.confirm('Delete this submission?'))remove(s.at)}}>Delete</button></div>
      </details></li>)}</ol></details>}
  </div>
}
