/* Wireburn arsenal viewmodels (ARSENAL lane, dev/DESIGN-arsenal.md 5.4 + 9): 30 procedural first-person guns + 22 attachments,
   built with the Ember-12's hard-surface pipeline (js/vmguns.js vm.gk: swept sections with filleted corners, bevelled ends,
   weighted crease normals, per-vertex roughness / metalness / edge wear / stipple / AO / emission, decal atlas) and its shader
   program: one sibling material with the arsenal marking atlas, so zero new programs. Two shared basic materials reuse existing
   programs: 'ars-glow' (vertex colours x an animated intensity: coils, cells, heat) and 'ars-reticle' (optic reticles, laser beam).
   Gun space = the Ember-12's: origin at the top-back of the pistol grip (web of the trigger hand), +Y up, muzzle toward -Z,
   +X = the gun's right side. All designs are original.
   Model record (WB.arsenal.model(stats)): root group with body (static parts + attachments merged), mag, act, aux (moving groups),
   glow, ret meshes; sockets (muzzle, port, rack, magGrab), sight point, support-hand point; pose(o) drives the moving parts.
   Builds are generators, time-sliced by prebuild (<= ~6 ms per frame), cached by id + attachment code. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};const vm=WB.vm;if(!vm||!window.THREE)return;
const V3=THREE.Vector3,M4=THREE.Matrix4,PI=Math.PI,TAU=PI*2;
let K=null;   // vm.gk (js/vmguns.js), resolved on first build

/* ---------------------------------------------------------------- surfaces (sRGB colour, rough, metal, wear, stipple, normal strength) */
const SF={
  nit:{c:0x45464e,R:.34,M:.72,W:1,N:.22,d:22},  gun:{c:0x34333a,R:.44,M:.55,W:.9,N:.25,d:22},
  poly:{c:0x29282c,R:.7,M:0,W:.2,S:.12,N:.6,d:30},  stip:{c:0x27262c,R:.8,M:0,W:0,S:1,N:1,d:30},
  tan:{c:0x8c7b5e,R:.6,M:0,W:.5,N:.45,d:28},   olive:{c:0x4c5240,R:.58,M:0,W:.5,N:.45,d:28},
  slate:{c:0x40495a,R:.46,M:.35,W:.9,N:.3,d:24},white:{c:0xd9d6ce,R:.45,M:.05,W:.6,N:.35,d:26},
  steel:{c:0xb4b1ad,R:.28,M:1,W:0,N:.06,d:14},  dkst:{c:0x46454c,R:.38,M:.88,W:.8,N:.25,d:22},
  org:{c:0xd8532a,R:.35,M:.6,W:.5,N:.3,d:24},   alu:{c:0x313137,R:.42,M:.85,W:.65,N:.4,d:22},
  brass:{c:0xc8963e,R:.28,M:1,W:0,N:.25,d:18},  glass:{c:0x0b0c0f,R:.12,M:0,W:0,N:.05,d:20},
  rub:{c:0x1d1c20,R:.88,M:0,W:0,S:.6,N:.8,d:30},cop:{c:0xb06a3a,R:.34,M:1,W:.2,N:.5,d:40},
  bore:{c:0x09090b,R:.9,M:.2,W:0,N:0,d:20,ao:.2},red:{c:0x9c2f27,R:.45,M:.2,W:.5,N:.3,d:24},
  cell:{c:0x24303a,R:.3,M:.6,W:.6,N:.2,d:24}};
const CY=0x7fe6ff,OR=0xff7a2a,WH=0xd8f4ff;

/* ---------------------------------------------------------------- build context */
// LOD = 1 while a third-person world model is built from the same builders: fillets under 1 cm dropped, no end bevels, coarse
// lathes, parts smaller than ~1.2 cm or thinner than 1.5 mm skipped, everything merged into one geometry (glow parts as emission)
let LOD=0;
const F=pts=>{const p=[],r=[];for(const q of pts){p.push([q[0],q[1]]);r.push(LOD?((q[2]||0)>=.01?q[2]:0):(q[2]||0))}return K.fil(p,r)};
const lseg=s=>LOD?Math.max(6,Math.round((s||16)*.4)):s;
const lcyl=(r,l,ch,seg)=>LOD?K.LA([[0,-l/2],[r,-l/2],[r,l/2],[0,l/2]],lseg(seg)):K.CYL(r,l,ch,seg);
function orient(g){const p=g.attributes.position.array;let s=0;   // make a closed mesh face outward (signed volume)
  for(let i=0;i<p.length;i+=9)s+=p[i]*(p[i+4]*p[i+8]-p[i+5]*p[i+7])-p[i+1]*(p[i+3]*p[i+8]-p[i+5]*p[i+6])+p[i+2]*(p[i+3]*p[i+7]-p[i+4]*p[i+6]);
  if(s<0)K.flipW(g);return g}
const liftC=(c,t)=>{c=c===undefined?0x34333a:c;const r=c>>16&255,g=c>>8&255,b=c&255,L=[150,156,168];return(Math.round(r+(L[0]-r)*t)<<16)|(Math.round(g+(L[1]-g)*t)<<8)|Math.round(b+(L[2]-b)*t)};
class Ctx{
  constructor(st){this.st=st;this.id=st.id;this.att=st.att||{};this.G={body:new K.GB()};this.cur=this.G.body;this.cn='body';this.M=null;
    this.sock={};this.piv={};this.ret=[];this.lasers=[];this.tint={};this.extra={};this.glowOn={};this.q=[]}
  flush(){for(const[gb,g,s]of this.q)gb.add(g,s);this.q.length=0;return this}   // queued merges (buildGen runs them time-sliced)
  to(n){this.cn=n;if(LOD){this.cur=this.G.body;return this}if(!this.G[n])this.G[n]=new K.GB();this.cur=this.G[n];return this}
  at(f,y,rx,x){if(f===null||f===undefined){this.M=null;return this}const m=new M4().makeTranslation(x||0,y,-f);if(rx)m.multiply(new M4().makeRotationX(rx));this.M=m;return this}
  add(g,k,o){const s=Object.assign({},SF[k]||SF.gun,(this.tint[k]!==undefined)?{c:this.tint[k]}:null);if(o)for(const q in o)if(o[q]!==undefined)s[q]=o[q];if(this.M)s.m=s.m?s.m.clone().premultiply(this.M):this.M;
    if(this.cn.startsWith('glow')){s.c=s.gc!==undefined?s.gc:CY;s.k=s.gk||1;if(LOD)s.E=1.6}
    if(LOD&&o&&o.lod===0){g.dispose();return this}   // detail the world model never shows
    if(LOD){g.computeBoundingBox();const b=g.boundingBox,dx=b.max.x-b.min.x,dy=b.max.y-b.min.y,dz=b.max.z-b.min.z;
      if(!this.cn.startsWith('glow')&&(Math.max(dx,dy,dz)<.012||Math.min(dx,dy,dz)<.0015)){g.dispose();return this}
      s.dr=0;s.dec=null;if(s.cr===undefined)s.cr=55;   // third person reads at 15-30 m in the night scene: lighter, mostly diffuse (a dark
      // metal only mirrors the dark sky), colour pulled toward a light gunmetal so dark guns separate from the dark pilot torso
      if(!s.E){s.k=(s.k||1)*1.6;s.M=(s.M||0)*.3;s.R=Math.max(s.R===undefined?.5:s.R,.52);s.c=liftC(s.c,.3)}}
    this.q.push([this.cur,g,s]);return this}
  sp(pts,hw,b,k,o,x,xo){return this.add(K.PX(F(pts),hw,LOD?0:b||0,xo||{k:2}),k,Object.assign({p:[x||0,0,0]},o))}               // side profile (f,y[,r]) across x
  sw(sec,f0,f1,k,o,br,bf,xo){return this.add(K.XS(F(sec),-f1,-f0,Object.assign({},xo||{},{b0:LOD?0:bf||0,b1:LOD?0:br||0})),k,o)}  // section (x,y[,r]) along f
  bx(x,y,f,w,h,l,r,b,k,o){return this.add((r||b)&&!LOD?chBox(w,h,l,r,b):K.BX(w,h,l,0,0),k,Object.assign({p:[x,y,-f]},o))}   // chamfered box when r/b > 0 (cheap)
  cz(x,y,f,r,l,k,o,seg){return this.add(lcyl(r,l,Math.min(r*.18,.0009),seg||16),k,Object.assign({p:[x,y,-f],r:[PI/2,0,0]},o))}   // axis along f, centred at f
  cx(x,y,f,r,l,k,o,seg){return this.add(lcyl(r,l,Math.min(r*.22,.0005),seg||8),k,Object.assign({p:[x,y,-f],r:[0,0,PI/2]},o))}   // axis along x
  cy(x,y,f,r,l,k,o,seg){return this.add(lcyl(r,l,Math.min(r*.22,.0006),seg||14),k,Object.assign({p:[x,y,-f]},o))}               // axis along y
  lz(x,y,f0,pts,k,o,seg,dir){return this.add(K.LA(pts,lseg(seg||16),dir),k,Object.assign({p:[x,y,-f0],r:[-PI/2,0,0]},o))}              // lathe [r, d] from f0 forward
  cxl(x,y,f,r,l,k,o,seg){return this.add(K.LA([[0,-l/2],[r,-l/2],[r,l/2],[0,l/2]],lseg(seg||6)),k,Object.assign({p:[x,y,-f],r:[0,0,PI/2]},o))}   // cheap pin / rivet (axis x)
  czl(x,y,f,r,l,k,o,seg){return this.add(K.LA([[0,-l/2],[r,-l/2],[r,l/2],[0,l/2]],lseg(seg||8)),k,Object.assign({p:[x,y,-f],r:[PI/2,0,0]},o))}   // cheap round (axis f)
  raw(g,k,o){return this.add(g,k,o)}
  pv(part,f,y,x,rx){this.piv[part]={p:[x||0,y,f],r:rx?[rx,0,0]:null};return this}
  so(n,f,y,x,part){const o=new THREE.Object3D();o.position.set(x||0,y,-f);o.userData.part=part||null;this.sock[n]=o;return o}
}
// chamfered box: 8-point section (chamfer c ~ r), single-step end bevel b; ~60 triangles (a filleted BX is ~300)
function chBox(w,h,l,r,b){const c=Math.min(r||b||0,w*.3,h*.3),x=w/2,y=h/2;
  return K.XS([[-x+c,-y,1],[x-c,-y,1],[x,-y+c,1],[x,y-c,1],[x-c,y,1],[-x+c,y,1],[-x,y-c,1],[-x,-y+c,1]],-l/2,l/2,{b0:Math.min(b||0,l*.3),b1:Math.min(b||0,l*.3),k:1})}
// side profile with see-through holes (lightening cuts): outer extruded across x with holed caps + inward-facing hole walls
function pxHole(B,prof,holes,hw,b,k,o,x){const hs=holes.map(h=>K.ccw(F(h)));if(LOD)return B.sp(prof,hw,b,k,o,x);
  const g=K.XS(F(prof),-hw,hw,{b0:b,b1:b,k:2,h0:hs,h1:hs});const parts=[g];
  for(const h of hs){const w=K.XS(h,-hw+.0001,hw-.0001,{c0:false,c1:false});K.flipW(w);parts.push(w)}
  const m=THREE.BufferGeometryUtils.mergeBufferGeometries(parts);m.applyMatrix4(K.MPX);for(const q of parts)q.dispose();
  return B.add(m,k,Object.assign({p:[x||0,0,0]},o))}
// sweep a closed section (x, n) along a side-plane path [(f,y)] (curved mags, belts); flat caps
function sweepPath(sec,path){sec=K.ccw(F(sec));const P=[],E=[],n=sec.length,fr=[];
  for(let i=0;i<path.length;i++){const a=path[Math.max(0,i-1)],b=path[Math.min(path.length-1,i+1)];let tf=b[0]-a[0],tu=b[1]-a[1];const l=Math.hypot(tf,tu)||1;fr.push([path[i][0],path[i][1],-tu/l,tf/l,tf/l,tu/l])}
  const pt=(i,k)=>{const r=fr[i],s=sec[k];return[s[0],r[1]+s[1]*r[3],-(r[0]+s[1]*r[2])]};
  // push a triangle facing direction d (gun-space vector), flipping it if needed
  const tri=(A,B,C,d,e)=>{const ux=B[0]-A[0],uy=B[1]-A[1],uz=B[2]-A[2],vx=C[0]-A[0],vy=C[1]-A[1],vz=C[2]-A[2];const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    if(nx*d[0]+ny*d[1]+nz*d[2]<0)P.push(...A,...C,...B);else P.push(...A,...B,...C);E.push(e,e,e)};
  for(let i=0;i<path.length-1;i++){const c0=[0,fr[i][1],-fr[i][0]];for(let k=0;k<n;k++){const j=(k+1)%n,a=pt(i,k),b=pt(i,j),c=pt(i+1,j),d=pt(i+1,k);
    const m=[(a[0]+b[0]+c[0]+d[0])/4-c0[0],(a[1]+b[1]+c[1]+d[1])/4-c0[1],0];const tz=-(fr[i][0]+fr[i+1][0])/2,mz=(a[2]+b[2]+c[2]+d[2])/4;
    const tg=[0,fr[i][5],-fr[i][4]],dt=m[0]*tg[0]+m[1]*tg[1]+(mz-tz)*tg[2];m[0]-=tg[0]*dt;m[1]-=tg[1]*dt;m[2]=(mz-tz)-tg[2]*dt;
    const e=Math.max(sec[k][2]||0,sec[j][2]||0)>.5?1:0;tri(a,b,c,m,e);tri(a,c,d,m,e)}}
  const cap=(i,sg)=>{const ct=sec.map(q=>new THREE.Vector2(q[0],q[1])),f=THREE.ShapeUtils.triangulateShape(ct,[]),d=[0,fr[i][5]*sg,-fr[i][4]*sg];
    for(const t of f)tri(pt(i,t[0]),pt(i,t[1]),pt(i,t[2]),d,1)};
  cap(0,-1);cap(path.length-1,1);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('edg',new THREE.Float32BufferAttribute(E,1));return g}

/* ---------------------------------------------------------------- small details */
const pin=(B,f,y,hw,r)=>B.cxl(0,y,f,r||.002,2*hw+.0012,'steel',{R:.34,ao:.9,lod:0},8);
function plate(B,row,f0,f1,y0,y1,hw,side,k){for(const s of side?[side]:[1,-1]){const x=s*(hw+.0002);
  B.add(K.PX([[f0,y0],[f1,y0],[f1,y1],[f0,y1]],.0002,0),k||'nit',{p:[x,0,0],dr:(X,Y,Z,nx)=>nx*s>.9?row:0,dec:(X,Y,Z,nx)=>nx*s>.9?[s>0?(-Z-f0)/(f1-f0):(f1+Z)/(f1-f0),(Y-y0)/(y1-y0)]:null})}}
const slots=(B,f0,f1,n,y,h,hw,l,k)=>{const p=(f1-f0)/n;for(let i=0;i<n;i++)for(const s of[-1,1])B.bx(s*(hw+.0001),y,f0+(i+.5)*p,.0016,h,l||p*.5,0,0,k||'bore',{ao:.35})};
const ribs=(B,f0,f1,n,y,h,hw,k)=>{const p=(f1-f0)/n;for(let i=0;i<n;i++)for(const s of[-1,1])B.bx(s*(hw+.0005),y,f0+(i+.5)*p,.0012,h,p*.42,0,0,k||'nit',{ao:.9})};
function controls(B,f,y,hw){   // selector lever (both sides), mag release (right), bolt catch paddle (left)
  for(const s of[-1,1]){B.cx(s*(hw+.0008),y,f,.0042,.0016,'dkst',{},8);B.sp([[f-.002,y-.0015],[f+.016,y+.001],[f+.016,y+.0045],[f-.002,y+.0035]],.0007,0,'dkst',{},s*(hw+.0018))}
  B.cx(hw+.0012,y-.012,f+.06,.0035,.003,'org',{},8);B.sp([[f+.035,y-.026],[f+.05,y-.026],[f+.05,y-.014],[f+.035,y-.018]],.0008,0,'dkst',{},-(hw+.0009))}
const qd=(B,f,y,x)=>B.lz(x,y,0,[[.0045,0],[.0062,.0008],[.0062,.0035],[.003,.0035]],'dkst',{r:[0,0,x>0?-PI/2:PI/2],p:[x,y,-f]},14);

/* ---------------------------------------------------------------- common parts */
// pistol grip (the Ember-12's grip geometry so every gun fits the same trigger-hand pose); h height
// st: std (AR: beavertail, flat cap) | hump (LMG / heavy: palm swell, long beavertail, heel hook) | block (machined: straight
// backstrap, square heel, thick base plate) | slim (marksman: thin, upright, flared rest at the bottom) | wood (shotgun: rounded,
// no beavertail, round grip cap) | smooth (energy: one molded shape, no cap, no stipple). The front strap never changes.
const GFRONT=h=>[[.0465,-.0045],[.0445,-.03,.01],[.040,-.05,.02],[.035,-.072,.02],[.031,-h+.022,.012]];
function grip(B,o){o=o||{};const h=o.h||.1,k=o.k||'poly',st=o.st||'std';let gp,hw=.0152,cap=true;
  if(st==='hump'){hw=.0158;cap=false;gp=GFRONT(h).concat([[.028,-h,.004],[-.03,-h,.004],[-.047,-h-.006,.004],[-.052,-h+.008,.006],[-.041,-.072,.016],[-.043,-.05,.016],
    [-.03,-.027,.01],[-.026,-.016,.004],[-.04,-.0085,.003],[-.044,-.004,.002],[-.02,-.004],[.02,-.004]])}
  else if(st==='block'){hw=.0156;gp=GFRONT(h).concat([[.028,-h,.002],[-.037,-h,.002],[-.037,-h+.014,.002],[-.031,-.032,.003],[-.031,-.014,.002],[-.04,-.009,.002],[-.04,-.004],[.02,-.004]])}
  else if(st==='slim'){hw=.0138;cap=false;gp=GFRONT(h).concat([[.028,-h,.003],[.036,-h-.007,.003],[-.031,-h-.007,.004],[-.035,-h+.004,.006],[-.03,-.072,.02],[-.0245,-.046,.02],
    [-.021,-.028,.008],[-.024,-.012,.004],[-.031,-.0072,.002],[-.02,-.004],[.02,-.004]])}
  else if(st==='wood'){cap=false;gp=GFRONT(h).concat([[.028,-h,.008],[-.03,-h-.003,.008],[-.041,-h+.012,.012],[-.035,-.062,.02],[-.027,-.036,.016],[-.022,-.018,.006],[-.016,-.004],[.02,-.004]]);
    B.lz(0,0,0,[[0,0],[.0135,0],[.0145,.002],[.0145,.004],[0,.0045]],'dkst',{r:[-PI/2+.42,0,0],p:[0,-h-.0005,.0035],ao:.8},16)}   // round grip cap
  else if(st==='smooth'){cap=false;gp=GFRONT(h).concat([[.028,-h,.012],[-.034,-h,.014],[-.036,-.07,.02],[-.027,-.042,.018],[-.023,-.02,.01],[-.03,-.006,.006],[-.02,-.004],[.02,-.004]])}
  else gp=GFRONT(h).concat([[.028,-h,.004],[-.034,-h,.004],[-.038,-h+.008,.006],[-.0335,-.073,.02],[-.0275,-.048,.02],[-.0235,-.03,.01],[-.0222,-.019,.006],[-.0248,-.011,.004],[-.03,-.0072,.002],[-.02,-.004],[.02,-.004]]);
  B.sp(gp,hw,.004,k,{ao:(x,y)=>y>-.0095?.7:1},0,{k:2});
  if(st!=='smooth'){const pn=st==='slim'?[[.0385,-.03,.004],[.0345,-.05,.02],[.0292,-.074,.02],[.027,-h+.014,.004],[-.026,-h+.014,.004],[-.026,-.074,.02],[-.021,-.05,.02],[-.018,-.032,.004]]:
      [[.0385,-.028,.004],[.0345,-.05,.02],[.0292,-.074,.02],[.026,-h+.02,.004],[-.031,-h+.02,.004],[-.029,-.074,.02],[-.0228,-.05,.02],[-.019,-.03,.004],[-.0178,-.028,.004]];
    for(const s of[-1,1])B.sp(pn,.0005,0,'stip',{},s*(hw+.0002))}
  else for(const s of[-1,1])B.sp([[.032,-.03,.004],[.03,-.07,.01],[-.026,-.07,.01],[-.021,-.03,.004]],.0004,0,'bore',{ao:.4},s*(hw+.0001));   // one inset seam
  if(st==='block')B.sp([[.032,-h-.0004,.001],[-.04,-h-.0004,.001],[-.04,-h+.008],[.032,-h+.008]],hw+.001,.0008,o.cap||'dkst',{ao:.8});   // thick base plate
  else if(cap)B.sp([[.03,-h-.0004,.002],[-.036,-h-.0004,.002],[-.036,-h+.0045],[.03,-h+.0045]],.0157,.001,o.cap||'dkst',{ao:.8})}
// st: std | square (oversized glove guard) | web (molded: the front fills down from the lower in a slope) | bow (thin round steel bow)
function tguard(B,k,f1,st){k=k||'poly';f1=f1||.1215;const e=f1-.1215;
  if(st==='square')B.sp([[.1185+e,.0005],[.126+e,-.004,.002],[.126+e,-.05,.003],[.12+e,-.054,.003],[.058,-.054,.004],[.046,-.047,.004],[.041,-.03,.002],[.0435,-.02],[.0505,-.031,.002],[.057,-.0435,.002],
    [.1145+e,-.0435,.002],[.1165+e,-.04],[.1165+e,-.007],[.108+e,.0005]],.0068,.0016,k,{ao:.92});
  else if(st==='web')B.sp([[.142+e,.0005],[.142+e,-.009,.004],[.115+e,-.046,.008],[.064,-.046,.008],[.052,-.0405,.006],[.0445,-.0345,.004],[.041,-.028,.002],
    [.0435,-.02],[.05,-.03,.004],[.06,-.0352,.004],[.1015+e,-.0352,.004],[.108+e,-.028,.004],[.108+e,-.007,.002],[.104+e,.0005]],.0064,.0018,k,{ao:.92});
  else if(st==='bow')B.sp([[.112+e,.0005],[.1165+e,-.01,.006],[.112+e,-.036,.012],[.096,-.0465,.01],[.062,-.0455,.01],[.048,-.038,.006],[.042,-.028,.002],[.0445,-.022],
    [.052,-.0335,.006],[.064,-.042,.008],[.094,-.043,.008],[.1085+e,-.0345,.01],[.113+e,-.01,.004],[.109+e,.0005]],.003,.0008,'steel',{R:.32,ao:.92});
  else B.sp([[.1185+e,.0005],[.1215+e,-.005,.002],[.121+e,-.033,.003],[.117+e,-.041,.004],[.109+e,-.044,.003],[.064,-.044,.008],[.052,-.0405,.006],[.0445,-.0345,.004],[.041,-.028,.002],
    [.0435,-.02],[.05,-.03,.004],[.06,-.0352,.004],[.1035+e,-.0352,.002],[.1092+e,-.0322,.002],[.1112+e,-.027,.002],[.1112+e,-.007,.002],[.108+e,.0005]],.0058,.0016,k,{ao:.92});
  if(st==='square'||st==='web')B.sp([[.07,-.0028],[.078,-.0028],[.0768,-.0105,.002],[.0762,-.03,.0015],[.0738,-.0335,.0015],[.0702,-.033,.0015],[.0697,-.011,.002]],.0034,.0007,'org',{ao:(x,y)=>y>-.006?.6:1});else
  B.sp([[.07,-.0028],[.077,-.0028],[.0754,-.0105,.002],[.0742,-.0275,.0015],[.0722,-.0306,.0015],[.069,-.0302,.0015],[.0687,-.011,.002]],.0031,.0007,'org',{ao:(x,y)=>y>-.006?.6:1})}
// top rail: one swept body + raised cross teeth
function rail(B,f0,f1,y,hw,k){hw=hw||.0105;k=k||'alu';
  B.sw([[-hw,y],[hw,y],[hw,y+.0035],[hw+.0013,y+.0046],[hw+.0013,y+.0056],[hw-.0004,y+.0058],[-hw+.0004,y+.0058],[-hw-.0013,y+.0056],[-hw-.0013,y+.0046],[-hw,y+.0035]],f0,f1,k,{},.0006,.0006);
  const n=Math.max(1,Math.round((f1-f0)/.0104)),p=(f1-f0)/n;for(let i=0;i<n;i++)B.bx(0,y+.0064,f0+(i+.5)*p,2*hw+.0026,.0013,p*.56,0,0,k)}
function railS(B,f0,f1,y,x,s){const n=Math.max(1,Math.round((f1-f0)/.0104)),p=(f1-f0)/n;B.bx(x+s*.002,y,(f0+f1)/2,.004,.012,f1-f0,.0006,.0004,'alu');for(let i=0;i<n;i++)B.bx(x+s*.0046,y,f0+(i+.5)*p,.0016,.014,p*.56,0,0,'alu')}
function barrel(B,f0,f1,y,r,o){o=o||{};const k=o.k||'dkst',L=f1-f0,t=o.taper||1;
  B.lz(0,y,f0,[[0,0],[r*.95,0],[r,.0008],[r*t,L-.0008],[r*t*.95,L],[r*.5,L]],k,{},o.seg||18);
  if(o.fins)for(let i=0;i<o.fins;i++){const f=f0+(o.ff||.01)+i*(o.pitch||.012);B.lz(0,y,f,[[r*.98,0],[o.fr||r*1.6,.0012],[o.fr||r*1.6,.0042],[r*.98,.0054]],k,{ao:.85},o.fseg||18)}
  if(o.flutes)for(let i=0;i<o.flutes;i++){const a=i/o.flutes*TAU;B.bx(Math.cos(a)*r*.93,y+Math.sin(a)*r*.93,f0+L*.5,r*.3,r*.3,L*.8,r*.12,0,'bore',{ao:.4,r:[0,0,a]})}}
const bore=(B,f,y,r)=>B.lz(0,y,f-.012,[[r,0],[r*.98,.0005],[r*.98,.012]],'bore',{},14,-1);
// iron sights (rear aperture fr, front post ff, base height y); folded flat when an optic is mounted
// st: ap (aperture + winged post) | tunnel (diopter + hooded front) | notch (leaf blade + ramp blade) | ladder (LMG ladder frame + tall
// winged post) | bar (low block sights, tritium dots) | ghost (thick ghost ring on a fin + round-eared post) | bead (shallow notch + brass
// bead). fb: bottom of a front-sight riser when the front sight sits past the rail (it must stand on the barrel / handguard)
function irons(B,fr,ff,y,fold,st,fb){
  if(fb!==undefined&&fb<y-.001)B.sw([[-.0045,fb-.002],[.0045,fb-.002],[.0045,y+.0005,.001],[-.0045,y+.0005,.001]],ff-.008,ff+.008,'dkst',{},.0015,.0015);
  if(fold){B.bx(0,y+.003,fr,.016,.006,.014,.0015,.0005,'dkst');B.bx(0,y+.003,ff,.012,.006,.016,.0015,.0005,'dkst');return null}
  const dot=(x,yy,f,c)=>B.cz(x,yy,f,.0009,.0006,'steel',{c:c||CY,E:3,k:.4},8);
  if(st==='tunnel'){B.sp([[fr-.01,y],[fr+.008,y],[fr+.004,y+.011,.002],[fr-.008,y+.011,.002]],.0085,.0008,'dkst',{ao:.85});
    B.lz(0,y+.019,fr-.003,[[.0046,0],[.0078,0],[.0078,.006],[.0046,.006],[.0046,0]],'dkst',{},16);for(const s of[-1,1])B.cx(s*.0098,y+.0125,fr,.0042,.004,'dkst',{},12);
    B.sp([[ff-.014,y],[ff+.008,y],[ff+.006,y+.009,.002],[ff-.008,y+.009,.002]],.0065,.0008,'dkst',{ao:.85});
    B.lz(0,y+.019,ff-.009,[[.0092,0],[.011,0],[.011,.017],[.0092,.017],[.0092,0]],'dkst',{},16);B.bx(0,y+.0135,ff,.0022,.011,.003,.0005,0,'dkst');dot(0,y+.0185,ff-.0018);
    return new V3(0,y+.019,-fr)}
  if(st==='notch'){B.bx(0,y+.004,fr+.004,.018,.008,.026,.002,.001,'dkst');B.cx(0,y+.007,fr+.012,.0028,.02,'steel',{},10);
    B.bx(0,y+.014,fr,.02,.01,.0025,.0006,0,'dkst');for(const s of[-1,1]){B.bx(s*.0064,y+.0205,fr,.0072,.003,.0025,.0004,0,'dkst');dot(s*.0048,y+.0175,fr-.0014)}
    B.sp([[ff-.018,y],[ff+.006,y],[ff+.004,y+.008,.002],[ff-.004,y+.008,.002]],.0052,.0008,'dkst',{ao:.85});
    B.sp([[ff-.003,y+.007],[ff+.0025,y+.007],[ff+.001,y+.019,.0004],[ff-.0022,y+.019,.0004]],.0012,.0003,'dkst');dot(0,y+.0175,ff-.0032,OR);return new V3(0,y+.019,-fr)}
  if(st==='ladder'){B.bx(0,y+.003,fr+.004,.022,.006,.03,.0015,.0005,'dkst');B.cx(0,y+.006,fr+.012,.003,.024,'steel',{},10);
    for(const s of[-1,1])B.bx(s*.0085,y+.0185,fr+.002,.0026,.031,.004,.0006,0,'dkst');B.bx(0,y+.0335,fr+.002,.0196,.0026,.004,.0006,0,'dkst');
    B.bx(0,y+.0158,fr+.002,.0145,.0042,.0065,.0008,0,'steel',{R:.35});for(const s of[-1,1])B.bx(s*.0045,y+.0198,fr+.002,.004,.0038,.0045,.0005,0,'dkst');
    B.bx(0,y+.003,ff,.022,.006,.018,.0015,.0005,'dkst');for(const s of[-1,1])B.sp([[ff-.008,y+.005],[ff+.007,y+.005],[ff+.003,y+.027,.0015],[ff-.004,y+.027,.0015]],.0012,.0003,'dkst',{},s*.0085);
    B.bx(0,y+.012,ff,.0026,.014,.004,.0006,0,'dkst');dot(0,y+.0175,ff-.0021,OR);return new V3(0,y+.019,-fr)}
  if(st==='bar'){B.bx(0,y+.0075,fr,.026,.015,.014,.0025,.001,'dkst');for(const s of[-1,1]){B.bx(s*.0094,y+.0195,fr,.0072,.009,.014,.0018,.0006,'dkst');dot(s*.0094,y+.019,fr-.0072)}
    B.sp([[ff-.012,y],[ff+.007,y],[ff+.007,y+.011,.002],[ff-.008,y+.011,.002]],.0062,.0008,'dkst',{ao:.85});B.bx(0,y+.015,ff,.003,.008,.005,.0006,0,'dkst');dot(0,y+.0175,ff-.0026,OR);
    return new V3(0,y+.019,-fr)}
  if(st==='ghost'){B.sp([[fr-.014,y],[fr+.012,y],[fr+.006,y+.012,.003],[fr-.009,y+.012,.003]],.0035,.0008,'dkst',{ao:.85});
    B.lz(0,y+.019,fr-.0025,[[.0072,0],[.0118,0],[.0118,.005],[.0072,.005],[.0072,0]],'dkst',{},18);
    B.bx(0,y+.004,ff,.016,.008,.016,.002,.001,'dkst');for(const s of[-1,1])B.lz(0,0,0,[[0,0],[.0075,0],[.0075,.0022],[0,.0022]],'dkst',{r:[0,0,PI/2],p:[s*.0072,y+.0155,-ff]},14);
    B.bx(0,y+.013,ff,.0028,.012,.004,.0006,0,'dkst');dot(0,y+.0175,ff-.0022,OR);return new V3(0,y+.019,-fr)}
  if(st==='bead'){B.sp([[fr-.014,y],[fr+.014,y],[fr+.009,y+.0165,.003],[fr-.009,y+.0165,.003]],.0075,.001,'dkst',{ao:.85});for(const s of[-1,1])B.bx(s*.0046,y+.018,fr,.0046,.004,.012,.001,0,'dkst');
    B.sp([[ff-.02,y],[ff+.004,y],[ff+.003,y+.012,.002],[ff-.008,y+.012]],.0032,.0006,'dkst');B.lz(0,y+.016,ff-.0032,[[0,0],[.0021,.0008],[.0028,.0032],[.0021,.0056],[0,.0064]],'brass',{R:.25},10);
    return new V3(0,y+.019,-fr)}
  B.sp([[fr-.008,y],[fr+.01,y],[fr+.006,y+.011,.002],[fr-.005,y+.011,.002]],.01,.0008,'dkst',{ao:.85});   // rear: aperture ring on a base
  B.lz(0,y+.019,fr-.0015,[[.0068,0],[.0095,0],[.0095,.003],[.0068,.003],[.0068,0]],'dkst',{},16);
  for(const s of[-1,1])B.bx(s*.0102,y+.0145,fr,.0024,.012,.008,.0006,.0003,'dkst');
  B.sp([[ff-.009,y],[ff+.009,y],[ff+.005,y+.012,.002],[ff-.005,y+.012,.002]],.008,.0008,'dkst',{ao:.85});   // front: post between wings
  for(const s of[-1,1])B.bx(s*.0058,y+.019,ff,.002,.014,.006,.0006,.0003,'dkst');
  B.bx(0,y+.0157,ff,.0024,.0075,.0035,.0006,.0003,'dkst');B.cz(0,y+.019,ff-.0021,.0009,.0006,'steel',{c:CY,E:3,k:.4},8);
  return new V3(0,y+.019,-fr)}
// pistol / revolver sights (notch rear, post front) at height y
function psights(B,fr,ff,y){B.sp([[fr-.006,y],[fr+.006,y],[fr+.005,y+.0065,.001],[fr-.006,y+.0065,.001]],.0065,.0006,'dkst');for(const s of[-1,1])B.cz(s*.0036,y+.0045,fr-.004,.0008,.0012,'steel',{c:CY,E:2.6,k:.4},6);
  B.sp([[ff-.004,y],[ff+.004,y],[ff+.002,y+.0065,.001],[ff-.002,y+.0065,.001]],.0018,.0004,'dkst');B.cz(0,y+.0045,ff-.0023,.0008,.0012,'steel',{c:OR,E:2.6,k:.4},6);return new V3(0,y+.0045,-fr)}
// box magazine in mag space (B.at the well): origin at the top of the well, -Y down, forward +f; curve = forward offset at the bottom
function boxMag(B,o){const len=o.len,w=o.w||.022,d=o.d||.058,cv=o.curve||0,k=o.k||'poly',a=B.att.mag;
  const L=a==='ext'?len*1.38:len,s2=L/len,sec=[[-w/2,-d/2,.002],[w/2,-d/2,.002],[w/2,d/2,.003],[-w/2,d/2,.003]],path=[];
  for(let i=0;i<=8;i++){const t=i/8;path.push([cv*s2*s2*t*t,-L*t+.01])}
  B.raw(sweepPath(sec,path.reverse()),k,{c:o.c,ao:(x,y)=>y>-.004?.6:1});
  const ang=t=>-Math.atan2(2*cv*t*s2*s2,L);
  for(let i=0;i<(o.ribs===undefined?3:o.ribs);i++){const t=.22+i*.22,f=cv*s2*s2*t*t,u=-L*t+.01;B.bx(0,u,f,w+.0014,.0045,d*.86,.0012,.0004,k,{c:o.c,ao:.9,r:[ang(t),0,0]})}
  for(const sx of[-1,1])for(const nn of[-d*.2,d*.2]){const rp=[];for(let i=0;i<=6;i++){const t=.08+i*.14;rp.push([cv*s2*s2*t*t,-L*t+.01])}
    if(!LOD)B.raw(sweepPath([[sx*(w/2-.0006),nn-.0021],[sx*(w/2+.0008),nn-.0016],[sx*(w/2+.0008),nn+.0016],[sx*(w/2-.0006),nn+.0021]],rp.reverse()),k,{c:o.c,ao:.85})}
  const bf=cv*s2*s2,bu=-L+.01,bk=o.bk||k;B.bx(0,bu-.0035,bf,w+.0045,.007,d+.0065,.002,.0009,bk,{c:o.c,W:.12,R:.62,M:0,r:[ang(1),0,0]});
  B.bx(0,bu-.0052,bf+d/2+.0025,w+.0025,.0042,.006,.0014,.0006,bk,{c:o.c,W:.1,R:.62,M:0,r:[ang(1),0,0]});
  if(a==='fast'){B.bx(0,bu-.012,bf,.014,.012,.005,.002,.0008,'org',{r:[ang(1)+.3,0,0]});B.bx(w/2+.003,bu+.02,bf,.004,.03,d*.7,.001,.0005,'rub',{r:[ang(1),0,0]})}
  if(a==='hot')for(const s of[-1,1])B.bx(s*(w/2+.0004),-L*.5,cv*.25,.0012,L*.55,.007,.0005,0,'org',{E:1.6,c:OR,k:.8,r:[ang(.5),0,0]});
  if(o.window)B.bx(-w/2-.0002,-L*.45,cv*.2,.001,L*.5,.006,.0005,0,'glass',{r:[ang(.45),0,0]});
  B.cz(.0035,.008,d*.05,o.rr||.0045,d*.7,'brass',{ao:.8},12);return L}
function drumMagAR(B,o){o=o||{};const r=o.r||.05,w=o.w||.048,y=-.02-r*.75;   // drum for mag-well guns (the 'drum' attachment), in mag space
  B.bx(0,-.016,0,.022,.04,.05,.003,.001,'poly');B.lz(0,0,0,[[0,0],[r*.9,0],[r,.004],[r,w-.004],[r*.9,w],[0,w]],'poly',{r:[0,0,-PI/2],p:[-w/2,y,0]},26);
  B.lz(0,0,0,[[0,0],[.013,0],[.013,.003],[0,.003]],'dkst',{r:[0,0,-PI/2],p:[w/2,y,0]},14);B.bx(0,y-r-.002,0,.01,.006,.02,.002,.001,'dkst')}
// energy cell (lumen, pike, spindle, glint) in mag space: body + glowing window (glow mesh rides on the mag group)
function cellMag(B,o){const len=o.len,w=o.w||.024,d=o.d||.05;const L=B.att.mag==='ext'?len*1.3:len;
  B.sw([[-w/2,-L+.01,.003],[w/2,-L+.01,.003],[w/2,.01,.002],[-w/2,.01,.002]],-d/2,d/2,'cell',{c:o.c},.002,.002);
  B.bx(0,-L+.005,0,w+.004,.008,d+.004,.002,.001,'dkst');for(let i=0;i<3;i++)B.bx(0,-L*.25-i*.012,0,w+.0016,.003,d*.92,.001,0,'alu');
  if(B.att.mag==='fast')B.bx(0,-L-.004,0,.014,.01,.004,.002,.0008,'org');if(B.att.mag==='hot')B.bx(w/2+.0004,-L*.5,0,.0012,L*.6,.006,.0004,0,'org',{E:1.4,c:OR});
  const cn=B.cn;B.to('glow');B.bx(-w/2-.0004,-L*.55,0,.0012,L*.55,d*.4,.0004,0,'glass',{gc:o.gc||CY});B.to(cn);B.glowOn.glow='mag'}

/* ---------------------------------------------------------------- attachments */
// optic on a rail (mount centre f, rail top y). Returns the sight point (gun space) and queues the reticle quad.
function optic(B,type,f,y){const ret=(f0,yc,w,h,cell)=>{B.ret.push({f:f0,y:yc,w,h,cell});return new V3(0,yc,-f0)};
  if(type==='rd1'||type==='x1p'){const s=type==='x1p'?.8:1;
    B.bx(0,y+.004*s,f,.022*s,.008*s,.034*s,.002,.001,'alu');
    B.sp([[f-.017*s,y+.008*s],[f+.015*s,y+.008*s],[f+.013*s,y+.03*s,.004],[f+.002*s,y+.034*s,.004],[f-.015*s,y+.03*s,.003]],.0115*s,.0012,'alu');
    B.bx(0,y+.024*s,f-.003*s,.017*s,.014*s,.003,.002,0,'glass',{ao:.4});B.cx(.0125*s,y+.019*s,f+.004*s,.0035*s,.004,'dkst');
    return ret(f-.0045*s,y+.024*s,.018*s,.015*s,'dot')}
  if(type==='holo'){B.bx(0,y+.005,f,.03,.01,.05,.002,.001,'alu');
    B.bx(0,y+.016,f+.012,.03,.016,.024,.002,.001,'alu');for(const s of[-1,1])B.bx(s*.0152,y+.03,f-.012,.003,.03,.026,.001,.0005,'alu',{ao:.8});
    B.bx(0,y+.044,f-.012,.031,.003,.026,.001,.0005,'alu');B.cx(.018,y+.016,f+.016,.004,.006,'dkst');B.cx(.018,y+.016,f+.004,.004,.006,'dkst');
    B.bx(0,y+.03,f-.024,.027,.026,.002,.001,0,'glass',{ao:.5});return ret(f-.026,y+.03,.026,.024,'ring')}
  if(type==='x2'){B.bx(0,y+.005,f,.024,.01,.03,.002,.001,'alu');B.bx(0,y+.015,f,.012,.014,.022,.002,.001,'alu');
    B.lz(0,y+.028,f-.04,[[.0135,0],[.017,.003],[.017,.014],[.0145,.02],[.0145,.058],[.017,.064],[.017,.078],[.0135,.08]],'alu',{},20);
    B.lz(0,y+.028,f-.039,[[.0128,0],[.0128,.078]],'bore',{},18,-1);B.cy(0,y+.046,f,.0045,.006,'dkst');return ret(f-.037,y+.028,.024,.024,'chev')}
  if(type==='x3'){B.bx(0,y+.006,f,.028,.012,.05,.002,.001,'alu');
    B.sp([[f-.035,y+.01],[f+.03,y+.01],[f+.034,y+.024,.003],[f+.03,y+.05,.004],[f-.005,y+.053,.004],[f-.035,y+.047,.004]],.018,.0016,'alu');
    B.lz(0,y+.034,f-.05,[[.0125,0],[.0145,.004],[.0145,.017]],'alu',{},18);B.lz(0,y+.034,f+.032,[[.012,0],[.0135,.004],[.0135,.012]],'alu',{},18);
    B.cx(.02,y+.038,f+.005,.006,.006,'dkst');B.cy(0,y+.056,f+.008,.005,.005,'dkst');plate(B,31,f-.03,f+.025,y+.02,y+.03,.018,-1,'alu');return ret(f-.048,y+.034,.022,.022,'post')}
  if(type==='x6'){const yc=y+.036;
    B.lz(0,yc,f-.11,[[.016,0],[.02,.006],[.02,.04],[.0135,.07],[.0135,.165],[.017,.18],[.018,.22],[.016,.226]],'nit',{},22);
    for(const ff of[f-.03,f+.05]){B.bx(0,y+.008,ff,.026,.016,.022,.002,.001,'alu');B.lz(0,yc,ff-.009,[[.0148,0],[.0168,.002],[.0168,.016],[.0148,.018]],'alu',{},20)}
    B.cy(0,yc+.02,f+.01,.007,.008,'dkst',{},14);B.cx(.022,yc,f+.01,.007,.008,'dkst',{},14);B.lz(0,yc,f+.115,[[.0155,0],[.0155,.004]],'bore',{},16,-1);
    return ret(f+.1,yc,.026,.026,'cross')}
  return null}
function muzzleDev(B,type,f,y,r){
  if(type==='comp'){const L=.044;B.lz(0,y,f,[[r*.9,0],[r*1.5,.002],[r*1.5,L-.002],[r*1.35,L]],'dkst',{},16);
    for(let i=0;i<3;i++){B.bx(0,y+r*1.45,f+.01+i*.011,r*1.4,.003,.005,.001,0,'bore');for(const s of[-1,1])B.bx(s*r*1.45,y,f+.01+i*.011,.003,r*1.4,.005,.001,0,'bore')}
    bore(B,f+L,y,r*.7);return f+L}
  if(type==='supp'){const L=.15;B.lz(0,y,f,[[r*.9,0],[r*2.05,.008],[r*2.15,.012],[r*2.15,L-.01],[r*1.9,L-.002],[r*1.2,L]],'gun',{R:.62},22);
    for(let i=0;i<3;i++)B.lz(0,y,f+.03+i*.04,[[r*2.16,0],[r*2.2,.002],[r*2.2,.006],[r*2.16,.008]],'dkst',{},22);bore(B,f+L,y,r*.75);return f+L}
  if(type==='flash'){const L=.05;B.lz(0,y,f,[[r*.9,0],[r*1.35,.003],[r*1.35,.012]],'dkst',{},14);
    for(let i=0;i<4;i++){const a=i/4*TAU+PI/4;B.bx(Math.cos(a)*r*1.1,y+Math.sin(a)*r*1.1,f+.03,r*.5,r*.5,.038,r*.12,0,'dkst',{r:[0,0,a]})}return f+L}
  if(type==='choke'){const L=.04;B.lz(0,y,f,[[r*.98,0],[r*1.16,.002],[r*1.16,L-.002],[r*1.08,L]],'steel',{R:.35},18);for(let i=0;i<3;i++)B.lz(0,y,f+.008+i*.01,[[r*1.16,0],[r*1.22,.002],[r*1.22,.004],[r*1.16,.006]],'steel',{},18);bore(B,f+L,y,r*.85);return f+L}
  if(type==='long'){const L=.09;B.lz(0,y,f,[[r*.9,0],[r*1.2,.002],[r*1.2,.014],[r,.018],[r,L-.012],[r*1.25,L-.01],[r*1.25,L-.002],[r*1.1,L]],'dkst',{},18);bore(B,f+L,y,r*.7);return f+L}
  return f}
function underAtt(B,type,f,y){
  if(type==='vgrip'){B.bx(0,y-.004,f,.02,.008,.04,.002,.001,'poly');B.lz(0,0,0,[[.0125,0],[.0135,.008],[.0128,.07],[.016,.074],[.016,.082],[0,.084]],'poly',{r:[PI,0,0],p:[0,y-.006,-f],S:.8,R:.75},14);return'vgrip'}
  if(type==='agrip'){B.sp([[f-.03,y],[f+.022,y],[f+.034,y-.032,.006],[f+.026,y-.036,.004],[f-.018,y-.01,.01]],.011,.002,'poly',{S:.5});return'agrip'}
  if(type==='stub'){B.bx(0,y-.004,f,.018,.008,.03,.002,.001,'poly');B.lz(0,0,0,[[.012,0],[.012,.03],[.014,.034],[0,.036]],'poly',{r:[PI,0,0],p:[0,y-.006,-f],S:.8},12);return'stub'}
  return null}
function laserAtt(B,f,y,x){const s=x<0?-1:1;B.bx(x+s*.011,y,f,.016,.018,.05,.003,.0012,'alu');B.cz(x+s*.011,y+.003,f+.026,.0035,.004,'glass',{c:0xff3020,E:2.5,k:.6},12);
  B.cz(x+s*.011,y-.005,f+.026,.0028,.003,'glass',{},10);B.bx(x+s*.02,y,f-.01,.002,.006,.01,.001,0,'org');B.lasers.push(new V3(x+s*.011,y+.003,-(f+.028)))}
// stock attachments at the receiver rear (f0 rear face, y tube height). Returns true when it replaced the default stock.
function stockAtt(B,f0,y){const t=B.att.stock;if(!t)return false;
  if(t==='nostock'){B.bx(0,y,f0-.006,.024,.03,.012,.004,.0015,'poly');B.cz(0,y,f0-.014,.006,.006,'dkst');qd(B,f0-.01,y-.012,.013);return true}
  B.cz(0,y,f0-.11,.0125,.22,'alu',{},16);for(let i=0;i<5;i++)B.bx(0,y-.0125,f0-.05-i*.03,.006,.003,.008,0,0,'bore');
  if(t==='light'){pxHole(B,[[f0-.05,y+.016],[f0-.05,y-.014],[f0-.2,y-.08,.004],[f0-.24,y-.086,.004],[f0-.246,y+.024,.004],[f0-.23,y+.03,.006],[f0-.08,y+.024,.006]],[[[f0-.085,y+.006,.004],[f0-.19,y-.05,.008],[f0-.215,y+.015,.006]]],.006,.0012,'poly');
    B.sp([[f0-.238,y-.09],[f0-.256,y-.09],[f0-.256,y+.032,.003],[f0-.238,y+.032]],.014,.0012,'rub');return true}
  B.bx(0,y-.002,f0-.05,.03,.04,.024,.004,.0015,'poly');B.bx(0,y-.026,f0-.064,.009,.006,.04,.002,.001,'dkst');   // collar + lock lever
  pxHole(B,[[f0-.1,y+.018],[f0-.1,y-.022,.006],[f0-.27,y-.1,.008],[f0-.29,y-.1,.004],[f0-.29,y+.02,.004],[f0-.23,y+.024,.008]],[[[f0-.14,y-.016,.006],[f0-.25,y-.07,.008],[f0-.262,y-.004,.006]]],.017,.0025,'poly');
  for(const ff of[f0-.16,f0-.245])B.cy(0,y+.032,ff,.003,.022,'steel',{R:.3},10);
  B.sp([[f0-.14,y+.041],[f0-.275,y+.043],[f0-.275,y+.056,.006],[f0-.15,y+.054,.008]],.0125,.002,'rub');   // cheek riser on posts
  B.sp([[f0-.29,y-.106],[f0-.316,y-.106],[f0-.316,y+.026,.004],[f0-.29,y+.026]],.0195,.0018,'rub');for(let i=0;i<5;i++)B.bx(0,y-.098+i*.028,f0-.303,.0408,.0014,.022,0,0,'bore',{ao:.4});
  qd(B,f0-.2,y-.05,.0175);return true}
// standard fit: attachments + sockets. o: {by, mf, br, rail:[f0,f1,y], irons:[fr,ff], optF, ur:[f,y] under rail, lr:[f,y,x] laser rail,
//   gl:[f,y,x] support-hand point, glS hand style, port:[f,y,x], rack:[f,y,x], rackPart}
function fit(B,o){const a=B.att;B.by=o.by;B.mf=o.mf;B.br=o.br;
  if(o.rail){const[r0,r1,ry]=o.rail,rx=o.railX||0,n0=B.ret.length;if(rx)B.at(0,0,0,rx);if(!o.noRail)rail(B,r0,r1,ry,o.rhw);const top=ry+(o.noRail?0:.0072);
    if(a.optic)B.sight=optic(B,a.optic,o.optF!==undefined?o.optF:(r0+r1)/2-.03,top);
    if(o.irons){const s=irons(B,o.irons[0],o.irons[1],top,!!a.optic,o.ist,o.fb);if(!a.optic)B.sight=s}
    if(rx){B.at(null);if(B.sight)B.sight.x+=rx;for(let i=n0;i<B.ret.length;i++)B.ret[i].x=rx}}
  if(o.sight&&!B.sight)B.sight=o.sight;
  B.so('muzzle',o.mf,o.by);
  if(a.muzzle){const nf=muzzleDev(B,a.muzzle,o.mf,o.by,o.br);B.sock.muzzle.position.z=-nf}else if(o.crown!==false)bore(B,o.mf,o.by,o.br*.62);
  B.glS=o.glS||'under';B.gl=o.gl||[.3,o.by-.03,0];
  if(o.ur){rail(B,o.ur[0]-.028,o.ur[0]+.028,o.ur[1]-.0072,.0095);if(a.under){B.glS=underAtt(B,a.under,o.ur[0],o.ur[1]-.0072);B.gl=[o.ur[0],o.ur[1]-.05,0]}}
  if(o.lr){if(a.laser)laserAtt(B,o.lr[0],o.lr[1],o.lr[2]);else railS(B,o.lr[0]-.024,o.lr[0]+.024,o.lr[1],o.lr[2],o.lr[2]<0?-1:1)}
  B.so('port',o.port?o.port[0]:.06,o.port?o.port[1]:o.by,o.port&&o.port[2]!==undefined?o.port[2]:.016);
  if(o.rack)B.so('rack',o.rack[0],o.rack[1],o.rack[2]||0,o.rackPart)}

const GUNS={};
/*@@GUNS@@*/
/* ---- shared rifle pieces ---- */
// Receiver families (POLISH pass): every rifle-type gun picks an upper construction (st), an ejection port style (ps), a charging
// handle style (chs) and a magwell (well), so no two guns share one body. Anchors never move: grip web at the origin, rail top = yt,
// mag pivot (wf), support/muzzle/sight points come from fit(). Charging handles stay on the left side (the support hand racks them).
const mir=R=>R.concat(R.slice().reverse().map(q=>[-q[0],q[1],q[2]||0]));   // right half (bottom -> top) -> closed section
const scr=(B,f,y,hw,r)=>B.cxl(0,y,f,r||.0026,2*hw+.0014,'dkst',{ao:.85,R:.4,lod:0},6);   // screw heads through both sides
const seamH=(B,f0,f1,y,hw)=>B.bx(0,y,(f0+f1)/2,2*hw+.0006,.0011,f1-f0,0,0,'bore',{ao:.4});
const seamV=(B,f,y0,y1,hw)=>B.bx(0,(y0+y1)/2,f,2*hw+.0006,y1-y0,.0011,0,0,'bore',{ao:.4});
// ejection port on the right side: dark recess, bevelled rim standing proud, bolt face + extractor inside; cover = open dust cover
// hanging from a hinge rod, defl = casing deflector bump behind the port
function ePort(B,f,y,hw,L,H,o){o=o||{};const k=o.k||'nit',x=hw;
  B.bx(x+.0001,y,f,.0012,H,L,0,0,'bore',{ao:.25});
  for(const s of[-1,1]){B.bx(x+.0008,y+s*(H/2+.0011),f,.0017,.0022,L+.0044,.0006,.0003,k,{ao:.9,lod:0});B.bx(x+.0008,y,f+s*(L/2+.0011),.0017,H,.0022,.0006,.0003,k,{ao:.9,lod:0})}
  B.bx(x+.0005,y+H*.06,f+L*.05,.0012,H*.52,L*.6,.0005,.0002,'steel',{R:.3,ao:.75,lod:0});B.bx(x+.0009,y+H*.06,f-L*.18,.0008,H*.18,L*.14,0,0,'bore',{lod:0});
  if(o.cover){B.cz(x+.0024,y-H/2-.0033,f,.0015,L+.008,'steel',{R:.35},8);B.bx(x+.0047,y-H/2-.0088,f,.0013,.0115,L+.002,.0005,.0002,'dkst',{r:[0,0,.42]})}
  if(o.defl)B.bx(x+.0022,y+H*.12,f-L/2-.0075,.0044,H*.95,.009,.0018,.0008,k)}
// charging handle on the left side (act group, slides back on fire/rack): side = knob in a long slot, fwd = non-reciprocating
// folding paddle at the front, tube = mushroom knob on a tube receiver, lever = heavy folding lever (LMGs)
function chHandle(B,st,f,y,hw,o){o=o||{};const x=-hw-(o.dx||0),gp=o.part||'act';
  if(st==='side'){B.bx(x-.0002,y,f-.045,.0014,.0055,.11,.001,0,'bore',{ao:.3});B.to(gp);B.bx(x-.003,y,f,.006,.0045,.01,.001,.0004,'dkst');B.cx(x-.011,y,f,.0048,.012,'dkst',{},12);B.cx(x-.0175,y,f,.0058,.002,'org',{},12);B.to('body');
    B.act={type:'slide',d:.075,fk:.25}}
  else if(st==='fwd'){B.bx(x-.0002,y,f+.012,.0014,.0055,.075,.001,0,'bore',{ao:.3});B.bx(x-.0016,y,f+.05,.0034,.012,.012,.0012,.0005,'dkst');
    B.to(gp);B.bx(x-.003,y,f,.006,.0052,.012,.0012,.0005,'dkst');B.bx(x-.012,y,f-.004,.016,.0065,.007,.002,.0008,'dkst',{r:[0,-.38,0]});B.bx(x-.02,y,f-.007,.005,.011,.009,.0018,.0008,'rub');B.to('body');
    B.act={type:'slide',d:.06,fk:0}}
  else if(st==='tube'){B.bx(x-.0002,y,f-.035,.0014,.005,.09,.001,0,'bore',{ao:.3});B.to(gp);B.cx(x-.006,y,f,.0024,.012,'steel',{},8);
    B.lz(0,0,0,[[0,0],[.0062,0],[.0068,.0015],[.0068,.004],[.0055,.0055],[0,.006]],'dkst',{r:[0,0,PI/2],p:[x-.0115,y,-f]},12);B.to('body');B.act={type:'slide',d:.07,fk:.3}}
  else if(st==='lever'){B.bx(x-.0002,y,f-.05,.0014,.006,.13,.001,0,'bore',{ao:.3});B.to(gp);B.cx(x-.004,y,f,.0062,.006,'dkst',{},12);
    B.bx(x-.008,y-.0035,f-.022,.004,.006,.046,.0015,.0006,'dkst',{r:[-.12,0,0]});B.bx(x-.0105,y-.0065,f-.046,.009,.011,.012,.003,.001,'rub');B.to('body');B.act={type:'slide',d:.08,fk:.3}}
  B.pv(gp,f,y,x-.01);B.so('rack',f,y,x-.016,gp)}
// magwell around the mag mouth: flare = flared rim + front finger lip, sleeve = long narrow polymer sleeve, flush = bevel gap only
function well(B,st,wf,wd,hw,k){
  if(st==='flare'){B.bx(0,-.0262,wf,2*hw+.0046,.0052,wd+.014,.0018,.0008,k,{ao:.9,W:.3});B.bx(0,-.019,wf+wd/2+.0075,2*hw-.002,.018,.007,.0022,.0009,k,{r:[-.22,0,0],W:.3})}
  else if(st==='sleeve'){B.bx(0,-.032,wf,2*hw-.0016,.044,wd+.0075,.003,.001,k,{W:.25});B.bx(0,-.0545,wf,2*hw+.001,.0045,wd+.0115,.0016,.0007,k,{W:.3});for(let i=0;i<3;i++)B.bx(0,-.024-i*.009,wf+wd/2+.0045,2*hw-.004,.0018,.0016,0,0,'bore')}
  else if(st==='flush'){B.bx(0,-.0268,wf,2*hw-.0016,.0012,wd+.0035,0,0,'bore',{ao:.3})}}
// upper receiver constructions (y .0295 -> yt along f0..f1)
function upper(B,st,f0,f1,yt,hw,k,o){const y0=.0295;
  if(st==='step'){   // squared upper with a milled side flat (horizontal step groove) and chamfered top edges
    B.sw(mir([[hw,y0],[hw,yt-.021,.0008],[hw-.0028,yt-.018,.0006],[hw-.0028,yt-.011,.0006],[hw,yt-.008,.0008],[hw,yt-.0035,.0015],[hw-.0035,yt,.0012]]),f0,f1,k,{},.0018,.0022);
    for(const s of[-1,1])B.bx(s*(hw-.0024),yt-.0145,(f0+f1)/2,.0012,.0058,f1-f0-.03,0,0,'gun',{R:.36,M:.7,ao:.8});return}
  if(st==='round'){  // pillowed: the side profile keeps its shape, every edge rolls over with a large radius (crowned top)
    B.sp(o.up||[[f0,y0],[f1,y0],[f1,yt-.005,.003],[f1-.005,yt,.002],[f0+.005,yt,.002],[f0,yt-.007,.004]],hw,Math.min(hw*.72,.0095),k,{},0,{k:3});return}
  if(st==='tube'){   // cylindrical receiver tube on a narrow saddle; knurled end caps
    const rr=o.rr||(yt-.0255)/2,cy=yt-rr,L=f1-f0;B.lz(0,cy,f0,[[0,0],[rr*.8,0],[rr,.003],[rr,L-.003],[rr*.8,L],[0,L]],k,{},20);
    B.sw([[-hw+.001,y0],[hw-.001,y0],[hw-.001,cy],[-hw+.001,cy]],f0+.01,f1-.01,k);
    for(const[ff,d]of[[f0,-1],[f1,1]]){B.lz(0,cy,d<0?ff-.006:ff,[[rr*.7,0],[rr*1.06,.001],[rr*1.06,.005],[rr*.7,.006]],'dkst',{W:.3},20);for(let i=0;i<10;i++){const a=i/10*TAU;B.bx(Math.cos(a)*rr*1.07,cy+Math.sin(a)*rr*1.07,d<0?ff-.003:ff+.003,.0012,.0016,.0045,0,0,'dkst',{r:[0,0,a],lod:0})}}
    return}
  if(st==='slab'){   // monolithic machined: core set in, raised frame bars leave three lightening pockets per side
    B.sp(o.up||[[f0,y0],[f1,y0],[f1,yt-.005,.003],[f1-.005,yt,.002],[f0+.005,yt,.002],[f0,yt-.007,.004]],hw-.0024,.0012,k);
    const fs=f0+(o.slope||0),yb=y0+.0005,yh=yt-.0005,L=f1-fs,bars=[fs+.006,fs+L*.36,fs+L*.68,f1-.006];
    B.sp([[fs+.003,yh-.0085],[f1-.003,yh-.0085],[f1-.003,yh],[fs+.003,yh]],hw,.0011,k);B.sp([[f0+.003,yb],[f1-.003,yb],[f1-.003,yb+.0075],[f0+.003,yb+.0075]],hw,.0011,k);
    for(const b of bars)B.sp([[b-.0045,yb+.007],[b+.0045,yb+.007],[b+.0045,yh-.008],[b-.0045,yh-.008]],hw,.0009,k);return}
  if(st==='stamp'){  // stamped sheet-metal box: flange lip along the seam with a rivet row, pressed ridge along the side
    B.sp(o.up||[[f0,y0],[f1,y0],[f1,yt-.004,.002],[f1-.004,yt,.0015],[f0+.004,yt,.0015],[f0,yt-.004,.002]],hw,.0012,k);
    B.sw([[-hw-.0017,y0-.001],[hw+.0017,y0-.001],[hw+.0017,y0+.0055,.001],[-hw-.0017,y0+.0055,.001]],f0+.004,f1-.004,k,{},.001,.001);
    const n=Math.max(3,Math.round((f1-f0)/.034));for(let i=0;i<n;i++)B.cxl(0,y0+.0022,f0+.016+i*(f1-f0-.032)/(n-1),.0021,2*hw+.0045,'steel',{R:.4,ao:.9,lod:0},6);
    const ym=(y0+yt)/2+.004;for(const q of[-1,1])B.sw([[q*(hw-.002),ym-.004],[q*(hw+.0013),ym-.0025,.0012],[q*(hw+.0013),ym+.0025,.0012],[q*(hw-.002),ym+.004]],f0+.025,f1-.03,k,{},.004,.004,{k:2});return}
  if(st==='flute'){  // flat slab with three raised horizontal flutes
    B.sp(o.up||[[f0,y0],[f1,y0],[f1,yt-.005,.003],[f1-.005,yt,.002],[f0+.005,yt,.002],[f0,yt-.007,.004]],hw-.0015,.0014,k);
    for(let i=0;i<3;i++){const y=y0+.007+i*(yt-y0-.014)/2;B.sw(mir([[hw-.002,y-.0032],[hw,y-.0032,.0008],[hw,y+.0032,.0008],[hw-.002,y+.0032]]),f0+.004,f1-.004,k,{},.002,.002)}return}
  B.sp(o.up||[[f0,y0],[f1,y0],[f1,yt-.005,.003],[f1-.005,yt,.002],[f0+.005,yt,.002],[f0,yt-.007,.004]],hw,.0018,k)}   // 'box'
// conventional receiver: grip, guard, lower (+ magwell), upper by family, seam, port, pins/screws, controls, charging handle, name plates.
// o: f0 f1 yt hw wf wd k lk gh gk lower lo up | st upper style | port false or ps ('ar'|'smg'|'big'|'sg') pf py pl ph cover defl |
//    ch false or chs ('side'|'fwd'|'tube'|'lever') chf chy | well ('flare'|'sleeve'|'flush') | seam false. Returns hw.
function recv(B,o){const f0=o.f0===undefined?-.07:o.f0,f1=o.f1||.225,yt=o.yt||.074,hw=o.hw||.0145,wf=o.wf||.165,wd=o.wd||.058,k=o.k||'nit',lk=o.lk||k,st=o.st||'box';
  grip(B,{h:o.gh||.1,k:o.gk||'poly',st:o.gs});tguard(B,o.tk||o.gk||'poly',0,o.ts);
  if(o.ls==='chamfer'&&!o.lo)o.lo=[[f0+.012,-.004],[.045,-.004],[.045,-.008,.002],[wf-wd/2-.007,-.008,.002],[wf-wd/2-.005,-.027,.003],[wf+wd/2+.004,-.027,.003],[wf+wd/2+.034,.008,.004],[f1-.006,.016,.003],[f1-.006,.03],[f0+.012,.03]];
  if(o.ls==='skirt'&&!o.lo)o.lo=[[f0+.004,.012,.004],[f0+.03,-.01,.006],[.045,-.01],[.045,-.014,.002],[wf-wd/2-.007,-.014,.002],[wf-wd/2-.005,-.027,.003],[wf+wd/2+.006,-.027,.003],[wf+wd/2+.009,-.026,.004],[f1+.002,-.026,.006],[f1+.002,.03],[f0+.012,.03]];   // LMG / heavy: deep skirt forward of the well
  if(o.ls==='mold'&&!o.lo)o.lo=[[f0+.006,.03],[f0+.006,.014,.012],[-.03,-.006,.012],[.045,-.006],[.045,-.012,.004],[wf-wd/2-.012,-.012,.008],[wf-wd/2-.004,-.03,.006],[wf+wd/2+.006,-.03,.006],[wf+wd/2+.03,-.006,.016],[f1-.004,.006,.01],[f1-.004,.03]];   // energy: one molded shell
  if(o.lower!==false)B.sp(o.lo||[[f0+.012,-.004],[.045,-.004],[.045,-.008,.002],[wf-wd/2-.007,-.008,.002],[wf-wd/2-.005,-.027,.003],[wf+wd/2+.006,-.027,.003],[wf+wd/2+.009,-.006,.004],[f1-.012,-.004,.004],[f1-.012,.03],[f0+.012,.03]],hw-.0012,.0016,lk,{ao:(x,y)=>y<-.02?.8:1});
  if(o.well&&wd>0)well(B,o.well,wf,wd,hw,lk);
  upper(B,st,f0,f1,yt,hw,k,o);
  if(o.seam!==false&&st!=='slab')seamH(B,f0+.002,f1-.002,.0305,hw);
  if(o.port!==false){const ps=o.ps||'ar',L=o.pl||(ps==='smg'?.036:ps==='big'?.064:ps==='sg'?.062:.05),H=o.ph||(ps==='smg'?.011:ps==='sg'?.016:.013);
    ePort(B,o.pf||.07,o.py||.052,st==='tube'?(o.rr||(yt-.0255)/2):hw,L,H,{k,cover:o.cover,defl:o.defl})}
  pin(B,f0+.04,.012,hw);pin(B,f1-.03,.012,hw);controls(B,-.012,.014,hw);
  if(o.screws)for(const q of o.screws)scr(B,q[0],q[1],hw);
  const row=B.st.idx;if(st==='tube'){plate(B,row,f0+.02,f0+.02+Math.min(.13,wf-wd/2-.03-f0),.002,.022,hw-.0012,-1)}else{plate(B,row,.02,.15,.048,.064,hw,-1);plate(B,row,.1,.205,.06,.0731,hw,1)}
  if(o.ch!==false)chHandle(B,o.chs||'side',o.chf||.115,o.chy||.06,hw,{dx:st==='tube'?(o.rr||(yt-.0255)/2)-hw:0,part:o.chPart});
  return hw}
function hgVent(B,f0,f1,y0,y1,hw,k,n){n=n||8;const L=(f1-f0)/n,yw0=y0+(y1-y0)*.25,yw1=y0+(y1-y0)*.68;
  const full=[[-hw,y0,.003],[hw,y0,.003],[hw,y1,.003],[-hw,y1,.003]],cut=[[-hw,y0,.003],[hw,y0,.003],[hw,yw0],[hw-.004,yw0],[hw-.004,yw1],[hw,yw1],[hw,y1,.003],[-hw,y1,.003],[-hw,yw1],[-hw+.004,yw1],[-hw+.004,yw0],[-hw,yw0]];
  for(let i=0;i<n;i++){const a=f0+i*L;B.sw(full,a,a+L*.45,k,{},i===0?.002:0,0);B.sw(cut,a+L*.45,a+L,k,{ao:(x)=>Math.abs(x)<hw-.001?.4:1})}B.sw(full,f1,f1+.01,k,{},0,.002)}
function hgTube(B,f0,f1,y,r,k,nSl,ring){B.lz(0,y,f0,[[r*.8,0],[r,.002],[r,f1-f0-.002],[r*.85,f1-f0]],k,{},20);
  if(nSl)for(let j=0;j<nSl;j++)for(const a of[PI*.15,PI*.85,-PI*.5]){const f=f0+.02+j*(f1-f0-.04)/(nSl-1||1);B.bx(Math.cos(a)*(r+.0002),y+Math.sin(a)*(r+.0002),f,.007,.007,.016,.003,0,'bore',{ao:.4,r:[0,0,a]})}
  if(ring)B.lz(0,y,f0,[[r*1.04,0],[r*1.08,.002],[r*1.08,.012],[r*1.04,.014]],'dkst',{},20)}
function hgHex(B,f0,f1,y,r,k){const s=[];for(let i=0;i<6;i++){const a=i/6*TAU+PI/6;s.push([Math.cos(a)*r,y+Math.sin(a)*r,.002])}B.sw(s,f0,f1,k,{},.002,.003);
  for(let i=0;i<6;i++){const a=i/6*TAU;if(Math.sin(a)<-.5)continue;for(let j=0;j<4;j++)B.bx(Math.cos(a)*r*.868,y+Math.sin(a)*r*.868,f0+.04+j*(f1-f0-.07)/3,.0012,.011,.03,.0005,0,'bore',{ao:.4,r:[0,0,a]})}}
// stocks (f0 = receiver rear face, y = top line)
function stockFixed(B,f0,y,o){o=o||{};const L=o.len||.25,dr=o.drop||.008,h=o.h||.075,k=o.k||'poly',hw=.0148,yb=y-dr-h;
  const prof=[[f0+.002,y-.004],[f0+.002,y-.055],[f0-.06,y-.06,.01],[f0-L+.016,yb,.006],[f0-L+.004,yb,.002],[f0-L+.004,y-dr+.006,.004],[f0-L+.024,y-dr+.01,.01],[f0-.03,y-.002,.01]];
  const cut=[[f0-.066,y-.023,.006],[f0-L+.056,y-dr-.017,.008],[f0-L+.05,yb+.024,.008],[f0-.094,y-.047,.01]];
  if(o.cut!==false)pxHole(B,prof,[cut],hw,.0022,k);else B.sp(prof,hw,.0022,k);
  for(const s of[-1,1])B.sp([[f0-.1,y-.0045],[f0-L+.04,y-dr+.0035],[f0-L+.04,y-dr-.012,.004],[f0-.12,y-.019,.008]],.0012,.0009,k,{S:.25},s*(hw+.001));   // cheek rest
  B.sp([[f0-L+.0045,yb-.0012],[f0-L-.0005,yb-.0012],[f0-L-.0005,y-dr+.0085],[f0-L+.0045,y-dr+.0085]],hw-.0012,.0008,'dkst',{R:.5,W:.2});   // butt spacer
  B.sp([[f0-L-.0005,yb-.003],[f0-L-.017,yb-.003],[f0-L-.017,y-dr+.009,.004],[f0-L-.0005,y-dr+.009]],hw+.0016,.0016,'rub');
  for(let i=0;i<4;i++)B.bx(0,yb+.008+i*(h+.006)/4.2,f0-L-.009,2*hw+.0036,.0012,.011,0,0,'bore',{ao:.4});   // pad grooves
  qd(B,f0-L+.03,y-dr-h*.6,-hw-.0005)}
function stockSkel(B,f0,y,o){o=o||{};const L=o.len||.26,dr=o.drop||.01,h=o.h||.08,k=o.k||'poly',w=.012;
  B.sp([[f0+.002,y-.002],[f0+.002,y-.02],[f0-L+.015,y-dr-.018],[f0-L+.015,y-dr+.006,.004],[f0-.03,y+.002,.006]],w,.0018,k);
  B.sp([[f0+.002,y-.04],[f0+.002,y-.058,.004],[f0-L+.015,y-dr-h,.004],[f0-L+.015,y-dr-h+.018]],w,.0018,k);
  B.sp([[f0-L+.012,y-dr-h-.002],[f0-L+.03,y-dr-h-.002],[f0-L+.03,y-dr+.008],[f0-L+.012,y-dr+.008]],.014,.002,k);
  B.sp([[f0-L+.012,y-dr-h-.004],[f0-L-.004,y-dr-h-.004],[f0-L-.004,y-dr+.01,.004],[f0-L+.012,y-dr+.01]],.0165,.0016,'rub')}
function stockThumb(B,f0,y,o){o=o||{};const L=o.len||.27,k=o.k||'poly',h=o.h||.1;
  B.sp([[f0+.002,y],[f0-L,y+.012,.008],[f0-L,y-.012],[f0+.002,y-.022]],.0155,.0022,k);                          // comb
  B.sp([[f0+.002,y-.06],[f0+.002,y-.075,.006],[f0-L,y-h,.006],[f0-L,y-h+.022,.004],[f0-.07,y-.07,.012]],.0155,.0022,k);   // lower
  B.sp([[f0-L+.07,y-.01],[f0-L,y-.01],[f0-L,y-h+.01],[f0-L+.05,y-h+.012,.006],[f0-L+.06,y-.06,.012]],.0158,.0022,k);   // rear web
  B.sp([[f0-L-.001,y-h-.002],[f0-L-.018,y-h-.002],[f0-L-.018,y+.014,.004],[f0-L-.001,y+.014]],.0172,.0016,'rub')}
function stockFolded(B,f0,y,x){   // side-folding wire stock, folded along the right side
  B.cy(x,y-.018,f0-.004,.004,.04,'dkst');for(const yy of[y-.004,y-.034])B.cz(x+.002,yy,f0+.085,.0028,.18,'dkst',{},10);
  B.bx(x+.002,y-.019,f0+.178,.008,.05,.012,.003,.001,'dkst');B.bx(x+.004,y-.019,f0+.178,.006,.044,.008,.002,0,'rub')}
// ---- stock families (one per rifle family; f0 = receiver rear face, y = top line)
const circ=(f,y,r,n)=>{const q=[];for(let i=0;i<(n||10);i++){const a=i/(n||10)*TAU;q.push([f+Math.cos(a)*r,y+Math.sin(a)*r])}return q};
// machined straight-line slab: parallel top, three round lightening holes, length-adjust gap with twin guide rods, flat butt plate
function stockSlab(B,f0,y,o){o=o||{};const L=o.len||.25,h=o.h||.07,k=o.k||'alu',hw=.0125,fb=f0-L+.03;
  pxHole(B,[[f0+.002,y-.002],[f0+.002,y-.056,.003],[f0-.04,y-h,.006],[fb,y-h,.004],[fb,y-.002,.004]],[circ(f0-.06,y-.033,.0125),circ(f0-.112,y-.037,.0135),circ(f0-.165,y-.039,.0135)],hw,.0014,k);
  for(const yy of[y-.013,y-h+.012])B.cz(0,yy,fb-.006,.0032,.02,'steel',{R:.3},10);
  B.sp([[fb-.012,y-h-.006],[fb-.024,y-h-.006],[fb-.024,y+.006,.003],[fb-.012,y+.006,.003]],.0165,.0016,k);
  B.sp([[fb-.024,y-h-.006],[fb-.036,y-h-.006],[fb-.036,y+.006,.003],[fb-.024,y+.006]],.017,.0016,'rub');qd(B,f0-.04,y-.012,-hw-.0005)}
// heavy solid block: straight comb, buffer housing at the butt, hooked toe (rest hook), thick ribbed pad, inset side panels
function stockBlock(B,f0,y,o){o=o||{};const L=o.len||.25,h=o.h||.09,k=o.k||'poly',hw=.0185,fb=f0-L+.006;
  B.sp([[f0+.002,y+.003],[f0+.002,y-.064],[f0-.06,y-.07,.012],[fb+.06,y-h+.012,.01],[fb+.05,y-h-.014,.006],[fb+.03,y-h-.014,.004],[fb+.022,y-h,.004],[fb,y-h,.003],[fb,y+.004,.004],[f0-.05,y+.005,.008]],hw,.0024,k);
  for(const s of[-1,1])B.sp([[f0-.03,y-.012,.006],[fb+.03,y-.012,.006],[fb+.03,y-.05,.006],[f0-.04,y-.054,.006]],.0012,.0006,'gun',{R:.5},s*(hw+.0006));
  B.lz(0,y-.017,fb-.006,[[0,0],[.009,0],[.0098,.002],[.0098,.012],[.009,.014]],'dkst',{},14);
  B.sp([[fb,y-h-.004],[fb-.024,y-h-.004],[fb-.024,y+.008,.005],[fb,y+.008]],hw+.002,.002,'rub');for(let i=0;i<5;i++)B.bx(0,y-h+.006+i*(h+.004)/5,fb-.016,2*hw+.0048,.0022,.018,0,0,'bore',{ao:.4});
  qd(B,f0-.045,y-.066,-hw-.0005)}
// open LMG strut stock: round top tube, sloped lower strut, vertical brace, tall butt with a hooked shoulder rest on top
function stockLMG(B,f0,y,o){o=o||{};const L=o.len||.25,h=o.h||.09,k=o.k||'poly',fb=f0-L+.022;
  B.lz(0,y-.012,fb,[[0,0],[.0092,0],[.0098,.002],[.0098,f0-fb-.002],[.0092,f0-fb],[0,f0-fb]],'dkst',{},14);
  B.sp([[f0+.002,y-.048],[f0+.002,y-.064,.003],[fb,y-h+.004,.003],[fb,y-h+.02]],.0085,.0015,k);
  B.sp([[f0-.11,y-.012],[f0-.095,y-.012],[f0-.095,y-.07],[f0-.11,y-.075]],.0065,.0012,k);
  B.sp([[fb+.002,y-h-.004],[fb-.016,y-h-.004],[fb-.016,y+.004,.004],[fb+.002,y+.004]],.0155,.002,k);
  B.sp([[fb-.016,y-h-.004],[fb-.03,y-h-.004],[fb-.03,y-.012,.004],[fb-.016,y-.012]],.017,.0016,'rub');
  B.sp([[fb-.004,y+.002],[fb-.016,y+.004],[fb-.038,y+.026,.004],[fb-.046,y+.022,.003],[fb-.03,y-.004,.003],[fb-.004,y-.008]],.0135,.0014,'dkst');   // shoulder rest hook
  qd(B,f0-.07,y-.012,.0102)}
// round tube stock: buffer tube, wedge cheek riser on top, hanging oval butt (open below)
function stockTube(B,f0,y,o){o=o||{};const L=o.len||.24,h=o.h||.08,k=o.k||'poly',fb=f0-L+.03;
  B.lz(0,y-.018,fb,[[0,0],[.0125,0],[.013,.003],[.013,f0-fb-.003],[.0125,f0-fb],[0,f0-fb]],'dkst',{},16);
  for(let i=0;i<3;i++)B.lz(0,y-.018,f0-.03-i*.016,[[.0131,0],[.0142,.0015],[.0142,.0055],[.0131,.007]],'dkst',{},16);
  B.sp([[f0-.06,y-.006],[fb+.004,y-.006],[fb+.004,y+.009,.004],[f0-.1,y+.006,.006],[f0-.07,y-.001,.004]],.011,.002,k);
  B.sp([[fb+.006,y+.01],[fb-.014,y+.01,.006],[fb-.014,y-h,.012],[fb+.012,y-h,.01],[fb+.018,y-h+.03,.01],[fb+.012,y-.032,.006]],.0165,.002,k);
  B.sp([[fb-.014,y-h+.002],[fb-.028,y-h+.002],[fb-.028,y+.008,.006],[fb-.014,y+.008]],.0175,.0016,'rub');qd(B,fb+.012,y-h+.02,-.0175)}
// box stock: parallel top and bottom, vertical front, carry slot near the butt, storage door seams, ribbed pad
function stockBox(B,f0,y,o){o=o||{};const L=o.len||.24,h=o.h||.085,k=o.k||'poly',hw=.0158,fb=f0-L+.004;
  pxHole(B,[[f0+.002,y-.002],[f0+.002,y-h,.003],[fb,y-h,.006],[fb,y+.003,.005],[f0-.03,y+.003,.006]],[[[fb+.024,y-.02,.004],[fb+.044,y-.02,.004],[fb+.044,y-h+.018,.004],[fb+.024,y-h+.018,.004]]],hw,.0022,k);
  for(const s of[-1,1]){B.bx(s*(hw+.0002),y-.048,f0-.07,.0012,.0012,.09,0,0,'bore',{ao:.4});B.bx(s*(hw+.0002),y-.018,f0-.07,.0012,.0012,.09,0,0,'bore',{ao:.4});
    B.bx(s*(hw+.0002),y-.033,f0-.026,.0012,.031,.0012,0,0,'bore',{ao:.4});B.bx(s*(hw+.0002),y-.033,f0-.114,.0012,.031,.0012,0,0,'bore',{ao:.4})}
  B.sp([[fb,y-h-.003],[fb-.02,y-h-.003],[fb-.02,y+.006,.004],[fb,y+.006]],hw+.0016,.0016,'rub');for(let i=0;i<6;i++)B.bx(0,y-h+.004+i*(h+.006)/6,fb-.012,2*hw+.0042,.003,.016,0,0,'bore',{ao:.4});
  qd(B,f0-.02,y-h+.012,hw+.0005)}
// classic wood stock: curved comb and belly, no cut-outs, thin dark pad, sling stud
function stockWood(B,f0,y,o){o=o||{};const L=o.len||.27,h=o.h||.085,dr=o.drop||.014,k=o.k||'poly',fb=f0-L+.006;
  B.sp([[f0+.002,y-.002],[f0+.002,y-.054],[f0-.045,y-.06,.03],[f0-.13,y-.072,.06],[fb+.008,y-dr-h,.006],[fb,y-dr-h+.003,.002],[fb+.004,y-dr+.006,.004],[fb+.03,y-dr+.008,.012],[f0-.06,y-.004,.04]],.0158,.003,k,{S:.15});
  B.sp([[fb+.001,y-dr-h+.001],[fb-.014,y-dr-h-.0005],[fb-.01,y-dr+.007,.003],[fb+.004,y-dr+.007]],.0165,.0014,'rub');
  B.cy(0,y-dr-h+.0005,fb+.05,.0025,.008,'steel',{},8)}
// energy loop stock: one rounded frame with a single large opening, big rounded butt
function stockLoop(B,f0,y,o){o=o||{};const L=o.len||.25,h=o.h||.09,k=o.k||'poly',fb=f0-L+.004;
  pxHole(B,[[f0+.002,y+.003],[f0+.002,y-.026],[f0-.03,y-.032,.008],[f0-.11,y-h,.024],[fb,y-h,.03],[fb,y+.006,.02],[f0-.03,y+.006,.006]],
    [[[f0-.052,y-.016,.006],[fb+.022,y-.016,.016],[fb+.022,y-h+.016,.018],[f0-.122,y-h+.016,.012]]],.0115,.002,k);
  B.sp([[fb+.002,y-h+.004],[fb-.012,y-h+.004,.006],[fb-.012,y+.002,.006],[fb+.002,y+.002]],.0145,.0016,'rub');
  B.bx(0,y+.0062,f0-.09,.004,.0012,.1,0,0,'glass',{c:CY,E:1.4,k:.5,lod:0})}
// precision chassis stock: straight top beam, cheek riser on two posts, vertical butt, rear monopod spike
function stockPrec(B,f0,y,o){o=o||{};const L=o.len||.29,h=o.h||.11,k=o.k||'poly',fb=f0-L+.02;
  B.sw([[-.006,y-.02,.002],[.006,y-.02,.002],[.006,y-.002,.002],[-.006,y-.002,.002]],fb,f0+.002,k,{},.0015,.0015);
  B.sp([[f0+.002,y-.05],[f0+.002,y-.064,.003],[fb+.004,y-h+.002,.003],[fb+.004,y-h+.016]],.0085,.0015,k);
  for(const ff of[f0-.07,f0-.17])B.cy(0,y+.006,ff,.0028,.016,'steel',{R:.3},10);
  B.sp([[f0-.05,y+.012],[fb+.03,y+.014],[fb+.03,y+.026,.004],[f0-.06,y+.024,.006]],.0115,.002,'rub');
  B.sp([[fb+.004,y-h-.004],[fb-.016,y-h-.004],[fb-.016,y+.004,.004],[fb+.004,y+.004]],.0165,.002,k);
  B.sp([[fb-.016,y-h-.004],[fb-.03,y-h-.004],[fb-.03,y+.004,.004],[fb-.016,y+.004]],.0178,.0016,'rub');
  B.cy(0,y-h-.024,fb+.02,.0045,.04,'dkst',{},10);B.lz(0,0,0,[[0,0],[.0075,0],[.0075,.004],[0,.006]],'rub',{r:[PI,0,0],p:[0,y-h-.044,-(fb+.02)]},12)}
function magAt(B,wf,wy,rx,fn){B.to('mag');B.at(wf,wy,rx);const L=fn();B.at(null);B.to('body');B.pv('mag',wf,wy,0);B.extra.magDir=[0,-Math.cos(rx||0),-Math.sin(rx||0)];
  B.so('magGrab',wf+Math.sin(rx||0)*L*.75,wy-Math.cos(rx||0)*L*.75,0,'mag');return L}
function stdMag(B,wf,wy,rx,o){return magAt(B,wf,wy,rx,()=>{if(B.att.mag==='drum'){drumMagAR(B,o.drum);return .1}return boxMag(B,o)})}

/* 1 Tallow AR: baseline; boxy receiver, long flat top rail, straight mag, squared vented handguard */
GUNS.tallow=B=>{const by=.052;recv(B,{st:'step',well:'flare',cover:true,defl:true,screws:[[.2,.044],[-.05,.044]]});
  hgVent(B,.225,.43,.014,.073,.021,'poly',8);barrel(B,.44,.6,by,.0085);B.lz(0,by,.552,[[.0094,0],[.0122,.004],[.0122,.03],[.011,.034]],'dkst',{},16);
  B.sp([[.405,.073],[.425,.073],[.423,.08],[.407,.08]],.008,.001,'dkst');
  if(!stockAtt(B,-.07,.045))stockFixed(B,-.07,.07,{len:.25,h:.07});
  stdMag(B,.165,-.004,.04,{len:.15,curve:.008,d:.056});
  fit(B,{by,mf:.6,br:.0085,rail:[-.06,.42,.074],irons:[-.035,.4],ur:[.33,.014],lr:[.3,.045,-.021],gl:[.31,.0,0],port:[.07,.052,.016]})};
/* 2 Quill DMR-burst: slim fluted barrel, mag angled forward, swept-back stock */
GUNS.quill=B=>{const by=.05;B.tint={poly:0x8c7b5e};
  recv(B,{yt:.07,hw:.0135,st:'round',gs:'slim',ts:'web',ls:'chamfer',up:[[-.06,.0295],[.215,.0295],[.215,.064,.003],[.205,.07,.002],[-.03,.07,.002],[-.06,.058,.006]],chs:'fwd',chf:.185,chy:.054,pf:.085,py:.05,defl:true,well:'flush',gk:'poly',wf:.17});
  hgTube(B,.215,.39,by,.0175,'gun',4,true);barrel(B,.39,.66,by,.0078,{flutes:6});B.lz(0,by,.62,[[.0085,0],[.0102,.003],[.0102,.034],[.009,.04]],'dkst',{},16);
  if(!stockAtt(B,-.06,.045)){B.sp([[-.058,.064],[-.058,.008],[-.1,-.004,.01],[-.3,-.058,.006],[-.318,-.062,.003],[-.322,.034,.004],[-.3,.05,.01],[-.15,.062,.012]],.0145,.0022,'poly');
    for(const s of[-1,1])B.sp([[-.11,.04,.008],[-.27,.006,.01],[-.28,-.03,.01],[-.13,.012,.012]],.0006,0,'bore',{ao:.3},s*.0148);
    B.sp([[-.318,-.066],[-.334,-.066],[-.334,.038,.004],[-.318,.038]],.016,.0016,'rub')}
  stdMag(B,.17,-.004,.26,{len:.13,curve:.02,d:.054,w:.021});
  fit(B,{by,mf:.66,br:.0078,rail:[-.05,.2,.07],irons:[-.03,.36],ist:'tunnel',fb:.0675,ur:[.32,.03],lr:[.3,by,-.0195],gl:[.3,.026,0],port:[.085,.05,.015]})};
/* 3 Hexbar AR: heavy bullpup, hexagonal barrel shroud, mag behind the grip, cheek riser */
GUNS.hexbar=B=>{const by=.056,hw=.019;grip(B,{h:.1});tguard(B,'poly');
  B.sp([[-.33,-.06,.004],[-.16,-.06,.006],[-.155,-.03,.004],[-.04,-.02,.01],[.0,-.004],[.12,-.004],[.12,.0],[.21,.012,.006],[.21,.088,.004],[.19,.094,.003],[-.3,.094,.006],[-.33,.08,.008]],hw,.0024,'nit');
  B.sp([[-.31,.093],[-.21,.093],[-.225,.11,.008],[-.29,.11,.008]],.0125,.002,'poly');           // cheek riser (behind the eye)
  B.sw([[-.009,.093],[.009,.093],[.009,.114,.002],[-.009,.114,.002]],-.09,.21,'nit',{},.002,.003);for(const f of[-.04,.06,.16])B.bx(0,.104,f,.02,.006,.03,.001,0,'bore',{ao:.4});   // sight riser
  B.sp([[-.33,-.064],[-.347,-.064],[-.347,.098,.004],[-.33,.098]],.0205,.0018,'rub');
  ePort(B,-.08,.06,hw,.056,.015,{k:'nit',defl:true});pin(B,-.25,.0,hw);pin(B,.15,.03,hw);controls(B,-.012,.02,hw);
  ribs(B,-.3,-.18,6,.03,.03,hw,'nit');plate(B,B.st.idx,-.02,.13,.06,.0787,hw,-1);plate(B,B.st.idx,.02,.17,.06,.0787,hw,1);
  hgHex(B,.21,.47,by,.031,'gun');barrel(B,.47,.6,by,.0095);
  B.bx(-hw-.0002,.07,-.05,.0014,.006,.16,.001,0,'bore',{ao:.3});B.to('act');B.bx(-hw-.003,.07,.02,.006,.005,.012,.001,.0004,'dkst');B.cx(-hw-.011,.07,.02,.005,.012,'dkst',{},12);B.to('body');
  B.pv('act',.02,.07,-hw-.01);B.act={type:'slide',d:.09,fk:.25};B.so('rack',.02,.07,-hw-.016,'act');
  stdMag(B,-.12,-.03,.05,{len:.14,curve:.01,d:.058,w:.024});
  fit(B,{by,mf:.6,br:.0095,rail:[-.08,.2,.114],irons:[-.06,.19],ur:[.33,by-.027],lr:[.3,by,-.03],gl:[.33,by-.035,0],port:[-.08,.06,.02],optF:.05})};
/* 4 Lumen-E: energy rifle; no casings, cyan cell pack slides out, coil rings glow with fire rate */
GUNS.lumen=B=>{const by=.05;B.tint={nit:0x5d6878,poly:0xcfcac0};
  recv(B,{k:'nit',lk:'poly',up:[[-.07,.0295],[.215,.0295],[.215,.07,.004],[.15,.078,.006],[-.02,.078,.006],[-.07,.066,.008]],port:false,wf:.16,chf:.045,well:'sleeve'});
  for(const f of[.0,.1])seamV(B,f,.032,.07,.0145);for(let i=0;i<4;i++)B.bx(.0147,.06,.12+i*.016,.0012,.012,.006,0,0,'bore',{ao:.3});
  B.lz(0,by,.215,[[.02,0],[.022,.004],[.022,.02],[.012,.024]],'white',{},20);barrel(B,.215,.56,by,.0095,{k:'dkst'});
  for(let i=0;i<6;i++){const f=.25+i*.045;B.lz(0,by,f,[[.0098,0],[.022,.003],[.024,.008],[.024,.016],[.022,.021],[.0098,.024]],'cop',{R:.3},20)}
  B.sw([[-.006,by-.03],[.006,by-.03],[.006,by+.03],[-.006,by+.03]],.215,.52,'white',{},.004,.004);B.sw([[-.006,by+.024],[.006,by+.024],[.006,by+.034,.003],[-.006,by+.034,.003]],.215,.52,'white');
  B.to('glowb');for(let i=0;i<6;i++){const f=.255+i*.045;B.lz(0,by,f,[[.0242,0],[.0244,.0015],[.0244,.013],[.0242,.0145]],'glass',{gc:CY},20)}B.to('body');
  B.lz(0,by,.56,[[.0098,0],[.016,.004],[.016,.02],[.012,.026],[.006,.026]],'white',{},18);
  if(!stockAtt(B,-.07,.045))stockSkel(B,-.07,.066,{len:.25,k:'poly'});
  magAt(B,.16,-.004,0,()=>{cellMag(B,{len:.11,w:.026,d:.054});return .11});
  fit(B,{by,mf:.582,br:.009,rail:[-.06,.17,.078],irons:[-.035,.16],ur:[.3,by-.03],lr:[.48,by,-.007],gl:[.33,by-.036,0],crown:false})};
/* 5 Gnat SMG: buzzsaw; tiny frame, stubby barrel with a short perforated shroud, side-folding stock */
GUNS.gnat=B=>{const by=.045,hw=.0135;
  recv(B,{f0:-.05,f1:.165,yt:.064,hw,wf:.155,wd:.044,st:'tube',chs:'tube',chf:.12,chy:.0448,ps:'smg',pf:.095,py:.047,well:'sleeve'});
  hgTube(B,.165,.25,by,.016,'gun',3,false);barrel(B,.25,.275,by,.008);
  if(!stockAtt(B,-.05,.04))stockFolded(B,-.05,.06,.018);
  stdMag(B,.155,-.004,.03,{len:.12,curve:0,d:.042,w:.019});
  fit(B,{by,mf:.275,br:.008,rail:[-.04,.16,.064],irons:[-.03,.15],ur:[.21,by-.02],lr:[.21,by,-.017],gl:[.15,-.03,0],glS:'mag',port:[.095,.047,.02]})};
/* 6 Wren carbine: curved drum hung under the barrel, short sloped body */
GUNS.wren=B=>{const by=.05,hw=.015;B.tint={poly:0x4c5240};
  recv(B,{f0:-.06,f1:.2,hw,yt:.082,lower:false,ps:'smg',pf:.075,py:.05,chf:.13,up:[[-.06,.0295],[.2,.0295],[.2,.05,.006],[.12,.07,.012],[-.02,.082,.006],[-.06,.072,.006]]});
  B.sp([[-.05,-.004],[.045,-.004],[.045,-.008],[.2,-.008],[.2,.03],[-.05,.03]],hw-.0012,.0016,'poly');
  barrel(B,.2,.42,by,.0085);B.lz(0,by,.2,[[.012,0],[.015,.003],[.015,.035],[.0105,.04]],'gun',{},18);
  if(!stockAtt(B,-.06,.045))stockFixed(B,-.06,.078,{len:.22,h:.065,k:'poly'});
  magAt(B,.2,.006,0,()=>{const big=B.att.mag==='ext'||B.att.mag==='drum',r=big?.036:.031,L=big?.19:.165,y=-.0;
      B.lz(0,y,0,[[0,0],[r*.9,0],[r,.005],[r,L-.005],[r*.9,L],[0,L]],'poly',{},24);
      for(let i=0;i<5;i++)B.lz(0,y,.02+i*(L-.05)/4,[[r*1.005,0],[r*1.045,.002],[r*1.045,.008],[r*1.005,.01]],'dkst',{},24);
      B.lz(0,y,L,[[.012,0],[.012,.004],[0,.004]],'dkst',{},14);B.bx(0,r*.8,.03,.016,.012,.05,.003,.001,'dkst');
      if(B.att.mag==='fast')B.bx(0,y-r-.004,L*.5,.012,.008,.03,.002,.001,'org');if(B.att.mag==='hot')B.bx(-r-.0004,y,L*.5,.0012,.008,L*.8,.0004,0,'org',{E:1.6,c:OR});return .04});
  B.extra.magDir=[0,-.5,-.86];
  fit(B,{by,mf:.42,br:.0085,rail:[-.05,.13,.082],irons:[-.03,.12],lr:[.36,by,-.012],gl:[.3,-.03,0],glS:'drum',port:[.075,.05,.016]})};
/* 7 Rivet SMG: run-and-gun; skeletal frame, rivet-studded plates, vertical foregrip lug */
GUNS.rivet=B=>{const by=.048,hw=.014;B.tint={poly:0x3a3f47};
  recv(B,{f0:-.05,f1:.21,hw,yt:.072,lower:false,wf:.165,wd:.046,ps:'smg',pf:.085,py:.05,chf:.17,chy:.058});
  for(const y of[-.008,.022])B.sw([[-hw+.002,y-.004,.002],[hw-.002,y-.004,.002],[hw-.002,y+.004,.002],[-hw+.002,y+.004,.002]],-.04,.2,'dkst',{},.002,.002);
  for(const f of[-.035,.045,.13,.195])B.bx(0,.007,f,2*hw-.004,.03,.01,.002,.001,'dkst');
  B.sp([[.135,-.012],[.192,-.012],[.192,-.026,.003],[.135,-.026,.003]],hw-.001,.0015,'dkst');
  for(const s of[-1,1]){B.sp([[-.03,.036],[.2,.036],[.2,.066,.003],[-.03,.066,.003]],.0006,.0003,'gun',{},s*(hw+.0006));
    for(let i=0;i<8;i++)for(const y of[.04,.062])B.cx(s*(hw+.0014),y,-.022+i*.031,.0016,.0012,'steel',{},6)}
  hgTube(B,.21,.34,by,.0155,'gun',4,true);barrel(B,.34,.36,by,.0085);
  B.bx(0,by-.02,.27,.018,.012,.03,.003,.001,'poly');B.lz(0,0,0,[[.012,0],[.0128,.006],[.0122,.05],[.015,.054],[.015,.06],[0,.062]],'poly',{r:[PI,0,0],p:[0,by-.024,-.27],S:.8,R:.75},12);
  if(!stockAtt(B,-.05,.045))stockSkel(B,-.05,.068,{len:.22,h:.07,k:'dkst'});
  stdMag(B,.165,-.004,.03,{len:.13,d:.044,w:.02});
  fit(B,{by,mf:.36,br:.0085,rail:[-.04,.2,.072],irons:[-.03,.19],lr:[.3,by,-.016],gl:[.27,by-.06,0],glS:'vgrip',port:[.085,.05,.015]})};
/* 8 Spool SMG: spin-up; four short barrels in a rotating cluster, round canister mag */
GUNS.spool=B=>{const by=.05,hw=.016;
  recv(B,{f0:-.05,f1:.19,hw,yt:.08,wf:.15,wd:.05,st:'round',up:[[-.05,.0295],[.19,.0295],[.19,.074,.004],[.17,.08,.003],[-.03,.08,.003],[-.05,.07,.005]],ps:'smg',pf:.07,py:.054,chf:.1,chPart:'aux'});
  B.lz(0,0,0,[[0,0],[.0125,0],[.014,.003],[.014,.072],[.0125,.075],[0,.075]],'gun',{r:[-PI/2,0,0],p:[-hw-.009,.062,-.0]},16);   // spin motor housing (left)
  for(let i=0;i<5;i++)B.lz(0,0,0,[[.0141,0],[.0158,.0012],[.0158,.0045],[.0141,.0057]],'dkst',{r:[-PI/2,0,0],p:[-hw-.009,.062,-(.008+i*.013)]},16);
  B.lz(0,by,.19,[[.016,0],[.03,.003],[.031,.008],[.031,.03],[.028,.034],[.012,.034]],'gun',{},22);
  B.to('act');for(let i=0;i<4;i++){const a=i/4*TAU+PI/4,x=Math.cos(a)*.0125,y=by+Math.sin(a)*.0125;B.lz(x,y,.22,[[.0062,0],[.0062,.13],[.0072,.132],[.0072,.14],[.004,.14]],'dkst',{},12);B.lz(x,y,.355,[[.0036,0],[.0036,.006]],'bore',{},10,-1)}
  for(const f of[.23,.31])B.lz(0,by,f,[[.004,0],[.0225,.002],[.0225,.01],[.004,.012]],'nit',{},18);B.cz(0,by,.29,.004,.13,'steel',{},10);B.to('body');
  B.pv('act',.22,by,0);B.act={type:'spin'};B.pose=(M,o,P)=>{if(P.act)P.act.rotateZ(o.spin||0);if(P.aux)P.aux.position.z+=.075*Math.max((o.fire||0)*.25,o.rack||0)};
  magAt(B,.15,-.004,0,()=>{const r=B.att.mag==='ext'||B.att.mag==='drum'?.04:.034,h=.075;B.bx(0,-.008,0,.02,.016,.04,.003,.001,'dkst');
    B.lz(0,0,0,[[0,0],[r*.9,0],[r,.004],[r,h-.004],[r*.9,h],[0,h]],'poly',{r:[PI,0,0],p:[0,-.014,0]},24);for(let i=0;i<3;i++)B.lz(0,0,0,[[r*1.01,0],[r*1.05,.002],[r*1.05,.006],[r*1.01,.008]],'dkst',{r:[PI,0,0],p:[0,-.03-i*.02,0]},24);
    if(B.att.mag==='fast')B.bx(0,-.014-h-.004,0,.012,.008,.03,.002,.001,'org');if(B.att.mag==='hot')B.bx(-r-.0004,-.05,0,.0012,.05,.008,.0004,0,'org',{E:1.6,c:OR});return .09});
  if(!stockAtt(B,-.05,.045))stockSkel(B,-.05,.072,{len:.2,h:.065});
  fit(B,{by,mf:.36,br:.006,rail:[-.04,.18,.08],irons:[-.03,.17],ur:[.205,by-.031],lr:[.2,by,-.03],gl:[.15,-.06,0],glS:'mag',port:[.07,.054,.017],crown:false})};
/* 9 Brakeman LMG: belt-fed; side ammo box with visible belt, carry handle, heavy finned barrel */
GUNS.brakeman=B=>{const by=.056,hw=.022;
  recv(B,{f0:-.09,f1:.24,hw,yt:.088,wf:.1,wd:.0,st:'stamp',lo:[[-.08,-.004],[.045,-.004],[.045,-.008],[.23,-.008,.004],[.23,.03],[-.08,.03]],up:[[-.09,.0295],[.24,.0295],[.24,.082,.003],[.232,.088,.002],[-.082,.088,.002],[-.09,.08,.004]],
    ps:'big',pf:.06,py:.042,cover:true,chs:'lever',chf:.1,chy:.06,gs:'hump',ts:'web'});
  B.to('aux');B.sp([[.005,.088],[.2,.088],[.2,.098,.003],[.19,.102,.002],[.015,.102,.002],[.005,.096,.003]],hw-.002,.0016,'gun');ribs(B,.03,.18,5,.096,.004,hw-.004,'gun');B.cx(0,.094,.005,.0045,2*hw-.002,'steel');B.to('body');
  B.pv('aux',.005,.094,0);B.pose=(M,o,P)=>{if(P.act)P.act.position.z+=.075*Math.max((o.fire||0)*.25,o.rack||0);if(P.aux)P.aux.rotateX(1.15*(o.open||0))};
  B.bx(0,(by+.0952)/2,.66,.009,.0952-by,.012,.002,.001,'dkst');
  hgVent(B,.24,.34,.026,.084,.024,'gun',4);barrel(B,.34,.72,by,.0105,{fins:12,ff:.006,pitch:.013,fr:.017,fseg:12});
  B.sp([[.25,.084],[.27,.084],[.28,.122,.01],[.37,.122,.01],[.38,.084],[.4,.084],[.4,.09],[.388,.132,.012],[.262,.132,.012],[.25,.09]],.006,.0015,'poly',{S:.4});
  for(const s of[-1,1])B.cz(s*.008,by-.02,.56,.004,.2,'dkst',{},8);B.bx(0,by-.018,.46,.024,.01,.02,.003,.001,'dkst');
  if(!stockAtt(B,-.09,.05))stockLMG(B,-.09,.084,{len:.25,h:.085,k:'poly'});
  magAt(B,.1,.0,0,()=>{const w=B.att.mag==='ext'?.06:.05,h=B.att.mag==='ext'?.1:.085;
    B.bx(-hw-w/2-.004,-.02-h/2+.03,0,w,h,.11,.004,.0015,'olive',{W:.15,S:.2});B.bx(-hw-w/2-.004,.012,0,w+.004,.006,.114,.002,.001,'dkst');B.bx(-hw-w-.0045,-.02,.0,.002,.03,.05,.001,0,'dkst');
    for(let i=0;i<7;i++){const t=i/6,x=-hw-.03+t*.024,y=.018+Math.sin(t*PI*.5)*.05;B.czl(x,y,0,.0055,.05,'brass',{},10);B.lz(x,y,.025,[[.0036,0],[.0034,.003],[.0012,.0075],[0,.008]],'cop',{},8);B.bx(x,y-.004,-.012,.004,.004,.012,0,0,'dkst')}
    if(B.att.mag==='fast')B.bx(-hw-w-.01,-.02,0,.006,.012,.04,.002,.001,'org');if(B.att.mag==='hot')B.bx(-hw-w-.0048,-.04,0,.0012,.01,.09,.0004,0,'org',{E:1.6,c:OR});return .07});
  B.extra.magDir=[-.5,-.86,0];
  fit(B,{by,mf:.72,br:.0105,rail:[-.085,0,.088],optF:-.04,irons:[-.07,.66],ist:'ladder',ur:[.3,.026],lr:[.3,.06,-.024],gl:[.3,.0,0],port:[.06,.04,.022],rack:[.1,.06,-hw-.02]})};
/* 10 Furnace LMG: gets accurate as it fires; perforated shroud glows with heat, flat drum on top, sights offset left */
GUNS.furnace=B=>{const by=.052,hw=.0165,RX=-.042;
  recv(B,{f0:-.08,f1:.22,hw,yt:.076,wf:.14,wd:.0,lo:[[-.07,-.004],[.045,-.004],[.045,-.008],[.21,-.008,.004],[.21,.03],[-.07,.03]],ps:'big',pf:.07,py:.05,chs:'lever',chf:.15,chy:.058,screws:[[-.06,.068],[.2,.068]],gs:'block',ts:'square'});
  for(const s of[-1,1])B.sp([[-.05,.036],[.19,.036],[.19,.064,.003],[-.05,.064,.003]],.0011,.0004,'dkst',{},s*(hw+.0009));   // bolted side plates
  for(const f of[-.04,.05,.18])for(const y of[.04,.06])B.cxl(0,y,f,.0022,2*hw+.0042,'steel',{R:.4,lod:0},6);
  B.lz(0,by,.22,[[.012,0],[.03,.004],[.031,.01],[.031,.34],[.028,.35],[.012,.354]],'gun',{R:.5},22);
  for(let j=0;j<7;j++)for(let i=0;i<8;i++){const a=i/8*TAU+PI/8;if(Math.sin(a)>.75)continue;B.bx(Math.cos(a)*.0312,by+Math.sin(a)*.0312,.27+j*.042,.006,.006,.022,.002,0,'bore',{r:[0,0,a]})}
  B.to('glowb');for(let j=0;j<7;j++)for(let i=0;i<8;i++){const a=i/8*TAU+PI/8;if(Math.sin(a)>.75)continue;B.bx(Math.cos(a)*.0306,by+Math.sin(a)*.0306,.27+j*.042,.0045,.0045,.02,0,0,'glass',{r:[0,0,a],gc:OR})}B.to('body');
  barrel(B,.57,.66,by,.0095);B.lz(0,by,.62,[[.01,0],[.014,.004],[.014,.04],[.012,.044]],'dkst',{},16);
  B.sp([[-.06,.076],[.1,.076],[.1,.086],[-.06,.086]],.006,.001,'dkst',{},RX+.03);B.bx(RX+.015,.081,.02,.03,.006,.12,.002,.001,'dkst');
  if(!stockAtt(B,-.08,.045))stockTube(B,-.08,.072,{len:.24,h:.08});
  magAt(B,.06,.076,0,()=>{const r=B.att.mag==='ext'?.08:.07,h=.026;B.bx(0,.004,0,.026,.008,.03,.002,.001,'dkst');B.lz(0,0,0,[[0,0],[r*.9,0],[r,.004],[r,h-.005],[r*.6,h],[.012,h+.004],[0,h+.004]],'poly',{p:[0,.008,0],r:[0,0,0]},28);
    for(let i=0;i<12;i++){const a=i/12*TAU;B.bx(Math.cos(a)*r*.75,.008+h+.0005,-Math.sin(a)*r*.75,.004,.002,r*.35,0,0,'dkst',{r:[0,a+PI/2,0]})}
    if(B.att.mag==='fast')B.bx(r,.02,0,.01,.008,.012,.002,.001,'org');if(B.att.mag==='hot')B.lz(0,0,0,[[r*1.002,0],[r*1.002,.004]],'org',{p:[0,.02,0],r:[0,0,0],E:1.6,c:OR},28);return .02});
  B.extra.magDir=[0,1,0];
  fit(B,{by,mf:.66,br:.0095,rail:[-.05,.1,.086],railX:RX,optF:.03,irons:[-.045,.09],ist:'notch',ur:[.33,by-.031],lr:[.42,by,-.032],gl:[.34,by-.04,0],port:[.07,.05,.017]})};
/* 11 Trestle LMG (id anvil): heavy calibre; thick square receiver, muzzle brake block */
GUNS.anvil=B=>{const by=.058,hw=.023;B.tint={poly:0x4c5240};
  recv(B,{f0:-.09,f1:.25,hw,yt:.096,wf:.175,wd:.074,st:'slab',up:[[-.09,.0295],[.25,.0295],[.25,.09,.004],[.242,.096,.002],[-.082,.096,.002],[-.09,.088,.004]],
    ps:'big',pf:.075,py:.06,pl:.07,ph:.016,cover:true,chs:'lever',chf:.17,chy:.075,well:'flare',gs:'hump',ts:'square',ls:'skirt'});
  for(const f of[-.08,.24])for(const y of[.038,.087])B.lz(0,0,0,[[0,0],[.0042,0],[.0042,.0028],[0,.0028]],'dkst',{r:[0,0,-PI/2],p:[hw,y,-f]},6);   // hex bolts (right)
  ribs(B,-.08,.0,4,.07,.03,hw,'nit');
  B.sw([[-.024,.018,.004],[.024,.018,.004],[.024,.09,.004],[-.024,.09,.004]],.25,.45,'gun',{},.002,.003);slots(B,.27,.44,4,.054,.022,.024,.02);
  barrel(B,.45,.62,by,.013);
  B.sw([[-.024,by-.024,.004],[.024,by-.024,.004],[.024,by+.024,.004],[-.024,by+.024,.004]],.62,.7,'dkst',{},.003,.004);
  for(let i=0;i<3;i++)for(const s of[-1,1])B.bx(s*.0245,by,.635+i*.022,.002,.03,.012,.001,0,'bore',{ao:.3});B.bx(0,by+.0245,.66,.02,.002,.05,.001,0,'bore');
  if(!stockAtt(B,-.09,.05))stockBlock(B,-.09,.092,{len:.25,h:.09,k:'poly'});
  stdMag(B,.175,-.004,.02,{len:.14,curve:.006,d:.072,w:.03,k:'dkst',rr:.007});
  fit(B,{by,mf:.7,br:.013,rail:[-.08,.24,.096],irons:[-.06,.23],ist:'ladder',ur:[.37,.018],lr:[.36,.056,-.024],gl:[.36,.0,0],port:[.07,.06,.024],crown:true})};
/* 12 Tern DMR: two-shot marksman; long free-float tube, thumbhole stock */
GUNS.tern=B=>{const by=.05;B.tint={poly:0x8c7b5e};
  recv(B,{yt:.072,hw:.014,gk:'poly',st:'slab',gs:'slim',up:[[-.07,.0295],[.225,.0295],[.225,.066,.003],[.215,.072,.002],[-.02,.072,.002],[-.07,.052,.006]],slope:.05,chs:'fwd',chf:.2,chy:.058,pf:.065,py:.053,pl:.042,defl:true,well:'flush'});hgTube(B,.225,.56,by,.0205,'gun',6,true);barrel(B,.56,.74,by,.0082,{taper:.92});
  if(!stockAtt(B,-.07,.045))stockThumb(B,-.07,.068,{len:.27,h:.105});
  stdMag(B,.165,-.004,.03,{len:.1,d:.054});
  fit(B,{by,mf:.74,br:.008,rail:[-.06,.5,.072],irons:[-.035,.49],ist:'tunnel',ur:[.38,by-.0205],gl:[.36,by-.045,0],port:[.065,.053,.015],optF:.06})};
/* 13 Lathe DMR: double-tap; over-under twin barrels firing alternately, machined slab sides */
GUNS.lathe=B=>{const by=.06,by2=.034,hw=.017;
  recv(B,{hw,yt:.082,f1:.23,st:'flute',gs:'block',ts:'square',ls:'chamfer',up:[[-.07,.0295],[.23,.0295],[.23,.076,.004],[.222,.082,.002],[-.062,.082,.002],[-.07,.074,.004]],chf:.16,chy:.062,pf:.07,py:.056,cover:true,well:'flush'});
  for(const s of[-1,1]){B.sp([[.23,.016],[.5,.016,.004],[.5,.08,.004],[.23,.08]],.002,.0008,'alu',{},s*.017);
    for(let i=0;i<4;i++)B.sp([[.25+i*.062,.03,.003],[.295+i*.062,.03,.003],[.295+i*.062,.066,.003],[.25+i*.062,.066,.003]],.0006,0,'bore',{ao:.3},s*.0193)}
  B.sw([[-.016,.014,.003],[.016,.014,.003],[.016,.018],[-.016,.018]],.23,.5,'alu');B.sw([[-.016,.078],[.016,.078],[.016,.082,.003],[-.016,.082,.003]],.23,.5,'alu');
  barrel(B,.5,.7,by,.0078);barrel(B,.5,.7,by2,.0078);B.sp([[.5,by2],[.69,by2],[.69,by],[.5,by]],.004,.001,'dkst');bore(B,.7,by2,.0048);
  if(!stockAtt(B,-.07,.045))stockSlab(B,-.07,.078,{len:.26,h:.072,k:'alu'});
  stdMag(B,.165,-.004,.03,{len:.11,d:.054,k:'dkst'});
  B.so('muzzle2',.7,by2);
  fit(B,{by,mf:.7,br:.0078,rail:[-.06,.49,.082],irons:[-.035,.48],ist:'notch',ur:[.37,.014],gl:[.37,.0,0],port:[.07,.056,.018]})};
/* 14 Pike DMR: capacitor rifle; charge glow runs down a slotted barrel */
GUNS.pike=B=>{const by=.05,hw=.016;B.tint={nit:0x4a4f5c};
  recv(B,{hw,yt:.078,port:false,wf:.16,st:'round',up:[[-.07,.0295],[.225,.0295],[.225,.072,.004],[.2,.078,.003],[-.05,.078,.003],[-.07,.068,.006]],chs:'fwd',chf:.19,chy:.056,well:'sleeve',gs:'smooth',ts:'web',ls:'mold'});
  for(const y of[.012,.042])B.cz(-hw-.008,y,.1,.0085,.15,'slate',{},14);for(const y of[.012,.042])for(const f of[.03,.17])B.cz(-hw-.008,y,f,.0095,.006,'cop',{},14);
  B.sw([[-.017,by-.02,.003],[.017,by-.02,.003],[.017,by+.02,.003],[-.017,by+.02,.003]],.225,.62,'gun',{},.002,.003);
  for(const s of[-1,1])B.bx(s*.0172,by,.42,.0016,.008,.36,.001,0,'bore',{ao:.3});
  B.to('glowb');for(const s of[-1,1])B.bx(s*.0166,by,.42,.0016,.004,.35,0,0,'glass',{gc:CY});B.to('body');
  B.lz(0,by,.62,[[.012,0],[.015,.004],[.015,.02],[.009,.03]],'dkst',{},16);
  if(!stockAtt(B,-.07,.045))stockLoop(B,-.07,.074,{len:.26,h:.09});
  magAt(B,.16,-.004,0,()=>{cellMag(B,{len:.1,w:.026,d:.054});return .1});
  fit(B,{by,mf:.65,br:.009,rail:[-.06,.2,.078],irons:[-.035,.19],ist:'bar',ur:[.38,by-.02],gl:[.38,by-.045,0],crown:false})};
/* 15 Longwire SR: bolt sniper; wire-wrapped long barrel, straight bolt handle (left side, worked by the support hand) */
GUNS.longwire=B=>{const by=.052;B.tint={poly:0x3c4136};grip(B,{h:.1});tguard(B,'poly');
  B.sp([[-.37,-.06,.004],[-.32,-.05,.02],[-.1,-.004,.02],[.045,-.004],[.045,-.008],[.2,-.008],[.24,.004,.01],[.55,.012,.01],[.56,.03,.004],[.55,.046,.004],[.25,.046],[.2,.036],[-.06,.036],[-.1,.05,.02],[-.32,.074,.01],[-.37,.074,.004]],.0162,.0025,'poly');
  for(const s of[-1,1])B.sp([[-.11,.03,.008],[-.3,.06,.008],[-.3,-.02,.01],[-.14,.0,.01]],.0006,0,'bore',{ao:.3},s*.0165);
  B.sp([[-.37,-.064],[-.388,-.064],[-.388,.078,.004],[-.37,.078]],.0172,.0016,'rub');B.sp([[-.3,.074],[-.14,.06],[-.14,.072,.004],[-.3,.088,.004]],.011,.002,'nit');
  B.lz(0,by,-.06,[[0,0],[.0155,0],[.0165,.003],[.0165,.26],[.0155,.264],[0,.264]],'nit',{},20);plate(B,B.st.idx,.06,.19,.056,.0722,.0165,-1);
  B.bx(.0168,.058,.07,.0016,.014,.06,.001,0,'bore',{ao:.3});
  barrel(B,.2,.86,by,.0095,{taper:.8});for(let i=0;i<16;i++)B.lz(0,by,.27+i*.016,[[.0094,0],[.0108,.002],[.0108,.01],[.0094,.012]],'cop',{R:.3},12);
  B.lz(0,by,.256,[[.0095,0],[.0125,.002],[.0125,.012],[.0095,.014]],'dkst',{},14);B.lz(0,by,.53,[[.0095,0],[.0125,.002],[.0125,.012],[.0095,.014]],'dkst',{},14);
  B.to('act');B.lz(0,by,-.075,[[0,0],[.012,0],[.0125,.002],[.0125,.03],[0,.03]],'steel',{},14);B.cx(-.03,by,.02,.004,.04,'steel',{},10);B.lz(0,0,0,[[0,0],[.0075,.001],[.008,.01],[.0065,.016],[0,.017]],'nit',{r:[0,0,PI/2],p:[-.05,by,-.02]},12);B.to('body');
  B.pv('act',.02,by,0);B.pose=(M,o,P)=>{if(!P.act)return;const op=o.open||0,lift=Math.min(1,op*2),pull=Math.max(0,op*2-1);P.act.rotateZ(-1.05*lift);P.act.position.z+=.075*pull};
  B.so('rack',.02,by,-.05,'act');
  stdMag(B,.12,-.004,.0,{len:.065,d:.062,w:.024,k:'dkst',ribs:1});
  fit(B,{by,mf:.86,br:.0095*.8,rail:[-.05,.19,.07],rhw:.0095,optF:.06,irons:[-.04,.18],ur:null,gl:[.4,.0,0],port:[.07,.058,.017]})};
/* 16 Spindle SR: magnetic rail; open twin rails with spinning coil rings, no casing */
GUNS.spindle=B=>{const by=.052,hw=.018;B.tint={nit:0xc9c5bc,poly:0x3d4656};
  recv(B,{hw,yt:.084,port:false,ch:false,wf:.16,up:[[-.08,.0295],[.22,.0295],[.22,.08,.004],[.2,.084,.002],[-.06,.084,.002],[-.08,.072,.008]]});
  for(const s of[-1,1]){for(let i=0;i<6;i++)B.bx(s*(hw+.0028),.058,.04+i*.026,.0056,.038,.0045,.0012,.0005,'nit');B.bx(s*(hw+.0012),.058,.105,.0026,.042,.15,.001,.0005,'dkst')}   // capacitor heat-sink fins
  for(const y of[by+.017,by-.017])B.sw([[-.008,y-.0045,.002],[.008,y-.0045,.002],[.008,y+.0045,.002],[-.008,y+.0045,.002]],.22,.78,'slate',{},.002,.004);
  for(const f of[.24,.75])B.sw([[-.02,by-.03,.004],[.02,by-.03,.004],[.02,by+.03,.004],[-.02,by+.03,.004]],f-.01,f+.01,'nit',{},.002,.002);
  B.cz(0,by,.5,.0035,.5,'cop',{},8);
  B.to('act');for(let i=0;i<5;i++){const f=.3+i*.1;B.lz(0,0,0,[[.026,0],[.031,.003],[.031,.017],[.026,.02]],'dkst',{p:[0,by,-f]},20)}B.to('body');
  B.to('glowa');for(let i=0;i<5;i++){const f=.3+i*.1;B.lz(0,0,0,[[.0262,.002],[.0262,.018]],'glass',{p:[0,by,-f],gc:WH},20,-1)}B.to('body');B.glowOn.glowa='act';
  B.pv('act',.3,by,0);B.act={type:'spin'};
  if(!stockAtt(B,-.08,.045))stockSkel(B,-.08,.078,{len:.25,h:.09});
  magAt(B,.16,-.004,0,()=>{cellMag(B,{len:.09,w:.026,d:.056,gc:WH});return .09});
  B.to('act');B.extra.spinAxis=[0,0,1];B.to('body');
  fit(B,{by,mf:.78,br:.006,rail:[-.07,.21,.084],optF:.07,irons:[-.06,.2],ur:null,gl:[.25,by-.05,0],crown:false})};
/* 17 Heron SR: semi-auto sniper; tall thin skeleton stock, long slim receiver */
GUNS.heron=B=>{const by=.05,hw=.0125;B.tint={poly:0xcfcac0};
  recv(B,{f0:-.08,f1:.3,hw,yt:.068,wf:.2,st:'tube',rr:.016,chf:.15,chy:.052,pf:.1,py:.054,pl:.042,well:'flare',gs:'slim',ts:'bow'});
  hgTube(B,.3,.56,by,.016,'gun',5,true);barrel(B,.56,.84,by,.0078,{taper:.9});
  if(!stockAtt(B,-.08,.04))stockPrec(B,-.08,.064,{len:.29,h:.11,k:'poly'});
  stdMag(B,.2,-.004,.04,{len:.11,d:.056,curve:.006});
  fit(B,{by,mf:.84,br:.0078,rail:[-.07,.29,.068],optF:.08,irons:[-.06,.28],ist:'notch',ur:[.42,by-.016],gl:[.42,by-.04,0],port:[.1,.054,.017]})};
/* ---- shotguns ---- */
function shell(B,f,y,x,L,r,k){B.cz(x||0,y,f+L*.15,r*1.12,L*.3,'brass',{},12);B.cz(x||0,y,f+L*.65,r,L*.7,k||'red',{R:.5},12);B.cz(x||0,y,f,r*1.15,.002,'brass',{},12)}
/* 18 Bramble SG: pump; tube mag under the barrel, ribbed pump slide */
GUNS.bramble=B=>{const by=.054,ty=.027,hw=.0165;B.tint={poly:0x5a3a2a};
  recv(B,{f0:-.065,f1:.17,hw,yt:.075,ch:false,st:'round',ps:'sg',gs:'wood',ts:'bow',pf:.085,py:.05,lo:[[-.055,-.004],[.045,-.004],[.045,-.008],[.165,-.008,.004],[.165,.03],[-.055,.03]],up:[[-.065,.0295],[.17,.0295],[.17,.07,.003],[.162,.075,.002],[-.04,.075,.002],[-.065,.062,.006]]});
  B.bx(0,-.0085,.11,.02,.0012,.06,0,0,'bore',{ao:.3});B.bx(0,-.0079,.112,.014,.0008,.046,0,0,'steel',{R:.35});   // loading port + lifter
  barrel(B,.17,.66,by,.0112);B.lz(0,ty,.17,[[.0098,0],[.0098,.4],[.0108,.402],[.0108,.42],[.006,.424]],'dkst',{},16);B.sw([[-.004,ty+.008],[.004,ty+.008],[.004,by-.009],[-.004,by-.009]],.5,.53,'dkst');
  B.to('act');B.sw([[-.019,ty-.016,.006],[.019,ty-.016,.006],[.02,ty+.012,.004],[.012,ty+.02,.003],[-.012,ty+.02,.003],[-.02,ty+.012,.004]],.26,.42,'poly',{S:.3},.004,.004);
  for(let i=0;i<9;i++)B.sw([[-.0205,ty-.012],[.0205,ty-.012],[.0205,ty+.006],[-.0205,ty+.006]],.275+i*.016,.282+i*.016,'poly',{ao:.85});
  for(const s of[-1,1])B.sw([[s*.0035-.0015,ty+.017],[s*.0035+.0015,ty+.017],[s*.0035+.0015,ty+.022],[s*.0035-.0015,ty+.022]],.17,.27,'steel');B.to('body');
  B.pv('act',.3,ty,0);B.pose=(M,o,P)=>{if(P.act)P.act.position.z+=.075*Math.max(o.pump||0,o.rack||0)};
  B.so('rack',.34,ty-.02,0,'act');
  if(!stockAtt(B,-.065,.045))stockWood(B,-.065,.07,{len:.27,h:.08,k:'poly'});
  B.sw([[-.0042,.0812],[.0042,.0812],[.0042,.0832,.001],[-.0042,.0832,.001]],.16,.62,'dkst',{},.002,.002);for(let i=0;i<10;i++)B.bx(0,.073,.19+i*.046,.0036,.017,.008,0,0,'dkst');   // vent rib (carries the bead)
  magAt(B,.11,-.01,0,()=>{shell(B,-.035,-.006,0,.07,.0095);return .02});B.extra.magDir=[0,1,0];B.extra.hideMag=true;
  fit(B,{by,mf:.66,br:.0112,rail:[-.05,.16,.075],irons:[-.03,.6],ist:'bead',ur:null,lr:[.12,.05,-.0165],gl:[.34,ty-.025,0],glS:'pump',port:[.085,.05,.017]});
  if(B.att.under){underAtt(B,B.att.under,.34,ty-.016);B.glS=B.att.under}};
/* 19 Scatterjack SG: drum-fed auto shotgun; flat round drum, short wide barrel */
GUNS.scatterjack=B=>{const by=.056,hw=.021;
  recv(B,{f0:-.07,f1:.21,hw,yt:.088,wf:.16,wd:.07,st:'stamp',ps:'sg',gs:'hump',ts:'square',ls:'skirt',pf:.075,py:.056,chs:'fwd',chf:.18,chy:.064,well:'flare',up:[[-.07,.0295],[.21,.0295],[.21,.082,.004],[.2,.088,.002],[-.05,.088,.002],[-.07,.075,.006]]});
  hgVent(B,.21,.38,.022,.088,.023,'gun',5);barrel(B,.38,.48,by,.0135);B.lz(0,by,.44,[[.014,0],[.0165,.004],[.0165,.04],[.015,.044]],'dkst',{},18);
  if(!stockAtt(B,-.07,.05))stockBox(B,-.07,.084,{len:.24,h:.085});
  magAt(B,.16,-.004,0,()=>{const r=B.att.mag==='ext'?.072:.064,w=.042,y=-.016-r;B.bx(0,-.012,0,.03,.03,.06,.003,.001,'dkst');
    B.lz(0,0,0,[[0,0],[r*.92,0],[r,.005],[r,w-.005],[r*.92,w],[0,w]],'poly',{r:[0,0,-PI/2],p:[-w/2,y,0]},28);
    B.lz(0,0,0,[[0,0],[.022,0],[.022,.004],[.012,.006],[0,.006]],'dkst',{r:[0,0,-PI/2],p:[w/2,y,0]},18);B.lz(0,0,0,[[0,0],[.022,0],[.022,.004],[0,.004]],'dkst',{r:[0,0,PI/2],p:[-w/2,y,0]},18);
    for(let i=0;i<8;i++){const a=i/8*TAU;B.bx(0,y+Math.sin(a)*r*.99,Math.cos(a)*r*.99,w+.002,.012,.004,.001,0,'dkst',{r:[a,0,0]})}
    if(B.att.mag==='fast')B.bx(0,y-r-.004,0,.012,.008,.03,.002,.001,'org');if(B.att.mag==='hot')B.bx(-w/2-.0004,y,0,.0012,.01,r*1.4,.0004,0,'org',{E:1.6,c:OR});return .1});
  fit(B,{by,mf:.48,br:.0135,rail:[-.06,.2,.088],irons:[-.04,.19],ist:'ghost',ur:[.3,.022],lr:[.3,.056,-.023],gl:[.3,.0,0],port:[.07,.055,.022]})};
/* 20 Clinch SG: break-action double; side-by-side barrels, hinge opens on reload */
GUNS.clinch=B=>{const by=.046,hw=.02;B.tint={poly:0x5a3a2a};grip(B,{h:.1,st:'wood'});tguard(B,'nit',0,'bow');
  B.sp([[-.05,-.004],[.045,-.004],[.045,-.008],[.105,-.008,.003],[.11,.0],[.11,.066,.004],[.1,.07],[-.03,.07,.004],[-.05,.058,.006]],hw,.0024,'nit');
  B.cy(0,.072,-.02,.006,.006,'steel',{},10);B.sp([[-.02,.074],[.03,.077,.002],[.03,.081,.002],[-.02,.078]],.003,.001,'steel',{},.003);plate(B,B.st.idx,-.04,.06,.024,.0365,hw,-1,'nit');pin(B,.105,.008,hw,.004);
  B.to('act');for(const s of[-1,1])B.lz(0,0,0,[[0,0],[.0105,0],[.0105,.448],[.0098,.45],[0,.45]],'dkst',{p:[s*.0105,by,-.11]},16);
  for(const s of[-1,1]){B.lz(0,0,0,[[.0072,0],[.0072,.012]],'bore',{p:[s*.0105,by,-.548]},12,-1)}
  B.sw([[-.004,by+.009],[.004,by+.009],[.003,by+.013,.001],[-.003,by+.013,.001]],.11,.55,'dkst');B.sw([[-.018,by-.02,.006],[.018,by-.02,.006],[.019,by-.006],[-.019,by-.006]],.12,.33,'poly',{},.004,.006);
  B.sw([[-.021,.008],[.021,.008],[.021,.06],[-.021,.06]],.11,.13,'nit',{},0,.002);B.to('body');
  B.pv('act',.105,.008,0);B.pose=(M,o,P)=>{if(P.act)P.act.rotateX(-.55*(o.open||0))};
  B.to('mag');for(const s of[-1,1])shell(B,.112,by,s*.0105,.065,.0092);B.to('body');B.pv('mag',.115,by,0);B.glowOn.mag='act';B.extra.magDir=[0,.2,.98];
  B.so('muzzle2',.56,by,-.0105,'act');B.so('magGrab',.105,by-.008,0,'mag');
  if(!stockAtt(B,-.05,.04))stockWood(B,-.05,.066,{len:.27,h:.085,drop:.016,k:'poly'});
  fit(B,{by,mf:.56,br:.0105,rail:[-.04,.1,.07],irons:[-.03,.095],ist:'bead',crown:false,lr:[.25,by-.012,-.021],gl:[.24,by-.03,0],port:[.115,by,.0]});
  B.sock.muzzle.position.x=.0105;B.sock.muzzle.userData.part='act'};
/* ---- pistols (Ember-12 metrics: grip web at the origin, bore .033) ---- */
function pframe(B,o){const k=o.k||'poly',hw=o.hw||.0128;grip(B,{h:o.gh||.1,k});tguard(B,k,o.gf);
  B.sp(o.fr||[[-.034,-.004],[.045,-.004],[.045,-.008],[.13,-.008,.003],[.15,.0,.003],[.15,.017],[-.034,.017]],hw,.0018,k);return hw}
function pmag(B,o){return magAt(B,.006,-.004,-.13,()=>{const L=boxMag(B,{len:o.len||.105,w:o.w||.019,d:o.d||.034,k:o.k||'dkst',ribs:0,rr:.004});return L})}
/* 22 Mallet-6: heavy revolver; long top strap, chunky cylinder */
GUNS.mallet6=B=>{const by=.036,hw=.013,cy=.022;grip(B,{h:.098,k:'poly'});tguard(B,'nit');
  B.sp([[-.034,-.004],[.045,-.004],[.045,-.008],[.09,-.008,.003],[.095,.0],[.095,.02],[.1,.026],[.1,.05,.003],[.0,.054,.004],[-.025,.05,.006],[-.034,.03,.008]],hw,.0018,'nit');
  B.bx(0,.022,.052,2*hw+.002,.04,.05,0,0,'bore',{ao:.25});
  B.sp([[.09,.04],[.25,.04],[.25,.056,.003],[.24,.058,.002],[.09,.058]],.0085,.0014,'nit');B.lz(0,by,.09,[[0,0],[.0095,0],[.0095,.16],[0,.16]],'dkst',{},16);
  B.sp([[.1,.016],[.25,.016,.004],[.25,.036],[.1,.036]],.0078,.0016,'nit');bore(B,.25,by,.0058);ribs(B,.11,.24,7,.026,.006,.0078,'nit');
  B.to('mag');B.lz(0,cy,.03,[[0,0],[.019,0],[.021,.004],[.021,.041],[.019,.045],[0,.045]],'steel',{R:.32},24);
  for(let i=0;i<6;i++){const a=i/6*TAU+PI/6;B.bx(Math.cos(a)*.0205,cy+Math.sin(a)*.0205,.0525,.005,.005,.026,.002,0,'dkst',{r:[0,0,a]});const b=a-PI/6;B.cz(Math.cos(b)*.0135,cy+Math.sin(b)*.0135,.0285,.0055,.002,'brass',{},10)}
  B.to('body');B.pv('mag',.05,cy,0);B.pose=(M,o,P)=>{if(P.mag){P.mag.rotateZ(o.spin||0);const k=o.open||0;P.mag.position.x-=.032*k;P.mag.position.y-=.012*k}if(P.act)P.act.rotateX(-.45*(o.fire||0))};
  B.extra.magDir=[-1,0,0];B.so('magGrab',.05,cy-.02,-.0,'mag');
  B.to('act');B.sp([[-.03,.034],[-.012,.034],[-.012,.05],[-.03,.062,.003],[-.04,.062,.002],[-.036,.05]],.0035,.0008,'steel');B.to('body');B.pv('act',-.016,.036,0);
  B.sight=psights(B,-.0,.235,.058);
  fit(B,{by,mf:.25,br:.0095,crown:false,lr:[.17,.012,-.0085],gl:[.0,-.05,0],glS:'cup',port:[.05,cy,.0]});if(B.att.optic)B.sight=optic(B,'x1p',.06,.058)};
/* 23 Flicker MP: machine pistol; extended mag, folding front grip nub */
GUNS.flicker=B=>{const by=.033;const hw=pframe(B,{fr:[[-.034,-.004],[.045,-.004],[.045,-.008],[.16,-.008,.003],[.17,.0,.003],[.17,.017],[-.034,.017]]});
  B.sp([[.12,-.008],[.135,-.008],[.15,-.035,.005],[.143,-.04,.004],[.126,-.016]],.007,.0015,'poly',{S:.6});
  B.to('act');B.sw([[-.0135,.016,.002],[.0135,.016,.002],[.0135,.044,.004],[.008,.052,.004],[-.008,.052,.004],[-.0135,.044,.004]],-.04,.19,'nit',{},.002,.003);ribs(B,-.035,-.005,6,.034,.016,.0135,'nit');
  for(let i=0;i<3;i++)B.bx(0,.052,.16+i*.009,.008,.002,.005,0,0,'bore');plate(B,B.st.idx,.02,.13,.024,.0378,.0135,-1);B.to('body');
  B.pv('act',.05,.034,0);B.act={type:'slide',d:.03,fk:1};B.so('rack',-.02,.034,-.016,'act');
  B.bx(.0137,.036,.06,.0014,.01,.035,.001,0,'bore',{ao:.3});
  pmag(B,{len:B.att.mag==='ext'?.11:.155,w:.019});
  B.sight=psights(B,-.028,.175,.052);B.lz(0,by,.19,[[.006,0],[.006,.01]],'dkst',{},12);
  fit(B,{by,mf:.2,br:.0062,lr:[.13,.004,-.0128],gl:[.135,-.03,0],glS:'nub',port:[.06,.04,.015]});if(B.att.optic)B.sight=optic(B,'x1p',.07,.052)};
/* 24 Tack-2: heavy semi pistol; squared slide, big ported muzzle */
GUNS.tack2=B=>{const by=.035;const hw=pframe(B,{hw:.0145,fr:[[-.034,-.004],[.045,-.004],[.045,-.008],[.14,-.008],[.16,.0],[.16,.018],[-.034,.018]]});
  B.to('act');B.sw([[-.0155,.017],[.0155,.017],[.0155,.055,.0012],[-.0155,.055,.0012]],-.042,.16,'nit',{},.0015,.0015);ribs(B,-.036,.0,7,.036,.02,.0155,'nit');ribs(B,.11,.15,4,.036,.02,.0155,'nit');
  B.bx(.0157,.042,.06,.0014,.012,.038,.001,0,'bore',{ao:.3});plate(B,B.st.idx,.005,.105,.026,.0385,.0155,-1);B.to('body');
  B.pv('act',.05,.035,0);B.act={type:'slide',d:.028,fk:1};B.so('rack',-.02,.036,-.018,'act');
  B.sw([[-.016,.012,.003],[.016,.012,.003],[.016,.058,.003],[-.016,.058,.003]],.16,.205,'dkst',{},.002,.003);for(let i=0;i<3;i++){B.bx(0,.0585,.17+i*.011,.02,.002,.006,0,0,'bore');for(const s of[-1,1])B.bx(s*.0162,.04,.17+i*.011,.002,.02,.006,0,0,'bore')}
  pmag(B,{len:.105,w:.021,d:.036});B.sight=psights(B,-.032,.195,.0585);
  fit(B,{by,mf:.205,br:.009,lr:[.11,.004,-.0145],gl:[.0,-.05,0],glS:'cup',port:[.06,.042,.016]});if(B.att.optic)B.sight=optic(B,'x1p',.05,.055)};
/* 25 Glint-E: energy pistol; glowing cell window, prongs at the muzzle, no casings */
GUNS.glint=B=>{const by=.034;B.tint={poly:0xd2cdc3,nit:0x3d4656};const hw=pframe(B,{k:'poly'});
  B.sw([[-.0135,.016,.003],[.0135,.016,.003],[.0135,.042,.006],[.006,.052,.004],[-.006,.052,.004],[-.0135,.042,.006]],-.04,.15,'nit',{},.003,.004);
  B.bx(-.0137,.033,.05,.0014,.012,.08,.001,0,'glass');B.to('glowb');B.bx(-.0133,.033,.05,.0012,.009,.075,0,0,'glass',{gc:CY});B.bx(.0133,.033,.05,.0012,.009,.075,0,0,'glass',{gc:CY});B.to('body');
  for(const s of[-1,1]){B.sp([[.15,.022],[.2,.026,.003],[.205,.03,.002],[.16,.036]],.003,.001,'steel',{r:[0,0,0]},s*.008)}B.cz(0,by,.17,.004,.04,'cop',{},10);
  B.to('act');B.bx(0,.054,-.02,.014,.004,.03,.002,.001,'nit');B.to('body');B.pv('act',-.02,.054,0);B.act={type:'slide',d:.006,fk:1};
  magAt(B,.006,-.004,-.13,()=>{cellMag(B,{len:.1,w:.018,d:.032});return .1});
  B.sight=psights(B,-.03,.14,.052);
  fit(B,{by,mf:.205,br:.006,crown:false,lr:[.11,.004,-.0128],gl:[.0,-.05,0],glS:'cup'});if(B.att.optic)B.sight=optic(B,'x1p',.05,.052)};
/* 26 Stub-2: double-barrel coach pistol; stacked stubby barrels, top lever */
GUNS.stub2=B=>{const by=.044,by2=.022;B.tint={poly:0x5a3a2a};grip(B,{h:.098,k:'poly'});tguard(B,'nit');
  B.sp([[-.034,-.004],[.045,-.004],[.045,-.008],[.06,-.008,.003],[.065,.0],[.065,.058,.003],[-.01,.058,.004],[-.034,.03,.008]],.0135,.0018,'nit');
  B.sp([[-.012,.058],[.02,.062,.002],[.02,.066,.002],[-.012,.063]],.0025,.0008,'steel',{},.004);pin(B,.063,.004,.0135,.0035);
  B.to('act');for(const y of[by,by2]){B.lz(0,y,.065,[[0,0],[.0115,0],[.0115,.12],[.0108,.122],[0,.122]],'dkst',{},16);B.lz(0,y,.175,[[.0078,0],[.0078,.012]],'bore',{},12,-1)}
  B.sw([[-.0042,by2+.008],[.0042,by2+.008],[.0042,by-.008],[-.0042,by-.008]],.065,.185,'dkst');B.sw([[-.012,by2-.012,.004],[.012,by2-.012,.004],[.012,by2-.004],[-.012,by2-.004]],.065,.14,'poly',{},.003,.004);
  B.sw([[-.0025,by+.011],[.0025,by+.011],[.0018,by+.014,.001],[-.0018,by+.014,.001]],.07,.18,'dkst');B.to('body');
  B.pv('act',.063,.004,0);B.pose=(M,o,P)=>{if(P.act)P.act.rotateX(-.6*(o.open||0))};
  B.to('mag');for(const y of[by,by2])shell(B,.067,y,0,.055,.0085);B.to('body');B.pv('mag',.07,by,0);B.glowOn.mag='act';B.extra.magDir=[0,.2,.98];
  B.sight=new V3(0,by+.0125,-.07);B.so('magGrab',.06,by2-.006,0,'mag');B.so('muzzle2',.187,by2,0,'act');
  fit(B,{by,mf:.187,br:.0115,crown:false,lr:[.11,by2-.012,-.012],gl:[.0,-.05,0],glS:'cup',port:[.07,by,0]});B.sock.muzzle.userData.part='act'};
/* ---- anti-frame launchers (shoulder hold: trigger hand on the grip, support hand on the front grip) ---- */
function fgrip(B,f,y){B.bx(0,y-.004,f,.02,.01,.04,.003,.001,'dkst');B.lz(0,0,0,[[.013,0],[.014,.008],[.0132,.07],[.016,.074],[.016,.082],[0,.084]],'poly',{r:[PI,0,0],p:[0,y-.008,-f],S:.8,R:.75},14)}
/* 27 Cudgel: rangefinder airburst launcher; fat revolving cylinder, range readout on the sight */
GUNS.cudgel=B=>{const by=.07,cy=.052;B.tint={poly:0x4c5240};grip(B,{h:.1,k:'poly'});tguard(B,'nit');
  B.sp([[-.06,-.004],[.045,-.004],[.045,-.008],[.06,-.008],[.06,.03],[-.06,.03]],.018,.002,'nit');
  for(const s of[-1,1])B.sp([[.0,.0],[.2,.0],[.2,.03],[.0,.03]],.003,.001,'nit',{},s*.06);
  B.lz(0,by,.2,[[.018,0],[.03,.004],[.031,.012],[.031,.26],[.034,.264],[.034,.28],[.026,.284]],'gun',{},22);bore(B,.484,by,.024);
  B.sw([[-.012,.112],[.012,.112],[.012,.122,.003],[-.012,.122,.003]],-.02,.2,'nit');for(const f of[0,.19]){B.lz(0,cy,f-.008,[[.05,0],[.063,0],[.066,.003],[.066,.013],[.063,.016],[.05,.016]],'nit',{},24);B.sw([[-.03,.0],[.03,.0],[.024,.02,.004],[-.024,.02,.004]],f-.008,f+.008,'nit',{},.001,.001)}
  B.to('mag');B.lz(0,cy,.005,[[0,0],[.052,0],[.056,.006],[.056,.17],[.052,.176],[0,.176]],'poly',{},24);
  for(let i=0;i<6;i++){const a=i/6*TAU;B.bx(Math.cos(a)*.0565,cy+Math.sin(a)*.0565,.093,.006,.012,.15,.002,0,'dkst',{r:[0,0,a]});const b=a+PI/6;B.cz(Math.cos(b)*.034,cy+Math.sin(b)*.034,.004,.016,.004,'brass',{},12)}
  B.to('body');B.pv('mag',.09,cy,0);B.pose=(M,o,P)=>{if(P.mag){P.mag.rotateZ(o.spin||0);const k=o.open||0;P.mag.position.x-=.07*k;P.mag.position.y-=.02*k}};B.extra.magDir=[-1,0,0];B.so('magGrab',.09,cy-.04,0,'mag');
  // rangefinder sight box with readout (left side, glow)
  B.sw([[-.05,.122],[-.02,.122],[-.02,.155,.004],[-.05,.155,.004]],-.01,.08,'nit',{},.003,.003);B.bx(-.035,.139,.085,.026,.024,.004,.002,0,'glass');
  B.at(0,0,0,-.035);psights(B,-.004,.076,.155);B.at(null);   // notch + post on the box top: the sight line passes over the box
  B.to('glowb');B.bx(-.0505,.142,.03,.001,.012,.04,0,0,'glass',{gc:0x8dff9a});B.bx(-.035,.139,-.0115,.02,.012,.001,0,0,'glass',{gc:0xff8a3a});B.to('body');
  if(!stockAtt(B,-.06,.02))stockSkel(B,-.06,.03,{len:.22,h:.075,k:'dkst'});fgrip(B,.33,by-.031);
  fit(B,{by,mf:.484,br:.026,rail:[.0,.17,.122],optF:.08,crown:false,gl:[.33,by-.09,0],glS:'vgrip',sight:new V3(-.035,.1595,.004)})};
/* 28 Lance: shoulder rocket tube; boxy sight block, rear blast cone */
GUNS.lance=B=>{const ty=.085,r=.042;B.tint={poly:0x4c5240};grip(B,{h:.1,k:'poly'});tguard(B,'nit');
  B.sp([[-.05,-.004],[.12,-.004],[.12,ty-r+.002],[-.05,ty-r+.002]],.014,.002,'nit');
  B.lz(0,ty,-.36,[[r*1.6,0],[r*1.75,.004],[r*1.1,.07],[r,.08],[r,.78],[r*1.08,.784],[r*1.08,.8],[r*.96,.804]],'olive',{R:.6},26);
  for(const f of[-.2,.1,.36])B.lz(0,ty,f,[[r*1.01,0],[r*1.05,.003],[r*1.05,.016],[r*1.01,.019]],'dkst',{},26);plate(B,32,-.15,.1,ty-.011,ty+.02,r*.97,1,'olive');
  B.lz(0,ty,.43,[[r*.94,0],[r*.94,.012]],'bore',{},22,-1);B.lz(0,ty,-.36,[[r*1.55,0],[r*.98,.07]],'bore',{},22,-1);
  B.sw([[-.075,ty-.02],[-.04,ty-.02],[-.04,ty+.04,.004],[-.075,ty+.04,.004]],-.02,.09,'nit',{},.003,.004);B.bx(-.0575,ty+.01,.092,.03,.05,.004,.002,0,'glass');B.bx(-.0575,ty+.01,-.022,.03,.05,.004,.002,0,'glass');
  B.sw([[-.04,ty-.01],[-.03,ty-.01],[-.03,ty+.01],[-.04,ty+.01]],.0,.07,'dkst');
  B.to('mag');B.lz(0,ty,.38,[[.0,0],[r*.85,.0],[r*.85,.05],[r*.7,.09],[r*.35,.13],[.004,.145]],'olive',{c:0x6a6f58},22);B.lz(0,ty,.37,[[r*.86,0],[r*.86,.012]],'red',{},22);B.to('body');
  B.pv('mag',.4,ty,0);B.extra.magDir=[0,0,-1];B.so('magGrab',.48,ty-.03,0,'mag');
  if(!stockAtt(B,-.05,.02))B.sp([[-.05,ty-r],[-.14,ty-r-.004,.006],[-.14,ty-r-.018,.004],[-.05,ty-r-.02]],.012,.002,'rub');fgrip(B,.2,ty-r);
  B.sw([[-.008,ty+r-.012],[.008,ty+r-.012],[.008,ty+r+.001],[-.008,ty+r+.001]],.07,.43,'nit',{},.002,.002);   // rail spine on the tube
  fit(B,{by:ty,mf:.44,br:r*.9,rail:[.07,.43,ty+r],irons:[.12,.4],optF:.24,crown:false,gl:[.2,ty-r-.06,0],glS:'vgrip'})};
/* 29 Tine-3: spike driver; long rail with a spike visible in the breech, piston housing */
GUNS.tine3=B=>{const by=.06;B.tint={poly:0x3a3f47};recv(B,{f0:-.12,f1:.12,hw:.018,yt:.08,ch:false,port:false,wf:.0,wd:0,lo:[[-.11,-.004],[.045,-.004],[.045,-.008],[.11,-.008],[.11,.03],[-.11,.03]],
    up:[[-.12,.0295],[.12,.0295],[.12,.08,.004],[-.12,.08,.004]]});
  B.lz(0,.098,-.15,[[0,0],[.024,0],[.027,.004],[.027,.26],[.024,.264],[0,.264]],'slate',{},20);for(const f of[-.1,0,.09])B.lz(0,.098,f,[[.0272,0],[.03,.003],[.03,.012],[.0272,.015]],'dkst',{},20);
  for(const s of[-1,1])B.sw([[s*.012-.003,by-.016],[s*.012+.003,by-.016],[s*.012+.003,by+.016],[s*.012-.003,by+.016]],.12,.64,'dkst',{},.002,.004);
  B.sw([[-.015,by-.02],[.015,by-.02],[.015,by-.016],[-.015,by-.016]],.12,.64,'dkst');for(const f of[.25,.4,.55])B.sw([[-.017,by-.022,.003],[.017,by-.022,.003],[.017,by+.022,.003],[-.017,by+.022,.003]],f-.008,f+.008,'nit');
  B.to('act');B.cz(0,.098,.05,.006,.3,'steel',{},10);B.cz(0,by,.115,.012,.012,'dkst',{},14);B.bx(0,.08,.115,.01,.03,.008,.002,0,'dkst');B.to('body');B.pv('act',.115,by,0);B.act={type:'slide',d:.06,fk:1};
  B.to('mag');B.cz(0,by,.25,.0045,.24,'steel',{R:.3},10);B.lz(0,by,.37,[[.0045,0],[.0005,.03]],'steel',{},10);B.cz(0,by,.14,.008,.012,'cop',{},12);B.to('body');B.pv('mag',.25,by,0);B.extra.magDir=[0,1,0];
  if(!stockAtt(B,-.12,.04))stockFixed(B,-.12,.076,{len:.22,h:.08});fgrip(B,.33,by-.022);
  fit(B,{by,mf:.64,br:.008,rail:[-.1,.1,.125],optF:.0,irons:[-.09,.09],crown:false,gl:[.33,by-.08,0],glS:'vgrip'})};
/* 30 Pinwheel: cluster launcher; twin stacked tubes, ring of bomblet pods around the muzzle */
GUNS.pinwheel=B=>{const y1=.052,y2=.112,r=.026;grip(B,{h:.1,k:'poly'});tguard(B,'nit');
  B.sp([[-.08,-.004],[.045,-.004],[.045,-.008],[.12,-.008],[.12,.03],[-.08,.03]],.016,.002,'nit');
  for(const y of[y1,y2]){B.lz(0,y,-.08,[[r*.9,0],[r,.004],[r,.5],[r*1.08,.504],[r*1.08,.52],[r*.95,.524]],'gun',{},22);B.lz(0,y,.432,[[r*.9,0],[r*.9,.012]],'bore',{},18,-1)}
  B.sw([[-.006,y1+r-.004],[.006,y1+r-.004],[.006,y2-r+.004],[-.006,y2-r+.004]],-.06,.42,'nit');
  B.lz(0,(y1+y2)/2,.37,[[.065,0],[.07,.004],[.07,.03],[.065,.034]],'dkst',{},28,-1);B.lz(0,(y1+y2)/2,.37,[[.07,0],[.074,.004],[.074,.03],[.07,.034]],'dkst',{},28);
  for(let i=0;i<8;i++){const a=i/8*TAU,x=Math.cos(a)*.08,y=(y1+y2)/2+Math.sin(a)*.08;B.lz(x,y,.355,[[0,0],[.011,.004],[.012,.03],[.008,.046],[0,.05]],'olive',{},12);B.cz(x,y,.405,.006,.006,'org',{},10);B.bx(x*.9,y-(y1+y2)/2*0+((y1+y2)/2)*0+(y-(y1+y2)/2)*-.1,.385,.004,.004,.02,0,0,'dkst')}
  B.to('mag');for(const y of[y1,y2]){B.lz(0,y,-.12,[[0,0],[r*.98,0],[r*.98,.04],[0,.04]],'olive',{},18);B.cz(0,y,-.125,r*.6,.01,'dkst',{},14)}B.sw([[-.008,y1],[.008,y1],[.008,y2],[-.008,y2]],-.12,-.08,'dkst');B.to('body');
  B.pv('mag',-.1,(y1+y2)/2,0);B.extra.magDir=[0,0,1];B.so('magGrab',-.11,y1-.02,0,'mag');
  if(!stockAtt(B,-.12,.04))stockSkel(B,-.12,.08,{len:.18,h:.07,k:'dkst'});fgrip(B,.25,y1-r);
  fit(B,{by:y1,mf:.44,br:r*.9,rail:[.0,.3,y2+r],optF:.15,irons:[.02,.3],crown:false,gl:[.25,y1-r-.06,0],glS:'vgrip'})};
/*@@END-GUNS@@*/

/* ---------------------------------------------------------------- shared materials + atlases */
const R={mat:null,glow:null,ret:null};
const names=()=>(WB.weapons&&WB.weapons.list||[]).map(w=>w.name);
// marking atlas: 32 rows of 512x64; row i (1..30) = the gun's name + fictional maker line, 31 = maker, 32 = hazard stripes
function markAtlas(){return WB.T.once('ars-marks',()=>{const FN='"Chakra Petch","Rajdhani","Arial Narrow",sans-serif',L=names();
  const c=WB.T.canvas(512,2048,(x)=>{x.clearRect(0,0,512,2048);const row=(i,f)=>{x.save();x.translate(0,2048-i*64);f();x.restore()};
    for(let i=1;i<=30;i++)row(i,()=>{const nm=(L[i]||'').toUpperCase();x.fillStyle='rgb(182,180,184)';x.textBaseline='middle';x.font='600 40px '+FN;x.fillText(nm,6,32);
      const w=Math.min(330,x.measureText(nm).width);x.fillRect(w+18,10,2,44);x.font='500 15px '+FN;x.fillText('WB ARMATURE',w+28,21);x.fillText('SER '+(3170+i*137)+'-'+(i*7%10),w+28,43)});
    row(31,()=>{x.fillStyle='rgb(182,180,184)';x.font='600 30px '+FN;x.textBaseline='middle';x.fillText('WB ARMATURE · S7P',8,32)});
    row(32,()=>{for(let i=0;i<16;i++){x.fillStyle=i%2?'rgb(30,28,30)':'rgb(214,120,40)';x.beginPath();x.moveTo(i*32,64);x.lineTo(i*32+32,64);x.lineTo(i*32+64,0);x.lineTo(i*32+32,0);x.fill()}})});
  return WB.T.tex(c,{srgb:true,wrap:false})})}
// reticle atlas 4x2 cells of 64 px: dot, ring, chev, post, cross, beam. Additive: black = clear
const CELLS={dot:0,ring:1,chev:2,post:3,cross:4,beam:5};
function retAtlas(){return WB.T.once('ars-ret',()=>WB.T.tex(WB.T.canvas(256,128,(x)=>{x.fillStyle='#000';x.fillRect(0,0,256,128);
  const cell=(i,f)=>{x.save();x.translate((i%4)*64,Math.floor(i/4)*64);x.beginPath();x.rect(0,0,64,64);x.clip();
    if(i<5){const g=x.createRadialGradient(32,32,10,32,32,34);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(.8,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(30,60,90,.6)');x.fillStyle=g;x.fillRect(0,0,64,64)}
    x.translate(32,32);f();x.restore()};
  const red='rgb(255,58,40)',glow=(c,b)=>{x.shadowColor=c;x.shadowBlur=b};
  cell(0,()=>{glow(red,4);x.fillStyle=red;x.beginPath();x.arc(0,0,2.2,0,TAU);x.fill()});
  cell(1,()=>{glow(red,3);x.strokeStyle=red;x.lineWidth=1.6;x.beginPath();x.arc(0,0,13,0,TAU);x.stroke();x.fillStyle=red;x.beginPath();x.arc(0,0,1.8,0,TAU);x.fill();for(const a of[0,PI/2,PI,PI*1.5])x.fillRect(Math.cos(a)*15-1,Math.sin(a)*15-1,2,2)});
  cell(2,()=>{glow(red,3);x.strokeStyle=red;x.lineWidth=2;x.beginPath();x.moveTo(-7,6);x.lineTo(0,0);x.lineTo(7,6);x.stroke();x.lineWidth=1;x.beginPath();x.moveTo(0,10);x.lineTo(0,20);x.stroke()});
  cell(3,()=>{glow('rgb(255,140,40)',3);x.fillStyle='rgb(255,150,60)';x.beginPath();x.moveTo(0,0);x.lineTo(-3,9);x.lineTo(3,9);x.fill();x.fillRect(-1,9,2,18);x.fillStyle='rgba(230,230,230,.6)';x.fillRect(-22,-.5,16,1);x.fillRect(6,-.5,16,1)});
  cell(4,()=>{x.fillStyle='rgba(235,235,235,.9)';x.fillRect(-30,-.5,60,1);x.fillRect(-.5,-30,1,60);x.fillRect(-30,-1.5,14,3);x.fillRect(16,-1.5,14,3);x.fillRect(-1.5,16,3,14);glow(red,3);x.fillStyle=red;x.beginPath();x.arc(0,0,1.4,0,TAU);x.fill()});
  cell(5,()=>{x.translate(-32,-32);const g=x.createLinearGradient(0,0,64,0);g.addColorStop(0,'rgba(255,40,20,0)');g.addColorStop(.5,'rgb(255,70,45)');g.addColorStop(1,'rgba(255,40,20,0)');x.fillStyle=g;x.fillRect(0,0,64,64)});
}),{srgb:true,wrap:false}))}
function mats(){if(R.mat)return R;K=K||vm.gk;
  R.mat=K.makeMat(K.makeTex(),markAtlas(),32);R.mat.name='gun-arsenal';
  R.glow=new THREE.MeshBasicMaterial({vertexColors:true});R.glow.name='ars-glow';
  R.ret=new THREE.MeshBasicMaterial({map:retAtlas(),color:new THREE.Color(1.5,1.5,1.5),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending});R.ret.name='ars-reticle';
  return R}
// hidden exemplars for gfx warm-up (one tiny mesh per material, in the viewmodel scene)
function exemplars(parent){mats();const g=new THREE.BufferGeometry();
  for(const[n,s]of[['position',3],['normal',3],['uv',2],['color',3],['pbr',4],['aux',4],['dec',2],['edg',1]])g.setAttribute(n,new THREE.BufferAttribute(new Float32Array(3*s),s));
  const grp=new THREE.Group();grp.name='ars-exemplars';for(const m of[R.mat,R.glow,R.ret]){const e=new THREE.Mesh(g,m);e.frustumCulled=false;e.scale.setScalar(1e-4);grp.add(e)}
  grp.visible=false;   // never drawn: renderer.compile / the warm-up queues walk hidden objects too
  if(parent)parent.add(grp);return grp}

/* ---------------------------------------------------------------- model build (generator: yields between stages) */
function* buildGen(st){K=K||vm.gk;mats();let ms=0,t=performance.now();
  const fn=GUNS[st.model]||XB[st.model];const B=new Ctx(st);
  const r=fn(B);if(r&&typeof r.next==='function'){let s;while(!(s=r.next()).done){ms+=performance.now()-t;yield;t=performance.now()}}
  ms+=performance.now()-t;yield;t=performance.now();
  // merge the queued parts in slices (~3 ms each, so a prebuild frame stays well under its 8 ms)
  for(let i=0,q=B.q;i<q.length;i++){q[i][0].add(q[i][1],q[i][2]);if(performance.now()-t>3){ms+=performance.now()-t;yield;t=performance.now()}}B.q.length=0;
  const root=new THREE.Group();root.name='ars-'+st.id;
  const M={id:st.id,key:st.id+'|'+st.attCode,st,root,parts:{},rest:{},sock:B.sock,tris:0,calls:0,act:B.act||null,extra:B.extra};
  for(const k in B.G){const gb=B.G[k];if(!gb.a||!gb.a.position.length)continue;M.tris+=gb.tris;if(performance.now()-t>3){ms+=performance.now()-t;yield;t=performance.now()}
    const mesh=new THREE.Mesh(gb.geo(),k.startsWith('glow')?R.glow:R.mat);mesh.name='ars-'+st.id+'-'+k;mesh.frustumCulled=false;M.calls++;
    const pv=B.piv[k],grp=new THREE.Group();grp.name=k;grp.add(mesh);
    if(pv){grp.position.set(pv.p[0],pv.p[1],-pv.p[2]);if(pv.r)grp.rotation.set(pv.r[0],pv.r[1],pv.r[2]);
      grp.updateMatrix();mesh.applyMatrix4(new M4().copy(grp.matrix).invert())}
    M.parts[k]=grp}
  for(const k in M.parts){const g=M.parts[k],host=(B.glowOn[k]&&M.parts[B.glowOn[k]])||root;
    if(host!==root){host.updateMatrix();g.children[0].applyMatrix4(new M4().copy(host.matrix).invert())}host.add(g);M.rest[k]={p:g.position.clone(),q:g.quaternion.clone()}}
  // reticle + laser beam quads (one additive mesh)
  if(B.ret.length||B.lasers.length){const P=[],U=[],I=[];const q=(a,b,c,d,cell)=>{const u0=(cell%4)/4,v1=1-Math.floor(cell/4)/2,u1=u0+.25,v0=v1-.5,n=P.length/3;P.push(...a,...b,...c,...d);U.push(u0,v0,u1,v0,u1,v1,u0,v1);I.push(n,n+1,n+2,n,n+2,n+3)};
    for(const r of B.ret){const x=r.x||0;q([x-r.w/2,r.y-r.h/2,-r.f],[x+r.w/2,r.y-r.h/2,-r.f],[x+r.w/2,r.y+r.h/2,-r.f],[x-r.w/2,r.y+r.h/2,-r.f],CELLS[r.cell])}
    for(const l of B.lasers){const L=8,w=.0009;q([l.x,l.y-w,l.z],[l.x,l.y-w,l.z-L],[l.x,l.y+w,l.z-L],[l.x,l.y+w,l.z],CELLS.beam);q([l.x-w,l.y,l.z],[l.x-w,l.y,l.z-L],[l.x+w,l.y,l.z-L],[l.x+w,l.y,l.z],CELLS.beam)}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(U,2));g.setIndex(I);
    const m=new THREE.Mesh(g,R.ret);m.renderOrder=3;m.frustumCulled=false;m.name='ars-ret';root.add(m);M.parts.ret=m;M.calls++;M.tris+=I.length/3;M.hasLaser=B.lasers.length>0}
  // sockets: parented to a moving part when named (positions authored in gun space)
  root.updateMatrixWorld(true);
  for(const n in B.sock){const o=B.sock[n],par=(o.userData.part&&M.parts[o.userData.part])||root;if(par!==root){const inv=new M4().copy(par.matrixWorld).invert().multiply(root.matrixWorld);o.position.applyMatrix4(inv)}par.add(o)}
  if(!M.sock.port)M.sock.port=M.sock.muzzle;
  const mg=M.parts.mag;if(mg&&!M.sock.magGrab){const o=new THREE.Object3D();o.position.set(0,-.06,0);mg.add(o);M.sock.magGrab=o}
  M.sight=B.sight||new V3(0,(B.by||.05)+.035,-.05);M.irons=!st.att.optic;M.optic=st.att.optic||null;M.glS=B.glS||'under';
  M.gl=new V3(B.gl?B.gl[2]||0:0,B.gl?B.gl[1]:(B.by||.05)-.03,B.gl?-B.gl[0]:-.3);M.by=B.by||.05;M.mf=B.mf||.5;M.posefn=B.pose||null;
  M.pose=o=>pose(M,o);if(B.extra.hideMag&&M.parts.mag)M.parts.mag.visible=false;
  M.ms=+(ms+performance.now()-t).toFixed(1);
  M.dispose=()=>{root.traverse(o=>{if(o.isMesh&&o.geometry)o.geometry.dispose()});if(root.parent)root.parent.remove(root)};
  return M}
// drive moving parts: o = {fire 0..1 (recoil cycle), rack 0..1, open 0..1, spin rad, pump 0..1, glow}. Default: act slides back.
function pose(M,o){o=o||{};for(const k in M.rest){const p=M.parts[k];if(!p)continue;p.position.copy(M.rest[k].p);p.quaternion.copy(M.rest[k].q)}
  const a=M.act||{type:'slide',d:.02},P=M.parts.act;
  if(M.posefn)M.posefn(M,o,M.parts);
  else if(P){if(a.type==='slide')P.position.z+=a.d*Math.max((o.fire||0)*(a.fk||.3),o.rack||0);else if(a.type==='spin')P.rotateZ(o.spin||0)}
  if(R.glow)R.glow.color.setScalar(o.glow===undefined?1:o.glow)}

const CACHE=new Map(),STAT={slice:0,frame:0};
// Ember-12 keeps the stock viewmodel (vm.js); its mods are separate pieces hung on it: st.mz={f,y,r} = muzzle in the pistol's space
const XB={emberkit(B){const a=B.att,z=B.st.mz;let tip=z.f;if(a.muzzle)tip=muzzleDev(B,a.muzzle,z.f-.006,z.y,z.r);B.so('muzzle',tip+.002,z.y,0);
  if(a.laser){laserAtt(B,z.f-.075,z.y-.034,0);B.bx(.006,z.y-.026,z.f-.075,.012,.004,.03,.001,.0005,'dkst')}}};
function emberKit(st,mz){const s2=Object.assign({},st,{model:'emberkit',mz});const key='ember12|'+st.attCode;let E=CACHE.get(key);if(E&&E.done)return E.M;
  if(!E){E={gen:buildGen(s2),done:false};CACHE.set(key,E)}let r;while(!(r=E.gen.next()).done);E.M=r.value;E.done=true;return E.M}
function model(st){if(!st||!GUNS[st.model])return null;const key=st.id+'|'+st.attCode;let E=CACHE.get(key);if(E&&E.done)return E.M;
  if(!E){E={gen:buildGen(st),done:false};CACHE.set(key,E)}let s;while(!(s=E.gen.next()).done);E.M=s.value;E.done=true;return E.M}
function prebuild(list,budget){budget=budget||6;const H={done:false,list:(list||[]).filter(s=>s&&GUNS[s.model])};
  const step=()=>{const t0=performance.now();for(const st of H.list){const key=st.id+'|'+st.attCode;let E=CACHE.get(key);if(E&&E.done)continue;
      if(!E){E={gen:buildGen(st),done:false};CACHE.set(key,E)}
      while(performance.now()-t0<budget*.5){const a=performance.now(),s=E.gen.next(),d=performance.now()-a;if(d>STAT.slice)STAT.slice=d;if(s.done){E.M=s.value;E.done=true;break}}
      if(!E.done){const d=performance.now()-t0;if(d>STAT.frame)STAT.frame=d;requestAnimationFrame(step);return}}
    {const d=performance.now()-t0;if(d>STAT.frame)STAT.frame=d}H.done=true};
  step();return H}
function release(keep){const ks=new Set((keep||[]).map(s=>typeof s==='string'?s:s.id+'|'+s.attCode));let n=0;
  for(const[k,E]of CACHE){if(ks.has(k)||ks.has(k.slice(0,k.indexOf('|'))))continue;   // keep entries: 'id' (every variant) or 'id|attCode'
    if(E.done&&E.M){if(E.M.inUse)continue;E.M.dispose()}CACHE.delete(k);n++}return n}
/* ---------------------------------------------------------------- world model (third person, remote pilots): one mesh, one draw call
   The gun's own viewmodel builder run in LOD mode (see LOD above): the same silhouette, attachments included (optic, muzzle device,
   under-barrel grip, stock, mag type, laser box), about 600-2500 triangles, the shared arsenal material (no new program; glow parts
   become per-vertex emission). Origin = right-hand grip (web of the trigger hand), forward -Z, up +Y, real scale (metres).
   userData.grip / userData.muzzle are Object3Ds. Cached per id|attCode; the geometry is shared by every caller. */
const WMC=new Map();
function wmLegacy(B,st){const y=.035;   // ids without an arsenal builder (sword, Ember-12): simple blocks
  if(st.cls==='sword'){B.bx(0,0,.06,.026,.03,.12,0,0,'rub');B.bx(0,0,.14,.07,.012,.014,0,0,'org');B.sp([[.15,.016],[.86,.008],[.9,-.004],[.15,-.02]],.0035,0,'steel',{},0,{k:1});B.so('muzzle',.9,0,0);return}
  B.bx(0,y,.055,.03,.034,.17,0,0,'gun');B.bx(0,-.045,-.004,.028,.095,.034,0,0,'poly',{r:[-.22,0,0]});B.bx(0,.006,.03,.022,.012,.05,0,0,'poly');B.cz(0,y+.004,.15,.007,.02,'bore',{},6);B.so('muzzle',.16,y+.004,0)}
function worldModel(id,att){K=K||vm.gk;mats();const W=WB.weapons;if(!W||!W.byId[id])return null;const st=W.resolve(id,att||{});const key=st.id+'|'+st.attCode;
  let E=WMC.get(key);if(!E){const B=new Ctx(st),fn=GUNS[st.model];LOD=1;try{if(fn)fn(B);else wmLegacy(B,st)}finally{LOD=0}
    if(!B.sock.muzzle)B.so('muzzle',B.mf||.5,B.by||.05,0);
    B.flush();const g=B.G.body,geo=g.geo();
    E={geo,tris:g.tris,sock:B.sock.muzzle.position.clone()};WMC.set(key,E)}
  const m=new THREE.Mesh(E.geo,R.mat);m.name='ars-world-'+st.id;m.castShadow=true;
  const gr=new THREE.Object3D();gr.name='grip';m.add(gr);const mz=new THREE.Object3D();mz.name='muzzle';mz.position.copy(E.sock);m.add(mz);
  m.userData.grip=gr;m.userData.muzzle=mz;m.userData.tris=E.tris;return m}
WB.arsenal={GUNS,model,emberKit,worldModel,prebuild,release,stat:STAT,mats,exemplars,pose,cache:CACHE,SF,
  kit:{Ctx,F,orient,sweepPath,pin,plate,slots,ribs,controls,qd,grip,tguard,rail,railS,barrel,bore,irons,psights,boxMag,drumMagAR,cellMag,optic,muzzleDev,underAtt,laserAtt,stockAtt,fit},
  info(){let tris=0,n=0;for(const[,E]of CACHE)if(E.done){n++;tris+=E.M.tris}return{models:n,tris}}};
})();
