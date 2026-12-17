// Coding and system design turn by turn (user, 2026-12-18: "duplex, or delayed coaching, where delayed can run on the
// 4090's normal companion"). The same shape as openDuplex, so RoundSession runs either: here the interviewer speaks through
// the companion's face and voice (or this device's voice), and the microphone is ignored while it does.
import {companionLink,readyForInterview} from '../../interview/companion'
import {playback,recording} from '../../phoneAudio'
import {MIC_WORKLET,type DuplexEvents,type DuplexSession} from '../duplexSession'
import {speak,stopSpeaking} from '../speak'
import {Ear} from './ear'

const ECHO_MS=350 // the end of the interviewer's voice, still in the room

export async function openTurns(ev:DuplexEvents,signal:AbortSignal):Promise<DuplexSession>{
  const stopped=()=>{if(signal.aborted)throw new Error('Cancelled')}
  recording()
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}})
  const mic=new AudioContext({sampleRate:16000})
  const url=URL.createObjectURL(new Blob([MIC_WORKLET],{type:'application/javascript'}))
  const release=()=>{stream.getTracks().forEach(t=>t.stop());void mic.close();playback()}
  let node:AudioWorkletNode
  try{
    stopped()
    await mic.audioWorklet.addModule(url)
    await readyForInterview(true) // room on the companion's card, then the face, when there is one
    stopped()
    node=new AudioWorkletNode(mic,'duplex-mic')
  }catch(e){release();throw e}
  finally{URL.revokeObjectURL(url)}
  const ear=new Ear()
  let over=false
  let deaf=false
  let line=0
  node.port.onmessage=(e:MessageEvent<Int16Array>)=>{
    if(over||deaf)return
    ev.onFrame?.(e.data)
    const heard=ear.feed(e.data)
    if(heard)ev.onYou?.(heard)
  }
  mic.createMediaStreamSource(stream).connect(node)
  stream.getAudioTracks()[0].onended=()=>{if(!over){close();ev.onEnd?.('The microphone was disconnected.')}}
  const listen=(id:number)=>setTimeout(()=>{if(id===line&&!over){recording();deaf=false}},ECHO_MS)
  const quiet=()=>{companionLink().face?.hush();stopSpeaking()}
  const close=()=>{
    if(over)return
    over=true
    line++
    quiet()
    release()
  }
  return {
    stream,
    say:async text=>{
      if(over)return
      const id=++line
      deaf=true
      ear.hush()
      const {face}=companionLink()
      await (face?face.say(text):speak(text))
      if(id===line)listen(id)
    },
    cancel:()=>{
      if(over||!deaf)return
      const id=++line
      quiet()
      listen(id)
    },
    close,
  }
}
