import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icons'
import { PairBox } from './PairBox'
import { browserVoiceWanted, setBrowserVoice } from './practice/kokoroVoice'
import { chosenDeviceVoice, deviceVoices, setDeviceVoice } from './practice/speak'
import { api } from './api'
import { rentalPool, takeRentedMachine, useRentalPool, useRented } from './RentalHud'
import { companionLink, duplexText, companionWanted, disconnectCompanion, reconnectCompanion, DEFAULT_HERE, findCompanion, HERE, launchCompanion, saveCompanionAddress, sleepFace, useCompanion, wakeFace } from './interview/companion'

/**
 * The header's switch for the companion: the program that gives her a moving face and her own voice. It runs on the
 * owner's PC, or on a machine rented from the site (then the site writes her lines); never both at once. Connected once
 * here, she is used by Practice and by the mock interview alike, and stays loaded while you move between them.
 */
export function CompanionBox() {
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
  const boxRef = useRef<HTMLDivElement>(null)
  // A tap anywhere outside the box closes it (user, 2026-12-12: on an iPhone the panel could not be closed).
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) close()
    }
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.addEventListener(type, away, { passive: true })
    return () => {
      for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.removeEventListener(type, away)
    }
  }, [open])
  const close = () => {
    setOpen(false)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  }
  useEffect(() => {
    // A quiet look: on a phone, or with nothing running, silence is the normal answer. A browser that was connected
    // before the reload connects again by itself.
    void findCompanion(1500).then((found) => {
      if (found && companionWanted() && companionLink().hasFace && !companionLink().face) void wakeFace().catch(() => {})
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
      .then((d) => setVoice(d.chosen?.title ? `${d.chosen.title} (Fish Audio, Kokoro if it fails)` : 'Kokoro (emma)'), () => setVoice('Kokoro (emma)'))
  }, [on])
  const cap = (m: string) => m.replace(/^./, (c) => c.toUpperCase())
  // Which machine does which job (user, 2026-12-12): asked of the site while she is on, and changed from here.
  const [split, setSplit] = useState<{ hear: 'pc' | 'rented'; at: 'pc' | 'rented' | null; own: boolean; own_kind?: 'pc' | 'paired' | null; rented: boolean } | null>(null)
  useEffect(() => {
    if (!on) return setSplit(null)
    const ask = () => fetch('/api/companion/hear').then((r) => (r.ok ? r.json() : null)).then(setSplit, () => setSplit(null))
    void ask()
    const t = setInterval(ask, 30000) // the PC's companion may start or stop meanwhile
    return () => clearInterval(t)
  }, [on, link.where])
  // Both machines at work for this device: the header shows one chip for each, naming its jobs (user, 2026-12-12).
  const both = !!(on && split?.own && split.rented)
  const chooseHear = (hear: 'pc' | 'rented') =>
    void fetch('/api/companion/hear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hear }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setSplit(d), () => {})
  const here = link.where === 'vast' ? 'rented GPU' : 'your PC'
  const busy = looking || link.waking
  const tone = on ? 'live' : pairing && !busy ? 'pairing' : (link.found && !link.hasFace && !busy) ? 'live' : busy ? 'working' : link.found ? 'idle' : ''
  const state = on ? (link.where === 'vast' ? 'Companion on (rented machine)' : 'Companion on') : pairing && !busy ? 'Pairing on' : link.waking ? 'Loading the interviewer...' : looking ? 'Looking...' : link.found && !link.hasFace ? 'Claude Code connected' : ''
  return (
    <div className={`rental-box companion-box ${on || busy || state ? '' : 'empty'} ${pairing ? 'is-pairing' : ''} ${open ? 'open' : ''}`} tabIndex={0} ref={boxRef}>
      {both && split && (
        <>
          <button type="button" className="companion-chip" title={`${split.own_kind === 'paired' ? 'The paired companion' : 'Your PC'}: Claude Code writes the lines. Open Companion settings`} onClick={() => setOpen(true)}>
            <span className="rental-dot live" aria-hidden="true" />
            <b>{split.own_kind === 'paired' ? 'Paired' : 'PC'}</b>
            <span className="chip-jobs">Claude Code{split.at === 'pc' ? ', hearing' : ''}</span>
            <span className="claude-mark" aria-hidden="true">
              <Icon name="claude" />
            </span>
          </button>
          <button type="button" className="companion-chip" title="Rented GPU: the face, its voice and the live voice. Open Companion settings" onClick={() => setOpen(true)}>
            <span className={`rental-dot ${duplexLoading ? 'working' : 'live'}`} aria-hidden="true" />
            <b>GPU</b>
            <span className="chip-jobs">face, voice, live voice{split.at === 'rented' ? ', hearing' : ''}</span>
          </button>
        </>
      )}
      {state && !both && (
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
      {on && (
        <button className="companion-off" onClick={letGo} aria-label="Disconnect" title={link.where === 'vast' ? 'Disconnect: let go of the rented machine so someone else may use it' : 'Disconnect: unload the face and free the graphics memory'}>
          <span className="btn-text">Disconnect</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="power" /></span>
        </button>
      )}
      {!on && !busy && link.found && !link.hasFace && (
        <button className="companion-off" onClick={disconnectCompanion} aria-label="Disconnect" title="Disconnect: stop using Claude Code on the companion from this device; the site's free model writes and scores until you connect again">
          <span className="btn-text">Disconnect</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="power" /></span>
        </button>
      )}
      {!on && !busy && (link.hasFace || !link.found || spare) && (
        <button className="rental-rent companion-connect" disabled={rented === 'setting-up'} title={rented === 'setting-up' ? 'The rented machine is still setting up. Connect when it is ready.' : rented === 'ready' ? 'Connects to the rented machine: the voice and face come from there.' : undefined} onClick={() => void connect()} aria-label="Connect companion">
          <span className="btn-text">Connect companion</span>
          <span className="btn-icon" aria-hidden="true"><Icon name="plug" /></span>
        </button>
      )}
      <button className="rental-gear" aria-label="Companion settings" aria-expanded={open} title="Companion settings" onClick={() => (open ? close() : setOpen(true))}>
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
            <span className="muted">Writes the interviewer's lines in the interview and scores your practice answers, through Claude Code on the PC.</span>
          </label>
        )}
        <PairBox onState={setPairing} />
        {on && (
          <>
            <strong>In use now</strong>
            <dl className="companion-models">
              <dt>Lines</dt>
              <dd>{split?.own || (link.where !== 'vast' && link.model) ? (link.model ? `${(link.models.includes(chosen) ? chosen : link.model) === 'codex' ? 'Codex' : `Claude ${cap(link.models.includes(chosen) ? chosen : link.model)}`} (Claude Code), your PC` : 'Claude Code, your PC') : "The site's models"}</dd>
              <dt>Voice</dt>
              <dd>{voice ?? 'Kokoro (emma)'}, {here}</dd>
              <dt>Face</dt>
              <dd>FlashHead, {here}</dd>
              <dt>Live voice</dt>
              <dd>{duplexText(link.duplex)}</dd>
              <dt>Hearing</dt>
              <dd>
                {split?.own && split.rented ? (
                  // The one job with a choice when both machines are on (user, 2026-12-12); face, voice and live voice stay together.
                  <span className="rental-seg" role="group" aria-label="Where your answers are heard">
                    {(['pc', 'rented'] as const).map((w) => (
                      <button key={w} aria-pressed={split.hear === w} className={split.hear === w ? 'is-on' : ''} onClick={() => chooseHear(w)}>
                        {w === 'pc' ? 'Your PC' : 'Rented GPU'}
                      </button>
                    ))}
                  </span>
                ) : (
                  `faster-whisper, ${split?.at === 'pc' ? 'your PC' : split?.at === 'rented' ? 'rented GPU' : here}`
                )}
              </dd>
            </dl>
          </>
        )}
        <strong>The companion</strong>
        <p>A program on your own computer: Claude Code there writes the interviewer's lines and scores answers, and a graphics card gives the interviewer a moving face and a voice of their own.</p>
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
            Claude Code on your PC (or a companion paired by code), and hearing goes where In use now says. With no companion of your own, the
            site's models write.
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
