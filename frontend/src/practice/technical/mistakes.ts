// What the examples say while the solution is typed, and when the interviewer steps in (user, 2026-12-25: "as the user types,
// and make too many mistakes, the interviewer can interrupt", and hesitant clues, freely given only "if user is too stuck").
/** One run of the examples. blank: nothing written yet. soft: a miss that may still be right. setup: the run could not be made. */
export type Check={kind:''|'syntax'|'runtime'|'timeout'|'wrong'|'setup';text:string;passed:number;total:number;blank?:boolean;soft?:boolean}
/** level 0: hold back; 1: a small nudge; 2: a concrete clue; 3: too stuck, name the first step. */
export type Stuck={level:0|1|2|3;minutes:number;failed:number;asked:number}

const APART_MS=45_000 // between two interruptions for mistakes
const ASKS=/\b(?:hints?|clues?|(?:i'?m|am|bit|still|really|totally) (?:stuck|lost)|no idea|(?:help|point) me|(?:don'?t|do not) (?:know|see) (?:how|what|where|why)|not sure (?:how|what|where)|give me (?:a|some|something))\b/i

export class Watch{
  private best=0
  private last:Check|null=null
  private score=0
  private failed=0
  private asked=0
  private cut=-Infinity
  private since:number
  constructor(now:number){this.since=now}
  private progress(now:number){this.since=now;this.failed=0;this.asked=0}
  /** Starts over in another language: only clues asked for and the time carry on. */
  restart(){this.best=0;this.last=null;this.score=0;this.failed=0}
  /** Takes one check; returns what to interrupt with once `limit` mistakes have piled up (0: never), else ''. */
  note(check:Check,limit:number,now:number):string{
    const before=this.last
    if(check.soft||check.blank||check.kind==='setup')return ''
    this.last=check
    if(!check.kind){this.score=0;this.best=check.total;this.progress(now);return ''}
    if(check.passed>this.best){this.best=check.passed;this.score=0;this.progress(now)}
    this.failed++
    // Half a line reads as a syntax error: only one still there at the next pause counts. Breaking what worked counts twice.
    this.score+=check.kind==='syntax'?Number(before?.kind==='syntax'):before&&check.passed<before.passed?2:1
    if(!limit||this.score<limit||now-this.cut<APART_MS)return ''
    this.score=0
    this.cut=now
    return check.text
  }
  /** The candidate's words, for how often a clue was asked for. */
  heard(text:string){if(ASKS.test(text))this.asked++}
  stuck(now:number):Stuck{
    const minutes=Math.floor((now-this.since)/60_000)
    const points=this.asked+Math.floor(minutes/4)+Math.floor(this.failed/5)
    return {level:Math.max(0,Math.min(3,points-1)) as Stuck['level'],minutes,failed:this.failed,asked:this.asked}
  }
}
