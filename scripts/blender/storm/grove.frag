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
  float fog=1.-exp(-.033*max(0.,dist-5.));
  vec3 tint=mix(vec3(.017,.032,.038),vec3(.12,.191,.149),light*(.48+.6*f));
  frag=vec4(mix(tint,vec3(.39,.51,.594),fog)*vec3(.87,.94,1.)*(1.+flash*(.12+fog*.77)),1.);
}
