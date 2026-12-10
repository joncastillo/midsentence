import { useEffect, useState } from 'react'
import { api, type AppConfig, type RentalStatus } from '../api'
import { practiceApi, type ModelsInfo } from '../practice/practiceApi'
import { VastScreen } from '../vast/VastScreen'

const ROWS: [keyof ModelsInfo, string, string][] = [
  ['coach', 'Coach', 'Scores your answers and writes the advice'],
  ['transcription', 'Listening', 'Turns your spoken answer into text'],
  ['speech', "Interviewer's voice", 'One voice everywhere: in practice and in live conversation'],
  ['interviewer', "Interviewer's face", 'Draws the interviewer on screen'],
  ['voice', 'Live conversation', 'Listens and talks back in mock interviews, in the same voice'],
]

/** Which model does each job, and where it runs. The live-conversation model can run here or on a rented GPU. */
export function ModelsScreen({
  config,
  onConfig,
  status,
  onStatus,
}: {
  config: AppConfig | null
  onConfig: (c: AppConfig) => void
  status: RentalStatus | null
  onStatus: (s: RentalStatus) => void
}) {
  const [info, setInfo] = useState<ModelsInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const sophon = (config?.sophon ?? {}) as { source?: 'local' | 'vast'; local_model?: string; build?: string; model_repos?: Record<string, string> }
  const source = sophon.source ?? 'local'

  useEffect(() => {
    practiceApi.models().then(setInfo).catch((e: Error) => setError(e.message))
  }, [source])

  const choose = (value: 'local' | 'vast') =>
    api
      .patchConfig({ sophon: { source: value } } as unknown as AppConfig)
      .then(onConfig)
      .catch((e: Error) => setError(e.message))

  return (
    <div className="models">
      <p className="lede">Behind the scenes: what powers your coach and your interviewer. Practice works without changing anything here.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="panel">
        <table className="model-table">
          <thead>
            <tr>
              <th>Job</th>
              <th>Model</th>
              <th>Runs on</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([id, title, what]) => (
              <tr key={id}>
                <td>
                  <strong>{title}</strong>
                  <br />
                  <span className="muted">{what}</span>
                </td>
                <td data-label="Model">{info ? (info[id]?.model ?? 'Not available') : '…'}</td>
                <td data-label="Runs on">{info?.[id]?.where ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h3>Live conversation model</h3>
        <p className="muted">Practice with scoring works without it. It is only needed for free-flowing mock interviews.</p>
        <div className="choice" role="radiogroup" aria-label="Where the live conversation model runs">
          <label className={source === 'local' ? 'on' : ''}>
            <input type="radio" name="source" checked={source === 'local'} onChange={() => void choose('local')} />
            <span>
              <strong>This computer</strong>
              <br />
              <span className="muted">{sophon.local_model}. Free. Smaller model; cannot run at the same time as the interviewer's face.</span>
            </span>
          </label>
          <label className={source === 'vast' ? 'on' : ''}>
            <input type="radio" name="source" checked={source === 'vast'} onChange={() => void choose('vast')} />
            <span>
              <strong>A rented cloud computer</strong>
              <br />
              <span className="muted">{sophon.model_repos?.[sophon.build ?? '']}. Full model. Billed by the hour while it runs.</span>
            </span>
          </label>
        </div>
      </section>

      {source === 'vast' && (
        <>
          <h3>Cloud rental (Vast)</h3>
          <VastScreen status={status} onStatus={onStatus} />
        </>
      )}
    </div>
  )
}
