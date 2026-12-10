import { useRef, useState } from 'react'
import { SplatInterviewer, type SplatHandle, type SplatStats } from './SplatInterviewer'

// Development-only bench for the splat interviewer: /?splat-trial&avatar=<zip url>&clip=<wav url>[&model=<folder url>].
// Plays the clip in real-time pieces, as a voice service would deliver it, and shows what the mouth is doing.
export default function SplatTrial() {
  const q = new URLSearchParams(location.search)
  const head = useRef<SplatHandle>(null)
  const [stats, setStats] = useState<SplatStats | null>(null)
  const [log, setLog] = useState('')
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  ;(window as unknown as { splatStats?: SplatStats | null }).splatStats = stats

  const play = async () => {
    head.current?.unlock()
    const bytes = await (await fetch(q.get('clip')!)).arrayBuffer()
    const ctx = new AudioContext()
    const clip = await ctx.decodeAudioData(bytes)
    void ctx.close()
    const pcm = clip.getChannelData(0)
    const step = Math.round(clip.sampleRate * 0.1)
    let at = 0
    setLog(`clip ${clip.duration.toFixed(1)} s at ${clip.sampleRate} Hz`)
    timer.current = setInterval(() => {
      if (at >= pcm.length) return clearInterval(timer.current!)
      head.current?.speak(pcm.slice(at, at + step), clip.sampleRate)
      at += step
    }, 100)
  }
  const cut = () => {
    if (timer.current) clearInterval(timer.current)
    head.current?.hush()
  }
  return (
    <div className="interview" style={{ maxWidth: 520, margin: '0 auto', padding: 16 }}>
      <SplatInterviewer ref={head} avatarUrl={q.get('avatar')!} modelBaseUrl={q.get('model') ?? undefined} onStats={setStats} />
      <div className="actions">
        <button id="play" className="primary" disabled={stats?.state !== 'ready'} onClick={() => void play()}>Play the clip</button>
        <button id="cut" onClick={cut}>Interrupt</button>
      </div>
      <pre id="stats">{JSON.stringify(stats)} {log}</pre>
    </div>
  )
}
