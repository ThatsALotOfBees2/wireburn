/* Wireburn FX: particles, explosions, impacts, projectiles, decals, debris and movement effects.
   Draw calls: one sorted particle batch (premultiplied alpha, so additive fire/sparks and alpha smoke share it),
   one ribbon batch (trails, tracers, grapple cable), one decal batch, instanced debris, instanced rocket bodies
   (enemy + player paint), the grapple hook head. Each one is hidden while empty.
   A fixed pool of 3 point lights (intensity 0 when idle) carries explosion / muzzle / projectile light.
   Steady state allocates nothing: everything lives in preallocated typed arrays.
   Public API: WB.fx (see dev/NOTES-fx.md). */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const FX=WB.fx={};
const V3=THREE.Vector3,PAL=WB.PAL;
const rand=Math.random,R=(a,b)=>a+rand()*(b-a),clamp=(v,a,b)=>v<a?a:v>b?b:v;
const Qp=()=>{const q=WB.Q;return q&&q.particles!=null?q.particles:1};
const QL=()=>{const q=WB.Q;return q&&q.level!=null?q.level:2};
const cnt=n=>{const v=n*Qp();return Math.max(v>=1?1:0,Math.round(v))};
const TAU=Math.PI*2;

/* grapple line stand-in: game code toggles .visible; the cable is drawn here */
FX.cable={visible:false};
FX.ts=1;            // time scale (0 in hitstop/pause, .3 in slow-mo); set by the frame hook
FX.cableFrom=null;  // optional fn(outV3) giving the launcher world position (viewmodel module)

/* ================================================================== atlas ===
   1024x1024, 4x4 tiles of 256. Data texture (linear): per tile the channels mean different things.
   0-3 smoke puffs  RG normal, B dissolve noise, A density     4-6 fireballs  A mask, B temperature
   7 soft puff      RG normal, B noise, A density              8 glow  9 spark  10 flare star  11 ring
   12 beam          13 bullet hole  14 scorch  15 cracks       (decals: A coverage, R dust/chip tint, B heat)
   Built off the critical path: init() hands the materials a 1x1 placeholder (programs compile without the
   contents), then the generator below fills the real atlas a few tiles at a time in idle callbacks after the
   first frame (or one step per frame if idle time never comes) and uploads it once. */
const AT=1024,CE=256;
const T_SMOKE=0,T_FIRE=4,T_PUFF=7,T_GLOW=8,T_SPARK=9,T_FLARE=10,T_RING=11,T_BEAM=12,T_HOLE=13,T_SCORCH=14,T_CRACK=15;
function* atlasSteps(data){
  const lat=new Float32Array(64*64),rr=WB.T.rng(911);for(let i=0;i<lat.length;i++)lat[i]=rr();
  const vn=(x,y)=>{const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
    const x0=xi&63,x1=(xi+1)&63,y0=(yi&63)*64,y1=((yi+1)&63)*64,a=lat[y0+x0],b=lat[y0+x1],c=lat[y1+x0],d=lat[y1+x1];
    return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v};
  const fbm=(x,y,o)=>{let s=0,a=.5,n=0;for(let i=0;i<o;i++){s+=a*vn(x,y);n+=a;a*=.5;x=x*2.03+17.17;y=y*2.03+5.31}return s/n};
  const ss=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
  const H=new Float32Array(CE*CE),A=new Float32Array(CE*CE),B=new Float32Array(CE*CE),C=new Float32Array(CE*CE);
  // write a tile from fields: normal from H (strength k) unless flat, A, B, R=C
  const write=(tile,k,useC)=>{const cx=tile&3,cy=tile>>2;
    for(let y=0;y<CE;y++)for(let x=0;x<CE;x++){const i=y*CE+x,o=((cy*CE+y)*AT+cx*CE+x)*4;
      let r=.5,g=.5;if(k){const l=H[y*CE+Math.max(0,x-1)],rt=H[y*CE+Math.min(CE-1,x+1)],dn=H[Math.max(0,y-1)*CE+x],up=H[Math.min(CE-1,y+1)*CE+x];
        let nx=(l-rt)*k,ny=(dn-up)*k;const L=Math.hypot(nx,ny,1);r=nx/L*.5+.5;g=ny/L*.5+.5}
      data[o]=(useC?C[i]:r)*255;data[o+1]=g*255;data[o+2]=clamp(B[i],0,1)*255;data[o+3]=clamp(A[i],0,1)*255}};
  // field pass over a tile, yielding every 32 rows so one idle-time step stays a few ms
  const each=function*(f){for(let y=0;y<CE;y++){for(let x=0;x<CE;x++){const u=(x+.5)/CE,v=(y+.5)/CE,dx=u*2-1,dy=v*2-1;f(y*CE+x,u,v,dx,dy,Math.hypot(dx,dy))}if((y&15)===15)yield}};// 16-row steps: each idle slice stays under ~8 ms
  // smoke puffs and fireballs: a union of sphere lobes (cauliflower billows) with analytic normals,
  // a soft noisy rim and a low-frequency noise channel for dissolving
  const NX=new Float32Array(CE*CE),NY=new Float32Array(CE*CE),NZ=new Float32Array(CE*CE),Qb=new Float32Array(CE*CE);
  const lobes=(seed,n,spread,r0,r1)=>{const rg=WB.T.rng(seed),L=[];for(let i=0;i<n;i++){const a=rg()*TAU,d=Math.pow(rg(),.75)*spread,r=r0+(r1-r0)*rg()*(1-d*.9);L.push([Math.cos(a)*d,Math.sin(a)*d,r])}return L};
  // soft union of the lobes: normals blended with weights h^6 so creases stay soft
  const lobeField=function*(L,ox,oy,nf){yield* each((i,u,v,dx,dy)=>{let bq=0,sw=0,bx=0,by=0,bz=0;
    for(let k=0;k<L.length;k++){const l=L[k],ex=dx-l[0],ey=dy-l[1],q=1-(ex*ex+ey*ey)/(l[2]*l[2]);if(q>0){const sq=Math.sqrt(q),h=l[2]*sq,w=Math.pow(h,6)+1e-12;if(q>bq)bq=q;sw+=w;bx+=w*ex/l[2];by+=w*ey/l[2];bz+=w*sq}}
    Qb[i]=bq;if(sw>0){NX[i]=bx/sw;NY[i]=by/sw;NZ[i]=bz/sw}else{NX[i]=dx;NY[i]=dy;NZ[i]=.2}H[i]=fbm(u*nf+ox,v*nf+oy,4)})};
  const writeLobed=(tile,bump)=>{const cx=tile&3,cy=tile>>2;
    for(let y=0;y<CE;y++)for(let x=0;x<CE;x++){const i=y*CE+x,o=((cy*CE+y)*AT+cx*CE+x)*4;
      const gx=(H[y*CE+Math.max(0,x-1)]-H[y*CE+Math.min(CE-1,x+1)])*bump,gy=(H[Math.max(0,y-1)*CE+x]-H[Math.min(CE-1,y+1)*CE+x])*bump;
      let nx=NX[i]+gx,ny=NY[i]+gy,nz=NZ[i]+.15;const L=Math.hypot(nx,ny,nz)||1;
      data[o]=(nx/L*.5+.5)*255;data[o+1]=(ny/L*.5+.5)*255;data[o+2]=clamp(B[i],0,1)*255;data[o+3]=clamp(A[i],0,1)*255}};
  yield;
  for(let t=0;t<4;t++){const ox=t*7.3+1,oy=t*3.1+2;
    yield* lobeField(lobes(300+t*17,9+t,.4,.24,.44),ox,oy,4.5);
    yield* each((i,u,v,dx,dy,r)=>{const n=H[i],m=fbm(u*9+oy,v*9+ox,3);A[i]=ss(0,.32,Qb[i]*.9+(n-.5)*.55+(m-.5)*.22)*(.68+.42*m)*ss(1,.88,r);B[i]=fbm(u*2.6+oy,v*2.6+ox,3)});
    writeLobed(T_SMOKE+t,30);yield}
  for(let t=0;t<3;t++){const ox=t*5.7+30,oy=t*2.9+11;
    yield* each((i,u,v,dx,dy,r)=>{const wx=fbm(u*3+ox,v*3+oy,3),wy=fbm(u*3+oy+5,v*3+ox+9,3);
      const n=fbm(u*4+wx*1.6+ox,v*4+wy*1.6+oy,4),f=1-Math.abs(fbm(u*7+wx*2.2,v*7+wy*2.2,4)*2-1);
      const shape=1-r/(.42+.62*n);
      A[i]=ss(0,.22,shape)*(.6+.5*f)*ss(1,.9,r);B[i]=clamp(shape*1.5,0,1)*(.3+.8*f*f)});
    write(T_FIRE+t,0,false);yield}
  // soft puff (dust, steam)
  yield* each((i,u,v,dx,dy,r)=>{const n=fbm(u*4+3,v*4+8,4);A[i]=Math.exp(-r*r*3.2)*(.65+.5*n)*ss(1,.8,r);H[i]=Math.sqrt(Math.max(0,1-r*r))*.8+.3*n;B[i]=fbm(u*6+1,v*6+4,3)});
  write(T_PUFF,30,false);yield;
  // glow
  yield* each((i,u,v,dx,dy,r)=>{A[i]=(Math.exp(-r*r*30)*.62+Math.exp(-r*r*5.5)*.38)*ss(1,.7,r);B[i]=0});write(T_GLOW,0,false);
  // spark streak, head at +u
  yield* each((i,u,v,dx,dy,r)=>{A[i]=Math.exp(-dy*dy*38)*ss(1,.55,Math.abs(dx))*(.45+.55*ss(-1,.8,dx));B[i]=0});write(T_SPARK,0,false);yield;
  // flare star
  yield* each((i,u,v,dx,dy,r)=>{const ax=Math.abs(dx),ay=Math.abs(dy),d1=Math.abs(dx+dy)*.7071,d2=Math.abs(dx-dy)*.7071;
    const rays=Math.exp(-ay*55)*Math.pow(Math.max(0,1-ax),2.2)+Math.exp(-ax*55)*Math.pow(Math.max(0,1-ay),2.2)*.8+
      (Math.exp(-d1*80)*Math.pow(Math.max(0,1-d2*1.5),3)+Math.exp(-d2*80)*Math.pow(Math.max(0,1-d1*1.5),3))*.35;
    A[i]=clamp(Math.exp(-r*r*45)+Math.exp(-r*r*9)*.25+rays,0,1)*ss(1,.9,r);B[i]=0});write(T_FLARE,0,false);
  // shockwave ring (B = breakup noise)
  yield* each((i,u,v,dx,dy,r)=>{A[i]=(Math.exp(-Math.pow((r-.8)/.07,2))*.95+(r<.8?ss(.25,.8,r)*.32:0))*ss(1,.93,r);B[i]=fbm(u*7+2,v*7+9,4)});write(T_RING,0,false);yield;
  // beam: gaussian across v, soft caps along u
  yield* each((i,u,v,dx,dy,r)=>{A[i]=(Math.exp(-dy*dy*90)*.75+Math.exp(-dy*dy*9)*.25)*ss(0,.1,u)*ss(1,.9,u);B[i]=0});write(T_BEAM,0,false);
  // bullet hole: dark crater with a hot rim (B), chipped light lip and a light-grey dust ring (R)
  yield* each((i,u,v,dx,dy,r)=>{const n=fbm(u*9+5,v*9+1,4),th=Math.atan2(dy,dx);let ck=0;
    for(let c=0;c<7;c++){const a=c*.897+1.3*Math.sin(c*3.1),da=Math.abs(Math.atan2(Math.sin(th-a-.25*(n-.5)),Math.cos(th-a)))*r;ck=Math.max(ck,Math.exp(-da*da*1600)*ss(.6,.18,r+(c%3)*.08))}
    const hole=ss(.22,.14,r+(n-.5)*.05),crater=ss(.44,.2,r+(n-.5)*.14),soot=Math.exp(-r*r*6)*.42*(.55+.6*n);
    const dust=Math.exp(-Math.pow((r-.64-(n-.5)*.14)/.12,2))*(.45+.55*n),lip=ss(.06,0,Math.abs(r-.25-(n-.5)*.1))*(1-hole);
    A[i]=Math.max(hole*.97,crater*.88,ck*.85,soot,dust*.5,lip*.7)*ss(1,.82,r);
    C[i]=Math.max(lip*.85,dust*(1-crater));
    B[i]=Math.exp(-Math.pow((r-.22)/.07,2))*(.6+.4*n)+ss(.22,.1,r)*.35});write(T_HOLE,0,true);yield;
  // scorch
  yield* each((i,u,v,dx,dy,r)=>{const n=fbm(u*4+7,v*4+3,5),n2=fbm(u*13+1,v*13+6,4),th=Math.atan2(dy,dx),an=fbm(Math.cos(th)*2.2+6,Math.sin(th)*2.2+6,4);
    A[i]=ss(.95,.2,r/(.62+.4*an)+(n-.5)*.4)*(.55+.5*n2)*ss(1,.85,r);C[i]=n2*.1;
    B[i]=ss(.6,.78,n2)*ss(.55,.05,r)});write(T_SCORCH,0,true);yield;
  // radial cracks (slam / heavy landing): bold branching cracks over a dark crushed crater and a soot halo,
  // B = heat glowing along the cracks
  yield* each((i,u,v,dx,dy,r)=>{const n=fbm(u*8+2,v*8+2,4),th=Math.atan2(dy,dx);let ck=0;
    for(let c=0;c<11;c++){const a=c*.571+.4*Math.sin(c*7.3),w=a+.35*(fbm(r*3+c*5,c*1.7,3)-.5),da=Math.abs(Math.atan2(Math.sin(th-w),Math.cos(th-w)))*r;
      const width=.011+.026*(1-r);ck=Math.max(ck,ss(width,width*.25,da)*ss(.9+.1*Math.sin(c*2.3),.3,r))}
    const crater=ss(.34,.1,r+(n-.5)*.12),soot=Math.exp(-r*r*4)*.5*(.6+.5*n);
    A[i]=Math.max(ck,crater*.9,soot)*ss(1,.88,r);C[i]=crater*.25*n;B[i]=Math.max(ck*ss(.95,.15,r),crater*.45)});write(T_CRACK,0,true)}

/* ================================================================ shaders === */
// Fog: matches the gfx module's height + aerial-perspective fog when WB.gfx is present (FX_GFX define, set once at
// init; its scene.fog near/far carry density and falloff, not distances), else plain three.js Fog / FogExp2.
// Per vertex: fog amount vFog and fog colour vFogC (sun-side haze in gfx mode).
const FOG_V=`uniform vec3 uFogP; uniform vec4 uFogH; uniform vec3 uFogC; varying float vFog; varying vec3 vFogC;
void fxFog(vec3 wp,float depth){
  vec3 rel=wp-cameraPosition;
#ifdef FX_GFX
  float dist=max(length(rel)-uFogH.z,0.),h=uFogH.y*rel.y,k=abs(h)>1e-4?(1.-exp(-h))/h:1.;
  vFog=1.-exp(-(uFogH.x*exp(-uFogH.y*cameraPosition.y)*k*dist+uFogH.w*dist));
  vFog=min(vFog,mix(.72,1.,smoothstep(180.,650.,length(rel))));// gfx's play-range cap: ~28% of the contrast survives inside ~180 m
  float lit=max(smoothstep(4.,70.,cameraPosition.y+rel.y*.5),smoothstep(120.,520.,length(rel)));
  vFogC=gfxHaze(normalize(rel),uFogC)*mix(.55,1.,lit);
#else
  vFog=uFogP.z>0.?1.-exp(-uFogP.z*uFogP.z*depth*depth):smoothstep(uFogP.x,uFogP.y,depth);vFogC=uFogC;
#endif
}`;
const OUT_F=`#include <tonemapping_fragment>
#include <encodings_fragment>`;
const PV=`attribute vec3 iPos; attribute vec3 iU; attribute vec3 iV; attribute vec4 iCol; attribute vec4 iA;
uniform vec3 uSun;
varying vec2 vUv; varying vec2 vQ; varying vec4 vCol; varying vec3 vA; varying vec3 vL; varying float vSeed;
${FOG_V}
void main(){
  vec3 wp=iPos+position.x*iU+position.y*iV;
  vec4 mv=viewMatrix*vec4(wp,1.);
  gl_Position=projectionMatrix*mv;
  float tile=floor(iA.x);vSeed=fract(iA.x)*10.;float isFlat=step(15.5,tile);tile-=16.*isFlat;
  vec2 cell=vec2(mod(tile,4.),floor(tile*.25));
  vQ=position.xy;
  vUv=(cell+(position.xy*.5+.5)*.992+.004)*.25;
  float d=-mv.z;
  // near-camera fade: by vertex depth, and by centre depth scaled with the particle's extent
  float dc=-(viewMatrix*vec4(iPos,1.)).z,ext=max(length(iU),length(iV));
  vCol=iCol;vCol.a*=smoothstep(.12,.9,d)*(isFlat>.5?1.:smoothstep(.1,.3+ext*.9,dc));
  vA=iA.yzw;
  vec3 ux=normalize(iU),vy=normalize(iV),nz=normalize(cameraPosition-wp);
  vL=vec3(dot(uSun,ux),dot(uSun,vy),dot(uSun,nz));
  fxFog(wp,d);
}`;
const PF=`uniform sampler2D uTex; uniform vec3 uSunC; uniform vec3 uAmb; uniform vec3 uFogC; uniform float uTime; uniform float uSunV;
varying vec2 vUv; varying vec2 vQ; varying vec4 vCol; varying vec3 vA; varying vec3 vL; varying float vSeed; varying float vFog; varying vec3 vFogC;
vec3 fireRamp(float t){
  vec3 c=mix(vec3(.05,.008,.004),vec3(.9,.12,.02),smoothstep(.0,.3,t));
  c=mix(c,vec3(2.6,.62,.1),smoothstep(.25,.55,t));
  c=mix(c,vec3(4.,1.8,.45),smoothstep(.5,.8,t));
  return mix(c,vec3(5.,3.8,2.2),smoothstep(.8,1.,t));}
void main(){
  vec4 c;float kind=vA.x;
  if(kind<.5){
    float m=texture2D(uTex,vUv).a;
    c=vec4(vCol.rgb*(m*vCol.a),0.);
  }else if(kind<1.5){
    float h=vA.y;
    // domain warp, damped toward the quad edge so it never drags the mask onto the quad border (hard straight cuts)
    float qr=length(vQ);
    vec2 w=vec2(sin(vQ.y*4.1+uTime*5.3+vSeed),cos(vQ.x*3.7-uTime*4.6+vSeed*1.7))*.022*smoothstep(1.05,.45,qr);
    vec4 t=texture2D(uTex,vUv+w);
    float th=(1.-h)*.85;
    float er=smoothstep(th,th+.3,t.a*.55+t.b*.6);
    float T=t.b*(.12+.78*h*h)+.06*h;
    float a=er*t.a*vCol.a*smoothstep(1.,.78,qr);
    vec3 fc=fireRamp(T)*vCol.rgb*smoothstep(.0,.55,h);
    float soot=(1.-h)*(1.-h);
    c=vec4((fc+vec3(.035,.028,.024)*soot)*a,a*(.35+.55*soot));
  }else{
    vec4 t=texture2D(uTex,vUv);
    // thin edges: flatten the normal (no dark cartoon outline around each lobe) and let light through (rim transmission);
    // hot (self-lit) smoke gets weaker relief
    vec2 nxy=(t.rg*2.-1.)*smoothstep(.04,.55,t.a)*(1.-.55*vA.y);vec3 n=vec3(nxy,sqrt(max(.0,1.-dot(nxy,nxy))));
    vec3 L=normalize(vL);
    float dif=clamp(dot(n,L)*.55+.45,0.,1.);dif*=.35+.65*dif;
    float k=vA.z;
    float th=k*k*.6;
    float d=t.a*smoothstep(th,th+.4,t.b*.55+t.a*.5)*(.55+.45*smoothstep(0.,.5,t.a));
    // sv: how far the puff sits toward the sun from the camera (view-to-particle . sunDir). Backlit smoke is not a
    // black silhouette: it scatters the sun forward, so the base brightens toward a pale grey on the sun side
    float sv=clamp(-L.z,0.,1.);
    float fwd=sv*sv*sv*(1.-t.a*.5);
    float thin=1.-smoothstep(.1,.7,t.a);
    vec3 alb=mix(vCol.rgb,vec3(.62),sv*sv*(.25+.5*thin)*uSunV);// silver lining: thin edges brighten most (uSunV: sun behind the rain clouds)
    vec3 col=alb*(uAmb*(1.15+.35*thin)+uSunC*(.72*dif+fwd*.9+.2*thin))+vec3(1.9,.46,.08)*vA.y*smoothstep(.08,.75,t.a)*(.3+1.4*t.b*t.b);
    float a=d*vCol.a;
    c=vec4(col*a,a);
  }
  c.rgb=mix(c.rgb,vFogC*c.a,vFog);
  gl_FragColor=c;
  ${OUT_F}
}`;
const RV=`attribute vec4 aC; attribute vec4 aK;
varying vec4 vC; varying vec4 vK;
${FOG_V}
void main(){vec4 mv=viewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;vC=aC;vK=aK;fxFog(position,-mv.z);}`;
const RF=`uniform vec3 uFogC; uniform float uTime;
varying vec4 vC; varying vec4 vK; varying float vFog; varying vec3 vFogC;
void main(){
  float v=vK.y,kind=vK.z;vec4 c;
  if(kind<.5){
    float core=exp(-v*v*16.),glow=exp(-v*v*2.6)*.5;
    vec3 col=vC.rgb*glow+(vC.rgb*.35+vec3(1.4))*core*vK.w;
    c=vec4(col*vC.a,0.);
  }else if(kind<1.5){
    float a=(1.-v*v)*vC.a;c=vec4(vC.rgb*a,a);
  }else{
    float av=abs(v),edge=1.-smoothstep(.62,1.,av);
    float strand=.55+.45*sin(vK.x*260.+v*3.);
    vec3 metal=vec3(.035,.034,.04)*(1.+1.6*exp(-pow((v+.35)*3.2,2.)))*(.8+.2*strand);
    float core=exp(-v*v*22.)*(.75+.25*sin(vK.x*40.-uTime*30.));
    vec3 col=metal*edge+vec3(.35,1.9,2.6)*core*vK.w+vec3(.06,.3,.42)*exp(-v*v*2.)*vK.w;
    float a=edge*vC.a;
    c=vec4(col*vC.a,a);
  }
  c.rgb=mix(c.rgb,vFogC*c.a,vFog);
  gl_FragColor=c;
  ${OUT_F}
}`;
const DV=`attribute vec3 dP; attribute vec3 dU; attribute vec3 dV; attribute vec4 dD; attribute vec3 dMin; attribute vec3 dMax;
varying vec2 vUv; varying vec4 vD; varying vec3 vW; varying vec3 vMin; varying vec3 vMax;
${FOG_V}
void main(){
  vec3 wp=dP+position.x*dU+position.y*dV;vW=wp;
  vec3 tc=cameraPosition-wp;float L=length(tc);
  vec4 mv=viewMatrix*vec4(wp+tc/L*min(.2,L*.4),1.);
  gl_Position=projectionMatrix*mv;
  float tile=dD.x;vec2 cell=vec2(mod(tile,4.),floor(tile*.25));
  vUv=(cell+(position.xy*.5+.5)*.992+.004)*.25;
  vD=dD;vMin=dMin;vMax=dMax;fxFog(wp,-mv.z);
}`;
const DF=`uniform sampler2D uTex; uniform vec3 uFogC;
varying vec2 vUv; varying vec4 vD; varying vec3 vW; varying vec3 vMin; varying vec3 vMax; varying float vFog; varying vec3 vFogC;
void main(){
  if(any(lessThan(vW,vMin))||any(greaterThan(vW,vMax)))discard;
  vec4 t=texture2D(uTex,vUv);
  float a=t.a*vD.y;
  vec3 base=vec3(.016,.014,.018)+t.r*vec3(.44,.43,.42);// R: light chipped lip / dust ring
  vec3 hc=mix(vec3(5.,1.35,.28),vec3(.7,2.8,3.8),vD.w);
  vec4 c=vec4(base*a+hc*t.b*vD.z*vD.y,a);
  c.rgb=mix(c.rgb,vFogC*c.a,vFog);
  gl_FragColor=c;
  ${OUT_F}
}`;

/* ============================================================ state ======== */
let scene=null,camera=null,ready=false,groundFn=null,grid=null,gk=null,GC=16,atlas=null;
let now=0;
const camPos=new V3(),camR=new V3(),camU=new V3(),camF=new V3(),camVel=new V3(),camPrev=new V3();
let camInit=false;
const sunDir=PAL.sunDir.clone();
const _a=new V3(),_b=new V3(),_c=new V3(),_d=new V3(),_e=new V3(),_q=new THREE.Quaternion(),_m=new THREE.Matrix4(),_s=new V3(),_col=new THREE.Color();
const Z1=new V3(0,0,1),UP=new V3(0,1,0);
const premat=(o)=>Object.assign(o,{transparent:true,depthWrite:false,depthTest:true,blending:THREE.CustomBlending,
  blendEquation:THREE.AddEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor,blendSrcAlpha:THREE.OneFactor,blendDstAlpha:THREE.OneMinusSrcAlphaFactor,fog:false});
const fogU={uFogP:{value:new V3(60,420,0)},uFogH:{value:new THREE.Vector4(0,0,0,0)},uFogC:{value:new V3(.1,.03,.05)}};
// gfx module present: its fog GLSL (gfxHaze) is prepended to every fx vertex shader and FX_GFX is defined (once, at init)
let GFXV='',fxDefs={};
let uTime={value:0};
// rain (read from WB.weather each update; absent module = 0 = the dry look): WET surface wetness, RAIN intensity, LIT lightning
let WET=0,RAIN=0,LIT=0,pU=null;const SUNC0=new V3(),AMB0=new V3();

/* ------------------------------------------------------- particle batch --- */
const PN=3200,S=32;
const X=0,Y=1,Zc=2,VX=3,VY=4,VZ=5,AGE=6,LIFE=7,S0=8,S1=9,ROT=10,ROTV=11,DRAG=12,GRAV=13,CR=14,CG=15,CB=16,CA=17,HEAT=18,TILE=19,KIND=20,MODE=21,NX=22,NY=23,NZ=24,STR=25,SEED=26,FLG=27,COOL=28,FIN=29,SC=30,AC=31;
const K_ADD=0,K_FIRE=1,K_SMOKE=2,TR=-1; // TR: one-frame (transient) quad
const M_BB=0,M_VEL=1,M_FLAT=2,M_BEAM=3;
const F_BOUNCE=1,F_REL=2,F_MOTE=4,F_EMBER=8,F_FLICK=16,F_WIND=32,F_LIFT=64;
const D=new Float32Array(PN*S);let np=0,over=0;
const depthA=new Float32Array(PN),bk=new Uint8Array(PN),vis=new Uint16Array(PN),order=new Uint16Array(PN);
const NB=128,bcnt=new Uint32Array(NB),bstart=new Uint32Array(NB);
let pMesh=null,pGeo=null,aPos,aU,aV,aCol,aA,pAttrs=null;
function spawn(){if(np<PN)return(np++)*S;over=(over+7)%PN;if(D[over*S+FLG]&F_MOTE)moteN--;return over*S}// pool full: recycle a slot
// base particle: position, velocity, life, sizes, tile, render kind, orientation mode
function P(x,y,z,vx,vy,vz,life,s0,s1,tile,kind,mode){const o=spawn();
  if(WET>0&&tile===T_SPARK&&kind===K_ADD&&mode===M_VEL&&life>0)life*=1-.4*WET;// rain: hot sparks die faster
  D[o]=x;D[o+1]=y;D[o+2]=z;D[o+3]=vx;D[o+4]=vy;D[o+5]=vz;D[o+AGE]=0;D[o+LIFE]=life;D[o+S0]=s0;D[o+S1]=s1;D[o+ROT]=rand()*TAU;D[o+ROTV]=0;
  D[o+DRAG]=0;D[o+GRAV]=0;D[o+CR]=1;D[o+CG]=1;D[o+CB]=1;D[o+CA]=1;D[o+HEAT]=0;D[o+TILE]=tile;D[o+KIND]=kind;D[o+MODE]=mode;
  D[o+NX]=0;D[o+NY]=1;D[o+NZ]=0;D[o+STR]=0;D[o+SEED]=rand()*.89;D[o+FLG]=0;D[o+COOL]=0;D[o+FIN]=0;D[o+SC]=1;D[o+AC]=0;return o}
const col=(o,r,g,b,a)=>{D[o+CR]=r;D[o+CG]=g;D[o+CB]=b;D[o+CA]=a};
function killAll(keepMotes){let j=0;if(keepMotes)for(let i=0;i<np;i++){const o=i*S;if(D[o+FLG]&F_MOTE){if(i!==j)D.copyWithin(j*S,o,o+S);j++}}np=j}

/* --------------------------------------------------------------- ribbons -- */
const TN=72,TP=40;
const tPts=new Float32Array(TN*TP*4),tHead=new Int16Array(TN),tCnt=new Int16Array(TN),tOn=new Uint8Array(TN);
const tW=new Float32Array(TN),tR=new Float32Array(TN),tG=new Float32Array(TN),tB=new Float32Array(TN),tA=new Float32Array(TN),tLife=new Float32Array(TN),tKind=new Float32Array(TN),tMin=new Float32Array(TN),tCore=new Float32Array(TN),tTaper=new Float32Array(TN);
const TRN=256; // tracers
const trA=new Float32Array(TRN*3),trB=new Float32Array(TRN*3),trAge=new Float32Array(TRN),trLife=new Float32Array(TRN),trC=new Float32Array(TRN*3),trW=new Float32Array(TRN);let trNext=0;
const RVMAX=TN*TP*2+TRN*4+128,RIMAX=TN*(TP-1)*6+TRN*6+64*6;
let rMesh=null,rGeo=null,rPos,rC,rK,rIdx;
function trailNew(kind,w,r,g,b,a,life,minD,core){for(let i=0;i<TN;i++)if(!tOn[i]){tOn[i]=1;tHead[i]=0;tCnt[i]=0;tW[i]=w;tR[i]=r;tG[i]=g;tB[i]=b;tA[i]=a;tLife[i]=life;tKind[i]=kind;tMin[i]=minD||.25;tCore[i]=core==null?1:core;tTaper[i]=1;return i}return -1}
function trailPush(i,x,y,z){if(i<0)return;const base=i*TP;
  if(tCnt[i]>=2){const h=tHead[i],p=(base+h)*4,q=(base+(h-1+TP)%TP)*4,dx=x-tPts[q],dy=y-tPts[q+1],dz=z-tPts[q+2];
    if(dx*dx+dy*dy+dz*dz<tMin[i]*tMin[i]){tPts[p]=x;tPts[p+1]=y;tPts[p+2]=z;tPts[p+3]=now;return}}
  const h=tCnt[i]?(tHead[i]+1)%TP:0,p=(base+h)*4;tPts[p]=x;tPts[p+1]=y;tPts[p+2]=z;tPts[p+3]=now;tHead[i]=h;if(tCnt[i]<TP)tCnt[i]++}
function trailEnd(i){if(i>=0&&tOn[i]===1)tOn[i]=2}

/* ---------------------------------------------------------------- decals -- */
const DN=64;let dNext=0,dLive=0;
const dBorn=new Float32Array(DN),dLife=new Float32Array(DN),dAlpha=new Float32Array(DN),dHeatT=new Float32Array(DN),dHeatD=new Float32Array(DN),dOn=new Uint8Array(DN);
let dMesh=null,dGeo=null,daP,daU,daV,daD,daMin,daMax;

/* ---------------------------------------------------------------- debris -- */
const BN=128;
const bP=new Float32Array(BN*3),bVl=new Float32Array(BN*3),bQ=new Float32Array(BN*4),bAx=new Float32Array(BN*3),bW=new Float32Array(BN),bS=new Float32Array(BN*3),
  bAge=new Float32Array(BN),bLife=new Float32Array(BN),bHeat=new Float32Array(BN),bCool=new Float32Array(BN),bSm=new Float32Array(BN),bCol=new Float32Array(BN*3),bRest=new Uint8Array(BN);
let nb=0,bMesh=null,bHeatAttr=null;

/* --------------------------------------------------------- projectiles ---- */
const HN=96;const handles=[];
const mkHandle=()=>({position:new V3(),prev:new V3(),dir:new V3(0,0,1),on:false,kind:0,owner:'e',size:.3,trail:-1,smokeAcc:0,age:0,parried:false,r:1,g:.2,b:.1,seed:0});
let rocketE=null,rocketP=null,hookMesh=null;

/* ---------------------------------------------------------------- lights -- */
const LN=3,lights=[];
const LE=24,leP=new Float32Array(LE*3),leC=new Float32Array(LE*3),leI=new Float32Array(LE),leR=new Float32Array(LE),leAge=new Float32Array(LE),leLife=new Float32Array(LE);let leNext=0;
const LQ=48,lqP=new Float32Array(LQ*3),lqC=new Float32Array(LQ*3),lqI=new Float32Array(LQ),lqR=new Float32Array(LQ),lqS=new Float32Array(LQ);let nlq=0;
function lightReq(x,y,z,r,g,b,i,range){if(nlq>=LQ||i<=.01)return;const k=nlq++;lqP[k*3]=x;lqP[k*3+1]=y;lqP[k*3+2]=z;lqC[k*3]=r;lqC[k*3+1]=g;lqC[k*3+2]=b;lqI[k]=i;lqR[k]=range;
  const dx=x-camPos.x,dy=y-camPos.y,dz=z-camPos.z,d=Math.sqrt(dx*dx+dy*dy+dz*dz);lqS[k]=i*range/(d+range*.35+1)}
function lightFlash(x,y,z,r,g,b,i,range,life){if(QL()<1&&i<6)return;if(WET>0){i*=1+.25*WET;range*=1+.2*WET}// rain: wet streets mirror the flash further out
  const k=leNext;leNext=(leNext+1)%LE;leP[k*3]=x;leP[k*3+1]=y;leP[k*3+2]=z;leC[k*3]=r;leC[k*3+1]=g;leC[k*3+2]=b;leI[k]=i;leR[k]=range;leAge[k]=0;leLife[k]=life}

/* ========================================================== world queries == */
// ground height under x,z (alloc-free version of the game's groundAt)
function ground(x,z){if(!grid)return groundFn?groundFn(x,z):0;let y=0;const c=grid.get(gk(Math.floor(x/GC),Math.floor(z/GC)));
  if(c)for(let i=0;i<c.length;i++){const b=c[i];if(x>b.min.x&&x<b.max.x&&z>b.min.z&&z<b.max.z&&b.max.y<80&&b.max.y>y)y=b.max.y}return y}
// box containing a point (or null)
function boxAt(x,y,z){if(!grid)return null;const c=grid.get(gk(Math.floor(x/GC),Math.floor(z/GC)));
  if(c)for(let i=0;i<c.length;i++){const b=c[i];if(x>b.min.x&&x<b.max.x&&z>b.min.z&&z<b.max.z&&y>b.min.y&&y<b.max.y)return b}return null}
// nearest solid face to a point within maxD: fills fN (normal), fP (surface point), returns the box (or 'ground') or null
const fN=new V3(),fP=new V3();
function faceNear(x,y,z,maxD){let best=maxD,res=null;
  if(y>=-.5&&y<best){best=Math.max(0,y);res='ground';fN.set(0,1,0);fP.set(x,0,z)}
  if(!grid)return res;const i0=Math.floor(x/GC),j0=Math.floor(z/GC);
  for(let di=-1;di<=1;di++)for(let dj=-1;dj<=1;dj++){const c=grid.get(gk(i0+di,j0+dj));if(!c)continue;
    for(let k=0;k<c.length;k++){const b=c[k],cx=clamp(x,b.min.x,b.max.x),cy=clamp(y,b.min.y,b.max.y),cz=clamp(z,b.min.z,b.max.z),dx=x-cx,dy=y-cy,dz=z-cz,d=Math.sqrt(dx*dx+dy*dy+dz*dz);
      if(d===0){// inside: least penetration face
        const p=[x-b.min.x,b.max.x-x,y-b.min.y,b.max.y-y,z-b.min.z,b.max.z-z];let m=0;for(let q=1;q<6;q++)if(p[q]<p[m])m=q;
        best=0;res=b;fN.set(m===0?-1:m===1?1:0,m===2?-1:m===3?1:0,m===4?-1:m===5?1:0);
        fP.set(m===0?b.min.x:m===1?b.max.x:x,m===2?b.min.y:m===3?b.max.y:y,m===4?b.min.z:m===5?b.max.z:z);return res}
      if(d<best){best=d;res=b;const ax=Math.abs(dx),ay=Math.abs(dy),az=Math.abs(dz);
        if(ax>=ay&&ax>=az)fN.set(Math.sign(dx),0,0);else if(ay>=az)fN.set(0,Math.sign(dy),0);else fN.set(0,0,Math.sign(dz));fP.set(cx,cy,cz)}}}
  return res}

/* ================================================================= init === */
FX.init=function(o){
  if(ready)return;scene=o.scene;camera=o.camera;groundFn=o.groundAt||null;grid=o.grid||null;gk=o.gk||null;GC=o.GC||16;
  const G=WB.gfx;if(G&&G.fog&&G.glsl&&G.glsl.common){GFXV=G.glsl.common+'\n';fxDefs={FX_GFX:''}}
  const t0=performance.now();
  // 1x1 transparent placeholder: materials (and their programs) are ready now, the contents arrive after the first frame
  atlas=new THREE.DataTexture(new Uint8Array(4),1,1,THREE.RGBAFormat);
  atlas.magFilter=THREE.LinearFilter;atlas.minFilter=THREE.LinearMipmapLinearFilter;atlas.generateMipmaps=true;atlas.flipY=false;atlas.needsUpdate=true;
  atlasData=new Uint8Array(AT*AT*4);atlasJob=atlasSteps(atlasData);
  // particles: instanced quads
  pGeo=new THREE.InstancedBufferGeometry();
  pGeo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));pGeo.setIndex([0,1,2,0,2,3]);
  const ia=(n)=>{const a=new THREE.InstancedBufferAttribute(new Float32Array(PN*n),n);a.setUsage(THREE.DynamicDrawUsage);return a};
  aPos=ia(3);aU=ia(3);aV=ia(3);aCol=ia(4);aA=ia(4);
  pAttrs=[aPos,aU,aV,aCol,aA];pGeo.setAttribute('iPos',aPos);pGeo.setAttribute('iU',aU);pGeo.setAttribute('iV',aV);pGeo.setAttribute('iCol',aCol);pGeo.setAttribute('iA',aA);pGeo.instanceCount=0;
  const sunC=new THREE.Color(PAL.sun).convertSRGBToLinear(),amb=new THREE.Color(PAL.sky).convertSRGBToLinear();
  SUNC0.set(sunC.r,sunC.g,sunC.b).lerp(_a.set(1,1,1),.3).multiplyScalar(1.9);AMB0.set(amb.r,amb.g,amb.b).lerp(_a.set(.3,.3,.3),.55).multiplyScalar(.75);
  const pMat=new THREE.ShaderMaterial(premat({defines:fxDefs,vertexShader:GFXV+PV,fragmentShader:PF,uniforms:Object.assign({uTex:{value:atlas},uSun:{value:sunDir},
    uSunC:{value:SUNC0.clone()},uAmb:{value:AMB0.clone()},uSunV:{value:1},uTime},fogU)}));
  pU=pMat.uniforms;
  pMesh=new THREE.Mesh(pGeo,pMat);pMesh.frustumCulled=false;pMesh.renderOrder=20;pMesh.visible=false;scene.add(pMesh);
  // ribbons
  rGeo=new THREE.BufferGeometry();rPos=new THREE.BufferAttribute(new Float32Array(RVMAX*3),3);rC=new THREE.BufferAttribute(new Float32Array(RVMAX*4),4);rK=new THREE.BufferAttribute(new Float32Array(RVMAX*4),4);
  for(const a of[rPos,rC,rK])a.setUsage(THREE.DynamicDrawUsage);
  rIdx=new THREE.BufferAttribute(new Uint16Array(RIMAX),1);rIdx.setUsage(THREE.DynamicDrawUsage);
  rGeo.setAttribute('position',rPos);rGeo.setAttribute('aC',rC);rGeo.setAttribute('aK',rK);rGeo.setIndex(rIdx);rGeo.setDrawRange(0,0);
  rMesh=new THREE.Mesh(rGeo,new THREE.ShaderMaterial(premat({defines:fxDefs,vertexShader:GFXV+RV,fragmentShader:RF,uniforms:Object.assign({uTime},fogU),side:THREE.DoubleSide})));
  rMesh.frustumCulled=false;rMesh.renderOrder=19;rMesh.visible=false;scene.add(rMesh);
  // decals
  dGeo=new THREE.InstancedBufferGeometry();
  dGeo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));dGeo.setIndex([0,1,2,0,2,3]);
  const da=(n)=>{const a=new THREE.InstancedBufferAttribute(new Float32Array(DN*n),n);a.setUsage(THREE.DynamicDrawUsage);return a};
  daP=da(3);daU=da(3);daV=da(3);daD=da(4);daMin=da(3);daMax=da(3);
  dGeo.setAttribute('dP',daP);dGeo.setAttribute('dU',daU);dGeo.setAttribute('dV',daV);dGeo.setAttribute('dD',daD);dGeo.setAttribute('dMin',daMin);dGeo.setAttribute('dMax',daMax);dGeo.instanceCount=0;
  // polygon offset + drawn after the city's ground overlays (light pools are renderOrder 3 at y=.03): marks stay on top
  dMesh=new THREE.Mesh(dGeo,new THREE.ShaderMaterial(premat({defines:fxDefs,vertexShader:GFXV+DV,fragmentShader:DF,uniforms:Object.assign({uTex:{value:atlas}},fogU),polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-8})));
  dMesh.frustumCulled=false;dMesh.renderOrder=4;dMesh.visible=false;scene.add(dMesh);
  // debris: irregular chunk, glowing while hot
  // a bevelled, slightly irregular block (rubble / concrete shard; per-instance scale makes slabs and chunks)
  {const g=THREE.RoundedBoxGeometry?new THREE.RoundedBoxGeometry(1.2,1.2,1.2,1,.16):new THREE.BoxGeometry(1.2,1.2,1.2),p=g.attributes.position,h=(x,y,z)=>{const s=Math.sin(x*12.9898+y*78.233+z*37.719)*43758.5453;return s-Math.floor(s)};
    for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),qx=Math.round(x*40),qy=Math.round(y*40),qz=Math.round(z*40);// same jitter for shared corners: no cracks
      p.setXYZ(i,x*(.82+.3*h(qx,qy,qz))+(h(qy,qz,qx)-.5)*.12,y*(.82+.3*h(qz,qx,qy)),z*(.82+.3*h(qx+7,qy,qz))+(h(qz,qy,qx)-.5)*.12)}
    g.deleteAttribute('uv');g.computeVertexNormals();
    const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.86,metalness:.08,flatShading:true});
    m.onBeforeCompile=s=>{s.vertexShader='attribute float iHeat;\nvarying float vHeat;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvHeat=iHeat;');
      s.fragmentShader='varying float vHeat;\n'+s.fragmentShader.replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vec3(5.,1.3,.25)*vHeat*vHeat;')};
    bMesh=new THREE.InstancedMesh(g,m,BN);bMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for(let i=0;i<BN;i++)bMesh.setColorAt(i,_col.setRGB(1,1,1));bMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    bHeatAttr=new THREE.InstancedBufferAttribute(new Float32Array(BN),1);bHeatAttr.setUsage(THREE.DynamicDrawUsage);g.setAttribute('iHeat',bHeatAttr);
    bMesh.count=0;bMesh.frustumCulled=false;bMesh.castShadow=true;bMesh.visible=false;scene.add(bMesh)}
  // rocket bodies (two paints), hook head
  {const part=(geo,c,rx,tx,ty,tz,rz)=>{if(rx)geo.rotateX(rx);if(rz)geo.rotateZ(rz);geo.translate(tx,ty,tz);const g=geo.index?geo.toNonIndexed():geo;const n=g.attributes.position.count,a=new Float32Array(n*3);
      for(let i=0;i<n;i++){a[i*3]=c[0];a[i*3+1]=c[1];a[i*3+2]=c[2]}g.setAttribute('color',new THREE.BufferAttribute(a,3));g.deleteAttribute('uv');return g};
    const build=(body,band,nose)=>{const L=[part(new THREE.CylinderGeometry(.1,.1,.78,12),body,Math.PI/2,0,0,0),part(new THREE.ConeGeometry(.1,.3,12),nose,Math.PI/2,0,0,.54),
      part(new THREE.CylinderGeometry(.103,.103,.12,12),band,Math.PI/2,0,0,.2),part(new THREE.CylinderGeometry(.103,.103,.05,12),band,Math.PI/2,0,0,-.08),
      part(new THREE.CylinderGeometry(.065,.09,.14,12),[.05,.05,.06],Math.PI/2,0,0,-.46)];
      for(let k=0;k<4;k++){const g=part(new THREE.BoxGeometry(.012,.13,.22),body,0,0,.15,-.3);g.rotateZ(k*Math.PI/2+Math.PI/4);L.push(g)}
      return THREE.BufferGeometryUtils.mergeBufferGeometries(L,false)};
    const rm=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.42,metalness:.6});
    rocketE=new THREE.InstancedMesh(build([.13,.12,.15],[.75,.12,.05],[.22,.2,.25]),rm,48);
    rocketP=new THREE.InstancedMesh(build([.78,.74,.68],[.85,.25,.1],[.6,.58,.55]),rm,48);
    for(const r of[rocketE,rocketP]){r.instanceMatrix.setUsage(THREE.DynamicDrawUsage);r.count=0;r.frustumCulled=false;r.castShadow=true;r.visible=false;scene.add(r)}
    const hg=[part(new THREE.CylinderGeometry(.045,.06,.16,10),[.2,.2,.23],Math.PI/2,0,0,0),part(new THREE.ConeGeometry(.045,.12,10),[.55,.55,.6],Math.PI/2,0,0,.14)];
    for(let k=0;k<3;k++){const g=part(new THREE.BoxGeometry(.018,.11,.05),[.35,.34,.38],0,0,.075,.05);g.rotateX(-.5);g.rotateZ(k*TAU/3);hg.push(g)}
    hookMesh=new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(hg,false),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.35,metalness:.85,emissive:0x0a3a48}));
    hookMesh.visible=false;hookMesh.frustumCulled=false;scene.add(hookMesh)}
  // fixed light pool (count never changes, so no shader recompiles)
  for(let i=0;i<LN;i++){const l=new THREE.PointLight(0xffffff,0,10,2);l.position.set(0,-500,0);scene.add(l);lights.push(l)}
  for(let i=0;i<HN;i++)handles.push(mkHandle());
  if(WB.Q&&WB.Q.on)WB.Q.on.push(q=>{bMesh.castShadow=rocketE.castShadow=rocketP.castShadow=!!q.shadows;moteTarget=moteCount()});
  moteTarget=moteCount();
  ready=true;FX.loadMs=+(performance.now()-t0).toFixed(1);
};

/* deferred atlas: run generator steps for about `budget` ms (at least one), upload once when finished */
let atlasData=null,atlasJob=null,atlasDone=false,atlasSched=false,atlasWait=0;FX.atlasMs=0;FX.atlasStepMax=0;
function atlasRun(budget){if(atlasDone||!atlasJob)return;const t0=performance.now();let t=t0;
  do{if(atlasJob.next().done){atlas.image={data:atlasData,width:AT,height:AT};atlas.needsUpdate=true;atlasDone=true;atlasJob=null;break}
    const t2=performance.now();if(t2-t>FX.atlasStepMax)FX.atlasStepMax=+(t2-t).toFixed(1);t=t2}while(t-t0<budget);
  FX.atlasMs=+(FX.atlasMs+performance.now()-t0).toFixed(1)}
function atlasKick(){if(atlasSched||atlasDone)return;atlasSched=true;const ric=window.requestIdleCallback;
  const step=dl=>{atlasRun(dl&&dl.timeRemaining?Math.max(3,dl.timeRemaining()-2):6);if(!atlasDone){if(ric)ric(step,{timeout:80});else setTimeout(step,16)}};
  if(ric)ric(step,{timeout:80});else setTimeout(step,16)}
FX.finishAtlas=()=>{while(!atlasDone&&atlasJob)atlasRun(1e9)};// tests / tools: complete it synchronously
FX.atlasReady=()=>atlasDone;

/* ===================================================== emitter helpers ==== */
// sparks flying out around a direction (dx,dy,dz unit), spread 0..1
function sparks(x,y,z,n,dx,dy,dz,spread,vmin,vmax,r,g,b,life,size,grav,flags){
  for(let i=0;i<n;i++){let ux=dx+(rand()*2-1)*spread,uy=dy+(rand()*2-1)*spread,uz=dz+(rand()*2-1)*spread;const L=Math.hypot(ux,uy,uz)||1,s=R(vmin,vmax)/L;
    const o=P(x,y,z,ux*s,uy*s,uz*s,life*R(.5,1.15),size,size*.6,T_SPARK,K_ADD,M_VEL);
    D[o+GRAV]=grav;D[o+DRAG]=R(.6,2.2);D[o+STR]=R(.022,.04);D[o+COOL]=2.5;D[o+AC]=1;D[o+FLG]=flags||0;col(o,r,g,b,1)}}
function glow(x,y,z,size,r,g,b,life,grow,tile){
  // flashes right in front of the lens would cover the screen: cap size by camera distance
  const dx=x-camPos.x,dy=y-camPos.y,dz=z-camPos.z,mx=.4+Math.sqrt(dx*dx+dy*dy+dz*dz)*.9;if(size>mx){const k=.45+.55*mx/size;r*=k;g*=k;b*=k;size=mx}
  const o=P(x,y,z,0,0,0,life,size*(grow?.55:1),size,tile==null?T_GLOW:tile,K_ADD,M_BB);D[o+AC]=1;D[o+SC]=2;col(o,r,g,b,1);return o}
// lit smoke: a cool grey-blue base (.30-.42 linear, saturation ~.1; the shader warms the sun side and brightens it when
// backlit). `shade` (0-.5) only nudges the base lighter; alpha is capped at .55 so stacked puffs stay see-through,
// and it fades out from 40% of life (AC 4)
function smoke(x,y,z,vx,vy,vz,life,s0,s1,shade,a,heat){const o=P(x,y,z,vx,vy,vz,life,s0,s1,T_SMOKE+(rand()*4|0),K_SMOKE,M_BB);
  D[o+ROTV]=R(-.5,.5);D[o+DRAG]=1.6;D[o+GRAV]=-R(.4,1.2);D[o+FIN]=.06;D[o+AC]=4;D[o+SC]=2;D[o+HEAT]=heat||0;D[o+FLG]=F_WIND|F_LIFT;D[o+NY]=ground(x,z);
  const g=(.3+clamp(shade,0,.5)*.24)*R(.92,1.08);col(o,g*.95,g*.98,g*1.07,Math.min(a,.55));
  // rain: heavier, lower smoke (less lift, more drag) that the rain washes out sooner; a little steam-paler
  if(WET>0){D[o+LIFE]*=1-.32*WET;D[o+GRAV]*=1-.65*WET;D[o+DRAG]=1.6+1.4*WET;const k=1+.12*WET;D[o+CR]*=k;D[o+CG]*=k;D[o+CB]*=k*1.03}return o}
function dust(x,y,z,vx,vy,vz,life,s0,s1,a){const o=P(x,y,z,vx,vy,vz,life,s0,s1,T_PUFF,K_SMOKE,M_BB);
  D[o+ROTV]=R(-.6,.6);D[o+DRAG]=2.6;D[o+GRAV]=.3;D[o+FIN]=.1;D[o+AC]=3;D[o+SC]=2;D[o+FLG]=F_WIND|F_LIFT;D[o+NY]=ground(x,z);const sh=R(.88,1.08);col(o,.44*sh,.42*sh,.42*sh,a*.75);
  // rain: wet ground throws no dust: a low, cool water mist that falls back fast
  if(WET>0){D[o+LIFE]*=1-.35*WET;D[o+GRAV]=.3+2.4*WET;D[o+DRAG]=2.6+1.6*WET;col(o,(.44+.06*WET)*sh,(.42+.1*WET)*sh,(.42+.16*WET)*sh,a*.75*(1-.45*WET))}return o}
// steam (rain on hot things): pale, soft, rising fast, short-lived
function steamP(x,y,z,s,a,life){const o=P(x,y,z,R(-.35,.35),R(1,2.4),R(-.35,.35),life||R(.9,1.6),s*.45,s*R(1.8,2.7),T_PUFF,K_SMOKE,M_BB);
  D[o+ROTV]=R(-.7,.7);D[o+DRAG]=1.8;D[o+GRAV]=-R(1.2,2.4);D[o+FIN]=.14;D[o+AC]=3;D[o+SC]=2;D[o+FLG]=F_WIND;const sh=R(.93,1.05);col(o,1.2*sh,1.24*sh,1.3*sh,a);return o}// albedo > 1: steam scatters the street / neon light (the dimmed rain sun alone leaves it grey)
// water spray (rain): thin droplets thrown out of wet ground, a soft additive glint; they die on landing (F_BOUNCE quench)
function spray(x,y,z,n,sp,up,life,r0){r0=r0||.15;for(let i=0;i<n;i++){const a=R(0,TAU),v=R(.35,1)*sp;
  const o=P(x+Math.cos(a)*r0,y,z+Math.sin(a)*r0,Math.cos(a)*v,R(.45,1)*up,Math.sin(a)*v,1,R(.035,.055),.025,T_SPARK,K_ADD,M_VEL);
  D[o+LIFE]=R(.6,1)*(life||.55);D[o+GRAV]=12;D[o+DRAG]=.7;D[o+STR]=R(.035,.05);D[o+AC]=2;D[o+FLG]=F_BOUNCE;const b=R(.75,1.2);col(o,.62*b,.7*b,.85*b,.9)}}
// lingering steam over a hot blast site in the rain (scorch / crater), pooled
const SVN=8,svP=new Float32Array(SVN*3),svR=new Float32Array(SVN),svT=new Float32Array(SVN).fill(9),svL=new Float32Array(SVN),svK=new Float32Array(SVN),svA=new Float32Array(SVN);let svNext=0;
function steamVent(x,y,z,r,life,rate){const i=svNext;svNext=(svNext+1)%SVN;svP[i*3]=x;svP[i*3+1]=y;svP[i*3+2]=z;svR[i]=r;svT[i]=0;svL[i]=life;svK[i]=rate;svA[i]=0}
function steamVents(dt){for(let i=0;i<SVN;i++){if(svT[i]>=svL[i])continue;svT[i]+=dt;const k=1-svT[i]/svL[i];svA[i]+=dt*svK[i]*k*(.4+.6*k)*WET;
  while(svA[i]>1){svA[i]--;const r=svR[i],a=R(0,TAU),d=Math.sqrt(rand())*r;steamP(svP[i*3]+Math.cos(a)*d,svP[i*3+1]+R(0,.3),svP[i*3+2]+Math.sin(a)*d,.45+r*.25,.16+.24*k,R(1.1,2))}}}
function fire(x,y,z,vx,vy,vz,life,s0,s1,delay,tr,tg,tb){const o=P(x,y,z,vx,vy,vz,life,s0,s1,T_FIRE+(rand()*3|0),K_FIRE,M_BB);
  D[o+AGE]=-(delay||0);D[o+ROTV]=R(-1.2,1.2);D[o+DRAG]=3.2;D[o+GRAV]=-2.5;D[o+HEAT]=1;D[o+SC]=3;D[o+AC]=2;col(o,tr,tg,tb,1);return o}
function ring(x,y,z,nx,ny,nz,s0,s1,life,r,g,b,a,kind){const o=P(x,y,z,0,0,0,life,s0,s1,T_RING,kind||K_ADD,M_FLAT);D[o+NX]=nx;D[o+NY]=ny;D[o+NZ]=nz;D[o+SC]=3;D[o+AC]=1;col(o,r,g,b,a);
  if(kind===K_SMOKE){D[o+AC]=3;D[o+FIN]=.05}return o}
function debris(x,y,z,vx,vy,vz,size,heat,cr,cg,cb,life){if(nb>=BN){// recycle the oldest-looking slot
    let m=0;for(let i=1;i<nb;i++)if(bAge[i]-bLife[i]>bAge[m]-bLife[m])m=i;removeDebris(m)}
  const i=nb++;bP[i*3]=x;bP[i*3+1]=y;bP[i*3+2]=z;bVl[i*3]=vx;bVl[i*3+1]=vy;bVl[i*3+2]=vz;
  _a.set(R(-1,1),R(-1,1),R(-1,1)).normalize();bAx[i*3]=_a.x;bAx[i*3+1]=_a.y;bAx[i*3+2]=_a.z;bW[i]=R(4,16);
  _q.setFromAxisAngle(_a,R(0,TAU));bQ[i*4]=_q.x;bQ[i*4+1]=_q.y;bQ[i*4+2]=_q.z;bQ[i*4+3]=_q.w;
  const shard=rand()<.35;bS[i*3]=size*R(.7,1.3);bS[i*3+1]=size*(shard?R(.18,.3):R(.55,1));bS[i*3+2]=size*R(.6,1.2);
  bAge[i]=0;bLife[i]=life||R(2.5,4.5);bHeat[i]=heat;bCool[i]=R(.35,.6);bSm[i]=rand()*.05;bCol[i*3]=cr;bCol[i*3+1]=cg;bCol[i*3+2]=cb;bRest[i]=0}
function removeDebris(i){const j=--nb;if(i===j)return;
  for(let k=0;k<3;k++){bP[i*3+k]=bP[j*3+k];bVl[i*3+k]=bVl[j*3+k];bAx[i*3+k]=bAx[j*3+k];bS[i*3+k]=bS[j*3+k];bCol[i*3+k]=bCol[j*3+k]}
  for(let k=0;k<4;k++)bQ[i*4+k]=bQ[j*4+k];bW[i]=bW[j];bAge[i]=bAge[j];bLife[i]=bLife[j];bHeat[i]=bHeat[j];bCool[i]=bCool[j];bSm[i]=bSm[j];bRest[i]=bRest[j]}
// decal on a surface: point p, normal n, size (diameter), tile, glow hue (0 orange, 1 cyan), heat, life
// heatDur: how long the hot glow lasts (default 1.2 s x heat)
function decal(px,py,pz,nx,ny,nz,size,tile,hue,heat,life,box,heatDur){
  const i=dNext;dNext=(dNext+1)%DN;dOn[i]=1;dBorn[i]=now;dLife[i]=life;dAlpha[i]=R(.85,1);dHeatT[i]=heat>0?heat:0;dHeatD[i]=heatDur||1.2*Math.max(heat,.05);
  // tangent basis with random spin
  if(Math.abs(ny)>.9)_a.set(1,0,0);else _a.set(0,1,0);_b.set(nx,ny,nz);_c.crossVectors(_a,_b).normalize();_d.crossVectors(_b,_c);
  const t=rand()*TAU,cs=Math.cos(t)*size*.5,sn=Math.sin(t)*size*.5;
  daP.setXYZ(i,px+nx*.02,py+ny*.02,pz+nz*.02);
  daU.setXYZ(i,_c.x*cs+_d.x*sn,_c.y*cs+_d.y*sn,_c.z*cs+_d.z*sn);daV.setXYZ(i,-_c.x*sn+_d.x*cs,-_c.y*sn+_d.y*cs,-_c.z*sn+_d.z*cs);
  daD.setXYZ(i,tile,0,0);daD.setW(i,hue);
  if(box&&box!=='ground'){const e=.02;daMin.setXYZ(i,nx?-1e5:box.min.x-e,ny?-1e5:box.min.y-e,nz?-1e5:box.min.z-e);daMax.setXYZ(i,nx?1e5:box.max.x+e,ny?1e5:box.max.y+e,nz?1e5:box.max.z+e)}
  else{daMin.setXYZ(i,-1e5,-1e5,-1e5);daMax.setXYZ(i,1e5,1e5,1e5)}
  for(const a of[daP,daU,daV,daMin,daMax])a.needsUpdate=true}
// decal at the nearest surface to a point, if one is within reach
function decalNear(x,y,z,reach,size,tile,hue,heat,life){const b=faceNear(x,y,z,reach);if(!b)return false;
  // ground-level decals only on real floor (not mid-air on tops of thin things smaller than the decal is fine)
  decal(fP.x,fP.y,fP.z,fN.x,fN.y,fN.z,size,tile,hue,heat,life,b);return true}

/* ========================================================== public FX ==== */
function hexLin(hex){_col.setHex(hex).convertSRGBToLinear();return _col}
// boom(pos,r,color): scales from impact puff (r<=.5) to medium (1-3) to big (>4) explosions.
// colour picks the style: cyan-ish = energy burst, pale = hot metal spark burst, else fire.
FX.boom=function(pos,r,color){if(!ready||!pos)return;r=r||1;
  // the frame touching down (updFrame's boom(F.pos+1,10,..) on the tick it lands): a dust ring, not a fireball
  if(r>=8&&plFrame&&frameWasDrop&&!plFrame.dropping&&Math.abs(pos.x-plFrame.pos.x)+Math.abs(pos.z-plFrame.pos.z)<2.5){frameWasDrop=false;
    if(WB.gfx&&WB.gfx.flash){const fd=Math.hypot(pos.x-camPos.x,pos.y-camPos.y,pos.z-camPos.z);WB.gfx.flash(.45*Math.min(1,30/(fd+10)))}return frameLand(pos.x,pos.y,pos.z)}
  if(r>4&&WB.gfx&&WB.gfx.flash){const fd=Math.hypot(pos.x-camPos.x,pos.y-camPos.y,pos.z-camPos.z);WB.gfx.flash(Math.min(1.5,r/7)*Math.min(1,30/(fd+10)))}const c=hexLin(color==null?0xff7a3a:color),cr=c.r,cg=c.g,cb=c.b;
  const x=pos.x,y=pos.y,z=pos.z,mx=Math.max(cr,cg,cb),mn=Math.min(cr,cg,cb),sat=mx>0?(mx-mn)/mx:0;
  if(cb>cr*1.2&&cb>.3)return energy(x,y,z,r,cr,cg,cb);
  // dark colours (smoke trails, footfall dust: e.g. 0x5a4640, 0x6a5a52) and near-grey pale ones (steam, 0xc8c0c0)
  // are puffs, not fire; moderately pale warm colours below r=3 (blade hit 0xffe0d0) are a hot metal spark burst
  if(mx<.3)return puff(x,y,z,r,cr,cg,cb,false);
  if(sat<.15&&r<3)return puff(x,y,z,r,cr,cg,cb,true);
  if(sat<.5&&r<3)return metalBurst(x,y,z,r,cr,cg,cb);
  explosion(x,y,z,r,cr,cg,cb)};
// smoke / dust (dark) or steam (pale) puff: no flash, no light, no sparks
// dark puffs (death smoke trails, wreck smoke) are a few small grey wisps that clear within ~1.2 s
function puff(x,y,z,r,cr,cg,cb,steam){const s=clamp(r,.2,3),gy=ground(x,z),low=y-gy<.6;
  for(let i=0,n=Math.max(1,cnt(steam?3:low?1+s*2:s>1.2?2:1));i<n;i++){
    const o=steam?P(x+R(-.1,.1)*s,y+R(0,.2)*s,z+R(-.1,.1)*s,R(-.4,.4),R(.8,2),R(-.4,.4),R(.7,1.2),s*.5,s*R(1.8,2.6),T_PUFF,K_SMOKE,M_BB)
      :low?dust(x+R(-.3,.3)*s,gy+.1,z+R(-.3,.3)*s,R(-1,1)*s*2,R(.2,.8),R(-1,1)*s*2,R(.8,1.4),s*.6,s*R(1.8,2.8),.6)
      :smoke(x+R(-.15,.15)*s,y+R(-.15,.15)*s,z+R(-.15,.15)*s,R(-.3,.3),R(.3,.9),R(-.3,.3),R(.7,1.2),s*R(.5,.7),s*R(1.4,2),.1,R(.32,.4),0);
    if(steam){D[o+ROTV]=R(-.6,.6);D[o+DRAG]=2;D[o+GRAV]=-.6;D[o+FIN]=.08;D[o+AC]=3;D[o+SC]=2;D[o+FLG]=F_WIND;const sh=R(.9,1.05);col(o,(.45+cr*.4)*sh,(.45+cg*.4)*sh,(.48+cb*.4)*sh,.32)}
    else if(!low){const g=.29*R(.9,1.08);col(o,g*.95,g*.98,g*1.07,D[o+CA])}}}
function explosion(x,y,z,r,cr,cg,cb){
  const gy=ground(x,z),hAbove=y-gy,big=r>4,med=r>1.5,small=r<=.6;
  // tint: mostly physical fire colours, nudged toward the requested colour
  const tr=.75+.25*cr/Math.max(cr,.01),tg=.7+.3*cg/Math.max(cr,.01),tb=.7+.3*cb/Math.max(cr,.01);
  if(small){// impact pop: readable from 15 m (flash >= 1.2 m, a few thick stretched sparks, ember mark)
    const gs=Math.max(r*5,1.2);
    glow(x,y,z,gs,cr*3+1,cg*3+.6,cb*3+.3,.14,true);
    {const o=glow(x,y,z,gs*1.5,cr*2+.5,cg*1.5+.25,cb+.1,.1,false,T_FLARE);D[o+ROT]=R(0,TAU)}
    sparks(x,y,z,cnt(6),0,1,0,1,4,10,cr*1.6+.7,cg*1.2+.45,cb*.8+.12,.4,.045,14,F_BOUNCE);
    // thick hot streaks: fast enough to leave the flash before they fade (hold, then fade over the last half)
    for(let i=0,n=3+(rand()*2|0);i<n;i++){const ux=R(-1,1),uy=R(-.1,1),uz=R(-1,1),L=Math.hypot(ux,uy,uz)||1,sp=R(8,14)/L;
      const o=P(x,y,z,ux*sp,uy*sp,uz*sp,R(.24,.34),.1,.06,T_SPARK,K_ADD,M_VEL);D[o+GRAV]=12;D[o+DRAG]=1.6;D[o+STR]=R(.045,.06);D[o+COOL]=1.5;D[o+AC]=2;D[o+FLG]=F_BOUNCE;col(o,cr*1.8+1.4,cg*1.4+.75,cb*.6+.2,1)}
    for(let i=0,n=cnt(2);i<n;i++)smoke(x+R(-.1,.1),y+R(0,.15),z+R(-.1,.1),R(-.4,.4),R(.3,.9),R(-.4,.4),R(.5,.9),r*.7,r*2.6,.3,.45,.3);
    if(WET>0&&rand()<WET*.8){const o=steamP(x,y+.1,z,r*1.4+.25,.24,R(.6,1.1));D[o+AGE]=-R(.05,.15)}// rain flashes to steam on the hot spot
    decalNear(x,y,z,.6,Math.max(.35,r*1.4),T_SCORCH,0,.8,8);
    lightFlash(x,y,z,cr+.3,cg*.8+.2,cb*.6,3.2,6,.12);return}
  const s=r;
  // flash + flare
  glow(x,y,z,s*(big?2.6:2.8),3,1.7,.7,big?.2:.12,true);
  if(med){const o=glow(x,y,z,s*(big?6:5),2.2*tr,1.4*tg,.8*tb,big?.16:.1,false,T_FLARE);D[o+ROT]=R(0,TAU)}
  // fireball: core burst plus delayed secondary pockets
  const nf=cnt(big?22:med?11:5);
  for(let i=0;i<nf;i++){const u=_a.set(R(-1,1),R(-.6,1),R(-1,1)).normalize(),d=R(0,s*.35),sp=R(2,7)*s*.55;
    const dl=i<nf*.6?R(0,.04):R(.04,big?.32:.16);const px=x+u.x*d*(dl>.04?2:1),py=y+u.y*d*(dl>.04?2:1)+(hAbove<s*.5?s*.15:0),pz=z+u.z*d*(dl>.04?2:1);
    fire(px,py,pz,u.x*sp,u.y*sp+s*.6,u.z*sp,R(.35,.7)*(big?1.5:1)*(dl>.04?.8:1),s*R(.45,.7),s*R(1.1,1.7)*(big?1.05:1),dl,tr,tg,tb)}
  // sparks and hot fragments
  sparks(x,y,z,cnt(big?60:med?32:16),0,.35,0,1,s*3,s*9+6,2.2*tr,1.1*tg,.35*tb,big?1.3:.8,big?.11:.07,16,F_BOUNCE);
  if(med){const ne=cnt(big?26:8);for(let i=0;i<ne;i++){const o=P(x,y,z,R(-1,1)*s*2.5,R(.5,2)*s*1.6,R(-1,1)*s*2.5,R(1.2,2.6)*(big?1.6:1),.07,.04,T_GLOW,K_ADD,M_VEL);
    D[o+GRAV]=3;D[o+DRAG]=1.4;D[o+STR]=.03;D[o+AC]=2;D[o+FLG]=F_FLICK|F_BOUNCE;col(o,3.2,1.2,.3,1)}}
  // smoke: grey, see-through and short-lived (big ~3 s, medium ~1.6 s); a rising column for big blasts
  const ns=cnt(big?16:med?10:4);
  for(let i=0;i<ns;i++){const u=_a.set(R(-1,1),R(-.2,1),R(-1,1)).normalize(),k=i/ns,sp=R(.6,2.2)*s*.55;
    const o=smoke(x+u.x*s*.4,y+u.y*s*.3+(big?k*s*.5:0),z+u.z*s*.4,u.x*sp,u.y*sp+(big?R(1,3.5)*(1-k*.4):R(.3,1.2)),u.z*sp,big?R(2.8,3.6):R(1.4,2),s*R(.55,.8),s*R(1.6,2.4)*(big?1:1.08),R(.04,.1),big?R(.48,.55):R(.42,.5),1);
    D[o+AGE]=-R(.09,.28)*(big?1.3:1);D[o+FIN]=big?.2:.12;if(big)D[o+GRAV]=-R(1,2.4)*(1-.6*WET)}// smoke rolls out of the fireball instead of covering it
  // rain: the fireball boils the rain into steam, pale wisps rising out of the edges just after the flash
  if(WET>0){const nst=Math.round(cnt(big?12:med?7:3)*WET);for(let i=0;i<nst;i++){const u=_a.set(R(-1,1),R(0,1),R(-1,1)).normalize();
    const o=steamP(x+u.x*s*.55,y+u.y*s*.4,z+u.z*s*.55,s*R(.45,.65),R(.18,.28),R(1.2,2.2));D[o+AGE]=-R(.2,.6)*(big?1.3:1);D[o+VX]+=u.x*s*.6;D[o+VZ]+=u.z*s*.6}}
  // debris chunks
  if(med){const nd=cnt(big?22:7);for(let i=0;i<nd;i++){const u=_a.set(R(-1,1),R(.2,1.3),R(-1,1)).normalize(),sp=R(4,11)*(big?1.4:1);
    const gc=rand();debris(x+u.x*.3,y+u.y*.3,z+u.z*.3,u.x*sp,u.y*sp,u.z*sp,R(.06,.16)*(big?1.6:1),R(.5,1),gc<.5?.2:.32,gc<.5?.2:.31,gc<.5?.22:.32)}}
  // ground interaction: shockwave ring, dust ring, scorch
  const reach=big?s*.9:s*.6;
  if(hAbove<reach+.5){const g=gy+.06;
    if(med){ring(x,g,z,0,1,0,s*.4,s*(big?4.2:2.8),big?.3:.2,.9,.45,.18,.6);ring(x,g+.05,z,0,1,0,s*.6,s*(big?5:3.4),big?1.6:1.1,.3,.27,.25,.55,K_SMOKE);
      const nr=cnt(big?16:8);for(let i=0;i<nr;i++){const a=i/nr*TAU+R(-.2,.2),sp=R(4,9)*(big?1.6:1);
        dust(x+Math.cos(a)*s*.3,g+.25,z+Math.sin(a)*s*.3,Math.cos(a)*sp,R(.3,1.4),Math.sin(a)*sp,R(1.4,2.6),s*.35,s*R(1,1.6),.65)}}
    // rain: water thrown off the wet ground, then the hot scorch keeps steaming for a few seconds
    if(WET>0){spray(x,g+.1,z,Math.round(cnt(big?44:med?22:6)*WET),big?15:9,big?7:4.5,big?.9:.6);steamVent(x,g,z,big?s*.8:s*.55,big?8:med?4.5:1.6,big?12:med?7:3)}
  }
  if(med)decalNear(x,y,z,reach+.6,s*(big?1.9:1.6),T_SCORCH,0,big?1:.7,big?30:20);
  else decalNear(x,y,z,.8,s*1.5,T_SCORCH,0,.5,12);
  lightFlash(x,y+(hAbove<1?.8:0),z,1.6*tr,.75*tg,.3*tb,big?16:med?9:4.5,big?s*9:s*7,big?.55:med?.32:.16)}
function energy(x,y,z,r,cr,cg,cb){// slam / parried shots: cyan burst, rings, no fire
  const gy=ground(x,z),hAbove=y-gy,s=Math.min(r,8),slam=now-lastSlam<.03;// slam: FX.slam already drew the ground ring
  glow(x,y,z,s*2.4,cr*2+1.2,cg*2+1.2,cb*2+1.2,.14,true);
  {const o=glow(x,y,z,s*3.2,cr*2,cg*2,cb*2,.12,false,T_FLARE);D[o+ROT]=R(0,TAU)}
  if(slam){}else if(hAbove<s*.8)ring(x,gy+.05,z,0,1,0,s*.3,s*2.6,.4,cr*2.5,cg*2.5,cb*2.5,1);
  else{const o=P(x,y,z,0,0,0,.3,s*.4,s*2.4,T_RING,K_ADD,M_BB);D[o+SC]=3;D[o+AC]=1;col(o,cr*2.5,cg*2.5,cb*2.5,1)}
  if(slam){for(let i=0,m=cnt(18+s*2);i<m;i++){const a=R(0,TAU),ca=Math.cos(a),sa=Math.sin(a);// radial and low: no vertical streaks through a first-person view
    sparks(x+ca*.9,gy+.15,z+sa*.9,1,ca,R(.05,.3),sa,.2,s*1.2,s*2.5+5,cr*1.5+.3,cg*1.6+.3,cb*1.8+.3,.5,.05,9,F_BOUNCE)}}
  else sparks(x,y,z,cnt(28+s*4),0,.5,0,1,s*2,s*5+6,cr*1.5+.3,cg*1.6+.3,cb*1.8+.3,.6,.06,9,F_BOUNCE);
  for(let i=0,n=cnt(10);i<n;i++){const o=P(x+R(-1,1)*s*.3,y+R(0,.5)*s*.3,z+R(-1,1)*s*.3,R(-1,1)*s*.8,R(.5,2.5),R(-1,1)*s*.8,R(.6,1.3),.09,.03,T_GLOW,K_ADD,M_BB);
    D[o+DRAG]=1.5;D[o+GRAV]=-.6;D[o+AC]=2;D[o+FLG]=F_FLICK;col(o,cr*3,cg*3,cb*3,1)}
  lightFlash(x,y+(slam?1.4:.6),z,cr*.8+.1,cg+.1,cb+.15,slam?3.2:7,s*4+4,slam?.22:.28)}
function metalBurst(x,y,z,r,cr,cg,cb){// blade hits: white-hot spark spray + flash
  glow(x,y,z,r*1.6,3,2.6,2.2,.07,true);
  {const o=glow(x,y,z,r*2.8,2.4,1.6,1,.08,false,T_FLARE);D[o+ROT]=R(0,TAU)}
  _a.subVectors(camPos,_b.set(x,y,z)).normalize();
  sparks(x,y,z,cnt(26),-_a.x*.3,.35,-_a.z*.3,1,5,15,2.6,1.3,.45,.5,.06,18,F_BOUNCE);
  sparks(x,y,z,cnt(8),0,1,0,1,2,6,3,2.5,2,.18,.04,6,0);
  smoke(x,y,z,0,.5,0,.8,r*.25,r*.9,.3,.35,.4);
  lightFlash(x,y,z,1.4,1,.75,3.5,5,.08)}
// the frame landing from orbit: short hot flash, a fast pale shock ring and a pale dust torus rolling out over the
// ground, ground chunks and a crack mark. Only a few thin grey smoke wisps (no fireball, no dark wall)
function frameLand(x,y,z){const g=ground(x,z)+.06,dr=.48,dg=.4,db=.35;// 0xb8aaa0
  glow(x,g+1.4,z,8,3,2.2,1.5,.13,true);
  {const o=glow(x,g+1.2,z,15,1.5,1.15,.8,.1,false,T_FLARE);D[o+ROT]=R(0,TAU)}
  ring(x,g+.04,z,0,1,0,3,30,.38,1.3,1,.75,.6);
  {const o=ring(x,g,z,0,1,0,5,34,1.7,dr,dg,db,.62,K_SMOKE);col(o,dr,dg,db,.62)}
  for(let i=0,n=cnt(30);i<n;i++){const a=i/n*TAU+R(-.15,.15),ca=Math.cos(a),sa=Math.sin(a),sp=R(9,19);
    const o=dust(x+ca*2.4,g+.3,z+sa*2.4,ca*sp,R(.3,1.6),sa*sp,R(1.3,2.3),1.4,R(3.5,5.5),.85);const sh=R(.92,1.08);col(o,dr*sh,dg*sh,db*sh,.6)}
  for(let i=0,n=cnt(5);i<n;i++){const a=R(0,TAU);smoke(x+Math.cos(a)*2,g+R(.5,2),z+Math.sin(a)*2,Math.cos(a)*2,R(1,2.5),Math.sin(a)*2,R(1.4,2.2),2,R(4,6),.4,.3,.4)}
  for(let i=0,n=cnt(26);i<n;i++){const a=R(0,TAU),ca=Math.cos(a),sa=Math.sin(a);
    const o=P(x+ca*1.6,g+.2,z+sa*1.6,ca*R(8,20),R(1,5),sa*R(8,20),R(.3,.6),.07,.04,T_SPARK,K_ADD,M_VEL);D[o+GRAV]=14;D[o+DRAG]=1.2;D[o+STR]=R(.03,.045);D[o+COOL]=2.5;D[o+AC]=1;D[o+FLG]=F_BOUNCE;col(o,2.4,1.2,.4,1)}
  for(let i=0,n=cnt(12);i<n;i++){const a=R(0,TAU),sp=R(3,8);debris(x+Math.cos(a)*2.2,g+.2,z+Math.sin(a)*2.2,Math.cos(a)*sp,R(3,7),Math.sin(a)*sp,R(.08,.18),0,.32,.31,.33,R(2,3))}
  decal(x,g-.04,z,0,1,0,8,T_CRACK,0,.9,25,'ground',1.2);
  // rain: a sheet of water blown off the ground and the hot thrusters steaming over the crater
  if(WET>0){spray(x,g+.15,z,Math.round(cnt(50)*WET),17,6,.9);steamVent(x,g,z,2.6,4.5,9)}
  lightFlash(x,g+2.5,z,1.5,1.15,.8,10,28,.3)}

// tracer(a,b,color): hot beam with a retracting tail; also a muzzle light flash
function trAdd(ax,ay,az,b,c,w){const i=trNext;trNext=(trNext+1)%TRN;
  trA[i*3]=ax;trA[i*3+1]=ay;trA[i*3+2]=az;trB[i*3]=b.x;trB[i*3+1]=b.y;trB[i*3+2]=b.z;trAge[i]=0;trLife[i]=w>1?.1:.11;trC[i*3]=c.r*2.2+.4;trC[i*3+1]=c.g*2.2+.3;trC[i*3+2]=c.b*2.2+.2;trW[i]=w}
// frame cannon muzzle: hot core, a forward tongue and three short petals around the barrel axis
function muzzle(x,y,z,dx,dy,dz){glow(x,y,z,.6,6,3.6,1.5,.05,false);
  {const o=P(x+dx*.12,y+dy*.12,z+dz*.12,dx*16,dy*16,dz*16,.05,.13,.1,T_SPARK,K_ADD,M_VEL);D[o+STR]=.04;D[o+AC]=1;col(o,5,2.8,1,1)}
  if(Math.abs(dy)>.9)_b.set(1,0,0);else _b.set(0,1,0);_c.set(dx,dy,dz);_d.crossVectors(_b,_c).normalize();_e.crossVectors(_c,_d);const r0=rand()*TAU;
  for(let k=0;k<3;k++){const t=r0+k*TAU/3,cs=Math.cos(t),sn=Math.sin(t),px=_d.x*cs+_e.x*sn+dx*.35,py=_d.y*cs+_e.y*sn+dy*.35,pz=_d.z*cs+_e.z*sn+dz*.35;
    const o=P(x,y,z,px*9,py*9,pz*9,.04,.075,.05,T_SPARK,K_ADD,M_VEL);D[o+STR]=.028;D[o+AC]=1;col(o,4.5,2.4,.8,1)}}
FX.tracer=function(a,b,color){if(!ready)return;const c=hexLin(color==null?0xffd9a0:color);
  if(!plMech){trAdd(a.x,a.y,a.z,b,c,1);lightFlash(a.x,a.y,a.z,c.r+.2,c.g*.8+.1,c.b*.5,2.2,7,.05);return}
  // frame twin rotary: both barrels fire (the second muzzle mirrors the first across the view's vertical plane),
  // heavier tracers with a .06 m core, muzzle flashes and a stronger muzzle light on the ground ahead
  const me=camera.matrixWorld.elements,rl=Math.hypot(me[0],me[1],me[2])||1,rx=me[0]/rl,ry=me[1]/rl,rz=me[2]/rl;
  const m=(a.x-me[12])*rx+(a.y-me[13])*ry+(a.z-me[14])*rz,bx=a.x-2*m*rx,by=a.y-2*m*ry,bz=a.z-2*m*rz;
  trAdd(a.x,a.y,a.z,b,c,2);trAdd(bx,by,bz,b,c,2);
  for(let s=0;s<2;s++){const x=s?bx:a.x,y=s?by:a.y,z=s?bz:a.z;_a.set(b.x-x,b.y-y,b.z-z).normalize();muzzle(x,y,z,_a.x,_a.y,_a.z)}
  lightFlash((a.x+bx)*.5,(a.y+by)*.5,(a.z+bz)*.5,c.r+.3,c.g*.8+.15,c.b*.5,4.5,14,.06)};
// hitscan hit on world geometry: sparks + dust + bullet hole oriented by the surface normal
FX.impact=function(p,n,dir,heavy){if(!ready)return;const k=heavy?1.6:1;
  let nx=0,ny=1,nz=0;if(n){nx=n.x;ny=n.y;nz=n.z}else if(dir){nx=-dir.x;ny=-dir.y;nz=-dir.z}
  const x=p.x+nx*.04,y=p.y+ny*.04,z=p.z+nz*.04;
  let rx=nx,ry=ny,rz=nz;if(dir){const d=dir.x*nx+dir.y*ny+dir.z*nz;rx=dir.x-2*d*nx;ry=dir.y-2*d*ny;rz=dir.z-2*d*nz}
  glow(x,y,z,.9*k,3.4,2.3,1.2,.07,true);
  {const o=glow(x,y,z,1.5*k,2.2,1.4,.7,.06,false,T_FLARE);D[o+ROT]=R(0,TAU)}
  sparks(x,y,z,cnt(9*k),rx*.6+nx*.6,ry*.6+ny*.6+.2,rz*.6+nz*.6,.75,4,13*k,2.4,1.2,.4,.45,.065,15,F_BOUNCE);
  for(let i=0,m=2+(rand()*2|0);i<m;i++){const ux=rx*.6+nx*.6+R(-.6,.6),uy=ry*.6+ny*.6+.2+R(-.6,.6),uz=rz*.6+nz*.6+R(-.6,.6),L=Math.hypot(ux,uy,uz)||1,sp=R(4,9)/L;// a few thick short sparks
    const o=P(x,y,z,ux*sp,uy*sp,uz*sp,R(.12,.2),.085,.06,T_SPARK,K_ADD,M_VEL);D[o+GRAV]=12;D[o+DRAG]=1.4;D[o+STR]=R(.04,.055);D[o+COOL]=2;D[o+AC]=1;D[o+FLG]=F_BOUNCE;col(o,2.6,1.35,.45,1)}
  for(let i=0,m=cnt(2*k);i<m;i++){const o=dust(x,y,z,nx*R(.6,1.8)+R(-.3,.3),ny*R(.6,1.8)+R(0,.4),nz*R(.6,1.8)+R(-.3,.3),R(.8,1.5),.12*k,R(.7,1.1)*k,.5);D[o+DRAG]=2.2}
  if(WET>0&&ny>.6)spray(x,y,z,Math.round(cnt(8*k)*WET),2.4*k,3.4*k,.45);// rain: a little crown of water off wet ground / roofs
  if(rand()<(heavy?.6:.3))debris(x,y,z,nx*R(2,4)+R(-1.5,1.5),ny*R(2,4)+R(1,3),nz*R(2,4)+R(-1.5,1.5),R(.025,.05)*k,.3,.3,.28,.3,R(1,1.8));
  // bullet hole on the box face the ray hit
  const b=boxAt(p.x-nx*.02,p.y-ny*.02,p.z-nz*.02)||(p.y<.05?'ground':null);
  decal(p.x,p.y,p.z,nx,ny,nz,R(.36,.44)*k,T_HOLE,0,1.6,14,b,.3);// dark crater >= .12 m, dust ring, hot rim for ~.3 s
  lightFlash(x,y,z,1.2,.8,.45,1.6*k,3.5*k,.06)};
// hitscan hit on an enemy: bright metal sparks spraying back toward the shooter
FX.hitEnemy=function(p,dir,type){if(!ready)return;const x=p.x,y=p.y,z=p.z;
  glow(x,y,z,.7,3.5,2.6,1.8,.06,true);
  {const o=glow(x,y,z,1.3,2.2,1.4,.7,.06,false,T_FLARE);D[o+ROT]=R(0,TAU)}
  const dx=dir?-dir.x:0,dy=dir?-dir.y:1,dz=dir?-dir.z:0;
  sparks(x,y,z,cnt(14),dx*.7,dy*.7+.25,dz*.7,.8,4,14,2.8,1.5,.5,.5,.05,16,F_BOUNCE);
  if(rand()<.5)smoke(x,y,z,dx,.6,dz,.7,.15,.6,.18,.45,.6);
  lightFlash(x,y,z,1.3,.9,.6,2,4,.05)};

/* ---------------------------------------------------------- projectiles --- */
// fire(): owner 'e'/'p', from, dir, splash radius r, colour, size -> handle (stands in for the old mesh)
FX.proj=function(owner,from,dir,r,color,size){let h=null;for(let i=0;i<handles.length;i++)if(!handles[i].on){h=handles[i];break}
  if(!h){h=mkHandle();handles.push(h)}// pool exhausted (very rare): grow, never steal a live projectile's handle
  h.on=true;h.owner=owner;h.kind=r>=3?1:0;h.size=size||.3;h.age=0;h.parried=false;h.smokeAcc=0;h.seed=rand()*10;
  h.position.copy(from);h.prev.copy(from);if(dir)h.dir.copy(dir).normalize();
  const c=hexLin(color==null?0xff3a2a:color);h.r=c.r;h.g=c.g;h.b=c.b;
  if(!ready){h.trail=-1;return h}
  if(h.kind===0){h.trail=trailNew(0,h.size*1.1,h.r*2.5+.2,h.g*2+.05,h.b*2+.05,1,.16,.3,.6);trailPush(h.trail,from.x,from.y,from.z);
    glow(from.x,from.y,from.z,1.1,h.r*3,h.g*2.5,h.b*2.5,.08,true)}
  else{h.trail=trailNew(0,h.size*.8,3,1.3,.35,1,.07,.3,.9);trailPush(h.trail,from.x,from.y,from.z);
    glow(from.x,from.y,from.z,1.6,3,1.6,.6,.08,true);
    for(let i=0;i<4;i++)smoke(from.x,from.y,from.z,R(-1,1)+h.dir.x*2,R(0,1)+h.dir.y*2,R(-1,1)+h.dir.z*2,R(.7,1.2),.3,1.4,.4,.5,.6)}
  return h};
FX.parry=function(h,p){if(!h||!h.on)return;h.parried=true;h.r=.25;h.g=.8;h.b=1.15;
  const x=p?p.x:h.position.x,y=p?p.y:h.position.y,z=p?p.z:h.position.z;
  if(ready){trailEnd(h.trail);h.trail=trailNew(0,h.kind?h.size*.8:h.size*1.1,.5,2.2,3.2,1,.22,.3,1);trailPush(h.trail,x,y,z);
    glow(x,y,z,.8,.6,1.4,1.8,.1,true);{const o=glow(x,y,z,2.2,.4,1.1,1.6,.12,false,T_FLARE);D[o+ROT]=R(0,TAU)}
    {const o=P(x,y,z,0,0,0,.22,.3,2,T_RING,K_ADD,M_BB);D[o+SC]=3;D[o+AC]=1;col(o,.5,1.6,2.2,1)}
    sparks(x,y,z,cnt(22),0,.2,0,1,4,12,.8,2.2,3,.4,.04,8,0);
    lightFlash(x,y,z,.4,1,1.3,4,7,.14)}};
FX.projEnd=function(h){if(!h||!h.on)return;h.on=false;trailEnd(h.trail);h.trail=-1};
function updProjectiles(dt){let ne=0,npl=0;
  for(let i=0;i<handles.length;i++){const h=handles[i];if(!h.on)continue;h.age+=dt;
    const p=h.position;_a.subVectors(p,h.prev);const L=_a.length();if(L>1e-4)h.dir.copy(_a).divideScalar(L);
    if(h.kind===0){// plasma bolt: white core, coloured halo, ribbon trail, shed embers
      trailPush(h.trail,p.x,p.y,p.z);
      const fl=.85+.15*Math.sin(now*60+h.seed*7);
      glow(p.x,p.y,p.z,h.size*5.5*fl,h.r*2.6,h.g*2.2,h.b*2.2,TR,false);
      glow(p.x,p.y,p.z,h.size*2.2,2.4+h.r,2.2+h.g,2+h.b,TR,false);
      if(dt>0&&rand()<dt*30){const o=P(p.x,p.y,p.z,R(-1,1),R(-1,1),R(-1,1),R(.15,.35),h.size*.5,.02,T_GLOW,K_ADD,M_BB);D[o+AC]=1;col(o,h.r*3,h.g*2.5,h.b*2.5,1)}
      lightReq(p.x,p.y,p.z,h.r+.1,h.g*.8+.05,h.b*.8+.05,2.2,6)}
    else{// rocket: body, exhaust flame, smoke trail
      const sc=h.size/.4,q=_q.setFromUnitVectors(Z1,h.dir);_s.set(sc,sc,sc);
      const pl=h.owner==='p'&&!h.parried,mesh=pl?rocketP:rocketE,idx=pl?npl++:ne++;
      if(idx<48){_m.compose(p,q,_s);mesh.setMatrixAt(idx,_m)}
      const nx=p.x-h.dir.x*.56*sc,ny=p.y-h.dir.y*.56*sc,nz=p.z-h.dir.z*.56*sc;
      trailPush(h.trail,nx,ny,nz);
      const hot=h.parried;const fl=.8+.2*Math.sin(now*80+h.seed);
      glow(nx,ny,nz,1.8*sc*fl,hot?.8:3.2,hot?2.4:1.6,hot?3.4:.5,TR,false);glow(nx,ny,nz,.5*sc,4,3.4,2.6,TR,false);
      {const o=P(nx-h.dir.x*.25*sc,ny-h.dir.y*.25*sc,nz-h.dir.z*.25*sc,-h.dir.x*20,-h.dir.y*20,-h.dir.z*20,TR,.42*sc,.42*sc,T_SPARK,K_ADD,M_VEL);D[o+STR]=.05;col(o,hot?.8:3.5,hot?2.6:1.5,hot?3.6:.4,1)}
      // the player's own rockets leave the pods about a metre from the pilot's eyes: their smoke starts sparse, small and thin and builds up
      // with distance from the camera (full trail from ~18 m), else every salvo walls off the cockpit view for one or two seconds.
      // Enemy rockets keep the full trail (it is the threat cue).
      let nf=1;if(pl){const t=clamp((Math.hypot(nx-camPos.x,ny-camPos.y,nz-camPos.z)-3)/15,0,1);nf=t*t*(3-2*t)}
      const Ls=L*(.35+.65*nf);h.smokeAcc+=Ls;while(h.smokeAcc>.34){h.smokeAcc-=.34;const k=h.smokeAcc/(Ls||1);
        const o=smoke(nx-_a.x*k+R(-.1,.1),ny-_a.y*k+R(-.1,.1),nz-_a.z*k+R(-.1,.1),R(-.4,.4)-h.dir.x*1.5,R(0,.5)-h.dir.y*1.5,R(-.4,.4)-h.dir.z*1.5,R(1.5,2.4),R(.7,1)*sc*(.5+.5*nf),R(2,3)*sc*(.45+.55*nf),.42,R(.3,.4)*(.15+.85*nf),.7);// puffs overlap from birth: a continuous trail, not a string of beadsD[o+GRAV]=-.3;D[o+DRAG]=2.2;
        if(hot)col(o,.3,.5,.6,.3)}
      lightReq(nx,ny,nz,hot?.4:1.4,hot?1:.7,hot?1.4:.25,3.5,9)}
    h.prev.copy(p)}
  rocketE.count=Math.min(48,ne);rocketP.count=Math.min(48,npl);rocketE.visible=ne>0;rocketP.visible=npl>0;
  if(ne)rocketE.instanceMatrix.needsUpdate=true;if(npl)rocketP.instanceMatrix.needsUpdate=true}

/* ------------------------------------------------------- movement fx ---- */
let lastSlam=-9,lastLand=-9;
FX.land=function(p,vy){if(!ready||vy<9||now-lastSlam<.1)return;lastLand=now;const k=clamp((vy-9)/30,0,1),g=ground(p.x,p.z)+.05;
  ring(p.x,g,p.z,0,1,0,.3,1.6+k*2.5,.45,.55,.5,.48,.35+.3*k,K_SMOKE);
  const n=cnt(6+k*10);for(let i=0;i<n;i++){const a=i/n*TAU+R(-.3,.3),sp=R(2,4.5)*(1+k);dust(p.x+Math.cos(a)*.3,g+.12,p.z+Math.sin(a)*.3,Math.cos(a)*sp,R(.1,.7),Math.sin(a)*sp,R(.7,1.3),.25,R(.8,1.4)*(1+k*.6),.55)}
  if(vy>20){for(let i=0,m=cnt(3+k*5);i<m;i++){const a=R(0,TAU),ca=Math.cos(a),sa=Math.sin(a);debris(p.x+ca*.9,g+.05,p.z+sa*.9,ca*R(1.5,3.5),R(2,4),sa*R(1.5,3.5),R(.03,.07),0,.31,.31,.33,R(1.2,2))}
    if(vy>28)decal(p.x,g-.05,p.z,0,1,0,1.6+k,T_CRACK,0,0,14,'ground')}
  if(WET>0)spray(p.x,g+.08,p.z,Math.round(cnt(8+k*16)*WET),3+k*5,2+k*2.5,.5,.45)};// rain: water splashed out from under the feet
FX.slam=function(p,fall){if(!ready)return;lastSlam=now;const k=clamp(fall/40,0,1),x=p.x,z=p.z,g=ground(x,z)+.05;
  // grey dust torus rolling out along the ground
  ring(x,g,z,0,1,0,1,11+k*9,1,.5,.5,.53,.6,K_SMOKE);
  for(let i=0,n=cnt(22+k*16);i<n;i++){const a=i/n*TAU+R(-.15,.15),ca=Math.cos(a),sa=Math.sin(a),sp=R(7,14)*(1+k*.6);
    const o=dust(x+ca*1.3,g+.25,z+sa*1.3,ca*sp,R(.2,1.1),sa*sp,R(1.1,1.9),.7,R(2,3.2)*(1+k*.5),.85);const sh=R(.9,1.08);col(o,.5*sh,.5*sh,.53*sh,.64)}
  // cyan shock ring: 6-10 m across within .15 s at double brightness, plus a fainter, wider echo
  ring(x,g+.03,z,0,1,0,1,8+k*5,.32,.5,1.4,1.9,1);
  ring(x,g+.04,z,0,1,0,2,12+k*8,.55,.15,.42,.58,.8);
  // concrete chunks thrown outward (they start outside the player's feet, so none fly through a first-person camera)
  for(let i=0,m=cnt(8+k*10);i<m;i++){const a=R(0,TAU),ca=Math.cos(a),sa=Math.sin(a),sp=R(3,7);
    debris(x+ca*1.4,g+.12,z+sa*1.4,ca*sp,R(3,6)*(1+k*.4),sa*sp,R(.05,.12)*(1+k*.5),k*.4,.32,.32,.34,R(1.8,3))}
  // low cyan sparks skidding outward along the ground
  for(let i=0,m=cnt(20);i<m;i++){const a=R(0,TAU),ca=Math.cos(a),sa=Math.sin(a);sparks(x+ca*.9,g+.15,z+sa*.9,1,ca,R(.05,.35),sa,.15,4,12,.8,2.2,3,.5,.04,14,F_BOUNCE)}
  decal(x,g-.03,z,0,1,0,4.5+k*4,T_CRACK,1,1.4,20,'ground');
  if(WET>0)spray(x,g+.1,z,Math.round(cnt(36+k*30)*WET),10+k*6,3.5+k*2,.7,1.3)};// rain: a crown of water blasted off the ground
FX.pad=function(p){if(!ready)return;const x=p.x,z=p.z,g=(p.y||0)+.25;
  for(let i=0;i<3;i++){const o=ring(x,g+i*.6,z,0,1,0,1.6,3.2+i*.9,.35+i*.08,.6,2.6,3.6,1);D[o+VY]=7+i*5;D[o+AGE]=-i*.04}
  glow(x,g+.5,z,4,.6,2.2,3,.18,true);
  sparks(x,g,z,cnt(26),0,1,0,.35,8,20,.7,2.2,3,.55,.05,10,0);
  for(let i=0,n=cnt(8);i<n;i++){const a=i/8*TAU;const o=dust(x+Math.cos(a)*1.8,g,z+Math.sin(a)*1.8,Math.cos(a)*3,R(.5,2),Math.sin(a)*3,R(.5,.8),.4,1.6,.3);col(o,.62,.7,.78,.22)}
  lightFlash(x,g+1,z,.35,1,1.3,7,12,.3)};
FX.dash=function(p,d){if(!ready)return;// air shock: wind streaks rushing past the camera plus a faint pressure puff
  for(let i=0,n=cnt(16);i<n;i++){const a=R(0,TAU),rr=R(.9,2.6);
    _a.set(-d.z,0,d.x).multiplyScalar(Math.cos(a)*rr);_a.y=Math.sin(a)*rr*.7;
    const o=P(camPos.x+d.x*R(2,9)+_a.x,camPos.y+_a.y,camPos.z+d.z*R(2,9)+_a.z,-d.x*R(6,14),0,-d.z*R(6,14),R(.18,.32),.025,.02,T_SPARK,K_ADD,M_VEL);
    D[o+STR]=.045;D[o+FLG]=F_REL;D[o+AC]=2;col(o,1.1,1.25,1.4,.55)}
  {const o=P(p.x-d.x*.6,p.y+1,p.z-d.z*.6,-d.x*3,0,-d.z*3,.35,.6,2.4,T_PUFF,K_SMOKE,M_BB);D[o+AC]=3;D[o+FIN]=.05;col(o,.6,.65,.75,.25)}
  {const o=ring(p.x-d.x*.8,p.y+1,p.z-d.z*.8,d.x,0,d.z,.3,2.2,.22,.7,1.5,2,.8);D[o+VX]=-d.x*4;D[o+VZ]=-d.z*4}};
FX.wall=function(p,n){if(!ready)return;const x=p.x-n.x*.42,y=p.y+.4,z=p.z-n.z*.42;
  sparks(x,y,z,cnt(12),n.x*.6,.3,n.z*.6,.7,2,7,2.4,1.2,.4,.35,.045,14,F_BOUNCE);
  for(let i=0;i<3;i++)dust(x,y+R(0,.8),z,n.x*R(.5,1.5),R(0,.5),n.z*R(.5,1.5),R(.5,.9),.2,.9,.45)};
FX.djump=function(p){if(!ready)return;const y=p.y+.1;
  ring(p.x,y,p.z,0,1,0,.3,1.9,.3,.6,1.6,2.1,.8);
  for(let i=0,n=cnt(8);i<n;i++){const a=i/8*TAU;const o=P(p.x+Math.cos(a)*.25,y,p.z+Math.sin(a)*.25,Math.cos(a)*2.5,-1.5,Math.sin(a)*2.5,R(.35,.6),.25,1.1,T_PUFF,K_SMOKE,M_BB);
    D[o+AC]=3;D[o+FIN]=.05;D[o+DRAG]=3;col(o,.7,.72,.8,.35)}
  sparks(p.x,y,p.z,cnt(10),0,-1,0,.5,3,7,.8,1.9,2.6,.25,.035,6,0)};
// frame jetpack: call every tick while thrusting
let jetUntil=-1,jetF=null,jetAcc=0;
FX.jet=function(F){jetUntil=now+.08;jetF=F};
// grapple: called every tick while attached with the anchor point
let grapT=null,grapShot=0,grapAtt=false,grapRetract=-1;const grapPt=new V3(),grapHead=new V3(),grapFrom=new V3(),grapLast=new V3();
// a new target object restarts the shot; the same object is followed every frame (js/rodeo.js reels onto a walking mech through one
// persistent point; the game's own grapple points are fresh, never-mutated vectors, so following them is a no-op)
FX.grap=function(t){if(!t)return;if(t!==grapT){grapT=t;grapPt.copy(t);grapShot=0;grapAtt=false;grapRetract=-1}else grapPt.copy(t)};

/* ambient motes, wind streaks, slide / wallrun / drop / jet emitters */
let moteTarget=0,moteN=0,slideAcc=0,wallAcc=0,windAcc=0,dropAcc=0,dropTrail=-1;
const moteCount=()=>QL()<1?0:QL()<2?40:70;
let pl=null,plMech=false,plFrame=null,plLines=true;
let frameWasDrop=false;// the frame was still falling at the last rendered frame (FX.boom spots the landing boom)
FX.player=function(P0,inMech,frame,lines){pl=P0;plMech=inMech;plFrame=frame;plLines=lines!==false;frameWasDrop=!!(frame&&frame.dropping)};
function spawnMote(around){const o=P(camPos.x+R(-14,14),camPos.y+R(-5,9),camPos.z+R(-14,14),R(-.15,.15),R(-.05,.12),R(-.15,.15),1e9,0,0,T_GLOW,K_ADD,M_BB);
  const ember=rand()<.3;D[o+S0]=D[o+S1]=ember?R(.03,.06):R(.025,.05);D[o+FLG]=F_MOTE|F_REL|F_FLICK;D[o+STR]=.06;D[o+AC]=9;
  if(ember)col(o,3,1.1,.3,R(.5,1));else col(o,1.3,1.05,.8,R(.25,.5));D[o+HEAT]=ember?1:0;moteN++}
function emitters(dt){
  // motes
  const mt=WET>0?Math.round(moteTarget*(1-.85*WET)):moteTarget;// rain washes the floating dust / embers out of the air
  if(moteN<mt)for(let i=0;i<3&&moteN<mt;i++)spawnMote();
  if(moteN>mt){for(let i=np-1;i>=0&&moteN>mt;i--)if(D[i*S+FLG]&F_MOTE){D[i*S+AGE]=D[i*S+LIFE]=1;D[i*S+FLG]=0;moteN--}}
  // dt=0 (pause / hitstop): no new emission, but the steady transient glows of the frame drop and jetpack are
  // still drawn below so they do not blink
  const P0=dt>0?pl:null;
  if(P0&&!plMech){const hs=Math.hypot(P0.vel.x,P0.vel.z);
    // slide: boot sparks and a low dust wake
    if(P0.slide&&P0.ground&&hs>3){slideAcc+=dt*clamp(hs*2.2,0,60);const fx=P0.vel.x/hs,fz=P0.vel.z/hs,g=ground(camPos.x,camPos.z);
      while(slideAcc>1){slideAcc--;const side=rand()<.5?-1:1,bx=camPos.x+fx*.55-fz*side*.16,bz=camPos.z+fz*.55+fx*side*.16;
        const sk=rand()<.6;if(sk&&WET>0&&rand()<.55*WET)spray(bx,g+.05,bz,1,R(1,3),R(1.5,3.5),.4);// rain: a rooster tail of water
        else if(sk){const o=P(bx,g+.04,bz,-fx*R(2,6)+R(-1.5,1.5)+P0.vel.x*.6,R(.8,3),-fz*R(2,6)+R(-1.5,1.5)+P0.vel.z*.6,R(.15,.35),.04,.025,T_SPARK,K_ADD,M_VEL);
          D[o+GRAV]=14;D[o+STR]=.03;D[o+COOL]=2.5;D[o+AC]=1;D[o+FLG]=F_BOUNCE;col(o,2.4,1.1,.35,1)}
        else dust(bx,g+.1,bz,-fx*R(.5,1.5)+P0.vel.x*.3,R(.2,.6),-fz*R(.5,1.5)+P0.vel.z*.3,R(.5,.9),.15,R(.6,1),.32)}}
    else slideAcc=0;
    // wallrun: hand/boot scrape sparks along the wall
    if(P0.wall){wallAcc+=dt*clamp(hs*2.6,0,55);const n=P0.wall,fx=P0.vel.x/(hs||1),fz=P0.vel.z/(hs||1);
      while(wallAcc>1){wallAcc--;const hand=rand()<.55,y=hand?camPos.y-.35:P0.pos.y+R(.05,.5),x=camPos.x-n.x*.43+fx*(hand?.55:.1),z=camPos.z-n.z*.43+fz*(hand?.55:.1);
        if(rand()<.75){const o=P(x,y,z,-fx*R(1,4)+n.x*R(.5,3)+P0.vel.x*.7,R(-.5,2),-fz*R(1,4)+n.z*R(.5,3)+P0.vel.z*.7,R(.15,.4),.035,.02,T_SPARK,K_ADD,M_VEL);
          D[o+GRAV]=14;D[o+STR]=.03;D[o+COOL]=2.5;D[o+AC]=1;col(o,2.4,1.15,.4,1)}
        else{const o=dust(x,y,z,n.x*R(.3,1),R(-.2,.3),n.z*R(.3,1),R(.4,.7),.1,.6,.3);D[o+GRAV]=0}}}
    else wallAcc=0;
    // speed: world-space wind streaks rushing past (replace the flat overlay feel)
    if(plLines&&hs>16){windAcc+=dt*clamp((hs-16)*4,0,120);const fx=P0.vel.x/hs,fz=P0.vel.z/hs,vy=P0.vel.y/hs;
      while(windAcc>1){windAcc--;const a=R(0,TAU),rr=R(1.4,4.5),cx=Math.cos(a)*rr,cy=Math.sin(a)*rr*.75,d=R(10,22);
        const o=P(camPos.x+fx*d-fz*cx,camPos.y+vy*d+cy,camPos.z+fz*d+fx*cx,0,0,0,R(.3,.5),.018,.018,T_SPARK,K_ADD,M_VEL);
        D[o+STR]=.05;D[o+FLG]=F_REL;D[o+AC]=2;D[o+FIN]=.25;col(o,1,1.05,1.15,clamp((hs-16)/25,.15,.6))}}
    else windAcc=0}
  // frame re-entry: plasma sheath, burning trail and a smoke column from the sky
  const F=plFrame;
  if(F&&F.dropping){const x=F.pos.x,y=F.pos.y+3,z=F.pos.z;
    if(dropTrail<0){dropTrail=trailNew(0,2.6,3.5,1.5,.5,1,.7,1.5,.7)}if(dt>0)trailPush(dropTrail,x,y+1,z);
    // spread emission over the distance fallen this frame so the column is continuous, not dotted. The smoke is a thin
    // grey column high up only (none in the last 14 m), so the landing site is not buried in a dark wall
    const seg=Math.max(0,-F.vel.y*dt),alt=F.pos.y-(F.gy||0);dropAcc+=dt*100;while(dropAcc>1){dropAcc--;const yo=R(0,seg);
      fire(x+R(-1.2,1.2),y+yo+R(-1,2),z+R(-1.2,1.2),R(-2,2),R(20,40),R(-2,2),R(.25,.45),R(2,3),R(3.5,5),0,1,.85,.7);
      if(alt>14&&rand()<.3){const o=smoke(x+R(-1.5,1.5),y+yo+R(1,4),z+R(-1.5,1.5),R(-1,1),R(4,10),R(-1,1),R(2.2,3.2),R(2,3),R(5,7.5),.3,.4,1);D[o+GRAV]=-.2;D[o+DRAG]=1.2}}
    glow(x,y-1,z,9,3,1.4,.5,TR,false);
    lightReq(x,y,z,1.6,.8,.3,10,40)}
  else if(dropTrail>=0){trailEnd(dropTrail);dropTrail=-1}
  // jetpack plumes
  if(jetF&&now<jetUntil&&jetF.g){const F2=jetF,g=F2.g;g.updateMatrixWorld();jetAcc+=dt*50;const js=g.userData&&g.userData.jets,live=dt>0;
    const yw=F2.yaw||0,cs=Math.cos(yw),sn=Math.sin(yw);
    for(let s=0;s<2;s++){if(js&&js[s]){js[s].getWorldPosition(_e)}else{const lx=(s?.5:-.5),ly=3.3,lz=1.35;_e.set(F2.pos.x+lx*cs+lz*sn,F2.pos.y+ly,F2.pos.z-lx*sn+lz*cs)}
      const x=_e.x,y=_e.y,z=_e.z,bx=sn*.4,bz=cs*.4;
      glow(x,y-.2,z,1.6,3.5,1.8,.7,TR,false);
      {const o=P(x,y-.5,z,bx,-26,bz,TR,.9,.9,T_SPARK,K_ADD,M_VEL);D[o+STR]=.045;col(o,3.6,2.2,1,1);D[o+ROT]=0}
      if(live)for(let k=0;k<2;k++){fire(x+R(-.1,.1),y-.3,z+R(-.1,.1),bx*R(2,5)+R(-1,1),-R(12,20),bz*R(2,5)+R(-1,1),R(.12,.2),.55,R(1,1.5),0,1,.9,.8)}
      if(rand()<dt*34){const o=smoke(x+R(-.2,.2),y-1.4,z+R(-.2,.2),bx*4+R(-1.5,1.5),-R(4,8),bz*4+R(-1.5,1.5),R(1.1,1.8),.9,R(3.4,5),.36,.22,.3);D[o+GRAV]=-.8;D[o+ROTV]=R(-.8,.8)}}
    const gy=ground(F2.pos.x,F2.pos.z),alt=F2.pos.y-gy;
    if(alt<12&&rand()<dt*30*(1-alt/12)){const a=R(0,TAU),sp=R(6,12);dust(F2.pos.x+Math.cos(a)*1.5,gy+.3,F2.pos.z+Math.sin(a)*1.5,Math.cos(a)*sp,R(.3,1.2),Math.sin(a)*sp,R(1,1.8),1,R(2.5,4),.5);
      if(WET>0&&rand()<.7*WET){const o=steamP(F2.pos.x+Math.cos(a)*R(.5,2),gy+.2,F2.pos.z+Math.sin(a)*R(.5,2),R(1.2,2),.26*(1-alt/12)+.06,R(1,1.7));D[o+VX]+=Math.cos(a)*sp*.4;D[o+VZ]+=Math.sin(a)*sp*.4}}// rain: plume flashes the wet ground to steam
    lightReq(F2.pos.x+sn*1.3,F2.pos.y+2.5,F2.pos.z+cs*1.3,1.6,.8,.32,6,Math.min(26,alt+10))}
}

/* ------------------------------------------------------------- grapple --- */
function updCable(dt){
  const vis=FX.cable.visible&&grapT;
  if(vis){grapShot+=dt;}
  if(!vis&&grapT&&grapRetract<0){grapRetract=0;grapLast.copy(grapHead);grapT=null}
  // launcher position: viewmodel hook if provided, else lower-left of the view
  if(FX.cableFrom)FX.cableFrom(grapFrom);else grapFrom.copy(camPos).addScaledVector(camR,-.24).addScaledVector(camU,-.2).addScaledVector(camF,.42);
  let tx,ty,tz,fly=1,wig=0;
  if(vis){const L=grapFrom.distanceTo(grapPt),ft=clamp(L/320,.045,.16);fly=clamp(grapShot/ft,0,1);const e=1-(1-fly)*(1-fly);
    grapHead.lerpVectors(grapFrom,grapPt,e);
    if(fly>=1&&!grapAtt){grapAtt=true;const x=grapPt.x,y=grapPt.y,z=grapPt.z;
      glow(x,y,z,1.4,.8,2.4,3.4,.1,true);sparks(x,y,z,cnt(14),camPos.x-x,camPos.y-y,camPos.z-z,1.2,3,9,.9,2.2,3,.4,.04,12,F_BOUNCE);
      {const o=glow(x,y,z,2.2,.6,1.8,2.6,.1,false,T_FLARE);D[o+ROT]=R(0,TAU)}lightFlash(x,y,z,.35,1,1.3,3,6,.12)}
    wig=fly<1?(1-fly)*.5:Math.max(0,1-(grapShot-.12)*6)*.12}
  else if(grapRetract>=0){grapRetract+=dt;const k=clamp(grapRetract/.12,0,1);grapHead.lerpVectors(grapLast,grapFrom,k*k);wig=.25*(1-k);if(k>=1){grapRetract=-1;hookMesh.visible=false;return 0}}
  else{hookMesh.visible=false;return 0}
  tx=grapHead.x;ty=grapHead.y;tz=grapHead.z;
  // head mesh, pointing along the cable
  _a.set(tx-grapFrom.x,ty-grapFrom.y,tz-grapFrom.z);const L=_a.length()||1;_a.divideScalar(L);
  hookMesh.visible=true;hookMesh.position.set(tx,ty,tz);hookMesh.quaternion.setFromUnitVectors(Z1,_a);
  glow(tx,ty,tz,.5,.6,2,2.8,TR,false);
  if(vis)lightReq(tx,ty,tz,.3,.9,1.2,grapAtt?1.2:2.2,5);
  return L}
function writeCable(vi,ii,L){// ribbon points along a sagging, wiggling curve from the launcher to the head
  const N=28;const sag=Math.min(1.2,L*.02)*(grapAtt?(FX.cable.visible?.15:.6):1);
  _a.subVectors(grapHead,grapFrom).normalize();_b.crossVectors(_a,camF).normalize();stripLen=L;
  for(let k=0;k<N;k++){const t=k/(N-1);
    const wig=(grapAtt?Math.max(0,1-(grapShot-.12)*5)*.1:(1-t)*.0+.35*(1-Math.min(1,grapShot*8)))*Math.sin(t*L*.9-now*40)*Math.sin(t*Math.PI);
    const x=grapFrom.x+(grapHead.x-grapFrom.x)*t+_b.x*wig,y=grapFrom.y+(grapHead.y-grapFrom.y)*t-Math.sin(t*Math.PI)*sag+_b.y*wig,z=grapFrom.z+(grapHead.z-grapFrom.z)*t+_b.z*wig;
    rbuf[k*3]=x;rbuf[k*3+1]=y;rbuf[k*3+2]=z}
  return writeStrip(vi,ii,rbuf,N,.032,.0022,.3,.85,1,1,2,0,1,true)}
const rbuf=new Float32Array(TP*3+128*3);
// write a camera-facing strip from points pts[0..n) into the ribbon buffers. returns [vi,ii] packed as vi*65536... (use globals)
let RVI=0,RII=0,stripLen=1;
function writeStrip(vi,ii,pts,n,w0,pix,r,g,b,a,kind,fadeTail,core,isCable,floor){const fl=floor||0;
  const pa=rPos.array,ca=rC.array,ka=rK.array,ia=rIdx.array;
  if(vi+n*2>RVMAX||ii+(n-1)*6>RIMAX){RVI=vi;RII=ii;return}
  for(let k=0;k<n;k++){const x=pts[k*3],y=pts[k*3+1],z=pts[k*3+2];
    const k0=Math.max(0,k-1),k1=Math.min(n-1,k+1);let tx=pts[k1*3]-pts[k0*3],ty=pts[k1*3+1]-pts[k0*3+1],tz=pts[k1*3+2]-pts[k0*3+2];
    const vx=x-camPos.x,vy=y-camPos.y,vz=z-camPos.z,dist=Math.sqrt(vx*vx+vy*vy+vz*vz)+1e-4;
    let sx=ty*vz-tz*vy,sy=tz*vx-tx*vz,sz=tx*vy-ty*vx;const sl=Math.sqrt(sx*sx+sy*sy+sz*sz)||1;
    const t=k/(n-1);let w=Math.max(w0,dist*pix);const al=a*(fadeTail?fl+(1-fl)*Math.pow(t,fadeTail):1)*Math.min(1,w0/(dist*pix)*1.5+.25);
    w*=.5;sx=sx/sl*w;sy=sy/sl*w;sz=sz/sl*w;
    const o=(vi+k*2)*3;pa[o]=x+sx;pa[o+1]=y+sy;pa[o+2]=z+sz;pa[o+3]=x-sx;pa[o+4]=y-sy;pa[o+5]=z-sz;
    const c=(vi+k*2)*4;ca[c]=ca[c+4]=r;ca[c+1]=ca[c+5]=g;ca[c+2]=ca[c+6]=b;ca[c+3]=ca[c+7]=isCable?a:al;
    const u=isCable?t*stripLen:t;ka[c]=ka[c+4]=u;ka[c+1]=1;ka[c+5]=-1;ka[c+2]=ka[c+6]=kind;ka[c+3]=ka[c+7]=core;
    if(k<n-1){const q=vi+k*2;ia[ii++]=q;ia[ii++]=q+1;ia[ii++]=q+2;ia[ii++]=q+1;ia[ii++]=q+3;ia[ii++]=q+2}}
  RVI=vi+n*2;RII=ii}

/* ========================================================== update ======= */
FX.clear=function(){if(!ready)return;killAll(true);tOn.fill(0);trAge.fill(9);dOn.fill(0);dLive=0;nb=0;leAge.fill(99);svT.fill(9);
  for(const h of handles)h.on=false;grapT=null;grapRetract=-1;FX.cable.visible=false;hookMesh.visible=false;jetF=null;dropTrail=-1;
  bMesh.count=0;bMesh.visible=false;rocketE.visible=rocketP.visible=false;dMesh.visible=false};

FX.update=function(dtReal){if(!ready)return;
  const ts=FX.ts==null?1:FX.ts,dt=Math.min(.05,dtReal)*ts;now+=dt;uTime.value=now;
  camera.updateMatrixWorld();const me=camera.matrixWorld.elements;
  camPos.set(me[12],me[13],me[14]);camR.set(me[0],me[1],me[2]).normalize();camU.set(me[4],me[5],me[6]).normalize();camF.set(-me[8],-me[9],-me[10]).normalize();
  if(!camInit){camPrev.copy(camPos);camInit=true}
  if(dtReal>0){_a.subVectors(camPos,camPrev);const L=_a.length();if(L>12)camVel.set(0,0,0);else camVel.lerp(_a.divideScalar(Math.max(dtReal,1e-3)),.5)}
  camPrev.copy(camPos);
  // fog from the scene (whatever the gfx module set)
  const f=scene.fog;if(f){const c=f.color;fogU.uFogC.value.set(c.r,c.g,c.b);if(f.isFogExp2)fogU.uFogP.value.set(0,0,f.density);else fogU.uFogP.value.set(f.near,f.far,0);
    if(GFXV){const g=WB.gfx.fog;fogU.uFogH.value.set(f.near,f.far,g.start||0,g.base||0)}}// gfx: near/far = density at y=0 and height falloff
  else{fogU.uFogP.value.set(1e9,2e9,0);fogU.uFogH.value.set(0,0,0,0)}
  {const W=WB.weather;WET=W?clamp(+W.wet||0,0,1):0;RAIN=W?clamp(+W.rain||0,0,1):0;LIT=W?Math.max(0,+W.lightning||0):0;
    // smoke lighting under the rain deck: the sun term fades (gfx hides the sun), a cooler, slightly brighter ambient; lightning lights it
    if(WET>0||LIT>0){pU.uSunC.value.copy(SUNC0).multiplyScalar(1-.62*WET);pU.uAmb.value.set(AMB0.x*(1+.1*WET)+.5*LIT,AMB0.y*(1+.18*WET)+.55*LIT,AMB0.z*(1+.32*WET)+.72*LIT);pU.uSunV.value=1-.7*WET}
    else if(pU.uSunV.value!==1){pU.uSunC.value.copy(SUNC0);pU.uAmb.value.copy(AMB0);pU.uSunV.value=1}
    const rf=.86-.42*WET;if(bMesh.material.roughness!==rf){bMesh.material.roughness=rf;rocketE.material.roughness=.42-.22*WET}}// wet rubble / rocket paint
  nlq=0;
  if(WET>0&&dt>0)steamVents(dt);
  integrate(dt);
  updProjectiles(dt);
  emitters(dt);
  const cableL=updCable(dt);
  writeParticles();
  writeRibbons(dt,cableL);
  updDecals();
  updDebris(dt);
  updLights(dt);
  // atlas: idle-time chunks start after the first frame; if idle time never comes, one step per frame after ~1.5 s
  if(!atlasDone){atlasKick();if(++atlasWait>90)atlasRun(0)}
  // warm-up: draw every fx mesh once (one instance far below the map) on the first frames so all
  // shader programs, including shadow-depth variants, compile at load time instead of mid-fight
  if(warm>0){warm--;_m.makeTranslation(0,-9999,0);
    for(const m of[bMesh,rocketE,rocketP]){m.setMatrixAt(0,_m);m.instanceMatrix.needsUpdate=true;m.count=Math.max(m.count,1);m.visible=true}
    for(const m of[pMesh,rMesh,dMesh,hookMesh])m.visible=true;hookMesh.position.set(0,-9999,0)}};
let warm=2;

function integrate(dt){
  for(let i=0;i<np;i++){const o=i*S;
    if(D[o+FLG]&F_MOTE){// ambient motes: drift, wrap around the camera
      D[o]+=(D[o+3]+Math.sin(now*.6+D[o+SEED]*20)*.12)*dt;D[o+1]+=(D[o+4]+Math.sin(now*.9+D[o+SEED]*31)*.05)*dt;D[o+2]+=(D[o+5]+Math.cos(now*.5+D[o+SEED]*17)*.12)*dt;
      if(D[o+HEAT]>0)D[o+1]+=.25*dt;
      const dx=D[o]-camPos.x,dy=D[o+1]-camPos.y,dz=D[o+2]-camPos.z;
      if(dx>14)D[o]-=28;else if(dx<-14)D[o]+=28;if(dz>14)D[o+2]-=28;else if(dz<-14)D[o+2]+=28;if(dy>9)D[o+1]-=14;else if(dy<-5)D[o+1]+=14;
      continue}
    let age=D[o+AGE]+dt;
    if(D[o+LIFE]<0||age>=D[o+LIFE]&&age>=0){// remove (swap with last)
      np--;if(i!==np){D.copyWithin(o,np*S,np*S+S)}i--;continue}
    D[o+AGE]=age;if(age<0)continue;
    const drag=D[o+DRAG];let vx=D[o+3],vy=D[o+4],vz=D[o+5];
    if(drag>0){const k=1/(1+drag*dt);vx*=k;vy*=k;vz*=k}
    vy-=D[o+GRAV]*dt;
    if(D[o+FLG]&F_WIND){vx+=(.9-vx)*.15*dt;vz+=(.45-vz)*.15*dt}
    let x=D[o]+vx*dt,y=D[o+1]+vy*dt,z=D[o+2]+vz*dt;
    if(D[o+FLG]&F_BOUNCE&&vy<0){const g=ground(x,z);if(y<g&&D[o+1]>=g-.05){y=g+.01;vy=-vy*.38;vx*=.65;vz*=.65;
      if(WET>0&&D[o+KIND]===K_ADD){vy*=1-.6*WET;const l=age+.04+.25*(1-WET);if(l<D[o+LIFE])D[o+LIFE]=l}}}// rain: quenched on the wet ground
    D[o]=x;D[o+1]=y;D[o+2]=z;D[o+3]=vx;D[o+4]=vy;D[o+5]=vz;D[o+ROT]+=D[o+ROTV]*dt}}

function writeParticles(){
  // visible list with view depth, then bucket sort far to near
  let nv=0;bcnt.fill(0);
  for(let i=0;i<np;i++){const o=i*S;if(D[o+AGE]<0)continue;
    const dx=D[o]-camPos.x,dy=D[o+1]-camPos.y,dz=D[o+2]-camPos.z,d=dx*camF.x+dy*camF.y+dz*camF.z,sz=Math.max(D[o+S0],D[o+S1]);
    if(d<-sz-(D[o+MODE]===M_BEAM?999:0))continue;
    const b=Math.min(NB-1,Math.max(0,Math.floor(Math.sqrt(Math.max(0,d)/420)*NB)));
    vis[nv]=i;bk[nv]=b;bcnt[b]++;nv++}
  let acc=0;for(let b=NB-1;b>=0;b--){bstart[b]=acc;acc+=bcnt[b]}
  for(let j=0;j<nv;j++)order[bstart[bk[j]]++]=vis[j];
  const pa=aPos.array,ua=aU.array,va=aV.array,ca=aCol.array,xa=aA.array;
  const cvx=camVel.x,cvy=camVel.y,cvz=camVel.z;
  for(let j=0;j<nv;j++){const o=order[j]*S,o3=j*3,o4=j*4;
    const life=D[o+LIFE],k=life>1e8||life<0?0:clamp(D[o+AGE]/life,0,1),sc=D[o+SC];
    const sk=sc===0?k:sc===1?1-(1-k)*(1-k)*(1-k):sc===2?1-(1-k)*(1-k):1-Math.pow(1-k,5);
    const size=(D[o+S0]+(D[o+S1]-D[o+S0])*sk)*.5;
    const ac=D[o+AC];let al;
    if(ac===3||ac===4){const q=clamp((k-(ac===3?.25:.4))/(ac===3?.75:.6),0,1);al=1-q*q*(3-2*q)}// 3: fade from 25% of life, 4 (smoke): from 40%
    else al=ac===0?1-k:ac===1?(1-k)*(1-k):ac===2?1-clamp((k-.45)/.55,0,1):1;
    const fin=D[o+FIN];if(fin>0&&k<fin)al*=k/fin;
    const flg=D[o+FLG];if(flg&F_FLICK)al*=.55+.45*Math.sin(now*(9+D[o+SEED]*14)+D[o+SEED]*40);
    let x=D[o],y=D[o+1],z=D[o+2];const mode=D[o+MODE];
    if(flg&F_LIFT){const gl=D[o+NY]+size*.75;if(y<gl)y=gl}
    let ux,uy,uz,wx,wy,wz;
    if(mode===M_VEL){let vx=D[o+3],vy=D[o+4],vz=D[o+5];if(flg&F_REL){vx-=cvx;vy-=cvy;vz-=cvz}
      const sp=Math.sqrt(vx*vx+vy*vy+vz*vz);
      if(sp>.05){const nx=vx/sp,ny=vy/sp,nz=vz/sp,len=sp*D[o+STR];x-=nx*len*.5;y-=ny*len*.5;z-=nz*len*.5;
        const hl=len*.5+size;ux=nx*hl;uy=ny*hl;uz=nz*hl;
        const tx=x-camPos.x,ty=y-camPos.y,tz=z-camPos.z;let sx=ny*tz-nz*ty,sy=nz*tx-nx*tz,sz=nx*ty-ny*tx;const sl=Math.sqrt(sx*sx+sy*sy+sz*sz)||1;
        wx=sx/sl*size;wy=sy/sl*size;wz=sz/sl*size;
        if(flg&F_MOTE)al*=1/(1+len*4)*.8+.2}
      else{ux=camR.x*size;uy=camR.y*size;uz=camR.z*size;wx=camU.x*size;wy=camU.y*size;wz=camU.z*size}}
    else if(mode===M_FLAT){const nx=D[o+NX],ny=D[o+NY],nz=D[o+NZ];let ax,ay,az;if(Math.abs(ny)>.9){ax=1;ay=0;az=0}else{ax=0;ay=1;az=0}
      let t1x=ay*nz-az*ny,t1y=az*nx-ax*nz,t1z=ax*ny-ay*nx;const tl=Math.sqrt(t1x*t1x+t1y*t1y+t1z*t1z)||1;t1x/=tl;t1y/=tl;t1z/=tl;
      const t2x=ny*t1z-nz*t1y,t2y=nz*t1x-nx*t1z,t2z=nx*t1y-ny*t1x,cs=Math.cos(D[o+ROT])*size,sn=Math.sin(D[o+ROT])*size;
      ux=t1x*cs+t2x*sn;uy=t1y*cs+t2y*sn;uz=t1z*cs+t2z*sn;wx=-t1x*sn+t2x*cs;wy=-t1y*sn+t2y*cs;wz=-t1z*sn+t2z*cs}
    else{const cs=Math.cos(D[o+ROT])*size,sn=Math.sin(D[o+ROT])*size;
      ux=camR.x*cs+camU.x*sn;uy=camR.y*cs+camU.y*sn;uz=camR.z*cs+camU.z*sn;wx=-camR.x*sn+camU.x*cs;wy=-camR.y*sn+camU.y*cs;wz=-camR.z*sn+camU.z*cs}
    pa[o3]=x;pa[o3+1]=y;pa[o3+2]=z;ua[o3]=ux;ua[o3+1]=uy;ua[o3+2]=uz;va[o3]=wx;va[o3+1]=wy;va[o3+2]=wz;
    let r=D[o+CR],g=D[o+CG],b=D[o+CB];const cool=D[o+COOL];
    if(cool>0){const w=(1-k)*(1-k);r*=1+cool*w;g*=1+cool*w*1.4;b*=1+cool*w*2;}
    const kind=D[o+KIND];let heat=D[o+HEAT];
    if(kind===K_FIRE)heat=1-k;else if(kind===K_SMOKE)heat*=Math.max(0,1-k*4);
    ca[o4]=r;ca[o4+1]=g;ca[o4+2]=b;ca[o4+3]=D[o+CA]*al;
    xa[o4]=D[o+TILE]+(mode===M_FLAT?16:0)+D[o+SEED];xa[o4+1]=kind;xa[o4+2]=heat;xa[o4+3]=k}
  pGeo.instanceCount=nv;pMesh.visible=nv>0;
  for(let q=0;q<5;q++){const a=pAttrs[q];a.updateRange.offset=0;a.updateRange.count=nv*a.itemSize;a.needsUpdate=true}
  FX.nVis=nv}

function writeRibbons(dt,cableL){let vi=0,ii=0;
  // projectile / drop trails
  for(let i=0;i<TN;i++){if(!tOn[i])continue;const base=i*TP,life=tLife[i];
    // drop expired tail points
    while(tCnt[i]>0){const tail=(tHead[i]-tCnt[i]+1+TP)%TP;if(now-tPts[(base+tail)*4+3]>life)tCnt[i]--;else break}
    if(tCnt[i]<=0&&tOn[i]===2){tOn[i]=0;continue}
    const n=tCnt[i];if(n<2)continue;
    for(let k=0;k<n;k++){const p=(base+(tHead[i]-n+1+k+TP)%TP)*4;rbuf[k*3]=tPts[p];rbuf[k*3+1]=tPts[p+1];rbuf[k*3+2]=tPts[p+2]}
    // fade by age of the tail relative to life
    writeStrip(vi,ii,rbuf,n,tW[i],.0025,tR[i],tG[i],tB[i],tA[i]*(tOn[i]===2?Math.max(0,1-(now-tPts[(base+tHead[i])*4+3])/life):1),tKind[i],1.3,tCore[i],false);vi=RVI;ii=RII}
  // tracers: 2-point strips with retracting tails
  const pa=rbuf;
  for(let i=0;i<TRN;i++){if(trAge[i]>=trLife[i])continue;trAge[i]+=dt;const k=clamp(trAge[i]/trLife[i],0,1);
    const ax=trA[i*3],ay=trA[i*3+1],az=trA[i*3+2],bx=trB[i*3],by=trB[i*3+1],bz=trB[i*3+2];
    const kr=k<.3?0:(k-.3)/.7,t0=Math.min(.97,kr*kr),dx=bx-ax,dy=by-ay,dz=bz-az;
    pa[0]=ax+dx*t0;pa[1]=ay+dy*t0;pa[2]=az+dz*t0;pa[3]=ax+dx*(t0*.5+.5);pa[4]=ay+dy*(t0*.5+.5);pa[5]=az+dz*(t0*.5+.5);pa[6]=bx;pa[7]=by;pa[8]=bz;
    const hv=trW[i]>1;// frame cannon: wider core; pixel floor ~2 px so tracers stay visible past 40 m
    writeStrip(vi,ii,pa,3,hv?.06:.034,hv?.0055:.0042,trC[i*3],trC[i*3+1],trC[i*3+2],(1-k)*(1.3-.3*k),0,.6,hv?1.6:1.3,false,.6);vi=RVI;ii=RII}
  if(cableL>0){writeCable(vi,ii,cableL);vi=RVI;ii=RII}
  rGeo.setDrawRange(0,ii);rMesh.visible=ii>0;
  if(ii>0){rPos.updateRange.count=vi*3;rC.updateRange.count=vi*4;rK.updateRange.count=vi*4;rIdx.updateRange.count=ii;
    rPos.needsUpdate=rC.needsUpdate=rK.needsUpdate=rIdx.needsUpdate=true}}

function updDecals(){let live=0,top=0;const dd=daD.array;
  for(let i=0;i<DN;i++){if(!dOn[i]){dd[i*4+1]=0;continue}const age=now-dBorn[i];
    if(age>dLife[i]){dOn[i]=0;dd[i*4+1]=0;continue}live++;top=i+1;
    dd[i*4+1]=dAlpha[i]*Math.min(1,(dLife[i]-age)/2.5)*Math.min(1,age*30+.3);
    dd[i*4+2]=dHeatT[i]>0?Math.max(0,1-age/dHeatD[i])**2*dHeatT[i]:0}
  dLive=live;dGeo.instanceCount=top;dMesh.visible=live>0;if(live)daD.needsUpdate=true}

function updDebris(dt){
  for(let i=nb-1;i>=0;i--){bAge[i]+=dt;if(bAge[i]>bLife[i]){removeDebris(i);continue}
    const p=i*3;let x=bP[p],y=bP[p+1],z=bP[p+2],vx=bVl[p],vy=bVl[p+1],vz=bVl[p+2];const rad=bS[p+1]*.6;
    if(!bRest[i]){vy-=22*dt;const k=1/(1+.15*dt);vx*=k;vz*=k;
      const nx=x+vx*dt,ny=y+vy*dt,nz=z+vz*dt,bb=boxAt(nx,ny,nz);
      if(bb&&!(y>=bb.max.y-.02)){// hit a wall side: bounce off the face we came through
        if(x<=bb.min.x||x>=bb.max.x)vx=-vx*.35;else if(z<=bb.min.z||z>=bb.max.z)vz=-vz*.35;else{vy=Math.abs(vy)*.3}
        bW[i]*=.6}
      else{x=nx;y=ny;z=nz}
      const g=ground(x,z);
      if(y-rad<g){y=g+rad;if(vy<0){if(vy<-2.2){vy=-vy*.32;vx*=.6;vz*=.6;bW[i]*=.6;
          if(bHeat[i]>.3&&rand()<.5)sparks(x,y,z,2,0,1,0,.8,1,3,2.4,1,.3,.25,.035,12,0)}else{vy=0;vx*=.4;vz*=.4;bW[i]*=.3;if(Math.abs(vx)+Math.abs(vz)<.2)bRest[i]=1}}}
      bP[p]=x;bP[p+1]=y;bP[p+2]=z;bVl[p]=vx;bVl[p+1]=vy;bVl[p+2]=vz;
      if(bW[i]>.05){_a.set(bAx[p],bAx[p+1],bAx[p+2]);_q.setFromAxisAngle(_a,bW[i]*dt);const q=i*4;_s.set(0,0,0);
        const qx=bQ[q],qy=bQ[q+1],qz=bQ[q+2],qw=bQ[q+3],ax=_q.x,ay=_q.y,az=_q.z,aw=_q.w;
        bQ[q]=aw*qx+ax*qw+ay*qz-az*qy;bQ[q+1]=aw*qy-ax*qz+ay*qw+az*qx;bQ[q+2]=aw*qz+ax*qy-ay*qx+az*qw;bQ[q+3]=aw*qw-ax*qx-ay*qy-az*qz}}
    if(bHeat[i]>0){bHeat[i]=Math.max(0,bHeat[i]-dt*bCool[i]);
      if(bHeat[i]>.25&&!bRest[i]){bSm[i]-=dt;if(bSm[i]<=0){bSm[i]=.05;
        if(WET>0&&rand()<.5*WET)steamP(x,y,z,bS[p]*4+.2,.2+.15*bHeat[i],R(.5,.9));else{const o=smoke(x,y,z,0,.3,0,R(.5,.9),bS[p]*1.2,bS[p]*5+.3,.2,.45*bHeat[i],bHeat[i]);D[o+GRAV]=-.3;D[o+FLG]=0}}}
      else if(WET>0&&bHeat[i]>.1&&bRest[i]){bSm[i]-=dt;if(bSm[i]<=0){bSm[i]=R(.12,.22);steamP(x,y+bS[p+1]*.3,z,bS[p]*4+.25,.1+.25*bHeat[i],R(.8,1.4))}}}}// rain: hot chunks hiss
  bMesh.count=nb;bMesh.visible=nb>0;if(!nb)return;
  const ca=bMesh.instanceColor.array,ha=bHeatAttr.array;
  for(let i=0;i<nb;i++){const p=i*3,q=i*4,life=bLife[i],sh=clamp((life-bAge[i])/.6,0,1);
    _a.set(bP[p],bP[p+1],bP[p+2]);_q.set(bQ[q],bQ[q+1],bQ[q+2],bQ[q+3]);
    const cx=bP[p]-camPos.x,cy=bP[p+1]-camPos.y,cz=bP[p+2]-camPos.z,near=clamp((Math.sqrt(cx*cx+cy*cy+cz*cz)-.6)/.5,0,1);// hide chunks right at the lens
    _s.set(bS[p]*sh*near,bS[p+1]*sh*near,bS[p+2]*sh*near);_m.compose(_a,_q,_s);bMesh.setMatrixAt(i,_m);
    ca[p]=bCol[p];ca[p+1]=bCol[p+1];ca[p+2]=bCol[p+2];ha[i]=bHeat[i]}
  bMesh.instanceMatrix.needsUpdate=true;bMesh.instanceColor.needsUpdate=true;bHeatAttr.needsUpdate=true}

function updLights(dt){
  for(let k=0;k<LE;k++){if(leAge[k]>=leLife[k])continue;leAge[k]+=dt;const t=clamp(leAge[k]/leLife[k],0,1),f=(1-t)*(1-t)*(t<.08?.6+t*5:1);
    lightReq(leP[k*3],leP[k*3+1],leP[k*3+2],leC[k*3],leC[k*3+1],leC[k*3+2],leI[k]*f,leR[k]*(.75+.25*(1-t)))}
  // pick the strongest requests for the fixed pool
  for(let l=0;l<LN;l++){let best=-1,bs=0;for(let k=0;k<nlq;k++)if(lqS[k]>bs){bs=lqS[k];best=k}
    const L=lights[l];if(best<0){L.intensity=0;continue}lqS[best]=-1;
    L.position.set(lqP[best*3],lqP[best*3+1],lqP[best*3+2]);L.color.setRGB(lqC[best*3],lqC[best*3+1],lqC[best*3+2]);L.intensity=lqI[best];L.distance=lqR[best]}}

FX.stats=()=>({particles:np,visible:FX.nVis,debris:nb,decals:dLive,trails:Array.prototype.reduce.call(tOn,(a,b)=>a+(b?1:0),0),tracers:Array.prototype.reduce.call(trAge,(a,b,i)=>a+(b<trLife[i]?1:0),0),
  projectiles:handles.reduce((a,h)=>a+(h.on?1:0),0),lights:lights.map(l=>+l.intensity.toFixed(2)),loadMs:FX.loadMs,atlasMs:FX.atlasMs,atlasReady:atlasDone,
  // fx draw calls this frame: main pass + sun shadow pass for shadow-casting meshes
  calls:ready?[pMesh,rMesh,dMesh,bMesh,rocketE,rocketP,hookMesh].reduce((n,m)=>n+(m.visible?(m.castShadow?2:1):0),0):0});
/* destruction lane additions (js/destruct.js, dev/DESIGN-arsenal.md 11.5): new functions only */
// the debris material (instanced, instanceColor, iHeat glow): destruction's debris and wreck pools share it, so they add no shader program
FX.debrisMat=()=>bMesh?bMesh.material:null;
// drop the bullet holes / scorch marks inside a box (a prop that just broke: its decals would float in the air)
FX.clearDecalsIn=function(x0,y0,z0,x1,y1,z1){if(!ready)return 0;let n=0;const a=daP.array;
  for(let i=0;i<DN;i++){if(!dOn[i])continue;const x=a[i*3],y=a[i*3+1],z=a[i*3+2];if(x>x0&&x<x1&&y>y0&&y<y1&&z>z0&&z<z1){dOn[i]=0;n++}}return n};
// a short burst of hot sparks + a little dust at a point (prop breaks, glass, metal hits); n scales the spark count
FX.breakBurst=function(p,n,metal){if(!ready||!p)return;const x=p.x,y=p.y,z=p.z,k=n||1;
  if(metal){glow(x,y,z,.8*k,3.2,2.2,1.1,.06,true);sparks(x,y,z,cnt(10*k),0,.7,0,1,3,9*k,2.4,1.2,.4,.45,.06,14,F_BOUNCE)}
  for(let i=0,m=cnt(3*k);i<m;i++){const o=dust(x,y,z,R(-1,1),R(.2,1.2),R(-1,1),R(.8,1.4),.25*k,R(.9,1.5)*k,.55);D[o+DRAG]=2}};
})();
