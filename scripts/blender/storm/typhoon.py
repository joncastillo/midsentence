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
subframes=1 if mode=='still' else 2
duration=24
rng=random.Random(194)
ctx=gl.create_standalone_context(require=430)
def shader(file):
    return (here/file).read_text(encoding='utf-8-sig')
def program(v,f):
    return ctx.program(vertex_shader=shader(v+'.vert'),fragment_shader=shader(f+'.frag'))
def quad(f):
    prog=program("quad",f)
    return prog,ctx.vertex_array(prog,[])
sky,skyvao=quad('cyclone')
room,roomvao=quad('wet')
forest=program('pines','pines')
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
noise=ctx.texture((512,512),1,np.random.default_rng(13).integers(0,256,(512,512),dtype='u1').tobytes())
noise.filter=gl.LINEAR,gl.LINEAR
noise.use(1)
sky['noiseTex']=room['noiseTex']=1
def plate(name,index):
    im=Image.open(folder/(name+'.png')).convert("RGBA").transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    patch=folder/('desk-'+name+'.png')
    if patch.exists():
        piece=Image.open(patch).convert('RGBA').transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        im.paste(piece,(int(im.width*.35),int(im.height*.18)))
    tx=tex(im,index);room[name]=index
    return tx
lit=plate('lit',2)
cold=plate('cold',3)
layout=json.loads((folder/'layout.json').read_text())
for k in ('wick','cup','center'):room[k]=layout[k]
back=layout.get('back',0.)
room['back']=back
# A needle cluster's attachment and free end have different wind response.
v=[]
def tree(x,y,base,height,diam,detail):
    phase=rng.random()*6.28
    def vertex(a,reach,bright,u=-1,w=0):
        return (*a,max(0,min(1,(a[2]-base)/height)),phase,reach,bright,u,w)
    def quad(a,b,c,d):
        v.extend((a,b,c,c,d,a))
    def stem(a,b,r,r1,brightness):
        def side(p,w):
            return vertex((p[0]+w,p[1],p[2]),0,brightness)
        quad(side(a,-r),side(b,-r1),side(b,r1),side(a,r))
    for i in range(22):
        a=i/22;b=(i+1)/22
        stem((x,y,base+height*a),(x,y,base+height*b),diam*.044*(1-a),diam*.044*(1-b),.06)
    n=int(262*detail)
    for i in range(n):
        a=rng.uniform(.18,1);z=base+height*a
        angle=i*2.4+rng.uniform(-.35,.35)
        length=diam*max(.038,(1-a)**.76)*rng.uniform(.43,1.13)
        dx=length*cos(angle);dy=length*sin(angle)
        slope=rng.uniform(-.32,.24)
        w=length*rng.uniform(.135,.26)+.028
        def pt(u):
            return (x+dx*u,y+dy*u,z+length*(slope*u-.105*sin(math.pi*u)))
        def twig(a,b,w,reach,bright,anchor=0.):
            def edge(p,off,k,u):
                return vertex((p[0],p[1],p[2]+off),k,bright,u,.5+.5*off/w)
            quad(edge(a,-w,anchor,0),edge(a,w,anchor,0),edge(b,w,reach,1),edge(b,-w,reach,1))
        tone=rng.uniform(.12,.86)
        twig(pt(0),pt(1),w,1,tone)
        for j in range(int(detail*12)):
            u=rng.uniform(.08,1)
            ox,oy,oz=pt(u)
            theta=angle+rng.choice([-1,1])*rng.uniform(.28,1.51)
            length2=length*(1.24-u)*rng.uniform(.16,.52)
            twig((ox,oy,oz),(ox+length2*cos(theta),oy+length2*sin(theta),oz+length2*rng.uniform(-1.45,.33)),w*rng.uniform(.34,.74),u+.16,tone*rng.uniform(.7,1.32),u)
for i in range(128):
    depth=rng.uniform(22,83)
    x=rng.uniform(-.79,.6)*depth
    h=rng.uniform(5.5,14)
    ztop=(.06+.098*sin(x*.125+2.3)+rng.uniform(-.08,.105))*depth
    tree(x,depth,ztop-h,h,h*.29,.24)
for i in range(31):
    depth=rng.uniform(11,27)
    x=rng.choice([rng.uniform(-.76,-.385),rng.uniform(-.09,.62)])*depth
    h=rng.uniform(5,9)
    tree(x,depth,rng.uniform(-7,-5.6),h,h*.27,.58)
for x,y,z,h,b in [(-5.45,8.2,-5.9,9.6,2.11),(-4.67,10.4,-6.2,8.5,2.16),(-1.07,8.9,-5.7,7.78,1.55),(1.04,11.3,-6.2,7.64,1.85),(2.72,8.8,-5.25,8.97,1.97),(4.47,8.1,-6.4,10.65,2.14)]:
    tree(x,y,z,h,b,1.88)
buffer=ctx.buffer(np.asarray(v,dtype='f4').tobytes())
del v
trees=ctx.vertex_array(forest,[(buffer,'3f 4f 2f','pos','meta','leaf')])
size=(3840,2170) if W>=3000 else (2300,1300)
outdoor=ctx.texture(size,4)
outdoor.repeat_x=outdoor.repeat_y=False
outdoor.use(4);room['viewTex']=4
landscape=ctx.framebuffer([outdoor],ctx.depth_renderbuffer(size))
out=ctx.simple_framebuffer((W,H))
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
    room['yaw']=math.radians(-12.5+29*a)
    room['pitch']=math.radians(.45-10.8*a)
    room['fov']=math.tan(math.radians(34.-3.5*a))
    if back:
        room['yaw']=math.radians(-7+17*a)
        room['pitch']=math.radians(-2-4*a)
        room['fov']=math.tan(math.radians(39))
    if add:
        ctx.enable(gl.BLEND)
        ctx.blend_func=gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA
    room['weight']=1./(1.+add)
    roomvao.render(vertices=3)
    ctx.disable(gl.BLEND)
def draw(sec):
    for k in range(subframes):
        sample(sec+((k+.5)/subframes-.5)*.58/FPS,k)
    return out.read(components=3,alignment=1)
if mode=='still':
    for sec in map(float,sys.argv[6:]):
        im=Image.frombytes("RGB",(W,H),draw(sec)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        im.save(folder/('preview-%g.png'%sec))
else:
    target=folder/(mode+'.mp4')
    enc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24','-video_size',f'{W}x{H}','-framerate',str(FPS),'-i','-','-vf','vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','h264_nvenc','-preset','p7','-tune','hq','-rc','vbr','-cq','14','-b:v','0','-multipass','fullres','-spatial_aq','1','-aq-strength','6','-movflags','+faststart',str(target)],stdin=subprocess.PIPE)
    start=time.time()
    for i in range(FPS*duration):
        enc.stdin.write(draw(i/FPS))
        if i%48==0:print(i,round(time.time()-start,1),flush=True)
    enc.stdin.close()
    if enc.wait():raise RuntimeError('Encoding failed')

