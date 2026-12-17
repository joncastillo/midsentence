#version 430
in vec2 delta;
in float volume;
out float water;
void main(){
 vec2 p=delta;
 p.x*=1.+.12*p.y;
 float r=dot(p,p);
 // The meniscus rounds off where caps touch; neighbouring heights add.
 float a=max(0.,1.-r*.84);
 water=volume*a*a*(1.+.52*r);
}
