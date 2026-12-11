import { useEffect, useState } from 'react'
import { HerPicture } from '../interviewer/face'
import { api, type AvatarStatus, type SophonStatus } from '../api'
import { Icon } from '../Icons'
import { InterviewerStream } from './InterviewerStream'
import { NeuralInterviewer, type PlayerStats } from './NeuralInterviewer'
import { TurnInterview } from './TurnInterview'
import { useInterview } from './useInterview'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const ms = (v: number | null | undefined, digits = 0) => (v == null ? '-' : `${v.toFixed(digits)} ms`)

export function InterviewScreen() {
  const [status, setStatus] = useState<AvatarStatus | null>(null)
  const [model, setModel] = useState<SophonStatus | null>(null)
  const [player, setPlayer] = useState<PlayerStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const hosted = !!(status as { hosted?: boolean } | null)?.hosted // the public address: the model is a rented GPU behind a relay
  const interview = useInterview(hosted)
  const inCall = interview.phase === 'connecting' || interview.phase === 'live'

  useEffect(() => {
    let alive = true
    const poll = () => {
      api.avatarStatus().then((s) => alive && setStatus(s)).catch(() => {})
      api.sophonStatus().then((s) => alive && setModel(s)).catch(() => {})
    }
    poll()
    const t = setInterval(poll, 2000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  const run = (action: () => Promise<unknown>) => {
    setError(null)
    action()
      .then(() => Promise.all([api.avatarStatus().then(setStatus), api.sophonStatus().then(setModel)]))
      .catch((e: Error) => setError(e.message))
  }

  if (status && status.engine === 'unreal') return <UnrealInterviewer status={status} />
  // On the site the interview is turn-based: her replies come from a language model of your choice, and her voice and face
  // from the companion (a PC, or a rented machine) when one is connected. Only the older full-duplex machine has its own screen.
  if (hosted && model && (!model.running || model.kind === 'companion') && !inCall) return <TurnInterview />

  const n = status?.neural
  const starting = !!n?.worker_running && !n.connected
  return (
    <div className="interview">
      {interview.face ? (
        <NeuralInterviewer onStats={setPlayer} feed={interview.face} autoStart />
      ) : n?.connected ? (
        <NeuralInterviewer onStats={setPlayer} />
      ) : (
        <div className="stream neural">
          <HerPicture className="stream-canvas" />
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {n?.error && <p className="error" role="alert">{n.error}</p>}
      {model?.error && <p className="error" role="alert">{model.error}</p>}
      <div className="actions interview-actions">
        {model && !model.running && !hosted && (
          <button className="primary big" disabled={model.starting} onClick={() => run(api.sophonStart)}>
            {model.starting ? `Getting the conversation ready... ${clock(model.starting_for_s ?? 0)} of about 5:00` : 'Get the conversation ready'}
          </button>
        )}
        {model?.running && !inCall && (
          <button className="primary big" onClick={() => void interview.start()}>
            <Icon name="mic" />
            Start the interview
          </button>
        )}
        {inCall && (
          <>
            <span className="mic" aria-label="Microphone level">
              <span style={{ width: `${Math.min(100, interview.level * 140)}%` }} />
            </span>
            <button onClick={interview.stop}>End the interview</button>
          </>
        )}
      </div>
      {model && !model.running && hosted && (
        <p className="notice">
          <span>No GPU is rented right now, so the live conversation is off. Scored practice works without it.</span>
        </p>
      )}
      {model && !model.running && !model.starting && !hosted && (
        <p className="muted">
          This takes about five minutes and uses the whole graphics card, so the animated face is switched off while it runs: you
          talk to the interviewer's picture and hear their voice.
        </p>
      )}
      {model?.running && !inCall && <p className="muted">The interviewer listens the whole time: say hello to begin, and talk over them whenever you like. Headphones help.</p>}
      {interview.error && <p className="error" role="alert">{interview.error}</p>}
      {inCall && interview.standIn && (
        <p className="notice">
          <span>
            Rehearsal mode: the live voice is not connected, so the interviewer replies with a recorded line after you
            speak.
          </span>
        </p>
      )}
      {interview.turns.length > 0 && (
        <section className="panel captions" aria-label="Interviewer captions" aria-live="polite">
          {interview.turns.map((t, i) => (
            <p key={i}>
              {t.text}
              {t.interrupted && <span className="muted"> - interrupted</span>}
            </p>
          ))}
        </section>
      )}
      <details className="panel disclosure">
        <summary>Details</summary>
        <div className="disclosure-body">
          {model?.running && !inCall && !hosted && (
            <div className="actions">
              <button onClick={() => run(api.sophonStop)}>Stop the conversation model</button>
            </div>
          )}
          <p className="muted small-text">
            Conversation model: {model?.model ?? '-'} ({model?.running ? 'running' : model?.starting ? 'starting' : 'stopped'}), voice {model?.voice ?? '-'}.
          </p>
          {n?.connected && !inCall && (
            <div className="actions">
              <button onClick={() => run(api.avatarTestSpeech)}>Test speech</button>
              <button onClick={() => run(api.avatarInterrupt)}>Interrupt</button>
              {n.worker_running && <button onClick={() => run(api.avatarStop)}>Stop the interviewer</button>}
            </div>
          )}
          <section className="avatar-stats" aria-label="Interviewer diagnostics">
            <div><span className="k">Interviewer</span><span className="v">{n?.connected ? 'running' : starting ? 'starting' : 'stopped'}</span></div>
            <div><span className="k">Video</span><span className="v">{n?.hello ? `${n.hello.width}x${n.hello.height}, ${n.hello.fps} fps` : '-'}</span></div>
            <div><span className="k">Render per slice</span><span className="v">{ms(n?.last_gen_ms)}</span></div>
            <div><span className="k">Buffered in browser</span><span className="v">{ms(player?.bufferedMs)}</span></div>
            <div><span className="k">Last gap</span><span className="v">{ms(player?.lateMs)}</span></div>
            <div><span className="k">Last interruption</span><span className="v">{ms(n?.last_stop_ms, 1)}</span></div>
          </section>
          <p className="muted small-text">
            The interviewer is drawn by the graphics card of the computer running MidSentence (about 8 GB) and takes
            about a minute to start.
          </p>
        </div>
      </details>
    </div>
  )
}

function UnrealInterviewer({ status }: { status: AvatarStatus }) {
  const s = status.stats
  const ready = status.unreal_connected && !!status.signalling_url
  return (
    <div className="interview">
      {ready ? (
        <InterviewerStream signallingUrl={status.signalling_url!} />
      ) : (
        <div className="stream placeholder">
          <div>
            <p>The interviewer is not running.</p>
            <p className="muted">
              {!status.signalling_url && <>Start the signalling server: <code>.\unreal\signalling.ps1</code><br /></>}
              {!status.unreal_connected && <>Start the Unreal app: <code>.\unreal\run.ps1</code></>}
            </p>
          </div>
        </div>
      )}
      <details className="panel disclosure">
        <summary>Details</summary>
        <section className="disclosure-body avatar-stats" aria-label="Interviewer diagnostics">
        <div><span className="k">Unreal</span><span className="v">{status.unreal_connected ? 'connected' : 'not connected'}</span></div>
        <div><span className="k">Face animation</span><span className="v">{status.unreal_connected ? (status.audio2face ? 'Audio2Face' : 'audio level only') : '-'}</span></div>
        <div><span className="k">Frame rate</span><span className="v">{s?.fps != null ? `${s.fps.toFixed(0)} fps` : '-'}</span></div>
        <div><span className="k">GPU frame</span><span className="v">{ms(s?.gpu_ms, 1)}</span></div>
        <div><span className="k">Audio buffered</span><span className="v">{ms(s?.buffered_ms)}</span></div>
        <div><span className="k">Chunk age</span><span className="v">{ms(s?.chunk_age_ms)}</span></div>
        <div><span className="k">Last interruption cut</span><span className="v">{ms(status.last_stop_ms, 1)}</span></div>
        </section>
      </details>
    </div>
  )
}
