import {local,plainCall,type Call,type Language,type Sample} from './exercises'
import {runRemote,type Raw} from './remote'
import {same} from './leetcode'
import type {Check} from './mistakes'
import harness from './harness.py?raw'

// Python is Pyodide (user, 2026-12-25: LeetCode answers need the whole language and its library; MicroPython refused
// s[::-1], Counter and typing). It can reach the page through its JavaScript bridge, so it runs in a worker inside a
// unique-origin frame with no network, storage or parent DOM. Starting takes seconds: the frame is kept until a run
// takes too long or the editor closes. A classic worker on purpose: Chrome loads no module worker from a blob in such a
// frame, while import() works in a classic one.
const frameSource='<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'wasm-unsafe-eval\' blob:; worker-src blob:; connect-src blob:"><script>'+
  'let w;onmessage=e=>{if(e.source!==parent)return;if(e.data.worker){const u=URL.createObjectURL(new Blob([e.data.worker],{type:"text/javascript"}));'+
  'w=new Worker(u);w.onmessage=r=>parent.postMessage(r.data,"*");'+
  'w.onerror=x=>parent.postMessage({fatal:x.message||"Python could not start."},"*")}w.postMessage(e.data)}'+
  '<'+'/script>'
const pythonWorker=`let run
const start=async d=>{
  const files={'pyodide.asm.wasm':[d.wasm,'application/wasm'],'python_stdlib.zip':[d.library,'application/zip']}
  self.fetch=async u=>{const f=files[String(u).split('/').pop()];if(!f)throw new Error('No network here.');return new Response(f[0],{headers:{'Content-Type':f[1]}})}
  const load=t=>import(URL.createObjectURL(new Blob([t],{type:'text/javascript'})))
  const [{loadPyodide},{default:createPyodideModule}]=await Promise.all([load(d.loader),load(d.engine)])
  const py=await loadPyodide({indexURL:'https://pyodide.invalid/',lockFileContents:d.lock,createPyodideModule,stdout:()=>{},stderr:()=>{}})
  py.runPython(d.harness)
  run=py.globals.get('run_json')
}
onmessage=async({data})=>{try{if(data.worker){await start(data);postMessage({ready:true})}else postMessage({result:run(data.job)})}catch(e){postMessage({fatal:String(e).slice(0,400)})}}`

type Answer={ready?:boolean;result?:string;fatal?:string}
const RUN_MS=6000
const START_MS=60000

let files:Promise<Record<string,unknown>>|undefined
const pythonFiles=()=>files??=(async()=>{
  const bytes=async(url:string)=>{const r=await fetch(url);if(!r.ok)throw new Error('Python could not be downloaded.');return r.arrayBuffer()}
  const [loader,engine,lock,wasm,library]=await Promise.all([import('pyodide/pyodide.mjs?raw'),import('pyodide/pyodide.asm.mjs?raw'),import('pyodide/pyodide-lock.json?raw'),
    import('pyodide/pyodide.asm.wasm?url').then(m=>bytes(m.default)),import('pyodide/python_stdlib.zip?url').then(m=>bytes(m.default))])
  return {worker:pythonWorker,loader:loader.default,engine:engine.default,lock:JSON.stringify({...JSON.parse(lock.default),packages:{}}),wasm,library,harness}
})().catch(e=>{files=undefined;throw e})

let python:{frame:HTMLIFrameElement;ready:Promise<unknown>}|undefined
const answer=(frame:HTMLIFrameElement,ms:number)=>new Promise<Answer>(resolve=>{
  const done=(a:Answer)=>{clearTimeout(timer);window.removeEventListener('message',receive);resolve(a)}
  const receive=(e:MessageEvent<Answer>)=>{if(e.source===frame.contentWindow)done(e.data)}
  const timer=setTimeout(()=>done({}),ms)
  window.addEventListener('message',receive)
})
/** Ends the kept Python (the editor closed, or a run never ended). */
export function stopPython(){python?.frame.remove();python=undefined}
const kept=(frame:HTMLIFrameElement)=>python?.frame===frame
/** Starts Python ahead of the first run. */
export function warmPython(){
  if(python)return python
  const frame=document.createElement('iframe')
  frame.hidden=true
  frame.sandbox.add('allow-scripts')
  const ready=(async()=>{
    const data=await pythonFiles()
    if(!kept(frame))throw new Error('Closed.')
    await new Promise(loaded=>{frame.onload=loaded;frame.srcdoc=frameSource;document.body.appendChild(frame)})
    const started=answer(frame,START_MS)
    frame.contentWindow?.postMessage(data,'*')
    const a=await started
    if(!a.ready)throw new Error(a.fatal||'Python did not start in time.')
  })()
  python={frame,ready}
  ready.catch(()=>{if(kept(frame))stopPython()})
  return python
}

async function runPython(job:string):Promise<Answer>{
  const {frame,ready}=warmPython()
  await ready
  const made=answer(frame,RUN_MS)
  frame.contentWindow?.postMessage({job},'*')
  const a=await made
  if(!a.result&&kept(frame))stopPython()
  return a
}
async function runJavaScript(data:object):Promise<Answer>{
  const worker=new Worker(new URL('./jsRunner.ts',import.meta.url),{type:'module'})
  try{
    return await new Promise<Answer>(resolve=>{
      let timer=setTimeout(()=>resolve({fatal:'JavaScript did not start in time.'}),START_MS)
      worker.onmessage=(e:MessageEvent<Answer>)=>{
        clearTimeout(timer)
        if(e.data.ready)timer=setTimeout(()=>resolve({}),RUN_MS)
        else resolve(e.data)
      }
      worker.onerror=()=>resolve({fatal:'JavaScript runtime could not start.'})
      worker.postMessage(data)
    })
  }finally{worker.terminate()}
}

const show=(v:unknown)=>{const s=JSON.stringify(v)??'nothing';return s.length>180?s.slice(0,180)+'...':s}
let last:Promise<unknown>=Promise.resolve()
/** Runs the examples, one run at a time. A run that could not be made (no runtime, a missing library) is `setup`, never a mistake. */
export function runSamples(language:Language,code:string,tests:Sample[],call:Call=plainCall,starter=''):Promise<Check>{
  const mine=last.then(()=>runOnce(language,code,tests,call,starter))
  last=mine.catch(()=>null)
  return mine
}
async function runOnce(language:Language,code:string,tests:Sample[],call:Call,starter:string):Promise<Check>{
  const total=tests.length
  const fail=(kind:Check['kind'],text:string,passed=0,more:Partial<Check>={}):Check=>({kind,text,passed,total,...more})
  let raw:Raw
  try{
    if(!local(language))raw=await runRemote(language,code,call,tests,starter)
    else{
      const job={code,call,cases:tests.map(t=>t.args),typed:language==='TypeScript'}
      const a=await (language==='Python'?runPython(JSON.stringify(job)):runJavaScript(job))
      if(a.fatal)return fail('setup',a.fatal)
      if(!a.result)return fail('timeout','The code ran for more than '+RUN_MS/1000+' seconds and was stopped: it may never end.')
      raw=JSON.parse(a.result) as Raw
    }
  }catch(e){return fail('setup',(e as Error).message)}
  const at=(line?:number|null)=>line?' (line '+line+')':''
  if(raw.error||!raw.cases)return fail(raw.kind||'runtime',(raw.error||'The code could not be run.')+at(raw.line))
  const good=raw.cases.map((c,i)=>!c.error&&same(c.value,tests[i].expected,call))
  const passed=good.filter(Boolean).length
  const printed=raw.printed?'\nPrinted: '+raw.printed.trim():''
  const summary=passed+' / '+total+' examples passed'
  const i=good.indexOf(false)
  if(i<0)return {kind:'',text:summary+printed,passed,total}
  const c=raw.cases[i]
  const input='\nInput '+tests[i].args.map(show).join(', ')
  if(c.error)return fail(c.kind||'runtime',summary+input+'\n'+c.error+at(c.line)+printed,passed)
  const blank=raw.cases.every((x,n)=>!x.error&&(x.value===null||(call.returns==='void'&&JSON.stringify(x.value)===JSON.stringify(tests[n].args[call.out??0]))))
  return fail('wrong',summary+input+'\nExpected '+show(tests[i].expected)+', received '+show(c.value)+(call.loose?'\nOther answers may be accepted for this problem.':'')+printed,passed,{blank,soft:call.loose})
}
