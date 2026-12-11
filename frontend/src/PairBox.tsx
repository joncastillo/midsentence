import { useEffect, useState } from 'react'
import { findCompanion, HERE } from './interview/companion'

type Pairing = { holding: 'vast' | 'pc' | null; rental_code: string | null; rental_in_use: boolean }

const spaced = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`

/**
 * The key button in the header (user, 2026-12-11): which companion this device uses. A companion has a pairing code: a
 * member's own, made when it starts (read here from the one on this computer), and a rented machine's, made when it is
 * rented. The code is never on show: it appears when asked for. Entering one on another device moves the use there.
 */
export function PairBox() {
  const [open, setOpen] = useState(false)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [local, setLocal] = useState<string | null>(null) // the code of the companion running on this computer
  const [shown, setShown] = useState(false)
  const [code, setCode] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => {
    fetch('/api/pair')
      .then((r) => (r.ok ? (r.json() as Promise<Pairing>) : null))
      .then(setPairing, () => setPairing(null))
    fetch(`${HERE}/health`, { signal: AbortSignal.timeout(2500) })
      .then((r) => r.json() as Promise<{ pair_code?: string }>)
      .then((d) => setLocal(d.pair_code ?? null), () => setLocal(null))
  }
  useEffect(() => {
    if (open) load()
    else setShown(false)
  }, [open])

  const send = async (path: string, body: unknown, done: string) => {
    setBusy(true)
    setNote(null)
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = (await r.json().catch(() => ({}))) as { detail?: string }
      if (!r.ok) throw new Error(d.detail ?? 'The site refused that.')
      setCode('')
      setNote(done)
      load()
      void findCompanion(8000) // the header's Connect now finds the paired companion (or stops finding the one let go)
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const own = pairing?.rental_code ?? local
  return (
    <span className="pair-box">
      <button className="rental-gear pair-key" aria-label="Pairing code" aria-expanded={open} title="Pairing code: use a companion from another device" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="15" r="4" />
          <path d="M10.8 12.2 20 3M16 7l3 3M14 9l2 2" />
        </svg>
      </button>
      {open && (
        <div className="pair-pop" role="dialog" aria-label="Pairing code">
          <strong>Pairing code</strong>
          {pairing?.holding && (
            <p>
              This device is using {pairing.holding === 'vast' ? 'the rented machine' : 'a paired companion'}.{' '}
              <button className="link" disabled={busy} onClick={() => void send('/api/pair/release', {}, 'Let go on this device.')}>
                Stop using it here
              </button>
            </p>
          )}
          {!pairing?.holding && pairing?.rental_in_use && <p className="muted">A rented machine is in use on another device. Enter its code to move it here.</p>}
          {own && (
            <p className="pair-own">
              <span>{pairing?.rental_code ? "The rented machine's code" : "This computer's companion"}</span>
              {shown ? <b className="pair-code">{spaced(own)}</b> : <button onClick={() => setShown(true)}>Show the code</button>}
            </p>
          )}
          <form
            className="pair-enter"
            onSubmit={(e) => {
              e.preventDefault()
              void send('/api/pair/claim', { code }, 'Paired. Press Connect to load her face.')
            }}
          >
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Enter a code" aria-label="Pairing code from the other device" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={12} />
            <button type="submit" className="primary" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length !== 8}>
              Use here
            </button>
          </form>
          {note && <p role="status">{note}</p>}
          {!own && !pairing?.holding && <p className="muted small-text">The code is shown here on the computer that runs the companion, and on the device that rented a machine.</p>}
        </div>
      )}
    </span>
  )
}
