#version 430
in vec3 albedo;
in vec2 dropUV;
flat in float water;
out vec4 frag;
void main(){
    if(water>0.){
        if(dot(dropUV,dropUV)>1.)discard;
        float spec=exp(-6.*dot(dropUV-vec2(.17,-.38),dropUV-vec2(.17,-.38)));
        frag=vec4(albedo*.6+vec3(.23,.30,.31)*(.38+spec)*water,1.);
    }else frag=vec4(albedo,1.);
}
