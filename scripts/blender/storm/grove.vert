#version 430
uniform float t;
in vec3 pos;
in vec4 meta;
in vec2 leaf;
in vec3 base;
out vec2 st;
out float light;
out float dist;
void main(){
  // A coherent, loaded cantilever. The same bend is applied to an entire whorl.
  float h=meta.x, phase=meta.y, reach=meta.z;
  float a=t-.012*base.x+.003*base.y-.063*h;
  float g=smoothstep(-.17,1.06,sin(3.*a+.32)+.44*sin(5.*a-.6)+.26*cos(8.*a));
  float wind=.48+.46*g+.056*sin(6.*a+phase)+.031*sin(9.*a+phase);
  float bend=wind*h*h*(1.5-.5*h)*base.z;
  vec3 xyz=pos+vec3(bend,bend*.14,-.072*bend*bend);
  float follow=a-.039*reach;
  float twitch=sin(25.*follow+phase+pos.z*1.5)+.46*sin(46.*follow+phase+pos.x);
  xyz.x+=reach*(.14+.25*g+.026*twitch);
  xyz.z+=reach*(-.13*g+.03*twitch+.035*sin(12.*follow+phase));
  vec2 p=xyz.xz/xyz.y;
  gl_Position=vec4((p-vec2(-.48,.075))/vec2(1.18,.435),1.-6./xyz.y,1.);
  st=leaf; dist=xyz.y;
  light=meta.w*(.97+.03*sin(14.*a+phase*2.+pos.z));
}
