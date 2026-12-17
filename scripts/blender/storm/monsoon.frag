#version 430
in vec2 uv;
out vec4 frag;
uniform float weight,back,t,flash,yaw,pitch,fov;
uniform sampler2D waterTex;
uniform sampler2D noiseTex,viewTex,lit,cold;
const float tau=6.283185307;
float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
float n(vec2 p){return texture(noiseTex,p/512.).r;}
float sq(float x){return x*x;}
float rand2(vec2 p){
    vec3 a=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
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
    float rot=radians(12.);
    vec2 film=vec2(.5,.58)+vec2(9.55/36.,9.55/(36.*.65))*vec2(p.x*cos(rot)-sin(rot),p.y)/(cos(rot)+p.x*sin(rot));
    vec4 room=texture(lit,film), dark=texture(cold,film);
    float flame=sin(t*49.)*.33+sin(t*85.)*.19+sin(t*27.)*.21+sin(t*17.)*.19+sin(t*7.)*.27;
    float power=1.+.123*flame+.036*sin(t*4.);
    // Intersect the ray with the laptop display in its own tilted frame.
    mat2 invYaw=mat2(cos(.215),sin(.215),-sin(.215),cos(.215));
    vec2 origin=invYaw*vec2(-.438,-back-1.61);
    vec2 direction=invYaw*vec2(p.x,1.);
    float dz=1.375-.787-.015*1.085;
    float hit=(.127*1.085-origin.y+dz*tan(.24))/(direction.y-p.y*tan(.24));
    vec2 screen=vec2(origin.x+hit*direction.x,(dz+hit*p.y)/cos(.24))/1.085;
    float lcd=1.-smoothstep(.99,1.04,max(abs(screen.x)/.195,abs(screen.y-.129)/.113));
    vec3 col=mix(dark.rgb,room.rgb,power)+flash*(1.-.976*lcd)*(1.85*dark.rgb+.025*room.rgb)*vec3(.86,.95,1.21);
    col=pow(max(vec3(0.),col),vec3(mix(.87-.095*min(back,1.),1.,lcd)));

    vec2 loc=p-vec2(.917,-.366)/(1.435+back);
    if(room.a<.999){
        vec2 outside=p*(1.+.158*back)+vec2(0.,.032);
        vec2 glass=(outside-vec2(-.48,.075))/vec2(2.36,.87)+.5;
        vec2 pane=p*(2.58+back);
        bool side=pane.x< -1.73;
        if(side) pane=vec2(-1.735/p.x-back+.58,-1.735*p.y/p.x);
        else pane.x+=4.76;
        pane.y+=.875;
        vec2 filmUV=pane/vec2(5.9,1.74);
        float local=t-.115*p.x;
        float gust=smoothstep(-.15,1.12,sin(3.*local+.32)+.44*sin(5.*local-.6)+.26*cos(8.*local));
        float f=t/tau;
        float sheets=mix(spray(p,f),spray(p,f-1.),smoothstep(.24,.76,f));
        float storm=clamp(.068+gust*.77+.27*(sheets-.35),0.,1.);
        // A finite difference of the simulated water height gives the local optical normal.
        vec2 ds=1./vec2(textureSize(waterTex,0));
        float droplet=texture(waterTex,filmUV).r;
        vec2 grad=vec2(texture(waterTex,filmUV+vec2(ds.x,0)).r-texture(waterTex,filmUV-vec2(ds.x,0)).r,
                       texture(waterTex,filmUV+vec2(0,ds.y)).r-texture(waterTex,filmUV-vec2(0,ds.y)).r)*.55;
        float wet=smoothstep(.04,.86,droplet);
        vec3 norm=normalize(vec3(-grad,1.));
        vec2 m=glass+norm.xy*vec2(.018,.043);
        // Only the local water normal refracts the view. No whole-pane blur or fog.
        vec3 ext=textureLod(viewTex,m,0.).rgb*(.81+.19*min(flash,1.));
        float rain=rainfield(p,139.,571.,.84)*(1.-.76*gust)+rainfield(p+.16,197.,843.,1.23)*.61+rainfield(p-.6,92.,535.,1.62)*(.42+gust*.93)+rainfield(p+1.1,254.,1117.,1.03)*.86;
        ext+=vec3(.023,.037,.044)*rain*(1.06+storm)*(1.+flash);
        // Silver rim on the underside, shadow on top and a warm reflected glint near the candle.
        float lower=smoothstep(.12,.86,-norm.y);
        float sparkle=pow(max(0.,dot(norm,normalize(vec3(.18,-.76,.64)))),21.);
        float reflection=exp(-length((p-vec2(.917,-.345)/(3.725+back))*vec2(17.,8.)));
        ext*=1.-(.19+.31*max(norm.y,0.))*wet;
        ext+=wet*(vec3(.59,.73,.84)*(.18*lower+.24*sparkle)*(1.+flash)+reflection*vec3(1.,.44,.12)*sparkle);

        ext+=vec3(.019,.026,.04);
        // Candle reflected in the window at the mirror image of the wick.
        ext+=vec3(1.,.41,.094)*power*(.14*exp(-length(p-vec2(.917,-.345)/(3.725+back))*24.)+.47*exp(-length((p-vec2(.917,-.345)/(3.725+back))*vec2(890.,220.))));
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
    vec2 steam=p*(1.41+back)-vec2(.02,-.461);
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
