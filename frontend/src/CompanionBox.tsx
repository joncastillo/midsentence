import { useEffect, useState } from 'react'
import { Icon } from './Icons'
import { browserVoiceWanted, setBrowserVoice } from './practice/kokoroVoice'
import { useRented } from './RentalHud'
import { companionLink, DEFAULT_HERE, findCompanion, HERE, launchCompanion, saveCompanionAddress, sleepFace, useCompanion, wakeFace } from './interview/companion'

/**
 * The header's switch for the companion: the program that gives her a moving face and her own voice. It runs on the
 * owner's PC, or on a machine rented from the site (then the site writes her lines); never both at once. Connected once
 * here, she is used by Practice and by the mock interview alike, and stays loaded while you move between them.
 */
export function CompanionBox() {
  const link = useCompanion()
  const rented = useRented()
  const [looking, setLooking] = useState(false)
  const [address, setAddress] = useState(HERE)
  const [badAddress, setBadAddress] = useState(false)
  const [ownVoice, setOwnVoice] = useState(browserVoiceWanted)
  const [sync, setSync] = useState(() => Number(localStorage.getItem('midsentence_lipsync_ms') ?? 0) || 0)
  const nudge = (by: number) => {
    const v = Math.max(-400, Math.min(400, sync + by))
    setSync(v)
    localStorage.setItem('midsentence_lipsync_ms', String(v))
  }
  const [open, setOpen] = useState(false) // pinned open by the button: a phone has no hover
  useEffect(() => {
    void findCompanion(1500) // a quiet look: on a phone, or with nothing running, silence is the normal answer
  }, [])

  const connect = async () => {
    setLooking(true)
    try {
      let found = link.found || (await findCompanion(2500))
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
  const busy = looking || link.waking
  const tone = on ? 'live' : busy ? 'working' : link.found ? 'idle' : ''
  const state = on ? (link.where === 'vast' ? 'Companion on (rented machine)' : 'Companion on') : link.waking ? 'Waking her up...' : looking ? 'Looking...' : link.found && !link.hasFace ? 'Claude Code connected' : ''
  return (
    <div className={`rental-box companion-box ${on || busy || state ? '' : 'empty'} ${open ? 'open' : ''}`} tabIndex={0}>
      {state && (
        <>
          <span className={`rental-dot ${tone}`} aria-hidden="true" />
          <span className="companion-state" role="status">{state}</span>
        </>
      )}
      {on && (
        <button className="companion-off" onClick={sleepFace} title="Unload her face and free the graphics memory">
          Disconnect
        </button>
      )}
      {!on && !busy && (link.hasFace || !link.found) && (
        <button className="rental-rent companion-connect" disabled={rented === 'setting-up'} title={rented === 'setting-up' ? 'The rented machine is still setting up. Connect when it is ready.' : rented === 'ready' ? 'Connects to the rented machine: her voice and face come from there.' : undefined} onClick={() => void connect()}>
          Connect companion
        </button>
      )}
      <button className="rental-gear" aria-label="About the companion and its address" aria-expanded={open} title="About the companion and its address" onClick={() => setOpen(!open)}>
        <Icon name="settings" />
      </button>
      <div className="rental-pop companion-pop" role="tooltip">
        {on && (
          <>
            <strong>In use now</strong>
            <dl className="companion-models">
              <dt>Runs on</dt>
              <dd>{link.where === 'vast' ? 'Rented machine' : 'Your PC'}</dd>
              <dt>Her lines</dt>
              <dd>{link.model ? (link.model === 'codex' ? 'Codex' : `Claude ${cap(link.model)} (Claude Code)`) : "The site's models"}</dd>
              <dt>Voice</dt>
              <dd>{voice ?? 'Kokoro (emma)'}</dd>
              <dt>Face</dt>
              <dd>FlashHead</dd>
              <dt>Hearing</dt>
              <dd>faster-whisper</dd>
            </dl>
          </>
        )}
        <strong>The companion</strong>
        <p>
          A small program on your PC. It gives the interviewer her moving face and her own voice, drawn by the PC's graphics card, and writes her replies with Claude Code. Without it
          she is a still picture and this device's voice reads her lines.
        </p>
        <p>
          <b>It needs:</b> a Windows PC with an NVIDIA graphics card that has about 8 GB of graphics memory free, and Claude Code (or OpenAI Codex) installed and signed in on
          that PC.
        </p>
        <p>
          <b>Get it:</b> <code>git clone https://github.com/joncastillo/midsentence.git</code>, then <code>make install</code> in that folder.
        </p>
        <ol>
          <li>
            On the PC, open a terminal in the MidSentence folder, run <code>make companion</code> and leave it open. Or skip this: once{' '}
            <code>python scripts/register_companion_link.py</code> has been run on the PC, Connect starts it for you after the browser asks.
          </li>
          <li>Press Connect companion. Her face takes about twenty seconds to load.</li>
          <li>Use Practice or the Interview as usual. She stays connected as you move between them.</li>
          <li>Press Disconnect when you have finished: that gives back about 8 GB of graphics memory.</li>
        </ol>
        <p>On a phone: press the key button on the PC's page, show the pairing code, and enter it under the key button on the phone.</p>
        <p>
          <b>Or rent one:</b> "Rent GPU server now" starts the same companion on a rented machine. It gives her face and voice to the device that rented it (another device takes over by
          entering its pairing code), and the site's own models write her lines. While a machine is rented, the companion is that machine: the PC's is not used at the same time.
        </p>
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
            <b>Without the companion</b>, make her own voice (Kokoro) in this browser: a 90 to 310 MB download, once. Where the device is too slow for it, the system's voice speaks.
          </span>
        </label>
        {link.note && <p className="error" role="alert">{link.note}</p>}
      </div>
    </div>
  )
}
