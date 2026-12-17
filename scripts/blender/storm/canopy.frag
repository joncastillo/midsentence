#version 430
in vec2 st;
in float light;
in float dist;
uniform float flash;
uniform sampler2D frond, broad;
out vec4 frag;
void main() {
  float f=1.;
  if(st.x>=0.){
    f=st.x>1.5?texture(broad,vec2(st.x-2.,st.y)).r:texture(frond,st).r;
    if(f<.225)discard;
  }
  float fog=1.-exp(-.044*max(0.,dist-4.));
  float gloss=0.;
  if(st.x< -1.5){
    gloss=.038*smoothstep(.68,1.,light)*(.6+.4*sin(st.y*73.));
  }
  vec3 tint=mix(vec3(.012,.036,.033),vec3(.121,.232,.152),light*(.48+.59*f));
  tint+=gloss*vec3(.42,.9,1.3)*(1.+flash);
  frag=vec4(mix(tint,vec3(.36,.485,.503),fog)*vec3(.87,.94,1.)*(1.+flash*(.12+fog*.77)),1.);
}
