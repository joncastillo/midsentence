// The interviewer's voice on the hosted address: the visitor's own device speaks, which costs nothing and works on phones.
// On the PC the voice comes from the backend with the animated face instead (practiceApi.say).

const PREFERRED = [/Sonia/i, /Libby/i, /Google UK English Female/i, /Serena/i, /Kate/i, /Martha/i, /Stephanie/i, /Female/i]

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'))
  const british = voices.filter((v) => /en[-_]gb/i.test(v.lang))
  for (const pool of [british, voices])
    for (const want of PREFERRED) {
      const hit = pool.find((v) => want.test(v.name))
      if (hit) return hit
    }
  return british[0] ?? voices[0]
}

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window

export function stopSpeaking(): void {
  if (canSpeak()) speechSynthesis.cancel()
}

/**
 * Says the text aloud, replacing anything being said; resolves when she has finished (or was cut off, or could not speak).
 * Phones allow speech only after a tap on the page.
 */
export function speak(text: string): Promise<void> {
  if (!canSpeak() || !text.trim()) return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    let giveUp = 0
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(giveUp)
      resolve()
    }
    const attempt = (voice: SpeechSynthesisVoice | undefined, last: boolean) => {
      speechSynthesis.cancel()
      speechSynthesis.resume() // Chrome can be left paused by an earlier long sentence, and then says nothing at all
      const say = new SpeechSynthesisUtterance(text)
      if (voice) say.voice = voice
      say.lang = voice?.lang ?? 'en-GB'
      say.rate = 1
      let started = false
      say.onstart = () => (started = true)
      say.onend = finish
      say.onerror = () => (last || started ? finish() : attempt(undefined, true))
      // A voice that is fetched from the network (Chrome's "Google" voices) can fail without a word or an error: if she
      // has not begun within two seconds, say it with the device's own default voice instead.
      if (!last) setTimeout(() => !started && !done && attempt(undefined, true), 2000)
      // Some phones never report the end: give up waiting after a generous estimate of how long the sentence takes.
      clearTimeout(giveUp)
      giveUp = window.setTimeout(finish, 4500 + text.length * 90)
      speechSynthesis.speak(say)
    }
    attempt(pickVoice(), false)
  })
}

// Some browsers fill the voice list late; asking once early makes the first question use the right voice.
if (canSpeak()) speechSynthesis.getVoices()
