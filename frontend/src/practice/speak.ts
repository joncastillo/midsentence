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
  speechSynthesis.cancel()
  return new Promise((resolve) => {
    const say = new SpeechSynthesisUtterance(text)
    const voice = pickVoice()
    if (voice) say.voice = voice
    say.lang = voice?.lang ?? 'en-GB'
    say.rate = 1
    // Some phones never report the end: give up waiting after a generous estimate of how long the sentence takes.
    const giveUp = setTimeout(resolve, 2500 + text.length * 90)
    say.onend = say.onerror = () => {
      clearTimeout(giveUp)
      resolve()
    }
    speechSynthesis.speak(say)
  })
}

// Some browsers fill the voice list late; asking once early makes the first question use the right voice.
if (canSpeak()) speechSynthesis.getVoices()
