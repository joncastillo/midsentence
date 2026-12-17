"""MidSentence storm study. Run with blender -b -P cabin.py -- ASSET_DIR WIDTH SAMPLES."""
import bpy, math, random, sys, json
from pathlib import Path
from math import pi, sin, cos
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
args=sys.argv[sys.argv.index("--")+1:]
root=Path(args[0]).resolve()
width,samples=map(int,args[1:3])
rng=random.Random(17)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.render.resolution_x=width
scene.render.resolution_y=int(width*.65)
scene.render.film_transparent=True
scene.render.image_settings.file_format="PNG"
scene.render.image_settings.color_mode="RGBA"
scene.render.image_settings.color_depth="16"
scene.cycles.samples=samples
scene.cycles.use_denoising=True
scene.cycles.max_bounces=10
scene.cycles.sample_clamp_indirect=4
scene.cycles.use_adaptive_sampling=True
scene.cycles.adaptive_threshold=.009
scene.view_settings.view_transform='AgX'
scene.view_settings.look='AgX - Medium High Contrast'
prefs=bpy.context.preferences.addons["cycles"].preferences
for kind in ('OPTIX','CUDA'):
    try:
        prefs.compute_device_type=kind
        prefs.get_devices()
        for d in prefs.devices: d.use=d.type==kind
        if any(d.use for d in prefs.devices):
            scene.cycles.device='GPU'
            break
    except Exception: pass
scene.world=bpy.data.worlds.new("Rain")
scene.world.use_nodes=True
bg=scene.world.node_tree.nodes.get("Background")
bg.inputs[0].default_value=(.23,.395,.61,1)
bg.inputs[1].default_value=.46
def mat(name,rgb,rough=.45,metal=0,emit=0):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value=(*rgb,1)
    p.inputs['Roughness'].default_value=rough
    p.inputs['Metallic'].default_value=metal
    if emit:
        p.inputs['Emission Color'].default_value=(*rgb,1)
        p.inputs['Emission Strength'].default_value=emit
    return m
def wood(name,asset,scale,angle,tint,rough=.5):
    m=mat(name,(.4,.3,.2),rough)
    n=m.node_tree.nodes
    link=m.node_tree.links.new
    p=n.get('Principled BSDF')
    v=n.new('ShaderNodeTexCoord')
    tr=n.new('ShaderNodeMapping')
    tr.inputs['Scale'].default_value=scale
    tr.inputs['Rotation'].default_value=(0,0,angle)
    link(v.outputs['Object'],tr.inputs[0])
    for ch in ('Diffuse','nor_gl'):
        tx=n.new('ShaderNodeTexImage')
        tx.image=bpy.data.images.load(str(root/(asset+'-'+ch+'.jpg')),check_existing=True)
        tx.projection='BOX'
        tx.projection_blend=.12
        link(tr.outputs[0],tx.inputs[0])
        if ch=='Diffuse':
            mul=n.new('ShaderNodeMixRGB');mul.blend_type='MULTIPLY'
            mul.inputs[0].default_value=1
            mul.inputs[2].default_value=(*tint,1)
            link(tx.outputs[0],mul.inputs[1]);link(mul.outputs[0],p.inputs[0])
        else:
            tx.image.colorspace_settings.name='Non-Color'
            nm=n.new('ShaderNodeNormalMap')
            nm.inputs[0].default_value=.65
            link(tx.outputs[0],nm.inputs[1]);link(nm.outputs[0],p.inputs['Normal'])
    return m
def obj(name,geo,loc,material=None):
    o=bpy.data.objects.new(name,geo)
    scene.collection.objects.link(o)
    o.location=loc
    if material:o.data.materials.append(material)
    return o
def mesh(name,verts,faces,loc,m):
    me=bpy.data.meshes.new(name)
    me.from_pydata(verts,[],faces)
    me.update()
    return obj(name,me,loc,m)
def bevel(o,b):
    if b:
        mod=o.modifiers.new('Eased edge','BEVEL');mod.width=b;mod.segments=3;mod.harden_normals=True
        o.modifiers.new('Normals','WEIGHTED_NORMAL')
    return o
def box(name,loc,size,m,b=.004,rot=(0,0,0)):
    x,y,z=[s/2 for s in size]
    o=mesh(name,[(a*x,c*y,d*z) for d in (-1,1) for c in (-1,1) for a in (-1,1)],
      [(0,2,3,1),(4,5,7,6),(0,1,5,4),(1,3,7,5),(3,2,6,7),(2,0,4,6)],loc,m)
    o.rotation_euler=rot
    return bevel(o,b)
def cyl(name,loc,r,h,m,b=.002,rot=(0,0,0),r2=None,n=48):
    v=[(rad*cos(2*pi*i/n),rad*sin(2*pi*i/n),z) for rad,z in [(r,-h/2),(r2 if r2 is not None else r,h/2)] for i in range(n)]
    f=[tuple(reversed(range(n))),tuple(range(n,n*2))]
    f.extend((i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n))
    o=mesh(name,v,f,loc,m);o.rotation_euler=rot
    for p in o.data.polygons[2:]:p.use_smooth=True
    return bevel(o,b)
def line(name,pts,m,r):
    cv=bpy.data.curves.new(name,'CURVE');cv.dimensions='3D';cv.bevel_depth=r;cv.bevel_resolution=3
    sp=cv.splines.new('POLY');sp.points.add(len(pts)-1)
    for p,co in zip(sp.points,pts):p.co=(*co,1)
    return obj(name,cv,(0,0,0),m)
def light(name,kind,loc,color,energy,size,aim=None):
    d=bpy.data.lights.new(name,kind);d.color=color;d.energy=energy
    o=obj(name,d,loc)
    if kind=='POINT':d.shadow_soft_size=size
    else:
        d.shape='DISK';d.size=size
        o.rotation_euler=(Vector(aim)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
    return o
walnut=wood("Oiled black walnut","american_walnut_veneer",(.5,1.6,.8),0,(1.02,.57,.34),.29)
frame=wood("Smoked elm","coated_pine",(.33,.39,.63),0,(.36,.37,.35),.38)
log=wood("Honey pine","coated_pine",(.74,.78,.29),0,(1.25,1.24,1.1))
cedar=wood("Cedar ceiling","japanese_cedar_planks",(.49,.36,.47),0,(1.8,2.3,2.7))
floor=wood("Weathered oak","dark_planks",(.44,.45,.4),pi/2,(1.1,.69,.52),.32)
dark=mat("Graphite",(.012,.016,.019),.31,.45)
black=mat("Rubber",(.006,.006,.007))
brass=mat("Antique brass",(.54,.277,.09),.24,.84)
porcelain=mat("Celadon glaze",(.22,.34,.285),.19)
paper=mat("Paper",(.76,.65,.47),.76)
pages=mat("Edges",(.6,.50,.35),.9)
H=2.28;Y=2.58
box("Floor",(-.22,.35,-.045),(3.18,4.68,.09),floor)
box("Cedar",(-.22,.35,H+.05),(3.23,4.7,.10),cedar)
box("Back",(-.22,-1.86,1.15),(3.3,.2,2.3),log)
# Debarked tapered pine, longitudinal grain and narrow drying checks.
timber=wood("Riven pine","coated_pine",(1,1,1),0,(.91,1.02,1.17),.65)
nodes=timber.node_tree.nodes
for node in nodes:
    if node.type=="TEX_IMAGE":
        node.projection='FLAT'
    if node.type=="MAPPING":
        timber.node_tree.links.new(next(v for v in nodes if v.type=='TEX_COORD').outputs['UV'],node.inputs[0])
woodrng=random.Random(871)
def trunk(x,i):
    rnd=woodrng.uniform
    ph,off,taper,rad=rnd(0,6.28),rnd(0,1),rnd(-.009,.009),rnd(.096,.105)
    N,L=80,160
    coords=[];faces=[];uvs=[]
    for k in range(L+1):
        t=k/L
        y=4.75*(t-.5)
        for j in range(N+1):
            a=2*pi*j/N
            r=rad+taper*(t-.5)+.0029*sin(3*a+ph+y*.3)+.0017*cos(a*7+y*.62+ph)+.0006*sin(17*a+sin(y*2)+ph)
            coords.append((r*cos(a)+.004*sin(y*2+ph),y,r*sin(a)+.003*sin(y+ph)))
            uvs.append((y*.49+ph,off+j/N*.35+.003*sin(y*3+ph)))
            if j<N and k<L:
                m=len(coords)-1
                faces.append((m,m+N+1,m+N+2,m+1))
    o=mesh("Peeled pine",coords,faces,(x,.4,.08+i*.169),timber)
    uv=o.data.uv_layers.new()
    for loop in o.data.loops:uv.data[loop.index].uv=uvs[loop.vertex_index]
    for f in o.data.polygons:f.use_smooth=True
    for _ in range(3):
        j=int((0 if x<0 else .5)*N+rnd(-9,9))%N
        k=woodrng.randint(55,135)
        pts=[Vector(coords[(k+n)*(N+1)+j])+o.location+Vector((0,0,.0007*sin(n*1.7+ph))) for n in range(woodrng.randint(6,24))]
        crack=line("Drying check",pts,black,rnd(.00038,.0011))
for x in (-1.81,1.37):
    for i in range(14):trunk(x,i)
for yy in (.62,2.09):
    box("Beam",(-.2,yy,H-.073),(3.16,.138,.158),frame,.008)
for i in range(3):
    box("Low wainscot",(-.22,Y,.095+i*.184),(3.12,.155,.184),log,.01)
for x in (-1.66,1.215):
    box("Post",(x,Y,1.35),(.23,.23,1.96),frame,.009)
    box("Trim",(x,Y-.121,1.34),(.162,.04,1.92),walnut)
box("Window seat",(-.22,Y,.562),(3.05,.38,.075),walnut,.009)
box("Lintel",(-.22,Y,2.198),(3.12,.22,.24),frame,.009)
for x in [-1.55,-.663,.224,1.11]:
    box("Sash",(x,Y,1.34),(.045,.106,1.50),frame,.003)
    box("Return",(x,Y-.055,1.34),(.054,.022,1.5),walnut,.003)
for z in (.62,1.91,2.064):
    box("Rail",(-.22,Y,z),(2.7,.102,.04),frame,.003)
for x in [-.665,.222]:
    box("Latch plate",(x,Y-.069,.73),(.032,.01,.08),brass)
    cyl("Bolt",(x,Y-.08,.74),.009,.03,brass,.001,(pi/2,0,0))
    box("Catch",(x+.021,Y-.1,.74),(.055,.012,.014),brass,.004)
# Desk and laptop
box("Desktop",(.445,1.61,.749),(1.685,.806,.064),walnut,.015)
for x in [-.30,1.19]:
    for y in [1.30,1.91]:
        box("Table leg",(x,y,.365),(.075,.075,.73),frame,.005)
        box("Brass foot",(x,y,.04),(.078,.078,.08),brass)
box("Apron",(.445,1.32,.66),(1.55,.055,.13),frame)
for x in (.077,.797):
    box("Drawer",(x,1.281,.659),(.707,.027,.115),walnut)
    cyl("Handle",(x,1.248,.663),.016,.04,brass,.004,(pi/2,0,0))
felt=mat("Leather",(.06,.028,.017),.66)
box("Desk blotter",(.445,1.57,.783),(.89,.525,.006),felt,.003)
metal=mat("Alloy",(.155,.17,.18),.26,.76)
laptop=obj("Laptop",None,(.438,1.61,.787));laptop.rotation_euler.z=-.215;laptop.scale=(1.085,1.085,1.085)
def pc(name,loc,size,m,b=.001):
    o=box(name,loc,size,m,b);o.parent=laptop;return o
pc("Chassis",(0,0,.008),(.407,.277,.016),metal,.006)
pc("Trackpad",(0,-.075,.016),(.156,.096,.001),dark)
pc("Trackpad",(0,-.075,.017),(.154,.094,.001),metal)
pc("Keybed",(0,.052,.016),(.36,.133,.002),black)
for row in range(6):
    for i in range(16):
        if row==0 and 3<i<12:continue
        pc("Key",((i-7.5)*.022,row*.0215-.001,.019),(.020,.019,.005),dark,.0015)
pc("Space",(0,-.001,.019),(.167,.019,.005),dark)
screen=obj("Lid",None,(0,.134,.015));screen.parent=laptop;screen.rotation_euler.x=-.24
def lcd(loc,size,m,b=0):
    o=box("Display",loc,size,m,b);o.parent=screen
lcd((0,0,.127),(.407,.009,.255),metal,.004)
lcd((0,-.005,.127),(.401,.003,.249),black,.003)
def pixel(name,color,strength):
    m=mat(name,color,1,0,strength)
    m.node_tree.nodes.get("Principled BSDF").inputs["Specular IOR Level"].default_value=0
    return m
lcd((0,-.007,.129),(.387,.001,.224),pixel("Screen",(.008,.019,.037),1))
ink=[pixel("Text",c,1.01) for c in [(.21,.56,.61),(.56,.34,.15),(.107,.22,.35),(.43,.56,.64),(.39,.212,.374)]]
lcd((-.136,-.008,.129),(.001,.0005,.22),ink[2])
lcd((0,-.008,.026),(.385,.0005,.004),ink[2])
lcd((.027,-.008,.234),(.327,.0005,.008),ink[2])
def lettering(text,x,z,size,material):
    data=bpy.data.curves.new("Editor lettering",type="FONT")
    data.body=text;data.size=size;data.resolution_u=2
    o=obj("Editor lettering",data,(x,-.009,z),material)
    o.parent=screen
    o.rotation_euler.x=pi/2
for i,code in enumerate(["WORKSPACE","   src","      atmosphere.py","      lighting.py","      weather.py","      main.py","   materials","   shaders","   tests","   README.md"]):
    lettering(code,-.19,.224-i*.009,.0052,ink[0 if i==2 else 3])
for i,code in enumerate(Path(__file__).read_text().splitlines()[24:49]):
    z=.222-i*.0078
    lettering(str(i+25),-.132,z,.0056,ink[2])
    x=-.119
    for j,token in enumerate(code[:80].replace("=", " = ").replace("."," . ").split()):
        if x+len(token)*.004>.17:break
        lettering(token,x,z,.0065,ink[1 if token[0].isdigit() else 4 if token in ("=","for","in","if") else 0 if j==0 else 3])
        x+=sum(.0017 if c in ".ilI" else .0036 for c in token)+.0022
light("Screen spill","AREA",(.416,1.71,.94),(.27,.57,1),1.1,.31,(.41,1.41,.8))
# Cup, hand-thrown foot, lip and handle
mx,my=.02,1.41
cyl("Coaster",(mx,my,.791),.078,.01,frame)
cyl("Cup",(mx,my,.855),.048,.12,porcelain,.006,r2=.063)
coffee=mat("Tea",(.037,.01,.004),.12)
cyl("Tea",(mx,my,.9153),.0584,.001,coffee,0)
line("Rim",[(mx+.061*cos(i*pi/36),my+.061*sin(i*pi/36),.917) for i in range(73)],porcelain,.003)
line("Handle",[(mx-.05-.05*sin(i*pi/32),my,.859+.04*cos(i*pi/32)) for i in range(33)],porcelain,.008)
covers=[mat("Cloth",c,.8) for c in [(.13,.024,.012),(.045,.098,.089),(.12,.07,.056),(.059,.104,.137)]]
def book(x,y,z,w,h,d,a,i):
    pivot=obj("Bound book",None,(x,y,z));pivot.rotation_euler.z=a
    for loc,sz,m in [((0,0,d/2),(w-.009,h-.009,d-.004),pages),((0,0,.002),(w,h,.004),covers[i]),((0,0,d-.002),(w,h,.004),covers[i]),((0,-h/2,d/2),(w,.007,d),covers[i])]:
        o=box("Binding",loc,sz,m,.0015);o.parent=pivot
    for xx in [-.4,-.37,.37,.4]:
        o=box("Gilding",(xx*w,-h/2-.0037,d/2),(.002,.001,d*.94),brass,0);o.parent=pivot
book(-.237,1.432,.782,.244,.163,.038,.12,1)
book(-.237,1.423,.821,.204,.15,.027,-.09,0)
cyl("Fountain pen",(-.244,1.393,.855),.005,.165,black,.001,(0,pi/2,-.25))
cyl("Nib",(-.162,1.373,.855),.005,.02,brass,0,(0,pi/2,-.25),.001)
book(1.111,1.84,.781,.253,.21,.042,.083,3)
book(1.111,1.84,.824,.225,.19,.048,-.06,2)
# One plant on the far sill
px,py=-1.39,2.512
cyl("Pot",(px,py,.695),.098,.193,mat("Unglazed ceramic",(.27,.12,.068),.77),.008,r2=.125)
cyl("Soil",(px,py,.792),.116,.006,black)
greens=[mat("Leaf",c,.34) for c in [(.044,.128,.051),(.095,.21,.069),(.024,.087,.046)]]
for i in range(26):
    a=rng.random()*2*pi;size=rng.uniform(.13,.33);rise=rng.uniform(.09,.32)
    v=[];f=[]
    for j in range(13):
        u=j/12;w=.034*sin(u*pi)**.77
        for side in [-1,0,1]:
            v.append((cos(a)*size*u-side*w*sin(a),sin(a)*size*u+side*w*cos(a),rise*u+sin(u*3.1)*.088+abs(side)*w*.28))
        if j:
            for k in (3*j,3*j+1):f.append((k-3,k-2,k+1,k))
    mesh("Leaf",v,f,(px,py,.79),rng.choice(greens))
# Beeswax candle in a brass saucer
cx,cy=.917,1.435
wax=mat("Wax",(.87,.58,.32),.6)
wax.node_tree.nodes.get("Principled BSDF").inputs["Subsurface Weight"].default_value=.11
cyl("Dish",(cx,cy,.798),.102,.029,brass,.004,r2=.122)
cyl("Dish inset",(cx,cy,.814),.11,.005,dark)
cyl("Wax",(cx,cy,.905),.064,.18,wax,.009)
for i in range(13):
    a=rng.random()*pi*2
    l=rng.uniform(.013,.071)
    line("Wax drip",[(cx+.061*cos(a),cy+.061*sin(a),.985),(cx+.064*cos(a),cy+.064*sin(a),.985-l)],wax,rng.uniform(.002,.005))
cyl("Wick",(cx,cy,1.001),.0021,.019,black,.001)
candle=light("Candle","POINT",(cx,cy,1.031),(1,.345,.075),13,.026)
light("Rain light","AREA",(-.55,3.14,2.45),(.31,.56,1),67,2.55,(0,1,.26))
# Reflected candlelight and diffuse overcast fill
bounce=light("Lantern bounce","AREA",(.31,.11,1.85),(1,.49,.212),15,1.65,(.15,1.7,.71))
light("Rain bounce","AREA",(-1.23,.05,1.96),(.37,.57,.86),6,1.15,(-.47,1.77,.84))
# A small shelf and worn clothbound books, above the writing desk.
box("Shelf",(1.155,1.61,1.425),(.27,1.09,.042),walnut,.006)
for y in (1.23,1.99):
    box("Bracket",(1.218,y,1.32),(.068,.04,.22),frame)
    box("Brace",(1.183,y,1.337),(.039,.04,.196),brass,.003,(0,-.68,0))
y=1.29
for i in range(11):
    w=rng.uniform(.025,.056);h=rng.uniform(.175,.27)
    x=rng.uniform(1.048,1.097)
    box("Pages",(x+.079,y+w/2,1.45+h/2),(.147,w,h),pages,.002)
    cloth=covers[i%4]
    box("Spine",(x,y+w/2,1.45+h/2),(.012,w+.003,h+.005),cloth,.004)
    for j in (-1,1):
        box("Linen",(x+.08,y+w/2+j*w/2,1.45+h/2),(.161,.003,h+.005),cloth,.001)
    for z in (.021,.031,h-.046):
        box("Foil",(x-.006,y+w/2,1.45+z),(.001,w-.003,.003),brass,0)
    y+=w+.005
# Pocket radio with a walnut cabinet and linen grille
box("Radio",(1.16,1.972,1.545),(.15,.265,.191),frame,.018)
box("Speaker",(1.081,1.924,1.545),(.009,.144,.143),felt,.006)
for i in range(21):
    box("Grille",(1.075,1.857+.0066*i,1.545),(.003,.003,.139),walnut,.001)
for z in (1.51,1.58):
    cyl("Dial",(1.071,2.045,z),.026,.026,brass,.003,(0,pi/2,0))
# Used workspace: a loose sketch, scraps and cable lying around the blotter.
stationery=random.Random(961)
for i,(x,y,z,ang) in enumerate([(-.207,1.298,.782,.13),(-.254,1.273,.783,-.18),(.219,1.357,.787,.23),(.243,1.349,.788,-.09)]):
    page=obj('Loose page',None,(x,y,z));page.rotation_euler.z=ang
    box('Paper',(0,0,0),(.174,.117,.00044),pages if i%2 else paper,0).parent=page
    for row in range(7):
        yy=.037-.010*row
        pts=[(-.067+.0009*j,yy+.001*sin(j*.85)+stationery.uniform(-.0018,.0018),.00031) for j in range(stationery.randint(45,107))]
        line("Ink",pts,frame,.00037).parent=page
    line("Sketch",[(.048+.019*cos(j*.1),.01+.024*sin(j*.1),.00042) for j in range(66)],frame,.00037).parent=page
pen=obj("Pencil",None,(.185,1.342,.793));pen.rotation_euler.z=.57
for x,r,l,m in [(0,.004,.158,brass),(.082,.004,.007,dark),(-.083,.004,.008,pages),(-.089,.0016,.004,black)]:
    cyl('Pencil',(x,0,0),r,l,m,0,(0,pi/2,0),n=6).parent=pen
pc("Charger",(.217,.09,.008),(.028,.014,.01),black)
line("Lead",[(.701,1.652,.795),(.724,1.648,.79)]+[(.725+.564*i/90,1.648+.032*sin(i*.081)-.024*sin(i*.15),.789 if i<26 else .784) for i in range(91)]+[(1.297,1.653,.75),(1.3,1.66,.6),(1.31,1.7,.39),(1.31,1.79,.03)],black,.0031)
for i in range(2):
    x,y=(-.193+i*.064,1.445-i*.012)
    line("Reading glasses",[(x+.031*cos(j*.1),y+.022*sin(j*.1),.853) for j in range(65)],brass,.00165)
    line("Temple",[(x+(.031 if i else -.031),y,.853),(x+.012,y-.027,.859),(x+(-.061 if i else .061),y-.036,.863)],dark,.002)
line("Bridge",[(-.166,1.445,.853),(-.161,1.444,.857),(-.156,1.439,.853)],brass,.0017)
# Tripod at eye height. Wide rectilinear film backs the moving virtual view.
back=float(args[3]) if len(args)>3 else 0
if back:
    exec(Path(__file__).with_name("furnish.py").read_text(encoding="utf-8-sig"))
cam=obj("Tripod",bpy.data.cameras.new("Tripod"),(0,-back,1.175))
cam.rotation_euler=(pi/2,0,0)
cam.data.lens=12.6;cam.data.shift_y=-.052;cam.data.sensor_width=36
scene.camera=cam
bpy.context.view_layer.update()
def projected(co):
    uv=world_to_camera_view(scene,cam,Vector(co))
    return list(uv[:2])
(root/'layout.json').write_text(json.dumps(dict(back=back,wick=projected((cx,cy,1.009)),cup=projected((mx,my,.914)),center=projected((0,1,1.175)),lid=projected((.44,1.74,.94)))))
# Make the two matching 24-second tripod paths inspectable in the packed file.
pathcam=obj("Camera - pan preview",bpy.data.cameras.new("Pan"),cam.location)
pathcam.data.sensor_width=36
scene.render.fps=60
scene.frame_start=1;scene.frame_end=1440
def ease(u):
    u=max(0,min(1,u));return u**3*(10-15*u+6*u*u)
for frame in range(1441):
    sec=frame/60
    a=ease((sec-2.25)/8.25)-ease((sec-13.5)/8.25)
    yaw,pitch,fov=((-7+17*a,-2-4*a,39) if back else (-12.5+29*a,.45-10.8*a,34-3.5*a))
    from mathutils import Euler
    pathcam.rotation_euler=Euler((math.radians(90+pitch),0,math.radians(-yaw)),'XYZ')
    pathcam.data.lens=18/math.tan(math.radians(fov))
    pathcam.keyframe_insert("rotation_euler",frame=frame+1)
    pathcam.data.keyframe_insert("lens",frame=frame+1)
scene.frame_set(1)
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=str(root/'storm.blend'))
border='desk' in args
if border:
    scene.render.use_border=True
    scene.render.use_crop_to_border=True
    scene.render.border_min_x=.35
    scene.render.border_max_x=.90
    scene.render.border_min_y=.18
    scene.render.border_max_y=.51
for label,power in [('lit',13),('cold',0)]:
    candle.data.energy=power
    bounce.data.energy=power*1.15
    scene.render.filepath=str(root/(('desk-' if border else '')+label+'.png'))
    bpy.ops.render.render(write_still=True)

