import {createElement,type ReactNode} from 'react'
import type {LeetProblem} from './leetcode'

// A statement comes from another site: only these tags are drawn, without their attributes, and only LeetCode's own pictures.
const TAGS=new Set(['P','PRE','CODE','STRONG','B','EM','I','U','UL','OL','LI','SUP','SUB','TABLE','THEAD','TBODY','TR','TD','TH','DIV','BLOCKQUOTE'])
const draw=(node:Node,i:number):ReactNode=>{
  if(node.nodeType===Node.TEXT_NODE)return node.textContent
  if(!(node instanceof Element))return null
  if(node.tagName==='BR')return <br key={i}/>
  if(node.tagName==='IMG'){
    const src=node.getAttribute('src')??''
    return src.startsWith('https://assets.leetcode.com/')?<img key={i} src={src} alt="" referrerPolicy="no-referrer" loading="lazy"/>:null
  }
  if(node.tagName==='SCRIPT'||node.tagName==='STYLE')return null
  const children=[...node.childNodes].map(draw)
  return TAGS.has(node.tagName)?createElement(node.tagName.toLowerCase(),{key:i},...children):children
}
export function Statement({problem:p}:{problem:LeetProblem}){
  return <section className="tech-brief tech-statement">
    <h2>{p.id}. {p.title}</h2>
    <p><small>{p.difficulty}{p.recent&&', asked in the last '+p.recent}, <a href={'https://leetcode.com/problems/'+encodeURIComponent(p.slug)+'/'} target="_blank" rel="noopener noreferrer">open on LeetCode</a></small></p>
    <div>{[...new DOMParser().parseFromString(p.html,'text/html').body.childNodes].map(draw)}</div>
    {p.topics.length>0&&<details><summary>Topics (a spoiler)</summary><p>{p.topics.join(', ')}</p></details>}
  </section>
}
