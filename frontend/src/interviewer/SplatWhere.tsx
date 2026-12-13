import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../Icons'
import { resetSplatTarget } from '../splat/splatApi'

// Where splat training runs (user, 2026-12-13: "nicely done in UI"): a line naming the machine ("Training on: Rented RTX
// 5090 (South Korea)" or "This PC"), a choice among the companions that can train, and, with a rented GPU set to Studio,
// the project carried there from the PC and its trained rounds brought back (hosted/src/splatxfer.ts), with progress.

type Companion = { id: string; kind: 'pc' | 'paired' | 'rented'; name: string; online: boolean; splat?: unknown; purpose?: { purpose?: string; splat?: { state?: string; detail?: string } | null } | null }
type Transfer = { id: string; project: string; way: 'send' | 'fetch'; state: string; done: number; total: number; bytes: number; note: string; at: number; result?: { added?: number[] } }
type Clips = { on: boolean; available: boolean; state: string; detail?: string; pc?: boolean }
type TransferState = { machine: { id: number; gpu: string | null; location: string | null } | null; pc: boolean; pc_projects: { projects?: { slug: string; name: string }[] } | null; transfers: Transfer[] }

const STATES: Record<string, string> = {
  asked: 'starting', packing: 'packing', uploading: 'uploading', sent: 'uploaded', downloading: 'downloading', placing: 'placing', received: 'done', failed: 'failed',
}
const mb = (n: number) => `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} MB`

/** `onMoved`: the splat job moved (the maker reloads from the new machine). `onWhere`: whether training is on a rented GPU. */
export function SplatWhere({ project, onMoved, onWhere }: { project: string; onMoved: () => void; onWhere: (rented: boolean) => void }) {
  const [team, setTeam] = useState<{ companions: Companion[]; jobs: { splat?: string | null } } | null>(null)
  const [xfer, setXfer] = useState<TransferState | null>(null)
  const [send, setSend] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  // Destroy the rented GPU when training is done (user, 2026-12-13), after the trained rounds have reached the PC: kept by
  // the site (hosted/src/splatxfer.ts, `finish`), so it happens with the page closed too.
  const [finish, setFinish] = useState<{ project: string; seen_busy?: boolean; xfer?: string; note?: string } | null>(null)
  // Clips made on the rented GPU (user, 2026-12-14: "download h3 on demand like with a checkbox"): off, MiniMax H3 is not
  // fetched; on, the machine sets up ComfyUI and H3 once (clipsetup.py there) and Splat Studio makes the clips there.
  const [clips, setClips] = useState<Clips | null>(null)

  const ask = useCallback(async () => {
    const t = await fetch('/api/companion/jobs').then((r) => (r.ok ? r.json() : null), () => null)
    if (t) setTeam(t)
    const onRented = (t?.companions as Companion[] | undefined)?.find((c) => c.id === t?.jobs?.splat)?.kind === 'rented'
    setClips(onRented ? await fetch('/api/companion/splat/clips').then((r) => (r.ok ? r.json() : null), () => null) : null)
    const x = (await fetch('/api/splat/transfer?pc=1').then((r) => (r.ok ? r.json() : null), () => null)) as TransferState | null
    if (x) setXfer(x)
    if (x?.machine) {
      const f = await fetch(`/api/splat/finish?rental=${x.machine.id}`).then((r) => (r.ok ? r.json() : null), () => null)
      if (f) setFinish(f.finish ?? null)
    }
  }, [])
  useEffect(() => {
    void ask()
    const t = setInterval(() => document.visibilityState === 'visible' && void ask(), 5000)
    return () => clearInterval(t)
  }, [ask])

  const doing = team?.companions.find((c) => c.id === team.jobs.splat) ?? null
  const rented = doing?.kind === 'rented'
  useEffect(() => onWhere(rented), [rented, onWhere])

  // The companions that can train: the PC (Splat Studio there), a paired one with it, a rented GPU set to Studio.
  const able = (team?.companions ?? []).filter((c) => c.online && !!c.splat && (c.kind !== 'rented' || c.purpose?.purpose === 'studio'))
  // The site names each companion (a rented one by its card, place and instance, e.g. "RTX 5090, South Korea (#4753)").
  const label = (c: Companion) => c.name || (c.kind === 'pc' ? 'This PC' : 'Companion')
  const move = async (id: string) => {
    setError('')
    const r = await fetch('/api/companion/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job: 'splat', id }) })
    if (!r.ok) return setError(((await r.json().catch(() => ({}))) as { detail?: string }).detail ?? 'The site refused.')
    resetSplatTarget()
    await ask()
    onMoved()
  }
  const carry = async (way: 'send' | 'fetch', which: string) => {
    if (!which) return
    setWorking(true)
    setError('')
    try {
      const r = await fetch('/api/splat/transfer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ way, project: which, rental: xfer?.machine?.id }) })
      if (!r.ok) setError(((await r.json().catch(() => ({}))) as { detail?: string }).detail ?? 'The site refused.')
      await ask()
    } finally {
      setWorking(false)
    }
  }

  const gpuText = xfer?.machine ? `the rented ${xfer.machine.gpu ?? 'GPU'}` : 'the rented GPU'
  const pcProjects = xfer?.pc_projects?.projects ?? []
  const which = send || (pcProjects.some((x) => x.slug === project) ? project : pcProjects[0]?.slug) || project
  const studioState = doing?.kind === 'rented' ? doing.purpose?.splat : null
  // One card (user, 2026-12-13: "fix the layout under Generate (Splat) it is hideous"): the machine that trains, as a badge
  // with a Change drop-down only when there is a choice; the project and its two carries as one row; the auto-destroy as a
  // switch with its state; the carries below as small rows.
  const where = doing ? label(doing) : 'nothing set'
  const status = studioState && studioState.state !== 'ready' ? (studioState.state === 'unpacking' ? studioState.detail || 'being unpacked' : studioState.state) : doing?.online === false ? 'not answering' : 'ready'
  const finishText = finish ? (finish.note ? finish.note : finish.xfer ? 'bringing the results to the PC' : finish.seen_busy ? 'waiting for training to finish' : 'waiting for training to start') : ''
  return (
    <div className="splat-where-box">
      <div className="sw-head">
        <span className={`sw-badge ${rented ? 'rented' : ''}`} aria-hidden="true">
          <Icon name={rented ? 'cloud' : 'pc'} />
        </span>
        <span className="sw-title">
          <span className="sw-label">Training on</span>
          <strong>{where}</strong>
        </span>
        {doing && <span className={`sw-chip ${status === 'ready' ? 'ok' : status === 'not answering' ? 'bad' : ''}`}>{status}</span>}
        {able.length > 1 && (
          <select className="sw-select" value={doing?.id ?? ''} onChange={(e) => void move(e.target.value)} aria-label="Where splat training runs" title="Where splat training runs">
            {able.map((c) => (
              <option key={c.id} value={c.id}>
                {label(c)}
              </option>
            ))}
          </select>
        )}
      </div>
      {!xfer?.machine && <p className="sw-note">A rented GPU trains here once it is switched to Studio (its details in the header), or rented for splat training from the (+).</p>}
      {xfer?.machine && (
        <>
          <div className="sw-carry">
            <select className="sw-select" value={which} onChange={(e) => setSend(e.target.value)} aria-label="Project on the PC to send" title="Project">
              {(pcProjects.length ? pcProjects : project ? [{ slug: project, name: project }] : []).map((x) => (
                <option key={x.slug} value={x.slug}>
                  {x.name}
                </option>
              ))}
            </select>
            <button type="button" className="primary" disabled={working || !xfer.pc || !which} onClick={() => void carry('send', which)}
              title={`Packs the project on the PC (clips, the starting splat, earlier rounds, the hair mark) and places it on ${gpuText}, where training carries on`}>
              <Icon name="upload" />
              Send to the GPU
            </button>
            <button type="button" disabled={working || !xfer.pc || !project || !rented} onClick={() => void carry('fetch', project)}
              title={`Copies the rounds trained on ${gpuText} into the PC's copy of this project (its splat, scores and previews)`}>
              <Icon name="pc" />
              Bring results to the PC
            </button>
          </div>
          <label className="sw-finish" title="When training stops on the rented GPU, the site brings the trained rounds to the PC, then destroys the machine. If they cannot be brought back, the machine is left running and this says why.">
            <input
              type="checkbox"
              checked={!!finish}
              onChange={(e) => {
                const on = e.target.checked
                void fetch('/api/splat/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rental: xfer.machine?.id, project: project || which, on }) }) // a GPU sent nothing yet has no project open: the one chosen to send
                  .then((r) => r.json())
                  .then((d: { finish?: typeof finish; detail?: string }) => (d.detail ? setError(d.detail) : (setError(''), setFinish(d.finish ?? null))))
              }}
            />
            <span className="sw-finish-text">
              <span>Destroy the GPU when training is done</span>
              <span className={`sw-sub ${finish?.note ? 'error' : ''}`}>{finish ? finishText : 'The results are brought to the PC first.'}</span>
            </span>
          </label>
          {rented && clips && !clips.pc && (clips.available || clips.on) && (
            <label className="sw-finish" title="Sets up ComfyUI and the MiniMax H3 video model on the rented GPU, once (about 50 GB, from the site's store), so the project's clips are made there. Portraits are still drawn on the PC. Switched off, ComfyUI stops and the files stay.">
              <input
                type="checkbox"
                checked={clips.on}
                onChange={(e) => {
                  const on = e.target.checked
                  setClips({ ...clips, on, state: on ? 'setting up' : 'off', detail: '' })
                  void fetch('/api/companion/splat/clips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) })
                    .then((r) => r.json())
                    .then((d: Clips & { detail?: string }) => (typeof d.on === 'boolean' ? (setError(''), setClips(d)) : (setError(d.detail ?? 'The GPU refused.'), void ask())))
                    .catch(() => setError('The GPU did not answer.'))
                }}
              />
              <span className="sw-finish-text">
                <span>Make clips on this GPU</span>
                <span className={`sw-sub ${clips.state === 'failed' ? 'error' : ''}`}>
                  {!clips.on
                    ? 'Downloads the H3 video model once, about 50 GB.'
                    : clips.state === 'ready'
                      ? 'Ready: clips are made here.'
                      : clips.state === 'failed'
                        ? `Failed: ${clips.detail ?? ''}`
                        : clips.detail || 'Setting up ComfyUI and H3.'}
                </span>
              </span>
            </label>
          )}
          {!xfer.pc && <p className="sw-note">The PC companion is not running: projects live on the PC.</p>}
          {xfer.transfers.length > 0 && (
            <ul className="sw-list" aria-label="Projects carried">
              {xfer.transfers.slice(0, 3).map((x) => (
                <li key={x.id} className={x.state === 'failed' ? 'failed' : x.state === 'received' ? 'done' : 'going'}>
                  <Icon name={x.way === 'send' ? 'upload' : 'pc'} />
                  <span className="sw-what">
                    {x.project} {x.way === 'send' ? 'sent to the GPU' : 'brought to the PC'}
                    {x.state === 'failed' && x.note ? `: ${x.note}` : ''}
                    {x.state === 'received' && x.way === 'fetch' ? (x.result?.added?.length ? `, round ${x.result.added.join(', ')} added` : ', nothing new') : ''}
                  </span>
                  <span className="sw-state">
                    {STATES[x.state] ?? x.state}
                    {x.total ? ` ${mb(x.done)} of ${mb(x.total)}` : x.bytes ? `, ${mb(x.bytes)}` : ''}
                  </span>
                  {(x.state === 'uploading' || x.state === 'downloading') && x.total > 0 && (
                    <span className="pop-meter">
                      <span style={{ width: `${Math.min(100, (x.done / x.total) * 100)}%` }} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <p className="error small-text">{error}</p>}
    </div>
  )
}
