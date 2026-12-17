"""Procedural rain forest. Metres from the tripod, z relative to the lens."""
# Emergent canopy over a saddle of distant mist. Leave a break in front of the lightning.
for i in range(99):
    depth=rng.uniform(24,80)
    x=rng.uniform(-1.66,.74)*depth
    h=rng.uniform(6,15)
    ztop=(.079+.095*sin(x*.12+2.4)+rng.uniform(-.068,.082))*depth
    tree(x,depth,ztop-h,h,h*rng.uniform(.22,.44),.345,2)
for i in range(34):
    depth=rng.uniform(12,28)
    x=rng.choice([rng.uniform(-1.61,-.45),rng.uniform(-.05,.67)])*depth
    h=rng.uniform(5.4,10.6)
    tree(x,depth,rng.uniform(-7,-5.6),h,h*rng.uniform(.197,.41),.68,2)
for x,y,z,h,b in [(-8.51,7.8,-5.7,8.9,2.17),(-5.8,10.1,-5.4,7.92,2.1),(-3.8,10.4,-5.8,5.75,1.14),(-1.4,11,-6.23,6.48,1.36),(.86,8.21,-6.4,7.86,1.41),(3.55,9.92,-5.7,9.31,2.8)]:
    tree(x,y,z,h,b,1.11,2)
def palm(x,y,z,length,tilt,kind):
    phase=rng.uniform(0,6.283)
    flex=length*(.09 if kind==0 else .055)
    def vert(point,h,tip,tone,material=-2,w=0):
        return (*point,h,phase,tip,tone,material,w,x,y,flex)
    def face(a,b,c,d):
        v.extend((a,b,c,c,d,a))
    def stalk(h,angle):
        r=(.112 if kind==0 else .073)*(1.14-.28*h+.037*sin(h*131.))
        return (x+tilt*(1-h*h)+r*cos(angle),y+.21*sin(3*h)+r*sin(angle),z-length*(1-h)+.006*sin(angle*2+phase))
    for i in range(50):
        for j in range(10):
            def trunk(k,l):
                return vert(stalk(k/50,l*.6283185),k/50,0,.15+.06*cos(j*.628)+.037*sin(2.7*k),-1)
            face(trunk(i,j),trunk(i,j+1),trunk(i+1,j+1),trunk(i+1,j))
    count=[17,12,17,24][kind]
    for index in range(count):
        a=phase+index*2.39996+rng.uniform(-.19,.19)
        age=index/count
        long=[2.65,1.92,1.6,1.48][kind]*rng.uniform(.79,1.17)*(.54+.46*math.sqrt(age))
        rise=1.02-age*1.29
        bow=rng.uniform(.33,.69) if kind!=3 else .74
        color=rng.uniform(.37,.91)*(1-.31*age)
        wave=rng.uniform(0,6.28)
        def pt(u,lateral=0,lower=0):
            forward=long*u*(.52+.51*age)
            sideways=.085*sin(3*u)*cos(wave)+lateral
            return (x+cos(a)*forward-sin(a)*sideways,y+.03+sin(a)*forward+cos(a)*sideways,
                    z+long*(rise*u+bow*u*(1-u))+.02*sin(5*u+phase)-lower)
        def at(u,lateral=0,lower=0,delta=0,c=1):
            return vert(pt(u,lateral,lower),1,u+delta,color*c,-2,lateral)
        # Bent rachis, connected at the crown.
        for j in range(20):
            u=j/20;r=.014*(1-u)+.002
            face(at(u,0,-r),at(u,0,r),at(u+.05,0,r),at(u+.05,0,-r))
        for side in (-1,1):
            if kind in (0,3):
                # Individual curved pinnae with a folded centre.
                N=51 if kind==0 else 28
                for k in range(N):
                    u=.105+.869*(k+.17*rng.random())/N
                    extent=long*(.219 if kind==0 else .306)*sin(u*math.pi)**.52*rng.uniform(.84,1.10)
                    drop=extent*rng.uniform(.45,1.27)
                    c=rng.uniform(.64,1.27)
                    def pin(t,w):
                        shift=.14*t*extent/long+.076*t*u
                        return at(u+shift+w,side*t*extent,drop*t*t-.054*sin(t*math.pi)+w*.49,t*.23,c*(1.1-.6*t))
                    for t0,t1 in [(0,.36),(.36,.71),(.71,1)]:
                        w0=.012*(1-t0*t0);w1=.012*(1-t1*t1)
                        face(pin(t0,-w0),pin(t0,w0),pin(t1,w1),pin(t1,-w1))
            elif kind==1:
                # Banana blade. Torn edges, rib creases and a drooping tip.
                for j in range(46):
                    u=.14+.85*j/46
                    tear=rng.random()<.13
                    factor=rng.uniform(.33,.91) if tear else 1
                    def blade(u,t):
                        width=.326*factor*sin(math.pi*(u-.14)/.86)**.58
                        return at(u+t*(.068+(j%6)*.003),side*t*width,.126*t*t+.015*sin(53*u)*t+.056*t*age,t*.091,(.81+.23*sin(144*u))*(1.-.24*t))
                    for l,r in [(0,.51),(.51,1)]:
                        face(blade(u,l),blade(u+.0185,l),blade(u+.0185,r),blade(u,r))
            else:
                # Folded radial fan.
                for j in range(18):
                    def fan(k,t):
                        s=k/18
                        return at(.42+.59*t*cos(s*1.4),side*.54*t*sin(s*1.4),(.24*s+.068*(k%2))*t+.16*t*t,t*.16,.93-.31*(k%2))
                    face(fan(j,0),fan(j+1,0),fan(j+1,.75),fan(j,.75))
                    face(fan(j,.75),fan(j+1,.75),fan(j+1,.89),fan(j,1.))
for values in [(-6.07,6.9,1.38,5.6,-.42,0),(-4.24,6.8,.82,5.18,.39,0),
               (-.46,8.3,1.34,5.84,-.59,0),(1.43,6.83,1.43,5.82,.63,0),
               (-4.46,4.8,-.91,2.63,.14,1),(-2.54,5.03,-1.16,2.93,.06,2),
               (.27,5.4,-1.41,2.35,.45,1),(1.37,5.54,-.73,2.43,.07,3),
               (-5.78,5.83,-.41,3.63,.32,3),(-5.45,4.96,.05,3.21,-.21,2),
               (-3.1,8.5,-.46,3.2,.14,3),(-.72,7.32,-.91,2.45,-.18,2)]:
    palm(*values)
# Long, wind-loaded lianas at the edge of the canopy.
for i in range(18):
    x=rng.uniform(-6.68,-4.02); y=rng.uniform(6.3,7.2)
    z=rng.uniform(-1.91,.62);phase=rng.uniform(0,6.28)
    def vine(u,w):
        return (x+.36*u*u+.071*sin(9*u+phase)+w,y+.11*cos(8*u),3.9-u*(3.9-z),.6,phase,u,.15,-1,0,x,y,.4)
    for j in range(40):
        a,b=j/40,(j+1)/40
        A,B,C,D=vine(a,-.006),vine(a,.006),vine(b,.006),vine(b,-.006)
        v.extend((A,B,C,C,D,A))

