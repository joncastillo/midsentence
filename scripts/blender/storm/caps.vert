#version 430
in vec2 loc;
in vec4 shape;
uniform float fade;
out vec2 delta;
out float volume;
void main(){
 vec2 c=vec2((gl_VertexID%2)*2-1,(gl_VertexID/2)*2-1);
 vec2 p=c*shape.xy*1.18;
 p.x-=p.y*shape.z;
 gl_Position=vec4((loc+p)/vec2(2950.,870.)-1.,0.,1.);
 delta=c*1.18;
 volume=fade*shape.w;
}
