import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { Modal } from '../Modal'
import { SplatWhere } from './SplatWhere'
import { TalkingSplat } from '../splat/TalkingSplat'
import { splatChanged } from '../splat/SplatNeeds'
import { splatApi, splatUrl, type SplatClip, type SplatProject, type SplatRound, type SplatSettings } from '../splat/splatApi'

// The splat maker (user, 2026-12-13: "a tab under midsentence's interviewer... view splat, generate training clips, select
// clips to train (those used for training already should not be selectable), delete splat, delete clips"). The work is
// Splat Studio on the companion that has the "Splat training" job (Companion settings); this is its face in the page.

type Part = 'splats' | 'clips' | 'train'
const when = (s?: number) => (s ? new Date(s * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')
const db = (v?: number) => (typeof v === 'number' ? `${v.toFixed(2)} dB` : '')

/** A Splat Studio file (picture or video) shown from the companion. */
function StudioFile({ file, type, alt, className }: { file: string; type: 'image/jpeg' | 'image/png' | 'video/mp4'; alt: string; className?: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let gone = false
    setSrc('')
    if (file) splatUrl(file, type).then((u) => !gone && setSrc(u), () => undefined)
    return () => {
      gone = true
    }
  }, [file, type])
  if (!src) return <span className={`studio-wait ${className ?? ''}`} aria-label={alt} />
  return type === 'video/mp4' ? <video className={className} src={src} controls autoPlay loop playsInline aria-label={alt} /> : <img className={className} src={src} alt={alt} />
}

function Bar({ pct, ok }: { pct: number; ok?: boolean }) {
  return (
    <span className={`studio-bar ${ok ? 'ok' : ''}`} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  )
}

/** The first frame of a clip; a click on it marks the hair (x,y in the clip's own pixels). */
function HairPick({ slug, clip, value, onPick, onClose }: { slug: string; clip: string; value: string; onPick: (v: string) => void; onClose: () => void }) {
  const [frame, setFrame] = useState<{ url: string; width: number; height: number } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    splatApi<{ url: string; width: number; height: number }>(`api/project/${slug}/first_frame`, { clip }).then(setFrame, (e: Error) => setError(e.message))
  }, [slug, clip])
  const [x, y] = value.split(',').map(Number)
  const click = (e: MouseEvent<HTMLDivElement>) => {
    if (!frame) return
    const r = e.currentTarget.getBoundingClientRect()
    onPick(`${Math.round(((e.clientX - r.left) / r.width) * frame.width)},${Math.round(((e.clientY - r.top) / r.height) * frame.height)}`)
  }
  return (
    <Modal open onClose={onClose} label="Mark the hair" className="studio-modal">
      <div className="studio-dialog">
        <h3>Mark the hair</h3>
        <p className="muted small-text">A click on the hair in the first frame. The cut-out then keeps the hair with the face (without it, the last training lost all of it).</p>
        {error && <p className="error">{error}</p>}
        {frame && (
          <div className="hair-pick" onClick={click} style={{ aspectRatio: `${frame.width} / ${frame.height}` }}>
            <StudioFile file={frame.url} type="image/jpeg" alt="First frame of the clip" />
            {value && <span className="hair-dot" style={{ left: `${(x / frame.width) * 100}%`, top: `${(y / frame.height) * 100}%` }} />}
          </div>
        )}
        <div className="studio-actions">
          {value && <button onClick={() => onPick('')}>Clear the mark</button>}
          <button className="primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  )
}

function RoundCard({ r, live, onTalk, onDelete }: { r: SplatRound; live: boolean; onTalk: () => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false)
  const done = !!r.avatar && r.train.pct >= 100
  return (
    <article className={`splat-card ${live ? 'live' : ''}`}>
      <div className="splat-thumb">{r.previews ? <StudioFile file={r.previews} type="image/png" alt={`Round ${r.n}: real frames beside the splat`} /> : <span className="studio-wait" />}</div>
      <div className="splat-body">
        <h4>
          Round {r.n} <span className="muted small-text">{when(r.made)}</span>
        </h4>
        <p className="small-text">
          {r.clips} clips, from {r.init}, {r.iters.toLocaleString()} steps
          {r.opts.hair ? ', hair marked' : ''}
          {r.opts.full_frame ? ', whole-frame cut-out' : ''}
          {r.opts.mouth ? `, mouth focus ${r.opts.mouth}` : ''}
          {r.imported ? ', trained before the maker existed' : ''}
        </p>
        {done ? (
          <p className="splat-scores small-text">
            <span title="Held-out frames: how close the splat is to real frames it never saw (higher is better)">Likeness {db(r.metrics.test_psnr)}</span>
            {r.metrics.test_mouth_psnr !== undefined && <span title="The same, around the mouth only">Mouth {db(r.metrics.test_mouth_psnr)}</span>}
          </p>
        ) : (
          <div className="splat-progress small-text">
            <span>Cut-out</span>
            <Bar pct={r.capture.pct} ok={r.capture.pct >= 100} />
            <span className="muted">{r.capture.says}</span>
            <span>Training</span>
            <Bar pct={r.train.pct} ok={r.train.pct >= 100} />
            <span className="muted">{r.train.says}</span>
          </div>
        )}
        <div className="studio-actions">
          {done && (
            <button className="primary" onClick={onTalk}>
              Talk
            </button>
          )}
          <button onClick={() => (sure ? onDelete() : setSure(true))} onBlur={() => setSure(false)}>
            {sure ? (r.imported ? 'Remove it from the list?' : live ? 'Stop and delete it?' : 'Delete it? This cannot be undone') : live ? 'Stop and delete' : 'Delete'}
          </button>
        </div>
      </div>
    </article>
  )
}

function ClipTile({ c, chosen, toggle, onPlay, onDelete }: { c: SplatClip; chosen: boolean; toggle: () => void; onPlay: () => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false)
  const used = c.used_in !== null
  const ready = c.state === 'done'
  return (
    <article className={`clip-tile ${chosen || used ? 'on' : ''} ${used ? 'used' : ''}`}>
      <button className="clip-peek" onClick={onPlay} disabled={!c.video} title={c.action}>
        {c.peek ? <StudioFile file={c.peek} type="image/jpeg" alt={c.id} /> : <span className="studio-wait" />}
        {ready && <span className="clip-play" aria-hidden="true" />}
      </button>
      <label className="clip-pick" title={used ? `Round ${c.used_in} trained on it; every later round includes it` : ready ? 'Train on this clip' : 'Not made yet'}>
        <input type="checkbox" checked={used || chosen} disabled={used || !ready} onChange={toggle} />
        <span className="clip-name">{c.id.replace(/^\d+_/, '').replace(/_/g, ' ')}</span>
      </label>
      <span className="clip-state small-text muted">{used ? `in round ${c.used_in}` : ready ? c.detail || 'ready' : c.state === 'making' ? `${Math.round(c.pct)}%` : c.state}</span>
      {c.state === 'making' && <Bar pct={c.pct} />}
      <button className="clip-delete" onClick={() => (sure ? onDelete() : setSure(true))} onBlur={() => setSure(false)} title="Delete this clip">
        {sure ? 'Delete?' : 'x'}
      </button>
    </article>
  )
}

export function SplatMaker() {
  const [projects, setProjects] = useState<{ slug: string; name: string; says: string }[] | null>(null)
  const [slug, setSlug] = useState(() => localStorage.getItem('ms.splat.project') ?? '')
  const [p, setP] = useState<SplatProject | null>(null)
  const [settings, setSettings] = useState<SplatSettings | null>(null)
  const [part, setPart] = useState<Part>('splats')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [talk, setTalk] = useState<{ round: SplatRound; limits: Record<string, number> | null } | null>(null)
  const [play, setPlay] = useState<SplatClip | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [plan, setPlan] = useState({ init: 'base', hair: '', full_frame: true, mouth: 1, iters: 20000 })
  // Accept the cut-outs without checking (user, 2026-12-14): the companion approves them once made (splatmaker.py).
  const [autoAccept, setAutoAccept] = useState(() => localStorage.getItem('ms.splat.autoaccept') === 'on')
  const [hairFor, setHairFor] = useState<'plan' | 'recut' | null>(null)
  const [shot, setShot] = useState({ action: '', motion: 'turn' })
  const [onRented, setOnRented] = useState(false) // training on a rented GPU: new clips are still made on the PC
  const busy = useRef(false)

  const load = useCallback(async () => {
    const all = await splatApi<{ projects: { slug: string; name: string; says: string }[] }>('api/projects')
    setProjects(all.projects)
    const cur = all.projects.find((x) => x.slug === slug)?.slug ?? all.projects[0]?.slug ?? ''
    if (cur !== slug) setSlug(cur)
    if (cur) setP(await splatApi<SplatProject>(`api/project/${cur}`))
    setSettings(await splatApi<SplatSettings>('api/settings'))
    setError('')
  }, [slug])

  useEffect(() => {
    let stop = false
    const tick = () => void load().catch((e: Error) => !stop && setError(e.message))
    tick()
    const t = setInterval(() => document.visibilityState === 'visible' && tick(), 4000)
    return () => {
      stop = true
      clearInterval(t)
    }
  }, [load])
  useEffect(() => {
    if (slug) localStorage.setItem('ms.splat.project', slug)
  }, [slug])

  const act = async (what: string, body: unknown, done?: string) => {
    if (busy.current || !p) return
    busy.current = true
    setNote('')
    try {
      await splatApi(`api/project/${p.slug}/${what}`, body)
      splatChanged() // the header's "Splat: check the cut-outs" pill asks again now
      if (done) setNote(done)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
    }
  }
  const freeCard = async (on: boolean) => {
    try {
      setSettings({ ...(settings as SplatSettings), ...(await splatApi<SplatSettings>('api/settings', { free_card: on })) })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const openTalk = async (r: SplatRound) => {
    const limits = await splatApi<Record<string, number>>(`api/project/${p!.slug}/limits/${r.n}`).catch(() => null)
    setTalk({ round: r, limits })
  }

  const where = <SplatWhere project={slug} onMoved={() => (setProjects(null), setP(null), void load().catch((e: Error) => setError(e.message)))} onWhere={setOnRented} />
  if (!projects)
    return (
      <section className="pane-body splat-maker">
        {where}
        {error ? <p className="error">{error}</p> : <p className="muted">Asking the splat trainer...</p>}
      </section>
    )

  const last = p?.rounds.at(-1)
  const working = !!last && !(last.avatar && last.train.pct >= 100)
  const trained = (p?.rounds ?? []).filter((r) => r.avatar && r.train.pct >= 100)
  const newClips = (p?.clips ?? []).filter((c) => c.used_in === null && c.state === 'done')
  const firstClip = (p?.clips ?? []).find((c) => c.state === 'done')?.id ?? ''
  const used = p?.used ?? []
  const picked = newClips.filter((c) => chosen.has(c.id)).length

  return (
    <section className="pane-body splat-maker">
      {where}
      {projects.length === 0 && onRented && <p className="small-text muted">No project is on the rented GPU yet: send one from the PC above.</p>}
      <header className="studio-head">
        {projects.length > 1 && (
          <select value={slug} onChange={(e) => setSlug(e.target.value)} aria-label="Splat project">
            {projects.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        <span className="studio-where small-text" title="Change it in Companion settings: Splat training">
          Trains on {settings?.gpu || 'the companion'}
          {settings?.busy ? `, busy: ${settings.busy[1]}` : ', idle'}
        </span>
        <label className="studio-free small-text" title="Before cutting out or training, ComfyUI is asked to unload its models (it keeps running) and the companion unloads the moving face and hearing. Off: the step waits until the card has room.">
          <input type="checkbox" checked={!!settings?.free_card} onChange={(e) => void freeCard(e.target.checked)} /> Free the card for training
        </label>
      </header>
      {p?.waiting && <p className="notice small-text">{p.waiting}</p>}
      {p?.error && <p className="error small-text">{p.error}</p>}

      {p?.step === 'check' && last && (
        <div className="studio-check">
          <h4>Round {last.n}: check the cut-outs</h4>
          <p className="small-text muted">Each frame is the head as the training will see it, on magenta. Hair, ears and the jaw from the side should all be there.</p>
          {last.cutouts && <StudioFile file={last.cutouts} type="image/jpeg" alt="Cut-out frames" className="studio-sheet" />}
          <div className="studio-actions">
            <button className="primary" onClick={() => void act('approve', {}, 'Training starts.')}>
              Looks right: train it
            </button>
            <button onClick={() => setHairFor('recut')}>{last.opts.hair ? 'Move the hair mark and cut again' : 'Mark the hair and cut again'}</button>
          </div>
        </div>
      )}

      <nav className="studio-parts" aria-label="Parts of the splat maker">
        {(
          [
            ['splats', `Splats (${trained.length})`],
            ['clips', `Clips (${p?.clips.length ?? 0})`],
            ['train', 'New training'],
          ] as [Part, string][]
        ).map(([k, label]) => (
          <button key={k} className={part === k ? 'on' : ''} aria-pressed={part === k} onClick={() => setPart(k)}>
            {label}
          </button>
        ))}
      </nav>

      {part === 'splats' && (
        <div className="splat-cards">
          {(p?.rounds ?? []).length === 0 && <p className="muted">No splat is trained yet.</p>}
          {[...(p?.rounds ?? [])].reverse().map((r) => (
            <RoundCard key={r.n} r={r} live={r === last && working} onTalk={() => void openTalk(r)} onDelete={() => void act('delete_round', { n: r.n }, `Round ${r.n} deleted.`)} />
          ))}
        </div>
      )}

      {part === 'clips' && p && (
        <div className="studio-clips">
          <div className="clip-grid">
            {p.clips.map((c) => (
              <ClipTile
                key={c.id}
                c={c}
                chosen={chosen.has(c.id)}
                toggle={() =>
                  setChosen((s) => {
                    const n = new Set(s)
                    if (n.has(c.id)) n.delete(c.id)
                    else n.add(c.id)
                    return n
                  })
                }
                onPlay={() => setPlay(c)}
                onDelete={() => void act('delete_clip', { id: c.id }, `${c.id} deleted.`)}
              />
            ))}
          </div>
          {onRented ? (
            // Clip generation stays on the PC (user, 2026-12-13): it needs ComfyUI with its video models, which a rented GPU does not have.
            <p className="small-text muted">New clips are made on the PC (they need ComfyUI and its video models). Add a shot with Training on: This PC, then send the project here again.</p>
          ) : (
          <form
            className="studio-shot"
            onSubmit={(e) => {
              e.preventDefault()
              void act('shot', shot, 'Shot added: the clip is made next (about ten minutes).').then(() => setShot({ ...shot, action: '' }))
            }}
          >
            <input value={shot.action} onChange={(e) => setShot({ ...shot, action: e.target.value })} placeholder="A new shot, e.g. laughs, then speaks with the mouth wide open" aria-label="What happens in the new shot" maxLength={400} />
            <select value={shot.motion} onChange={(e) => setShot({ ...shot, motion: e.target.value })} aria-label="Head movement">
              <option value="turn">Turns the head</option>
              <option value="front">Faces the camera</option>
              <option value="left">Turns left</option>
              <option value="right">Turns right</option>
              <option value="nod">Nods</option>
              <option value="still">Holds still</option>
            </select>
            <button disabled={!shot.action.trim()}>Add the shot</button>
          </form>
          )}
        </div>
      )}

      {part === 'train' && p && (
        <div className="studio-train">
          <p className="small-text">
            {used.length} clips from earlier rounds are always included
            {newClips.length ? `, plus ${picked} of ${newClips.length} new ones chosen in Clips` : '; no new clips to add'}.
          </p>
          <label>
            Start from{' '}
            <select value={plan.init} onChange={(e) => setPlan({ ...plan, init: e.target.value })}>
              <option value="base">The base splat (a fresh start)</option>
              {trained.map((r) => (
                <option key={r.n} value={String(r.n)}>
                  Round {r.n} (builds on it)
                </option>
              ))}
            </select>
          </label>
          <label title="The cut-out keeps everything joined to the face and this mark">
            Hair{' '}
            <button type="button" onClick={() => setHairFor('plan')} disabled={!firstClip}>
              {plan.hair ? `Marked at ${plan.hair}` : 'Mark the hair'}
            </button>
          </label>
          <label title="The cut-out looks at the whole frame instead of a box around the head, so long hair is not cut off">
            <input type="checkbox" checked={plan.full_frame} onChange={(e) => setPlan({ ...plan, full_frame: e.target.checked })} /> Whole-frame cut-out
          </label>
          <label title="Extra weight on the mouth in training (0 = off). For mouths that stay too closed or smear">
            Mouth focus <input type="range" min={0} max={3} step={0.5} value={plan.mouth} onChange={(e) => setPlan({ ...plan, mouth: Number(e.target.value) })} /> {plan.mouth}
          </label>
          <label title="The cut-outs are accepted as soon as they are made, so training starts without waiting for a check of the magenta sheet">
            <input type="checkbox" checked={autoAccept} onChange={(e) => (setAutoAccept(e.target.checked), localStorage.setItem('ms.splat.autoaccept', e.target.checked ? 'on' : 'off'))} /> Accept the cut-outs without checking
          </label>
          <label>
            Steps{' '}
            <select value={plan.iters} onChange={(e) => setPlan({ ...plan, iters: Number(e.target.value) })}>
              <option value={8000}>8,000 (a top-up)</option>
              <option value={20000}>20,000</option>
              <option value={30000}>30,000</option>
            </select>
          </label>
          <button
            className="primary"
            disabled={working || (!used.length && !picked)}
            onClick={() => void act('train', { ...plan, clips: [...chosen], auto_accept: autoAccept }, 'Round added: the cut-out runs first, then it waits for a check.').then(() => setPart('splats'))}
          >
            {working ? 'A round is in progress' : 'Train a new round'}
          </button>
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      {note && <p className="notice" role="status">{note}</p>}

      {hairFor && p && (
        <HairPick
          slug={p.slug}
          clip={hairFor === 'recut' && last ? (last.clip_ids[0] ?? firstClip) : firstClip}
          value={hairFor === 'recut' ? (last?.opts.hair ?? '') : plan.hair}
          onPick={(v) => (hairFor === 'plan' ? setPlan({ ...plan, hair: v }) : void act('recapture', { hair: v, full_frame: last?.opts.full_frame ?? true }, 'Cutting out again.'))}
          onClose={() => setHairFor(null)}
        />
      )}
      <Modal open={!!play} onClose={() => setPlay(null)} label="Clip" className="studio-modal">
        {play && (
          <div className="studio-dialog">
            <h3>{play.id}</h3>
            <StudioFile file={play.video} type="video/mp4" alt={play.id} className="studio-video" />
            <p className="small-text muted">{play.action}</p>
            <div className="studio-actions">
              <button className="primary" onClick={() => setPlay(null)}>Close</button>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!talk} onClose={() => setTalk(null)} label="Talking splat" className="studio-modal">
        {talk && (
          <div className="studio-dialog talking">
            <h3>Round {talk.round.n}</h3>
            <TalkingSplat avatar={talk.round.avatar} limits={talk.limits} />
            <div className="studio-actions">
              <button onClick={() => setTalk(null)}>Close</button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  )
}
