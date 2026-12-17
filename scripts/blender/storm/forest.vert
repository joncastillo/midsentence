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
  float wave=phase*.54+pos.y*.32-pos.x*.88;
  float wind=.52*sin(4.*t+wave*.35)+.24*sin(7.*t+wave*.61)+.14*sin(12.*t+wave)+.10*sin(19.*t+phase);
  float gust=smoothstep(.16,.9,sin(3.*t+pos.y*.105)+sin(5.*t-.5)*.27);
  float flex=(.26+wind*.69+gust*.66)*h*h;
  float lash=sin(23.*t+phase+pos.x*2.5+pos.z*2.)*.046+sin(13.*t+phase+pos.y)*.086;
  vec3 xyz=pos;
  xyz.x+=flex*min(pos.y*.124,1.76)+reach*(.085*gust+lash*.45);
  xyz.y+=flex*.34+reach*.05*sin(10.*t+phase);
  xyz.z+=(-flex*flex*.095+reach*(lash+wind*.12))*h;
  vec2 p=xyz.xz/xyz.y;
  gl_Position=vec4((p-vec2(-.075,.075))/vec2(.575,.325),1.-6./xyz.y,1.);
  st=leaf;dist=xyz.y;
  light=meta.w*(.91+.09*sin(12.*t+phase*2.+pos.z));
}
