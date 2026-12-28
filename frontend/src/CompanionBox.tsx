import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icons'
import { InfoTip } from './InfoTip'
import { firstReady, LABEL, refreshWriters, useWriters } from './writers'
import { WritersPanel, WritesWith } from './WritersPanel'
import { VoicesPanel } from './VoicesPanel'
import { usePresence } from './Modal'
import { PairBox } from './PairBox'
import { api, clock, usd } from './api'
import { machineName, rentalPool, takeRentedMachine, useRentalPool, useRented } from './RentalHud'
import { companionLink, companionOff, duplexText, companionWanted, disconnectCompanion, reconnectCompanion, DEFAULT_HERE, findCompanion, HERE, saveCompanionAddress, sleepFace, useCompanion, wakeFace } from './interview/companion'

// Match VERSION in public/midsentence-helper.py so saved downloads show which helper they contain.
const COMPANION_HELPER_VERSION = '1.1.0'

function KeyCompanionSetup({ onChange }: { onChange: (issued: boolean) => void }) {
  const [issued, setIssued] = useState(false)
  const [key, setKey] = useState('')
  const [note, setNote] = useState('')
  const [working, setWorking] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/companion/key', { signal: controller.signal })
      .then(async r => { if (r.ok) setIssued((await r.json()).issued) })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  const change = async (method: 'POST' | 'DELETE') => {
    setWorking(true)
    setNote('')
    try {
      const r = await fetch('/api/companion/key', { method })
      if (!r.ok) throw new Error()
      const data = await r.json() as { issued: boolean; key?: string }
      setIssued(data.issued)
      setKey(data.key || '')
      if (!data.issued) setNote('Companion key revoked.')
      onChange(data.issued)
    } catch {
      setNote('Could not update the companion key. Try again.')
    } finally {
      setWorking(false)
    }
  }
  return (
    <section className="install-line" aria-label="Companion key">
      <strong>Connect with a key</strong>
      <p className="muted">On the computer that will run the companion, download and run the helper. Use Python 3 with Claude Code or Codex signed in. On macOS or Linux, run <code>python3 midsentence-helper-v{COMPANION_HELPER_VERSION}.py</code>.</p>
      <div className="install-os">
        <a href="/midsentence-helper.bat" download={`MidSentence-Connect-v${COMPANION_HELPER_VERSION}.bat`}>Download Windows helper</a>
        <a href="/midsentence-helper.py" download={`midsentence-helper-v${COMPANION_HELPER_VERSION}.py`}>Download Python helper</a>
      </div>
      <p className="muted">Paste the key into the helper. Press Enter for Companion, or choose PassThrough to use the writer only.</p>
      <div className="install-os">
        <button type="button" disabled={working} onClick={() => void change('POST')}>{issued ? 'Replace key' : 'Generate key'}</button>
        {issued && <button type="button" disabled={working} onClick={() => void change('DELETE')}>Revoke key</button>}
      </div>
      {issued && <p className="muted">Replacing or revoking the key disconnects the current helper.</p>}
      {key && (
        <div>
          <input type="text" value={key} aria-label="Generated companion key" readOnly onFocus={e => e.target.select()} />
          <button type="button" onClick={() => void navigator.clipboard.writeText(key).then(() => setNote('Key copied.'), () => setNote('Select and copy the key above.'))}>Copy key</button>
        </div>
      )}
      {note && <p role="status">{note}</p>}
    </section>
  )
}

/**
 * The header's companions: the programs that give her a moving face, her own voice and Claude Code's lines. The owner's
 * PC, paired computers and machines rented from the site may all run at once, each doing the jobs chosen for it. Connected
 * once here, she is used by Practice and by the mock interview alike, and stays loaded while you move between them.
 * `gpu`: the rented GPU's box while it sets up, shown just before (+) (user, 2026-12-13).
 */
export function CompanionBox({ gpu }: { gpu?: React.ReactNode } = {}) {
  const link = useCompanion()
  const off = companionOff()
  const rented = useRented()
  // A rented machine is running that this device does not use yet: Connect takes it, even with a Claude-Code-only
  // companion found (user, 2026-12-12: "how do i connect if the companion is code mode?").
  const spare = useRentalPool().machines.some((m) => m.running && !m.held_by_me)
  const [looking, setLooking] = useState(false)
  const [address, setAddress] = useState(HERE)
  const [badAddress, setBadAddress] = useState(false)
  const [sync, setSync] = useState(() => Number(localStorage.getItem('midsentence_lipsync_ms') ?? 0) || 0)
  const nudge = (by: number) => {
    const v = Math.max(-400, Math.min(400, sync + by))
    setSync(v)
    localStorage.setItem('midsentence_lipsync_ms', String(v))
  }
  const [open, setOpen] = useState(false) // pinned open by the button: a phone has no hover
  const [adding, setAdding] = useState(false) // the Add a companion panel
  const addFade = usePresence(adding, 180) // the (+) panel fades out too
  const [peek, setPeek] = useState<string | null>(null) // the pill whose details a tap opened (a phone has no hover)
  const boxRef = useRef<HTMLDivElement>(null)
  // A tap anywhere outside the box closes it (user, 2026-12-12: on an iPhone the panel could not be closed).
  useEffect(() => {
    if (!open && !adding && !peek) return
    const away = (e: Event) => {
      // An (i)'s popup is drawn on the page, outside this box: a tap in it keeps the panel open.
      if ((e.target as Element | null)?.closest?.('.info-pop')) return
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) (close(), setAdding(false), setPeek(null))
    }
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.addEventListener(type, away, { passive: true })
    return () => {
      for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.removeEventListener(type, away)
    }
  }, [open, adding, peek])
  const close = () => {
    setOpen(false)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  }
  useEffect(() => {
    // A quiet look: on a phone, or with nothing running, silence is the normal answer. A browser that was connected
    // before the reload connects again by itself.
    // A rented machine the account holds is loaded on any of its devices (user, 2026-12-12: close the browser here, open the
    // phone, and the servers are still connected).
    void findCompanion(1500).then((found) => {
      if (found && (companionWanted() || companionLink().where === 'vast') && companionLink().hasFace && !companionLink().face) void wakeFace().catch(() => {})
    })
  }, [])

  // The live voice model on a rented machine takes minutes to load after the face: look again until it is ready.
  const duplexLoading = !!link.found && !!link.duplex && link.duplex.chosen !== 'none' && !link.duplex.running && !/^failed/.test(link.duplex.stage ?? '')
  useEffect(() => {
    if (!duplexLoading) return
    const t = setInterval(() => void findCompanion(5000), 20000)
    return () => clearInterval(t)
  }, [duplexLoading])

  const connect = async () => {
    reconnectCompanion()
    setLooking(true)
    try {
      let found = link.found || (await findCompanion(2500))
      // No face of its own (none, or Claude Code only), and machines are rented on the site: use one nobody is using, or
      // ask before evicting (user, 2026-12-12: anyone may use any rented machine, one person at a time). The Claude Code
      // companion goes on writing the lines beside it.
      if (!off && (!found || !companionLink().hasFace) && rented === 'none' && rentalPool().machines.some((m) => m.running)) {
        if (await takeRentedMachine().catch(() => false)) found = await findCompanion(8000)
        else return
      }
      if (!found && rented === 'none') {
        setAdding(true)
        return
      }
      if (!found) found = await findCompanion(15000)
      if (found && companionLink().hasFace && !companionLink().face) await wakeFace().catch(() => {})
    } finally {
      setLooking(false)
    }
  }
  const on = !!link.face
  // A rented machine is let go as well, so it is free for the next person (the renter keeps Destroy and Keep).
  const letGo = () => {
    const rentedHere = link.where === 'vast'
    sleepFace()
    if (rentedHere) void api.releaseRental().then(() => findCompanion(1500)).catch(() => {})
  }
  const [pairing, setPairing] = useState(false) // a pairing code is in play: this computer's companion has one, or this device holds one
  // Her voice, asked once she is on: the Fish Audio voice chosen for this face, or Kokoro. A rented machine does not say.
  const [voice, setVoice] = useState<string | null>(null)
  useEffect(() => {
    if (!on) return setVoice(null)
    const read = (base: string) => fetch(`${base}/voice`, { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? (r.json() as Promise<{ chosen?: { title?: string } | null }>) : Promise.reject(new Error('no'))))
    read(HERE)
      .catch(() => read('/api/companion'))
      .then((d) => setVoice(d.chosen?.title ? `${d.chosen.title} (Fish Audio, Kokoro if it fails)` : 'Kokoro (Emma)'), () => setVoice('Kokoro (Emma)'))
  }, [on])
  // The companions this device uses and which does each job (user, 2026-12-12: "+ add a companion", "keep adding even more
  // than two"), asked of the site every half minute and after each change.
  const writers = useWriters()
  const provider = writers && firstReady(writers)
  const writerName = provider === 'codex' || provider === 'claude_code' ? LABEL[provider] : 'Writing'
  const writerIcon = provider === 'claude_code' ? 'claude' : 'spark'
  const [team, setTeam] = useState<Team | null>(null)
  const askTeam = () =>
    fetch('/api/companion/jobs')
      .then((r) => (r.ok ? (r.json() as Promise<Team>) : null))
      .then(setTeam, () => {})
  useEffect(() => {
    void askTeam()
    const t = setInterval(() => document.visibilityState === 'visible' && void askTeam(), 30000)
    return () => clearInterval(t)
  }, [on, link.where, link.found])
  const activeWriter = team?.companions.find(c => c.id === team.jobs.write)
  useEffect(() => {
    if (activeWriter) void refreshWriters()
  }, [activeWriter?.id, activeWriter?.model, activeWriter?.online, link.found])
  const chips = (team?.companions.length ?? 0) >= 1
  // A rented machine with a face that came online after the page looked (user, 2026-12-13: Practice read "Live voice: off
  // (needs a rented GPU)" with one ready, since the PC had answered first): look again, so the page talks to it, and load
  // its face. Every 20 s until the page is on it.
  const rentedOnline = !!team?.companions.some((c) => c.kind === 'rented' && c.online && c.face)
  useEffect(() => {
    if (!rentedOnline || link.where === 'vast' || companionOff()) return
    let stop = false
    const look = () =>
      void findCompanion(4000).then((found) => {
        if (!stop && found && companionLink().where === 'vast' && companionLink().hasFace && !companionLink().face) void wakeFace().catch(() => {})
      })
    look()
    const t = setInterval(look, 20000)
    return () => {
      stop = true
      clearInterval(t)
    }
  }, [rentedOnline, link.where])
  // A companion started after the page opened (user, 2026-12-22: "did not automatically pickup my make passthrough"): on a
  // computer this address is looked at every 10 s; elsewhere the half-minute list above says when one came online. Not while
  // the browser would still have to ask for local network access, and never after Disconnect.
  const teamOnline = !!team?.companions.some((c) => c.online)
  useEffect(() => {
    if (link.found || looking) return
    let stop = false
    const found = () =>
      findCompanion(4000).then((ok) => {
        if (!stop && ok && companionWanted() && companionLink().hasFace && !companionLink().face) void wakeFace().catch(() => {})
      })
    const look = async () => {
      if (document.visibilityState !== 'visible' || companionOff() || companionLink().found) return
      if (teamOnline) return void found()
      if (/iPhone|iPad|Android/i.test(navigator.userAgent)) return
      const access = await navigator.permissions?.query({ name: 'local-network-access' as PermissionName }).then((p) => p.state, () => 'granted')
      if (access && access !== 'granted') return
      const here = await fetch(`${HERE}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)
      if (here && !stop) void found()
    }
    if (teamOnline) void look()
    const t = setInterval(() => void look(), 10000)
    const back = () => void look()
    document.addEventListener('visibilitychange', back)
    return () => {
      stop = true
      clearInterval(t)
      document.removeEventListener('visibilitychange', back)
    }
  }, [link.found, teamOnline, off, looking])
  const [nowS, setNowS] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const t = setInterval(() => setNowS(Date.now() / 1000), 15000) // the rented pill's clock and cost
    return () => clearInterval(t)
  }, [])
  const [addNote, setAddNote] = useState<string | null>(null)
  const [addCode, setAddCode] = useState('')
  const pool = useRentalPool()
  // After a companion is added or a job moved: find the companion again and load the face where it now is.
  const settle = async () => {
    reconnectCompanion()
    const found = await findCompanion(8000)
    if (found && companionLink().hasFace && !companionLink().face) await wakeFace().catch(() => {})
    await askTeam()
  }
  const addWith = async (what: () => Promise<boolean | string>) => {
    setAddNote('Adding...')
    try {
      const r = await what()
      if (r === false) return setAddNote(null)
      if (typeof r === 'string') return setAddNote(r)
      setAdding(false)
      setAddNote(null)
      await settle()
    } catch (e) {
      setAddNote((e as Error).message)
    }
  }
  const claimCode = () =>
    addWith(async () => {
      const r = await fetch('/api/pair/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: addCode }) })
      const d = (await r.json().catch(() => ({}))) as { detail?: string }
      return r.ok ? (setAddCode(''), true) : (d.detail ?? 'The site refused that code.')
    })
  const giveJob = async (job: JobName, id: string) => {
    const r = await fetch('/api/companion/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job, id }) })
    if (r.ok) setTeam((await r.json()) as Team)
    if (job === 'face' && r.ok) {
      sleepFace() // the face moves: unload it here, load it where it now is
      await settle()
    }
  }
  const destroy = (name: string, id: number) => {
    if (!window.confirm(`Destroy ${name}? It stops billing and cannot be brought back.`)) return
    if (link.where === 'vast') sleepFace()
    void api.sophonStop(id).then(() => settle(), () => {})
  }
  const rentFor = async (purpose: 'interview' | 'studio') => {
    setAdding(false)
    await fetch('/api/rentals/wish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose }) }).catch(() => null)
    window.dispatchEvent(new Event('ms:rent'))
  }
  const removeCompanion = async (c: TeamMember) => {
    if (c.kind === 'rented') {
      if (link.where === 'vast') sleepFace()
      await api.releaseRental().catch(() => {})
    } else if (c.kind === 'keyed') {
      await fetch('/api/companion/key', { method: 'DELETE' })
    } else if (c.kind === 'paired') {
      await fetch('/api/pair/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ only: 'pair', id: c.id.slice(5) }) })
    } else {
      await fetch('/api/companion/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pc: false }) })
    }
    await settle()
  }
  const busy = looking || link.waking
  const tone = on ? 'live' : pairing && !busy ? 'pairing' : (link.found && !link.hasFace && !busy) ? 'live' : busy ? 'working' : link.found ? 'idle' : ''
  const state = on ? (link.where === 'vast' ? 'Companion on (rented machine)' : 'Companion on') : pairing && !busy ? 'Pairing on' : link.waking ? 'Loading the interviewer...' : looking ? 'Looking...' : link.found && !link.hasFace ? 'Text companion connected' : ''
  return (
    <div className={`rental-box companion-box ${on || busy || state ? '' : 'empty'} ${pairing ? 'is-pairing' : ''} ${open ? 'open' : ''} ${adding ? 'adding' : ''} ${chips ? 'has-chips' : ''}`} tabIndex={0} ref={boxRef}>
      {chips && team && (
        // Headed COMPANION (user, 2026-12-13); one pill a companion, naming the jobs it does now. A tap opens its details
        // card, which holds Disconnect and, for a rented one, its time, cost, Keep and Destroy.
        <span className="chip-group">
          <span className="chip-row">
        {team.companions.map((c) => {
          const m = c.kind === 'rented' ? pool.machines.find((p) => `rental:${p.id}` === c.id) : undefined
          const r = m?.rental
          return (
            <span key={c.id} className={`companion-chip ${c.kind} ${peek === c.id ? 'peek' : ''}`}>
              {/* Hover (a tap on a phone) shows this companion's own details only; settings stay behind the gear (user, 2026-12-13). */}
              <button type="button" className="chip-main" aria-expanded={peek === c.id} aria-label={`${c.name}: details`} onClick={() => (close(), setAdding(false), setPeek(peek === c.id ? null : c.id))}>
                {/* Its kind as an icon, green while it answers, grey when not, amber while the live voice loads. */}
                <span className={`chip-kind ${!c.online ? 'off' : c.kind === 'rented' && duplexLoading ? 'working' : 'on'}`} role="img" aria-label={`${shortName(c)}${c.online ? '' : ', not answering'}`} title={`${c.kind === 'rented' ? 'Rented GPU in the cloud' : c.kind === 'pc' ? 'This PC' : c.kind === 'keyed' ? 'Account key companion' : 'A companion paired by code'}: ${!c.online ? 'not answering' : c.kind === 'rented' && duplexLoading ? 'live voice still loading' : 'connected'}`}>
                  <Icon name={c.kind === 'rented' ? 'cloud' : c.kind === 'pc' ? 'pc' : 'link'} />
                </span>
                {/* Text: Claude Code only, no face or voice (make text); Full: face and voice too (user, 2026-12-13). */}
                {c.online && c.purpose?.purpose === 'studio' ? (
                  <span className="chip-tier studio" title="Used for splat training: no face or voice here">Studio</span>
                ) : c.online && (
                  <span className={`chip-tier ${c.face ? 'full' : 'text'}`} title={c.face ? 'Full companion with a moving face and voice' : 'Text companion without a moving face'}>
                    {c.face ? 'Full' : 'Text'}
                  </span>
                )}
                {/* Its jobs in words where the header has room, as icons where it has not (user, 2026-12-13). */}
                <span className="chip-jobs">{jobsOf(team, c, writerName) || 'idle'}</span>
                {/* Each small icon says what it is on hover (user, 2026-12-13). */}
                <span className="chip-icons">
                  {team.jobs.write === c.id && c.writes && (
                    <span className="claude-mark" title={writerName === 'Writing' ? 'Companion writer' : writerName}>
                      <Icon name={writerIcon} />
                    </span>
                  )}
                  {team.jobs.hear === c.id && (
                    <span title="Transcription (Whisper) runs here">
                      <Icon name="mic" />
                    </span>
                  )}
                  {team.jobs.face === c.id && c.face && (
                    <>
                      <span title="The interviewer's moving face comes from here">
                        <Icon name="profile" />
                      </span>
                      <span title={c.kind === 'rented' ? "The interviewer's voice and the live voice come from here" : "The interviewer's voice comes from here"}>
                        <Icon name="sound" />
                      </span>
                    </>
                  )}
                </span>
                {r && (
                  <span className="chip-clock" title={`Running ${clock(nowS - r.started_at)}, ${usd(((nowS - r.started_at) / 3600) * r.dph)} of the ${usd(r.budget_usd, 0)} cap at ${usd(r.dph)}/h`}>
                    {clock(nowS - r.started_at)} <span className="chip-money">{usd(((nowS - r.started_at) / 3600) * r.dph)}</span>
                  </span>
                )}
              </button>
              <span className={`chip-pop pop-card ${c.kind}`} role="group" aria-label={`${c.name}: details`}>
                {/* A small card (user, 2026-12-13: "graphical and fun"): who it is, what it does as tokens, the numbers as tiles. */}
                <span className="pop-hero">
                  <span className={`pop-badge ${c.online ? 'on' : 'off'}`} aria-hidden="true">
                    <Icon name={c.kind === 'rented' ? 'cloud' : c.kind === 'pc' ? 'pc' : 'link'} />
                  </span>
                  <span className="pop-title">
                    <strong>{c.name}</strong>
                    <span className={`pop-state ${c.online ? 'on' : 'off'}`}>
                      <span className="pop-dot" />
                      {c.online ? (m?.activity && m.activity !== 'idle' ? m.activity : 'connected') : 'not answering'}
                    </span>
                  </span>
                  {c.online && (c.purpose?.purpose === 'studio' ? <span className="chip-tier studio">Studio</span> : <span className={`chip-tier ${c.face ? 'full' : 'text'}`}>{c.face ? 'Full' : 'Text'}</span>)}
                </span>
                <span className="pop-jobs" aria-label="What it does">
                  {(
                    [
                      [writerIcon, 'Writes', team.jobs.write === c.id && !!c.writes, !!c.writes],
                      // A machine set to splat training (Studio) hears nothing: it has no Whisper (user, 2026-12-13).
                      ['mic', 'Hears', team.jobs.hear === c.id && c.purpose?.purpose !== 'studio', c.online && c.purpose?.purpose !== 'studio'],
                      ['profile', 'Face', team.jobs.face === c.id && !!c.face, !!c.face],
                      ['sound', 'Voice', team.jobs.face === c.id && !!c.face, !!c.face],
                      ...(c.kind === 'rented' ? [['interview', 'Live voice', team.jobs.face === c.id && !!c.face, !!c.face] as const] : []),
                      ...(c.splat ? [['profile', 'Splats', team.jobs.splat === c.id, true] as const] : []),
                    ] as const
                  ).map(([icon, word, doing, can]) => (
                    <span key={word} className={`pop-job ${doing ? 'doing' : can ? 'can' : 'cannot'}`} title={doing ? `${word}: doing it now` : can ? `${word}: could, another companion does it now` : `${word}: not on this one`}>
                      <Icon name={icon} />
                      {word}
                    </span>
                  ))}
                </span>
                {r && (
                  <span className="pop-tiles">
                    <span className="pop-tile">
                      <span className="pop-tile-label">Running</span>
                      <span className="pop-tile-big">{clock(nowS - r.started_at)}</span>
                    </span>
                    <span className="pop-tile">
                      <span className="pop-tile-label">Cost</span>
                      <span className="pop-tile-big">{usd(((nowS - r.started_at) / 3600) * r.dph)}</span>
                      <span className="pop-meter" title={`of the ${usd(r.budget_usd, 0)} cap`}>
                        <span style={{ width: `${Math.min(100, ((((nowS - r.started_at) / 3600) * r.dph) / Math.max(0.01, r.budget_usd)) * 100)}%` }} />
                      </span>
                      <span className="pop-tile-small">of {usd(r.budget_usd, 0)}, {usd(r.dph)}/h</span>
                    </span>
                    <span className="pop-tile">
                      <span className="pop-tile-label">When idle</span>
                      <span className="pop-tile-big">{r.keep ? 'kept on' : r.idle_destroy_in_s != null ? `${Math.ceil(r.idle_destroy_in_s / 60)} min` : '15 min'}</span>
                      <span className="pop-tile-small">{r.keep ? 'until the cap' : 'then destroyed'}</span>
                    </span>
                    <span className="pop-tile">
                      <span className="pop-tile-label">Where</span>
                      <span className="pop-tile-big pop-where">{(r.location || 'unknown').replace(/,\s*[A-Z]{2}$/, '')}</span>
                      <span className="pop-tile-small">{/,\s*([A-Z]{2})$/.exec(r.location || '')?.[1] ?? ''}</span>
                    </span>
                  </span>
                )}
                {/* What the card is for (user, 2026-12-13): Interview (face, live voice) or Studio (splat training). */}
                {c.kind === 'rented' && m && c.online && <MachineUse c={c} id={m.id} canChange={!!m.can_destroy} onChanged={() => (reconnectCompanion(), void askTeam())} />}
                <dl className="pop-rows">
                  {c.kind === 'rented' && c.purpose?.purpose !== 'studio' && (
                    <>
                      <dt>Live voice</dt>
                      <dd>{duplexText(c.duplex ?? (link.where === 'vast' ? link.duplex : null))}</dd>
                    </>
                  )}
                  {c.voice?.name && (
                    <>
                      <dt>Voice</dt>
                      <dd>{c.voice.name + (c.voice.cloned ? ' (cloned)' : '')}</dd>
                    </>
                  )}
                  {c.writes && (
                    <>
                      <dt>Writes with</dt>
                      <dd>
                        <WritesWith />
                      </dd>
                    </>
                  )}
                  {c.via && (
                    <>
                      <dt>Reached by</dt>
                      <dd className="chip-via">{c.via}</dd>
                    </>
                  )}
                </dl>
                {/* Keep it on sits with the machine, just above Destroy (user, 2026-12-13). */}
                {m?.can_destroy && r && (
                  <label className="pop-keep">
                    <input type="checkbox" checked={!!r.keep} onChange={(e) => void api.sophonKeep(e.target.checked, m.id).then(() => askTeam())} />
                    <span>Keep the GPU on when idle</span>
                    <InfoTip label="About keeping the GPU on">
                      <p>Normally a rented machine is destroyed after 15 minutes with nobody using it, so it stops billing.</p>
                      <p>Ticked, it stays on while idle. It is still destroyed at the {usd(r.budget_usd, 0)} cap, if its price changes, or by Destroy.</p>
                    </InfoTip>
                  </label>
                )}
                {/* Disconnect and Destroy live here, not on the pill (user, 2026-12-13: on an iPhone a tap meant for the small
                    pill landed on its Disconnect beside it). The whole pill opens this. */}
                <span className="chip-actions">
                  <button type="button" className="chip-act" onClick={() => (setPeek(null), void removeCompanion(c))}
                    title={c.kind === 'rented' ? 'Let go of the rented machine so someone else may use it (it keeps running and billing)' : c.kind === 'pc' ? 'Stop using this PC for these jobs' : c.kind === 'keyed' ? 'Revoke the companion key' : 'Let go of the paired companion'}>
                    <Icon name="power" /> {c.kind === 'keyed' ? 'Revoke key' : 'Disconnect'}
                  </button>
                  {m?.can_destroy && (
                    <button type="button" className="chip-act danger" onClick={() => (setPeek(null), destroy(c.name, m.id))} title={`Stops billing (${usd(r?.dph)}/h); the machine is gone for good`}>
                      <Icon name="trash" /> Destroy
                    </button>
                  )}
                </span>
              </span>
            </span>
          )
        })}
          </span>
        </span>
      )}
      {state && !chips && (
        <>
          <span className={`rental-dot ${tone}`} aria-hidden="true" />
          {/* A phone has no room for the words: it shows this short form after the dot instead. */}
          <span className="companion-state" role="status" data-short={on ? 'On' : pairing && !busy ? 'Pairing' : ''}>{state}</span>
          {!pairing && !on && !busy && link.found && !link.hasFace && (
            <span className="claude-mark" title="Text companion connected" aria-hidden="true">
              <Icon name={writerIcon} />
            </span>
          )}
        </>
      )}
      {on && !chips && (
        <button className="companion-off" onClick={letGo} aria-label="Disconnect" title={link.where === 'vast' ? 'Disconnect: let go of the rented machine so someone else may use it' : 'Disconnect: unload the face and free the graphics memory'}>
          <span className="btn-text">Disconnect</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="power" /></span>
        </button>
      )}
      {!on && !busy && link.found && !link.hasFace && !chips && (
        <button className="companion-off" onClick={disconnectCompanion} aria-label="Disconnect" title="Disconnect this device from the text companion">
          <span className="btn-text">Disconnect</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="power" /></span>
        </button>
      )}
      {!busy && (off || (!on && link.hasFace && !chips)) && (
        <button className="rental-rent companion-connect" disabled={!off && rented === 'setting-up'} title={off ? 'Use the companion on this device again' : rented === 'setting-up' ? 'The rented machine is still setting up. Connect when it is ready.' : rented === 'ready' ? 'Connects to the rented machine: the voice and face come from there.' : undefined} onClick={() => void connect()} aria-label="Connect companion">
          <span className="btn-text">Connect companion</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="plug" /></span>
        </button>
      )}
      {gpu}
      {!busy && (
        <button
          className={`companion-add ${!link.found && !spare ? 'rental-rent' : ''}`}
          aria-label="Add a companion"
          aria-expanded={adding}
          title="Add a companion with an account key or connect to a rented GPU"
          onClick={() => (setAdding(!adding), setOpen(false), setAddNote(null))}
        >
          <span className="add-plus" aria-hidden="true">+</span>
          {!link.found && <span className="btn-text">Add companion</span>}
        </button>
      )}
      {addFade.mounted && (
        <div className={`add-pop pop-fades${addFade.shown && adding ? ' is-shown' : ''}`} role="dialog" aria-label="Add a companion">
          <div className="companion-heading-row">
            <strong className="companion-heading">Add a companion</strong>
            <button type="button" className="link companion-close" onClick={() => setAdding(false)}>
              Close
            </button>
          </div>
          {adding && <KeyCompanionSetup onChange={(issued) => {
            if (issued) reconnectCompanion()
            void askTeam()
            void refreshWriters()
          }} />}
          {team?.pc_off && (
            <button type="button" onClick={() => void addWith(async () => (await fetch('/api/companion/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pc: true }) })).ok)}>
              Use this PC again
            </button>
          )}
          <strong>Rented GPUs</strong>
          {pool.machines.filter((m) => m.running).length ? (
            <ul className="add-list">
              {pool.machines
                .filter((m) => m.running)
                .map((m) => (
                  <li key={m.id}>
                    <button type="button" disabled={m.held_by_me} onClick={() => void addWith(() => takeRentedMachine(m.id))}>
                      {machineName(m)}
                    </button>
                    <span className="muted">{m.held_by_me ? 'yours here' : m.in_use ? 'in use (asks first)' : 'free'}</span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="muted">None running.</p>
          )}
          {/* Renting starts here (user, 2026-12-13: "Rent GPU should be inside (+)"); the dialog is RentalHud's. */}
          {/* Renting leaves this PC's face alone (user, 2026-12-13: "it shouldnt unload"): each job has its own machine
              (`jobs:<holder>`), and a machine rented for splat training never takes the face. */}
          {/* Two ways (user, 2026-12-13): for interviews (face, live voice) or for splat training. The choice is kept on the
              site for the next rental (/api/rentals/wish) and the rent dialog does the rest; it can be switched later. */}
          <span className="add-rent-row">
            <button type="button" className="add-rent" title="Rent a GPU server for the moving face and the live voice" onClick={() => void rentFor('interview')}>
              <Icon name="server" /> Rent a GPU for interviews
            </button>
            <button type="button" className="add-rent" title="Rent a GPU server for splat training (Interviewer tab, Generate)" onClick={() => void rentFor('studio')}>
              <Icon name="server" /> Rent a GPU for splat training
            </button>
          </span>
          <strong>Legacy pairing code</strong>
          <form
            className="pair-enter"
            onSubmit={(e) => {
              e.preventDefault()
              void claimCode()
            }}
          >
            <input value={addCode} onChange={(e) => setAddCode(e.target.value.toUpperCase())} placeholder="Code from the companion" aria-label="Pairing code" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={12} />
            <button type="submit" disabled={addCode.replace(/[^A-Za-z0-9]/g, '').length !== 8}>
              Add
            </button>
          </form>
          {addNote && <p role="status">{addNote}</p>}
        </div>
      )}
      <button className="rental-gear" aria-label="Companion settings" aria-expanded={open} title="Companion settings" onClick={() => (setPeek(null), setAdding(false), open ? close() : setOpen(true))}>
        <Icon name="settings" />
      </button>
      <div className="rental-pop companion-pop" role="tooltip">
        <div className="companion-heading-row">
          <strong className="companion-heading">Companion settings</strong>
          <button type="button" className="link companion-close" onClick={(e) => (e.stopPropagation(), close())}>
            Close
          </button>
        </div>
        <WritersPanel />
        <VoicesPanel />
        <PairBox onState={setPairing} />
        {team && team.companions.length > 0 && (
          <>
            <strong>Who does what</strong>
            {/* User, 2026-12-13: the list of switches was confusing. Now one sentence, then a grid: a row a job, a column a
                companion, one dot a row (a tap moves the job); a dash where that companion cannot do it. */}
            <p className="who-does">{sentence(team)}</p>
            {team.companions.length > 1 && (
              <table className="job-grid">
                <thead>
                  <tr>
                    <th />
                    {team.companions.map((c) => (
                      <th key={c.id} title={c.name}>
                        {shortName(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {JOB_ROWS.map(([job, label]) => (
                    <tr key={job}>
                      <th scope="row">{label}</th>
                      {team.companions.map((c) => (
                        <td key={c.id}>
                          {can(c, job) ? (
                            <input type="radio" name={`job-${job}`} checked={team.jobs[job] === c.id} onChange={() => void giveJob(job, c.id)} aria-label={`${label}: ${c.name}`} />
                          ) : (
                            <span className="muted" title={whyNot(c, job)}>-</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {on && (
              // Two lines (user, 2026-12-13): the live voice first, then the voice used when it is not.
              <p className="muted voice-lines">
                Live voice: {duplexText(link.duplex)}
                <br />
                Fallback voice: {voice ?? 'Kokoro (Emma)'}
              </p>
            )}
          </>
        )}
        <form
          className="companion-address"
          onSubmit={(e) => {
            e.preventDefault()
            if (saveCompanionAddress(address)) location.reload()
            else setBadAddress(true)
          }}
        >
          <span className="setting-label">
            <b>Companion address</b>
            <InfoTip label="About the companion address">
              <p>Where this browser looks for a companion running on the same computer (or on its home network). The page talks to it directly, which is quicker than going through the site.</p>
              <p>It is used when this browser opens the site on the computer that runs the companion. A phone or another device never uses it: it reaches companions through the site's tunnels.</p>
              <p>Change it only when the companion was started on another port (<code>--port 8767</code>) or another computer on this network. Default: {DEFAULT_HERE}.</p>
            </InfoTip>
          </span>
          <input aria-label="Companion address" value={address} onChange={(e) => (setAddress(e.target.value), setBadAddress(false))} placeholder={DEFAULT_HERE} spellCheck={false} autoCapitalize="off" />
          <span className="address-buttons">
            <button type="submit" disabled={address.trim() === HERE}>
              Save
            </button>
            <button type="button" className="link" disabled={HERE === DEFAULT_HERE && address.trim() === DEFAULT_HERE} onClick={() => (setAddress(DEFAULT_HERE), setBadAddress(false), saveCompanionAddress(DEFAULT_HERE) && HERE !== DEFAULT_HERE && location.reload())}>
              Default
            </button>
          </span>
          {badAddress && <p className="error" role="alert">Write it as http://address:port, for example {DEFAULT_HERE}.</p>}
        </form>
        <div className="companion-sync">
          <span className="setting-label">
            <b>Lip sync</b>
            <InfoTip label="About lip sync">
              <p>Moves the face's mouth earlier or later against the voice, on this device only, 40 ms a tap.</p>
              <p>Use it when the lips visibly lead or trail the words (a slow phone or Bluetooth headphones add delay). 0 is the usual setting.</p>
            </InfoTip>
          </span>
          <span className="sync-stepper">
            <button type="button" onClick={() => nudge(-40)} aria-label="Mouth earlier" title="Mouth earlier">
              -
            </button>
            <span>{sync > 0 ? `+${sync}` : sync} ms</span>
            <button type="button" onClick={() => nudge(40)} aria-label="Mouth later" title="Mouth later">
              +
            </button>
          </span>
        </div>
        {link.note && <p className="error" role="alert">{link.note}</p>}
      </div>
    </div>
  )
}

type JobName = 'write' | 'hear' | 'face' | 'splat'
type TeamMember = {
  id: string; kind: 'pc' | 'paired' | 'rented' | 'keyed'; passthrough?: boolean; name: string; short?: string; via?: string | null; online: boolean; face: boolean | null; writes: boolean | null; model: string | null
  duplex?: { chosen?: string; running?: boolean; stage?: string } | null // its own live voice (the site asks each one)
  voice?: { name?: string; cloned?: boolean } | null
  splat?: { running?: boolean; gpu?: string; busy?: [string, string] | null; waiting?: unknown } | null // can train splats (Splat Studio there)
  purpose?: MachinePurpose | null // a rented machine: what its card is for (machinepurpose.ts on the site)
}
type MachinePurpose = {
  purpose: 'interview' | 'studio'; face: boolean; duplex: boolean; reported?: boolean; live?: { running?: boolean; stage?: string | null } | null
  gpu?: { total_gb: number; used_gb: number; free_gb: number } | null; face_loaded?: boolean
  splat?: { state: string; detail?: string } | null; training?: [string, string] | null
}
type Team = { companions: TeamMember[]; jobs: Record<JobName, string | null>; pc_off?: boolean }
const JOB_ROWS: [JobName, string][] = [
  ['write', 'Writes the lines'],
  ['hear', 'Transcription'],
  ['face', 'Face and voice'],
  ['splat', 'Splat training'],
]
/** Why a companion cannot take a job, for the dash's hover text. */
const whyNot = (c: TeamMember, job: JobName) =>
  !c.online ? 'Not answering' : job === 'hear' && studio(c) ? 'Set to splat training: no hearing there' : job === 'splat' ? 'Splat Studio is not set up there' : job === 'write' ? (c.kind === 'rented' ? 'Writing runs on a home computer' : 'No writer is running there') : 'This companion has no face'
const NAMES: Record<TeamMember['kind'], string> = { pc: 'The PC', paired: 'The paired companion', rented: 'The rented GPU', keyed: 'The keyed companion' }
/** One plain sentence: who does each job, e.g. "The PC writes the lines and transcribes. The rented GPU gives the face and voice." */
function sentence(t: Team): string {
  const by = (job: JobName) => t.companions.find((c) => c.id === t.jobs[job])
  const parts = t.companions
    .map((c) => {
      const does = [by('write') === c && c.writes ? 'writes the lines' : '', by('hear') === c ? 'transcribes' : '', by('face') === c && c.face ? 'gives the face and voice' : '', by('splat') === c && c.splat ? 'trains splats' : ''].filter(Boolean)
      const name = c.kind === 'pc' ? NAMES.pc : c.name || NAMES[c.kind]
      return does.length ? `${name} ${does.length > 1 ? `${does.slice(0, -1).join(', ')} and ${does.at(-1)}` : does[0]}.` : `${name} is connected but idle.`
    })
  if (!by('write')?.writes) parts.push("The site's free model writes the lines.")
  if (!by('face')?.face) parts.push('The face is a still picture.')
  return parts.join(' ')
}
/** Whether this companion can take the job: lines need Claude Code (never a rented machine), the face needs a face. */
// A machine set to splat training (Studio) hears nothing (user, 2026-12-13: its Hears showed as possible).
const studio = (c: TeamMember) => (c as { purpose?: { purpose?: string } | null }).purpose?.purpose === 'studio'
const can = (c: TeamMember, job: JobName) => c.online && (job === 'write' ? c.kind !== 'rented' && !!c.writes : job === 'face' ? !!c.face : job === 'splat' ? !!c.splat : job === 'hear' ? !studio(c) && !c.passthrough : true)
const shortName = (c: TeamMember) => c.short || (c.kind === 'rented' ? 'GPU' : c.kind === 'pc' ? 'PC' : c.name.replace('Paired companion', 'Paired'))
const jobsOf = (t: Team, c: TeamMember, writerName: string) =>
  [t.jobs.write === c.id && c.writes ? writerName : '', t.jobs.hear === c.id ? 'hearing' : '', t.jobs.face === c.id && c.face ? (c.kind === 'rented' ? 'face, voice, live voice' : 'face, voice') : '', t.jobs.splat === c.id && c.splat ? 'splats' : '']
    .filter(Boolean)
    .join(', ')

/** POST to the site; the answer's JSON, with `status`. */
async function post(path: string, body: unknown): Promise<Record<string, unknown> & { status: number }> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ...((await r.json().catch(() => ({}))) as Record<string, unknown>), status: r.status }
}

/**
 * A rented GPU's use (user, 2026-12-13: "enable/disable face/voice in the gpu. disabling frees it for other things ... assign
 * gpu for training splat ... or face and duplex voice"): Interview or Studio, the face and live voice switches, the card's
 * memory, and Update this machine. The renter or the administrator changes them; others see them.
 */
function MachineUse({ c, id, canChange, onChanged }: { c: TeamMember; id: number; canChange: boolean; onChanged: () => void }) {
  const p = c.purpose
  const [note, setNote] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  if (!p) return null
  const studio = p.purpose === 'studio'
  const change = async (wish: Partial<Pick<MachinePurpose, 'purpose' | 'face' | 'duplex'>>, force = false) => {
    setWorking(true)
    setNote(wish.purpose === 'studio' ? 'Switching to Studio: the face and the live voice leave the card...' : wish.purpose === 'interview' ? 'Switching to Interview: the face loads (about a minute)...' : 'Changing...')
    try {
      const r = await post('/api/rentals/purpose', { id, ...wish, force })
      if (r.status === 409 && r.training) {
        if (window.confirm(`Splat training is running there (${String(r.training)}). Switching pauses it; it resumes from its last checkpoint when switched back to Studio. Switch now?`)) return void (await change(wish, true))
        return setNote(null)
      }
      if (r.status >= 400) return setNote(String(r.detail ?? 'The site refused.'))
      const freed = ((r.state as { freed?: string[] } | undefined)?.freed ?? []).join(', ')
      setNote(r.old ? `This machine ran older software: it is being updated (${String((r.update as { detail?: string } | undefined)?.detail ?? 'a few minutes')}) and switches when it is back.` : r.pending ? 'Kept: the machine switches when it answers again.' : freed ? `Done. Freed: ${freed}.` : 'Done.')
      onChanged()
    } finally {
      setWorking(false)
    }
  }
  const update = async (force = false) => {
    setWorking(true)
    try {
      const r = await post('/api/rentals/update', { id, force })
      if (r.status === 409 && r.training) {
        if (window.confirm(`Splat training is running there (${String(r.training)}). Updating stops it until the machine is back (it resumes from its last checkpoint). Update now?`)) return void (await update(true))
        return
      }
      setNote(String(r.detail ?? (r.status >= 400 ? 'The site refused.' : 'Updating.')))
      onChanged()
    } finally {
      setWorking(false)
    }
  }
  const g = p.gpu
  const live = p.live ?? null
  const splatState = p.splat?.state === 'ready' ? 'ready' : p.splat?.state === 'unpacking' ? p.splat.detail || 'unpacking' : p.splat?.state === 'failed' ? `failed: ${p.splat.detail ?? ''}` : p.splat?.state === 'unavailable' ? 'not available (no splat packs on the site)' : 'set up when switched to Studio'
  return (
    <div className="machine-use">
      <div className="machine-use-row">
        <span className="pop-tile-label">Used for</span>
        <span className="seg" role="radiogroup" aria-label="Used for">
          {(['interview', 'studio'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={p.purpose === k} className={p.purpose === k ? 'on' : ''} disabled={!canChange || working || p.purpose === k} onClick={() => void change({ purpose: k })}
              title={k === 'interview' ? 'The moving face, its voice and the live voice' : 'Splat training (Interviewer tab, Generate): the face and live voice leave the card'}>
              {k === 'interview' ? 'Interview' : 'Studio'}
            </button>
          ))}
        </span>
      </div>
      {!studio && (
        <div className="machine-use-switches">
          <label title="Off: the face leaves the card at once and the next companion gives it (or the still picture)">
            <input type="checkbox" checked={p.face} disabled={!canChange || working || !p.reported} onChange={(e) => void change({ face: e.target.checked })} /> Face
          </label>
          <label title="Off: the live (full-duplex) voice model leaves the card at once">
            <input type="checkbox" checked={p.duplex} disabled={!canChange || working || !p.reported} onChange={(e) => void change({ duplex: e.target.checked })} /> Live voice
          </label>
        </div>
      )}
      {g && (
        <div className="machine-mem" title={`${g.used_gb} of ${g.total_gb} GB of the card's memory in use`}>
          <span className="pop-meter">
            <span style={{ width: `${Math.min(100, (g.used_gb / Math.max(1, g.total_gb)) * 100)}%` }} />
          </span>
          <span className="pop-tile-small">{g.used_gb} GB in use, {g.free_gb} GB free</span>
        </div>
      )}
      {studio && (
        <p className="pop-tile-small">
          Splat training: {splatState}
          {p.training ? `; training ${p.training[0]} (${p.training[1]})` : ''}. New clips are made on the PC.
        </p>
      )}
      {!studio && live?.stage && <p className="pop-tile-small">Live voice: {live.stage}</p>}
      {!p.reported && <p className="pop-tile-small">This machine runs older software: Update it to use these switches.</p>}
      {canChange && (
        <button type="button" className="chip-act" disabled={working} onClick={() => void update()} title="Fetches the newest MidSentence code on the machine and starts its companion again (about a minute; older machines restart, a few minutes)">
          <Icon name="retry" /> Update this machine
        </button>
      )}
      {note && <p className="pop-tile-small" role="status">{note}</p>}
    </div>
  )
}
