/**
 * When the candidate starts and stops talking, from the loudness of 60 ms microphone frames (the turn-by-turn variant has
 * no speech model listening). The line follows the room: it falls at once to a quieter room and rises slowly, so a fan
 * stops counting as speech after some seconds. A key press is too short to count.
 */
export class Ear {
  private floor = 0.004
  private recent: boolean[] = []
  private talking = false
  private quiet = 0
  feed(frame: Int16Array): 'started' | 'stopped' | null {
    let sum = 0
    for (const v of frame) sum += (v / 32768) ** 2
    const level = Math.sqrt(sum / frame.length)
    const loud = level > Math.max(0.01, this.floor * 3)
    this.floor += (level - this.floor) * (level < this.floor ? 0.3 : 0.002)
    this.recent = [...this.recent.slice(-7), loud]
    this.quiet = loud ? 0 : this.quiet + 1
    if (!this.talking && this.recent.filter(Boolean).length >= 5) {
      this.talking = true
      return 'started'
    }
    if (this.talking && this.quiet >= 12) return this.hush()
    return null
  }
  /** Nobody is listened to now (the interviewer is speaking). */
  hush(): 'stopped' | null {
    const was = this.talking
    this.talking = false
    this.recent = []
    this.quiet = 0
    return was ? 'stopped' : null
  }
}
