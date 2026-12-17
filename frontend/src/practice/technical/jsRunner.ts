import {newQuickJSWASMModuleFromVariant,newVariant} from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import wasm from '@jitl/quickjs-wasmfile-release-sync/wasm?url'

// No host bindings are exposed in the guest context. Killing the worker is a second time limit.
self.onmessage=async({data})=>{
  try{
    const js=await newQuickJSWASMModuleFromVariant(newVariant(variant,{wasmLocation:wasm}))
    const deadline=Date.now()+2000
    const value=js.evalCode(data.code+'\n;JSON.stringify('+JSON.stringify(data.inputs)+'.map(args=>solve(...args)))',
      {memoryLimitBytes:16*1024*1024,shouldInterrupt:()=>Date.now()>deadline})
    self.postMessage({value})
  }catch(e){self.postMessage({error:String(e).slice(0,400)})}
}
