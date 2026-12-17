import { useEffect, useState } from 'react'
import { jobsApi, type Application } from './jobsApi'

/** "Practising for": which job's description and research Bespoke Questions, Progress and the interview follow
 *  (user, 2026-12-15). Switching swaps them on the server; the screen below reloads. */
export function PracticeFor({ onChanged, onJobs }: { onChanged: () => void; onJobs: () => void }) {
  const [apps, setApps] = useState<Application[] | null>(null)
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    jobsApi.applications().then((r) => (setApps(r.applications), setActive(r.active))).catch(() => setApps(null))
  }, [])
  if (!apps) return null
  const pick = async (id: number) => {
    setBusy(true); setError(null)
    try {
      const r = await jobsApi.practise(id)
      setActive(r.active)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="practice-for">
      <label>
        <span>Practising for</span>
        <select value={active} onChange={(e) => void pick(Number(e.target.value))} disabled={busy}>
          <option value={0}>My earlier job description</option>
          {apps.map((a) => <option key={a.id} value={a.id}>{a.company}: {a.title}</option>)}
        </select>
      </label>
      <button type="button" className="link-button" onClick={onJobs}>{apps.length ? 'Shortlisted' : 'Add a job'}</button>
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  )
}
