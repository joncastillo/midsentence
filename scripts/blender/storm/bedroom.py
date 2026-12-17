# Sleep alcove, brushed linen, quilt and personal effects
X=2.29
ivory=wool("Oat linen",(.66,.59,.46))
teal=wool("Lagoon quilt",(.037,.125,.122))
golden=wool("Tobacco cushion",(.49,.188,.043))
box("Head wall",(2.21,2.605,1.15),(1.99,.15,2.38),panel)
box("Bed rail",(X,1.425,.273),(1.47,2.11,.18),walnut,.028)
for x in (X-.62,X+.62):
    for y in (.49,2.33):cyl("Bed foot",(x,y,.13),.054,.26,walnut,.007,r2=.067)
box("Mattress",(X,1.436,.447),(1.408,2.03,.223),ivory,.083)
box("Bed head",(X,2.441,.667),(1.51,.123,1.02),walnut,.051)
for i in range(28):
    box("Reeded oak",(X-.71+i*.0525,2.367,.82),(.041,.029,.635),frame,.012)
def pillow(x,y,z,w,d,t,rot,m):
    verts=[];faces=[]
    for j in range(41):
        v=j/40*pi
        for i in range(81):
            u=i/80*2*pi
            def soft(a):return math.copysign(abs(a)**.48,a)
            a,b=soft(cos(u)*sin(v)),soft(sin(u)*sin(v))
            wr=.007*sin(28*a+4*b)*b**6+.005*sin(b*47+a*4)*a**8
            verts.append((w*a*.5,d*b*.5,t*.5*soft(cos(v))+wr))
            k=len(verts)-1
            if i*j:faces.append((k-82,k-1,k,k-81))
    o=mesh("Creased linen",verts,faces,(x,y,z),m);o.rotation_euler=rot
    for face in o.data.polygons:face.use_smooth=True
    piping=line("Piped seam",verts[20*81:21*81],m,.0027);piping.parent=o
pillow(1.94,2.19,.783,.685,.558,.188,(.95,.12,-.13),ivory)
pillow(2.61,2.19,.759,.67,.56,.215,(.81,-.15,.11),ivory)
pillow(2.29,1.952,.711,.49,.373,.189,(.76,.11,-.15),golden)
def drape(j,i):
    u=(i-95)/95;v=j/154
    x=X+.717*math.sin(min(1,abs(u)*1.22)*pi/2)**.71*math.copysign(1,u)
    y=.414+1.47*v+.034*sin(u*6+.85)*v**5
    z=.61+.016*sin(10*u+14*v)+.009*sin(26*u+12*v)+.012*cos(31*v-6*u)+.006*sin(49*u+11*v)
    z+=.045*math.exp(-((v-.945)/.038)**2)-.307*max(0,(abs(u)-.77)/.23)**1.58-.289*max(0,1-9*v)**1.6
    x+=.018*sin(v*41+u)*u**8
    return x,y,z
verts=[drape(j,i) for j in range(155) for i in range(191)]
faces=[(k,k+1,k+192,k+191) for j in range(154) for i in range(190) for k in [j*191+i]]
o=mesh("Rumpled duvet",verts,faces,(0,0,0),teal)
o.data.materials.append(ivory)
for f in o.data.polygons:
    f.use_smooth=True
    if f.index//190 in (21,23,142,143):f.material_index=1
for i in range(10,190,15):
    line("Quilt seam",[drape(j,i) for j in range(155)],teal,.0019)
box("Nightstand",(1.427,2.19,.312),(.316,.455,.624),walnut,.018)
book(1.42,2.16,.626,.208,.164,.024,.155,1)
book(1.422,2.15,.651,.201,.17,.032,-.072,2)
# Framed harbour bridge screen print
box("Frame",(X,2.502,1.669),(1.228,.041,.708),walnut,.01)
box("Mat",(X,2.476,1.669),(1.177,.013,.654),ivory,.002)
box("Dusk",(X,2.464,1.669),(1.061,.01,.541),covers[1],.001)
cyl("Moon",(2.614,2.451,1.784),.088,.005,paper,.0001,(pi/2,0,0))
for j in range(2):
    line("Arch",[(X+i*.01,2.433,1.553+(.23+.042*j)*(1-(i/40)**2)) for i in range(-40,41)],paper,.004)
for i in range(-38,39,3):
    line("Suspender",[(X+i*.01,2.435,1.548),(X+i*.01,2.435,1.55+.23*(1-(i/40)**2))],paper,.0013)
box("Road",(X,2.434,1.546),(1.056,.008,.012),paper,.001)
for x in (X-.404,X+.404):box("Pylon",(x,2.431,1.553),(.044,.009,.161),paper,.002)
for j in range(14):
    xx=X+rng.uniform(-.43,.43)
    box("Harbour",(xx,2.432,1.411+rng.random()*.08),(.124,.004,.002),paper,.0001)
mark=bpy.data.curves.new('Harbour title','FONT');mark.body="S Y D N E Y    /    J C";mark.size=.026;mark.align_x='CENTER'
obj("Signature",mark,(X,2.432,1.357),frame).rotation_euler.x=pi/2
# Dark reflective television, slim bezel and standby LED
tv=mat("TV glass",(.009,.013,.019),.137,.47)
box("TV mounting bracket",(3.11,1.59,1.51),(.184,.53,.271),black)
box("TV",(3.01,1.59,1.51),(.052,1.13,.655),black,.015)
box("TV panel",(2.982,1.59,1.512),(.006,1.102,.617),tv,.002)
box("Standby",(2.976,1.59,1.193),(.005,.013,.003),pixel('LED',(.86,.024,.005),.5))


# Bedside reading.
book(2.43,1.008,.638,.202,.134,.023,.20,0)
book(2.46,1.006,.661,.18,.123,.019,.035,2)
for y in (.922,1.019):
    box("Bookmark",(2.44,y,.681),(.017,.059,.0004),brass,.0001)
# Soft slumped corduroy chair, with radial darts and a hollow seat.
clay=wool("Rust corduroy",(.38,.086,.036))
def bag(j,i):
    a=i*pi/72;t=j/80
    r=sin(pi*t)**.42*(.465-.18*t)
    fold=.015*cos(8*a+2*t)+.006*sin(17*a-t*6)+.004*cos(28*a+3*t)
    r+=fold*sin(pi*t)**.6
    return (1.08+r*cos(a)+.11*t*t,.655+r*1.09*sin(a)+.14*t*t,
            .007+.49*t**1.52+.32*sin(pi*t)**.82*t*(1+.83*sin(a)+.27*cos(a))-.135*t**9+fold*t*sin(pi*t))
verts=[bag(j,i) for j in range(81) for i in range(145)]
chair=mesh("Beanbag",verts,[(k,k+1,k+146,k+145) for j in range(80) for i in range(144) for k in [j*145+i]],(0,0,0),clay)
for f in chair.data.polygons:f.use_smooth=True
for i in range(0,144,24):line("Dart",[bag(j,i) for j in range(81)],clay,.002)
for n,(x,z,title) in enumerate([(1.497,1.79,"L U N A"),(1.502,1.345,"F U J I")]):
    box("Poster paper",(x,2.521,z),(.273,.004,.386),paper,.001)
    box("Ink",(x,2.517,z+.023),(.244,.002,.312),covers[2-n],.0005)
    cyl("Sun",(x+.038,2.511,z+.078),.054,.003,golden if n else ivory,.0001,(pi/2,0,0))
    for j in range(4):
        line("Mountain",[(x+.011*i,2.505,z-.096+j*.019+.08*(1-abs(i+3)/14)+.009*sin(i*.78+j*.28)) for i in range(-10,11)],paper,.002)
    mark=bpy.data.curves.new('Print','FONT');mark.body=title;mark.size=.026;mark.align_x='CENTER'
    obj("Poster",mark,(x,2.51,z-.17),frame).rotation_euler.x=pi/2
