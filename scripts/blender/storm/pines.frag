#version 430
in vec2 st;
in float light;
in float dist;
uniform float flash;
uniform sampler2D frond;
out vec4 frag;
void main() {
  float f=1.;
  if(st.x>=0.){
    f=texture(frond,st).r;
    if(f<.225)discard;
  }
  float fog=1.-exp(-.033*max(0.,dist-5.));
  vec3 tint=mix(vec3(.017,.039,.048),vec3(.101,.166,.14),light*(.48+.6*f));
  frag=vec4(mix(tint,vec3(.39,.51,.594),fog)*vec3(.87,.94,1.)*(1.+flash*(.12+fog*.77)),1.);
}
