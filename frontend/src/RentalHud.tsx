import { useEffect, useState } from 'react'
import { api, clock, usd, type Orphan, type RentalStatus } from './api'

const PHASE_LABEL: Record<string, string> = {
  creating: 'Creating instance',
  waiting: 'Starting up',
  speedtest: 'Speed test',
  ready: 'Ready',
  destroying: 'Shutting down',
}

export function RentalHud({ status, onStatus }: { status: RentalStatus | null; onStatus: (s: RentalStatus) => void }) {
  const r = status?.rental
  if (!status || !r) return null
  const idle = r.idle_remaining_s
  const act = (p: Promise<RentalStatus>) => void p.then(onStatus).catch(() => {})
  return (
    <>
      <aside className="hud" aria-label="Rental status">
        <div>
          <span className="k">Instance</span>
          <span className="v">{PHASE_LABEL[status.phase] ?? status.phase}</span>
        </div>
        <div>
          <span className="k">Elapsed</span>
          <span className="v">{clock(r.elapsed_s)}</span>
        </div>
        <div>
          <span className="k">Cost so far</span>
          <span className="v" title={`compute ${usd(r.cost.compute, 4)} · download ${usd(r.cost.download, 4)} · storage ${usd(r.cost.storage, 4)}`}>
            {usd(r.cost.total, 3)}
          </span>
        </div>
        <div>
          <span className="k">Rate</span>
          <span className="v">{usd(r.projected_hour_usd, 2)}/h</span>
        </div>
        <div>
          <span className="k">Budget left</span>
          <span className={`v ${r.budget_remaining_usd < r.budget_cap_usd * 0.2 ? 'warn' : ''}`}>{usd(r.budget_remaining_usd)}</span>
        </div>
        <div>
          <span className="k">GPU</span>
          <span className="v">{r.gpu ? `${Math.round(r.gpu.util_pct)}% · ${(r.gpu.vram_used_mb / 1024).toFixed(1)}/${Math.round(r.gpu.vram_total_mb / 1024)} GB` : '—'}</span>
        </div>
        <div>
          <span className="k">Download</span>
          <span className="v">
            {r.speed?.median_mbps != null ? `${Math.round(r.speed.median_mbps)} Mb/s` : r.speed?.live_mbps != null ? `${Math.round(r.speed.live_mbps)} Mb/s (${(r.speed.t ?? 0) + 1}/${r.speed.of}s)` : '—'}
          </span>
        </div>
        <div>
          <span className="k">Audio latency</span>
          <span className="v">—</span>
        </div>
        <button onClick={() => act(api.shutdown('destroy'))} title="Destroy the instance now; billing stops">
          Shut down
        </button>
      </aside>
      {idle != null && idle <= 120 && r.idle_action !== 'keep' && (
        <div className="idle-banner" role="alert">
          <span>
            No activity. The instance will be {r.idle_action === 'stop' ? 'stopped' : 'destroyed'} in <b>{clock(idle)}</b>.
            {r.idle_action === 'stop' && ' Storage keeps billing while stopped, and a stopped instance may not restart if its GPU is rented to someone else.'}
          </span>
          <button className="primary" onClick={() => act(api.keepalive())}>
            Keep alive
          </button>
          <button onClick={() => act(api.shutdown(r.idle_action === 'stop' ? 'stop' : 'destroy'))}>Shut down now</button>
        </div>
      )}
    </>
  )
}

/** On startup: instances this app created earlier that are still running on Vast. */
export function OrphanCheck({ activeId }: { activeId: number | null }) {
  const [orphans, setOrphans] = useState<Orphan[]>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api.orphans().then(setOrphans).catch(() => {})
  }, [])
  const list = orphans.filter((o) => o.id !== activeId)
  if (list.length === 0) return null
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="orphan-title">
      <div className="panel">
        <h2 id="orphan-title">Instances left running</h2>
        <p>These Vast instances were created by Midsentence and are not part of an active session. They may still be billing.</p>
        {error && <p className="error">{error}</p>}
        <div className="table-wrap">
        <table className="compact">
          <tbody>
            {list.map((o) => (
              <tr key={o.id}>
                <td>{o.label}</td>
                <td>{o.gpu_name}</td>
                <td>{o.actual_status}</td>
                <td>{usd(o.dph_total, 3)}/h</td>
                <td>
                  <button
                    className="primary"
                    onClick={() =>
                      api
                        .destroyOrphan(o.id)
                        .then(() => setOrphans((cur) => cur.filter((x) => x.id !== o.id)))
                        .catch((e: Error) => setError(e.message))
                    }
                  >
                    Destroy
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <div className="actions">
          <button onClick={() => setOrphans([])}>Leave them running</button>
        </div>
      </div>
    </div>
  )
}
