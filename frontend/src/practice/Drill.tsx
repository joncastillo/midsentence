import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '../Icons'
import { NeuralInterviewer } from '../interview/NeuralInterviewer'
import { practiceApi, type AttemptResult, type Group, type Question, type Section } from './practiceApi'
import { useFaceSignals } from './useFaceSignals'

type Phase = 'ready' | 'recording' | 'scoring' | 'feedback'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** One question, practised until it passes: ask, answer, feedback, try again. */
export function Drill({
  section,
  group,
  question,
  hasNext,
  onNext,
  onBack,
  onScored,
  interviewerOn,
  canAnswer,
}: {
  interviewerOn: boolean
  canAnswer: boolean
  section: Section
  group: Group
  question: Question
  hasNext: boolean
  onNext: () => void
  onBack: () => void
  onScored: () => void
}) {
  const [phase, setPhase] = useState<Phase>('ready')
  const [result, setResult] = useState<AttemptResult | null>(null)
  const [history, setHistory] = useState<number[]>([])
  const [error, setError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const [showTranscript, setShowTranscript] = useState(false)
  const face = useFaceSignals()
  const recorder = useRef<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null)

  // A new question starts clean, and the interviewer asks it aloud.
  useEffect(() => {
    setPhase('ready')
    setResult(null)
    setHistory([])
    setError(null)
    practiceApi.say(question.text).catch(() => {})
    return () => recorder.current?.cancel()
  }, [question.id, question.text])

  const startAnswer = async () => {
    setError(null)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    } catch {
      setError('The microphone is blocked. Allow it for this page in the browser, then press Answer again.')
      return
    }
    const media = new MediaRecorder(stream)
    const chunks: Blob[] = []
    media.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const audio = new AudioContext()
    const analyser = audio.createAnalyser()
    analyser.fftSize = 512
    audio.createMediaStreamSource(stream).connect(analyser)
    const samples = new Uint8Array(analyser.fftSize)
    const began = performance.now()
    const tick = setInterval(() => {
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128)
      setLevel(peak)
      setElapsed((performance.now() - began) / 1000)
    }, 100)
    const release = () => {
      clearInterval(tick)
      stream.getTracks().forEach((t) => t.stop())
      void audio.close()
      setLevel(0)
      recorder.current = null
    }
    recorder.current = {
      stop: () =>
        new Promise<Blob>((resolve) => {
          media.onstop = () => {
            release()
            resolve(new Blob(chunks, { type: media.mimeType }))
          }
          media.stop()
        }),
      cancel: () => {
        if (media.state !== 'inactive') media.stop()
        release()
      },
    }
    media.start(1000)
    face.beginAnswer()
    setElapsed(0)
    setPhase('recording')
  }

  const finishAnswer = async () => {
    if (!recorder.current) return
    const blob = await recorder.current.stop()
    const summary = face.endAnswer()
    setPhase('scoring')
    try {
      const r = await practiceApi.attempt(section.id, group.id, question.id, blob, summary)
      setResult(r)
      setHistory((h) => [...h, r.average])
      setShowTranscript(false)
      setPhase('feedback')
      onScored()
      if (r.spoken) practiceApi.say(r.spoken).catch(() => {})
    } catch (e) {
      setError((e as Error).message)
      setPhase('ready')
    }
  }

  const [lo, hi] = question.target_seconds
  return (
    <div className={`drill is-${phase}`}>
      <button className="link back" onClick={onBack}>
        <Icon name="back" />
        <span>
          {section.title} · {group.title}
        </span>
      </button>
      <div className="drill-top">
        <div className="drill-stage">
          <NeuralInterviewer autoStart off={!interviewerOn} />
          {face.status === 'on' && <video ref={face.videoRef} className="selfview" muted playsInline />}
        </div>
        <div className="drill-question">
          <p className="eyebrow">Your question</p>
          <h3 className="question-text">{question.text}</h3>
          {question.tip && (
            <p className="tip">
              <Icon name="spark" />
              <span>
                <strong>Tip:</strong> {question.tip}
              </span>
            </p>
          )}
          <p className="muted">
            Aim for {lo}–{hi} seconds.
          </p>
          {error && <p className="error" role="alert">{error}</p>}
          {phase !== 'feedback' && (
            <div className="drill-actions">
              {phase === 'ready' && (
                <>
                  <button className="primary big" onClick={() => void startAnswer()} disabled={!canAnswer} title={canAnswer ? undefined : "Answers can't be scored at this address yet"}>
                    <Icon name="mic" />
                    {history.length ? 'Try again' : 'Answer'}
                  </button>
                  <button onClick={() => practiceApi.say(question.text).catch((e: Error) => setError(e.message))}>
                    <Icon name="sound" />
                    Hear the question
                  </button>
                </>
              )}
              {phase === 'recording' && (
                <>
                  <button className="primary big" onClick={() => void finishAnswer()}>
                    <Icon name="stop" />
                    Done
                  </button>
                  <div className="rec-status">
                    <span className="rec-pill">
                      <i className="rec-dot" aria-hidden="true" />
                      Recording
                    </span>
                    <span className="timer" aria-live="off">
                      {clock(elapsed)}
                    </span>
                    <span className="mic" aria-label="Microphone level">
                      <span style={{ width: `${Math.min(100, level * 160)}%` }} />
                    </span>
                  </div>
                </>
              )}
              {phase === 'scoring' && (
                <p className="scoring" role="status">
                  <span className="spinner" aria-hidden="true" />
                  Listening back to your answer…
                </p>
              )}
            </div>
          )}
          {face.status === 'off' && (
            <>
              <button className="link" onClick={() => void face.enable()}>
                <Icon name="camera" />
                Get tips on eye contact and expression
              </button>
              <p className="muted camera-note">Uses your camera. Your video stays on this device.</p>
            </>
          )}
          {face.status === 'starting' && <p className="muted" role="status">Starting the camera…</p>}
          {face.status === 'blocked' && <p className="muted">The camera is blocked or in use by another app.</p>}
          {face.status === 'unsupported' && <p className="muted">Camera tips are not available in this browser.</p>}
          {face.status === 'on' && phase === 'recording' && face.live && (
            <p className={face.live.lookingAtCamera ? 'muted' : 'hint'}>
              {face.live.facePresent ? (face.live.lookingAtCamera ? 'Eye contact: good' : 'Look back at the camera') : 'Your face is out of frame'}
            </p>
          )}
        </div>
      </div>

      {phase === 'feedback' && result && (
        <section className={`panel feedback ${result.passed ? 'passed' : ''}`} aria-live="polite">
          <div className="verdict">
            <div
              className={`average ${result.passed ? 'pass' : ''}`}
              style={
                {
                  '--pct': Math.max(0, Math.min(100, (result.average / 5) * 100)),
                  '--mark': `${(result.pass_average / 5) * 360}deg`,
                } as CSSProperties
              }
            >
              <svg className="ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                <circle className="ring-track" cx="50" cy="50" r="44" />
                <circle className="ring-fill" cx="50" cy="50" r="44" pathLength="100" />
                <line className="ring-mark" x1="50" y1="-1" x2="50" y2="13" />
              </svg>
              <span className="average-num">
                <strong>{result.average.toFixed(1)}</strong>
                <span>of 5</span>
              </span>
              {result.passed && (
                <span className="sparkles" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <i key={n} style={{ '--i': n } as CSSProperties} />
                  ))}
                </span>
              )}
            </div>
            <div className="verdict-text">
              {result.passed && (
                <span className="badge pass">
                  <Icon name="check" />
                  Passed
                </span>
              )}
              <h3>{result.passed ? 'That answer passes. Well done.' : `Attempt ${result.attempt}: getting there.`}</h3>
              <p className="muted">
                {result.passed
                  ? `You needed ${result.pass_average.toFixed(1)}.`
                  : `You need an average of ${result.pass_average.toFixed(1)} to pass this question.`}
                {history.length > 1 && <> Your attempts so far: {history.map((h) => h.toFixed(1)).join(' → ')}.</>}
              </p>
            </div>
          </div>
          <ul className="scores">
            {result.scores.map((s, row) => (
              <li key={s.id} style={{ '--row': row } as CSSProperties}>
                <span className="score-title">{s.title}</span>
                <span className="score-val">
                  <span className="dots" role="img" aria-label={`${s.score} of 5`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <i key={n} className={n <= s.score ? 'on' : ''} style={{ '--i': n } as CSSProperties} />
                    ))}
                  </span>
                  <span className="score-num" aria-hidden="true">
                    {s.score}/5
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <div className="columns">
            <div className="fb-block">
              <h4>
                <Icon name="check" />
                What worked
              </h4>
              <ul>{result.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
            <div className="fb-block">
              <h4>
                <Icon name="next" />
                {result.passed ? 'To make it even better' : 'Change this next time'}
              </h4>
              <ul>{result.improvements.map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
          </div>
          {result.example && (
            <p className="example">
              <span className="eyebrow">For example</span>
              {result.example}
            </p>
          )}
          <div className="columns">
            <div className="fb-block">
              <h4>
                <Icon name="sound" />
                How you sounded
              </h4>
              <ul>{result.delivery.notes.map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
            {result.presence_notes.length > 0 && (
              <div className="fb-block">
                <h4>
                  <Icon name="camera" />
                  On camera
                </h4>
                <ul>{result.presence_notes.map((s, i) => <li key={i}>{s}</li>)}</ul>
              </div>
            )}
          </div>
          <button className="link" aria-expanded={showTranscript} onClick={() => setShowTranscript((v) => !v)}>
            {showTranscript ? 'Hide' : 'Show'} what I heard
          </button>
          {showTranscript && <p className="transcript">{result.transcript}</p>}
          <div className="feedback-actions">
            {!result.passed && result.attempt < result.max_attempts && (
              <button className="primary big" onClick={() => setPhase('ready')}>
                <Icon name="retry" />
                Try again
              </button>
            )}
            {hasNext && (
              <button className={result.passed ? 'primary big' : ''} onClick={onNext}>
                Next question
                <Icon name="next" />
              </button>
            )}
            {!result.passed && result.attempt >= result.max_attempts && (
              <button onClick={() => setPhase('ready')}>One more try</button>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
