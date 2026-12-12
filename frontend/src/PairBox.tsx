import { useEffect, useState } from 'react'
import { findCompanion, HERE } from './interview/companion'

type Pairing = { holding: 'vast' | 'pc' | null; paired?: boolean; rental_code: string | null; rental_in_use: boolean }

const spaced = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`

/** This browser keeps the last pairing code it used (user, 2026-12-11), so the box is filled in next time. */
const LAST = 'midsentence_pair_code'
const AUTO = 'midsentence_pair_auto' // the code of this computer's own companion that was claimed without asking

/**
 * Pairing, inside the companion's hover panel (user, 2026-12-11: no button or popup of its own). A companion has a pairing
 * code: a member's own, made when it starts in pairing mode (read here from the one on this computer), and a rented
 * machine's, made when it is rented. The panel shows the code; entering one on another device moves the use there.
 * `onState` tells the companion box whether pairing is in play, so it can say "Pairing on".
 */
export function PairBox({ onState }: { onState: (on: boolean) => void }) {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [local, setLocal] = useState<string | null>(null) // the code of the companion running on this computer
  const [code, setCode] = useState(() => localStorage.getItem(LAST) ?? '') // the last code used on this device, ready to use again
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => {
    fetch('/api/pair')
      .then((r) => (r.ok ? (r.json() as Promise<Pairing>) : null))
      .then(setPairing, () => setPairing(null))
    fetch(`${HERE}/health`, { signal: AbortSignal.timeout(2500) })
      .then((r) => r.json() as Promise<{ pair_code?: string }>)
      .then(
        (d) => {
          setLocal(d.pair_code ?? null)
          // The computer that runs the companion uses it without typing its own code: claimed once for each new code,
          // so a phone that takes it over later is not taken back from.
          if (d.pair_code && localStorage.getItem(AUTO) !== d.pair_code) {
            localStorage.setItem(AUTO, d.pair_code)
            void fetch('/api/pair/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: d.pair_code }) })
              .then((r) => {
                if (!r.ok) localStorage.removeItem(AUTO) // not announced to the site yet: tried again on the next look
                return fetch('/api/pair')
              })
              .then((r) => (r.ok ? (r.json() as Promise<Pairing>) : null))
              .then(setPairing, () => {})
          }
        },
        () => setLocal(null),
      )
  }
  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [])
  const own = pairing?.rental_code ?? local
  // Holding a rented machine is not pairing (user, 2026-12-12: the box read "Pairing on" while the face reconnected).
  const on = !!(own || pairing?.paired || pairing?.holding === 'pc')
  useEffect(() => onState(on), [on, onState])

  const send = async (path: string, body: unknown, done: string) => {
    setBusy(true)
    setNote(null)
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = (await r.json().catch(() => ({}))) as { detail?: string }
      if (!r.ok) throw new Error(d.detail ?? 'The site refused that.')
      const sent = (body as { code?: string }).code
      if (sent) localStorage.setItem(LAST, sent.replace(/[^A-Za-z0-9]/g, '').toUpperCase())
      setNote(done)
      load()
      void findCompanion(8000) // Connect now finds the paired companion (or stops finding the one let go)
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pair-panel">
      <strong>Pairing</strong>
      {own && (
        <p className="pair-own">
          <span>{pairing?.rental_code ? "The rented machine's code" : "This computer's companion"}</span>
          <b className="pair-code">{spaced(own)}</b>
        </p>
      )}
      {/* A paired companion and a rented machine may both be in use (user, 2026-12-12): each is let go on its own. */}
      {pairing?.holding === 'vast' && (
        <p>
          This device is using the rented machine for the face.{' '}
          <button className="link" disabled={busy} onClick={() => void send('/api/rentals/release', {}, 'Let go of the rented machine on this device.')}>
            Stop using it here
          </button>
        </p>
      )}
      {(pairing?.paired ?? pairing?.holding === 'pc') && (
        <p>
          This device is using a paired companion{pairing?.holding === 'vast' ? ' for the lines and hearing' : ''}.{' '}
          <button className="link" disabled={busy} onClick={() => void send('/api/pair/release', { only: 'pair' }, 'Let go of the paired companion on this device.')}>
            Stop using it here
          </button>
        </p>
      )}
      {!pairing?.holding && pairing?.rental_in_use && <p className="muted">A rented machine is in use on another device. Enter its code to move it here.</p>}
      <form
        className="pair-enter"
        onSubmit={(e) => {
          e.preventDefault()
          void send('/api/pair/claim', { code }, pairing?.holding === 'vast' ? 'Paired. Its Claude Code writes the lines; the face stays on the rented machine.' : 'Paired. Press Connect to load the face.')
        }}
      >
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Code from another device" aria-label="Pairing code from the other device" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={12} />
        <button type="submit" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length !== 8}>
          Use here
        </button>
      </form>
      {note && <p role="status">{note}</p>}
    </div>
  )
}
