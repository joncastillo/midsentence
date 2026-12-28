import { Icon } from './Icons'
import { InfoTip } from './InfoTip'

/**
 * What companions are and how to start one (user, 2026-12-13: the instructions moved out of Companion settings into an (i)
 * beside the panel's caption).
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
            Run the helper on that computer and connect it with an account key.
          </Kind>
        </div>
        <ol className="guide-steps">
          <li>
            <span className="guide-num">1</span>
            <span>
              <b>Download the helper</b> from Add a companion on the computer that will run it.
            </span>
          </li>
          <li>
            <span className="guide-num">2</span>
            <span>
              <b>Generate a key</b> in Add a companion and paste it into the helper.
            </span>
          </li>
          <li>
            <span className="guide-num">3</span>
            <span>
              <b>Choose a mode</b> and leave the helper open. Enter starts Companion. PassThrough uses Claude Code or Codex for writing only.
            </span>
          </li>
        </ol>
        <p className="guide-foot">
          The helper appears in the header on devices signed in to the same account.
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
