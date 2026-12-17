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
void main(){
 vec2 p=(uv-.5)*vec2(1.15,.65)+vec2(-.075,.075);
 float x=p.x,y=p.y;
 float cloud=fb(vec2(x*5.,y*15.)+vec2(4.8-.39*sin(t),5.1+.23*cos(t)));
 float stripe=fb(vec2(x*5.,y*46.)+vec2(73.-.5*sin(t),1.3+.26*cos(t)));
 float glow=exp(-length(vec2(x+.32,(y-.098)*1.85))*3.);
 vec3 col=mix(vec3(.107,.174,.254),vec3(.8,.87,.93),clamp(.49+glow*.39+(cloud-.54)*1.32+(stripe-.5)*.32-y*1.56,0.,1.));
 col+=vec3(.56,.68,1.)*flash*(.31+glow*.52+cloud*.27);
 if(bolt>0.){
   float j=fb(vec2(39.,y*44.))-.5;
   float dx=abs(x+.377+.19*(y-.24)+j*.052);
   float arc=.82*exp(-dx*1450.)+.26*exp(-dx*172.);
   float split=abs(x+.376-.43*(y-.232)+j*.034);
   if(y<.233)arc+=.34*exp(-split*1700.);
   col+=vec3(.76,.82,1.)*bolt*arc*smoothstep(.041,.13,y);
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
