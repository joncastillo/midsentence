import { createPortal } from 'react-dom'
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
    window.open(link.href, '_blank', 'noopener,noreferrer')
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
    const timer = window.setTimeout(finish,60000)
    document.addEventListener(id,finish)
    if (document.dispatchEvent(new CustomEvent('ms-read-posting',{cancelable:true,detail:JSON.stringify({id,url:link.href})}))) {
      clearTimeout(timer)
      document.removeEventListener(id,finish)
      window.open(link.href, '_blank', 'noopener,noreferrer')
      reject(Error('In Chrome, open chrome://extensions and reload MidSentence Jobs (1.3 or later). If missing, enable Developer mode and load the chrome-jobs folder. Refresh MidSentence and retry.'))
    }
  })
}

export function DescriptionCard({job,save,target,showDescription}:{target:HTMLElement|null;showDescription:()=>void;job:ApplicationFull;save:(text:string)=>void}) {
  const [text,setText]=useState(job.job_description)
  const [generated,setGenerated]=useState('')
  const [error,setError]=useState('')
  const [extracting,setExtracting]=useState(false)
  const [review,setReview]=useState(false)
  const [extractError,setExtractError]=useState('')
  const extract = async () => {
    if (text !== job.job_description && !window.confirm('Replace the unsaved edits with text from the posting?')) return
    setExtracting(true)
    setExtractError('')
    try {
      setText(await readPosting(job))
      setReview(true)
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
      {target && createPortal(<button className="primary ms:max-w-full ms:whitespace-normal"
        disabled={extracting} onClick={()=>{
          showDescription()
          if (url) void extract()
          else setExtractError('This job has no posting link. Paste the description below or upload a file.')
        }}>{extracting?'Reading posting...':'Extract job description'}</button>,target)}
      {src && <>
        <a href={src} target="_blank" rel="noopener noreferrer">Open PDF</a>
        <a className="button" href={original?jobsApi.fileUrl(job.id,'job_description'):src} download={original?true:company+' - '+title+' - Job description.pdf'}>Download PDF</a>
      </>}
    </div>
    {!url && !extractError && <small>No posting link is available. Paste or upload the description below.</small>}
    {extracting && <p role="status">Reading the posting. Keep the job tab open, then return here to review the text.</p>}
    {extractError && <p className="error" role="alert">{extractError}</p>}
    {review && <p role="status">{text===description?'The posting matches the saved description.':'Review the extracted text before saving.'}</p>}
    {review ? null : src ? <iframe title="Job description PDF"  src={src+'#view=FitH&navpanes=0'}/> : description && <p role="status">{error||'Preparing PDF...'}</p>}
    <details open={review || !description || !!error || !!extractError}>
      <summary>{description?'View or edit saved description':'Add job description'}</summary>
      {original && <small>Edits update the text used by AI. The original PDF stays unchanged.</small>}
      <textarea disabled={extracting} aria-label="Job description" rows={review?16:9} value={text} onChange={e=>setText(e.target.value)} placeholder="Paste the full job posting here."/>
      <button disabled={extracting || text===description} onClick={()=>save(text)}>Save description</button>
      {review && <button disabled={extracting} onClick={()=>{ setText(description); setReview(false) }}>Cancel</button>}
    </details>
  </section>
}
