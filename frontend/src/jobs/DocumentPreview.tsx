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

function readPosting(job: ApplicationFull): Promise<string> {
  const link = new URL(job.url)
  if (link.protocol !== 'https:' || link.username || link.password) throw Error('A secure job posting link is required.')
  if (!['www.linkedin.com','www.seek.com.au','www.glassdoor.com.au'].includes(link.hostname)) {
    return jobsApi.extractDescription(job.id).then(result=>result.description)
  }
  return new Promise((resolve,reject)=>{
    const id = 'ms-posting-'+crypto.randomUUID()
    const finish = (event?:Event) => {
      clearTimeout(timer)
      document.removeEventListener(id,finish)
      const text = (event as CustomEvent<string> | undefined)?.detail
      if (text) resolve(text)
      else reject(Error('Chrome could not find this job description. Check that the posting is still available and sign in to the job site, then retry.'))
    }
    const timer = window.setTimeout(finish,95000)
    document.addEventListener(id,finish)
    if (document.dispatchEvent(new CustomEvent('ms-read-posting',{cancelable:true,detail:JSON.stringify({id,url:link.href})}))) {
      clearTimeout(timer)
      document.removeEventListener(id,finish)
      reject(Error('In Chrome, open chrome://extensions and reload MidSentence Jobs (1.4 or later). If missing, enable Developer mode and load the chrome-jobs folder. Refresh MidSentence and retry.'))
    }
  })
}

export function DescriptionCard({job,refresh}:{job:ApplicationFull;refresh:()=>Promise<void>}) {
  const [text,setText]=useState(job.job_description)
  const [generated,setGenerated]=useState('')
  const [error,setError]=useState('')
  const [extracting,setExtracting]=useState(false)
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
    setExtracting(true)
    setExtractError('')
    try {
      const value=await readPosting(job)
      setText(value)
      setReview(true)
      if (!job.job_description.trim() && !job.jd_file) await save(value)
    } catch (e) { setExtractError((e as Error).message) }
    finally { setExtracting(false) }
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
    {extracting && !saving && <p role="status">Reading the posting. Keep the job tab open, then return here to review the text.</p>}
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
