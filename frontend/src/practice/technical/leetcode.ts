// A company's LeetCode problems as coding rounds (user, 2026-12-25). The extension brings each problem as LeetCode's backend
// gives it (chrome-jobs/leetcode.js); here its examples become tests that run in the page. LeetCode does not give out the
// tests it judges a submission with, so the examples are all there is.
import type {Call,Challenge,Language,Sample} from './exercises.ts'
import {template} from './drivers.ts'

export type LeetProblem={id:string;title:string;slug:string;difficulty:string;frequency:number;recent:string;topics:string[];hints:string[];
  html:string;inputs:string[];meta:string;code:Record<string,string>}
export type LeetSet={company:{name:string;slug:string};at:string;total:number;stopped:string;problems:LeetProblem[]}

const ENTITIES:Record<string,string>={nbsp:' ',lt:'<',gt:'>',quot:'"',apos:"'",le:'<=',ge:'>=',minus:'-',times:'x',hellip:'...',ldquo:'"',rdquo:'"',lsquo:"'",rsquo:"'",amp:'&'}
/** The statement's words, for the interviewer and for finding the examples: never put in the page as markup. */
export function textOf(html:string){
  return html.replace(/<sup>/gi,'^').replace(/<li>/gi,'\n- ').replace(/<br\s*\/?>|<\/(?:p|pre|div|ul|ol|h\d|tr)>/gi,'\n').replace(/<[^>]+>/g,'')
    .replace(/&(#x?[\da-f]+|\w+);/gi,(whole,e:string)=>e[0]==='#'?String.fromCodePoint(Number(/^#x/i.test(e)?'0'+e.slice(1):e.slice(1))||32):ENTITIES[e.toLowerCase()]??whole)
    .replace(/\xa0/g,' ').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
}
const NONE=Symbol('no value')
const parse=(s:string):unknown=>{try{return JSON.parse(s)}catch{return NONE}}
/** The answers printed in the statement, one for each example. */
export function outputsOf(html:string){
  return [...textOf(html).matchAll(/^\s*Output:?\s*([\s\S]*?)(?=\n\s*(?:Explanation|Example|Constraints|Input|Note|Follow[- ]up|\n)|$(?![\s\S]))/gim)].map(m=>m[1].trim())
}

const PLAIN=/^(?:list<)*(?:integer|long|double|float|string|character|boolean)>*(?:\[\])*$/i
const known=(kind:string)=>PLAIN.test(kind)||/^(?:ListNode|TreeNode)(?:\[\])?$/.test(kind)
type Typed={type:string;name?:string}
type Meta={name?:string;classname?:string;systemdesign?:boolean;manual?:boolean;params?:Typed[];return?:Typed;output?:{paramindex?:number};
  methods?:{name?:string;params?:Typed[]|null;return?:Typed}[]}
/** How to call a solution, or null for the kinds that need LeetCode's own judge (databases, graph nodes, threads...). Some it
 *  calls "manual" are plain all the same: those whose Python starting code defines no type or helper before the solution. */
export function callOf(meta:string,statement='',starter=''):Call|null{
  const m=parse(meta) as Meta|null
  if(!m||typeof m!=='object'||(m.manual&&!starter.startsWith('class Solution')))return null
  const text=statement.replace(/\s+/g,' ')
  const anyOrder=/\bin any order\b|order (?:of|in which)[^.]* (?:does not|doesn't) matter/i.test(text)
  const loose=/\b(?:return|print|output) any\b|any (?:one )?of them|any valid|multiple (?:valid |correct |possible )?(?:answers|solutions|results|outputs)|\baccepted\b|also (?:a )?(?:valid|correct)/i.test(text.replace(/[^.]*\bin any order\b[^.]*\.|answers within [^.]* accepted/gi,''))
  if(m.systemdesign){
    const made=(m as unknown as {constructor?:{params?:Typed[]}}).constructor
    const used=[...(made?.params??[]),...(m.methods??[]).flatMap(x=>x.params??[])]
    return m.classname&&used.every(p=>PLAIN.test(p.type))?{name:m.classname,params:(made?.params??[]).map(p=>p.type),returns:'',design:true,anyOrder:false,loose,
      methods:(m.methods??[]).map(x=>({name:x.name??'',params:(x.params??[]).map(p=>p.type),returns:x.return?.type??'void'}))}:null
  }
  const params=(m.params??[]).map(p=>p.type), returns=m.return?.type??''
  if(!m.name||!params.length||!params.every(known)||!(returns==='void'||known(returns)))return null
  return {name:m.name,params,names:(m.params??[]).map((p,i)=>/^[a-z_]\w*$/i.test(p.name??'')?p.name!:'arg'+(i+1)),returns,out:m.output?.paramindex??0,anyOrder,loose}
}
export function testsOf(p:LeetProblem,call:Call|null):Sample[]{
  const outputs=outputsOf(p.html)
  if(!call||outputs.length!==p.inputs.length)return []
  return p.inputs.flatMap((input,i)=>{
    const args=input.split('\n').map(parse), expected=parse(outputs[i])
    return args.includes(NONE)||expected===NONE||args.length!==(call.design?2:call.params.length)?[]:[{args,expected}]
  })
}

const NAMES:Partial<Record<Language,string>>={Python:'python3',JavaScript:'javascript','C++':'cpp',Java:'java',Go:'golang',Rust:'rust','C#':'csharp',TypeScript:'typescript',Kotlin:'kotlin',Swift:'swift',Ruby:'ruby',PHP:'php',C:'c',Dart:'dart',Scala:'scala'}
export function challengeOf(p:LeetProblem):Challenge{
  const text=textOf(p.html), call=callOf(p.meta,text,p.code.python3), tests=testsOf(p,call)
  return {
    name:p.title,prompt:text.slice(0,5000),example:'',scale:'',
    follow:'Ask how the solution would change for a much larger input, a stream, or many callers at once.',
    spoken:"Today's problem is "+p.title+'. Take a minute to read it.',
    hints:p.hints.map(h=>textOf(h).slice(0,500)).slice(0,6),
    // LeetCode's own starting code, else one made from the signature: every language has one
    starters:Object.fromEntries((Object.entries(NAMES) as [Language,string][]).map(([language,slug])=>[language,p.code[slug]||(call?template(language,call):'')])),
    ...(call&&tests.length&&{call,tests}),
  }
}

const sorted=(v:unknown,deep:boolean):unknown=>Array.isArray(v)?v.map(x=>JSON.stringify(deep?sorted(x,true):x)).sort():v
/** Whether an answer is the expected one, with LeetCode's own allowances: doubles within 1e-5, and any order where it says so. */
export function same(actual:unknown,expected:unknown,call:Call):boolean{
  const close=(a:number,b:number)=>(/double|float/i.test(call.returns)||(!!call.design&&!(Number.isInteger(a)&&Number.isInteger(b))))&&Math.abs(a-b)<=1e-5
  const near=(a:unknown,b:unknown):boolean=>/Node\[\]/.test(call.returns)&&(a===null||b===null)?!(a as []|null)?.length&&!(b as []|null)?.length:Array.isArray(a)&&Array.isArray(b)?a.length===b.length&&a.every((x,i)=>near(x,b[i])):
    a===b||(typeof a==='number'&&typeof b==='number'&&close(a,b))
  if(near(actual,expected))return true
  if(expected===null&&Array.isArray(actual)&&!actual.length)return true // an empty list or tree
  return call.anyOrder===true&&[false,true].some(deep=>JSON.stringify(sorted(actual,deep))===JSON.stringify(sorted(expected,deep)))
}
