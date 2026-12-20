/* Wireburn viewmodel module (vm): first-person arms, "Ember-12" sidearm, heat blade, frame cockpit
   and the layered spring-damper animation that drives them. Everything is procedural.
   Arms are rigid-skinned SkinnedMeshes (one per arm, one draw call per material) so the fingers,
   wrists and elbows articulate without costing draw calls. Attaches to WB.vm. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const T=WB.T,PAL=WB.PAL;
const V3=THREE.Vector3,Q4=THREE.Quaternion,M4=THREE.Matrix4,EU=THREE.Euler,V2=THREE.Vector2;
const PI=Math.PI,TAU=PI*2;
const clamp=(v,a,b)=>v<a?a:v>b?b:v,lerp=(a,b,t)=>a+(b-a)*t;
const sst=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
const eob=t=>{t=clamp(t,0,1)-1;return 1+2.4*t*t*t+1.4*t*t};          // ease-out-back
const vm=WB.vm={};

/* ---------------------------------------------------------------- colours */
const C={arm:0x2e2a37,dark:0x1b1922,gun:0x3b3648,org:0xd2452c,off:0xe8e0d4,steel:0xc2bdc9,brass:0xc8963e,grey:0x55505e,
  cyan:0x7fe6ff,orange:0xff8a3a};
const _c=new THREE.Color();
function lin(hex,k){_c.setHex(hex).convertSRGBToLinear();if(k)_c.multiplyScalar(k);return[_c.r,_c.g,_c.b]}

/* ---------------------------------------------------------------- textures */
function texSets(){
  const n=256,S={};
  S.glove=T.pbr({key:'vm-glove',size:n,normal:1.8,
    height:(u,v)=>{const c=T.cell(u,v,40,3);return clamp(1-c*1.75,0,1)*.72+T.fbm(u,v,8,2,9)*.28},
    color:(u,v,h)=>{const k=.8+.22*T.fbm(u,v,4,2,21)+.12*h;return[60*k,53*k,66*k]},
    rough:(u,v,h)=>.6+.26*(1-h)});
  S.fabric=T.pbr({key:'vm-fabric',size:n,normal:1.2,
    height:(u,v,x,y)=>{const band=((x>>3)+(y>>3))&3,wa=Math.sin(PI*(x&7)/8),we=Math.sin(PI*(y&7)/8);return(band<2?wa:we)*.72+T.fbm(u,v,16,2,3)*.28},
    color:(u,v,h)=>{const k=.74+.34*T.fbm(u,v,4,3,17)+.14*h;return[64*k,55*k,74*k]},
    rough:(u,v,h)=>.84+.12*(1-h)});
  S.poly=T.pbr({key:'vm-poly',size:n,normal:1.3,
    height:(u,v)=>1-sst(.05,.5,T.cell(u,v,56,5)),
    color:(u,v,h)=>{const k=196+28*T.fbm(u,v,8,2,4)+22*h;return[k,k,k]},
    rough:(u,v,h)=>.46+.24*(1-h)});
  S.metal=T.once('vm-metal',()=>{
    const h=new Float32Array(n*n),sc=new Float32Array(n*n),ch=new Float32Array(n*n),r=T.rng(91);
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){const u=x/n,v=y/n;h[y*n+x]=T.fbm(u,v,6,3,41)*.1;ch[y*n+x]=sst(.72,.76,T.fbm(u,v,22,3,63))}
    for(let i=0;i<110;i++){const x=r()*n,y=r()*n,a=(r()<.6?r()*.5-.25:r()*TAU),len=4+r()*26*(r()<.15?2.2:1),w=r()<.2?.9:.45,ca=Math.cos(a),sa=Math.sin(a);
      for(let s=0;s<len;s+=.5){const k=(((y+sa*s)|0)&(n-1))*n+(((x+ca*s)|0)&(n-1));sc[k]=Math.max(sc[k],w*(1-s/len*.6))}}
    const map=T.tex(T.pixels(n,(u,v,x,y)=>{const k=y*n+x,m=Math.max(sc[k]*.85,ch[k]),g=206+26*T.fbm(u,v,24,2,5);const c=lerp(g,255,m);return[c,c,c]}),{srgb:true});
    for(let k=0;k<n*n;k++)h[k]-=sc[k]*.18+ch[k]*.2;
    const normalMap=T.tex(T.normalCanvas(h,n,1.1));
    const orm=T.tex(T.pixels(n,(u,v,x,y)=>{const k=y*n+x,m=Math.max(sc[k],ch[k]);return[255,(.44-.2*m+.1*T.fbm(u,v,16,2,8))*255,(.35+.45*m)*255]}));
    return{map,normalMap,roughnessMap:orm,metalnessMap:orm}});
  S.steel=T.once('vm-steel',()=>{const rows=new Float32Array(n),r=T.rng(5);for(let y=0;y<n;y++)rows[y]=r();
    const h=T.field(n,(u,v,x,y)=>{const a=rows[y]*.55+rows[(y+1)&(n-1)]*.25+rows[(y+n-1)&(n-1)]*.2;return a*.8+.2*Math.sin(TAU*(u*2+rows[y]))});
    const normalMap=T.tex(T.normalCanvas(h,n,.7));
    const orm=T.tex(T.pixels(n,(u,v,x,y)=>[255,(.17+.14*h[y*n+x])*255,255]));
    const map=T.tex(T.pixels(n,(u,v,x,y)=>{const c=212+36*h[y*n+x];return[c,c,c]}),{srgb:true});
    return{map,normalMap,roughnessMap:orm,metalnessMap:orm}});
  S.wrap=T.pbr({key:'vm-wrap',size:128,normal:3.2,
    height:(u,v)=>{const a=Math.abs(Math.sin(PI*(u*3+v*6))),b=Math.abs(Math.sin(PI*(u*3-v*6)));return Math.pow(Math.max(a,b),.7)*.85+.15*(.5+.5*Math.sin(TAU*u*40))},
    color:(u,v,h)=>{const k=.35+.65*h;return[46*k,38*k,50*k]},
    rough:(u,v,h)=>.62+.3*(1-h)});
  return S}

function canvasTex(w,h,draw,o){return T.tex(T.canvas(w,h,draw),Object.assign({wrap:false,srgb:true},o||{}))}
function flashTex(){const r=T.rng(7);return canvasTex(128,128,(x)=>{x.translate(64,64);
  const g=x.createRadialGradient(0,0,0,0,0,64);g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.12,'rgba(255,236,190,.95)');g.addColorStop(.32,'rgba(255,160,70,.42)');g.addColorStop(.7,'rgba(255,90,30,.08)');g.addColorStop(1,'rgba(255,60,20,0)');
  x.fillStyle=g;x.fillRect(-64,-64,128,128);x.globalCompositeOperation='lighter';
  for(let i=0;i<9;i++){x.save();x.rotate(i/9*TAU+r()*.4);const L=34+r()*28,W=3+r()*4;const gg=x.createLinearGradient(0,0,L,0);gg.addColorStop(0,'rgba(255,225,170,.95)');gg.addColorStop(1,'rgba(255,110,40,0)');x.fillStyle=gg;x.beginPath();x.moveTo(0,-W);x.lineTo(L,0);x.lineTo(0,W);x.fill();x.restore()}})}
function flameTex(){return canvasTex(64,128,(x)=>{const g=x.createLinearGradient(0,128,0,0);g.addColorStop(0,'rgba(255,250,230,1)');g.addColorStop(.25,'rgba(255,190,100,.9)');g.addColorStop(.7,'rgba(255,100,40,.3)');g.addColorStop(1,'rgba(255,60,20,0)');
  x.fillStyle=g;x.beginPath();x.moveTo(32,0);x.bezierCurveTo(52,40,60,100,40,128);x.lineTo(24,128);x.bezierCurveTo(4,100,12,40,32,0);x.fill()})}
function glintTex(){return canvasTex(128,128,(x)=>{x.translate(64,64);x.globalCompositeOperation='lighter';
  const g=x.createRadialGradient(0,0,0,0,0,30);g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.3,'rgba(255,240,220,.5)');g.addColorStop(1,'rgba(255,200,160,0)');x.fillStyle=g;x.fillRect(-64,-64,128,128);
  for(const[a,L,W]of[[0,64,3],[PI/2,64,3],[PI/4,30,1.6],[-PI/4,30,1.6]]){x.save();x.rotate(a);const gg=x.createLinearGradient(-L,0,L,0);gg.addColorStop(0,'rgba(255,240,220,0)');gg.addColorStop(.5,'rgba(255,255,255,1)');gg.addColorStop(1,'rgba(255,240,220,0)');x.fillStyle=gg;x.beginPath();x.moveTo(-L,0);x.lineTo(0,-W);x.lineTo(L,0);x.lineTo(0,W);x.fill();x.restore()}})}
// slash ribbon profile across the cut (additive, linear values): v=0 blade-root side .. v=1 tip side. The vertex colour adds an
// HDR gain of ~2.4-4, so: nothing on the inner half, a barely-there fill (<= .03 here, <= .12 after the gain) and a soft
// orange hot core (peak 1 -> 3-4x HDR, blooms) a little inside the tip line, falling off softly to the tip.
function ribbonTex(){return canvasTex(8,128,(x)=>{const g=x.createLinearGradient(0,128,0,0);
  g.addColorStop(0,'rgb(0,0,0)');g.addColorStop(.42,'rgb(0,0,0)');g.addColorStop(.62,'rgb(4,1,0)');g.addColorStop(.74,'rgb(9,3,1)');
  g.addColorStop(.81,'rgb(48,16,5)');g.addColorStop(.87,'rgb(160,62,20)');g.addColorStop(.93,'rgb(255,124,44)');g.addColorStop(.965,'rgb(200,80,26)');g.addColorStop(.99,'rgb(40,12,4)');g.addColorStop(1,'rgb(0,0,0)');
  x.fillStyle=g;x.fillRect(0,0,8,128)},{srgb:false})}

/* ---------------------------------------------------------------- geometry */
const Z3=[0,0,0],O3=[1,1,1],MIR=new M4().makeScale(-1,1,1);
const _m=new M4(),_q=new Q4(),_e=new EU(),_p=new V3(),_s=new V3();
const RB=(w,h,d,r,s)=>T.rbox(w,h,d,r,s||2);
const CY=(r0,r1,h,s,open,t0,tl)=>new THREE.CylinderGeometry(r0,r1,h,s||12,1,!!open,t0||0,tl||TAU);
function CAPS(len,r0,r1,seg){const p=[],n=4;for(let i=0;i<=n;i++){const a=-PI/2+i/n*PI/2;p.push(new V2(Math.max(1e-4,Math.cos(a)*r0),Math.sin(a)*r0))}
  for(let i=1;i<=n;i++){const a=i/n*PI/2;p.push(new V2(Math.max(1e-4,Math.cos(a)*r1),len+Math.sin(a)*r1))}return new THREE.LatheGeometry(p,seg||10)}
const LATHE=(pts,seg)=>new THREE.LatheGeometry(pts.map(a=>new V2(Math.max(1e-4,a[0]),a[1])),seg||14);
function SHAPE(pts,holes){const s=new THREE.Shape();s.moveTo(pts[0][0],pts[0][1]);for(let i=1;i<pts.length;i++)s.lineTo(pts[i][0],pts[i][1]);
  if(holes)for(const hp of holes){const h=new THREE.Path();h.moveTo(hp[0][0],hp[0][1]);for(let i=1;i<hp.length;i++)h.lineTo(hp[i][0],hp[i][1]);s.holes.push(h)}return s}
function EXT(shape,depth,bev,cs){const b=bev||0,d=Math.max(.0004,depth-2*b);const g=new THREE.ExtrudeGeometry(shape,{depth:d,bevelEnabled:b>0,bevelThickness:b,bevelSize:b,bevelOffset:-b,bevelSegments:2,curveSegments:cs||6});g.translate(0,0,-d/2);return g}
// side profile (x = distance forward, y = up) extruded across x; result points forward along -Z
function PROF(pts,width,bev,holes){const g=EXT(SHAPE(pts,holes),width,bev);g.rotateY(PI/2);return g}
function ARC(r0,r1,a0,a1){const s=new THREE.Shape();s.absarc(0,0,r1,a0,a1,false);s.lineTo(Math.cos(a1)*r0,Math.sin(a1)*r0);s.absarc(0,0,r0,a1,a0,true);s.closePath();return s}

function flipW(g){const a=g.attributes.position.array,n=g.attributes.normal.array;
  for(let i=0;i<a.length;i+=9)for(let j=0;j<3;j++){let t=a[i+3+j];a[i+3+j]=a[i+6+j];a[i+6+j]=t;t=n[i+3+j];n[i+3+j]=n[i+6+j];n[i+6+j]=t}
  if(g.attributes.uv){const u=g.attributes.uv.array;for(let i=0;i<u.length;i+=6){let t=u[i+2];u[i+2]=u[i+4];u[i+4]=t;t=u[i+3];u[i+3]=u[i+5];u[i+5]=t}}}
// per-triangle box projection in the final (bone) space: constant texel density on every part
function projUV(g,d){const p=g.attributes.position.array,n=g.attributes.normal.array,cnt=p.length/3,a=new Float32Array(cnt*2);
  for(let t=0;t<cnt;t+=3){let nx=0,ny=0,nz=0;for(let k=0;k<3;k++){nx+=n[(t+k)*3];ny+=n[(t+k)*3+1];nz+=n[(t+k)*3+2]}nx=Math.abs(nx);ny=Math.abs(ny);nz=Math.abs(nz);
    for(let k=0;k<3;k++){const i=t+k,x=p[i*3],y=p[i*3+1],z=p[i*3+2];if(nx>=ny&&nx>=nz){a[i*2]=z*d;a[i*2+1]=y*d}else if(ny>=nz){a[i*2]=x*d;a[i*2+1]=z*d}else{a[i*2]=x*d;a[i*2+1]=y*d}}}
  g.setAttribute('uv',new THREE.BufferAttribute(a,2))}
const DENS={glove:30,fabric:36,poly:44,metal:7,steel:10,wrap:1,led:1,heat:1,blade:5,edge:1,heatm:9,screen:1};

class Bin{
  constructor(mirror,skin){this.g={};this.mir=mirror;this.skin=skin;this.bone=0}
  add(mk,src,o){o=o||{};let g=src.index?src.toNonIndexed():src.clone();
    for(const k of Object.keys(g.attributes))if(k!=='position'&&k!=='normal'&&k!=='uv')g.deleteAttribute(k);
    g.clearGroups();g.morphAttributes={};
    const r=o.r||Z3;_e.set(r[0],r[1],r[2],o.ro||'XYZ');_m.compose(_p.fromArray(o.p||Z3),_q.setFromEuler(_e),_s.fromArray(o.s||O3));
    if(o.m)_m.premultiply(o.m);if(this.mir)_m.premultiply(MIR);
    g.applyMatrix4(_m);if(_m.determinant()<0)flipW(g);
    if(o.uv==='keep'){if(o.uvs){const u=g.attributes.uv.array;for(let i=0;i<u.length;i+=2){u[i]*=o.uvs[0];u[i+1]*=o.uvs[1]}}}else projUV(g,o.d||DENS[mk]||20);
    const n=g.attributes.position.count,col=new Float32Array(n*3),cc=Array.isArray(o.c)?o.c:lin(o.c===undefined?0xffffff:o.c,o.k||1);
    for(let i=0;i<n;i++){col[i*3]=cc[0];col[i*3+1]=cc[1];col[i*3+2]=cc[2]}
    if(o.grad){const pa=g.attributes.position.array;for(let i=0;i<n;i++){const f=o.grad(pa[i*3],pa[i*3+1],pa[i*3+2]);col[i*3]*=f;col[i*3+1]*=f;col[i*3+2]*=f}}
    g.setAttribute('color',new THREE.BufferAttribute(col,3));
    if(this.skin){const si=new Float32Array(n*4),sw=new Float32Array(n*4),b=o.b!==undefined?o.b:this.bone;for(let i=0;i<n;i++){si[i*4]=b;sw[i*4]=1}
      g.setAttribute('skinIndex',new THREE.BufferAttribute(si,4));g.setAttribute('skinWeight',new THREE.BufferAttribute(sw,4))}
    (this.g[mk]||(this.g[mk]=[])).push(g);return g}
  geo(){const ks=Object.keys(this.g),U=THREE.BufferGeometryUtils;const gs=ks.map(k=>U.mergeBufferGeometries(this.g[k],false));
    let g;if(gs.length>1){g=U.mergeBufferGeometries(gs,true);gs.forEach(x=>x.dispose())}else{g=gs[0];g.addGroup(0,g.attributes.position.count,0)}
    for(const k of ks)this.g[k].forEach(x=>x.dispose());this.g={};g.computeBoundingSphere();return{g,keys:ks}}
  mesh(mats){const{g,keys}=this.geo();const ms=keys.map(k=>mats[k]);const m=this.skin?new THREE.SkinnedMesh(g,ms):new THREE.Mesh(g,ms);return m}
}

/* ---------------------------------------------------------------- materials */
let MAT=null;
function makeMats(S){
  const def={
    glove:{map:S.glove.map,normalMap:S.glove.normalMap,roughnessMap:S.glove.roughnessMap,roughness:1,metalness:0},
    fabric:{map:S.fabric.map,normalMap:S.fabric.normalMap,roughnessMap:S.fabric.roughnessMap,roughness:1,metalness:0},
    poly:{map:S.poly.map,normalMap:S.poly.normalMap,roughnessMap:S.poly.roughnessMap,roughness:1,metalness:.08},
    metal:{map:S.metal.map,normalMap:S.metal.normalMap,roughnessMap:S.metal.roughnessMap,metalnessMap:S.metal.metalnessMap,roughness:1,metalness:1},
    steel:{map:S.steel.map,normalMap:S.steel.normalMap,roughnessMap:S.steel.roughnessMap,metalnessMap:S.steel.metalnessMap,roughness:1,metalness:1},
    wrap:{map:S.wrap.map,normalMap:S.wrap.normalMap,roughnessMap:S.wrap.roughnessMap,roughness:1,metalness:0},
    blade:{map:S.steel.map,normalMap:S.steel.normalMap,roughnessMap:S.steel.roughnessMap,metalnessMap:S.steel.metalnessMap,roughness:.62,metalness:1,envMapIntensity:1.25}};
  const M={st:{},sk:{}};
  const NS={glove:.85,fabric:.8,poly:.7,metal:.6,steel:.35,wrap:1,blade:.25};
  for(const k in def){for(const skin of[false,true]){const o=Object.assign({vertexColors:true,skinning:skin},def[k]);if(o.normalMap)o.normalScale=new V2(NS[k]||1,NS[k]||1);(skin?M.sk:M.st)[k]=new THREE.MeshStandardMaterial(o)}}
  M.st.led=new THREE.MeshBasicMaterial({vertexColors:true});M.sk.led=new THREE.MeshBasicMaterial({vertexColors:true,skinning:true});
  M.sk.heat=new THREE.MeshBasicMaterial({vertexColors:true,skinning:true});      // right bracer heat cell, follows the blade heat
  M.edge=new THREE.MeshBasicMaterial({vertexColors:true,color:0x5a2018});         // = bladeEdge (heated bevel)
  M.st.edge=M.edge;
  M.heatm=new THREE.MeshStandardMaterial({vertexColors:true,map:S.steel.map,normalMap:S.steel.normalMap,roughnessMap:S.steel.roughnessMap,metalnessMap:S.steel.metalnessMap,roughness:.8,metalness:1,emissive:0xff5a20,emissiveIntensity:0});
  M.st.heatm=M.heatm;   // = heatMat (cannon barrels)
  return M}

/* ---------------------------------------------------------------- arm (rigid skinned) */
// Bone frames: -Z runs along the limb toward its far end, +Y is the back of the hand. Geometry is authored for the
// right arm (thumb toward -X) and mirrored for the left. Bones: 0 root, 1 upper arm, 2 forearm, 3 hand,
// 4..15 fingers (index..pinky x prox/mid/dist), 16..18 thumb, 19 aux (launcher / heat cell, child of forearm).
const LU=.29,LF=.265;
const FX=[-.0285,-.0095,.0095,.028],FY=[.0005,.001,0,-.002],FZ=[-.087,-.091,-.089,-.081];
const FL=[[.042,.027,.022],[.046,.029,.023],[.043,.027,.022],[.034,.021,.019]],FR=[.0098,.0102,.0097,.0087];
const TP=[-.025,-.01,-.018],TL=[.036,.031,.026],TR=[.0122,.011,.0101];
const LROT=new M4().makeRotationZ(1.15);   // launcher sits on the thumb side of the left forearm
const CLAW_STOW=.045;
function buildArm(side,M){
  const b=new Bin(side<0,true),bones=[];const mk=p=>{const x=new THREE.Bone();bones.push(x);if(p)p.add(x);return x};
  const root=mk(),up=mk(root),fo=mk(root),ha=mk(root),f=[];for(let i=0;i<4;i++){const a=mk(ha),bb=mk(a),c=mk(bb);f.push([a,bb,c])}
  const th=[mk(ha)];th.push(mk(th[0]));th.push(mk(th[1]));const aux=mk(fo);const BI=x=>bones.indexOf(x);
  // upper arm: fabric sleeve + shoulder plate
  b.bone=BI(up);
  b.add('fabric',LATHE([[0,-.04],[.04,-.03],[.057,-.005],[.056,.08],[.052,.2],[.048,.27],[.046,.29],[.03,.305],[0,.31]],14),{r:[-PI/2,0,0],s:[1,1,.92]});
  b.add('poly',EXT(ARC(.058,.066,-.2,1.6),.12,.004,8),{p:[0,0,-.07],c:C.arm});
  b.add('metal',EXT(ARC(.0655,.0675,.5,.85),.1,.001,4),{p:[0,0,-.07],c:C.org,k:1.1});
  // forearm: sleeve with bunched cuff + segmented armoured bracer
  b.bone=BI(fo);
  b.add('fabric',LATHE([[0,-.05],[.03,-.044],[.046,-.022],[.049,0],[.048,.05],[.045,.12],[.041,.18],[.038,.215],[.04,.226],[.037,.236],[.039,.246],[.036,.256],[.034,.266],[.02,.274],[0,.276]],16),{r:[-PI/2,0,0],s:[1,1,.9]});
  for(const[z0,z1]of[[.07,.15],[.156,.236]]){const L=z1-z0,zc=-(z0+z1)/2;
    b.add('metal',EXT(ARC(.0435,.0505,-.38,PI+.38),L,.0028,12),{p:[0,0,zc],c:C.gun});
    b.add('metal',EXT(ARC(.0502,.0518,1.2,1.48),L-.014,.0007,4),{p:[0,0,zc],c:C.org,k:1.1});
    b.add('poly',EXT(ARC(.0435,.0475,-.75,-.38),L-.006,.0012,4),{p:[0,0,zc],c:C.dark});
    for(const a of[-.22,PI+.22])for(const z of[zc+L/2-.011,zc-L/2+.011])b.add('steel',CY(.0032,.0032,.004,8),{p:[Math.cos(a)*.0512,Math.sin(a)*.0512,z],r:[0,0,a-PI/2],c:C.steel});
    for(let i=0;i<3;i++)b.add('led',RB(.0028,.0055,.009,.0012),{p:[Math.cos(.12)*.0508,Math.sin(.12)*.0508,zc-.02+i*.02],r:[0,0,.12],c:C.cyan,k:3.2})}
  b.add('metal',CY(.0385,.0385,.011,16),{p:[0,0,-.247],r:[PI/2,0,0],s:[1,1,.86],c:C.dark});
  b.add('steel',RB(.014,.01,.016,.003),{p:[.03,.026,-.247],r:[0,0,-.8],c:C.steel});
  if(side<0){ // left: wrist-mounted grapple launcher on the aux bone (recoils on fire), on the thumb side so it reads in view
    b.bone=BI(aux);const m=LROT;
    b.add('metal',RB(.034,.03,.11,.009),{p:[0,.062,-.165],c:C.gun,m});
    b.add('metal',RB(.024,.013,.085,.004),{p:[0,.049,-.165],c:C.dark,m});
    b.add('metal',RB(.036,.008,.06,.003),{p:[0,.078,-.15],c:C.org,k:1.1,m});
    b.add('steel',CY(.0105,.0105,.05,14),{p:[0,.064,-.24],r:[PI/2,0,0],c:C.steel,m});
    b.add('metal',CY(.0135,.0135,.012,14),{p:[0,.064,-.222],r:[PI/2,0,0],c:C.dark,m});
    b.add('led',CY(.0122,.0122,.0035,14),{p:[0,.064,-.262],r:[PI/2,0,0],c:C.cyan,k:4,m});
    for(let i=0;i<3;i++){const a=i/3*TAU+.5;b.add('steel',CY(.0012,.0042,.02,6),{p:[Math.cos(a)*.008,.064+Math.sin(a)*.008,-.276],r:[-PI/2,0,0],c:C.steel,m})}
    b.add('metal',CY(.02,.02,.016,16),{p:[-.026,.056,-.14],r:[0,0,PI/2],c:C.org,k:1.1,m});
    b.add('steel',CY(.009,.009,.018,10),{p:[-.026,.056,-.14],r:[0,0,PI/2],c:C.steel,m});
    b.add('led',RB(.006,.003,.05,.0012),{p:[0,.0795,-.17],c:C.cyan,k:3.5,m});
    b.add('poly',CY(.004,.004,.06,6),{p:[.018,.05,-.12],r:[PI/2-.2,0,0],c:C.dark,m});
  }else{ // right: blade heat cell on the bracer
    b.bone=BI(aux);
    b.add('metal',RB(.032,.022,.074,.006),{p:[0,.058,-.155],c:C.dark});
    for(let i=0;i<4;i++)b.add('metal',RB(.036,.004,.006,.0015),{p:[0,.07,-.13-i*.013],c:C.gun});
    b.add('heat',RB(.007,.004,.058,.0015),{p:[.0125,.0695,-.155],c:[1,1,1]});
    b.add('led',RB(.004,.004,.004,.001),{p:[-.012,.0695,-.125],c:C.cyan,k:4});
  }
  // hand: palm, pads, armoured back plate, cuff
  b.bone=BI(ha);
  b.add('glove',RB(.08,.03,.092,.013,3),{p:[0,0,-.046]});
  b.add('glove',RB(.034,.03,.056,.013,3),{p:[-.025,-.008,-.034],r:[0,.35,.15]});
  b.add('glove',RB(.03,.025,.062,.011,3),{p:[.026,-.007,-.046]});
  b.add('poly',RB(.064,.011,.058,.004),{p:[0,.0175,-.05],r:[-.05,0,0],c:C.arm});
  b.add('metal',RB(.007,.004,.046,.0015),{p:[.017,.0235,-.05],r:[-.05,0,0],c:C.org,k:1.1});
  b.add('led',RB(.004,.003,.004,.001),{p:[-.017,.0235,-.03],c:C.cyan,k:4});
  b.add('glove',CY(.038,.037,.034,16),{p:[0,0,.004],r:[PI/2,0,0],s:[1,1,.8]});
  b.add('metal',CY(.0395,.0395,.01,16),{p:[0,0,-.006],r:[PI/2,0,0],s:[1,1,.82],c:C.dark});
  // fingers: tapered capsules, knuckle caps and segment plates
  for(let i=0;i<4;i++){const r=FR[i];for(let j=0;j<3;j++){b.bone=BI(f[i][j]);const L=FL[i][j],r0=r*(1-j*.07),r1=r*(1-(j+1)*.07);
      b.add('glove',CAPS(L,r0,r1,10),{r:[-PI/2,0,0],s:[1,1,.86]});
      if(j===0)b.add('poly',RB(.019,.008,.017,.0035),{p:[0,r*.92,-.004],c:C.arm});
      if(j===1)b.add('poly',RB(.013,.005,.015,.002),{p:[0,r*.86,-L*.5],c:C.arm})}}
  for(let j=0;j<3;j++){b.bone=BI(th[j]);b.add('glove',CAPS(TL[j],TR[j],TR[j]*.93,10),{r:[-PI/2,0,0],s:[1,1,.88]});
    if(j===1)b.add('poly',RB(.015,.006,.018,.0025),{p:[0,TR[j]*.9,-TL[j]*.5],c:C.arm})}
  const mesh=b.mesh(M.sk);mesh.add(root);mesh.updateMatrixWorld(true);mesh.bind(new THREE.Skeleton(bones));mesh.frustumCulled=false;
  // rest offsets
  for(let i=0;i<4;i++){f[i][0].position.set(FX[i]*side,FY[i],FZ[i]);f[i][1].position.set(0,0,-FL[i][0]);f[i][2].position.set(0,0,-FL[i][1])}
  th[0].position.set(TP[0]*side,TP[1],TP[2]);th[1].position.set(0,0,-TL[0]);th[2].position.set(0,0,-TL[1]);
  const tip=new THREE.Object3D();tip.position.set(0,.064,-.28).applyMatrix4(LROT);tip.position.x*=side;aux.add(tip);
  return{mesh,side,up,fo,ha,f,th,aux,tip,S:new V3(),E:new V3(),W:new V3(),hq:new Q4()}}

/* ---------------------------------------------------------------- pistol "Ember-12" */
// gun frame: origin at the top-back of the grip (web of the hand), bore axis at y=.033, muzzle toward -Z
const BORE=.033;
function buildGun(M,H){
  const gunPose=new THREE.Group(),spinG=new THREE.Group(),body=new THREE.Group();
  gunPose.add(spinG);spinG.position.set(0,-.006,-.038);spinG.add(body);body.position.set(0,.006,.038); // spin pivots on the trigger finger
  const fr=new Bin(false,false);
  // frame / dust cover with rail
  fr.add('poly',PROF([[-.02,-.004],[.2,-.004],[.205,.0],[.205,.016],[-.025,.016],[-.03,.008]],.03,.003),{c:C.arm});
  fr.add('poly',PROF([[.11,-.014],[.2,-.014],[.2,-.004],[.11,-.004]],.026,.002),{c:C.arm});
  for(let i=0;i<5;i++)fr.add('metal',RB(.027,.004,.008,.0012),{p:[0,-.0155,-.128-i*.016],c:C.dark});
  // trigger guard (loop) and trigger
  fr.add('poly',PROF([[.04,-.004],[.112,-.004],[.112,-.012],[.098,-.04],[.05,-.04],[.04,-.03]],.018,.002,[[[.052,-.009],[.1,-.009],[.09,-.033],[.056,-.033]]]),{c:C.arm});
  fr.add('metal',PROF([[.066,-.006],[.074,-.006],[.071,-.018],[.064,-.03],[.06,-.029],[.066,-.017]],.007,.0012),{c:C.dark});
  // grip: raked, stippled, orange backstrap insert, magwell flare
  const gp=[[.0,-.004],[.047,-.004],[.045,-.032],[.038,-.05],[.039,-.06],[.032,-.074],[.032,-.084],[.024,-.098],[.024,-.108],[.01,-.13],[-.044,-.13],[-.036,-.09],[-.026,-.046],[-.022,-.026],[-.026,-.014],[-.034,-.006],[-.022,-.002]];
  fr.add('poly',PROF(gp,.031,.0045),{c:C.arm,d:30});
  fr.add('metal',PROF([[-.0235,-.03],[-.0195,-.03],[-.039,-.122],[-.0445,-.122]],.022,.0015),{c:C.org,k:1.1});
  fr.add('steel',CY(.003,.003,.033,8),{p:[0,.004,-.012],r:[0,0,PI/2],c:C.steel});
  fr.add('steel',CY(.0025,.0025,.033,8),{p:[0,-.026,-.004],r:[0,0,PI/2],c:C.steel});
  // barrel, compensator with ports, muzzle
  fr.add('steel',CY(.0085,.0085,.06,14),{p:[0,BORE,-.205],r:[PI/2,0,0],c:C.steel});
  fr.add('metal',PROF([[.205,.014],[.255,.014],[.262,.022],[.262,.046],[.255,.052],[.205,.052]],.03,.003),{c:C.gun});
  for(let i=0;i<3;i++)fr.add('metal',RB(.02,.004,.006,.0015),{p:[0,.0525,-.218-i*.012],c:C.dark});
  for(const s of[-1,1])for(let i=0;i<2;i++)fr.add('metal',RB(.004,.01,.007,.0015),{p:[s*.0148,.04,-.222-i*.014],c:C.dark});
  fr.add('metal',RB(.031,.004,.04,.0015),{p:[0,.016,-.236],c:C.org,k:1.1});
  fr.add('metal',CY(.0062,.0062,.004,12),{p:[0,BORE,-.2635],r:[PI/2,0,0],c:0x050407});
  fr.add('led',RB(.0035,.0035,.02,.001),{p:[.0153,.022,-.16],c:C.cyan,k:3});
  H.frameMesh=fr.mesh(M.st);body.add(H.frameMesh);
  // slide (moves back on each shot)
  const slide=new THREE.Group();body.add(slide);
  const sl=new Bin(false,false);
  sl.add('metal',PROF([[-.032,.016],[.205,.016],[.205,.042],[.196,.052],[-.018,.052],[-.032,.045]],.033,.0035),{c:C.gun});
  for(const s of[-1,1]){for(let i=0;i<6;i++)sl.add('metal',RB(.003,.024,.0028,.001),{p:[s*.0166,.033,.012-i*.0062],r:[0,0,0],c:C.dark});
    for(let i=0;i<3;i++)sl.add('metal',RB(.003,.02,.0028,.001),{p:[s*.0166,.033,-.158-i*.0062],c:C.dark});
    sl.add('metal',RB(.0024,.0035,.15,.001),{p:[s*.0167,.046,-.07],c:C.org,k:1.15})}
  sl.add('metal',RB(.004,.014,.05,.0015),{p:[.0158,.039,-.085],c:0x0b0a0e});        // ejection port (right side)
  sl.add('steel',RB(.003,.011,.04,.001),{p:[.0145,.037,-.085],c:C.brass,k:.9});      // chamber glimpse
  for(let i=0;i<4;i++)sl.add('metal',RB(.012,.0025,.012,.001),{p:[0,.0525,-.04-i*.028],c:C.dark}); // top vents
  sl.add('metal',RB(.036,.024,.024,.005),{p:[0,.064,.022],c:C.dark});                // rear display housing
  for(const s of[-1,1])sl.add('metal',RB(.007,.009,.016,.002),{p:[s*.0125,.08,.022],c:C.dark});
  sl.add('led',RB(.004,.004,.002,.001),{p:[-.0125,.081,.0305],c:C.cyan,k:4});sl.add('led',RB(.004,.004,.002,.001),{p:[.0125,.081,.0305],c:C.cyan,k:4});
  sl.add('metal',RB(.006,.011,.012,.0015),{p:[0,.057,-.19],c:C.dark});sl.add('led',RB(.0035,.0035,.002,.001),{p:[0,.0605,-.183],c:C.orange,k:5});
  const sm=sl.mesh(M.st);slide.add(sm);
  // ammo screen on the back of the display housing (faces the player)
  const acv=document.createElement('canvas');acv.width=128;acv.height=80;const atx=new THREE.CanvasTexture(acv);atx.encoding=THREE.sRGBEncoding;
  const scr=new THREE.Mesh(new THREE.PlaneGeometry(.031,.0195),new THREE.MeshBasicMaterial({map:atx,color:new THREE.Color(1.5,1.5,1.5)}));scr.position.set(0,.064,.0345);slide.add(scr);
  H.drawAmmo=function(n,rl){const x=acv.getContext('2d');x.fillStyle='#05040a';x.fillRect(0,0,128,80);
    const col=rl?'#7fe6ff':n===0?'#ff3a2a':n<=3?'#ff8a3a':'#e6fbff';
    x.strokeStyle='rgba(127,230,255,.35)';x.lineWidth=2;x.strokeRect(3,3,122,74);x.fillStyle='rgba(127,230,255,.5)';x.fillRect(3,3,14,3);x.fillRect(111,71,14,3);
    x.font='bold 50px "Chakra Petch", monospace';x.textAlign='center';x.textBaseline='middle';x.fillStyle=col;x.shadowColor=col;x.shadowBlur=10;
    x.fillText(rl?'--':String(n).padStart(2,'0'),48,43);x.shadowBlur=0;
    const mx=Math.max(12,n);for(let i=0;i<16;i++){const on=!rl&&i<Math.min(16,n);x.fillStyle=on?col:'rgba(127,230,255,.13)';x.fillRect(94+(i&1)*14,8+(i>>1)*8.4,11,5)}
    x.font='bold 11px "Chakra Petch", monospace';x.fillStyle='rgba(127,230,255,.7)';x.textAlign='left';x.fillText(rl?'CYCLING':'EMBER-12',10,70);void mx;atx.needsUpdate=true};
  // magazine (moves in and out along the grip)
  const mag=new THREE.Group();body.add(mag);
  const mb=new Bin(false,false);
  const MGR=Math.atan2(.028,.126);  // grip rake (rad): the bottom of the grip sits further back
  mb.add('metal',RB(.022,.108,.036,.003),{p:[0,.002,0],c:C.dark});
  mb.add('metal',RB(.033,.012,.046,.003),{p:[0,-.058,.0],c:C.dark});
  mb.add('metal',RB(.0335,.004,.047,.0012),{p:[0,-.052,.0],c:C.org,k:1.1});
  mb.add('led',RB(.024,.0035,.004,.001),{p:[0,-.058,.0235],c:C.cyan,k:3.5});
  mb.add('steel',RB(.016,.006,.026,.002),{p:[0,.057,-.004],c:C.brass,k:.9});
  const magGeo=mb.geo();const magMesh=new THREE.Mesh(magGeo.g,magGeo.keys.map(k=>M.st[k]));mag.add(magMesh);
  const MAG0=new V3(0,-.079,.008);mag.position.copy(MAG0);mag.rotation.x=-MGR;
  // markers
  const gunMuz=new THREE.Object3D();gunMuz.position.set(0,BORE,-.268);body.add(gunMuz);
  const port=new THREE.Object3D();port.position.set(.02,.04,-.085);slide.add(port);
  Object.assign(H,{gunPose,spinG,gunBody:body,slide,mag,magMesh,magGeo,MAG0,MGR,gunMuz,port,ammoScr:scr})}

/* ---------------------------------------------------------------- heat blade */
// blade frame: origin at the middle of the handle, the blade runs toward -Z, +Y is the spine, the edge faces -Y
const BL0=.088,BLEN=.74;
function bladeGeo(){ // custom single-edged blade with a ground bevel, a tanto-style tip and a spine
  const N=26,flat=[],bev=[],spine=[];const st=[];
  for(let i=0;i<=N;i++){const t=i/N,l=t*BLEN;let ys=.0175-.003*t,ye=-.0185+.004*t,th=.0036*(1-.35*t);
    const tip=sst(.84,1,t);ys=lerp(ys,-.004,tip*tip*(1.2-.2*tip));ye=lerp(ye,-.004,Math.pow(tip,3));th*=1-.85*tip;
    const yb=lerp(ye+.012,ye+.002,tip);st.push({z:-(BL0+l),ys,ye,yb,th})}
  const P=[],Nn=[],Cc=[];const quad=(a,b,c,d,arr)=>{arr.push(a,b,c,a,c,d)};
  const flatP=[],bevP=[],spP=[];
  for(let i=0;i<N;i++){const A=st[i],B=st[i+1];
    for(const s of[-1,1]){ // flat faces (spine side .. bevel line), bevel faces (bevel line .. edge)
      quad([s*A.th,A.ys,A.z],[s*A.th,A.yb,A.z],[s*B.th,B.yb,B.z],[s*B.th,B.ys,B.z],flatP);
      quad([s*A.th,A.yb,A.z],[0,A.ye,A.z],[0,B.ye,B.z],[s*B.th,B.yb,B.z],bevP)}
    quad([-A.th,A.ys,A.z],[-B.th,B.ys,B.z],[B.th,B.ys,B.z],[A.th,A.ys,A.z],spP)}
  const mk=(pts,flipSide)=>{const g=new THREE.BufferGeometry(),a=new Float32Array(pts.length*3);pts.forEach((p,i)=>{a[i*3]=p[0];a[i*3+1]=p[1];a[i*3+2]=p[2]});g.setAttribute('position',new THREE.BufferAttribute(a,3));
    // fix winding per triangle so normals face outward (x sign for faces, +y for spine)
    for(let i=0;i<a.length;i+=9){const ax=a[i+3]-a[i],ay=a[i+4]-a[i+1],az=a[i+5]-a[i+2],bx=a[i+6]-a[i],by=a[i+7]-a[i+1],bz=a[i+8]-a[i+2];const nx=ay*bz-az*by,ny=az*bx-ax*bz;
      const cx=(a[i]+a[i+3]+a[i+6]),want=flipSide?ny:(Math.abs(cx)<1e-6?ny:nx*Math.sign(cx));if(want<0)for(let j=0;j<3;j++){const t=a[i+3+j];a[i+3+j]=a[i+6+j];a[i+6+j]=t}}
    g.computeVertexNormals();return g};
  return{flat:mk(flatP),bev:mk(bevP),spine:mk(spP,true),st}}
function buildBlade(M,H){
  const pose=new THREE.Group(),b=new Bin(false,false);
  const bg=bladeGeo();
  b.add('blade',bg.flat,{c:0xc4c1d0});b.add('blade',bg.spine,{c:0x6a6674});
  b.add('edge',bg.bev,{c:[1,1,1],grad:(x,y,z)=>{const f=Math.abs(x)<1e-5?1:.18;const along=clamp((-z-BL0)/BLEN,0,1);return f*(.75+.25*along)}});
  // fuller groove + etched glyph strip
  for(const s of[-1,1]){b.add('metal',RB(.0012,.0045,.36,.0006),{p:[s*.0034,.0075,-(BL0+.22)],c:C.dark});
    for(let i=0;i<6;i++)b.add('led',RB(.0008,.0022,.006+.004*(i%3),.0003),{p:[s*.0037,-.0005,-(BL0+.05+i*.016)],c:C.orange,k:2.2})}
  // guard: angular collar with heat-sink fins
  b.add('metal',EXT(SHAPE([[-.016,-.026],[-.01,-.035],[.01,-.035],[.016,-.026],[.016,.026],[.01,.035],[-.01,.035],[-.016,.026]]),.018,.0022),{p:[0,0,-.071],c:C.gun});
  b.add('metal',RB(.03,.072,.006,.002),{p:[0,0,-.066],c:C.dark});
  for(let i=0;i<3;i++)b.add('metal',RB(.034-i*.004,.05-i*.008,.003,.001),{p:[0,0,-.059+i*.006],c:C.dark});
  b.add('metal',RB(.031,.008,.02,.002),{p:[0,.03,-.077],c:C.org,k:1.1});
  b.add('metal',RB(.031,.008,.02,.002),{p:[0,-.03,-.077],c:C.org,k:1.1});
  b.add('led',RB(.004,.012,.004,.001),{p:[.0156,0,-.08],c:C.cyan,k:4});b.add('led',RB(.004,.012,.004,.001),{p:[-.0156,0,-.08],c:C.cyan,k:4});
  b.add('steel',RB(.01,.014,.02,.003),{p:[0,0,-.088],c:C.steel});
  // wrapped handle with ferrules, hex pommel with cyan ring
  b.add('wrap',CY(.0148,.0152,.118,18,true),{p:[0,0,-.0],r:[PI/2,0,0],s:[1,1,1.1],uv:'keep',uvs:[1,2.2]});
  b.add('metal',CY(.0165,.0165,.01,18),{p:[0,0,-.056],r:[PI/2,0,0],s:[1,1,1.1],c:C.dark});
  b.add('metal',CY(.0165,.0165,.008,18),{p:[0,0,.057],r:[PI/2,0,0],s:[1,1,1.1],c:C.dark});
  b.add('metal',CY(.018,.015,.022,6),{p:[0,0,.072],r:[PI/2,0,0],c:C.gun});
  b.add('led',CY(.0182,.0182,.003,6),{p:[0,0,.066],r:[PI/2,0,0],c:C.cyan,k:3.5});
  b.add('steel',CY(.009,.006,.006,6),{p:[0,0,.085],r:[PI/2,0,0],c:C.steel});
  const mesh=b.mesh(M.st);pose.add(mesh);
  H.bladePose=pose;H.bladeMesh=mesh;H.bladeSt=bg.st}

/* ---------------------------------------------------------------- frame cockpit */
// one cockpit cannon arm (side s) built under the group a: receiver, rotating barrel cluster (spin, rotated about z by the animation),
// rocket pod with hinged cover and LED caps. The muzzle marker (rockets/tracers spawn there) is added by buildCockpit at (0,-.02,-1.25).
function buildCannon(s,a,M){
    const hb=new Bin(false,false);
  // receiver: side profile extruded, dark gunmetal with an off-white armour cowl
  hb.add('metal',PROF([[-.2,-.12],[.3,-.12],[.36,-.06],[.36,.08],[.3,.12],[-.14,.12],[-.22,.06]],.24,.02),{p:[0,0,-.1],c:C.gun});
  hb.add('metal',PROF([[-.16,.1],[.26,.1],[.3,.135],[.24,.165],[-.1,.165],[-.18,.13]],.27,.012),{p:[0,0,-.1],c:C.off});
  hb.add('metal',RB(.045,.006,.36,.002),{p:[s*.06,.167,-.15],c:C.org,k:1.1});
  for(let i=0;i<3;i++)hb.add('metal',RB(.26,.004,.006,.001),{p:[0,.166,-.02-i*.1],c:0x15131a});
  for(let i=0;i<5;i++)hb.add('metal',RB(.006,.13,.03,.002),{p:[-s*.122,-.01,.0-i*.06],c:0x0c0b10});   // inner side cooling slots
  hb.add('led',RB(.006,.006,.16,.002),{p:[-s*.123,.08,-.1],c:C.cyan,k:3});
  hb.add('steel',CY(.022,.022,.36,12),{p:[s*.14,-.09,-.14],r:[PI/2,0,0],c:C.steel});                 // recoil piston
  hb.add('metal',CY(.034,.034,.16,12),{p:[s*.14,-.09,.02],r:[PI/2,0,0],c:C.dark});
  // barrel collar + drive ring at the front of the receiver
  hb.add('metal',CY(.135,.145,.08,24),{p:[0,-.02,-.44],r:[PI/2,0,0],c:C.dark});
  hb.add('metal',CY(.15,.15,.02,24),{p:[0,-.02,-.485],r:[PI/2,0,0],c:C.gun});
  for(let i=0;i<8;i++){const t=i/8*TAU;hb.add('steel',CY(.007,.007,.012,8),{p:[Math.cos(t)*.135,-.02+Math.sin(t)*.135,-.497],r:[PI/2,0,0],c:C.steel})}
  // ammo feed: belt chute curving from the receiver underside
  for(let i=0;i<9;i++){const u=i/8;hb.add('metal',RB(.07,.026,.03,.006),{p:[-s*(.06+u*.04),-.14-u*u*.12,.06-u*.12],r:[.6+u*.5,0,0],c:i%2?C.brass:C.dark,k:i%2?.85:1})}
  const housing=hb.mesh(M.st);a.add(housing);
  // rotating barrel cluster
  const spin=new THREE.Group();spin.position.set(0,-.02,-.55);a.add(spin);
  const sb=new Bin(false,false);
  for(let i=0;i<6;i++){const t=i/6*TAU;sb.add('heatm',CY(.021,.021,.84,12),{p:[Math.cos(t)*.066,Math.sin(t)*.066,-.41],r:[PI/2,0,0],c:C.gun});
    sb.add('metal',CY(.011,.011,.012,8),{p:[Math.cos(t)*.066,Math.sin(t)*.066,-.83],r:[PI/2,0,0],c:0x050407})}
  for(const z of[-.04,-.36,-.62])sb.add('metal',CY(.1,.1,.035,6),{p:[0,0,z],r:[PI/2,0,0],c:C.dark});          // barrel clamps
  sb.add('metal',CY(.106,.1,.08,18),{p:[0,0,-.79],r:[PI/2,0,0],c:C.gun});                                   // muzzle brake
  for(let i=0;i<6;i++){const t=(i+.5)/6*TAU;sb.add('metal',RB(.022,.02,.05,.005),{p:[Math.cos(t)*.1,Math.sin(t)*.1,-.79],c:i%3===0?C.org:C.dark,k:1.05})}
  sb.add('steel',CY(.028,.028,.84,10),{p:[0,0,-.41],r:[PI/2,0,0],c:C.steel});
  spin.add(sb.mesh(M.st));
  // rocket pod on the outboard shoulder, armoured cover slides up when the salvo is ready
  const pod=new THREE.Group();pod.position.set(s*.11,.25,-.22);pod.rotation.z=-s*.08;a.add(pod);
  const pb=new Bin(false,false);
  pb.add('metal',RB(.19,.13,.34,.03,3),{c:C.gun});pb.add('metal',RB(.195,.04,.26,.012),{p:[0,.055,.02],c:C.off});
  pb.add('metal',RB(.04,.006,.24,.002),{p:[-s*.04,.077,.02],c:C.org,k:1.1});
  pb.add('metal',RB(.17,.11,.02,.01),{p:[0,0,-.165],c:C.dark});
  for(let i=0;i<6;i++)pb.add('metal',CY(.023,.023,.03,14),{p:[((i%3)-1)*.054,(i<3?.027:-.027),-.168],r:[PI/2,0,0],c:0x0a090d});
  pb.add('metal',RB(.08,.05,.12,.01),{p:[0,-.08,.06],c:C.dark});
  pod.add(pb.mesh(M.st));
  const cb=new Bin(false,false);for(let i=0;i<6;i++)cb.add('led',CY(.015,.015,.006,12),{p:[((i%3)-1)*.054,(i<3?.027:-.027),-.183],r:[PI/2,0,0],c:[1,1,1]});
  const capGeo=cb.geo();const caps=new THREE.Mesh(capGeo.g,M.st.led);pod.add(caps);
  const cv=new Bin(false,false);cv.add('metal',RB(.2,.14,.018,.008),{c:C.off});cv.add('metal',RB(.15,.016,.02,.004),{p:[0,.04,0],c:C.org,k:1.05});
  for(let i=0;i<3;i++)cv.add('metal',RB(.13,.004,.02,.001),{p:[0,-.01-i*.02,.001],c:0x2a2630});
  const cover=new THREE.Group();cover.position.set(0,.068,-.19);pod.add(cover);const cvm=cv.mesh(M.st);cvm.position.y=-.068;cover.add(cvm);   // hinged at the top edge
  return{spin,pod,caps,cover}}
function buildCockpit(M,H){
  const arms=new THREE.Group();arms.visible=false;
  const shell=new THREE.Group();arms.add(shell);
  // canopy: A-pillars, header, corner gussets and a low dash lip; the shell is x-scaled per frame so it hugs the screen edges at any aspect
  const fb=new Bin(false,false),Z=-.52;
  for(const s of[-1,1]){
    const th=s*.13,pr=[0,0,th],cs=Math.cos(th),sn=Math.sin(th),PP=(lx,ly,z)=>[s*.53+lx*cs-ly*sn,-.03+lx*sn+ly*cs,z];  // pillar-local placement
    fb.add('metal',RB(.1,1.02,.12,.02,3),{p:PP(0,0,Z),r:pr,c:C.dark});                                   // pillar core
    fb.add('metal',RB(.06,.86,.02,.008),{p:PP(-s*.012,-.03,Z+.062),r:pr,c:C.off});                       // off-white armour insert facing the pilot
    fb.add('metal',RB(.008,.7,.004,.002),{p:PP(-s*.034,-.05,Z+.074),r:pr,c:C.org,k:1.1});                // orange pinstripe
    fb.add('led',RB(.005,.36,.004,.002),{p:PP(-s*.046,-.1,Z+.064),r:pr,c:C.cyan,k:2.4});                 // cyan edge light
    for(let i=0;i<4;i++)fb.add('steel',CY(.0055,.0055,.006,8),{p:PP(s*.012,-.36+i*.2,Z+.073),r:[PI/2,0,0],c:C.steel});
    // grab handle on the pillar
    fb.add('steel',CY(.009,.009,.2,10),{p:PP(-s*.04,.15,Z+.12),r:pr,c:C.steel});
    for(const ly of[.06,.24])fb.add('poly',RB(.03,.018,.06,.006),{p:PP(-s*.04,ly,Z+.09),r:pr,c:C.dark});
    // corner gusset + header end
    fb.add('metal',RB(.3,.08,.11,.02,3),{p:[s*.39,.33,Z],r:[0,0,-s*.62],c:C.dark});
    fb.add('metal',RB(.24,.035,.02,.008),{p:[s*.39,.32,Z+.058],r:[0,0,-s*.62],c:C.off});
    fb.add('led',RB(.12,.004,.004,.002),{p:[s*.37,.295,Z+.06],r:[0,0,-s*.62],c:C.cyan,k:2.2});
    // display arm: bracket from the pillar holding a side screen (screen mesh is separate)
    fb.add('metal',RB(.15,.093,.03,.012),{p:[s*.305,-.02,Z+.08],r:[0,-s*.62,0],c:C.dark});
    fb.add('metal',RB(.155,.012,.034,.004),{p:[s*.305,.03,Z+.08],r:[0,-s*.62,0],c:C.off});
    fb.add('steel',CY(.012,.012,.2,10),{p:[s*.42,-.02,Z+.03],r:[0,-s*.62,PI/2],c:C.steel});
    // status LEDs on the bracket's front face, in the strip below the screen (bracket-local x/y/z -> placed with the bracket's yaw)
    {const ca=Math.cos(.62),sa=Math.sin(-s*.62),BR=(lx,ly,lz)=>[s*.305+lx*ca+lz*sa,-.02+ly,Z+.08-lx*sa+lz*ca];
      for(let i=0;i<3;i++)fb.add('led',RB(.008,.004,.003,.0012),{p:BR(s*(-.05+i*.014),-.04,.0158),r:[0,-s*.62,0],c:i===0?C.orange:C.cyan,k:3})}
    // dash lip in the lower corners
    fb.add('poly',RB(.34,.07,.2,.02,3),{p:[s*.36,-.42,Z+.02],r:[-.45,0,0],c:C.dark});
    fb.add('metal',RB(.34,.01,.03,.004),{p:[s*.36,-.383,Z+.1],r:[-.45,0,0],c:C.org,k:1.05});
  }
  fb.add('metal',RB(.66,.09,.12,.02,3),{p:[0,.385,Z],c:C.dark});
  fb.add('metal',RB(.5,.04,.02,.008),{p:[0,.37,Z+.062],c:C.off});
  fb.add('metal',RB(.44,.006,.004,.002),{p:[0,.348,Z+.074],c:C.org,k:1.1});
  // heading-tape housing under the header
  fb.add('metal',RB(.4,.06,.05,.012),{p:[0,.335,Z+.03],c:C.dark});
  for(let i=0;i<5;i++)fb.add('led',RB(.01,.005,.004,.0015),{p:[-.16+i*.08,.363,Z+.058],c:i===2?C.orange:C.cyan,k:3});
  const frameMesh=fb.mesh(M.st);shell.add(frameMesh);
  // canopy glass: barely-there smudges and a top-edge sheen (additive)
  const gcv=canvasTex(256,128,(x)=>{const r=T.rng(17);x.fillStyle='#000';x.fillRect(0,0,256,128);x.globalCompositeOperation='lighter';
    const g=x.createLinearGradient(0,0,0,128);g.addColorStop(0,'rgba(120,150,190,.22)');g.addColorStop(.18,'rgba(60,70,90,.05)');g.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=g;x.fillRect(0,0,256,128);
    for(let i=0;i<26;i++){const px=r()*256,py=r()*128,rad=6+r()*22,gg=x.createRadialGradient(px,py,0,px,py,rad);gg.addColorStop(0,'rgba(150,140,130,'+(.04+r()*.05)+')');gg.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=gg;x.fillRect(px-rad,py-rad,rad*2,rad*2)}
    x.strokeStyle='rgba(170,170,180,.07)';x.lineWidth=1;for(let i=0;i<40;i++){const px=r()*256,py=r()*128,a=r()*PI,l=4+r()*30;x.beginPath();x.moveTo(px,py);x.lineTo(px+Math.cos(a)*l,py+Math.sin(a)*l);x.stroke()}},{srgb:true});
  const glass=new THREE.Mesh(new THREE.PlaneGeometry(1.04,.8),new THREE.MeshBasicMaterial({map:gcv,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,color:0xffffff}));
  glass.position.set(0,0,-.56);glass.renderOrder=1;shell.add(glass);
  // displays: one canvas atlas, three screens (left: weapons, right: mobility, top: heading)
  const dcv=document.createElement('canvas');dcv.width=512;dcv.height=256;const dtx=new THREE.CanvasTexture(dcv);dtx.encoding=THREE.sRGBEncoding;
  const dmat=new THREE.MeshBasicMaterial({map:dtx,color:new THREE.Color(1.4,1.4,1.4),transparent:true,depthWrite:false});
  const scr=(u0,v0,u1,v1,w,h)=>{const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,lerp(u0,u1,uv.getX(i)),lerp(v0,v1,uv.getY(i)));return g};
  const disp=[];
  for(const[u0,v0,u1,v1,w,h,x,y,z,ry]of[[0,.5,.5,1,.13,.065,-.295,-.02,Z+.112,.62],[.5,.5,1,1,.13,.065,.295,-.02,Z+.112,-.62],[0,0,1,.25,.36,.045,0,.335,Z+.0555,0]]){
    const d=new THREE.Mesh(scr(u0,v0,u1,v1,w,h),dmat);d.position.set(x,y,z);d.rotation.set(0,ry,0);d.userData.bx=x;d.renderOrder=2;arms.add(d);disp.push(d)}
  // twin rotary cannons with rocket pods. Two anchor sets:
  //  - muz (what the game reads: rocket spawn points) = invisible gameplay anchors under fireRoot, driven by the hooks with the
  //    original game's exact transforms (vroot look-sway + vel.y offset on fireRoot, arm y=-.6+bob*.15 and the firing z jitter on fireArm),
  //    so rocket origins and salvo damage match the original game bit for bit;
  //  - vmuz = the visual muzzles on the animated cannons (kick, footfall jolts, aspect fit): flash, muzzle light and the cannon tracer only.
  const muz=[],vmuz=[],rig=[],fireRoot=new THREE.Group(),fireArm=[];fireRoot.name='vm-fire-anchors';
  for(const s of[-1,1]){const a=new THREE.Group();a.position.set(s*.6,-.6,-.95);arms.add(a);
    const P=(vm.cannonBuilder||buildCannon)(s,a,M,vm.kit);   // swappable: returns {spin,pod,caps,cover} built under a
    const vp=new THREE.Object3D();vp.position.set(0,-.02,-1.25);a.add(vp);vmuz.push(vp);
    const fa=new THREE.Object3D();fa.position.set(s*.6,-.6,-.95);fa.userData.s=s;fireRoot.add(fa);fireArm.push(fa);
    const mp=new THREE.Object3D();mp.position.set(0,-.02,-1.25);mp.userData.vis=vp;fa.add(mp);muz.push(mp);
    rig.push({a,spin:P.spin,pod:P.pod,caps:P.caps,cover:P.cover,s,kick:0,capState:-1,podFl:0,X:P,podKick:0,podZ:P.pod.position.z})}
  Object.assign(H,{arms,cockShell:shell,frameMesh2:frameMesh,glass,dispCv:dcv,dispTx:dtx,disp,muz,vmuz,fireRoot,fireArm,armRig:rig})}

/* ---------------------------------------------------------------- trail ribbon + flash */
function buildFx(H,vscene){
  const N=40,pos=new Float32Array(N*6),col=new Float32Array(N*6),uv=new Float32Array(N*4),idx=[];
  for(let i=0;i<N-1;i++){const a=i*2;idx.push(a,a+1,a+3,a,a+3,a+2)}
  for(let i=0;i<N;i++){uv[i*4]=i/(N-1);uv[i*4+1]=0;uv[i*4+2]=i/(N-1);uv[i*4+3]=1}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color',new THREE.BufferAttribute(col,3).setUsage(THREE.DynamicDrawUsage));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));g.setIndex(idx);
  const trail=new THREE.Mesh(g,new THREE.MeshBasicMaterial({map:ribbonTex(),vertexColors:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
  trail.frustumCulled=false;trail.renderOrder=6;trail.visible=false;
  H.trail=trail;H.tr={N,b:new Float32Array(N*3),t:new Float32Array(N*3),age:new Float32Array(N).fill(9),len:new Float32Array(N),head:0,count:0};
  // muzzle flash: front star + two crossed flame cards along the bore, additive and HDR so it blooms
  const flash=new THREE.Group();flash.visible=false;
  const fm=new THREE.MeshBasicMaterial({map:flashTex(),color:new THREE.Color(5,3.4,1.8),transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide});
  const lm=new THREE.MeshBasicMaterial({map:flameTex(),color:new THREE.Color(4,2.6,1.3),transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide});
  const star=new THREE.Mesh(new THREE.PlaneGeometry(.11,.11),fm);flash.add(star);
  const fg=new THREE.PlaneGeometry(.05,.16);fg.translate(0,.08,0);fg.rotateX(-PI/2);
  for(const r of[0,PI/2]){const p=new THREE.Mesh(fg,lm);p.rotation.z=r;flash.add(p)}
  flash.traverse(m=>{m.renderOrder=7});H.flash=flash;H.flashStar=star;H.flashMats=[fm,lm];
  // parry glint
  const gl=new THREE.Mesh(new THREE.PlaneGeometry(.16,.16),new THREE.MeshBasicMaterial({map:glintTex(),color:new THREE.Color(4,3.6,3.2),transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending}));
  gl.visible=false;gl.renderOrder=8;H.glint=gl;
  // grapple launcher spark
  const gs=new THREE.Mesh(new THREE.PlaneGeometry(.07,.07),new THREE.MeshBasicMaterial({map:glintTex(),color:new THREE.Color(1.5,4,5),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
  gs.visible=false;gs.renderOrder=8;H.gspark=gs}


/* ---------------------------------------------------------------- cockpit weapon fx: 3-petal cannon flash, rocket launch flashes (tube mouth +
   back-blast), back-blast smoke, spent cases + links. All built at load (hidden) so the first shot compiles nothing. */
function smokeTex(){return T.once('vm-smoke',()=>{const n=64,d=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){const u=(x+.5)/n,v=(y+.5)/n,dx=u*2-1,dy=v*2-1,r=Math.sqrt(dx*dx+dy*dy),i=(y*n+x)*4,f=T.fbm(u,v,3,4,71),g=T.fbm(u,v,6,3,13);
    const a=clamp((1-r)*1.8,0,1)*clamp(.2+1.5*f,0,1),sh=clamp(.62+.3*dy+.3*(g-.5),0,1);d[i]=d[i+1]=d[i+2]=sh*255;d[i+3]=a*a*255}
  const t=new THREE.DataTexture(d,n,n,THREE.RGBAFormat);t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t})}
const SMOKE_VS=`attribute vec3 iP;attribute vec4 iA;varying vec2 vUv;varying float vA;varying float vH;
void main(){vUv=uv;vA=iA.y;vH=iA.w;float c=cos(iA.z),s=sin(iA.z);vec4 mv=viewMatrix*vec4(iP,1.);mv.xy+=mat2(c,s,-s,c)*position.xy*iA.x;gl_Position=projectionMatrix*mv;}`;
const SMOKE_FS=`uniform sampler2D map;uniform vec3 uCol;uniform vec3 uHot;varying vec2 vUv;varying float vA;varying float vH;
void main(){vec4 t=texture2D(map,vUv);gl_FragColor=vec4(mix(uCol*(.55+.8*t.r),uHot,vH),t.a*vA);}`;
function buildCockFx(H,VS){
  const ft=H.flashMats[0].map,lt=H.flashMats[1].map;
  // cannon: three flame petals around a hot core plus a forward tongue, at the visible muzzle (additive, HDR)
  const cf=new THREE.Group();cf.visible=false;
  {const U=THREE.BufferGeometryUtils,pts=[],fwd=[];
    for(let k=0;k<3;k++){const g=new THREE.PlaneGeometry(.07,.2);g.translate(0,.1,0);g.rotateX(-.5);g.rotateZ(k*TAU/3);pts.push(g)}
    for(const r of[0,PI/2]){const g=new THREE.PlaneGeometry(.075,.3);g.translate(0,.15,0);g.rotateX(-PI/2);g.rotateZ(r);fwd.push(g)}
    const star=new THREE.Mesh(new THREE.PlaneGeometry(.24,.24),H.flashMats[0]);cf.add(star);
    cf.add(new THREE.Mesh(U.mergeBufferGeometries(pts),H.flashMats[1]));cf.add(new THREE.Mesh(U.mergeBufferGeometries(fwd),H.flashMats[1]))}
  cf.traverse(m=>{m.renderOrder=7});H.cflash=cf;
  // rockets: per pod a mouth flash (flame forward) and a back-blast flash (toward the pilot), depth-tested against the pod
  const rf=[],rb=[];
  for(let i=0;i<2;i++){const mk=(map,c)=>new THREE.MeshBasicMaterial({map,color:c,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide});
    const sm=mk(ft,new THREE.Color(6,3.6,1.6)),lm=mk(lt,new THREE.Color(5,2.6,1.1));
    const f=new THREE.Group(),b=new THREE.Group();f.visible=b.visible=false;
    f.add(new THREE.Mesh(new THREE.PlaneGeometry(.16,.16),sm));
    for(const r of[0,PI/2]){const g=new THREE.PlaneGeometry(.11,.5);g.translate(0,.25,0);g.rotateX(-PI/2);g.rotateZ(r);f.add(new THREE.Mesh(g,lm))}
    b.add(new THREE.Mesh(new THREE.PlaneGeometry(.13,.13),sm));
    for(const r of[0,PI/2]){const g=new THREE.PlaneGeometry(.07,.13);g.translate(0,.065,0);g.rotateX(PI/2);g.rotateZ(r);b.add(new THREE.Mesh(g,lm))}
    f.userData.m=[sm,lm];b.userData.m=[sm,lm];f.traverse(m=>{m.renderOrder=7});b.traverse(m=>{m.renderOrder=7});
    const pod=H.armRig[i].pod;pod.add(f);pod.add(b);rf.push(f);rb.push(b)}
  H.rkF=rf;H.rkB=rb;
  // back-blast smoke: camera-facing puffs, simulated around the eye in world orientation (vscene root), left behind as the frame moves
  {const N=36,ig=new THREE.InstancedBufferGeometry(),pg=new THREE.PlaneGeometry(1,1);ig.setIndex(pg.index);ig.setAttribute('position',pg.attributes.position);ig.setAttribute('uv',pg.attributes.uv);
    const iP=new THREE.InstancedBufferAttribute(new Float32Array(N*3),3).setUsage(THREE.DynamicDrawUsage),iA=new THREE.InstancedBufferAttribute(new Float32Array(N*4),4).setUsage(THREE.DynamicDrawUsage);
    ig.setAttribute('iP',iP);ig.setAttribute('iA',iA);ig.instanceCount=0;
    const mat=new THREE.ShaderMaterial({uniforms:{map:{value:smokeTex()},uCol:{value:new THREE.Vector3(.2,.19,.19)},uHot:{value:new THREE.Vector3(5,2.1,.55)}},
      vertexShader:SMOKE_VS,fragmentShader:SMOKE_FS,transparent:true,depthWrite:false});
    const m=new THREE.Mesh(ig,mat);m.frustumCulled=false;m.renderOrder=5;m.visible=false;m.name='vm-smoke';VS.add(m);
    const ps=[];for(let i=0;i<N;i++)ps.push({p:new V3(),v:new V3(),t:9,life:0,s0:0,s1:0,a:0,r:0,vr:0});
    H.smoke={m,ig,iP,iA,ps,N,next:0,live:0}}
  // spent cases (even slots, brass) and links (odd slots, dark steel) out of the outboard chute
  {const g=new THREE.CylinderGeometry(.0105,.0105,.05,8);g.rotateX(PI/2);
    const N=40,im=new THREE.InstancedMesh(g,new THREE.MeshStandardMaterial({color:0xffffff,metalness:.9,roughness:.32}),N);im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled=false;im.visible=false;im.name='vm-ejecta';_cm.makeScale(0,0,0);
    for(let i=0;i<N;i++){im.setColorAt(i,_c.setHex(i%2?0x3c3a42:0xc8963e).convertSRGBToLinear());im.setMatrixAt(i,_cm)}
    const ps=[];for(let i=0;i<N;i++)ps.push({p:new V3(),v:new V3(),q:new Q4(),w:new V3(),t:9,life:0});
    VS.add(im);H.ejecta={im,ps,N,nc:0,nl:1,live:0}}}

/* ---------------------------------------------------------------- world casings (instanced) */
function buildCases(H){
  const g=new THREE.CylinderGeometry(.0058,.0058,.026,8);g.rotateX(PI/2);
  const m=new THREE.MeshStandardMaterial({color:0xc8963e,metalness:1,roughness:.3});
  const N=64,im=new THREE.InstancedMesh(g,m,N);im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);im.frustumCulled=false;im.count=0;im.castShadow=false;
  const cs=[];for(let i=0;i<N;i++)cs.push({p:new V3(),v:new V3(),q:new Q4(),w:new V3(),t:9,life:0});
  H.cases={im,cs,N,next:0}}

/* ---------------------------------------------------------------- build */
let H=null,VS=null,VC=null;
vm.build=function(o){
  const t0=performance.now();
  VS=o.vscene;VC=o.vcam;
  const S=texSets();MAT=makeMats(S);
  H={};H.texMs=0;
  // viewmodel lights: sun key follows the real sun (vcam carries the world camera rotation), violet sky fill,
  // cool city bounce opposite the sun, and a muzzle light that only wakes up on shots (count never changes)
  const hemi=new THREE.HemisphereLight(0xb090c8,0x2a1e2a,.75);VS.add(hemi);
  const key=new THREE.DirectionalLight(PAL.sun,2.3);key.position.copy(PAL.sunDir);VS.add(key);
  const fill=new THREE.DirectionalLight(0x7fb6ff,.5);fill.position.set(-PAL.sunDir.x,.35,-PAL.sunDir.z);VS.add(fill);
  const cam=new THREE.DirectionalLight(0xffe2cc,.55);VS.add(cam);   // soft view-relative fill so the weapons read when backlit
  const ml=new THREE.PointLight(0xffa050,0,1.6,2);VS.add(ml);
  H.lights={hemi,key,fill,cam,ml};
  const rig=new THREE.Group();o.vroot.add(rig);
  const gun=new THREE.Group(),blade=new THREE.Group();rig.add(gun);rig.add(blade);
  const armL=new THREE.Group(),armR=new THREE.Group();gun.add(armL);blade.add(armR);
  // arm builder is swappable: a later script may set WB.vm.armBuilder(side,MAT,kit) returning the same rig object as buildArm
  vm.kit={Bin,RB,CY,CAPS,LATHE,EXT,ARC,C,lin,DENS,LU,LF,FX,FY,FZ,FL,FR,TP,TL,TR,LROT,S,MAT,buildArm,buildGun,buildCannon,PROF,SHAPE,BORE,canvasTex,VS,PAL,T};
  const BA=vm.armBuilder||buildArm;const L=BA(-1,MAT,vm.kit),R=BA(1,MAT,vm.kit);armL.add(L.mesh);armR.add(R.mesh);
  (vm.gunBuilder||buildGun)(MAT,H,vm.kit);armL.add(H.gunPose);   // swappable pistol builder (same H fields and anchors as buildGun)
  buildBlade(MAT,H);armR.add(H.bladePose);
  buildFx(H,VS);armR.add(H.trail);armR.add(H.glint);rig.add(H.gspark);
  buildCockpit(MAT,H);o.vroot.add(H.arms);o.vroot.add(H.fireRoot);
  o.vroot.add(H.flash);
  buildCockFx(H,VS);o.vroot.add(H.cflash);
  buildCases(H);
  Object.assign(H,{rig,gun,blade,armL,armR,L,R,vroot:o.vroot,bladeEdge:MAT.edge,heatMat:MAT.heatm,grapTip:L.tip});
  // grapple launcher stow distance along the forearm (m, aux bone +z = toward the elbow). Built-in arm only: an armBuilder variant
  // keeps its launcher where it put it unless it sets H.clawStow itself (e.g. in onBuild)
  H.clawStow=BA===buildArm?CLAW_STOW:0;
  // magParts kept for compatibility: [geometry, material] pairs of the magazine
  H.magParts=H.magGeo.keys.map((k,i)=>[H.magGeo.g,MAT.st[k],0,0,0]);
  H.magWorld=function(){const m=new THREE.Mesh(H.magGeo.g,H.magGeo.keys.map(k=>MAT.st[k]));m.scale.setScalar(1.25);m.castShadow=false;return m};
  H.drawAmmo(12,false);
  H.buildMs=+(performance.now()-t0).toFixed(1);
  initAnim();
  if(vm.onBuild)vm.onBuild(H,vm.kit);  // optional late hook (e.g. an arm variant retuning the viewmodel lights)
  return H};
vm.cfg={};
vm.handles=()=>H;

/* ---------------------------------------------------------------- animation core */
class Spr{constructor(n,k,z){this.n=n;this.x=new Float32Array(n);this.v=new Float32Array(n);this.t=new Float32Array(n);this.set(k,z)}
  set(k,z){this.k=k;this.c=2*z*Math.sqrt(k)}
  step(dt){if(dt<=0)return;const st=Math.ceil(dt/.004),h=dt/st,x=this.x,v=this.v,t=this.t,k=this.k,c=this.c;
    for(let s=0;s<st;s++)for(let i=0;i<this.n;i++){v[i]+=(k*(t[i]-x[i])-c*v[i])*h;x[i]+=v[i]*h}}
  zero(){this.x.fill(0);this.v.fill(0);this.t.fill(0)}}
const _x=new V3(),_y=new V3(),_z=new V3(),_mb=new M4();
function lookQ(q,fwd,up){_z.copy(fwd).normalize().negate();_x.crossVectors(up,_z);if(_x.lengthSq()<1e-9)_x.set(1,0,0);_x.normalize();_y.crossVectors(_z,_x);_mb.makeBasis(_x,_y,_z);return q.setFromRotationMatrix(_mb)}
const eu=new EU();
function qE(q,x,y,z,o){return q.setFromEuler(eu.set(x,y,z,o||'YXZ'))}
class Pose{constructor(){this.p=new V3();this.q=new Q4()}copy(o){this.p.copy(o.p);this.q.copy(o.q);return this}
  blend(o,w){if(w<=0)return this;if(w>=1)return this.copy(o);this.p.lerp(o.p,w);this.q.slerp(o.q,w);return this}}
const mkPose=(p,e)=>{const o=new Pose();o.p.set(p[0],p[1],p[2]);qE(o.q,e[0],e[1],e[2]);return o};
const dirPose=(p,d,up)=>{const o=new Pose();o.p.set(p[0],p[1],p[2]);lookQ(o.q,_p.set(d[0],d[1],d[2]),_s.set(up[0],up[1],up[2]));return o};

// hand placement on the weapons (hand bone in weapon space)
const HG=new Pose(),HB=new Pose();
// finger poses: curls [finger][joint] (rad, + = flex), splay per finger, thumb euler + curls
const FP={
  gun:{c:[[.22,1.05,.62],[1.3,1.5,.85],[1.35,1.5,.85],[1.35,1.45,.8]],sp:[.07,0,-.04,-.1],th:[.5,1.0,.15],tc:[.18,.2]},
  blade:{c:[[1.25,1.45,.9],[1.35,1.55,.95],[1.4,1.55,.95],[1.4,1.5,.9]],sp:[-.05,0,.04,.1],th:[.5,1.05,.85],tc:[.55,.5]},
  open:{c:[[.25,.3,.2],[.3,.35,.2],[.35,.4,.25],[.4,.45,.3]],sp:[-.12,0,.08,.18],th:[.6,.5,0],tc:[.1,.1]}};
const SHOULDER={L:new V3(-.2,-.37,.1),R:new V3(.21,-.37,.1)},POLE={L:new V3(-.75,-1,.1),R:new V3(.75,-1,.1)};

let A=null;
const PS={}; // pose library
function initAnim(){
  // hand in gun space: knuckle line up the grip, back of the hand to the left, fingers wrap the front strap
  HG.p.set(-.031,-.022,.05);{const m=_mb.makeBasis(_x.set(0,1,0),_y.set(-1,0,0),_z.set(0,0,1));HG.q.setFromRotationMatrix(m);HG.q.premultiply(_q.setFromAxisAngle(_p.set(1,0,0),-.22))}
  // hand in blade space: fist round the handle, thumb toward the guard, back of the hand on +X
  {const m=_mb.makeBasis(_x.set(0,0,1),_y.set(1,0,0),_z.set(0,1,0));HB.q.setFromRotationMatrix(m);HB.p.set(0,0,0).sub(_p.set(0,-.026,-.072).applyQuaternion(HB.q))}
  Object.assign(vm.cfg,{HG,HB,FP,PS,SH:SHOULDER,POLE,ARCS,qE,lookQ,dirPose,mkPose});
  PS.gunRest=mkPose([-.14,-.198,-.35],[.0,.04,-.04]);
  PS.gunSprint=mkPose([-.13,-.225,-.32],[-.18,-.16,.32]);
  PS.gunSlide=mkPose([-.095,-.19,-.33],[-.08,.06,.4]);
  PS.gunWall=mkPose([-.31,-.14,-.34],[.45,.3,-.8]);
  PS.gunVault=mkPose([-.05,-.33,-.37],[.1,-.55,-1.35]);
  PS.gunPlant=mkPose([-.1,-.2,-.47],[0,-1.1,-1.5]);   // vault plant: gun on its side, palm down on the ledge (position set per frame)
  PS.gunSlam=mkPose([-.14,-.06,-.36],[.1,.55,-.35]);
  PS.gunSlamHit=mkPose([-.12,-.25,-.4],[0,-.4,-.2]);
  PS.gunGrap=new Pose();
  // ready stance: blade up and forward on the right, tip ~90 px right of and above the crosshair (1024x768), never across it
  PS.bladeRest=dirPose([.23,-.258,-.37],[-.05,.54,-.84],[.7,.3,.65]);
  PS.bladeSprint=dirPose([.24,-.275,-.33],[-.02,.4,-.92],[.7,.35,.6]);
  PS.bladeSlide=dirPose([.24,-.22,-.34],[-.55,.3,-.78],[.4,.5,.75]);
  PS.bladeWall=dirPose([.31,-.13,-.33],[.18,.9,-.38],[-.9,.1,.4]);
  PS.bladeSlam=dirPose([.16,.0,-.41],[-.18,-.5,-.85],[0,.85,-.5]);
  PS.bladeSlamHit=dirPose([.12,-.25,-.44],[-.1,-.9,-.42],[0,.42,-.9]);
  PS.bladeLunge=dirPose([.2,-.2,-.29],[-.06,.06,-1],[.5,.85,0]);
  PS.bladeParry=dirPose([.16,-.13,-.36],[-1,.14,-.16],[0,-.42,.9]);
  PS.bladeReload=dirPose([.25,-.3,-.34],[-.05,.45,-.89],[.7,.3,.65]);
  A={sway:new Spr(6,170,.62),rig:new Spr(6,150,.55),gk:new Spr(6,460,.4),bk:new Spr(6,240,.5),ck:new Spr(6,120,.45),
    prev:{yaw:0,pitch:0,land:0,dash:0,hurtT:9,hp:100,grap:false,slam:false,vault:false,trailHot:0,slowmo:0,gunVis:true,armsVis:false,vy:0,parryT:0,salvo:0,rocketReady:true,fph:0,lunge:false,reload:0},
    t:0,draw:9,breath:0,bobAmp:0,sprint:0,slide:0,wallW:0,wallSide:1,vaultW:0,grapW:0,slamW:0,slamHit:9,lungeW:0,reloadW:0,airW:0,
    sw:null,swT:9,combo:0,lastSw:-9,parryW:0,parryHold:0,parryOk:9,hitJ:9,
    shotT:9,flashT:9,flashOn:null,flashS:1,cannonT:9,grapFire:9,glintT:9,sunVis:1,heat:0,hurtJ:9,tw:0,
    gunP:new Pose(),bladeP:new Pose(),tmpP:new Pose(),snap:new Pose(),swP:new Pose(),
    grapDir:new V3(0,0,-1),jit:new V3(),dispT:0,stepPh:0,mechShake:0,cannonIdx:0,podFlash:[0,0],beltAcc:[0,0],beltKick:[0,0],
    rk:{n:0,seen:0,ix:[0,0],q:[[],[]],fired:[0,0],done:[0,0],loaded:[new Uint8Array(6).fill(1),new Uint8Array(6).fill(1)],rf:[new Float32Array(6),new Float32Array(6)],rl:[new Float32Array(6),new Float32Array(6)],t:[9,9],tube:[0,0]},vC:new V3(),vC0:new V3(),vRef:null,vaultT:9,plantW:0};
}

const _v=new V3(),_v2=new V3(),_v3=new V3(),_q1=new Q4(),_q2=new Q4(),_inv=new Q4();

// slash arcs: D0/D1 = blade direction at the start/end, H0/H1 = handle positions, Bu = bulge at mid-swing
const ARCS={
  A:{D0:[.5,.82,-.28],D1:[-.82,-.48,-.32],H0:[.26,-.06,-.37],H1:[-.08,-.28,-.43],Bu:[0,.02,-.1]},
  B:{D0:[-.86,-.38,-.34],D1:[.48,.83,-.3],H0:[-.06,-.29,-.42],H1:[.25,-.08,-.38],Bu:[0,0,-.09]},
  O:{D0:[.12,.95,.28],D1:[-.06,-.55,-.83],H0:[.12,.0,-.29],H1:[.05,-.31,-.42],Bu:[0,0,-.09]}};
for(const k in ARCS){const a=ARCS[k];a.d0=new V3().fromArray(a.D0).normalize();a.d1=new V3().fromArray(a.D1).normalize();a.h0=new V3().fromArray(a.H0);a.h1=new V3().fromArray(a.H1);a.bu=new V3().fromArray(a.Bu);
  a.n=new V3().crossVectors(a.d0,a.d1).normalize();a.ang=a.d0.angleTo(a.d1)}
const TA=.03,TB=.1,TC=.19,TD=.46,TCON=TA+(TB-TA)*.5;
function arcS(t){ // swing parameter over time: anticipation, strike, follow-through
  if(t<TA)return -.12*Math.sin(t/TA*PI/2);
  if(t<TB){const u=(t-TA)/(TB-TA);return -.12+1.12*(.5-.5*Math.cos(PI*u))}
  return 1+.17*Math.sin(clamp((t-TB)/(TC-TB),0,1)*PI/2)}
function arcPose(out,a,s){
  _q1.setFromAxisAngle(a.n,s*a.ang);_v.copy(a.d0).applyQuaternion(_q1);              // blade direction
  out.p.copy(a.h0).lerp(a.h1,clamp(s,-.2,1.2)).addScaledVector(a.bu,Math.sin(PI*clamp(s,0,1)));
  _v2.crossVectors(a.n,_v).normalize();                                             // tip motion direction
  lookQ(out.q,_v,_v3.copy(_v2).negate());return out}                                // edge leads the cut
function swingPose(out,sw,t){
  if(sw.type==='P'){out.copy(PS.bladeParry);return out}
  arcPose(out,ARCS[sw.type],arcS(t));const wi=sst(0,TA+.025,t);if(wi<1){_swT.copy(sw.snap).blend(out,wi);out.copy(_swT)}return out}
const _swT=new Pose();

// two pooled swing records (the new one snapshots the current blade pose to blend from)
const SWP=[{snap:new Pose()},{snap:new Pose()}];let swI=0;
function newSwing(type,dir,t){const s=SWP[swI^=1];s.type=type;s.dir=dir;s.t=t;s.lastT=undefined;s.rel=undefined;s.snap.copy(A.bladeP);A.sw=s;return s}
/* events from the game code */
vm.ev=function(type,a){if(!A)return;if(loEv(type,a))return;
  if(type==='swing'){const now=A.t;A.combo=(now-A.lastSw<.75)?A.combo+1:0;A.lastSw=now;
    const ty=(A.combo%4===3)?'O':(A.combo%2===0?'A':'B');newSwing(ty,a,0);
    A.prev.trailHot=0}   // the game zeroes trailHot right before this event: re-arm the hit detector so back-to-back hits (trailHot 1 -> 0 -> 1 in one tick) still snap to contact
  else if(type==='parry'){newSwing('P',0,0);A.glintT=0;A.parryW=0}
  else if(type==='shot'){A.shotT=0;A.flashT=0;A.flashOn=H.gunMuz;A.flashS=1;A.gk.v[3]+=8.5+Math.random()*2;A.gk.v[2]+=.75;A.gk.v[4]+=(Math.random()-.5)*1.6;A.gk.v[5]+=(Math.random()-.5)*2.2;A.rig.v[3]+=.5}
  else if(type==='cannon'){let i=typeof a==='number'?a:H.muz.indexOf(a);if(i<0)i=Math.max(0,H.vmuz.indexOf(a));A.flashT=0;A.flashOn=H.vmuz[i]||H.vmuz[0];A.flashS=1.3;A.cannonT=0;if(H.armRig[i]){H.armRig[i].kick=1;A.beltKick[i]=Math.min(.006,A.beltKick[i]+.0022);ejectCase(i)}A.ck.v[2]+=.12;A.ck.v[3]+=.25}};
/* rockets: the game calls WB.vm.launch(pod) per rocket (pod 0 = left, 1 = right, as muz). It picks the pod's next tube in a ripple order,
   plays the launch there and returns the tube-mouth Object3D: the hooks map it to world space (vmWorld) as the rocket's spawn point. */
const TORD=[0,4,2,3,1,5];
vm.launch=function(i){if(!H||!A)return null;const rg=H.armRig[i];if(!rg)return null;const k=TORD[A.rk.ix[i]++%6];A.rk.n++;fireTube(i,k);return rg.X&&rg.X.tubes?rg.X.tubes.front[k]:null};
function fireTube(i,k){const R=A.rk,rg=H.armRig[i],X=rg.X;
  if(!R.q[i].length){R.fired[i]=0;R.done[i]=0}
  if(R.loaded[i][k]){R.loaded[i][k]=0;R.q[i].push(k);R.fired[i]++}R.rf[i][k]=1;R.t[i]=0;R.tube[i]=k;rg.podKick=1;rg.capState=-2;A.ck.v[3]+=.3;A.ck.v[4]-=rg.s*.06;
  if(X&&X.launchTube)X.launchTube(k);
  if(X&&X.tubes){const ri=X.tubes.rear[k],fo=X.tubes.front[k];
    for(let n=0;n<3;n++)puff(ri,_v3.set(rg.s*(Math.random()-.2)*.8,.3+Math.random()*.5,.45+Math.random()*.4),.35+Math.random()*.3,.03,.09+Math.random()*.05,.3+Math.random()*.2,.42,n===0);
    puff(fo,_v3.set((Math.random()-.5)*.5,.35+Math.random()*.3,-1),1.1,.04,.15,.4,.3,true)}}
function puff(o,dir,spd,s0,s1,life,a,hot){const S=H.smoke,q=S.ps[S.next];S.next=(S.next+1)%S.N;o.getWorldPosition(q.p);
  q.v.copy(dir).normalize().transformDirection(o.matrixWorld).multiplyScalar(spd);q.t=0;q.life=life;q.s0=s0;q.s1=s1;q.a=a;q.r=Math.random()*TAU;q.vr=(Math.random()-.5)*2;q.hot=hot?1:0;S.m.visible=true}
function ejectCase(i){const rg=H.armRig[i],X=rg.X;if(!X||!X.eject)return;const E=H.ejecta;
  for(let n=0;n<2;n++){const slot=n===0?E.nc:E.nl;if(n===0)E.nc=(E.nc+2)%E.N;else E.nl=(E.nl+2)%E.N;const q=E.ps[slot];X.eject.getWorldPosition(q.p);
    q.v.set(rg.s*(1.2+Math.random()*.6),.75+Math.random()*.45-(n?.2:0),.1+Math.random()*.3).normalize().transformDirection(X.eject.matrixWorld).multiplyScalar(1.5+Math.random()*.7);
    q.w.set((Math.random()-.5)*50,(Math.random()-.5)*50,(Math.random()-.5)*30);q.q.identity();q.t=0;q.life=.5+Math.random()*.15}E.im.visible=true}
vm.reset=function(){if(!A)return;A.draw=0;A.sw=null;A.combo=0;A.shotT=A.flashT=A.cannonT=A.grapFire=A.slamHit=A.hitJ=A.hurtJ=A.parryOk=A.glintT=9;
  H.tr.count=0;H.trail.visible=false;H.glint.visible=false;H.gspark.visible=false;H.flash.visible=false;H.lights.ml.intensity=0;
  A.rig.zero();A.gk.zero();A.bk.zero();A.ck.zero();A.sway.zero();
  A.bobAmp=A.sprint=A.slide=A.wallW=A.vaultW=A.grapW=A.slamW=A.lungeW=A.reloadW=A.airW=A.plantW=0;A.reloadEmpty=false;A.vRef=null;A.vaultT=9;
  // the game's reset() has already zeroed yaw/pitch, hp, hurtT...: match them so no stale edge fires a flinch/landing/jump kick on frame 1
  const pv=A.prev;pv.gunVis=true;pv.armsVis=false;pv.yaw=0;pv.pitch=0;pv.land=0;pv.dash=0;pv.hurtT=9;pv.hp=100;pv.grap=false;pv.slam=false;
  pv.trailHot=1;pv.slowmo=0;pv.vy=0;pv.reload=-1;pv.salvo=0;pv.fph=0;   // trailHot survives the game's reset: treat it as already seen (the next swing re-arms)
  for(const rg of H.armRig){rg.kick=0;rg.capState=-1;rg.podKick=0;rg.pod.position.z=rg.podZ;if(rg.X&&rg.X.resetTubes)rg.X.resetTubes()}A.podFlash[0]=A.podFlash[1]=0;clearCases();
  const R=A.rk;for(let i=0;i<2;i++){R.ix[i]=0;R.q[i].length=0;R.fired[i]=R.done[i]=0;R.loaded[i].fill(1);R.rf[i].fill(0);R.rl[i].fill(0);R.t[i]=9;A.beltAcc[i]=A.beltKick[i]=0;H.rkF[i].visible=H.rkB[i].visible=false}
  R.n=R.seen=0;clearCockFx();H.cflash.visible=false;
  if(LO.on){LO.bolt=null;LO.shot=LO.qm=LO.dry=LO.gb=LO.blkJ=9;LO.heat=LO.charge=0;LO.sw=null}};

/* ---------------------------------------------------------------- per-frame update */
// C: live view of game state (getters), rdt: real frame time
vm.update=function(rdt,C){
  if(!H||!A)return;const P=C.P;if(!P)return;
  const playing=C.st==='play',sc=playing?(C.hitstop>0?0:(C.slowmo>0?.3:1)):0,dt=Math.min(.05,rdt)*sc,rd=playing?Math.min(.05,rdt):0;
  A.t+=dt;
  VC.quaternion.copy(C.camera.quaternion);   // viewmodel lighting + reflections in world orientation
  // sun occlusion (the hooks raycast toward the sun every few frames)
  A.sunVis+=((C.sunVis)-A.sunVis)*Math.min(1,rd*6);
  H.lights.key.intensity=2.3*lerp(.16,1,A.sunVis);H.lights.fill.intensity=.5+.25*(1-A.sunVis);
  H.lights.cam.position.set(.45,.55,1).applyQuaternion(VC.quaternion);
  // look sway (real time, so it still follows the mouse during hitstop)
  const pv=A.prev;let dy=C.yaw-pv.yaw,dp=C.pitch-pv.pitch;pv.yaw=C.yaw;pv.pitch=C.pitch;if(Math.abs(dy)>1)dy=0;
  if(rd>0){const k=.011/Math.max(rd,.004);A.sway.t[4]=clamp(-dy*k,-.11,.11);A.sway.t[3]=clamp(-dp*k,-.08,.08);A.sway.t[5]=A.sway.t[4]*.6;A.sway.t[0]=-A.sway.t[4]*.05;A.sway.t[1]=A.sway.t[3]*.04;A.sway.step(rd)}
  // flash + muzzle light
  A.flashT+=dt;A.shotT+=dt;A.cannonT+=dt;
  const fl=C.inMech?H.cflash:H.flash,fOn=playing&&A.flashT<.045&&A.flashOn&&(C.inMech?H.arms.visible:H.gun.visible);   // no frozen flash on the pause screen
  (C.inMech?H.flash:H.cflash).visible=false;
  if(fOn){if(fl.parent!==A.flashOn)A.flashOn.add(fl);fl.position.z=C.inMech?-.16:0;const k=A.flashT/.045;fl.visible=true;fl.scale.setScalar(A.flashS*(.75+.6*k)*(.85+.3*Math.random()));fl.rotation.z=Math.random()*TAU;
    H.flashMats[0].opacity=H.flashMats[1].opacity=1-k*k;H.lights.ml.intensity=(1-k)*(C.inMech?3.2:2.2);A.flashOn.getWorldPosition(H.lights.ml.position)}
  else{fl.visible=false;H.lights.ml.intensity=0}
  const armsVis=H.arms.visible,gunVis=H.gun.visible;
  if(gunVis&&!pv.gunVis)A.draw=0;pv.gunVis=gunVis;pv.armsVis=armsVis;
  if(!gunVis)H.gspark.visible=false;   // the spark hangs off the shared rig, not the gun group: hide it when the pilot weapons are stowed (embark)
  if(armsVis){updCockpit(dt,rd,C);updCockFx(dt,C)}else if(H.smoke.live||H.ejecta.live)clearCockFx();
  if(gunVis||H.blade.visible){updPilot(dt,rd,C);
    // pose override (dev/RODEO.md): runs after the arm animation/IK has written the bones; it may rotate bones directly, or move a hand
    // target (arm.ha/W/hq) and re-solve that arm with WB.vm.ik(arm). The caller owns any blend weight (contract: (H,dt,k)).
    if(vm.override)vm.override(H,dt)}
  updCases(dt);
};

function bobLayer(C,P,dt,hs){
  const g=P.ground&&!P.slide&&!P.vault;A.bobAmp+=((g?clamp(hs/10.5,0,1.3):0)-A.bobAmp)*Math.min(1,dt*8);
  A.sprint+=((g&&hs>11.5?clamp((hs-11.5)/9,0,1):0)-A.sprint)*Math.min(1,dt*5);
  A.slide+=((P.slide&&P.ground?1:0)-A.slide)*Math.min(1,dt*12);
  A.airW+=((P.ground||P.wall?0:1)-A.airW)*Math.min(1,dt*6)}

function updPilot(dt,rd,C){
  const P=C.P,pv=A.prev,rig=A.rig,yaw=C.yaw;
  const rx=Math.cos(yaw),rz=-Math.sin(yaw),fx=-Math.sin(yaw),fz=-Math.cos(yaw);
  const vx=P.vel.x*rx+P.vel.z*rz,vf=P.vel.x*fx+P.vel.z*fz,vy=P.vel.y,hs=Math.hypot(P.vel.x,P.vel.z);
  bobLayer(C,P,dt,hs);ageTrail(dt);
  // tall/narrow windows (aspect < 4:3; vertical FOV is fixed): pull both hands in so they keep their 4:3 screen placement (wider aspects untouched)
  {const nar=clamp(VC.aspect/1.3333,.5,1);H.gun.position.x=.14*(1-nar);H.blade.position.x=-.23*(1-nar)}
  A.breath+=dt*1.55;A.draw+=dt;
  // --- event detection from state changes
  if(P.landOff<pv.land-.015){const k=clamp(-P.landOff/.3,0,1);rig.v[1]-=.9*k+.2;rig.v[3]-=2.6*k;A.bk.v[1]-=.4*k;A.gk.v[1]-=.3*k}
  pv.land=P.landOff;
  if(P.dashT>pv.dash+.05){const L=Math.max(hs,1),lx=vx/L,lz=vf/L;rig.v[0]-=lx*.55;rig.v[2]+=lz*.7+.1;rig.v[5]+=lx*2.6;rig.v[3]-=lz*1.2}
  pv.dash=P.dashT;
  if(vy>pv.vy+4&&!P.slam&&dt>0&&!P.grap){rig.v[1]-=.55;rig.v[3]-=1.4}
  pv.vy=vy;
  if(P.hurtT<pv.hurtT-.05){const dmg=clamp((pv.hp-P.hp)/25,.25,1.2);rig.v[3]+=(Math.random()*2-1)*3*dmg+1.5*dmg;rig.v[4]+=(Math.random()*2-1)*3*dmg;rig.v[5]+=(Math.random()*2-1)*4*dmg;rig.v[2]+=.5*dmg;A.hurtJ=0}
  pv.hurtT=P.hurtT;pv.hp=P.hp;
  const grap=!!P.grap;if(grap&&!pv.grap){A.grapFire=0;A.gk.v[2]+=.5}pv.grap=grap;A.grapFire+=dt;
  if(pv.slam&&!P.slam&&P.ground){A.slamHit=0;rig.v[1]-=1.1;rig.v[3]-=2.6}pv.slam=P.slam;A.slamHit+=dt;
  if(C.slowmo>0&&pv.slowmo<=0){A.parryOk=0;A.bk.v[2]+=1.4;A.bk.v[3]+=6;A.glintT=0}pv.slowmo=C.slowmo;A.parryOk+=rd;
  const th=C.trailHot;if(th>pv.trailHot+.5){ // blade connected: jump the slash to its contact frame, shake it during hitstop
    if(A.sw&&A.sw.type!=='P'){if(A.sw.t<TCON){A.sw.t=TCON;fillTrail(A.sw)}else if(A.sw.t>TB+.05){const o=A.sw;fillTrail(newSwing(o.type==='A'?'B':'A',-o.dir,TCON))}}A.hitJ=0}
  pv.trailHot=th;A.hitJ+=rd;A.hurtJ+=rd;
  // --- weights
  const wr=Math.min(1,dt*12);
  let wallSide=0;if(P.wall){wallSide=-(P.wall.x*rx+P.wall.z*rz)>0?1:-1;A.wallSide=wallSide}
  A.wallW+=((P.wall?1:0)-A.wallW)*Math.min(1,dt*(P.wall?14:8));
  A.vaultW=P.vault?Math.sin(PI*clamp(P.vault.t/P.vault.dur*1.1,0,1)):A.vaultW*Math.max(0,1-dt*14);
  // vault hand plant: the pistol hand reaches out and plants palm-down on the ledge lip (from + d*.55, at the ledge top) for ~.15 s.
  // While planted it follows the lip's motion in view (scaled, kept on screen): it presses down and slides back as the body vaults over it
  if(P.vault&&P.vault!==A.vRef){const V=P.vault;A.vRef=V;A.vaultT=0;A.vC.copy(V.from).addScaledVector(V.d,.55);A.vC.y=V.to.y-.02;A.vC0.set(9,9,9)}
  if(!P.vault)A.vRef=null;A.vaultT+=dt;
  A.plantW=A.vaultT<.4?sst(0,.045,A.vaultT)*(1-sst(.18,.3,A.vaultT)):0;
  if(A.plantW>0){_inv.copy(C.camera.quaternion).invert();_v.copy(A.vC).sub(C.camera.position).applyQuaternion(_inv);if(A.vC0.x===9)A.vC0.copy(_v);_v.sub(A.vC0);
    PS.gunPlant.p.set(clamp(-.1+_v.x*.15,-.17,-.05),clamp(-.2+_v.y*.2,-.29,-.17),clamp(-.47+_v.z*.15,-.47,-.36))}
  A.grapW+=((grap?1:0)-A.grapW)*Math.min(1,dt*(grap?18:7));
  A.slamW+=((P.slam?1:0)-A.slamW)*Math.min(1,dt*(P.slam?14:9));
  A.lungeW+=((P.lunge?1:0)-A.lungeW)*Math.min(1,dt*20);
  const RLn=C.RL;let rT=-1;if(P.reload>0){rT=Math.max(0,RLn-P.reload)}
  A.reloadW+=((rT>=0&&rT<1.1?1:0)-A.reloadW)*Math.min(1,dt*6);
  // --- rig (whole viewmodel) spring targets
  const t=rig.t;
  t[0]=-clamp(vx/10,-1.5,1.5)*.014;t[2]=A.sprint*.02+A.slide*.02-A.lungeW*.04;
  t[1]=clamp(-vy*.0019,-.035,.04)*(1-A.wallW)-A.slide*.03-A.sprint*.012;
  t[3]=clamp(-vy*.005,-.07,.09)*A.airW-A.sprint*.05+A.slide*.04;
  t[4]=0;t[5]=-clamp(vx/10,-1.5,1.5)*.07+A.slide*.13+A.wallW*wallSide*-.06;
  rig.step(dt);
  // procedural layers applied directly (no lag): breathing, figure-8 bob, landing dip
  const b=A.bobAmp,ph=P.bob,br=Math.sin(A.breath),br2=Math.sin(A.breath*.5+1.3);
  const bx=Math.sin(ph)*.011*b,by=(Math.cos(2*ph)*.5-.5)*.012*b,bz=0;
  const lo=P.landOff;
  const slideJ=A.slide*Math.min(1,hs/20)*.0018;
  const ox=rig.x[0]+A.sway.x[0]+bx+(Math.random()-.5)*slideJ,oy=rig.x[1]+A.sway.x[1]+by+br*.0022+lo*.32+(Math.random()-.5)*slideJ,oz=rig.x[2]+bz;
  const orx=rig.x[3]+A.sway.x[3]+br2*.004+lo*.55+Math.sin(2*ph)*.012*b,ory=rig.x[4]+A.sway.x[4]+Math.sin(ph)*.012*b,orz=rig.x[5]+A.sway.x[5]+Math.sin(ph)*.02*b;
  H.rig.position.set(ox,oy,oz);H.rig.rotation.set(orx,ory,orz,'YXZ');
  // draw / equip
  const dk=A.draw<.6?1-eob(A.draw/.6):0;
  {const LVv=lvGet();if(LVv){if(updLoadout(dt,rd,C,LVv))return}else if(LO.on)loExit()}   // loadout mode (ARSENAL): guns drawn there, sword continues below
  // --- GUN (left)
  const g=A.gunP.copy(PS.gunRest);
  g.blend(PS.gunSprint,A.sprint*.85);
  g.blend(PS.gunSlide,A.slide);
  if(A.wallW>.01&&A.wallSide<0)g.blend(PS.gunWall,A.wallW);
  g.blend(PS.gunPlant,A.plantW);
  if(A.grapW>.01){const gd=A.grapDir;if(grap){_inv.copy(C.camera.quaternion).invert();gd.copy(P.grap).sub(C.camera.position).applyQuaternion(_inv).normalize();
      // keep the reaching arm on screen
      const ang=Math.acos(clamp(-gd.z,-1,1));if(ang>.62){_v.set(gd.x,gd.y,0).normalize();const a2=.62;gd.set(_v.x*Math.sin(a2),_v.y*Math.sin(a2),-Math.cos(a2))}}
    const gp=PS.gunGrap;gp.p.copy(SHOULDER.L).addScaledVector(gd,.54).add(_v.set(.02,.09,0));lookQ(gp.q,_v2.copy(gd).add(_v3.set(.15,.25,0)),_v3.set(-.8,.5,.3));
    if(A.grapFire<.12)gp.p.addScaledVector(gd,-.04*Math.sin(A.grapFire/.12*PI));
    g.blend(gp,A.grapW)}
  g.blend(PS.gunSlam,A.slamW*(1-sst(0,.06,A.slamHit<.3?A.slamHit:9)));
  if(A.slamHit<.35)g.blend(PS.gunSlamHit,Math.sin(PI*clamp(A.slamHit/.35,0,1))*.8);
  // reload choreography (timings identical to the game: mag out .12-.3, drop at .3, spin .3-.66, mag in .5-.7, slide .86)
  let spin=0,slideBack=0,magOff=0,magVis=true,open=0;
  const empty=P.ammo<=0&&P.reload<=0;
  if(rT>=0){const T0=rT,tilt=sst(0,.14,T0)*(1-sst(1,1.22,T0));_q1.setFromEuler(eu.set(.3*tilt,-.1*tilt,.62*tilt,'YXZ'));g.q.multiply(_q1);g.p.x+=.05*tilt;g.p.y+=.045*tilt;g.p.z+=.015*tilt;
    if(T0<.12)magOff=.01*sst(.06,.12,T0);
    else if(T0<.3)magOff=.01+.23*sst(.12,.3,T0);else if(T0<.5)magVis=false;else if(T0<.7)magOff=.2*(1-sst(.5,.7,T0));
    // .3-.66 (the original spin window): a wrist flick instead of spinning the gun inside an open hand. Hand and gun turn together
    // (the grip stays closed): the wrist cocks the muzzle up and rolls the empty mag well toward the eye, then snaps back for the new mag
    const sp=sst(.3,.66,T0),fk=Math.sin(sp*PI),fk2=Math.sin(sp*PI*2)*(1-sp);
    g.q.multiply(_q1.setFromEuler(eu.set(.3*fk+.1*fk2,.1*fk,.24*fk,'YXZ')));g.p.x+=.008*fk;g.p.y+=.016*fk;g.p.z+=.01*fk;
    slideBack=A.reloadEmpty?(T0<.86?1:1-sst(.86,.92,T0)):(T0>.86&&T0<1.08?Math.sin((T0-.86)/.22*PI)*.8:0);
    if(T0>.86&&T0<.95)g.q.multiply(_q1.setFromEuler(eu.set(0,0,.1*Math.sin((T0-.86)/.09*PI),'YXZ')))}
  else{A.reloadEmpty=empty}
  if(rT<0&&P.ammo<=0)A.reloadEmpty=true;
  if(rT>=0&&pv.reload<0)A.reloadEmpty=P.ammo<=0;pv.reload=rT;
  // shot: slide cycle + recoil spring
  if(A.shotT<.07)slideBack=Math.max(slideBack,A.shotT<.014?A.shotT/.014:1-(A.shotT-.014)/.056);
  if(empty)slideBack=1;
  A.gk.step(dt);
  _q1.setFromEuler(eu.set(A.gk.x[3],A.gk.x[4],A.gk.x[5],'YXZ'));g.q.multiply(_q1);
  _v.set(A.gk.x[0],A.gk.x[1],A.gk.x[2]).applyQuaternion(g.q);g.p.add(_v);
  if(dk>0){g.p.y-=.3*dk;g.p.z+=.08*dk;g.q.multiply(_q1.setFromEuler(eu.set(-1.1*dk,.3*dk,.6*dk,'YXZ')))}
  // rack the slide at the end of the draw
  if(A.draw>.28&&A.draw<.5)slideBack=Math.max(slideBack,Math.sin((A.draw-.28)/.22*PI));
  if(LO.on&&LO.sword)loSwordLeft(g);
  H.gunPose.position.copy(g.p);H.gunPose.quaternion.copy(g.q);H.spinG.rotation.x=spin;
  H.slide.position.z=.026*clamp(slideBack,0,1.05);
  H.mag.visible=magVis;H.mag.position.copy(H.MAG0);H.mag.position.y-=Math.cos(H.MGR)*magOff;H.mag.position.z+=Math.sin(H.MGR)*magOff;
  if(A.reloadW>.01&&magOff>.12)H.mag.rotation.z=(magOff-.12)*1.5;else H.mag.rotation.z=0;
  // hand on the grip -> arm IK
  placeHand(H.L,g,HG);
  const trig=A.shotT<.09?Math.sin(clamp(A.shotT/.09,0,1)*PI):0;
  setFingers(H.L,FP.gun,FP.open,open*.55,trig,A.t);
  solveArm(H.L,SHOULDER.L,POLE.L);
  // launcher: stowed back along the bracer rail at rest (only the housing front shows in the corner, no claw tines in view),
  // slides forward when the grapple fires and stays deployed while attached; recoil on fire (aux bone)
  H.L.aux.position.z=H.clawStow*(1+.9*A.reloadW)*(1-A.grapW)+(A.grapFire<.15?.018*Math.sin(clamp(A.grapFire/.15,0,1)*PI):0);
  // grapple launch spark
  if(A.grapFire<.08&&H.gun.visible){H.gspark.visible=true;H.L.tip.getWorldPosition(_v);H.rig.worldToLocal(H.gspark.position.copy(_v));H.gspark.scale.setScalar(1+A.grapFire*20);H.gspark.rotation.z=A.grapFire*30}else H.gspark.visible=false;
  // --- BLADE (right)
  const bl=A.bladeP;const base=A.tmpP.copy(PS.bladeRest);
  base.blend(PS.bladeSprint,A.sprint*.85);base.blend(PS.bladeSlide,A.slide);
  if(A.wallW>.01&&A.wallSide>0)base.blend(PS.bladeWall,A.wallW);
  base.blend(PS.bladeReload,A.reloadW*.6);
  base.blend(PS.bladeSlam,A.slamW*(A.slamHit<.3?0:1));
  if(A.slamHit<.35)base.blend(PS.bladeSlamHit,Math.sin(PI*clamp(A.slamHit/.35,0,1)));
  if(A.lungeW>.01){const lp=A.swP.copy(PS.bladeLunge);lp.p.z-=.12*clamp(1-(P.lungeT||0)/.3,0,1);base.blend(lp,A.lungeW)}
  const swp=A.swP;
  if(A.sw){const sw=A.sw;sw.t+=dt;
    if(P.lunge&&sw.type!=='P'&&sw.t>TA)sw.t=TA;   // lunge: stay cocked while closing in; the strike (trailHot edge) snaps it to the contact frame
    if(sw.type==='P'){const pin=sst(0,.06,sw.t);const hold=P.parryT>0||sw.t<.12;if(!hold&&sw.rel===undefined)sw.rel=sw.t;const rel=sw.rel!==undefined?sst(sw.rel,sw.rel+.2,sw.t):0;
      swp.copy(PS.bladeParry);if(A.parryOk<.25){swp.p.z+=.05*Math.sin(clamp(A.parryOk/.25,0,1)*PI)}
      _swT.copy(sw.snap).blend(swp,eob(pin));swp.copy(_swT);base.blend(swp,1-rel);if(rel>=1)A.sw=null}
    else{swingPose(swp,sw,sw.t);const w=1-sst(TC,TD,sw.t);base.blend(swp,w);addTrail(sw,dt);if(sw.t>TD)A.sw=null}}
  if(LO.on&&LO.sword)loBlade(base,dt);
  bl.copy(base);
  A.bk.step(dt);_q1.setFromEuler(eu.set(A.bk.x[3],A.bk.x[4],A.bk.x[5],'YXZ'));bl.q.multiply(_q1);bl.p.x+=A.bk.x[0];bl.p.y+=A.bk.x[1];bl.p.z+=A.bk.x[2];
  if(A.hitJ<.14){const k=(1-A.hitJ/.14)*(C.hitstop>0?1:.4);bl.p.x+=(Math.random()-.5)*.012*k;bl.p.y+=(Math.random()-.5)*.012*k;bl.q.multiply(_q1.setFromEuler(eu.set((Math.random()-.5)*.06*k,(Math.random()-.5)*.06*k,0)))}
  if(dk>0){bl.p.y-=.32*dk;bl.p.z+=.06*dk;bl.q.multiply(_q1.setFromEuler(eu.set(-.9*dk,-.2*dk,-.4*dk,'YXZ')));
    // wrist flourish on draw
    bl.q.multiply(_q1.setFromAxisAngle(_v.set(0,0,1),-1.6*(1-sst(.05,.5,A.draw))))}
  H.bladePose.position.copy(bl.p);H.bladePose.quaternion.copy(bl.q);
  placeHand(H.R,bl,HB);
  const sq=A.sw&&A.sw.type!=='P'?Math.sin(PI*clamp(A.sw.t/TC,0,1))*.15:0;
  setFingers(H.R,FP.blade,FP.blade,0,sq,A.t+1.7);
  solveArm(H.R,SHOULDER.R,POLE.R);
  // heat: edge, trail colour and the bracer cell follow flux and hits
  const heat=clamp(C.flux-1+C.trailHot*.6,0,1);A.heat+=(heat-A.heat)*Math.min(1,rd*10);
  const hh=A.heat,pulse=1+.06*Math.sin(A.t*37)*hh;
  H.bladeEdge.color.setRGB((.55+4.2*hh)*pulse,(.11+1.5*hh)*pulse,(.05+.45*hh+.25*C.trailHot)*pulse);
  MAT.sk.heat.color.setRGB(.6+4*hh,.16+1.3*hh,.05+.3*hh);
  // trail mesh
  updTrail(dt,C);
  // parry glint: runs along the edge
  if(A.glintT<.3&&A.sw&&A.sw.type==='P'||A.parryOk<.3){A.glintT+=rd;const k=clamp(A.glintT/.22,0,1);const z=-(BL0+BLEN*(.15+.8*k));_v.set(0,-.012,z);H.bladePose.updateMatrix();_v.applyMatrix4(H.bladePose.matrix);
    H.glint.visible=true;H.glint.position.copy(_v);const s=(A.parryOk<.3?2.2:1)*Math.sin(PI*k);H.glint.scale.setScalar(Math.max(.001,s));H.glint.rotation.z=k*1.5}else{H.glint.visible=false;A.glintT=Math.min(A.glintT+rd,9)}
}

const _hp=new V3(),_hq=new Q4();
function placeHand(arm,wp,off){_hq.copy(wp.q).multiply(off.q);_hp.copy(off.p).applyQuaternion(wp.q).add(wp.p);arm.ha.position.copy(_hp);arm.ha.quaternion.copy(_hq);arm.W.copy(_hp);arm.hq.copy(_hq)}
const _S2=new V3(),_dd=new V3(),_pp=new V3(),_up=new V3();
vm.ik=arm=>{if(!H)return;const r=arm===H.R;solveArm(arm,r?SHOULDER.R:SHOULDER.L,r?POLE.R:POLE.L)};   // re-solve one arm after an override moved its hand
function solveArm(arm,S,pole){
  const W=arm.W,a=LU,b=LF;_dd.subVectors(W,S);let d=_dd.length();const mx=a+b-.004;
  if(d>mx){_S2.copy(W).addScaledVector(_dd,-mx/d);d=mx}else _S2.copy(S);
  if(d<.12)d=.12;_dd.subVectors(W,_S2).normalize();
  const ca=clamp((a*a+d*d-b*b)/(2*a*d),-1,1),sa=Math.sqrt(1-ca*ca);
  _pp.copy(pole).addScaledVector(_dd,-pole.dot(_dd)).normalize();
  arm.E.copy(_S2).addScaledVector(_dd,a*ca).addScaledVector(_pp,a*sa);
  _up.set(0,1,0).applyQuaternion(arm.hq);  // forearm twist follows the hand
  arm.up.position.copy(_S2);lookQ(arm.up.quaternion,_v.subVectors(arm.E,_S2),_v2.copy(_up).lerp(_pp,.5));
  arm.fo.position.copy(arm.E);lookQ(arm.fo.quaternion,_v.subVectors(W,arm.E),_up)}
function setFingers(arm,fp,op,openK,trig,tt){const s=arm.side,f=arm.f;
  for(let i=0;i<4;i++){const c=fp.c[i],o=op.c[i],idle=Math.sin(tt*1.3+i*.9)*.03;
    for(let j=0;j<3;j++){let v=lerp(c[j],o[j],i===0&&fp===FP.gun?0:openK)+idle*(j===0?1:.5);if(i===0&&trig)v+=trig*(j===0?.08:j===1?.35:.3);if(fp===FP.blade&&trig)v+=trig*(j===0?.12:.15);
      f[i][j].rotation.set(-v,j===0?fp.sp[i]*s:0,0)}}
  // thumb: th = [spread toward the thumb side, palmar swing, roll]
  const t=arm.th,ok=openK*.5;t[0].rotation.set(-lerp(fp.th[1],op.th[1],ok),lerp(fp.th[0],op.th[0],ok)*s,lerp(fp.th[2],op.th[2],ok)*s,'YXZ');t[1].rotation.set(-lerp(fp.tc[0],op.tc[0],openK),0,0);t[2].rotation.set(-lerp(fp.tc[1],op.tc[1],openK),0,0)}

/* ---------------------------------------------------------------- loadout mode (ARSENAL lane, dev/DESIGN-arsenal.md 5.4 / 9.2) */
// Active only while WB.loadout.vm (CORE) exists; without it every line above behaves exactly as before (A-T6).
// Guns: the model hangs under H.gunPose (rodeo stow still hides it), the RIGHT hand holds the grip (mirror of HG) and the LEFT hand
// supports, reloads, works bolts / pumps, fires the grapple and throws the quick melee. Sword: the legacy blade rig (right hand);
// the left hand rests low and still carries the grapple launcher. Nothing here writes the camera.
const LO={palm:null,tilt:[.38,.15,-.55,-.05,.09,0],on:false,st:null,M:null,sw:null,sword:false,heat:0,spin:0,cyl:0,cylTo:0,charge:0,qm:9,dry:9,bolt:null,gb:9,blkJ:9,guard:1,
  ads:0,alt:0,shot:9,kick:1,drawDur:.4,rlT:-1,tip:null,hp:new Pose(),sp:new Pose(),tp:new Pose(),ap:new Pose(),xp:new Pose(),pose:{},
  rest:new Pose(),lay:{},mag:new V3(),grab:new V3(),hand:new V3()};
const HGR=new Pose(),HSU=new Pose(),HSC=new Pose(),HSA=new Pose();let loInit=false;
const _lm=new M4(),_lm2=new M4(),_lv=new V3(),_lv2=new V3(),_lv3=new V3(),_lq=new Q4(),_lq2=new Q4(),_one=new V3(1,1,1);
// eye distance (m) from the camera to the sight point at full ADS, per optic (irons: rear aperture / notch)
const EYE={irons:.14,pistol:.3,rd1:.17,x1p:.26,holo:.18,x2:.1,x3:.1,x6:.212};   // x6: eye at the eyepiece (the sight point is the front reticle, the tube is .21 long), so the rear rim is never a lit ring round the view
// hip rest per hold (gun origin = grip web, rig space) + layer offsets ([dp], [euler])
const HOLDP={rifle:[[.125,-.185,-.34],[0,.04,0]],long:[[.125,-.18,-.33],[0,.04,0]],bullpup:[[.125,-.19,-.29],[0,.04,0]],pistol:[[.13,-.19,-.36],[0,.06,0]],shoulder:[[.13,-.2,-.3],[0,.04,0]]};
const LAYS={sprint:[[-.03,-.05,.05],[-.32,.5,.55]],slide:[[-.03,-.025,.02],[-.05,.12,.38]],wall:[[-.07,.0,.02],[.05,.25,.45]],slam:[[-.01,.11,-.02],[.55,.05,.1]],
  slamHit:[[0,-.06,-.03],[-.35,0,0]],vault:[[0,-.12,.05],[-.45,.3,.35]],grap:[[.02,-.04,.03],[-.12,-.1,-.15]],hol:[[.02,-.3,.08],[-1.1,-.3,-.5]]};
// hand pose (hand bone in gun space) from its knuckle-line axis X and back-of-hand normal Y, grip centre in the palm (as HG)
function mkH(o,x,y){const X=new V3(...x).normalize(),Y=new V3(...y);Y.addScaledVector(X,-Y.dot(X)).normalize();const Z=new V3().crossVectors(X,Y);
  o.q.setFromRotationMatrix(_mb.makeBasis(X,Y,Z));o.p.copy(LO.palm).applyQuaternion(o.q).negate();return o}
function initLO(){if(loInit)return;loInit=true;
  HGR.p.set(-HG.p.x,HG.p.y,HG.p.z);HGR.q.set(HG.q.x,-HG.q.y,-HG.q.z,HG.q.w);
  const palm=_lv.copy(HG.p).negate().applyQuaternion(_lq.copy(HG.q).invert()).clone();LO.palm=palm;   // grip contact point in hand space
  mkH(HSU,[-.6,0,-.8],[-.25,-.97,0]);   // under a handguard: palm up, knuckles along it, fingers around its right side
  mkH(HSA,[0,.55,-.84],[-1,0,0]);       // angled fore grip
  mkH(HSC,[0,.9,-.42],[-.97,0,.22]);    // pistol cup: wraps the trigger hand's fingers from the front-left, thumb along the frame
  {const tip=new THREE.Object3D();tip.position.set(0,0,-(BL0+BLEN));H.bladePose.add(tip);LO.tip=tip}
  const mw=H.magWorld;H.magWorld=function(){const M=LO.on&&!LO.sword&&LO.M;if(M&&M.parts&&M.parts.mag&&M.parts.mag!==H.mag){
      const g=new THREE.Group();M.parts.mag.updateMatrixWorld(true);_lm.copy(M.parts.mag.matrixWorld).invert();M.parts.mag.traverse(o=>{if(o.isMesh&&o.material&&o.material.name==='gun-arsenal'){const c=new THREE.Mesh(o.geometry,o.material);c.castShadow=false;c.matrix.multiplyMatrices(_lm,o.matrixWorld);c.matrixAutoUpdate=false;g.add(c)}});
      g.scale.setScalar(1.25);return g}return mw()}}
const lvGet=()=>{const L=WB.loadout;return L&&L.vm&&L.vm.stats?L.vm:null};
const isSword=st=>!st||st.cls==='sword';
// Ember-12 in loadout mode: the stock pistol model wrapped as an arsenal record (right hand)
let EMB=null;
function emberRec(){if(EMB)return EMB;H.slideMesh.geometry.computeBoundingBox();const bb=H.slideMesh.geometry.boundingBox;
  EMB={id:'ember12',root:H.spinG,parts:{mag:H.mag,act:H.slide},sock:{muzzle:H.gunMuz,port:H.port,magGrab:null},ember:true,
    rest:{mag:{p:H.MAG0.clone(),q:H.mag.quaternion.clone()},act:{p:new V3(H.slide.position.x,H.slide.position.y,0),q:H.slide.quaternion.clone()}},
    sight:new V3(0,bb.max.y+.004,bb.max.z-.006),gl:new V3(-.006,-.052,.004),glS:'cup',extra:{magDir:[0,-Math.cos(H.MGR),Math.sin(H.MGR)]},
    pose(o){H.slide.position.z=.026*clamp(Math.max(o.fire||0,o.rack||0,o.lock||0),0,1.05)}};
  const g=new THREE.Object3D();g.position.set(0,-.07,0);H.mag.add(g);EMB.sock.magGrab=g;return EMB}
function modelOf(st){if(isSword(st))return null;if(st.id==='ember12'||!WB.arsenal)return emberRec();return WB.arsenal.model(st)||emberRec()}
function readyModel(st){if(isSword(st)||st.id==='ember12'||!WB.arsenal)return true;const E=WB.arsenal.cache.get(st.id+'|'+st.attCode);if(E&&E.done)return true;
  if(!E||!E.pending){WB.arsenal.prebuild([st]);const E2=WB.arsenal.cache.get(st.id+'|'+st.attCode);if(E2)E2.pending=true}return!!(E&&E.done)}
function emberMods(st){const E=emberRec();if(E.kit){E.kit.inUse=false;if(E.kit.root.parent)E.kit.root.parent.remove(E.kit.root);E.kit=null}E.sock.muzzle=H.gunMuz;E.lasers=false;
  const a=st&&st.att||{};if(!WB.arsenal||!WB.arsenal.emberKit||!(a.muzzle||a.laser))return;
  const K=vm.emberKit(st);if(!K)return;K.inUse=true;H.spinG.add(K.root);E.kit=K;
  if(a.muzzle&&K.sock.muzzle)E.sock.muzzle=K.sock.muzzle}
function showWeapon(st){const old=LO.M;if(old&&!old.ember){old.inUse=false;if(old.root.parent)old.root.parent.remove(old.root)}
  if(EMB&&EMB.kit&&!(st&&st.id==='ember12'))emberMods(null);
  LO.st=st;LO.sword=isSword(st);LO.M=modelOf(st);const M=LO.M;
  H.spinG.visible=!!(M&&M.ember);H.bladeMesh.visible=LO.sword;if(!LO.sword){H.trail.visible=false;H.glint.visible=false}
  if(M&&!M.ember){M.inUse=true;H.gunPose.add(M.root);M.root.position.set(0,0,0);M.root.quaternion.identity()}
  if(M&&M.ember){H.mag.visible=true;H.mag.position.copy(H.MAG0);H.slide.position.z=0;emberMods(st)}
  const hp=HOLDP[st&&st.hold]||HOLDP.rifle;LO.rest.copy(mkPose(hp[0],hp[1]));for(const k in LAYS){const L=LAYS[k];LO.lay[k]=mkPose([hp[0][0]+L[0][0],hp[0][1]+L[0][1],hp[0][2]+L[0][2]],[0,0,0]);
    LO.lay[k].q.copy(LO.rest.q).multiply(qE(_lq,L[1][0],L[1][1],L[1][2]))}
  LO.heat=0;LO.charge=0;LO.bolt=null;LO.cylTo=LO.cyl=0;LO.alt=0;A.draw=0;LO.drawDur=Math.max(.18,(st&&st.swap||.5)*.6)}
function loExit(){LO.on=false;if(EMB&&EMB.kit)emberMods(null);if(LO.M&&!LO.M.ember){LO.M.inUse=false;if(LO.M.root.parent)LO.M.root.parent.remove(LO.M.root)}LO.M=null;LO.st=null;LO.sw=null;
  H.spinG.visible=true;H.bladeMesh.visible=true;H.mag.visible=true}
// world-ish helpers: point of a model object in gun (root) space
function rootPt(o,root,out){out.set(0,0,0);let n=o;while(n&&n!==root){n.updateMatrix();out.applyMatrix4(n.matrix);n=n.parent}return out}
const toRig=(g,p,out)=>out.copy(p).applyQuaternion(g.q).add(g.p);
// ADS: the gunPose (armL space) that puts the sight point on the view axis at the eye distance, gun level
function adsPose(out,M,st){H.rig.updateMatrix();H.gun.updateMatrix();H.armL.updateMatrix();
  _lm.multiplyMatrices(H.rig.matrix,H.gun.matrix).multiply(H.armL.matrix).invert();
  let d=M.optic?EYE[M.optic]||.18:(st.hold==='pistol'?EYE.pistol:EYE.irons);if(st.hold==='shoulder')d=Math.max(d,.42);/* launchers: the tube stays out of the eye */M.root.updateMatrix();_lv3.copy(M.sight).applyMatrix4(M.root.matrix);_lv.set(-_lv3.x,-_lv3.y,-d-_lv3.z);
  _lm2.compose(_lv,_lq.identity(),_one).premultiply(_lm);_lm2.decompose(out.p,out.q,_lv2);return out}
// support-hand pose (rig space) for the model's style at its support point (+ pump travel)
function supportPose(out,g,M,pump){const s=M.glS,o=s==='vgrip'||s==='stub'||s==='mag'||s==='nub'?HG:s==='agrip'?HSA:s==='cup'?HSC:HSU;
  _lv.copy(M.gl);if(o===HSU)_lv.y+=.008;else if(o===HSC)_lv.x-=.018;if(s==='pump'||(M.glS==='under'&&M.act&&M.act.pump))_lv.z+=.075*pump;
  out.q.copy(g.q).multiply(o.q);out.p.copy(o.p).add(_lv).applyQuaternion(g.q).add(g.p);return out}
// hand pose that grips a model point p (gun space) like a vertical grip (HG), rig space
function gripAt(out,g,p,o){o=o||HG;out.q.copy(g.q).multiply(o.q);out.p.copy(o.p).add(p).applyQuaternion(g.q).add(g.p);return out}
const AWAY=mkPose([-.13,-.5,-.2],[.4,.3,.9]);
function loSwitch(st){if(!LO.st){if(readyModel(st))showWeapon(st);return}   // first equip: never a synchronous build
  if(LO.sw&&LO.sw.to.id===st.id&&LO.sw.to.attCode===st.attCode)return;
  if(!LO.sw&&LO.st.id===st.id&&LO.st.attCode===st.attCode)return;
  readyModel(st);const h=Math.max(.08,Math.min(.25,(st.swap||.5)*.4));
  LO.sw={to:st,t:LO.sw&&!LO.sw.done?Math.min(LO.sw.t,h):0,h,done:false}}

// gun-mode frame (after the shared rig / bob / event layers of updPilot). Returns true when it drew the frame.
function updLoadout(dt,rd,C,LV){initLO();LO.on=true;const P=C.P,pv=A.prev;
  const st=LV.stats;if(!LO.st){if(!readyModel(st)){H.spinG.visible=false;H.bladeMesh.visible=false;return true}showWeapon(st)}else if(!LO.sw&&(LO.st.id!==st.id||LO.st.attCode!==st.attCode))loSwitch(st);
  let hk=0;if(LO.sw){const s=LO.sw;s.t+=dt;
    if(!s.done){hk=sst(0,s.h,s.t);if(s.t>=s.h&&readyModel(s.to)){s.done=true;showWeapon(s.to)}else if(s.t>=s.h)s.t=s.h}
    if(s.done)LO.sw=null}
  if(LO.sword){H.bladeMesh.visible=true;H.spinG.visible=false;return false}
  const M=LO.M,S=LO.st;if(!M)return false;
  const nar=clamp(VC.aspect/1.3333,.5,1);H.gun.position.x=H.blade.position.x=-.23*(1-nar)*.6;
  const dk=Math.max(hk,A.draw<LO.drawDur?1-eob(A.draw/LO.drawDur):0);
  LO.ads+=((LV.ads||0)-LO.ads)*Math.min(1,dt*40);const ad=sst(0,1,LO.ads),nad=1-ad;
  // --- timers / state
  LO.qm=LV.qmT>=0?LV.qmT:LO.qm+dt;LO.dry+=dt;LO.shot+=dt;LO.gb+=dt;LO.blkJ+=dt;
  LO.heat=Math.max(0,LO.heat-dt*(S.id==='furnace'?.35:.8));LO.charge+=((LV.chargeK||0)-LO.charge)*Math.min(1,dt*20);
  LO.spin+=dt*((LV.spinK||0)*48+(S.id==='spindle'?2+LO.charge*30:0));LO.cyl+=(LO.cylTo-LO.cyl)*Math.min(1,dt*18);
  // --- gun pose: hip rest + movement layers (fade in ADS), draw/holster
  const g=A.gunP.copy(LO.rest),Ly=LO.lay;
  g.blend(Ly.sprint,A.sprint*.85*nad);g.blend(Ly.slide,A.slide*nad);
  if(A.wallW>.01&&A.wallSide>0)g.blend(Ly.wall,A.wallW*nad);
  g.blend(Ly.vault,A.plantW*.8);g.blend(Ly.grap,A.grapW*.7*nad);
  g.blend(Ly.slam,A.slamW*(1-sst(0,.06,A.slamHit<.3?A.slamHit:9)));
  if(A.slamHit<.35)g.blend(Ly.slamHit,Math.sin(PI*clamp(A.slamHit/.35,0,1))*.8);
  // reload: the gun rolls its magwell toward the eye
  const rT=LV.reloadT,rD=Math.max(.2,LV.reloadDur||S.tac||1.5),rl=rT>=0,tilt=rl?sst(0,.2,rT)*(1-sst(rD-.22,rD,rT)):0;
  if(tilt>0){const T=LO.tilt;g.q.multiply(qE(_lq,T[0]*tilt,T[1]*tilt,T[2]*tilt));g.p.x+=T[3]*tilt;g.p.y+=T[4]*tilt;g.p.z+=T[5]*tilt}
  // quick melee: the gun shifts right while the free forearm strikes
  const qk=LO.qm<.42?Math.sin(PI*clamp(LO.qm/.42,0,1)):0;g.p.x+=.03*qk;g.p.y-=.035*qk;
  // ADS (exact: computed against the current rig transform)
  if(ad>0){adsPose(LO.ap,M,S);g.blend(LO.ap,ad*(1-tilt))}
  // recoil spring (scaled per weapon, damped in ADS), dry jolt
  A.gk.step(dt);const rs=1-.55*ad;_q1.setFromEuler(eu.set(A.gk.x[3]*rs,A.gk.x[4]*rs,A.gk.x[5]*rs,'YXZ'));g.q.multiply(_q1);
  _v.set(A.gk.x[0]*rs,A.gk.x[1]*rs,A.gk.x[2]*rs).applyQuaternion(g.q);g.p.add(_v);
  if(LO.dry<.12){const k=Math.sin(PI*LO.dry/.12);g.q.multiply(_q1.setFromEuler(eu.set(.012*k,0,0)))}
  if(dk>0){const hp=Ly.hol;LO.xp.copy(g).blend(hp,dk);g.copy(LO.xp)}
  H.gunPose.position.copy(g.p);H.gunPose.quaternion.copy(g.q);
  // --- reload choreography against the final gun pose (parts back at rest first: grab / rack sockets ride on them)
  for(const k in M.rest){const pt=M.parts[k];if(pt){pt.position.copy(M.rest[k].p);pt.quaternion.copy(M.rest[k].q)}}
  const R=reloadState(rl?rT:-1,rD,!!LV.reloadEmpty,S,M,LV,g);
  // --- moving parts
  const fire=LO.shot<.09?(LO.shot<.016?LO.shot/.016:1-(LO.shot-.016)/.074):0;
  let bolt=0,pump=0;if(LO.bolt){const b=LO.bolt;b.t+=dt;const u=b.t/b.dur;if(u>=1)LO.bolt=null;else if(b.pump)pump=Math.sin(PI*clamp((u-.1)/.75,0,1));else bolt=u<.25?0:u<.55?sst(.25,.5,u):1-sst(.6,.85,u)}
  pump=Math.max(pump,R.pump);
  const glow=M.ember?1:(S.id==='furnace'?clamp(LO.heat,0,1.3):S.id==='lumen'?.35+clamp(LO.heat,0,.9):(S.id==='pike'||S.id==='glint'||S.id==='spindle')?.12+.9*LO.charge+(LO.shot<.15?.8*(1-LO.shot/.15):0):1);
  M.pose({fire:Math.max(fire,M.ember&&LV.empty?1:0),rack:R.rack,open:Math.max(R.open,bolt),pump,spin:S.id==='mallet6'||S.id==='cudgel'?LO.cyl:LO.spin,glow,lock:M.ember&&LV.empty&&!rl?1:0});
  if(M.parts.mag){const mg=M.parts.mag;if(R.magFollow){rootPt(M.sock.magGrab,M.root,_lv3);_lv2.copy(LO.hand).sub(g.p).applyQuaternion(_lq.copy(g.q).invert());mg.position.add(_lv2.sub(_lv3))}
    else if(R.magOff){const d=M.extra&&M.extra.magDir||[0,-1,0];mg.position.x+=d[0]*R.magOff;mg.position.y+=d[1]*R.magOff;mg.position.z+=d[2]*R.magOff}
    mg.visible=R.magVis&&!(M.extra&&M.extra.hideMag&&!R.magFollow&&!rl)&&!(S.rstyle==='tube'&&!rl&&LV.mag<=0)}
  // --- right hand on the grip
  placeHand(H.R,g,HGR);const trig=LO.shot<.09?Math.sin(clamp(LO.shot/.09,0,1)*PI):LO.dry<.1?Math.sin(PI*LO.dry/.1):0;
  setFingers(H.R,FP.gun,FP.open,0,trig,A.t);solveArm(H.R,SHOULDER.R,POLE.R);
  // --- left hand: support, reload path, bolt, grapple, vault plant, quick melee
  const hp=supportPose(LO.hp,g,M,pump);let open=0;
  if(R.w>0){hp.blend(R.pose,R.w);open=R.open2}
  if(bolt>0||(LO.bolt&&!LO.bolt.pump)){const b=LO.bolt?LO.bolt.t/LO.bolt.dur:1,w=sst(0,.22,b)*(1-sst(.85,1,b));if(M.sock.rack){rootPt(M.sock.rack,M.root,_lv3);gripAt(LO.tp,g,_lv3,HSU);hp.blend(LO.tp,w)}}
  if(A.grapW>.01){const gd=A.grapDir;if(P.grap){_inv.copy(C.camera.quaternion).invert();gd.copy(P.grap).sub(C.camera.position).applyQuaternion(_inv).normalize();
      const ang=Math.acos(clamp(-gd.z,-1,1));if(ang>.62){_v.set(gd.x,gd.y,0).normalize();gd.set(_v.x*Math.sin(.62),_v.y*Math.sin(.62),-Math.cos(.62))}}
    const gp=PS.gunGrap;gp.p.copy(SHOULDER.L).addScaledVector(gd,.54).add(_v.set(.02,.09,0));lookQ(gp.q,_v2.copy(gd).add(_v3.set(.15,.25,0)),_v3.set(-.8,.5,.3));
    if(A.grapFire<.12)gp.p.addScaledVector(gd,-.04*Math.sin(A.grapFire/.12*PI));
    LO.tp.q.copy(gp.q).multiply(HG.q);LO.tp.p.copy(HG.p).applyQuaternion(gp.q).add(gp.p);hp.blend(LO.tp,A.grapW);open=Math.max(open,A.grapW*.5)}
  if(A.plantW>0){LO.tp.q.copy(PS.gunPlant.q).multiply(HG.q);LO.tp.p.copy(HG.p).applyQuaternion(PS.gunPlant.q).add(PS.gunPlant.p);hp.blend(LO.tp,A.plantW);open=Math.max(open,A.plantW)}
  if(qk>0){LO.tp.copy(hp);LO.tp.p.set(-.03,-.13,-.5+.08*(1-qk));LO.tp.q.copy(g.q).multiply(HSA.q);hp.blend(LO.tp,qk)}
  if(dk>0)hp.p.y-=.25*dk;
  H.L.ha.position.copy(hp.p);H.L.ha.quaternion.copy(hp.q);H.L.W.copy(hp.p);H.L.hq.copy(hp.q);
  setFingers(H.L,FP.gun,FP.open,open,0,A.t+.6);solveArm(H.L,SHOULDER.L,POLE.L);
  H.L.aux.position.z=H.clawStow*(1-A.grapW)+(A.grapFire<.15?.018*Math.sin(clamp(A.grapFire/.15,0,1)*PI):0);
  if(A.grapFire<.08&&H.gun.visible){H.gspark.visible=true;H.L.tip.getWorldPosition(_v);H.rig.worldToLocal(H.gspark.position.copy(_v));H.gspark.scale.setScalar(1+A.grapFire*20);H.gspark.rotation.z=A.grapFire*30}else H.gspark.visible=false;
  pv.reload=rl?rT:-1;
  return true}
// reload choreography per style. Returns {tilt, w (left-hand weight toward pose), pose, open, open2 (fingers), rack, pump, magVis, magFollow, magOff}
const RS={w:0,pose:new Pose(),open:0,rack:0,pump:0,magVis:true,magFollow:false,magOff:0};
function reloadState(t,dur,empty,S,M,LV,g){const r=RS;r.w=r.open=r.rack=r.pump=r.magOff=0;r.magVis=true;r.magFollow=false;if(t<0)return r;
  const sty=S.rstyle||'mag',tO=Math.min(S.evOut||dur*.25,dur*.6),tI=Math.min(Math.max(S.evIn||dur*.6,tO+.25),dur-.1),tR=empty&&S.evRack&&S.evRack<dur?S.evRack:-1;
  const grabP=M.sock.magGrab?rootPt(M.sock.magGrab,M.root,new V3()):new V3(0,-.08,-.1),hp=r.pose,tp=LO.tp;
  if(sty==='shell'){   // shell by shell through the loading port (CORE sends the final pump as a 'bolt' event)
    const s0=S.shellStart||.5,per=Math.max(.2,S.shell||.45),u=(t-s0)/per,nC=Math.max(1,Math.ceil((dur-s0-(tR>0?.35:0))/per-.01));
    gripAt(tp,g,grabP,HSU);const k=u<0?0:u%1;
    if(u>=0&&u<nC){const toP=sst(0,.45,k),push=sst(.45,.7,k),ret=sst(.75,1,k);tp.p.addScaledVector(_lv.set(0,-.05,.02).applyQuaternion(g.q),1-push);
      hp.copy(AWAY).blend(tp,toP*(1-ret));r.magFollow=r.magVis=k<.72;r.w=1}
    else{hp.copy(AWAY);r.w=sst(0,.3,t)*(1-sst(dur-.35,dur-.05,t));r.magVis=false}}
  else if(sty==='break'||sty==='cyl'){const tc=tR>0?tR:Math.min(dur-.05,tI+.25);r.open=sst(.02,.25,t)*(1-sst(tc-.2,tc,t));
    r.magVis=sty==='cyl'||!(t>tO&&t<tI-.4);r.magFollow=sty==='break'&&t>=tI-.4&&t<tI-.08;
    gripAt(tp,g,grabP,HG);hp.copy(AWAY).blend(tp,sst(tI-.42,tI-.12,t));r.w=sst(.05,.35,t)*(1-sst(tI+.05,tI+.35,t));if(r.magFollow)r.w=1}
  else{   // magazine-like: mag, cell, drum, pistol, belt, tube
    const d=M.extra&&M.extra.magDir||[0,-1,0],pistol=S.hold==='pistol';
    const pullK=sst(tO-.04,tO+.12,t),awayK=sst(tO+.05,tO+.38,t),backK=sst(tI-.42,tI-.14,t),insK=sst(tI-.14,tI,t);
    gripAt(tp,g,grabP,HG);tp.p.addScaledVector(_lv.set(d[0],d[1],d[2]).applyQuaternion(g.q),.12*(backK>0?1-insK:pullK));
    if(t<tO+.05){hp.copy(tp);r.w=pistol?0:sst(0,Math.max(.12,tO*.8),t)}
    else if(t<tI-.14){hp.copy(tp).blend(AWAY,awayK*(1-backK));r.w=1}
    else{hp.copy(tp);r.w=1}
    if(pistol&&t<tI-.42){hp.copy(AWAY);r.w=sst(tO-.25,tO+.05,t)}
    if(t<tO-.04)r.magVis=true;
    else if(t<tI-.42){if(pistol){r.magOff=.25*pullK;r.magVis=t<tO+.14}else{r.magFollow=true;r.magVis=t<tO+.3}}
    else if(t<tI){r.magFollow=true;r.magVis=true}
    if(sty==='tube'&&t<tI-.42)r.magVis=false;
    if(sty==='belt')r.open=sst(tO-.35,tO-.1,t)*(1-sst(tI+.05,tI+.3,t));
    if(tR>0&&t>=tI){r.rack=sst(tR-.12,tR,t)*(1-sst(tR+.02,tR+.1,t));
      if(M.sock.rack){rootPt(M.sock.rack,M.root,_lv);gripAt(LO.xp,g,_lv,HSU);hp.blend(LO.xp,sst(tI,tR-.12,t));r.w=1-sst(tR+.06,tR+.32,t)}else r.w=1-sst(tI+.02,tI+.32,t)}
    else if(t>=tI)r.w=1-sst(tI+.02,tI+.32,t)}
  if(r.magFollow)LO.hand.copy(LO.palm).applyQuaternion(hp.q).add(hp.p);
  return r}
// sword extras (legacy blade rig): block pose, tremble on blocked hits, guard-break recoil
const PSB={};
function loBlade(base,dt){const LV=lvGet();if(!LV)return;if(!PSB.block){PSB.block=dirPose([.13,-.2,-.37],[-.78,.58,-.22],[.1,-.3,.95]);PSB.brk=dirPose([.27,-.07,-.3],[.35,.88,-.3],[-.7,.2,.7])}
  if(LV.guard<LO.guard-.001)LO.blkJ=0;LO.guard=LV.guard;
  const w=clamp(LV.blockW||0,0,1);if(w>0){LO.tp.copy(PSB.block);if(LO.blkJ<.18){const k=1-LO.blkJ/.18;LO.tp.p.x+=(Math.random()-.5)*.012*k;LO.tp.p.y+=(Math.random()-.5)*.01*k;LO.tp.p.z+=.02*k}base.blend(LO.tp,sst(0,1,w))}
  if(LO.gb<.6)base.blend(PSB.brk,Math.sin(PI*clamp(LO.gb/.6,0,1))*.9);LO.gb+=dt;LO.blkJ+=dt}
// legacy left hand in sword mode: rest low, quick melee jab
function loSwordLeft(g){g.p.y-=.07;g.p.x-=.01;g.p.z+=.05;const qk=LO.qm<.42?Math.sin(PI*clamp(LO.qm/.42,0,1)):0;if(qk>0){LO.tp.copy(g);LO.tp.p.set(-.05,-.12,-.48);g.blend(LO.tp,qk)}}
function loEv(type,a){if(!lvGet()){return false}initLO();
  if(type==='qm'){LO.qm=0;return true}
  if(type==='guardBreak'){LO.gb=0;return true}
  if(type==='perfect'){A.parryOk=0;A.glintT=0;return true}
  if(type==='block'||type==='chargeEnd'||type==='reloadStop'||type==='reload'||type==='charge'||type==='spin'){if(type==='chargeEnd')LO.charge=0;return true}
  if(LO.sword||!LO.M)return type!=='swing'&&type!=='parry'&&type!=='shot'&&type!=='cannon'?true:false;
  if(type==='shot'){const S=LO.st,k=(a&&a.kick!==undefined?a.kick:S.kickVm)||1;LO.shot=0;A.shotT=0;
    const tw=LO.M.sock.muzzle2&&(LO.alt^=1);A.flashOn=tw?LO.M.sock.muzzle2:LO.M.sock.muzzle;A.flashT=S.flash===false||S.quiet?9:0;A.flashS=S.cls==='sg'||S.cls==='af'?1.35:S.cls==='pistol'?1:1.15;
    const ads=1-.45*sst(0,1,LO.ads);A.gk.v[3]+=(6+Math.random()*1.5)*k*ads;A.gk.v[2]+=.55*k;A.gk.v[4]+=(Math.random()-.5)*1.2*k;A.gk.v[5]+=(Math.random()-.5)*1.8*k;A.rig.v[3]+=.35*k;
    LO.heat+=S.id==='furnace'?.045:.06;if(S.id==='mallet6'||S.id==='cudgel')LO.cylTo+=TAU/6;return true}
  if(type==='dry'){LO.dry=0;return true}
  if(type==='bolt'){LO.bolt={t:0,dur:Math.max(.2,(a&&a.dur)||LO.st.boltT||.6),pump:!!(a&&a.pump)};return true}
  if(type==='shell')return true;
  return false}
vm.equip=function(st){if(!H||!A||!st)return;initLO();loSwitch(st)};
vm.prebuild=function(list){const L=(list||[]).filter(s=>s&&!isSword(s)&&s.id!=='ember12');return WB.arsenal?WB.arsenal.prebuild(L):{done:true}};
vm.release=function(keep){if(!WB.arsenal)return 0;const ks=(keep||[]).map(k=>typeof k==='string'?k:k.id);if(LO.st)ks.push(LO.st.id);if(LO.sw)ks.push(LO.sw.to.id);return WB.arsenal.release(ks)};
vm.muzzle=function(){if(!H)return null;if(!LO.on||!lvGet())return H.gunMuz;if(LO.sword)return LO.tip;const M=LO.M;if(!M)return H.gunMuz;return M.sock.muzzle2&&LO.alt?M.sock.muzzle2:M.sock.muzzle};
vm.port=function(){if(!H)return null;if(!LO.on||!lvGet())return H.port;if(LO.sword||!LO.M||(LO.st&&LO.st.energy))return null;return LO.M.sock.port||null};
vm.magObj=function(){if(!H)return null;if(!LO.on||!lvGet())return H.mag;if(LO.sword||!LO.M)return null;const S=LO.st;if(S&&(S.rstyle==='shell'||S.rstyle==='tube'||S.rstyle==='cyl'))return null;return LO.M.parts.mag||null};
vm.loState=()=>LO;
vm.emberKit=st=>{if(!H||!WB.arsenal||!WB.arsenal.emberKit)return null;const mp=rootPt(H.gunMuz,H.spinG,new V3());return WB.arsenal.emberKit(st,{f:-mp.z,y:mp.y,r:.0062})};vm.loTune={HOLDP,LAYS,EYE,HSU,HSA,HSC,HGR,mkH,reshow:()=>{if(LO.st)showWeapon(LO.st)}};
// MECHS: swap the first-person frame arms (cannonBuilder contract: returns {spin,pod,caps,cover} built under the arm group)
vm.frameArms=function(typeId,builder){if(!H||!H.armRig)return false;const b=typeId&&builder?builder:(vm.cannonBuilder||buildCannon);
  for(let i=0;i<2;i++){const rg=H.armRig[i],a=rg.a,keep=H.vmuz[i];
    for(const o of[H.rkF[i],H.rkB[i]])if(o&&o.parent)o.parent.remove(o);   // rocket flash cards ride on the pod: keep them
    for(const c of a.children.slice()){if(c===keep)continue;a.remove(c);c.traverse(o=>{if(o.isMesh&&o.geometry)o.geometry.dispose()})}
    const P=b(rg.s,a,MAT,vm.kit);Object.assign(rg,{spin:P.spin,pod:P.pod,caps:P.caps,cover:P.cover,X:P,podZ:P.pod.position.z,kick:0,capState:-1,podKick:0});
    if(H.rkF[i])P.pod.add(H.rkF[i]);if(H.rkB[i])P.pod.add(H.rkB[i])}
  return true};
vm.preview=function(o){return WB.armory&&WB.armory.preview?WB.armory.preview(o):false};

/* ---------------------------------------------------------------- slash ribbon */
const _tb=new V3(),_tt=new V3(),_m4=new M4();
function pushSample(pose){const tr=H.tr;_m4.compose(pose.p,pose.q,_s.set(1,1,1));_tb.set(0,-.004,-(BL0+.3)).applyMatrix4(_m4);_tt.set(0,-.006,-(BL0+BLEN)).applyMatrix4(_m4);
  const i=tr.head;tr.b[i*3]=_tb.x;tr.b[i*3+1]=_tb.y;tr.b[i*3+2]=_tb.z;tr.t[i*3]=_tt.x;tr.t[i*3+1]=_tt.y;tr.t[i*3+2]=_tt.z;tr.age[i]=0;tr.head=(i+1)%tr.N;tr.count=Math.min(tr.N,tr.count+1)}
const _sp=new Pose();
function addTrail(sw,dt){ // sample the analytic swing between the last and current time: smooth arcs at any frame rate
  if(sw.type==='P')return;const t1=sw.t,t0=sw.lastT===undefined?Math.max(0,t1-dt):sw.lastT;sw.lastT=t1;
  if(t1<=t0+1e-6||t1<TA*.6||t0>TC+.02)return;   // held (hitstop, lunge wind-up) or out of the cutting window: no degenerate samples
  const n=Math.max(1,Math.min(8,Math.ceil((t1-t0)/.006)));
  for(let k=1;k<=n;k++){const tt=t0+(t1-t0)*k/n;swingPose(_sp,sw,tt);pushSample(_sp);H.tr.age[(H.tr.head+H.tr.N-1)%H.tr.N]=(t1-tt)}}
function fillTrail(sw){const tr=H.tr;tr.count=0;for(let k=0;k<=10;k++){const tt=TA*.6+(TCON-TA*.6)*k/10;swingPose(_sp,sw,tt);pushSample(_sp);tr.age[(tr.head+tr.N-1)%tr.N]=(TCON-tt)*.4}sw.lastT=TCON}
function ageTrail(dt){const a=H.tr.age;for(let i=0;i<a.length;i++)a[i]+=dt}
const LIFE=.12,CORE=.93,SLEN=.7;
const _eyeM=new M4(),_eye=new V3();
function updTrail(dt,C){const tr=H.tr,N=tr.N,T=tr.t,B=tr.b;
  const pos=H.trail.geometry.attributes.position.array,col=H.trail.geometry.attributes.color.array;
  let n=0;const hot=C.trailHot,hh=A.heat;
  // the texture carries the profile (faint fill, soft hot core); vertex colour = HDR gain x fade, cooler cast when the blade is cold
  const k=2.4+1.1*hh+.6*hot,cr=k,cg=k*lerp(.95,.85,hh),cb=k*lerp(1.2,.7,hh);
  // the eye in ribbon space (trail lives under armR = rig x blade group; vroot sits on the camera): fades the ribbon when seen edge-on
  if(tr.count){H.rig.updateMatrix();H.blade.updateMatrix();_eyeM.multiplyMatrices(H.rig.matrix,H.blade.matrix).invert();_eye.set(0,0,0).applyMatrix4(_eyeM)}
  // tip travel from the newest sample backwards: the crescent only spans the last SLEN metres of tip path (~40 deg behind the blade),
  // so it hugs the blade and leaves the screen with it instead of drawing the whole swing across the view
  const L=tr.len;for(let kk=0,acc=0,p=-1;kk<tr.count;kk++){const i=(tr.head-1-kk+N*2)%N;if(p>=0)acc+=Math.hypot(T[i*3]-T[p*3],T[i*3+1]-T[p*3+1],T[i*3+2]-T[p*3+2]);L[i]=acc;p=i}
  for(let kk=tr.count-1;kk>=0;kk--){const i=(tr.head-1-kk+N*2)%N;const a=tr.age[i],s=L[i]/SLEN;if(a>=LIFE||s>=1)continue;
    const u=a/LIFE,f=(1-u)*(1-u)*(1-u)*(1-s)*Math.sqrt(1-s),w=Math.min(Math.pow(1-u,.85),Math.pow(1-s,.6));
    const bx=B[i*3],by=B[i*3+1],bz=B[i*3+2],tx=T[i*3],ty=T[i*3+1],tz=T[i*3+2];
    // facing: ribbon normal (blade x tip motion) against the view ray through the sample's middle
    const j=kk>0?(i+1)%N:(i+N-1)%N,mx=T[j*3]-tx,my=T[j*3+1]-ty,mz=T[j*3+2]-tz,rx=tx-bx,ry=ty-by,rz=tz-bz;
    const nx=ry*mz-rz*my,ny=rz*mx-rx*mz,nz=rx*my-ry*mx,vx=(bx+tx)*.5-_eye.x,vy=(by+ty)*.5-_eye.y,vz=(bz+tz)*.5-_eye.z;
    const nn=Math.hypot(nx,ny,nz)*Math.hypot(vx,vy,vz),face=nn>1e-9?Math.abs(nx*vx+ny*vy+nz*vz)/nn:1,g=f*sst(.06,.3,face);
    // crescent: both edges close in on the hot-core line as the sample ages, so the tail tapers to nothing (no lingering hairline)
    const cx=lerp(bx,tx,CORE),cy=lerp(by,ty,CORE),cz=lerp(bz,tz,CORE);
    pos[n*6]=cx+(bx-cx)*w;pos[n*6+1]=cy+(by-cy)*w;pos[n*6+2]=cz+(bz-cz)*w;pos[n*6+3]=cx+(tx-cx)*w;pos[n*6+4]=cy+(ty-cy)*w;pos[n*6+5]=cz+(tz-cz)*w;
    col[n*6]=col[n*6+3]=cr*g;col[n*6+1]=col[n*6+4]=cg*g;col[n*6+2]=col[n*6+5]=cb*g;n++}
  if(n>=2){H.trail.visible=true;H.trail.geometry.setDrawRange(0,(n-1)*6);H.trail.geometry.attributes.position.needsUpdate=true;H.trail.geometry.attributes.color.needsUpdate=true}else H.trail.visible=false}

/* ---------------------------------------------------------------- cockpit */
function updCockpit(dt,rd,C){
  const F=C.frame,ck=A.ck;if(!F)return;
  // footfalls: the frame's gait phase crosses zero -> heavy jolt
  const ph=F.ph,sp=Math.hypot(F.vel.x,F.vel.z);
  if(Math.floor(ph/PI)!==Math.floor(A.prev.fph/PI)&&sp>1&&F.ground){ck.v[1]-=.35;ck.v[3]-=.5;ck.v[5]+=(Math.floor(ph/PI)%2?1:-1)*.35}
  A.prev.fph=ph;
  const firing=C.spinV>20;
  ck.t[0]=0;ck.t[1]=clamp(-F.vel.y*.002,-.03,.03);ck.t[2]=0;ck.t[3]=clamp(-F.vel.y*.004,-.05,.05);ck.t[4]=0;ck.t[5]=0;
  ck.step(dt);
  const sh=C.shake*C.S.shake,j=(F.jetOn?.004:0)+(firing?.0025:0)+sh*.01;
  const jx=(Math.random()-.5)*j,jy=(Math.random()-.5)*j;
  H.arms.position.set(ck.x[0]+jx+A.sway.x[0],ck.x[1]+jy+A.sway.x[1],ck.x[2]);H.arms.rotation.set(ck.x[3]+A.sway.x[3]*.5,ck.x[4]+A.sway.x[4]*.5,ck.x[5]+A.sway.x[5]*.4,'YXZ');
  // canopy frame hugs the screen edges for any aspect ratio
  const asp=VC.aspect,k=asp/1.3333,ds=Math.min(1,.5+.5*k);H.cockShell.scale.set(k,1,1);for(const d of H.disp){d.position.x=d.userData.bx*k;d.scale.setScalar(ds)}   // narrow: displays shrink with the squeezed canopy instead of being cut off
  // cannons: spin, per-shot recoil, heat
  const ready=F.rocketCD<=0&&C.salvo<=0,fr=clamp(1-F.rocketCD/5,0,1);
  const R=A.rk;if(C.salvo<A.prev.salvo&&R.n===R.seen){const i=C.salvo%2;fireTube(i,TORD[R.ix[i]++%6])}   // fallback when the hooks do not call WB.vm.launch
  R.seen=R.n;A.prev.salvo=C.salvo;
  for(let i=0;i<2;i++){const rg=H.armRig[i];rg.spin.rotation.z+=C.spinV*dt*rg.s;rg.kick=Math.max(0,rg.kick-dt*14);
    rg.a.position.set(rg.s*.6,-.6,-.95+rg.kick*.05);rg.spin.position.z=-.55+rg.kick*.03;
    R.t[i]=Math.min(9,R.t[i]+dt);
    // the cover stays up from 'ready' until the salvo has cleared the tubes
    rg.cover.rotation.x+=((ready||C.salvo>0||R.t[i]<.35?-1.52:0)-rg.cover.rotation.x)*Math.min(1,dt*7);
    rg.podKick=Math.max(0,rg.podKick-dt*9);rg.pod.position.z=rg.podZ+rg.podKick*rg.podKick*.018;
    // reload: emptied tubes re-seat one by one as the pods recharge (all at once when ready)
    const q=R.q[i],X=rg.X;
    if(q.length&&(ready||(C.salvo<=0&&fr>=(R.done[i]+1)/(R.fired[i]+1)))){const k=q.shift();R.done[i]++;R.loaded[i][k]=1;R.rl[i][k]=1;rg.capState=-2;if(X&&X.reloadTube)X.reloadTube(k)}
    if(X&&X.tickTubes)X.tickTubes(dt,rg.s);
    // readiness rings: lit = loaded; white-hot flash on launch, cyan blink on reload
    let fx=false;const rf=R.rf[i],rl=R.rl[i];for(let c=0;c<6;c++)if(rf[c]>0||rl[c]>0){fx=true;rf[c]=Math.max(0,rf[c]-dt*5);rl[c]=Math.max(0,rl[c]-dt*4)}
    if(fx||rg.capState!==1){rg.capState=fx?-2:1;const ca=rg.caps.geometry.attributes.color,per=ca.count/6;
      for(let c=0;c<6;c++){const on=R.loaded[i][c],f=rf[c],l=rl[c],r=(on?4:.25)+f*7+l*.8,g=(on?1.5:.06)+f*5+l*2.8,b=(on?.35:.04)+f*2.2+l*3.4;for(let v=0;v<per;v++)ca.setXYZ(c*per+v,r,g,b)}ca.needsUpdate=true}
    // launch flashes at the firing tube: mouth flame (forward) and back-blast (toward the pilot); the muzzle light jumps to the breech
    const rt=R.t[i],k=R.tube[i],ff=H.rkF[i],fb=H.rkB[i],on=C.st==='play'&&X&&X.tubes;
    if(on&&rt<.075){const u=rt/.075;ff.visible=true;ff.position.copy(X.tubes.front[k].position);ff.scale.setScalar((.8+.9*u)*(.9+.2*Math.random()));ff.rotation.z=Math.random()*TAU;ff.userData.m[0].opacity=ff.userData.m[1].opacity=1-u*u}else ff.visible=false;
    if(on&&rt<.11){const u=rt/.11;fb.visible=true;fb.position.copy(X.tubes.rear[k].position);fb.scale.setScalar((.7+1.1*u)*(.9+.2*Math.random()));fb.rotation.z=Math.random()*TAU;fb.userData.m[0].opacity=fb.userData.m[1].opacity=1-u;
      const li=(1-u)*5.5;if(li>H.lights.ml.intensity){H.lights.ml.intensity=li;X.tubes.rear[k].getWorldPosition(H.lights.ml.position)}}else fb.visible=false}
  // belt feed: the rounds advance with the barrel spin (7.7 rounds/s per gun at full spin = the fire rate), with a tug per round and a
  // sway on the free span that grows with the spin and jolts on each shot
  const sp01=clamp(C.spinV/40,0,1);
  for(let i=0;i<2;i++){const X=H.armRig[i].X;if(!X||!X.belt)continue;const b=X.belt,u=b.u;
    A.beltAcc[i]=(A.beltAcc[i]+dt*sp01*7.7)%b.nb;const f=A.beltAcc[i]%1;u.uOff.value=(Math.floor(A.beltAcc[i])+f-.127*Math.sin(TAU*f))*b.pitch;
    A.beltKick[i]*=Math.exp(-dt*10);u.uJig.value=.0018*sp01+A.beltKick[i];u.uT.value=A.t}
  H.heatMat.emissiveIntensity=C.mheat*3.2;
  // cockpit displays (12 Hz)
  A.dispT-=rd;if(A.dispT<=0){A.dispT=1/12;drawDisplays(C,F)}}

/* ---------------------------------------------------------------- cockpit fx simulation (vscene root = eye-centred, world-oriented) */
const _ev=new V3(),_es=new V3();
function updCockFx(dt,C){const F=C.frame;_ev.set(0,0,0);if(F&&F.vel)_ev.copy(F.vel);
  const S=H.smoke;if(S.m.visible){let n=0;const P=S.iP.array,Q=S.iA.array;
    for(const q of S.ps){if(q.t>=q.life)continue;q.t+=dt;if(q.t>=q.life)continue;const u=q.t/q.life;
      q.v.multiplyScalar(Math.exp(-dt*2.4));q.v.y+=.3*dt;q.p.addScaledVector(q.v,dt).addScaledVector(_ev,-dt);q.r+=q.vr*dt;
      const d=q.p.length(),a=q.a*Math.pow(1-u,1.4)*Math.min(1,q.t/.03)*clamp((d-.3)/.45,0,1);
      P[n*3]=q.p.x;P[n*3+1]=q.p.y;P[n*3+2]=q.p.z;Q[n*4]=q.s0+(q.s1-q.s0)*(1-(1-u)*(1-u));Q[n*4+1]=a;Q[n*4+2]=q.r;Q[n*4+3]=q.hot*Math.max(0,1-q.t/.06);n++}
    S.ig.instanceCount=n;S.live=n;if(n){S.iP.needsUpdate=S.iA.needsUpdate=true}else S.m.visible=false}
  const E=H.ejecta;if(E.im.visible){let n=0;
    for(let i=0;i<E.N;i++){const q=E.ps[i];if(q.t>=q.life)continue;q.t+=dt;
      if(q.t>=q.life){_cm.makeScale(0,0,0);E.im.setMatrixAt(i,_cm);continue}n++;
      q.v.y-=9.8*dt;q.p.addScaledVector(q.v,dt).addScaledVector(_ev,-dt);_q2.setFromEuler(eu.set(q.w.x*dt,q.w.y*dt,q.w.z*dt));q.q.multiply(_q2);
      const k=Math.min(1,(q.life-q.t)/.1);if(i%2)_es.set(1.05*k,.3*k,.5*k);else _es.set(k,k,k);_cm.compose(q.p,q.q,_es);E.im.setMatrixAt(i,_cm)}
    E.im.instanceMatrix.needsUpdate=true;E.live=n;if(!n)E.im.visible=false}}
function clearCockFx(){const S=H.smoke;for(const q of S.ps)q.t=q.life=0;S.ig.instanceCount=0;S.live=0;S.m.visible=false;
  const E=H.ejecta;_cm.makeScale(0,0,0);for(let i=0;i<E.N;i++){E.ps[i].t=E.ps[i].life=0;E.im.setMatrixAt(i,_cm)}E.im.instanceMatrix.needsUpdate=true;E.live=0;E.im.visible=false;
  for(let i=0;i<2;i++){if(H.rkF)H.rkF[i].visible=H.rkB[i].visible=false}}
const COMPASS=['N','NE','E','SE','S','SW','W','NW'];
function dPanel(x,px,py,w,h){x.fillStyle='rgba(6,10,16,.82)';x.fillRect(px,py,w,h);x.strokeStyle='rgba(127,230,255,.45)';x.lineWidth=2;x.strokeRect(px+2,py+2,w-4,h-4)}
function drawDisplays(C,F){const x=H.dispCv.getContext('2d'),W=512,Hh=256;x.clearRect(0,0,W,Hh);
  const cyan='#7fe6ff',org='#ff8a3a',hot='#ff4a2e';
  x.font='bold 16px "Chakra Petch", monospace';x.textBaseline='top';
  // left: weapons
  const ft=F.ft&&F.ft.weapon?F.ft:null;   // typed frame (js/frames.js): its weapon / ability names and the ability cooldown
  dPanel(x,0,0,256,128);x.fillStyle=cyan;x.fillText('ARMS // '+(ft?String(ft.weapon.name).toUpperCase().slice(0,16):'TWIN ROTARY'),12,10);
  const ht=C.mheat;x.fillStyle='rgba(127,230,255,.15)';x.fillRect(12,40,232,16);x.fillStyle=ht>.75?hot:ht>.4?org:cyan;x.fillRect(12,40,232*ht,16);
  x.fillStyle='#e6fbff';x.fillText('HEAT '+Math.round(ht*100)+'%',12,62);
  const ab=ft&&ft.ability,abN=ab?String(ab.name).toUpperCase().split(' ')[0].slice(0,9):'PODS';
  const ready=ab?!(F.abCD>0):F.rocketCD<=0&&C.salvo<=0,fr=ab?clamp(1-(F.abCD||0)/Math.max(.1,+ab.cd||1),0,1):clamp(1-F.rocketCD/5,0,1);
  for(let i=0;i<6;i++){x.fillStyle=ready||i<fr*6?org:'rgba(255,138,58,.15)';x.fillRect(12+i*38,92,30,18)}
  x.fillStyle=ready?org:'rgba(230,251,255,.6)';x.fillText(ready?abN+' READY':abN+' '+Math.round(fr*100)+'%',140,62);
  // right: mobility
  dPanel(x,256,0,256,128);x.fillStyle=cyan;x.fillText('MOBILITY // JET',268,10);
  const fu=F.jetCool>0?0:clamp(F.fuel/Math.max(1,C.jetMax),0,1);x.fillStyle='rgba(127,230,255,.15)';x.fillRect(268,40,232,16);x.fillStyle=F.jetCool>0?hot:cyan;x.fillRect(268,40,232*(F.jetCool>0?1-F.jetCool/15:fu),16);
  x.fillStyle='#e6fbff';x.fillText(F.jetCool>0?'COOLING '+F.jetCool.toFixed(1)+'s':'FUEL '+Math.round(fu*100)+'%',268,62);
  const hp=clamp(F.hp/F.max,0,1);x.fillStyle=hp<.3?hot:cyan;x.fillText('HULL '+Math.round(hp*100)+'%',268,92);x.fillStyle='rgba(127,230,255,.15)';x.fillRect(380,94,120,12);x.fillStyle=hp<.3?hot:cyan;x.fillRect(380,94,120*hp,12);
  // top strip: heading tape
  x.fillStyle='rgba(6,10,16,.7)';x.fillRect(0,192,512,64);x.strokeStyle='rgba(127,230,255,.6)';x.fillStyle=cyan;x.font='bold 14px "Chakra Petch", monospace';x.textBaseline='middle';x.textAlign='center';
  const hd=((-C.yaw*180/PI)%360+360)%360;for(let d=-60;d<=60;d+=5){const a=Math.round(hd/5)*5+d,px=256+(a-hd)*4;if(px<4||px>508)continue;const aa=((a%360)+360)%360;x.fillRect(px-1,200,2,aa%15===0?14:7);
    if(aa%45===0)x.fillText(COMPASS[aa/45],px,232)}
  x.fillStyle=org;x.beginPath();x.moveTo(256,198);x.lineTo(250,190);x.lineTo(262,190);x.fill();x.textAlign='left';x.textBaseline='top';
  H.dispTx.needsUpdate=true}

/* ---------------------------------------------------------------- world casings */
const _cq=new Q4(),_cm=new M4(),_cs=new V3(1,1,1);
vm.spawnCase=function(p,v){const c=H.cases,o=c.cs[c.next];c.next=(c.next+1)%c.N;o.p.copy(p);o.v.copy(v);o.w.set((Math.random()-.5)*40,(Math.random()-.5)*40,(Math.random()-.5)*40);o.q.set(0,0,0,1);o.t=0;o.life=1.6};
let groundFn=null;vm.setGround=f=>{groundFn=f};
function updCases(dt){const c=H.cases;if(!c.im.parent)return;let n=0;
  for(const o of c.cs){if(o.t>o.life)continue;o.t+=dt;if(dt>0){o.v.y-=22*dt;o.p.addScaledVector(o.v,dt);const gy=groundFn?groundFn(o.p.x,o.p.z):0;
      if(o.p.y<gy+.006){o.p.y=gy+.006;o.v.y*=-.35;o.v.x*=.55;o.v.z*=.55;o.w.multiplyScalar(.5)}
      _cq.setFromEuler(eu.set(o.w.x*dt,o.w.y*dt,o.w.z*dt));o.q.multiply(_cq)}
    const sc=o.t>o.life-.3?Math.max(.001,(o.life-o.t)/.3):1;_cs.set(sc,sc,sc);_cm.compose(o.p,o.q,_cs);c.im.setMatrixAt(n++,_cm)}
  c.im.count=n;c.im.instanceMatrix.needsUpdate=true}
function clearCases(){if(!H)return;for(const o of H.cases.cs)o.t=99;H.cases.im.count=0}
vm.addCasesTo=function(scene){scene.add(H.cases.im);
  // The dropped magazine (magWorld) reuses the viewmodel materials, which need their own shader variant for the world scene's
  // lights + fog. Park an empty-draw-range twin in the world scene: the renderer compiles it with the first world frame (menu)
  // and never issues a draw call for it, so the first reload does not stall on a shader compile mid-game.
  if(!H.magWarm){const s=H.magGeo.g,g=new THREE.BufferGeometry();for(const k in s.attributes)g.setAttribute(k,s.attributes[k]);
    for(const gr of s.groups)g.addGroup(gr.start,gr.count,gr.materialIndex);g.setDrawRange(0,0);g.boundingSphere=s.boundingSphere;
    H.magWarm=new THREE.Mesh(g,H.magGeo.keys.map(k=>MAT.st[k]));H.magWarm.frustumCulled=false;H.magWarm.name='vm-mag-shader-warm'}
  scene.add(H.magWarm)};
})();
