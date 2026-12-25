import {useEffect,useRef,useState} from 'react'
import {EditorView,basicSetup} from 'codemirror'
import {keymap} from '@codemirror/view'
import {indentWithTab} from '@codemirror/commands'
import {oneDark} from '@codemirror/theme-one-dark'
import {python} from '@codemirror/lang-python'
import {javascript} from '@codemirror/lang-javascript'
import {cpp} from '@codemirror/lang-cpp'
import {java} from '@codemirror/lang-java'
import {go} from '@codemirror/lang-go'
import {rust} from '@codemirror/lang-rust'
import {php} from '@codemirror/lang-php'
import {StreamLanguage} from '@codemirror/language'
import {csharp,dart,kotlin,scala} from '@codemirror/legacy-modes/mode/clike'
import {ruby} from '@codemirror/legacy-modes/mode/ruby'
import {swift} from '@codemirror/legacy-modes/mode/swift'
import {languages,local,plainCall,type Call,type Language,type Sample} from './exercises'
import {canRun} from './drivers'
import {service} from './remote'
import type {Check} from './mistakes'

// A pause in the typing this long and the examples are run. One compiled elsewhere waits longer and is sent less often: it
// is a public service, and half a line is not worth a compile.
const TYPING_MS=2500,SENT_MS=6000,APART_MS=15000
const modes={Python:python,JavaScript:javascript,'C++':cpp,Java:java,Go:go,Rust:rust,'C#':()=>StreamLanguage.define(csharp),C:cpp,TypeScript:()=>javascript({typescript:true}),Kotlin:()=>StreamLanguage.define(kotlin),Scala:()=>StreamLanguage.define(scala),Dart:()=>StreamLanguage.define(dart),
  Swift:()=>StreamLanguage.define(swift),PHP:()=>php({plain:true}),Ruby:()=>StreamLanguage.define(ruby),Other:()=>[]}
/** initial: the starting code. draft: what was written in this language before another was chosen. */
export function Editor({language,change,tests,call,initial,draft,onWork,onCheck,onSubmit}:{language:Language;change:(language:Language)=>void;draft?:string;tests:Sample[];call?:Call;initial:string;onWork:(code:string,results:string)=>void;onCheck:(check:Check)=>void;onSubmit:(code:string,check:Check)=>void}){
  const target=useRef<HTMLDivElement>(null)
  const code=useRef(draft??initial)
  const timer=useRef<number>(undefined)
  const checkNow=useRef<()=>void>(()=>{})
  const [busy,setBusy]=useState(false)
  const [report,setReport]=useState('')
  const sent=useRef({code:'',at:0})
  const passing=useRef(false)
  const by=service(language)
  const runnable=canRun(language,call??plainCall,tests,initial)
  useEffect(()=>{
    const editor=new EditorView({parent:target.current!,doc:code.current,extensions:[
      basicSetup,oneDark,modes[language](),keymap.of([indentWithTab]),
      EditorView.contentAttributes.of({'aria-label':'Solution editor'}),
      EditorView.updateListener.of(e=>{
        if(!e.docChanged)return
        code.current=e.state.doc.toString()
        setReport('')
        onWork(code.current,'')
        clearTimeout(timer.current)
        timer.current=window.setTimeout(()=>checkNow.current(),local(language)?TYPING_MS:Math.max(SENT_MS,sent.current.at+APART_MS-Date.now()))
      })
    ]})
    return ()=>{clearTimeout(timer.current);editor.destroy()}
  },[language,onWork])
  useEffect(()=>{
    if(!runnable||language!=='Python')return
    let gone=false
    void import('./runSamples').then(m=>{if(!gone)m.warmPython()})
    return ()=>{gone=true;void import('./runSamples').then(m=>m.stopPython())}
  },[runnable,language])
  async function run(asked=false){
    clearTimeout(timer.current)
    const source=code.current
    if(!runnable||(!asked&&(source.trim()===initial.trim()||(by&&source===sent.current.code))))return
    sent.current={code:source,at:Date.now()}
    setBusy(true)
    try{
      const check=await (await import('./runSamples')).runSamples(language,source,tests,call,initial)
      if(source!==code.current)return // typed on meanwhile: that is checked at the next pause
      setReport(check.blank&&!asked?'':check.text)
      onWork(source,check.blank?'':check.text)
      onCheck(check)
      // A submission: a run asked for, or the first version that passes at a pause (not each edit after it)
      if(check.kind!=='setup'){
        if(source.trim()!==initial.trim()&&(asked||(!check.kind&&!passing.current)))onSubmit(source,check)
        passing.current=!check.kind
      }
    }catch(e){setReport((e as Error).message)}
    finally{setBusy(false)}
  }
  useEffect(()=>{checkNow.current=()=>void run()})
  return <div className="tech-editor">
    <div className="tech-tools"><select aria-label="Programming language" value={language} disabled={busy} onChange={e=>change(e.target.value as Language)}>{languages.map(l=><option key={l}>{l}</option>)}</select>
      {runnable?<button disabled={busy} onClick={()=>void run(true)}>{busy?(by?'Compiling and running...':'Running...'):by?'Compile and run':'Run examples'}</button>:<small>Reviewed by the interviewer, not run here</small>}
      <small>{runnable&&(by?'Compiled and run by '+by+', which receives this code. ':language==='TypeScript'?'Types are not checked. ':'')+'The examples also run at each pause in the typing. '}{!call&&'Two integer arrays in, one integer array out.'}</small></div>
    <div ref={target}/>
    {report && <pre role="status">{report}</pre>}
    {tests.length>0 && <details><summary>Test cases</summary>{tests.map((t,i)=><p key={i}><code>{t.args.map(a=>JSON.stringify(a)).join(', ')} gives {JSON.stringify(t.expected)}</code></p>)}</details>}
  </div>
}
