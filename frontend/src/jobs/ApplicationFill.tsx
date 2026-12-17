import { originalUrl } from './Replacement'
import { useState } from 'react'
import { jobsApi, type ApplicationFull } from './jobsApi'
import { resumeDocx, letterDocx } from './documents'

async function encode(blob: Blob) {
  const reader = new FileReader()
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Could not prepare attachment.'))
    reader.readAsDataURL(blob)
  })
}

function applicationLink(raw:string) {
  try {
    const url=new URL(raw.trim())
    return url.protocol==='https:' && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

function supportsFill() {
  return !document.dispatchEvent(new Event('ms-fill-probe',{cancelable:true}))
}

export function ApplicationFill({ job }: { job: ApplicationFull }) {
  const [url,setUrl] = useState(job.url || '')
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  const [cv,setCv] = useState(false)
  const [letter,setLetter] = useState(false)
  const [ready,setReady]=useState(supportsFill)
  const [failed,setFailed]=useState(false)
  const href=applicationLink(url)
  async function prepare() {
    setFailed(false)
    setStatus('Preparing the applicationâ€¦')
    setBusy(true)
    try {
      if (!/^https:\/\//i.test(url.trim())) throw new Error('Enter an HTTPS application link.')
      const {contact}=await jobsApi.contact()
      const fields=Object.fromEntries(Object.entries(contact || {}).filter(([,value])=>value.trim()))
      if (!Object.keys(fields).length && !cv && !letter) throw new Error('Save your contact details in Profile before using autofill.')
      const files: Record<string,string> = {}
      if (cv || letter) {
        const { application } = await jobsApi.application(job.id)
        if (cv && application.resume) {
          const original = application.originals?.resume
          if (original && /\.docx$/i.test(original.name)) {
            const result = await fetch(originalUrl(job.id,'resume',original.digest),{cache:'no-store'})
            if (!result.ok || !result.headers.get('content-disposition')?.startsWith('attachment')) throw new Error('Could not read the saved Word resume.')
            files.resume = await encode(await result.blob())
          } else files.resume = await encode(await resumeDocx(application.resume))
        }
        if (letter && application.cover_letter) files.letter = await encode(await letterDocx(application.cover_letter))
        if ((cv && !files.resume) || (letter && !files.letter)) throw new Error('Refresh this job to check the available documents.')
      }
      const id = crypto.randomUUID()
      const ok = await new Promise<boolean>(resolve => {
        const done = (event?: Event) => {
          clearTimeout(timer)
          document.removeEventListener(id, done)
          resolve((event as CustomEvent)?.detail === true)
        }
        const timer = setTimeout(done, 5000)
        document.addEventListener(id, done)
        document.dispatchEvent(new CustomEvent('ms-prepare', { detail: JSON.stringify({
          id, url:href, fields, files, role: job.company + ' Â· ' + job.title
        }) }))
      })
      setFailed(!ok)
      setStatus(ok ? 'Ready for 15 minutes. Use MidSentence Jobs in the new tab.' : 'Autofill did not confirm. If no tab opened, use the direct link below.')
    } catch (error) { setFailed(true);setStatus((error as Error).message) }
    finally { setBusy(false) }
  }
  return <section>
    <h4>Auto fill up application</h4>
    <p>Autofill uses saved contact details from Profile and skips blank fields. In desktop Chrome, open the form in the new tab and click the MidSentence Jobs extension to confirm. You submit it yourself.</p>
    <div className="jobs-settings">
      <label className="jobs-field wide">Employer application link<input type="url" value={url} onChange={e=>{setUrl(e.target.value);setStatus('');setFailed(false)}} /></label>
    </div>
    <div className="controls">
      <label><input type="checkbox" disabled={!ready || busy || !job.resume} checked={cv} onChange={e=>setCv(e.target.checked)}/> Attach resume (Word)</label>
      <label><input type="checkbox" disabled={!ready || busy || !job.cover_letter} checked={letter} onChange={e=>setLetter(e.target.checked)}/> Attach cover letter (Word)</label>
      {href ? <a className="button primary employer-link" href={href} target="_blank" rel="noopener noreferrer"
        aria-disabled={busy} onClick={e=>{
          if(busy){e.preventDefault();return}
          const supported=supportsFill()
          setReady(supported)
          if(!supported){
            setStatus('Manual application only. No details or attachments were shared.')
            return
          }
          e.preventDefault()
          void prepare()
        }}>{busy?'Preparing applicationâ€¦':'Open employer website'}</a>
        : <button disabled>Open employer website</button>}
    </div>
    {!href && <p role="alert">Paste the employerâ€™s full application link starting with https:// to open the website.</p>}
    <p role="status">{status}</p>
    {failed && href && <a href={href} target="_blank" rel="noopener noreferrer">Open website without autofill â†—</a>}
    {(!ready || failed) && <p className="notice">Autofill is unavailable. The link still opens for manual entry. In this Chrome profile, open <code>chrome://extensions</code>, reload <strong>MidSentence Jobs</strong> (1.2 or later), then refresh this page. If missing, enable Developer mode and load the <code>chrome-jobs</code> folder.</p>}
  </section>
}
