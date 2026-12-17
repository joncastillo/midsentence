import type {Sample} from './exercises'

// MicroPython exposes a JS bridge. Run it in a disposable worker in a unique-origin
// frame with no network, top navigation, same-origin storage, or parent DOM access.
const frameSource='<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'wasm-unsafe-eval\' blob:; worker-src blob:; connect-src blob:"><script>'+
  'onmessage=e=>{if(e.source!==parent)return;const u=URL.createObjectURL(new Blob([e.data.source],{type:"text/javascript"}));'+
  'const w=new Worker(u);w.onmessage=r=>{parent.postMessage(r.data,"*");w.terminate()};'+
  'w.onerror=x=>parent.postMessage({error:x.message||"Python runtime failed to load."},"*");w.postMessage(e.data)}'+
  '<'+'/script>'
const pythonWorker='\nself.onmessage=async({data})=>{try{'+
  'const url=URL.createObjectURL(new Blob([data.wasm],{type:"application/wasm"}));'+
  'const vm=await loadMicroPython({url,heapsize:4194304,stdout:()=>{},stderr:()=>{}});'+
  'vm.runPython(data.code);vm.runPython("import json");'+
  'vm.runPython("_answer=json.dumps([solve(*a) for a in "+JSON.stringify(data.inputs)+"])");postMessage({value:vm.globals.get("_answer")});'+
  '}catch(e){postMessage({error:String(e).slice(0,400)})}}'

export async function runSamples(language:string,code:string,tests:Sample[]){
  const inputs=tests.map(t=>t.args)
  let runtime:{source:string;wasm:ArrayBuffer}|undefined
  if(language==='Python'){
    const [src,bin]=await Promise.all([import('@micropython/micropython-webassembly-pyscript/micropython.mjs?raw'),import('@micropython/micropython-webassembly-pyscript/micropython.wasm?url')])
    runtime={source:src.default.replace('export default _createMicroPythonModule;','').replace('export async function loadMicroPython','async function loadMicroPython').replaceAll('import.meta.url','self.location.href')+pythonWorker,wasm:await (await fetch(bin.default)).arrayBuffer()}
  }
  const output=await new Promise<string>((resolve,reject)=>{
    let frame:HTMLIFrameElement|undefined
    let worker:Worker|undefined
    const timer=setTimeout(()=>done({error:'Execution timed out.'}),9000)
    function done(data:{value?:unknown;error?:string}){
      clearTimeout(timer)
      window.removeEventListener('message',receive)
      frame?.remove();worker?.terminate()
      if(typeof data?.value==='string' && data.value.length<10000)resolve(data.value)
      else reject(new Error(String(data?.error||'Expected a list of integers.').slice(0,400)))
    }
    function receive(e:MessageEvent){if(frame && e.source===frame.contentWindow)done(e.data)}
    if(runtime){
      frame=document.createElement('iframe')
      frame.hidden=true
      frame.sandbox.add('allow-scripts')
      window.addEventListener('message',receive)
      frame.onload=()=>frame?.contentWindow?.postMessage({...runtime,inputs,code},'*')
      frame.srcdoc=frameSource
      document.body.appendChild(frame)
    }else{
      worker=new Worker(new URL('./jsRunner.ts',import.meta.url),{type:'module'})
      worker.onmessage=e=>done(e.data)
      worker.onerror=()=>done({error:'JavaScript runtime could not start.'})
      worker.postMessage({code,inputs})
    }
  })
  const values=JSON.parse(output)
  return tests.map((test,i)=>({actual:JSON.stringify(values[i])??'undefined',pass:JSON.stringify(values[i])===JSON.stringify(test.expected)}))
}
