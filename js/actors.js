/* Wireburn actors module: the enemy "Ashline stalker" runner, the "Wasp" drone, the enemy mech and the player's frame.
   - every actor is ONE rigid-skinned SkinnedMesh (all opaque parts in one draw call + its shadow), using a shared patched
     MeshStandardMaterial: per-vertex paint colour / roughness / metalness / paint-wear / emissive, a procedural hard-surface
     panel normal map + ORM map (box-projected UVs baked at build time) and a decal atlas; invisible proxy boxes take the hit rays
   - procedural animation: run cycle, wind-up / slash / recover, stagger, hit flinch, landing, drone banking and recoil,
     mech walk with planted feet (2-bone IK + hydraulic pistons), frame drop / crouch landing / stand-up / hatch
   - deaths: the rig's bones are re-parented into free rigid pieces that tumble, bounce on groundAt, sink and are disposed
   - one additive point-sprite pass (single draw call) for optics, nav lights and thruster glows
   Attaches to window.WB.actors. Needs THREE r128, BufferGeometryUtils and js/texcore.js (WB.T, WB.PAL). */
(function(){
'use strict';
const WB=window.WB=window.WB||{};let T=WB.T,PAL=WB.PAL||{};   // re-read in init (nothing at load depends on texcore)
const V3=THREE.Vector3,QT=THREE.Quaternion,M4=THREE.Matrix4;
const A=WB.actors={};
const PI=Math.PI,cl=(v,a,b)=>v<a?a:v>b?b:v,sm=(a,b,x)=>{const t=cl((x-a)/(b-a),0,1);return t*t*(3-2*t)},lerp=(a,b,t)=>a+(b-a)*t,
  angD=(a,b)=>{let d=(a-b)%(2*PI);if(d>PI)d-=2*PI;else if(d<-PI)d+=2*PI;return d},dmp=(k,dt)=>1-Math.exp(-k*dt),dv=(v,d)=>v==null?d:v;
const _m=new M4(),_m2=new M4(),_p=new V3(),_q=new QT(),_s=new V3(),_e=new THREE.Euler(),_v=new V3(),_v2=new V3(),_v3=new V3(),_v4=new V3(),_v5=new V3(),_v6=new V3(),_v7=new V3();
const UPV=new V3(0,1,0),IDM=new M4();
// damped spring on o[x] (velocity o[v]), substepped so it stays stable for any frame time; f = constant extra force
function spr(o,x,v,k,c,dt,f){let n=Math.ceil(dt/.016);if(!n)return;const h=dt/n;f=f||0;for(;n>0;n--){o[v]+=(f-o[x]*k-o[v]*c)*h;o[x]+=o[v]*h}}
let ctx=null,scene=null;

/* =====================================================================================================================
   textures: hard-surface panels (normal + packed ORM: R = cavity AO x grime, G = roughness modulation, B = paint wear),
   decal atlas (sRGB), rotor blur disc
   ===================================================================================================================== */
const TX={};
function genSurface(n){
  const rng=T.rng(9157),N=n*n,H=new Float32Array(N),O=new Float32Array(N).fill(1),Rg=new Float32Array(N).fill(.5),W=new Float32Array(N);
  const M=128,nf=(f,oct,s)=>{const a=new Float32Array(M*M);for(let y=0;y<M;y++)for(let x=0;x<M;x++)a[y*M+x]=T.fbm(x/M,y/M,f,oct,s);return a};
  const NA=nf(4,4,11),NB=nf(16,3,23),NC=nf(8,4,37);
  const smp=(a,u,v)=>{const x=u*M-.5,y=v*M-.5,xi=Math.floor(x),yi=Math.floor(y),fx=x-xi,fy=y-yi,x0=(xi%M+M)%M,x1=(x0+1)%M,y0=(yi%M+M)%M,y1=(y0+1)%M;
    return(a[y0*M+x0]*(1-fx)+a[y0*M+x1]*fx)*(1-fy)+(a[y1*M+x0]*(1-fx)+a[y1*M+x1]*fx)*fy};
  const I=(x,y)=>((y%n+n)%n)*n+((x%n+n)%n);
  const rects=[];
  (function split(x0,y0,x1,y1,d){const w=x1-x0,h=y1-y0;
    if(d>=5||(w<n*.17&&h<n*.17)||(d>=2&&rng()<.2)){rects.push([x0,y0,x1,y1]);return}
    const v=w>h*1.4?1:h>w*1.4?0:rng()<.5?1:0,t=.3+rng()*.4;
    if(v){const m=Math.round(x0+w*t);split(x0,y0,m,y1,d+1);split(m,y0,x1,y1,d+1)}else{const m=Math.round(y0+h*t);split(x0,y0,x1,m,d+1);split(x0,m,x1,y1,d+1)}})(0,0,n,n,0);
  // panel bases: seams (grooves), bevelled raised panels, cavity AO, chipped paint along raised edges
  for(const r of rects){const[x0,y0,x1,y1]=r,lv=r[4]=rng()<.35?1:rng()<.5?.5:0;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const d=Math.min(x-x0+.5,x1-x-.5,y-y0+.5,y1-y-.5),i=y*n+x,u=x/n,v=y/n;
      const gr=1-sm(.2,1.7,d),bev=sm(1.7,5.5,d);
      H[i]=lv*bev*.55-gr*1.1+(smp(NB,u,v)-.5)*.07;
      O[i]=1-.5*(1-sm(0,7,d))*(.55+.45*lv);
      const ch=smp(NB,u,v)*.6+smp(NC,u,v)*.4;
      if(d>.8&&d<9)W[i]=Math.max(W[i],(1-sm(1,9,d))*sm(.5,.7,ch)*(.4+.6*lv))}}
  const bump=(cx,cy,r,amp,aoK)=>{for(let y=Math.floor(cy-r-2);y<=cy+r+2;y++)for(let x=Math.floor(cx-r-2);x<=cx+r+2;x++){const d=Math.hypot(x+.5-cx,y+.5-cy),i=I(x,y);
    if(d<r){H[i]+=amp*Math.sqrt(1-(d/r)*(d/r));W[i]=Math.max(W[i],.35*(1-d/r))}else if(d<r+1.6){const k=1-(d-r)/1.6;H[i]-=amp*.35*k;O[i]*=1-aoK*k}}};
  const slot=(x0,y0,x1,y1,dep)=>{for(let y=y0-2;y<=y1+2;y++)for(let x=x0-2;x<=x1+2;x++){const dx=Math.max(x0-x,0,x-x1),dy=Math.max(y0-y,0,y-y1),k=1-sm(0,1.6,Math.hypot(dx,dy)),i=I(x,y);H[i]-=dep*k;O[i]*=1-.6*k}};
  // features per panel: corner bolts, vent slots, round access ports, rivet rows
  for(const[x0,y0,x1,y1]of rects){const w=x1-x0,h=y1-y0;
    if(w>56&&h>56&&rng()<.65){const s=7;for(const[bx,by]of[[x0+s,y0+s],[x1-s,y0+s],[x0+s,y1-s],[x1-s,y1-s]])bump(bx,by,2.6,.8,.35)}
    if(w>100&&h>56&&rng()<.38){const vert=h>w,L=Math.min(vert?h:w,140)*.5,cnt=3+Math.floor(rng()*4),cx=(x0+x1)/2,cy=(y0+y1)/2;
      for(let k=0;k<cnt;k++){const o=(k-(cnt-1)/2)*9;if(vert)slot(Math.round(cx+o-1.5),Math.round(cy-L/2),Math.round(cx+o+1.5),Math.round(cy+L/2),1.2);else slot(Math.round(cx-L/2),Math.round(cy+o-1.5),Math.round(cx+L/2),Math.round(cy+o+1.5),1.2)}}
    else if(w>70&&h>70&&rng()<.3){const cx=(x0+x1)/2,cy=(y0+y1)/2,R=Math.min(w,h)*.2;
      for(let y=Math.floor(cy-R-3);y<=cy+R+3;y++)for(let x=Math.floor(cx-R-3);x<=cx+R+3;x++){const d=Math.hypot(x+.5-cx,y+.5-cy),i=I(x,y),g=1-sm(0,1.4,Math.abs(d-R));H[i]-=g;O[i]*=1-.45*g;if(d<R-2)H[i]+=.22}}
    if(w>44&&rng()<.3){const yy=rng()<.5?y0+5:y1-5;for(let x=x0+10;x<x1-8;x+=11)bump(x,yy,1.6,.5,.25)}}
  // scratches: thin bright lines through the paint
  for(let s=0;s<560;s++){const x=rng()*n,y=rng()*n,a=rng()<.6?(rng()-.5)*.7:rng()*PI,L=5+rng()*rng()*70,str=.35+rng()*.65,dx=Math.cos(a),dy=Math.sin(a);
    for(let t=0;t<L;t+=.7){const i=I(Math.floor(x+dx*t),Math.floor(y+dy*t));W[i]=Math.max(W[i],str*(1-t/L*.5));Rg[i]=Math.min(Rg[i],.5-.3*str)}}
  // grime blotches + vertical streaks, roughness variation
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){const i=y*n+x,u=x/n,v=y/n,g=sm(.42,.8,smp(NA,u,v)),st=sm(.5,.85,smp(NB,u*.5,v*.06+u*.02))*.6;
    O[i]*=1-.26*g-.18*st;Rg[i]=cl(Rg[i]+(smp(NC,u,v)-.5)*.35+g*.16+st*.1,0,1);W[i]*=1-g*.5}
  return{nrm:T.tex(T.normalCanvas(H,n,2.2),{}),orm:T.tex(T.pixels(n,(u,v,x,y)=>{const i=y*n+x;return[O[i]*255,Rg[i]*255,W[i]*255]}),{})}}

// decal atlas: 4x4 cells of 128 px; cell (0,0) stays empty (every non-decal vertex samples it)
const DC={haz:[1,0],hazW:[2,0],chev:[3,0],emb:[0,1],embF:[1,1],n07:[2,1],serial:[3,1],call:[0,2],warn:[1,2],text:[2,2],n13:[3,2],strip:[0,3],grid:[1,3],n04:[2,3],arrow:[3,3]};
const DFONT='700 44px "Chakra Petch"';
function genDecals(){const S=512,cv=T.canvas(S,S,x=>drawDecals(x,S)),tx=T.tex(cv,{srgb:true,wrap:false});
  // the stencils use Chakra Petch (Google Fonts), which is usually still loading when this runs: redraw once it is ready
  try{const F=document.fonts;if(F&&F.load&&!F.check(DFONT))F.load(DFONT).then(l=>{if(!l||!l.length)return;drawDecals(cv.getContext('2d'),S);tx.needsUpdate=true}).catch(()=>{})}catch(e){}
  return tx}
function drawDecals(x,S){x.clearRect(0,0,S,S);
  const cell=(c,f)=>{x.save();x.translate(c[0]*128,c[1]*128);x.beginPath();x.rect(3,3,122,122);x.clip();f();x.restore()};
  const font=(px)=>'700 '+px+'px "Chakra Petch", "Arial Narrow", Arial, sans-serif';
  // set the font and shrink it until the text fits the cell (the fallback font is wider than Chakra Petch)
  const fit=(s,px,w)=>{x.font=font(px);const m=x.measureText(s).width;if(m>w)x.font=font(Math.floor(px*w/m))};
  const haz=(a,b)=>()=>{x.fillStyle=b;x.fillRect(0,0,128,128);x.fillStyle=a;for(let k=-6;k<12;k++){x.beginPath();x.moveTo(k*22,0);x.lineTo(k*22+11,0);x.lineTo(k*22+11-128,128);x.lineTo(k*22-128,128);x.fill()}};
  cell(DC.haz,haz('#e0662e','#17141c'));cell(DC.hazW,haz('#e8dccb','#1b1820'));
  cell(DC.chev,()=>{x.fillStyle='#e8e0d4';for(let k=0;k<3;k++){x.beginPath();const y=18+k*34;x.moveTo(20,y);x.lineTo(64,y+26);x.lineTo(108,y);x.lineTo(108,y+12);x.lineTo(64,y+38);x.lineTo(20,y+12);x.fill()}});
  cell(DC.emb,()=>{x.fillStyle='#e0552e';x.beginPath();x.moveTo(64,112);x.lineTo(14,22);x.lineTo(52,22);x.lineTo(64,48);x.lineTo(76,22);x.lineTo(114,22);x.closePath();x.fill();
    x.fillStyle='#17141c';x.beginPath();x.moveTo(64,92);x.lineTo(40,40);x.lineTo(50,40);x.lineTo(64,70);x.lineTo(78,40);x.lineTo(88,40);x.closePath();x.fill();
    x.strokeStyle='#e0552e';x.lineWidth=5;x.beginPath();x.moveTo(10,10);x.lineTo(118,10);x.stroke()});
  cell(DC.embF,()=>{x.strokeStyle='#e8e0d4';x.lineWidth=9;x.beginPath();x.arc(64,64,48,0,PI*2);x.stroke();x.fillStyle='#e0662e';
    x.beginPath();x.moveTo(30,50);x.lineTo(50,86);x.lineTo(64,62);x.lineTo(78,86);x.lineTo(98,50);x.lineTo(86,50);x.lineTo(78,68);x.lineTo(64,44);x.lineTo(50,68);x.lineTo(42,50);x.closePath();x.fill()});
  const txt=(c,s,px,col,y)=>cell(c,()=>{x.fillStyle=col;fit(s,px,116);x.textAlign='center';x.textBaseline='middle';x.fillText(s,64,y||66);
    x.globalCompositeOperation='destination-out';x.fillRect(0,(y||66)-2,128,4);x.globalCompositeOperation='source-over'});
  txt(DC.n07,'07',92,'#e8e0d4');txt(DC.n13,'13',92,'#e8e0d4');txt(DC.n04,'04',92,'#1b1820');
  cell(DC.serial,()=>{x.fillStyle='#e8e0d4';fit('AL-7',30,116);x.textAlign='center';x.fillText('AL-7',64,44);for(let i=0;i<22;i++){const w=1+((i*7)%3);x.fillRect(16+i*4.4,62,w,30)}fit('ASHLINE  MFG',16,116);x.fillText('ASHLINE  MFG',64,112)});
  cell(DC.call,()=>{x.fillStyle='#e8e0d4';fit('WB-01',44,114);x.textAlign='center';x.textBaseline='middle';x.fillText('WB-01',64,52);x.fillStyle='#e0662e';x.fillRect(10,82,108,10);fit('KESTREL FRAME',16,112);x.fillStyle='#e8e0d4';x.fillText('KESTREL FRAME',64,110)});
  cell(DC.warn,()=>{x.fillStyle='#e0662e';x.beginPath();x.moveTo(64,10);x.lineTo(120,112);x.lineTo(8,112);x.closePath();x.fill();x.fillStyle='#17141c';x.beginPath();x.moveTo(64,30);x.lineTo(102,102);x.lineTo(26,102);x.closePath();x.fill();
    x.fillStyle='#e0662e';x.fillRect(59,48,10,32);x.fillRect(59,86,10,10)});
  cell(DC.text,()=>{x.fillStyle='#e8e0d4';x.textAlign='left';['AUX HYD 3','40 MPa MAX','NO STEP','SVC 2210'].forEach((s,i)=>{fit(s,17,108);x.fillText(s,10,26+i*28)});x.fillRect(10,118,108,3)});
  cell(DC.strip,()=>{x.fillStyle='#e8e0d4';x.fillRect(0,20,128,30);x.fillStyle='#e0662e';x.fillRect(0,62,128,14);x.fillStyle='#e8e0d4';x.fillRect(0,88,128,8)});
  cell(DC.grid,()=>{x.fillStyle='#e8e0d4';for(let i=0;i<6;i++)for(let j=0;j<6;j++)if((i+j*3)%4)x.fillRect(12+i*18,12+j*18,12,12)});
  cell(DC.arrow,()=>{x.fillStyle='#e0662e';x.beginPath();x.moveTo(64,12);x.lineTo(110,62);x.lineTo(80,62);x.lineTo(80,116);x.lineTo(48,116);x.lineTo(48,62);x.lineTo(18,62);x.closePath();x.fill()});
  // worn paint: knock small holes out of every decal
  const rr=T.rng(77);x.globalCompositeOperation='destination-out';for(let i=0;i<2600;i++){x.globalAlpha=.3+rr()*.7;const r=.6+rr()*rr()*2.6;x.beginPath();x.arc(rr()*S,rr()*S,r,0,PI*2);x.fill()}
  x.globalAlpha=1;x.globalCompositeOperation='source-over';x.clearRect(0,0,128,128)}
function genBlur(){const cv=T.canvas(128,128,x=>{const g=x.createRadialGradient(64,64,6,64,64,63);g.addColorStop(0,'rgba(60,56,70,.0)');g.addColorStop(.25,'rgba(60,56,70,.55)');g.addColorStop(.32,'rgba(30,28,36,.25)');
  g.addColorStop(.7,'rgba(90,86,100,.22)');g.addColorStop(.93,'rgba(120,116,130,.38)');g.addColorStop(1,'rgba(120,116,130,0)');x.fillStyle=g;x.fillRect(0,0,128,128);
  x.globalCompositeOperation='destination-out';for(let i=0;i<5;i++){x.save();x.translate(64,64);x.rotate(i/5*PI*2);x.fillStyle='rgba(0,0,0,.45)';x.beginPath();x.moveTo(0,0);x.arc(0,0,64,0,.75);x.fill();x.restore()}});
  return T.tex(cv,{srgb:true,wrap:false})}

/* =====================================================================================================================
   material: MeshStandardMaterial patched once (all actor materials share the program; each actor owns an instance so it
   can flash / glow independently). Per-vertex attributes: color (paint, linear), aPbr (rough, metal, wear, emissive),
   aDet (normal detail strength), aDec (decal atlas uv)
   ===================================================================================================================== */
let NMAP=null;
const VDECL='\nattribute vec4 aPbr;attribute vec2 aDec;attribute float aDet;varying vec4 vPbr;varying vec2 vDec;varying float vDet;';
/* rain (WB.weather.wet -> uWet, shared by every actor material; 0 = the dry look, bit-identical): a water film (darker paint,
   porous rubber darker still, roughness way down), beaded droplets (two sizes, grow then run off, more on upward faces;
   tangent-space bumps added to the panel normal, faded out before they alias), rivulets sliding down the sides, and the
   lightning flash reflected in the film. Pattern space: vUv x uWetS = metres (box-projected UVs, scale measured per type).
   Everything sits behind a uniform branch: no defines, so Rain <-> Clear never compiles anything */
const FDECL='\nvarying vec4 vPbr;varying vec2 vDec;varying float vDet;uniform sampler2D uDecal;uniform float uFlash;uniform float uGlow;uniform float uHot;uniform vec3 uRim;uniform vec3 uHotCol;'+`
uniform float uWet;uniform float uWetT;uniform float uWetS;uniform float uWetL;
float wbH1(float n){return fract(sin(n)*43758.5453);}
float wbH2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
// one layer of beads on a cell grid (q metres, c cell size): xy = lens slope (tangent space), z = cover, w = glint spot (upper lens)
vec4 wbBeads(vec2 q,float c,float dens,float sd){
  vec2 p=q/c,i=floor(p),f=fract(p);
  float h=wbH2(i+sd),h2=fract(h*61.7+.31),h3=fract(h*13.7+.73),h4=fract(h*7.1+.17),r0=.16+.26*h2;
  float life=fract(h4+uWetT*(.04+.08*h2));
  float r=r0*sqrt(clamp(life/max(dens,.01),.15,1.));
  vec2 d=f-(.5+(vec2(h,h3)-.5)*(1.-2.*r0));float t=1.-dot(d,d)/(r*r);
  float on=step(life,dens)*step(0.,t);vec2 dg=d-vec2(-.15,.3)*r;
  return vec4(d*(.6/r),smoothstep(0.,.35,t),smoothstep(0.,.6,1.-dot(dg,dg)/(r*r*.1)))*on;}
// rivulets sliding down the sides: x = cover, y = signed cross profile (a rounded water bead line)
vec2 wbStreak(vec2 q){
  float cx=q.x*11.,ci=floor(cx),cf=fract(cx),h=wbH1(ci*7.13+1.7);
  float x0=.25+.5*h+.06*sin(q.y*7.+h*30.),w=.05+.07*fract(h*7.3),dx=cf-x0;
  float sg=fract(q.y*(.8+.7*fract(h*5.3))+uWetT*(.22+.3*fract(h*3.1))+h*9.);
  float m=(1.-smoothstep(w*.5,w,abs(dx)))*smoothstep(0.,.06,sg)*(1.-smoothstep(.3,.95,sg))*step(.3,fract(h*11.7));
  return vec2(m,clamp(dx/w,-1.,1.)*m);}`;
const FCOL=`
vec4 ormS=texture2D(roughnessMap,vUv);
float wear=clamp((ormS.b*1.5-.12)*vPbr.z,0.,1.);
vec4 dcl=texture2D(uDecal,vDec);
vec3 baseC=mix(vColor,dcl.rgb,dcl.a*(1.-wear));
baseC=mix(baseC,vec3(.34,.33,.35),wear);
diffuseColor.rgb*=baseC*mix(1.,ormS.r,.7);
vec2 wbN=vec2(0.);float wbF=0.,wbS=0.,wbB=0.,wbG=0.,wbUp=0.;
if(uWet>0.){
  wbUp=dot(normalize(vNormal),normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz));
  vec2 q=vUv*uWetS;float px=length(fwidth(q));
  float top=smoothstep(.2,.8,wbUp),side=1.-abs(wbUp),under=smoothstep(-.3,-.85,wbUp);
  wbF=uWet*(1.-.4*under);
  float dens=mix(.34,.6,top)*(1.-.35*under);
  vec4 b1=wbBeads(q,.024,dens,0.)*(1.-smoothstep(.0045,.009,px));
  vec4 b2=wbBeads(q+vec2(.37,.11),.0105,dens*.85,7.3)*(1.-smoothstep(.002,.004,px));
  vec2 st=wbStreak(q)*smoothstep(.2,.65,side)*(1.-smoothstep(.007,.014,px));
  wbN=(b1.xy+b2.xy+vec2(st.y*.75,0.))*uWet;wbB=max(b1.z,b2.z)*uWet;wbG=max(b1.w,b2.w)*uWet;wbS=st.x*uWet;
  vec3 wc=diffuseColor.rgb*(1.-wbF*mix(.3,.55,smoothstep(.35,.9,vPbr.x))*(1.-.55*vPbr.y)-.12*wbS);
  diffuseColor.rgb=max(mix(vec3(dot(wc,vec3(.3,.59,.11))),wc,1.+.25*wbF),0.);   // wet paint: darker and a touch more saturated
}`;
// water film: a second, near-mirror specular layer (Fresnel F0 .02) over the paint, sampled from the scene environment with
// the bead-perturbed normal: wet armour glints at grazing angles, silhouettes catch the sky / neon, each bead's upper lens
// and each rivulet's crest mirrors the sky (wbG / wbS raise the film's reflectance there)
const FFILM=`#include <lights_fragment_end>
#ifdef USE_ENVMAP
if(uWet>0.){float wNV=clamp(dot(normal,geometry.viewDir),0.,1.),wFr=max(.02+.98*pow(1.-wNV,5.),max(.8*wbG,.3*wbS));
  reflectedLight.indirectSpecular+=getLightProbeIndirectRadiance(geometry.viewDir,normal,mix(.1,.03,max(wbS,wbB)),maxMipLevel)*wFr*wbF;}
#endif`;
const FROUGH='\nfloat roughnessFactor=clamp(vPbr.x*(.55+.9*ormS.g)*(1.-.45*wear),.04,1.);'+
  '\nif(uWet>0.)roughnessFactor=mix(mix(roughnessFactor,max(.07,roughnessFactor*.3),wbF),.035,max(wbS,wbB));';
const FMETAL='\nfloat metalnessFactor=mix(vPbr.y,.92,wear);';
// rim: fresnel edge light (uRim grows warm red with distance, see A.update) so silhouettes separate from the bright city;
// hit flash: additive, strongest at grazing angles, over the shaded paint (a flat white cut-out read as a missing texture)
const FEMIS=`
totalEmissiveRadiance=mix(vColor,uHotCol,uHot)*vPbr.w*uGlow;
{float fr=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);totalEmissiveRadiance+=uRim*(fr*fr*fr)*mix(1.,ormS.r,.6);
totalEmissiveRadiance+=uFlash*(.4+.6*fr*fr)*vec3(1.,.94,.88);
if(uWet>0.)totalEmissiveRadiance+=vec3(.55,.62,.82)*uWetL*wbF*(.15+.85*fr*fr)*(.35+.65*max(wbUp,0.));}`;
let FOGC=null;   // fog chunk with half the haze on actors (readability at 40 m+); works on gfx's chunk and on the stock one
function PATCH(sh){const u=this.userData.u;for(const k in u)sh.uniforms[k]=u[k];
  if(!NMAP){NMAP=THREE.ShaderChunk.normal_fragment_maps;if(NMAP.indexOf('mapN.xy *= normalScale;')<0)console.warn('actors: normal chunk changed');
    NMAP=NMAP.replace('mapN.xy *= normalScale;','mapN.xy *= normalScale*vDet;mapN.xy=mapN.xy*(1.-.3*wbF)+wbN;')}   // wet: film softens the fine relief, beads on top
  if(!FOGC)FOGC=THREE.ShaderChunk.fog_fragment.split('fogFactor )').join('fogFactor * 0.5 )');
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>'+VDECL).replace('#include <uv_vertex>','#include <uv_vertex>\nvPbr=aPbr;vDec=aDec;vDet=aDet;');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>'+FDECL).replace('#include <color_fragment>',FCOL).replace('#include <roughnessmap_fragment>',FROUGH)
    .replace('#include <metalnessmap_fragment>',FMETAL).replace('#include <normal_fragment_maps>',NMAP).replace('#include <emissivemap_fragment>',FEMIS).replace('#include <fog_fragment>',FOGC)
    .replace('#include <lights_fragment_end>',FFILM)}
// rain uniforms shared by every actor material (one write per frame in A.update); uWetS (metres per UV unit) is per material
const WU={uWet:{value:0},uWetT:{value:0},uWetL:{value:0}};
function mkMat(rim,hot){const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:1,vertexColors:true,normalMap:TX.nrm,roughnessMap:TX.orm});
  m.skinning=true;m.userData.u={uDecal:{value:TX.dec},uFlash:{value:0},uGlow:{value:1},uHot:{value:0},uRim:{value:new THREE.Color(rim)},uHotCol:{value:new THREE.Color(hot||0xffffff)},
    uWet:WU.uWet,uWetT:WU.uWetT,uWetL:WU.uWetL,uWetS:{value:1}};
  m.onBeforeCompile=PATCH;return m}
// metres per UV unit of a built type geometry (box-projected UVs: |dPos|/|dUV| along an edge is the Kit's uv scale on axis-aligned
// faces and larger on slanted ones, so take a low percentile). Measured once per geometry, cached; custom type builders get it too
const UVS=new WeakMap();
function uvScale(geo){let s=UVS.get(geo);if(s)return s;s=1;const P=geo.attributes.position.array,U=geo.attributes.uv&&geo.attributes.uv.array;
  if(U&&!geo.index){const r=[],n=P.length/9|0,st=Math.max(1,n/1500|0);
    for(let t=0;t<n;t+=st){const a=t*9,b=t*6,L=Math.hypot(P[a+3]-P[a],P[a+4]-P[a+1],P[a+5]-P[a+2]),l=Math.hypot(U[b+2]-U[b],U[b+3]-U[b+1]);if(L>1e-4&&l>1e-6)r.push(L/l)}
    if(r.length){r.sort((x,y)=>x-y);s=cl(r[r.length*.2|0],.05,20)}}
  UVS.set(geo,s);return s}

/* =====================================================================================================================
   geometry kit: parts placed in bind-pose model space, each rigidly bound to one bone (or blended between two),
   baked into one non-indexed BufferGeometry with box-projected panel UVs
   ===================================================================================================================== */
// chamfered (bevelled) box, 44 triangles, flat normals; optional tapers: tx/tz top scale, bx/bz bottom scale, fx/fy front(-z) scale,
// kx/ky back scale, ox/oz top offset, oy front offset
function cbox(w,h,d,c,o){o=o||{};c=Math.max(.002,Math.min(c==null?Math.min(w,h,d)*.15:c,w*.45,h*.45,d*.45));
  const a=w/2,b=h/2,e=d/2,Ac=a-c,Bc=b-c,Ec=e-c,P=[];
  const X=(sx,sy,sz)=>[sx*a,sy*Bc,sz*Ec],Y=(sx,sy,sz)=>[sx*Ac,sy*b,sz*Ec],Z=(sx,sy,sz)=>[sx*Ac,sy*Bc,sz*e],qd=(p,q,r,s)=>P.push(p,q,r,p,r,s);
  for(const s of[-1,1]){qd(X(s,-1,-1),X(s,1,-1),X(s,1,1),X(s,-1,1));qd(Y(-1,s,-1),Y(1,s,-1),Y(1,s,1),Y(-1,s,1));qd(Z(-1,-1,s),Z(1,-1,s),Z(1,1,s),Z(-1,1,s))}
  for(const s of[-1,1])for(const t of[-1,1]){qd(X(s,t,-1),X(s,t,1),Y(s,t,1),Y(s,t,-1));qd(X(s,-1,t),X(s,1,t),Z(s,1,t),Z(s,-1,t));qd(Y(-1,s,t),Y(1,s,t),Z(1,s,t),Z(-1,s,t))}
  for(const sx of[-1,1])for(const sy of[-1,1])for(const sz of[-1,1])P.push(X(sx,sy,sz),Y(sx,sy,sz),Z(sx,sy,sz));
  const C8=[];for(let i=0;i<8;i++){const sx=i&1?1:-1,sy=i&2?1:-1,sz=i&4?1:-1;
    let x=sx*a*(sy>0?dv(o.tx,1):dv(o.bx,1))*(sz<0?dv(o.fx,1):dv(o.kx,1)),y=sy*b*(sz<0?dv(o.fy,1):dv(o.ky,1)),z=sz*e*(sy>0?dv(o.tz,1):dv(o.bz,1));
    if(sy>0){x+=o.ox||0;z+=o.oz||0}if(sz<0)y+=o.oy||0;C8.push(x,y,z)}
  let cx=0,cy=0,cz=0;for(let i=0;i<8;i++){cx+=C8[i*3]/8;cy+=C8[i*3+1]/8;cz+=C8[i*3+2]/8}
  const pos=new Float32Array(P.length*3),nor=new Float32Array(P.length*3);
  for(let i=0;i<P.length;i++){const[x0,y0,z0]=P[i],u=(x0/a+1)/2,v=(y0/b+1)/2,t=(z0/e+1)/2;let X1=0,Y1=0,Z1=0;
    for(let k=0;k<8;k++){const wt=(k&1?u:1-u)*(k&2?v:1-v)*(k&4?t:1-t);X1+=C8[k*3]*wt;Y1+=C8[k*3+1]*wt;Z1+=C8[k*3+2]*wt}pos[i*3]=X1;pos[i*3+1]=Y1;pos[i*3+2]=Z1}
  for(let i=0;i<P.length;i+=3){const j=i*3;let ux=pos[j+3]-pos[j],uy=pos[j+4]-pos[j+1],uz=pos[j+5]-pos[j+2],vx=pos[j+6]-pos[j],vy=pos[j+7]-pos[j+1],vz=pos[j+8]-pos[j+2];
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const L=Math.hypot(nx,ny,nz)||1;nx/=L;ny/=L;nz/=L;
    const mx=(pos[j]+pos[j+3]+pos[j+6])/3-cx,my=(pos[j+1]+pos[j+4]+pos[j+7])/3-cy,mz=(pos[j+2]+pos[j+5]+pos[j+8])/3-cz;
    if(nx*mx+ny*my+nz*mz<0){for(let k=0;k<3;k++){const t=pos[j+3+k];pos[j+3+k]=pos[j+6+k];pos[j+6+k]=t}nx=-nx;ny=-ny;nz=-nz}
    for(let k=0;k<3;k++){nor[j+k*3]=nx;nor[j+k*3+1]=ny;nor[j+k*3+2]=nz}}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));return g}
const cyl=(rt,rb,h,s,open)=>new THREE.CylinderGeometry(rt,rb,h,s||12,1,!!open);
const sph=(r,ws,hs)=>new THREE.SphereGeometry(r,ws||12,hs||8);
const lathe=(pts,seg)=>new THREE.LatheGeometry(pts.map(p=>new THREE.Vector2(p[0],p[1])),seg||16);
const tube=(pts,r,seg,rs)=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p=>new V3(p[0],p[1],p[2]))),seg||10,r,rs||6,false);
// orientation (Euler x) that turns the -Y axis toward direction (0,dy,dz)
const rxTo=(dy,dz)=>Math.atan2(-dz,-dy);

class Kit{
  constructor(uvs,seed,keepUV){this.uvs=uvs;this.parts=[];this.b=0;this.rng=T.rng(seed);this.wf=null;this.keepUV=keepUV}
  put(geo,mt,x,y,z,rx,ry,rz,sx,sy,sz){_e.set(rx||0,ry||0,rz||0);_q.setFromEuler(_e);return this.putq(geo,mt,_p.set(x||0,y||0,z||0),_q,sx,sy,sz)}
  putq(geo,mt,pos,q,sx,sy,sz){const g=geo.index?geo.toNonIndexed():geo;_m.compose(pos,q,_s.set(sx||1,sy||1,sz||1));g.applyMatrix4(_m);
    const p={g,mt,b:this.b,w:this.wf,dec:null,uo:this.rng(),vo:this.rng()};this.parts.push(p);return p}
  decal(cell,w,h,mt,x,y,z,rx,ry,rz){const p=this.put(new THREE.PlaneGeometry(w,h),mt,x,y,z,rx,ry,rz);p.dec=cell;return p}
  build(){let n=0;for(const p of this.parts)n+=p.g.attributes.position.count;
    const P=new Float32Array(n*3),N=new Float32Array(n*3),C=new Float32Array(n*3),U=new Float32Array(n*2),D=new Float32Array(n*2),PB=new Float32Array(n*4),DT=new Float32Array(n),SI=new Float32Array(n*4),SW=new Float32Array(n*4);
    const col=new THREE.Color();let o=0;
    for(const p of this.parts){const g=p.g,pa=g.attributes.position.array,na=g.attributes.normal.array,ua=g.attributes.uv&&g.attributes.uv.array,c=g.attributes.position.count,m=p.mt;
      col.set(m.c).convertSRGBToLinear();
      if(this.keepUV&&ua)for(let j=0;j<c;j++){U[(o+j)*2]=ua[j*2];U[(o+j)*2+1]=ua[j*2+1]}else for(let i=0;i+2<c;i+=3){const a=i*3,e1x=pa[a+3]-pa[a],e1y=pa[a+4]-pa[a+1],e1z=pa[a+5]-pa[a+2],e2x=pa[a+6]-pa[a],e2y=pa[a+7]-pa[a+1],e2z=pa[a+8]-pa[a+2];
        const fx=Math.abs(e1y*e2z-e1z*e2y),fy=Math.abs(e1z*e2x-e1x*e2z),fz=Math.abs(e1x*e2y-e1y*e2x),ax=fx>=fy&&fx>=fz?0:fy>=fz?1:2;
        for(let k=0;k<3;k++){const j=i+k,q=j*3,x=pa[q],y=pa[q+1],z=pa[q+2],u=ax===0?z:x,v=ax===1?z:y;U[(o+j)*2]=u/this.uvs+p.uo;U[(o+j)*2+1]=v/this.uvs+p.vo}}
      for(let j=0;j<c;j++){const q=(o+j)*3,r=j*3,q4=(o+j)*4;P[q]=pa[r];P[q+1]=pa[r+1];P[q+2]=pa[r+2];N[q]=na[r];N[q+1]=na[r+1];N[q+2]=na[r+2];C[q]=col.r;C[q+1]=col.g;C[q+2]=col.b;
        PB[q4]=m.r;PB[q4+1]=m.m;PB[q4+2]=m.w;PB[q4+3]=m.e||0;DT[o+j]=m.d;
        if(p.dec&&ua){D[(o+j)*2]=(p.dec[0]+.03+ua[j*2]*.94)/4;D[(o+j)*2+1]=(3-p.dec[1]+.03+ua[j*2+1]*.94)/4}else{D[(o+j)*2]=.125;D[(o+j)*2+1]=.875}
        if(p.w){const w=p.w(pa[r],pa[r+1],pa[r+2]);SI[q4]=w[0];SI[q4+1]=w[1];SW[q4]=1-w[2];SW[q4+1]=w[2]}else{SI[q4]=p.b;SW[q4]=1}}
      o+=c;g.dispose()}
    const geo=new THREE.BufferGeometry(),at=(k,a,s)=>geo.setAttribute(k,new THREE.BufferAttribute(a,s));
    at('position',P,3);at('normal',N,3);at('color',C,3);at('uv',U,2);at('aDec',D,2);at('aPbr',PB,4);at('aDet',DT,1);at('skinIndex',SI,4);at('skinWeight',SW,4);
    geo.computeBoundingSphere();geo.boundingSphere.radius*=1.4;this.parts.length=0;return geo}}
// copy of a built geometry where every triangle is bound to the single bone with the largest weight over its 3 vertices
// (shares every other attribute). Swapped in when a rig shatters: blended vertices (runner neck hoses) would otherwise
// stretch into long polygons between the flying pieces. null if nothing is blended.
function rigidGeo(geo){const SI=geo.attributes.skinIndex.array,SW=geo.attributes.skinWeight.array,n=SI.length/4;let bl=false;
  for(let i=0;i<n;i++)if(SW[i*4+1]>0){bl=true;break}if(!bl)return null;
  const si=new Float32Array(n*4),sw=new Float32Array(n*4),bs=[0,0,0,0,0,0],ws=[0,0,0,0,0,0];
  for(let t=0;t+2<n;t+=3){let m=0;for(let k=t;k<t+3;k++)for(let j=0;j<2;j++){const w=SW[k*4+j];if(!(w>0))continue;const b=SI[k*4+j];let q=0;while(q<m&&bs[q]!==b)q++;if(q===m){bs[m]=b;ws[m++]=0}ws[q]+=w}
    let bb=0;for(let q=1;q<m;q++)if(ws[q]>ws[bb])bb=q;for(let k=t;k<t+3;k++){si[k*4]=bs[bb];sw[k*4]=1}}
  const g=new THREE.BufferGeometry();for(const k in geo.attributes)g.setAttribute(k,geo.attributes[k]);
  g.setAttribute('skinIndex',new THREE.BufferAttribute(si,4));g.setAttribute('skinWeight',new THREE.BufferAttribute(sw,4));g.boundingSphere=geo.boundingSphere.clone();return g}

// material presets (c: sRGB paint colour, r/m: roughness/metalness, w: how much the paint wears off, e: emissive strength, d: panel detail)
let EPAL=null;   // set in init from WB.PAL
function mats(p){return{
  arm:{c:p.arm,r:.44,m:.28,w:1,e:0,d:1},arm2:{c:p.arm2||p.arm,r:.5,m:.25,w:1,e:0,d:1},acc:{c:p.acc,r:.42,m:.15,w:.9,e:0,d:.8},
  drk:{c:p.drk,r:.34,m:.78,w:.35,e:0,d:.55},drk2:{c:p.drk2||0x37343f,r:.46,m:.6,w:.2,e:0,d:.8},stl:{c:0xd0ccd8,r:.24,m:1,w:0,e:0,d:.12},
  rub:{c:0x141217,r:.85,m:0,w:0,e:0,d:.3},gls:{c:0x06060a,r:.05,m:.3,w:0,e:0,d:0},eye:{c:p.eye,r:.3,m:0,w:0,e:6,d:0},eyeD:{c:p.eye,r:.3,m:0,w:0,e:1.6,d:0},
  hot:{c:p.hot||0xff5a1e,r:.4,m:0,w:0,e:2.6,d:0},bld:{c:0xe4e0ea,r:.3,m:.85,w:0,e:0,d:0},cav:{c:0x0c0b10,r:.9,m:.1,w:0,e:0,d:0}}}

/* rig definitions: [name, parent, x, y, z] bind positions in model space (all bind rotations identity, front = -Z) */
function rigDef(defs){const idx={};defs.forEach((d,i)=>idx[d[0]]=i);return{defs,idx,inv:defs.map(d=>new M4().makeTranslation(-d[2],-d[3],-d[4]))}}
const TYPES={};

/* =====================================================================================================================
   RUNNER "Ashline stalker" ~2.1 m
   ===================================================================================================================== */
const RUN_DEFS=[['root',null,0,0,0],['pelvis','root',0,1,0],['spine','pelvis',0,1.12,.02],['chest','spine',0,1.34,.02],['neck','chest',0,1.7,-.01],['head','neck',0,1.8,-.03],
  ['clav_l','chest',-.1,1.62,.02],['uarm_l','clav_l',-.29,1.6,.03],['farm_l','uarm_l',-.33,1.3,.03],['hand_l','farm_l',-.35,1.02,.02],
  ['clav_r','chest',.1,1.62,.02],['uarm_r','clav_r',.29,1.6,.03],['farm_r','uarm_r',.33,1.3,.03],['hand_r','farm_r',.35,1.02,.02],['blade','farm_r',.37,1.04,.02],
  ['thigh_l','pelvis',-.13,.97,0],['shin_l','thigh_l',-.135,.53,-.01],['foot_l','shin_l',-.14,.1,0],['thigh_r','pelvis',.13,.97,0],['shin_r','thigh_r',.135,.53,-.01],['foot_r','shin_r',.14,.1,0]];
function buildRunner(){
  const R=rigDef(RUN_DEFS),K=new Kit(.5,101),M=mats(EPAL),B=n=>{K.b=R.idx[n]},bi=n=>R.idx[n];
  const S=[-1,1];
  // pelvis: armoured hip block, codpiece, hip pivots, tassets
  B('pelvis');
  K.put(cbox(.32,.18,.23,.04),M.drk,0,.99,0);K.put(cbox(.4,.1,.28,.03,{tx:1.06,tz:1.04}),M.arm,0,1.08,.005);
  K.put(cbox(.19,.2,.06,.02,{bx:.5}),M.arm,0,.93,-.125,.14);K.put(cbox(.05,.14,.012,.004,{bx:.6}),M.acc,0,.935,-.158,.14);
  K.put(cbox(.28,.14,.06,.02,{bx:.7}),M.arm2,0,.985,.13,-.22);
  for(const s of S){K.put(cyl(.066,.066,.1,12),M.drk,s*.155,.97,0,0,0,PI/2);K.put(cbox(.06,.23,.19,.016,{bz:.75,bx:.8}),M.arm,s*.225,.92,.005,0,0,-s*.2);
    K.put(cbox(.012,.16,.045,.004),M.acc,s*.255,.925,-.06,0,0,-s*.2)}
  K.put(cyl(.06,.066,.08,10),M.drk,0,1.1,.03);
  // spine: exposed segmented column, side pistons, layered abdominal plates
  B('spine');
  K.put(cyl(.04,.04,.28,8),M.stl,0,1.23,.04);
  for(let i=0;i<3;i++){const y=1.155+i*.07;K.put(cyl(.088,.08,.04,12),M.drk,0,y,.04);K.put(cbox(.035,.04,.07,.01),M.drk,0,y,.12)}
  for(const s of S){K.put(cyl(.018,.018,.22,6),M.stl,s*.105,1.23,.0);K.put(cyl(.03,.03,.1,8),M.drk,s*.105,1.17,.0)}
  K.put(cbox(.24,.08,.07,.018,{tx:1.12}),M.arm,0,1.165,-.08,.1);K.put(cbox(.27,.085,.07,.018,{tx:1.1}),M.arm,0,1.245,-.09,.04);for(const s of S)K.put(cbox(.05,.14,.14,.015),M.arm2,s*.14,1.2,.0,0,0,-s*.1);
  // chest: core, angled pec plates with chevrons, sternum vent, collar guard, back power pack with heat sinks
  B('chest');
  K.put(cbox(.46,.32,.29,.04),M.drk,0,1.5,.02);
  for(const s of S){K.put(cbox(.28,.27,.1,.026,{bx:.68,tz:.85}),M.arm,s*.135,1.555,-.122,-.06,s*.14,-s*.04);
    K.put(cbox(.12,.026,.012,.005),M.acc,s*.145,1.62,-.176,-.06,s*.14,-s*.38);K.put(cbox(.12,.026,.012,.005),M.acc,s*.145,1.582,-.174,-.06,s*.14,-s*.38);
    K.put(cbox(.09,.24,.22,.022,{bx:.65,bz:.8}),M.arm2,s*.25,1.48,.02);K.put(sph(.075,12,8),M.drk,s*.27,1.6,.03)}
  K.decal(DC.emb,.07,.07,M.arm,-.165,1.52,-.178,-.06,-.14+PI,0);
  K.put(cbox(.09,.12,.04,.012),M.drk,0,1.43,-.136);for(let i=0;i<3;i++)K.put(cbox(.064,.012,.012,.003),M.hot,0,1.4+i*.028,-.158);
  K.put(cbox(.5,.075,.33,.024,{tx:.84,tz:.9}),M.arm,0,1.695,.02);
  K.put(cbox(.3,.1,.09,.02,{tx:.8}),M.arm2,0,1.75,.1,-.35);
  K.put(cbox(.4,.32,.16,.03,{tx:.88}),M.arm,0,1.5,.2);K.decal(DC.n07,.1,.1,M.arm,0,1.56,.281,0,0,0);
  for(let i=0;i<5;i++)K.put(cbox(.32,.012,.07,.003),M.drk,0,1.37+i*.032,.3);
  for(const s of S){K.put(cyl(.03,.034,.05,10),M.drk,s*.12,1.64,.285,PI/2);K.put(cyl(.02,.02,.01,10),M.hot,s*.12,1.64,.312,PI/2)}
  // neck + hoses (blended chest -> head)
  B('neck');K.put(cyl(.05,.058,.13,10),M.drk,0,1.75,-.01);K.put(cyl(.075,.075,.02,12),M.stl,0,1.72,-.01);
  K.wf=(x,y)=>[bi('chest'),bi('head'),sm(1.67,1.82,y)];
  for(const s of S)K.put(tube([[s*.065,1.66,-.1],[s*.065,1.73,-.11],[s*.05,1.79,-.095],[s*.045,1.82,-.08]],.014,8,5),M.rub);
  K.wf=null;
  // head: wedge helmet, brow, glossy visor with the red optic strip, jaw, low crest fin, side sensors; high collar guards
  B('chest');for(const s of S)K.put(cbox(.07,.12,.2,.02,{tx:.7,tz:.8}),M.arm2,s*.1,1.77,.02,0,0,s*.25);
  B('head');
  K.put(cbox(.255,.23,.32,.042,{tx:.84,tz:.86,fy:.72,fx:.78,oz:.012}),M.arm,0,1.885,-.02);
  K.put(cbox(.27,.058,.12,.017,{bz:.7}),M.arm,0,1.945,-.142,.28);
  K.put(cbox(.215,.08,.05,.014,{fx:.88}),M.gls,0,1.882,-.17);
  K.put(cbox(.185,.02,.012,.004),M.eye,0,1.887,-.198);
  for(const s of S)K.put(cyl(.014,.014,.01,10),M.eye,s*.06,1.888,-.202,PI/2);
  K.put(cbox(.18,.075,.14,.017,{bx:.68}),M.drk,0,1.797,-.115,-.15);K.put(cbox(.12,.014,.03,.004),M.drk2,0,1.776,-.18,-.15);
  K.put(cbox(.03,.05,.26,.01,{tz:.5,oz:.05}),M.arm2,0,2.02,.01);K.put(cbox(.034,.012,.2,.004,{tz:.5,oz:.04}),M.acc,0,2.046,.0);
  for(const s of S){K.put(cyl(.048,.048,.05,12),M.drk,s*.137,1.875,0,0,0,PI/2);K.put(cyl(.027,.027,.012,10),M.acc,s*.166,1.875,0,0,0,PI/2)}
  K.put(cyl(.006,.006,.16,5),M.stl,.14,1.97,.05,-.3,0,-.3);K.put(cbox(.19,.14,.09,.02),M.drk,0,1.855,.12);
  // arms
  for(const s of S){const sd=s<0?'_l':'_r';
    B('clav'+sd);K.put(cbox(.24,.14,.3,.04,{tx:.72,tz:.85}),M.arm,s*.33,1.69,.02,0,0,-s*.3);K.put(cbox(.23,.024,.28,.007),M.acc,s*.355,1.625,.02,0,0,-s*.3);
    K.put(cbox(.035,.014,.014,.004),M.eye,s*.38,1.685,-.125,0,0,-s*.3);
    B('uarm'+sd);K.put(sph(.07,12,8),M.drk,s*.29,1.6,.03);K.put(cyl(.036,.036,.3,8),M.drk,s*.31,1.45,.03);
    K.put(cbox(.12,.22,.13,.022,{bx:.8,bz:.82}),M.arm,s*.318,1.47,.03);K.put(cyl(.012,.012,.2,6),M.stl,s*.31,1.45,-.045);K.put(cyl(.02,.02,.06,6),M.drk,s*.31,1.53,-.045);
    K.put(sph(.056,10,8),M.drk,s*.33,1.3,.03);K.put(cbox(.075,.075,.065,.018),M.arm2,s*.33,1.31,.085);
    B('farm'+sd);
    if(s<0){K.put(cbox(.125,.25,.135,.024,{bx:.8,bz:.82}),M.arm,s*.34,1.17,.03);K.put(cbox(.13,.026,.14,.006),M.acc,s*.34,1.25,.03)}
    else{K.put(cbox(.16,.27,.17,.028,{bx:.84,bz:.85}),M.arm,s*.345,1.16,.03);K.put(cbox(.166,.026,.176,.006),M.acc,s*.345,1.25,.03);
      K.put(cbox(.045,.23,.1,.012),M.drk,s*.435,1.16,.03);for(let i=0;i<3;i++)K.put(cbox(.008,.013,.065,.002),M.hot,s*.459,1.11+i*.04,.03)}
    K.put(cyl(.032,.032,.05,8),M.drk,s*.35,1.04,.02);
    B('hand'+sd);K.put(cbox(.078,.085,.055,.013),M.drk,s*.352,.97,.02);K.put(cbox(.084,.032,.06,.011),M.arm,s*.356,.935,.02);
    const curl=s<0?.45:1.1;
    for(let f=0;f<3;f++){const z=.02+(f-1)*.024;K.put(cbox(.02,.048,.021,.005),M.drk,s*.352,.905,z-.004,curl*.5);K.put(cbox(.018,.042,.019,.005),M.drk2,s*.352,.87-.01*curl,z-.022*curl,curl)}
    K.put(cbox(.02,.048,.022,.005),M.drk,s*.33,.94,-.022,.6,0,s*.3)}
  // forearm blade (right): bevelled extruded blade with a glowing edge
  B('blade');
  {const sh=new THREE.Shape();sh.moveTo(0,.036);sh.lineTo(.5,.046);sh.lineTo(.68,.024);sh.lineTo(.78,-.036);sh.lineTo(.64,-.044);sh.lineTo(0,-.03);sh.closePath();
    const g=new THREE.ExtrudeGeometry(sh,{depth:.008,bevelEnabled:true,bevelThickness:.004,bevelSize:.004,bevelSegments:1,steps:1});g.translate(0,0,-.004);
    K.put(g,M.bld,.44,1.17,.025,0,PI/2,-PI/2);
    K.put(cbox(.006,.6,.012,.003),M.hot,.44,.83,.066);
    K.put(cbox(.03,.24,.065,.01),M.drk,.44,.98,.03)}
  // legs
  for(const s of S){const sd=s<0?'_l':'_r',x=s*.135;
    B('thigh'+sd);K.put(cyl(.05,.05,.42,8),M.drk,x,.75,0);K.put(cbox(.17,.34,.12,.026,{bx:.78,tz:.9}),M.arm,x,.77,-.055,.03);
    K.put(cbox(.06,.3,.19,.018,{bz:.78}),M.arm2,x+s*.085,.78,.0);K.put(cbox(.012,.2,.03,.003),M.acc,x+s*.116,.78,-.04);
    K.decal(DC.haz,.1,.05,M.arm2,x+s*.116,.88,.035,0,s*PI/2,0);
    K.put(cbox(.13,.2,.08,.02),M.drk2,x,.8,.07);K.put(cyl(.014,.014,.3,6),M.stl,x+s*.04,.74,.07);
    B('shin'+sd);K.put(sph(.06,10,8),M.drk,x,.53,-.01);K.put(cbox(.11,.14,.08,.02,{tx:.66,bz:.8}),M.arm,x,.55,-.078,-.22);
    K.put(cyl(.042,.042,.42,8),M.drk,x,.31,0);K.put(cbox(.14,.36,.09,.022,{bx:.74}),M.arm,x,.33,-.055,.05);K.put(cbox(.034,.25,.012,.004),M.acc,x,.33,-.102,.05);
    K.put(cbox(.12,.24,.11,.024,{bx:.7,bz:.7}),M.arm2,x,.38,.06);K.put(cyl(.018,.018,.3,6),M.stl,x+s*.05,.3,.04);K.put(cbox(.135,.024,.11,.006),M.drk2,x,.17,-.01);
    B('foot'+sd);K.put(sph(.05,10,8),M.drk,x+s*.005,.1,0);K.put(cbox(.135,.08,.28,.022,{tx:.8,fy:.6,fx:.76}),M.arm,x+s*.005,.045,-.055);
    K.put(cbox(.12,.045,.075,.013),M.drk,x+s*.005,.027,-.185);K.put(cbox(.055,.065,.09,.011,{bz:.6}),M.drk,x+s*.005,.05,.1);K.put(cbox(.13,.02,.32,.005),M.rub,x+s*.005,.01,-.045)}
  R.geo=K.build();R.rim=0x3a1a14;
  // glow sprites: [bone, x,y,z, colour, size, tag]
  R.glow=[['head',-.06,1.888,-.208,PAL.enemyEye,.09,'eye'],['head',.06,1.888,-.208,PAL.enemyEye,.09,'eye'],['head',0,1.887,-.204,0xff3a1a,.15,'eye',4],
    ['clav_l',-.38,1.685,-.135,PAL.enemyEye,.05,'eye'],['clav_r',.38,1.685,-.135,PAL.enemyEye,.05,'eye'],['chest',0,1.43,-.17,0xff6a2a,.09,'hot']];
  return R}

/* =====================================================================================================================
   PILOT (multiplayer remote players, mp lane): an armoured pilot on the runner rig (same 21 bones, so the runner's run / air
   poses drive it), modelled at runner scale and drawn at x.86 (1.8 m, the player's collision capsule). Off-white plates over a
   dark violet-grey flight suit, team-colour accent paint (one geometry per palette: free-for-all / cyan / amber), a helmet with a
   visor light and LEDs whose colour is per player (emissive vertices mix to uHotCol with uHot=1), a jump-kit on the back with two
   thruster nozzles, the heat blade in the right hand and the Ember-12 sidearm in the left. One draw call + shadow, shared program.
   ===================================================================================================================== */
const PILOT_PAL={ffa:{arm:0xd6cfc4,arm2:0x8d8798,acc:0xd2452c,drk:0x26232c,drk2:0x3a3644,eye:0xffffff,fab:0x4a4456,fab2:0x5d566a},
  cyan:{arm:0xd6cfc4,arm2:0x7f8b9c,acc:0x1d9fcf,drk:0x24262e,drk2:0x343a46,eye:0xffffff,fab:0x40465a,fab2:0x535b70},
  amber:{arm:0xd6cfc4,arm2:0x9a8a78,acc:0xe08a14,drk:0x2a2528,drk2:0x433a36,eye:0xffffff,fab:0x51473f,fab2:0x655a50}};
function buildPilot(pal){
  const R=rigDef(RUN_DEFS),K=new Kit(.45,303),M=mats(pal),B=n=>{K.b=R.idx[n]};const S=[-1,1];
  const FB={c:pal.fab,r:.84,m:0,w:.12,e:0,d:.55},FB2={c:pal.fab2,r:.72,m:.04,w:.2,e:0,d:.5},LED={c:0xffffff,r:.3,m:0,w:0,e:4,d:0},LEDs={c:0xffffff,r:.3,m:0,w:0,e:2.2,d:0};
  // pelvis: suit hips, utility belt + buckle, hip plates, rear pouches
  B('pelvis');
  K.put(cbox(.38,.24,.28,.08,{bx:.9}),FB,0,.98,0);K.put(cbox(.41,.065,.3,.024),M.drk,0,1.07,0);K.put(cbox(.09,.06,.03,.012),M.acc,0,1.07,-.156);
  for(const s of S){K.put(cbox(.08,.2,.22,.026,{bx:.85,bz:.85}),M.arm,s*.215,.955,0,0,0,-s*.12);K.put(cbox(.012,.14,.06,.004),M.acc,s*.258,.955,-.07,0,0,-s*.12);
    K.put(cbox(.09,.09,.06,.016),M.drk2,s*.11,1.03,.165)}
  // abdomen: suit + segmented plates
  B('spine');K.put(cbox(.36,.28,.25,.09),FB,0,1.2,.012);
  K.put(cbox(.22,.06,.04,.014,{tx:1.08}),M.arm2,0,1.15,-.122);K.put(cbox(.24,.06,.04,.014,{tx:1.08}),M.arm2,0,1.22,-.124);
  // chest: suit core, chest plate + accent stripes + LEDs, collar ring, jump-kit with thrusters on the back
  B('chest');
  K.put(cbox(.47,.4,.31,.1,{tx:1.04,bx:.84}),FB,0,1.47,.02);
  K.put(cbox(.44,.25,.09,.04,{tx:.9,bx:.95}),M.arm,0,1.51,-.13,-.08);K.put(cbox(.36,.12,.06,.02,{tx:.85}),M.arm2,0,1.36,-.132,.05);
  for(const s of S)K.put(cbox(.13,.018,.012,.005),M.acc,s*.1,1.585,-.178,-.08,0,s*.18);
  K.put(cbox(.05,.024,.012,.004),LEDs,-.13,1.48,-.176,-.08);K.put(cbox(.02,.024,.012,.004),LEDs,-.09,1.48,-.176,-.08);
  K.put(cyl(.11,.13,.07,16),M.drk,0,1.665,0);
  K.put(cbox(.36,.42,.16,.05,{tx:.88}),M.drk2,0,1.46,.215);K.put(cbox(.28,.26,.04,.014),M.arm2,0,1.5,.3);K.put(cbox(.24,.018,.014,.005),M.acc,0,1.62,.318);
  for(const s of S){K.put(cyl(.056,.068,.2,14),M.drk,s*.11,1.24,.235);K.put(cyl(.062,.05,.03,14),LED,s*.11,1.135,.235);
    K.put(cyl(.013,.013,.36,6),M.stl,s*.195,1.47,.19);K.put(cbox(.06,.12,.07,.016),M.drk,s*.195,1.62,.2)}
  // neck
  B('neck');K.put(cyl(.06,.07,.12,12),FB2,0,1.745,-.01);
  // helmet: shell, brow ridge, visor with the light strip, jaw guard, ear cans, crest, antenna
  B('head');
  K.put(sph(.15,20,16),M.arm,0,1.9,-.02,0,0,0,1,1.06,1.1);
  K.put(cbox(.28,.06,.16,.024,{bz:.8}),M.arm,0,1.985,-.09,.2);K.put(cbox(.035,.035,.27,.012,{tz:.6}),M.acc,0,2.05,.0);
  K.put(cbox(.25,.1,.07,.03,{fx:.86,tx:.94}),M.gls,0,1.895,-.155);
  K.put(cbox(.2,.018,.012,.005),LED,0,1.897,-.192);
  K.put(cbox(.2,.08,.1,.026,{bx:.7}),M.drk,0,1.81,-.11,-.12);K.put(cbox(.13,.014,.02,.005),M.drk2,0,1.79,-.16,-.12);
  for(const s of S){K.put(cyl(.056,.056,.05,14),M.drk2,s*.148,1.885,.0,0,0,PI/2);K.put(cyl(.03,.03,.014,10),M.acc,s*.175,1.885,0,0,0,PI/2)}
  K.put(cyl(.006,.006,.17,5),M.stl,-.12,1.99,.08,-.25,0,.25);
  // arms: shoulder pads, sleeves, elbow pads, bracers, gloves; left wrist grapple launcher with an LED
  for(const s of S){const sd=s<0?'_l':'_r';
    B('clav'+sd);K.put(cbox(.2,.12,.23,.04,{tx:.8,tz:.85}),M.arm,s*.3,1.67,.03,0,0,-s*.38);K.put(cbox(.19,.018,.2,.006),M.acc,s*.318,1.625,.03,0,0,-s*.38);
    B('uarm'+sd);K.put(sph(.07,12,10),FB2,s*.29,1.6,.03);K.put(cyl(.068,.06,.3,12),FB,s*.31,1.45,.03);K.put(cbox(.1,.17,.11,.026),M.arm2,s*.318,1.47,.03);
    K.put(sph(.062,12,8),M.drk2,s*.33,1.3,.04);
    B('farm'+sd);K.put(cyl(.062,.052,.27,12),FB,s*.34,1.16,.03);K.put(cbox(.115,.18,.12,.03,{bx:.86,bz:.86}),M.arm,s*.343,1.15,.03);K.put(cbox(.12,.018,.124,.006),M.acc,s*.343,1.23,.03);
    if(s<0){K.put(cbox(.065,.14,.08,.018),M.drk,-.41,1.13,.0);K.put(cbox(.012,.09,.035,.004),LED,-.444,1.13,-.01);K.put(cyl(.02,.02,.07,8),M.stl,-.4,1.05,-.035)}
    B('hand'+sd);K.put(cbox(.085,.095,.085,.024),M.drk2,s*.352,.965,.02);K.put(cbox(.09,.034,.088,.012),M.drk,s*.354,1.0,.02);
    for(let f=0;f<3;f++)K.put(cbox(.025,.045,.027,.008),M.drk2,s*.352,.92,.0+(f-1)*.027,.9)}
  // heat blade in the right fist (points forward along -Z in bind pose), guard, wrapped grip
  B('blade');
  {const sh=new THREE.Shape();sh.moveTo(0,.026);sh.lineTo(.62,.024);sh.lineTo(.72,.004);sh.lineTo(.68,-.022);sh.lineTo(0,-.024);sh.closePath();
    const g=new THREE.ExtrudeGeometry(sh,{depth:.007,bevelEnabled:true,bevelThickness:.003,bevelSize:.003,bevelSegments:1,steps:1});g.translate(0,0,-.0035);
    K.put(g,M.bld,.355,.955,-.07,0,PI/2,0);K.put(cbox(.007,.009,.62,.002),LED,.355,.933,-.39);
    K.put(cbox(.11,.028,.034,.01),M.drk,.355,.955,-.06);K.put(cbox(.045,.009,.036,.003),M.acc,.355,.973,-.06);K.put(cyl(.018,.018,.17,10),M.rub,.355,.955,.025,PI/2)}
  // Ember-12 sidearm in the left fist
  B('hand_l');
  K.put(cbox(.046,.055,.21,.013),M.drk,-.352,.995,-.075);K.put(cbox(.048,.018,.16,.006),M.acc,-.352,1.027,-.065);K.put(cbox(.044,.11,.055,.013,{fz:.8}),M.drk2,-.352,.94,.0,-.25);
  K.put(cbox(.012,.007,.012,.002),LEDs,-.352,1.037,.03);
  // legs: suit, thigh plates, right holster, knee pads, shin guards, boots
  for(const s of S){const sd=s<0?'_l':'_r',x=s*.135;
    B('thigh'+sd);K.put(cyl(.105,.08,.46,14),FB,x,.75,0);K.put(cbox(.15,.25,.06,.024,{bx:.85}),M.arm,x,.79,-.085);K.put(cbox(.014,.18,.02,.005),M.acc,x+s*.07,.79,-.09);
    if(s>0){K.put(cbox(.06,.2,.12,.016),M.drk2,x+.11,.76,.0);K.put(cbox(.062,.045,.124,.012),M.drk,x+.111,.85,.0)}
    B('shin'+sd);K.put(cbox(.13,.13,.08,.03),M.arm2,x,.535,-.08,-.12);K.put(cyl(.078,.06,.44,12),FB,x,.31,0);
    K.put(cbox(.12,.3,.06,.026,{bx:.8}),M.arm,x,.32,-.068,.04);K.put(cbox(.016,.22,.014,.005),M.acc,x,.33,-.1,.04);
    B('foot'+sd);K.put(sph(.062,10,8),M.drk,x,.1,0);K.put(cbox(.13,.11,.3,.034,{tx:.82,fy:.7}),M.drk2,x,.055,-.06);
    K.put(cbox(.135,.028,.32,.009),M.rub,x,.013,-.06);K.put(cbox(.11,.034,.07,.011),M.arm2,x,.075,-.165,.3)}
  R.geo=K.build();R.rim=0x22303a;
  // glow sprites (colour set per player in A.pilotColor): visor centre + sides, chest LED, thruster cores (tag 'jet', lit in the air)
  R.glow=[['head',0,1.897,-.2,0xffffff,.12,'eye',3],['head',-.08,1.897,-.194,0xffffff,.065,'eye'],['head',.08,1.897,-.194,0xffffff,.065,'eye'],
    ['chest',-.12,1.48,-.18,0xffffff,.05,'led'],['chest',-.11,1.13,.235,0xffffff,.13,'jet'],['chest',.11,1.13,.235,0xffffff,.13,'jet'],['farm_l',-.445,1.13,-.012,0xffffff,.04,'led']];
  return R}

/* =====================================================================================================================
   DRONE "Wasp": ducted-fan quad, sensor eye, chin gun pod, segmented tail; model origin = e.center()
   ===================================================================================================================== */
const DRN_DUCT=[[-1,-1],[1,-1],[-1,1],[1,1]].map(([x,z])=>[x*.66,.04,z*.56]);
const DRN_DEFS=[['root',null,0,0,0],['body','root',0,0,0],['abd','body',0,.0,.38],['gun','body',0,-.26,-.28]];
DRN_DUCT.forEach((d,i)=>{DRN_DEFS.push(['duct'+i,'body',d[0],d[1],d[2]]);DRN_DEFS.push(['rot'+i,'duct'+i,d[0],d[1]+.01,d[2]])});
function buildDrone(){
  const R=rigDef(DRN_DEFS),K=new Kit(.45,202),M=mats(EPAL),B=n=>{K.b=R.idx[n]};
  B('body');
  K.put(lathe([[0,-.5],[.1,-.49],[.2,-.43],[.27,-.32],[.31,-.15],[.325,.02],[.3,.2],[.24,.32],[.14,.38],[0,.4]],20),M.arm2,0,0,0,PI/2,0,0,1.12,1.06,.8);
  K.put(cbox(.44,.09,.7,.03,{tx:.78,tz:.88}),M.arm,0,.24,-.02);K.put(cbox(.07,.02,.56,.008),M.acc,0,.288,-.02);
  K.decal(DC.serial,.13,.13,M.arm,0,.287,.22,-PI/2,0,0);
  for(const s of[-1,1]){K.put(cbox(.06,.22,.56,.02,{tz:.8,bz:.85}),M.arm,s*.34,0,-.04,0,0,s*.14);K.put(cbox(.012,.05,.44,.004),M.acc,s*.373,.03,-.04,0,0,s*.14)}
  K.put(cbox(.4,.06,.56,.02),M.drk,0,-.235,-.02);
  K.put(cbox(.34,.11,.24,.025,{fx:.78,bz:.9}),M.arm,0,.15,-.43,.22);
  K.put(cyl(.15,.165,.11,20),M.drk,0,0,-.47,PI/2);K.put(cyl(.17,.17,.02,20),M.acc,0,0,-.43,PI/2);
  K.put(cyl(.122,.122,.02,20),M.gls,0,0,-.525,PI/2);K.put(cyl(.088,.088,.006,20),M.eyeD,0,0,-.532,PI/2);K.put(cyl(.05,.05,.01,16),M.eye,0,0,-.537,PI/2);
  for(let i=0;i<4;i++){const a=i/4*PI*2+PI/4;K.put(cbox(.03,.012,.03,.004),M.stl,Math.cos(a)*.142,Math.sin(a)*.142,-.53)}
  for(const s of[-1,1])K.put(cyl(.006,.008,.24,5),M.stl,s*.08,.3,.16,-.45);
  for(const[dx,,dz]of DRN_DUCT){const x0=Math.sign(dx)*.2,z0=Math.sign(dz)*.18,x1=dx*.78,z1=dz*.78,L=Math.hypot(x1-x0,z1-z0),ry=Math.atan2(-(z1-z0),x1-x0);
    K.put(cbox(L,.065,.12,.02,{tx:.9}),M.drk,(x0+x1)/2,.03,(z0+z1)/2,0,ry,0);K.put(cbox(L*.75,.014,.04,.005),M.acc,(x0+x1)/2,.068,(z0+z1)/2,0,ry,0)}
  B('gun');
  K.put(cbox(.17,.13,.32,.03),M.drk,0,-.27,-.26);for(const s of[-1,1]){K.put(cyl(.021,.021,.3,8),M.stl,s*.042,-.29,-.5,PI/2);K.put(cyl(.03,.03,.05,8),M.drk,s*.042,-.29,-.66,PI/2)}
  K.put(cyl(.06,.06,.1,12),M.acc,.11,-.27,-.22,0,0,PI/2);K.put(cbox(.12,.05,.14,.015),M.arm,0,-.2,-.24);
  B('abd');
  K.put(cyl(.19,.215,.15,16),M.arm2,0,0,.46,PI/2);K.put(cyl(.205,.205,.03,16),M.acc,0,0,.535,PI/2);
  K.put(cyl(.155,.185,.14,16),M.drk,0,-.03,.6,PI/2-.1);K.put(cyl(.115,.15,.14,16),M.arm2,0,-.07,.73,PI/2-.16);
  K.put(cyl(.0,.045,.22,8),M.drk,0,-.11,.89,PI/2-.2);K.put(cbox(.05,.025,.025,.006),M.eye,0,-.03,.795);
  for(let i=0;i<4;i++){const d=DRN_DUCT[i];
    B('duct'+i);
    K.put(lathe([[.29,-.06],[.33,-.062],[.348,-.04],[.348,.035],[.332,.066],[.305,.068],[.29,.05],[.29,-.06]],28),M.arm,d[0],d[1],d[2]);
    K.put(cyl(.35,.35,.012,28,true),M.acc,d[0],d[1]+.046,d[2]);K.put(cyl(.35,.35,.01,28,true),M.drk,d[0],d[1]-.03,d[2]);
    for(let k=0;k<3;k++)K.put(cbox(.58,.016,.03,.005),M.drk,d[0],d[1]-.045,d[2],0,k*PI/3,0);
    K.put(cyl(.065,.055,.1,12),M.drk,d[0],d[1]-.02,d[2]);
    const ox=Math.sign(d[0])*.707,oz=Math.sign(d[2])*.707;K.put(cbox(.03,.03,.03,.008),M.eye,d[0]+ox*.35,d[1]+.05,d[2]+oz*.35);
    B('rot'+i);
    for(let k=0;k<5;k++){const a=k/5*PI*2;_q.setFromAxisAngle(UPV,a);const q2=new QT().setFromAxisAngle(new V3(1,0,0),.32);_q.multiply(q2);
      K.putq(cbox(.24,.008,.052,.003),M.stl,_p.set(d[0]+Math.cos(a)*.16,d[1]+.01,d[2]-Math.sin(a)*.16),_q)}
    K.put(cyl(.045,.05,.035,12),M.drk,d[0],d[1]+.02,d[2])}
  R.geo=K.build();
  // rotor blur discs (separate transparent draw call, skinned to the rotor bones so they turn)
  const K2=new Kit(1,3,true);for(let i=0;i<4;i++){const d=DRN_DUCT[i];K2.b=R.idx['rot'+i];K2.put(new THREE.CircleGeometry(.29,28),{c:0xffffff,r:1,m:0,w:0,d:0},d[0],d[1]+.018,d[2],-PI/2)}
  R.blur=K2.build();R.rim=0x2a1612;
  R.glow=[['body',0,0,-.545,0xff2a1a,.55,'eye',4.5],['body',0,0,-.54,0xff8060,.18,'eye'],['abd',0,-.03,.81,0xff2a1a,.12,'eye']];
  DRN_DUCT.forEach((d,i)=>R.glow.push(['duct'+i,d[0]+Math.sign(d[0])*.26,d[1]+.05,d[2]+Math.sign(d[2])*.26,0xff2a1a,.08,'nav']));
  return R}

/* =====================================================================================================================
   MECH (enemy) / FRAME (player): 6.5 m digitigrade biped. Legs are flat children of the root bone, driven by 2-bone IK
   ===================================================================================================================== */
const ML={H:[.98,3.15,.05],K:[.98,2.15,-.75],A:[.98,1,.25],F:[.98,.2,-.2]},L1=Math.hypot(1,.8),L2=Math.hypot(1.15,1),MV=new V3(0,.8,.45);
const pF=(u)=>[0,-u[2],u[1]],pB=(u)=>[0,u[2],-u[1]];
const nrm3=(a)=>{const l=Math.hypot(a[0],a[1],a[2]);return[a[0]/l,a[1]/l,a[2]/l]},sub3=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const MECH_DEFS=[['root',null,0,0,0],['pelvis','root',0,3.25,.05],['torso','pelvis',0,3.75,.05],['canopy','torso',0,5.62,.25],['ant','torso',.72,5.85,.78],
  ['pod_l','torso',-1.82,5.2,.15],['pod_r','torso',1.82,5.2,.15],['arm_l','torso',-1.5,4.85,.05],['arm_r','torso',1.5,4.85,.05],['gun_l','arm_l',-1.62,3.95,-.15],['gun_r','arm_r',1.62,3.95,-.15]];
const MPIST=[];
for(const s of[-1,1]){const sd=s<0?'_l':'_r',J=k=>[s*ML[k][0],ML[k][1],ML[k][2]],H=J('H'),Kn=J('K'),An=J('A'),F=J('F');
  MECH_DEFS.push(['thigh'+sd,'root',...H],['shin'+sd,'root',...Kn],['meta'+sd,'root',...An],['foot'+sd,'root',...F]);
  const uT=nrm3(sub3(Kn,H)),uS=nrm3(sub3(An,Kn)),uM=nrm3(sub3(F,An)),add=(p,u,k,q,m)=>[p[0]+u[0]*k+q[0]*m,p[1]+u[1]*k+q[1]*m,p[2]+u[2]*k+q[2]*m];
  const a1=add(H,sub3(Kn,H),.3,pF(uT),.32),a2=add(Kn,sub3(An,Kn),.3,pF(uS),.3),b1=add(Kn,sub3(An,Kn),.55,pB(uS),.26),b2=add(An,sub3(F,An),.45,pB(uM),.22);
  MECH_DEFS.push(['pa1'+sd,'root',...a1],['pa2'+sd,'root',...a2],['pb1'+sd,'root',...b1],['pb2'+sd,'root',...b2]);
  MPIST.push({s,c:'pa1'+sd,r:'pa2'+sd,A:'thigh'+sd,B:'shin'+sd,a:a1,b:a2,cl:.95,rl:.95},{s,c:'pb1'+sd,r:'pb2'+sd,A:'shin'+sd,B:'meta'+sd,a:b1,b:b2,cl:.7,rl:.72})}
function buildMech(pal,frame){
  const R=rigDef(MECH_DEFS),K=new Kit(1.3,frame?311:303),M=mats(pal),B=n=>{K.b=R.idx[n]},S=[-1,1];
  // pelvis
  B('pelvis');
  K.put(cbox(1.5,.6,1.05,.08,{tx:.92}),M.drk,0,3.25,.08);K.put(cbox(1.72,.22,1.16,.06),M.arm,0,3.5,.08);
  K.put(cbox(.72,.56,.26,.06,{bx:.55}),M.arm,0,3.0,-.42,.15);K.put(cbox(.12,.4,.03,.01,{bx:.6}),M.acc,0,3.02,-.555,.15);
  K.put(cbox(1.2,.4,.35,.06),M.arm2,0,3.2,.62,-.2);
  for(const s of S){K.put(cyl(.36,.36,.44,18),M.drk,s*.98,3.15,.05,0,0,PI/2);K.put(cyl(.41,.41,.09,18),M.arm,s*1.24,3.15,.05,0,0,PI/2);K.put(cyl(.2,.2,.04,12),M.acc,s*1.29,3.15,.05,0,0,PI/2)}
  // torso: cockpit pod
  B('torso');
  K.put(cbox(2.3,1.25,1.9,.12,{tx:1.05}),M.drk,0,4.45,.15);
  K.put(cbox(2.0,1.2,.72,.1,{tx:.86,oz:.24,bx:.94}),M.arm,0,4.48,-.95);
  K.put(cbox(1.5,.42,.56,.07,{bx:.7}),M.arm2,0,3.86,-.84,.25);
  // sculpted nose: angled cheek armour, chin guard, brow
  for(const s of S){K.put(cbox(.42,1.05,.9,.07,{fx:.55,tz:.8,bz:.85}),M.arm,s*1.02,4.42,-.98,.12,s*.42,0);K.put(cbox(.05,.75,.5,.02),M.acc,s*1.2,4.45,-1.15,.12,s*.42,0);
    K.put(cbox(.16,.16,.16,.03),M.drk,s*.78,3.98,-1.12)}
  K.put(cbox(1.25,.26,.42,.06,{bx:.75,fy:.7}),M.arm,0,3.92,-1.12,.35);
  K.put(cbox(1.55,.14,.5,.04,{tx:.9}),M.arm,0,5.18,-1.0,.25);
  for(const s of S){K.put(cbox(.3,1.12,1.62,.07,{tz:.86}),M.arm,s*1.2,4.5,.15);K.put(cbox(.04,.12,1.3,.015),M.acc,s*1.357,4.86,.12);
    K.put(cbox(.12,.95,.04,.015,{tx:.8}),M.acc,s*.56,4.42,-1.222,.2,0,0);
    K.put(cyl(.43,.43,.52,18),M.drk,s*1.42,4.85,.05,0,0,PI/2)}
  K.decal(frame?DC.embF:DC.emb,.4,.4,M.arm,0,4.12,-1.27,.2,PI,0);
  K.decal(frame?DC.call:DC.n13,.56,.56,M.arm,1.356,4.36,.2,0,PI/2,0);K.decal(DC.text,.48,.48,M.arm,-1.356,4.38,.25,0,-PI/2,0);
  K.decal(DC.haz,.62,.16,M.arm2,0,3.93,-1.118,.25,PI,0);
  // visor slit + optics
  K.put(cbox(1.36,.24,.12,.04),M.drk,0,5.0,-1.12,.2);K.put(cbox(1.18,.15,.06,.02),M.gls,0,5.0,-1.165,.2);K.put(cbox(1.0,.045,.03,.01),M.eye,0,5.0,-1.192,.2);
  for(let i=0;i<2;i++){K.put(cyl(.075,.075,.1,14),M.drk,.66,4.7-i*.2,-1.2,PI/2);K.put(cyl(.045,.045,.02,12),M.eye,.66,4.7-i*.2,-1.255,PI/2)}
  // back: hump with vents, reactor with heat fins and glowing side vents, thruster bells
  K.put(cbox(2.0,.75,1.22,.1,{tx:.85,tz:.85}),M.arm,0,5.3,.78);for(let i=0;i<4;i++)K.put(cbox(1.1,.04,.12,.015),M.drk,0,5.69,.5+i*.2);
  K.put(cbox(1.5,1.3,.76,.1),M.drk,0,4.45,1.36);for(let i=0;i<6;i++)K.put(cbox(1.3,.05,.3,.015),M.drk2,0,3.98+i*.18,1.84);
  for(const s of S){K.put(cbox(.04,.7,.42,.01),M.hot,s*.765,4.45,1.36);
    K.put(lathe([[.1,.02],[.2,-.03],[.29,-.42],[.255,-.42],[.17,-.08],[.08,-.02]],18),M.drk,s*.5,3.86,1.62,-.35);K.put(cyl(.2,.2,.02,14),M.hot,s*.5,3.5,1.75,-.35)}
  K.put(cyl(.08,.1,.2,10),M.drk,.72,5.78,.78);
  // cockpit interior (visible when the frame's hatch opens)
  K.put(cbox(1.3,.5,1.0,.05),M.cav,0,5.38,-.45);K.put(cbox(.5,.32,.12,.03),M.drk2,0,5.5,.0);K.put(cbox(.9,.06,.02,.01),M.eyeD,0,5.42,-.92);K.put(cbox(.3,.16,.02,.01),M.eyeD,-.38,5.46,-.9,0,.3,0);K.put(cbox(.3,.16,.02,.01),M.eyeD,.38,5.46,-.9,0,-.3,0);
  B('canopy');
  K.put(cbox(1.75,.38,1.42,.1,{tx:.85,tz:.9,fy:.7}),M.arm,0,5.6,-.44);K.put(cbox(.14,.05,1.2,.02),M.acc,.42,5.79,-.44);K.put(cbox(.14,.05,1.2,.02),M.acc,-.42,5.79,-.44);
  K.put(cbox(1.4,.1,.1,.03),M.drk,0,5.45,-1.12);
  B('ant');K.put(cyl(.016,.024,.85,6),M.stl,.72,6.28,.78);K.put(cbox(.05,.06,.05,.015),M.eye,.72,6.72,.78);K.put(cbox(.18,.03,.03,.01),M.drk,.72,6.1,.78);
  // shoulder rocket pods
  for(const s of S){const sd=s<0?'_l':'_r',x=s*1.85;B('pod'+sd);
    K.put(cbox(.95,.85,1.55,.09,{tz:.92}),M.arm,x,5.25,.1);K.put(cbox(.08,.6,1.2,.03),M.arm2,x+s*.5,5.2,.15);K.put(cbox(.7,.05,1.3,.02),M.acc,x,5.69,.12);K.put(cbox(.86,.76,.08,.03),M.drk,x,5.25,-.7);
    for(let i=0;i<4;i++){const tx=x+(i%2-.5)*.4,ty=5.22+(i<2?.16:-.16);K.put(cyl(.13,.13,.12,14),M.drk2,tx,ty,-.76,PI/2);K.put(cyl(.085,.085,.02,12),M.hot,tx,ty,-.8,PI/2)}
    for(let i=0;i<3;i++)K.put(cbox(.03,.5,.08,.01),M.drk,x+s*.48,5.25,-.2+i*.25);
    K.put(cbox(.3,.35,.6,.04),M.drk,s*1.45,5.1,.2);K.decal(DC.hazW,.8,.08,M.drk,x,5.585,-.745,0,PI,0);K.decal(DC.warn,.22,.22,M.arm,x+s*.478,5.3,.6,0,s*PI/2,0)}
  // arms with forearm cannons
  for(const s of S){const sd=s<0?'_l':'_r',x=s*1.62;B('arm'+sd);
    K.put(cbox(.86,.45,1.1,.08,{tx:.8,tz:.9}),M.arm,s*1.78,4.56,0,0,0,-s*.18);K.put(cbox(.42,.85,.5,.06),M.drk,x,4.22,-.05);K.put(cyl(.06,.06,.72,8),M.stl,s*1.38,4.22,-.05);K.put(cbox(.9,.06,.6,.02),M.acc,s*1.8,4.33,0,0,0,-s*.18);
    K.put(cyl(.27,.27,.52,16),M.drk,x,3.95,-.15,0,0,PI/2);
    B('gun'+sd);
    K.put(cbox(.62,.62,1.45,.08,{fx:.85,fy:.85}),M.arm,x,3.85,-.75);K.put(cbox(.64,.08,1.0,.02),M.acc,x,4.13,-.7);K.decal(DC.n07,.3,.3,M.arm,x+s*.312,3.85,-.6,0,s*PI/2,0);
    K.put(cyl(.22,.245,.9,18),M.drk,x,3.82,-1.82,PI/2);for(let i=0;i<3;i++)K.put(cyl(.26,.26,.05,18),M.drk2,x,3.82,-1.5-i*.25,PI/2);
    K.put(cbox(.38,.22,.26,.04),M.drk,x,3.82,-2.33);K.put(cyl(.09,.09,.3,10),M.stl,x,3.82,-2.36,PI/2);K.put(cyl(.12,.12,.62,10),M.rub,s*1.97,3.72,-.5,PI/2)}
  // legs
  for(const s of S){const sd=s<0?'_l':'_r',J=k=>new V3(s*ML[k][0],ML[k][1],ML[k][2]),H=J('H'),Kn=J('K'),An=J('A'),F=J('F'),mid=(a,b)=>a.clone().add(b).multiplyScalar(.5);
    const rT=rxTo(Kn.y-H.y,Kn.z-H.z),rS=rxTo(An.y-Kn.y,An.z-Kn.z),rM=rxTo(F.y-An.y,F.z-An.z),x=s*ML.H[0];
    B('thigh'+sd);{const m=mid(H,Kn),u=[0,Kn.y-H.y,Kn.z-H.z],l=Math.hypot(u[1],u[2]),f=[0,-u[2]/l,u[1]/l];
      K.put(cbox(.36,1.36,.5,.05),M.drk,m.x,m.y,m.z,rT);K.put(cbox(.64,1.3,.8,.09,{bx:.8,bz:.85}),M.arm,m.x,m.y+f[1]*.04,m.z+f[2]*.04,rT);
      K.put(cbox(.04,.9,.1,.015),M.acc,m.x+s*.335,m.y+f[1]*.3,m.z+f[2]*.3,rT);K.decal(DC.haz,.36,.16,M.arm,m.x+s*.322,m.y+u[1]/l*-.3,m.z+u[2]/l*-.3,rT,s*PI/2,0);K.decal(DC.text,.3,.3,M.arm,m.x+s*.322,m.y+u[1]/l*.2,m.z+u[2]/l*.2,rT,s*PI/2,0)}
    K.put(cyl(.3,.3,.58,16),M.drk,x,Kn.y,Kn.z,0,0,PI/2);
    B('shin'+sd);{const m=mid(Kn,An),u=[0,An.y-Kn.y,An.z-Kn.z],l=Math.hypot(u[1],u[2]),f=[0,-u[2]/l,u[1]/l];
      K.put(cbox(.5,.45,.36,.07,{tz:.55}),M.arm,x,Kn.y+.06,Kn.z-.27,.35);
      K.put(cbox(.4,1.55,.45,.06),M.drk,m.x,m.y,m.z,rS);K.put(cbox(.56,1.25,.2,.06,{tx:.85}),M.arm,m.x,m.y+f[1]*.27,m.z+f[2]*.27,rS);
      K.put(cbox(.1,.9,.04,.015),M.acc,m.x,m.y+f[1]*.38,m.z+f[2]*.38,rS);
      K.put(cyl(.24,.24,.52,14),M.drk,x,An.y,An.z,0,0,PI/2);K.put(cbox(.36,.3,.36,.05,{bz:.5}),M.arm2,x,An.y+.05,An.z+.24)}
    B('meta'+sd);{const m=mid(An,F),u=[0,F.y-An.y,F.z-An.z],l=Math.hypot(u[1],u[2]),f=[0,-u[2]/l,u[1]/l];
      K.put(cbox(.3,.96,.36,.05),M.drk,m.x,m.y,m.z,rM);K.put(cbox(.42,.75,.14,.04),M.arm,m.x,m.y+f[1]*.2,m.z+f[2]*.2,rM)}
    B('foot'+sd);
    K.put(cyl(.2,.2,.46,12),M.drk,x,F.y,F.z,0,0,PI/2);
    for(const t of[-1,1]){K.put(cbox(.3,.22,.95,.06,{tx:.7,fy:.6,fx:.75}),M.arm,x+t*.21,.11,-.66,0,-t*.12,0);K.put(cbox(.24,.1,.16,.03),M.drk,x+t*.27,.055,-1.15,0,-t*.12,0)}
    K.put(cbox(.26,.2,.56,.05,{fy:.6}),M.arm2,x,.1,.24);K.put(cbox(.8,.06,1.5,.02),M.rub,x,.03,-.4)}
  // hydraulic pistons: cylinder bone at anchor a aims at b, rod bone at b aims back at a
  for(const P of MPIST){const a=new V3(...P.a),b=new V3(...P.b),d=b.clone().sub(a).normalize(),q=new QT().setFromUnitVectors(UPV,d);
    B(P.c);K.putq(cyl(.11,.11,P.cl,12),M.drk,a.clone().addScaledVector(d,P.cl/2),q);K.putq(cyl(.13,.13,.1,12),M.drk2,a.clone(),q);
    B(P.r);K.putq(cyl(.055,.055,P.rl,8),M.stl,b.clone().addScaledVector(d,-P.rl/2),q);K.putq(cyl(.1,.1,.1,10),M.drk2,b.clone(),q)}
  R.geo=K.build();R.rim=frame?0x10202a:0x2a1612;
  const ey=pal.eye;
  R.glow=[['torso',-.35,5.0,-1.22,ey,.5,'eye'],['torso',0,5.0,-1.22,ey,.55,'eye',frame?0:5],['torso',.35,5.0,-1.22,ey,.5,'eye'],['torso',.66,4.7,-1.27,ey,.28,'eye'],['torso',.66,4.5,-1.27,ey,.28,'eye'],
    ['ant',.72,6.73,.78,ey,.32,'nav'],['torso',-.78,4.45,1.36,0xff6a2a,.5,'hot'],['torso',.78,4.45,1.36,0xff6a2a,.5,'hot'],
    ['torso',-.5,3.45,1.78,0xff9a4a,2.2,'jet'],['torso',.5,3.45,1.78,0xff9a4a,2.2,'jet']];
  return R}

/* =====================================================================================================================
   instances
   ===================================================================================================================== */
const HITMAT=new THREE.MeshBasicMaterial({visible:false}),hitGeo={};
let blurMat=null,flameMat=null,flameGeo=null;
/* hit proxies = an invisible copy of the ORIGINAL game's enemy models (same boxes / cylinders / spheres / torus, same pivots and
   offsets, shared geometry), so every hitscan ray hits or misses exactly as in the original game (contract rule 2: damage must
   not change). They are not part of the visual rig and not in the scene: the AI tick poses them exactly as the original posed
   its model (root at e.pos / e.center(), yaw to the target, runner leg swing and blade-arm angle, drone lookAt + rotor spin,
   mech leg swing) and updates their matrices itself (see the runner / drone / mech blocks in dev/actors.hooks).
   g.userData: hg (proxy root), arm / la / legs / rotors (the posed proxy parts, same names as the original). */
const hgG=(k,f)=>hitGeo[k]||(hitGeo[k]=f());
const hgB=(w,h,d)=>hgG('b'+w+'|'+h+'|'+d,()=>new THREE.BoxGeometry(w,h,d)),hgC=(r1,r2,h,s)=>hgG('c'+r1+'|'+r2+'|'+h+'|'+s,()=>new THREE.CylinderGeometry(r1,r2,h,s));
function hitRig(type,ud){const g=new THREE.Group(),hit=[];if(type!=='runner'&&type!=='drone'&&type!=='mech')return hit;
  const add=(geo,x,y,z,p,rx,ry,rz)=>{const m=new THREE.Mesh(geo,HITMAT);m.visible=false;m.position.set(x,y,z);m.rotation.set(rx||0,ry||0,rz||0);(p||g).add(m);hit.push(m);return m};
  const grp=(x,y,z)=>{const o=new THREE.Group();o.position.set(x,y,z);g.add(o);return o};
  if(type==='runner'){const ab=(w,h,d,x,y,z,p)=>add(hgB(w,h,d),x,y,z,p);
    ab(.62,.72,.38,0,1.3,0);ab(.5,.38,.08,0,1.38,-.22);ab(.4,.26,.3,0,.88,0);ab(.5,.18,.32,0,.72,0);
    ab(.3,.34,.34,0,1.92,0);ab(.28,.07,.04,0,1.95,-.18);ab(.05,.12,.32,0,2.12,0);ab(.26,.2,.32,-.42,1.6,0);ab(.26,.2,.32,.42,1.6,0);
    const la=grp(-.42,1.52,0);ab(.13,.6,.14,0,-.3,0,la);ab(.15,.12,.16,0,-.64,0,la);
    const arm=grp(.42,1.52,0);ab(.14,.6,.15,0,-.3,0,arm);ab(.16,.2,.18,0,-.6,0,arm);ab(.03,.09,1.15,0,-.62,-.58,arm);ab(.035,.02,1.15,0,-.67,-.58,arm);
    const legs=[];for(const s of[-1,1]){const l=grp(s*.15,.72,0);ab(.17,.4,.2,0,-.2,0,l);ab(.18,.1,.16,0,-.38,-.06,l);ab(.14,.36,.17,0,-.55,.03,l);ab(.16,.08,.3,0,-.69,-.06,l);legs.push(l)}
    ud.arm=arm;ud.la=la;ud.legs=legs}
  else if(type==='drone'){const rotors=[];
    add(hgG('s.6',()=>new THREE.SphereGeometry(.6,16,12)),0,0,0);add(hgG('s.64',()=>new THREE.SphereGeometry(.64,16,8,0,PI*2,0,PI*.38)),0,0,0);
    for(const a of[.785,2.356,3.927,5.498]){add(hgB(1.05,.07,.13),Math.cos(a)*.6,.12,Math.sin(a)*.6,g,0,-a,0);add(hgC(.07,.07,.12,8),Math.cos(a)*1.1,.14,Math.sin(a)*1.1);
      const r=add(hgC(.34,.34,.015,18),Math.cos(a)*1.1,.22,Math.sin(a)*1.1);rotors.push(r);add(hgB(.68,.012,.05),0,.01,0,r)}
    add(hgG('t.26',()=>new THREE.TorusGeometry(.26,.05,8,20)),0,0,.56);add(hgG('s.18',()=>new THREE.SphereGeometry(.18,12,8)),0,0,.52);
    add(hgC(.05,.05,.5,8),0,-.42,.3,g,PI/2);add(hgB(.22,.12,.3),0,-.38,.05);
    ud.rotors=rotors}
  else{const ab=(w,h,d,x,y,z,p)=>add(hgB(w,h,d),x,y,z,p),ac=(r1,r2,h,s,x,y,z,p,rx)=>add(hgC(r1,r2,h,s),x,y,z,p,rx);
    const legs=[];ab(1.7,.6,1.1,0,3.15,0);
    for(const s of[-1,1]){const l=grp(s*.82,3.1,0);
      ab(.6,1.5,.75,0,-.7,0,l);ab(.66,.45,.55,0,-1.45,-.28,l);ab(.5,1.35,.6,0,-2.1,.1,l);ac(.07,.07,1.1,8,s*.2,-2,.42,l);ab(.85,.3,1.45,0,-2.88,-.12,l);ab(.85,.18,.32,0,-2.86,-.88,l);legs.push(l)}
    ab(2.6,1.9,1.9,0,4.35,0);ab(2.2,1.05,.25,0,4.5,-1.02);for(let i=0;i<3;i++)ab(.55,.07,.06,0,4.2-i*.16,-1.16);
    ab(1.15,.7,.95,0,5.6,-.3);ab(.95,.15,.06,0,5.64,-.79);ab(.3,.06,.06,.32,5.42,-.79);ac(.03,.03,1,6,.42,6.25,.15);ab(.08,.08,.08,.42,6.76,.15);
    ab(1.7,1.5,.7,0,4.4,1.2);for(const s of[-1,1])ac(.2,.3,.45,10,s*.5,3.55,1.35);
    for(const s of[-1,1]){ab(1,.85,1.15,s*1.78,5.02,0);
      ab(.75,.6,.95,s*1.78,5.75,.05);for(let i=0;i<4;i++)ac(.07,.07,.04,8,s*1.78+(i%2-.5)*.3,5.75+(i<2?.12:-.12),-.44,g,PI/2);
      ab(.55,1.15,.62,s*1.88,4.15,0);ab(.62,.62,1.45,s*1.88,3.4,-.5);ab(.66,.12,1.2,s*1.88,3.75,-.45);
      ac(.14,.14,.9,10,s*1.88,3.4,-1.45,g,PI/2);ac(.17,.17,.12,10,s*1.88,3.4,-1.9,g,PI/2)}
    ud.legs=legs}
  ud.hg=g;return hit}
function make(type){
  const D=TYPES[type],g=new THREE.Group(),B=[],b={};
  for(const d of D.defs){const bn=new THREE.Bone();bn.name=d[0];if(d[1]){const p=D.defs[D.idx[d[1]]];bn.position.set(d[2]-p[2],d[3]-p[3],d[4]-p[4]);b[d[1]].add(bn)}else{bn.position.set(d[2],d[3],d[4]);g.add(bn)}
    bn.userData.rest=bn.position.clone();B.push(bn);b[d[0]]=bn}
  const sk=new THREE.Skeleton(B,D.inv),mat=mkMat(D.rim,type==='frame'?0xd8f8ff:0xffe0c8),mesh=new THREE.SkinnedMesh(D.geo,mat);
  mesh.bind(sk,IDM);mesh.castShadow=mesh.receiveShadow=true;g.add(mesh);mat.userData.u.uWetS.value=uvScale(D.geo);
  const R={type,g,root:g,mesh,mat,sk,B,b,u:mat.userData.u,a:{},glowK:1,extra:[],hit:[],glow:[]};
  if(D.blur){const m2=new THREE.SkinnedMesh(D.blur,blurMat);m2.bind(sk,IDM);m2.renderOrder=2;g.add(m2);R.extra.push(m2)}
  R.hit=hitRig(type,g.userData);R.rim0=R.u.uRim.value.clone();
  for(const q of D.glow){const r=D.defs[D.idx[q[0]]];R.glow.push({b:b[q[0]],o:new V3(q[1]-r[2],q[2]-r[3],q[3]-r[4]),c:new THREE.Color(q[4]).convertSRGBToLinear(),s:q[5],tag:q[6],k:1,mn:q[7]||0})}
  if(type==='frame'||type==='mech'){
    R.L=[0,1].map(()=>({pl:new V3(),fr:new V3(),to:new V3(),cur:new V3(),t:1,sw:false,dur:.4,yaw:0,y0:0,lift:0,pitch:0,hx:0,hz:0}));
    R.pist=MPIST.map(P=>{const c=b[P.c],r=b[P.r],A0=D.defs[D.idx[P.A]],B0=D.defs[D.idx[P.B]],d=new V3(P.b[0]-P.a[0],P.b[1]-P.a[1],P.b[2]-P.a[2]).normalize();
      return{c,r,A:b[P.A],B:b[P.B],oa:new V3(P.a[0]-A0[2],P.a[1]-A0[3],P.a[2]-A0[4]),ob:new V3(P.b[0]-B0[2],P.b[1]-B0[3],P.b[2]-B0[4]),R0c:restT(d,_v.set(1,0,0)),R0r:restT(d.clone().negate(),_v.set(1,0,0)),s:P.s}});
    R.legB=[0,1].map(i=>{const sd=i?'_r':'_l';return{th:b['thigh'+sd],sh:b['shin'+sd],me:b['meta'+sd],ft:b['foot'+sd]}});
    R.pods=[b.pod_l,b.pod_r];R.arms=[b.arm_l,b.arm_r];R.guns=[b.gun_l,b.gun_r];   // cached: no per-frame string keys
    // jet nozzle anchors for WB.fx's jetpack plumes (fx reads frame.g.userData.jets = [left, right])
    g.userData.jets=[-1,1].map(s=>{const o=new THREE.Object3D();o.position.set(s*.5,3.45-3.75,1.78-.05);b.torso.add(o);return o})}
  if(type==='drone'){R.ducts=[0,1,2,3].map(i=>b['duct'+i]);R.rots=[0,1,2,3].map(i=>b['rot'+i])}
  if(type==='frame'){const fl=new THREE.Mesh(flameGeo,flameMat);fl.position.set(0,0,0);b.torso.add(fl);fl.visible=false;fl.frustumCulled=false;R.flame=fl}
  if(type==='runner'||type.slice(0,5)==='pilot')R.rb=RUN_B.map(n=>b[n]);
  g.userData.rig=R;g.userData.hit=R.hit;return R}
// rest frame (transposed basis) for aiming a bone whose bind direction is d0 with hinge axis s0
function restT(d0,s0){const z=new V3().crossVectors(d0,s0);return new M4().makeBasis(d0,s0,z).transpose()}
const LEGR={th:restT(new V3(0,-1,-.8).normalize(),new V3(1,0,0)),sh:restT(new V3(0,-1.15,1).normalize(),new V3(1,0,0)),me:restT(new V3(0,-.8,-.45).normalize(),new V3(1,0,0))};
const _a1=new V3(),_a2=new V3();
function aimQ(q,R0T,d,side){_a1.copy(side).addScaledVector(d,-side.dot(d)).normalize();_a2.crossVectors(d,_a1);_m2.makeBasis(d,_a1,_a2).multiply(R0T);q.setFromRotationMatrix(_m2)}

/* glow sprites: one additive Points draw call for every optic / nav light / thruster */
const GL={max:320,n:0};
function initGlow(){const g=new THREE.BufferGeometry();GL.pos=new Float32Array(GL.max*3);GL.col=new Float32Array(GL.max*3);GL.siz=new Float32Array(GL.max);GL.min=new Float32Array(GL.max);
  GL.ap=new THREE.BufferAttribute(GL.pos,3).setUsage(THREE.DynamicDrawUsage);GL.ac=new THREE.BufferAttribute(GL.col,3).setUsage(THREE.DynamicDrawUsage);GL.as=new THREE.BufferAttribute(GL.siz,1).setUsage(THREE.DynamicDrawUsage);
  GL.am=new THREE.BufferAttribute(GL.min,1).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position',GL.ap);g.setAttribute('gcol',GL.ac);g.setAttribute('gsize',GL.as);g.setAttribute('gmin',GL.am);g.setDrawRange(0,0);
  // gmin: minimum size in canvas pixels (enemy main optics, 0 = none). Those sprites also ramp to HDR x4.5 from 12 m to 40 m so a
  // far enemy still shows a blooming red eye (at 40 m the natural size is 1-2 px)
  // uRainG (WB.weather.rain): in rain every light gets a wider scattering halo and the main optics a little more punch
  GL.mat=new THREE.ShaderMaterial({uniforms:{uScale:{value:500},uMinK:{value:1},uRainG:{value:0}},transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:'attribute float gsize;attribute float gmin;attribute vec3 gcol;varying vec3 vC;uniform float uScale;uniform float uMinK;uniform float uRainG;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;float d=max(-mv.z,.05);'+
      'float ps=gsize*uScale/d*(1.+.3*uRainG),mn=gmin*uMinK,b=1.;if(mn>0.){b=(1.+3.5*smoothstep(12.,40.,d))*(1.+.25*uRainG);ps=max(ps,mn*(1.+.2*uRainG));}gl_PointSize=clamp(ps,0.,320.);vC=gcol*b*exp(-d*.003)*smoothstep(.3,1.2,d);}',
    fragmentShader:'varying vec3 vC;void main(){vec2 c=gl_PointCoord*2.-1.;float r=dot(c,c);if(r>1.)discard;float a=(1.-r);a=a*a*(.25+.75*exp(-r*9.));gl_FragColor=vec4(vC*a,1.);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n}'});
  GL.pts=new THREE.Points(g,GL.mat);GL.pts.frustumCulled=false;GL.pts.renderOrder=6;scene.add(GL.pts);
  // point sizes are in pixels of whatever target is being drawn (gfx renders into a scaled target with render scale /
  // dynamic resolution), so take the scale from the live target, not the canvas; minimum sizes are in canvas (CSS) pixels
  GL.pts.onBeforeRender=function(r,s,cam){const rt=r.getRenderTarget(),h=rt?rt.height:r.domElement.height;
    GL.mat.uniforms.uScale.value=h/(2*Math.tan((cam.fov||60)*PI/360));GL.mat.uniforms.uMinK.value=h/(r.domElement.clientHeight||h)}}
function glowPush(R,k){for(const q of R.glow){let i=q.k*k;if(i<=.004)continue;if(GL.n>=GL.max)return;
  _v.copy(q.o).applyMatrix4(q.b.matrixWorld);const n=GL.n++;GL.pos[n*3]=_v.x;GL.pos[n*3+1]=_v.y;GL.pos[n*3+2]=_v.z;
  GL.col[n*3]=q.c.r*i;GL.col[n*3+1]=q.c.g*i;GL.col[n*3+2]=q.c.b*i;GL.siz[n]=q.s*(q.sz||1);GL.min[n]=q.mn}}

/* smoke puffs. WB.fx.smoke(pos,size,hot) if the fx module ever offers it; otherwise WB.fx.boom with fx's colour routing
   (very dark -> lit smoke, near-grey -> steam, warm -> small fire; see NOTES-fx "Notes for other modules"). Without the fx
   module only the hot (burning) puffs show, as small booms (a dark additive base-game sphere would be invisible anyway). */
const _pp=new V3();
function puff(p,r,hot){const F=WB.fx;if(F&&typeof F.smoke==='function'){F.smoke(p,r,hot);return}
  if(F&&typeof F.boom==='function'){
    // fx turns dark puffs within .6 m of the ground into flat dust: lift resting wreck smoke so it rises as a column
    const gy=ctx.groundAt(p.x,p.z);_pp.copy(p);if(_pp.y<gy+.7)_pp.y=gy+.7;
    F.boom(_pp,r,0x4a3c3a);if(hot&&Math.random()<.35)F.boom(p,Math.min(.4,r*.5),0xff8a3a);return}
  if(hot)ctx.boom(p,Math.min(.45,r*.4),0xff8a3a)}
function steamPuff(p,r){const F=WB.fx;if(F&&typeof F.smoke==='function')F.smoke(p,r,false);else if(F&&typeof F.boom==='function')F.boom(p,r,0xc8c0c0)}
/* footfall dust: the fx module's landing dust ring when present (no sparks / light); nothing otherwise */
function dustRing(p,k){if(WB.fx&&typeof WB.fx.land==='function')WB.fx.land(p,k)}

/* runner slash arcs: small pool of additive swept ribbons */
const ARC=[];let arcGeo=null;
function initArcs(){const g=new THREE.RingGeometry(.42,1.22,28,2,-.25,PI*1.25),p=g.attributes.position,c=new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),a=Math.atan2(y,x),r=Math.hypot(x,y),u=cl((a+.25)/(PI*1.25),0,1),k=Math.pow(1-u,1.6)*sm(.42,.75,r)*(1-sm(1.0,1.22,r));c[i*3]=2.4*k;c[i*3+1]=1.1*k;c[i*3+2]=.45*k}
  g.setAttribute('color',new THREE.BufferAttribute(c,3));arcGeo=g;
  for(let i=0;i<4;i++){const am=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide});
    am.defines={GFX_FOG_ADD:''};const m=new THREE.Mesh(g,am);   // defines set after construction: r128's constructor ignores the key (and warns)
    m.visible=false;m.frustumCulled=false;m.renderOrder=4;scene.add(m);ARC.push({m,t:9})}}
function slashArc(R){let A0=ARC[0];for(const a of ARC)if(a.t>A0.t)A0=a;A0.t=0;const m=A0.m;
  // ring lies in local XY; tilt it into a diagonal plane in front of the chest (right-high to left-low)
  R.g.updateMatrixWorld(true);_e.set(-PI/2+.25,0,.65,'XYZ');_q.setFromEuler(_e);_m.compose(_p.set(0,1.38,-.12),_q,_s.set(1,1,1));
  m.matrixAutoUpdate=false;m.matrix.multiplyMatrices(R.g.matrixWorld,_m);m.matrixWorldNeedsUpdate=true;m.visible=true}
function updArcs(dt){for(const a of ARC){if(!a.m.visible)continue;a.t+=dt;const k=1-a.t/.2;if(k<=0){a.m.visible=false;continue}a.m.material.color.setScalar(k*k)}}

/* compile every actor program once (main + shadow passes) while the game is still in the menu, so no hitch mid-run.
   The warm-up materials are never disposed: they keep the shared programs alive between waves (three.js frees a program
   as soon as the last material using it is disposed, which would mean a recompile at the next spawn). */
let warmG=null,warmR=[],warmed=0,warmN=0,warmW0;const keepMats=[];
function warmUp(camera){if(warmed===1){
    // keep the exemplars in the scene until the page's shader warm-up has drawn the scene once with every object forced visible
    // (GFX.warmAll: that pass also compiles the skinned shadow-depth program and uploads the buffers). The integration warm-up
    // spreads its compiles over many menu frames (canvas hidden meanwhile); removing these after one frame left the skinned depth
    // program to compile at the first enemy spawn. Without gfx, one frame is enough (it renders the scene itself).
    const G=WB.gfx,gs=G&&G.state;if(gs&&gs.warmMs===warmW0&&++warmN<600)return;
    scene.remove(warmG);for(const R of warmR){keepMats.push(R.mat);R.sk.dispose()}warmR.length=0;warmG=null;A.beam.visible=A._beamVis;warmed=2;return}
  warmW0=WB.gfx&&WB.gfx.state?WB.gfx.state.warmMs:undefined;
  warmG=new THREE.Group();for(const t of['runner','drone','frame','pilot','pilot_c','pilot_a']){const R=make(t);if(TYPES[t].geoR){const m=new THREE.SkinnedMesh(TYPES[t].geoR,R.mat);m.bind(R.sk,IDM);R.g.add(m)}   // uploads the death geometry too
    R.g.traverse(o=>{o.frustumCulled=false});if(R.flame)R.flame.visible=true;warmG.add(R.g);warmR.push(R)}
  camera.getWorldDirection(_v);warmG.position.copy(camera.position).addScaledVector(_v,-14);warmG.position.y-=4;scene.add(warmG);
  A._beamVis=A.beam.visible;A.beam.visible=true;for(const a of ARC){a.m.visible=true;a.t=.19}warmed=1}

/* frame thruster flames + call-in beam */
function initFx(){
  blurMat=new THREE.MeshBasicMaterial({map:TX.blur,transparent:true,depthWrite:false,side:THREE.DoubleSide});blurMat.skinning=true;
  flameMat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide});flameMat.defines={GFX_FOG_ADD:''};
  const parts=[];for(const s of[-1,1])for(const k of[0,1]){const g=new THREE.CylinderGeometry(k?.1:.24,k?.01:.05,k?1.6:3.2,14,6,true);g.translate(0,-(k?.8:1.6),0);
    const p=g.attributes.position,c=new Float32Array(p.count*3);for(let i=0;i<p.count;i++){const t=-p.getY(i)/(k?1.6:3.2),f=Math.pow(1-t,k?1.2:2.2)*(k?2.6:1.4);c[i*3]=f;c[i*3+1]=f*(k?.85:.45);c[i*3+2]=f*(k?.6:.18)}
    g.setAttribute('color',new THREE.BufferAttribute(c,3));g.rotateX(-.35);g.translate(s*.5,3.5-3.75,1.75-.05);parts.push(g.toNonIndexed())}
  flameGeo=THREE.BufferGeometryUtils.mergeBufferGeometries(parts);
  // landing beacon: hot core, wide soft column, ground target ring
  const bm=(f,geo)=>{const p=geo.attributes.position,c=new Float32Array(p.count*3);for(let i=0;i<p.count;i++){const v=f(p.getX(i),p.getY(i),p.getZ(i));c[i*3]=v[0];c[i*3+1]=v[1];c[i*3+2]=v[2]}geo.setAttribute('color',new THREE.BufferAttribute(c,3));return geo};
  const am=()=>new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,fog:false});
  const beam=A.beam=new THREE.Group();
  const core=new THREE.Mesh(bm((x,y)=>{const t=(y+80)/160,k=Math.pow(1-t,1.6)*1.6+.15;return[2.6*k,.55*k,.3*k]},new THREE.CylinderGeometry(.14,.14,160,8,10,true)),am());
  const halo=new THREE.Mesh(bm((x,y)=>{const t=(y+80)/160,k=Math.pow(1-t,2.2)*.35+.02;return[k,.22*k,.12*k]},new THREE.CylinderGeometry(1.2,1.2,160,16,10,true)),am());
  const ring=new THREE.Mesh(bm((x,y)=>{const a=Math.atan2(y,x),r=Math.hypot(x,y),dash=(Math.floor((a+PI)/(PI/12))%2)?1:.25,k=(r>2.9?1.4:.7)*dash;return[2.2*k,.5*k,.25*k]},new THREE.RingGeometry(2.35,3.1,96,1)),am());
  ring.rotation.x=-PI/2;ring.position.y=-80+.07;
  const tick=new THREE.Mesh(bm((x,y)=>{const k=1.2;return[2.4*k,.7*k,.35*k]},(()=>{const gs=[];for(let i=0;i<4;i++){const g=new THREE.PlaneGeometry(.35,1.1);g.translate(0,4.1,0);g.rotateZ(i*PI/2);gs.push(g)}return THREE.BufferGeometryUtils.mergeBufferGeometries(gs)})()),am());
  tick.rotation.x=-PI/2;tick.position.y=-80+.08;
  beam.add(core,halo,ring,tick);beam.userData={core,halo,ring,tick};core.renderOrder=halo.renderOrder=3}

/* =====================================================================================================================
   init / registry
   ===================================================================================================================== */
const live=[],corpses=[];let FR=null,lastT=0,clock=0,thudA=0,thudT=9,pilot=false,WET=0;
// hit flash envelope from the game's e.flash (.09 s countdown, untouched): peaks at .55 and is gone 70 ms after the hit, see FEMIS
const flashV=e=>e.flash>.02?.55*Math.pow(Math.min(1,(e.flash-.02)/.07),.7):0;
const TG=new V3(),CAM=new V3();
A.init=function(o){ctx=o;scene=o.scene;T=WB.T;PAL=WB.PAL;const t0=performance.now();
  EPAL={arm:0x5a5666,arm2:0x4a4756,acc:PAL.enemyAccent,drk:0x2b2832,drk2:0x37343f,eye:PAL.enemyEye};
  const s=genSurface(512);TX.nrm=s.nrm;TX.orm=s.orm;TX.dec=genDecals();TX.blur=genBlur();const t1=performance.now();
  initFx();initGlow();initArcs();
  // enemy type builders are swappable: a later script may set WB.actors.typeBuilders={runner(kit),drone(kit),mech(kit,pal)} returning a TYPES entry
  A.kit={Kit,cbox,cyl,sph,tube,lathe,mats,mkMat,rigDef,EPAL,TX,DC,RUN_DEFS,DRN_DEFS,DRN_DUCT,MECH_DEFS,ML,MPIST,HITMAT,buildRunner,buildDrone,buildMech,T,PAL};
  const TB=A.typeBuilders||{};
  const rn=(TB.runner||buildRunner)(A.kit);rn.idx=rn.idx;TYPES.runner=rn;TYPES.drone=(TB.drone||buildDrone)(A.kit);
  TYPES.mech=(TB.mech||buildMech)({arm:0x5a5666,arm2:0x484554,acc:PAL.enemyAccent,drk:0x2b2832,drk2:0x37343f,eye:PAL.enemyEye},false);
  TYPES.frame=buildMech({arm:PAL.frameBody,arm2:0xcfc6b8,acc:PAL.frameAccent,drk:0x34313c,drk2:0x45424e,eye:PAL.frameEye,hot:0xff7a2e},true);
  TYPES.pilot=buildPilot(PILOT_PAL.ffa);TYPES.pilot_c=buildPilot(PILOT_PAL.cyan);TYPES.pilot_a=buildPilot(PILOT_PAL.amber);   // mp remote pilots
  for(const k in TYPES)if(TYPES[k].geoR===undefined)TYPES[k].geoR=rigidGeo(TYPES[k].geo);   // single-bone copy for deaths (null if nothing is blended)
  A.stats={texMs:+(t1-t0).toFixed(1),buildMs:+(performance.now()-t1).toFixed(1),tris:Object.fromEntries(Object.keys(TYPES).map(k=>[k,TYPES[k].geo.attributes.position.count/3]))};
  return A};
A.make=function(type){return make(type).g};

/* =====================================================================================================================
   RUNNER animation: layered procedural poses (idle / run / air / wind-up / slash / stagger) + additive lean, bank,
   landing compression, hit flinch, head look
   ===================================================================================================================== */
const RUN_B=['pelvis','spine','chest','neck','head','clav_l','uarm_l','farm_l','hand_l','clav_r','uarm_r','farm_r','hand_r','blade','thigh_l','shin_l','foot_l','thigh_r','shin_r','foot_r'];
const PE=0,SP=1,CH=2,NE=3,HE=4,CLL=5,UL=6,FL=7,HL=8,CLR=9,UR=10,FR_=11,HR=12,BL=13,TL=14,SL=15,FTL=16,TR=17,SR=18,FTR=19,OF=60,PSZ=63;
const LEGS3=[[TL,SL,FTL],[TR,SR,FTR]];
const PA=new Float32Array(PSZ),PB=new Float32Array(PSZ),PC=new Float32Array(PSZ),PD=new Float32Array(PSZ),PO=new Float32Array(PSZ);
const ps=(o,i,x,y,z)=>{o[i*3]=x;o[i*3+1]=y;o[i*3+2]=z},pmix=(o,a,b,t)=>{for(let i=0;i<PSZ;i++)o[i]=a[i]+(b[i]-a[i])*t};
function rIdle(o,t){o.fill(0);const br=Math.sin(t*1.9),sw=Math.sin(t*.7);
  ps(o,PE,0,0,sw*.025);ps(o,SP,-.12+br*.012,0,0);ps(o,CH,-.04+br*.022,0,0);ps(o,NE,.08,0,0);ps(o,HE,.1,0,0);
  ps(o,CLL,0,0,-br*.03);ps(o,UL,.22+br*.02,0,-.16);ps(o,FL,.8,0,0);ps(o,HL,.15,0,0);
  ps(o,CLR,0,0,br*.03);ps(o,UR,.22,-.12,.2);ps(o,FR_,.62,0,0);ps(o,HR,.2,0,0);ps(o,BL,.35,0,0);
  ps(o,TL,.36,0,-.07);ps(o,SL,-.56,0,0);ps(o,FTL,.2,0,.05);ps(o,TR,.0,0,.09);ps(o,SR,-.38,0,0);ps(o,FTR,.38,0,-.05)}
function rLeg(o,T,S,F,p){const c=Math.cos(p),s=Math.sin(p),swg=Math.max(0,-Math.sin(p-.35)),th=.22+.74*c,kn=-(.2+.22*Math.max(0,s)+1.6*Math.pow(swg,1.25));
  const toe=-.75*Math.pow(Math.max(0,Math.sin(p-1.85)),2);ps(o,T,th,0,0);ps(o,S,kn,0,0);ps(o,F,-(th+kn)*.85+toe+.15*Math.max(0,c),0,0)}
function rRun(o,ph){o.fill(0);const c=Math.cos(ph),s=Math.sin(ph);
  rLeg(o,TL,SL,FTL,ph);rLeg(o,TR,SR,FTR,ph+PI);o[TL*3+2]=-.05;o[TR*3+2]=.05;
  ps(o,PE,0,-.24*c,.05*s);ps(o,SP,-.36,.1*c,0);ps(o,CH,-.1,.3*c,0);ps(o,NE,.2,-.12*c,0);ps(o,HE,.24,-.1*c,0);
  ps(o,UL,-.85*c+.12,0,-.2);ps(o,FL,1.25+.4*Math.max(0,-c),0,0);ps(o,HL,.2,0,0);
  ps(o,UR,.32*c+.38,0,.3);ps(o,FR_,.95+.2*Math.max(0,c),0,0);ps(o,HR,.2,0,0);ps(o,BL,.35,0,0)}
function rAir(o,vy){const up=sm(-6,4,vy);o.fill(0);
  ps(o,SP,-.18*up-.05,0,0);ps(o,CH,-.05,0,0);ps(o,NE,.1,0,0);ps(o,HE,.15,0,0);
  ps(o,TL,lerp(.6,1.15,up),0,-.08);ps(o,SL,lerp(-.55,-1.7,up),0,0);ps(o,FTL,lerp(.25,.45,up),0,0);
  ps(o,TR,lerp(.15,.3,up),0,.08);ps(o,SR,lerp(-.35,-1.15,up),0,0);ps(o,FTR,lerp(.25,.5,up),0,0);
  ps(o,UL,lerp(-.2,.55,up),0,lerp(-1.05,-.6,up));ps(o,FL,lerp(.6,1.0,up),0,0);ps(o,UR,lerp(-.1,.75,up),0,lerp(.95,.5,up));ps(o,FR_,lerp(.7,1.1,up),0,0);ps(o,BL,.2,0,0)}
function rWind(o,w,t){o.fill(0);const tr=Math.pow(w,5)*Math.sin(t*90)*.03;
  o[OF+2]=.06*w;ps(o,SP,-.14*w,-.25*w,0);ps(o,CH,-.06*w+tr,-.55*w,.1*w);ps(o,NE,.05*w,.28*w,0);ps(o,HE,.08*w,.32*w,0);
  ps(o,CLR,0,0,.28*w);ps(o,UR,-.6*w+.38*(1-w),.3*w,1.5*w+.24*(1-w));ps(o,FR_,1.0+.9*w,0,0);ps(o,HR,-.3*w,0,0);ps(o,BL,.45*w+.25*(1-w),0,0);
  ps(o,CLL,0,0,-.1*w);ps(o,UL,.22+.7*w,0,-.16-.12*w);ps(o,FL,.8+.45*w,0,0);ps(o,HL,.15,0,0);
  ps(o,TL,.36+.32*w,0,-.08);ps(o,SL,-.56-.45*w,0,0);ps(o,FTL,.2+.12*w,0,0);ps(o,TR,-.35*w,0,.1);ps(o,SR,-.38-.25*w,0,0);ps(o,FTR,.38+.2*w,0,0)}
function rSlash(o){o.fill(0);o[OF+2]=-.18;
  ps(o,SP,-.45,.4,0);ps(o,CH,-.12,.62,-.1);ps(o,NE,.12,-.38,0);ps(o,HE,.15,-.42,0);
  ps(o,CLR,0,0,-.15);ps(o,UR,1.15,-.35,-.62);ps(o,FR_,.3,0,0);ps(o,HR,.25,0,0);ps(o,BL,-.1,0,0);
  ps(o,CLL,0,0,.1);ps(o,UL,-.6,0,-.45);ps(o,FL,1.0,0,0);ps(o,HL,.2,0,0);
  ps(o,TL,1.0,0,-.06);ps(o,SL,-1.15,0,0);ps(o,FTL,.2,0,0);ps(o,TR,-.65,0,.08);ps(o,SR,-.35,0,0);ps(o,FTR,.75,0,0)}
function rStun(o,t){o.fill(0);const a=Math.sin(t*5.3),b=Math.sin(t*3.1+1),c=Math.sin(t*7.7);
  o[OF+2]=.1;ps(o,PE,0,.1*b,.14*a);ps(o,SP,.34+.1*c,.15*b,.1*a);ps(o,CH,.2,.2*b,-.15*a);ps(o,NE,.25+.1*a,0,.2*b);ps(o,HE,.22,.15*c,.35*b);
  ps(o,UL,-.4+.3*c,0,-1.15+.25*a);ps(o,FL,.5,0,0);ps(o,UR,-.25+.3*a,.2,1.2+.2*c);ps(o,FR_,.6,0,0);ps(o,BL,.2,0,0);
  ps(o,TL,.5+.25*a,0,-.1);ps(o,SL,-1.0-.2*a,0,0);ps(o,FTL,.45,0,0);ps(o,TR,-.1-.25*a,0,.12);ps(o,SR,-.65+.2*a,0,0);ps(o,FTR,.4,0,0)}
const legV=(a,b,z)=>(.44*Math.cos(a)+.43*Math.cos(a+b))*Math.cos(z);
function animRunner(R,e,dt,t){const a=R.a,g=R.g,vx=e.vel.x,vz=e.vel.z,s=Math.hypot(vx,vz),idt=dt>0?1/dt:0;
  if(a.yaw==null){a.yaw=dv(e.aimYaw,0);a.ph=Math.random()*6;a.s=s;a.af=0;a.as=0;a.lean=0;a.bank=0;a.air=0;a.airT=0;a.vy=0;a.land=0;a.landT=9;a.fx=0;a.fz=0;a.fvx=0;a.fvz=0;a.pf=0;a.atk=0;a.stn=0;a.sp=0;a.wg=true;a.fl=0;a.spk=0}
  const aim=dv(e.aimYaw,a.yaw),chase=e.st==='chase'&&!(e.stun>0);
  let want=aim;if(chase&&s>3.5)want=Math.atan2(-vx,-vz);
  const py=a.yaw;a.yaw+=angD(want,a.yaw)*dmp(chase?11:16,dt);const yr=angD(a.yaw,py)*idt;g.rotation.y=a.yaw;
  // local accel (smoothed) for lean / bank
  const sy=Math.sin(a.yaw),cy=Math.cos(a.yaw),vf=-(vx*sy+vz*cy),vs=vx*cy-vz*sy;
  if(dt>0){a.af+=(((vf-dv(a.pvf,vf))*idt)-a.af)*dmp(6,dt);a.as+=(((vs-dv(a.pvs,vs))*idt)-a.as)*dmp(6,dt)}a.pvf=vf;a.pvs=vs;
  a.lean+=(cl(-a.af*.018,-.3,.25)-a.lean)*dmp(8,dt);a.bank+=(cl(yr*s*.022-a.as*.01,-.4,.4)-a.bank)*dmp(8,dt);
  a.s+=(s-a.s)*dmp(10,dt);a.ph+=2*PI*(1.45+.09*a.s)*sm(.15,2.5,a.s)*dt;const kRun=sm(.6,7,a.s);
  // air / landing
  if(!e.ground){a.airT+=dt;a.vy=e.vel.y}else{if(!a.wg&&a.airT>.12){a.land=cl(-a.vy/16,.25,1);a.landT=0}a.airT=0}a.wg=e.ground;
  a.air+=((a.airT>.1?1:0)-a.air)*dmp(10,dt);a.landT+=dt;const land=a.land*(a.landT<.07?a.landT/.07:Math.exp(-(a.landT-.07)*6));
  // hit flinch: spring kicked away from the shooter
  if(e.flash>a.pf+1e-4){_v.set(e.pos.x-CAM.x,0,e.pos.z-CAM.z).normalize();const lz=-(_v.x*sy+_v.z*cy),lx=_v.x*cy-_v.z*sy;a.fvx+=-lz*7+(Math.random()-.5)*2;a.fvz+=-lx*7+(Math.random()-.5)*2;a.fl=1}
  a.pf=e.flash;spr(a,'fx','fvx',190,15,dt);spr(a,'fz','fvz',190,15,dt);
  R.u.uFlash.value=flashV(e);
  // attack / stun weights
  const stun=e.stun>0;a.stn+=((stun?1:0)-a.stn)*dmp(stun?14:4,dt);
  let atkW=0,mode=0,ws=0,rs=0;
  if(!stun&&e.st==='wind'){ws=cl((.42-e.t)/.42,0,1);atkW=sm(0,.25,ws);mode=1}else if(!stun&&e.st==='rec'){rs=.55-e.t;atkW=1-sm(.2,.55,rs);mode=2}
  a.atk=mode?atkW:Math.max(0,a.atk-dt*4);a.atk*=1-a.stn;
  // compose
  rIdle(PA,t);rRun(PB,a.ph);pmix(PO,PA,PB,kRun);
  if(a.air>.002){rAir(PB,a.vy);pmix(PO,PO,PB,a.air)}
  if(a.atk>.002){if(mode===2||(!mode&&a.lm===2)){rWind(PC,1,t);rSlash(PD);const k=1-Math.pow(1-cl(rs/.075,0,1),4);pmix(PB,PC,PD,mode?k:1)}else rWind(PB,ws*ws*(3-2*ws),t);pmix(PO,PO,PB,a.atk)}
  if(mode===2&&a.lm!==2)slashArc(R);
  if(mode)a.lm=mode;
  if(a.stn>.002){rStun(PC,t);pmix(PO,PO,PC,a.stn)}
  // additive layers
  PO[SP*3]+=a.lean+a.fx*.8;PO[CH*3]+=a.fx*.5;PO[HE*3]+=a.fx*.6;PO[PE*3+2]+=a.bank;PO[CH*3+2]+=a.fz*.7+a.bank*-.4;PO[NE*3+2]+=a.fz*.4;
  const sp=a.sp=Math.min(1,a.sp+dt/.7),crouch=Math.max(land,(1-sm(.15,1,sp))*1.1);
  if(crouch>.001){for(const[T,S,F]of LEGS3){PO[T*3]+=.6*crouch;PO[S*3]-=1.15*crouch;PO[F*3]+=.5*crouch}PO[SP*3]-=.3*crouch;PO[HE*3]+=.2*crouch}
  // head / chest look toward the target
  const look=cl(angD(aim,a.yaw),-1.1,1.1)*(1-a.stn);PO[NE*3+1]+=look*.4;PO[HE*3+1]+=look*.5;PO[CH*3+1]+=look*.15;
  // ground contact: pelvis drops so the lowest foot touches the floor
  const gl=Math.max(legV(PO[TL*3]+PO[PE*3],PO[SL*3],PO[TL*3+2]),legV(PO[TR*3]+PO[PE*3],PO[SR*3],PO[TR*3+2]));const gy=(gl-.87)*(1-a.air);
  const rb=R.rb;for(let i=0;i<20;i++)rb[i].rotation.set(PO[i*3],PO[i*3+1],PO[i*3+2]);
  rb[PE].position.set(PO[OF],1+PO[OF+1]+gy,PO[OF+2]);
  // optics: white-hot during the wind-up (as before), flicker on spawn and when staggered
  R.u.uHot.value=mode===1?sm(.1,.9,ws):mode===2?Math.max(0,1-rs*5):0;
  // rain on the heated blade: steam wisps off the forearm blade while it glows
  if(WET>.05&&dt>0&&R.u.uHot.value>.35&&R.b.blade){a.stm=(a.stm||0)-dt;if(a.stm<=0){a.stm=.08+Math.random()*.07;R.b.blade.getWorldPosition(_v);_v.y+=.05;steamPuff(_v,.25+.2*WET)}}
  R.glowK=sp<1?(Math.random()<.5?sp:sp*.3):stun?(Math.random()<.15?.25:1):1;R.u.uGlow.value=.25+.75*R.glowK;
  if(stun&&dt>0){a.spk-=dt;if(a.spk<=0){a.spk=.3+Math.random()*.25;rb[HE].getWorldPosition(_v);ctx.boom(_v,.28,0xffc070)}}}

/* =====================================================================================================================
   PILOT animation (mp remote players). Driven by a state object the mp module owns (R.st, see A.pilotMake):
   {vis, pos (feet, V3), vel (V3), yaw, pitch (look), f (flag bits below), wn (wall normal angle), grap (V3|null), sw (blade swing
   0..1), sd (swing dir -1/0/1, 0 = parry), dead (s since death, <0 alive), flash, ride (frame group|null), rk (0..1)}.
   Layers: idle/run (runner cycle, cadence capped for no-cap speeds) -> air (tuck by vy) -> slide -> slam; upper body: blade
   slash / parry / pistol aim / grapple arm (aimed at the real world point); additive lean, bank, wallrun roll, dash surge;
   body faces the move direction when running forward-ish, otherwise the look yaw; chest/neck/head carry the rest of the look.
   Death: the body crumples backwards around the feet. Nothing here touches gameplay.
   ===================================================================================================================== */
const PF={GROUND:1,SLIDE:2,WALL:4,GRAP:16,SLAM:32,DASH:64,VAULT:128,PARRY:256,GUN:512,RELOAD:1024,LUNGE:2048,JET:4096};
function rSlide(o){o.fill(0);
  ps(o,PE,.3,0,0);ps(o,SP,.12,0,0);ps(o,CH,.1,0,0);ps(o,NE,-.25,0,0);ps(o,HE,-.18,0,0);
  ps(o,TR,1.25,0,.06);ps(o,SR,-.12,0,0);ps(o,FTR,-.25,0,0);ps(o,TL,.25,0,-.12);ps(o,SL,-1.95,0,0);ps(o,FTL,.35,0,0);
  ps(o,CLL,0,0,-.1);ps(o,UL,.55,0,-.95);ps(o,FL,.45,0,0);ps(o,HL,.1,0,0);ps(o,CLR,0,0,.05);ps(o,UR,-.25,0,.55);ps(o,FR_,.9,0,0);ps(o,HR,.2,0,0)}
function rSlam(o){o.fill(0);ps(o,SP,-.35,0,0);ps(o,CH,-.15,0,0);ps(o,NE,.25,0,0);ps(o,HE,.3,0,0);
  ps(o,TL,1.25,0,-.1);ps(o,SL,-1.9,0,0);ps(o,FTL,.5,0,0);ps(o,TR,1.1,0,.1);ps(o,SR,-1.8,0,0);ps(o,FTR,.5,0,0);
  ps(o,UL,2.5,0,-.35);ps(o,FL,.5,0,0);ps(o,UR,2.6,0,.3);ps(o,FR_,.6,0,0);ps(o,HR,-.3,0,0)}
// blade slash: k 0..1 through the swing, d = side (+1 right-to-left, -1 left-to-right); 0 = parry guard
function rBlade(o,k,d){const e=k<.25?k/.25:1,f=k<.25?0:sm(.25,.75,k);
  if(d===0){ps(o,CH,-.05,-.35,0);ps(o,CLR,0,0,.1);ps(o,UR,1.35,-.35,-.25);ps(o,FR_,1.2,0,0);ps(o,HR,0,0,-1.45);return}
  const up=lerp(.4,2.2,e)*(1-f)+lerp(2.2,.25,f)*f;
  ps(o,SP,-.12,d*lerp(-.3,.35,f),0);ps(o,CH,-.06,d*lerp(-.45,.55,f),0);ps(o,CLR,0,0,d>0?.15:-.05);
  ps(o,UR,up,d*lerp(.35,-.6,f),d>0?lerp(.9,-.5,f):lerp(-.2,.95,f));ps(o,FR_,lerp(.9,.25,f),0,0);ps(o,HR,.2,0,d*lerp(.6,-.8,f))}
const _q2=new QT(),_lk=new V3();
// point the left upper arm (bind direction -Y) along world direction d (blend w), forearm straight, wrist level
function armAim(R,d,w){if(w<=.001)return;const cl_=R.b.clav_l,ua=R.b.uarm_l;cl_.getWorldQuaternion(_q2);_lk.copy(d).applyQuaternion(_q2.invert());
  const x=Math.atan2(-_lk.z,-_lk.y),z=Math.asin(cl(_lk.x,-1,1));ua.rotation.x=lerp(ua.rotation.x,x,w);ua.rotation.y=lerp(ua.rotation.y,0,w);ua.rotation.z=lerp(ua.rotation.z,z,w);
  R.b.farm_l.rotation.x=lerp(R.b.farm_l.rotation.x,.08,w);R.b.hand_l.rotation.x=lerp(R.b.hand_l.rotation.x,-.05,w)}
function animPilot(R,s,dt,t){const a=R.a,g=R.g,f=s.f|0,rb=R.rb;
  if(!s.vis){g.visible=false;R.glowK=0;return}g.visible=true;
  if(a.yaw==null||s.snap){s.snap=false;a.yaw=s.yaw;a.ph=0;a.s=0;a.air=0;a.vy=0;a.sl=0;a.slm=0;a.aim=0;a.gr=0;a.bl=0;a.pr=0;a.ds=0;a.wr=0;a.lean=0;a.bank=0;a.pvf=a.pvs=undefined;a.af=a.as=0;a.dd=0;a.land=0;a.landT=9;a.wg=true;a.airT=0}
  const vx=s.vel.x,vz=s.vel.z,sp=Math.hypot(vx,vz),idt=dt>0?1/dt:0,dead=s.dead>=0;
  // riding a frame's back (rodeo): crouched on the socket, follows the torso
  if(s.ride){s.ride.updateMatrixWorld(true);const tb=s.ride.userData.rig&&s.ride.userData.rig.b.torso;if(tb){_v.set(0,1.35,1.25).applyMatrix4(tb.matrixWorld);g.position.copy(_v)}else g.position.copy(s.ride.position)}
  else g.position.copy(s.pos);
  // body yaw: movement direction when running forward-ish, else the look yaw
  let want=s.yaw;const ground=!!(f&PF.GROUND),slide=!!(f&PF.SLIDE),wall=!!(f&PF.WALL);
  if(!dead&&!s.ride&&sp>2.5){const mv=Math.atan2(-vx,-vz);if(Math.abs(angD(mv,s.yaw))<1.25||slide||wall)want=mv}
  if(s.ride)want=s.ride.rotation.y;
  const py=a.yaw;a.yaw+=angD(want,a.yaw)*dmp(dead?2:14,dt);const yr=angD(a.yaw,py)*idt;g.rotation.set(0,a.yaw,0);
  const sy=Math.sin(a.yaw),cy=Math.cos(a.yaw),vf=-(vx*sy+vz*cy),vs=vx*cy-vz*sy;
  if(dt>0&&a.pvf!==undefined){a.af+=(((vf-a.pvf)*idt)-a.af)*dmp(6,dt);a.as+=(((vs-a.pvs)*idt)-a.as)*dmp(6,dt)}a.pvf=vf;a.pvs=vs;
  a.lean+=(cl(-a.af*.012+(sp>14?-.1:0),-.35,.25)-a.lean)*dmp(8,dt);a.bank+=(cl(yr*Math.min(sp,20)*.02-a.as*.008,-.45,.45)-a.bank)*dmp(8,dt);
  // run cycle: cadence follows speed up to ~14 m/s, then the stride lengthens instead; backwards when backpedalling
  const sr=Math.min(sp,14),back=vf<-1&&!slide?-1:1;a.s+=(sr-a.s)*dmp(10,dt);a.ph+=back*2*PI*(1.4+.085*a.s)*sm(.15,2.5,a.s)*dt;
  const kRun=sm(.6,6,a.s)*(slide?0:1);
  // air / landing
  if(!ground&&!wall){a.airT+=dt;a.vy=s.vel.y}else{if(!a.wg&&a.airT>.15){a.land=cl(-a.vy/18,.2,1);a.landT=0}a.airT=0}a.wg=ground||wall;
  a.air+=((a.airT>.08&&!s.ride?1:0)-a.air)*dmp(10,dt);a.landT+=dt;const land=a.land*(a.landT<.06?a.landT/.06:Math.exp(-(a.landT-.06)*7));
  a.sl+=((slide&&!dead?1:0)-a.sl)*dmp(slide?16:8,dt);a.slm+=((f&PF.SLAM&&!dead?1:0)-a.slm)*dmp(12,dt);
  a.wr+=((wall?(Math.sin(angD(s.wn||0,a.yaw))>0?-1:1):0)-a.wr)*dmp(9,dt);   // wall side relative to the body (+1: wall on the right)
  a.ds=f&PF.DASH?1:Math.max(0,a.ds-dt*5);
  R.u.uFlash.value=s.flash>.02?.55*Math.pow(Math.min(1,(s.flash-.02)/.07),.7):0;
  // compose
  rIdle(PA,t);rRun(PB,a.ph);pmix(PO,PA,PB,kRun);
  if(a.air>.002){rAir(PB,a.vy);pmix(PO,PO,PB,a.air*(1-a.sl))}
  if(a.sl>.002){rSlide(PB);pmix(PO,PO,PB,a.sl)}
  if(a.slm>.002){rSlam(PB);pmix(PO,PO,PB,a.slm)}
  if(s.ride){rSlide(PB);PB[TL*3]=1.6;PB[SL*3]=-2.2;PB[TR*3]=1.5;PB[SR*3]=-2.1;PB[SP*3]=-.5;PB[UL*3]=1.2;PB[UR*3]=1.1+.8*(s.rk||0);PB[FR_*3]=1.1-.6*(s.rk||0);pmix(PO,PO,PB,1)}
  // upper body: blade swing / parry guard on the right arm, aim layers on the left
  const parry=!!(f&PF.PARRY)&&!dead,swing=(s.sw<1||parry)&&!dead;a.bl+=((swing?1:0)-a.bl)*dmp(swing?30:9,dt);
  if(a.bl>.002){PC.fill(0);rBlade(PC,parry?0:cl(s.sw,0,1),parry?0:(s.sd|0));for(const i of[SP,CH,CLR,UR,FR_,HR])for(let k=0;k<3;k++)PO[i*3+k]=lerp(PO[i*3+k],PO[i*3+k]*.3+PC[i*3+k],a.bl)}
  // additive: lean / bank / dash surge / landing crouch
  PO[SP*3]+=a.lean-.25*a.ds;PO[CH*3]-=.1*a.ds;PO[PE*3+2]+=a.bank;PO[CH*3+2]-=a.bank*.4;
  if(land>.001){for(const[T,S,F]of LEGS3){PO[T*3]+=.55*land;PO[S*3]-=1.05*land;PO[F*3]+=.45*land}PO[SP*3]-=.25*land}
  // look: chest / neck / head take the yaw difference (+ pitch on the head and chest)
  const look=dead?0:cl(angD(s.yaw,a.yaw),-1.3,1.3),pit=dead?0:cl(s.pitch||0,-1.2,1.2);
  PO[CH*3+1]+=look*.35;PO[NE*3+1]+=look*.3;PO[HE*3+1]+=look*.35;PO[CH*3]-=pit*.25;PO[NE*3]-=pit*.25;PO[HE*3]-=pit*.4;
  // ground contact (none in the air / on a wall)
  const gl=Math.max(legV(PO[TL*3]+PO[PE*3],PO[SL*3],PO[TL*3+2]),legV(PO[TR*3]+PO[PE*3],PO[SR*3],PO[TR*3+2]));const gy=(gl-.87)*(1-a.air)*(s.ride?0:1);
  for(let i=0;i<20;i++)rb[i].rotation.set(PO[i*3],PO[i*3+1],PO[i*3+2]);
  rb[PE].position.set(PO[OF],1+PO[OF+1]+gy,PO[OF+2]);
  // root: wallrun roll (head away from the wall), death crumple backwards around the feet
  const root=R.b.root;
  if(dead){const k=sm(0,.55,s.dead);a.dd=k;root.rotation.set(1.42*k*k-Math.sin(cl(s.dead-.55,0,1)*9)*.04*Math.exp(-s.dead*3),0,a.wr*.2*k);
    for(const[T,S,F]of LEGS3){rb[T].rotation.x+=.5*k;rb[S].rotation.x-=.9*k}rb[SP].rotation.x+=.3*k;rb[UL].rotation.z-=.6*k;rb[UR].rotation.z+=.6*k}
  else{root.rotation.set(0,0,a.wr*.42);a.dd=0}
  // left arm aim: grapple point, else the sidearm along the look direction while firing / reloading (body space from the real bones)
  const gw=s.grap&&!dead?1:0,aw=(f&(PF.GUN|PF.RELOAD))&&!dead&&!gw?1:0;a.gr+=(gw-a.gr)*dmp(gw?20:8,dt);a.aim+=(aw-a.aim)*dmp(aw?18:6,dt);
  if(a.gr>.002||a.aim>.002){g.updateMatrixWorld(true);
    if(a.gr>.002&&s.grap){R.b.uarm_l.getWorldPosition(_v);_v2.subVectors(s.grap,_v).normalize();armAim(R,_v2,a.gr)}
    if(a.aim>.002){const cp=Math.cos(s.pitch||0);_v2.set(-Math.sin(s.yaw)*cp,Math.sin(s.pitch||0)-(f&PF.RELOAD?.6:0),-Math.cos(s.yaw)*cp).normalize();armAim(R,_v2,a.aim*(1-a.gr))}}
  // lights: visor steady (dims when dead), jump-kit thrusters burn in the air / on a dash
  const jk=dead?0:Math.max(a.ds,(f&PF.JET)?1:a.air*(s.vel.y>2?.9:.35));
  for(const q of R.glow){if(q.tag==='jet')q.k=jk*(.8+.2*Math.sin(t*40+q.o.x*50));else q.k=dead?Math.max(0,1-s.dead*.8):1}
  R.glowK=1;R.u.uGlow.value=dead?Math.max(.15,1-s.dead*.6):1}

/* =====================================================================================================================
   DRONE animation: smooth look at target, quadcopter-style tilt from velocity and acceleration, hover bob, duct vectoring,
   rotor spin, recoil when it fires, wobble on hits
   ===================================================================================================================== */
function animDrone(R,e,dt,t){const a=R.a,g=R.g,b=R.b,idt=dt>0?1/dt:0;
  if(a.yaw==null){a.yaw=0;a.pit=0;a.ax=a.az=a.ay=0;a.rec=0;a.wx=a.wy=a.wz=a.vx=a.vy=a.vz=0;a.pf=0;a.seed=Math.random()*9;a.sp=0;a.rot=[0,0,0,0];g.rotation.order='YXZ';a.first=true}
  const dx=TG.x-g.position.x,dy=TG.y-g.position.y,dz=TG.z-g.position.z,yawT=Math.atan2(-dx,-dz),pitT=cl(Math.atan2(dy,Math.hypot(dx,dz)),-.65,.65);
  if(a.first){a.yaw=yawT;a.pit=pitT;a.first=false}
  const py=a.yaw;a.yaw+=angD(yawT,a.yaw)*dmp(5,dt);a.pit+=(pitT-a.pit)*dmp(4,dt);const yr=angD(a.yaw,py)*idt;
  if(dt>0){a.ax+=(((e.vel.x-dv(a.pvx,e.vel.x))*idt)-a.ax)*dmp(5,dt);a.az+=(((e.vel.z-dv(a.pvz,e.vel.z))*idt)-a.az)*dmp(5,dt);a.ay+=(((e.vel.y-dv(a.pvy,e.vel.y))*idt)-a.ay)*dmp(5,dt)}
  a.pvx=e.vel.x;a.pvz=e.vel.z;a.pvy=e.vel.y;
  const sy=Math.sin(a.yaw),cy=Math.cos(a.yaw),vf=-(e.vel.x*sy+e.vel.z*cy),vs=e.vel.x*cy-e.vel.z*sy,af=-(a.ax*sy+a.az*cy),as=a.ax*cy-a.az*sy;
  if(e.kick){a.rec=1;e.kick=0}a.rec=Math.max(0,a.rec-dt*5);const rec=a.rec*a.rec;
  if(e.flash>a.pf+1e-4){a.vx+=(Math.random()-.5)*9;a.vy+=(Math.random()-.5)*6;a.vz+=(Math.random()-.5)*12}a.pf=e.flash;
  spr(a,'wx','vx',150,9,dt);spr(a,'wy','vy',150,9,dt);spr(a,'wz','vz',150,9,dt);
  R.u.uFlash.value=flashV(e);
  g.rotation.set(a.pit,a.yaw,0);
  const bob=Math.sin(t*2.3+a.seed)*.07+Math.sin(t*3.7+a.seed*2)*.025;
  b.body.position.set(0,bob,rec*.16);
  b.body.rotation.set(cl(-vf*.02-af*.02,-.38,.38)+rec*.28+a.wx+Math.sin(t*1.7+a.seed)*.03,a.wy,cl(-vs*.02-as*.022+yr*.12,-.42,.42)+a.wz+Math.sin(t*1.3+a.seed)*.04);
  b.abd.rotation.set(Math.sin(t*2.1+a.seed)*.07+a.ay*.012-rec*.15,-yr*.1+Math.sin(t*1.4)*.05,0);
  b.gun.position.set(0,0,rec*.07);b.gun.rotation.x=rec*.25;
  a.sp=Math.min(1,a.sp+dt/.8);const spin=(10+50*a.sp)*dt;
  for(let i=0;i<4;i++){const d=R.ducts[i];d.rotation.x=cl(vf*.025,-.35,.35);d.rotation.z=cl(-vs*.02,-.3,.3);R.rots[i].rotation.y+=spin*(i===1||i===2?-1:1)}
  R.u.uHot.value=rec*.8;R.glowK=a.sp<1?(Math.random()<.5?a.sp:.2):1;for(const q of R.glow)if(q.tag==='nav')q.k=(Math.sin(t*6+a.seed)>.6)?1:.08}

/* =====================================================================================================================
   MECH / FRAME animation: event-driven stepping with planted feet, 2-bone IK, pistons, torso twist to the target, recoil
   ===================================================================================================================== */
const PEL_R=new V3(0,3.25,.05);
function mechInitFeet(R){const root=R.root,y=root.rotation.y,cy=Math.cos(y),sy=Math.sin(y);
  R.L.forEach((L,i)=>{const s=i?1:-1,hx=s*1.0,hz=-.1;L.pl.set(root.position.x+hx*cy+hz*sy,0,root.position.z-hx*sy+hz*cy);L.pl.y=ctx.groundAt(L.pl.x,L.pl.z);L.cur.copy(L.pl);L.yaw=y;L.sw=false;L.t=1;L.lift=0;L.pitch=0})}
function footfall(R,L){const d=Math.hypot(L.pl.x-CAM.x,L.pl.z-CAM.z),f=R.type==="frame"?(R.mat.colorWrite?.6:.4):1;R.a.iv+=10;
  // camera thud: enemy mechs only, only on foot, squared falloff (.046 at 12 m, .008 at 25 m); applied as a visual roll (A.update)
  if(R.type==='mech'&&!pilot&&d<34){const k=.11*(1-d/34)*(1-d/34);if(k>thudA*Math.exp(-thudT*7)){thudA=k;thudT=0}}if(d<70&&ctx.sfx)ctx.sfx('plate',.32*(1-d/70)*f,.5);
  if(d<90){_v.set(L.pl.x+Math.sin(L.yaw)*-.4,L.pl.y,L.pl.z+Math.cos(L.yaw)*-.4);dustRing(_v,R.type==='frame'?13:15)}}
function mechStep(R,dt,vx,vz,hy,enabled){const root=R.root,spd=Math.hypot(vx,vz),mv=spd>.4,lead=mv?.34:0,thr=mv?1.35:.32,dur=mv?cl(2.1/spd,.4,.62):.45,cy=Math.cos(hy),sy=Math.sin(hy);
  for(let i=0;i<2;i++){const L=R.L[i],hx=(i?1:-1)*1.0,hz=-.1;L.hx=root.position.x+hx*cy+hz*sy;L.hz=root.position.z-hx*sy+hz*cy}
  if(enabled){let best=-1,be=0;
    for(let i=0;i<2;i++){const L=R.L[i];if(L.sw)continue;const er=Math.hypot(L.pl.x-(L.hx+vx*lead),L.pl.z-(L.hz+vz*lead))+Math.abs(angD(L.yaw,hy))*.9;if(er>thr&&er>be){be=er;best=i}}
    if(best>=0){const o=R.L[1-best];if(!o.sw||o.t>.82){const L=R.L[best];L.sw=true;L.t=0;L.dur=dur;L.fr.copy(L.pl);L.y0=L.yaw;L.hi=mv?.6:.35}}}
  for(let i=0;i<2;i++){const L=R.L[i];
    if(L.sw){const rem=(1-L.t)*L.dur;L.to.set(L.hx+vx*(rem+lead),0,L.hz+vz*(rem+lead));L.to.y=ctx.groundAt(L.to.x,L.to.z);
      L.t=Math.min(1,L.t+dt/L.dur);const k=sm(0,1,L.t);L.cur.lerpVectors(L.fr,L.to,k);L.cur.y+=Math.sin(PI*L.t)*L.hi;
      L.yaw=L.y0+angD(hy,L.y0)*k;L.lift=Math.sin(PI*L.t)*.6;L.pitch=-.38*Math.sin(PI*Math.min(1,L.t*1.5))+.22*sm(.55,.85,L.t)*(1-sm(.9,1,L.t));
      if(L.t>=1){L.sw=false;L.pl.copy(L.to);L.cur.copy(L.pl);L.lift=0;L.pitch=0;footfall(R,L)}}
    else{L.cur.copy(L.pl);L.lift*=Math.max(0,1-dt*10);L.pitch*=Math.max(0,1-dt*10)}}}
// solve both legs + pistons in model space (root bone at identity under R.root)
function mechIK(R){const root=R.root,ry=root.rotation.y,pel=R.b.pelvis;
  for(let i=0;i<2;i++){const L=R.L[i],s=i?1:-1,lb=R.legB[i];
    const H=_v.set(s*ML.H[0],ML.H[1],ML.H[2]).sub(PEL_R).applyQuaternion(pel.quaternion).add(pel.position);
    const F=_v2.copy(L.cur).sub(root.position).applyAxisAngle(UPV,-ry);F.y+=.2;
    const fy=angD(L.yaw,ry),mv=_v3.set(0,.8*Math.cos(L.lift)-.45*Math.sin(L.lift),.8*Math.sin(L.lift)+.45*Math.cos(L.lift)).applyAxisAngle(UPV,fy);
    const Am=_v4.copy(F).add(mv),u=_v5.subVectors(Am,H);let d=u.length();u.divideScalar(d||1);
    const dd=cl(d,.35,L1+L2-.03);if(d>dd){Am.copy(H).addScaledVector(u,dd);F.copy(Am).sub(mv)}d=dd;
    const ca=cl((L1*L1+d*d-L2*L2)/(2*L1*d),-1,1),sa=Math.sqrt(1-ca*ca);
    const pole=_p.set(-Math.sin(fy*.5),0,-Math.cos(fy*.5));const v=pole.addScaledVector(u,-pole.dot(u)).normalize();
    const Kp=_s.copy(H).addScaledVector(u,L1*ca).addScaledVector(v,L1*sa);const side=_v6.crossVectors(u,v).normalize();_v7.copy(side);
    lb.th.position.copy(H);_v6.subVectors(Kp,H).normalize();aimQ(lb.th.quaternion,LEGR.th,_v6,_v7);
    lb.sh.position.copy(Kp);_v6.subVectors(Am,Kp).normalize();aimQ(lb.sh.quaternion,LEGR.sh,_v6,_v7);
    lb.me.position.copy(Am);_v6.subVectors(F,Am).normalize();aimQ(lb.me.quaternion,LEGR.me,_v6,_v7);
    lb.ft.position.copy(F);_e.set(L.pitch,fy,0,'YXZ');lb.ft.quaternion.setFromEuler(_e);lb.side=lb.side||new V3();lb.side.copy(_v7)}
  for(const P of R.pist){const lb=R.legB[P.s<0?0:1],a1=_v.copy(P.oa).applyQuaternion(P.A.quaternion).add(P.A.position),a2=_v2.copy(P.ob).applyQuaternion(P.B.quaternion).add(P.B.position);
    const d=_v3.subVectors(a2,a1).normalize();P.c.position.copy(a1);aimQ(P.c.quaternion,P.R0c,d,lb.side);P.r.position.copy(a2);_v4.copy(d).negate();aimQ(P.r.quaternion,P.R0r,_v4,lb.side)}}
// upper body pose shared by mech and frame; o: {py (pelvis y offset), pp (pelvis pitch), pr (pelvis roll), tw (torso twist), tp (torso pitch), arm (arm pitch), pod, kick, ks}
function mechUpper(R,o,t){const b=R.b,a=R.a;
  b.pelvis.position.set(0,3.25+o.py,.05);b.pelvis.rotation.set(o.pp,0,o.pr);
  b.torso.rotation.set(o.tp+a.fx*.6,o.tw,o.tr+a.fz*.5);
  const k=a.kick||0;for(let i=0;i<2;i++){const s=i?1:-1,kk=(a.ks===s?1:.25)*k,pod=R.pods[i],pr=pod.userData.rest;
    pod.position.set(pr.x,pr.y-o.pod*.15,pr.z+kk*.35);pod.rotation.set(-kk*.25+o.pod*.2,0,s*o.pod*.15);
    R.arms[i].rotation.set(o.arm+Math.sin(t*1.3+s)*.02,0,-s*o.armOut);R.guns[i].rotation.set(o.gun,0,0)}
  // antenna: lagging spring driven by torso motion
  if(a.ant==null)a.ant=a.av=0;spr(a,'ant','av',120,6,o.dt,-cl(o.acc||0,-3,3)*.4);b.ant.rotation.set(a.ant+o.tp*.3,0,a.ant*.5)}
function hitFlinch(R,e,dt,yaw,k){const a=R.a;if(e.flash>a.pf+1e-4){_v.set(e.pos.x-CAM.x,0,e.pos.z-CAM.z).normalize();const sy=Math.sin(yaw),cy=Math.cos(yaw);a.fvx+=(_v.x*sy+_v.z*cy)*k+(Math.random()-.5)*k*.3;a.fvz+=-(_v.x*cy-_v.z*sy)*k}
  a.pf=e.flash;spr(a,'fx','fvx',110,11,dt);spr(a,'fz','fvz',110,11,dt);R.u.uFlash.value=flashV(e)}
const MO={py:0,pp:0,pr:0,tw:0,tp:0,tr:0,arm:0,armOut:0,gun:0,pod:0,acc:0,dt:0};
function animMech(R,e,dt,t){const a=R.a,g=R.g;
  if(a.hy==null){a.hy=dv(e.aimYaw,0);g.rotation.y=a.hy;g.position.copy(e.pos);g.updateMatrixWorld(true);mechInitFeet(R);a.imp=0;a.iv=0;a.fx=a.fz=a.fvx=a.fvz=0;a.pf=0;a.kick=0;a.sp=0;a.ptw=0}
  const aim=dv(e.aimYaw,a.hy),vx=e.vel.x,vz=e.vel.z,spd=Math.hypot(vx,vz);
  let want=a.hy;if(spd>.5){const fwd=-(vx*Math.sin(aim)+vz*Math.cos(aim));want=fwd>0?Math.atan2(-vx,-vz):aim}else if(Math.abs(angD(aim,a.hy))>.5)want=aim;
  a.hy+=cl(angD(want,a.hy),-1.3*dt,1.3*dt);const tw0=angD(aim,a.hy);if(Math.abs(tw0)>1.5)a.hy=aim-Math.sign(tw0)*1.5;g.rotation.y=a.hy;
  mechStep(R,dt,vx,vz,a.hy,true);
  if(e.kick){a.kick=1;a.ks=e.kick>0?1:-1;e.kick=0}a.kick=Math.max(0,a.kick-dt*4.5);
  hitFlinch(R,e,dt,a.hy,1.6);
  spr(a,'imp','iv',140,12,dt);
  let up=0,roll=0;for(let i=0;i<2;i++){const L=R.L[i];if(L.sw){up+=Math.sin(PI*L.t)*.09;roll+=(i?-1:1)*Math.sin(PI*L.t)*.04}}
  a.sp=Math.min(1,a.sp+dt/1.2);const rise=1-sm(0,1,a.sp);
  const walk=sm(.3,3,spd),tw=angD(aim,a.hy),twv=(tw-a.ptw)/(dt||1);a.ptw=tw;
  MO.py=-.12*walk+up-.12*a.imp-rise*1.1+Math.sin(t*1.6)*.015;MO.pp=.06*walk;MO.pr=roll;MO.tw=tw;MO.tp=-.04*walk+a.kick*-.06-rise*.22+Math.sin(t*1.6+.5)*.01;MO.tr=0;
  MO.arm=Math.sin(t*1.1)*.03-rise*.3;MO.armOut=.04;MO.gun=a.kick*-.05;MO.pod=rise*.5;MO.acc=twv;MO.dt=dt;
  mechUpper(R,MO,t);R.b.canopy.rotation.x=0;mechIK(R);
  R.u.uHot.value=a.kick*.5;R.glowK=a.sp<1?(Math.random()<.4?.2:a.sp):1;for(const q of R.glow){if(q.tag==='nav')q.k=(t*1.3%1)<.12?1:.1;if(q.tag==='jet')q.k=0}}

/* FRAME: drop with thrusters -> crouch landing -> stand-up -> idle (hatch opens when the pilot is near); walks if pushed */
function animFrame(R,F,dt,t,inMech,P){const a=R.a,g=R.g,b=R.b;
  if(a.mode==null){a.mode=F.dropping?'drop':'idle';a.hy=F.yaw;a.imp=0;a.iv=0;a.fx=a.fz=a.fvx=a.fvz=0;a.pf=0;a.kick=0;a.lt=9;a.hatch=0;a.cs=0;g.position.copy(F.pos);g.rotation.y=F.yaw;g.updateMatrixWorld(true);mechInitFeet(R)}
  const alt=F.pos.y-F.gy;
  if(F.dropping)a.mode='drop';else if(a.mode==='drop'){a.mode='land';a.lt=0;g.rotation.y=F.yaw;mechInitFeet(R);for(const L of R.L){const s=L===R.L[0]?-1:1;L.pl.x+=Math.cos(F.yaw)*s*.25;L.pl.z-=Math.sin(F.yaw)*s*.25;L.cur.copy(L.pl)}}
  a.lt+=dt;g.rotation.y=F.yaw;
  const near=!inMech&&!F.dropping&&P.pos.distanceTo(F.pos)<9;a.hatch+=((near&&a.mode==='idle'?1:0)-a.hatch)*dmp(near?3:5,dt);
  MO.dt=dt;MO.acc=0;MO.tr=0;MO.gun=0;MO.tw=0;R.flame.visible=false;let jet=0;
  if(a.mode==='drop'){const retro=1-sm(6,45,alt);jet=.55+retro*.8;
    for(let i=0;i<2;i++){const L=R.L[i],s=i?1:-1;L.cur.set(F.pos.x+Math.cos(F.yaw)*s*.95,F.pos.y+.55-retro*.3+Math.sin(t*9+i)*.04,F.pos.z-Math.sin(F.yaw)*s*.95);L.yaw=F.yaw;L.lift=.25;L.pitch=.35}
    MO.py=.25-retro*.2;MO.pp=-.08;MO.pr=Math.sin(t*3.1)*.03;MO.tp=-.12+Math.sin(t*2.3)*.03;MO.arm=-.35-retro*.3;MO.armOut=.35;MO.pod=0;
    R.flame.visible=true;const fl=1+Math.sin(t*61)*.12+Math.sin(t*37)*.08;R.flame.scale.set(1,(.8+retro*.9)*fl,1)}
  else if(a.mode==='land'){const lt=a.lt,dn=sm(0,.1,lt),upk=sm(.55,1.75,lt),k=dn*(1-upk),settle=Math.sin(Math.min(lt,1)*14)*Math.exp(-lt*5)*.08;
    MO.py=-1.45*k+settle;MO.pp=.04*k;MO.pr=.05*k;MO.tp=-.26*k+upk*(1-upk)*.1;MO.arm=-.3*k;MO.armOut=.2*k;MO.pod=.25*k;
    if(lt>.6&&!a.st1){a.st1=1;steam(R,1)}if(lt>.95&&!a.st2){a.st2=1;steam(R,-1)}
    if(lt>=1.85){a.mode='idle';a.st1=a.st2=0}}
  else{const vx=F.vel.x,vz=F.vel.z;mechStep(R,dt,vx,vz,F.yaw,!F.dropping);let up=0;for(const L of R.L)if(L.sw)up+=Math.sin(PI*L.t)*.09;
    spr(a,'imp','iv',140,12,dt);
    const br=Math.sin(t*1.5);MO.py=-.04+br*.02+up-.1*a.imp-.25*a.hatch;MO.pp=0;MO.pr=Math.sin(t*.6)*.012;MO.tp=br*.012+.12*a.hatch;MO.arm=.05+br*.02;MO.armOut=.05;MO.pod=0}
  a.fx*=.9;a.fz*=.9;mechUpper(R,MO,t);b.canopy.rotation.x=a.hatch*1.05;mechIK(R);
  for(const q of R.glow){if(q.tag==='jet')q.k=jet;if(q.tag==='nav')q.k=(t*1.3%1)<.12?1:.1}
  R.u.uHot.value=0;R.glowK=1}
function steam(R,s){R.b.torso.updateMatrixWorld(true);_v.set(s*.6,4.9-3.75,1.0-.05).applyMatrix4(R.b.torso.matrixWorld);steamPuff(_v,1.1);if(ctx.sfx)ctx.sfx('field',.25,.5)}

/* =====================================================================================================================
   deaths: rigs break into rigid pieces
   ===================================================================================================================== */
const RUN_PIECES=[[['head','neck'],.12],[['chest','spine','clav_l','clav_r'],.2,1],[['uarm_l','farm_l','hand_l'],.09],[['uarm_r','farm_r','hand_r','blade'],.1],[['pelvis'],.15],[['thigh_l','shin_l','foot_l'],.1],[['thigh_r','shin_r','foot_r'],.1]];
const DRN_PIECES=[[['body','gun','abd'],.3],[['duct0','rot0'],.12,1],[['duct1','rot1'],.12],[['duct2','rot2'],.12],[['duct3','rot3'],.12]];
const MECH_PIECES=[[['torso','canopy','ant'],.9,1],[['pod_l'],.45,1],[['pod_r'],.45],[['arm_l','gun_l'],.4],[['arm_r','gun_r'],.4,1],[['pelvis'],.5],
  [['thigh_l','shin_l','meta_l','foot_l','pa1_l','pa2_l','pb1_l','pb2_l'],.4],[['thigh_r','shin_r','meta_r','foot_r','pa1_r','pa2_r','pb1_r','pb2_r'],.4]];
function detach(R){if(R.root!==R.g)return;const C=new THREE.Group();C.position.copy(R.g.position);C.rotation.copy(R.g.rotation);C.scale.copy(R.g.scale);scene.add(C);
  for(const c of R.g.children.slice())if(!R.hit.includes(c))C.add(c);scene.remove(R.g);R.root=C;C.updateMatrixWorld(true)}
function shatter(R,list,o){detach(R);R.root.updateMatrixWorld(true);
  const cg=R.cg=new THREE.Group();scene.add(cg);cg.add(R.mesh);R.mesh.frustumCulled=false;for(const x of R.extra)x.visible=false;
  const gr=TYPES[R.type]&&TYPES[R.type].geoR;if(gr)R.mesh.geometry=gr;   // rigid per-triangle binding: pieces separate cleanly
  R.root.getWorldPosition(_v3);_v3.y+=o.cy||0;R.pieces=[];
  for(const[names,rad,smoke]of list){const pc=new THREE.Object3D();R.b[names[0]].getWorldPosition(pc.position);cg.add(pc);pc.updateMatrixWorld();
    for(const n of names)pc.attach(R.b[n]);
    const out=_v.copy(pc.position).sub(_v3);out.y=Math.max(out.y,0);const L=out.length()||1;
    const v=new V3().copy(o.vel||_v2.set(0,0,0)).addScaledVector(out,(o.out||5)/L*(.6+Math.random()*.8)).add(_v4.set((Math.random()-.5)*o.rnd,(o.up||3)*(.6+Math.random()*.8),(Math.random()-.5)*o.rnd));
    if(o.push)v.addScaledVector(o.push,.6+Math.random()*.6);
    const w=new V3((Math.random()-.5),(Math.random()-.5),(Math.random()-.5)).multiplyScalar(o.spin||10);
    R.pieces.push({o:pc,v,w,r:rad,smoke:smoke?(o.smoke||1.4):0,sk:Math.random()*.1,rest:0})}
  R.t=0}
function corpse(R,phase,life){R.phase=phase;R.t=0;R.life=life;corpses.push(R);while(corpses.length>14)finish(corpses[0])}
function finish(R){const i=corpses.indexOf(R);if(i>=0)corpses.splice(i,1);if(R.cg)scene.remove(R.cg);if(R.root)scene.remove(R.root);if(R.g)scene.remove(R.g);R.mat.dispose();R.sk.dispose();R.dead=true}
function awayPush(R,k){R.root.getWorldPosition(_v);return new V3(_v.x-CAM.x,0,_v.z-CAM.z).normalize().multiplyScalar(k)}
/* ---- mp lane: remote pilots + remote frames (WB.actors.pilot*, remoteFrame*, hitProxy). Never used in solo. ---- */
const PIL=[],RFL=[];
// type 'pilot' (free-for-all) / 'pilot_c' (cyan team) / 'pilot_a' (amber team); col = the player's light colour (hex). Returns the rig;
// the caller owns R.st (state, see animPilot) and R.g (add it to the scene). Scaled to the player's 1.8 m capsule.
A.pilotMake=function(type,col){const R=make(TYPES[type]?type:'pilot');R.g.scale.setScalar(.86);
  R.st={vis:false,pos:new V3(),vel:new V3(),yaw:0,pitch:0,f:0,wn:0,grap:null,sw:1,sd:1,dead:-1,flash:0,ride:null,rk:0,snap:true};
  A.pilotColor(R,col);PIL.push(R);return R};
A.pilotColor=function(R,col){const c=new THREE.Color(col).convertSRGBToLinear();R.u.uHotCol.value.copy(c);R.u.uHot.value=1;
  for(const q of R.glow)q.c.copy(c).multiplyScalar(q.tag==='jet'?.9:q.tag==='led'?.8:1.4)};
A.pilotRemove=function(R){const i=PIL.indexOf(R);if(i>=0)PIL.splice(i,1);if(R.g.parent)R.g.parent.remove(R.g);R.mat.dispose();R.sk.dispose()};
// remote frame: same model/rig as the player's frame; F = {pos,vel,yaw,dropping,gy,piloted,flash,own:{pos}} owned by the caller (R.F;
// own.pos = the owner pilot's position: the hatch opens when the owner walks up)
A.remoteFrameMake=function(){const R=make('frame');R.F={pos:new V3(),vel:new V3(),yaw:0,dropping:false,gy:0,piloted:false,flash:0,own:{pos:new V3(0,-999,0)}};RFL.push(R);return R};
A.remoteFrameWreck=function(R){const i=RFL.indexOf(R);if(i>=0)RFL.splice(i,1);if(R.phase)return;R.root.updateMatrixWorld(true);
  shatter(R,MECH_PIECES,{out:3.2,up:5,rnd:2.5,spin:2.2,cy:3,smoke:2.4});corpse(R,'pieces',3.6)};
A.remoteFrameRemove=function(R){const i=RFL.indexOf(R);if(i>=0)RFL.splice(i,1);if(R.phase)return;if(R.g.parent)R.g.parent.remove(R.g);R.mat.dispose();R.sk.dispose()};
// invisible hit proxies of the original game's model of `type` ('runner'|'drone'|'mech'), not in the scene: {hg (root), hit (meshes), ud}
A.hitProxy=function(type){const ud={},hit=hitRig(type,ud);return{hg:ud.hg,hit,ud}};
A.add=function(e){const R=e.g.userData.rig;if(!R)return;R.e=e;live.push(R);
  if(R.type==='mech'){R.g.position.copy(e.pos);R.g.rotation.y=dv(e.aimYaw,0)}};
A.kill=function(e){const R=e.g.userData.rig;if(!R)return;const i=live.indexOf(R);if(i>=0)live.splice(i,1);R.u.uFlash.value=.7;R.u.uHot.value=0;
  if(R.type==='runner'){shatter(R,RUN_PIECES,{vel:_v5.set(e.vel.x*.5,Math.max(0,e.vel.y)*.4,e.vel.z*.5),push:awayPush(R,2.6),out:2,up:2.4,rnd:1.8,spin:8,cy:1.1,smoke:1});corpse(R,'pieces',3.3);
    R.b.neck.getWorldPosition(_v);ctx.boom(_v,.4,0xffb060)}
  else if(R.type==='drone'){detach(R);R.v=new V3(e.vel.x*.7,Math.min(e.vel.y,0)-5,e.vel.z*.7);R.w=new V3((Math.random()-.5)*3,(Math.random()<.5?-1:1)*(8+Math.random()*5),(Math.random()-.5)*4);
    _v.copy(R.root.position);ctx.boom(_v,1.1,0xff7a3a);corpse(R,'fall',2.6)}
  else{detach(R);corpse(R,'buckle',1.15);R.a.kd=0}};
A.wreck=function(F){const R=F.g.userData.rig;if(!R||R.phase)return;if(FR===R)FR=null;R.mat.colorWrite=R.mat.depthWrite=true;R.root.updateMatrixWorld(true);
  shatter(R,MECH_PIECES,{out:3.2,up:5,rnd:2.5,spin:2.2,cy:3,smoke:2.4});corpse(R,'pieces',3.6)};
A.clear=function(){for(const a of ARC)a.m.visible=false;thudA=0;
  // reset() drops the frame mid-call without touching the beacon (base only hides it on touchdown): hide it here
  if(A.beam){A.beam.visible=false;if(warmed===1)A._beamVis=false}while(corpses.length)finish(corpses[0]);for(const R of live){R.mat.dispose();R.sk.dispose()}live.length=0;if(FR){FR.mat.dispose();FR.sk.dispose();FR=null}};
function updCorpse(R,dt,t){R.t+=dt;if(R.phase!=='pieces')R.u.uFlash.value=Math.max(0,R.u.uFlash.value-dt*5);
  if(R.phase==='fall'){const C=R.root;R.v.y-=26*dt;C.position.addScaledVector(R.v,dt);_q.setFromAxisAngle(_v.copy(R.w).normalize(),R.w.length()*dt);C.quaternion.premultiply(_q);
    for(let i=0;i<4;i++)R.rots[i].rotation.y+=dt*(20*(1-R.t/2));R.glowK=Math.random()<.3?.6:.05;
    R.sm=(R.sm||0)-dt;if(R.sm<=0){R.sm=.05;puff(C.position,.85,R.t<.5)}
    if(C.position.y<ctx.groundAt(C.position.x,C.position.z)+.45||ctx.inBox(C.position)||R.t>2.4){ctx.boom(C.position,2.6,0xff7a3a);if(ctx.sfx)ctx.sfx('boomS',.35,1.2);
      const vel=_v5.copy(R.v).multiplyScalar(.25);vel.y=Math.abs(vel.y)*.2;shatter(R,DRN_PIECES,{vel,out:6,up:5,rnd:4,spin:14,smoke:1});R.phase='pieces';R.t=0;R.life=2.4;R.glowK=0}}
  else if(R.phase==='buckle'){const a=R.a,k=sm(0,1,R.t/1.1),jit=Math.sin(t*40)*.02*k;
    const sag=sm(0,.25,R.t)*.35+sm(.3,1.0,R.t)*1.75;MO.py=-sag+jit;MO.pp=.05*k;MO.pr=.16*k;MO.tw=(a.ptw||0)*(1-k);MO.tp=-.4*k;MO.tr=-.2*k;MO.arm=-.3*k;MO.armOut=.15*k;MO.gun=-.15*k;MO.pod=.6*k;MO.acc=0;MO.dt=dt;
    a.fx*=.9;a.fz*=.9;a.kick=0;mechUpper(R,MO,t);mechIK(R);R.glowK=Math.random()<.35?.7:.05;
    a.kd-=dt;if(a.kd<=0){a.kd=.1+Math.random()*.12;const bn=R.B[1+Math.floor(Math.random()*(R.B.length-1))];bn.getWorldPosition(_v);ctx.boom(_v,.45+Math.random()*.4,0xffb060)}
    if(R.t>=1.15){R.root.updateMatrixWorld(true);R.b.torso.getWorldPosition(_v);ctx.boom(_v,6);for(const s of['pod_l','pod_r']){R.b[s].getWorldPosition(_v);ctx.boom(_v,3.2,0xffa040)}
      if(ctx.sfx)ctx.sfx('big',.8,.8);shatter(R,MECH_PIECES,{out:3.2,up:5,rnd:2.5,spin:2.2,cy:2,smoke:2.4});R.phase='pieces';R.t=0;R.life=3.0;R.glowK=0}}
  else{const life=R.life;R.glowK=Math.max(0,(R.glowK||0)-dt*3);R.u.uGlow.value=Math.max(0,1-R.t*1.5);R.u.uFlash.value=Math.max(0,R.u.uFlash.value-dt*6);
    for(const p of R.pieces){const o=p.o;
      if(R.t<life-.9){p.v.y-=22*dt;o.position.addScaledVector(p.v,dt);const wl=p.w.length();if(wl>1e-3){_q.setFromAxisAngle(_v.copy(p.w).divideScalar(wl),wl*dt);o.quaternion.premultiply(_q)}
        const gy=ctx.groundAt(o.position.x,o.position.z);if(o.position.y-p.r<gy){o.position.y=gy+p.r;if(p.v.y<0)p.v.y*=-.3;p.v.x*=.72;p.v.z*=.72;p.w.multiplyScalar(.7);if(Math.abs(p.v.y)<1)p.v.y=0}
        if(p.smoke>0&&R.t<p.smoke){p.sk-=dt;if(p.sk<=0){p.sk=.14+Math.random()*.08;
          if(WET>.05&&Math.random()<.55*WET)steamPuff(o.position,.35+p.r*.8);else puff(o.position,.4+p.r,R.t<.3)}}}   // rain: hot wreckage steams
      else{const k=(R.t-(life-.9))/.9;o.position.y-=dt*(.4+p.r);if(k>.55)o.scale.setScalar(Math.max(.001,1-(k-.55)/.45))}}
    if(R.t>=life)finish(R)}}

/* =====================================================================================================================
   per-frame update (call once per rendered frame with the game's sim clock)
   ===================================================================================================================== */
A.dbgDt=0;A.dbg={get warmed(){return warmed},get live(){return live.length},get corpses(){return corpses.length}};
A.update=function(time,P,inMech,frame,camera,renderer){
  let dt=time-lastT;lastT=time;if(!(dt>0))dt=0;else if(dt>.1)dt=.05;if(A.dbgDt)dt=A.dbgDt;clock+=dt;const t=clock;pilot=!!inMech;
  if(warmed<2)warmUp(camera);updArcs(dt);
  // weather (no hard coupling: absent module = dry). Copied into our own uniforms; sim clock drives the droplets (frozen in pause)
  {const W=WB.weather;WET=W?cl(+W.wet||0,0,1):0;const rain=W?cl(+W.rain||0,0,1):0,lit=W?Math.max(0,+W.lightning||0):0;
    WU.uWet.value=WET;WU.uWetT.value=t%600;WU.uWetL.value=Math.min(1.5,lit)*.6;GL.mat.uniforms.uRainG.value=rain}
  if(inMech&&frame)TG.set(frame.pos.x,frame.pos.y+4,frame.pos.z);else if(P)TG.set(P.pos.x,P.pos.y+1.2,P.pos.z);CAM.copy(camera.position);
  for(const R of live){const e=R.e;if(R.type==='runner')animRunner(R,e,dt,t);else if(R.type==='drone')animDrone(R,e,dt,t);else animMech(R,e,dt,t);
    // warm red fresnel rim that grows with distance (0 at 10 m, +.4 at 40 m): far silhouettes separate from cyan/blue signage
    const rk=sm(10,40,R.g.position.distanceTo(CAM))*.4,r0=R.rim0;R.u.uRim.value.setRGB(r0.r+rk,r0.g+rk*.2,r0.b+rk*.09)}
  for(const R of PIL)animPilot(R,R.st,dt,t);
  for(const R of RFL){if(R.phase)continue;const F=R.F;R.g.position.copy(F.pos);animFrame(R,F,dt,t,F.piloted,F.own);R.u.uFlash.value=F.flash>.02?.45:0}
  if(frame&&frame.g.userData.rig){const R=frame.g.userData.rig;if(FR!==R){FR=R}if(!R.phase){animFrame(R,frame,dt,t,inMech,P);
    // piloted: still drawn into the shadow map (the pilot sees the frame's shadow walk) but writes nothing in the main pass
    if(R.mat.colorWrite===!!inMech){R.mat.colorWrite=R.mat.depthWrite=!inMech}}}
  for(let i=corpses.length-1;i>=0;i--)updCorpse(corpses[i],dt,t);
  // beacon
  const bm=A.beam;if(bm&&bm.visible){const u=bm.userData,pulse=.75+.25*Math.sin(t*12);u.ring.rotation.z+=dt*.8;u.tick.rotation.z-=dt*1.6;
    const k=frame&&frame.dropping?cl((frame.pos.y-frame.gy)/150,0,1):0;u.ring.scale.setScalar(.6+k*.9);u.tick.scale.setScalar(.5+k*1.1);u.core.scale.set(pulse,1,pulse);u.halo.scale.set(.8+.2*pulse,1,.8+.2*pulse)}
  // glow sprites
  GL.n=0;for(const R of live){R.root.updateMatrixWorld(true);glowPush(R,R.glowK)}
  if(FR&&!FR.phase&&FR.g.visible&&!inMech){FR.root.updateMatrixWorld(true);glowPush(FR,FR.glowK)}
  for(const R of PIL)if(R.g.visible&&R.g.parent){R.root.updateMatrixWorld(true);glowPush(R,R.glowK)}
  for(const R of RFL)if(!R.phase&&R.g.parent){R.root.updateMatrixWorld(true);glowPush(R,R.glowK)}
  for(const R of corpses)if(R.glowK>.01){if(R.cg)R.cg.updateMatrixWorld(true);R.root.updateMatrixWorld(true);glowPush(R,R.glowK)}
  GL.pts.geometry.setDrawRange(0,GL.n);if(GL.n){GL.ap.needsUpdate=GL.ac.needsUpdate=GL.as.needsUpdate=GL.am.needsUpdate=true}
  // footfall thud: a short decaying camera roll (radians, x the Screen shake setting in the hook). Roll never moves the aim
  // point or the hitscan origin; the original game has no footfall shake, so this stays small
  thudT+=dt;if(thudT>1.2)thudA=0;return thudA?thudA*.055*Math.sin(thudT*38)*Math.exp(-thudT*7):0};
})();
