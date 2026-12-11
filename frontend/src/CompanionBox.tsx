import { useEffect, useState } from 'react'
import { useRented } from './RentalHud'
import { companionLink, findCompanion, launchCompanion, sleepFace, useCompanion, wakeFace } from './interview/companion'

/**
 * The header's switch for the companion on the owner's PC. Connected once here, her moving face and own voice are used
 * by Practice and by the mock interview alike, and stay loaded while you move between them.
 */
export function CompanionBox() {
  const link = useCompanion()
  const rented = useRented()
  const [looking, setLooking] = useState(false)
  useEffect(() => {
    void findCompanion(1500) // a quiet look: on a phone, or with nothing running, silence is the normal answer
  }, [])

  const connect = async () => {
    setLooking(true)
    try {
      let found = link.found || (await findCompanion(2500))
      if (!found) {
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
  const busy = looking || link.waking
  const tone = on ? 'live' : busy ? 'working' : link.found ? 'idle' : ''
  const state = on ? 'Companion on' : link.waking ? 'Waking her up…' : looking ? 'Looking…' : link.found && !link.hasFace ? 'Claude Code connected' : ''
  return (
    <div className={`rental-box companion-box ${on || busy || state ? '' : 'empty'}`} tabIndex={0}>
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
        <button className="rental-rent companion-connect" disabled={rented} title={rented ? 'A GPU server is rented: destroy it first. Her face comes from one place at a time.' : undefined} onClick={() => void connect()}>
          Connect companion
        </button>
      )}
      <div className="rental-pop companion-pop" role="tooltip">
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
        <p>On a phone it works through the site while the companion is running on the PC (administrator only).</p>
        {link.note && <p className="error" role="alert">{link.note}</p>}
      </div>
    </div>
  )
}
