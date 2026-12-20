/* Wireburn destruction (WB.destruct). DESTRUCTION lane, dev/DESIGN-arsenal.md section 11.
   - Props recorded by js/city.js (C.destructibles: cars, crates, kiosks, planters, lamps, bollards, signs, awnings, vending machines,
     rooftop machinery and glass) break completely: their vertex ranges in the merged city chunks collapse to one point (saved copy
     restored on reset), their collision boxes leave `boxes` and the grid, cars leave a charred wreck + a 1 m wreck box and explode
     (queued, at most 4 per .2 s, chains allowed).
   - Facades: one uDmg texel per cell (C.faces: ~3 m x one storey). Cells crack at half HP and hole at 0. A hole carves the building box
     into a pocket (depth <= 2.6 m, floor and roof slabs kept, so roofs stay walkable and no through-routes appear) and shows a pooled
     cavity mesh (city prop material, no new program).
   - Debris: instanced pools that share FX's debris material (no new program), <= 160 moving pieces, <= 300 settled rubble, <= 80 glass.
   - reset() (HK.reset: solo run start, MP match start) restores geometry, boxes, grid order, damage texture, carves and pools exactly.
   - MP (public WB.mp API only): dx / df break events (batched every 120 ms), presence dv, dq / dz full state for late joiners.
     Network ids are stable hashes of kind + position (the city's prop list depends on the quality preset, creation order does not
     match across clients); facade cells use faceId*512+cell as in the design. Remote breaks are visual only (no damage, no splash).
   Never touches the camera. */
(function(){'use strict';
const WB=window.WB=window.WB||{};
const D=WB.destruct={ready:false,ray:()=>null,melee:()=>null,blast:()=>{},reset:()=>{},tick:()=>{},
  count:()=>({props:0,broken:0,cells:0,holed:0,cracked:0}),net:{encode:()=>'',apply:()=>0}};

/* ---------------------------------------------------------------------------------------------------------------- tuning */
const GS=16,CELL_HP=400,CRACK_HP=200,DEPTH=2.6,MAX_FACES=48,MAX_BLD_BOXES=40,RAY_FAR=400,COS30=Math.cos(Math.PI/6);
const PASS={glass:1,sign:1,awning:1};                                        // bullets break them and fly on
const METAL={sign:1,lamp:1,antenna:1,vent:1,machine:1,vending:1,tank:1,car:1,bollard:1,bin:1};
const KP={blast:3,carx:5,drop:2,slam:2,ram:4};                                // blast damage multiplier vs props (x (1-.5 d/r))
const KC={blast:4,carx:2,drop:1,slam:2,ram:3,frame:1,bullet:.1,pellet:.1,melee:.1}; // vs facade cells (x (1-d/r) for blasts)
const DEB={glass:[0,0,7],sign:[2,3,0],awning:[1,4,0],bin:[3,1,0],bench:[2,3,0],bollard:[3,0,0],vent:[3,1,0],lamp:[4,2,0],antenna:[3,2,0],
  kiosk:[6,4,3],machine:[6,2,0],vending:[5,3,3],crate:[6,3,0],tank:[7,3,0],car:[9,4,3],barrier:[9,2,0]}; // [chunks, slabs, shards]
const KINDS=['glass','sign','awning','bin','bench','bollard','vent','lamp','antenna','kiosk','machine','vending','crate','tank','car','barrier'];

/* ---------------------------------------------------------------------------------------------------------------- state */
let G=null,C=null,THREE=null,FX=null,scene=null,ready=false;
let REC=[],N=0,hp=null,hp0=null,brk=null,stamp=null,stampN=1,keyOf=null;const byKey=new Map(),brokenList=[];
const pgrid=new Map(),fgrid=new Map();const gk=(i,j)=>(i+2048)*4096+(j+2048);
let FACES=[],BLDS=[],NC=0,chp=null,cst=null,tex=null,tdat=null,texDirty=false,faceDD=null;
const faceHoles=new Map(),bst=new Map();let carvedFaces=0,nHoled=0,nCracked=0;
let B0=null,dirty=false,dv=0,anyCells=false;
const ST={breaks:0,breakMax:0,carves:0,carveMax:0,carveBoxes:0,tickMs:0,tickN:0,tickMax:0,rays:0,rayMs:0,refused:0};
let V3=null,_v=null,_w=null,_n=null,_m=null,_q=null,_e=null,_s=null,_p=null;

/* ---------------------------------------------------------------------------------------------------------------- helpers */
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
function fnv(s){let h=2166136261>>>0;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0}return h>>>0}
function cellsOf(x0,z0,x1,z1,f){for(let i=Math.floor(x0/GS);i<=Math.floor(x1/GS);i++)for(let j=Math.floor(z0/GS);j<=Math.floor(z1/GS);j++)f(gk(i,j))}
function addTo(map,k,id){let a=map.get(k);if(!a)map.set(k,a=[]);a.push(id)}
// slab test against an AABB given as 6 numbers; returns entry t (> 0, origin outside) or -1; sets _n to the entry normal
function slab6(o,d,x0,y0,z0,x1,y1,z1,far){let t0=0,t1=far,ax=-1,sg=0;
  for(let a=0;a<3;a++){const oa=a===0?o.x:a===1?o.y:o.z,da=a===0?d.x:a===1?d.y:d.z,lo=a===0?x0:a===1?y0:z0,hi=a===0?x1:a===1?y1:z1;
    if(Math.abs(da)<1e-9){if(oa<lo||oa>hi)return -1;continue}
    let ta=(lo-oa)/da,tb=(hi-oa)/da,s=-1;if(ta>tb){const q=ta;ta=tb;tb=q;s=1}if(ta>t0){t0=ta;ax=a;sg=da>0?-1:1}if(tb<t1)t1=tb;if(t0>t1)return -1}
  if(ax<0)return -1;_n.set(ax===0?sg:0,ax===1?sg:0,ax===2?sg:0);return t0}
function distBox6(p,x0,y0,z0,x1,y1,z1){const dx=Math.max(x0-p.x,0,p.x-x1),dy=Math.max(y0-p.y,0,p.y-y1),dz=Math.max(z0-p.z,0,p.z-z1);return Math.sqrt(dx*dx+dy*dy+dz*dz)}
function camDist(x,y,z){const c=G.camera.position;return Math.hypot(c.x-x,c.y-y,c.z-z)}
function sound(kind,x,y,z,big){const d=camDist(x,y,z);if(d>140)return;const v=clamp(1-d/110,.12,1);try{
  if(kind==='glass'){G.sfx('plate',.45*v,1.9)||G.snd(.22,4200,.22*v,'highpass')}
  else if(kind==='car'||big){G.sfx('big',.9*v,.9+Math.random()*.15)||G.snd(.9,180,.8*v)}
  else if(kind==='wall'){G.sfx('low',.75*v,.75)||G.snd(.5,220,.5*v);G.sfx('plate',.35*v,.6)}
  else if(METAL[kind]){G.sfx('clang',.55*v,.8+Math.random()*.3)||G.snd(.18,1600,.3*v,'bandpass')}
  else{G.sfx('punch',.6*v,.6+Math.random()*.2)||G.snd(.25,500,.4*v)}}catch(e){}}

/* ---------------------------------------------------------------------------------------------------------------- geometry ranges */
// one pending float range per attribute (merged); three uploads it with bufferSubData on the next render of that mesh
function markRange(a,lo,hi){const u=a.updateRange;if(u.count>0){const e=Math.max(u.offset+u.count,hi);u.offset=Math.min(u.offset,lo);u.count=e-u.offset}else{u.offset=lo;u.count=hi-lo}a.needsUpdate=true}
function collapse(r){for(const p of r.parts){const a=p.mesh.geometry.attributes.position,arr=a.array,o=p.start*3,n=p.count*3;if(!p.sv)p.sv=arr.slice(o,o+n);
  const x=arr[o],y=arr[o+1],z=arr[o+2];for(let i=o;i<o+n;i+=3){arr[i]=x;arr[i+1]=y;arr[i+2]=z}markRange(a,o,o+n)}}
function restoreGeo(r){for(const p of r.parts){if(!p.sv)continue;const a=p.mesh.geometry.attributes.position;a.array.set(p.sv,p.start*3);markRange(a,p.start*3,p.start*3+p.count*3)}}

/* ---------------------------------------------------------------------------------------------------------------- boxes */
function boxRemove(b){if(!b)return;const i=G.boxes.indexOf(b);if(i<0)return;G.boxes.splice(i,1);G.gridRemove(b)}
function boxAdd(x0,y0,z0,x1,y1,z1){const b={min:new V3(x0,y0,z0),max:new V3(x1,y1,z1),wbD:1};G.boxes.push(b);G.gridAdd(b);return b}

/* ---------------------------------------------------------------------------------------------------------------- debris pools */
function jitterBox(sx,sy,sz,seed){const g=new THREE.BoxGeometry(sx,sy,sz,1,1,1),p=g.attributes.position;
  const h=(x,y,z)=>{const s=Math.sin(x*12.9898+y*78.233+z*37.719+seed)*43758.5453;return s-Math.floor(s)};
  for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),qx=Math.round(x*40),qy=Math.round(y*40),qz=Math.round(z*40);
    p.setXYZ(i,x*(.75+.4*h(qx,qy,qz)),y*(.8+.35*h(qz,qx,qy)),z*(.75+.4*h(qx+7,qy,qz)))}
  g.deleteAttribute('uv');g.computeVertexNormals();return g}
function Pool(geo,cap,name){const m=new THREE.InstancedMesh(geo,FX.debrisMat(),cap);m.name=name;m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const c=new THREE.Color(1,1,1);for(let i=0;i<cap;i++)m.setColorAt(i,c);m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  const ha=new THREE.InstancedBufferAttribute(new Float32Array(cap),1);ha.setUsage(THREE.DynamicDrawUsage);geo.setAttribute('iHeat',ha);
  m.count=0;m.frustumCulled=false;m.castShadow=false;m.receiveShadow=false;m.visible=false;m.matrixAutoUpdate=false;scene.add(m);
  const F=k=>new Float32Array(cap*k);
  return{m,cap,ha,hw:0,free:[],P:F(3),V:F(3),R:F(3),W:F(3),S:F(3),age:F(1),life:F(1),heat:F(1),gy:F(1),gx:F(1),gz:F(1),st:new Uint8Array(cap),keep:new Uint8Array(cap),
    glass:new Uint8Array(cap),stag:new Uint8Array(cap),dyn:0,mDirty:false,cDirty:false,hDirty:false}}
let PC=null,PS=null,PW=null,nMoving=0,nRubble=0,nGlass=0;
const MAXMOV=160,MAXRUB=300,MAXGLASS=80;
function slot(pl){let i;if(pl.free.length)i=pl.free.pop();else if(pl.hw<pl.cap)i=pl.hw++;else return -1;pl.m.count=pl.hw;return i}
function freeSlot(pl,i){const was=pl.st[i];if(was===1||was===3)nMoving--;if(was===2)nRubble--;if(pl.glass[i]){nGlass--;pl.glass[i]=0}pl.st[i]=0;
  _m.makeScale(0,0,0);pl.m.setMatrixAt(i,_m);pl.mDirty=true;if(i===pl.hw-1){pl.hw--;while(pl.hw>0&&pl.st[pl.hw-1]===0){pl.hw--}pl.free=pl.free.filter(k=>k<pl.hw);pl.m.count=pl.hw}else pl.free.push(i)}
// surface height under (x,z) at or below y (boxes + ground); also reports whether (x,y,z) is inside a box (wall)
function surfBelow(x,y,z){let g=0;for(const b of G.near(x,z,x,z))if(x>b.min.x&&x<b.max.x&&z>b.min.z&&z<b.max.z&&b.max.y<=y+.35&&b.max.y>g)g=b.max.y;return g}
function setInst(pl,i){const k=i*3;let sh=1;if(pl.st[i]===3)sh=Math.max(0,1-pl.age[i]/2);
  _e.set(pl.R[k],pl.R[k+1],pl.R[k+2]);_q.setFromEuler(_e);_p.set(pl.P[k],pl.P[k+1],pl.P[k+2]);_s.set(pl.S[k]*sh,pl.S[k+1]*sh,pl.S[k+2]*sh);_m.compose(_p,_q,_s);pl.m.setMatrixAt(i,_m);pl.mDirty=true}
// spawn one piece; kind 1 moving, 2 settled rubble (static until reset)
function piece(pl,mode,x,y,z,vx,vy,vz,sx,sy,sz,r,g,b,heat,keep,glass){
  if(mode===1&&nMoving>=MAXMOV)return -1;if(mode===2&&nRubble>=MAXRUB)return -1;if(glass&&nGlass>=MAXGLASS)return -1;
  const i=slot(pl);if(i<0)return -1;const k=i*3;pl.st[i]=mode;pl.keep[i]=keep?1:0;pl.glass[i]=glass?1:0;if(glass)nGlass++;if(mode===1)nMoving++;else nRubble++;
  pl.P[k]=x;pl.P[k+1]=y;pl.P[k+2]=z;pl.V[k]=vx;pl.V[k+1]=vy;pl.V[k+2]=vz;pl.R[k]=Math.random()*6.28;pl.R[k+1]=Math.random()*6.28;pl.R[k+2]=Math.random()*6.28;
  const sp=mode===1?1:0;pl.W[k]=(Math.random()-.5)*14*sp;pl.W[k+1]=(Math.random()-.5)*14*sp;pl.W[k+2]=(Math.random()-.5)*14*sp;
  pl.S[k]=sx;pl.S[k+1]=sy;pl.S[k+2]=sz;pl.age[i]=0;pl.heat[i]=heat||0;pl.ha.array[i]=heat||0;pl.hDirty=true;pl.stag[i]=i%4;
  pl.gy[i]=surfBelow(x,y,z);pl.gx[i]=x;pl.gz[i]=z;if(mode===2){pl.P[k+1]=Math.max(y,pl.gy[i]+sy*.3)}
  const c=pl.m.instanceColor.array;c[k]=r;c[k+1]=g;c[k+2]=b;pl.cDirty=true;setInst(pl,i);pl.m.visible=true;return i}
function simPool(pl,dt){if(!pl.hw)return;let live=0;const P=pl.P,V=pl.V,R=pl.R,W=pl.W;
  for(let i=0;i<pl.hw;i++){const st=pl.st[i];if(st===0||st===2)continue;live++;const k=i*3;pl.age[i]+=dt;
    if(pl.heat[i]>0){pl.heat[i]=Math.max(0,pl.heat[i]-dt*.35);pl.ha.array[i]=pl.heat[i];pl.hDirty=true}
    if(st===3){if(pl.age[i]>=2){freeSlot(pl,i);continue}setInst(pl,i);continue}
    if(pl.age[i]>4){ // sleep: keepers become rubble while there is room, the rest shrink out over 2 s
      if(pl.keep[i]&&nRubble<MAXRUB){pl.st[i]=2;nMoving--;nRubble++;setInst(pl,i);continue}pl.st[i]=3;pl.age[i]=0;continue}
    const ox=P[k],oz=P[k+2];V[k+1]-=22*dt;P[k]+=V[k]*dt;P[k+1]+=V[k+1]*dt;P[k+2]+=V[k+2]*dt;R[k]+=W[k]*dt;R[k+1]+=W[k+1]*dt;R[k+2]+=W[k+2]*dt;
    const hx=P[k]-pl.gx[i],hz=P[k+2]-pl.gz[i];
    if(hx*hx+hz*hz>1||((pl.stag[i]+(pl.age[i]*60|0))&7)===0){const g=surfBelow(P[k],P[k+1]+.3,P[k+2]);
      const inWall=g>P[k+1]+.4;// moved into a box side: bounce off it
      if(inWall){P[k]=ox;P[k+2]=oz;V[k]*=-.3;V[k+2]*=-.3}else{pl.gy[i]=g;pl.gx[i]=P[k];pl.gz[i]=P[k+2]}}
    const hh=pl.S[k+1]*.4;
    if(P[k+1]-hh<pl.gy[i]){P[k+1]=pl.gy[i]+hh;if(V[k+1]<-2.5){V[k+1]*=-.3;V[k]*=.55;V[k+2]*=.55;W[k]*=.5;W[k+1]*=.5;W[k+2]*=.5}
      else{V[k+1]=0;const f=Math.max(0,1-7*dt);V[k]*=f;V[k+2]*=f;W[k]*=f;W[k+1]*=f;W[k+2]*=f}}
    setInst(pl,i)}
  pl.dyn=live}
function flushPool(pl){const m=pl.m;if(pl.mDirty){m.instanceMatrix.needsUpdate=true;pl.mDirty=false}if(pl.cDirty){m.instanceColor.needsUpdate=true;pl.cDirty=false}
  if(pl.hDirty){pl.ha.needsUpdate=true;pl.hDirty=false}m.count=pl.hw;m.visible=pl.hw>0}
function clearPool(pl){pl.st.fill(0);pl.keep.fill(0);pl.glass.fill(0);pl.hw=0;pl.free.length=0;pl.m.count=0;pl.m.visible=false;pl.ha.array.fill(0);pl.ha.needsUpdate=true;pl.dyn=0}

/* wrecks: one instanced charred shell per car (unit length along +x), heat glow cooling over ~8 s */
function wreckGeo(){const P=[],Nn=[];const quad=(a,b,c,d)=>{const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=d[0]-a[0],vy=d[1]-a[1],vz=d[2]-a[2];
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const l=Math.hypot(nx,ny,nz)||1;nx/=l;ny/=l;nz/=l;for(const p of[a,b,c,a,c,d]){P.push(p[0],p[1],p[2]);Nn.push(nx,ny,nz)}};
  // tapered box: bottom rect x0..x1 / z +-w0 at y0, top rect tx0..tx1 / z +-w1 at y1 (crushed, slightly skewed)
  const tb=(x0,x1,w0,y0,tx0,tx1,w1,y1)=>{const b=[[x0,y0,-w0],[x1,y0,-w0],[x1,y0,w0],[x0,y0,w0]],t=[[tx0,y1,-w1],[tx1,y1,-w1],[tx1,y1,w1],[tx0,y1,w1]],cx=(x0+x1)/2,cy=(y0+y1)/2;
    const out=(a,b2,c,d)=>{const ux=b2[0]-a[0],uy=b2[1]-a[1],uz=b2[2]-a[2],vx=d[0]-a[0],vy=d[1]-a[1],vz=d[2]-a[2],nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,
      mx=(a[0]+c[0])/2-cx,my=(a[1]+c[1])/2-cy,mz=(a[2]+c[2])/2;if(nx*mx+ny*my+nz*mz<0)quad(a,d,c,b2);else quad(a,b2,c,d)};
    out(b[0],b[1],t[1],t[0]);out(b[1],b[2],t[2],t[1]);out(b[2],b[3],t[3],t[2]);out(b[3],b[0],t[0],t[3]);out(t[0],t[1],t[2],t[3]);};
  tb(-.5,.5,.47,.16,-.48,.47,.45,.56);          // body, sagging
  tb(-.27,.13,.41,.56,-.2,.06,.33,.8);          // crushed cabin
  tb(.18,.5,.44,.56,.22,.46,.38,.63);           // buckled bonnet
  for(const sx of[-.33,.33])for(const sz of[-1,1])tb(sx-.07,sx+.07,.06,0,sx-.07,sx+.07,.06,.22),P.length; // wheel rims (as stubs, translated below)
  const g=new THREE.BufferGeometry();const pa=new Float32Array(P);
  // move the 4 rim stubs to the corners
  const per=5*6*3,base=3*per;for(let w=0;w<4;w++){const zs=(w%2?1:-1)*.42;for(let i=base+w*per;i<base+(w+1)*per;i+=3)pa[i+2]+=zs}
  g.setAttribute('position',new THREE.BufferAttribute(pa,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(Nn,3));return g}
const WR={m:null,ha:null,n:0,heat:null,box:[],pos:null,smoke:null};

/* ---------------------------------------------------------------------------------------------------------------- cavity */
const CAV={slots:512,per:64,m:null,geo:null,A:null,used:0,map:new Map(),dirty:false,lo:1e9,hi:-1};
function cavInit(){const n=CAV.slots*CAV.per,g=new THREE.BufferGeometry();const mk=(k)=>{const a=new THREE.BufferAttribute(new Float32Array(n*k),k);a.setUsage(THREE.DynamicDrawUsage);return a};
  const A={position:mk(3),normal:mk(3),uv:mk(2),aC:mk(3),aP:mk(4)};for(const k in A)g.setAttribute(k,A[k]);
  const I=new Uint16Array(CAV.slots*96);for(let s=0;s<CAV.slots;s++)for(let q=0;q<16;q++){const v=s*64+q*4,o=s*96+q*6;I[o]=v;I[o+1]=v+1;I[o+2]=v+2;I[o+3]=v;I[o+4]=v+2;I[o+5]=v+3}
  g.setIndex(new THREE.BufferAttribute(I,1));g.setDrawRange(0,0);g.boundingSphere=new THREE.Sphere(new V3(),1e5);
  const m=new THREE.Mesh(g,C.MAT.prop);m.name='destructCavity';m.frustumCulled=false;m.castShadow=false;m.receiveShadow=true;m.matrixAutoUpdate=false;m.visible=false;scene.add(m);
  CAV.m=m;CAV.geo=g;CAV.A=A}
// write one holed cell's pocket: back wall, floor, ceiling, side walls toward intact neighbours, two bent rebar stubs
function cavWrite(s,f,ci){const A=CAV.A,base=s*64;let v=0;const P=A.position.array,Nn=A.normal.array,U=A.uv.array,Cc=A.aC.array,Pp=A.aP.array;
  const c=ci%f.cols,r=(ci/f.cols)|0,dd=faceDD[f.id],[y0,y1]=rowY(f,r),top=r===f.rows-1;
  const yb=r===0?.03:y0+.35,yt=top?f.h-.3:y1,s0=.35+c*f.cw,s1=s0+f.cw,holed=(cc,rr)=>cc>=0&&cc<f.cols&&rr>=0&&rr<f.rows&&cst[f.org+rr*f.cols+cc]===2;
  const W=(s,y,dep)=>[f.ox+f.ux*s-f.nx*dep,y,f.oz+f.uz*s-f.nz*dep];
  const q=(a,b,cq,d,nx,ny,nz,col,rough,met,pat,u0,v0,u1,v1)=>{if(v>=64)return;const pts=[a,b,cq,d];
    // keep counter-clockwise winding for the wanted normal
    const ex=b[0]-a[0],ey=b[1]-a[1],ez=b[2]-a[2],fx=d[0]-a[0],fy=d[1]-a[1],fz=d[2]-a[2];if((ey*fz-ez*fy)*nx+(ez*fx-ex*fz)*ny+(ex*fy-ey*fx)*nz<0){pts[1]=d;pts[3]=b}
    const uv=[[u0,v0],[u1,v0],[u1,v1],[u0,v1]];if(pts[1]===d){uv[1]=[u0,v1];uv[3]=[u1,v0]}
    for(let k=0;k<4;k++){const i=base+v+k,p=pts[k];P[i*3]=p[0];P[i*3+1]=p[1];P[i*3+2]=p[2];Nn[i*3]=nx;Nn[i*3+1]=ny;Nn[i*3+2]=nz;U[i*2]=uv[k][0];U[i*2+1]=uv[k][1];
      Cc[i*3]=col[0];Cc[i*3+1]=col[1];Cc[i*3+2]=col[2];Pp[i*4]=rough;Pp[i*4+1]=met;Pp[i*4+2]=pat;Pp[i*4+3]=0}v+=4};
  const seed=(f.org+ci)*.618%1,wall=[.05+.02*seed,.047+.015*seed,.043],flo=[.075,.07,.064],ceil=[.03,.03,.032];
  q(W(s0,yb,dd),W(s1,yb,dd),W(s1,yt,dd),W(s0,yt,dd),f.nx,0,f.nz,wall,.95,0,11,s0,yb,s1,yt);                  // back wall faces out
  q(W(s0,yb,0),W(s1,yb,0),W(s1,yb,dd),W(s0,yb,dd),0,1,0,flo,.9,0,13,s0,0,s1,dd);                             // floor
  q(W(s0,yt,0),W(s0,yt,dd),W(s1,yt,dd),W(s1,yt,0),0,-1,0,ceil,.95,0,11,s0,0,s1,dd);                          // ceiling
  if(!holed(c-1,r))q(W(s0,yb,0),W(s0,yb,dd),W(s0,yt,dd),W(s0,yt,0),f.ux,0,f.uz,wall,.95,0,11,0,yb,dd,yt);  // left wall faces +u
  if(!holed(c+1,r))q(W(s1,yb,0),W(s1,yt,0),W(s1,yt,dd),W(s1,yb,dd),-f.ux,0,-f.uz,wall,.95,0,11,0,yb,dd,yt);// right wall faces -u
  // rebar: thin bent bars hanging out of the ceiling slab edge
  const rb=[.06,.05,.045];for(let k=0;k<2;k++){const sm=s0+f.cw*(.28+.44*k+.1*(seed-.5)),y=yt-.04,len=.5+.4*((seed*7+k)%1),w=.022;
    const a0=W(sm-w,y,.25),a1=W(sm+w,y,.25),b0=W(sm-w,y-len*.55,-len*.45),b1=W(sm+w,y-len*.55,-len*.45);
    q(a0,a1,b1,b0,f.nx*.6,-.8,f.nz*.6,rb,.5,.8,0,0,0,.05,len);q(a1,a0,b0,b1,-f.nx*.6,.8,-f.nz*.6,rb,.5,.8,0,0,0,.05,len)}
  // unused vertices of the slot collapse to one point
  for(let k=v;k<64;k++){const i=base+k;P[i*3]=P[base*3];P[i*3+1]=P[base*3+1];P[i*3+2]=P[base*3+2]}
  CAV.lo=Math.min(CAV.lo,base);CAV.hi=Math.max(CAV.hi,base+64);CAV.dirty=true}
function cavFlush(){if(!CAV.dirty)return;const lo=CAV.lo,hi=CAV.hi;for(const k in CAV.A){const a=CAV.A[k],n=a.itemSize;markRange(a,lo*n,hi*n)}
  CAV.geo.setDrawRange(0,CAV.used*96);CAV.m.visible=CAV.used>0;CAV.dirty=false;CAV.lo=1e9;CAV.hi=-1}
function cavAdd(f,ci){const i=f.org+ci;if(CAV.map.has(i)||CAV.used>=CAV.slots)return;const s=CAV.used++;CAV.map.set(i,s);cavWrite(s,f,ci)}
function cavRefresh(f,ci){const s=CAV.map.get(f.org+ci);if(s!==undefined)cavWrite(s,f,ci)}

/* ---------------------------------------------------------------------------------------------------------------- facade cells */
function rowOf(f,y){if(f.gfH>0&&y<f.gfH)return 0;const r=Math.floor((y-f.gfH)/f.rowH)+(f.gfH>0?1:0);return clamp(r,0,f.rows-1)}
function rowY(f,r){const g=f.gfH>0;const y0=r===0?0:(g?f.gfH:0)+(r-(g?1:0))*f.rowH;const y1=r===0?(g?f.gfH:f.rowH):y0+f.rowH;return[y0,Math.min(y1,f.h)]}
function cellAt(f,x,y,z){const s=(x-f.ox)*f.ux+(z-f.oz)*f.uz,u=s-.35;if(u<0||u>=f.L||y<0||y>=f.h)return -1;return rowOf(f,y)*f.cols+Math.min(f.cols-1,Math.floor(u/f.cw))}
function texCell(i){const o=i*4,s=cst[i];tdat[o]=s===2?255:s===1?128:0;tdat[o+2]=(i*97+13)&255;tdat[o+3]=255;texDirty=true}
function nbBits(f,ci){const c=ci%f.cols,r=(ci/f.cols)|0,H=(cc,rr)=>cc>=0&&cc<f.cols&&rr>=0&&rr<f.rows&&cst[f.org+rr*f.cols+cc]===2;
  tdat[(f.org+ci)*4+1]=(H(c-1,r)?1:0)|(H(c+1,r)?2:0)|(H(c,r+1)?4:0)|(H(c,r-1)?8:0)}
function damageCell(f,ci,dmg,light){if(dmg<=0)return;const i=f.org+ci;if(cst[i]===2)return;chp[i]-=dmg;if(light&&chp[i]<1)chp[i]=Math.min(1,chp[i]+dmg);const ns=chp[i]<=0?2:chp[i]<=CRACK_HP?1:0;if(ns>cst[i])setCell(f,ci,ns,true,false)}
// pocket box of a holed cell: from just outside the facade to depth dd, floor slab .35 m kept above row 0, roof slab .3 m kept
function pocket(f,ci){const c=ci%f.cols,r=(ci/f.cols)|0,dd=faceDD[f.id],[y0,y1]=rowY(f,r),s0=.35+c*f.cw,s1=s0+f.cw;
  const ylo=r===0?-1:y0+.35,yhi=r===f.rows-1?f.h-.3:y1;let x0,x1,z0,z1;
  if(f.ux!==0){const a=f.ox+f.ux*s0,b=f.ox+f.ux*s1;x0=Math.min(a,b);x1=Math.max(a,b);if(f.nz>0){z0=f.oz-dd;z1=f.oz+1}else{z0=f.oz-1;z1=f.oz+dd}}
  else{const a=f.oz+f.uz*s0,b=f.oz+f.uz*s1;z0=Math.min(a,b);z1=Math.max(a,b);if(f.nx>0){x0=f.ox-dd;x1=f.ox+1}else{x0=f.ox-1;x1=f.ox+dd}}
  return[x0,ylo,z0,x1,yhi,z1]}
// building box minus its pockets, as few boxes as a greedy merge over the compressed coordinate grid gives
function decompose(bd,extra){const B=bd.box,bx=[B.min.x,B.min.y,B.min.z,B.max.x,B.max.y,B.max.z],PK=[];
  for(const fid of bd.faces){const H=faceHoles.get(fid);if(H)for(const ci of H)PK.push(pocket(FACES[fid],ci))}if(extra)PK.push(extra);
  const ax=[[],[],[]];for(let a=0;a<3;a++){ax[a].push(bx[a],bx[a+3]);for(const p of PK){ax[a].push(clamp(p[a],bx[a],bx[a+3]),clamp(p[a+3],bx[a],bx[a+3]))}
    ax[a].sort((x,y)=>x-y);const u=[ax[a][0]];for(let i=1;i<ax[a].length;i++)if(ax[a][i]-u[u.length-1]>1e-5)u.push(ax[a][i]);ax[a]=u}
  const X=ax[0],Y=ax[1],Z=ax[2],nx=X.length-1,ny=Y.length-1,nz=Z.length-1,idx=(A,v)=>{let lo=0,hi=A.length-1;while(lo<hi){const m=(lo+hi)>>1;if(A[m]<v-1e-5)lo=m+1;else hi=m}return lo};
  const S=new Uint8Array(nx*ny*nz).fill(1),id=(i,j,k)=>(k*ny+j)*nx+i;
  for(const p of PK){const i0=idx(X,clamp(p[0],bx[0],bx[3])),i1=idx(X,clamp(p[3],bx[0],bx[3])),j0=idx(Y,clamp(p[1],bx[1],bx[4])),j1=idx(Y,clamp(p[4],bx[1],bx[4])),k0=idx(Z,clamp(p[2],bx[2],bx[5])),k1=idx(Z,clamp(p[5],bx[2],bx[5]));
    for(let k=k0;k<k1;k++)for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++)S[id(i,j,k)]=0}
  const out=[];for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){if(S[id(i,j,k)]!==1)continue;
    let i1=i+1;while(i1<nx&&S[id(i1,j,k)]===1)i1++;
    let k1=k+1;grow:while(k1<nz){for(let a=i;a<i1;a++)if(S[id(a,j,k1)]!==1)break grow;k1++}
    let j1=j+1;growy:while(j1<ny){for(let c=k;c<k1;c++)for(let a=i;a<i1;a++)if(S[id(a,j1,c)]!==1)break growy;j1++}
    for(let c=k;c<k1;c++)for(let b=j;b<j1;b++)for(let a=i;a<i1;a++)S[id(a,b,c)]=2;
    out.push([X[i],Y[j],Z[k],X[i1],Y[j1],Z[k1]])}
  return out}
function applyCarve(bd,list){const t0=performance.now();const s=bst.get(bd.id);if(s){for(const b of s.boxes)boxRemove(b)}else boxRemove(bd.box);
  const nb=list.map(q=>boxAdd(q[0],q[1],q[2],q[3],q[4],q[5]));bst.set(bd.id,{boxes:nb});ST.carves++;ST.carveBoxes=Math.max(ST.carveBoxes,nb.length);
  return performance.now()-t0}
// state change of one cell (local damage or remote/full-state apply); a hole that would exceed the carve caps stays cracked
function setCell(f,ci,ns,local,quiet){const i=f.org+ci,os=cst[i];if(ns<=os)return false;const t0=performance.now();
  if(ns===2){const dd=faceDD[f.id];let ok=dd>=1.2;const H=faceHoles.get(f.id);if(ok&&!H&&carvedFaces>=MAX_FACES)ok=false;
    let list=null;if(ok){const bd=BLDS[f.b];list=decompose(bd,pocket(f,ci));if(list.length>MAX_BLD_BOXES)ok=false}
    if(!ok){ST.refused++;if(os>=1){chp[i]=Math.max(chp[i],1);return false}ns=1;chp[i]=Math.max(chp[i],1)}
    else{if(!H){faceHoles.set(f.id,new Set());carvedFaces++}faceHoles.get(f.id).add(ci);applyCarve(BLDS[f.b],list);nHoled++;if(os===1)nCracked--}}
  if(ns===1)nCracked++;cst[i]=ns;dirty=true;anyCells=true;dv+=ns-os;texCell(i);
  if(ns===2){const c=ci%f.cols,r=(ci/f.cols)|0;nbBits(f,ci);for(const[dc,dr]of[[-1,0],[1,0],[0,-1],[0,1]]){const cc=c+dc,rr=r+dr;if(cc<0||cc>=f.cols||rr<0||rr>=f.rows)continue;const cj=rr*f.cols+cc;nbBits(f,cj);if(cst[f.org+cj]===2)cavRefresh(f,cj)}
    cavAdd(f,ci);breakAttached(f,ci,local);if(!quiet)holeFx(f,ci)}
  else if(!quiet)crackFx(f,ci);
  if(local&&mpLive())outDf.push((f.id*512+ci)|(ns<<22));pubDv();const ms=performance.now()-t0;if(ms>ST.carveMax)ST.carveMax=ms;return true}
// props stuck on a wall cell that just fell away (signs, awnings, vending machines) go with it
function breakAttached(f,ci,local){const c=ci%f.cols,r=(ci/f.cols)|0,[y0,y1]=rowY(f,r),s0=.35+c*f.cw,s1=s0+f.cw;
  const xa=f.ox+f.ux*s0+f.nx*.1,xb=f.ox+f.ux*s1+f.nx*1.6,za=f.oz+f.uz*s0+f.nz*.1,zb=f.oz+f.uz*s1+f.nz*1.6;
  const x0=Math.min(xa,xb),x1=Math.max(xa,xb),z0=Math.min(za,zb),z1=Math.max(za,zb);stampN++;
  cellsOf(x0,z0,x1,z1,k=>{const L=pgrid.get(k);if(L)for(const id of L){if(brk[id]||stamp[id]===stampN)continue;stamp[id]=stampN;const R=REC[id],a=R.aabb;
    if(R.box||R.kind==='lamp'||R.kind==='car')continue;if(a[3]<x0||a[0]>x1||a[5]<z0||a[2]>z1||a[4]<y0+.2||a[1]>y1-.2)continue;breakProp(id,local,'p',false)}})}
function holeFx(f,ci){const c=ci%f.cols,r=(ci/f.cols)|0,[y0,y1]=rowY(f,r),sm=.35+(c+.5)*f.cw,ym=(y0+y1)/2,x=f.ox+f.ux*sm,z=f.oz+f.uz*sm;
  if(camDist(x,ym,z)>160)return;const dd=faceDD[f.id];
  for(let k=0;k<8;k++){const s=sm+(Math.random()-.5)*f.cw*.8,y=y0+.4+Math.random()*(y1-y0-.6),sp=3+Math.random()*6,g=.045+Math.random()*.07,z=.15+Math.random()*.3;
    piece(PC,1,f.ox+f.ux*s+f.nx*.3,y,f.oz+f.uz*s+f.nz*.3,f.nx*sp+(Math.random()-.5)*3,1+Math.random()*4,f.nz*sp+(Math.random()-.5)*3,z*(.8+Math.random()*.5),z*(.6+Math.random()*.5),z*(.8+Math.random()*.5),g*1.05,g,g*.92,0,Math.random()<.5,false)}
  for(let k=0;k<3;k++){const s=sm+(Math.random()-.5)*f.cw*.7,y=y0+.5+Math.random()*(y1-y0-.8),sp=2+Math.random()*4,g=.05+Math.random()*.04;
    piece(PS,1,f.ox+f.ux*s+f.nx*.3,y,f.oz+f.uz*s+f.nz*.3,f.nx*sp,1+Math.random()*3,f.nz*sp,.6+Math.random()*.5,.18,.4+Math.random()*.4,g,g*.95,g*.92,0,true,false)}
  // rubble: on the pocket floor and at the foot of the wall
  const yb=r===0?0:y0+.35;for(let k=0;k<3;k++){const s=sm+(Math.random()-.5)*f.cw*.7,dep=.4+Math.random()*(dd-.8),g=.08+Math.random()*.04;
    piece(PC,2,f.ox+f.ux*s-f.nx*dep,yb+.12,f.oz+f.uz*s-f.nz*dep,0,0,0,.3+Math.random()*.4,.18+Math.random()*.2,.3+Math.random()*.4,g,g*.96,g*.92,0,true,false)}
  G.FX.boom(new V3(x+f.nx*.6,ym,z+f.nz*.6),2.6,0x2a2622);G.FX.breakBurst&&G.FX.breakBurst(new V3(x+f.nx*.4,ym,z+f.nz*.4),1.4,false);sound('wall',x,ym,z)}
function crackFx(f,ci){const c=ci%f.cols,r=(ci/f.cols)|0,[y0,y1]=rowY(f,r),sm=.35+(c+.5)*f.cw,ym=(y0+y1)/2,x=f.ox+f.ux*sm,z=f.oz+f.uz*sm;
  if(camDist(x,ym,z)>120)return;for(let k=0;k<3;k++){const g=.1;piece(PC,1,x+f.nx*.25+f.ux*(Math.random()-.5)*f.cw*.6,ym+(Math.random()-.5)*(y1-y0)*.5,z+f.nz*.25+f.uz*(Math.random()-.5)*f.cw*.6,
    f.nx*(1.5+Math.random()*2.5),Math.random()*2,f.nz*(1.5+Math.random()*2.5),.12+Math.random()*.12,.1+Math.random()*.1,.12+Math.random()*.12,g,g,g*.95,0,false,false)}
  // glass bursts out of the windows of a cracked cell
  for(let k=0;k<4;k++)piece(PS,1,x+f.nx*.2+f.ux*(Math.random()-.5)*f.cw*.7,ym+(Math.random()-.5)*(y1-y0)*.5,z+f.nz*.2+f.uz*(Math.random()-.5)*f.cw*.7,
    f.nx*(2+Math.random()*3)+(Math.random()-.5)*2,Math.random()*2,f.nz*(2+Math.random()*3)+(Math.random()-.5)*2,.12+Math.random()*.1,.015,.1+Math.random()*.1,.45,.55,.6,0,false,true);
  sound('glass',x,ym,z)}

/* ---------------------------------------------------------------------------------------------------------------- props */
const CQ=[],CARLOG=[];let cqWin=0,cqN=0,simT=0;
function hitProp(id,dmg,owner){if(brk[id]||!(dmg>0))return false;hp[id]-=dmg;if(hp[id]>0)return false;breakProp(id,true,owner||'p',false);return true}
function breakProp(id,local,owner,quiet){if(brk[id])return;const t0=performance.now();const r=REC[id],a=r.aabb;brk[id]=1;brokenList.push(id);dirty=true;dv++;
  collapse(r);if(r.box)for(const b of r.box)boxRemove(b);
  if(G.FX.clearDecalsIn)G.FX.clearDecalsIn(a[0]-.15,a[1]-.15,a[2]-.15,a[3]+.15,a[4]+.15,a[5]+.15);
  if(r.kind==='car'){wreckAdd(r,quiet);if(local)CQ.push({t:.12+Math.random()*.18,x:(a[0]+a[3])/2,y:(a[1]+a[4])/2,z:(a[2]+a[5])/2,owner:owner||'p'});
    else if(!quiet){const p=new V3((a[0]+a[3])/2,(a[1]+a[4])/2,(a[2]+a[5])/2);G.boom(p,6,0xff7a3a);sound('car',p.x,p.y,p.z)}}
  if(!quiet)propFx(r);
  if(local&&mpLive())outDx.push(keyOf[id]);pubDv();ST.breaks++;const ms=performance.now()-t0;if(ms>ST.breakMax)ST.breakMax=ms}
function propFx(r){const a=r.aabb,cx=(a[0]+a[3])/2,cy=(a[1]+a[4])/2,cz=(a[2]+a[5])/2;if(camDist(cx,cy,cz)>150)return;
  const dx=a[3]-a[0],dy=a[4]-a[1],dz=a[5]-a[2],sz=clamp(Math.min(Math.max(dx,dz),dy)*.3,.08,.5),hot=r.kind==='car',[nc,ns,ng]=DEB[r.kind]||[3,1,0];
  const pal=r.pal&&r.pal.length?r.pal:[[.2,.2,.2]];const col=k=>{const c=pal[k%pal.length];return hot?[c[0]*.25+.02,c[1]*.25+.018,c[2]*.25+.016]:c};
  const rp=()=>[a[0]+Math.random()*dx,a[1]+Math.random()*dy,a[2]+Math.random()*dz];
  for(let k=0;k<nc;k++){const p=rp(),c=col(k),vx=(p[0]-cx)*3+(Math.random()-.5)*4,vz=(p[2]-cz)*3+(Math.random()-.5)*4,vy=2+Math.random()*(hot?9:5);
    piece(PC,1,p[0],p[1],p[2],vx,vy,vz,sz*(.6+Math.random()*.8),sz*(.5+Math.random()*.7),sz*(.6+Math.random()*.8),c[0],c[1],c[2],hot&&k%3===0?.3+Math.random()*.25:0,k<nc/2,false)}
  for(let k=0;k<ns;k++){const p=rp(),c=col(k+1),vx=(p[0]-cx)*2.5+(Math.random()-.5)*3,vz=(p[2]-cz)*2.5+(Math.random()-.5)*3;
    piece(PS,1,p[0],p[1],p[2],vx,1.5+Math.random()*4,vz,clamp(Math.max(dx,dz)*.35,.2,1.1),clamp(sz*.35,.03,.15),clamp(Math.min(dx,dz)*.5+.1,.15,.8),c[0],c[1],c[2],hot&&Math.random()<.4?.22+Math.random()*.15:0,true,false)}
  for(let k=0;k<ng;k++){const p=rp();piece(PS,1,p[0],p[1],p[2],(p[0]-cx)*3+(Math.random()-.5)*3,1+Math.random()*3,(p[2]-cz)*3+(Math.random()-.5)*3,.1+Math.random()*.14,.012,.08+Math.random()*.12,.45,.55,.6,0,false,true)}
  if(r.kind!=='car'){if(G.FX.breakBurst)G.FX.breakBurst(new V3(cx,cy,cz),clamp(Math.max(dx,dy,dz)*.5,.6,2),!!METAL[r.kind]);sound(r.kind,cx,cy,cz)}}
function wreckAdd(r,quiet){if(!WR.m)return;const c=r.car||{x:(r.aabb[0]+r.aabb[3])/2,z:(r.aabb[2]+r.aabb[5])/2,ax:1,L:4.4,W:1.9,c:[.1,.1,.1]};
  const i=WR.n++;if(i>=WR.cap){WR.n--;return}let x0=1e9,z0=1e9,x1=-1e9,z1=-1e9;for(const b of r.box||[]){x0=Math.min(x0,b.min.x);z0=Math.min(z0,b.min.z);x1=Math.max(x1,b.max.x);z1=Math.max(z1,b.max.z)}
  if(x0>x1){x0=r.aabb[0];x1=r.aabb[3];z0=r.aabb[2];z1=r.aabb[5]}
  WR.box.push(boxAdd(x0,0,z0,x1,.95,z1));
  _e.set((Math.random()-.5)*.06,c.ax?0:Math.PI/2,(Math.random()-.5)*.06);_q.setFromEuler(_e);_p.set(c.x,0,c.z);_s.set(c.L*.98,1.1,c.W*.98);_m.compose(_p,_q,_s);WR.m.setMatrixAt(i,_m);
  const pc=c.c||[.1,.1,.1];WR.m.instanceColor.array.set([.022+pc[0]*.05,.02+pc[1]*.05,.019+pc[2]*.05],i*3);WR.heat[i]=quiet?0:1;WR.ha.array[i]=WR.heat[i]*.24;WR.smoke[i]=quiet?0:7;
  WR.pos[i*3]=c.x;WR.pos[i*3+1]=1;WR.pos[i*3+2]=c.z;WR.m.count=WR.n;WR.m.visible=true;WR.m.instanceMatrix.needsUpdate=true;WR.m.instanceColor.needsUpdate=true;WR.ha.needsUpdate=true}
function tickWrecks(dt){let any=false;for(let i=0;i<WR.n;i++){if(WR.heat[i]>0){WR.heat[i]=Math.max(0,WR.heat[i]-dt*.12);WR.ha.array[i]=WR.heat[i]*WR.heat[i]*.24;any=true}
    if(WR.smoke[i]>0){const s0=WR.smoke[i];WR.smoke[i]-=dt;if(Math.floor(s0*2.5)!==Math.floor(WR.smoke[i]*2.5)&&camDist(WR.pos[i*3],1,WR.pos[i*3+2])<120)G.FX.boom(new V3(WR.pos[i*3]+(Math.random()-.5),1.2,WR.pos[i*3+2]+(Math.random()-.5)),1.1,0x1c1a18)}}
  if(any)WR.ha.needsUpdate=true}
function carQueue(dt){cqWin-=dt;if(cqWin<=0){cqWin=.2;cqN=0}
  for(let i=0;i<CQ.length;){const q=CQ[i];q.t-=dt;if(q.t<=0&&cqN<4){CQ.splice(i,1);cqN++;carBoom(q);continue}i++}}
function carBoom(q){if(CARLOG.length<400)CARLOG.push(+simT.toFixed(4));const p=new V3(q.x,q.y,q.z);G.boom(p,6,0xff7a3a);sound('car',q.x,q.y,q.z);G.FX.breakBurst&&G.FX.breakBurst(p,2,true);
  const ds=G.dsrc;D._carx=true;try{blast(p,6,120,'carx',q.owner);G.dsrc='rocket';G.splash(p,6,120,q.owner)}finally{D._carx=false;G.dsrc=ds}}

/* ---------------------------------------------------------------------------------------------------------------- public: ray / melee / blast */
const hitsT=[],hitsId=[];let _hn=null;
// t of a ray against a record (its collision boxes, its hit boxes, or its AABB); -1 if missed / origin inside
function testRec(r,o,d,far){let best=-1;
  if(r.box){for(const b of r.box){const t=slab6(o,d,b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z,far);if(t>0&&(best<0||t<best)){best=t;_hn.copy(_n)}}return best}
  const L=r.hb||[r.aabb];for(const h of L){const t=slab6(o,d,h[0],h[1],h[2],h[3],h[4],h[5],far);if(t>0&&(best<0||t<best)){best=t;_hn.copy(_n)}}return best}
function ray(o,d,tMax,dmg,kind){if(!ready||!o||!d)return null;const t0=performance.now();ST.rays++;kind=kind||'bullet';dmg=+dmg||0;
  const far=Math.min(tMax==null||!(tMax>0)?RAY_FAR:tMax,RAY_FAR);stampN++;hitsT.length=0;hitsId.length=0;
  // 2D DDA over the 16 m prop grid
  let x=o.x,z=o.z,i=Math.floor(x/GS),j=Math.floor(z/GS);const dx=d.x,dz=d.z,hl=Math.hypot(dx,dz);
  const si=dx>0?1:-1,sj=dz>0?1:-1,tdx=Math.abs(dx)>1e-9?GS/Math.abs(dx):1e9,tdz=Math.abs(dz)>1e-9?GS/Math.abs(dz):1e9;
  let tx=Math.abs(dx)>1e-9?((dx>0?(i+1)*GS-x:x-i*GS)/Math.abs(dx)):1e9,tz=Math.abs(dz)>1e-9?((dz>0?(j+1)*GS-z:z-j*GS)/Math.abs(dz)):1e9;
  let stopT=1e9;
  for(let n=0;n<80;n++){const L=pgrid.get(gk(i,j));
    if(L)for(const id of L){if(brk[id]||stamp[id]===stampN)continue;stamp[id]=stampN;const t=testRec(REC[id],o,d,far+.06);if(t>0&&t<=far+.05){hitsT.push(t);hitsId.push(id);if(!PASS[REC[id].kind]&&t<stopT)stopT=t}}
    const tn=Math.min(tx,tz);if(stopT<=tn||tn>far||hl<1e-9)break;if(tx<tz){tx+=tdx;i+=si}else{tz+=tdz;j+=sj}}
  let res=null;
  if(hitsT.length){const ord=hitsT.map((t,k)=>k).sort((a,b)=>hitsT[a]-hitsT[b]);
    for(const k of ord){const id=hitsId[k],r=REC[id],t=hitsT[k];testRec(r,o,d,far+.06);const pt=new V3(o.x+d.x*t,o.y+d.y*t,o.z+d.z*t),n=_hn.clone();
      const pass=!!PASS[r.kind],atWorld=Math.abs(t-far)<.05&&!!r.box;
      hitProp(id,dmg,'p');
      if(!atWorld)G.FX.impact(pt,n,d,kind==='frame');
      res={t:atWorld?far:t,point:pt,n,stop:!pass,id,kind:r.kind};if(!pass)break}}
  // facade cell at the world hit (tMax): the building box surface
  if((!res||!res.stop)&&tMax>0&&tMax<=RAY_FAR){const px=o.x+d.x*tMax,py=o.y+d.y*tMax,pz=o.z+d.z*tMax;const L=fgrid.get(gk(Math.floor(px/GS),Math.floor(pz/GS)));
    if(L)for(const fid of L){const f=FACES[fid],sd=(px-f.ox)*f.nx+(pz-f.oz)*f.nz;if(Math.abs(sd)>.06)continue;const ci=cellAt(f,px,py,pz);if(ci<0)continue;
      if(cst[f.org+ci]===2)continue;damageCell(f,ci,dmg*(KC[kind]!=null?KC[kind]:.1),kind!=='frame');res={t:tMax,point:new V3(px,py,pz),n:new V3(f.nx,0,f.nz),stop:true,id:-1,face:fid,cell:ci,kind:'wall'};break}}
  ST.rayMs+=performance.now()-t0;return res}
function melee(eye,dir,range,dmg,kind){if(!ready||!eye||!dir)return null;range=+range||2.5;dmg=+dmg||0;stampN++;let best=null,bd=1e9,bId=-1;const q=new V3();
  cellsOf(eye.x-range,eye.z-range,eye.x+range,eye.z+range,k=>{const L=pgrid.get(k);if(L)for(const id of L){if(brk[id]||stamp[id]===stampN)continue;stamp[id]=stampN;const r=REC[id];
    const hs=r.box?r.box.map(b=>[b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z]):(r.hb||[r.aabb]);
    for(const h of hs){q.set(clamp(eye.x,h[0],h[3]),clamp(eye.y,h[1],h[4]),clamp(eye.z,h[2],h[5]));const vx=q.x-eye.x,vy=q.y-eye.y,vz=q.z-eye.z,dd=Math.hypot(vx,vy,vz);if(dd>range)continue;
      if(dd>.4&&(vx*dir.x+vy*dir.y+vz*dir.z)/dd<COS30)continue;if(dd<bd){bd=dd;bId=id;best=q.clone()}}}});
  // a wall cell straight ahead
  let wf=-1,wc=-1,wt=1e9;cellsOf(eye.x-range,eye.z-range,eye.x+range,eye.z+range,k=>{const L=fgrid.get(k);if(L)for(const fid of L){const f=FACES[fid],dn=dir.x*f.nx+dir.z*f.nz;if(dn>-.2)continue;
    const t=((eye.x-f.ox)*f.nx+(eye.z-f.oz)*f.nz)/-dn;if(t<0||t>range||t>=wt)continue;const ci=cellAt(f,eye.x+dir.x*t,eye.y+dir.y*t,eye.z+dir.z*t);if(ci<0||cst[f.org+ci]===2)continue;wt=t;wf=fid;wc=ci}});
  if(wf>=0&&wt<bd){const f=FACES[wf],p=new V3(eye.x+dir.x*wt,eye.y+dir.y*wt,eye.z+dir.z*wt);damageCell(f,wc,dmg*(kind==='frame'?1:KC.melee),kind!=='frame');
    G.FX.impact(p,new V3(f.nx,0,f.nz),dir,kind==='frame');return{t:wt,point:p,n:new V3(f.nx,0,f.nz),stop:true,id:-1,face:wf,cell:wc,kind:'wall'}}
  if(bId<0)return null;const r=REC[bId],n=new V3().subVectors(eye,best);if(n.lengthSq()<1e-6)n.copy(dir).negate();n.normalize();
  hitProp(bId,dmg,'p');G.FX.impact(best,n,dir,kind==='frame');return{t:bd,point:best,n,stop:true,id:bId,kind:r.kind}}
function blast(pos,r,dmg,kind,owner){if(!ready||!pos||!(r>0)||!(dmg>0))return;if(D._carx&&kind!=='carx')return;kind=kind||'blast';
  const kp=KP[kind]||1;let kc=KC[kind]!=null?KC[kind]:1;if(kind==='blast'&&r<2)kc=KC.bullet;stampN++;const hitIds=[];
  cellsOf(pos.x-r,pos.z-r,pos.x+r,pos.z+r,k=>{const L=pgrid.get(k);if(L)for(const id of L){if(brk[id]||stamp[id]===stampN)continue;stamp[id]=stampN;const R=REC[id];let d=1e9;
    if(R.box){for(const b of R.box)d=Math.min(d,distBox6(pos,b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z))}else for(const h of(R.hb||[R.aabb]))d=Math.min(d,distBox6(pos,h[0],h[1],h[2],h[3],h[4],h[5]));
    if(d<r)hitIds.push(id,dmg*kp*(1-.5*d/r))}});
  for(let k=0;k<hitIds.length;k+=2)hitProp(hitIds[k],hitIds[k+1],owner);
  if(kc<=0)return;stampN++;const fl=[];
  cellsOf(pos.x-r,pos.z-r,pos.x+r,pos.z+r,k=>{const L=fgrid.get(k);if(L)for(const fid of L){if(stamp.f[fid]===stampN)continue;stamp.f[fid]=stampN;fl.push(fid)}});
  for(const fid of fl){const f=FACES[fid],sd=(pos.x-f.ox)*f.nx+(pos.z-f.oz)*f.nz;if(sd>r||sd<-(faceDD[fid]+.5))continue;
    const u=(pos.x-f.ox)*f.ux+(pos.z-f.oz)*f.uz-.35,c0=clamp(Math.floor((u-r)/f.cw),0,f.cols-1),c1=clamp(Math.floor((u+r)/f.cw),0,f.cols-1),r0=rowOf(f,pos.y-r),r1=rowOf(f,pos.y+r),s2=sd>0?sd*sd:0;
    for(let rr=r0;rr<=r1;rr++){const[y0,y1]=rowY(f,rr),iy=(y1-y0)*.3;for(let cc=c0;cc<=c1;cc++){const x0=cc*f.cw+f.cw*.3,x1=(cc+1)*f.cw-f.cw*.3;
      const du=Math.max(x0-u,0,u-x1),dy=Math.max(y0+iy-pos.y,0,pos.y-(y1-iy)),d=Math.sqrt(du*du+dy*dy+s2);if(d<r)damageCell(f,rr*f.cols+cc,dmg*kc*(1-d/r),kc<=KC.bullet)}}}}

/* ---------------------------------------------------------------------------------------------------------------- MP */
const outDx=[],outDf=[];let netT=0,dqT=0,behindT=0,zq=null,zqT=0,snapN=0,dqFloor=0;const zin=new Map();
function mpLive(){const M=WB.mp;return !!(M&&M.live&&typeof M.send==='function')}
function pubDv(){const M=WB.mp;if(!M||!M.state)return;if(dv>0)M.state.dv=dv;else delete M.state.dv}
function b64u(arr,bytes){let s='';for(const v of arr){for(let k=bytes-1;k>=0;k--)s+=String.fromCharCode((v>>>(k*8))&255)}return btoa(s)}
function unb64(str,bytes){let s;try{s=atob(String(str||''))}catch(e){return[]}const out=[];for(let i=0;i+bytes<=s.length;i+=bytes){let v=0;for(let k=0;k<bytes;k++)v=v*256+s.charCodeAt(i+k);out.push(v>>>0)}return out}
function faceSig(){return FACES.length+'x'+NC}
function encode(){const keys=[],cells=[];for(const id of brokenList)keys.push(keyOf[id]);
  for(const f of FACES){for(let ci=0;ci<f.cols*f.rows;ci++){const s=cst[f.org+ci];if(s)cells.push((f.id*512+ci)|(s<<22))}}
  return'D1.'+faceSig()+'.'+b64u(keys,4)+'.'+b64u(cells,3)}
// apply a full state (union: never un-breaks). quiet: no debris / sound (late join)
function apply(str,quiet){if(!ready||typeof str!=='string')return 0;const p=str.split('.');if(p[0]!=='D1'||p.length<4)return 0;let n=0;
  for(const k of unb64(p[2],4)){const id=byKey.get(k);if(id!==undefined&&!brk[id]){breakProp(id,false,'v',quiet!==false);n++}}
  if(p[1]===faceSig())for(const v of unb64(p[3],3)){if(applyCode(v,quiet!==false))n++}return n}
function applyCode(v,quiet){const s=(v>>>22)&3,code=v&0x3fffff,fid=code>>>9,ci=code&511,f=FACES[fid];if(!f||ci>=f.cols*f.rows||s<1)return false;
  if(cst[f.org+ci]>=s)return false;if(s===2)chp[f.org+ci]=Math.min(chp[f.org+ci],0);else chp[f.org+ci]=Math.min(chp[f.org+ci],CRACK_HP);return setCell(f,ci,s,false,quiet)}
function amResponder(reqV){const M=WB.mp,me=M.me&&M.me();if(!me||!me.id||dv<=reqV)return false;let bestId=me.id,bestV=dv;
  for(const p of M.peers()){const v=p.x&&+p.x.dv||0;if(v>bestV||(v===bestV&&String(p.id)<String(bestId))){bestV=v;bestId=p.id}}return bestId===me.id}
function netInit(){const M=WB.mp;if(!M||typeof M.on!=='function')return;
  M.on('dx',d=>{if(!ready)return;for(const k of unb64(d&&d.p,4)){const id=byKey.get(k);if(id!==undefined&&!brk[id])breakProp(id,false,'v',false)}});
  M.on('df',d=>{if(!ready)return;for(const v of unb64(d&&d.c,3))applyCode(v,false)});
  M.on('dq',(d,peer)=>{if(!ready||!mpLive())return;const v=+(d&&d.v)||0;if(zq||!amResponder(v))return;const s=encode(),k=(++snapN)&0xffff,ch=[];
    for(let i=0;i<s.length;i+=200)ch.push(s.slice(i,i+200));zq=ch.map((b,i)=>({k,o:i,n:ch.length,b}));zqT=0});
  M.on('dz',(d,peer)=>{if(!ready||!d||typeof d.b!=='string'||!(d.n>0)||d.n>400||!(d.o>=0)||d.o>=d.n)return;const id=(peer&&peer.id||'?')+':'+d.k;let e=zin.get(id);
    if(!e){e={n:d.n,got:0,parts:new Array(d.n),t:0};zin.set(id,e)}if(e.parts[d.o]===undefined){e.parts[d.o]=d.b;e.got++}
    if(e.got>=e.n){zin.delete(id);apply(e.parts.join(''),true);dqFloor=peerMax()}})}
// a snapshot that cannot be fully applied here (a local carve cap refused a hole) must not make us ask again until peers move on
function peerMax(){let mx=0;for(const p of WB.mp.peers()){const v=p.x&&+p.x.dv||0;if(v>mx)mx=v}return mx}
function netTick(dt){if(!mpLive()){outDx.length=0;outDf.length=0;zq=null;behindT=0;return}const M=WB.mp;netT+=dt;dqT-=dt;
  if(netT>=.12){netT=0;if(outDx.length){const b=outDx.splice(0,40);M.send('dx',{p:b64u(b,4)})}if(outDf.length){const b=outDf.splice(0,60);M.send('df',{c:b64u(b,3)})}}
  if(zq&&zq.length){zqT-=dt;if(zqT<=0){zqT=.11;M.send('dz',zq.shift());if(!zq.length)zq=null}}
  const mx=peerMax();
  if(mx>dv&&mx>dqFloor){behindT+=dt;if(behindT>2&&dqT<=0){M.send('dq',{v:dv});dqT=3;behindT=0}}else behindT=0;
  for(const[k,e]of zin){e.t+=dt;if(e.t>20)zin.delete(k)}}

/* ---------------------------------------------------------------------------------------------------------------- reset / count / tick */
function reset(){if(!ready)return;CQ.length=0;outDx.length=0;outDf.length=0;zq=null;zin.clear();behindT=0;dqT=0;dqFloor=0;
  if(!dirty){dv=0;pubDv();return}
  for(const id of brokenList)restoreGeo(REC[id]);brokenList.length=0;brk.fill(0);hp.set(hp0);
  if(anyCells){chp.fill(CELL_HP);cst.fill(0);tdat.fill(0);tex.needsUpdate=true;texDirty=false;anyCells=false}
  faceHoles.clear();bst.clear();carvedFaces=0;nHoled=0;nCracked=0;
  // exact original collision: same boxes, same order, grid rebuilt in the original gridAdd order
  G.boxes.length=0;for(const b of B0)G.boxes.push(b);G.grid.clear();for(const b of B0)G.gridAdd(b);
  CAV.map.clear();CAV.used=0;CAV.geo.setDrawRange(0,0);CAV.m.visible=false;CAV.dirty=false;
  clearPool(PC);clearPool(PS);nMoving=0;nRubble=0;nGlass=0;
  WR.n=0;WR.box.length=0;WR.m.count=0;WR.m.visible=false;WR.heat.fill(0);WR.smoke.fill(0);
  CARLOG.length=0;dirty=false;dv=0;pubDv()}
function count(){return{props:N,broken:brokenList.length,cells:NC,holed:nHoled,cracked:nCracked,faces:FACES.length,carvedFaces,boxes:G?G.boxes.length:0,
  debris:{moving:nMoving,rubble:nRubble,glass:nGlass},wrecks:WR.n,cavity:CAV.used,dv}}
function tick(dt){if(!ready)return;const t0=performance.now();const ts=G.FX&&G.FX.ts!=null?G.FX.ts:1,sdt=Math.min(.05,dt||0)*ts;
  simT+=sdt;if(CQ.length&&sdt>0)carQueue(sdt);
  if(sdt>0){if(PC.hw)simPool(PC,sdt);if(PS.hw)simPool(PS,sdt);if(WR.n)tickWrecks(sdt)}
  flushPool(PC);flushPool(PS);if(texDirty){tex.needsUpdate=true;texDirty=false}cavFlush();
  netTick(Math.min(.25,dt||0));
  const ms=performance.now()-t0;ST.tickMs+=ms;ST.tickN++;if(ms>ST.tickMax)ST.tickMax=ms}

/* ---------------------------------------------------------------------------------------------------------------- init */
D.init=function(g){if(ready)return D;G=g;C=WB.city;THREE=window.THREE;FX=g.FX;scene=g.scene;
  if(!C||!C.destructibles||!C.faces||!FX||!FX.debrisMat||!FX.debrisMat()||!g.gridRemove){console.warn('destruct: city/fx records missing, disabled');return D}
  const t0=performance.now();V3=THREE.Vector3;_v=new V3();_w=new V3();_n=new V3();_hn=new V3();_m=new THREE.Matrix4();_q=new THREE.Quaternion();_e=new THREE.Euler();_s=new V3();_p=new V3();
  REC=C.destructibles;N=REC.length;hp=new Float32Array(N);hp0=new Float32Array(N);brk=new Uint8Array(N);stamp=new Uint32Array(N);keyOf=new Uint32Array(N);
  for(let id=0;id<N;id++){const r=REC[id],a=r.aabb;hp[id]=hp0[id]=r.hp;
    let k=fnv(r.kind+'|'+Math.round((a[0]+a[3])*2)+'|'+Math.round((a[1]+a[4])*2)+'|'+Math.round((a[2]+a[5])*2));while(byKey.has(k))k=(k+0x9e3779b9)>>>0;keyOf[id]=k;byKey.set(k,id);
    let x0=a[0],z0=a[2],x1=a[3],z1=a[5];if(r.box)for(const b of r.box){x0=Math.min(x0,b.min.x);z0=Math.min(z0,b.min.z);x1=Math.max(x1,b.max.x);z1=Math.max(z1,b.max.z)}
    cellsOf(x0,z0,x1,z1,kk=>addTo(pgrid,kk,id))}
  FACES=C.faces;BLDS=C.blds;NC=C.dmgN;tex=C.dmgTex;tdat=tex.image.data;chp=new Float32Array(NC).fill(CELL_HP);cst=new Uint8Array(NC);stamp.f=new Uint32Array(FACES.length);faceDD=new Float32Array(FACES.length);
  for(const f of FACES){const bd=BLDS[f.b],ext=f.nx?bd.x1-bd.x0:bd.z1-bd.z0;faceDD[f.id]=Math.min(DEPTH,ext/2-.4);
    const ax=f.ox,az=f.oz,bx=f.ox+f.ux*f.len,bz=f.oz+f.uz*f.len;cellsOf(Math.min(ax,bx)-.1,Math.min(az,bz)-.1,Math.max(ax,bx)+.1,Math.max(az,bz)+.1,k=>addTo(fgrid,k,f.id))}
  B0=G.boxes.slice();
  PC=Pool(jitterBox(1,1,1,3.1),384,'destructChunks');PS=Pool(jitterBox(1,1,1,7.7),224,'destructSlabs');
  {const geo=wreckGeo(),cap=Math.max(1,REC.filter(r=>r.kind==='car').length);WR.cap=cap;const m=new THREE.InstancedMesh(geo,FX.debrisMat(),cap);m.name='destructWrecks';
    const c=new THREE.Color(.03,.03,.03);for(let i=0;i<cap;i++){m.setColorAt(i,c);_m.makeScale(0,0,0);m.setMatrixAt(i,_m)}
    WR.ha=new THREE.InstancedBufferAttribute(new Float32Array(cap),1);WR.ha.setUsage(THREE.DynamicDrawUsage);geo.setAttribute('iHeat',WR.ha);
    m.count=0;m.frustumCulled=false;m.castShadow=true;m.receiveShadow=true;m.visible=false;m.matrixAutoUpdate=false;scene.add(m);WR.m=m;WR.heat=new Float32Array(cap);WR.smoke=new Float32Array(cap);WR.pos=new Float32Array(cap*3)}
  cavInit();
  g.HK.frame.push(dt=>tick(dt));g.HK.reset.push(()=>reset());netInit();
  ready=D.ready=true;D.ray=ray;D.melee=melee;D.blast=blast;D.reset=reset;D.count=count;D.tick=tick;D.net={encode,apply};
  D.initMs=+(performance.now()-t0).toFixed(1);return D};

/* dev / test helpers */
D.dev={
  rec:id=>REC[id],faces:()=>FACES,face:id=>FACES[id],stats:()=>Object.assign({},ST,{tickAvg:ST.tickN?+(ST.tickMs/ST.tickN).toFixed(4):0,rayAvg:ST.rays?+(ST.rayMs/ST.rays).toFixed(4):0}),
  resetStats:()=>{for(const k in ST)ST[k]=0},
  find:(kind,x,z,maxD)=>{let b=-1,bd=maxD||1e9;for(let i=0;i<N;i++){const r=REC[i];if(brk[i]||(kind&&r.kind!==kind))continue;const a=r.aabb,d=Math.hypot((a[0]+a[3])/2-x,(a[2]+a[5])/2-z);if(d<bd){bd=d;b=i}}return b},
  breakId:(id,quiet)=>{if(id>=0&&id<N&&!brk[id]){breakProp(id,true,'p',!!quiet);return true}return false},
  broken:id=>!!brk[id],hp:id=>hp[id],key:id=>keyOf[id],
  cell:(fid,ci)=>{const f=FACES[fid];return f?{st:cst[f.org+ci],hp:chp[f.org+ci],tex:Array.from(tdat.slice((f.org+ci)*4,(f.org+ci)*4+4))}:null},
  hitCell:(fid,ci,dmg)=>{const f=FACES[fid];if(f)damageCell(f,ci,dmg)},
  bld:id=>{const s=bst.get(id);return s?s.boxes.map(b=>[b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z]):null},
  pockets:fid=>{const H=faceHoles.get(fid);return H?[...H]:[]},
  cellCenter:(fid,ci)=>{const f=FACES[fid],c=ci%f.cols,r=(ci/f.cols)|0,[y0,y1]=rowY(f,r),s=.35+(c+.5)*f.cw;return[f.ox+f.ux*s,(y0+y1)/2,f.oz+f.uz*s,f.nx,f.nz]},
  pools:()=>({chunks:PC&&PC.hw,slabs:PS&&PS.hw,wrecks:WR.n,cav:CAV.used}),
  carLog:()=>CARLOG.slice(),queue:()=>CQ.length,
  mpOut:()=>({dx:outDx.length,df:outDf.length,zq:zq?zq.length:0})};
})();
