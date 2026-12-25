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
import {runs,type Call,type Language,type Sample} from './exercises'
import type {Check} from './mistakes'

const TYPING_MS=2500 // a pause in the typing this long and the examples are run
const modes={Python:python,JavaScript:javascript,'C++':cpp,Java:java,Go:go,Rust:rust,'C#':cpp,C:cpp,TypeScript:()=>javascript({typescript:true}),Kotlin:java,Swift:()=>[],PHP:()=>[],Ruby:()=>[],Other:()=>[]}
export function Editor({language,tests,call,initial,onWork,onCheck}:{language:Language;tests:Sample[];call?:Call;initial:string;onWork:(code:string,results:string)=>void;onCheck:(check:Check)=>void}){
  const target=useRef<HTMLDivElement>(null)
  const code=useRef(initial)
  const timer=useRef<number>(undefined)
  const checkNow=useRef<()=>void>(()=>{})
  const [busy,setBusy]=useState(false)
  const [report,setReport]=useState('')
  const runnable=runs(language)&&tests.length>0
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
        timer.current=window.setTimeout(()=>checkNow.current(),TYPING_MS)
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
  async function run(){
    clearTimeout(timer.current)
    const source=code.current
    if(!runnable||source.trim()===initial.trim())return
    setBusy(true)
    try{
      const check=await (await import('./runSamples')).runSamples(language,source,tests,call)
      if(source!==code.current)return // typed on meanwhile: that is checked at the next pause
      setReport(check.blank?'':check.text)
      onWork(source,check.blank?'':check.text)
      onCheck(check)
    }catch(e){setReport((e as Error).message)}
    finally{setBusy(false)}
  }
  useEffect(()=>{checkNow.current=()=>void run()})
  return <div className="tech-editor">
    <div className="tech-tools"><strong>{language}</strong>
      {runnable?<button disabled={busy} onClick={()=>void run()}>{busy?'Running...':'Run examples'}</button>:<small>Reviewed by the interviewer, not run here</small>}
      <small>{runnable&&'The examples also run at each pause in the typing. '}{!call&&'Two integer arrays in, one integer array out.'}</small></div>
    <div ref={target}/>
    {report && <pre role="status">{report}</pre>}
    {tests.length>0 && <details><summary>Test cases</summary>{tests.map((t,i)=><p key={i}><code>{t.args.map(a=>JSON.stringify(a)).join(', ')} gives {JSON.stringify(t.expected)}</code></p>)}</details>}
  </div>
}
