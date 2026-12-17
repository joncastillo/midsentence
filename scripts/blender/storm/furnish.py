"""Dressing for the establishing shot, evaluated in the cabin builder."""
# A Windsor chair pulled to the right of the desk.
chair=obj("Windsor",None,(.75,.835,0))
chair.rotation_euler.z=.82
def mount(o):
    o.parent=chair
    return o
mount(box("Seat",(0,0,.454),(.495,.47,.054),walnut,.026))
for sign in (-1,1):
    for end in (-1,1):
        mount(line("Splayed leg",[(sign*.219,end*.201,.009),(sign*.164,end*.172,.45)],frame,.023))
    mount(line("Stretchers",[(sign*.198,-.182,.188),(sign*.198,.182,.188)],walnut,.014))
mount(line("Tie", [(-.204,0,.19),(.204,0,.19)],walnut,.013))
def bow(u):
    return (.228*u,-.243+.081*u*u,.94-.043*u*u)
mount(line("Bent rail",[bow(i/32) for i in range(-32,33)],walnut,.031))
for i in range(-4,5):
    u=i/4
    mount(line("Spindle",[(u*.204,-.205+.063*u*u,.479),bow(u)],frame,.016 if abs(i)==4 else .009))
# Upholstery weave
def wool(name,c):
    m=mat(name,c,.93)
    n=m.node_tree.nodes;link=m.node_tree.links.new
    noise=n.new("ShaderNodeTexNoise");noise.inputs["Scale"].default_value=185
    link(n.new("ShaderNodeTexCoord").outputs["Object"],noise.inputs["Vector"])
    b=n.new("ShaderNodeBump");b.inputs["Strength"].default_value=.36;b.inputs["Distance"].default_value=.005
    link(noise.outputs["Fac"],b.inputs["Height"]);link(b.outputs[0],n.get("Principled BSDF").inputs["Normal"])
    return m
mount(box("Cushion",(0,.016,.498),(.445,.371,.06),wool("Moss velvet",(.078,.118,.103)),.029))
# Kilim made from bands and nested lozenges.
fabric=[wool("Thread",c) for c in [(.163,.056,.031),(.069,.082,.084),(.414,.258,.156),(.247,.117,.054)]]
box("Rug",(-.095,.639,.006),(1.768,1.97,.011),fabric[0])
for inset,idx,w in [(.022,2,.013),(.094,1,.082),(.152,3,.012),(.18,2,.008),(.24,1,.019)]:
    for direction in (-1,1):
        box("Selvage",(-.095+direction*(.884-inset),.639,.012),(w,1.97-inset*2+w,.0006),fabric[idx],0)
        box("Selvage",(-.095,.639+direction*(.985-inset),.0123),(1.768-inset*2,w,.0006),fabric[idx],0)
for i in range(3):
    for j in range(3):
        for k,size in enumerate((.204,.178,.162,.135,.09,.065,.038)):
            mesh("Diamond",[(-size,0,0),(0,-size*1.11,0),(size,0,0),(0,size*1.11,0)],[(0,1,2,3)],
                (-.095+(i-1)*.406,.639+(j-1)*.467,.012+k*.00016),fabric[[2,1,3,1,2,0,1][k]])
for i in range(180):
    xx=-.96+i*.0097
    line("Fringe",[(xx,-.345,.008),(xx+rng.uniform(-.009,.009),-.395+rng.uniform(-.01,.01),.003)],fabric[2],.002)
# Letterpress landscape prints over the timber on the left.
for i,y in enumerate((.99,1.84)):
    box("Framed print",(-1.678,y,1.375),(.064,.688,.87),frame,.01)
    box("Mat board",(-1.642,y,1.375),(.009,.641,.829),paper)
    box("Vellum",(-1.636,y,1.375),(.006,.506,.662),pages)
    cyl("Amber sun",(-1.63,y+.068,1.507),.091,.003,covers[0],.0005,(0,pi/2,0))
    for k in range(4):
        verts=[(0,-.248,-.317),(0,.248,-.317)]
        for q in range(49):
            yy=.248-q*.496/48
            zz=.08-.074*k+.07*sin(12*yy+4*k+i*6)+rng.uniform(-.017,.017)
            verts.append((0,yy,zz))
        mesh("Range",verts,[tuple(range(len(verts)))],(-1.627+k*.001,y,1.375),[fabric[2],covers[2],covers[1],covers[3]][k])

