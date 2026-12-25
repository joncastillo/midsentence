import {newQuickJSWASMModuleFromVariant,newVariant} from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import wasm from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import harness from './harness.js?raw'

// TypeScript is run with its types taken off: a wrong type is not reported. The lines keep their numbers.
async function plain(code:string){
  const {transform}=await import('sucrase')
  try{return transform(code,{transforms:['typescript'],disableESTransforms:true}).code}
  catch(e){
    const m=/^(?:Error transforming [^:]*: )?(.*?) \((\d+):\d+\)$/.exec((e as Error).message)
    throw Object.assign(new Error('SyntaxError: '+(m?.[1]??(e as Error).message)),{line:m?Number(m[2]):null,kind:'syntax'})
  }
}

// No host bindings are exposed in the guest context. Killing the worker is a second time limit.
self.onmessage=async({data})=>{
  try{
    const js=await newQuickJSWASMModuleFromVariant(newVariant(variant,{wasmLocation:wasm}))
    self.postMessage({ready:true})
    const deadline=Date.now()+4000
    const vm=js.newContext()
    vm.runtime.setMemoryLimit(64*1024*1024)
    vm.runtime.setMaxStackSize(512*1024)
    vm.runtime.setInterruptHandler(()=>Date.now()>deadline)
    const run=(code:string,name:string)=>{
      const r=vm.evalCode(code,name)
      if(r.error){
        const e=vm.dump(r.error) as {name?:string;message?:string;stack?:string}
        const line=/solution\.js:(\d+)/.exec(e?.stack??'')
        throw Object.assign(new Error((e?.name??'Error')+': '+(e?.message??'')),{line:line?Number(line[1]):null,kind:e?.name==='SyntaxError'?'syntax':e?.message==='interrupted'?'timeout':'runtime'})
      }
      return vm.dump(r.value) as unknown
    }
    run(harness,'harness.js')
    try{
      run(data.typed?await plain(data.code):data.code,'solution.js')
      const {name}=data.call as {name:string}
      if(!/^[A-Za-z_$][\w$]*$/.test(name))throw new Error('Unknown function name.')
      self.postMessage({result:run('__run('+JSON.stringify(data.call)+','+JSON.stringify(data.cases)+',typeof '+name+'==="undefined"?undefined:'+name+')','harness.js')})
    }catch(e){
      const x=e as Error&{line?:number;kind?:string}
      self.postMessage({result:JSON.stringify({error:x.message.slice(0,300),line:x.line??null,kind:x.kind??'runtime'})})
    }
  }catch(e){self.postMessage({fatal:String(e).slice(0,300)})}
}
