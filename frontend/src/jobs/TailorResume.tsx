import { ResumeDocument } from './DocumentPreview'
import { originalUrl } from './Replacement'
import { useEffect, useRef, useState } from 'react'
import { Modal } from '../Modal'
import { useJobModel } from './JobModels'
import { downloadResumeDocx, parseResume } from './documents'
import { startWriting, useRunning } from './running'
import { jobsApi, type ResumeChange, type TailorState } from './jobsApi'

/**
 * Tailor my resume (user, 2026-12-16): the resume in Profile is the master; for one job, AI writes a copy matched to its
 * job description. First it asks about what the job wants that the master does not show (the only way something new
 * gets in), then it writes the copy and lists every change for review, then the member asks for more changes, goes back
 * a version, or edits by hand. Kept per job on the site (hosted/src/tailor.ts); it goes with a role into its application.
 */
export function TailorButton({ kind, id, title, company, disabled, tailored }: { kind: 'job' | 'app'; id: number; title: string; company: string; disabled?: boolean; tailored?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)} disabled={disabled} title="A copy of your master resume matched to this job description, with every change listed for you to check">
        {tailored ? 'Tailored resume' : 'Tailor my resume'}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} className="advice-modal" label={`Resume for ${title} at ${company}`}>
        {open && <TailorDialog kind={kind} id={id} title={title} company={company} onClose={() => setOpen(false)} />}
      </Modal>
    </>
  )
}

const KIND_LABEL: Record<ResumeChange['kind'], string> = { added: 'Added', reworded: 'Reworded', moved: 'Moved', removed: 'Removed', cut: 'Shortened' }
const FROM_LABEL: Record<ResumeChange['from'], string> = { resume: 'from your resume', answers: 'from your answers', stories: 'from your stories', projects: 'from your projects', request: 'as you asked' }
const NO = 'No'
const nameOf = (text: string) => {
  const b = parseResume(text).find((x) => x.t === 'name')
  return b && 'text' in b ? b.text : 'Resume'
}

/** Lines kept, added and taken away between two texts (longest common run of lines). */
export function lineDiff(a: string, b: string): { op: ' ' | '+' | '-'; text: string }[] {
  const x = a.replace(/\r/g, '').split('\n'), y = b.replace(/\r/g, '').split('\n')
  const key = (s: string) => s.trim().replace(/\s+/g, ' ')
  const n = x.length, m = y.length
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = key(x[i]) === key(y[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out: { op: ' ' | '+' | '-'; text: string }[] = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && key(x[i]) === key(y[j])) (out.push({ op: ' ', text: y[j] }), i++, j++)
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) out.push({ op: '+', text: y[j++] })
    else out.push({ op: '-', text: x[i++] })
  }
  return out
}

export function TailorDialog({ kind, id, title, company, onClose, initial, onChanged, original, visible=true }: { kind: 'job' | 'app'; id: number; title: string; company: string; onClose?: () => void; original?:{name:string;digest:string}; visible?:boolean; initial?: string; onChanged?: () => void }) {
  const [selected,setSelected]=useState<number>()
  const [st, setSt] = useState<TailorState | null>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const resumeModel = useJobModel('Resume')
  const [doing, setBusy] = useState<string | null>(null)
  const [pressed, setBegan] = useState(0)
  const { runs } = useRunning()
  const live = kind === 'app' ? runs.find((r) => r.kind === 'resume' && r.id === id) : undefined
  const writing = live?.status === 'running'
  const busy = writing ? live.step || 'Writing resume' : doing
  const began = writing ? Date.parse(live.at) : pressed
  const sent = useRef('')
  const [, tick] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'resume' | 'changes'>('resume')
  const [ask, setAsk] = useState('')
  const [saving, setSaving] = useState(false)
  const log = useRef<HTMLDivElement>(null)

  const take = (s: TailorState) => {
    setSt((old) => ({ ...s, master: s.master ?? old?.master }))
    setAnswers((a) => ({ ...(s.tailored?.answers ?? {}), ...Object.fromEntries(Object.entries(a).filter(([k]) => s.tailored?.questions.some((q) => q.id === k))) }))
  }
  useEffect(() => {
    jobsApi.tailor.get(kind, id).then(take).catch((e: Error) => setError(e.message))
  }, [kind, id])
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [busy])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [st?.tailored?.chat.length, busy])

  // Written on the site: it goes on when this page is left, and shows up here when it is done
  const start = async (body: Record<string, unknown>) => {
    setBusy('Starting')
    setBegan(Date.now())
    setError(null)
    try {
      await startWriting('resume', id, { answers, model: resumeModel.model(), ...body })
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }
  useEffect(() => {
    if (!live?.ended) return
    if (live.status === 'failed') {
      setError(live.error)
      if (sent.current) setAsk(sent.current)
    } else {
      setSelected(undefined)
      setView('resume')
      jobsApi.tailor.get(kind, id).then((s) => take({ ...s, why: live.note })).catch((e: Error) => setError(e.message))
    }
    sent.current = ''
  }, [live?.ended])

  const run = async (what: string, f: () => Promise<TailorState>) => {
    setBusy(what)
    setBegan(Date.now())
    setError(null)
    try {
      take(await f())
      setSelected(undefined)
      setView('resume')
      onChanged?.()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }
  const t = st?.tailored ?? null
  const versions = t?.versions ?? []
  const index = selected !== undefined && versions[selected] ? selected : versions.length-1
  const cur = versions[index]
  const open = t?.questions.filter((q) => !(answers[q.id] ?? '').trim()) ?? []
  const fresh = t?.questions.filter((q) => (answers[q.id] ?? '').trim() && (answers[q.id] ?? '').trim() !== (t.used?.[q.id] ?? '').trim()) ?? []
  const by = cur?.by ?? st?.by
  const seconds = busy ? Math.max(0, Math.round((Date.now() - began) / 1000)) : 0
  const saveAnswers = () => t && t.questions.some((q) => (answers[q.id] ?? '') !== (t.answers[q.id] ?? '')) && void jobsApi.tailor.answers(kind, id, answers).then(take).catch(() => null)
  const send = async (text: string) => {
    const q = text.trim()
    if (!q || busy) return
    setAsk('')
    if (kind === 'app') {
      sent.current = q
      if (!(await start({ ask: q }))) setAsk(q)
      return
    }
    if (!(await run('Revising', () => jobsApi.tailor.chat(kind, id, q, answers, resumeModel.model())))) setAsk(q)

  }
  const download = async () => {
    if (!shown) return
    setSaving(true)
    try {
      await downloadResumeDocx(shown, `${nameOf(shown)} - ${company} - ${title}`)
    } catch (e) {
      setError(`The Word file could not be made (${(e as Error).message}).`)
    } finally {
      setSaving(false)
    }
  }


  const current = versions.at(-1)
  const shown = cur?.resume || initial || st?.master || ''
  const older = cur && current && cur !== current
  const formatted = cur?.layout?.digest
  const previewFile = formatted ? 'Custom resume.docx' : !older && shown===initial ? original?.name : undefined
  const previewUrl = formatted ? originalUrl(id,'resume',formatted) :
    original && !older && shown===initial ? originalUrl(id,'resume',original.digest) : undefined
  return (
    <div className={onClose?'panel advice-panel tailor-panel':'tailor-panel'} data-made={current?'1':undefined}>
      {onClose && <header className="advice-head">
        <h2>Resume for {title} <span className="muted">at {company}</span></h2>
        <button className="ghost" onClick={onClose} aria-label="Close">Close</button>
      </header>}
      {error && <p className="error" role="alert">{error}</p>}
      {busy && <p className="tailor-busy" role="status"><span className="spinner" aria-hidden="true" /> {busy}… {seconds} s{writing && <span className="muted"> This continues if the page is left.</span>}</p>}
      {!st && !error && <p className="muted">Loading resume…</p>}
      {st && <div className="letter-workspace">
        <section className="job-letter letter-layout" aria-label="Resume editor">
          <aside className="letter-history">
            <strong>Version history</strong>
            <select aria-label="Resume version" disabled={!cur || !!busy} value={index} onChange={e=>{setSelected(Number(e.target.value));setView('resume')}}>
              {!cur && <option value={-1}>{initial && initial!==st.master?'Saved resume':'Master resume (preview)'}</option>}
              {versions.map((v,i)=><option key={i} value={i}>Version {i+1}{i===versions.length-1?' · current':''} · {new Date(v.at).toLocaleString()}</option>).reverse()}
            </select>
            {cur && <small>{cur.note}</small>}
            {by && <small className="muted">{by==='you'?'Saved by you':by}</small>}
            {st.why && <small>{st.why}</small>}
            {older && <>
              <button className="primary" disabled={!!busy} onClick={()=>void run('Restoring',()=>jobsApi.tailor.restore(kind,id,index,cur.at))}>Restore this version</button>
              <button disabled={!!busy} onClick={()=>setSelected(undefined)}>Back to current</button>
            </>}
            <button className="primary" disabled={!!busy} onClick={()=>void (kind==='app'?start({}):run('Writing resume',()=>jobsApi.tailor.write(kind,id,answers,resumeModel.model())))}>Generate custom resume</button>
            {!current && <small>Uses the Word (.docx) master in Profile to keep its formatting.</small>}
            {st.master_changed && <small>Your master resume changed since the last revision.</small>}
            {t?.summary && <small>{t.summary}</small>}
            {current && <button className="danger" disabled={!!busy} onClick={()=>window.confirm('Remove this job’s resume history and restore the master resume?') && void run('Removing',()=>jobsApi.tailor.remove(kind,id)).then(ok=>{if(ok)onClose?.()})}>Reset to master</button>}
          </aside>
          <article className="letter-center">
            <strong className={current && !older?'visually-hidden':undefined}>{older?'Resume preview':current?'Current resume':initial && initial!==st.master?'Saved resume':'Master resume (preview)'}</strong>
            {t && t.questions.length>0 && <details key={t.questions.length} open={!current}>
              <summary>Job fit questions · {t.questions.length-open.length} of {t.questions.length} answered</summary>
              <div className="tailor-questions">
                <h3>{cur ? 'Worth adding, if true' : 'Before writing: what the job asks for'} <span className="muted">{t.questions.length - open.length} of {t.questions.length} answered</span></h3>
                <p className="muted small-text">Say where you did it and what came of it. "I haven't" keeps it out. Leave one blank to skip it.</p>
                {t.questions.map((q) => {
                  const v = answers[q.id] ?? ''
                  return (
                    <div key={q.id} className={`tailor-q${v === NO ? ' no' : v.trim() ? ' done' : ''}`}>
                      <span className="job-tag">{q.need}</span>
                      <label>
                        <span>{q.ask}</span>
                        <textarea rows={v && v !== NO ? 3 : 2} value={v === NO ? '' : v} placeholder={v === NO ? "You haven't: it stays out" : 'Your answer'} disabled={!!busy}
                          onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} onBlur={saveAnswers} />
                      </label>
                      <button className={`chip${v === NO ? ' on' : ''}`} onClick={() => setAnswers({ ...answers, [q.id]: v === NO ? '' : NO })} disabled={!!busy} aria-pressed={v === NO}>I haven't</button>
                    </div>
                  )
                })}
                <div className="controls">
                  {cur && (
                    <button className="primary" onClick={() => void send('Add what my new answers support, where it helps for this job.')} disabled={!!busy || !fresh.some((q) => answers[q.id] !== NO)} title="Sends your new answers and adds what they support">Use my answers</button>
                  )}
                </div>
              </div>
            </details>}
            {cur && <>
              <div className="tailor-tabs" role="tablist">
                {(['resume', 'changes'] as const).map((v) => (
                  <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
                    {v === 'resume' ? (older ? `Version ${index + 1}` : cur.changes.length ? 'Revised resume' : 'Current resume') : `Changes from master (${cur.changes.length})`}
                  </button>
                ))}
              </div>
            </>}
            {view==='resume' && shown && <>
              {!current && <p className="muted">No custom resume generated yet. The preview shows the saved starting copy.</p>}
              {visible && <ResumeDocument text={shown} file={previewFile} url={previewUrl}/>}
              {formatted && previewUrl && <a className="button" href={previewUrl} download>Download custom resume</a>}
              {!formatted && (!original || older || shown!==initial) && <button disabled={saving} onClick={()=>void download()}>{saving?'Preparing Word…':'Download Word'}</button>}
            </>}
            {!shown && <p>Upload a resume or add a master resume in Profile.</p>}
            {cur && <>
              {view === 'changes' && (
                cur.changes.length ? (
                  <ul className="tailor-changes">
                    {cur.changes.map((c, i) => (
                      <li key={i} className={`k-${c.kind}`}>
                        <span className="tailor-kind">{KIND_LABEL[c.kind]}</span>
                        <div>
                          <strong>{c.what}</strong>
                          <span className="muted"> {FROM_LABEL[c.from]}{c.why ? `: ${c.why}` : ''}</span>
                          {c.kind === 'added' && <em className="tailor-check">Check this is true and how you would put it</em>}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No changes were listed.</p>
              )}

            </>}
          </article>
          <aside className="letter-tools">
            <div className="letter-chat">
              <strong>Resume chat</strong>
              <div className="letter-thread" ref={log} role="log">
                {t?.chat.map((turn,i)=><div key={i}><p><strong>You</strong>{turn.q}</p><p><strong>{turn.by}</strong>{turn.a}</p></div>)}
              </div>
              {older && <small>Restore this version before editing it.</small>}
              <form onSubmit={e=>{e.preventDefault();void send(ask)}}>
                <label className="jobs-field">Ask a question or request an edit
                  <textarea rows={3} value={ask} onChange={e=>setAsk(e.target.value)} placeholder="Lead with my embedded software work…" aria-label="What to change" disabled={!!busy || !!older} maxLength={2000}/>
                </label>
                <button className="primary" disabled={!!busy || !!older || !shown || !ask.trim()}>Apply changes</button>
              </form>
            </div>
            <div className="letter-settings"><strong>Model settings</strong>{resumeModel.picker(!!busy)}</div>
          </aside>
        </section>
      </div>}
    </div>
  )
}


