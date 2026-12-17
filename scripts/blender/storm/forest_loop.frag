#version 430
in vec2 uv;
out vec4 color;
uniform sampler2D plate,trees,canopy,glass;
uniform float phase;
uniform int scene;
const float tau=6.28318530718;
float hash(vec2 p){
    vec3 a=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
    a+=dot(a,a.yzx+31.32);
    return fract((a.x+a.y)*a.z);
}
float sq(float v){return v*v;}
float noise(vec2 p){
    vec2 a=floor(p), k=fract(p); k=k*k*(3.-2.*k);
    return mix(mix(hash(a),hash(a+vec2(1,0)),k.x),
        mix(hash(a+vec2(0,1)),hash(a+1.),k.x),k.y);
}
float drift(vec2 p,float f){
    vec2 a=(p-vec2(97.,6.)*f)*vec2(.013,.029);
    return .54*noise(a)+.28*noise(a*2.1+11.)+.13*noise(a*4.6)+.05*noise(a*10.2);
}
float pane(vec2 p,float l,float r,float top,float bottom){
    return smoothstep(-.3,.35,min(min(p.x-l,r-p.x),min(p.y-top,bottom-p.y)));
}
// Plane silhouettes in a 480 x 270 survey of each still. Exclude the chairs,
// lamp shades, shelves, pillars and door frames from the precipitation pass.
float outside(vec2 p){
    float x=p.x,y=p.y;
    if(scene==0)
        return pane(p,-1.,96.,-1.,271.)+pane(p,124.,150.,16.+.88*(x-124.),269.-.8*(x-124.))
          +pane(p,172.,187.,63.,245.)+pane(p,199.,260.,63.,146.)
          +pane(p,270.,334.,63.,145.)+pane(p,347.,395.,63.,144.)
          +pane(p,409.,458.,63.,144.);
    if(scene==1)
        return pane(p,-1.,50.,12.+.62*x,254.-.51*x)+pane(p,86.,102.,70.+.8*(x-86.),224.-.47*(x-86.))
          +pane(p,135.,191.,72.,205.)+pane(p,200.,276.,75.,199.)+pane(p,286.,326.,75.,181.)
          +pane(p,373.,389.,84.-.57*(x-373.),217.+.48*(x-373.))
          +pane(p,411.,478.,54.-.7*(x-411.),232.+.47*(x-411.));
    if(scene==2)
        return pane(p,180.,240.,29.,x<208.?150.:221.)+pane(p,273.,281.,29.,239.)
          +pane(p,321.,479.,max(-1.,35.-.92*(x-321.)),271.);
    if(scene==3)
        return pane(p,9.,156.,max(-1.,.5*(x-94.)),210.-.233*x)
          +pane(p,190.,325.,max(-1.,27.-.41*(x-190.)),x<245.?174.+.24*(x-190.):271.)
          +pane(p,344.,481.,-1.,271.);
    return 1.;
}
// Short, tapered exposures. Vary wind with depth and position, retaining
// continuous downward travel across the start of the next loop.
float rain(vec2 p,float spacing,float trail,float velocity,float slope,float seed){
    float wind=sin(3.*phase+seed+.018*p.x)+.45*sin(5.*phase-.024*p.y);
    float x=(p.x-slope*p.y+1.5*wind)/spacing+seed;
    float lane=floor(x);
    float speed=floor(velocity*(.84+.3*hash(vec2(lane,seed))));
    float y=p.y/trail-phase/tau*speed+hash(vec2(lane,8.))*19.;
    vec2 id=vec2(lane,mod(floor(y),speed));
    float k=hash(id);
    float dy=fract(y)-.5;
    float dx=(fract(x)-.25-.5*hash(id+19.))*spacing;
    dx+=dy*trail*.13*(hash(id+7.)-.5);
    float width=mix(.34,.66,hash(id+2.))*(1.+.52*dy);
    float exposure=mix(4.,9.,hash(id+11.));
    return smoothstep(.27,.39,hash(id+31.))*(.2+.8*k*k)*exp(-sq(dx/width)-sq(dy*exposure));
}
void main(){
    vec2 p=uv*vec2(480.,270.);
    vec3 base=texture(plate,uv).rgb;
    float f=phase/tau;
    float layer=mix(drift(p,f),drift(p,f-1.),smoothstep(.14,.86,f));
    float a=phase+p.x*.0025;
    float gust=.23+.85*smoothstep(-.69,1.12,sin(3.*a)+.52*sin(5.*a-.87)+.25*sin(8.*a+1.5));
    float warm=smoothstep(.008,.078,base.r-base.b);
    float window=outside(p)*(1.-warm);
    if(scene==1)window*=1.-pane(p,135.,177.,146.,210.);
    if(scene==3)window*=1.-pane(p,216.,255.,195.-.32*(p.x-216.),270.);
    base=mix(base,texture(canopy,uv).rgb,window);
    vec4 tree=texture(trees,uv);
    float alpha=window*.86;
    if(scene==5)alpha*=1.-pane(p,103.,241.,119.,225.);
    if(scene==4)alpha*=1.-pane(p,234.,297.,97.,131.);
    vec3 c=base*(1.-alpha*tree.a)+alpha*tree.rgb;
    
    float brightness=dot(base,vec3(.2126,.7152,.0722));
    float sky=smoothstep(.04,.44,brightness);
    // Reflected leaf shadows and distant veils of cool air between the trunks.
    c+=window*(vec3(.114,.165,.189)*(.24+.76*sky)*smoothstep(.31,.94,layer)*(.54+.53*gust)
        +base*(layer-.5)*.29);
    if(window>.001 || scene>=4){
        float fine=rain(p,2.1,6.,736.,.26,11.)+rain(p,2.6,7.,634.,.23,13.);
        float nearRain=rain(p,4.3,12.,510.,.17,41.)+
                       rain(p,7.2,17.,454.,.14,81.)+
                       rain(p,3.4,9.,570.,.20,19.);
        float depth=scene>=4?1.:window;
        if(scene==5 && p.x>111. && p.x<232. && p.y>121. && p.y<215.)depth=.28;
        // Water transmits the canopy and reflects a small fraction of sky.
        // Backlit drops dim bright openings rather than turning them white.
        vec3 skyLight=vec3(.22,.285,.30)+.18*base;
        vec3 refracted=texture(canopy,clamp(uv+vec2(.001,-.005),0.,1.)).rgb;
        vec3 water=mix(refracted,skyLight,.58);
        float density=(.46+.54*gust)*(.62+.69*smoothstep(.27,.7,layer));
        c=mix(c,water,depth*clamp(density*(.4*fine+.72*nearRain),0.,.72));
        float spray=smoothstep(.43,.87,layer)*(.04+.09*gust);
        c=mix(c,skyLight,spray*depth);
        if(scene<4){
            vec2 px=1./vec2(textureSize(glass,0));
            float h=texture(glass,uv).r;
            vec2 slope=vec2(texture(glass,uv+vec2(px.x,0)).r-texture(glass,uv-vec2(px.x,0)).r,
                            texture(glass,uv+vec2(0,px.y)).r-texture(glass,uv-vec2(0,px.y)).r);
            float coverage=smoothstep(.01,.32,h);
            vec2 bend=3.6*slope;
            vec2 ray=uv+bend/vec2(480.,270.);
            vec3 behind=texture(canopy,ray).rgb;
            float clear=outside(p+bend)*(1.-smoothstep(.008,.078,behind.r-behind.b));
            vec4 branch=texture(trees,ray);
            vec3 through=behind*(1.-alpha*branch.a)+alpha*branch.rgb;
            float rim=clamp(length(slope),0.,1.);
            float gleam=pow(max(dot(normalize(vec3(slope,.58)),normalize(vec3(.24,-.87,.53))),0.),12.);
            vec3 lens=mix(c,through,.78*clear)*(.94-.39*rim)
                     +vec3(.49,.58,.64)*(gleam*(.55+.65*sky)+.065*rim);
            c=mix(c,lens,coverage*window);
        }
    }
    if(scene==4){
        // Slender broken reflections in puddles along the boardwalk.
        float deck=pane(p,240.-(p.y-130.)*.45,246.+(p.y-130.)*.45,149.,271.);
        // Expanding impact rings only on the upward-facing treads.
        vec2 grid=p/vec2(9.,3.7);
        vec2 tile=floor(grid);
        float seed=hash(tile);
        float age=fract(f*(4.+floor(6.*seed))+hash(tile+13.));
        float r=length(fract(grid)-.32-.36*vec2(seed,hash(tile+7.)));
        float ring=exp(-sq((r-.32*age)*27.))*sq(1.-age);
        float surface=deck*smoothstep(.22,.36,brightness);
        c+=surface*(.19*ring+.13*exp(-sq(age*7.)-sq(r*11.)))*vec3(.75,.9,1.);
        c+=surface*vec3(.018,.026,.031)*layer;
    }
    color=vec4(c,1.);
}
