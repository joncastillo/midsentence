"""Render the contact angles and trails from the glass.cpp particle track."""
import subprocess
from pathlib import Path
import moderngl as gl
import numpy as np

class Glass:
    def __init__(self,ctx,target,size):
        src=Path(__file__).with_suffix('.cpp')
        data=target/'glass.bin'
        if not data.exists() or data.stat().st_mtime<src.stat().st_mtime:
            self.bake(src,target)
        self.frames=[]
        with data.open('rb') as f:
            for _ in range(510):
                n=int.from_bytes(f.read(4),'little')
                self.frames.append(np.fromfile(f,dtype='f4',count=n*6))
        self.ctx=ctx
        self.tex=ctx.texture(size,1,dtype='f2')
        self.tex.repeat_x=self.tex.repeat_y=False
        self.fb=ctx.framebuffer([self.tex])
        self.prog=ctx.program(vertex_shader="""#version 430
            in vec4 ellipse;
            in vec2 info;
            out vec2 p;
            flat out float height;
            void main(){
                p=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
                vec2 v=p*ellipse.zw;
                v.x+=info.x*v.y;
                gl_Position=vec4((ellipse.xy+v)/vec2(768.,432.)-1.,0.,1.);
                height=info.y;
            }""",fragment_shader="""#version 430
            in vec2 p;
            flat in float height;
            uniform float weight;
            out float h;
            void main(){
                float r=dot(p,p);
                if(r>1.)discard;
                h=weight*(height<0.?(.74*r+.12)*smoothstep(0.,.37,1.-r):height*(1.-r));
            }""")
        self.buf=ctx.buffer(reserve=max(a.nbytes for a in self.frames))
        self.vao=ctx.vertex_array(self.prog,[(self.buf,'4f 2f /i','ellipse','info')])

    @staticmethod
    def bake(src,target):
        import os
        subprocess.run(['g++','-std=c++17','-O3',os.path.relpath(src,target),'-o','glass.exe'],cwd=target,check=True)
        subprocess.run([str(target/'glass.exe'),'glass.bin'],cwd=target,check=True)

    def render(self,f):
        self.fb.use()
        self.fb.clear()
        self.ctx.enable(gl.BLEND)
        self.ctx.blend_func=gl.ONE,gl.ONE
        i=f%480
        # Both tracks have identical incoming impacts. Crossfade only the
        # residual water whose history diverged during the warm-up cycle.
        w=min(1.,i/30)
        for j,weight in [(i,w),(480+i,1-w)]:
            if weight==0:continue
            points=self.frames[j]
            self.buf.write(points)
            self.prog['weight']=weight
            self.vao.render(gl.TRIANGLE_STRIP,vertices=4,instances=points.size//6)
        self.ctx.disable(gl.BLEND)
        self.tex.use(3)
