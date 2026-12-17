#version 430
uniform float t;
in vec3 pos;
in vec4 tree;
in vec2 fork,twig,material,blade;
out vec3 albedo;
out vec2 dropUV;
flat out float water;
const float tau=6.28318530718;
mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
// One damped impulse per impact. The base stays on the stem.
float deflection(float seconds,float key){
    float age=fract(seconds)*(16./(3.+floor(5.*key)))/3.;
    return sin(age*(23.+key*10.))*exp(-age*7.8)*(.32+.31*key);
}
vec2 positionAt(float clock,float load){
    float height=tree.z,seed=tree.w;
    float h=clamp((tree.y-pos.y)/height,0.,1.2);
    // Wind propagates from the right. Height lag and crown inertia differ per tree.
    float a=clock+tree.x*.0025-.062*h+.045*sin(seed);
    float front=sin(3.*a)+.52*sin(5.*a-.87)+.25*sin(8.*a+1.5);
    float gust=smoothstep(-.69,1.12,front);
    float flex=.16+.72*gust+.105*sin(6.*a+seed)+.048*sin(11.*a+seed);
    vec2 p=pos.xy;
    p.y+=load*abs(blade.x)*blade.y*blade.y;
    if(material.x>0.){
        float branch=seed+fork.y*.55;
        float twist=-.19*flex+.072*sin(16.*a+branch);
        if(distance(twig,fork)>.001)
            p=twig+turn(-.12*flex+.065*sin(23.*a+twig.x*.36))*(p-twig);
        p=fork+turn(twist)*(p-fork);
        float r=length(p-fork);
        p.x-=r*(.13*gust+.055*sin(17.*a+branch));
        p.y+=r*(.07*gust+.036*sin(21.*a+branch));
    }
    // A loaded beam tapers from a fixed root, with vertical shortening under load.
    float bend=height*(.142+.037*sin(seed))*h*h*(1.5-.5*h)*flex;
    p+=vec2(-bend,.60*bend*bend/height);
    float d=pos.z-10.;
    p+=vec2(-.04*d*h,.03*d*h);
    return p;
}
void main(){
    float key=fract(material.y*213.73+tree.w*3.81);
    float cycles=3.+floor(5.*key);
    float cycle=fract(t/tau*cycles+fract(material.y*71.41));
    float age=cycle*16./cycles;
    float pulse=blade.x==0.?0.:deflection(cycle*3.,key);
    float weight=.105*(smoothstep(.68,1.,cycle)+1.-smoothstep(0.,.053,age));
    float load=pulse+weight;
    float d=pos.z-10.;
    vec2 p=positionAt(t,load);
    dropUV=vec2(0.);
    water=0.;
    if(blade.x<0.){
        // Grow a suspended bead, then detach at the downward stroke.
        // Use the tip position and velocity at release, not its later sway.
        float flight=age-.068;
        if(flight>.43 && cycle<.76){gl_Position=vec4(2.,2.,2.,1.);return;}
        if(cycle>=.76)flight=-1.;
        float radius=clamp(-blade.x*.14,.34,.66);
        if(flight>0.){
            float release=t-flight*tau/16.;
            float rate=cycles*3./16.;
            p=positionAt(release,deflection(.068*rate,key));
            vec2 v=(p-positionAt(release-.015*tau/16.,deflection(.053*rate,key)))/.015;
            p+=v*flight+vec2(-52.-key*48.,535.)*flight*flight;
            water=1.-smoothstep(.24,.43,flight);
            radius*=water;
        }else{
            water=flight<-.07?smoothstep(.76,.99,cycle):1.;
            radius*=water;
        }
        const vec2 corners[6]=vec2[6](vec2(-1,-1),vec2(1,-1),vec2(1,1),vec2(1,1),vec2(-1,1),vec2(-1,-1));
        dropUV=corners[gl_VertexID%6];
        p.y+=radius;
        p+=radius*vec2(dropUV.x-.38*max(flight,0.)*dropUV.y,dropUV.y*(1.18+3.*max(flight,0.)));
        d-=.15;
    }
    gl_Position=vec4(p/vec2(240.,135.)-1.,d/180.,1.);
    float a=t+tree.x*.0025+.045*sin(tree.w);
    float flutter=.87+.13*sin(37.*a+pos.x*.68+pos.z);
    vec3 shade=material.y>0.?vec3(.070,.132,.089)*material.x*flutter:vec3(.043,.059,.045)*(.6+abs(material.x));
    albedo=shade+vec3(.019,.029,.033)*smoothstep(-50.,50.,d);
    albedo+=vec3(.08,.105,.092)*max(pulse,0.)*blade.y;
}
