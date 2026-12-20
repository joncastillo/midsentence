import {wavOf} from '../../assist/capture'
import {practiceApi} from '../practiceApi'
import {openDuplex,type DuplexEvents,type DuplexSession} from '../duplexSession'
import {openTurns} from './turns'
import {phases,type Offer,type Challenge,type Turn,type TechnicalJob,type Reply,type Review} from './exercises'

type State={status:string;history:Turn[];error:string;live:boolean;busy:boolean;phase:number;writer:string;review?:Review;visual:boolean;ended:boolean;clock:number;muted:boolean}
export const initial:State={status:'Ready',history:[],error:'',live:false,busy:false,phase:0,writer:'',visual:false,ended:false,clock:0,muted:false}
/** live: the full-duplex voice. turns: turn by turn on the normal companion, with a coaching note on each answer. */
export type Mode='live'|'turns'
/** Turn by turn, what brings the interviewer's reply: a pause after speaking, or the Reply button. */
export type Replies='pause'|'ask'
const PAUSE_MS={live:1500,turns:4000}
type Options={job:TechnicalJob;offer:Offer;challenge:Challenge;language:string;model:string;vision:string;mode:Mode;replies:Replies;liveUrl?:string;
  /** Live voice: seconds of quiet after which the interviewer cuts in unasked with a suggestion, a hint or pressure; 0 = never. */
  pressure?:number}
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
  async start(){
    const {offer,challenge,mode,replies}=this.options
    const pressure=mode==='live'?(this.options.pressure??0):0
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
      this.deadline=this.started+offer.minutes*60000
      this.set({busy:false,live:true,clock:offer.minutes*60})
      this.timer=window.setInterval(()=>{
        if(mode==='turns'&&this.state.busy)this.deadline+=1000 // waiting for a reply does not use up the round
        const clock=Math.max(0,Math.ceil((this.deadline-Date.now())/1000))
        this.set({clock})
        if(!clock){void this.finish();return}
        const work=offer.kind==='coding'?this.work.code:this.work.notes
        if(work!==this.seen){this.seen=work;this.changed=Date.now()}
        if(this.speaking||this.state.busy||this.state.muted||this.state.error||(mode==='turns'&&replies==='ask'))return
        // Live voice (user, 2026-12-21): after a stretch of quiet the interviewer cuts in by itself, from the work as it stands.
        if(pressure&&Date.now()-this.lastActivity>pressure*1000){
          void this.submit('',false,false,false,false,true)
          return
        }
        if(Date.now()-this.lastActivity>180000){
          this.lastActivity=Date.now()
          void this.say('How is it going? Walk me through the decision you are working on.')
        }
      },1000)
      await this.say('Hi, thanks for joining. We have '+offer.minutes+' minutes. '+challenge.prompt+' What would you like to clarify before we begin?')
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
    if(text.trim())this.add('candidate',text.trim())
  }
  async submit(typed='',share=false,review=false,withoutImage=false,auto=false,nudge=false){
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
    if(nudge)this.lastActivity=Date.now() // also when it fails: the next one waits its turn
    this.set(nudge?{busy:true}:{busy:true,error:'',status:'Reviewing...'})
    if(typed.trim())this.add('candidate',typed.trim())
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
      if(!nudge)this.set({status:review?'Preparing assessment...':image?'Reading the diagram...':'Interviewer thinking...'})
      const history=this.state.history.filter(t=>t.role!=='coach')
      const response=await fetch('/api/practice/technical',{method:'POST',signal,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({signature:job.signature,kind:offer.kind,review,coaching:mode==='turns',model:image?vision:model,image,
          pressure:mode==='live'&&!!this.options.pressure,nudge,quiet,unchanged:Math.round((Date.now()-(this.changed||this.started))/1000),
          brief:{...challenge,tests:undefined},language,phase:{current:stages[index],next:stages[index+1]||'Wrap up, invite one candidate question',stages},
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
      if(r.coach)this.add('coach',r.coach)
      this.sharing=false
      await this.say(r.speech)
    }catch(e){
      if(signal.aborted)return
      if(nudge)this.set({busy:false}) // an interjection that could not be written is simply not made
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
