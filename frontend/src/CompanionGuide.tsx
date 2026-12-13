import { useState } from 'react'
import { Icon } from './Icons'
import { InfoTip } from './InfoTip'

/**
 * What companions are and how to start one (user, 2026-12-13: the instructions moved out of Companion settings into an (i)
 * beside the panel's caption, "graphical and fun"): three kinds as picture cards, then three numbered steps with commands
 * that copy on a tap.
 */
export function CompanionGuide() {
  return (
    <InfoTip label="What companions are and how to start one" size="guide">
      <div className="guide">
        <p className="guide-lead">
          <b>Companions</b> are helpers that run the models: they write the questions and score answers, hear the answers, and give the interviewer a moving face
          and a voice. Without one, the site's free model writes and the interviewer is a still picture with the device's voice.
        </p>
        <div className="guide-kinds">
          <Kind icon="pc" title="This PC" gives={['Writes', 'Hears', 'Face and voice']}>
            Claude Code or Codex signed in; an NVIDIA card with about 8 GB free for the face.
          </Kind>
          <Kind icon="cloud" title="Rented GPU" gives={['Face and voice', 'Live voice']}>
            Rented by the hour from the (+) button; destroyed when idle.
          </Kind>
          <Kind icon="link" title="Another computer" gives={['Writes', 'Hears']}>
            Joins with an 8-letter pairing code, from any device.
          </Kind>
        </div>
        <ol className="guide-steps">
          <li>
            <span className="guide-num">1</span>
            <span>
              <b>Get it</b>
              <Cmd text="git clone https://github.com/joncastillo/midsentence.git" />
              <Cmd text="make install" />
            </span>
          </li>
          <li>
            <span className="guide-num">2</span>
            <span>
              <b>Start it</b> and leave it open
              <Cmd text="make companion" note="face, voice and writing" />
              <Cmd text="make text" note="writing only, no graphics card" />
              <Cmd text="make pair" note="prints a pairing code for another device" />
            </span>
          </li>
          <li>
            <span className="guide-num">3</span>
            <span>
              <b>Connect</b> <Icon name="plug" /> in this bar. The face loads in about twenty seconds; Disconnect frees the memory. On another computer, the (+)
              button has a one-line installer instead.
            </span>
          </li>
        </ol>
        <p className="guide-foot">
          Options go in <code>ARGS</code>: <code>--no-tunnel</code> (this computer only), <code>--port 8767</code>, <code>--replies none</code> (the site writes).
          Who writes, and in which order, is under the gear.
        </p>
      </div>
    </InfoTip>
  )
}

function Kind({ icon, title, gives, children }: { icon: 'pc' | 'cloud' | 'link'; title: string; gives: string[]; children: string }) {
  return (
    <div className={`guide-kind ${icon}`}>
      <span className="guide-art" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <b>{title}</b>
      <span className="guide-gives">
        {gives.map((g) => (
          <span key={g}>{g}</span>
        ))}
      </span>
      <span className="guide-note">{children}</span>
    </div>
  )
}

function Cmd({ text, note }: { text: string; note?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="guide-cmd">
      <button
        type="button"
        title="Copy"
        onClick={() =>
          void navigator.clipboard?.writeText(text).then(
            () => (setCopied(true), setTimeout(() => setCopied(false), 1200)),
            () => {},
          )
        }
      >
        <code>{text}</code>
        <span className="guide-copy">{copied ? 'copied' : 'copy'}</span>
      </button>
      {note && <span className="guide-note">{note}</span>}
    </span>
  )
}
