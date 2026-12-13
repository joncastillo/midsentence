import { useEffect, useRef, useState } from 'react'
import { AWAY, HERE } from '../interview/companion'
import { Panes } from '../Panes'
import { facePictureChanged, HerPicture } from './face'
import { SplatMaker } from './SplatMaker'
import { takeSplatWanted } from '../splat/SplatNeeds'
import { Modal } from '../Modal'
import { TalkingSplat } from '../splat/TalkingSplat'
import { splatApi, splatUrl, type SplatProject } from '../splat/splatApi'
import { setSplatChoice, useSplatChoice } from '../splat/interviewerSplat'

/** A trained splat head, shown among the faces with a Splat pill (user, 2026-12-13). */
type SplatFace = { key: string; project: string; n: number; avatar: string; previews: string; psnr?: number; made?: number }

/** Every trained splat round the companion's Splat Studio knows; none when no companion trains splats. */
async function loadSplats(): Promise<SplatFace[]> {
  const all = await splatApi<{ projects: { slug: string }[] }>('api/projects')
  const out: SplatFace[] = []
  for (const { slug } of all.projects) {
    const p = await splatApi<SplatProject>(`api/project/${slug}`)
    for (const r of p.rounds)
      if (r.avatar && r.train.pct >= 100) out.push({ key: `${slug}/${r.n}`, project: slug, n: r.n, avatar: r.avatar, previews: r.previews, psnr: r.metrics.test_psnr, made: r.made })
  }
  return out.reverse()
}

/** The splat's own render from the round's comparison sheet (right column, first row), as the tile's picture. */
function SplatThumb({ previews }: { previews: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (previews) splatUrl(previews, 'image/png').then(setSrc, () => undefined)
  }, [previews])
  return src ? <span className="splat-face-pic" style={{ backgroundImage: `url(${src})` }} role="img" aria-label="The splat head" /> : <span className="face-wait" />
}

/** Which engine moves this face: a drawn portrait animated by FlashHead, or a trained Gaussian splat head. */
const KindPill = ({ kind }: { kind: 'flash' | 'splat' }) => (
  <span className={`kind-pill ${kind}`} title={kind === 'flash' ? 'A drawn portrait, moved by FlashHead on a graphics card' : 'A trained 3D splat head, drawn in the browser'}>
    {kind === 'flash' ? 'Flash' : 'Splat'}
  </span>
)

type Picture = { id?: string; png: string; custom: boolean }
type DrawProgress = { stage: string; frac: number; step: number; steps: number; ahead: number; raw: boolean }
/** One line under the bar: what ComfyUI is doing with face n right now. */
function drawNote(p: DrawProgress | null, n: number): string {
  const which = `Face ${n}`
  if (!p || p.stage === 'done' || p.stage === 'idle') return `${which}: sending the description to ComfyUI`
  if (p.stage === 'starting') return 'Starting ComfyUI on the PC (up to a minute the first time)'
  if (p.stage === 'queued') return p.ahead > 0 ? `${which}: waiting behind ${p.ahead} other picture${p.ahead > 1 ? 's' : ''} in ComfyUI` : `${which}: about to start`
  if (p.stage === 'loading') return `${which}: loading ${p.raw ? 'Krea 2 Raw' : 'Krea 2 Turbo'} onto the graphics card`
  if (p.stage === 'drawing') return `${which}: drawing, step ${p.step} of ${p.steps}${p.raw ? ' (Krea 2 Raw)' : ''}`
  if (p.stage === 'finishing') return `${which}: turning it into a picture`
  return which
}

type Made = { id: string; description: string; made: number; current: boolean; voice?: string | null; src?: string; built_in?: boolean; name?: string }
const DEFAULT = 'default' // the built-in portrait, always offered first

async function companion<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  const send = (base: string) => fetch(base + path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  try {
    r = await send(HERE)
  } catch {
    // Not on the PC (a phone): her voice can still be chosen through the site, which relays to the companion.
    const away = path.startsWith('/voice') ? await send(AWAY).catch(() => null) : null
    if (away) {
      const d = (await away.json().catch(() => ({}))) as T & { detail?: unknown }
      if (!away.ok) throw new Error(away.status === 404 ? 'The companion on the PC is an older version. Start it again (make companion).' : typeof d.detail === 'string' ? d.detail : 'The companion refused that.')
      return d
    }
    throw new Error('The companion is not running on this computer. Start it (make companion) and open this page on the same PC.')
  }
  // A companion started before this tab existed has no such address.
  if (r.status === 404 && path !== '/face/picture') throw new Error('The companion running on this PC is an older version. Close its window, start it again (make companion) and try once more.')
  const d = (await r.json().catch(() => ({}))) as T & { detail?: unknown }
  if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'The companion refused that.')
  return d
}

const dataUrl = (png: string) => `data:image/png;base64,${png}`

/** The still picture the site shows when her moving face is not loaded: the same portrait, 768 px, as a JPEG. */
async function toJpeg(png: string, address = false): Promise<Blob> {
  const img = new Image()
  img.src = address ? png : dataUrl(png)
  await img.decode()
  const c = document.createElement('canvas')
  c.width = c.height = 768
  c.getContext('2d')!.drawImage(img, 0, 0, 768, 768)
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Could not prepare the picture.'))), 'image/jpeg', 0.85))
}

type Voice = { id: string; title: string; description: string; tags: string[]; sample: string | null; uses: number }
type VoiceState = { available: boolean; chosen: { id: string; title: string } | null; built_in: string }

/** The voice of the face in use: the built-in one, or one found by name in Fish Audio's library (free model). Each face
 *  keeps its own, so `face` (the one in use) reloads it and `changed` tells the page to show the new name on the tile. */
// Fish Audio's own labels (checked against its search 2026-12-11). Every chosen one must be on the voice.
const VOICE_FILTERS: { label: string; options: string[] }[] = [
  { label: 'Gender', options: ['female', 'male'] },
  { label: 'Age', options: ['young', 'middle-aged', 'old'] },
  { label: 'Accent', options: ['british', 'american', 'australian', 'indian', 'canadian', 'irish', 'scottish', 'filipino', 'nigerian'] },
  { label: 'Style', options: ['professional', 'conversational', 'calm', 'warm', 'friendly', 'confident', 'clear', 'narration', 'authoritative'] },
]
const VOICE_LANGUAGES: [string, string][] = [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'], ['ar', 'Arabic']]

function VoicePicker({ face, changed }: { face: string | null; changed: () => void }) {
  const [state, setState] = useState<VoiceState | null>(null)
  const [name, setName] = useState('')
  const [page, setPage] = useState(1)
  const [picks, setPicks] = useState<string[]>(['', '', '', '']) // one per VOICE_FILTERS row
  const [extra, setExtra] = useState('') // any other labels, comma separated
  const [language, setLanguage] = useState('en')
  const tags = [...picks, ...extra.split(',')].map((t) => t.trim().toLowerCase()).filter(Boolean).join(',')
  const [found, setFound] = useState<{ voices: Voice[]; more: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const player = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    companion<VoiceState>('/voice').then(setState, (e: Error) => setError(e.message))
    return () => player.current?.pause()
  }, [face])
  // The list follows the name box, a moment after the last key.
  useEffect(() => {
    if (!state?.available) return
    let stale = false
    const t = setTimeout(() => {
      companion<{ voices: Voice[]; more: boolean }>(`/voice/list?q=${encodeURIComponent(name)}&page=${page}&tags=${encodeURIComponent(tags)}&language=${language}`).then(
        (r) => !stale && (setFound(r), setError(null)),
        (e: Error) => !stale && setError(e.message),
      )
    }, 350)
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [name, page, tags, language, state?.available])

  const play = (v: Voice) => {
    player.current?.pause()
    if (playing === v.id || !v.sample) return setPlaying(null)
    const a = new Audio(v.sample)
    player.current = a
    a.onended = a.onerror = () => setPlaying((p) => (p === v.id ? null : p))
    setPlaying(v.id)
    void a.play().catch(() => setPlaying(null))
  }
  const use = (id: string, title: string) => companion<VoiceState>('/voice/use', { id, title }).then((v) => (setState(v), changed()), (e: Error) => setError(e.message))

  return (
    <section className="panel voices">
      <h3>The voice of this face</h3>
      {state && (
        <p>
          The face in use speaks with: <b>{state.chosen ? state.chosen.title : `Emma (built in)`}</b>
          {state.chosen && (
            <>
              {' '}
              <button className="link" onClick={() => void use('', '')}>
                Go back to Emma
              </button>
            </>
          )}
        </p>
      )}
      {state && !state.available && <p className="muted">To choose another voice, the PC needs a voice library key (APIKEY_FISH_AUDIO) before the companion starts.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {state?.available && (
        <>
          <input
            type="text"
            aria-label="Find a voice by name"
            placeholder="Find a voice by name"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setPage(1)
            }}
          />
          <div className="voice-filters">
            {VOICE_FILTERS.map((f, i) => (
              <label key={f.label}>
                <span>{f.label}</span>
                <select
                  value={picks[i]}
                  onChange={(e) => {
                    setPicks(picks.map((p, j) => (j === i ? e.target.value : p)))
                    setPage(1)
                  }}
                >
                  <option value="">Any</option>
                  {f.options.map((o) => (
                    <option key={o} value={o}>
                      {o[0].toUpperCase() + o.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              <span>Language</span>
              <select
                value={language}
                onChange={(e) => {
                  setLanguage(e.target.value)
                  setPage(1)
                }}
              >
                {VOICE_LANGUAGES.map(([code, word]) => (
                  <option key={code} value={code}>
                    {word}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Other labels</span>
              <input
                type="text"
                placeholder="deep, gaming..."
                value={extra}
                onChange={(e) => {
                  setExtra(e.target.value)
                  setPage(1)
                }}
              />
            </label>
          </div>
          <p className="muted small-text">Voices from a public library. Choose one that is not a real person's.</p>
          <ul className="voice-list">
            {found?.voices.map((v) => (
              <li key={v.id} className={state.chosen?.id === v.id ? 'in-use' : ''}>
                <span className="voice-name">
                  <b>{v.title || 'Unnamed'}</b>
                  <span className="voice-tags">
                    {v.tags.slice(0, 6).map((t) => (
                      <button
                        key={t}
                        className="link"
                        title={`Only voices labelled ${t}`}
                        onClick={() => {
                          const have = extra.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
                          if (!have.includes(t.toLowerCase()) && !picks.includes(t.toLowerCase())) setExtra([...have, t.toLowerCase()].join(', '))
                          setPage(1)
                        }}
                      >
                        {t}
                      </button>
                    ))}
                  </span>
                </span>
                <button disabled={!v.sample} onClick={() => play(v)}>
                  {playing === v.id ? 'Stop' : 'Play sample'}
                </button>
                <button className="primary" disabled={state.chosen?.id === v.id} onClick={() => void use(v.id, v.title)}>
                  {state.chosen?.id === v.id ? 'In use' : 'Use'}
                </button>
              </li>
            ))}
          </ul>
          {found && !found.voices.length && <p className="muted">No voice matches. Loosen a filter.</p>}
          {found && (page > 1 || found.more) && (
            <p className="actions pager">
              <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <button disabled={!found.more} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </p>
          )}
        </>
      )}
    </section>
  )
}

const START = 'A person in their mid thirties with dark hair, a calm attentive expression, wearing a charcoal blazer over a white top.'

/** The administrator's page for who the interviewer is: her face (drawn by Krea on the PC, or a trained splat head) and her voice. */
export function InterviewerScreen() {
  // The header's splat pill opens Generate (Splat): taken when this screen shows, and asked again while it is shown.
  const [splatAsk, setSplatAsk] = useState(() => (takeSplatWanted() ? 1 : 0))
  useEffect(() => {
    const on = () => (takeSplatWanted(), setSplatAsk((n) => n + 1))
    window.addEventListener('ms:splat-open', on)
    return () => window.removeEventListener('ms:splat-open', on)
  }, [])
  const [wish, setWish] = useState(START)
  // The draw form's choices (user, 2026-12-13), kept on this device: the shot, and three boxes (portrait.py SHOTS, PLAIN,
  // SUIT, DAYLIGHT on the companion).
  type Look = { shot: 'close' | 'shoulders' | 'quarter'; plain: boolean; suit: boolean; daylight: boolean }
  const [look, setLookNow] = useState<Look>(() => ({ shot: 'shoulders', plain: false, suit: false, daylight: false, ...(JSON.parse(localStorage.getItem('ms.facelook') ?? '{}') as Partial<Look>) }))
  const setLook = (change: Partial<Look>) =>
    setLookNow((l) => {
      const next = { ...l, ...change }
      localStorage.setItem('ms.facelook', JSON.stringify(next))
      return next
    })
  const [made, setMade] = useState<Made[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<'create' | 'use' | null>(null)
  const [splats, setSplats] = useState<SplatFace[]>([])
  const splatInUse = useSplatChoice() // a splat head chosen as the interviewer (on this device)
  const splatKey = splatInUse ? `splat:${splatInUse.project}/${splatInUse.n}` : null
  const [talking, setTalking] = useState<{ face: SplatFace; limits: Record<string, number> | null } | null>(null)
  useEffect(() => {
    loadSplats().then(setSplats, () => setSplats([]))
  }, [])
  const [fresh, setFresh] = useState<string[]>([]) // the faces the last Draw made, offered side by side
  const [drawing, setDrawing] = useState(0) // which of the three is being drawn
  const [step, setStep] = useState<DrawProgress | null>(null) // what ComfyUI is doing with it, asked every second
  useEffect(() => {
    if (!drawing) return setStep(null)
    let gone = false
    const ask = () => companion<DrawProgress>('/face/progress').then((p) => !gone && setStep(p), () => undefined)
    const t = setInterval(ask, 1000)
    void ask()
    return () => {
      gone = true
      clearInterval(t)
    }
  }, [drawing])
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [custom, setCustom] = useState<boolean | null>(null) // null: the companion did not answer
  const [defaultVoice, setDefaultVoice] = useState<string | null>(null)
  // Names, export and import (user, 2026-12-13: "names for interview faces (modifiable, exportable) there should be an
  // import button too"). Kept on the PC beside each picture; an exported face is one .face.json file.
  const [defaultName, setDefaultName] = useState('')
  const [nameDraft, setNameDraft] = useState('')
  const importer = useRef<HTMLInputElement>(null)

  // The faces are also kept on the site (user, 2026-12-11): away from the PC, or while its companion is not running, the
  // tab shows the site's copies; choosing one there changes her still picture only.
  const [fromSite, setFromSite] = useState(false)
  type Kept = { id: string; description: string; voice: string | null; made: number; current: boolean }
  const siteFaces = async () => ((await (await fetch('/api/interviewer/faces')).json()) as { made?: Kept[] }).made ?? []
  const loadFromSite = async () => {
    const kept = await siteFaces()
    if (!kept.length) return setCustom(null)
    setFromSite(true)
    setCustom(kept.some((k) => k.current))
    setMade(kept.map((k) => ({ ...k, src: `/api/interviewer/faces/${k.id}.jpg` })))
  }
  /** Brings the site's copies in line with the PC's: new and changed faces are sent, deleted ones removed. */
  const syncToSite = async (onPc: Made[]) => {
    const kept = await siteFaces().catch(() => null)
    if (!kept) return
    for (const m of onPc) {
      const k = kept.find((x) => x.id === m.id)
      if (!m.src || (k && k.current === m.current && (k.voice ?? null) === (m.voice ?? null))) continue
      const q = new URLSearchParams({ description: m.description, voice: m.voice ?? '', made: String(m.made), current: m.current ? '1' : '0' })
      await fetch(`/api/interviewer/faces/${m.id}.jpg?${q}`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: await toJpeg(m.src, true) }).catch(() => null)
    }
    for (const k of kept) if (!onPc.some((m) => m.id === k.id)) await fetch(`/api/interviewer/faces/${k.id}.jpg`, { method: 'DELETE' }).catch(() => null)
  }

  // Everything drawn before and still kept on the PC, newest first. The pictures arrive one by one.
  const loadHistory = async () => {
    const h = await companion<{ made: Made[]; custom: boolean; default_voice?: string | null; default_name?: string }>('/face/history')
    setFromSite(false)
    setCustom(h.custom)
    setDefaultVoice(h.default_voice ?? null)
    setDefaultName(h.default_name ?? '')
    setMade((old) => h.made.map((m) => ({ ...m, src: old.find((o) => o.id === m.id)?.src })))
    for (const m of h.made) {
      const r = await fetch(`${HERE}/face/made/${m.id}`).catch(() => null)
      if (!r?.ok) continue
      const src = URL.createObjectURL(await r.blob())
      m.src = src
      setMade((now) => now.map((o) => (o.id === m.id && !o.src ? { ...o, src } : o)))
    }
    void syncToSite(h.made)
  }
  useEffect(() => {
    loadHistory().catch(() => loadFromSite().catch(() => setCustom(null)))
  }, [])

  const run = async (what: 'create' | 'use', work: () => Promise<string | null>) => {
    setBusy(what)
    setError(null)
    setNote(null)
    try {
      setNote(await work())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  // Each Draw makes three faces from the same description (user, 2026-12-13), one after another, each shown as it
  // arrives. ComfyUI keeps the model loaded between them, so the second and third are quicker than the first.
  const DRAWS = 3
  const create = () =>
    run('create', async () => {
      setFresh([])
      const got: string[] = []
      try {
        for (let i = 1; i <= DRAWS; i++) {
          setDrawing(i)
          const p = await companion<Picture>('/face/create', { description: wish, ...look })
          if (p.id) got.push(p.id)
          setFresh([...got])
          if (i === 1) setPicked(p.id ?? null)
          await loadHistory()
        }
      } catch (e) {
        if (!got.length) throw e
        return `${got.length} of ${DRAWS} drawn; the next one failed: ${(e as Error).message}`
      } finally {
        setDrawing(0)
      }
      return null
    })
  const use = () =>
    run('use', async () => {
      if (fromSite) {
        // No companion here: only her still picture changes. Her moving face follows when this is done on the PC.
        const r = picked === DEFAULT ? await fetch('/api/interviewer/face.jpg', { method: 'DELETE' }) : await fetch(`/api/interviewer/faces/${picked}/use`, { method: 'POST' })
        if (!r.ok) throw new Error('The site could not set that picture.')
        facePictureChanged()
        await loadFromSite()
        return 'The still picture is changed. The moving face changes when you choose it on the PC with the companion running.'
      }
      if (picked === DEFAULT) {
        await companion<Picture>('/face/original', {})
        await fetch('/api/interviewer/face.jpg', { method: 'DELETE' })
        facePictureChanged()
        await loadHistory()
        return 'Back to the default face.'
      }
      const p = await companion<Picture>('/face/use', { id: picked })
      const r = await fetch('/api/interviewer/face.jpg', { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: await toJpeg(p.png) })
      facePictureChanged()
      await loadHistory()
      return r.ok ? 'This is the face in use now, with its own voice. Press Connect companion to see it move.' : 'The companion will use this face, but the site could not store the still picture.'
    })
  const inUse = custom === false ? DEFAULT : (made.find((m) => m.current)?.id ?? null)
  const [sure, setSure] = useState<string | null>(null) // the picture whose Delete was pressed once
  const nameOf = (id: string | null) => (id === DEFAULT ? defaultName : (made.find((m) => m.id === id)?.name ?? ''))
  useEffect(() => setNameDraft(nameOf(picked)), [picked, defaultName, made]) // eslint-disable-line react-hooks/exhaustive-deps
  const faceId = (id: string | null) => (id === DEFAULT ? '' : (id ?? ''))
  const saveName = () =>
    run('use', async () => {
      await companion('/face/name', { id: faceId(picked), name: nameDraft })
      await loadHistory()
      return nameDraft.trim() ? `Named "${nameDraft.trim()}".` : 'Name cleared.'
    })
  const exportFace = () =>
    run('use', async () => {
      const r = await fetch(`${HERE}/face/export?id=${faceId(picked)}`)
      if (!r.ok) throw new Error(r.status === 404 ? 'The companion running on this PC is an older version. Start it again (make companion).' : 'The companion could not export that face.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await r.blob())
      a.download = `${(nameOf(picked) || 'interviewer').replace(/[^\w -]+/g, '').trim() || 'interviewer'}.face.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      return 'Exported: the picture, its name, its description and its voice in one file.'
    })
  const importFace = (file: File) =>
    run('use', async () => {
      let data: unknown
      try {
        data = JSON.parse(await file.text())
      } catch {
        throw new Error('That file is not an exported face.')
      }
      const d = await companion<{ imported: string }>('/face/import', data)
      await loadHistory()
      setPicked(d.imported)
      return 'Imported. Press Use the selected face to make it the interviewer.'
    })
  const remove = () =>
    run('use', async () => {
      if (fromSite) throw new Error('Delete it on the PC with the companion running: the picture itself is kept there.')
      await companion('/face/delete', { id: picked })
      setPicked(null)
      setSure(null)
      await loadHistory()
      return 'Deleted from the PC.'
    })

  return (
    <Panes
      keep
      open={splatAsk ? 'splat' : undefined}
      ask={splatAsk}
      className="interviewer-page"
      label="Parts of the interviewer"
      items={[
        {
          id: 'face',
          label: 'Generate (Flash)', // user, 2026-12-13: parts are Generate (Flash), Generate (Splat), Voice, Selection
          node: (
      <section className="panel face-maker">
        <div className="face-now">
          <HerPicture className="face-current" width={768} height={768} />
          <p className="eyebrow">In use now{custom ? ' (made here)' : custom === false ? ' (the default)' : ''}</p>
        </div>
        <div className="face-form">
          <h3>The interviewer's face</h3>
          <p className="muted">
            Describe an invented person or character and a portrait is drawn. Pick one and it becomes the interviewer. Needs the companion.
          </p>
          <label>
            <span className="eyebrow">Who is the interviewer?</span>
            <textarea rows={4} maxLength={600} value={wish} onChange={(e) => setWish(e.target.value)} />
          </label>
          <p className="muted small-text">Do not describe or name a real person: the picture must be of someone who does not exist. A face far from a human one may not move well.</p>
          <div className="face-look">
            <label title="How much of the person the picture shows. Head and shoulders suits the moving face best.">
              <span className="eyebrow">Shot</span>
              <select value={look.shot} onChange={(e) => setLook({ shot: e.target.value as Look['shot'] })}>
                <option value="close">Face close-up</option>
                <option value="shoulders">Head and shoulders</option>
                <option value="quarter">Quarter body (waist up)</option>
              </select>
            </label>
            <label title="A plain light grey background, even when the description names a place">
              <input type="checkbox" checked={look.plain} onChange={(e) => setLook({ plain: e.target.checked })} /> Plain background
            </label>
            <label title="The interviewer wears a tailored business suit">
              <input type="checkbox" checked={look.suit} onChange={(e) => setLook({ suit: e.target.checked })} /> Business suit
            </label>
            <label title="Soft natural daylight only: no studio lights or lamps">
              <input type="checkbox" checked={look.daylight} onChange={(e) => setLook({ daylight: e.target.checked })} /> Natural light only
            </label>
          </div>
          <div className="face-actions">
            <button className="primary" disabled={busy !== null || wish.trim().length < 3} onClick={() => void create()}>
              {busy === 'create' ? `Drawing ${drawing} of ${DRAWS}: ${Math.round((100 * (drawing - 1 + (step?.stage === 'done' ? 0 : (step?.frac ?? 0)))) / DRAWS)}%` : made.length ? 'Draw three more' : 'Draw three faces'}
            </button>
          </div>
          {busy === 'create' && drawing > 0 && (
            <div className="draw-progress" role="status">
              <span className="studio-bar">
                <i style={{ width: `${(100 * (drawing - 1 + (step?.stage === 'done' ? 0 : (step?.frac ?? 0)))) / DRAWS}%` }} />
              </span>
              <span className="small-text muted">{drawNote(step, drawing)}</span>
            </div>
          )}
          {fresh.length > 0 && (
            <div className="face-fresh" aria-label="The faces just drawn">
              {made
                .filter((m) => fresh.includes(m.id))
                .map((m) => (
                  <button key={m.id} className={`face-pick ${picked === m.id ? 'on' : ''}`} aria-pressed={picked === m.id} onClick={() => setPicked(m.id)}>
                    {m.src ? <img src={m.src} alt="A face just drawn" width={1024} height={1024} /> : <span className="face-wait" />}
                    <span className="face-cap">{inUse === m.id ? 'In use' : picked === m.id ? 'Selected' : 'Pick'}</span>
                  </button>
                ))}
              {busy === 'create' && Array.from({ length: DRAWS - fresh.length }, (_, i) => <span key={i} className="face-pick face-wait" aria-label="Being drawn" />)}
            </div>
          )}
          {fresh.includes(picked ?? '') && (
            <button className="primary" disabled={busy !== null || picked === inUse} onClick={() => void use()}>
              {busy === 'use' ? 'Setting...' : picked === inUse ? 'This face is in use' : 'Use the selected face'}
            </button>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          {note && <p className="notice" role="status">{note}</p>}
        </div>
      </section>
          ),
        },
        // A Gaussian-splat head trained from generated clips (user, 2026-12-13), and a talking demo of each one.
        { id: 'splat', label: 'Generate (Splat)', node: <SplatMaker /> },
        { id: 'voice', label: 'Voice', node: <VoicePicker face={inUse} changed={() => void loadHistory().catch(() => undefined)} /> },
        {
          id: 'faces',
          label: 'Selection', // the last part (user, 2026-12-13)
          node: (
      <section className="panel face-maker">
        <div className="face-made">
          <h4 className="eyebrow">Faces{made.length ? ` (the default and the last ${made.length} drawn)` : ''}</h4>
          <div className="face-grid">
            <button className={`face-pick ${picked === DEFAULT ? 'on' : ''}`} aria-pressed={picked === DEFAULT} onClick={() => setPicked(DEFAULT)}>
              <img src="/interviewer.jpg" alt="The default face" width={768} height={768} />
              <KindPill kind="flash" />
              <span className="face-cap">{defaultName || 'Default'}{inUse === DEFAULT && !splatKey ? ' | in use' : ''}</span>
              <span className="face-voice">{defaultVoice ?? 'Emma'}</span>
            </button>
            {made.map((m) => (
              <button
                key={m.id}
                className={`face-pick ${picked === m.id ? 'on' : ''}`}
                aria-pressed={picked === m.id}
                title={m.description}
                onClick={() => {
                  setPicked(m.id)
                  if (m.description) setWish(m.description)
                }}
              >
                {m.src ? <img src={m.src} alt={m.description || 'A drawn portrait'} width={1024} height={1024} /> : <span className="face-wait" />}
                <KindPill kind="flash" />
                <span className="face-cap">
                  {m.name || (m.built_in ? 'Built in' : new Date(m.made * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}
                  {inUse === m.id && !splatKey ? ' | in use' : ''}
                </span>
                <span className="face-voice">{m.voice ?? 'Emma'}</span>
              </button>
            ))}
            {splats.map((f) => (
              <button key={f.key} className={`face-pick ${picked === `splat:${f.key}` ? 'on' : ''}`} aria-pressed={picked === `splat:${f.key}`} title={`Splat head ${f.project}, round ${f.n}`} onClick={() => setPicked(`splat:${f.key}`)}>
                <SplatThumb previews={f.previews} />
                <KindPill kind="splat" />
                <span className="face-cap">
                  Round {f.n}
                  {f.psnr ? ` | ${f.psnr.toFixed(1)} dB` : ''}
                  {splatKey === `splat:${f.key}` ? ' | in use' : ''}
                </span>
                <span className="face-voice">{f.project}</span>
              </button>
            ))}
          </div>
          {custom === null && <p className="muted small-text">No faces are kept yet. Drawing one needs the companion on this computer.</p>}
          {fromSite && <p className="muted small-text">These are the copies kept on the site. Drawing, deleting and the moving face need the companion on the PC.</p>}
          {picked?.startsWith('splat:') ? (
            <>
              <button
                className="primary"
                disabled={splatKey === picked}
                onClick={() => {
                  const face = splats.find((f) => `splat:${f.key}` === picked)
                  if (!face) return
                  void splatApi<Record<string, number>>(`api/project/${face.project}/limits/${face.n}`)
                    .catch(() => null)
                    .then((limits) => {
                      setSplatChoice({ project: face.project, n: face.n, avatar: face.avatar, limits })
                      setNote('This splat head is the interviewer on this device now. It speaks with its own voice (Kokoro on the companion that trains splats).')
                    })
                }}
              >
                {splatKey === picked ? 'This splat is the interviewer' : 'Use this splat as the interviewer'}
              </button>{' '}
              <button
                onClick={() => {
                  const face = splats.find((f) => `splat:${f.key}` === picked)
                  if (face) void splatApi<Record<string, number>>(`api/project/${face.project}/limits/${face.n}`).catch(() => null).then((limits) => setTalking({ face, limits }))
                }}
              >
                Talk with it
              </button>
              <p className="muted small-text">Practice questions show the splat and it speaks them. The Interview tab still uses the drawn face.</p>
            </>
          ) : (
          <button className="primary" disabled={busy !== null || !picked || (picked === inUse && !splatKey)} onClick={() => (setSplatChoice(null), void use())}>
            {busy === 'use' ? 'Setting...' : picked === DEFAULT ? 'Use the default face' : 'Use the selected face'}
          </button>
          )}{' '}
          {picked && picked !== DEFAULT && !picked.startsWith('splat:') && !made.find((m) => m.id === picked)?.built_in && (
            <button disabled={busy !== null} onClick={() => (sure === picked ? void remove() : setSure(picked))} onBlur={() => setSure(null)}>
              {sure === picked ? (picked === inUse ? 'Delete it? The interviewer keeps this face' : 'Delete it? This cannot be undone') : 'Delete the selected picture'}
            </button>
          )}
          {!fromSite && custom !== null && (
            <div className="face-name">
              {picked && !picked.startsWith('splat:') && (
                <>
                  <input
                    aria-label="Name of the selected face"
                    placeholder="Name this face"
                    maxLength={60}
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && nameDraft !== nameOf(picked) && void saveName()}
                  />
                  <button disabled={busy !== null || nameDraft === nameOf(picked)} onClick={() => void saveName()}>
                    Save name
                  </button>
                  <button disabled={busy !== null} title="One file with the picture, its name, its description and its voice" onClick={() => void exportFace()}>
                    Export
                  </button>
                </>
              )}
              <button disabled={busy !== null} title="Add a face exported from MidSentence (.face.json)" onClick={() => importer.current?.click()}>
                Import
              </button>
              <input
                ref={importer}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void importFace(f)
                }}
              />
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          {note && <p className="notice" role="status">{note}</p>}
          <Modal open={!!talking} onClose={() => setTalking(null)} label="Talking splat" className="studio-modal">
            {talking && (
              <div className="studio-dialog talking">
                <h3>Round {talking.face.n}</h3>
                <TalkingSplat avatar={talking.face.avatar} limits={talking.limits} />
                <div className="studio-actions">
                  <button onClick={() => setTalking(null)}>Close</button>
                </div>
              </div>
            )}
          </Modal>
        </div>
      </section>
          ),
        },
      ]}
    />
  )
}
