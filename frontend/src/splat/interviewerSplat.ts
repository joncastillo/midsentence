import { useEffect, useState } from 'react'

// Which trained splat head is the interviewer, if any (user, 2026-12-13: "why cant i select a splat? can you fix that?").
// Kept on the device; Selection in the Interviewer tab sets it, choosing a drawn (Flash) face clears it. While one is
// chosen the question screen draws the splat in place of the picture and the moving face, and it speaks the lines itself
// (Kokoro on the companion, then wav2arkit for its mouth): the speaker below is what the screen's say() calls.

export type SplatChoice = { project: string; n: number; avatar: string; limits: Record<string, number> | null }
export type SplatSpeaker = { say: (text: string) => Promise<void>; hush: () => void }

const KEY = 'ms.splatface'
const EVENT = 'ms:splatface'

export function splatChoice(): SplatChoice | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SplatChoice | null
    return c && typeof c.avatar === 'string' ? c : null
  } catch {
    return null
  }
}

export function setSplatChoice(c: SplatChoice | null): void {
  if (c) localStorage.setItem(KEY, JSON.stringify(c))
  else localStorage.removeItem(KEY)
  window.dispatchEvent(new Event(EVENT))
}

export function useSplatChoice(): SplatChoice | null {
  const [c, setC] = useState(splatChoice)
  useEffect(() => {
    const on = () => setC(splatChoice())
    window.addEventListener(EVENT, on)
    window.addEventListener('storage', on)
    return () => (window.removeEventListener(EVENT, on), window.removeEventListener('storage', on))
  }, [])
  return c
}

let speaker: SplatSpeaker | null = null
/** The splat on screen that can speak now, or null (not chosen, still loading, or failed). */
export const splatSpeaker = () => speaker
export const setSplatSpeaker = (s: SplatSpeaker | null) => void (speaker = s)
