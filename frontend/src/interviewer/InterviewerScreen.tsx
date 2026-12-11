import { useEffect, useState } from 'react'
import { HERE } from '../interview/companion'
import { facePictureChanged, HerPicture } from './face'

type Picture = { id?: string; png: string; custom: boolean }
type Made = { id: string; description: string; made: number; current: boolean; src?: string }
const DEFAULT = 'default' // the built-in portrait, always offered first

async function companion<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(HERE + path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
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

  // Everything drawn before and still kept on the PC, newest first. The pictures arrive one by one.
  const loadHistory = async () => {
    const h = await companion<{ made: Made[]; custom: boolean }>('/face/history')
    setCustom(h.custom)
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
      return r.ok ? 'This is her face now. Press Connect companion to see it move.' : 'The companion will use this face, but the site could not store the still picture.'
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
    <div className="interviewer-page">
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
              {busy === 'create' ? 'Drawing… (about fifteen seconds, longer if ComfyUI is busy)' : made.length ? 'Draw another' : 'Draw a face'}
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {note && <p className="notice" role="status">{note}</p>}
        </div>
        <div className="face-made">
          <h4 className="eyebrow">Faces{made.length ? ` (the default and the last ${made.length} drawn)` : ''}</h4>
          <div className="face-grid">
            <button className={`face-pick ${picked === DEFAULT ? 'on' : ''}`} aria-pressed={picked === DEFAULT} onClick={() => setPicked(DEFAULT)}>
              <img src="/interviewer.jpg" alt="The default face" width={768} height={768} />
              <span className="face-cap">Default{inUse === DEFAULT ? ' · in use' : ''}</span>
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
                  {inUse === m.id ? ' · in use' : ''}
                </span>
              </button>
            ))}
          </div>
          {custom === null && <p className="muted small-text">The faces drawn before are kept on the PC: they show here when the companion is running and this page is open on that PC.</p>}
          <button className="primary" disabled={busy !== null || !picked || picked === inUse} onClick={() => void use()}>
            {busy === 'use' ? 'Setting…' : picked === DEFAULT ? 'Use the default face' : 'Use the selected face'}
          </button>{' '}
          {picked && picked !== DEFAULT && (
            <button disabled={busy !== null} onClick={() => (sure === picked ? void remove() : setSure(picked))} onBlur={() => setSure(null)}>
              {sure === picked ? (picked === inUse ? 'Delete it? She keeps this face' : 'Delete it? This cannot be undone') : 'Delete the selected picture'}
            </button>
          )}
        </div>
      </section>
      <section className="panel">
        <h3>Her voice</h3>
        <p className="muted">
          With the companion she speaks with the Kokoro voice "emma"; without it this device reads her lines. Choosing other voices is not built yet.
        </p>
      </section>
    </div>
  )
}
