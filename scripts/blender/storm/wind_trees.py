"""Three-dimensional saplings in front of the distant forest, behind the glass.
Positions measured at 480 x 270. Wind is evaluated per vertex by wind_tree.vert.
"""
from math import sin, cos, pi, hypot
import random
import numpy as np
import moderngl as gl

# Root, crown height, drift of the leader, half spread, scale of the leaves.
PLANTINGS=[
 [(18,213,205,14,34,1.5),(79,190,229,-10,38,1.2),(219,184,138,10,29,1.1),(292,197,151,-8,27,1.2),(372,180,154,14,31,1.1),(431,198,175,-9,26,1.2)],
 [(24,219,195,5,35,1.35),(155,211,197,-7,38,1.1),(207,220,165,9,32,1.2),(289,210,154,4,32,.95),(457,233,207,-19,44,1.6)],
 [(202,216,196,12,28,1.15),(354,199,185,13,36,1.5),(420,211,239,20,41,1.65),(461,220,178,-9,30,1.55)],
 [(34,202,177,8,37,1.55),(136,198,235,-15,43,1.25),(227,182,170,9,35,1.25),(302,176,151,1,28,1.1),(381,208,227,9,44,1.65),(464,221,184,-8,33,1.6)],
 [(43,189,227,18,49,1.75),(131,163,188,14,39,1.25),(179,132,135,14,31,1.1),(319,169,198,13,36,1.3),(417,210,245,9,49,1.7)],
 [(64,206,226,20,52,2.2),(137,121,136,12,36,1.4),(246,151,149,18,38,1.25),(331,183,226,-15,56,1.85),(432,203,209,19,51,2.1)]
]

class Grove:
    def __init__(self,ctx,here,size):
        self.ctx=ctx
        self.prog=ctx.program(vertex_shader=(here/'wind_tree.vert').read_text(encoding='utf-8-sig'),
                              fragment_shader=(here/'wind_tree.frag').read_text(encoding='utf-8-sig'))
        self.fb=ctx.simple_framebuffer(size,components=4,samples=4)
        self.tex=ctx.texture(size,4)
        self.resolved=ctx.framebuffer([self.tex])
        self.vao=None

    def plant(self,scene):
        if self.vao:
            self.vao.release()
            self.buffer.release()
        rng=random.Random(478+scene)
        rand=rng.uniform
        points=[]
        for x,y,height,lean,width,scale in PLANTINGS[scene]:
            seed=rand(0,6.28)
            tree=(x,y,height,seed)
            z=rand(-35,35)
            scale*=1.13+.16*cos(seed)
            def quad(a,b,c,d,root,base,shade,leaf,size=0.):
                meta=(*tree,*root,*base,shade,leaf)
                for v,f in zip((a,b,c,c,d,a),(0.,.5,1.,1.,.5,0.)):
                    points.append((*v,*meta,size,f))
                # Downward-facing tips of exposed leaves collect runoff.
                if size>2.1 and c[1]>a[1]+.2*size and leaf>.79:
                    for _ in range(6):
                        points.append((*c,*meta,-size,1.))
            def stick(a,b,r,s,root,base,shade):
                dx,dy=b[0]-a[0],b[1]-a[1]
                length=max(.0001,hypot(dx,dy))
                def side(v,w):return (v[0]-w*dy/length,v[1]+w*dx/length,v[2])
                quad(side(a,r),side(a,-r),side(b,-s),side(b,s),root,base,shade,0.)
            def leader(t):
                return (x+lean*t+3.6*sin(6*t+seed)*t+2.1*t*sin(14*t+seed)+1.1*t*sin(23*t+seed),y-height*t,z+4*t)
            def shoot(a,angle,pitch,length,depth,root,base):
                dx,dy,dz=cos(angle)*cos(pitch),-sin(pitch),sin(angle)*cos(pitch)
                b=(a[0]+length*dx,a[1]+length*dy,a[2]+length*dz)
                r=(.105,.16,.30,.53)[depth]*scale
                stick(a,b,r,r*.67,root,base,rand(.26,.53))
                if depth<2:
                    for k in range(5):
                        q=rand(.08,1.15)
                        u=(a[0]+length*dx*q,a[1]+length*dy*q,a[2]+length*dz*q)
                        az=angle+(-1 if k%2 else 1)*rand(.27,1.54)
                        ax,az=cos(az),sin(az)
                        size=rand(.86,2.32)*scale
                        tip=(u[0]+size*ax,u[1]+rand(-.5,1.1)*size,u[2]+size*az)
                        def edge(f):
                            return ((u[0]+tip[0])*.5-f*size*az,(u[1]+tip[1])*.5+f*size*.63,(u[2]+tip[2])*.5+f*size*ax)
                        quad(u,edge(.31),tip,edge(-.31),root,base,rand(.58,1.85),q,size)
                if depth:
                    for j in range(3 if depth>1 else 2):
                        shoot(b,angle+(-.92,.75,.09)[j]+rand(-.41,.41),pitch*.56+rand(-.43,.83),
                              length*rand(.46,.76),depth-1,root,b[:2] if depth==3 else base)
            for i in range(44):
                h=i/44
                a,b=leader(h),leader((i+1)/44)
                r=scale*1.05
                stick(a,b,r*(1.04-h),r*(1.04-(i+1)/44),a[:2],a[:2],-.4)
                if i<11 or i%2 or (i*7+int(seed*10))%13==1:continue
                angle=i*1.2+seed+rand(-.73,.73)
                spread=width*rand(.24,.61)*(1.-.45*h**4)
                shoot(a,angle,rand(-.1,.52)+h**4*.61,spread,3,a[:2],a[:2])
        self.buffer=self.ctx.buffer(np.asarray(points,dtype='f4'))
        self.vao=self.ctx.vertex_array(self.prog,[(self.buffer,'3f 4f 2f 2f 2f 2f','pos','tree','fork','twig','material','blade')])
    def render(self,phase):
        self.fb.use()
        self.fb.clear()
        self.ctx.enable(gl.DEPTH_TEST)
        self.prog['t']=phase
        self.vao.render()
        self.ctx.disable(gl.DEPTH_TEST)
        self.ctx.copy_framebuffer(self.resolved,self.fb)
        self.tex.use(1)

