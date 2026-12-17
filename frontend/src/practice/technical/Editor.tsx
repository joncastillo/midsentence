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
import {type Language,type Sample} from './exercises'

const modes={Python:python,JavaScript:javascript,'C++':cpp,Java:java,Go:go,Rust:rust,'C#':cpp,C:cpp,TypeScript:()=>javascript({typescript:true}),Kotlin:java,Swift:()=>[],PHP:()=>[],Ruby:()=>[],Other:()=>[]}
export function Editor({language,tests,initial,onWork}:{language:Language;tests:Sample[];initial:string;onWork:(code:string,results:string)=>void}){
  const target=useRef<HTMLDivElement>(null)
  const code=useRef(initial)
  const [busy,setBusy]=useState(false)
  const [report,setReport]=useState('')
  useEffect(()=>{
    const editor=new EditorView({parent:target.current!,doc:code.current,extensions:[
      basicSetup,oneDark,modes[language](),keymap.of([indentWithTab]),
      EditorView.contentAttributes.of({'aria-label':'Solution editor'}),
      EditorView.updateListener.of(e=>{
        if(e.docChanged){code.current=e.state.doc.toString();setReport('');onWork(code.current,'')}
      })
    ]})
    return ()=>editor.destroy()
  },[language,onWork])
  const runnable=language==='Python'||language==='JavaScript'
  async function run(){
    const source=code.current
    setBusy(true)
    let result=''
    try{
      const {runSamples}=await import('./runSamples')
      const values=await runSamples(language,source,tests)
      const i=values.findIndex(v=>!v.pass)
      result=values.filter(v=>v.pass).length+' / '+tests.length+' examples passed'
      if(i>=0)result+='\nInput '+JSON.stringify(tests[i].args)+'\nExpected '+JSON.stringify(tests[i].expected)+' · Received '+values[i].actual.slice(0,180)
    }catch(e){result=(e as Error).message}
    finally{setBusy(false)}
    if(source===code.current){setReport(result);onWork(source,result)}
  }
  return <div className="tech-editor">
    <div className="tech-tools"><strong>{language}</strong>
      {runnable?<button disabled={busy} onClick={()=>void run()}>{busy?'Running…':'Run examples'}</button>:<small>Interviewer code review · no execution</small>}
      <small>{language==='Python'?'MicroPython · ':''}Two integer arrays in, one integer array out</small></div>
    <div ref={target}/>
    {report && <pre role="status">{report}</pre>}
    <details><summary>Test cases</summary>{tests.map((t,i)=><p key={i}><code>{JSON.stringify(t.args)} → {JSON.stringify(t.expected)}</code></p>)}</details>
  </div>
}
