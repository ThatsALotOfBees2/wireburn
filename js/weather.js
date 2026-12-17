/* Wireburn weather (stage 1): rain core.
   - Rain streaks: one GPU-driven draw. Three nested camera-centred drop boxes (near / mid / far) wrap around the camera; every drop is a
     screen-space streak from its velocity relative to the camera (running into the rain tilts and stretches it toward the view),
     at least ~1 px wide with coverage-scaled alpha (fine, no aliasing), coloured from the gfx haze/sky for its view direction, the sun
     glow (forward scatter), a top-down light field baked from the city's lamp/storefront pools, billboards and pads, and lightning.
     Occluded under roofs, bridges, platforms and overhangs by a 0.5 m height map of the collision-box tops (tested per drop in the
     vertex shader; streaks fade out as they reach the surface below them).
   - Splashes: one instanced draw. Rings, a centre flick and crown droplets on the top surfaces around the player (height map, edge-rejected),
     plus the idle frame's shoulders.
   - Sheets: one draw. Two soft scrolling rain curtains on cylinders around the camera with world-anchored gusts (off at Low), and the
     lightning bolt (only drawn while a strike is lit).
   - Canopy: one draw in vscene, a child of the cockpit glass: beads and running streaks that follow the frame's speed and jets; the aim
     point stays clear.
   - Lightning + thunder, procedural rain audio (bed, open-sky patter, canopy patter, thunder) on the game's AudioContext.
   Classic script: attaches WB.weather. Loaded after three r128, texcore and the modules, before the game script.
   API for stage 2: WB.weather.{rain,wet,lightning,U,heightAt,on,init,update,reset} (see dev/NOTES-weather.md). */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const W=WB.weather={};
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const sstep=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
const TAU=Math.PI*2;

/* ============================== settings (spliced into the Graphics tab) ============================== */
// intensity key 'wxAmt' (was 'wxRain' at .8 in the first playtest): a new key, so a saved .8 does not override the lighter default
W.DEF={wx:'rain',wxAmt:.5};
W.OPTS=[
  ['wx','choice','Weather','Rain adds splashes, thunder and wet streets. Clear removes all of it',[['rain','Rain'],['clear','Clear']]],
  ['wxAmt','slider','Rain intensity','How heavy the rain is (drops, splashes, sound)',.1,1,.05,v=>Math.round(v*100)+'%']];
const amt=S=>{const v=S&&S.wxAmt!=null?+S.wxAmt:W.DEF.wxAmt;return clamp(isFinite(v)?v:W.DEF.wxAmt,0,1)};

/* ============================== public state ============================== */
W.rain=0;        // effective intensity 0..1 (ramps ~1.5 s after a settings change)
W.wet=0;         // surface wetness 0..1 (ramps over ~20 s; starts at its target on load)
W.lightning=0;   // current flash envelope 0..1+
W.open=1;        // 0..1: how open the sky is above the camera (1 = in the rain, 0 = under cover)
W.wind=new THREE.Vector2(1.6,.9); // wind velocity (m/s, xz)
// shared uniforms other modules may bind (same objects every frame)
const U=W.U={uRain:{value:0},uWet:{value:0},uLightning:{value:0},uTime:{value:0},
  tRainHeight:{value:null},uRainHX:{value:new THREE.Vector4(-320,-320,1/640,0)},  // height map: uv = (xz - HX.xy) * HX.z ; h = decode(LA)
  tRainLight:{value:null},uWind:{value:W.wind}};
const LS=[];W.on=function(fn){if(typeof fn==='function')LS.push(fn);return W};
function emit(ev){for(let i=0;i<LS.length;i++)try{LS[i](W,ev)}catch(e){console.error(e)}}

/* ============================== height map (rain occlusion) ============================== */
const HN=1280,HE=320,HC=2*HE/HN; // 0.5 m texels over +-320 m
let HF=null;                      // Float32 exact tops (CPU)
W.heightAt=function(x,z){if(!HF)return 0;const i=Math.floor((x+HE)/HC),j=Math.floor((z+HE)/HC);if(i<0||j<0||i>=HN||j>=HN)return 0;return HF[j*HN+i]};
function buildHeight(boxes){
  HF=new Float32Array(HN*HN);
  for(let b=0;b<boxes.length;b++){const bx=boxes[b],top=bx.max.y;if(!(top>0))continue;
    const i0=Math.max(0,Math.ceil((bx.min.x+HE)/HC-.5)),i1=Math.min(HN-1,Math.floor((bx.max.x+HE)/HC-.5)),
          j0=Math.max(0,Math.ceil((bx.min.z+HE)/HC-.5)),j1=Math.min(HN-1,Math.floor((bx.max.z+HE)/HC-.5));
    for(let j=j0;j<=j1;j++){const r=j*HN;for(let i=i0;i<=i1;i++)if(HF[r+i]<top)HF[r+i]=top}}
  const d=new Uint8Array(HN*HN*2);
  for(let k=0;k<HN*HN;k++){const c=Math.min(65535,Math.round(HF[k]*100));d[k*2]=c>>8;d[k*2+1]=c&255}
  const t=new THREE.DataTexture(d,HN,HN,THREE.LuminanceAlphaFormat,THREE.UnsignedByteType);
  t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.needsUpdate=true;
  U.tRainHeight.value=t;U.uRainHX.value.set(-HE,-HE,1/(2*HE),0)}

/* ============================== light field (what lights the rain near the streets) ============================== */
const LN=512,LMAX=1.6,NTG=8; // NTG: targets (enemies / players) the rain keeps clear of
function buildLight(city){
  const R=new Float32Array(LN*LN*3),Hs=new Float32Array(LN*LN),Wt=new Float32Array(LN*LN),cell=2*HE/LN;
  // splat an axis-aligned ellipse/rounded-rect footprint with a soft falloff; top = height of the source
  function splat(cx,cz,hx,hz,r,g,b,top,soft){
    const i0=Math.max(0,Math.floor((cx-hx-soft+HE)/cell)),i1=Math.min(LN-1,Math.ceil((cx+hx+soft+HE)/cell)),
          j0=Math.max(0,Math.floor((cz-hz-soft+HE)/cell)),j1=Math.min(LN-1,Math.ceil((cz+hz+soft+HE)/cell));
    for(let j=j0;j<=j1;j++){const z=-HE+(j+.5)*cell,dz=Math.max(0,Math.abs(z-cz)-hz)/soft;
      for(let i=i0;i<=i1;i++){const x=-HE+(i+.5)*cell,dx=Math.max(0,Math.abs(x-cx)-hx)/soft,q=dx*dx+dz*dz;if(q>4)continue;
        const w=Math.exp(-q*1.6),k=j*LN+i,l=(r+g+b)*w;R[k*3]+=r*w;R[k*3+1]+=g*w;R[k*3+2]+=b*w;Hs[k]+=top*l;Wt[k]+=l}}}
  const ex=city&&city.extra;
  // lamp + storefront light pools (merged quads, uv -1..1 over the footprint, aC = pool colour)
  try{const g=ex&&ex.pools&&ex.pools.geometry,P=g&&g.attributes.position,C=g&&g.attributes.aC;
    if(P&&C)for(let q=0;q+3<P.count;q+=4){let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;for(let v=q;v<q+4;v++){const x=P.getX(v),z=P.getZ(v);x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z)}
      const hx=(x1-x0)/2,hz=(z1-z0)/2,big=Math.max(hx,hz)>5;
      splat((x0+x1)/2,(z0+z1)/2,hx*.55,hz*.55,C.getX(q)*2.2,C.getY(q)*2.2,C.getZ(q)*2.2,big?4:6.5,Math.max(1.5,Math.min(hx,hz)*.8))}}catch(e){console.warn('weather: pools',e)}
  // LED billboards (run walls): broad coloured spill from both faces up to their top
  const pal=[[1,.32,.12],[1,.5,.16],[.95,.18,.42],[.2,.75,1],[.55,.3,1],[1,.62,.25]];
  try{const it=city&&city.items||[];let n=0;
    for(const o of it){if(o.kind!=='run')continue;const c=pal[Math.abs(n*7+((o.x*13+o.z*7)|0))%pal.length],k=.11;n++;
      const along=o.w>o.d;splat(o.x,o.z,along?o.w/2:1.2,along?1.2:o.d/2,c[0]*k,c[1]*k,c[2]*k,(o.y0||0)+o.h,4.5)}}catch(e){console.warn('weather: billboards',e)}
  // jump pads (cyan columns)
  try{for(const p of(city&&city.pads)||[])splat(p.x,p.z,1,1,.05,.22,.3,4,3)}catch(e){}
  const d=new Uint8Array(LN*LN*4);
  for(let k=0;k<LN*LN;k++){for(let c=0;c<3;c++)d[k*4+c]=Math.round(255*Math.sqrt(clamp(R[k*3+c]/LMAX,0,1)));d[k*4+3]=Wt[k]>1e-5?Math.round(255*clamp(Hs[k]/Wt[k]/32,0,1)):0}
  const t=new THREE.DataTexture(d,LN,LN,THREE.RGBAFormat,THREE.UnsignedByteType);
  t.magFilter=t.minFilter=THREE.LinearFilter;t.generateMipmaps=false;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.needsUpdate=true;
  U.tRainLight.value=t}

/* ============================== shared GLSL ============================== */
const GL_COMMON=()=>{
  const g=WB.gfx&&WB.gfx.glsl&&WB.gfx.glsl.common;
  return (g||`#define GFX_SUN normalize(vec3(-.71,.44,-.53))
vec3 gfxGlow(float m){m=max(m,0.);m*=m;m*=m;m*=m;return vec3(1.7,.66,.24)*(m*.3+m*m*m*1.25);}
vec3 gfxHaze(vec3 d,vec3 a){return a+gfxGlow(dot(d,GFX_SUN))*.7;}
`)+`
uniform sampler2D tRainHeight;uniform vec4 uRainHX;uniform sampler2D tRainLight;
uniform vec3 uCam;uniform vec3 uFogCol;uniform vec4 uFogP;uniform vec3 uAmb;uniform vec3 uSkyTop;uniform float uLightning;uniform vec4 uDyn;
uniform float uWetE;uniform vec4 uTgt[${NTG}];uniform float uTgtN;
float wxH(vec2 xz){vec4 t=texture2D(tRainHeight,(xz-uRainHX.xy)*uRainHX.z);return (t.r*65280.+t.a*255.)*.01;}
vec3 wxLocal(vec3 p){vec4 t=texture2D(tRainLight,(p.xz-uRainHX.xy)*uRainHX.z);float top=t.a*32.;return t.rgb*t.rgb*${LMAX.toFixed(2)}*exp(-max(p.y-top,0.)*.3);}
float wxFog(vec3 rel){float d=max(length(rel)-uFogP.z,0.);float h=uFogP.y*rel.y;float k=abs(h)>1e-4?(1.-exp(-h))/h:1.;
  return 1.-exp(-(uFogP.x*exp(-uFogP.y*uCam.y)*k*d+uFogP.w*d));}
// what a drop refracts: the haze for its direction (no sun lobes once the deck is in: the sun is hidden in rain) and the deck above
vec3 wxEnv(vec3 V){vec3 e=mix(gfxHaze(V,uFogCol),uFogCol,uWetE);return mix(e,uSkyTop,smoothstep(.05,.9,V.y));}
// 0 where p sits in front of a target (enemy / player) as seen from the camera, soft to 1 around it; m = extra angular margin (rad)
float wxClear(vec3 p,float m){vec3 pc=p-uCam;float dp=length(pc);vec3 np=pc/max(dp,1e-3);float k=1.;
  for(int i=0;i<${NTG};i++){if(float(i)>=uTgtN)break;vec4 t=uTgt[i];vec3 tc=t.xyz-uCam;float dt=length(tc);
    if(dp>dt||dot(np,tc)<=0.)continue;
    float s=length(cross(np,tc/dt)),ar=min(t.w/max(dt,.1),.95);
    k=min(k,smoothstep(ar+m*.3,ar*1.5+m+.012,s));}
  return k;}
float wxHash(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
vec2 wxHash2(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.xx+p3.yz)*p3.zy);}
`};
// premultiplied alpha; destination alpha untouched (gfx reads target alpha as the sky mask for shafts / sun visibility)
function blendPM(m){m.blending=THREE.CustomBlending;m.blendEquation=THREE.AddEquation;m.blendSrc=THREE.OneFactor;m.blendDst=THREE.OneMinusSrcAlphaFactor;
  m.blendEquationAlpha=THREE.AddEquation;m.blendSrcAlpha=THREE.ZeroFactor;m.blendDstAlpha=THREE.OneFactor;m.transparent=true;m.depthWrite=false;return m}
// world uniforms shared by the three scene materials
const UW={uCam:{value:new THREE.Vector3()},uFogCol:{value:new THREE.Color(.14,.06,.09)},uFogP:{value:new THREE.Vector4(.0032,.02,4,.0004)},
  uAmb:{value:new THREE.Color(.05,.045,.08)},uSkyTop:{value:new THREE.Color(.03,.025,.06)},uLightning:U.uLightning,uDyn:{value:new THREE.Vector4(0,0,0,0)},
  tRainHeight:U.tRainHeight,uRainHX:U.uRainHX,tRainLight:U.tRainLight,uRes:{value:new THREE.Vector2(1920,1080)},uFwd:{value:new THREE.Vector2(0,-1)},
  uVel:{value:new THREE.Vector3()},uWind:U.uWind,
  uWetE:{value:0},uTgt:{value:Array.from({length:NTG},()=>new THREE.Vector4())},uTgtN:{value:0}};

/* ============================== rain streaks ============================== */
// layer boxes (m): near / mid / far. All box sizes divide 1536, the wrap period of the integrated offsets.
const BOX=[[16,16,16],[48,32,48],[128,64,128]],WRAP=1536,NMAX=32000,CLS=[.86,.96,1.06,1.16];
const RAIN_VS=`
attribute vec4 aSeed;
uniform vec2 uRes;uniform vec2 uFwd;uniform vec3 uVel;uniform vec2 uWind;uniform vec3 uWOff;uniform vec4 uFall;uniform float uSpeed;uniform float uExpo;uniform float uOpac;uniform float uK;
uniform vec4 uNear; // near field: x fraction of drops kept at the camera, y..z thinning range (m), w alpha at the camera
uniform vec4 uCone; // aim cone (fractions of the half screen height): xy near layer, zw mid/far layers
varying vec3 vCol;varying float vA;varying vec2 vQ;
void main(){
  float L=position.z;vec3 B=L<.5?vec3(${BOX[0]}):(L<1.5?vec3(${BOX[1]}):vec3(${BOX[2]}));
  float cl=floor(aSeed.w*4.);float fall=cl<.5?uFall.x:(cl<1.5?uFall.y:(cl<2.5?uFall.z:uFall.w));
  float spd=uSpeed*(cl<.5?${CLS[0]}:(cl<1.5?${CLS[1]}:(cl<2.5?${CLS[2]}:${CLS[3]})));
  vec3 ctr=uCam+vec3(uFwd.x,0.,uFwd.y)*B.x*.22+vec3(0.,B.y*.12,0.);vec3 base=ctr-B*.5;
  vec3 p=base+mod(aSeed.xyz*B+vec3(uWOff.x,-fall,uWOff.z)-base,B);
  vec3 dq=(p-ctr)/(B*.5);float a=1.-smoothstep(.62,.98,max(length(dq.xz),abs(dq.y)));
  // velocity relative to the camera -> streak (tail = where the drop was uExpo seconds ago, seen from the moving camera)
  vec3 rel=vec3(uWind.x,-spd,uWind.y)-uVel;float rl=length(rel);vec3 tail=p-rel/max(rl,1e-3)*min(rl*uExpo,1.8);
  // occlusion: below the top of the highest box over this spot = under cover; fade as the streak reaches the surface below
  float h=wxH(p.xz);a*=smoothstep(h,h+.3,min(p.y,tail.y));
  if(uDyn.w>0.&&length(p.xz-uDyn.xz)<uDyn.w&&p.y<uDyn.y)a=0.;
  vec4 vh=viewMatrix*vec4(p,1.),vt=viewMatrix*vec4(tail,1.);
  if(vh.z>-.12)a=0.;
  if(vt.z>-.12){float k=(vh.z+.12)/(vh.z-vt.z);vt=mix(vh,vt,clamp(k,0.,1.));}
  float z=-vh.z;a*=smoothstep(.35,1.4,z);
  // near field: the big close streaks are what clutters the view, so most of them are dropped and the rest dimmed within ~6 m
  // (the sense of heavy rain comes from the mid/far drops, the sheets, the mist and the wet reflections)
  a*=step(fract(aSeed.w*61.37+aSeed.x*17.31),mix(uNear.x,1.,smoothstep(uNear.y,uNear.z,z)))*mix(uNear.w,1.,smoothstep(1.,uNear.z,z));
  vec4 ch=projectionMatrix*vh,ct=projectionMatrix*vt;vec2 hr=uRes*.5;
  vec2 sh=ch.xy/ch.w*hr,st=ct.xy/max(ct.w,1e-4)*hr;vec2 dv=st-sh;float ls=length(dv);vec2 dir=ls>1e-3?dv/ls:vec2(0.,1.);vec2 nrm=vec2(-dir.y,dir.x);
  // the aim point stays clear: a soft cone around the screen centre (distance from the centre to the streak segment)
  float dc=length(sh+dv*clamp(-dot(sh,dv)/max(ls*ls,1e-4),0.,1.))/hr.y;vec2 cn=L<.5?uCone.xy:uCone.zw;a*=smoothstep(cn.x,cn.y,dc);
  float f=projectionMatrix[1][1]*hr.y;float wpx=(.0032+.0026*fract(aSeed.w*37.))*(1.+max(z-8.,0.)*.045)*f/z;float wd=max(wpx,1.4);
  a*=min(wpx/wd,1.)*clamp(60./(ls+30.),.3,1.)*uOpac*(L<.5?.8:L<1.5?1.2:1.5);
  // and never in front of an enemy or another player, at any distance
  if(a>.002&&uTgtN>0.){vec3 mp=(p+tail)*.5;a*=wxClear(mp,length(p-tail)*.5/max(length(mp-uCam),.1));}
  // colour: lit by the scene: what the drop refracts (haze / deck for its view direction) + ambient + local neon/lamp light + lightning
  vec3 V=normalize(p-uCam);vec3 env=wxEnv(V);
  vec3 lc=wxLocal(p);lc=mix(vec3(dot(lc,vec3(.3,.59,.11))),lc,.55);// lamp glints, half desaturated so streaks do not read as orange sparks
  vec3 col=env*1.15+uAmb*1.6+lc*1.9+uLightning*vec3(.8,.85,1.)*1.4;
  float fa=wxFog(p-uCam);col=mix(col,env,fa);a*=1.-fa*.9;
  if(a<.002){gl_Position=vec4(2.,2.,2.,1.);vCol=vec3(0.);vA=0.;vQ=vec2(0.);return;}
  float side=position.x,e=position.y;vec4 P=e<.5?ch:ct;
  vec2 off=nrm*side*wd*.5+(e<.5?-dir:dir)*wd*.5;P.xy+=off/hr*P.w;gl_Position=P;
  vCol=col;vA=a*uK;vQ=vec2(side,e);}`;
const RAIN_FS=`varying vec3 vCol;varying float vA;varying vec2 vQ;
void main(){float w=1.-vQ.x*vQ.x;float a=vA*w*w*(1.-.6*vQ.y)*smoothstep(0.,.14,vQ.y);gl_FragColor=vec4(vCol*a,a*.72);}`; // soft across, soft head cap
function buildRain(){
  const N=NMAX,pos=new Float32Array(N*12),seed=new Float32Array(N*16),idx=new Uint32Array(N*6),r=WB.T.rng(9071),PAT=[0,1,1,2,1,0,1,2]; // layer per drop index: 2/8 near, 4/8 mid, 2/8 far
  for(let i=0;i<N;i++){const L=PAT[i%8],s=[r(),r(),r(),r()];
    for(let c=0;c<4;c++){const v=i*4+c;pos[v*3]=c&1?1:-1;pos[v*3+1]=c>>1;pos[v*3+2]=L;seed.set(s,v*4)}
    const b=i*4;idx.set([b,b+1,b+3,b,b+3,b+2],i*6)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('aSeed',new THREE.BufferAttribute(seed,4));g.setIndex(new THREE.BufferAttribute(idx,1));
  g.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e5);
  const uni=Object.assign({},UW,{uWOff:{value:new THREE.Vector3()},uFall:{value:new THREE.Vector4()},uSpeed:{value:10.5},uExpo:{value:.028},uOpac:{value:1.5},uK:{value:1},
    uNear:{value:new THREE.Vector4(.12,2.5,7,.35)},uCone:{value:new THREE.Vector4(.07,.36,.045,.22)}});
  const m=blendPM(new THREE.ShaderMaterial({uniforms:uni,vertexShader:GL_COMMON()+RAIN_VS,fragmentShader:RAIN_FS,fog:false,lights:false,side:THREE.DoubleSide}));m.name='wx-rain';
  const mesh=new THREE.Mesh(g,m);mesh.frustumCulled=false;mesh.renderOrder=5;mesh.name='wx-rain';mesh.matrixAutoUpdate=false;
  return mesh}

/* ============================== splashes ============================== */
const SMAX=1100;
const SPL_VS=`
attribute vec4 aSeed;
uniform vec2 uRes;uniform vec2 uFwd;uniform float uTS;uniform float uSplR;uniform float uRainA;
varying vec3 vCol;varying float vA;varying vec2 vQ;varying float vK;
void main(){
  float T=mix(.28,.5,aSeed.z);float tt=uTS/T+aSeed.w;float n=floor(tt),t=fract(tt);
  vec2 h=wxHash2(aSeed.xy*173.3+n*vec2(3.17,7.91)),h2=wxHash2(h*91.7+aSeed.zw*13.1);
  float ang=atan(uFwd.y,uFwd.x)+(h.x*2.-1.)*1.95;float r=mix(.7,uSplR,sqrt(h.y));
  vec2 xz=uCam.xz+vec2(cos(ang),sin(ang))*r;float y=wxH(xz);
  float e=max(max(abs(wxH(xz+vec2(.3,0.))-y),abs(wxH(xz-vec2(.3,0.))-y)),max(abs(wxH(xz+vec2(0.,.3))-y),abs(wxH(xz-vec2(0.,.3))-y)));
  float a=step(e,.12)*step(y,uCam.y+2.5)*(1.-smoothstep(uSplR*.6,uSplR,r))*uRainA;
  if(uDyn.w>0.){float dd=length(xz-uDyn.xz)/uDyn.w;if(dd<.85){y=uDyn.y-.35*dd*dd;a*=1.;}}
  vec3 c=vec3(xz.x,y+.015,xz.y);float part=position.z;vec4 mv;
  // ring: short-lived, sizes and strengths vary a lot (a few clear rings, most barely there)
  if(part<.5){float rr=mix(.015,.08,sqrt(t))*mix(.45,1.5,h2.x*h2.x);mv=viewMatrix*vec4(c+vec3(position.x*rr,0.,position.y*rr),1.);
    float ft=1.-t;float rpx=rr*projectionMatrix[1][1]*uRes.y*.5/max(-mv.z,.1);a*=ft*ft*ft*.36*mix(.25,1.,h2.y*h2.y)*clamp(10./rpx,.22,1.);vK=t;}
  else{float k=part-1.;float td=t*T;float life=mix(.16,.26,h2.y);
    float a2=h2.y*6.2832+k*1.5708+(wxHash(vec2(k,n))-.5)*.9;float vh=mix(.35,.9,wxHash(vec2(n,k+aSeed.x)));float vv=mix(.9,1.6,wxHash(vec2(k+aSeed.y,n)));
    vec3 wp=c+vec3(cos(a2)*vh*td,vv*td-4.9*td*td,sin(a2)*vh*td);mv=viewMatrix*vec4(wp,1.);
    float z=-mv.z;float f=projectionMatrix[1][1]*uRes.y*.5;float wpx=.007*f/max(z,.1);float wd=max(wpx,1.3);
    mv.xy+=position.xy*wd*.5*z/f;a*=step(td,life)*(1.-td/life)*.6*step(.6,h2.x)*min(wpx/wd,1.)*step(.05,vv*td-4.9*td*td+.05);vK=-1.;} // crowns on ~40%
  vec3 V=normalize(c-uCam);vec3 env=wxEnv(reflect(V,vec3(0.,1.,0.)));
  vec3 col=(env*.8+uAmb*1.2+wxLocal(c)*1.5)*mix(.6,1.1,fract(h.y*13.7))+uLightning*vec3(.8,.85,1.)*1.6;
  float fa=wxFog(c-uCam);a*=1.-fa*.9;
  if(a>.002&&uTgtN>0.)a*=wxClear(c,.01);
  if(-mv.z<.15)a=0.;
  vCol=col;vA=a;vQ=position.xy;gl_Position=projectionMatrix*mv;if(a<.002)gl_Position=vec4(2.,2.,2.,1.);}`;
const SPL_FS=`varying vec3 vCol;varying float vA;varying vec2 vQ;varying float vK;
void main(){float r=length(vQ);float a;
  if(vK>=0.){a=exp(-pow((r-.78)*8.,2.))*(1.-smoothstep(.94,1.,r))*(.75+.25*sin(atan(vQ.y,vQ.x)*3.+vK*7.))+exp(-pow((r-.4)*9.,2.))*.12*smoothstep(.1,.3,vK)+exp(-r*r*60.)*max(0.,1.-vK*9.)*.7;}
  else a=max(0.,1.-r*r);
  a*=vA;gl_FragColor=vec4(vCol*a,a*.6);}`;
function buildSplash(){
  const parts=5,base=new THREE.BufferGeometry(),pos=[],idx=[];
  for(let p=0;p<parts;p++){const b=pos.length/3;for(const[x,y]of[[-1,-1],[1,-1],[-1,1],[1,1]])pos.push(x,y,p);idx.push(b,b+1,b+3,b,b+3,b+2)}
  const g=new THREE.InstancedBufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setIndex(idx);
  const sd=new Float32Array(SMAX*4),r=WB.T.rng(4417);for(let i=0;i<SMAX*4;i++)sd[i]=r();
  g.setAttribute('aSeed',new THREE.InstancedBufferAttribute(sd,4));g.instanceCount=SMAX;g.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e5);
  const uni=Object.assign({},UW,{uTS:{value:0},uSplR:{value:13},uRainA:{value:1}});
  const m=blendPM(new THREE.ShaderMaterial({uniforms:uni,vertexShader:GL_COMMON()+SPL_VS,fragmentShader:SPL_FS,fog:false,lights:false,side:THREE.DoubleSide}));m.name='wx-splash';
  const mesh=new THREE.Mesh(g,m);mesh.frustumCulled=false;mesh.renderOrder=5;mesh.name='wx-splash';mesh.matrixAutoUpdate=false;
  return mesh}

/* ============================== distant sheets + lightning bolt ============================== */
const SHEETS=[[34,9],[80,9]]; // radius, tile width (m)
const SH_VS=`
attribute float aL;
uniform vec4 uBolt;uniform float uSheetH;
varying vec3 vW;varying float vL;varying vec2 vB;
void main(){vL=aL;vec3 w;
  if(aL<1.5){float R=aL<.5?${SHEETS[0][0]}.:${SHEETS[1][0]}.;w=vec3(uCam.x+position.x*R,max(uCam.y-28.,-2.)+position.y*uSheetH,uCam.z+position.z*R);}
  else{vec2 d=vec2(cos(uBolt.x),sin(uBolt.x));vec2 t=vec2(-d.y,d.x);vec2 c=uCam.xz+d*uBolt.y;w=vec3(c.x+t.x*position.x*130.,position.y*480.-10.,c.y+t.y*position.x*130.);vB=position.xy;}
  vW=w;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`;
const SH_FS=`
uniform sampler2D tStreak;uniform sampler2D tGust;uniform float uSFall;uniform vec2 uGOff;uniform float uSlant;uniform float uSheetA;uniform vec4 uBolt;uniform float uBoltA;uniform float uSheetH;uniform vec2 uRes;uniform float uMist;
varying vec3 vW;varying float vL;varying vec2 vB;
float bN(float y,float s){float i=floor(y),f=fract(y);f=f*f*(3.-2.*f);return mix(wxHash(vec2(i,s)),wxHash(vec2(i+1.,s)),f)*2.-1.;}
float bPath(float y,float s){return bN(y*7.,s)*.16+bN(y*19.,s+3.)*.06+bN(y*53.,s+7.)*.022;}
void main(){
  vec3 rel=vW-uCam;float d=length(rel);vec3 V=rel/d;
  if(vL>1.5){ // lightning bolt: jagged main channel + two branches, HDR so it blooms
    float yy=vB.y;float x=vB.x;
    float bx=bPath(yy,uBolt.z)*(.4+.6*(1.-yy));float px=fwidth(x)*1.2+.002;
    float c=exp(-pow((x-bx)/px,2.))*step(.02,yy);
    float b1y=.35+.3*wxHash(vec2(uBolt.z,1.)),b2y=.55+.25*wxHash(vec2(uBolt.z,2.));
    float s1=sign(wxHash(vec2(uBolt.z,3.))-.5);
    float o1=bx+(b1y-yy)*s1*(.55+bPath(yy*1.7,uBolt.z+11.)*2.5);c+=.7*exp(-pow((x-o1)/px,2.))*step(yy,b1y)*step(b1y-.28,yy);
    float o2=bx-(b2y-yy)*s1*(.45+bPath(yy*1.3,uBolt.z+17.)*2.)  ;c+=.5*exp(-pow((x-o2)/px,2.))*step(yy,b2y)*step(b2y-.2,yy);
    float glow=exp(-abs(x-bx)*14.)*.08*(1.-yy*.5);
    float fa=wxFog(rel);vec3 col=vec3(.75,.82,1.)*(c*22.+glow*4.)*uBoltA*(1.-fa*.6)*smoothstep(1.,.85,yy)*step(abs(x),.98);
    gl_FragColor=vec4(col,0.);return;}
  float h=wxH(vW.xz);float occ=smoothstep(h,h+3.,vW.y);
  float R=vL<.5?${SHEETS[0][0]}.:${SHEETS[1][0]}.;float n=vL<.5?${Math.round(TAU*SHEETS[0][0]/SHEETS[0][1])}.:${Math.round(TAU*SHEETS[1][0]/SHEETS[1][1])}.;
  float ang=atan(rel.z,rel.x);float t=(vW.y+uSFall*(vL<.5?1.:.8))/24.;float s=ang/6.28319*n+t*uSlant+vL*.37;
  float st=texture2D(tStreak,vec2(s,t)).r;float st2=texture2D(tStreak,vec2(s*1.7+.31,t*1.35+.5)).r;
  float gust=texture2D(tGust,(vW.xz+uGOff)/220.).r;gust=smoothstep(.3,.75,gust);
  float hy=(vW.y-max(uCam.y-28.,-2.))/uSheetH;float band=smoothstep(0.,.025,hy)*smoothstep(1.,.55,hy);
  float fa=wxFog(rel);
  // soft curtains of streaks plus a gusting mist veil: they carry the heavy rain, not individual near drops
  float a=((st*.65+st2*.35)*(.3+.7*gust)+(.35+.65*gust)*uMist)*occ*band*uSheetA*(1.-fa*.75)*(vL<.5?1.:.8);
  a*=mix(.5,1.,smoothstep(.06,.42,length(gl_FragCoord.xy-uRes*.5)/(uRes.y*.5))); // lighter around the aim point
  if(a>.001&&uTgtN>0.)a*=wxClear(vW,0.);
  vec3 env=wxEnv(V);vec3 col=env*.95+uAmb+wxLocal(vW)*1.2+uLightning*vec3(.8,.85,1.)*2.2;col=mix(col,env,fa*.6);
  gl_FragColor=vec4(col*a,a*.55);}`;
function streakTex(){const n=256,c=document.createElement('canvas');c.width=c.height=n;const x=c.getContext('2d'),r=WB.T.rng(733);
  x.fillStyle='#000';x.fillRect(0,0,n,n);x.globalCompositeOperation='lighter';
  for(let i=0;i<1400;i++){const px=Math.floor(r()*n)+.5,py=r()*n,l=8+r()*46,a=.06+r()*.3;const g=x.createLinearGradient(0,py,0,py+l);
    g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.6,'rgba(255,255,255,'+a+')');g.addColorStop(1,'rgba(255,255,255,0)');x.strokeStyle=g;x.lineWidth=r()<.3?2:1;
    for(const oy of[-n,0,n]){x.beginPath();x.moveTo(px,py+oy);x.lineTo(px,py+l+oy);x.stroke()}}
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t}
function gustTex(){const n=128,d=new Uint8Array(n*n*4),T=WB.T;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){const v=T.fbm(i/n,j/n,3,4,51),k=(j*n+i)*4;d[k]=d[k+1]=d[k+2]=Math.round(255*clamp(v,0,1));d[k+3]=255}
  const t=new THREE.DataTexture(d,n,n,THREE.RGBAFormat);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=t.minFilter=THREE.LinearFilter;t.needsUpdate=true;return t}
function buildSheets(){
  const pos=[],al=[],idx=[],SEG=72;
  for(let L=0;L<2;L++){const b=pos.length/3;for(let i=0;i<=SEG;i++){const a=i/SEG*TAU,x=Math.cos(a),z=Math.sin(a);pos.push(x,0,z,x,1,z);al.push(L,L)}
    for(let i=0;i<SEG;i++){const k=b+i*2;idx.push(k,k+2,k+1,k+1,k+2,k+3)}}
  const sheetIdx=idx.length;
  {const b=pos.length/3;for(const[x,y]of[[-1,0],[1,0],[-1,1],[1,1]]){pos.push(x,y,0);al.push(2)}idx.push(b,b+1,b+3,b,b+3,b+2)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('aL',new THREE.Float32BufferAttribute(al,1));g.setIndex(idx);
  g.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e5);
  const uni=Object.assign({},UW,{tStreak:{value:streakTex()},tGust:{value:gustTex()},uSFall:{value:0},uGOff:{value:new THREE.Vector2()},uSlant:{value:.12},
    uSheetA:{value:.1},uBolt:{value:new THREE.Vector4(0,450,0,0)},uBoltA:{value:0},uSheetH:{value:110},uMist:{value:.16}});
  const m=blendPM(new THREE.ShaderMaterial({uniforms:uni,vertexShader:GL_COMMON()+SH_VS,fragmentShader:GL_COMMON()+SH_FS,fog:false,lights:false,side:THREE.DoubleSide,
    extensions:{derivatives:true}}));m.name='wx-sheets';
  const mesh=new THREE.Mesh(g,m);mesh.frustumCulled=false;mesh.renderOrder=4;mesh.name='wx-sheets';mesh.matrixAutoUpdate=false;
  mesh.userData.sheetIdx=sheetIdx;mesh.userData.allIdx=idx.length;
  return mesh}

/* ============================== cockpit canopy ============================== */
const CAN_FS=`
uniform float uT;uniform float uCan;uniform vec2 uFlow;uniform float uRad;uniform float uRun;uniform float uSx;uniform vec3 uCol;uniform vec3 uHi;uniform float uLightning;
varying vec2 vQ;
float h1(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
vec2 h2(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.xx+p3.yz)*p3.zy);}
void main(){
  vec2 q=vec2(vQ.x*uSx,vQ.y);float clr=smoothstep(.07,.17,length(q*vec2(1.,1.15)));
  // beads: one per cell at most, appear, sit, dry off; their density follows the rain on the canopy
  vec2 g=q/.034;vec2 id=floor(g);vec2 f=fract(g)-.5;float ha=h1(id);vec2 hb=h2(id+7.13);
  float life=fract(uT*mix(.05,.11,hb.x)+ha*7.31);float rad=mix(.06,.28,hb.y*hb.y*hb.y)*smoothstep(0.,.06,life)*(1.-smoothstep(.8,1.,life))*step(ha,uCan*.2);
  vec2 c=(h2(id+3.7)-.5)*max(.9-2.*rad,0.);vec2 dd=(f-c)/max(rad,1e-3);float d=length(dd);float m=1.-smoothstep(.72,1.,d);
  // running drops: columns along the (locally bent) flow; head bead + thin trail behind it
  vec2 fl=normalize(uFlow+q*uRad);vec2 pr=vec2(-fl.y,fl.x);float s=dot(q,pr)/.028,tq=dot(q,fl);
  float col=floor(s);float hc=h1(vec2(col,19.7));float on=step(hc,uCan*uRun*.75);
  float sp=mix(.6,1.4,h1(vec2(col,3.1)));float per=mix(.22,.4,h1(vec2(col,8.3)));
  float tt=fract((tq-uT*.16*sp*(.3+uRun*1.6))/per+hc*5.)*per;float sx=(fract(s)-.5)*.028;float hr=.0035*mix(.8,1.3,hc);
  float head=1.-smoothstep(.7,1.,length(vec2(sx,tt-per*.85)/hr));
  float trail=(1.-smoothstep(.25,.6,abs(sx)/hr))*smoothstep(per*.85-.09*(.4+uRun),per*.85,tt)*step(tt,per*.85)*.55;
  float mr=max(head,trail)*on;
  // lens shading: dark refracting body, sky highlight up-left, bright refracted rim at the bottom
  float nz=sqrt(max(1.-d*d,0.));vec3 n=normalize(vec3(dd,nz+.2));float sp1=pow(max(dot(n,normalize(vec3(-.35,.55,.75))),0.),18.);
  float rim=smoothstep(.45,.95,d)*smoothstep(.0,-.7,dd.y);
  float edge=smoothstep(.5,.98,d)*m;
  vec3 cb=uCol*.12*m+uHi*sp1*m*.75+uCol*rim*m*.5;float ab=m*.04+edge*.15+rim*m*.05;
  vec3 cr=uCol*.3*mr+uHi*head*on*.35;float ar=mr*.2;
  vec3 cc=(cb+cr)*(1.+uLightning*2.);float a=(ab+ar)*clr;
  gl_FragColor=vec4(cc*clr,a);}`;
function buildCanopy(){
  const m=blendPM(new THREE.ShaderMaterial({uniforms:{uT:{value:0},uCan:{value:0},uFlow:{value:new THREE.Vector2(0,-1)},uRad:{value:0},uRun:{value:0},uSx:{value:1},
    uCol:{value:new THREE.Color(.3,.26,.36)},uHi:{value:new THREE.Color(.9,.8,.9)},uLightning:U.uLightning},
    vertexShader:'varying vec2 vQ;void main(){vQ=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:CAN_FS,fog:false,lights:false}));
  m.name='wx-canopy';const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.04,.8),m);mesh.name='wx-canopy';mesh.renderOrder=1;mesh.position.z=.004;mesh.frustumCulled=false;
  return mesh}
let CAN=null,canHost=null;
function attachCanopy(H){if(!H||!H.glass||!CAN)return;if(CAN.parent===H.glass)return;if(CAN.parent)CAN.parent.remove(CAN);H.glass.add(CAN);canHost=H}

/* ============================== audio ============================== */
const AU={ctx:null,master:null,bed:null,bedF:null,bedG:null,body:null,bodyG:null,pat:null,patF:null,patG:null,can:null,canG:null,noise:null,job:null,next:0,tun:{}};
// The buffers (4 s of stereo noise, two drop-patter loops) are synthesised as a time-sliced job: a few hundred ms of math done in
// one go on the first frame with an AudioContext was a visible hitch right after the Play click. audioStep runs ~1 ms of it per
// frame (done within ~1 s); the rain sound then fades in through the master gain.
function* noiseFill(b){const n=b.length;
  for(let ch=0;ch<2;ch++){const d=b.getChannelData(ch);let p1=0,p2=0;
    for(let pass=0;pass<2;pass++)for(let i=0;i<n;i++){const w=Math.random()*2-1;p1=.97*p1+.03*w;p2=.6*p2+.4*w;if(pass)d[i]=(p2*.7+p1*2.2)*.9;if((i&8191)===0)yield} } } // two passes: seamless filter state
// drop hits: decaying partials by rotation recurrences (no per-sample sin/exp)
function* dropsFill(b,rate,metal){const sr=b.sampleRate,n=b.length,sec=n/sr;
  for(let ch=0;ch<2;ch++){const d=b.getChannelData(ch),cnt=Math.floor(sec*rate);
    for(let k=0;k<cnt;k++){const t0=Math.floor(Math.random()*n),amp=Math.pow(Math.random(),2.2)*(metal?.55:.7)+.04;
      if(metal){const f=1800+Math.random()*2600,fs=[f,f*(2.71+Math.random()*.2),f*(5.2+Math.random()*.4)],dec=.012+Math.random()*.03,L=Math.floor(sr*dec*5);
        const ks=[.6,.3,.15],ds=[1,2.5,3.5],c=[],sn=[],s=[0,0,0],co=[1,1,1],e=[1,1,1];for(let q=0;q<3;q++){c[q]=Math.cos(TAU*fs[q]/sr);sn[q]=Math.sin(TAU*fs[q]/sr);ds[q]=Math.exp(-ds[q]/(dec*sr))}
        let en=1;const dn=Math.exp(-1/(.0015*sr));
        for(let i=0;i<L;i++){let v=0;for(let q=0;q<3;q++){v+=s[q]*ks[q]*e[q];const s2=s[q]*c[q]+co[q]*sn[q];co[q]=co[q]*c[q]-s[q]*sn[q];s[q]=s2;e[q]*=ds[q]}
          d[(t0+i)%n]+=amp*(v+(Math.random()*2-1)*.25*en*e[0]);en*=dn}}
      else{const f=900+Math.random()*3800,dec=.002+Math.random()*.006,L=Math.floor(sr*dec*6),c=Math.cos(TAU*f/sr),sn=Math.sin(TAU*f/sr),de=Math.exp(-1/(dec*sr));
        let s=0,co=1,e=1;for(let i=0;i<L;i++){d[(t0+i)%n]+=amp*e*((Math.random()*2-1)*.8+s*.5);const s2=s*c+co*sn;co=co*c-s*sn;s=s2;e*=de}}
      if((k&3)===3)yield}}}
function* audioJob(ctx){
  const sr=ctx.sampleRate,noise=ctx.createBuffer(2,Math.floor(sr*4.1),sr);yield* noiseFill(noise);
  const pat=ctx.createBuffer(2,Math.floor(sr*3.3),sr);yield* dropsFill(pat,190,false);
  const can=ctx.createBuffer(2,Math.floor(sr*2.7),sr);yield* dropsFill(can,120,true);
  audioWire(ctx,noise,pat,can)}
function audioBuild(ctx){
  if(AU.master){try{AU.master.disconnect()}catch(e){}}
  for(const k in AU)if(k!=='tun')AU[k]=null;AU.ctx=ctx;
  try{AU.job=audioJob(ctx)}catch(e){console.warn('weather audio',e);AU.job=null}}
function audioStep(budget){if(!AU.job)return;const t0=performance.now();
  try{while(performance.now()-t0<budget){if(AU.job.next().done){AU.job=null;break}}}catch(e){console.warn('weather audio',e);AU.job=null;AU.master=null}}
function audioWire(ctx,noise,pat,can){
  try{
    const t=ctx.currentTime,mk=(buf,rate)=>{const s=ctx.createBufferSource();s.buffer=buf;s.loop=true;s.playbackRate.value=rate||1;return s};
    AU.master=ctx.createGain();AU.master.gain.value=0;AU.master.connect(ctx.destination);
    AU.noise=noise;ST.firstAud=true;
    // bed: broadband hiss of distant rain (low-passed harder under cover) + low body
    AU.bed=mk(AU.noise,1);AU.bedF=ctx.createBiquadFilter();AU.bedF.type='lowpass';AU.bedF.frequency.value=5200;AU.bedF.Q.value=.3;
    const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=260;
    AU.bedG=ctx.createGain();AU.bedG.gain.value=0;AU.bed.connect(hp).connect(AU.bedF).connect(AU.bedG).connect(AU.master);
    AU.body=mk(AU.noise,.37);const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=320;AU.bodyG=ctx.createGain();AU.bodyG.gain.value=0;
    AU.body.connect(lp).connect(AU.bodyG).connect(AU.master);
    // close patter (drops hitting the ground around you), only in the open
    AU.pat=mk(pat,1);AU.patF=ctx.createBiquadFilter();AU.patF.type='highpass';AU.patF.frequency.value=700;AU.patG=ctx.createGain();AU.patG.gain.value=0;
    AU.pat.connect(AU.patF).connect(AU.patG).connect(AU.master);
    // canopy patter (metallic ticks on the frame's hull and glass)
    AU.can=mk(can,1);AU.canG=ctx.createGain();AU.canG.gain.value=0;AU.can.connect(AU.canG).connect(AU.master);
    for(const s of[AU.bed,AU.body,AU.pat,AU.can])s.start(t,Math.random()*2);
  }catch(e){console.warn('weather audio',e);AU.master=null}}
function setP(p,v,tc){const now=AU.ctx.currentTime;try{p.cancelScheduledValues(now);p.setTargetAtTime(v,now,tc)}catch(e){}}
const THC=new Float32Array(96); // thunder gain curve (copied by setValueCurveAtTime, so one buffer serves every strike)
function thunder(dist){ // dist 0 (close) .. 1 (far)
  const ctx=AU.ctx;if(!ctx||!AU.master||!AU.noise)return;
  try{const t=ctx.currentTime,dur=4+Math.random()*3+dist*2,close=dist<.3;
    const s=ctx.createBufferSource();s.buffer=AU.noise;s.playbackRate.value=.28+Math.random()*.12;
    const f=ctx.createBiquadFilter();f.type='lowpass';f.Q.value=.7;f.frequency.setValueAtTime(close?1600:520-dist*250,t);f.frequency.exponentialRampToValueAtTime(90,t+dur);
    const g=ctx.createGain(),N=96,cv=THC,pk=(1-dist*.65)*.9;
    for(let i=0;i<N;i++){const u=i/(N-1),env=Math.min(1,u*(close?40:9))*Math.exp(-u*3.2),rum=.55+.45*Math.sin(u*31+Math.random()*.6)*Math.sin(u*13.7);cv[i]=pk*env*rum*(.7+Math.random()*.3)}
    cv[N-1]=0;g.gain.setValueAtTime(0,t);g.gain.setValueCurveAtTime(cv,t+.01,dur);
    s.connect(f).connect(g).connect(AU.master);s.start(t,Math.random()*2,dur+.1);
    if(close){const c=ctx.createBufferSource();c.buffer=AU.noise;c.playbackRate.value=1.4;const hf=ctx.createBiquadFilter();hf.type='highpass';hf.frequency.value=900;
      const cg=ctx.createGain();cg.gain.setValueAtTime(.0001,t);cg.gain.exponentialRampToValueAtTime(.55*(1-dist),t+.012);cg.gain.exponentialRampToValueAtTime(.001,t+.35);
      c.connect(hf).connect(cg).connect(AU.master);c.start(t,Math.random(),.4)}
  }catch(e){}}

/* ============================== lightning ============================== */
const LG={runT:0,next:30,t:-1,dist:.5,pulse:new Float32Array(12),n:0,thunderIn:-1,thunderD:.5,az:0,seed:0};
function strike(dist,az){LG.t=0;LG.dist=dist==null?Math.random():clamp(dist,0,1);LG.az=az==null?Math.random()*TAU:az;LG.seed=Math.floor(Math.random()*997);
  const P=LG.pulse,n=2+Math.floor(Math.random()*3);let t=0;LG.n=n;
  for(let i=0;i<n;i++){P[i*3]=t;P[i*3+1]=(i===0?1:.45+Math.random()*.55)*(1-LG.dist*.55);P[i*3+2]=.05+Math.random()*.07;t+=.07+Math.random()*.16}
  LG.thunderIn=.4+LG.dist*8.5+Math.random()*.8;LG.thunderD=LG.dist;emit('strike')}
W.strike=function(dist,az){strike(dist,az);return W};
function lightEnv(){if(LG.t<0)return 0;let v=0;const P=LG.pulse;
  for(let i=0;i<LG.n;i++){const dt=LG.t-P[i*3];if(dt<0)continue;const a=P[i*3+1],tau=P[i*3+2];v=Math.max(v,dt<.012?a*dt/.012:a*Math.exp(-(dt-.012)/tau))}
  return v}

/* ============================== init ============================== */
let SC=null,CAM=null,RN=null,RAINM=null,SPLM=null,SHM=null,HEMI=null,VMH=null,inited=false;
const Q={n:1,spl:1,sheets:true};
function applyQ(q){const lv=q&&q.level!=null?q.level:2;Q.n=[.42,.68,1,1.3][lv]||1;Q.spl=[.35,.6,1,1.3][lv]||1;Q.sheets=lv>=1}
W.init=function(o){
  const t0=performance.now();
  SC=o.scene;CAM=o.camera;RN=o.renderer;
  buildHeight(o.boxes||[]);const th=performance.now();
  buildLight(o.city||WB.city);const tl=performance.now();
  RAINM=buildRain();SPLM=buildSplash();SHM=buildSheets();CAN=buildCanopy();
  SC.add(RAINM);SC.add(SPLM);SC.add(SHM);
  HEMI=WB.gfx&&WB.gfx.hemi||null;
  const H=o.vmHandles||(WB.vm&&WB.vm.handles&&WB.vm.handles());if(H)attachCanopy(H);VMH=H||null;
  applyQ(WB.Q);if(WB.Q&&WB.Q.on)WB.Q.on.push(applyQ);
  // start at the target: no 20 s dry-to-wet ramp on load
  const S=o.S||{};const on=(S.wx||W.DEF.wx)!=='clear',k=on?amt(S):0;
  ST.on=on;ST.k=k;W.rain=k;W.wet=wetTarget(on,k);U.uRain.value=W.rain;U.uWet.value=W.wet;
  inited=true;
  W.stats={ms:+(performance.now()-t0).toFixed(1),heightMs:+(th-t0).toFixed(1),lightMs:+(tl-th).toFixed(1),drops:NMAX,splashes:SMAX};
  return W};
// chained late hook: re-attach the canopy rain if the viewmodel is (re)built after init
if(WB.vm){const prev=WB.vm.onBuild;WB.vm.onBuild=function(H,k){if(prev)prev(H,k);VMH=H;attachCanopy(H)}}

/* ============================== per frame ============================== */
const ST={on:true,k:.8,ts:1,time:0,tS:0,canT:0,fall:new Float64Array(4),wox:0,woz:0,sFall:0,gx:0,gz:0,velS:new THREE.Vector3(),prev:new THREE.Vector3(),hasPrev:false,
  open:1,canSm:0,flowS:new THREE.Vector2(0,-1),hemiAdd:0,vmHemiAdd:0,audT:0,firstAud:true,lastState:''};
// light boost on top of whatever base another module sets (a value we did not write = a new base)
const BH={base:0,add:0,w:NaN},BV={base:0,add:0,w:NaN};
function boost(l,add,r){r.base=l.intensity!==r.w?l.intensity:l.intensity-r.add;l.intensity=r.base+add;r.add=add;r.w=l.intensity}
const _v=new THREE.Vector3(),_f=new THREE.Vector3(),_res=new THREE.Vector2();
W._dbg={AU,ST,LG}; // internals, for dev tests only
// ---- targets the rain keeps clear of: the game's enemies (info.enemies) plus W.targets, which other code (e.g. multiplayer) may
// fill with objects {pos:Vector3, h?, rad?} or plain Vector3s for other players. The NTG nearest ones in front of the camera are
// sent to the shaders, which fade every streak, splash and sheet texel that lies between the camera and a target.
W.targets=[];
const TGx=new Float32Array(NTG),TGy=new Float32Array(NTG),TGz=new Float32Array(NTG),TGr=new Float32Array(NTG),TGd=new Float32Array(NTG);let TGn=0;
function tgAdd(x,y,z,r,cp){const dx=x-cp.x,dy=y-cp.y,dz=z-cp.z,d=Math.sqrt(dx*dx+dy*dy+dz*dz);if(d>320||dx*_f.x+dz*_f.z<-r-2)return;
  let i=TGn;if(TGn<NTG)TGn++;else{i=0;for(let k=1;k<NTG;k++)if(TGd[k]>TGd[i])i=k;if(d>=TGd[i])return}
  TGx[i]=x;TGy[i]=y;TGz[i]=z;TGr[i]=r;TGd[i]=d}
function tgList(L,cp){if(!L)return;for(let i=0;i<L.length;i++){const e=L[i];if(!e||e.dead)continue;const p=e.pos||e;if(!p||p.x==null)continue;
  const h=e.h||1.8,dr=e.type==='drone';tgAdd(p.x,p.y+(dr?h*.2:h*.55),p.z,Math.max(e.rad||1,h*.6)+.35,cp)}}
// rain at any intensity means a fully wet, overcast world (the reflections and the deck are the payoff; a partly wet world let
// the clear sky's sun glow and flare through at the lighter default intensity)
function wetTarget(on,k){return on?1:0}
W.reset=function(){LG.runT=0;LG.next=20+5+Math.random()*45;LG.t=-1;LG.thunderIn=-1;W.lightning=0;ST.hasPrev=false;ST.canSm=0;ST.velS.set(0,0,0)};
// info (one persistent object, filled by the game each frame): {S, state, ts, vel, inMech, frame, ac}
W.update=function(dt,camera,info){
  if(!inited)return;camera=camera||CAM;info=info||{};
  const S=info.S||{},state=info.state||'play',ts=info.ts==null?1:info.ts,play=state==='play';
  // settings -> targets
  const on=(S.wx||'rain')!=='clear',k=amt(S);
  if(on!==ST.on||Math.abs(k-ST.k)>1e-4){ST.on=on;ST.k=k;emit('change')}
  const tgt=on?k:0;W.rain+=clamp(tgt-W.rain,-dt/1.5,dt/1.5);
  const wt=wetTarget(on,k);W.wet+=clamp(wt-W.wet,-dt/20,dt/20);
  const rain=W.rain,sdt=dt*ts;
  ST.time+=sdt;ST.tS=(ST.tS+sdt)%3600;ST.canT=(ST.canT+(state==='paused'?0:dt))%3600;U.uTime.value=ST.tS;
  // wind: slow drift + gusts
  const T=ST.time,wa=.62+.45*Math.sin(T*.011)+.2*Math.sin(T*.047+1.3),gust=.75+.25*Math.sin(T*.21)*Math.sin(T*.083+.7),ws=(1.4+1.1*Math.sin(T*.031+2.1)*.5+1.1*.5)*gust;
  W.wind.set(Math.cos(wa)*ws,Math.sin(wa)*ws);
  // camera velocity: the player's / frame's when playing (no shake), else from the camera path (cuts ignored)
  const cp=camera.position;
  if(play&&info.vel)_v.copy(info.vel);
  else{if(ST.hasPrev&&dt>0){_v.subVectors(cp,ST.prev).divideScalar(dt);if(_v.lengthSq()>3600)_v.set(0,0,0)}else _v.set(0,0,0)}
  ST.prev.copy(cp);ST.hasPrev=true;
  if(ts>0)ST.velS.lerp(_v,Math.min(1,dt*14));
  // integrate fall + wind offsets (wrapped: every box size divides WRAP)
  const spd=10.5;for(let i=0;i<4;i++)ST.fall[i]=(ST.fall[i]+spd*CLS[i]*sdt)%WRAP;
  ST.wox=(ST.wox+W.wind.x*sdt)%WRAP;ST.woz=(ST.woz+W.wind.y*sdt)%WRAP;ST.sFall=(ST.sFall+spd*.95*sdt)%WRAP;ST.gx=(ST.gx-W.wind.x*sdt*1.6)%4400;ST.gz=(ST.gz-W.wind.y*sdt*1.6)%4400;
  // how open the sky is over the camera (cover test on the height map, 5 taps)
  {const x=cp.x,z=cp.z,y=cp.y+.15;let o=0;o+=W.heightAt(x,z)<=y?.4:0;o+=W.heightAt(x+1.6,z)<=y?.15:0;o+=W.heightAt(x-1.6,z)<=y?.15:0;o+=W.heightAt(x,z+1.6)<=y?.15:0;o+=W.heightAt(x,z-1.6)<=y?.15:0;
    ST.open+=(o-ST.open)*Math.min(1,dt*3);W.open=ST.open}
  // lightning (only in a run, never in its first 20 s; paused = frozen)
  if(play&&ts>0){LG.runT+=dt;if(LG.t<0&&LG.runT>=Math.max(20,LG.next)){if(rain>.3)strike();LG.next=LG.runT+25+Math.random()*45}}
  if(LG.t>=0&&state!=='paused'){LG.t+=dt;if(LG.t>1.6&&LG.thunderIn<0)LG.t=-1}
  if(LG.thunderIn>=0&&state!=='paused'){LG.thunderIn-=dt;if(LG.thunderIn<0){LG.thunderIn=-1;if(ST.on)thunder(LG.thunderD)}}
  const L=lightEnv()*sstep(0,.3,rain);W.lightning=L;U.uLightning.value=L;
  if(L>.02&&WB.gfx&&WB.gfx.flash)WB.gfx.flash(L*.55);
  // hemisphere boost (additive on whatever the base is, so it never fights another module)
  if(HEMI)boost(HEMI,L*1.1,BH);
  const vh=VMH&&VMH.lights&&VMH.lights.hemi;if(vh)boost(vh,L*.9,BV);
  U.uRain.value=rain;U.uWet.value=W.wet;
  // ---- shared world uniforms
  UW.uCam.value.copy(cp);
  camera.getWorldDirection(_f);_f.y=0;if(_f.lengthSq()<1e-6)_f.set(0,0,-1);_f.normalize();UW.uFwd.value.set(_f.x,_f.z);
  UW.uVel.value.copy(ST.velS);UW.uWetE.value=W.wet;
  TGn=0;tgList(info.enemies,cp);tgList(W.targets,cp);
  {const T=UW.uTgt.value;for(let i=0;i<NTG;i++)if(i<TGn)T[i].set(TGx[i],TGy[i],TGz[i],TGr[i]);else T[i].set(0,0,0,0);UW.uTgtN.value=TGn}
  const sz=WB.gfx&&WB.gfx.state&&WB.gfx.state.size;if(sz)UW.uRes.value.set(sz[0],sz[1]);else if(RN){RN.getDrawingBufferSize(_res);UW.uRes.value.copy(_res)}
  if(SC&&SC.fog){UW.uFogCol.value.copy(SC.fog.color);const F=WB.gfx&&WB.gfx.fog;UW.uFogP.value.set(SC.fog.near<1?SC.fog.near:.0032,SC.fog.far<1?SC.fog.far:.02,F?F.start:4,F?F.base:.0004)}
  if(HEMI){const hk=BH.base;UW.uAmb.value.copy(HEMI.color).multiplyScalar(hk*.22);UW.uSkyTop.value.copy(HEMI.color).multiplyScalar(hk*.3)}
  const fr=info.frame;
  if(fr&&!info.inMech&&!fr.dropping&&fr.pos)UW.uDyn.value.set(fr.pos.x,fr.pos.y+(fr.h||6.2)-.5,fr.pos.z,1.45);
  else if(info.inMech&&fr&&fr.pos)UW.uDyn.value.set(fr.pos.x,fr.pos.y+(fr.h||6.2)-.3,fr.pos.z,1.05);
  else UW.uDyn.value.set(0,0,0,0);
  // ---- rain
  const vis=rain>.003;
  const lit=L>.02&&LG.dist<.85;
  RAINM.visible=SPLM.visible=vis;SHM.visible=vis&&(Q.sheets||lit);
  if(vis){
    const ru=RAINM.material.uniforms,n=Math.min(NMAX,Math.round(NMAX/1.3*Q.n*(.25+.75*rain)));RAINM.geometry.setDrawRange(0,n*6);
    ru.uWOff.value.set(ST.wox,0,ST.woz);ru.uFall.value.set(ST.fall[0],ST.fall[1],ST.fall[2],ST.fall[3]);ru.uSpeed.value=spd;
    ru.uExpo.value=.028*(.4+.6*Math.min(1,ts*1.5+.1));ru.uK.value=.55+.45*rain;
    const su=SPLM.material.uniforms;su.uTS.value=ST.tS;SPLM.geometry.instanceCount=Math.min(SMAX,Math.round(SMAX/1.3*Q.spl*rain*.45));su.uRainA.value=.6+.4*rain;
    const hu=SHM.material.uniforms;hu.uSFall.value=ST.sFall;hu.uGOff.value.set(ST.gx,ST.gz);hu.uSheetA.value=.75*rain;
    hu.uSlant.value=clamp(-(W.wind.x*_f.z-W.wind.y*_f.x)*.02,-.25,.25);
    hu.uBoltA.value=lit?L:0;const s0=Q.sheets?0:SHM.userData.sheetIdx;SHM.geometry.setDrawRange(s0,(lit?SHM.userData.allIdx:SHM.userData.sheetIdx)-s0);
    if(lit){hu.uBolt.value.set(LG.az,420+LG.dist*250,LG.seed,0)}
  }
  // ---- canopy (in the frame)
  if(CAN){const cu=CAN.material.uniforms,inM=!!info.inMech;
    ST.canSm+=(((inM?1:0)*rain*(.15+.85*ST.open))-ST.canSm)*Math.min(1,dt*(ST.canSm<.01?3:.5));
    cu.uCan.value=ST.canSm;cu.uT.value=ST.canT;CAN.visible=ST.canSm>.004;
    const v=ST.velS,fwd=v.x*_f.x+v.z*_f.z,lat=v.x*-_f.z+v.z*_f.x,up=v.y;
    // drops run down (gravity), up and outward with forward speed, sideways with strafing, hard down when the jets lift the frame
    _res.set(-lat*.06,-1-Math.max(0,up)*.15+Math.max(0,fwd)*.09);ST.flowS.lerp(_res,Math.min(1,dt*3));cu.uFlow.value.copy(ST.flowS);
    cu.uRad.value=clamp(fwd*.12,0,2.5);cu.uRun.value=clamp(.15+Math.hypot(fwd,lat,up)*.05,0,1);
    const sx=canHost&&canHost.cockShell?canHost.cockShell.scale.x:1;cu.uSx.value=sx;
    cu.uCol.value.copy(UW.uFogCol.value).multiplyScalar(1.6).add(UW.uAmb.value);cu.uHi.value.copy(UW.uSkyTop.value).multiplyScalar(6).addScalar(.18)}
  // ---- audio (10 Hz parameter updates; lazily on the game's AudioContext)
  if(AU.job)audioStep(1);
  ST.audT-=dt;if(ST.audT<=0){ST.audT=.1;audioTick(info,state,rain)}
};
function audioTick(info,state,rain){
  const ctx=info.ac;if(!ctx)return;if(AU.ctx!==ctx)audioBuild(ctx);if(!AU.master)return;
  const vol=info.S&&info.S.vol!=null?+info.S.vol:.8,sk=state==='play'?1:state==='paused'?.22:.5;
  const tc=ST.firstAud?.8:.25;ST.firstAud=false;
  setP(AU.master.gain,vol*sk*sstep(0,.12,rain),tc);
  const T=ST.time,var1=.82+.18*Math.sin(T*.37)*Math.sin(T*.13+1.1),open=ST.open,inM=!!info.inMech;
  setP(AU.bedG.gain,.15*Math.pow(rain,.7)*var1*(inM?.65:1),.4);
  setP(AU.bedF.frequency,state==='paused'?900:900+4300*open*(inM?.6:1),.3);
  setP(AU.bodyG.gain,.11*rain*(1.25-.35*open),.4);
  setP(AU.patG.gain,.2*rain*open*(inM?.25:1)*(.85+.15*var1),.3);
  setP(AU.canG.gain,.21*rain*(inM?1:0)*(.3+.7*open),.3)}
})();
