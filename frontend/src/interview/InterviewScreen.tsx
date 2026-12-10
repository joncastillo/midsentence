import { useEffect, useState } from 'react'
import { api, type AvatarStatus } from '../api'
import { Icon } from '../Icons'
import { InterviewerStream } from './InterviewerStream'
import { NeuralInterviewer, type PlayerStats } from './NeuralInterviewer'
import { useInterview } from './useInterview'

const ms = (v: number | null | undefined, digits = 0) => (v == null ? '—' : `${v.toFixed(digits)} ms`)

export function InterviewScreen() {
  const [status, setStatus] = useState<AvatarStatus | null>(null)
  const [player, setPlayer] = useState<PlayerStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const interview = useInterview()
  const inCall = interview.phase === 'connecting' || interview.phase === 'live'

  useEffect(() => {
    let alive = true
    const poll = () => api.avatarStatus().then((s) => alive && setStatus(s)).catch(() => {})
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
      .then(() => api.avatarStatus().then(setStatus))
      .catch((e: Error) => setError(e.message))
  }

  if (status && status.engine === 'unreal') return <UnrealInterviewer status={status} />

  const n = status?.neural
  const starting = !!n?.worker_running && !n.connected
  return (
    <div className="interview">
      <p className="lede">A free-flowing conversation with your interviewer. Speak naturally, the way you would in the room.</p>
      <NeuralInterviewer onStats={setPlayer} />
      {error && <p className="error" role="alert">{error}</p>}
      {n?.error && <p className="error" role="alert">{n.error}</p>}
      <div className="actions interview-actions">
        {!n?.connected && (
          <button className="primary big" disabled={starting} onClick={() => run(api.avatarStart)}>
            {starting ? `Getting your interviewer ready… ${n?.starting_for_s ?? 0} s` : 'Start the interviewer'}
          </button>
        )}
        {n?.connected && !inCall && (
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
      {!n?.connected && <p className="muted">Your interviewer takes about a minute to get ready.</p>}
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
              {t.interrupted && <span className="muted"> — interrupted</span>}
            </p>
          ))}
        </section>
      )}
      <details className="panel disclosure">
        <summary>Details</summary>
        <div className="disclosure-body">
          {n?.connected && !inCall && (
            <div className="actions">
              <button onClick={() => run(api.avatarTestSpeech)}>Test speech</button>
              <button onClick={() => run(api.avatarInterrupt)}>Interrupt</button>
              {n.worker_running && <button onClick={() => run(api.avatarStop)}>Stop the interviewer</button>}
            </div>
          )}
          <section className="avatar-stats" aria-label="Interviewer diagnostics">
            <div><span className="k">Interviewer</span><span className="v">{n?.connected ? 'running' : starting ? 'starting' : 'stopped'}</span></div>
            <div><span className="k">Video</span><span className="v">{n?.hello ? `${n.hello.width}×${n.hello.height}, ${n.hello.fps} fps` : '—'}</span></div>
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
        <div><span className="k">Face animation</span><span className="v">{status.unreal_connected ? (status.audio2face ? 'Audio2Face' : 'audio level only') : '—'}</span></div>
        <div><span className="k">Frame rate</span><span className="v">{s?.fps != null ? `${s.fps.toFixed(0)} fps` : '—'}</span></div>
        <div><span className="k">GPU frame</span><span className="v">{ms(s?.gpu_ms, 1)}</span></div>
        <div><span className="k">Audio buffered</span><span className="v">{ms(s?.buffered_ms)}</span></div>
        <div><span className="k">Chunk age</span><span className="v">{ms(s?.chunk_age_ms)}</span></div>
        <div><span className="k">Last interruption cut</span><span className="v">{ms(status.last_stop_ms, 1)}</span></div>
        </section>
      </details>
    </div>
  )
}
