#version 430
in vec2 uv;
out vec4 frag;
uniform sampler2D noiseTex;
uniform float t, flash, bolt;
float n(vec2 p){return texture(noiseTex,p/512.).r;}
float fb(vec2 p){
 float a=.52,r=0.;
 mat2 R=mat2(1.74,1.1,-1.1,1.74);
 for(int i=0;i<8;i++){r+=a*n(p);a*=.51;p=R*p+vec2(93.,12.);}
 return r;
}
// Two overlapping tiles move continuously downwind across the loop seam.
float bank(vec2 p,float phase){
 vec2 q=p*vec2(4.6,12.6)+vec2(-phase*5.,phase*.62);
 float base=fb(q);
 float billows=fb(q*1.57+vec2(71.2,base*1.34));
 return base*.62+billows*.38;
}
float deck(vec2 p){
 float phase=t/6.2831853;
 return mix(bank(p,phase),bank(p,phase-1.),smoothstep(.19,.81,phase));
}
float branch(float y,float seed){
 return (fb(vec2(seed,y*29.))-.5)*.079+(n(vec2(seed,y*541.))-.5)*.003;
}
void main(){
 vec2 p=(uv-.5)*vec2(1.15,.65)+vec2(-.075,.075);
 float x=p.x,y=p.y;
 float cloud=deck(p);
 float rim=deck(p+vec2(.006,.008))-cloud;
 float front=deck(vec2(x*1.65,y*1.88+4.5));
 float glow=exp(-length(vec2(x+.32,(y-.098)*1.85))*3.);
 float dens=smoothstep(.18,.78,cloud+y*.94-.16);
 vec3 col=mix(vec3(.565,.653,.71),vec3(.067,.094,.14),dens);
 col+=vec3(.63,.73,.8)*(.27*rim+.19*(front-.5)+.082*glow);
 float event=step(3.,t);
 float src=mix(-.293,-.224,event);
 float halo=exp(-length(vec2(x-src,(y-.24)*1.31))*5.2);
 col+=vec3(.62,.76,1.)*flash*(.165+halo*1.4*(1.45-cloud));
 if(bolt>.002){
   float key=39.+event*27.;
   float dx=abs(x-src+.27*(y-.24)+branch(y,key));
   float arc=.91*exp(-dx*1980.)+.36*exp(-dx*233.)+.14*exp(-dx*47.);
   for(int j=0;j<6;j++){
      float k=float(j);
      float root=.265-.024*k;
      float gap=root-y;
      if(gap<0. || gap>.082)continue;
      float offset=branch(root,key)+branch(y,key+k+3.)-branch(root,key+k+3.);
      float delta=abs(x-src+.27*(root-.24)+offset+gap*(.59+sin(k*45.1)*1.5));
      arc+=exp(-delta*2460.)*.56*(1.-gap/.082);
   }
   col+=vec3(.78,.87,1.)*bolt*arc*1.34*smoothstep(.061,.135,y)*(1.-smoothstep(.245,.33,y));
 }
 for(int i=0;i<4;i++){
   float a=float(i);
   float ridge=.089-a*.039+(.17-.018*a)*sin(4.*x+3.6*a+2.)*.32;
   ridge+=.226*(fb(vec2(x*4.8+3.*a,22.+a*4.))-.48);
   ridge+=n(vec2(x*880.,a*5.))*.009;
   float mist=.1*fb(vec2(5.*x-.22*sin(t),55.*y+12.*a+.1*cos(t)));
   vec3 hill=mix(vec3(.303,.396,.482),vec3(.068,.176,.206),a*.295);
   hill+=vec3(.82,.93,1.)*(.14*smoothstep(.012,.167,ridge-y)+mist+flash*.30);
   col=mix(col,hill,1.-smoothstep(ridge-.0015,ridge+.0015,y));
 }
 float coast=-.068+.007*cos(x*21.)+.004*n(vec2(x*30.,6.));
 if(y<coast){
   float ripple=fb(vec2(x*64.+.32*sin(t*5.),y*920.+cos(t*4.)));
   col=vec3(.196,.31,.376)+vec3(.8,.93,1.)*(.22*ripple+.09*glow+flash*.4+(y+.13)*.52);
 }
 for(int i=0;i<8;i++){
   float a=float(i);
   float xx=-.3+.047*sin(a*3.4)+.015*a;
   float h=length(vec2(x-xx,y+.056+.003*sin(a*33.)));
   col+=vec3(1.,.52,.13)*(.79*exp(-h*920.)+.12*exp(-h*110.));
   if(y<coast)col+=vec3(.7,.31,.09)*exp(-abs(x-xx)*188.)*exp(38.*(y-coast))*n(vec2(3.,y*800.+sin(t*5.)));
 }
 frag=vec4(col,1.);
}
