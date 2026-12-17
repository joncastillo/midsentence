#version 430
uniform float t;
in vec3 pos;
in vec4 meta;
in vec2 leaf;
out vec2 st;
out float light;
out float dist;
void main() {
  float h=meta.x, phase=meta.y, reach=meta.z;
  float local=t-pos.x*.012+pos.y*.003-.066;
  float gust=smoothstep(-.15,1.12,sin(3.*local+.32)+.44*sin(5.*local-.6)+.26*cos(8.*local));
  float wave=phase+.36*pos.y-.71*pos.x;
  float wind=.44*sin(11.*t+wave)+.27*sin(7.*t+wave*.57)+.19*sin(18.*t+phase)+.1*sin(27.*t+phase);
  float bend=(.35+.38*gust+.235*wind)*h*h;
  float flutter=.062*sin(32.*t+phase+pos.x*3.5+pos.z*2.)+.036*sin(55.*t+pos.y*2.+pos.z*3.);
  vec3 xyz=pos;
  float scale=1.45+.45*sin(phase*9.);
  xyz.x+=bend*scale+reach*(.16*gust+.11+flutter);
  xyz.y+=bend*.35+reach*.093*sin(15.*t+phase);
  xyz.z+=-bend*bend*scale*.21+reach*(flutter+wind*.19-.14*gust);
  vec2 p=xyz.xz/xyz.y;
  gl_Position=vec4((p-vec2(-.075,.075))/vec2(.575,.325),1.-6./xyz.y,1.);
  st=leaf;dist=xyz.y;
  light=meta.w*(.91+.09*sin(12.*t+phase*2.+pos.z));
}
