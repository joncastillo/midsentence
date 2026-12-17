"""Render wind-driven trees, atmosphere and rain over the six locked dark scenes.
Run with data/background/storm/venv/Scripts/python.exe scripts/blender/storm/forest_loop.py.
The existing artwork supplies colour and fixed geometry. Output goes to data/background/gale.
"""
from pathlib import Path
import subprocess,sys,time
import numpy as np
import moderngl as gl
from PIL import Image
from wind_trees import Grove
from glass import Glass

here=Path(__file__).resolve().parent
art=here.parents[2]/'frontend/public/art'
target=here.parents[2]/'data/background/gale'
target.mkdir(exist_ok=True)
ctx=gl.create_standalone_context(require=430)
program=ctx.program(vertex_shader=(here/'quad.vert').read_text(encoding='utf8').lstrip('\ufeff'),
                    fragment_shader=(here/'forest_loop.frag').read_text(encoding='utf8').lstrip('\ufeff'))
vao=ctx.vertex_array(program,[])
size=(1536,864)
out=ctx.simple_framebuffer(size,components=3)
out.use()
grove=Grove(ctx,here,size)
program['trees']=1
prefix=(here/'forest_loop.frag').read_text(encoding='utf-8-sig').split('float rain(')[0].replace('in vec2 uv;','').replace('out vec4 color;','')
canopy=ctx.program(vertex_shader=prefix+(here/'canopy.vert').read_text(encoding='utf-8-sig'),
    fragment_shader='#version 430\nin vec2 source;uniform sampler2D plate;out vec4 rgb;void main(){rgb=texture(plate,source);}')
grid=np.arange(481*271,dtype='i4').reshape(271,481)[:-1,:-1]
indices=(grid[:,:,None]+np.array([0,1,481,481,1,482],dtype='i4')).tobytes()
mesh=ctx.vertex_array(canopy,[],ctx.buffer(indices))
surface=ctx.texture(size,3)
layer=ctx.framebuffer([surface])
program['canopy']=2
glass=Glass(ctx,target,size)
program['glass']=3
fps=30
length=16
def draw(f):
    program['phase']=6.28318530718*(f/(fps*length))
    grove.render(6.28318530718*(f/(fps*length)))
    layer.use()
    canopy['phase']=program['phase'].value
    mesh.render()
    surface.use(2)
    if i<4:glass.render(f)
    out.use()
    vao.render(vertices=3)
    return out.read(components=3,alignment=1)
for i,name in enumerate(['bg_custom_dark','bg_interview_dark','bg_interviewer_dark','bg_profile_dark','bg_progress_dark','forest']):
    if len(sys.argv)>1 and name not in sys.argv:continue
    program['scene']=i
    canopy['scene']=i
    im=Image.open(art/(name+'.jpg')).convert('RGB')
    assert im.size==size
    tex=ctx.texture(size,3,im.tobytes())
    tex.use(0)
    program['plate']=0
    grove.plant(i)
    start=time.time()
    args=['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1536x864','-r',str(fps),'-i','-',
          '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',
          '-an','-c:v','h264_nvenc','-preset','p7','-tune','hq','-rc','vbr','-cq','19','-b:v','8200k','-maxrate','9800k','-bufsize','13000k',
          '-multipass','fullres','-g','120','-movflags','+faststart',str(target/(name+'.mp4'))]
    first=draw(0)
    last=draw(fps*length)
    difference=np.abs(np.frombuffer(first,dtype='u1').astype('i2')-np.frombuffer(last,dtype='u1'))
    print(name, difference.max(),difference.mean(),np.count_nonzero(difference>5),flush=True)
    assert difference.mean()<.025
    with subprocess.Popen(args,stdin=subprocess.PIPE) as enc:
        for j in range(fps*length):
            enc.stdin.write(draw(j))
        enc.stdin.close()
        if enc.wait(): raise RuntimeError('Encoder failed')
    print(name,round(time.time()-start,1),flush=True)
    tex.release()


