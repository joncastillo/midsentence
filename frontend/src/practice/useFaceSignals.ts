/**
 * Camera-based delivery signals (eye contact, head movement, smile, blinks), computed entirely in the browser.
 *
 * PRIVACY: the video never leaves this machine. Frames go from the camera straight into MediaPipe's FaceLandmarker
 * (WebAssembly, loaded from this app's own origin under /mediapipe: no CDN, no network call at analysis time).
 * No frames, images or landmarks are stored or sent anywhere. Each analysed frame is reduced to a dozen numbers
 * (FaceSample), those are held in memory only while an answer is being recorded, and the only thing that leaves
 * this hook is the numeric FaceSummary returned by endAnswer().
 *
 * The maths (gaze, head pose, thresholds, summary, note wording) is in faceMetrics.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { FaceLandmarker, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision'
import { BUSY_SPEED, bodySample, postureNow, summariseBody, type BodySample, type Point } from './bodyMetrics'
import { absentSample, sampleFromFace, summarise } from './faceMetrics.ts'
import type { FaceSample, FaceSummary } from './faceMetrics.ts'

export type { FaceSample, FaceSummary } from './faceMetrics.ts'

export type FaceSignalsStatus = 'off' | 'starting' | 'on' | 'blocked' | 'unsupported'

const ASSETS = `${import.meta.env.BASE_URL}mediapipe`
/** At most one model runs per camera frame, and not more often than this (user, 2026-12-12: face, pose and hands in one
 * frame four times a second blocked the page, and the interviewer's face fell behind on a desktop PC). */
const MIN_FRAME_INTERVAL_MS = 75
/** The face (eyes, smile) about 8 times a second; pose and hands take turns in between, each about 2.5 a second. */
const FACE_INTERVAL_MS = 125
/** A model may use at most this share of the page's time: slower computers check less often by themselves. */
const MAX_SHARE = 0.2
/** Timer period where requestVideoFrameCallback is missing (about 12 a second). */
const FALLBACK_TIMER_MS = 83
/** `live` is refreshed at most this often, so the caller re-renders about 5 times a second, not 30. */
const LIVE_UPDATE_MS = 200
/** How often to check that the caller's <video> element is still the one being read. */
const ELEMENT_CHECK_MS = 500

type Vision = typeof import('@mediapipe/tasks-vision')
type Fileset = Awaited<ReturnType<Vision['FilesetResolver']['forVisionTasks']>>

// The library and its wasm runtime are fetched once per page, on first enable(), and kept out of the main bundle.
let runtime: Promise<{ vision: Vision; fileset: Fileset }> | null = null
function loadRuntime() {
  runtime ??= (async () => {
    const vision = await import('@mediapipe/tasks-vision')
    const fileset = await vision.FilesetResolver.forVisionTasks(`${ASSETS}/wasm`)
    return { vision, fileset }
  })()
  runtime.catch(() => {
    runtime = null // let a later enable() try again
  })
  return runtime
}

async function createLandmarker(): Promise<FaceLandmarker> {
  const { vision, fileset } = await loadRuntime()
  const create = (delegate: 'GPU' | 'CPU') =>
    vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${ASSETS}/face_landmarker.task`, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    })
  try {
    return await create('GPU')
  } catch {
    return await create('CPU') // no WebGL2, or the GPU graph failed to start
  }
}

/** Shoulders and hands, when the device can run them as well: without them only the face is read. */
async function createBody(): Promise<{ pose: PoseLandmarker; hands: HandLandmarker } | null> {
  try {
    const { vision, fileset } = await loadRuntime()
    const pose = await vision.PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: `${ASSETS}/pose_landmarker_lite.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numPoses: 1 })
    const hands = await vision.HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: `${ASSETS}/hand_landmarker.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2 })
    return { pose, hands }
  } catch {
    return null
  }
}
const BODY_INTERVAL_MS = 200 // one of pose or hands each time, so each runs every 400 ms

/** What the body is doing right now, for the live coach. */
export type BodyNow = { touching: boolean; slouching: boolean; fidgeting: boolean; seen: boolean; tilted: boolean }

function cameraErrorStatus(err: unknown): 'blocked' | 'unsupported' {
  const name = err instanceof DOMException ? err.name : ''
  // NotReadableError: a camera exists but another program holds it, which the user can fix like a permission.
  return name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotReadableError' ? 'blocked' : 'unsupported'
}

export function useFaceSignals(): {
  videoRef: RefObject<HTMLVideoElement | null>
  status: FaceSignalsStatus
  live: FaceSample | null
  /** posture and hands right now; null when they are not being read */
  body: BodyNow | null
  enable(): Promise<void>
  disable(): void
  beginAnswer(): void
  endAnswer(): FaceSummary | null
} {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [status, setStatusState] = useState<FaceSignalsStatus>('off')
  const [live, setLive] = useState<FaceSample | null>(null)

  const statusRef = useRef<FaceSignalsStatus>('off')
  const samplesRef = useRef<FaceSample[] | null>(null) // non-null only between beginAnswer() and endAnswer()
  const bodyRef = useRef<BodySample[] | null>(null) // the same, for shoulders and hands
  const [body, setBody] = useState<BodyNow | null>(null)
  const generationRef = useRef(0) // bumped on every teardown; stale async work compares and gives up
  const cleanupRef = useRef<() => void>(() => {}) // releases whatever the current enable() has acquired so far

  const setStatus = useCallback((s: FaceSignalsStatus) => {
    statusRef.current = s
    setStatusState(s)
  }, [])

  const teardown = useCallback(() => {
    generationRef.current++
    const cleanup = cleanupRef.current
    cleanupRef.current = () => {}
    cleanup()
  }, [])

  const disable = useCallback(() => {
    teardown()
    samplesRef.current = null
    setLive(null)
    setStatus('off')
  }, [setStatus, teardown])

  const enable = useCallback(async () => {
    if (statusRef.current === 'starting' || statusRef.current === 'on') return
    teardown()
    const generation = generationRef.current
    const stale = () => generation !== generationRef.current

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unsupported')
      return
    }
    setStatus('starting')

    let stream: MediaStream
    try {
      // The camera chosen in Options (user, 2026-12-13: NVIDIA Broadcast's camera is a separate one), else the default.
      const chosen = chosenCamera()
      const video = { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }
      stream = await navigator.mediaDevices
        .getUserMedia({ audio: false, video: chosen ? { ...video, deviceId: { exact: chosen } } : video })
        .catch((e) => (chosen ? navigator.mediaDevices.getUserMedia({ audio: false, video }) : Promise.reject(e))) // unplugged: the default
    } catch (err) {
      if (!stale()) setStatus(cameraErrorStatus(err))
      return
    }
    const stopStream = () => stream.getTracks().forEach((t) => t.stop())
    if (stale()) {
      stopStream()
      return
    }
    // From here the camera is live: make sure any exit path, including disable() during the model load, stops it.
    cleanupRef.current = stopStream

    let landmarker: FaceLandmarker
    try {
      landmarker = await createLandmarker()
    } catch {
      if (!stale()) {
        teardown()
        setStatus('unsupported')
      }
      return
    }
    if (stale()) {
      landmarker.close()
      return
    }

    const bodyModels = await createBody()
    if (stale()) {
      landmarker.close()
      bodyModels?.pose.close()
      bodyModels?.hands.close()
      return
    }
    let lastBody = -Infinity
    let bodyBefore: { t: number; wrists: Point[] } | null = null

    // ---- Analysis loop ----
    const t0 = performance.now()
    let stopped = false
    let busy = false
    let lastAnalysed = -Infinity
    let lastFace = -Infinity
    let cost = 0 // how long one model takes on this computer, averaged (ms)
    let bodyTurn: 'pose' | 'hands' = 'pose'
    let lastPose: Parameters<typeof bodySample>[1] = undefined
    let lastHands: Parameters<typeof bodySample>[2] = []
    let lastLive = -Infinity
    const session: BodySample[] = [] // every body sample of this camera session, about the last minute: the posture baseline
    let lastStamp = 0
    let armedOn: HTMLVideoElement | null = null
    let frameCallback = 0
    let timer = 0

    const analyse = (video: HTMLVideoElement) => {
      const now = performance.now()
      // Skip when the previous detect is still running, when it is too soon, or when there is no picture yet.
      // Spaced so the models use at most MAX_SHARE of the page's time on this computer.
      const stretch = Math.max(1, cost / MAX_SHARE / MIN_FRAME_INTERVAL_MS)
      if (busy || now - lastAnalysed < MIN_FRAME_INTERVAL_MS * stretch) return
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) return
      const bodyDue = !!bodyModels && now - lastBody >= BODY_INTERVAL_MS * stretch
      const faceDue = now - lastFace >= FACE_INTERVAL_MS * stretch
      if (!bodyDue && !faceDue) return
      busy = true
      lastAnalysed = now
      try {
        const stamp = Math.max(now, lastStamp + 1) // MediaPipe requires strictly increasing timestamps
        lastStamp = stamp
        const t = (now - t0) / 1000
        // One model this frame: the body when it is due and the face was just read, else the face.
        if (bodyModels && bodyDue && (!faceDue || now - lastFace < FACE_INTERVAL_MS * stretch * 1.5)) {
          lastBody = now
          if (bodyTurn === 'pose') lastPose = bodyModels.pose.detectForVideo(video, stamp).landmarks?.[0]
          else {
            lastHands = bodyModels.hands.detectForVideo(video, stamp).landmarks ?? []
            const made = bodySample(t, lastPose, lastHands, bodyBefore)
            bodyBefore = { t, wrists: made.wrists }
            bodyRef.current?.push(made.sample) // the answer's own samples, for its summary
            session.push(made.sample)
            while (session.length && session[0].t < t - 60) session.shift()
            const p = postureNow(made.sample, session)
            setBody({ touching: made.sample.handOnFace, slouching: p.slouching, fidgeting: made.sample.handSpeed > BUSY_SPEED, seen: p.seen, tilted: p.tilted })
          }
          bodyTurn = bodyTurn === 'pose' ? 'hands' : 'pose'
          return
        }
        lastFace = now
        const result = landmarker.detectForVideo(video, stamp)
        const shapes = result.faceBlendshapes?.[0]?.categories
        const sample = shapes
          ? sampleFromFace(t, shapes, result.facialTransformationMatrixes?.[0]?.data)
          : absentSample(t)
        samplesRef.current?.push(sample)
        if (now - lastLive >= LIVE_UPDATE_MS) {
          lastLive = now
          setLive(sample)
        }
      } catch {
        // One bad frame (for example the video element resizing mid-read) is not worth stopping for.
      } finally {
        busy = false
        const took = performance.now() - now
        cost = cost ? cost * 0.8 + took * 0.2 : took
      }
    }

    const disarm = () => {
      if (armedOn && frameCallback) armedOn.cancelVideoFrameCallback(frameCallback)
      if (timer) window.clearTimeout(timer)
      frameCallback = 0
      timer = 0
      armedOn = null
    }

    const arm = () => {
      if (stopped) return
      const video = videoRef.current
      if (!video) {
        armedOn = null // the element check below arms again once the caller has rendered the <video>
        return
      }
      if (video.srcObject !== stream) {
        video.srcObject = stream
        video.play().catch(() => {}) // muted + playsInline, so autoplay is normally allowed
      }
      armedOn = video
      if ('requestVideoFrameCallback' in video) {
        frameCallback = video.requestVideoFrameCallback(() => {
          frameCallback = 0
          if (stopped) return
          analyse(video)
          arm()
        })
      } else {
        timer = window.setTimeout(() => {
          timer = 0
          if (stopped) return
          analyse(video)
          arm()
        }, FALLBACK_TIMER_MS)
      }
    }

    // The caller may render the <video> only after status turns 'on', or swap it for another element later.
    const elementCheck = window.setInterval(() => {
      if (videoRef.current !== armedOn) {
        disarm()
        arm()
      }
    }, ELEMENT_CHECK_MS)

    cleanupRef.current = () => {
      stopped = true
      window.clearInterval(elementCheck)
      const video = armedOn
      disarm()
      stopStream()
      if (video && video.srcObject === stream) video.srcObject = null
      try {
        landmarker.close()
        bodyModels?.pose.close()
        bodyModels?.hands.close()
      } catch {
        // already closed
      }
      setBody(null)
    }

    setStatus('on')
    arm()
  }, [setStatus, teardown])

  const beginAnswer = useCallback(() => {
    samplesRef.current = []
    bodyRef.current = []
  }, [])

  const endAnswer = useCallback((): FaceSummary | null => {
    const samples = samplesRef.current
    samplesRef.current = null
    const bodySamples = bodyRef.current
    bodyRef.current = null
    if (statusRef.current !== 'on' || !samples || samples.length === 0) return null
    const summary = summarise(samples)
    const posture = bodySamples ? summariseBody(bodySamples) : null
    if (!posture) return summary
    // The scorer shows the first three notes: the face's first, then the body's, then whatever is left.
    const [first, ...rest] = summary.notes
    return { ...summary, body: posture, notes: [...(first ? [first] : []), ...posture.notes, ...rest].slice(0, 3) }
  }, [])

  // Unmount: stop the camera and free the model. No state updates here.
  useEffect(
    () => () => {
      teardown()
      samplesRef.current = null
      statusRef.current = 'off'
    },
    [teardown],
  )

  return { videoRef, status, live, body, enable, disable, beginAnswer, endAnswer }
}

/**
 * Where the interviewer's eyes, mouth and face are in a picture of her, as fractions of its width and height (for the
 * warnings drawn over her: StageWarnings.tsx). One still-picture model, made once and kept; null when it finds no face.
 * Runs on the device; the picture is the interviewer's own, never the candidate's camera.
 */
export type HerLayout = { eyes: [Box, Box]; mouth: { x: number; y: number }; face: Box }
type Box = { x: number; y: number; w: number; h: number }
let stillModel: Promise<FaceLandmarker> | null = null
export async function findHerFace(img: HTMLImageElement): Promise<HerLayout | null> {
  stillModel ??= loadRuntime().then(({ vision, fileset }) =>
    vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${ASSETS}/face_landmarker.task`, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 1,
    }),
  )
  stillModel.catch(() => (stillModel = null))
  const found = (await stillModel).detect(img).faceLandmarks?.[0]
  if (!found) return null
  const box = (ids: number[]): Box => {
    const xs = ids.map((i) => found[i].x)
    const ys = ids.map((i) => found[i].y)
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }
  // MediaPipe's face mesh: each eye's corners and lids, the lips' middle, the face's outline.
  return {
    eyes: [box([33, 133, 159, 145, 160, 144]), box([362, 263, 386, 374, 387, 373])],
    mouth: { x: (found[61].x + found[291].x) / 2, y: (found[13].y + found[14].y) / 2 },
    face: box([10, 152, 234, 454]),
  }
}

/** The camera picked in Options on this device (its deviceId), or '' for the browser's default. */
const CAMERA_KEY = 'ms.camera'
export const chosenCamera = () => localStorage.getItem(CAMERA_KEY) ?? ''
export const setChosenCamera = (id: string) => (id ? localStorage.setItem(CAMERA_KEY, id) : localStorage.removeItem(CAMERA_KEY))
/** The cameras the browser lists; their names only once the page has been allowed a camera. */
export async function listCameras(): Promise<{ id: string; label: string }[]> {
  const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])
  return (all ?? []).filter((d) => d.kind === 'videoinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }))
}
