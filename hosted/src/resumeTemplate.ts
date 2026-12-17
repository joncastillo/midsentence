import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { CoachError, type ResumeChange } from './coach.ts'

type Edit = { id:number; text:string; why:string }
export type Layout = { source:string; edits:Edit[]; digest?:string }
const entities:Record<string,string> = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
const decode = (s:string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g,(_,key:string) =>
  key.startsWith('#') ? String.fromCodePoint(Number(key.slice(1).replace(/^x/,'0x'))) : entities[key])
const encode = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

/** Neighbouring runs that read as one: Word splits a sentence into pieces ("T", "urn", "ing") as it is typed and checked.
 *  Pieces with the same formatting and nothing but spelling marks or bookmarks between them are edited as one. */
function pieces(xml:string, found:RegExpMatchArray[]) {
  const ignored = /<w:(?:proofErr|bookmarkStart|bookmarkEnd|lastRenderedPageBreak)\b[^>]*\/>/g
  const format = (m:RegExpMatchArray) => {
    const from = Math.max(xml.lastIndexOf('<w:r>',m.index),xml.lastIndexOf('<w:r ',m.index))
    return /<w:rPr>.*?<\/w:rPr>/s.exec(xml.slice(from,m.index))?.[0].replace(/<w:(?:lang|noProof)\b[^>]*\/>/g,'').replace('<w:rPr></w:rPr>','') ?? ''
  }
  const groups:number[][] = []
  found.forEach((m,i)=>{
    const before = found[i-1]
    const between = before && xml.slice(before.index!+before[0].length,m.index).replace(ignored,'')
    const joined = before && /^<\/w:r>\s*<w:r(?:\s[^>]*)?>\s*(?:<w:rPr>(?:(?!<\/w:rPr>).)*<\/w:rPr>)?\s*$/s.test(between!) && format(before)===format(m)
    if (joined) groups.at(-1)!.push(i)
    else groups.push([i])
  })
  return groups
}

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
  const found = Array.from(xml.matchAll(pattern))
  const runs = found.map(m=>decode(m[2]))
  if (!runs.length) throw new CoachError('No editable Word text found in the master resume.')
  const edits = new Map((prior?.edits ?? []).map(e=>[e.id,e]))
  // Each piece goes by the number of its first run; edits are kept by run, as in versions made before pieces were joined
  const groups = new Map(pieces(xml,found).map(ids=>[ids[0],ids]))
  const original = (ids:number[]) => ids.map(i=>runs[i]).join('')
  const current = (ids:number[]) => ids.map(i=>edits.get(i)?.text ?? runs[i]).join('')
  const input = [...groups].map(([id,ids])=>[id,current(ids)]).filter(([,text])=>String(text).trim())
  function apply(raw:unknown) {
    if (!Array.isArray(raw)) throw new CoachError('No valid edits came back. Try again.')
    // One that does not fit is left out, and said: it never costs the others
    const skipped:string[] = []
    for (const item of raw) {
      const ids = groups.get(item?.id)
      const old = ids ? original(ids) : ''
      const text = typeof item?.text === 'string' ? item.text.replace(/\s+/g,' ').trim() : ''
      const problem = !ids || !old.trim() ? 'there is no such run' : !text ? 'it is empty' : /[\x00-\x1f]/.test(text) ? 'it has control characters' :
        text.length > old.length*2+40 ? 'it is too long (at most '+(old.length*2+40)+' characters)' : ''
      if (problem || !ids) { skipped.push('Run '+String(item?.id).slice(0,10)+': '+problem); continue }
      const next = old.match(/^\s*/)![0]+text+old.match(/\s*$/)![0]
      for (const id of ids) edits.delete(id)
      if (next!==old) ids.forEach((id,n)=>edits.set(id,{id,text:n ? '' : next,why:n ? '' : String(item.why ?? '').slice(0,400)}))
    }
    let i=0
    const updated=xml.replace(pattern,(all,start,_text,end)=>{
      const edit=edits.get(i++)
      if (!edit) return all
      const open = /^\s|\s$/.test(edit.text) && !/xml:space=/.test(start) ? start.replace('<w:t','<w:t xml:space="preserve"') : start
      return open+encode(edit.text)+end
    })
    const resume = updated.split('</w:p>').map(p=>Array.from(p.matchAll(pattern),m=>decode(m[2])).join('')).join('\n').trim()
    const changes:ResumeChange[] = [...groups.values()].filter(ids=>current(ids)!==original(ids)).map(ids=>({
      kind:'reworded',from:'resume',what:original(ids).trim()+' → '+current(ids).trim(),why:ids.map(id=>edits.get(id)?.why).find(Boolean) ?? '',
    }))
    files[path]=strToU8(updated)
    const buffer=zipSync(files,{level:1}).slice().buffer
    return {resume,changes,buffer,skipped,layout:{source,edits:[...edits.values()]}}
  }
  return {input,apply}
}
