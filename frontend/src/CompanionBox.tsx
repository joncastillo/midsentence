import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icons'
import { PairBox } from './PairBox'
import { browserVoiceWanted, setBrowserVoice } from './practice/kokoroVoice'
import { chosenDeviceVoice, deviceVoices, setDeviceVoice } from './practice/speak'
import { api, clock, usd } from './api'
import { machineName, rentalPool, takeRentedMachine, useRentalPool, useRented } from './RentalHud'
import { companionLink, companionOff, duplexText, companionWanted, disconnectCompanion, reconnectCompanion, DEFAULT_HERE, findCompanion, HERE, launchCompanion, saveCompanionAddress, sleepFace, useCompanion, wakeFace } from './interview/companion'

/**
 * The header's switch for the companion: the program that gives her a moving face and her own voice. It runs on the
 * owner's PC, or on a machine rented from the site (then the site writes her lines); never both at once. Connected once
 * here, she is used by Practice and by the mock interview alike, and stays loaded while you move between them.
 */
/** `gpu`: the rented GPU's box while it sets up, shown just before (+) (user, 2026-12-13). */
/** The one line that installs and starts a companion on a computer (user, 2026-12-13), for that computer's system. */
function InstallLine() {
  const windows = /Windows/i.test(navigator.userAgent)
  const [os, setOs] = useState<'win' | 'unix'>(windows ? 'win' : 'unix')
  const [copied, setCopied] = useState(false)
  const base = location.origin
  const line = os === 'win' ? `powershell -ExecutionPolicy Bypass -c "irm ${base}/install/companion.ps1 | iex"` : `curl -fsSL ${base}/install/companion.sh | sh`
  return (
    <div className="install-line">
      <div className="install-os" role="tablist" aria-label="System">
        <button type="button" role="tab" aria-selected={os === 'win'} className={os === 'win' ? 'on' : ''} onClick={() => setOs('win')}>Windows</button>
        <button type="button" role="tab" aria-selected={os === 'unix'} className={os === 'unix' ? 'on' : ''} onClick={() => setOs('unix')}>Mac or Linux</button>
      </div>
      <code className="install-command">{line}</code>
      <button type="button" onClick={() => void navigator.clipboard.writeText(line).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)))}>
        {copied ? 'Copied' : 'Copy'}
      </button>
      <p className="muted">
        Paste into {os === 'win' ? 'PowerShell' : 'a terminal'} on that computer. It downloads what it needs into a MidSentence folder and starts with a pairing code; this site
        open on that computer connects by itself. Claude Code writes there when it is installed; hearing and the voice run on the processor; the face needs a rented GPU.
      </p>
    </div>
  )
}

export function CompanionBox({ gpu }: { gpu?: React.ReactNode } = {}) {
  const link = useCompanion()
  const rented = useRented()
  // A rented machine is running that this device does not use yet: Connect takes it, even with a Claude-Code-only
  // companion found (user, 2026-12-12: "how do i connect if the companion is code mode?").
  const spare = useRentalPool().machines.some((m) => m.running && !m.held_by_me)
  const [looking, setLooking] = useState(false)
  const [address, setAddress] = useState(HERE)
  const [badAddress, setBadAddress] = useState(false)
  const [ownVoice, setOwnVoice] = useState(browserVoiceWanted)
  // The device's own voice, the last resort (user, 2026-12-12): chosen here, else the best English one it has.
  const [voices, setVoices] = useState(deviceVoices)
  const [deviceVoice, setDeviceVoiceNow] = useState(chosenDeviceVoice)
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return
    const fill = () => setVoices(deviceVoices())
    speechSynthesis.addEventListener('voiceschanged', fill) // some browsers fill the list late
    fill()
    return () => speechSynthesis.removeEventListener('voiceschanged', fill)
  }, [])
  const [sync, setSync] = useState(() => Number(localStorage.getItem('midsentence_lipsync_ms') ?? 0) || 0)
  const nudge = (by: number) => {
    const v = Math.max(-400, Math.min(400, sync + by))
    setSync(v)
    localStorage.setItem('midsentence_lipsync_ms', String(v))
  }
  const [open, setOpen] = useState(false) // pinned open by the button: a phone has no hover
  const [adding, setAdding] = useState(false) // the Add a companion panel
  const [peek, setPeek] = useState<string | null>(null) // the pill whose details a tap opened (a phone has no hover)
  const boxRef = useRef<HTMLDivElement>(null)
  // A tap anywhere outside the box closes it (user, 2026-12-12: on an iPhone the panel could not be closed).
  useEffect(() => {
    if (!open && !adding && !peek) return
    const away = (e: Event) => {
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
      if ((!found || !companionLink().hasFace) && rented === 'none' && rentalPool().machines.some((m) => m.running)) {
        if (await takeRentedMachine().catch(() => false)) found = await findCompanion(8000)
        else return
      }
      if (!found && rented === 'none') {
        // Not running: ask Windows to start it (works where the midsentence:// link is registered), then keep looking.
        launchCompanion()
        for (let i = 0; i < 20 && !found; i++) {
          await new Promise((r) => setTimeout(r, 1500))
          found = await findCompanion(1500)
        }
      }
      // A last, long look: the browser may still be asking whether this site may reach the computer. This one explains a failure.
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
  const [chosen, setChosen] = useState(() => (localStorage.getItem('ms.talk.model') ?? '').replace(/^code:/, '')) // the Claude Code model for her lines and the scoring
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
  const cap = (m: string) => m.replace(/^./, (c) => c.toUpperCase())
  // The companions this device uses and which does each job (user, 2026-12-12: "+ add a companion", "keep adding even more
  // than two"), asked of the site every half minute and after each change.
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
  const removeCompanion = async (c: TeamMember) => {
    if (c.kind === 'rented') {
      if (link.where === 'vast') sleepFace()
      await api.releaseRental().catch(() => {})
    } else if (c.kind === 'paired') {
      await fetch('/api/pair/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ only: 'pair', id: c.id.slice(5) }) })
    } else {
      await fetch('/api/companion/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pc: false }) })
    }
    await settle()
  }
  const busy = looking || link.waking
  const tone = on ? 'live' : pairing && !busy ? 'pairing' : (link.found && !link.hasFace && !busy) ? 'live' : busy ? 'working' : link.found ? 'idle' : ''
  const state = on ? (link.where === 'vast' ? 'Companion on (rented machine)' : 'Companion on') : pairing && !busy ? 'Pairing on' : link.waking ? 'Loading the interviewer...' : looking ? 'Looking...' : link.found && !link.hasFace ? 'Claude Code connected' : ''
  return (
    <div className={`rental-box companion-box ${on || busy || state ? '' : 'empty'} ${pairing ? 'is-pairing' : ''} ${open ? 'open' : ''} ${adding ? 'adding' : ''} ${chips ? 'has-chips' : ''}`} tabIndex={0} ref={boxRef}>
      {chips && team && (
        // Headed COMPANION (user, 2026-12-13); one pill a companion, naming the jobs it does now; a tap opens Companion settings, where each job can move. Each has
        // its own red disconnect; the rented one also its time, cost and Destroy (user, 2026-12-12).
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
                <span className={`chip-kind ${!c.online ? 'off' : c.kind === 'rented' && duplexLoading ? 'working' : 'on'}`} role="img" aria-label={`${shortName(c)}${c.online ? '' : ', not answering'}`} title={`${c.kind === 'rented' ? 'Rented GPU in the cloud' : c.kind === 'pc' ? 'This PC' : 'A companion paired by code'}: ${!c.online ? 'not answering' : c.kind === 'rented' && duplexLoading ? 'live voice still loading' : 'connected'}`}>
                  <Icon name={c.kind === 'rented' ? 'cloud' : c.kind === 'pc' ? 'pc' : 'link'} />
                </span>
                {/* Text: Claude Code only, no face or voice (make text); Full: face and voice too (user, 2026-12-13). */}
                {c.online && (
                  <span className={`chip-tier ${c.face ? 'full' : 'text'}`} title={c.face ? 'Full instance: Claude Code, the moving face and the voice' : 'Text instance: Claude Code only, with no face and no voice'}>
                    {c.face ? 'Full' : 'Text'}
                  </span>
                )}
                {/* Its jobs in words where the header has room, as icons where it has not (user, 2026-12-13). */}
                <span className="chip-jobs">{jobsOf(team, c) || 'idle'}</span>
                {/* Each small icon says what it is on hover (user, 2026-12-13). */}
                <span className="chip-icons">
                  {team.jobs.write === c.id && c.writes && (
                    <span className="claude-mark" title="Claude Code writes the interviewer's lines and scores answers here">
                      <Icon name="claude" />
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
              <span className="chip-pop" role="group" aria-label={`${c.name}: details`}>
                <strong>{c.name}</strong>
                <span className="muted">{c.online ? 'Connected' : 'Not answering'}</span>
                <dl>
                  {c.online && (
                    <>
                      <dt>Instance</dt>
                      <dd>{c.face ? 'Full: Claude Code, face and voice' : 'Text: Claude Code only'}</dd>
                    </>
                  )}
                  {c.kind === 'rented' && (
                    <>
                      <dt>Status</dt>
                      <dd>{m?.activity ?? (c.online ? 'ready' : 'not answering')}</dd>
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
                  {r && (
                    <>
                      <dt>Where</dt>
                      <dd>{r.location || 'unknown'}</dd>
                      <dt>Running</dt>
                      <dd>{clock(nowS - r.started_at)}</dd>
                      <dt>Cost</dt>
                      <dd>
                        {usd(((nowS - r.started_at) / 3600) * r.dph)} of the {usd(r.budget_usd, 0)} cap, {usd(r.dph)}/h
                      </dd>
                      <dt>When idle</dt>
                      <dd>{r.keep ? 'kept running' : r.idle_destroy_in_s != null ? `destroyed in ${Math.ceil(r.idle_destroy_in_s / 60)} min` : 'destroyed after 15 min'}</dd>
                    </>
                  )}
                  <dt>Does</dt>
                  <dd>{jobsOf(team, c) || 'nothing just now'}</dd>
                  {c.writes && (
                    <>
                      <dt>Writes with</dt>
                      <dd>Claude {cap(link.models.includes(chosen) ? chosen : (c.model ?? 'sonnet'))} (Claude Code)</dd>
                    </>
                  )}
                </dl>
                {/* Disconnect and Destroy live here, not on the pill (user, 2026-12-13: on an iPhone a tap meant for the small
                    pill landed on its Disconnect beside it). The whole pill opens this. */}
                <span className="chip-actions">
                  <button type="button" className="chip-act" onClick={() => (setPeek(null), void removeCompanion(c))}
                    title={c.kind === 'rented' ? 'Let go of the rented machine so someone else may use it (it keeps running and billing)' : c.kind === 'pc' ? 'Stop using this PC for these jobs' : 'Let go of the paired companion'}>
                    <Icon name="power" /> Disconnect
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
            <span className="claude-mark" title="Claude Code connected" aria-hidden="true">
              <Icon name="claude" />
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
        <button className="companion-off" onClick={disconnectCompanion} aria-label="Disconnect" title="Disconnect: stop using Claude Code on the companion from this device; the site's free model writes and scores until Connect is pressed again">
          <span className="btn-text">Disconnect</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="power" /></span>
        </button>
      )}
      {!on && !busy && link.hasFace && !chips && ( // with pills the connections are shown there and a held GPU loads its face by itself (user, 2026-12-13)
        <button className="rental-rent companion-connect" disabled={rented === 'setting-up'} title={rented === 'setting-up' ? 'The rented machine is still setting up. Connect when it is ready.' : rented === 'ready' ? 'Connects to the rented machine: the voice and face come from there.' : undefined} onClick={() => void connect()} aria-label="Connect companion">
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
          title="Add a companion: this PC, a rented GPU, or one with a pairing code"
          onClick={() => (setAdding(!adding), setOpen(false), setAddNote(null))}
        >
          <span className="add-plus" aria-hidden="true">+</span>
          {!link.found && <span className="btn-text">Add companion</span>}
        </button>
      )}
      {adding && (
        <div className="add-pop" role="dialog" aria-label="Add a companion">
          <div className="companion-heading-row">
            <strong className="companion-heading">Add a companion</strong>
            <button type="button" className="link companion-close" onClick={() => setAdding(false)}>
              Close
            </button>
          </div>
          <strong>This PC</strong>
          {team?.pc_off ? (
            <button type="button" onClick={() => void addWith(async () => (await fetch('/api/companion/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pc: true }) })).ok)}>
              Use this PC again
            </button>
          ) : team?.companions.some((c) => c.kind === 'pc' && c.online) || (link.found && link.where === 'pc') ? (
            <p className="muted">Connected: it is in the header.</p>
          ) : (
            <>
              <p className="muted">Not answering. Start <code>make companion</code> or <code>make text</code> there; it shows up here by itself.</p>
              <button type="button" onClick={() => void addWith(async () => (launchCompanion(), await new Promise((r) => setTimeout(r, 6000)), true))}>
                Start it on this computer
              </button>
            </>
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
          <button type="button" className="add-rent" disabled={!!link.face} title={link.face ? 'Disconnect the face first: it comes from one place at a time.' : 'Rent a GPU server for the face and the live voice'} onClick={() => (setAdding(false), window.dispatchEvent(new Event('ms:rent')))}>
            <Icon name="server" /> Rent a GPU
          </button>
          <strong>Another computer</strong>
          <InstallLine />
          <strong>With a pairing code</strong>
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
        {link.models.length > 0 && (
          <label className="companion-model">
            <strong>Model</strong>
            <select
              value={link.models.includes(chosen) ? chosen : (link.model ?? link.models[0])}
              onChange={(e) => {
                setChosen(e.target.value)
                localStorage.setItem('ms.talk.model', `code:${e.target.value}`)
              }}
            >
              {link.models.map((m) => (
                <option key={m} value={m}>
                  {m === 'codex' ? 'Codex' : `Claude ${cap(m)}`}
                </option>
              ))}
            </select>
            <span className="muted">Writes the interviewer's lines in the interview and scores practice answers, through Claude Code on the PC.</span>
          </label>
        )}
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
            {team.companions
              .map((c) => pool.machines.find((p) => `rental:${p.id}` === c.id))
              .filter((m) => m?.can_destroy && m.rental)
              .map((m) => (
                <label key={m!.id} className="companion-voice">
                  <input type="checkbox" checked={!!m!.rental!.keep} onChange={(e) => void api.sophonKeep(e.target.checked, m!.id).then(() => askTeam())} />
                  Keep the rented GPU running when idle (billing goes on until the {usd(m!.rental!.budget_usd, 0)} cap or Destroy)
                </label>
              ))}
          </>
        )}
        <strong>The companion</strong>
        <p>A program on a home computer: Claude Code there writes the interviewer's lines and scores answers, and a graphics card gives the interviewer a moving face and a voice of their own.</p>
        <ul className="companion-how">
          <li>
            <b>Get it:</b> <code>git clone https://github.com/joncastillo/midsentence.git</code>, then <code>make install</code>.
          </li>
          <li>
            <b>Start:</b> <code>make companion</code>, leave it open, press Connect companion (the face loads in about twenty seconds; Disconnect frees the memory).
          </li>
          <li>
            <b>Claude Code only:</b> <code>make text</code> starts it with no face and no voice, so the graphics card is not used. For written answers, question writing and advice. Add <code>ARGS=--pair</code> for a pairing code.
          </li>
          <li>
            <b>From another device:</b> <code>make pair</code> (or <code>make companion ARGS=--pair</code>) prints an 8-letter pairing code, also shown above on that computer. Enter it
            above on the phone. On a computer that is not the owner's, plain <code>make companion</code> pairs by itself.
          </li>
          <li>
            <b>Other options:</b> <code>ARGS="--replies none"</code> (the site writes the lines), <code>--no-tunnel</code> (this computer only), <code>--port 8767</code>.
          </li>
          <li>
            <b>Needs:</b> Claude Code (or Codex) signed in for the lines. The face and voice need an NVIDIA card with about 8 GB free; on a Mac or an AMD card they are not
            built yet, so the interviewer stays a still picture with the device's voice.
          </li>
          <li>
            <b>Or rent one:</b> "Rent GPU server now" runs the same companion on a rented machine for the face, its voice and the live voice; the lines are still written by
            Claude Code on the PC (or a companion paired by code), and transcription goes where Who does what says. With no other companion,
            the site's models write.
          </li>
        </ul>
        <form
          className="companion-address"
          onSubmit={(e) => {
            e.preventDefault()
            if (saveCompanionAddress(address)) location.reload()
            else setBadAddress(true)
          }}
        >
          <label>
            <b>Address</b> of the companion, from this device
            <input value={address} onChange={(e) => (setAddress(e.target.value), setBadAddress(false))} placeholder={DEFAULT_HERE} spellCheck={false} autoCapitalize="off" />
          </label>
          <button type="submit" disabled={address.trim() === HERE}>
            Save
          </button>
          {badAddress && <p className="error" role="alert">Write it as http://address:port, for example {DEFAULT_HERE}.</p>}
        </form>
        <p className="companion-sync">
          <b>Lip sync on this device</b>
          <button type="button" onClick={() => nudge(-40)} aria-label="Mouth earlier">
            Mouth earlier
          </button>
          <span>{sync > 0 ? `+${sync}` : sync} ms</span>
          <button type="button" onClick={() => nudge(40)} aria-label="Mouth later">
            Mouth later
          </button>
        </p>
        <label className="companion-voice">
          <input type="checkbox" checked={ownVoice} onChange={(e) => (setBrowserVoice(e.target.checked), setOwnVoice(e.target.checked))} />
          <span>
            <b>Without the companion</b>, make the interviewer's own voice (Kokoro) in this browser: a 90 to 310 MB download, once. Where the device is too slow for it, the system's voice speaks.
          </span>
        </label>
        {voices.length > 0 && (
          <label className="device-voice">
            <span>Device voice</span>
            <select
              value={voices.some((v) => v.uri === deviceVoice) ? deviceVoice : ''}
              onChange={(e) => (setDeviceVoice(e.target.value), setDeviceVoiceNow(e.target.value))}
            >
              <option value="">Best available</option>
              {voices.map((v) => (
                <option key={v.uri} value={v.uri}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {link.note && <p className="error" role="alert">{link.note}</p>}
      </div>
    </div>
  )
}

type JobName = 'write' | 'hear' | 'face'
type TeamMember = {
  id: string; kind: 'pc' | 'paired' | 'rented'; name: string; online: boolean; face: boolean | null; writes: boolean | null; model: string | null
  duplex?: { chosen?: string; running?: boolean; stage?: string } | null // its own live voice (the site asks each one)
  voice?: { name?: string; cloned?: boolean } | null
}
type Team = { companions: TeamMember[]; jobs: Record<JobName, string | null>; pc_off?: boolean }
const JOB_ROWS: [JobName, string][] = [
  ['write', 'Writes the lines'],
  ['hear', 'Transcription'],
  ['face', 'Face and voice'],
]
/** Why a companion cannot take a job, for the dash's hover text. */
const whyNot = (c: TeamMember, job: JobName) =>
  !c.online ? 'Not answering' : job === 'write' ? (c.kind === 'rented' ? 'A rented GPU never writes: Claude Code stays on a home computer' : 'Claude Code is not running there') : 'It has no face (Claude Code only)'
const NAMES: Record<TeamMember['kind'], string> = { pc: 'The PC', paired: 'The paired companion', rented: 'The rented GPU' }
/** One plain sentence: who does each job, e.g. "The PC writes the lines and transcribes. The rented GPU gives the face and voice." */
function sentence(t: Team): string {
  const by = (job: JobName) => t.companions.find((c) => c.id === t.jobs[job])
  const parts = t.companions
    .map((c) => {
      const does = [by('write') === c && c.writes ? 'writes the lines' : '', by('hear') === c ? 'transcribes' : '', by('face') === c && c.face ? 'gives the face and voice' : ''].filter(Boolean)
      const name = c.kind === 'paired' ? c.name : NAMES[c.kind]
      return does.length ? `${name} ${does.length > 1 ? `${does.slice(0, -1).join(', ')} and ${does.at(-1)}` : does[0]}.` : `${name} is connected but idle.`
    })
  if (!by('write')?.writes) parts.push("The site's free model writes the lines.")
  if (!by('face')?.face) parts.push('The face is a still picture.')
  return parts.join(' ')
}
/** Whether this companion can take the job: lines need Claude Code (never a rented machine), the face needs a face. */
const can = (c: TeamMember, job: JobName) => c.online && (job === 'write' ? c.kind !== 'rented' && !!c.writes : job === 'face' ? !!c.face : true)
const shortName = (c: TeamMember) => (c.kind === 'rented' ? 'GPU' : c.kind === 'pc' ? 'PC' : c.name.replace('Paired companion', 'Paired'))
const jobsOf = (t: Team, c: TeamMember) =>
  [t.jobs.write === c.id && c.writes ? 'Claude Code' : '', t.jobs.hear === c.id ? 'hearing' : '', t.jobs.face === c.id && c.face ? (c.kind === 'rented' ? 'face, voice, live voice' : 'face, voice') : '']
    .filter(Boolean)
    .join(', ')
