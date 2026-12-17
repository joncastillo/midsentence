// Bake a repeating 30 Hz particle track in render pixels. No image inputs.
// g++ -std=c++17 -O3 glass.cpp -o glass && ./glass glass.bin
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <random>
#include <vector>
using namespace std;
constexpr int W=1536,H=864,F=480,B=12,N=W/B+6;
struct Drop {
    float x,y,m,vx,vy,r,grip,turn,lean;
    int age,life,next;
    float travel=0,releaseMass=0;
    int waiting=0;
};
struct Lens {float x,y,rx,ry,tilt,height;};
struct Trail {Lens lens;int age;};
vector<Drop> drops;
vector<Trail> trails;
vector<Lens> frame;
int grid[N*(H/B+6)],counts[4],merges,runs;
int stops,restarts,longWait,fromAbove;
float cube(float r){return r*r*r;}
float sat(float x){return clamp(x,0.f,1.f);}
int cell(float x,float y){return (int(y/B)+3)*N+int(x/B)+3;}
void step(int f){
    frame.clear();
    mt19937 rng(91357+f);
    auto u=[&](){return float(rng()>>8)/16777216.f;};
    float phase=f*6.2831853f/F;
    constexpr int impactMultiplier=10;
    int hits=impactMultiplier*(38+int(11*sin(phase*3)+7*sin(phase*5-.87f)+u()*12));
    for(int i=0;i<hits;i++){
        float x=u()*W,y=u()*H;
        // Fine spray mixes with full-sized drops in the same gust.
        float r=(1.32f+1.65f*u()*u())*(i%4 ? .73f : 1.f);
        int n=1+int(u()*3);
        counts[n]++;
        float angle=u()*6.283185f;
        // The primary bead retains most of the impact volume.
        float m=cube(r),left=m;
        for(int j=n-1;j>=0;j--){
            float share=j?m*(.09f+.22f*u()):left;
            left-=share;
            float a=angle+j*2.4f;
            float speed=j?2.1f+u()*4.5f:.45f+u()*1.45f;
            drops.push_back({x,y,share,cosf(a)*speed+.53f,sinf(a)*speed+.42f,
                cbrtf(share),2.59f+u()*.88f,0,0,0,132+int(u()*172),-1});
        }
        frame.push_back({x,y,1.55f*r,r,0.42f,-1.f});
    }
    fill(begin(grid),end(grid),-1);
    for(int i=0;i<int(drops.size());i++){
        auto &d=drops[i];
        int k=cell(d.x,d.y);
        d.next=grid[k];grid[k]=i;
    }
    for(int i=0;i<int(drops.size());i++){
        auto &d=drops[i];
        if(!d.m)continue;
        // A pinned drop must survive the ordinary bead fade until it collects
        // enough water to release, even through a lull.
        if(!d.releaseMass)d.age++;
        float dx=0,dy=0;
        if(d.age<=4){
            dx=d.vx;dy=d.vy;
            d.vx*=.45f;d.vy*=.45f;
        }else{
            bool mobile=!d.releaseMass && (d.r>d.grip || (d.vy>.6f && d.r>2.07f));
            bool incoming=false;
            float pull=0,best=0;
            int k=cell(d.x,d.y);
            // Sweep through nearby resting beads. Conserve volume on contact.
            for(int row=-1;row<=1;row++)for(int col=-1;col<=1;col++)
            for(int j=grid[k+row*N+col];j>=0;j=drops[j].next){
                auto &b=drops[j];
                if(i==j||!b.m||b.age<4)continue;
                float x=b.x-d.x,y=b.y-d.y;
                float rr=d.r+b.r;
                float dist=x*x+y*y;
                // Keep the anchored bead as the owner of a collision, even
                // when the drop arriving from above is larger and faster.
                if(b.releaseMass && (!d.releaseMass || i>j))continue;
                if(dist<rr*rr*1.18f && (d.releaseMass||d.m>=b.m||mobile)){
                    float t=b.m/(d.m+b.m);
                    if(!d.releaseMass){d.x+=x*t;d.y+=y*t;}
                    incoming|=y<0 && b.vy>.6f;
                    d.m+=b.m;b.m=0;
                    d.r=cbrtf(d.m);
                    d.age=min(d.age,35);
                    merges++;
                }else if(mobile&&y>0&&y<13&&abs(x)<8){
                    float weight=b.r/(dist+4);
                    if(weight>best){best=weight;pull=x*.18f;}
                }
            }
            if(d.releaseMass){
                if(d.m>=d.releaseMass){
                    restarts++;
                    if(d.waiting>=30)longWait++;
                    if(incoming)fromAbove++;
                    d.releaseMass=0;
                    d.waiting=0;
                    mobile=true;
                }else d.waiting++;
            }
            // Patches of higher adhesion catch a moving contact line. The
            // added volume required to break free is fixed at first contact.
            if(mobile && d.travel>36 && d.turn<=d.y && d.r<4.95f){
                float patch=sinf(floor(d.x/11)*41.31f+floor(d.y/19)*17.73f)*1351.9f;
                patch-=floor(patch);
                if(patch>.52f+.12f*(d.r-3.f)){
                    d.releaseMass=d.m+2.5f+7.f*patch;
                    d.travel=0;
                    d.age=5;
                    mobile=false;
                    stops++;
                }
            }
            if(mobile){
                d.age=min(d.age,60);
                // Local variations in surface adhesion change the path every
                // few millimetres. Neighbouring drops also attract the head.
                if(d.turn<=d.y){
                    float seed=sinf(floor(d.x/8)*27.7f+floor(d.y/13)*83.21f)*4393.8f;
                    float noise=seed-floor(seed);
                    d.lean=(noise-.49f)*.96f;
                    d.turn=d.y+8+22*noise;
                }
                if(d.vy<.6f)runs++;
                float target=clamp((d.r-1.87f)*3.2f,1.1f,8.f);
                d.vy+=.18f*(target-d.vy);
                d.vx+=.5f*(d.lean*d.vy+pull-d.vx);
                dx=d.vx;dy=d.vy;
                d.travel+=dy;
                float width=min(1.72f,d.r*.42f);
                trails.push_back({{d.x+.5f*dx,d.y+.5f*dy,width,dy*.62f+1.4f,
                                   dx/max(.2f,dy),.36f},0});
                d.m*=expf(-.0046f*dy);
                d.r=cbrtf(d.m);
            }else{
                d.vx=d.vy=0;
            }
        }
        d.x+=dx;d.y+=dy;
        if(d.x<0||d.x>=W||d.y<0||d.y>=H||d.age>=d.life){d.m=0;continue;}
        float r=min(5.f,d.r)*sat((d.life-d.age)/47.f);
        float stretch=1.f+.085f*max(0.f,dy);
        frame.push_back({d.x,d.y,r/sqrtf(stretch),r*stretch,dx*.055f,1.f});
    }
    drops.erase(remove_if(drops.begin(),drops.end(),[](auto &d){return !d.m;}),drops.end());
    for(auto &t:trails){
        Lens l=t.lens;
        l.height*=expf(-.085f*t.age++);
        frame.push_back(l);
    }
    trails.erase(remove_if(trails.begin(),trails.end(),[](auto &t){return t.age>32;}),trails.end());
}
int main(int argc,char** argv){
    if(argc!=2)return 1;
    FILE* file=fopen(argv[1],"wb");if(!file)return 2;
    for(int f=-F;f<F+30;f++){
        if(f==0)stops=restarts=longWait=fromAbove=0;
        step((f+F)%F);
        if(f==F-1)printf("16s track: %d stops, %d merge releases, %d after >=1s, %d triggered by a sliding drop from above.\n",stops,restarts,longWait,fromAbove);
        if(f<0)continue;
        unsigned n=frame.size();
        if(fwrite(&n,sizeof(n),1,file)!=1||fwrite(frame.data(),sizeof(Lens),n,file)!=n)return 3;
    }
    printf("Impacts by fragment count: %d %d %d. Mergers: %d. Slides: %d.\n",counts[1],counts[2],counts[3],merges,runs);
    return fclose(file);
}
