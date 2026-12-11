import { useEffect, useRef, useState } from 'react'
import { AWAY, HERE } from '../interview/companion'
import { Panes } from '../Panes'
import { facePictureChanged, HerPicture } from './face'

type Picture = { id?: string; png: string; custom: boolean }
type Made = { id: string; description: string; made: number; current: boolean; voice?: string | null; src?: string }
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
async function toJpeg(png: string): Promise<Blob> {
  const img = new Image()
  img.src = dataUrl(png)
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
      {state && !state.available && <p className="muted">To choose another voice, the PC needs a Fish Audio key (APIKEY_FISH_AUDIO) before the companion starts.</p>}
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
          <p className="muted small-text">Voices from Fish Audio's public library, spoken with its free model. Choose one that is not a real person's.</p>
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
            <p className="actions">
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

const START = 'A woman in her mid thirties with shoulder-length dark hair, a calm attentive expression, wearing a charcoal blazer over a white top.'

/** The administrator's page for who the interviewer is: her face (made with Krea on the PC) and, later, her voice. */
export function InterviewerScreen() {
  const [wish, setWish] = useState(START)
  const [made, setMade] = useState<Made[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<'create' | 'use' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [custom, setCustom] = useState<boolean | null>(null) // null: the companion did not answer
  const [defaultVoice, setDefaultVoice] = useState<string | null>(null)

  // Everything drawn before and still kept on the PC, newest first. The pictures arrive one by one.
  const loadHistory = async () => {
    const h = await companion<{ made: Made[]; custom: boolean; default_voice?: string | null }>('/face/history')
    setCustom(h.custom)
    setDefaultVoice(h.default_voice ?? null)
    setMade((old) => h.made.map((m) => ({ ...m, src: old.find((o) => o.id === m.id)?.src })))
    for (const m of h.made) {
      const r = await fetch(`${HERE}/face/made/${m.id}`).catch(() => null)
      if (!r?.ok) continue
      const src = URL.createObjectURL(await r.blob())
      setMade((now) => now.map((o) => (o.id === m.id && !o.src ? { ...o, src } : o)))
    }
  }
  useEffect(() => {
    loadHistory().catch(() => setCustom(null))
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
  const create = () =>
    run('create', async () => {
      const p = await companion<Picture>('/face/create', { description: wish })
      setPicked(p.id ?? null)
      await loadHistory()
      return null
    })
  const use = () =>
    run('use', async () => {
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
      return r.ok ? 'This is her face now, with its own voice. Press Connect companion to see it move.' : 'The companion will use this face, but the site could not store the still picture.'
    })
  const inUse = custom === false ? DEFAULT : (made.find((m) => m.current)?.id ?? null)
  const [sure, setSure] = useState<string | null>(null) // the picture whose Delete was pressed once
  const remove = () =>
    run('use', async () => {
      await companion('/face/delete', { id: picked })
      setPicked(null)
      setSure(null)
      await loadHistory()
      return 'Deleted from the PC.'
    })

  return (
    <Panes
      keep
      className="interviewer-page"
      label="Parts of the interviewer"
      items={[
        {
          id: 'face',
          label: 'Her face',
          node: (
      <section className="panel face-maker">
        <div className="face-now">
          <HerPicture className="face-current" width={768} height={768} />
          <p className="eyebrow">Her face now{custom ? ' (made here)' : custom === false ? ' (the default)' : ''}</p>
        </div>
        <div className="face-form">
          <h3>Her face</h3>
          <p className="muted">
            Describe an invented person or character and Krea draws a portrait on this PC. Pick one and it becomes the interviewer: her still picture on the site, and her moving face
            the next time the companion connects. This needs the companion and ComfyUI with Krea 2 running on this PC.
          </p>
          <label>
            <span className="eyebrow">Who is she or he?</span>
            <textarea rows={4} maxLength={600} value={wish} onChange={(e) => setWish(e.target.value)} />
          </label>
          <p className="muted small-text">Do not describe or name a real person: the picture must be of someone who does not exist. A face far from a human one may not move well.</p>
          <div className="face-actions">
            <button className="primary" disabled={busy !== null || wish.trim().length < 3} onClick={() => void create()}>
              {busy === 'create' ? 'Drawing... (about fifteen seconds, longer if ComfyUI is busy)' : made.length ? 'Draw another' : 'Draw a face'}
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {note && <p className="notice" role="status">{note}</p>}
        </div>
      </section>
          ),
        },
        {
          id: 'faces',
          label: 'Faces',
          node: (
      <section className="panel face-maker">
        <div className="face-made">
          <h4 className="eyebrow">Faces{made.length ? ` (the default and the last ${made.length} drawn)` : ''}</h4>
          <div className="face-grid">
            <button className={`face-pick ${picked === DEFAULT ? 'on' : ''}`} aria-pressed={picked === DEFAULT} onClick={() => setPicked(DEFAULT)}>
              <img src="/interviewer.jpg" alt="The default face" width={768} height={768} />
              <span className="face-cap">Default{inUse === DEFAULT ? ' | in use' : ''}</span>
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
                {m.src ? <img src={m.src} alt={m.description || 'A portrait Krea drew'} width={1024} height={1024} /> : <span className="face-wait" />}
                <span className="face-cap">
                  {new Date(m.made * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  {inUse === m.id ? ' | in use' : ''}
                </span>
                <span className="face-voice">{m.voice ?? 'Emma'}</span>
              </button>
            ))}
          </div>
          {custom === null && <p className="muted small-text">The faces drawn before are kept on the PC: they show here when the companion is running and this page is open on that PC.</p>}
          <button className="primary" disabled={busy !== null || !picked || picked === inUse} onClick={() => void use()}>
            {busy === 'use' ? 'Setting...' : picked === DEFAULT ? 'Use the default face' : 'Use the selected face'}
          </button>{' '}
          {picked && picked !== DEFAULT && (
            <button disabled={busy !== null} onClick={() => (sure === picked ? void remove() : setSure(picked))} onBlur={() => setSure(null)}>
              {sure === picked ? (picked === inUse ? 'Delete it? She keeps this face' : 'Delete it? This cannot be undone') : 'Delete the selected picture'}
            </button>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          {note && <p className="notice" role="status">{note}</p>}
        </div>
      </section>
          ),
        },
        { id: 'voice', label: 'Voice', node: <VoicePicker face={inUse} changed={() => void loadHistory().catch(() => undefined)} /> },
      ]}
    />
  )
}
