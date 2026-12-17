import { useEffect, useState } from 'react'
import { jobsApi } from '../jobs/jobsApi'

function infer(text:string) {
  const first = text.trim().split('\n')[0].replace(/^#+\s*/, '').trim()
  const names = /^[\p{L}'-]+(?: +[\p{L}'-]+){1,3}$/u.test(first) ? first.split(/ +/) : []
  return {
    'First name': names[0] || '', 'Last name': names.at(-1) || '',
    Email: text.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0] || '',
    Phone: text.match(/(?:\+61|0)[23478](?:[ -]?\d){8}\b|\+61 [23478](?:[ -]?\d){8}\b/)?.[0] || '',
    LinkedIn: text.match(/https:\/\/(?:www\.)?linkedin.com\/in\/[\w%-]+/i)?.[0] || '',
    GitHub: text.match(/https:\/\/github.com\/[\w-]+/i)?.[0] || ''
  }
}

export function useContact(resume:string) {
  const [fields,setFields]=useState<Record<string,string>>({...infer('')})
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  useEffect(()=>{
    let current=true
    setLoading(true)
    setError('')
    jobsApi.contact().then(({contact})=>{
      if(current)setFields(contact ?? infer(resume))
    }).catch(()=>{if(current)setError('Could not load contact details. Refresh to retry.')})
      .finally(()=>{if(current)setLoading(false)})
    return ()=>{current=false}
  },[resume])
  return {fields,setFields,loading,error}
}

export function ContactDetails({resume}:{resume:string}) {
  const {fields,setFields,loading,error}=useContact(resume)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const types:Record<string,string>={Email:'email',Phone:'tel',LinkedIn:'url',GitHub:'url'}
  return <form className="panel contact-details" onSubmit={async e=>{
    e.preventDefault()
    setBusy(true)
    try{
      const {contact}=await jobsApi.saveContact(fields)
      setFields(contact)
      setMessage('Contact details saved.')
    } catch(e){setMessage((e as Error).message)}
    finally{setBusy(false)}
  }}>
    <p>These details are used when you fill an employer’s application. Leave any field blank to skip it.</p>
    {error && <p role="alert">{error}</p>}
    <div className="jobs-settings">
      {Object.entries(fields).map(([k,v])=><label className="jobs-field" key={k}>{k}
        <input type={types[k] || 'text'} maxLength={500} disabled={loading || busy || !!error} value={v}
          placeholder={types[k]==='url'?'https://…':undefined}
          onChange={e=>{setFields({...fields,[k]:e.target.value});setMessage('')}}/>
      </label>)}
    </div>
    <div className="controls"><button className="primary" disabled={busy || loading || !!error}>Save contact details</button>
      <span role="status">{message}</span></div>
  </form>
}
