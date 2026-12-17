#version 430
in vec2 uv;
out vec4 frag;
uniform float weight,back,t,flash,yaw,pitch,fov;
uniform vec2 wick,cup,center;
uniform sampler2D noiseTex,viewTex,lit,cold;
const float tau=6.283185307;
float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
float n(vec2 p){return texture(noiseTex,p/512.).r;}
float sq(float x){return x*x;}
// Each cell on the pane has its own impact time. Contact first flattens
// the lens, then surface tension rounds it off before it slowly evaporates.
float rand2(vec2 p){
    vec3 a=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
vec4 lens(vec2 d,float w){
    float r=length(d);
    float mask=1.-smoothstep(.64,1.17,r);
    float light=exp(-19.*dot(d-vec2(-.19,-.53),d-vec2(-.19,-.53)));
    return vec4(d,1.,.82*light+.21*smoothstep(.58,1.,r))*mask*w;
}
vec4 impact(vec2 p,float scale,float layer,float storm){
    vec2 q=p*scale+layer;
    vec2 cell=floor(q);
    float a=rand2(cell),b=rand2(cell+15.91);
    vec2 d=fract(q)-.5-vec2(a-.5,b-.5)*.71;
    float cycles=2.+floor(10.*rand2(cell-7.7));
    float age=fract(t/tau*cycles+rand2(cell+3.9))*24./cycles;
    float size=.036+.088*sq(rand2(cell+27.));
    float hit=exp(-age*27.);
    d.y+=.045*(1.-exp(-age*4.));
    d.x-=.031*(1.-hit);
    d/=size*(1.+hit*.51+.15*storm);
    d.y*=1.04+.4*hit;
    vec4 core=lens(d,smoothstep(0.,.021,age)*(1.-smoothstep(.26,1.,age*cycles/24.)));
    // Wind-blown impacts throw tiny beads outwards before pinning to the glass.
    if(scale<60. && age<.44 && size>.081){
        vec2 offset=vec2(.72+a,-.32-b*.68)*(1.-exp(-age*42.));
        float spray=smoothstep(.008,.054,age)*(1.-smoothstep(.16,.44,age));
        core+=lens((d-offset)*2.8,spray)+lens((d+offset.yx)*3.4,.6*spray);
    }
    return core;
}
vec4 runoff(vec2 p,float layer,float scale,out float wipe){
    vec2 q=p*vec2(scale,2.4)+layer;
    vec2 id=floor(q);
    float a=rand2(id),b=rand2(id+17.);
    float cycle=3.+floor(5.*b);
    float age=fract(cycle*t/tau+rand2(id-41.));
    float v=smoothstep(.085,.86,age+.018*sin(38.*age+7.*a));
    float head=.89-.8*v;
    float x=fract(q.x)-(.25+.46*a+.036*sin(11.*q.y+b*32.)+.014*sin(33.*q.y+a*31.)+.006*sin(q.y*81.));
    float y=fract(q.y)-head;
    float on=smoothstep(.0,.065,age)*(1.-smoothstep(.72,.99,age));
    float path=smoothstep(-.003,.007,y)*(1.-smoothstep(.81,.895,fract(q.y)));
    wipe=path*(1.-smoothstep(.02,.114,abs(x)))*on;
    float thick=.036+.037*b;
    float trail=path*exp(-max(y,0.)*6.)*on;
    float rim=x/(.005+thick*trail*.46);
    vec4 film=vec4(rim*.53,0.,.31,.11)*exp(-rim*rim)*trail;
    return film+lens(vec2(x,y*scale/2.4*.68)/thick,on);
}
// A slanted column advects along its own axis, so gusts do not swing
// every distant streak around a common pivot.
float rainfield(vec2 p,float density,float rate,float slope){
    float lane=(p.x+p.y*slope)*density;
    float shift=rand2(vec2(floor(lane),11.4));
    rate=floor(rate*(.78+.41*shift));
    vec2 q=vec2(lane,p.y*density*.132+t/tau*rate+shift*13.);
    vec2 id=floor(q);
    float k=rand2(vec2(id.x,mod(id.y,rate)));
    vec2 d=fract(q)-vec2(.12+.76*k,.5);
    return exp(-sq(d.x*6.5)-sq(d.y*(3.8+2.*shift)))*smoothstep(.35,.98,k);
}
float spray(vec2 p,float u){
    vec2 x=(p-vec2(u*4.2,-u*.94))*vec2(5.,10.);
    x.x-=x.y*.32;
    float m=n(x)*.52+n(x*2.53)*.27+n(x*6.1)*.14+n(x*14.4)*.07;
    return smoothstep(.17,.86,m);
}
void main(){
    vec2 q=(uv*2.-1.)*vec2(1.,.5625)*fov;
    float h=cos(pitch)-q.y*sin(pitch);
    vec3 ray=vec3(q.x*cos(yaw)+h*sin(yaw),h*cos(yaw)-q.x*sin(yaw),sin(pitch)+q.y*cos(pitch));
    vec2 p=ray.xz/ray.y;
    vec2 film=center+vec2(.35,.35/.65)*p;
    vec4 room=texture(lit,film), dark=texture(cold,film);
    float flame=sin(t*49.)*.33+sin(t*85.)*.19+sin(t*27.)*.21+sin(t*17.)*.19+sin(t*7.)*.27;
    float power=1.+.123*flame+.036*sin(t*4.);
    // Intersect the ray with the laptop display in its own tilted frame.
    mat2 invYaw=mat2(cos(.215),sin(.215),-sin(.215),cos(.215));
    vec2 origin=invYaw*vec2(-.438,-back-1.61);
    vec2 direction=invYaw*vec2(p.x,1.);
    float dz=1.175-.787-.015*1.085;
    float hit=(.127*1.085-origin.y+dz*tan(.24))/(direction.y-p.y*tan(.24));
    vec2 screen=vec2(origin.x+hit*direction.x,(dz+hit*p.y)/cos(.24))/1.085;
    float lcd=1.-smoothstep(.99,1.04,max(abs(screen.x)/.195,abs(screen.y-.129)/.113));
    vec3 col=mix(dark.rgb,room.rgb,power)+flash*(1.-.976*lcd)*(1.85*dark.rgb+.025*room.rgb)*vec3(.86,.95,1.21);
    col=pow(max(vec3(0.),col),vec3(mix(.87-.095*min(back,1.),1.,lcd)));

    vec2 loc=(film-wick)*vec2(1.,.65)/.35;
    if(room.a<.999){
        vec2 outside=p*(1.+.158*back);
        vec2 glass=(outside-vec2(-.48,.075))/vec2(2.36,.87)+.5;
        vec2 pane=p*(1.+back/2.58);
        if(pane.x<-.67) pane=vec2(-1.735/p.x-back,-1.735*p.y/p.x)/2.58;
        float local=t-.115*p.x;
        float gust=smoothstep(-.15,1.12,sin(3.*local+.32)+.44*sin(5.*local-.6)+.26*cos(8.*local));
        float f=t/tau;
        float sheets=mix(spray(p,f),spray(p,f-1.),smoothstep(.24,.76,f));
        float storm=clamp(.095+gust*.74+.29*(sheets-.35),0.,1.);
        float w0,w1;
        vec4 stream=runoff(pane,.12,25.,w0)+runoff(pane,2.65,39.,w1);
        vec4 beads=impact(pane,41.,2.1,storm)+.67*impact(pane,84.,.4,storm)+.38*impact(pane,158.,.79,storm);
        vec4 drops=stream+beads*(1.-max(w0,w1));
        vec2 filmflow=vec2(n(pane*vec2(117.,11.)+sin(t*12.)),n(pane*vec2(61.,16.)+cos(t*17.)))-.5;
        vec2 m=glass+drops.xy*vec2(.0044,.011)+filmflow*(storm*storm*.0023);
        vec2 r=vec2(.00052,.00131)*(1.+3.2*storm);
        vec3 ext=texture(viewTex,m).rgb;
        vec3 blur=(texture(viewTex,m+r).rgb+texture(viewTex,m-r).rgb+texture(viewTex,m+vec2(-r.x,r.y)).rgb+texture(viewTex,m+vec2(r.x,-r.y)).rgb)*.25;
        ext=mix(ext,blur,.28+.49*storm)*(.71+.29*min(flash,1.));
        vec3 haze=vec3(.305,.401,.486)*(1.+flash*.88)+p.y*.115;
        float veil=1.-exp(-(.06+.2*sheets+storm*storm*(.96+1.47*sheets)));
        ext=mix(ext,haze,veil);
        float rain=rainfield(p,139.,571.,.84)*(1.-.76*gust)+rainfield(p+.16,197.,843.,1.23)*.61+rainfield(p-.6,92.,535.,1.62)*(.22+gust*.93);
        ext+=vec3(.045,.058,.073)*rain*(.62+storm)*(1.+flash);
        ext+=vec3(.61,.72,.84)*drops.w*(.35+flash*.44)-ext*drops.z*.218;
        ext+=vec3(.019,.026,.04);
        // Candle reflected in the window at the mirror image of the wick.
        ext+=vec3(1.,.41,.094)*power*(.14*exp(-length(p-vec2(.917,-.145)/(3.725+back))*24.)+.47*exp(-length((p-vec2(.917,-.145)/(3.725+back))*vec2(890.,220.))));
        col=mix(ext,col,room.a);
    }
    // Flicker is anchored to the wick. The two lighting passes include the indirect warm reflections.
    vec2 fire=loc*(1.435+back);
    float fy=fire.y/(.053+.006*flame);
    fire.x-=.003*sin(45.*t+fy*3.)*fy+.002*sin(27.*t)*fy;
    float shape=length(vec2(fire.x/(.0105*max(.19,1.13-.83*fy)),(fy-.44)*1.78));
    float a=1.-smoothstep(.76,1.05,shape);
    col=mix(col,vec3(1.,.67+.32*a,.22+.45*a),a);
    col+=vec3(1.,.435,.086)*power*(.41*exp(-length(fire-vec2(0.,.018))*44.)+.24*exp(-length(fire-vec2(0.,.022))*12.));
    // Wisps follow a rising, curling trajectory from the tea.
    vec2 steam=(film-cup)*vec2(1.,.65)/.35*(1.41+back);
    if(steam.y>0. && steam.y<.33 && abs(steam.x)<.22){
       float y=steam.y;
       for(int i=0;i<3;i++){
         float a=float(i)*2.1;
         float s=steam.x+.031*sin(6.*t-24.*y+a)*(.12+3.3*y)+.018*cos(t*9.-y*31.+a)-.11*y;
         float r=exp(-sq(s/(.007+y*.121)))*smoothstep(0.,.04,y)*(1.-smoothstep(.036,.325,y));
         col+=vec3(.87,.905,.95)*r*.105*(.6+.4*sin(48.*y-10.*t+a));
       }
    }
    col*=1.075-.153*dot(uv-.5,uv-.5)*2.;
    col+=.008*(hash(gl_FragCoord.xy)-.5);
    frag=vec4(col,weight);
}
