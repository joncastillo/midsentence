#version 430
in vec2 uv;
out vec4 frag;
uniform float weight,back,t,flash,reserved;
uniform sampler2D waterTex;
uniform sampler2D noiseTex,viewTex,reference;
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
// Fixed interior photographic set. Window rays and the water simulation use
// separate world and pane coordinates so the two glass planes meet at the post.
float rect(vec2 v,vec4 b){
    return smoothstep(-1.,1.,min(min(v.x-b.x,b.z-v.x),min(v.y-b.y,b.w-v.y)));
}
void main(){
    vec2 xy=vec2(uv.x,1.-uv.y)*vec2(1672.,941.);
    float x=xy.x,y=xy.y;
    vec3 base=texture(reference,uv).rgb;
#ifdef FERN
    float left=rect(xy,vec4(-10.,-92.+.45*x,386.,644.-.311*x));
    float wing=0.;
    float front=rect(xy,vec4(442.,133.,1023.,515.-.01*(x-442.)));
#else
    float left=rect(vec2(x,y),vec4(-10.,-37.+.38*x,312.,635.-.277*x));
    float wing=rect(xy,vec4(296.,-12.+.36*x,389.,633.-.282*x));
    float front=max(rect(xy,vec4(440.,130.,919.,513.-.015*(x-440.))),
                    rect(xy,vec4(810.,129.,1021.,506.-.019*(x-810.))));
#endif
    // Keep the small potted vine and books in front of the right pane.
    float leaf=smoothstep(.005,.038,base.g-base.b)*smoothstep(870.,910.,x)*smoothstep(329.,405.,y);
    float laptop=rect(xy,vec4(626.,474.,767.,563.));
    float books=rect(xy,vec4(945.,501.,1040.,538.));
    float post=rect(xy,vec4(740.,80.,754.,515.))+rect(xy,vec4(92.,-1.,126.-y*.006,617.));
    float mask=max(max(left,wing),front)*(1.-leaf)*(1.-laptop)*(1.-books)*(1.-post);
#ifdef FERN
    mask*=1.-rect(xy,vec4(-5.,208.+.33*x,98.,220.+.33*x));
    // Oscillating draft bends only the flame above its fixed wick.
    float draft=.54*sin(21.*t+.7*sin(9.*t))+.27*sin(53.*t)+.19*sin(93.*t);
    float pulse=.45*sin(39.*t+sin(12.*t))+.31*sin(81.*t)+.24*cos(136.*t);
    vec2 wick=xy-vec2(505.6,540.);
    float h=clamp(-wick.y/12.,0.,1.);
    float core=rect(wick,vec4(-7.,-19.,7.,-.5));
    vec2 moved=wick;
    moved.x-=h*(2.5*draft+.5*pulse);
    moved.y/=1.+.17*pulse*h;
    base=mix(base,texture(reference,uv+(moved-wick)/vec2(1672.,-941.)).rgb,core);
    float warm=clamp((base.r-base.b)*4.,0.,1.);
    float gain=.17*pulse+.055*draft+.05*sin(8.*t);
    float pool=exp(-length(wick)*.006);
    float bounce=exp(-length((wick-vec2(0.,56.))*vec2(.031,.07)));
    vec3 col=base*(1.+gain*vec3(1.,.86,.55)*(pool*(.31+warm)+bounce));
    col+=base*flash*vec3(.62,.91,1.31)*exp(-abs(x-580.)*.0012);
    col+=vec3(.085,.036,.009)*(1.+gain)*exp(-length(moved+vec2(0.,6.))*.095);
#else
    float flame=.42*sin(49.*t)+.24*sin(71.*t)+.23*sin(17.*t)+.16*sin(27.*t);
    float power=1.+flame*.21;
    vec2 fire=xy-vec2(517.,543.);
    vec3 col=base*(1.+(power-1.)*exp(-length(fire)*.004)*vec3(1.,.82,.44));
    col+=base*flash*vec3(.62,.91,1.31)*exp(-abs(x-580.)*.0012);
    col+=vec3(.34,.14,.022)*power*exp(-length((fire-vec2(2.*flame,-4.*flame))*vec2(.14,.081)));
#endif
    if(mask>.001){
        bool side=x<410.;
        float u=(x-414.)/630.;
        float v=side?(y-(75.+.14*(x-414.)))/(444.-.43*(x-414.)):(y-129.)/386.;
        vec2 p=vec2((x-812.)/966.,(389.-y)/966.);
        vec2 glass=(p-vec2(-.48,.075))/vec2(2.36,.87)+.5;
        vec2 filmUV=vec2(side?.53+.53*u/(1.-u):.54+.44*u,.958-.91*v);
        float local=t-.115*p.x+.001*back;
        float gust=smoothstep(-.15,1.12,sin(3.*local+.32)+.44*sin(5.*local-.6)+.26*cos(8.*local));
        float f=t/tau;
        float sheets=mix(spray(p,f),spray(p,f-1.),smoothstep(.24,.76,f));
        float storm=clamp(.068+gust*.77+.27*(sheets-.35),0.,1.);
        // A finite difference of the simulated water height gives the local optical normal.
        vec2 ds=1./vec2(textureSize(waterTex,0));
        float droplet=texture(waterTex,filmUV).r;
        vec2 grad=vec2(texture(waterTex,filmUV+vec2(ds.x,0)).r-texture(waterTex,filmUV-vec2(ds.x,0)).r,
                       texture(waterTex,filmUV+vec2(0,ds.y)).r-texture(waterTex,filmUV-vec2(0,ds.y)).r)*.55;
        float wet=smoothstep(.035,.64,droplet);
        vec3 norm=normalize(vec3(-grad,1.));
        vec2 m=glass+norm.xy*vec2(.009,.019);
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
        vec3 garden=ext*vec3(1.32,1.39,1.48)+vec3(.012,.022,.028);
        float edge=clamp(min(1.-v,v)*15.,0.,1.);
        vec3 paneColor=mix(base*(1.+flash*.82),garden,.31+.21*edge);
        paneColor*=1.-wet*(.14+.28*max(norm.y,0.));
        paneColor+=vec3(.20,.245,.27)*wet*(lower+.67*sparkle)*(1.+flash);
        col=mix(col,paneColor,mask);
    }
#ifdef FERN
    // Two thin streams of steam disperse as they rise into the cool window light.
    float z=537.-y;
    if(z>0. && z<129. && abs(x-598.)<76.){
        float vapour=0.;
        for(int i=0;i<3;i++){
            float a=float(i)*2.09;
            float phase=12.*t-z*.072+a;
            float lateral=x-597.+(float(i)-1.)*6.-z*(.11+.14*sin(phase)+.055*sin(phase*2.+a));
            float width=2.6+z*.093;
            vec2 coord=vec2(lateral,z)*vec2(.118,.052)+vec2(3.*sin(8.*t+a),4.*cos(8.*t+a));
            float eddy=n(coord)+.55*n(coord*2.4);
            vapour+=exp(-sq(lateral/width+eddy-.75))*(.6+.4*sin(phase+.8*eddy))*eddy;
        }
        col+=vec3(.073,.076,.078)*vapour*smoothstep(0.,10.,z)*(1.-smoothstep(22.,126.,z))*(1.+flash);
    }
#endif
    frag=vec4(col,weight);
}
