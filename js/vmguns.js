/* Wireburn viewmodel guns: the EMBER-12 pistol ("grounded" design) and the frame cockpit rotary cannons.
   Registers WB.vm.gunBuilder and WB.vm.cannonBuilder (dev/GUNS.md). Load right after js/vm.js. */
/* Wireburn pistol variant "grounded" (dev/guns/pistol-grounded.js) -> sets WB.vm.gunBuilder(M,H,kit)
   The Ember-12 rebuilt as a believable modern competition / service pistol that keeps its identity:
   - polymer frame: dust cover with an accessory rail, squared trigger guard, raked grip with stippled panels, stippled
     front strap, backstrap insert, moulded magwell flare, index ledge, beavertail; pins, slide stop, takedown, serial plate
   - long nitride slide: cut rear + front serrations, ejection port showing the hood + round chamber, extractor, top lightening
     cut over the barrel, optic cover plate with screws, blacked rear sight with cyan luminous dots, fibre front sight
   - three-port compensator with side vents on the barrel, stainless barrel and guide rod visible when the slide cycles
   - slim OLED round counter on the rear of the slide (same drawAmmo API)
   - steel magazine: feed lips, top round, witness holes, polymer base pad with an aluminium insert
   One custom PBR material (per-vertex roughness / metalness / edge wear / stipple / AO / emissive, decal atlas for the
   engravings), 4 draw calls in all: frame, slide, magazine, display. Anodised orange only on the trigger, mag release and
   the fibre sight; cyan only on the display and the sight dots. */
(function(){
'use strict';
if(/[?&](base|gunbase)\b/.test(location.search))return;   // dev pages: baseline comparison without this variant
const WB=window.WB=window.WB||{};const vm=WB.vm;if(!vm)return;
const V2=THREE.Vector2,V3=THREE.Vector3,M4=THREE.Matrix4,PI=Math.PI,TAU=PI*2;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const _c=new THREE.Color();
function lin(hex,k){_c.setHex(hex).convertSRGBToLinear();k=k===undefined?1:k;return[_c.r*k,_c.g*k,_c.b*k]}

/* ------------------------------------------------------------ 2D profile helpers (metres) */
function sArea(p){let s=0;for(let i=0,n=p.length;i<n;i++){const q=p[i],r=p[(i+1)%n];s+=q[0]*r[1]-r[0]*q[1]}return s/2}
const ccw=p=>sArea(p)<0?p.slice().reverse():p;
// fillet the corners: r = radius or per-corner array (0 keeps the corner sharp). Arc steps stay under ~26 deg so the
// crease normals blend them; interior arc points carry an edge flag (3rd element) used for edge wear.
function fil(p,r){const n=p.length,o=[];
  for(let i=0;i<n;i++){const P=p[i],A=p[(i+n-1)%n],B=p[(i+1)%n],ri=Array.isArray(r)?r[i]:r;
    if(!ri){o.push([P[0],P[1],0]);continue}
    let ax=A[0]-P[0],ay=A[1]-P[1],bx=B[0]-P[0],by=B[1]-P[1];const la=Math.hypot(ax,ay),lb=Math.hypot(bx,by);ax/=la;ay/=la;bx/=lb;by/=lb;
    const ang=Math.acos(clamp(ax*bx+ay*by,-1,1));if(ang>PI-.01||ang<.01){o.push([P[0],P[1],0]);continue}
    const hf=ang/2;let t=ri/Math.tan(hf),rr=ri;const tm=Math.min(la,lb)*.48;if(t>tm){t=tm;rr=t*Math.tan(hf)}
    const sx=ax+bx,sy=ay+by,sl=Math.hypot(sx,sy),d=rr/Math.sin(hf),cx=P[0]+sx/sl*d,cy=P[1]+sy/sl*d;
    const a1=Math.atan2(P[1]+ay*t-cy,P[0]+ax*t-cx);let da=Math.atan2(P[1]+by*t-cy,P[0]+bx*t-cx)-a1;while(da>PI)da-=TAU;while(da<-PI)da+=TAU;
    const ns=Math.max(1,Math.ceil(Math.abs(da)/(PI/7)));
    for(let k=0;k<=ns;k++){const a=a1+da*k/ns;o.push([cx+Math.cos(a)*rr,cy+Math.sin(a)*rr,(k>0&&k<ns)||ns===1?1:.35])}}
  return o}
// inset a CCW polygon by d along the vertex miters (small offsets only)
function inset(p,d){const n=p.length,o=new Array(n);
  for(let i=0;i<n;i++){const A=p[(i+n-1)%n],P=p[i],B=p[(i+1)%n];
    let ex=P[0]-A[0],ey=P[1]-A[1],l=Math.hypot(ex,ey)||1;const n1x=ey/l,n1y=-ex/l;
    ex=B[0]-P[0];ey=B[1]-P[1];l=Math.hypot(ex,ey)||1;const n2x=ey/l,n2y=-ex/l;
    let mx=n1x+n2x,my=n1y+n2y;const ml=Math.hypot(mx,my);if(ml<1e-6){mx=n1x;my=n1y}else{mx/=ml;my/=ml}
    const c=Math.max(.4,mx*n1x+my*n1y);o[i]=[P[0]-mx*d/c,P[1]-my*d/c,P[2]||0]}
  return o}
function circ(r,n,cx,cy){const o=[];for(let i=0;i<n;i++){const a=i/n*TAU;o.push([cx+Math.cos(a)*r,cy+Math.sin(a)*r,0])}return o}
// sweep a section (a,b) along c from z0 to z1 with rounded end bevels (b0 at z0, b1 at z1), caps with optional holes.
// Outputs non-indexed positions plus an 'edg' attribute (1 on bevels / fillet arcs) for edge wear.
function XS(sec,z0,z1,o){o=o||{};sec=ccw(sec);const b0=o.b0||0,b1=o.b1||0,K=o.k||3,R=[];
  if(b0>0)for(let j=K;j>=1;j--){const th=j/K*PI/2;R.push([inset(sec,b0*(1-Math.cos(th))),z0+b0-b0*Math.sin(th),Math.sin(2*th)])}
  R.push([sec,z0+b0,0]);R.push([sec,z1-b1,0]);
  if(b1>0)for(let j=1;j<=K;j++){const th=j/K*PI/2;R.push([inset(sec,b1*(1-Math.cos(th))),z1-b1+b1*Math.sin(th),Math.sin(2*th)])}
  const P=[],E=[],n=sec.length;
  for(let r=0;r<R.length-1;r++){const A=R[r][0],za=R[r][1],ea=R[r][2],B=R[r+1][0],zb=R[r+1][1],eb=R[r+1][2];if(zb-za<1e-7)continue;
    for(let i=0;i<n;i++){const j=(i+1)%n,a0=A[i],a1=A[j],c0=B[i],c1=B[j];
      const e00=Math.max(ea,a0[2]||0),e01=Math.max(ea,a1[2]||0),e10=Math.max(eb,c0[2]||0),e11=Math.max(eb,c1[2]||0);
      P.push(a0[0],a0[1],za,a1[0],a1[1],za,c1[0],c1[1],zb, a0[0],a0[1],za,c1[0],c1[1],zb,c0[0],c0[1],zb);E.push(e00,e01,e11,e00,e11,e10)}}
  const cap=(ring,z,sg,holes)=>{const ct=ring.map(q=>new V2(q[0],q[1])),hs=(holes||[]).map(h=>h.map(q=>new V2(q[0],q[1])));
    const f=THREE.ShapeUtils.triangulateShape(ct,hs),all=ct.concat(...hs);
    for(const t of f){let a=all[t[0]],b=all[t[1]],c=all[t[2]];if(((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))*sg<0){const s=b;b=c;c=s}
      P.push(a.x,a.y,z,b.x,b.y,z,c.x,c.y,z);E.push(0,0,0)}};
  if(o.c0!==false)cap(R[0][0],R[0][1],-1,o.h0);
  if(o.c1!==false)cap(R[R.length-1][0],R[R.length-1][1],1,o.h1);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('edg',new THREE.Float32BufferAttribute(E,1));return g}
const MPX=new M4().set(0,0,1,0, 0,1,0,0, -1,0,0,0, 0,0,0,1);   // side profile (fwd, up) swept across (x) -> gun space (muzzle -Z)
const MUP=new M4().set(1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1);   // section (x, fwd) swept along up -> gun space
function PX(prof,hw,b,o){const g=XS(prof,-hw,hw,Object.assign({b0:b,b1:b},o||{}));g.applyMatrix4(MPX);return g}
function BX(w,h,d,r,b){return XS(fil([[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]],r),-d/2,d/2,{b0:b,b1:b})}
function flipW(g){const a=g.attributes.position.array,e=g.attributes.edg&&g.attributes.edg.array;
  for(let i=0;i<a.length;i+=9)for(let j=0;j<3;j++){const t=a[i+3+j];a[i+3+j]=a[i+6+j];a[i+6+j]=t}
  if(e)for(let i=0;i<e.length;i+=3){const t=e[i+1];e[i+1]=e[i+2];e[i+2]=t}}
// lathe about +Y, (r,y) points; dir=1 faces away from the axis, -1 toward it (bores)
function LA(pts,seg,dir){const g=new THREE.LatheGeometry(pts.map(a=>new V2(Math.max(1e-5,a[0]),a[1])),seg||16).toNonIndexed();
  for(const k of Object.keys(g.attributes))if(k!=='position')g.deleteAttribute(k);
  const p=g.attributes.position.array;let s=0;
  for(let i=0;i<p.length;i+=9){const ax=p[i+3]-p[i],ay=p[i+4]-p[i+1],az=p[i+5]-p[i+2],bx=p[i+6]-p[i],by=p[i+7]-p[i+1],bz=p[i+8]-p[i+2];
    s+=(ay*bz-az*by)*(p[i]+p[i+3]+p[i+6])+(ax*by-ay*bx)*(p[i+2]+p[i+5]+p[i+8])}
  if(s*(dir||1)<0)flipW(g);return g}
const CYL=(r,len,ch,seg)=>LA([[0,-len/2],[r-ch,-len/2],[r,-len/2+ch],[r,len/2-ch],[r-ch,len/2],[0,len/2]],seg||16);

/* ------------------------------------------------------------ weighted crease normals */
// Each vertex averages the faces around it that are within `deg` of its own face, weighted by the area of the whole
// plane those faces belong to: flat faces stay flat, bevels and fillets carry the shading transition (hard-surface look).
function crease(g,deg){const p=g.attributes.position.array,n=p.length/3,nt=n/3,ca=Math.cos((deg||40)*PI/180);
  const fu=new Float32Array(nt*3),fa=new Float32Array(nt),pk=new Float64Array(nt),PA=new Map();
  for(let t=0;t<nt;t++){const i=t*9,ax=p[i+3]-p[i],ay=p[i+4]-p[i+1],az=p[i+5]-p[i+2],bx=p[i+6]-p[i],by=p[i+7]-p[i+1],bz=p[i+8]-p[i+2];
    const cx=ay*bz-az*by,cy=az*bx-ax*bz,cz=ax*by-ay*bx,l=Math.hypot(cx,cy,cz)||1e-30;const ux=cx/l,uy=cy/l,uz=cz/l;fu[t*3]=ux;fu[t*3+1]=uy;fu[t*3+2]=uz;
    const d=ux*p[i]+uy*p[i+1]+uz*p[i+2];const k=(Math.round(ux*400)+400)+801*((Math.round(uy*400)+400)+801*((Math.round(uz*400)+400)+801*(Math.round(d*2e4)+20000)));
    pk[t]=k;fa[t]=l/2;PA.set(k,(PA.get(k)||0)+l/2)}
  for(let t=0;t<nt;t++)fa[t]=PA.get(pk[t]);
  const M=new Map(),q=1e5,K=new Float64Array(n);
  for(let i=0;i<n;i++){const k=(Math.round(p[i*3]*q)+50000)+(Math.round(p[i*3+1]*q)+50000)*100003+(Math.round(p[i*3+2]*q)+50000)*10000600009;K[i]=k;const a=M.get(k);if(a)a.push(i);else M.set(k,[i])}
  const N=new Float32Array(n*3);
  for(let i=0;i<n;i++){const t=(i/3)|0,a=M.get(K[i]),ux=fu[t*3],uy=fu[t*3+1],uz=fu[t*3+2];let sx=0,sy=0,sz=0;
    for(let k=0;k<a.length;k++){const u=(a[k]/3)|0,vx=fu[u*3],vy=fu[u*3+1],vz=fu[u*3+2];if(ux*vx+uy*vy+uz*vz>=ca){const w=fa[u];sx+=vx*w;sy+=vy*w;sz+=vz*w}}
    const l=Math.hypot(sx,sy,sz)||1;N[i*3]=sx/l;N[i*3+1]=sy/l;N[i*3+2]=sz/l}
  g.setAttribute('normal',new THREE.BufferAttribute(N,3));return fu}

/* ------------------------------------------------------------ geometry bin: one mesh, one material, per-vertex surface */
const _m=new M4(),_q=new THREE.Quaternion(),_e=new THREE.Euler(),_p=new V3(),_s=new V3();
const vf=(v,x,y,z,a,b,c)=>typeof v==='function'?v(x,y,z,a,b,c):v;
class GB{constructor(){this.a={position:[],normal:[],uv:[],color:[],pbr:[],aux:[],dec:[],edg:[]};this.tris=0}
  // o: p,r,s,m transform | c colour hex, k brightness | R rough, M metal, W wear, S stipple, N normal strength, E emissive,
  //    ao, dr decal row, dec(x,y,z,nx,ny,nz)->[u,v]|null, edge (override), d uv density, cr crease angle. Values may be fn(x,y,z,nx,ny,nz).
  add(g,o){o=o||{};if(g.index)g=g.toNonIndexed();
    for(const k of Object.keys(g.attributes))if(k!=='position'&&k!=='edg')g.deleteAttribute(k);
    _m.identity();if(o.p||o.r||o.s){const r=o.r||[0,0,0];_e.set(r[0],r[1],r[2],o.ro||'XYZ');_m.compose(_p.fromArray(o.p||[0,0,0]),_q.setFromEuler(_e),_s.fromArray(o.s||[1,1,1]))}
    if(o.m)_m.premultiply(o.m);
    g.applyMatrix4(_m);if(_m.determinant()<0)flipW(g);
    const fu=crease(g,o.cr);
    const P=g.attributes.position.array,Nn=g.attributes.normal.array,Ed=g.attributes.edg?g.attributes.edg.array:null,n=P.length/3,A=this.a,d=o.d||28;
    const col=Array.isArray(o.c)?o.c:lin(o.c===undefined?0x808080:o.c,o.k);
    const R=o.R===undefined?.5:o.R,Mt=o.M||0,W=o.W||0,S=o.S||0,AO=o.ao===undefined?1:o.ao,E=o.E||0,NS=o.N===undefined?1:o.N,DR=o.dr||0;
    for(let i=0;i<n;i++){const t=(i/3)|0,x=P[i*3],y=P[i*3+1],z=P[i*3+2],nx=fu[t*3],ny=fu[t*3+1],nz=fu[t*3+2];
      A.position.push(x,y,z);A.normal.push(Nn[i*3],Nn[i*3+1],Nn[i*3+2]);
      const ax=Math.abs(nx),ay=Math.abs(ny),az=Math.abs(nz);
      if(ax>=ay&&ax>=az)A.uv.push(z*d,y*d);else if(ay>=az)A.uv.push(x*d,z*d);else A.uv.push(x*d,y*d);
      const cm=o.cf?o.cf(x,y,z,nx,ny,nz):1;A.color.push(col[0]*cm,col[1]*cm,col[2]*cm);
      A.pbr.push(vf(R,x,y,z,nx,ny,nz),vf(Mt,x,y,z,nx,ny,nz),vf(W,x,y,z,nx,ny,nz),vf(S,x,y,z,nx,ny,nz));
      A.aux.push(vf(AO,x,y,z,nx,ny,nz),vf(E,x,y,z,nx,ny,nz),vf(NS,x,y,z,nx,ny,nz),vf(DR,x,y,z,nx,ny,nz));
      const dv=o.dec?o.dec(x,y,z,nx,ny,nz):null;A.dec.push(dv?dv[0]:-1,dv?dv[1]:-1);
      A.edg.push(o.edge!==undefined?vf(o.edge,x,y,z,nx,ny,nz):Ed?Ed[i]:0)}
    this.tris+=n/3;g.dispose();return this}
  geo(){const g=new THREE.BufferGeometry(),A=this.a,sz={position:3,normal:3,uv:2,color:3,pbr:4,aux:4,dec:2,edg:1};
    for(const k in sz)g.setAttribute(k,new THREE.BufferAttribute(new Float32Array(A[k]),sz[k]));
    g.addGroup(0,A.position.length/3,0);g.computeBoundingSphere();this.a=null;return g}}

/* ------------------------------------------------------------ textures (generated once, cached in WB.T) */
function makeTex(){const T=WB.T;return T.once('gg-grounded-tex',()=>{const t0=performance.now(),n=256,N=n*n,r=T.rng(4242);
  const line=(arr,cnt,dep,len,mode)=>{for(let i=0;i<cnt;i++){const x0=r()*n,y0=r()*n,a=(r()<.55?(r()-.5)*.6:r()*TAU),L=3+r()*len*(r()<.12?2.5:1),ca=Math.cos(a),sa=Math.sin(a),w=dep*(.35+r()*.65);
      for(let s=0;s<L;s+=.5){const k=(((y0+sa*s)|0)&(n-1))*n+(((x0+ca*s)|0)&(n-1));const f=w*(1-.6*s/L);if(mode)arr[k]=Math.max(arr[k],f);else arr[k]-=f}}};
  // micro surface: fine grain + faint handling scratches (metal and smooth polymer)
  const h=new Float32Array(N);for(let y=0;y<n;y++)for(let x=0;x<n;x++){const u=x/n,v=y/n;h[y*n+x]=T.fbm(u,v,32,2,11)*.5+T.vnoise(x*.5,y*.5,128,5)*.22}
  line(h,70,.22,22,0);
  const micro=T.tex(T.normalCanvas(h,n,1));
  // moulded stipple: shallow dimples
  const hs=T.field(n,(u,v)=>{const c=T.cell(u,v,40,5);return Math.min(1,c*2.3)*.9+T.vnoise(u*64,v*64,64,3)*.1});
  const stip=T.tex(T.normalCanvas(hs,n,2.2));
  // mask: R grunge (wear breakup), G roughness breakup, B fine scratches
  const sc=new Float32Array(N);line(sc,150,1,18,1);
  const mask=T.tex(T.pixels(n,(u,v,x,y)=>{const g=T.fbm(u,v,6,4,31),gg=T.fbm(u,v,20,3,47);return[clamp((g-.5)*2.4+.5,0,1)*255,gg*255,sc[y*n+x]*255]}));
  return{micro,stip,mask,ms:+(performance.now()-t0).toFixed(1)}})}
// engraving / marking atlas: 4 rows of 512x64 (8:1), row 1 at the bottom (v 0..0.25)
function decalTex(){const T=WB.T;return T.once('gg-grounded-dec',()=>{const F='"Chakra Petch","Rajdhani","Arial Narrow",sans-serif';
  const c=T.canvas(512,256,(x)=>{x.clearRect(0,0,512,256);const row=(i,f)=>{x.save();x.translate(0,256-i*64);f();x.restore()};
    row(1,()=>{x.fillStyle='rgb(178,176,180)';x.textBaseline='middle';x.font='600 46px '+F;x.fillText('EMBER-12',4,33);
      x.fillRect(262,12,2,42);x.font='500 19px '+F;x.fillText('11.4×24 HV',280,21);x.fillText('WB ARMATURE',280,46)});
    row(2,()=>{x.fillStyle='rgb(178,176,180)';x.textBaseline='middle';x.font='500 21px '+F;x.fillText('WB ARMATURE  ·  SECTOR 7 PRIME',6,22);x.fillText('EM12-004471  ·  PROOF 3',6,47)});
    row(3,()=>{for(let i=0;i<4;i++){const cx=64+i*124;x.fillStyle='rgb(10,9,9)';x.beginPath();x.arc(cx,32,17,0,TAU);x.fill();
        x.fillStyle='rgb(150,108,48)';x.beginPath();x.ellipse(cx+2,33,11,13,0,0,TAU);x.fill();x.fillStyle='rgb(205,160,90)';x.beginPath();x.ellipse(cx+5,29,4,6,0,0,TAU);x.fill();
        x.fillStyle='rgb(150,148,150)';x.font='600 20px '+F;x.textBaseline='middle';x.textAlign='left';x.fillText(String(12-i*3),cx+26,33)}});
    row(4,()=>{x.fillStyle='rgb(34,33,36)';x.textBaseline='middle';x.font='600 34px '+F;x.fillText('EM12 · 004471',14,34);x.font='500 22px '+F;x.fillText('WB',440,34)})});
  return T.tex(c,{srgb:true,wrap:false})})}

/* ------------------------------------------------------------ material */
function makeMat(TX,DEC,rows){   // rows: decal atlas rows (Ember-12 atlas: 4; the arsenal atlas shares this program with its own rows)
  const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,metalness:0,normalMap:TX.micro,normalScale:new V2(1,1)});
  const U={tStip:{value:TX.stip},tMask:{value:TX.mask},tDec:{value:DEC},uBare:{value:new THREE.Color().fromArray(lin(0xa9a7a4))},uRows:{value:rows||4}};
  m.onBeforeCompile=sh=>{Object.assign(sh.uniforms,U);
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 pbr;attribute vec4 aux;attribute vec2 dec;attribute float edg;\nvarying vec4 vPbr;varying vec4 vAux;varying vec2 vDec;varying float vEdg;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvPbr=pbr;vAux=aux;vDec=dec;vEdg=edg;');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D tStip;uniform sampler2D tMask;uniform sampler2D tDec;uniform vec3 uBare;uniform float uRows;\nvarying vec4 vPbr;varying vec4 vAux;varying vec2 vDec;varying float vEdg;')
      .replace('#include <roughnessmap_fragment>',`
vec3 gM=texture2D(tMask,vUv*.29).rgb, gM2=texture2D(tMask,vUv*1.13+vec2(.37,.61)).rgb;
float gW=vPbr.z*smoothstep(.45,.75,vEdg*(.3+.8*gM.r)+gM2.r*.14);
gW=max(gW,vPbr.z*smoothstep(.86,.99,gM2.b)*.18);
diffuseColor.rgb*=.96+.08*gM2.g;
diffuseColor.rgb=mix(diffuseColor.rgb,uBare,gW);
float roughnessFactor=clamp(vPbr.x*(.9+.2*gM.g),.05,1.);
roughnessFactor=mix(roughnessFactor,.28,gW);
float gIn=step(.5,vAux.w)*step(0.,vDec.x)*step(vDec.x,1.)*step(0.,vDec.y)*step(vDec.y,1.);
vec4 gD=texture2D(tDec,vec2(clamp(vDec.x,0.,1.),(floor(vAux.w+.5)-1.+clamp(vDec.y,0.,1.))/uRows));
float gDa=gD.a*gIn;
diffuseColor.rgb=mix(diffuseColor.rgb,gD.rgb,gDa);roughnessFactor=mix(roughnessFactor,.52,gDa);`)
      .replace('#include <metalnessmap_fragment>','float metalnessFactor=mix(vPbr.y,1.,max(gW,gDa*vPbr.z));')
      .replace('#include <normal_fragment_maps>',`
vec3 mapN=mix(texture2D(normalMap,vUv).xyz,texture2D(tStip,vUv*.9).xyz,vPbr.w)*2.-1.;
mapN.xy*=normalScale*vAux.z;
normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);`)
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vColor*vAux.y;')
      .replace('#include <aomap_fragment>',`#include <aomap_fragment>
float gAO=vAux.x;
reflectedLight.indirectDiffuse*=gAO;reflectedLight.indirectSpecular*=gAO*gAO;
reflectedLight.directDiffuse*=mix(1.,gAO,.5);reflectedLight.directSpecular*=mix(1.,gAO,.65);`)};
  m.customProgramCacheKey=()=>'wb-gun-grounded-v1';
  m.name='gun-grounded';return m}

/* ------------------------------------------------------------ surfaces */
const SURF={
  nit:  {c:0x3d3c43,R:.4,M:.62,W:1,N:.22,d:22},             // nitride slide / comp
  poly: {c:0x24232a,R:.56,M:0,W:0,N:.55,d:30},              // moulded polymer frame
  stip: {c:0x26252c,R:.78,M:0,W:0,S:1,N:1,d:30},            // stippled polymer
  steel:{c:0xb4b1ad,R:.28,M:1,W:0,N:.06,d:14},               // bare stainless (barrel, rod)
  dkst: {c:0x4a4950,R:.36,M:.9,W:.8,N:.25,d:22},             // black steel small parts
  org:  {c:0xd8532a,R:.33,M:.82,W:.5,N:.3,d:24},            // anodised orange controls
  alu:  {c:0x313137,R:.42,M:.85,W:.65,N:.4,d:22},           // dark anodised aluminium
  brass:{c:0xc8963e,R:.28,M:1,W:0,N:.25,d:18},
  glass:{c:0x0b0c0f,R:.16,M:0,W:0,N:.1,d:20}};
const S=(k,o)=>Object.assign({},SURF[k],o||{});

/* ------------------------------------------------------------ dimensions (gun space: origin top-back of grip, muzzle -Z) */
const BORE=.033;
const SW=.014,SB=.0165,SC=.0445,ST=.0505,STW=.0095;          // slide half width, bottom, chamfer start, top, top-flat half width
const SR=-.030,SN=.1995;                                     // slide rear / nose (x_p = distance forward = -z)
const NI=SW-.0008,NB=.0200,NT=.0418;                         // serration notch
const PF=.0262,PX0=-.0025;                                   // ejection port floor / inner wall
const WX=.0042,WF=.0362;                                     // top lightening cut
const RF=[.0005,.0005,.0025,.0016,.0016,.0025];
const secFull=()=>fil([[-SW,SB],[SW,SB],[SW,SC],[STW,ST],[-STW,ST],[-SW,SC]],RF);
const secSerr=()=>fil([[-SW,SB],[SW,SB],[SW,NB],[NI,NB],[NI,NT],[SW,NT],[SW,SC],[STW,ST],[-STW,ST],[-SW,SC],[-SW,NT],[-NI,NT],[-NI,NB],[-SW,NB]],
  [.0005,.0005,.0002,0,0,.0002,.0025,.0016,.0016,.0025,.0002,0,0,.0002]);
const secPort=()=>fil([[-SW,SB],[SW,SB],[SW,PF],[PX0,PF],[PX0,ST],[-STW,ST],[-SW,SC]],[.0005,.0005,.0005,0,.0005,.0016,.0025]);
const secTop=(hw,fl)=>fil([[-SW,SB],[SW,SB],[SW,SC],[STW,ST],[hw,ST],[hw,fl],[-hw,fl],[-hw,ST],[-STW,ST],[-SW,SC]],[.0005,.0005,.0025,.0016,.0004,0,0,.0004,.0016,.0025]);

function buildSlide(sl){
  const inNotch=(x,y)=>Math.abs(x)<SW-.0002&&y>NB-.0001&&y<NT+.0001;
  const segAO=(x,y,z,nx,ny,nz)=>{
    if(Math.abs(nx)>.9&&inNotch(x,y))return .6;                                    // serration groove floor
    if(Math.abs(ny)>.9&&Math.abs(x)>NI-.0001&&(Math.abs(y-NB)<.0002||Math.abs(y-NT)<.0002))return .6;
    if(ny>.9&&y<PF+.0002&&x>PX0-.0001)return .38;                                   // port floor
    if(nx>.9&&Math.abs(x-PX0)<.0002&&y>PF)return .45;                                // port inner wall
    if(ny>.9&&Math.abs(y-WF)<.0002)return .3;                                        // lightening cut floor
    if(Math.abs(nx)>.9&&Math.abs(x)<WX+.0002&&y>WF-.0001)return .5;                 // its walls
    if(Math.abs(nz)>.9&&y<ST-.0003&&z<.02&&z>-.19){                                  // port / cut end walls
      if(x>PX0-.0002&&y>PF-.0002)return .55;if(Math.abs(x)<WX+.0002&&y>WF-.0002)return .5}
    return ny<-.8?.55:1};
  const txt=(x,y,z,nx)=>{const xp=-z;if(nx>.9)return[(xp-.0085)/.052,(y-.0298)/.0065];if(nx<-.9)return[(.0605-xp)/.052,(y-.0298)/.0065];return null};
  const segs=[[SR,.0035,secSerr,.0012,0],[.0035,.064,secFull,0,0,1],[.064,.106,secPort],[.106,.118,secFull],[.118,.150,()=>secTop(WX,WF)],[.150,.154,secFull],[.154,.184,secSerr],[.184,SN,secFull,0,.0016]];
  for(const s of segs)sl.add(XS(s[2](),-s[1],-s[0],{b1:s[3]||0,b0:s[4]||0}),S('nit',{ao:segAO,dr:s[5]?(x,y,z,nx)=>nx>.9?1:nx<-.9?2:0:0,dec:s[5]?txt:null}));
  // cut serrations: raised teeth in the notch, swept forward 8 deg
  const sk=(NT-NB)*Math.tan(8*PI/180),tw=.0017;
  const teeth=(x0,x1,cnt)=>{for(let i=0;i<cnt;i++){const a=x0+(x1-x0-tw-sk)*i/(cnt-1);
      const pr=fil([[a,NB],[a+tw,NB],[a+tw+sk,NT],[a+sk,NT]],.00022);
      for(const s of[-1,1])sl.add(PX(pr,.00052,.00022),S('nit',{p:[s*(SW-.0005),0,0],ao:(x)=>.68+.32*clamp((Math.abs(x)-NI)/(SW-NI),0,1)}))}};
  teeth(-.0268,.0012,8);teeth(.1562,.1818,7);
  // extractor (right side, behind the port)
  sl.add(PX(fil([[.050,.0293],[.0636,.0293],[.0641,.0336],[.050,.0336]],[.0005,.0002,.0002,.0005]),.0003,.0001),S('dkst',{p:[SW+.0001,0,0]}));
  sl.add(CYL(.0011,.0006,.0001,12),S('dkst',{p:[SW+.0002,.0314,-.0535],r:[0,0,PI/2]}));
  // optic cover plate + two cap screws
  sl.add(XS(fil([[-.0087,ST-.0003],[.0087,ST-.0003],[.0087,ST+.0006],[-.0087,ST+.0006]],[0,0,.0004,.0004]),-.029,.0095,{b0:.0005,b1:.0005}),S('nit',{c:0x434249,R:.42}));
  for(const xp of[-.0045,.0225]){sl.add(CYL(.0017,.0007,.0002,16),S('dkst',{p:[0,ST+.0009,-xp],W:.5}));
    sl.add(CYL(.0008,.0003,0,6),S('glass',{p:[0,ST+.00115,-xp],ao:.3,R:.6}))}
  // rear sight: blacked, U notch, cyan luminous dots
  sl.add(XS(fil([[-.0092,ST-.0004],[.0092,ST-.0004],[.0092,ST+.0032],[.0072,ST+.0058],[.0022,ST+.0058],[.0022,ST+.0024],[-.0022,ST+.0024],[-.0022,ST+.0058],[-.0072,ST+.0058],[-.0092,ST+.0032]],
    [.0004,.0004,.0008,.0005,.0003,.0004,.0004,.0003,.0005,.0008]),.0122,.0244,{b0:.0006,b1:.0004}),S('dkst',{c:0x26262a,R:.62,M:.5,W:.5}));
  for(const s of[-1,1])sl.add(CYL(.00085,.0004,0,12),{p:[s*.0052,ST+.0035,.0245],r:[PI/2,0,0],c:0x7fe6ff,k:.35,E:3.2,R:.3});
  // fibre front sight
  sl.add(XS(fil([[-.0042,ST-.0004],[.0042,ST-.0004],[.0033,ST+.0013],[-.0033,ST+.0013]],.0003),-.1968,-.1852,{b0:.0003,b1:.0003}),S('dkst',{c:0x26262a,R:.6,M:.5}));
  sl.add(XS(fil([[-.0021,ST],[.0021,ST],[.0019,ST+.0060],[-.0019,ST+.0060]],[0,0,.0006,.0006]),-.1965,-.1855,{b0:.0003,b1:.0003}),S('dkst',{c:0x26262a,R:.6,M:.5}));
  sl.add(CYL(.00085,.0113,.0001,10),{p:[0,ST+.0041,-.1909],r:[PI/2,0,0],c:0xff6a1a,k:1,E:1.4,R:.25});
  // round-counter bezel on the rear face
  sl.add(XS(fil([[-.0113,.0238],[.0113,.0238],[.0113,.0413],[-.0113,.0413]],.0013),.0296,.0311,{b1:.0005}),S('glass',{ao:.9}));
  // guide-rod / barrel bushing ring on the nose
  sl.add(LA([[.0080,0],[.0086,.0003],[.0086,.0006],[.0080,.0009]],20),S('dkst',{p:[0,BORE,-SN-.0001],r:[-PI/2,0,0],ao:.6}));
}

function buildFrame(fr){
  // dust cover / upper frame + beavertail
  const fu=[[-.0315,.0161],[.1835,.0161],[.1878,.0122],[.1878,.0018],[.1840,-.0032],[.040,-.0032],[.035,-.0085],[-.016,-.0085],
    [-.0245,-.0072],[-.0335,-.0052],[-.0388,-.0012],[-.0380,.0036],[-.0336,.0076],[-.0315,.0102]];
  fr.add(PX(fil(fu,[.0005,.0006,.0012,.0014,.0015,.0008,0,0,.004,.004,.003,.003,.002,.0008]),.0131,.0011),S('poly',{ao:(x,y,z,nx,ny)=>ny<-.8?.62:y>.0148?.72:1}));
  // grip (raked, rounded straps; front and back straps stippled)
  const gp=[[.0465,-.0045],[.0445,-.0300],[.0405,-.0500],[.0355,-.0740],[.0300,-.0980],[.0255,-.1160],[.0228,-.1275],
    [.0140,-.1295],[-.0395,-.1295],[-.0425,-.1250],[-.0395,-.1010],[-.0335,-.0730],[-.0275,-.0480],[-.0235,-.0300],[-.0222,-.0190],
    [-.0248,-.0110],[-.0300,-.0072],[-.0200,-.0040],[.0200,-.0040]];
  fr.add(PX(fil(gp,[0,.01,.02,.02,.02,.01,.004,.003,.003,.004,.02,.02,.02,.01,.006,.004,.002,0,0]),.0155,.0042,{k:4}),
    S('poly',{S:(x,y,z,nx,ny,nz)=>(nz<-.55&&y<-.03&&y>-.114)?1:0,R:(x,y,z,nx,ny,nz)=>(nz<-.55&&y<-.03&&y>-.114)?.78:.56,ao:(x,y)=>y>-.0095?.7:1}));
  // interchangeable backstrap insert (stippled, sits a hair proud of the grip, pinned at the bottom)
  const bs=[[-.0222,-.0200],[-.0235,-.0300],[-.0275,-.0480],[-.0335,-.0730],[-.0395,-.1010],[-.0425,-.1250],[-.0395,-.1295],[-.0300,-.1295],[-.0300,-.1200],
    [-.0272,-.1010],[-.0215,-.0730],[-.0158,-.0480],[-.0120,-.0300],[-.0110,-.0200]];
  fr.add(PX(fil(bs.map(q=>[q[0]-.00025,q[1]]),[.002,.01,.02,.02,.02,.004,.003,.002,.004,.02,.02,.02,.01,.002]),.0157,.0042,{k:4}),
    S('stip',{S:(x,y,z,nx,ny,nz)=>Math.abs(nx)>.85?.0:1,R:(x,y,z,nx)=>Math.abs(nx)>.85?.58:.78,ao:(x,y,z,nx,ny,nz)=>nz<-.6?.6:1}));
  for(const s of[-1,1])fr.add(CYL(.0012,.0005,.0001,12),S('steel',{p:[s*.0158,-.1215,.0330],r:[0,0,PI/2],R:.4,ao:.8}));
  // stippled side panels (proud of the grip flats)
  const pn=[[.0390,-.0280],[.0345,-.0500],[.0292,-.0740],[.0240,-.0980],[.0222,-.1080],[-.0352,-.1080],[-.0328,-.0980],[-.0290,-.0740],[-.0228,-.0500],[-.0190,-.0300],[-.0178,-.0280]];
  for(const s of[-1,1])fr.add(PX(fil(pn,[.004,.02,.02,.02,.004,.004,.02,.02,.02,.004,.004]),.0006,.00028),S('stip',{p:[s*(.0155+.0001),0,0]}));
  // moulded index ledge above the trigger guard (where the trigger finger rests off the trigger)
  for(const s of[-1,1])fr.add(PX(fil([[.0935,.0016],[.1160,.0016],[.1185,.0045],[.1160,.0072],[.0965,.0072]],[.001,.0015,.0015,.0015,.002]),.0005,.0002),S('stip',{p:[s*(.0131+.0002),0,0],N:.8}));
  // trigger guard (squared competition front)
  const tg=[[.1185,.0005],[.1215,-.0050],[.1210,-.0330],[.1170,-.0410],[.1090,-.0440],[.0640,-.0440],[.0520,-.0405],[.0445,-.0345],[.0410,-.0280],
    [.0435,-.0200],[.0500,-.0300],[.0600,-.0352],[.1035,-.0352],[.1092,-.0322],[.1112,-.0270],[.1112,-.0070],[.1080,.0005]];
  fr.add(PX(fil(tg,[0,.002,.003,.004,.003,.008,.006,.004,.002,0,.004,.004,.002,.002,.002,.002,0]),.0058,.0016),S('poly',{ao:.92}));
  // accessory rail under the dust cover with recoil slots
  const railF=fil([[-.0095,-.0030],[.0095,-.0030],[.0095,-.0068],[.0108,-.0080],[.0108,-.0093],[.0097,-.0104],[-.0097,-.0104],[-.0108,-.0093],[-.0108,-.0080],[-.0095,-.0068]],.0003);
  const railS=fil([[-.0095,-.0030],[.0095,-.0030],[.0095,-.0064],[-.0095,-.0064]],[0,0,.0003,.0003]);
  const rs=[[.1245,.1335,1,.0008,0],[.1335,.1385,0],[.1385,.1480,1],[.1480,.1530,0],[.1530,.1625,1],[.1625,.1675,0],[.1675,.1812,1,0,.0008]];
  for(const r of rs)fr.add(XS(r[2]?railF:railS,-r[1],-r[0],{b1:r[3]||0,b0:r[4]||0}),S('poly',{ao:r[2]?1:.55,R:.5}));
  // flared magwell lip (moulded)
  const mw=[[.0264,-.1150],[.0272,-.1225],[.0252,-.1326],[-.0410,-.1326],[-.0440,-.1255],[-.0428,-.1150]];
  fr.add(PX(fil(mw,[.0012,.003,.003,.003,.003,.0012]),.0161,.0016),S('poly',{ao:(x,y,z,nx,ny)=>ny<-.8?.45:1}));
  // trigger: flat anodised shoe with a black safety blade
  fr.add(PX(fil([[.0700,-.0028],[.0770,-.0028],[.0754,-.0105],[.0742,-.0275],[.0722,-.0306],[.0690,-.0302],[.0687,-.0110]],[0,0,.002,.0015,.0015,.0015,.002]),.0031,.0007),S('org',{ao:(x,y)=>y>-.006?.6:1}));
  fr.add(PX(fil([[.0746,-.0122],[.0763,-.0128],[.0757,-.0236],[.0741,-.0242]],.0004),.0011,.0002),S('dkst',{W:.3,c:0x1c1c1f,M:.3,R:.5}));
  // controls on both sides: slide stop, takedown lever, pins, mag release (right: orange anodised)
  for(const s of[-1,1]){const X=s*.0131;
    fr.add(PX(fil([[.030,.0042],[.0605,.0042],[.0648,.0070],[.0628,.0110],[.046,.0110],[.034,.0098],[.030,.0080]],[.001,.002,.002,.001,.002,.002,.001]),.0007,.00025),S('dkst',{p:[X+s*.0006,0,0]}));
    fr.add(CYL(.0016,.0007,.0002,14),S('dkst',{p:[X+s*.0012,.0076,-.0585],r:[0,0,PI/2]}));
    fr.add(PX(fil([[.0805,.0030],[.0905,.0030],[.0905,.0082],[.0805,.0082]],[.0008,.0008,.0015,.0008]),.0004,.00015),S('dkst',{p:[X+s*.00025,0,0]}));
    for(const pp of[[.0725,.0010],[.0985,.0098],[-.0110,.0048]])fr.add(CYL(.0014,.0006,.00015,12),S('steel',{p:[X+s*.0001,pp[1],-pp[0]],r:[0,0,PI/2],R:.4,ao:.85}));
    fr.add(PX(fil([[.0318,-.0096],[.0404,-.0096],[.0404,-.0182],[.0318,-.0182]],.0026),.0011,.0004),S(s>0?'org':'dkst',{p:[s*(.0155+.0004),0,0]}))}
  // serial plate (right side of the dust cover)
  fr.add(PX(fil([[.1270,.0004],[.1550,.0004],[.1550,.0041],[.1270,.0041]],.0004),.00016,.00006),S('steel',{p:[.0131+.0001,0,0],R:.42,N:.6,dr:(x,y,z,nx)=>nx>.9?4:0,dec:(x,y,z,nx)=>nx>.9?[(-z-.1270)/.028,(y-.0004)/.0035]:null}));
  // barrel, hood, next round, guide rod
  fr.add(LA([[0,0],[.0072,0],[.0072,.145],[0,.145]],24),S('steel',{p:[0,BORE,-.058],r:[-PI/2,0,0],ao:.6}));
  // barrel hood: flat-topped hood over a round chamber (reads as a real barrel through the port, not a flat block)
  fr.add(BX(.0150,.0088,.0402,.0006,.0004),S('steel',{p:[.0001,.04435,-.0850],c:0xc4c0ba,R:.2,ao:(x,y,z,nx,ny)=>ny>.9?.95:.7}));
  fr.add(CYL(.0075,.0402,.0008,24),S('steel',{p:[0,BORE,-.0850],r:[PI/2,0,0],c:0xb8b4ae,R:.24,ao:(x,y)=>clamp(.35+(y-.026)*40,.35,.8)}));
  fr.add(CYL(.0046,.019,.0006,16),S('brass',{p:[.0015,.0305,-.0555],r:[PI/2,0,0],ao:.7}));
  fr.add(LA([[0,0],[.0027,0],[.0027,.0480],[.0031,.0482],[.0031,.0500],[.0026,.0505],[0,.0505]],16),S('steel',{p:[0,.0213,-.1500],r:[-PI/2,0,0],ao:.8}));
  // three-port compensator (on the barrel, does not cycle)
  const CR=.2008,CF=.2625;
  const VD=SW-.0028,secVent=()=>fil([[-SW,SB],[SW,SB],[SW,.0255],[VD,.0255],[VD,.0405],[SW,.0405],[SW,SC],[STW,ST],[-STW,ST],[-SW,SC],[-SW,.0405],[-VD,.0405],[-VD,.0255],[-SW,.0255]],
    [.0005,.0005,.0003,0,0,.0003,.0025,.0016,.0016,.0025,.0003,0,0,.0003]);
  const cs=[[CR,.2080,secFull,.0006,0],[.2080,.2140,()=>secTop(.0046,.0372)],[.2140,.2185,secFull],[.2185,.2245,()=>secTop(.0046,.0372)],[.2245,.2290,secFull],[.2290,.2350,()=>secTop(.0046,.0372)],
    [.2350,.2410,secFull],[.2410,.2450,secVent],[.2450,.2490,secFull],[.2490,.2530,secVent],[.2530,CF,secFull,0,.0016,1]];
  const cpAO=(x,y,z,nx,ny)=>(Math.abs(nx)>.9&&Math.abs(x)<VD+.0002&&y>.0254&&y<.0406)?.25:(ny>.9&&y<.0375)?.22:(Math.abs(nx)>.9&&Math.abs(x)<.0047&&y>.037)?.45:(Math.abs(nx)<.2&&Math.abs(ny)<.2&&Math.abs(x)<.0047&&y>.037)?.5:1;
  for(const c of cs)fr.add(XS(c[2](),-c[1],-c[0],{b1:c[3]||0,b0:c[4]||0,h0:c[5]?[circ(.0064,24,0,BORE)]:null}),S('nit',{ao:cpAO}));
  fr.add(LA([[.0064,0],[.0052,.0012],[.0052,.016]],24,-1),{p:[0,BORE,-CF],r:[PI/2,0,0],c:0x2a2a2e,R:.5,M:.8,ao:(x,y,z)=>clamp(.55+(z+CF)*-40,.08,.55)});
  fr.add(XS(circ(.0054,16,0,BORE),-CF+.0158,-CF+.0162),{c:0x050505,R:.9,ao:.1});
  fr.add(CYL(.0013,.0004,0,6),S('glass',{p:[SW+.0001,.0248,-.2055],r:[0,0,PI/2],ao:.3,R:.6}));
}

function buildMag(mb){
  const MU={m:MUP};
  const body=fil([[-.0104,-.0170],[.0104,-.0170],[.0104,.0168],[-.0104,.0168]],[.002,.002,.0045,.0045]);
  mb.add(XS(body,-.0545,.0505,{b1:.0006}),S('dkst',Object.assign({c:0x37363c,R:.34,W:.7,ao:(x,y)=>y>.044?.65:1,dr:(x,y,z,nx,ny,nz)=>nz>.9?3:0,
    dec:(x,y,z,nx,ny,nz)=>nz>.9?[(y+.0470)/.0544,(x+.0034)/.0068]:null},MU)));
  for(const s of[-1,1])mb.add(XS(fil([[s*.0060,-.0070],[s*.0099,-.0070],[s*.0099,.0160],[s*.0060,.0160]],.0008),.0500,.0552,{b1:.0004}),S('dkst',Object.assign({c:0x37363c,ao:.8},MU)));
  // top round: brass case + jacketed bullet, staggered to one side
  mb.add(CYL(.0049,.0185,.0004,18),S('brass',{p:[.0022,.0545,.0040],r:[PI/2,0,0]}));
  mb.add(LA([[0,0],[.0047,0],[.0047,.0030],[.0041,.0068],[.0026,.0096],[.0010,.0110],[0,.0113]],18),S('brass',{c:0xb9764a,R:.32,p:[.0022,.0545,-.0052],r:[-PI/2,0,0]}));
  // extended base pad
  const bp=fil([[-.0142,-.0205],[.0142,-.0205],[.0142,.0330],[-.0142,.0330]],[.003,.003,.007,.007]);
  mb.add(XS(bp,-.0622,-.0538,{b0:.0016,b1:.0008}),S('poly',Object.assign({c:0x1f1e23,R:.5,ao:(x,y)=>y>-.0545?.6:1},MU)));
  mb.add(XS(fil([[-.0080,.0050],[.0080,.0050],[.0080,.0280],[-.0080,.0280]],.003),-.0626,-.0619),S('alu',Object.assign({c:0x2c2c31,R:.45,ao:.8},MU)));
}

// shared hard-surface kit for js/vmarsenal.js (the 30-gun arsenal builds with the same pipeline and the same shader program)
vm.gk={GB,XS,fil,inset,circ,PX,BX,LA,CYL,MPX,MUP,SURF,S,lin,makeTex,decalTex,makeMat,crease,flipW,sArea,ccw,BORE};
/* ------------------------------------------------------------ the builder (same H contract as vm.js buildGun) */
vm.gunBuilder=function(M,H,kit){
  const t0=performance.now();
  try{
    const TX=makeTex(),DEC=decalTex();
    const mat=M.st.gg||(M.st.gg=makeMat(TX,DEC));
    const gunPose=new THREE.Group(),spinG=new THREE.Group(),body=new THREE.Group();
    gunPose.add(spinG);spinG.position.set(0,-.006,-.038);spinG.add(body);body.position.set(0,.006,.038);   // spin pivots on the trigger finger
    const fr=new GB(),sl=new GB(),mb=new GB();
    buildFrame(fr);buildSlide(sl);buildMag(mb);
    const tris={frame:fr.tris,slide:sl.tris,mag:mb.tris};
    const frameMesh=new THREE.Mesh(fr.geo(),mat);frameMesh.name='gun-frame';body.add(frameMesh);
    const slide=new THREE.Group();body.add(slide);
    const slideMesh=new THREE.Mesh(sl.geo(),mat);slideMesh.name='gun-slide';slide.add(slideMesh);
    // slim OLED round counter on the rear of the slide
    const acv=document.createElement('canvas');acv.width=192;acv.height=108;const atx=new THREE.CanvasTexture(acv);atx.encoding=THREE.sRGBEncoding;atx.anisotropy=4;
    const scr=new THREE.Mesh(new THREE.PlaneGeometry(.0198,.0111),new THREE.MeshBasicMaterial({map:atx,color:new THREE.Color(1.35,1.35,1.35)}));
    scr.position.set(0,.03255,.03113);scr.name='gun-display';slide.add(scr);
    const drawAmmo=function(n,rl){const x=acv.getContext('2d');x.fillStyle='#020406';x.fillRect(0,0,192,108);
      const col=rl?'#7fe6ff':n===0?'#ff3a2a':n<=3?'#ffa040':'#e2f8ff';
      x.textBaseline='top';x.textAlign='left';x.font='600 15px "Chakra Petch", monospace';x.fillStyle='rgba(127,230,255,.62)';x.fillText(rl?'CYCLING':'RND',12,9);
      x.font='bold 70px "Chakra Petch", monospace';x.textBaseline='alphabetic';x.fillStyle=col;x.shadowColor=col;x.shadowBlur=7;x.fillText(rl?'--':String(n).padStart(2,'0'),9,96);x.shadowBlur=0;
      for(let i=0;i<12;i++){const on=!rl&&i<n;x.fillStyle=on?col:'rgba(127,230,255,.13)';x.fillRect(150,95-i*7.1,30,4.6)}
      if(n>12&&!rl){x.fillStyle=col;x.font='600 13px "Chakra Petch", monospace';x.textBaseline='top';x.fillText('+'+(n-12),150,4)}
      x.fillStyle='rgba(0,0,0,.18)';for(let y=0;y<108;y+=3)x.fillRect(0,y,192,1);
      atx.needsUpdate=true};
    // magazine
    const mag=new THREE.Group();body.add(mag);
    const magG=mb.geo();const magMesh=new THREE.Mesh(magG,[mat]);magMesh.name='gun-mag';mag.add(magMesh);
    const MGR=Math.atan2(.028,.126),MAG0=new V3(0,-.079,.008);mag.position.copy(MAG0);mag.rotation.x=-MGR;
    // markers (contract)
    const gunMuz=new THREE.Object3D();gunMuz.position.set(0,BORE,-.268);body.add(gunMuz);
    const port=new THREE.Object3D();port.position.set(.02,.04,-.085);slide.add(port);
    Object.assign(H,{gunPose,spinG,gunBody:body,frameMesh,slide,slideMesh,mag,magMesh,magGeo:{g:magG,keys:['gg']},MAG0,MGR,gunMuz,port,ammoScr:scr,drawAmmo});
    H.gunInfo={variant:'grounded',tris,trisTotal:tris.frame+tris.slide+tris.mag+2,texMs:TX.ms,ms:+(performance.now()-t0).toFixed(1)};
  }catch(err){console.error('[gun-grounded] build failed, falling back to the stock pistol',err);(window.__gunErr=window.__gunErr||[]).push(String(err&&err.stack||err));
    for(const k of['gunPose','spinG','gunBody','frameMesh','slide','mag','magMesh','magGeo','gunMuz','port','ammoScr','drawAmmo'])delete H[k];
    kit.buildGun(M,H)}};
})();

/* Wireburn "guns-cannon": the frame cockpit's twin rotary autocannons and rocket pods, rebuilt as hard-surface heavy weapons.
   Sets WB.vm.cannonBuilder(s,a,M,kit) -> {spin,pod,caps,cover} (contract: dev/GUNS.md; js/vm.js buildCockpit calls it per side).
   Look: machined receiver with a bolted armour cowl and access panels, a top feeder fed by a linked belt rising out of a flexible
   chute, hydraulic drive motor with braided lines, power harness, vented cooling jacket, six fluted barrels held by lobed clamps
   and ported muzzle sleeves; an armoured rocket pod with a hinged sealed cover, tube rims, breech plugs with readiness rings and
   fictional stencils.
   Shading: one MeshStandardMaterial extended in onBeforeCompile with per-vertex metalness / roughness / edge-wear / emission,
   chamfer edge wear to bare steel broken up by noise, grunge and roughness breakup, a stencil decal atlas blended in the same
   pass, and baked per-vertex AO (voxel occupancy + hemisphere rays). Draw calls per side: hull 1, barrels 1 (MAT.heatm),
   barrel hardware 1, pod cover 1, LED caps 1. The right side (s=+1) is built once; the left is a mirrored copy whose
   stencils are flipped back so they still read. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const vm=WB.vm;if(!vm||!window.THREE||!WB.T)return;
const T=WB.T,PI=Math.PI,TAU=PI*2;
const V3=THREE.Vector3,M4=THREE.Matrix4,M3=THREE.Matrix3,Q4=THREE.Quaternion,EU=THREE.Euler;
const Z3=[0,0,0],O3=[1,1,1],UPY=new V3(0,1,0);
const _m=new M4(),_nm=new M3(),_q=new Q4(),_e=new EU(),_p=new V3(),_s=new V3(),_v=new V3(),_c=new THREE.Color();
const clamp=(v,a,b)=>v<a?a:v>b?b:v;

/* layout, a-local metres for the right cannon (inboard = -x). Contract: spin axis (0,-.02,-.55), muzzle marker (0,-.02,-1.25),
   the cannon flash sits .16 m past the marker, so the muzzle face stays at about z=-1.38. */
const SPIN=[0,-.02,-.55],POD=[.125,.272,-.21],PODR=.07,HINGE=[0,.09,-.2];
const TUBES=[[-.054,.028],[0,.028],[.054,.028],[-.054,-.028],[0,-.028],[.054,-.028]];
const BR=.064;   // barrel pitch radius

/* surface presets: c colour (sRGB hex), mt metalness, rg roughness, w edge-wear weight, e emission */
const OFF={c:0xc4bcaf,mt:0,rg:.52,w:1},OFF2={c:0xb6aea2,mt:0,rg:.54,w:1},GUN={c:0x3b3943,mt:.12,rg:.5,w:1},GUN2={c:0x46434e,mt:.12,rg:.5,w:1},
  DARK={c:0x27252d,mt:.1,rg:.56,w:1},MACH={c:0x5a5761,mt:.88,rg:.34,w:.5},STEEL={c:0xbab6be,mt:1,rg:.22,w:0},BRASS={c:0xc8963e,mt:1,rg:.27,w:0},
  COPPER={c:0xb86a40,mt:1,rg:.3,w:0},PROJ={c:0x4c4a52,mt:.75,rg:.38,w:0},LINK={c:0x37353c,mt:.8,rg:.42,w:.4},RUB={c:0x1c1b20,mt:0,rg:.84,w:0},
  HOSE={c:0x7a7780,mt:.9,rg:.46,w:0},ORG={c:0xd2452c,mt:0,rg:.46,w:1},HOLE={c:0x08070a,mt:0,rg:.95,w:0},LEDC={c:0x7fe6ff,mt:0,rg:.3,w:0,e:3.4};
const O=(b,o)=>Object.assign({},b,o);

/* ---------------------------------------------------------------- triangle soups {p,n,w}: w = edge-wear mask per vertex */
const soup=()=>({p:[],n:[],w:[]});
function pushV(g,a,n,w){g.p.push(a[0],a[1],a[2]);g.n.push(n[0],n[1],n[2]);g.w.push(w)}
// one triangle with per-vertex normals; winding is fixed so the face agrees with the normals
function triN(g,a,b,c,na,nb,nc,w){
  const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
  const cx=uy*vz-uz*vy,cy=uz*vx-ux*vz,cz=ux*vy-uy*vx;if(cx*cx+cy*cy+cz*cz<1e-22)return;
  if(cx*(na[0]+nb[0]+nc[0])+cy*(na[1]+nb[1]+nc[1])+cz*(na[2]+nb[2]+nc[2])<0){pushV(g,a,na,w);pushV(g,c,nc,w);pushV(g,b,nb,w)}
  else{pushV(g,a,na,w);pushV(g,b,nb,w);pushV(g,c,nc,w)}}
// flat convex polygon, normal facing away from ctr
function face(g,pts,w,ctr){const a=pts[0];let nx=0,ny=0,nz=0,cx=0,cy=0,cz=0;
  for(let i=1;i+1<pts.length;i++){const b=pts[i],c=pts[i+1],ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];nx+=uy*vz-uz*vy;ny+=uz*vx-ux*vz;nz+=ux*vy-uy*vx}
  const L=Math.hypot(nx,ny,nz);if(L<1e-14)return;nx/=L;ny/=L;nz/=L;
  for(const q of pts){cx+=q[0];cy+=q[1];cz+=q[2]}cx/=pts.length;cy/=pts.length;cz/=pts.length;
  if((cx-ctr[0])*nx+(cy-ctr[1])*ny+(cz-ctr[2])*nz<0){nx=-nx;ny=-ny;nz=-nz}
  const n=[nx,ny,nz];for(let i=1;i+1<pts.length;i++)triN(g,a,pts[i],pts[i+1],n,n,n,w)}
// chamfered box: 6 faces + 12 edge chamfers + 8 corner facets (the chamfers carry the wear mask)
function cbox(w,h,d,c){const g=soup(),x=w/2,y=h/2,z=d/2;c=Math.min(c||0,x*.8,y*.8,z*.8);const X=x-c,Y=y-c,Z=z-c;
  for(const s of[-1,1]){
    face(g,[[s*x,-Y,-Z],[s*x,Y,-Z],[s*x,Y,Z],[s*x,-Y,Z]],0,Z3);
    face(g,[[-X,s*y,-Z],[X,s*y,-Z],[X,s*y,Z],[-X,s*y,Z]],0,Z3);
    face(g,[[-X,-Y,s*z],[X,-Y,s*z],[X,Y,s*z],[-X,Y,s*z]],0,Z3)}
  if(c>1e-5){for(const a of[-1,1])for(const b of[-1,1]){
      face(g,[[a*x,b*Y,-Z],[a*x,b*Y,Z],[a*X,b*y,Z],[a*X,b*y,-Z]],1,Z3);
      face(g,[[a*x,-Y,b*Z],[a*x,Y,b*Z],[a*X,Y,b*z],[a*X,-Y,b*z]],1,Z3);
      face(g,[[-X,a*y,b*Z],[X,a*y,b*Z],[X,a*Y,b*z],[-X,a*Y,b*z]],1,Z3)}
    for(const a of[-1,1])for(const b of[-1,1])for(const e of[-1,1])face(g,[[a*x,b*Y,e*Z],[a*X,b*y,e*Z],[a*X,b*Y,e*z]],1,Z3)}
  return g}
// hard-edged lathe around +Y. Profile [[r,y],..] runs from the bottom axis outward, up, then back in. Smooth around the axis,
// crisp between profile segments (machined steps). Short slanted segments (< o.wl) are chamfers and carry edge wear.
const LA=[0,0,0],LB=[0,0,0],LC=[0,0,0],LD=[0,0,0],LNA=[0,0,0],LNB=[0,0,0];
function lathe(pr,o){o=o||{};const seg=o.seg||16,a0=o.a0||0,al=o.al||TAU,wl=o.wl===undefined?.004:o.wl,g=soup();
  const cs=[],sn=[];for(let i=0;i<=seg;i++){const a=a0+al*i/seg;cs.push(Math.cos(a));sn.push(Math.sin(a))}
  for(let j=0;j+1<pr.length;j++){const r0=pr[j][0],y0=pr[j][1],r1=pr[j+1][0],y1=pr[j+1][1],dr=r1-r0,dy=y1-y0,L=Math.hypot(dr,dy);if(L<1e-7)continue;
    const nr=dy/L,ny=-dr/L,w=o.wear===0?0:o.wear===1?1:(L<wl&&Math.abs(dr)>1e-6&&Math.abs(dy)>1e-6)?1:0;
    for(let i=0;i<seg;i++){const c0=cs[i],s0=sn[i],c1=cs[i+1],s1=sn[i+1];
      LA[0]=r0*c0;LA[1]=y0;LA[2]=r0*s0;LB[0]=r0*c1;LB[1]=y0;LB[2]=r0*s1;LC[0]=r1*c1;LC[1]=y1;LC[2]=r1*s1;LD[0]=r1*c0;LD[1]=y1;LD[2]=r1*s0;
      LNA[0]=nr*c0;LNA[1]=ny;LNA[2]=nr*s0;LNB[0]=nr*c1;LNB[1]=ny;LNB[2]=nr*s1;
      if(r0>1e-7)triN(g,LA,LB,LC,LNA,LNB,LNB,w);if(r1>1e-7)triN(g,LA,LC,LD,LNA,LNB,LNA,w)}}
  return g}
// hex bolt head along +y (no hidden bottom face), chamfered top edge
function hexHead(r,h,c){const g=soup(),P=[],Q=[];for(let i=0;i<6;i++){const a=PI/6+i/6*TAU;P.push([Math.cos(a)*r,Math.sin(a)*r]);Q.push([Math.cos(a)*(r-c),Math.sin(a)*(r-c)])}
  for(let i=0;i<6;i++){const a=P[i],b=P[(i+1)%6],qa=Q[i],qb=Q[(i+1)%6];
    face(g,[[a[0],0,a[1]],[b[0],0,b[1]],[b[0],h-c,b[1]],[a[0],h-c,a[1]]],0,[0,h/2,0]);
    face(g,[[a[0],h-c,a[1]],[b[0],h-c,b[1]],[qb[0],h,qb[1]],[qa[0],h,qa[1]]],1,Z3)}
  face(g,Q.map(q=>[q[0],h,q[1]]),0,Z3);return g}
// polygon [[x,y]..] extruded along z (centred) with a cap chamfer c; side walls shorter than cw (corner cuts) also wear
function prism(pts,depth,c,o){o=o||{};const sh=new THREE.Shape();sh.moveTo(pts[0][0],pts[0][1]);for(let i=1;i<pts.length;i++)sh.lineTo(pts[i][0],pts[i][1]);sh.closePath();
  c=c||0;const d=Math.max(.0002,depth-2*c);
  const eg=new THREE.ExtrudeGeometry(sh,{depth:d,bevelEnabled:c>0,bevelThickness:c,bevelSize:c,bevelOffset:-c,bevelSegments:1,curveSegments:4,steps:1});
  eg.translate(0,0,-d/2);
  const P=eg.attributes.position.array,N=eg.attributes.normal.array,g=soup(),cw=o.cw===undefined?c*2.6+1e-5:o.cw;
  for(let t=0;t<P.length;t+=9){const ux=P[t+3]-P[t],uy=P[t+4]-P[t+1],uz=P[t+5]-P[t+2],vx=P[t+6]-P[t],vy=P[t+7]-P[t+1],vz=P[t+8]-P[t+2];
    const fx=uy*vz-uz*vy,fy=uz*vx-ux*vz,fz=ux*vy-uy*vx,L=Math.hypot(fx,fy,fz);if(L<1e-14)continue;const az=Math.abs(fz/L);
    let w=0;if(az>.06&&az<.995)w=1;else if(az<=.06){const ex=Math.max(Math.abs(P[t]-P[t+3]),Math.abs(P[t]-P[t+6]),Math.abs(P[t+3]-P[t+6])),
      ey=Math.max(Math.abs(P[t+1]-P[t+4]),Math.abs(P[t+1]-P[t+7]),Math.abs(P[t+4]-P[t+7]));if(Math.max(ex,ey)<cw)w=1}
    if(o.wear===0)w=0;if(o.noCaps&&az>.995)continue;
    for(let k=0;k<3;k++){g.p.push(P[t+k*3],P[t+k*3+1],P[t+k*3+2]);g.n.push(N[t+k*3],N[t+k*3+1],N[t+k*3+2]);g.w.push(w)}}
  eg.dispose();return g}
// chamfer every corner of a 2D polygon by c
function cut(pts,c){const o=[],n=pts.length;for(let i=0;i<n;i++){const p=pts[i],a=pts[(i+n-1)%n],b=pts[(i+1)%n];
  const la=Math.hypot(a[0]-p[0],a[1]-p[1]),lb=Math.hypot(b[0]-p[0],b[1]-p[1]),k=Math.min(c,la*.45,lb*.45);
  o.push([p[0]+(a[0]-p[0])/la*k,p[1]+(a[1]-p[1])/la*k],[p[0]+(b[0]-p[0])/lb*k,p[1]+(b[1]-p[1])/lb*k])}return o}
const ngon=(n,r,a0)=>{const o=[];for(let i=0;i<n;i++){const a=(a0||0)+i/n*TAU;o.push([Math.cos(a)*r,Math.sin(a)*r])}return o};
// outline of a barrel clamp: a hub plus one round lobe around each of the six barrels
function lobes(hub,R,N){const o=[];for(let i=0;i<N;i++){const a=i/N*TAU;let r=hub;
  for(let k=0;k<6;k++){const cu=BR*Math.cos(a-k/6*TAU),d=R*R-(BR*BR-cu*cu);if(d>=0){const t=cu+Math.sqrt(d);if(t>r)r=t}}o.push([Math.cos(a)*r,Math.sin(a)*r])}return o}
// fluted barrel cross-section: n shallow flutes
function flutes(R,dp,n,N){const o=[];for(let i=0;i<N;i++){const a=i/N*TAU,f=(a*n/TAU)%1,d=Math.abs(f-.5)*2,g=d<.42?Math.cos(d/.42*PI/2):0;o.push([Math.cos(a)*(R-dp*g),Math.sin(a)*(R-dp*g)])}return o}
function xform(g,m){const o=soup(),e=m.elements;_nm.getNormalMatrix(m);const n=_nm.elements;
  for(let i=0;i<g.p.length;i+=3){const x=g.p[i],y=g.p[i+1],z=g.p[i+2];o.p.push(e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14]);
    const a=g.n[i],b=g.n[i+1],c=g.n[i+2],nx=n[0]*a+n[3]*b+n[6]*c,ny=n[1]*a+n[4]*b+n[7]*c,nz=n[2]*a+n[5]*b+n[8]*c,L=Math.hypot(nx,ny,nz)||1;o.n.push(nx/L,ny/L,nz/L)}
  o.w=g.w.slice();return o}
function sgeo(s){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(s.p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(s.n,3));return g}
const tube=(pts,r,ts,rs)=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(q=>new V3(q[0],q[1],q[2]))),ts||28,r,rs||8,false);

/* ---------------------------------------------------------------- stencil decal atlas (fictional markings only) */
const AW=1024,AH=512;
const DR={title:[16,16,480,92],danger:[512,16,420,124],hazard:[16,124,480,44],nostep:[16,184,204,68],rocket:[236,184,404,100],
  feed:[656,156,250,64],hyd:[656,236,250,60],num:[16,268,124,116],lift:[156,300,124,64],serial:[296,300,290,74],armed:[604,312,230,66],
  seal:[604,394,300,56],chev:[296,392,190,50],hazs:[850,312,160,66]};
const DUV=k=>{const r=DR[k];return[r[0]/AW,1-(r[1]+r[3])/AH,(r[0]+r[2])/AW,1-r[1]/AH]};
function decalTex(){return T.once('gc-decals',()=>{const cv=T.canvas(AW,AH,(x)=>{
  const INK='#1b191f',PALE='#ddd5c8',ORGC='#d2452c',FONT=(s,w)=>(w||'bold')+' '+s+'px "Arial Narrow","Roboto Condensed",Arial,sans-serif';
  const txt=(s,px,py,size,col,al,wt,mw)=>{x.font=FONT(size,wt);x.fillStyle=col;x.textAlign=al||'left';x.textBaseline='middle';x.fillText(s,px,py,mw||900)};
  const stripes=(r,c1,c2,w)=>{x.save();x.beginPath();x.rect(r[0],r[1],r[2],r[3]);x.clip();x.fillStyle=c1;x.fillRect(r[0],r[1],r[2],r[3]);x.fillStyle=c2;
    for(let i=-r[3];i<r[2]+r[3];i+=w*2){x.beginPath();x.moveTo(r[0]+i,r[1]+r[3]);x.lineTo(r[0]+i+w,r[1]+r[3]);x.lineTo(r[0]+i+w+r[3],r[1]);x.lineTo(r[0]+i+r[3],r[1]);x.fill()}x.restore()};
  const tri=(cx,cy,s,col)=>{x.fillStyle=col;x.beginPath();x.moveTo(cx,cy-s*.62);x.lineTo(cx+s*.64,cy+s*.5);x.lineTo(cx-s*.64,cy+s*.5);x.closePath();x.fill()};
  let r=DR.title;txt('HX-6 ROTARY',r[0]+8,r[1]+30,58,INK,'left','bold',r[2]-16);x.fillStyle=INK;x.fillRect(r[0]+8,r[1]+60,r[2]-16,3);
  txt('CAL 28 HEI-T  //  6 BBL  //  3600 RPM',r[0]+8,r[1]+78,22,INK,'left','bold',r[2]-16);
  r=DR.danger;x.fillStyle=ORGC;x.fillRect(r[0],r[1],r[2],r[3]);x.fillStyle=INK;x.fillRect(r[0]+6,r[1]+6,r[2]-12,36);txt('DANGER',r[0]+r[2]/2,r[1]+25,32,ORGC,'center');
  tri(r[0]+48,r[1]+86,58,INK);txt('!',r[0]+48,r[1]+92,34,ORGC,'center');
  txt('ROTATING BARRELS',r[0]+94,r[1]+66,30,INK,'left','bold',r[2]-104);txt('KEEP CLEAR WHEN ARMED',r[0]+94,r[1]+100,24,INK,'left','bold',r[2]-104);
  stripes(DR.hazard,ORGC,INK,26);
  r=DR.nostep;x.strokeStyle=INK;x.lineWidth=5;x.strokeRect(r[0]+5,r[1]+5,r[2]-10,r[3]-10);txt('NO STEP',r[0]+r[2]/2,r[1]+r[3]/2+2,36,INK,'center','bold',r[2]-24);
  r=DR.rocket;txt('RKT 68 x6',r[0]+6,r[1]+30,50,INK,'left','bold',r[2]-12);txt('BACKBLAST AREA - STAND CLEAR',r[0]+8,r[1]+78,24,ORGC,'left','bold',r[2]-16);
  r=DR.feed;txt('FEED',r[0]+8,r[1]+24,40,INK);txt('LINKED 28 HEI-T',r[0]+8,r[1]+52,20,INK,'left','bold',r[2]-16);x.fillStyle=INK;x.fillRect(r[0]+110,r[1]+14,r[2]-120,6);x.fillRect(r[0]+110,r[1]+28,r[2]-150,4);
  r=DR.hyd;txt('HYD 210 BAR',r[0]+6,r[1]+20,32,PALE,'left','bold',r[2]-12);txt('PRESSURISED LINES',r[0]+6,r[1]+47,20,PALE,'left','bold',r[2]-12);
  r=DR.num;txt('07',r[0]+r[2]/2,r[1]+r[3]/2+6,100,INK,'center','bold',r[2]-8);
  r=DR.lift;txt('LIFT',r[0]+6,r[1]+r[3]/2+2,38,INK);x.strokeStyle=INK;x.lineWidth=5;x.beginPath();x.arc(r[0]+100,r[1]+24,10,0,PI*2);x.stroke();x.fillStyle=INK;x.fillRect(r[0]+97,r[1]+34,6,20);
  r=DR.serial;x.fillStyle='#2b2930';x.fillRect(r[0],r[1],r[2],r[3]);x.strokeStyle='#8a8490';x.lineWidth=2;x.strokeRect(r[0]+4,r[1]+4,r[2]-8,r[3]-8);
  txt('ASHFORGE ARMS  /  WB-HX6',r[0]+14,r[1]+24,22,PALE,'left','bold',r[2]-28);txt('SN 0417-AX    LOT 26-118',r[0]+14,r[1]+52,20,'#aaa3a8','left','bold',r[2]-28);
  for(const px of[r[0]+9,r[0]+r[2]-9])for(const py of[r[1]+9,r[1]+r[3]-9]){x.fillStyle='#77717c';x.beginPath();x.arc(px,py,3,0,PI*2);x.fill()}
  r=DR.armed;x.fillStyle=ORGC;x.fillRect(r[0],r[1],r[2]*.56,r[3]);txt('ARMED',r[0]+r[2]*.28,r[1]+r[3]/2+2,36,INK,'center','bold',r[2]*.5);
  x.strokeStyle=INK;x.lineWidth=4;x.strokeRect(r[0]+r[2]*.58,r[1]+4,r[2]*.4,r[3]-8);txt('SAFE',r[0]+r[2]*.78,r[1]+r[3]/2+2,28,INK,'center');
  r=DR.seal;txt('TUBE SEALS - INSPECT',r[0]+6,r[1]+r[3]/2+2,30,PALE,'left','bold',r[2]-12);
  r=DR.chev;x.fillStyle=INK;for(let i=0;i<4;i++){const cx=r[0]+20+i*44;x.beginPath();x.moveTo(cx,r[1]+6);x.lineTo(cx+22,r[1]+25);x.lineTo(cx,r[1]+44);x.lineTo(cx+12,r[1]+44);x.lineTo(cx+34,r[1]+25);x.lineTo(cx+12,r[1]+6);x.fill()}
  stripes(DR.hazs,ORGC,INK,20);
  // weathering: knock speckles, scuffs and scratches out of the paint
  x.globalCompositeOperation='destination-out';const rr=T.rng(41);
  for(let i=0;i<3400;i++){const px=rr()*AW,py=rr()*AH,s=.6+rr()*rr()*3.4;x.globalAlpha=.2+rr()*.8;x.fillRect(px,py,s,s*(.5+rr()))}
  x.lineCap='round';for(let i=0;i<160;i++){const px=rr()*AW,py=rr()*AH,a=rr()*PI,l=6+rr()*40;x.globalAlpha=.3+rr()*.6;x.lineWidth=.6+rr()*1.4;x.beginPath();x.moveTo(px,py);x.lineTo(px+Math.cos(a)*l,py+Math.sin(a)*l);x.stroke()}
  for(let i=0;i<40;i++){const px=rr()*AW,py=rr()*AH,g=x.createRadialGradient(px,py,0,px,py,6+rr()*16);g.addColorStop(0,'rgba(0,0,0,.55)');g.addColorStop(1,'rgba(0,0,0,0)');x.globalAlpha=1;x.fillStyle=g;x.fillRect(px-24,py-24,48,48)}
  x.globalAlpha=1;x.globalCompositeOperation='source-over';
  x.clearRect(0,AH-122,290,122);   // uv (0,0) must stay empty: every non-decal vertex samples it
  });
  const t=new THREE.CanvasTexture(cv);t.premultiplyAlpha=true;t.anisotropy=T.aniso();t.needsUpdate=true;return t})}
// detail data (linear RGBA, tiles): R grunge, G roughness breakup, B wear-noise threshold
function detailTex(){return T.once('gc-detail',()=>{const n=128,d=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){const u=x/n,v=y/n,i=(y*n+x)*4;
    const gr=T.fbm(u,v,3,4,11),st=T.fbm(u,v,7,3,29);
    d[i]=clamp((.52+(gr-.5)*1.5-Math.max(0,st-.6)*.9)*255,0,255);
    d[i+1]=clamp(T.fbm(u,v,8,3,23)*255,0,255);
    d[i+2]=clamp((.62*T.fbm(u,v,12,4,37)+.38*(1-Math.min(1,T.cell(u,v,9,5)*1.5)))*255,0,255);d[i+3]=255}
  const t=new THREE.DataTexture(d,n,n,THREE.RGBAFormat);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;
  t.generateMipmaps=true;t.anisotropy=T.aniso();t.needsUpdate=true;return t})}

/* ---------------------------------------------------------------- material */
const FRAG_COLOR=`#include <color_fragment>
vec4 cDet=texture2D(tDet,vUv);float cN=texture2D(tDet,vUv*5.3+vec2(.31,.17)).b;
vec4 cDc=texture2D(tDec,vDUv);vec3 cDl=cDc.a>.003?pow(cDc.rgb/cDc.a,vec3(2.2)):vec3(0.);
diffuseColor.rgb=mix(diffuseColor.rgb,cDl,cDc.a);
diffuseColor.rgb*=.72+.56*cDet.r;
float cWear=vSurf.z>.001?smoothstep(.585,.665,vSurf.z*(.34*cDet.b+.74*cN)):0.;
diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.295,.29)*(.85+.3*cDet.g),cWear);`;
function makeMat(kit,belt){
  const nm=kit&&kit.S&&kit.S.metal&&kit.S.metal.normalMap;
  const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,metalness:1,normalMap:nm||null,normalScale:new THREE.Vector2(.45,.45)});
  // bind the viewmodel environment explicitly: the load-time warm-up can run before gfx assigns vscene.environment, and this material is only
  // drawn in the cockpit, so without this the env-mapped program variant would compile on the first embark (a visible hitch)
  if(WB.gfx&&WB.gfx.envVM)m.envMap=WB.gfx.envVM;
  const U={tDet:{value:detailTex()},tDec:{value:decalTex()}};
  m.onBeforeCompile=sh=>{Object.assign(sh.uniforms,U);
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 surf;attribute vec2 xa;attribute vec2 dUv;varying vec3 vSurf;varying vec2 vXa;varying vec2 vDUv;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvSurf=surf;vXa=xa;vDUv=dUv;');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D tDet;uniform sampler2D tDec;varying vec3 vSurf;varying vec2 vXa;varying vec2 vDUv;')
      .replace('#include <color_fragment>',FRAG_COLOR)
      .replace('#include <roughnessmap_fragment>','float roughnessFactor=clamp(mix(vSurf.y*(.7+.6*cDet.g),.3+.16*cDet.g,cWear),.04,1.);')
      .replace('#include <metalnessmap_fragment>','float metalnessFactor=mix(vSurf.x,1.,cWear);')
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vColor*vXa.y;')
      .replace('#include <aomap_fragment>','#include <aomap_fragment>\nfloat cAO=vXa.x;reflectedLight.indirectDiffuse*=cAO;reflectedLight.indirectSpecular*=cAO;reflectedLight.directDiffuse*=mix(1.,cAO,.6);reflectedLight.directSpecular*=mix(1.,cAO,.8);')};
  if(belt){const BV=beltVS(),bu=m.userData.bu={uOff:{value:0},uJig:{value:0},uT:{value:0}},ob=m.onBeforeCompile;
    m.onBeforeCompile=sh=>{ob(sh);Object.assign(sh.uniforms,bu);
      sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\n'+BV.head)
        .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n'+BV.nrm).replace('#include <begin_vertex>','#include <begin_vertex>\n'+BV.pos)};
    m.customProgramCacheKey=()=>'wb-guns-belt-1';return m}
  m.customProgramCacheKey=()=>'wb-guns-cannon-1';
  return m}

/* ---------------------------------------------------------------- pack: soups/geometries -> one attribute set for the material */
const DEN=4.2,TP9=new Float32Array(9),TN9=new Float32Array(9);   // detail tiles per metre
const PSZ={P:3,N:3,U:2,C:3,S:3,X:2,D:2,DS:1,G:1};
class Pack{
  constructor(){this.n=0;this.cg=0;this.gid=0;this.cap=8192;this.A={};for(const k in PSZ)this.A[k]=new Float32Array(this.cap*PSZ[k])}
  grow(k){if(this.n+k<=this.cap)return;let c=this.cap;while(c<this.n+k)c*=2;for(const key in PSZ){const b=new Float32Array(c*PSZ[key]);b.set(this.A[key]);this.A[key]=b}this.cap=c}
  add(src,o){o=o||{};let P,N,W=null,UV=null;
    if(src.isBufferGeometry){const g=src.index?src.toNonIndexed():src;P=g.attributes.position.array;N=g.attributes.normal.array;UV=g.attributes.uv?g.attributes.uv.array:null}
    else{P=src.p;N=src.n;W=src.w}
    const r=o.r||Z3;_e.set(r[0],r[1],r[2],o.ro||'XYZ');_m.compose(_p.fromArray(o.p||Z3),_q.setFromEuler(_e),_s.fromArray(o.s||O3));if(o.m)_m.premultiply(o.m);
    _nm.getNormalMatrix(_m);const flip=_m.determinant()<0,me=_m.elements,ne=_nm.elements;
    _c.setHex(o.c===undefined?0xffffff:o.c).convertSRGBToLinear();const kk=o.k||1,cr=_c.r*kk,cg=_c.g*kk,cb=_c.b*kk;
    const mt=o.mt||0,rg=o.rg===undefined?.5:o.rg,ww=o.w===undefined?1:o.w,ao=o.ao===undefined?1:o.ao,em=o.e||0,dd=o.d||DEN,dec=o.dec,wa=o.wa||0;
    const n=P.length/3,tp=TP9,tn=TN9;this.grow(n);const A=this.A,AP=A.P,AN=A.N,AU=A.U,AC=A.C,AS=A.S,AX=A.X,AD=A.D,ADS=A.DS,AG=A.G,grp=this.cg;
    for(let t=0;t<n;t+=3){
      for(let q=0;q<3;q++){const i=(t+q)*3,x=P[i],y=P[i+1],z=P[i+2];
        tp[q*3]=me[0]*x+me[4]*y+me[8]*z+me[12];tp[q*3+1]=me[1]*x+me[5]*y+me[9]*z+me[13];tp[q*3+2]=me[2]*x+me[6]*y+me[10]*z+me[14];
        const a=N[i],b=N[i+1],c=N[i+2],nx=ne[0]*a+ne[3]*b+ne[6]*c,ny=ne[1]*a+ne[4]*b+ne[7]*c,nz=ne[2]*a+ne[5]*b+ne[8]*c,L=Math.hypot(nx,ny,nz)||1;
        tn[q*3]=nx/L;tn[q*3+1]=ny/L;tn[q*3+2]=nz/L}
      const fx=Math.abs(tn[0]+tn[3]+tn[6]),fy=Math.abs(tn[1]+tn[4]+tn[7]),fz=Math.abs(tn[2]+tn[5]+tn[8]),ax=fx>=fy&&fx>=fz?0:fy>=fz?1:2;
      for(let q=0;q<3;q++){const k=flip?(q===0?0:3-q):q,i=t+k,X=tp[k*3],Y=tp[k*3+1],Z=tp[k*3+2],v=this.n++,v3=v*3,v2=v*2;
        AP[v3]=X;AP[v3+1]=Y;AP[v3+2]=Z;AN[v3]=tn[k*3];AN[v3+1]=tn[k*3+1];AN[v3+2]=tn[k*3+2];
        if(ax===0){AU[v2]=Z*dd;AU[v2+1]=Y*dd}else if(ax===1){AU[v2]=X*dd;AU[v2+1]=Z*dd}else{AU[v2]=X*dd;AU[v2+1]=Y*dd}
        AC[v3]=cr;AC[v3+1]=cg;AC[v3+2]=cb;AS[v3]=mt;AS[v3+1]=rg;AS[v3+2]=(W?W[i]:wa)*ww;AX[v2]=ao;AX[v2+1]=em;AG[v]=grp;
        if(dec&&UV){AD[v2]=dec[0]+UV[i*2]*(dec[2]-dec[0]);AD[v2+1]=dec[1]+UV[i*2+1]*(dec[3]-dec[1]);ADS[v]=dec[0]+dec[2]}else{AD[v2]=0;AD[v2+1]=0;ADS[v]=0}}}
    return this}
  // flat stencil plate (the base preset must match the surface underneath so only the paint shows)
  decal(key,w,o){const r=DR[key];return this.add(new THREE.PlaneGeometry(w,w*r[3]/r[2]),O(o,{dec:DUV(key),w:0}))}
  // fastener at p along normal n: 'hex' bolt with washer or 'sock' socket-head cap screw; pm = optional parent matrix
  bolt(p,n,o,kind,pm){_q.setFromUnitVectors(UPY,_v.set(n[0],n[1],n[2]).normalize());const m=new M4().compose(_p.set(p[0],p[1],p[2]),_q,_s.set(1,1,1));if(pm)m.premultiply(pm);
    const b=O(MACH,o||{}),H=hw(),sv=this.cg;this.cg=++this.gid;   // one AO sample per fastener
    if(kind==='sock'){this.add(H.sock,O(b,{m}));this.add(H.sockH,O(HOLE,{m}))}else{this.add(H.wash,O(b,{m,c:0x6c6972,w:0}));this.add(H.hex,O(b,{m,p:[0,.0012,0]}))}
    this.cg=sv;return this}
  geo(){const g=new THREE.BufferGeometry(),n=this.n,F=k=>this.A[k].slice(0,n*PSZ[k]);
    g.setAttribute('position',new THREE.BufferAttribute(F('P'),3));g.setAttribute('normal',new THREE.BufferAttribute(F('N'),3));
    g.setAttribute('uv',new THREE.BufferAttribute(F('U'),2));g.setAttribute('color',new THREE.BufferAttribute(F('C'),3));
    g.setAttribute('surf',new THREE.BufferAttribute(F('S'),3));g.setAttribute('xa',new THREE.BufferAttribute(F('X'),2));
    g.setAttribute('dUv',new THREE.BufferAttribute(F('D'),2));g.computeBoundingSphere();return{g,ds:F('DS'),grp:F('G')}}
}
let HWC=null;
function hw(){if(HWC)return HWC;
  HWC={hex:hexHead(.0056,.0042,.0008),
    wash:lathe([[.0076,0],[.0076,.0012],[0,.0012]],{seg:6,wear:0}),
    sock:lathe([[.005,0],[.005,.0034],[.0043,.0044],[.0025,.0044]],{seg:7}),
    sockH:lathe([[.0025,.0044],[.0025,.0032],[0,.0032]],{seg:6,wear:0})};return HWC}

/* ---------------------------------------------------------------- receiver, drive, jacket (a-local) */
function hullParts(P){
  // machined receiver block: side profile (forward, up) extruded across x, chamfered
  P.add(prism(cut([[-.30,-.03],[-.24,-.125],[.30,-.125],[.345,-.095],[.345,.135],[-.26,.135],[-.30,.10]],.016),.22,.006,{cw:0}),O(GUN,{r:[0,PI/2,0]}));
  // off-white armour cowl in two bolted plates with a seam, orange band, raised access panel
  P.add(cbox(.214,.028,.28,.0065),O(OFF,{p:[0,.149,.145]}));
  P.add(cbox(.214,.028,.325,.0065),O(OFF,{p:[0,.149,-.1675]}));
  P.add(cbox(.2,.02,.012,0),O(HOLE,{p:[0,.147,0]}));
  P.add(cbox(.2,.0014,.022,.0004),O(ORG,{p:[0,.1637,-.303]}));
  for(const x of[-.094,.094])for(const z of[.272,.02,-.018,-.316])P.bolt([x,.163,z],[0,1,0],{},'sock');
  P.add(cbox(.096,.0036,.17,.0016),O(OFF2,{p:[.005,.1648,-.165]}));
  for(const x of[-.036,.046])for(const z of[-.238,-.165,-.092])P.bolt([x,.1666,z],[0,1,0],{},'sock');
  P.decal('nostep',.056,O(OFF2,{p:[.005,.1672,-.128],r:[-PI/2,0,0]}));
  // cyan status strip on the inboard cowl edge
  P.add(cbox(.006,.008,.15,.0015),O(DARK,{p:[-.108,.151,-.19]}));
  P.add(cbox(.0025,.0035,.13,.001),O(LEDC,{p:[-.1112,.151,-.19]}));
  // inboard wall: bolted access panel with a line-pressure stencil, louvred vent, unit number
  P.add(cbox(.004,.105,.18,.0016),O(GUN2,{p:[-.1118,0,-.2]}));
  for(const y of[-.044,.044])for(const z of[-.282,-.2,-.118])P.bolt([-.1138,y,z],[-1,0,0],{},'hex');
  P.decal('hyd',.075,O(GUN2,{p:[-.1144,.012,-.2],r:[0,-PI/2,0]}));
  P.add(cbox(.003,.032,.09,0),O(HOLE,{p:[-.1106,-.085,-.2]}));
  for(let i=0;i<5;i++)P.add(cbox(.007,.0035,.086,.0008),O(GUN,{p:[-.1128,-.097+i*.006,-.2],r:[0,0,.6]}));
  for(const y of[-.067,-.103])P.add(cbox(.005,.005,.098,.0015),O(GUN,{p:[-.1125,y,-.2]}));
  for(const z of[-.152,-.248])P.add(cbox(.005,.041,.005,.0015),O(GUN,{p:[-.1125,-.085,z]}));
  P.decal('num',.05,O(GUN,{p:[-.1106,.03,.215],r:[0,-PI/2,0]}));
  P.decal('chev',.06,O(GUN,{p:[-.1106,-.045,.215],r:[0,-PI/2,0]}));
  // rear deck: stencils, lifting eye, junction box with power harness
  // rear service hatch: raised armour plate, hinge knuckles, grab handle, maker's stencil
  P.add(cbox(.16,.0052,.112,.0022),O(OFF2,{p:[-.022,.1655,.212]}));
  for(const x of[-.094,.05])for(const z of[.163,.261])P.bolt([x,.1681,z],[0,1,0],{},'sock');
  P.decal('title',.118,O(OFF2,{p:[-.022,.1687,.218],r:[-PI/2,0,0]}));
  for(const x of[-.085,.012])P.add(lathe([[0,0],[.0052,0],[.0052,.026],[0,.026]],{seg:10,wl:.001}),O(MACH,{p:[x,.1705,.272],r:[0,0,-PI/2]}));
  P.add(cbox(.05,.0042,.006,.0012),O(STEEL,{p:[-.022,.1765,.164]}));
  for(const x of[-.045,.001])P.add(cbox(.005,.009,.006,.0012),O(STEEL,{p:[x,.172,.164]}));
  P.add(cbox(.026,.006,.022,.002),O(MACH,{p:[.094,.166,.262]}));
  P.add(new THREE.TorusGeometry(.0085,.0027,6,12),O(MACH,{p:[.094,.179,.262],r:[0,PI/2,0],w:0}));
  P.add(cbox(.07,.045,.085,.005),O(DARK,{p:[.065,.183,.07]}));
  for(const x of[.036,.094])for(const z of[.034,.106])P.bolt([x,.2055,z],[0,1,0],{},'sock');
  P.decal('serial',.046,O(DARK,{p:[.065,.2061,.07],r:[-PI/2,0,0]}));
  const conn=lathe([[0,0],[.0115,0],[.0135,.002],[.0135,.016],[.0115,.02],[.008,.02],[.008,.028],[0,.028]],{seg:14,wl:.004});
  P.add(conn,O(MACH,{p:[.065,.18,.1125],r:[PI/2,0,0]}));
  P.add(conn,O(MACH,{p:[.085,.185,.0275],r:[-PI/2,0,0]}));
  P.add(tube([[.065,.18,.135],[.068,.177,.2],[.075,.163,.3],[.08,.14,.42]],.0085,24,8),O(RUB,{d:12}));
  P.add(tube([[.085,.185,.005],[.092,.19,-.03],[.104,.19,-.07],[.112,.188,-.1]],.0062,14,8),O(RUB,{d:12}));
  P.add(cbox(.028,.004,.014,.0012),O(DARK,{p:[.072,.1745,.25],r:[-.14,0,0]}));
  for(const x of[.058,.086])P.add(cbox(.005,.012,.014,.0012),O(DARK,{p:[x,.168,.25],r:[-.14,0,0]}));
  // gun housing: turned steel with a bolted flange, grease point
  P.add(lathe([[0,0],[.112,0],[.122,.008],[.122,.096],[.127,.1],[.142,.1],[.142,.121],[.137,.127],[.113,.127],[.113,.148],[.106,.155],[0,.155]],{seg:32,wl:.012}),O(MACH,{r:[-PI/2,0,0],p:[0,-.02,-.33]}));
  for(let k=0;k<12;k++){const t=(k+.5)/12*TAU;P.bolt([Math.cos(t)*.1335,-.02+Math.sin(t)*.1335,-.4298],[0,0,1],{},'hex')}
  P.add(lathe([[0,0],[.0045,0],[.0045,.006],[.003,.008],[.003,.012],[.004,.013],[0,.016]],{seg:8,wear:0}),O(BRASS,{p:[.06,.082,-.37],r:[0,0,-.6]}));
  // hydraulic drive: gear case on the housing, finned motor, port fittings, braided lines down the inboard wall
  P.add(cbox(.074,.052,.112,.006),O(GUN,{p:[-.045,.111,-.388]}));
  P.decal('danger',.09,O(GUN,{p:[-.0826,.111,-.388],r:[0,-PI/2,0]}));
  const mot=[[0,0],[.026,0],[.03,.004],[.03,.012],[.036,.014]];
  for(let i=0;i<6;i++){const y=.016+i*.012;mot.push([.036,y],[.0405,y+.002],[.0405,y+.008],[.036,y+.01])}
  mot.push([.036,.09],[.036,.122],[.031,.13],[0,.13]);
  P.add(lathe(mot,{seg:16,wl:.006}),O(DARK,{r:[-PI/2,0,0],p:[-.045,.174,-.31]}));
  for(const q of[[-.057,.182],[-.033,.166]]){
    P.add(prism(ngon(6,.0075,0),.01,.0008),O(STEEL,{p:[q[0],q[1],-.305]}));
    P.add(lathe([[0,0],[.0092,0],[.0096,.002],[.0096,.016],[.0088,.018],[0,.018]],{seg:12,wl:.003}),O(STEEL,{p:[q[0],q[1],-.3],r:[PI/2,0,0]}))}
  P.add(tube([[-.057,.182,-.288],[-.06,.19,-.25],[-.072,.19,-.17],[-.092,.182,-.09],[-.118,.16,-.045],[-.129,.09,-.035],[-.129,-.03,-.035],[-.128,-.2,-.025]],.0068,30,8),O(HOSE,{d:40}));
  P.add(tube([[-.033,.166,-.288],[-.036,.177,-.25],[-.05,.179,-.17],[-.076,.173,-.1],[-.11,.158,-.066],[-.129,.09,-.056],[-.129,-.03,-.056],[-.128,-.2,-.05]],.0068,30,8),O(HOSE,{d:40}));
  for(const y of[.04,-.08]){P.add(cbox(.004,.014,.046,.0012),O(DARK,{p:[-.1385,y,-.0455]}));P.add(cbox(.004,.014,.05,.0012),O(DARK,{p:[-.1128,y,-.0455]}));
    for(const z of[-.0225,-.0685])P.add(cbox(.028,.014,.003,.0008),O(DARK,{p:[-.126,y,z]}));P.bolt([-.1405,y,-.0455],[-1,0,0],{},'hex')}
  // cooling jacket: vented barrel shroud (static), the spinning cluster shows through the gaps
  const ring=(r0,r1,len,ch)=>lathe([[r0,0],[r1-ch,0],[r1,ch],[r1,len-ch],[r1-ch,len],[r0,len],[r0,0]],{seg:32,wl:ch*2});
  P.add(ring(.098,.122,.022,.003),O(GUN,{r:[-PI/2,0,0],p:[0,-.02,-.473]}));
  P.add(ring(.1,.125,.026,.003),O(GUN,{r:[-PI/2,0,0],p:[0,-.02,-.676]}));
  P.add(ring(.1,.1258,.009,.0008),O(ORG,{r:[-PI/2,0,0],p:[0,-.02,-.6845]}));
  for(let k=0;k<12;k++){const f=(k+.5)/12*TAU;P.add(cbox(.024,.009,.21,.0025),O(GUN,{p:[Math.cos(f)*.112,-.02+Math.sin(f)*.112,-.5875],r:[0,0,f-PI/2]}))}
}

/* ---------------------------------------------------------------- feeder, linked belt, flexible chute (a-local) */
function feedParts(P){
  P.add(cbox(.105,.065,.145,.006),O(GUN,{p:[-.0725,.1955,.0625]}));
  P.add(cbox(.1,.012,.138,.004),O(OFF,{p:[-.073,.233,.0625]}));
  P.add(lathe([[0,0],[.0058,0],[.0058,.13],[0,.13]],{seg:10,wear:0}),O(MACH,{r:[PI/2,0,0],p:[-.021,.236,-.003]}));
  P.add(cbox(.012,.016,.03,.003),O(ORG,{p:[-.127,.229,.028]}));
  P.add(cbox(.008,.022,.012,.002),O(DARK,{p:[-.1255,.215,.028]}));
  P.decal('feed',.066,O(OFF,{p:[-.076,.2396,.095],r:[-PI/2,0,0]}));
  for(const x of[-.114,-.034])for(const z of[.003,.122])P.bolt([x,.239,z],[0,1,0],{},'sock');
  P.add(lathe([[0,0],[.02,0],[.022,.002],[.022,.005],[.02,.007],[0,.007]],{seg:20,wl:.003}),O(MACH,{p:[-.0725,.193,.135],r:[PI/2,0,0]}));
  for(let k=0;k<4;k++){const t=(k+.5)/4*TAU;P.bolt([-.0725+Math.cos(t)*.0155,.193+Math.sin(t)*.0155,.142],[0,0,1],{},'sock')}
  // feed mouth on the inboard face
  P.add(cbox(.003,.036,.118,0),O(HOLE,{p:[-.1262,.195,.0625]}));
  for(const y of[.2155,.1745])P.add(cbox(.014,.006,.13,.002),O(GUN,{p:[-.13,y,.0625]}));
  // belt path: straight out of the mouth, around an arc, down into the chute. at(s) -> [x,y,outer nx,ny]
  const MX=-.126,MY=.195,AX=-.15,AY=.16,AR=.035,BX=-.185,L1=MX-AX,L2=AR*PI/2;
  const at=s=>{if(s<L1)return[MX-s,MY,0,1];s-=L1;if(s<L2){const a=PI/2+s/AR;return[AX+AR*Math.cos(a),AY+AR*Math.sin(a),Math.cos(a),Math.sin(a)]}s-=L2;return[BX,AY-s,-1,0]};
  // the linked rounds are a separate mesh (beltGeo) that the vertex shader scrolls along this same path while the cannon fires
  // flexible chute: articulated box segments, slightly kinked, with a bolted collar at the mouth
  for(let i=0;i<7;i++){const y=.103-i*.03,m=new M4().compose(_v.set(BX,y,.075),_q.setFromEuler(_e.set(0,0,(i%2?1:-1)*.022)),_s.set(1,1,1)),mm={m};
    P.add(cbox(.0055,.033,.124,.0018),O(DARK,O(mm,{p:[-.0175,0,0]})));P.add(cbox(.0055,.033,.124,.0018),O(DARK,O(mm,{p:[.0175,0,0]})));
    P.add(cbox(.04,.033,.0055,.0018),O(DARK,O(mm,{p:[0,0,.0595]})));P.add(cbox(.04,.033,.0055,.0018),O(DARK,O(mm,{p:[0,0,-.0595]})));
    P.add(cbox(.0028,.006,.112,.001),O(GUN,O(mm,{p:[-.0212,.009,0]})))}
  for(const x of[BX-.019,BX+.019])P.add(cbox(.008,.012,.13,.0025),O(GUN,{p:[x,.122,.075]}));
  for(const z of[.075-.0635,.075+.0635])P.add(cbox(.046,.012,.008,.0025),O(GUN,{p:[BX,.122,z]}));
  for(const z of[.03,.12])P.bolt([BX-.023,.122,z],[-1,0,0],{},'hex');
}

/* ---------------------------------------------------------------- rocket pod body (pod-local, placed by podM) */
function podParts(P,pm){
  const pa=(g,b,o)=>P.add(g,Object.assign({},b,o,{m:pm})),dc=(k,w,b,o)=>P.decal(k,w,Object.assign({},b,o,{m:pm}));
  pa(cbox(.172,.112,.34,.006),DARK,{});
  for(const x of[-.091,.091])pa(cbox(.014,.122,.33,.005),OFF,{p:[x,0,0]});
  pa(cbox(.17,.01,.33,.004),OFF,{p:[0,.06,0]});
  pa(cbox(.026,.0014,.18,.0005),ORG,{p:[.052,.0657,.05]});
  dc('armed',.06,OFF,{p:[-.02,.0656,.09],r:[-PI/2,0,0]});
  dc('hazard',.15,OFF,{p:[0,.0656,.152],r:[-PI/2,0,0]});
  dc('rocket',.13,OFF,{p:[-.0982,.018,.035],r:[0,-PI/2,0]});
  for(const z of[-.085,-.03])pa(cbox(.006,.1,.008,.002),OFF,{p:[-.1,0,z]});
  for(const y of[-.045,.045])for(const z of[-.135,.135])P.bolt([-.098,y,z],[-1,0,0],{},'hex',pm);
  for(const x of[-.06,.06])for(const z of[-.15,.15])P.bolt([x,.065,z],[0,1,0],{},'sock',pm);
  pa(cbox(.024,.006,.02,.002),MACH,{p:[-.03,.068,.125]});
  pa(new THREE.TorusGeometry(.0085,.0027,6,14),MACH,{p:[-.03,.0805,.125],r:[0,PI/2,0],w:0});
  // front: face plate, flared tube rims, dark bores
  pa(cbox(.18,.122,.012,.004),DARK,{p:[0,0,-.176]});
  for(const t of TUBES){pa(lathe([[.0185,0],[.0245,0],[.026,.0015],[.026,.0065],[.0235,.009],[.0185,.009],[.0185,0]],{seg:12,wl:.004}),MACH,{p:[t[0],t[1],-.181],r:[-PI/2,0,0]});
    pa(lathe([[.0186,0],[0,0]],{seg:12,wear:0}),HOLE,{p:[t[0],t[1],-.1823],r:[-PI/2,0,0]})}
  // rear: machined end plate with breech plugs (the readiness rings around them are the LED caps mesh)
  pa(cbox(.18,.122,.014,.004),MACH,{p:[0,0,.177]});
  // (breech plugs: plugPack, one per tube, blown out on launch and re-seated on reload)
  for(const x of[-.083,.083])for(const y of[-.053,.053])P.bolt([x,y,.184],[0,0,1],{},'sock',pm);
  // mounting pylon with dovetail rails onto the receiver cowl
  pa(cbox(.066,.056,.24,.006),GUN,{p:[-.004,-.086,0]});
  for(const x of[-.04,.032])pa(cbox(.008,.014,.22,.002),MACH,{p:[x,-.105,0]});
  for(const z of[-.09,0,.09])P.bolt([-.0372,-.088,z],[-1,0,0],{},'hex',pm);
  // cover hinge: brackets, knuckles and pin
  for(const sx of[-1,1]){pa(cbox(.024,.03,.022,.004),GUN,{p:[sx*.074,.074,-.196]});
    pa(lathe([[0,0],[.0085,0],[.0085,.024],[0,.024]],{seg:12,wl:.001}),MACH,{p:[sx*.074-.012,.09,-.2],r:[0,0,-PI/2]})}
  pa(lathe([[0,0],[.0038,0],[.0038,.19],[0,.19]],{seg:8,wear:0}),STEEL,{p:[-.095,.09,-.2],r:[0,0,-PI/2]});
}

/* ---------------------------------------------------------------- pod cover (cover-local: hinge axis at the origin, hangs down, outer face -z) */
function coverParts(P){
  P.add(cbox(.196,.158,.02,.005),O(OFF,{p:[0,-.083,0]}));
  P.add(lathe([[0,0],[.0092,0],[.0092,.11],[0,.11]],{seg:14,wl:.001}),O(GUN,{p:[-.055,0,0],r:[0,0,-PI/2]}));
  P.add(cbox(.1,.012,.012,.003),O(GUN,{p:[0,-.009,0]}));
  P.add(cbox(.19,.022,.0016,.0005),O(ORG,{p:[0,-.04,-.0106]}));
  for(const x of[-.06,.06])P.add(cbox(.024,.012,.01,.003),O(DARK,{p:[x,-.152,-.013]}));
  P.decal('rocket',.09,O(OFF,{p:[0,-.1,-.0103],r:[0,PI,0]}));
  // inner face (seen from the cockpit when open): liner, gasket, stiffening ribs, tube seals
  P.add(cbox(.18,.144,.002,.0005),O(DARK,{p:[0,-.083,.0105]}));
  P.add(cbox(.188,.005,.003,.0008),O(RUB,{p:[0,-.0075,.0112]}));P.add(cbox(.188,.005,.003,.0008),O(RUB,{p:[0,-.1585,.0112]}));
  for(const x of[-.0935,.0935])P.add(cbox(.005,.146,.003,.0008),O(RUB,{p:[x,-.083,.0112]}));
  P.add(cbox(.17,.007,.007,.002),O(GUN,{p:[0,-.09,.0145]}));
  for(const x of[-.0275,.0275])P.add(cbox(.007,.13,.007,.002),O(GUN,{p:[x,-.083,.0145]}));
  const seal=lathe([[.0185,0],[.02,.0015],[.02,.004],[0,.004]],{seg:12,wear:0});
  for(const t of TUBES)P.add(seal,O(RUB,{p:[t[0],t[1]-HINGE[1],.0114],r:[PI/2,0,0]}));
  P.decal('seal',.1,O(DARK,{p:[0,-.027,.0118]}));
  for(const x of[-.06,.06])P.bolt([x,-.145,.0115],[0,0,1],{},'sock');
}

/* ---------------------------------------------------------------- barrel cluster (spin-local, axis z, barrels toward -z) */
function spinParts(P){
  const RA=[-PI/2,0,0];
  P.add(lathe([[0,0],[.085,0],[.09,.005],[.09,.028],[.084,.031],[.084,.039],[.09,.042],[.09,.07],[.086,.074],[0,.074]],{seg:24,wl:.007}),O(MACH,{r:RA,p:[0,0,.06]}));
  P.add(lathe([[0,0],[.022,0],[.022,.83],[0,.83]],{seg:14,wear:0}),O(STEEL,{r:RA,p:[0,0,.06]}));
  P.add(prism(lobes(.062,.034,48),.035,.003,{cw:0}),O(MACH,{p:[0,0,-.2175]}));
  P.add(prism(lobes(.058,.031,48),.025,.0025,{cw:0}),O(MACH,{p:[0,0,-.4825]}));
  P.add(prism(lobes(.066,.036,48),.05,.004,{cw:0}),O(MACH,{p:[0,0,-.725]}));
  for(let k=0;k<6;k++){const t=(k+.5)/6*TAU;P.bolt([Math.cos(t)*.046,Math.sin(t)*.046,-.2],[0,0,1],{},'sock');P.bolt([Math.cos(t)*.05,Math.sin(t)*.05,-.7],[0,0,1],{},'sock')}
  // orange index lobes so the spin reads
  const idx=lathe([[.0252,0],[.0318,0],[.0318,.0014],[.0252,.0014],[.0252,0]],{seg:16,wear:0});
  P.add(idx,O(ORG,{p:[BR,0,-.2],r:[PI/2,0,0],w:0}));P.add(idx,O(ORG,{p:[BR,0,-.7],r:[PI/2,0,0],w:0}));
  // ported muzzle sleeves
  const sl=lathe([[.0268,0],[.0268,.028],[.0248,.031],[.0248,.046],[.0268,.049],[.0268,.075],[.0248,.08],[.0105,.08],[.0105,.074],[0,.074]],{seg:12,wl:.006});
  const port=cbox(.004,.009,.014,.001);
  for(let k=0;k<6;k++){const a=k/6*TAU,x=Math.cos(a)*BR,y=Math.sin(a)*BR;P.add(sl,O(MACH,{p:[x,y,-.748],r:RA}));
    for(const d of[-1.15,1.15]){const b=a+d;P.add(port,O(HOLE,{p:[x+Math.cos(b)*.0262,y+Math.sin(b)*.0262,-.81],r:[0,0,b]}))}}
  P.add(lathe([[0,0],[.03,0],[.03,.012],[.022,.022],[0,.026]],{seg:16,wl:.012}),O(MACH,{r:RA,p:[0,0,-.748]}));
}
// barrel pieces for MAT.heatm (kit.Bin), placed in spin-local space; transitions hide inside the clamps
function barrelDefs(){
  const b1=sgeo(lathe([[.0205,0],[.0245,.004],[.0245,.15],[.0215,.163],[.0215,.205]],{seg:14})),
    f1=sgeo(prism(flutes(.0215,.0032,6,48),.265,0,{wear:0,noCaps:1})),f2=sgeo(prism(flutes(.0212,.003,6,48),.235,0,{wear:0,noCaps:1})),
    b3=sgeo(lathe([[.0212,0],[.0212,.06]],{seg:14})),o=[];
  for(let k=0;k<6;k++){const a=k/6*TAU,x=Math.cos(a)*BR,y=Math.sin(a)*BR;
    o.push({g:b1,p:[x,y,-.012],r:[-PI/2,0,0]},{g:f1,p:[x,y,-.3495],r:[0,0,a]},{g:f2,p:[x,y,-.5995],r:[0,0,a]},{g:b3,p:[x,y,-.712],r:[-PI/2,0,0]})}
  return o}

/* ---------------------------------------------------------------- baked AO: voxel occupancy of every part (a-local), hemisphere rays per unique vertex */
function bakeAO(targets,extra){
  const cs=.0122,inv=1/cs,lists=[];
  for(const t of targets){const P=t.g.attributes.position.array,N=t.g.attributes.normal.array;
    if(t.m){const e=t.m.elements,Q=new Float32Array(P.length),R=new Float32Array(N.length);
      for(let i=0;i<P.length;i+=3){const x=P[i],y=P[i+1],z=P[i+2],a=N[i],b=N[i+1],c=N[i+2];
        Q[i]=e[0]*x+e[4]*y+e[8]*z+e[12];Q[i+1]=e[1]*x+e[5]*y+e[9]*z+e[13];Q[i+2]=e[2]*x+e[6]*y+e[10]*z+e[14];
        R[i]=e[0]*a+e[4]*b+e[8]*c;R[i+1]=e[1]*a+e[5]*b+e[9]*c;R[i+2]=e[2]*a+e[6]*b+e[10]*c}t.wp=Q;t.wn=R}else{t.wp=P;t.wn=N}lists.push(t.wp)}
  for(const e of extra)lists.push(e);
  let x0=1e9,y0=1e9,z0=1e9,x1=-1e9,y1=-1e9,z1=-1e9;
  for(const A of lists)for(let i=0;i<A.length;i+=3){const x=A[i],y=A[i+1],z=A[i+2];if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;if(z<z0)z0=z;if(z>z1)z1=z}
  const pad=cs*14;x0-=pad;y0-=pad;z0-=pad;x1+=pad;y1+=pad;z1+=pad;
  const nx=Math.ceil((x1-x0)*inv)+1,ny=Math.ceil((y1-y0)*inv)+1,nz=Math.ceil((z1-z0)*inv)+1,sxy=nx*ny,G=new Uint8Array(sxy*nz);
  // voxelise: sweep from the vertex opposite the shortest edge, so long thin triangles cost samples by area, not by length squared
  for(const A of lists)for(let t=0;t<A.length;t+=9){
    let l0=Math.hypot(A[t+6]-A[t+3],A[t+7]-A[t+4],A[t+8]-A[t+5]),l1=Math.hypot(A[t]-A[t+6],A[t+1]-A[t+7],A[t+2]-A[t+8]),l2=Math.hypot(A[t+3]-A[t],A[t+4]-A[t+1],A[t+5]-A[t+2]);
    const r=l0<=l1&&l0<=l2?0:l1<=l2?1:2,R=t+r*3,Pp=t+((r+1)%3)*3,Qq=t+((r+2)%3)*3,lw=r===0?l0:r===1?l1:l2,ll=Math.max(l0,l1,l2);
    const rx=A[R],ry=A[R+1],rz=A[R+2],px=A[Pp]-rx,py=A[Pp+1]-ry,pz=A[Pp+2]-rz,qx=A[Qq]-A[Pp],qy=A[Qq+1]-A[Pp+1],qz=A[Qq+2]-A[Pp+2];
    const ns=Math.max(1,Math.min(80,Math.ceil(ll*inv*1.5))),nt=Math.max(1,Math.ceil(lw*inv*1.5));
    for(let i=0;i<=ns;i++){const fs=i/ns,mt=Math.max(1,Math.ceil(nt*fs));
      for(let j=0;j<=mt;j++){const ft=j/mt,x=rx+fs*(px+qx*ft),y=ry+fs*(py+qy*ft),z=rz+fs*(pz+qz*ft);
        G[(((z-z0)*inv)|0)*sxy+(((y-y0)*inv)|0)*nx+(((x-x0)*inv)|0)]=1}}}
  const D=[],ND=16;for(let i=0;i<ND;i++){const y=1-2*(i+.5)/ND,r=Math.sqrt(1-y*y),a=i*2.399963;D.push(Math.cos(a)*r,y,Math.sin(a)*r)}
  const ST=[1,2,3.4,5.6];
  for(const t of targets){const P=t.wp,N=t.wn,n=P.length/3,X=t.g.attributes.xa.array,uid=new Int32Array(n),acc=new Float32Array(n*6),wc=new Uint16Array(n),gr=t.grp;let cnt=0;
    // weld coincident vertices (0.2 mm grid) with an open-addressing hash so hard edges share one averaged normal
    let HS=1024;while(HS<n*2)HS<<=1;const hm=HS-1,hk=new Int32Array(HS*3),hv=new Int32Array(HS).fill(-1);
    for(let i=0;i<n;i++){const i3=i*3,gg=gr?gr[i]|0:0,qx=gg>0?-1-gg:Math.round(P[i3]*5000)|0,qy=gg>0?-7777777:Math.round(P[i3+1]*5000)|0,qz=gg>0?0:Math.round(P[i3+2]*5000)|0;
      let h=(Math.imul(qx,73856093)^Math.imul(qy,19349663)^Math.imul(qz,83492791))&hm,u=-1;
      while(hv[h]>=0){if(hk[h*3]===qx&&hk[h*3+1]===qy&&hk[h*3+2]===qz){u=hv[h];break}h=(h+1)&hm}
      if(u<0){u=cnt++;hv[h]=u;hk[h*3]=qx;hk[h*3+1]=qy;hk[h*3+2]=qz}
      uid[i]=u;wc[u]++;acc[u*6]+=P[i3];acc[u*6+1]+=P[i3+1];acc[u*6+2]+=P[i3+2];acc[u*6+3]+=N[i3];acc[u*6+4]+=N[i3+1];acc[u*6+5]+=N[i3+2]}
    const ao=new Float32Array(cnt);
    for(let u=0;u<cnt;u++){let qx=acc[u*6+3],qy=acc[u*6+4],qz=acc[u*6+5];const L=Math.hypot(qx,qy,qz)||1;qx/=L;qy/=L;qz/=L;
      const iw=1/wc[u],ox=acc[u*6]*iw+qx*cs*1.5,oy=acc[u*6+1]*iw+qy*cs*1.5,oz=acc[u*6+2]*iw+qz*cs*1.5;let occ=0,ws=0;
      for(let d=0;d<D.length;d+=3){const dx=D[d],dy=D[d+1],dz=D[d+2],c=dx*qx+dy*qy+dz*qz;if(c<.12)continue;ws+=c;
        for(let s=0;s<ST.length;s++){const tt=ST[s]*cs;if(G[(((oz+dz*tt-z0)*inv)|0)*sxy+(((oy+dy*tt-y0)*inv)|0)*nx+(((ox+dx*tt-x0)*inv)|0)]){occ+=c*(1-s*.12);break}}}
      ao[u]=1-occ/(ws||1)}
    for(let i=0;i<n;i++)X[i*2]*=clamp(.14+.86*Math.pow(ao[uid[i]],1.2),0,1)}
}


/* ---------------------------------------------------------------- mirror (left cannon): x -> -x, winding swapped, stencil u flipped back */
function mirrorGeo(G){const src=G.g,g=new THREE.BufferGeometry(),ds=G.ds;
  for(const k in src.attributes){const A=src.attributes[k],a=A.array,s=A.itemSize,b=new Float32Array(a.length),n=a.length/s;
    for(let t=0;t<n;t+=3)for(let q=0;q<3;q++){const f=t+(q===0?0:3-q),to=t+q;for(let j=0;j<s;j++)b[to*s+j]=a[f*s+j];
      if(k==='dUv'&&ds[f]>0)b[to*2]=ds[f]-a[f*2]}
    if(k==='position'||k==='normal')for(let i=0;i<b.length;i+=3)b[i]=-b[i];
    g.setAttribute(k,new THREE.BufferAttribute(b,s))}
  g.computeBoundingSphere();return g}


/* ---------------------------------------------------------------- moving belt: rounds + links in path-local space (x along the path tangent,
   y = -outer normal, z = a-local z) with a per-vertex arc length `bs`; the vertex shader places them on the feed path at bs - uOff, wrapped
   over NB pitches. The wrap points sit inside the receiver (s < 0) and deep in the chute, so rounds appear from the chute and vanish into
   the feed mouth. uOff = belt advance (m), uJig = sway amplitude on the free span, uT = time. */
const BELT={MX:-.126,MY:.195,AX:-.15,AY:.16,AR:.035,BX:-.185,ZH:.125,PITCH:.026,NB:12,S0:-.03,FREE:.117};
BELT.L1=BELT.MX-BELT.AX;BELT.L2=BELT.AR*PI/2;BELT.LL=BELT.NB*BELT.PITCH;
function beltGeo(){
  const B=BELT,P=new Pack(),bs=[],mark=v=>{while(bs.length<P.n)bs.push(v)},rr=[-PI/2,0,0],ZH=B.ZH,ao=.8;
  const caseG=lathe([[0,-.0004],[.0042,-.0004],[.0042,0],[.0119,0],[.0119,.0028],[.0099,.0034],[.0099,.0056],[.0113,.0064],[.011,.05],[.0088,.056],[.0086,.0645]],{seg:9,wear:0});
  const projG=lathe([[.0082,.062],[.0082,.074],[.008,.08],[.0068,.088]],{seg:9,wear:0});
  const bandG=lathe([[.0082,.0665],[.0089,.067],[.0089,.0735],[.0082,.074]],{seg:9,wear:0});
  const tipG=lathe([[.0068,.088],[.0046,.095],[.0018,.0995],[0,.1]],{seg:9,wear:0});
  const ringG=lathe([[.0126,0],[.0126,.0058]],{seg:9,wear:0});
  const tabG=cbox(.021,.0022,.0056,.0006);
  for(let k=0;k<B.NB;k++){const sk=B.S0+(k+.5)*B.PITCH;
    P.add(caseG,O(BRASS,{p:[0,0,ZH],r:rr,c:k%3===1?0xbf8c38:0xc8963e,ao}));P.add(projG,O(PROJ,{p:[0,0,ZH],r:rr,ao}));
    P.add(bandG,O(COPPER,{p:[0,0,ZH],r:rr,ao}));P.add(tipG,O(ORG,{p:[0,0,ZH],r:rr,w:0,ao}));
    for(const h of[.011,.041])P.add(ringG,O(LINK,{p:[0,0,ZH-h],r:rr,ao}));
    mark(sk);
    for(const h of[.014,.044])P.add(tabG,O(LINK,{p:[0,-.0128,ZH-h],ao}));   // link tabs between this round and the next one out
    mark(sk-B.PITCH/2)}
  const G=P.geo();G.g.setAttribute('bs',new THREE.Float32BufferAttribute(bs,1));return G.g}
const gf=v=>{const t=(+v).toFixed(6);return t.indexOf('.')<0?t+'.':t};
function beltVS(){const B=BELT,F=gf;
  return{head:`attribute float bs;uniform float uOff;uniform float uJig;uniform float uT;vec2 bP;vec2 bT;
void beltAt(float s){if(s<${F(B.L1)}){bP=vec2(${F(B.MX)}-s,${F(B.MY)});bT=vec2(-1.,0.);}
 else if(s<${F(B.L1+B.L2)}){float a=1.5707963+(s-${F(B.L1)})/${F(B.AR)};bP=vec2(${F(B.AX)}+${F(B.AR)}*cos(a),${F(B.AY)}+${F(B.AR)}*sin(a));bT=vec2(-sin(a),cos(a));}
 else{bP=vec2(${F(B.BX)},${F(B.AY)}-(s-${F(B.L1+B.L2)}));bT=vec2(0.,-1.);}}`,
  nrm:`float bS=${F(B.S0)}+mod(bs-uOff-(${F(B.S0)}),${F(B.LL)});beltAt(bS);vec2 bB=vec2(-bT.y,bT.x);objectNormal=vec3(objectNormal.x*bT+objectNormal.y*bB,objectNormal.z);`,
  pos:`float bW=uJig*sin(3.14159*clamp(bS/${F(B.FREE)},0.,1.));
transformed=vec3(bP+position.x*bT+position.y*bB-bB*bW*(sin(uT*25.+bS*70.)+.45*sin(uT*61.+bS*150.)),position.z+bW*.6*sin(uT*19.+bS*55.+1.3));`}}
// plugs (machined breech seals) + bore discs (dark; glow after a launch) for one pod side, pod-local; per-tube vertex ranges for CPU animation
function plugPack(s){
  const P=new Pack(),plugG=lathe([[0,0],[.0165,0],[.0165,.005],[.0148,.0072],[.0095,.0072],[.0095,.0092],[.0072,.011],[0,.011]],{seg:14,wl:.004}),
    boreG=lathe([[.0168,0],[0,0]],{seg:14,wear:0}),cen=[];
  for(const t of TUBES){P.add(plugG,O(MACH,{c:0x6a6772,p:[s*t[0],t[1],.1838],r:[PI/2,0,0],ao:.85}));cen.push(s*t[0],t[1],.1838)}
  const nP=P.n/6;
  for(const t of TUBES)P.add(boreG,O(HOLE,{p:[s*t[0],t[1],.1843],r:[PI/2,0,0],w:0}));
  const nB=(P.n-nP*6)/6,G=P.geo();
  return{g:G.g,nP,nB,cen,bp:G.g.attributes.position.array.slice(),bn:G.g.attributes.normal.array.slice(),hole:G.g.attributes.color.array.slice(nP*18,nP*18+3)}}


/* ---------------------------------------------------------------- breech plug animation: launch = the plug blows out backward and tumbles
   away, the bore glows and cools; reload = a fresh plug seats with a small overshoot. Rewrites only the moving tube's vertex range. */
const _aq=new Q4(),_ae=new EU(),_av=new V3();
function plugAnim(pp){
  const g=pp.g,PA=g.attributes.position,NA=g.attributes.normal,CA=g.attributes.color,XA=g.attributes.xa,pa=PA.array,na=NA.array,ca=CA.array,xa=XA.array;
  PA.setUsage(THREE.DynamicDrawUsage);NA.setUsage(THREE.DynamicDrawUsage);
  const st=new Int8Array(6),tt=new Float32Array(6),glow=new Float32Array(6),rs=new Float32Array(6);let live=false;
  for(let k=0;k<6;k++)rs[k]=Math.random()*2-1;
  function put(k,ox,oy,oz,q,sc){const c=pp.cen,cx=c[k*3],cy=c[k*3+1],cz=c[k*3+2],i0=k*pp.nP*3,i1=i0+pp.nP*3,bp=pp.bp,bn=pp.bn;
    for(let i=i0;i<i1;i+=3){_av.set((bp[i]-cx)*sc,(bp[i+1]-cy)*sc,(bp[i+2]-cz)*sc).applyQuaternion(q);pa[i]=_av.x+cx+ox;pa[i+1]=_av.y+cy+oy;pa[i+2]=_av.z+cz+oz;
      _av.set(bn[i],bn[i+1],bn[i+2]).applyQuaternion(q);na[i]=_av.x;na[i+1]=_av.y;na[i+2]=_av.z}
    PA.needsUpdate=NA.needsUpdate=true}
  function bore(k,gv){const i0=(pp.nP*6+k*pp.nB),h=pp.hole,e=gv*gv;
    for(let v=i0;v<i0+pp.nB;v++){ca[v*3]=h[0]+e*1;ca[v*3+1]=h[1]+e*.32;ca[v*3+2]=h[2]+e*.07;xa[v*2+1]=gv*5}CA.needsUpdate=XA.needsUpdate=true}
  return{
    launch(k){st[k]=1;tt[k]=0;glow[k]=1;rs[k]=Math.random()*2-1;live=true},
    reload(k){if(st[k]===0)return;st[k]=3;tt[k]=0;live=true},
    reset(){for(let k=0;k<6;k++){st[k]=0;tt[k]=0;glow[k]=0;put(k,0,0,0,_aq.identity(),1);bore(k,0)}live=false},
    tick(dt,s){if(!live)return;let any=false;
      for(let k=0;k<6;k++){const m=st[k];if((m===0||m===2)&&glow[k]<=0)continue;any=true;tt[k]+=dt;const t=tt[k];
        if(m===1){   // blown out: back toward the cockpit, up and outboard, tumbling, gone after .34 s
          const r=rs[k],sc=t<.24?1:Math.max(0,1-(t-.24)/.1);_aq.setFromEuler(_ae.set(t*(11+4*r),t*6*r,t*5));
          put(k,s*(.35+.25*r)*t,1.0*t-4.5*t*t,1.5*t,_aq,sc);if(t>.34){st[k]=2;put(k,0,0,0,_aq.identity(),0)}}
        else if(m===3){const u=Math.min(1,t/.16),e=1+2.2*Math.pow(u-1,3)+1.2*Math.pow(u-1,2);put(k,0,0,(1-u)*.03,_aq.identity(),Math.max(.001,e));if(u>=1)st[k]=0}
        if(glow[k]>0){glow[k]=Math.max(0,glow[k]-dt*1.7);bore(k,glow[k])}}
      live=any}}}

/* ---------------------------------------------------------------- build */
let SH=null;
function buildShared(M,kit){
  const t0=performance.now();
  const mat=makeMat(kit);const t1=performance.now();
  const podM=new M4().compose(new V3(POD[0],POD[1],POD[2]),new Q4().setFromEuler(new EU(0,0,-PODR)),new V3(1,1,1));
  const spinM=new M4().makeTranslation(SPIN[0],SPIN[1],SPIN[2]),covM=podM.clone().multiply(new M4().makeTranslation(HINGE[0],HINGE[1],HINGE[2]));
  const hp=new Pack(),sp=new Pack(),cp=new Pack(),tm={};let tq=performance.now();const lap=k=>{const t=performance.now();tm[k]=+(t-tq).toFixed(1);tq=t};
  hw();lap('hw');hullParts(hp);lap('hull');feedParts(hp);lap('feed');podParts(hp,podM);lap('pod');spinParts(sp);lap('spin');coverParts(cp);lap('cover');
  const barrels=barrelDefs(),bp=new Pack();for(const b of barrels)bp.add(b.g,{p:b.p,r:b.r});lap('barrels');
  const hull=hp.geo(),spin=sp.geo(),cover=cp.geo(),bpos=bp.A.P.slice(0,bp.n*3);lap('pack');
  tm.tris={hull:hull.g.attributes.position.count/3,spin:spin.g.attributes.position.count/3,cover:cover.g.attributes.position.count/3,barrels:bp.n/3};
  for(let i=0;i<bpos.length;i+=3){bpos[i+1]+=SPIN[1];bpos[i+2]+=SPIN[2]}
  const t2=performance.now();
  bakeAO([{g:hull.g,grp:hull.grp},{g:spin.g,m:spinM,grp:spin.grp},{g:cover.g,m:covM,grp:cover.grp}],[bpos]);
  const t3=performance.now();
  const capG=sgeo(lathe([[.0172,0],[.0215,0],[.0215,.0024],[.0172,.0024],[.0172,0]],{seg:16,wear:0}));
  const beltG=beltGeo();
  return{M,mat,hull,spin,cover,barrels,capG,beltG,kit,ms:{tex:+(t1-t0).toFixed(1),geo:+(t2-t1).toFixed(1),ao:+(t3-t2).toFixed(1),tm}}}

vm.cannonBuilder=function(s,a,M,kit){
  const t0=performance.now();
  if(!SH||SH.M!==M)SH=buildShared(M,kit);
  const mir=s<0,pick=G=>mir?(G.mir||(G.mir=mirrorGeo(G))):G.g;
  const hull=new THREE.Mesh(pick(SH.hull),SH.mat);hull.name='cannon-hull';a.add(hull);
  const spin=new THREE.Group();spin.position.set(SPIN[0],SPIN[1],SPIN[2]);a.add(spin);
  const hw2=new THREE.Mesh(pick(SH.spin),SH.mat);hw2.name='cannon-cluster';spin.add(hw2);
  const bb=new kit.Bin(mir,false);for(const b of SH.barrels)bb.add('heatm',b.g,{p:b.p,r:b.r,c:0x56525e});
  const bm=bb.mesh(M.st);bm.name='cannon-barrels';spin.add(bm);
  const pod=new THREE.Group();pod.position.set(s*POD[0],POD[1],POD[2]);pod.rotation.z=-s*PODR;a.add(pod);
  const cb=new kit.Bin(mir,false);for(const t of TUBES)cb.add('led',SH.capG,{p:[t[0],t[1],.1838],r:[PI/2,0,0],c:[1,1,1]});
  const caps=new THREE.Mesh(cb.geo().g,M.st.led);caps.name='cannon-caps';pod.add(caps);
  const cover=new THREE.Group();cover.position.set(HINGE[0],HINGE[1],HINGE[2]);pod.add(cover);
  const cm=new THREE.Mesh(pick(SH.cover),SH.mat);cm.name='cannon-cover';cover.add(cm);
  // linked belt: right-side path geometry, mirrored by the mesh scale on the left; one material per side (own feed uniforms, shared program)
  const bmat=makeMat(SH.kit,true),belt=new THREE.Mesh(SH.beltG,bmat);belt.name='cannon-belt';belt.frustumCulled=false;if(mir)belt.scale.x=-1;a.add(belt);
  // breech plugs + bores (pod-local, one draw call), tube mouth (front) and breech (rear) anchors in TUBES order
  const pp=plugPack(s),plugs=new THREE.Mesh(pp.g,SH.mat);plugs.name='cannon-plugs';pod.add(plugs);
  const front=[],rear=[];for(const t of TUBES){const f=new THREE.Object3D();f.position.set(s*t[0],t[1],-.195);pod.add(f);front.push(f);
    const r=new THREE.Object3D();r.position.set(s*t[0],t[1],.196);pod.add(r);rear.push(r)}
  const eject=new THREE.Object3D();eject.position.set(s*.116,.06,.02);a.add(eject);   // outboard ejection chute: spent cases + links
  const tub=plugAnim(pp);
  const ms=performance.now()-t0;
  vm.cannonInfo=Object.assign(vm.cannonInfo&&s>0?vm.cannonInfo:{},{shared:SH.ms,['side'+s]:+ms.toFixed(1),
    total:+(((vm.cannonInfo&&s>0&&vm.cannonInfo.total)||0)+ms).toFixed(1),
    tris:(SH.hull.g.attributes.position.count+SH.spin.g.attributes.position.count+SH.cover.g.attributes.position.count+bm.geometry.attributes.position.count+caps.geometry.attributes.position.count)/3});
  return{spin,pod,caps,cover,belt:{mesh:belt,u:bmat.userData.bu,pitch:BELT.PITCH,nb:BELT.NB},tubes:{front,rear},eject,
    launchTube:tub.launch,reloadTube:tub.reload,tickTubes:tub.tick,resetTubes:tub.reset}};
})();
