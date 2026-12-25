import {program} from './drivers.ts'
import type {Call,Language,Sample} from './exercises.ts'
import type {Check} from './mistakes.ts'

// The languages a page cannot run itself (user, 2026-12-26: "select any programming language... compile and run tests"):
// the solution and its examples, one small program (drivers.ts), are compiled and run by Compiler Explorer, or by Wandbox
// for PHP. Both are public services that ask for no key; the solution's code goes to them, and the room says so.
export type Raw={error?:string;line?:number|null;kind?:Check['kind'];printed?:string;cases?:{value?:unknown;error?:string;line?:number|null;kind?:Check['kind']}[]}
type Ran={built:boolean;build:string;out:string;err:string;code:number;slow:boolean}
const SANE='-O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined'
const GODBOLT:Partial<Record<Language,{id:string;lang:string;args?:string}>>={
  'C++':{id:'g162',lang:'c++',args:SANE+' -std=c++23 -D_GLIBCXX_ASSERTIONS'},C:{id:'cg162',lang:'c',args:SANE+' -std=gnu17 -lm'},Java:{id:'java2502',lang:'java'},
  Kotlin:{id:'kotlinc2500',lang:'kotlin'},Scala:{id:'scalac390',lang:'scala'},'C#':{id:'dotnet100csharpcoreclr',lang:'csharp'},Go:{id:'gl1260',lang:'go'},
  Rust:{id:'r1990',lang:'rust',args:'--edition=2021'},Swift:{id:'swift644',lang:'swift'},Ruby:{id:'ruby3413',lang:'ruby'},Dart:{id:'dart3142',lang:'dart'},
}
/** Who compiles and runs a language, or '' for one this page runs itself. */
export const service=(language:Language)=>GODBOLT[language]?'Compiler Explorer (godbolt.org)':language==='PHP'?'Wandbox (wandbox.org)':''
const WAIT_MS=60_000

async function ask(url:string,body:unknown){
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify(body),signal:AbortSignal.timeout(WAIT_MS)})
    .catch(()=>{throw new Error('The compiler service did not answer. The code was not run.')})
  if(r.status===429)throw new Error('The compiler service is busy. Try again in a minute.')
  if(!r.ok)throw new Error('The compiler service answered with an error ('+r.status+'). The code was not run.')
  return r.json()
}
type Lines={text:string}[]
const text=(lines?:Lines)=>(lines??[]).map(l=>l.text).join('\n').replace(new RegExp(String.fromCharCode(27)+'\\[[\\d;]*[mK]','g'),'')
async function godbolt(language:Language,source:string,again=false):Promise<Ran>{
  const c=GODBOLT[language]!
  const r=await ask('https://godbolt.org/api/compiler/'+c.id+'/compile',{source,lang:c.lang,allowStoreCodeDebug:false,
    options:{userArguments:c.args??'',compilerOptions:{executorRequest:true},executeParameters:{args:[],stdin:''},filters:{execute:true}}}) as
    {code:number;didExecute?:boolean;timedOut?:boolean;stdout?:Lines;stderr?:Lines;buildResult?:{code:number;timedOut?:boolean;stdout?:Lines;stderr?:Lines}}
  // Kotlin and Scala can run out of time on a machine that has not compiled for a while; the next try is quick
  if(r.buildResult?.timedOut&&!again)return godbolt(language,source,true)
  if(r.buildResult?.timedOut)throw new Error('The compiler service took too long. Try again in a minute.')
  const built=!!r.didExecute&&!r.buildResult?.code
  return {built,build:built?'':text(r.buildResult?.stderr)+'\n'+text(r.buildResult?.stdout),out:text(r.stdout),err:text(r.stderr),code:r.code,slow:!!r.timedOut}
}
async function wandbox(source:string):Promise<Ran>{
  const r=await ask('https://wandbox.org/api/compile.json',{compiler:'php-8.3.12',code:source}) as {status:string;signal:string;program_output?:string;program_error?:string}
  const out=r.program_output??''
  return {built:!/^\s*(?:PHP )?Parse error/m.test(out),build:out,out,err:r.program_error||out,code:Number(r.status)||(r.signal?1:0),slow:/Maximum execution time|Killed/.test(out+r.signal)}
}

const SOURCE=/(?:<source>|(?:[\w./\\-]*\/)?(?:example|solution|prog|Main)(?:\.\w+)?)(?:\((\d+),\d+\)|:(\d+)(?::\d+)?|:line (\d+)|",? line (\d+)| on line (\d+))|^(\d+)(?=\s*\|)| on line (\d+)/m
const lineIn=(s:string)=>{const m=SOURCE.exec(s);return m?Number(m.slice(1).find(Boolean)):0}
/** What the compiler or the crashed program said, cut to the part that matters, with the line counted in the solution. */
function said(raw:string,before:number,lines:number):{error:string;line:number|null}{
  const all=raw.split('\n').filter(l=>l.trim()&&!/^\s*(?:warning|note|#)(?:\b| )/i.test(l))
  const at=Math.max(0,all.findIndex(l=>/\berror\b|\bfatal\b|\bpanic|exception|abort|assert|signal/i.test(l)&&!/^\d+ errors?$/.test(l)))
  const near=all.slice(at,at+12)
  // A crash prints the calls that led there: the first of them inside the solution is the line
  const called=/#\d+ .*\/solution\.\w+:(\d+)/.exec(raw)
  const found=called?Number(called[1]):near.map(lineIn).find(Boolean)??0
  const line=found-before
  let words=near[0]??'The program stopped without saying why.'
  const plain=/Assertion '.*?' failed/.exec(words)?.[0]??/AddressSanitizer: ([\w-]+)/.exec(words)?.[1].replace(/-/g,' ')
  if(plain)words=/overflow|size\(\)/.test(plain)&&!/stack overflow/.test(plain)?'Read or wrote outside an array ('+plain+')':plain==='SEGV'?'Used a pointer that points nowhere (SEGV)':plain
  if(/^-- \[E\d+\]/.test(words))words='error: '+(near.slice(1).map(l=>/^\s*\|\s*([^\s^].*)$/.exec(l)?.[1]).find(Boolean)??words) // Scala draws the line first
  const error=words.replace(SOURCE,'').replace(/^[\s:,()\d-]+/,'').replace(/^(?:==\d+==)?\s*ERROR:\s*/,'').trim()
  const more=near.slice(1).find(l=>/^\s*(?:symbol|required|found|expected|reason)\s*:/i.test(l))
  const known=line>=1&&line<=lines
  return {error:((error||words)+(more?' ('+more.trim()+')':'')+(found&&!known?'\nThe class or function must keep the name and the types of the template.':'')).slice(0,400),line:known?line:null}
}

export async function runRemote(language:Language,code:string,call:Call,tests:Sample[],starter=''):Promise<Raw>{
  const made=program(language,code,call,tests,starter)
  if(!made)throw new Error('These examples cannot be run in '+language+' here. The interviewer reads the code instead.')
  return readRun(await (language==='PHP'?wandbox(made.source):godbolt(language,made.source)),made.before,code,tests.length)
}
export function readRun(ran:Ran,before:number,code:string,total:number):Raw{
  const lines=code.split('\n').length
  if(!ran.built)return {...said(ran.build,before,lines),kind:'syntax'}
  const cases:NonNullable<Raw['cases']>=[]
  const printed:string[]=[]
  for(const l of ran.out.split('\n')){
    const m=/^@@ms (\d+)(!?) ?(.*)$/.exec(l)
    if(!m){if(l.trim())printed.push(l);continue}
    if(!m[2]){try{cases[Number(m[1])]={value:JSON.parse(m[3])}}catch{/* cut short by a crash */}continue}
    const [,at,words]=/^(\d+) ?(.*)$/.exec(m[3])??['','0',m[3]]
    const line=Number(at)-before
    cases[Number(m[1])]={error:words||'The program failed.',line:line>=1&&line<=lines?line:null,kind:'runtime'}
  }
  const slow=ran.slow||ran.code===124||ran.code===142||/SIGALRM|Alarm clock/.test(ran.err)
  let first=true
  for(let i=0;i<total;i++)if(!cases[i]){
    cases[i]=!first?{error:'Not run: an earlier example ended the program.',kind:'runtime'}:slow?{error:'The code ran for more than 5 seconds and was stopped: it may never end.',kind:'timeout'}:{...said(ran.err,before,lines),kind:'runtime'}
    first=false
  }
  return {cases,printed:printed.join('\n').slice(-500)}
}
