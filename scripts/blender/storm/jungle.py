"""Render a seamless storm by projecting the Blender room onto the same tripod rays as the 3D forest."""
import math,random,subprocess,sys,json,time
from pathlib import Path

import moderngl as gl
import numpy as np
from PIL import Image,ImageDraw

here=Path(__file__).resolve().parent
folder=Path(sys.argv[1]).resolve()
W,H,FPS=map(int,sys.argv[2:5])
mode=sys.argv[5]
subframes=1 if mode in ('still','weather') else 2
duration=24
rng=random.Random(194)
ctx=gl.create_standalone_context(require=430)
def shader(file):
    src=(here/file).read_text(encoding='utf-8-sig')
    if file=='studio.frag' and folder.name=='fern':
        src=src.replace('#version 430','#version 430\n#define FERN 1')
    return src
def program(v,f):
    return ctx.program(vertex_shader=shader(v+'.vert'),fragment_shader=shader(f+'.frag'))
def quad(f):
    prog=program("quad",f)
    return prog,ctx.vertex_array(prog,[])
sky,skyvao=quad('panorama')
studio=mode.startswith('studio')
room,roomvao=quad('studio' if studio else 'monsoon')
forest=program('grove','canopy')
print(ctx.info['GL_RENDERER'],flush=True)
# Fir sprays: thin needles on lateral shoots. These alpha textures ride 3D flexible branches.
def spray():
    img=Image.new('L',(512,256))
    pen=ImageDraw.Draw(img)
    for i in range(135):
        u=rng.uniform(.012,1)
        side=rng.choice([-1,1])
        length=(1-u)**.48*rng.uniform(.17,1)
        x=8+480*u;y=127-24*sin(u*math.pi)+rng.uniform(-6,6)
        x1=x+rng.uniform(21,146)*length
        y1=y+side*length*rng.uniform(45,119)
        pen.line([x,y,x1,y1],fill=142,width=2)
        for j in range(24):
            a=rng.random()
            px=x*(1-a)+x1*a;py=y*(1-a)+y1*a
            pen.line([px,py,px+rng.uniform(3,24),py+rng.uniform(-12,16)],fill=rng.randint(85,255),width=rng.randint(1,3))
    pen.line([(8+i*4,127-24*sin(i/120*math.pi)) for i in range(121)],width=4,fill=180)
    return img
sin,cos=math.sin,math.cos
def tex(img,index):
    tx=ctx.texture(img.size,len(img.getbands()),img.tobytes())
    tx.build_mipmaps();tx.filter=(gl.LINEAR_MIPMAP_LINEAR,gl.LINEAR)
    tx.repeat_x=tx.repeat_y=False
    tx.use(index)
    return tx
spruce=tex(spray(),0)
forest['frond']=0
# Draw a broadleaf shoot with a central rib, petioles, and pointed paired leaves.
def shoot():
    gen=random.Random(401)
    im=Image.new('L',(1024,512))
    pen=ImageDraw.Draw(im)
    for i in range(34):
        start=gen.uniform(.025,.93)
        x0,y0=start*820,244-33*sin(start*3.14)
        sign=1 if i%2 else -1
        x1=x0+gen.uniform(90,225)*(1-start*.6)
        y1=y0+sign*gen.uniform(40,178)*(1-start*.46)
        pen.line((x0,y0,x1,y1),fill=150,width=4)
        for j in range(8):
            u=gen.uniform(.11,1.)
            x=x0+(x1-x0)*u;y=y0+(y1-y0)*u
            a=gen.uniform(-.93,1.09)+.35*sign
            length=gen.uniform(46,104)
            r=length*gen.uniform(.12,.28)
            tone=gen.randint(81,214)
            for k in (-1,1):
                pts=[(x+cos(a)*length*m/10-k*sin(a)*r*sin(math.pi*m/10),y+sin(a)*length*m/10+k*cos(a)*r*sin(math.pi*m/10)) for m in range(11)]
                pen.polygon(pts,fill=tone+k*14)
            pen.line((x,y,x+length*cos(a),y+length*sin(a)),fill=tone+32,width=2)
    pen.line([(i*8.2,244-33*sin(i*.0314)) for i in range(101)],width=7,fill=139)
    return im
broad=tex(shoot(),5)
forest['broad']=5
noise=ctx.texture((512,512),1,np.random.default_rng(13).integers(0,256,(512,512),dtype='u1').tobytes())
noise.filter=gl.LINEAR,gl.LINEAR
noise.use(1)
sky['noiseTex']=room['noiseTex']=1
def plate(name,index):
    if mode=='weather':
        room[name]=index
        return tex(Image.new('RGBA',(8,8)),index)
    im=Image.open(folder/((name if (folder/(name+'.png')).exists() else 'lit')+'.png')).convert("RGBA").transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    patch=folder/('desk-'+name+'.png')
    if patch.exists():
        piece=Image.open(patch).convert('RGBA').transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        im.paste(piece,(int(im.width*.35),int(im.height*.51)-piece.height))
    tx=tex(im,index);room[name]=index
    return tx
if studio:
    lit=plate('reference',2)
else:
    lit=plate('lit',2)
    cold=plate('cold',3)
layout=json.loads((folder/'layout.json').read_text())

back=layout.get('back',0.)
room['back']=back
# A needle cluster's attachment and free end have different wind response.
v=[]
def tree(x,y,base,height,diam,detail,kind=0):
    phase=rng.random()*6.28
    flex=height*rng.uniform(.082,.145)*(.82 if kind==2 else 1)
    def vertex(a,reach,bright,u=-1,w=0):
        pivot=max(0,min(1,(a[2]-base)/height)) if u<0 else origin
        return (*a,pivot,phase,reach,bright,u+(2 if kind==2 and u>=0 else 0),w,x,y,flex)
    def quad(a,b,c,d):
        v.extend((a,b,c,c,d,a))
    def stem(a,b,r,r1,brightness):
        def side(p,w):
            return vertex((p[0]+w,p[1],p[2]),0,brightness)
        quad(side(a,-r),side(b,-r1),side(b,r1),side(a,r))
    for i in range(22):
        a=i/22;b=(i+1)/22
        stem((x,y,base+height*a),(x,y,base+height*b),diam*.044*(1-a),diam*.044*(1-b),.06)
    n=int((185 if kind==2 else 252)*detail)
    for i in range(n):
        a=rng.uniform(.51 if kind==2 else .18,1);z=base+height*a
        origin=a
        angle=i*2.4+rng.uniform(-.35,.35)
        length=diam*max(.038,(1-a)**.76)*rng.uniform(.43,1.13)
        if kind==1:length*=.74+.16*cos(48*a)
        if kind==2:length=diam*max(.07,1-((a-.72)/.29)**2)**.6*rng.uniform(.42,1.)
        dx=length*cos(angle);dy=length*sin(angle)
        slope=rng.uniform(.13,.47) if kind==2 else rng.uniform(-.32,.24)-.18*kind
        w=length*rng.uniform(.076,.193)+.018
        def pt(u):
            return (x+dx*u,y+dy*u,z+length*(slope*u-.105*sin(math.pi*u)))
        def twig(a,b,w,reach,bright,anchor=0.):
            def edge(p,off,k,u):
                return vertex((p[0],p[1],p[2]+off),k,bright,u,.5+.5*off/w)
            quad(edge(a,-w,anchor,0),edge(a,w,anchor,0),edge(b,w,reach,1),edge(b,-w,reach,1))
        tone=rng.uniform(.12,.86)
        # Carry each shoot on a tapered woody branch, with the same bend as its leaves.
        def woodvertex(u,off):
            X,Y,Z=pt(u)
            return (X,Y,Z+off,origin,phase,u,.15,-1,0,x,y,flex)
        rwood=.0033+.007*length
        quad(woodvertex(0,-rwood),woodvertex(0,rwood),woodvertex(1,.002),woodvertex(1,-.002))
        twig(pt(0),pt(1),w,1,tone)
        for j in range(int(detail*12)):
            u=rng.uniform(.08,1)
            ox,oy,oz=pt(u)
            theta=angle+rng.choice([-1,1])*rng.uniform(.28,1.51)
            length2=length*(1.24-u)*rng.uniform(.16,.52)
            twig((ox,oy,oz),(ox+length2*cos(theta),oy+length2*sin(theta),oz+length2*rng.uniform(-1.45,.33)),w*rng.uniform(.34,.74),u+.21,tone*rng.uniform(.7,1.32),u)
exec((here/'tropical.py').read_text(encoding='utf-8-sig'))
buffer=ctx.buffer(np.asarray(v,dtype='f4').tobytes())
del v
trees=ctx.vertex_array(forest,[(buffer,'3f 4f 2f 3f','pos','meta','leaf','base')])
size=(6144,2352) if W>=3000 else (3200,1225)
outdoor=ctx.texture(size,4)
outdoor.repeat_x=outdoor.repeat_y=False
outdoor.use(4);room['viewTex']=4
landscape=ctx.framebuffer([outdoor],ctx.depth_renderbuffer(size))
out=ctx.simple_framebuffer((W,H))
# Render the water in pane space, independent of camera rotation.
import struct,mmap
with ((folder if (folder/'drops.bin').exists() else folder.parent)/'drops.bin').open('rb') as f:
    fluid=mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ)
ranges=[]
offset=0
while offset<len(fluid):
    count,=struct.unpack_from('<i',fluid,offset)
    offset+=4
    ranges.append((offset,count))
    offset+=count*24
assert len(ranges)==1560
water=ctx.texture((6144,1812),1,dtype='f2')
water.repeat_x=water.repeat_y=False
water.use(6);room['waterTex']=6
waterFB=ctx.framebuffer([water])
caps=program('caps','caps')
capbuf=ctx.buffer(reserve=24*max(n for _,n in ranges),dynamic=True)
capvao=ctx.vertex_array(caps,[(capbuf,'2f 4f /i','loc','shape')])
def droplets(sec):
    idx=round(sec*60)%1440
    waterFB.use();waterFB.clear()
    ctx.enable(gl.BLEND)
    ctx.blend_func=gl.ONE,gl.ONE
    mix=min(1,idx/119)
    mix=mix*mix*(3-2*mix)
    for frame_id,fade in [(idx,mix),(idx+1440,1-mix)]:
        if not fade: continue
        start,count=ranges[frame_id]
        capbuf.write(memoryview(fluid)[start:start+count*24])
        caps['fade']=fade
        capvao.render(mode=gl.TRIANGLE_STRIP,vertices=4,instances=count)
    ctx.disable(gl.BLEND)
def sample(sec,add):
    sec%=duration
    t=2*math.pi*sec/duration
    def pulse(at,width):
        return math.exp(-abs(sec-at)/width)
    flash=.19*pulse(1.875,.022)+.29*pulse(19.49,.031)+.46*pulse(1.77,.11)+.74*pulse(1.98,.29)+.42*pulse(10.61,.17)+.21*pulse(10.86,.32)+.68*pulse(19.38,.27)+.31*pulse(19.61,.13)
    for p in (sky,forest,room):
        p['flash']=flash;p['t']=t
    sky['bolt']=.9*pulse(1.97,.052)+.83*pulse(19.38,.066)
    landscape.use();landscape.clear()
    ctx.disable(gl.DEPTH_TEST)
    skyvao.render(vertices=3)
    ctx.enable(gl.DEPTH_TEST)
    trees.render()
    ctx.disable(gl.DEPTH_TEST)
    out.use()
    def ease(t):
        t=min(1,max(0,t))
        return t*t*t*(10+t*(-15+t*6))
    a=ease((sec-2.25)/8.25)-ease((sec-13.5)/8.25)
    if studio:
        room['weight']=1./(1.+add)
        roomvao.render(vertices=3)
        ctx.disable(gl.BLEND)
        return
    room['yaw']=math.radians(-9+45*a)
    room['pitch']=math.radians(-2.-10.*a)
    room['fov']=math.tan(math.radians(34.))
    if back>1:
        room['yaw']=math.radians(-6+36*a)
        room['pitch']=math.radians(-4-6*a)
        room['fov']=math.tan(math.radians(37))
    if add:
        ctx.enable(gl.BLEND)
        ctx.blend_func=gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA
    room['weight']=1./(1.+add)
    roomvao.render(vertices=3)
    ctx.disable(gl.BLEND)
def draw(sec):
    droplets(sec)
    for k in range(subframes):
        sample(sec+((k+.5)/subframes-.5)*.58/FPS,k)
    return out.read(components=3,alignment=1)
if mode in ('still','weather','studio-still'):
    for sec in map(float,sys.argv[6:]):
        im=Image.frombytes("RGB",(W,H),draw(sec)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        im.save(folder/(mode+'-%g.png'%sec))
else:
    target=folder/(mode+'.mp4')
    enc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24','-video_size',f'{W}x{H}','-framerate',str(FPS),'-i','-','-vf','vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','h264_nvenc','-preset','p7','-tune','hq','-rc','vbr','-cq','14','-b:v','0','-multipass','fullres','-spatial_aq','1','-aq-strength','6','-movflags','+faststart',str(target)],stdin=subprocess.PIPE)
    start=time.time()
    for i in range(FPS*duration):
        enc.stdin.write(draw(i/FPS))
        if i%48==0:print(i,round(time.time()-start,1),flush=True)
    enc.stdin.close()
    if enc.wait():raise RuntimeError('Encoding failed')

