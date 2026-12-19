import { useEffect, useRef, useState } from 'react'
import { jobDescriptionPdf, resumeDocx } from './documents'
import { jobsApi, type ApplicationFull } from './jobsApi'

export function ResumeDocument({text,file,url}:{text:string;file?:string;url?:string}) {
  const box=useRef<HTMLDivElement>(null)
  const [width,setWidth]=useState(0)
  const [preview,setPreview]=useState<{html?:string;pdf?:string;error?:string;page?:number}>({})
  useEffect(()=>{
    const observer=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width))
    observer.observe(box.current!)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    let active=true, objectUrl=''
    setPreview({})
    async function prepare(){
      const uploaded=url && /\.(docx|pdf)$/i.test(file||'')
      let blob:Blob
      if(uploaded){
        const result=await fetch(url!,{cache:'no-store'})
        if(!result.ok || result.headers.get('content-type')?.includes('text/html'))throw Error()
        blob=await result.blob()
      } else blob=await resumeDocx(text)
      if(!active)return
      if(uploaded && /\.pdf$/i.test(file!)){
        objectUrl=URL.createObjectURL(new Blob([blob],{type:'application/pdf'}))
        setPreview({pdf:objectUrl})
        return
      }
      const {renderAsync}=await import('docx-preview')
      const root=document.implementation.createHTMLDocument('').createElement('div')
      await renderAsync(blob,root,root,{renderAltChunks:false,useBase64URL:true})
      root.querySelectorAll('a').forEach(link=>link.removeAttribute('href'))
      const section=root.querySelector('section')
      if(!section)throw Error()
      const page=parseFloat(section.style.width)*(section.style.width.endsWith('pt')?4/3:1) || 816
      if(active)setPreview({html:root.innerHTML,page})
    }
    prepare().catch(()=>{if(active)setPreview({error:'Preview unavailable. Download the document to read it.'})})
    return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl)}
  },[text,file,url])
  const scale=Math.min(1,Math.max(.25,(width-26)/(preview.page||816)))
  return <div className="resume-preview" ref={box}>
    {preview.pdf ? <iframe title="Resume PDF" src={preview.pdf+'#view=FitH'} /> :
      preview.html ? <iframe title="Word resume" sandbox="" srcDoc={
        '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:"><style>body{margin:0;color:black;zoom:'+scale+'}body .docx-wrapper{padding:6px;background:#dce0e4}body .docx-wrapper>section.docx{margin-bottom:12px;box-shadow:0 1px 6px #0002}</style>'+preview.html
      }/> : <p role="status">{preview.error||'Preparing document…'}</p>}
    {file && /\.doc$/i.test(file) && <small>Converted preview. Download the original for the exact Word layout.</small>}
  </div>
}

function readPosting(job:ApplicationFull, signal:AbortSignal, progress:(message:string)=>void):Promise<string> {
  const link=new URL(job.url)
  if(link.protocol!=='https:' || link.username || link.password) throw Error('A secure job posting link is required.')
  const board=['www.linkedin.com','www.seek.com.au','au.seek.com','www.glassdoor.com.au'].includes(link.hostname)
  return new Promise((resolve,reject)=>{
    const id='ms-posting-'+crypto.randomUUID()
    let reason=''
    const status=(event:Event)=>{
      reason=(event as CustomEvent<string>).detail
      progress(reason==='checking'?'Checking the extracted text...':'Looking for the description in Chrome...')
    }
    const cleanup=()=>{
      clearTimeout(timer)
      document.removeEventListener(id,finish)
      document.removeEventListener(id+'-status',status)
      signal.removeEventListener('abort',cancel)
    }
    const cancel=()=>{
      cleanup()
      document.dispatchEvent(new CustomEvent('ms-cancel-posting',{detail:id}))
      reject(Error(signal.aborted?'Extraction cancelled.':'No response within 15 seconds. Reload MidSentence Jobs 1.6 in chrome://extensions and refresh MidSentence.'))
    }
    const finish=(event:Event)=>{
      cleanup()
      const text=(event as CustomEvent<string>).detail
      if (text) return resolve(text)
      const errors:Record<string,string>={
        signin:'The job site requires sign-in. Sign in on the posting tab, then retry.',
        closed:'The posting tab closed before extraction finished. Retry and leave it open.',
        redirect:'The link opened a different page. Check that this job is still available.',
        access:'Chrome could not read the tab. In chrome://extensions, reload MidSentence Jobs 1.6 or later and check its site access for '+link.hostname+'.',
        moved:'The job site sent this link to an address MidSentence Jobs cannot read. Copy the description from the posting tab into the field below.',
        loading:'The posting was still loading after 10 seconds. Retry once the job site responds.',
        link:'This link does not point to a supported job posting.',
      }
      reject(Error(errors[reason] || 'No description found. Expand the posting, copy its description into the field below and save it as a PDF.'))
    }
    const timer=window.setTimeout(cancel,15000)
    signal.addEventListener('abort',cancel,{once:true})
    if(!board) {
      progress('Reading the public posting...')
      jobsApi.extractDescription(job.id).then(result=>resolve(result.description),reject).finally(cleanup)
      return
    }
    document.addEventListener(id,finish)
    document.addEventListener(id+'-status',status)
    if(document.dispatchEvent(new CustomEvent('ms-read-posting',{cancelable:true,detail:JSON.stringify({id,url:link.href})}))) {
      cleanup()
      reject(Error('Open chrome://extensions, reload MidSentence Jobs 1.6 or later, then refresh MidSentence.'))
    }
  })
}

/** A match's job description as a document (user, 2026-12-19: the plain words were hard to read). A scan brings only
 *  the posting's words, so the PDF is made from them, the same one a shortlisted job keeps; the words stay folded
 *  under it for a browser that shows no PDF inside a page. */
export function MatchDescription({text,title,company,url,onReread,rereading}:{text:string;title:string;company:string;url:string;onReread?:()=>void;rereading?:boolean}) {
  const [made,setMade]=useState('')
  const [error,setError]=useState('')
  useEffect(()=>{
    setMade(''); setError('')
    let active=true, object=''
    jobDescriptionPdf(text,title,company,url).then(blob=>{
      if(active)setMade(object=URL.createObjectURL(blob))
    }).catch(()=>{if(active)setError('The PDF could not be made. Reload the page to try again.')})
    return ()=>{active=false; if(object)URL.revokeObjectURL(object)}
  },[text,title,company,url])
  const name=['Job description',company,title].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g,' ').slice(0,160)+'.pdf'
  return <section className="match-description">
    <div className="controls"><strong>Job description</strong>
      {onReread && <button onClick={onReread} disabled={rereading} title="Opens the posting again and replaces these words with what it says now. No AI model changes them.">{rereading?'Reading the posting...':'Read the posting again'}</button>}
      {made && <a className="button" href={made} download={name}>Download PDF</a>}
    </div>
    {made ? <iframe title="Job description PDF" src={made+'#view=FitH&navpanes=0'}/> : <p role={error?'alert':'status'}>{error||'Preparing PDF...'}</p>}
  </section>
}

export function DescriptionCard({job,refresh}:{job:ApplicationFull;refresh:()=>Promise<void>}) {
  const [text,setText]=useState(job.job_description)
  const [generated,setGenerated]=useState('')
  const [error,setError]=useState('')
  const [extracting,setExtracting]=useState(false)
  const [progress,setProgress]=useState('')
  const [elapsed,setElapsed]=useState(0)
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  useEffect(()=>{
    if(!extracting)return
    const started=Date.now()
    const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-started)/1000)),1000)
    return ()=>window.clearInterval(timer)
  },[extracting])
  const [review,setReview]=useState(false)
  const [extractError,setExtractError]=useState('')
  const editor=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    if (review && !extracting) editor.current?.focus()
  },[review,extracting])
  const [saving,setSaving]=useState(false)
  const save = async (value:string) => {
    if (job.jd_file && !window.confirm('Replace the saved job description file with a formatted PDF?')) return
    setSaving(true)
    setExtractError('')
    try {
      const pdf=await jobDescriptionPdf(value,job.title,job.company,job.url)
      const name=(job.company+' - '+job.title).replace(/[\\/:*?"<>|]/g,' ').slice(0,150)+' - Job description.pdf'
      await jobsApi.upload(job.id,'job_description',new File([pdf],name,{type:'application/pdf'}),value)
      await refresh()
      setReview(false)
    } catch(e) { setExtractError((e as Error).message) }
    finally { setSaving(false) }
  }
  const extract = async () => {
    if (text !== job.job_description && !window.confirm('Replace the unsaved edits with text from the posting?')) return
    const controller=new AbortController()
    pending.current=controller
    setElapsed(0)
    setProgress('Opening the posting in Chrome...')
    setExtracting(true)
    setExtractError('')
    try {
      const value=await readPosting(job,controller.signal,setProgress)
      setText(value)
      setReview(true)
      if (!job.job_description.trim() && !job.jd_file) await save(value)
    } catch (e) { setExtractError((e as Error).message) }
    finally { pending.current=null; setExtracting(false) }
  }
  const original=job.jd_file?.toLowerCase().endsWith('.pdf')
  const {job_description:description,title,company,url}=job
  useEffect(()=>{
    if(original || !description.trim())return
    let active=true, objectUrl=''
    jobDescriptionPdf(description,title,company,url).then(blob=>{
      if(active){objectUrl=URL.createObjectURL(blob);setGenerated(objectUrl)}
    }).catch(()=>{if(active)setError('Unable to preview the PDF. Read the saved description below.')})
    return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl)}
  },[description,title,company,url,original])
  const src=original?jobsApi.fileUrl(job.id,'job_description',true)+'&v='+encodeURIComponent(job.updated_at):generated
  return <section className="description-card">
    <div className="controls"><strong>Job description</strong>
      <button className="primary ms:max-w-full ms:whitespace-normal"
        disabled={extracting || saving} onClick={()=>{
          if (url) void extract()
          else setExtractError('This job has no posting link. Paste the description below or upload a file.')
        }}>{extracting?'Reading posting...':'Extract job description'}</button>
      {src && <>
        <a href={src} target="_blank" rel="noopener noreferrer">Open PDF</a>
        <a className="button" href={original?jobsApi.fileUrl(job.id,'job_description'):src} download={original?undefined:company+' - '+title+' - Job description.pdf'}>Download PDF</a>
      </>}
    </div>
    {!url && !extractError && <small>No posting link is available. Paste or upload the description below.</small>}
    {saving && <p role="status">Saving formatted PDF...</p>}
    {extracting && !saving && <div className="controls">
      <span role="status">{progress} {elapsed}s / 15s</span>
      <button onClick={()=>pending.current?.abort()}>Cancel extraction</button>
    </div>}
    {extractError && <p className="error" role="alert">{extractError}</p>}
    {review && !saving && <p role="status">{text===description?'The posting matches the saved description.':'Description extracted. Review the text and save it as a formatted PDF.'}</p>}
    {review || extracting || extractError ? null : src ? <iframe title="Job description PDF"  src={src+'#view=FitH&navpanes=0'}/> : description && <p role="status">{error||'Preparing PDF...'}</p>}
    {review && <button className="primary" disabled={extracting || saving || !text.trim() || (text===description && !!original)} onClick={()=>save(text)}>Save as formatted PDF</button>}
    <details open={review || !description || !!error || !!extractError}>
      <summary>{description?'View or edit saved description':'Add job description'}</summary>
      {original && <small>Saving updates the text used by AI and replaces the PDF after confirmation.</small>}
      <textarea ref={editor} disabled={extracting || saving} aria-label="Job description" rows={review?16:9} value={text} onChange={e=>setText(e.target.value)} placeholder="Paste the full job posting here."/>
      {!review && <button disabled={extracting || saving || !text.trim() || (text===description && !!original)} onClick={()=>save(text)}>Save as formatted PDF</button>}
      {review && <button disabled={extracting || saving} onClick={()=>{ setText(description); setReview(false) }}>Cancel</button>}
    </details>
  </section>
}
