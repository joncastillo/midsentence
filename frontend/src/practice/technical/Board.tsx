import {useEffect,useRef,useState,type PointerEvent} from 'react'

type Point={x:number;y:number}
type Tool='Move'|'Pen'|'Arrow'|'Service'|'Store'|'Text'|'Erase'
type Shape={tool:Tool;points:Point[];label:string;ink:string}
const W=1440,H=900
const tools:Tool[]=['Move','Pen','Arrow','Service','Store','Text','Erase']
const colours=['#1e344b','#007b69','#a44727','#684bb7']
function paint(c:CanvasRenderingContext2D,shapes:Shape[]){
  c.fillStyle='#f9fbfc'
  c.fillRect(0,0,W,H)
  c.fillStyle='#cedae1'
  for(let x=16;x<W;x+=32)for(let y=16;y<H;y+=32)c.fillRect(x,y,2,2)
  c.lineCap='round'
  c.lineJoin='round'
  for(const {tool,points,label,ink} of shapes){
    const a=points[0],b=points.at(-1)!
    c.strokeStyle=ink
    c.lineWidth=3
    c.fillStyle='#fff'
    c.beginPath()
    if(tool==='Arrow'||tool==='Pen'){
      c.moveTo(a.x,a.y)
      for(const p of points)c.lineTo(p.x,p.y)
      if(tool==='Arrow'){
        const d=Math.atan2(b.y-a.y,b.x-a.x)
        for(const k of [-.48,.48]){
          c.moveTo(b.x,b.y)
          c.lineTo(b.x-18*Math.cos(d+k),b.y-18*Math.sin(d+k))
        }
      }
      c.stroke()
      continue
    }
    if(tool==='Service'){
      c.roundRect(a.x-102,a.y-41,204,82,13)
      c.fill();c.stroke()
    }
    if(tool==='Store'){
      c.moveTo(a.x-91,a.y-37)
      c.lineTo(a.x-91,a.y+35)
      c.ellipse(a.x,a.y+35,91,15,0,Math.PI,0,true)
      c.lineTo(a.x+91,a.y-37)
      c.fill();c.stroke()
      c.beginPath();c.ellipse(a.x,a.y-37,91,15,0,0,2*Math.PI);c.fill();c.stroke()
    }
    c.fillStyle=ink
    c.textAlign='center';c.textBaseline='middle';c.font='600 24px system-ui'
    c.fillText(label,a.x,a.y+(tool==='Store'?7:0),tool==='Text'?360:170)
  }
}
function hit(s:Shape,p:Point){
  const a=s.points[0],b=s.points.at(-1)!
  if(s.tool==='Arrow'){
    const x=b.x-a.x,y=b.y-a.y
    const t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y||1)))
    return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y)<16
  }
  if(s.tool==='Pen')return s.points.some(v=>Math.hypot(v.x-p.x,v.y-p.y)<17)
  return Math.abs(p.x-a.x)<(s.tool==='Text'?Math.min(185,s.label.length*8+12):105)&&Math.abs(p.y-a.y)<52
}
export function Board({snapshot,changed}:{snapshot:(f:()=>string)=>void;changed:()=>void}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [tool,setTool]=useState<Tool>('Service')
  const [label,setLabel]=useState('')
  const [ink,setInk]=useState(colours[0])
  const [stack,setStack]=useState<Shape[][]>([[]])
  const [future,setFuture]=useState<Shape[][]>([])
  const shapes=stack.at(-1)!
  const drag=useRef<{start:Point;index:number;draft:Shape[];id:number}|null>(null)
  function draw(list:Shape[]){paint(ref.current!.getContext('2d')!,list)}
  useEffect(()=>{
    draw(shapes)
    snapshot(()=>shapes.length && ref.current?ref.current.toDataURL('image/jpeg',.88).split(',')[1]:'')
  },[shapes,snapshot])
  function point(e:PointerEvent){
    const box=ref.current!.getBoundingClientRect()
    return {x:(e.clientX-box.left)*W/box.width,y:(e.clientY-box.top)*H/box.height}
  }
  function commit(next:Shape[]){
    setStack(old=>[...old.slice(-69),next]);setFuture([]);changed()
  }
  function down(e:PointerEvent<HTMLCanvasElement>){
    if(drag.current || e.button!==0)return
    const start=point(e)
    let index=shapes.length-1
    while(index>=0&&!hit(shapes[index],start))index--
    if(tool==='Erase'){if(index>=0)commit(shapes.filter((_,i)=>i!==index));return}
    if(tool==='Move'&&index<0)return
    if(['Service','Store','Text'].includes(tool)){
      const name=label.trim()||window.prompt('Label for this '+tool.toLowerCase())?.trim()
      if(name){commit([...shapes,{tool,ink,points:[start],label:name.slice(0,60)}]);setLabel('')}
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={start,index,draft:shapes,id:e.pointerId}
  }
  function move(e:PointerEvent){
    const d=drag.current
    if(!d||d.id!==e.pointerId)return
    const p=point(e)
    if(tool==='Move'){
      const delta={x:p.x-d.start.x,y:p.y-d.start.y}
      d.draft=shapes.map((s,i)=>i===d.index?{...s,points:s.points.map(v=>({x:v.x+delta.x,y:v.y+delta.y}))}:s)
    } else {
      const points=tool==='Pen'&&d.draft!==shapes?[...d.draft.at(-1)!.points,p]:[d.start,p]
      d.draft=[...shapes,{tool,points,ink,label:''}]
    }
    draw(d.draft)
  }
  return <div className="tech-board">
    <div className="tech-tools">{tools.map(t=><button key={t} aria-pressed={t===tool} onClick={()=>setTool(t)}>{t}</button>)}
      <button disabled={stack.length===1} onClick={()=>{setFuture([...future,shapes]);setStack(stack.slice(0,-1));changed()}}>Undo</button>
      <button disabled={!future.length} onClick={()=>{setStack([...stack,future.at(-1)!]);setFuture(future.slice(0,-1));changed()}}>Redo</button>
    </div>
    <div className="tech-tools">
      {colours.map((v,i)=><button key={v} className="ink" style={{background:v}} aria-label={['Navy','Teal','Rust','Purple'][i]} aria-pressed={v===ink} onClick={()=>setInk(v)}/>)}
      <input aria-label="Diagram label" maxLength={60} placeholder="Label, then tap the board" value={label} onChange={e=>setLabel(e.target.value)}/>
      <button disabled={!shapes.length} onClick={()=>{const a=document.createElement('a');a.download='Architecture.png';a.href=ref.current!.toDataURL();a.click()}}>Save PNG</button>
    </div>
    <canvas aria-label="System design drawing board" width={W} height={H} ref={ref}
      onPointerDown={down} onPointerMove={move} onPointerCancel={()=>{drag.current=null;draw(shapes)}}
      onPointerUp={e=>{const d=drag.current;if(!d||d.id!==e.pointerId)return;move(e);drag.current=null;commit(d.draft)}}/>
  </div>
}
