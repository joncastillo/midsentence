import * as CFB from 'cfb'

// Word 97-2003 main story. The CLX piece table maps character ranges to
// compressed ANSI or UTF-16 byte ranges. Never replace the original bytes.
export function legacyWord(bytes:ArrayBuffer):string {
  try {
    const doc=CFB.read(new Uint8Array(bytes),{type:'array'})
    const stream=(name:string)=>new DataView(Uint8Array.from(CFB.find(doc,name)!.content).buffer)
    const word=stream('WordDocument')
    const flags=word.getUint16(10,true)
    if(word.getUint16(0,true)!==0xa5ec || flags&0x8100) return ''
    const table=stream(flags&512?'1Table':'0Table')
    let p=word.getUint32(418,true)
    const end=p+word.getUint32(422,true)
    const total=word.getUint32(76,true)
    while(p<end && table.getUint8(p)===1) p+=3+table.getUint16(p+1,true)
    if(table.getUint8(p)!==2) return ''
    const n=(table.getUint32(p+1,true)-4)/12
    p+=5
    if(!Number.isInteger(n)||n>50000||p+12*n+4>end||total>2000000) return ''
    let text=''
    for(let i=0;i<n;i++){
      const start=table.getUint32(p+4*i,true)
      if(start>=total) break
      const len=Math.min(total,table.getUint32(p+4*i+4,true))-start
      const fc=table.getUint32(p+4*(n+1)+8*i+2,true)
      const ansi=!!(fc&0x40000000)
      const off=(fc&0x3fffffff)/(ansi?2:1)
      if(len<0 || text.length+len>total) return ''
      const part=new Uint8Array(word.buffer,off,len*(ansi?1:2))
      text+=new TextDecoder(ansi?'windows-1252':'utf-16le').decode(part)
    }
    return text.replace(/\x13[^\x14\x15]*[\x14\x15]/g,'').replace(/[\r\x07\x0b\x0c]/g,'\n').replace(/[\x00-\x08\x0e-\x1f]/g,'').trim()
  } catch { return '' }
}
