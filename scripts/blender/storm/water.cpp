// Millimetres, seconds. Unfold the side pane to the left of the main window.
#include <cmath>
#include <random>
#include <vector>
#include <algorithm>
#include <cstdio>
using namespace std;
struct Drop { float x,y,r,v,age,life,drift,track; int next; };
struct Cap {float x,y,r,h,slope,volume;};
mt19937 rnd(703);
float U(){return generate_canonical<float,23>(rnd);}
const int NX=500,NY=157;
int heads[NX*NY];
int main(){
 vector<Drop> drops; vector<Cap> frame;
 for(int i=-540;i<1560;i++){
   float time=i/60.f,t=time*6.2831853f/24;
   float g=clamp(float((sin(3*t+.32)+.44*sin(5*t-.6)+.26*cos(8*t)+.15)/1.27),0.f,1.f);
   g=g*g*(3-2*g);
   int hits=int(195+g*338);
   for(int k=0;k<hits;k++){
     float x=U()*5900,y=U()*1740;
     if(x<3160 && U()<.1)continue;
     float r=.47+2.43*pow(U(),3);
     if(U()<.023)r+=1.55;
     float life=1.45+U()*3.6;
     drops.push_back({x,y,r,0,0,life,(U()-.32f)*.15f,0,-1});
     if(r>2.36)for(int j=0;j<5;j++)
       drops.push_back({x+(U()-.29f)*26,y+(U()-.64f)*22,r*(.18f+.21f*U()),0,0,1+U()*1.35f,0,0,-1});
   }
   fill_n(heads,NX*NY,-1);
   int initial=drops.size();
   vector<Drop> tails;
   for(int k=0;k<initial;k++){
     Drop &a=drops[k];a.age+=1.f/60;
     float load=clamp((a.r-2.33f)*.43f,0.f,1.f);
     float target=load*(155+315*load)*(1+.27*sin(a.x*.14+a.y*.053));
     a.v+=(target-a.v)*.146f;
     float dy=a.v/60;
     float slope=.027+.058*g+.086*sin(a.y*.037+a.x*.06)+a.drift;
     a.x+=slope*dy; a.y-=dy;
     a.track+=dy;
     if(a.track>1.65 && a.v>23){
       a.track=0;
       float r=a.r*(.27f+.17f*U());
       tails.push_back({a.x-slope*dy,a.y+a.r+dy,r,0,0,.28f+U()*.69f,0,0,-1});
       a.r-=r*r*r/(5.4f*a.r*a.r);
     }
     if(a.age>a.life||a.y<0||a.x<0||a.x>=5900){a.r=0;continue;}
     int cell=int(a.y/12+1)*NX+int(a.x/12+1);
     if(a.life>1){
       for(int yy=-1;yy<2;yy++)for(int xx=-1;xx<2;xx++)
         for(int j=heads[cell+NX*yy+xx];j>=0;j=drops[j].next){
           Drop &b=drops[j];if(!b.r)continue;
           float dx=b.x-a.x,dz=b.y-a.y,r=a.r+b.r;
           if(dx*dx+dz*dz>r*r)continue;
           float m=a.r*a.r*a.r,n=b.r*b.r*b.r,ratio=n/(m+n);
           a.x+=dx*ratio;a.y+=dz*ratio;
           a.v=max(a.v,b.v);a.age=max(.12f,max(a.age,b.age));
           a.life=max(a.age+1.5f,max(a.life,b.life));
           a.r=min(5.7f,cbrt(m+n));b.r=0;
         }
       a.next=heads[cell];heads[cell]=k;
     }
   }
   drops.erase(remove_if(drops.begin(),drops.end(),[](Drop &a){return !a.r;}),drops.end());
   drops.insert(drops.end(),tails.begin(),tails.end());
   if(i<0)continue;
   frame.clear();
   for(auto a:drops){
      float hit=exp(-a.age*35),f=clamp((a.life-a.age)*2,0.f,1.f);
      float r=a.r*(1+1.08f*hit)*1.13f;
      frame.push_back({a.x,a.y,r,r*(a.life<1?3.24f:.93f+a.v*.0033f),a.v*.00021f,a.r*f*(1-.49f*hit)});
   }
   int size=frame.size();fwrite(&size,4,1,stdout);fwrite(frame.data(),sizeof(Cap),size,stdout);
 }
}
