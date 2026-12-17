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
float streak(vec2 p,vec2 scale,float speed,float angle){
    p.x+=p.y*angle;
    vec2 q=p*scale+vec2(0.,speed*t/tau);
    vec2 id=floor(q);
    vec2 f=fract(q);
    float v=hash(vec2(id.x,mod(id.y,speed)));
    float x=abs(f.x-.1-.8*v);
    float line=1.-smoothstep(.005,.072,x);
    return line*max(0.,1.-abs(f.y-.5)*2.)*smoothstep(.41,1.,v);
}
vec4 beads(vec2 p,float scale,float speed){
    vec2 q=p*scale;
    float seed=hash(vec2(floor(q.x),4.87));
    q.y+=t/tau*speed+seed*5.12;
    vec2 k=floor(q);
    if(speed>0.)k.y=mod(k.y,speed);
    vec2 d=fract(q)-.5;
    float v=hash(k);
    d-=vec2(seed-.5,v-.5)*.62;
    if(speed>0.){
      d.x+=.036*sin((q.y-t/tau*speed)*3.3+seed*8.);
      d.y*=.47;
    }
    float r=.022+.105*v*v;
    d/=r;
    float a=length(d);
    float mask=(1.-smoothstep(.7,1.14,a))*smoothstep(.27,.51,v);
    return vec4(d*mask,mask,mask*(smoothstep(.55,1.,a)*.21+exp(-16.*dot(d-vec2(.13,-.46),d-vec2(.13,-.46)))*.74));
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
    vec3 col=mix(dark.rgb,room.rgb,power)+flash*(.73*dark.rgb+.041*room.rgb)*vec3(.86,.95,1.21);
    vec2 loc=(film-wick)*vec2(1.,.65)/.35;
    if(room.a<.999){
        vec2 outside=p*(1.+.158*back);
        vec2 glass=(outside-vec2(-.075,.075))/vec2(1.15,.65)+.5;
        vec2 pane=p*(1.+back/2.58);
        vec4 drops=beads(pane,36.,0.)+beads(pane+vec2(.71,.24),67.,0.)*.6+beads(pane+vec2(.19,.03),24.,5.)*.86+beads(pane+vec2(1.19,.54),14.,11.)*.68;
        float rough=n(p*125.)-.5;
        vec2 riv=pane*vec2(39.,5.);
        float g=hash(vec2(floor(riv.x),17.));
        float u=fract(riv.x)-.2-.6*g-.052*sin(pane.y*51.+g*7.)-.026*sin(pane.y*172.);
        float yy=fract(riv.y+g*17.+t/tau*(2.+floor(g*5.)));
        float trail=exp(-abs(u)*28.)*exp(-yy*4.)*smoothstep(.31,.84,g);
        drops.x+=sign(u)*trail*.43;
        drops.w+=trail*.38;
        vec2 m=glass+drops.xy*vec2(.013,.018)+rough*.00029;
        vec3 ext=texture(viewTex,m).rgb;
        vec3 mist=(texture(viewTex,m+vec2(.0011,0.)).rgb+texture(viewTex,m-vec2(.0011,0.)).rgb+texture(viewTex,m+vec2(0.,.0014)).rgb+texture(viewTex,m-vec2(0.,.0014)).rgb)*.25;
        ext=mix(ext,mist,.48);
        float wind=.295+.089*sin(t*4.)+.072*sin(t*7.);
        float rain=streak(p,vec2(84.,19.),401.,wind)+.58*streak(p+1.24,vec2(161.,39.),669.,wind*.94)+.6*streak(p-.7,vec2(41.,9.),323.,wind*1.12);
        ext+=vec3(.13,.164,.208)*rain*(1.+flash);
        ext+=vec3(.59,.69,.76)*drops.w*.46-drops.z*ext*.19;
        ext+=vec3(.04,.056,.076)*(.86+rough*.44);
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
