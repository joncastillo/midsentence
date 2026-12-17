#version 430
out vec2 uv;
void main(){
 vec2 xy=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
 gl_Position=vec4(2.*xy-1.,0.,1.);
 uv=xy;
}
