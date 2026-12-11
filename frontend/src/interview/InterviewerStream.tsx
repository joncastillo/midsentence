import { Config, PixelStreaming } from '@epicgames-ps/lib-pixelstreamingfrontend-ue5.8'
import { useEffect, useRef, useState } from 'react'

type Phase = 'connecting' | 'live' | 'ended'

/**
 * The interviewer's video and voice, streamed from the Unreal app with Pixel Streaming 2.
 * The voice must play here, in the browser, so the browser's echo cancellation can remove it from the microphone.
 */
export function InterviewerStream({ signallingUrl }: { signallingUrl: string }) {
  const parent = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('connecting')
  const [needsClick, setNeedsClick] = useState(false)
  const stream = useRef<PixelStreaming | null>(null)

  useEffect(() => {
    const config = new Config({
      useUrlParams: false,
      initialSettings: {
        ss: signallingUrl,
        AutoConnect: true,
        AutoPlayVideo: true,
        StartVideoMuted: false,
        WaitForStreamer: true,
        // A video call, not a game: the candidate's keyboard and mouse must never reach Unreal.
        KeyboardInput: false,
        MouseInput: false,
        TouchInput: false,
        GamepadInput: false,
      },
    })
    const ps = new PixelStreaming(config, { videoElementParent: parent.current! })
    stream.current = ps
    ps.addEventListener('videoInitialized', () => setPhase('live'))
    ps.addEventListener('playStreamRejected', () => setNeedsClick(true)) // autoplay with sound was blocked
    ps.addEventListener('webRtcDisconnected', () => setPhase('ended'))
    ps.addEventListener('webRtcConnecting', () => setPhase('connecting'))
    return () => {
      ps.disconnect()
      stream.current = null
    }
  }, [signallingUrl])

  return (
    <div className="stream">
      <div ref={parent} className="stream-video" />
      {phase !== 'live' && <div className="stream-overlay">{phase === 'connecting' ? 'Connecting to the interviewer...' : 'The interviewer stream ended.'}</div>}
      {needsClick && (
        <button
          className="primary stream-overlay"
          onClick={() => {
            stream.current?.play()
            setNeedsClick(false)
          }}
        >
          Click to start the call
        </button>
      )}
    </div>
  )
}
