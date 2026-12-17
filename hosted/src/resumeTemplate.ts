import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { CoachError, type ResumeChange } from './coach.ts'

type Edit = { id:number; text:string; why:string }
export type Layout = { source:string; edits:Edit[]; digest?:string }
const entities:Record<string,string> = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
const decode = (s:string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g,(_,key:string) =>
  key.startsWith('#') ? String.fromCodePoint(Number(key.slice(1).replace(/^x/,'0x'))) : entities[key])
const encode = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

// Only replace text inside existing Word runs. Preserve every other XML node and package part.
export function resumeTemplate(bytes:ArrayBuffer, source:string, prior?:Layout) {
  if (prior && prior.source !== source) throw new CoachError('The master file changed. Generate a new custom resume first.')
  let size = 0
  const files = unzipSync(new Uint8Array(bytes), {filter(entry) {
    size += entry.originalSize
    if (size > 24000000) throw new CoachError('The uncompressed Word file is too large.')
    return true
  }})
  const path = 'word/document.xml'
  if (!files[path]) throw new CoachError('Upload a Word DOCX master resume in Profile.')
  const xml = strFromU8(files[path])
  const pattern = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g
  const runs = Array.from(xml.matchAll(pattern), m=>decode(m[2]))
  if (!runs.length) throw new CoachError('No editable Word text found in the master resume.')
  const edits = new Map((prior?.edits ?? []).map(e=>[e.id,e]))
  const input = runs.map((text,id)=>[id,edits.get(id)?.text ?? text]).filter(([,text])=>String(text).trim())
  function apply(raw:unknown) {
    if (!Array.isArray(raw)) throw new CoachError('No valid edits came back. Try again.')
    for (const item of raw) {
      const id = item?.id
      if (!Number.isInteger(id) || !runs[id]?.trim() || typeof item.text !== 'string' ||
          !item.text.trim() || /[\x00-\x1f]/.test(item.text) || item.text.length > runs[id].length*2+40)
        throw new CoachError('An edit did not fit the Word template. Try again.')
      const old = runs[id]
      const text = old.match(/^\s*/)![0]+item.text.trim()+old.match(/\s*$/)![0]
      if (text===old) edits.delete(id)
      else edits.set(id,{id,text,why:String(item.why ?? '').slice(0,400)})
    }
    let i=0
    const updated=xml.replace(pattern,(all,start,_text,end)=>{
      const edit=edits.get(i++)
      return edit ? start+encode(edit.text)+end : all
    })
    const resume = updated.split('</w:p>').map(p=>Array.from(p.matchAll(pattern),m=>decode(m[2])).join('')).join('\n').trim()
    const changes:ResumeChange[] = Array.from(edits.values(),e=>({
      kind:'reworded',from:'resume',what:runs[e.id].trim()+' → '+e.text.trim(),why:e.why,
    }))
    files[path]=strToU8(updated)
    const buffer=zipSync(files,{level:1}).slice().buffer
    return {resume,changes,buffer,layout:{source,edits:[...edits.values()]}}
  }
  return {input,apply}
}
