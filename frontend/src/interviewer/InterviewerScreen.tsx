import { useEffect, useState } from 'react'
import { HERE } from '../interview/companion'
import { facePictureChanged, HerPicture } from './face'

type Picture = { id?: string; png: string; custom: boolean }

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
  const [made, setMade] = useState<Picture[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<'create' | 'use' | 'original' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [custom, setCustom] = useState<boolean | null>(null)
  useEffect(() => {
    companion<Picture>('/face/picture')
      .then((p) => setCustom(p.custom))
      .catch(() => setCustom(null))
  }, [])

  const run = async (what: 'create' | 'use' | 'original', work: () => Promise<string | null>) => {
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
      setMade((m) => [p, ...m])
      setPicked(p.id ?? null)
      return null
    })
  const use = () =>
    run('use', async () => {
      const p = await companion<Picture>('/face/use', { id: picked })
      const r = await fetch('/api/interviewer/face.jpg', { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: await toJpeg(p.png) })
      setCustom(true)
      facePictureChanged()
      return r.ok ? 'This is her face now. Press Connect companion to see it move.' : 'The companion will use this face, but the site could not store the still picture.'
    })
  const original = () =>
    run('original', async () => {
      await companion<Picture>('/face/original', {})
      await fetch('/api/interviewer/face.jpg', { method: 'DELETE' })
      setCustom(false)
      setPicked(null)
      facePictureChanged()
      return 'Back to the original face.'
    })

  return (
    <div className="interviewer-page">
      <section className="panel face-maker">
        <div className="face-now">
          <HerPicture className="face-current" width={768} height={768} />
          <p className="eyebrow">Her face now{custom ? ' (made here)' : ''}</p>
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
            {custom && (
              <button disabled={busy !== null} onClick={() => void original()}>
                Back to the original
              </button>
            )}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {note && <p className="notice" role="status">{note}</p>}
        </div>
        {made.length > 0 && (
          <div className="face-made">
            {made.map((p) => (
              <button key={p.id} className={`face-pick ${picked === p.id ? 'on' : ''}`} aria-pressed={picked === p.id} onClick={() => setPicked(p.id ?? null)}>
                <img src={dataUrl(p.png)} alt="A portrait Krea drew" width={1024} height={1024} />
              </button>
            ))}
            <button className="primary" disabled={busy !== null || !picked} onClick={() => void use()}>
              {busy === 'use' ? 'Setting…' : 'Use the selected face'}
            </button>
          </div>
        )}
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
