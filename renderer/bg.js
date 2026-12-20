/* FLEAM — живые фоны (WebGL2). Рисуются видеокартой в разрешении экрана (хоть 4K), поэтому не «мылятся».
   Экономия: ограничение кадров, пониженное внутреннее разрешение по настройке, пауза когда окно свёрнуто/не в фокусе. */
'use strict';
const BG = (() => {
  const FRAG = `#version 300 es
precision highp float;
uniform vec2 R; uniform float T; uniform int S; uniform float E; uniform vec2 M; uniform vec3 A;
uniform sampler2D I; uniform vec2 IR; uniform int FX;
out vec4 o;
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
vec2 h22(vec2 p){ float n=h21(p); return vec2(n,h21(p+n+.71)); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return s; }
mat2 rot(float a){ float c=cos(a),s=sin(a); return mat2(c,-s,s,c); }
// студийное окружение для хрома: светлое небо, тёмный пол, яркий горизонт и софтбоксы
vec3 env(vec3 r){
  float y=r.y;
  vec3 c = y>0. ? mix(vec3(.42),vec3(1.),smoothstep(0.,.7,y)) : mix(vec3(.015),vec3(.16),smoothstep(-1.,-.04,y));
  c += smoothstep(.07,0.,abs(y-.02))*.85;
  c += pow(max(dot(r,normalize(vec3(-.55,.62,.55))),0.),70.)*1.6;
  c += pow(max(dot(r,normalize(vec3(.75,.15,.6))),0.),22.)*.55;
  c += pow(max(dot(r,normalize(vec3(.1,-.8,.6))),0.),12.)*.18;
  return c;
}
vec3 chrome(vec3 n, float iri){
  vec3 r=reflect(vec3(0,0,-1),n); vec3 c=env(r);
  float f=pow(1.-clamp(n.z,0.,1.),2.2);
  vec3 rb=.5+.5*cos(6.2831*(f*1.4+T*.02+vec3(0.,.33,.67)));
  return c*(.72+.28*n.z) + rb*f*iri;
}
// светлая студия для белой темы
vec3 chromeLight(vec3 n){
  vec3 r=reflect(vec3(0,0,-1),n); float y=r.y;
  vec3 c = y>0. ? mix(vec3(.80),vec3(1.),smoothstep(0.,.6,y)) : mix(vec3(.30),vec3(.62),smoothstep(-1.,-.05,y));
  c -= smoothstep(.10,0.,abs(y+.06))*.35;                 // тёмная линия горизонта
  c += pow(max(dot(r,normalize(vec3(-.5,.6,.6))),0.),60.)*1.2;
  c -= pow(max(dot(r,normalize(vec3(.8,-.1,.5))),0.),8.)*.25;
  float f=pow(1.-clamp(n.z,0.,1.),2.2); vec3 rb=.5+.5*cos(6.2831*(f*1.3+vec3(0.,.33,.67)));
  return c*(.8+.2*n.z)+rb*f*.08;
}
vec3 nrm(float hx, float hy, float k){ return normalize(vec3(-hx*k,-hy*k,1.)); }
// ---------- сцены ----------
float vor(vec2 p){ vec2 i=floor(p),f=fract(p); float d1=8.,d2=8.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 q=h22(i+g); q=.5+.42*sin(T*.12+6.2831*q); vec2 r=g+q-f; float d=dot(r,r);
    if(d<d1){ d2=d1; d1=d; } else if(d<d2) d2=d; }
  return sqrt(d2)-sqrt(d1); }
float webH(vec2 p){ float e=vor(p); float w=.11+.05*noise(p*1.3+T*.05); float t=clamp(1.-e*e/(w*w),0.,1.); return sqrt(t); }
vec3 sceneWeb(vec2 uv){
  vec2 p=uv*2.3; p.y/=(1.+uv.y*.25); p+=vec2(T*.01,0.);
  float h=webH(p); float ex=.004*2.3; float hx=webH(p+vec2(ex,0))-h, hy=webH(p+vec2(0,ex))-h;
  vec3 n=nrm(hx/ex,hy/ex,.09);
  vec3 c=chrome(n,.28)*smoothstep(0.,.18,h);
  return c + vec3(.02)*fbm(uv*3.);
}
// жидкий металл (метаболы) на светлом
vec3 sceneLiquid(vec2 uv){
  float f=0.; vec2 g=vec2(0.);
  for(int i=0;i<11;i++){ float fi=float(i);
    vec2 c=vec2(sin(T*.05*(1.+fi*.13)+fi*2.1)*.82, cos(T*.045*(1.+fi*.11)+fi*1.3)*.4);
    float r=.11+.06*sin(fi*3.7)*sin(fi*1.3); vec2 d=uv-c; float q=dot(d,d)+.0004; f+=r*r/q; g+=-2.*r*r*d/(q*q); }
  float inside=smoothstep(.97,1.03,f);
  float h=clamp((f-1.)*.6,0.,1.);
  vec3 n=normalize(vec3(-g*.045/(1.+f*.6),1.));
  vec3 bg=mix(vec3(.96),vec3(.84),length(uv)*.45); bg-=.10*smoothstep(.55,1.,f)*(1.-inside);
  vec3 c=chromeLight(n);
  c=mix(c,vec3(.18),.45*pow(1.-n.z,3.));
  return mix(bg,c,inside);
}
float sdStar5(vec2 p, float r, float rf){ const vec2 k1=vec2(.809016994375,-.587785252292); const vec2 k2=vec2(-k1.x,k1.y);
  p.x=abs(p.x); p-=2.*max(dot(k1,p),0.)*k1; p-=2.*max(dot(k2,p),0.)*k2; p.x=abs(p.x); p.y-=r;
  vec2 ba=rf*vec2(-k1.y,k1.x)-vec2(0,1); float h=clamp(dot(p,ba)/dot(ba,ba),0.,r); return length(p-ba*h)*sign(p.y*ba.x-p.x*ba.y); }
float star4(vec2 p, float r){ p=abs(p); return (pow(p.x,.5)+pow(p.y,.5)-pow(r,.5)); }
// звездопад: хромовые звёзды-контуры
vec3 starLayer(vec2 uv, float cell, float dens, float th, float spd){
  vec2 p=uv/cell; p.y+=T*spd; vec2 id0=floor(p); vec3 col=vec3(0.); float best=1e3; vec2 bq=vec2(0.); float bs=0., ba=0., bid=0.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 id=id0+vec2(x,y); float rnd=h21(id*1.37);
    if(rnd>dens) continue;
    vec2 c=id+.5+(h22(id)-.5)*.5; float s=.18+.2*h21(id+3.1); float a=T*.05*(h21(id+7.)-.5)+h21(id)*6.28;
    vec2 q=rot(a)*(p-c); float d=abs(sdStar5(q,s,.45))-s*th;
    if(d<best){ best=d; bq=q; bs=s; ba=a; bid=rnd; } }
  if(best>.05) return vec3(0.);
  float w=bs*th; float t=clamp(-best/w,0.,1.); float h=sqrt(1.-(1.-t)*(1.-t));
  float e=.003/cell*2.;
  float dx=abs(sdStar5(bq+vec2(e,0),bs,.45))-w, dy=abs(sdStar5(bq+vec2(0,e),bs,.45))-w;
  vec2 gr=vec2(dx-best,dy-best)/e; gr=rot(-ba)*gr;
  vec3 n=normalize(vec3(gr*(1.-t)*1.4,.55+t));
  float aa=fwidth(best);
  return chrome(n,.18)*smoothstep(aa,-aa,best);
}
vec3 sceneNight(vec2 uv){
  vec3 c=vec3(.0);
  c+=starLayer(uv,.95,.42,.11,.018);
  vec3 s2=starLayer(uv+vec2(3.1,1.7),.38,.33,.13,.03); c=max(c,s2*.85);
  return c+vec3(.015)*fbm(uv*2.);
}
// орбита: большие хромовые кольца с перемычками
float smin(float a,float b,float k){ float h=clamp(.5+.5*(b-a)/k,0.,1.); return mix(b,a,h)-k*h*(1.-h); }
float arcF(vec2 p){ float d=1e3;
  for(int i=0;i<5;i++){ float fi=float(i); vec2 c=vec2(sin(fi*2.3+T*.03)*1.1, cos(fi*1.7+T*.025)*.7-.2); float R=.55+.35*h21(vec2(fi,2.));
    d=smin(d,abs(length(p-c)-R)-.022-.01*sin(fi+T*.1),.12); }
  return d; }
vec3 sceneArc(vec2 uv){
  vec2 p=uv*1.15; float d=arcF(p); float e=.003;
  float dx=arcF(p+vec2(e,0))-d, dy=arcF(p+vec2(0,e))-d; float w=.05;
  float t=clamp(-d/w,0.,1.); vec3 n=normalize(vec3(vec2(dx,dy)/e*(1.-t)*1.3,.5+t));
  float aa=fwidth(d); vec3 c=chrome(n,.45)*smoothstep(aa,-aa,d);
  return c+vec3(.015)*fbm(uv*2.5);
}
// хром-туман: серый туман и пара объёмных звёзд
vec3 sceneFog(vec2 uv){
  float f=fbm(uv*1.4+vec2(T*.02,-T*.015)); float g=fbm(uv*2.6-vec2(T*.03,0.)+f);
  vec3 c=vec3(.18+.55*smoothstep(.25,.85,g*.6+f*.6-length(uv-vec2(.6,.3))*.35));
  c=mix(c,vec3(.95),smoothstep(.75,1.,f+.3-length(uv+vec2(.9,-.5))*.6)*.6);
  for(int i=0;i<2;i++){ float fi=float(i);
    vec2 cc=vec2(-.12+fi*.26,.02-fi*.16)+vec2(sin(T*.2+fi),cos(T*.17+fi))*.02; float s=.085+fi*.01;
    vec2 q=rot(.2-fi*.35+sin(T*.1+fi)*.05)*(uv-cc); float d=sdStar5(q,s,.5);
    float e=.002; float dx=sdStar5(q+vec2(e,0),s,.5)-d, dy=sdStar5(q+vec2(0,e),s,.5)-d;
    float t=clamp(-d/(s*.55),0.,1.); vec3 n=normalize(vec3(vec2(dx,dy)/e*(1.-t)*1.5,.35+t*.9));
    float aa=fwidth(d); vec3 sc=chrome(n,.15);
    c=mix(c*(1.-.45*smoothstep(.04,0.,d-.012)),sc,smoothstep(aa,-aa,d)); }
  return c;
}
// Y2K: чёрный и острые хромовые звёзды в углу + мерцание
vec3 sceneY2k(vec2 uv, float asp){
  vec3 c=vec3(0.);
  for(int i=0;i<3;i++){ float fi=float(i);
    vec2 cc=vec2(asp*.5-.34+fi*.15,-.26-fi*.09+sin(T*.3+fi)*.006); float s=.15-fi*.035;
    vec2 q=rot(-.25+fi*.2)*(uv-cc); float d=abs(sdStar5(q,s,.32))-s*.07;
    float e=.0015; float dx=abs(sdStar5(q+vec2(e,0),s,.32))-s*.07-d, dy=abs(sdStar5(q+vec2(0,e),s,.32))-s*.07-d;
    float t=clamp(-d/(s*.07),0.,1.); vec3 n=normalize(vec3(vec2(dx,dy)/e*(1.-t),.4+t));
    float aa=fwidth(d); c=max(c,chrome(n,.12)*smoothstep(aa,-aa,d)); }
  for(int i=0;i<14;i++){ float fi=float(i); vec2 pp=(h22(vec2(fi,4.))-.5)*vec2(asp*2.,2.); float tw=pow(.5+.5*sin(T*1.3+fi*2.7),6.);
    float d=star4((uv-pp)*rot(.0),.012+.01*h21(vec2(fi))); c+=vec3(.9)*smoothstep(.02,-.01,d)*tw; }
  return c;
}
// топо-линии (чёткие на любом разрешении)
vec3 sceneTopo(vec2 uv){
  float h=fbm(uv*1.1+vec2(T*.008,T*.004))*1.4+fbm(uv*3.+3.)*.15; float N=16.;
  float v=h*N; float l=abs(fract(v-.5)-.5)/max(fwidth(v),1e-4);
  float line=1.-min(l*.6,1.); float major=step(.5,fract(floor(v)/5.+.1))*0.;
  return vec3(.015)+vec3(.42+major)*line*(.55+.45*fbm(uv*.7));
}
// хром-шёлк: мягкие складки ткани
float silkH(vec2 p){ float w=sin(p.y*1.3+T*.09)*.9+sin(p.x*.8-T*.07+p.y*.4)*.7+sin((p.x+p.y)*.5+T*.05)*.8; return .5+.5*sin(p.x*1.5+p.y*.8+w*1.9); }
vec3 sceneSilk(vec2 uv){
  vec2 p=uv*3.4; float h=silkH(p), e=.004;
  vec3 n=nrm((silkH(p+vec2(e,0))-h)/e,(silkH(p+vec2(0,e))-h)/e,.35);
  vec3 c=mix(chromeLight(n)*.75,chrome(n,.2),.55); return c*(.22+.78*smoothstep(.0,1.,h))+vec3(.012)*fbm(uv*3.);
}
// волны FLEAM: светящиеся линии-волноформы (качают под твои mp3)
vec3 sceneWaves(vec2 uv){
  vec3 c=vec3(.006); float fade=smoothstep(1.5,.1,abs(uv.x));
  for(int i=0;i<16;i++){ float fi=float(i); float y=-.52+fi*.068;
    float amp=(.03+.05*sin(fi*1.7+T*.23))*(1.+E*2.5);
    float wv=sin(uv.x*5.5+fi*.8+T*.55)*amp+sin(uv.x*12.7-T*.8+fi*1.9)*amp*.35;
    float d=abs(uv.y-y-wv*fade);
    c+=vec3(.9)*(.0016/(d+.0019))*(.25+.75*fade)*(.55+.45*sin(fi*2.3+T*.4)); }
  return c*.42;
}
// тёмная ртуть: жидкий металл на чёрном
vec3 sceneMercury(vec2 uv){
  float f=0.; vec2 g=vec2(0.);
  for(int i=0;i<10;i++){ float fi=float(i);
    vec2 c=vec2(sin(T*.05*(1.+fi*.17)+fi*2.3)*.9, cos(T*.04*(1.+fi*.13)+fi*1.1)*.42);
    float r=.10+.06*sin(fi*2.9)*sin(fi*1.7); vec2 d=uv-c; float q=dot(d,d)+.0004; f+=r*r/q; g+=-2.*r*r*d/(q*q); }
  float inside=smoothstep(.97,1.03,f);
  vec3 n=normalize(vec3(-g*.045/(1.+f*.6),1.));
  vec3 bg=vec3(.012)+vec3(.05)*smoothstep(.35,.95,f)*(1.-inside);
  vec3 m=mix(chromeLight(n)*.78,chrome(n,.12),.4); m=mix(m,vec3(.02),.55*pow(1.-n.z,3.));
  return mix(bg,m,inside);
}
// галактика: хромовая пыль, туманность и мерцающие звёзды
vec3 sceneGalaxy(vec2 uv){
  vec2 q=uv*rot(T*.004);
  float n=fbm(q*1.3+vec2(T*.01,0.)); float m=fbm(q*2.7-n*1.5);
  vec3 c=vec3(.03)+vec3(.32)*pow(clamp(n*m*1.9,0.,1.),2.2);
  for(int L=0;L<3;L++){ float fl=float(L); vec2 p=q*(9.+fl*7.)+vec2(T*.015*(fl+1.),fl*3.1); vec2 id=floor(p); vec2 f=fract(p)-.5;
    float rnd=h21(id+fl*7.3); if(rnd>.9){ vec2 o=(h22(id)-.5)*.6; float d=length(f-o); float tw=.55+.45*sin(T*(1.+rnd*2.)+rnd*40.);
      c+=vec3(1.)*(.004/(d*d+.004))*.05*tw*(1.+fl*.6); float cr=max(0.,1.-abs((f-o).x)*40.)*max(0.,1.-abs((f-o).y)*4.)+max(0.,1.-abs((f-o).y)*40.)*max(0.,1.-abs((f-o).x)*4.); c+=vec3(.6)*cr*tw*step(.975,rnd); } }
  return c;
}
// северное сияние: занавеси света свисают с плавной линии, мягко колышутся и качают под музыку
vec3 sceneAurora(vec2 uv){
  vec3 c=vec3(.01)+vec3(.025)*smoothstep(-.5,.6,uv.y);
  for(int L=0;L<3;L++){ float fl=float(L);
    float x=uv.x*(.9+fl*.3)+T*.015*(1.+fl*.4)+fl*2.1;
    float y0=-.12+fl*.12+.12*sin(x*1.3+fl)+.08*(fbm(vec2(x*1.2,fl*3.+T*.02))-.5);
    float d=uv.y-y0;
    float cur=d>0.?exp(-d*(5.+fl*2.)):exp(d*55.);
    float rays=.78+.22*sin(uv.x*55.+fbm(vec2(uv.x*4.,T*.04+fl))*9.);
    float flick=.65+.35*fbm(vec2(x*3.,T*.05+fl*5.));
    vec3 tint=mix(vec3(.75,.8,.85),vec3(.9,.85,.95),fl*.5);
    c+=tint*cur*rays*flick*(.32-fl*.07)*(1.+E*.5); }
  for(int k=0;k<2;k++){ vec2 p=uv*(26.+float(k)*18.); vec2 id=floor(p); float r=h21(id+float(k)*9.); if(r>.965){ float d=length(fract(p)-.5-(h22(id)-.5)*.5); c+=vec3(.8)*(.0015/(d*d+.0015))*.1*(.6+.4*sin(T*2.+r*50.))*smoothstep(.05,.35,uv.y); } }
  c*=.25+.75*smoothstep(-.6,-.15,uv.y);
  return c;
}
// хром-туннель: металлические кольца уходят в глубину и медленно вращаются
vec3 scenePrism(vec2 uv){
  float r=length(uv), a=atan(uv.y,uv.x);
  float z=.22/max(r,.015)+T*.1; float f=fract(z), fac=floor(z);
  float ring=smoothstep(.16,.04,abs(f-.5)-.22);
  float seg=.6+.4*cos(a*6.+fac*.9+T*.15);
  vec2 dir=uv/max(r,1e-3)*rot(fac*.9);
  vec3 n=normalize(vec3(dir*.8,cos(f*3.1416)+.5));
  vec3 c=chrome(n,.15)*ring*seg*.55;
  c*=smoothstep(.02,.12,r)*smoothstep(.75,.25,r)*(1.+E*.4);
  c+=vec3(.6)*exp(-r*9.)*.12;
  return c+vec3(.01)*fbm(uv*3.);
}
// ---------- «живая картинка»: фото/арт + движение (течёт металл, плывут облака, мерцают звёзды) ----------
vec3 sceneImg(){
  vec2 s=gl_FragCoord.xy/R; float sa=R.x/R.y, ia=IR.x/IR.y;
  vec2 k=(sa>ia ? vec2(1., ia/sa) : vec2(sa/ia, 1.))/1.09;
  vec2 p=(s-.5)*k;
  p+=(M*.010+vec2(sin(T*.021),cos(T*.017))*.011)*k;
  vec2 q=p; float lumW=0.;
  if(FX==1){ vec2 w=vec2(fbm(p*3.2+vec2(T*.045,0.)),fbm(p*3.2+vec2(0.,T*.045)+5.2))-.5; q+=w*.016; }
  else if(FX==2){ vec2 w=vec2(fbm(p*1.8+vec2(T*.028,0.)),fbm(p*1.8-vec2(0.,T*.022)+3.1))-.5; q+=w*.032; }
  else if(FX==3){ vec2 w=vec2(fbm(p*1.6+T*.02),fbm(p*1.6-T*.018+3.1))-.5; q+=w*.012*(1.-smoothstep(-.25,.1,p.y)); }
  else if(FX==4){ q+=vec2(sin(p.y*16.+T*.5),cos(p.x*13.+T*.42))*.0022; }
  else { vec2 w=vec2(fbm(p*2.4+T*.035),fbm(p*2.4+T*.035+4.))-.5; q+=w*.006; }
  vec2 tc=clamp(.5+q,0.,1.);
  vec3 c=texture(I,tc).rgb; float l=dot(c,vec3(.2126,.7152,.0722));
  if(FX==1||FX==5){
    float d=dot(p,normalize(vec2(1.,.55)))*2.2; float ph=mod(T*.07,3.2)-1.6;
    float band=exp(-pow((d-ph)*3.2,2.));
    c+=c*smoothstep(.25,.9,l)*band*(FX==1?.55:.3);
    c+=vec3(pow(l,7.)*max(0.,noise(tc*IR*.12+T*1.3)-.55)*(FX==1?2.2:1.));
  } else if(FX==3){
    vec2 px=1./IR; float a=0.;
    a+=dot(texture(I,tc+vec2(3.,0)*px).rgb,vec3(.333)); a+=dot(texture(I,tc-vec2(3.,0)*px).rgb,vec3(.333));
    a+=dot(texture(I,tc+vec2(0,3.)*px).rgb,vec3(.333)); a+=dot(texture(I,tc-vec2(0,3.)*px).rgb,vec3(.333));
    float st=clamp((l-a*.25)*5.,0.,1.);
    float tw=sin(T*(1.2+2.*h21(floor(tc*IR/4.)))+h21(floor(tc*IR/4.)+.3)*6.28);
    c+=c*st*tw*.9;
  } else if(FX==4){
    float wv=sin(length(p*vec2(1.,1.3))*20.-T*.9);
    c*=1.+.35*smoothstep(.6,1.,wv)*smoothstep(.15,.6,l);
  }
  return c;
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*R)/R.y; float asp=R.x/R.y;
  uv+=M*.015;
  vec3 c;
  if(S==20){ c=sceneImg(); c*=1.+E*.12; c+=(h21(gl_FragCoord.xy+fract(T)*100.)-.5)/255.*2.; float vg=1.-.14*dot(uv/vec2(asp,1.),uv/vec2(asp,1.)); o=vec4(clamp(c*vg,0.,1.),1.); return; }
  if(S==1) c=sceneWeb(uv); else if(S==2) c=sceneLiquid(uv); else if(S==3) c=sceneNight(uv);
  else if(S==4) c=sceneArc(uv); else if(S==5) c=sceneFog(uv); else if(S==6) c=sceneY2k(uv,asp);
  else if(S==8) c=sceneSilk(uv); else if(S==9) c=sceneWaves(uv); else if(S==10) c=sceneMercury(uv); else if(S==11) c=sceneGalaxy(uv); else if(S==12) c=sceneAurora(uv); else if(S==13) c=scenePrism(uv); else c=sceneTopo(uv);
  c=mix(c,c*A*1.15,S==2?.15:.4);   // цвет акцента
  c*=1.+E*.18;
  c+=(h21(gl_FragCoord.xy+fract(T)*100.)-.5)/255.*2.;  // убираем полосы-«ступеньки» в градиентах
  float vig=1.-.22*dot(uv/vec2(asp,1.),uv/vec2(asp,1.)); if(S!=2) c*=vig;
  o=vec4(clamp(c,0.,1.),1.);
}`;
  const VERT = `#version 300 es
in vec2 a; void main(){ gl_Position=vec4(a,0.,1.); }`;
  const SCENES = { web: 1, liquid: 2, night: 3, arc: 4, stars: 5, y2k: 6, topo: 7, silk: 8, waves: 9, mercury: 10, galaxy: 11, aurora: 12, prism: 13, img: 20 };
  let cv, gl, prog, U = {}, scene = 0, raf = 0, last = 0, t0 = performance.now(), tAcc = 0, running = false, energy = 0, eTgt = 0, eAt = 0;
  let tex = null, texUrl = '', texOk = false, texSize = [1, 1], fx = 5;
  function loadTex(url) {
    if (url === texUrl) return; texUrl = url; texOk = false;
    const im = new Image();
    im.onload = () => {
      if (texUrl !== url || !gl) return;
      if (!tex) tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      texSize = [im.naturalWidth || 1, im.naturalHeight || 1]; texOk = true;
      if (scene === 20 && cv) { cv.style.display = 'block'; resize(); last = 0; draw(true); kick(); }
    };
    im.onerror = () => { if (texUrl === url) texUrl = ''; };
    im.src = url;
  }
  let opts = { quality: 1, fps: 30, motion: true, accent: [1, 1, 1] };
  let covered = false;   // фон полностью закрыт (экран трека) — не рисуем зря
  let soft = false, slow = 0, qMul = 1, frames = 0, prevDraw = 0;
  const mouse = [0, 0], mouseT = [0, 0];
  function init() {
    if (gl) return true;
    cv = document.createElement('canvas'); cv.id = 'bgc'; cv.setAttribute('aria-hidden', 'true');
    document.body.prepend(cv);
    gl = cv.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    if (!gl) { cv.remove(); cv = null; return false; }
    // видеокарты нет (рисует процессор) — живой фон выключаем, будет обычная картинка
    try { const ext = gl.getExtension('WEBGL_debug_renderer_info'); const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(name))) soft = true; } catch {}
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(s)); return null; } return s; };
    const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) { cv.remove(); gl = null; return false; }
    prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog); gl.useProgram(prog);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['R', 'T', 'S', 'E', 'M', 'A', 'I', 'IR', 'FX']) U[n] = gl.getUniformLocation(prog, n);
    addEventListener('resize', () => { resize(); draw(true); });
    // свернули/в трей надолго — отдаём память видеокарты, вернули — восстанавливаем
    let sleepT = 0, slept = false;
    document.addEventListener('visibilitychange', () => {
      clearTimeout(sleepT);
      if (document.hidden) { sleepT = setTimeout(() => { if (!document.hidden || !gl) return; const ext = gl.getExtension('WEBGL_lose_context'); if (ext) { slept = ext; ext.loseContext(); } }, 20000); }
      else { if (slept) { const e = slept; slept = false; try { e.restoreContext(); } catch {} } kick(); }
    });
    addEventListener('focus', kick);
    addEventListener('mousemove', e => { mouseT[0] = (e.clientX / innerWidth - .5) * 2; mouseT[1] = -(e.clientY / innerHeight - .5) * 2; }, { passive: true });
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); running = false; });
    cv.addEventListener('webglcontextrestored', () => { gl = null; const u = texUrl; tex = null; texUrl = ''; texOk = false; init(); if (u) loadTex(u); kick(); });
    return true;
  }
  function resize() {
    if (!cv) return;
    const k = Math.min(devicePixelRatio || 1, 2) * (scene === 20 ? 1 : opts.quality) * qMul;
    const w = Math.max(320, Math.round(innerWidth * k)), h = Math.max(200, Math.round(innerHeight * k));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
  }
  function draw(force) {
    if (!gl || !scene || (scene === 20 && !texOk)) return;
    const now = performance.now(), dt = Math.min(100, now - (last || now));
    const hidden = document.hidden;
    // без фокуса — та же плавность; свернули или убрали в трей — стоп
    const fps = !opts.motion ? 0 : opts.fps;
    if (!force && covered) return;
    if (!force && (hidden || !fps || now - last < 1000 / fps - (fps > 60 ? 1 : 2))) return;
    if (!force && prevDraw && fps) {
      // цель не быстрее, чем обновляется сам монитор (на 60 Гц 120 к/с всё равно будет 60 — это не «медленный комп»)
      const real = now - prevDraw, want = Math.max(1000 / fps, rafEma * 1.08);
      if (real > want * 1.8) slow++; else slow = Math.max(0, slow - 1);
      if (slow > 45) { slow = 0; if (qMul > .45) { qMul *= .75; resize(); } else { opts.motion = false; console.info('FLEAM: живой фон остановлен — компьютер не успевает'); } }
    }
    prevDraw = now; last = now; if (opts.motion) tAcc += dt / 1000;
    mouse[0] += (mouseT[0] - mouse[0]) * .05; mouse[1] += (mouseT[1] - mouse[1]) * .05;
    gl.uniform2f(U.R, cv.width, cv.height); gl.uniform1f(U.T, tAcc + 40); gl.uniform1i(U.S, scene);
    gl.uniform3f(U.A, opts.accent[0], opts.accent[1], opts.accent[2]);
    if (scene === 20) { gl.uniform1i(U.I, 0); gl.uniform2f(U.IR, texSize[0], texSize[1]); gl.uniform1i(U.FX, fx); }
    { const tn = performance.now(); if (tn - eAt > 250) eTgt = 0; energy += (eTgt - energy) * (eTgt > energy ? .18 : .06); if (energy < .002) energy = 0; }   // 3.5.5: плавно, без вспышек
    gl.uniform1f(U.E, energy); gl.uniform2f(U.M, opts.motion ? mouse[0] : 0, opts.motion ? mouse[1] : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  let rafEma = 16.7, rafLast = 0;
  function loop() { raf = 0; if (!running) return; const tn = performance.now(); if (rafLast && tn - rafLast < 100) rafEma = rafEma * .95 + (tn - rafLast) * .05; rafLast = tn; draw(false); if (!document.hidden && opts.motion) raf = requestAnimationFrame(loop); }
  function kick() { if (running && !raf) { last = 0; raf = requestAnimationFrame(loop); } }
  return {
    supported: () => !!(gl || init()) && !soft,
    get soft() { if (!gl && !cv) init(); return soft; },
    has: id => id in SCENES,
    start(id, o) {
      Object.assign(opts, o || {});
      if (!(id in SCENES) || !init() || (soft && !(o && o.force))) return false;
      qMul = 1; slow = 0; prevDraw = 0;
      scene = SCENES[id]; document.documentElement.classList.add('live-bg');
      if (scene === 20) { fx = (o && o.fx) || 5; if (!o || !o.img) return false; cv.style.display = o.img === texUrl && texOk ? 'block' : 'none'; loadTex(o.img); }
      else cv.style.display = 'block';
      resize(); running = true; last = 0; draw(true); kick(); return true;
    },
    stop() { running = false; scene = 0; if (raf) cancelAnimationFrame(raf); raf = 0; if (cv) cv.style.display = 'none'; document.documentElement.classList.remove('live-bg'); },
    set(o) { Object.assign(opts, o || {}); if (cv) { resize(); draw(true); kick(); } },
    pulse(e) { eTgt = Math.min(.5, Math.max(0, e || 0)); eAt = performance.now(); },
    cover(v) { covered = !!v; if (!covered) kick(); },
    snapshot(id, w, h) { // превью темы для выбора
      if (!(id in SCENES) || !init()) return null;
      const pw = cv.width, ph = cv.height, ps = scene;
      cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); scene = SCENES[id]; last = 0; draw(true);
      const url = cv.toDataURL('image/jpeg', .85);
      cv.width = pw; cv.height = ph; gl.viewport(0, 0, pw, ph); scene = ps; if (scene) draw(true);
      return url;
    },
  };
})();
