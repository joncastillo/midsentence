import { useEffect, useState } from 'react'
import { api, type AvatarStatus } from '../api'
import { InterviewerStream } from './InterviewerStream'

export function InterviewScreen() {
  const [status, setStatus] = useState<AvatarStatus | null>(null)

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

  const s = status?.stats
  const ready = !!status?.unreal_connected && !!status.signalling_url
  return (
    <div className="interview">
      {ready ? (
        <InterviewerStream signallingUrl={status!.signalling_url!} />
      ) : (
        <div className="stream placeholder">
          <div>
            <p>The interviewer is not running.</p>
            <p className="muted">
              {!status?.signalling_url && <>Start the signalling server: <code>.\unreal\signalling.ps1</code><br /></>}
              {!status?.unreal_connected && <>Start the Unreal app: <code>.\unreal\run.ps1</code></>}
            </p>
          </div>
        </div>
      )}
      <section className="panel avatar-stats" aria-label="Interviewer diagnostics">
        <div><span className="k">Unreal</span><span className="v">{status?.unreal_connected ? 'connected' : 'not connected'}</span></div>
        <div><span className="k">Face animation</span><span className="v">{status?.unreal_connected ? (status.audio2face ? 'Audio2Face' : 'audio level only') : '—'}</span></div>
        <div><span className="k">Frame rate</span><span className="v">{s?.fps != null ? `${s.fps.toFixed(0)} fps` : '—'}</span></div>
        <div><span className="k">GPU frame</span><span className="v">{s?.gpu_ms != null ? `${s.gpu_ms.toFixed(1)} ms` : '—'}</span></div>
        <div><span className="k">Audio buffered</span><span className="v">{s?.buffered_ms != null ? `${s.buffered_ms.toFixed(0)} ms` : '—'}</span></div>
        <div><span className="k">Chunk age</span><span className="v">{s?.chunk_age_ms != null ? `${s.chunk_age_ms.toFixed(0)} ms` : '—'}</span></div>
        <div><span className="k">Last interruption cut</span><span className="v">{status?.last_stop_ms != null ? `${status.last_stop_ms.toFixed(1)} ms` : '—'}</span></div>
      </section>
      <p className="muted">Microphone, captions and the conversation itself arrive with phases 3 and 4.</p>
    </div>
  )
}
