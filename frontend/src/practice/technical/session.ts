import {wavOf} from '../../assist/capture'
import {practiceApi} from '../practiceApi'
import {openDuplex,type DuplexEvents,type DuplexSession} from '../duplexSession'
import {openTurns} from './turns'
import {Watch,type Check} from './mistakes'
import {canRun} from './drivers'
import {phases,plainCall,type Offer,type Challenge,type Turn,type Language,type TechnicalJob,type Reply,type Review} from './exercises'

type State={status:string;history:Turn[];error:string;live:boolean;busy:boolean;phase:number;writer:string;review?:Review;visual:boolean;ended:boolean;clock:number;muted:boolean}
export const initial:State={status:'Ready',history:[],error:'',live:false,busy:false,phase:0,writer:'',visual:false,ended:false,clock:0,muted:false}
/** live: the full-duplex voice. turns: turn by turn on the normal companion, with a coaching note on each answer. */
export type Mode='live'|'turns'
/** Turn by turn, what brings the interviewer's reply: a pause after speaking, or the Reply button. */
export type Replies='pause'|'ask'
const PAUSE_MS={live:1500,turns:4000}
type Options={job:TechnicalJob;offer:Offer;challenge:Challenge;language:Language|'';model:string;vision:string;mode:Mode;replies:Replies;liveUrl?:string;
  /** How readily the interviewer cuts in unasked: 40 often, 90 sometimes, 0 never. In both modes for mistakes seen while
   *  typing (user, 2026-12-25); with the live voice also after that many seconds of quiet, with a suggestion or pressure. */
  pressure?:number}
/** Why the interviewer cuts in: a stretch of quiet, mistakes the examples showed, or a look over code that cannot be run here. */
type Cut=''|'nudge'|'mistake'|'watch'
const LOOK_MS={still:6000,apart:45000} // that look: once the typing rests, and at most this often
type Work={code:string;tests:string;notes:string;image:()=>string}
type Patch=(state:State)=>void

export class RoundSession {
  private live?:DuplexSession
  private stopped=false
  private speaking=false
  private buffer:Float32Array[]=[]
  private heard:Float32Array[]=[]
  private silence?:number
  private timer?:number
  private pending?:AbortController
  private connection=new AbortController()
  private started=0
  private sharing=false
  private deadline=0
  private lastActivity=0
  private seen='' // the work as last looked at, and when it last changed: a nudge is told how long it has stood still
  private changed=0
  private watch=new Watch(Date.now())
  private mistake='' // what to cut in with, waiting for a moment nobody speaks
  private looked={at:0,work:''}
  private state={...initial}
  private options:Options
  private work:Work
  private update:Patch
  constructor(options:Options,work:Work,update:Patch){this.options=options;this.work=work;this.update=update}
  private set(patch:Partial<State>){
    if(this.stopped)return
    this.state={...this.state,...patch}
    this.update(this.state)
  }
  private add(role:Turn['role'],text:string){
    this.lastActivity=Date.now()
    this.set({history:[...this.state.history,{role,text}]})
  }
  private async say(text:string){
    if(!this.live)return
    this.add('interviewer',text)
    this.set({status:'Interviewer speaking'})
    await this.live.say(text)
    if(this.live&&!this.speaking&&!this.state.busy)this.set({status:'Listening'})
  }
  /** The examples were run on the work as typed. */
  private runs(){
    const {language,challenge}=this.options
    return !!language&&canRun(language,challenge.call??plainCall,challenge.tests,challenge.starters?.[language])
  }
  /** Another language was chosen: what passed in the one before says nothing about this one. */
  speak(language:Language){this.options={...this.options,language};this.watch.restart()}
  check(check:Check){
    const pressure=this.options.pressure??0
    const due=this.watch.note(check,pressure&&(pressure>40?5:3),Date.now())
    if(due)this.mistake=due
    else if(!check.kind)this.mistake='' // put right before anything was said
  }
  async start(){
    const {offer,challenge,mode,replies}=this.options
    const pressure=this.options.pressure??0
    this.set({status:mode==='live'?'Connecting live audio...':'Preparing the interviewer...',busy:true,error:''})
    try{
      const events:DuplexEvents={
        onFrame:pcm=>{
          if(this.state.muted || !this.live)return
          const data=Float32Array.from(pcm,x=>x/32768)
          if(this.speaking){
            this.heard.push(data)
            if(this.heard.length>=2600)this.finishSpeech()
          }else{
            this.buffer.push(data)
            if(this.buffer.length>14)this.buffer.shift()
          }
        },
        onYou:state=>{
          if(!this.live||this.state.muted||this.state.ended)return
          if(state==='started'){
            clearTimeout(this.silence)
            if(this.speaking || (mode==='turns'&&this.sharing))return // turn by turn, a noise must not lose a shared board
            this.pending?.abort()
            this.live.cancel()
            this.speaking=true
            this.heard.push(...this.buffer.splice(0))
            this.set({busy:false,status:'Listening to you',error:''})
          }else if(this.speaking){
            clearTimeout(this.silence)
            this.silence=window.setTimeout(()=>this.finishSpeech(),PAUSE_MS[mode])
          }
        },
        onEnd:problem=>{
          if(!this.live || this.stopped)return
          this.live=undefined
          clearTimeout(this.silence)
          clearInterval(this.timer)
          this.pending?.abort()
          this.set({status:'Disconnected',busy:false,live:false,error:problem||'The connection ended.'})
        }
      }
      this.live=mode==='live'
        ?await openDuplex('You are a technical interviewer. Read only the exact words provided. The candidate may interrupt. Do not add commentary.',events,{listenOnly:true,signal:this.connection.signal,url:this.options.liveUrl})
        :await openTurns(events,this.connection.signal)
      if(this.stopped){this.live.close();return}
      this.started=Date.now()
      this.watch=new Watch(this.started)
      this.looked={at:this.started,work:this.work.code}
      this.deadline=this.started+offer.minutes*60000
      this.set({busy:false,live:true,clock:offer.minutes*60})
      this.timer=window.setInterval(()=>{
        if(mode==='turns'&&this.state.busy)this.deadline+=1000 // waiting for a reply does not use up the round
        const clock=Math.max(0,Math.ceil((this.deadline-Date.now())/1000))
        this.set({clock})
        if(!clock){void this.finish();return}
        const work=offer.kind==='coding'?this.work.code:this.work.notes
        if(work!==this.seen){this.seen=work;this.changed=Date.now()}
        if(this.speaking||this.state.busy||this.state.muted||this.state.error)return
        const talking=this.state.status==='Interviewer speaking'
        if(this.mistake&&!talking){
          void this.submit('',false,false,false,false,'mistake')
          return
        }
        if(pressure&&!talking&&offer.kind==='coding'&&!this.runs()&&work.trim()!==this.looked.work.trim()&&
          Date.now()-this.changed>LOOK_MS.still&&Date.now()-this.looked.at>LOOK_MS.apart){
          this.looked={at:Date.now(),work}
          void this.submit('',false,false,false,false,'watch')
          return
        }
        if(mode==='turns'&&replies==='ask')return
        // Live voice (user, 2026-12-21): after a stretch of quiet the interviewer cuts in by itself, from the work as it stands.
        if(mode==='live'&&pressure&&Date.now()-this.lastActivity>pressure*1000){
          void this.submit('',false,false,false,false,'nudge')
          return
        }
        if(Date.now()-this.lastActivity>180000){
          this.lastActivity=Date.now()
          void this.say('How is it going? Walk me through the decision you are working on.')
        }
      },1000)
      await this.say('Hi, thanks for joining. We have '+offer.minutes+' minutes. '+(challenge.spoken??challenge.prompt)+' What would you like to clarify before we begin?')
    }catch(e){this.set({status:'Unable to start',busy:false,error:(e as Error).message})}
  }
  mute(){
    if(!this.live)return
    const muted=!this.state.muted
    for(const track of this.live.stream.getAudioTracks())track.enabled=!muted
    this.buffer=[]
    this.set({muted})
    if(muted&&this.speaking)this.finishSpeech()
  }
  private finishSpeech(){
    clearTimeout(this.silence)
    this.speaking=false
    if(this.options.mode==='turns'&&this.options.replies==='ask')void this.note()
    else void this.submit('',false,false,false,true)
  }
  /** Written down and kept until a reply is asked for. */
  private async note(){
    const request=new AbortController()
    this.pending=request
    try{
      await this.transcribe(request.signal)
      if(!request.signal.aborted)this.set({status:'Listening'})
    }catch(e){
      if(!request.signal.aborted)this.set({error:(e as Error).message,status:'Waiting'})
    }
  }
  /** Cuts the interviewer's voice; the words stay in the conversation. */
  skip(){this.live?.cancel()}
  private async transcribe(signal:AbortSignal){
    if(!this.heard.length)return
    this.set({status:'Transcribing...'})
    const frames=this.heard.length
    const {text}=await practiceApi.transcribe(wavOf(this.heard.slice(0,frames)),signal)
    if(signal.aborted)return
    this.heard.splice(0,frames)
    if(text.trim())this.told(text.trim())
  }
  private told(text:string){
    this.watch.heard(text)
    this.add('candidate',text)
  }
  async submit(typed='',share=false,review=false,withoutImage=false,auto=false,cut:Cut=''){
    if(this.stopped || (!review && (!this.live||this.state.busy||this.state.ended)))return
    const {offer,job,challenge,model,vision,language,mode}=this.options
    clearTimeout(this.silence)
    this.speaking=false
    this.live?.cancel()
    this.pending?.abort()
    const request=new AbortController()
    this.pending=request
    const {signal}=request
    this.sharing=share
    const quiet=Math.round((Date.now()-this.lastActivity)/1000)
    if(cut)this.lastActivity=Date.now() // also when it fails: the next one waits its turn
    this.set(cut?{busy:true}:{busy:true,error:'',status:'Reviewing...'})
    if(typed.trim())this.told(typed.trim())
    try{
      await this.transcribe(signal)
      if(signal.aborted)return
      if(auto && mode==='turns' && this.state.history.at(-1)?.role!=='candidate'){ // a noise, no words: nothing to answer
        this.set({busy:false,status:'Listening'})
        return
      }
      const image=!withoutImage && (share||review) && offer.kind==='design'?this.work.image():''
      if(share && offer.kind==='design' && !image)throw Error('Draw something first, then share the board.')
      if(share)this.add('candidate',image?'[Shared my whiteboard for review]':'[Shared my current implementation and test results]')
      const stages=phases[offer.kind]
      const index=this.state.phase
      const mistake=this.mistake
      this.mistake=''
      if(!cut)this.set({status:review?'Preparing assessment...':image?'Reading the diagram...':'Interviewer thinking...'})
      const history=this.state.history.filter(t=>t.role!=='coach')
      const response=await fetch('/api/practice/technical',{method:'POST',signal,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({signature:job.signature,kind:offer.kind,review,coaching:mode==='turns',model:image?vision:model,image,
          pressure:mode==='live'&&!!this.options.pressure,cut,quiet,...(mistake&&{mistake:mistake.slice(0,800)}),
          ...(offer.kind==='coding'&&!review&&{stuck:this.watch.stuck(Date.now())}),unchanged:Math.round((Date.now()-(this.changed||this.started))/1000),
          brief:{name:challenge.name,prompt:challenge.prompt,example:challenge.example,follow:challenge.follow,scale:challenge.scale,...(challenge.hints?.length&&{privateHints:challenge.hints})},language,phase:{current:stages[index],next:stages[index+1]||'Wrap up, invite one candidate question',stages},
          remaining:this.state.clock,work:offer.kind==='coding'?this.work.code:this.work.notes,tests:this.work.tests,
          history:history.length>32?[...history.slice(0,2),...history.slice(-30)]:history})})
      const result=await response.json()
      if(signal.aborted)return
      if(!response.ok)throw Error(result.detail||'The interviewer could not respond.')
      if(review){
        const r=result as Review
        this.set({review:r,busy:false,status:'Assessment complete',writer:r.writer,visual:r.visual})
        return
      }
      const r=result as Reply
      this.set({writer:r.writer,visual:r.visual||this.state.visual,phase:Math.min(stages.length-1,index+Number(r.advance)),busy:false})
      this.sharing=false
      if(!r.speech.trim())return // looked, and there was nothing to say
      if(r.coach)this.add('coach',r.coach)
      await this.say(r.speech)
    }catch(e){
      if(signal.aborted)return
      if(cut)this.set({busy:false}) // an interjection that could not be written is simply not made
      else this.set({busy:false,error:(e as Error).message,status:review?'Review paused':'Waiting'})
    }finally{if(this.pending===request)this.sharing=false}
  }
  async finish(withoutImage=false){
    if(this.stopped)return
    clearTimeout(this.silence);clearInterval(this.timer)
    this.pending?.abort()
    this.speaking=false
    const live=this.live
    this.live=undefined
    live?.close()
    this.set({ended:true,live:false})
    await this.submit('',false,true,withoutImage)
  }
  dispose(){
    this.stopped=true
    this.connection.abort()
    this.pending?.abort()
    clearInterval(this.timer);clearTimeout(this.silence)
    this.live?.close()
    this.heard=[];this.buffer=[]
  }
}
