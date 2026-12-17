import { useState } from 'react'
import { practiceApi } from '../practice/practiceApi'
import { changes, emptyBackup, fingerprint, MAX_FILE, parseBackup, type ProfileBackup } from './backup'

const endpoint = '/api/profile/backup'
async function checked(response: Response) {
  if (!response.ok) throw Error((await response.json().catch(() => null))?.detail || 'Could not transfer the profile.')
  return response
}

async function saved(hosted: boolean) {
  if (hosted) return parseBackup(await (await checked(await fetch(endpoint, { cache: 'no-store' }))).json())
  const { profile } = await practiceApi.course()
  return emptyBackup(profile.resume, profile.resume_name)
}

function download(data: ProfileBackup) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'MidSentence-profile-' + new Date().toISOString().slice(0, 10) + '.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

type Preview = { current: ProfileBackup; incoming: ProfileBackup; file: string; plan: ReturnType<typeof changes> }

export function ProfileTransfer({ hosted, refresh }: { hosted: boolean; refresh: () => Promise<void> }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [useResume, setUseResume] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(''); setNote('')
    try { await work() } catch (e) { setError(e instanceof SyntaxError ? 'The selected file is not valid JSON.' : (e as Error).message) }
    finally { setBusy(false) }
  }
  const choose = async (file: File) => {
    setPreview(null)
    if (file.size > MAX_FILE) throw Error('Choose a profile file smaller than 12 MB.')
    const incoming = parseBackup(JSON.parse((await file.text()).replace(/^\uFEFF/, '')))
    const current = await saved(hosted)
    const plan = changes(current, hosted ? incoming : emptyBackup(incoming.resume, incoming.resume_name), true)
    setUseResume(plan.resume && !current.resume)
    setPreview({ file: file.name, incoming, current, plan })
  }
  const apply = async ({ current, incoming }: Preview) => {
    const payload = hosted ? { profile: incoming, before: await fingerprint(current), useResume }
      : { resume: incoming.resume, resume_name: incoming.resume_name, previous: current.resume }
    await checked(await fetch(hosted ? endpoint : '/api/practice/profile/resume', {
      method: hosted ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }))
    setPreview(null)
    await refresh()
    setNote('Profile imported.')
  }
  const plan = preview?.plan
  const additions = plan ? plan.stories.length + plan.projects.length + plan.versions.length : 0
  return <section className="panel profile-transfer" aria-label="Profile backup">
    <strong>Profile backup</strong>
    <p className="muted">{hosted ? 'Includes your saved master resume, resume versions, stories with STAR feedback, and projects with READMEs.' : 'The PC app imports and exports the saved master resume only.'} Keep the JSON file private.</p>
    <div className="transfer-actions">
      <button disabled={busy} onClick={() => void run(async () => download(await saved(hosted)))}>Export JSON</button>
      <label className="upload-button">Import JSON<input className="visually-hidden" type="file" accept=".json,application/json" disabled={busy}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => choose(file)) }} /></label>
    </div>
    {preview && plan && <div className="profile-preview">
      <strong>Review {preview.file}</strong>
      {hosted && <p>Adding {plan.stories.length} stories, {plan.projects.length} projects and {plan.versions.length} resume versions. Exact duplicates are skipped. Existing entries stay.</p>}
      {additions > 0 && <details><summary>See entries to add</summary><ul>
        {plan.stories.map((s,i) => <li key={'s'+i}>Story · {s.title}{!s.included && ' (excluded)'}</li>)}
        {plan.projects.map((p,i) => <li key={'p'+i}>Project · {p.name}</li>)}
        {plan.versions.map((v,i) => <li key={'v'+i}>Resume · {v.name}</li>)}
      </ul></details>}
      {plan.resume && <>
        <label><input type="checkbox" checked={useResume} disabled={busy} onChange={e => setUseResume(e.target.checked)} /> {preview.current.resume ? 'Replace' : 'Set'} my master resume {preview.incoming.resume_name && '(' + preview.incoming.resume_name + ')'}</label>
        <details><summary>Preview resume</summary><pre>{preview.incoming.resume}</pre></details>
        {useResume && preview.current.resume && <p role="status">Export a backup first to keep your current resume. {hosted && 'This also clears practice advice based on that resume.'}</p>}
      </>}
      {!plan.resume && !additions ? <p>Nothing new to import.</p> : <p className="muted">Save any unsaved edits before importing. The editors will reload.</p>}
      <div className="transfer-actions">
        <button className="primary" disabled={busy || (!useResume && !additions)} onClick={() => void run(() => apply(preview))}>Confirm import</button>
        <button disabled={busy} onClick={() => { setPreview(null); setError('') }}>Cancel</button>
      </div>
    </div>}
    {busy && <p role="status">Working…</p>}
    {note && <p role="status">{note}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>
}
