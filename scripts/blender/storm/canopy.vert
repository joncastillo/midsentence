// Project the plate onto a depth lattice. Flex along the height of each stand.
out vec2 source;
float leafImpact(vec2 tile){
    vec2 id=floor(tile);
    float key=hash(id);
    vec2 centre=.36+.28*vec2(key,hash(id+11.));
    float influence=1.-smoothstep(.04,.36,length(fract(tile)-centre));
    float strikes=10.+floor(10.*key);
    float age=fract(phase/tau*strikes+hash(id+27.))*16./strikes;
    return influence*sin(age*(24.+6.*key))*exp(-8.*age);
}
void main(){
    vec2 p=vec2(gl_VertexID%481,gl_VertexID/481);
    source=p/vec2(480.,270.);
    float x=p.x,y=p.y;
    float root=scene==4?145.+40.*smoothstep(60.,200.,abs(x-230.)):scene==5?184.:scene==0?(x<160.?183.:159.):scene==3?163.:205.;
    float h=clamp((root-y)/root,0.,1.);
    float mask=outside(p);
    for(int j=1;j<=6;j++){
        float d=float(j);
        if(min(outside(p-vec2(d,0)),outside(p+vec2(d,0)))<.9)mask=min(mask,(d-1.)/6.);
    }
    mask*=outside(p-vec2(0,min(y,1.)))*outside(p+vec2(0,1));
    if(scene==1 && x<178. && x>130.)mask*=1.-smoothstep(137.,146.,y);
    if(scene==3 && x<257. && x>210.)mask*=1.-smoothstep(166.,180.,y);
    if(scene==4)mask*=1.-smoothstep(91.,98.,y)*(1.-smoothstep(30.,40.,abs(x-265.)));
    if(scene==5)mask*=1.-smoothstep(112.,120.,y)*(1.-smoothstep(70.,80.,abs(x-171.)));
    float stand=noise(vec2(x*.039,float(scene)));
    float z=1.+.8*stand;
    vec3 world=vec3((p-vec2(240,135))*z,z);
    float a=phase+x*.0025;
    float wind=2.7*sin(3.*a-.38*h)+1.35*sin(5.*a-.87-.55*h)+.6*sin(8.*a+1.5);
    float load=mask*h*h*(1.6-.6*h);
    float crown=noise(p*.074+vec2(sin(phase*9.),cos(phase*7.)))-.5;
    float bend=load*(wind+1.35*sin(6.*phase+stand*5.)+crown*1.4);
    world.x+=bend;
    // Green canopy patches flex collectively at this distance. Exclude
    // neutral bark, lit interiors, and the edges of the original plate.
    vec3 rgb=textureLod(plate,source,0.).rgb;
    float foliage=smoothstep(.012,.063,rgb.g-.55*rgb.r-.45*rgb.b);
    float rainLoad=leafImpact(p/9.)+.57*leafImpact(p/5.6+13.);
    world.y+=z*mask*foliage*smoothstep(0.,5.,min(y,270.-y))*rainLoad*.91;
    world.y+=smoothstep(0.,5.,y)*(bend*bend/(2.*root*z)+load*crown*.65);
    world.z+=.0018*smoothstep(0.,5.,y)*load*sin(5.*phase+stand*3.);
    gl_Position=vec4(world.xy/vec2(240.,135.),0.,world.z);
}
