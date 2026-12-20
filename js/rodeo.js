/* js/rodeo.js — WB.rodeo: mech takedowns ("rodeo").
   Get onto the back of an enemy mech (from the air, off a wallrun, or by grappling it), press E (a grapple hit latches by itself) and
   rip its spine cables out: the mech dies at the tear, you spring off backward and up.
   - Every mech / frame carries a spine access panel (armoured junction box + four glowing cable loops) parented to its torso bone:
     one draw call each, one shared program (warmed at load), no shadow pass.
   - The takedown: the pilot rides the torso (position follows the bone with a damped sway, look kept in a soft cone toward the
     panel), the real first-person arm rig reaches, braces and tears (WB.vm.override, IK on the vm arm bones), the cables are a
     verlet rope bundle that stretches, snaps, is held and then flails from the hull, the hatch blows open, sparks + coolant + arcs
     through WB.fx, synth + game sfx.
   - Multiplayer (other pilots' frames) through WB.mp when it is there (feature-detected every frame).
   Game integration: dev/rodeo.hooks (G = live getters/setters + game functions, see RD.init). */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const V3=THREE.Vector3,Q4=THREE.Quaternion,M4=THREE.Matrix4,PI=Math.PI,TAU=PI*2;
const clamp=(v,a,b)=>v<a?a:v>b?b:v,lerp=(a,b,t)=>a+(b-a)*t;
const sst=(a,b,x)=>{let t=(x-a)/(b-a);t=t<0?0:t>1?1:t;return t*t*(3-2*t)};
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const rnd=(a,b)=>a+Math.random()*(b-a);
const RD=WB.rodeo={};

/* ------------------------------------------------------------------------------------------------ tuning */
// takedown timeline (s from the latch): stow weapons, reach, close the fist, heave, TEAR (kill), spring off, hands back
const TL={mount:.2,grip:.38,heave:.42,tear:.72,launch:.86};
const RANGE=3.6;          // E prompt: pilot chest to the cable bundle (m)
// panel placement per model (model space, bind pose): centre of the junction box's rear face on the hull + outward normal
// hw13 = js/enemies.js enemy mech ("HW-13 Bulwark"), stock = js/actors.js buildMech (the player's frame, and the enemy mech without enemies.js)
const PLACE={hw13:{c:[.35,5.33,1.28],n:[0,.689,.725]},stock:{c:[0,5.59,1.29],n:[0,.7,.7]}};
const TORSO0=new V3(0,3.75,.05);   // torso bone rest position (MECH_DEFS)
// panel-local frame: origin = centre of the box's rear face, +Z out of the hull, +Y up the slope, +X to the mech's right
const CX=[-.24,-.08,.08,.24],CJ=[.012,-.014,.006,-.006];
const L_GRAB=new V3(0,.66,-.17);   // where the right fist closes (loop apexes)
const L_BRACE=new V3(-.6,.36,-.2); // left palm on the deck beside the loops
const L_EYE=new V3(.05,.35,.85);   // rider eye: crouched on the top edge of the back, over the box
const L_LOOK=new V3(0,.32,-.1);    // the view is drawn toward this (box face + loops)
const L_HINGE=new V3(0,-.23,0);
const NR=16,NC=4,RS=8;             // rope points per cable, cables, ring sides
const UP=new V3(0,1,0),ONE=new V3(1,1,1);

let G=null,scene=null,camera=null,vcam=null,FX=null,VMH=null,MATS=null,SET=null,ready=false;
const TYPE={};   // hw13 / stock: {pm (panel->torso M4), pos, quat}

/* ------------------------------------------------------------------------------------------------ material */
// MeshStandard + vertex colour + per-vertex glow (aGlow) scaled by a per-material uniform (live pulse / dying flicker / dead)
function PATCH(sh){sh.uniforms.uGlowK=this.userData.k;
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nattribute float aGlow;\nvarying float vGlow;').replace('#include <begin_vertex>','#include <begin_vertex>\n\tvGlow=aGlow;');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying float vGlow;\nuniform float uGlowK;').replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n\ttotalEmissiveRadiance+=vColor.rgb*vGlow*uGlowK;')}
function KEY(){return 'wb-rodeo-1'}
function mkMat(k){const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.46,metalness:.55});m.userData.k={value:k};m.onBeforeCompile=PATCH;m.customProgramCacheKey=KEY;m.name='rodeo';return m}

/* ------------------------------------------------------------------------------------------------ geometry */
const _m=new M4(),_q=new Q4(),_e=new THREE.Euler(),_s=new V3(),_p=new V3();
const lin=h=>new THREE.Color(h).convertSRGBToLinear();
function part(list,g,o){const n=g.attributes.position.count,col=new Float32Array(n*3),gl=new Float32Array(n),c=o.c;
  for(let i=0;i<n;i++){col[i*3]=c.r;col[i*3+1]=c.g;col[i*3+2]=c.b;gl[i]=o.k||0}
  if(o.fn)o.fn(g,col,gl);
  g.setAttribute('color',new THREE.BufferAttribute(col,3));g.setAttribute('aGlow',new THREE.BufferAttribute(gl,1));
  if(g.index)g=g.toNonIndexed();
  if(!g.attributes.uv)g.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(g.attributes.position.count*2),2));
  if(!g.attributes.normal)g.computeVertexNormals();
  for(const k of Object.keys(g.attributes))if(k!=='position'&&k!=='normal'&&k!=='uv'&&k!=='color'&&k!=='aGlow')g.deleteAttribute(k);
  g.clearGroups();
  const r=o.r||[0,0,0];_e.set(r[0],r[1],r[2]);_q.setFromEuler(_e);_p.fromArray(o.p||[0,0,0]);_s.fromArray(o.s||[1,1,1]);_m.compose(_p,_q,_s);g.applyMatrix4(_m);
  if(o.m)g.applyMatrix4(o.m);list.push(g);return g}
function merge(list){const g=THREE.BufferGeometryUtils.mergeBufferGeometries(list,false);g.computeBoundingSphere();g.computeBoundingBox();return g}
function cablePts(i){const x=CX[i],j=CJ[i];
  return[[x,.3,-.07],[x,.43,-.05],[x,.61,-.1+j],[x,.71+j,-.19],[x,.67,-.3],[x,.58,-.38],[x,.5,-.425]].map(a=>new V3(a[0],a[1],a[2]))}
const ROPE_REST=[];   // per cable: NR rest points (panel-local) sampled from the same curve as the static tube
function band(u,i){return sst(.55,.86,.5+.5*Math.sin(u*TAU*4.5+i*1.7))*sst(.04,.12,u)*(1-sst(.88,.96,u))}
function buildSet(pal){
  const C={body:lin(pal.body),dark:lin(pal.dark),acc:lin(pal.acc),glow:lin(pal.glow),steel:lin(0x6c6a74),haz:lin(0xe0a428),blk:lin(0x141218),rub:lin(0x1c191e)};
  const RBX=(w,h,d,r)=>new THREE.RoundedBoxGeometry(w,h,d,2,r||.012),BX=(w,h,d)=>new THREE.BoxGeometry(w,h,d),CY=(a,b,h,s)=>new THREE.CylinderGeometry(a,b,h,s||12);
  const body=[],door=[],cab=[];
  // junction box: a frame round the bay (the hatch covers the opening), accent rim, hazard band, bolts
  part(body,RBX(.92,.12,.32,.022),{p:[0,.25,-.16],c:C.body});
  part(body,RBX(.92,.09,.32,.022),{p:[0,-.27,-.16],c:C.body});
  for(const s of[-1,1])part(body,RBX(.13,.46,.32,.022),{p:[s*.395,-.02,-.16],c:C.body});
  part(body,BX(.88,.02,.012),{p:[0,.296,.003],c:C.acc});
  for(const s of[-1,1])part(body,BX(.022,.5,.012),{p:[s*.452,-.02,.003],c:C.acc});
  part(body,BX(.8,.05,.006),{p:[0,-.27,.004],c:C.blk});
  {const sh=new THREE.Shape();sh.moveTo(-.03,-.024);sh.lineTo(.0,-.024);sh.lineTo(.03,.024);sh.lineTo(0,.024);sh.closePath();
    for(let i=0;i<9;i++)part(body,new THREE.ExtrudeGeometry(sh,{depth:.006,bevelEnabled:false}),{p:[-.36+i*.09,-.27,.005],c:C.haz})}
  for(const[x,y]of[[-.42,.27],[.42,.27],[-.42,-.27],[.42,-.27],[-.15,.27],[.15,.27]])part(body,CY(.012,.012,.014,8),{p:[x,y,.007],r:[PI/2,0,0],c:C.steel});
  // bay (seen when the hatch is open): dark walls, glowing power core behind divider slats, coolant pipes
  part(body,BX(.68,.44,.02),{p:[0,-.02,-.18],c:C.dark});
  part(body,BX(.48,.22,.02),{p:[0,-.03,-.165],c:C.glow,k:3.2});
  for(let i=0;i<7;i++)part(body,BX(.014,.24,.03),{p:[-.24+i*.08,-.03,-.15],c:C.dark});
  for(const y of[.13,-.18])part(body,CY(.022,.022,.66,10),{p:[0,y,-.12],r:[0,0,PI/2],c:C.steel});
  // cable glands on the box top and deck sockets where the loops plug back into the spine
  for(let i=0;i<4;i++){const x=CX[i];
    part(body,CY(.058,.064,.05,14),{p:[x,.325,-.075],c:C.dark});part(body,CY(.05,.05,.012,14),{p:[x,.352,-.075],c:C.steel});
    part(body,CY(.06,.068,.07,14),{p:[x,.535,-.41],r:[.76,0,0],c:C.dark});part(body,CY(.052,.052,.012,14),{p:[x,.565,-.383],r:[.76,0,0],c:C.steel})}
  part(body,RBX(.66,.08,.22,.02),{p:[0,.56,-.46],r:[.76,0,0],c:C.body});   // socket rail
  // hatch (door-local: hinge line at the origin, plate rises +Y): armour plate, warning vents, status lamp, handles, hinge barrels
  part(door,RBX(.66,.42,.035,.01),{p:[0,.21,.0175],c:C.body});
  for(let i=0;i<4;i++)part(door,BX(.4,.014,.008),{p:[-.07,.11+i*.055,.037],c:C.glow,k:.9});
  part(door,BX(.06,.03,.012),{p:[.24,.36,.038],c:C.glow,k:6});
  part(door,BX(.62,.012,.006),{p:[0,.405,.036],c:C.acc});
  for(const s of[-1,1]){part(door,BX(.13,.018,.02),{p:[s*.19,.31,.06],c:C.steel});for(const d of[-1,1])part(door,BX(.014,.014,.03),{p:[s*.19+d*.055,.31,.046],c:C.steel});
    part(door,CY(.019,.019,.16,10),{p:[s*.2,0,.012],r:[0,0,PI/2],c:C.steel})}
  // cable loops: dark rubber sheath with glowing power bands, steel ferrules at both ends
  for(let i=0;i<4;i++){const crv=new THREE.CatmullRomCurve3(cablePts(i));
    if(!ROPE_REST[i])ROPE_REST[i]=crv.getSpacedPoints(NR-1);
    const tg=new THREE.TubeGeometry(crv,30,.038,8,false);
    part(cab,tg,{c:C.rub,fn:(g,col,gl)=>{const n=g.attributes.position.count;for(let v=0;v<n;v++){const u=Math.floor(v/9)/30,b=band(u,i),f=u<.05||u>.95;
      const cc=f?C.steel:C.rub;col[v*3]=lerp(cc.r,C.glow.r,b);col[v*3+1]=lerp(cc.g,C.glow.g,b);col[v*3+2]=lerp(cc.b,C.glow.b,b);gl[v]=b*2.6+(f?0:.05)}}})}
  _m.makeTranslation(L_HINGE.x,L_HINGE.y,L_HINGE.z);
  const doorG=merge(door),doorFull=doorG.clone().applyMatrix4(_m);
  const bodyG=merge(body),cabG=merge(cab);
  const full=merge([bodyG.clone(),doorFull,cabG]);
  return{full,body:bodyG,door:doorG,C}}

/* ------------------------------------------------------------------------------------------------ rope (torn cables) */
const ROPE={on:false,mesh:null,geo:null,P:new Float32Array(NC*NR*3),Q:new Float32Array(NC*NR*3),rest:new Float32Array(NC),
  pinB:true,pinH:false,t:0,life:0,kick:0,spark:0,C:null,hx:new V3(),hy:new V3()};
function buildRope(){const nv=NC*NR*RS,g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(nv*3),3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(nv*3),3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color',new THREE.BufferAttribute(new Float32Array(nv*3),3));g.setAttribute('aGlow',new THREE.BufferAttribute(new Float32Array(nv),1));
  g.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(nv*2),2));
  const idx=[];for(let c=0;c<NC;c++)for(let r=0;r<NR-1;r++)for(let s=0;s<RS;s++){const b=c*NR*RS,a0=b+r*RS+s,a1=b+r*RS+(s+1)%RS,b0=a0+RS,b1=a1+RS;idx.push(a0,b0,a1,a1,b0,b1)}
  // end caps
  for(let c=0;c<NC;c++)for(const r of[0,NR-1]){const b=c*NR*RS+r*RS;for(let s=1;s<RS-1;s++)r?idx.push(b,b+s,b+s+1):idx.push(b,b+s+1,b+s)}
  g.setIndex(idx);g.boundingSphere=new THREE.Sphere(new V3(),1e4);
  const m=new THREE.Mesh(g,MATS?MATS.live:undefined);m.frustumCulled=false;m.receiveShadow=true;m.castShadow=false;m.visible=false;m.name='rodeo-rope';
  ROPE.geo=g;ROPE.mesh=m;return m}
function ropeColors(C){const g=ROPE.geo,col=g.attributes.color.array,gl=g.attributes.aGlow.array;
  for(let c=0;c<NC;c++)for(let r=0;r<NR;r++){const u=r/(NR-1),b=band(u,c),f=r===0||r===NR-1||r===NR-2&&false;
    const cc=f?C.steel:C.rub;for(let s=0;s<RS;s++){const v=(c*NR+r)*RS+s;col[v*3]=lerp(cc.r,C.glow.r,b);col[v*3+1]=lerp(cc.g,C.glow.g,b);col[v*3+2]=lerp(cc.b,C.glow.b,b);gl[v]=b*2.6+(f?0:.05)}}
  // torn end: a hot glowing copper tip
  for(let c=0;c<NC;c++){const r=NR-1;for(let s=0;s<RS;s++){const v=(c*NR+r)*RS+s;col[v*3]=C.glow.r;col[v*3+1]=C.glow.g;col[v*3+2]=C.glow.b;gl[v]=1.6}}
  g.attributes.color.needsUpdate=g.attributes.aGlow.needsUpdate=true;ROPE.C=C}
const _t=new V3(),_n=new V3(),_b=new V3(),_c=new V3(),_ref=new V3();
function ropeWrite(){const g=ROPE.geo,pa=g.attributes.position.array,na=g.attributes.normal.array,P=ROPE.P;
  for(let c=0;c<NC;c++){const o=c*NR;
    for(let r=0;r<NR;r++){const i=(o+r)*3,i0=(o+Math.max(0,r-1))*3,i1=(o+Math.min(NR-1,r+1))*3;
      _t.set(P[i1]-P[i0],P[i1+1]-P[i0+1],P[i1+2]-P[i0+2]);const L=_t.length()||1;_t.divideScalar(L);
      // parallel transport: carry the ring frame along the rope (no flips or twisting when the rope bends round)
      if(r===0)_n.copy(_ref);_n.addScaledVector(_t,-_n.dot(_t));if(_n.lengthSq()<1e-8)_n.crossVectors(_t,UP);if(_n.lengthSq()<1e-8)_n.set(1,0,0);_n.normalize();_b.crossVectors(_t,_n);
      const rad=r===0?.056:r===NR-1?(ROPE.pinB?.05:.034):r===NR-2&&ROPE.pinB?.05:.038;
      for(let s=0;s<RS;s++){const a=s/RS*TAU,ca=Math.cos(a),sa=Math.sin(a),v=((o+r)*RS+s)*3;
        const nx=_n.x*ca+_b.x*sa,ny=_n.y*ca+_b.y*sa,nz=_n.z*ca+_b.z*sa;
        pa[v]=P[i]+nx*rad;pa[v+1]=P[i+1]+ny*rad;pa[v+2]=P[i+2]+nz*rad;na[v]=nx;na[v+1]=ny;na[v+2]=nz}}}
  g.attributes.position.needsUpdate=g.attributes.normal.needsUpdate=true}
// pinned points: A ends follow the hull, B ends the deck sockets (until torn), the middle follows the fist while it is held
const _a=new V3(),_w=new V3(),_h=new V3();
function ropeSim(dt,pmW,hand){if(dt<=0)return;const P=ROPE.P,Q=ROPE.Q,mid=8,g=-14*dt*dt,damp=Math.pow(.985,dt*120);
  for(let c=0;c<NC;c++){const o=c*NR;
    for(let r=0;r<NR;r++){const i=(o+r)*3;
      if(r===0||(r===NR-1&&ROPE.pinB)){_a.copy(ROPE_REST[c][r]).applyMatrix4(pmW);P[i]=Q[i]=_a.x;P[i+1]=Q[i+1]=_a.y;P[i+2]=Q[i+2]=_a.z;continue}
      if(ROPE.pinH&&r>=mid-1&&r<=mid+1&&hand){const a=(c-1.5)*.024,b=(r-mid)*.034,X=ROPE.hx,Y=ROPE.hy;
        P[i]=Q[i]=hand.x+X.x*a+Y.x*b;P[i+1]=Q[i+1]=hand.y+X.y*a+Y.y*b;P[i+2]=Q[i+2]=hand.z+X.z*a+Y.z*b;continue}
      const vx=(P[i]-Q[i])*damp,vy=(P[i+1]-Q[i+1])*damp,vz=(P[i+2]-Q[i+2])*damp;Q[i]=P[i];Q[i+1]=P[i+1];Q[i+2]=P[i+2];P[i]+=vx;P[i+1]+=vy+g;P[i+2]+=vz}}
  // electric whip: random kicks on the free ends while the power dies
  if(!ROPE.pinB){ROPE.kick-=dt;if(ROPE.kick<=0&&ROPE.t<2.4){ROPE.kick=rnd(.04,.11);const c=Math.floor(Math.random()*NC),i=(c*NR+NR-1)*3,k=.035*(1-ROPE.t/2.6);
    Q[i]-=rnd(-1,1)*k;Q[i+1]-=rnd(-.3,1)*k;Q[i+2]-=rnd(-1,1)*k}}
  for(let it=0;it<8;it++)for(let c=0;c<NC;c++){const o=c*NR,L=ROPE.rest[c];
    for(let r=0;r<NR-1;r++){const i=(o+r)*3,j=i+3;let dx=P[j]-P[i],dy=P[j+1]-P[i+1],dz=P[j+2]-P[i+2];const d=Math.sqrt(dx*dx+dy*dy+dz*dz)||1e-6;
      const lim=ROPE.pinH?L*1.25:L;if(d<=lim&&d>=L*.98)continue;const tgt=d>lim?lim:L*.98,k=(d-tgt)/d*.5;dx*=k;dy*=k;dz*=k;
      const pi=pinned(c,r),pj=pinned(c,r+1);
      if(pi&&pj)continue;if(pi){P[j]-=dx*2;P[j+1]-=dy*2;P[j+2]-=dz*2}else if(pj){P[i]+=dx*2;P[i+1]+=dy*2;P[i+2]+=dz*2}else{P[i]+=dx;P[i+1]+=dy;P[i+2]+=dz;P[j]-=dx;P[j+1]-=dy;P[j+2]-=dz}}}}
function pinned(c,r){return r===0||(r===NR-1&&ROPE.pinB)||(ROPE.pinH&&r>=7&&r<=9)}
function ropeInit(pmW){const P=ROPE.P,Q=ROPE.Q;for(let c=0;c<NC;c++){let L=0;for(let r=0;r<NR;r++){_a.copy(ROPE_REST[c][r]).applyMatrix4(pmW);const i=(c*NR+r)*3;P[i]=Q[i]=_a.x;P[i+1]=Q[i+1]=_a.y;P[i+2]=Q[i+2]=_a.z;
    if(r)L+=ROPE_REST[c][r].distanceTo(ROPE_REST[c][r-1])}ROPE.rest[c]=L/(NR-1)}
  ROPE.pinB=true;ROPE.pinH=false;ROPE.t=0;ROPE.kick=0;ROPE.spark=0;ROPE.on=true;ROPE.mesh.visible=true;ROPE.mesh.material=MATS.live}

/* ------------------------------------------------------------------------------------------------ panels on rigs */
const PANELS=[];let SEEN=0;   // {R, m, key, set, src}  src: enemy object | null (own frame) | remote frame record
const HOLD=new THREE.Group();HOLD.name='rodeo-hold';
let DOOR=null,DOORP=null;   // hatch mesh + its hinge pivot (re-parented onto the victim's torso during a takedown)
function placeKey(R){if(R.rdKey&&TYPE[R.rdKey])return R.rdKey;return R.type==='mech'&&WB.actors&&WB.actors.typeBuilders&&WB.actors.typeBuilders.mech?'hw13':'stock'}
// frame types (js/frames.js): one more spine-panel placement (centre c, outward normal n in bind-pose model space), same math as init
RD.addPlace=function(key,c,n){PLACE[key]={c:c.slice(),n:n.slice()};const N=new V3().fromArray(n).normalize(),x=new V3(1,0,0),y=new V3().crossVectors(N,x).normalize();
  const q=new Q4().setFromRotationMatrix(new M4().makeBasis(x,y,N)),pos=new V3().fromArray(c).sub(TORSO0);TYPE[key]={pos,quat:q,pm:new M4().compose(pos,q,ONE)};return TYPE[key]};
function attach(R,src,set){const key=placeKey(R),T=TYPE[key],m=new THREE.Mesh(set.full,MATS.live);m.position.copy(T.pos);m.quaternion.copy(T.quat);
  m.castShadow=false;m.receiveShadow=true;m.name='rodeo-panel';R.b.torso.add(m);R.rdPanel=m;const o={R,m,key,set,src,seen:SEEN};m.userData.o=o;PANELS.push(o);return m}
const _pm=new M4();
function panelWorld(o,out){out.multiplyMatrices(o.R.b.torso.matrixWorld,TYPE[o.key].pm);return out}

/* ------------------------------------------------------------------------------------------------ audio (synth on the game's context) */
function sweep(f0,f1,dur,vol,type,fc0,fc1){const ac=G.ac;if(!ac)return;try{const o=ac.createOscillator(),f=ac.createBiquadFilter(),g=ac.createGain(),t=ac.currentTime;
  o.type=type||'sawtooth';o.frequency.setValueAtTime(f0,t);o.frequency.exponentialRampToValueAtTime(f1,t+dur);f.type='lowpass';f.frequency.setValueAtTime(fc0||2400,t);f.frequency.exponentialRampToValueAtTime(fc1||200,t+dur);
  g.gain.setValueAtTime(1e-4,t);g.gain.exponentialRampToValueAtTime(vol*.4*G.S.vol+1e-4,t+.03);g.gain.exponentialRampToValueAtTime(1e-4,t+dur);o.connect(f).connect(g).connect(ac.destination);o.start(t);o.stop(t+dur+.02)}catch(e){}}
const sfx=(n,v,r)=>G.sfx(n,v,r);
function snd(d,f,v,t){G.snd(d,f,v,t)}

/* ------------------------------------------------------------------------------------------------ state */
const RIDE={on:false,o:null,e:null,rf:null,T:0,HT:0,torn:false,launched:false,mp:false,
  p0:new V3(),v0:new V3(),eye:new V3(),sP:new V3(),sQ:new Q4(),hy:0,aim0:0,shk:0,lean:0,ev:{},post:0,corr:new V3(),flick:0,arc:0,arcN:0,
  pmW:new M4(),grabW:new V3(),braceW:new V3(),nW:new V3(),yW:new V3(),xW:new V3(),cone:0,roll:0};
const REEL={on:false,o:null,e:null,aim:0,pt:new V3(),t:0,dur:1,f:0,p0:new V3(),p1:new V3(),nh:new V3(),sd:new V3(),dy:0,dp:0,yf:0,pa:0,ly:0,lp:0,obj:null,loc:new V3()};
const HS={k:0,draw:0,stow:false,frame:0,applied:-1,ab:0,hand:null,handW:new V3()};
let lastGrap=null;
RD.busy=false;

/* ------------------------------------------------------------------------------------------------ init */
RD.init=function(o){
  G=o.G;scene=o.scene;camera=o.camera;vcam=o.vcam;FX=o.fx||WB.fx;VMH=o.vmh;
  const t0=performance.now();
  for(const k in PLACE){const P=PLACE[k],n=new V3().fromArray(P.n).normalize(),x=new V3(1,0,0),y=new V3().crossVectors(n,x).normalize();
    const q=new Q4().setFromRotationMatrix(new M4().makeBasis(x,y,n)),pos=new V3().fromArray(P.c).sub(TORSO0);TYPE[k]={pos,quat:q,pm:new M4().compose(pos,q,ONE)}}
  MATS={live:mkMat(1),dying:mkMat(1),dead:mkMat(0)};
  const PAL=WB.PAL||{};
  SET={enemy:buildSet({body:0x3b3746,dark:0x1d1a24,acc:PAL.enemyAccent||0xd2452c,glow:0xff4418}),
       frame:buildSet({body:0xe2dacd,dark:0x34313c,acc:PAL.frameAccent||0xd2452c,glow:0x66e2ff})};
  DOOR=new THREE.Mesh(SET.enemy.door,MATS.live);DOOR.castShadow=false;DOOR.receiveShadow=true;DOOR.name='rodeo-hatch';DOORP=new THREE.Group();DOORP.add(DOOR);HOLD.add(DOORP);DOORP.visible=false;
  HOLD.add(buildRope());ropeColors(SET.enemy.C);
  // warm-up exemplars: the page's shader warm-up compiles every material it finds in the scene on the first menu frame
  // (one program: all three materials share the patched source and cache key). Kept invisible, never drawn.
  for(const[g,m]of[[SET.enemy.full,MATS.live],[SET.frame.body,MATS.dying],[SET.enemy.door,MATS.dead]]){const w=new THREE.Mesh(g,m);w.receiveShadow=true;w.castShadow=false;w.visible=false;w.frustumCulled=false;HOLD.add(w)}
  scene.add(HOLD);
  // first-person hands: the vm pose-override hook (js/vm.js calls it at the end of the pilot arm update)
  if(WB.vm)WB.vm.override=function(H){handsApply(H)};
  RD.buildMs=+(performance.now()-t0).toFixed(1);ready=true;return RD};

RD.reset=function(){if(!ready)return;EBUF=0;
  if(RIDE.on||HS.k>0||HS.stow)restoreWeapons(true);
  RIDE.on=false;RD.busy=false;RIDE.o=null;RIDE.e=null;RIDE.rf=null;RIDE.post=0;REEL.on=false;REEL.o=null;HS.k=0;HS.draw=0;HS.stow=false;lastGrap=null;
  ROPE.on=false;ROPE.mesh.visible=false;HOLD.add(DOORP);DOORP.visible=false;PANELS.length=0;mpReset()};

/* ------------------------------------------------------------------------------------------------ candidates */
function alive(o){const R=o.R;if(!R||R.dead||R.phase||!R.root.parent)return false;
  if(o.src===null)return false;                           // own frame: never
  if(o.src.type==='mech')return !o.src.dead;              // enemy mech
  const mp=MP();return !!(mp&&o.seen===SEEN&&o.src.peer!=null&&mp.isEnemy(o.src.peer))}   // another pilot's frame, still in the world
const _sock=new V3(),_nrm=new V3(),_cen=new V3(),_v=new V3(),_v2=new V3(),_q2=new Q4(),_m2=new M4(),_m3=new M4(),_sc=new V3();
function socket(o,out,nrm){panelWorld(o,_pm);out.copy(L_GRAB).applyMatrix4(_pm);if(nrm)nrm.set(0,0,1).transformDirection(_pm);return out}
let EBUF=0;
function ownFrameNear(){const F=G.frame,P=G.P;return !!(F&&!F.dropping&&!G.inMech&&P.pos.distanceTo(F.pos)<5.5)}

/* per fixed tick (HK.tick, after the game's player/frame/enemy updates): prompt + E, grapple latch, victim AI suppression */
RD.tickHook=function(dt){if(!ready)return;const P=G.P;if(!P||G.state!=='play')return;
  if(RIDE.on){suppress(RIDE.e,RIDE.aim0);return}
  if(REEL.on){suppress(REEL.e,REEL.aim);return}
  if(G.inMech)return;
  grappleCheck();if(REEL.on)return;
  let best=null,bd=RANGE;_cen.set(P.pos.x,P.pos.y+1.2,P.pos.z);
  for(let i=0;i<PANELS.length;i++){const o=PANELS[i];if(!alive(o)||o.R.a.hy==null)continue;
    socket(o,_sock,_nrm);const d=_sock.distanceTo(_cen);if(d>bd)continue;
    _v.subVectors(_cen,_sock);if(_v.dot(_nrm)<-.25*d&&_v.y<.3)continue;          // from behind / above only (approach cone faces back and up)
    if(P.ground&&!P.wall&&!P.vault)continue;                                    // airborne, wallrunning or vaulting
    best=o;bd=d}
  const own=ownFrameNear(),pr=G.KP('use');
  if(best&&!own){const el=G.promptEl;if(el){const t=G.KN('use')+' · Rip the cables';if(el.textContent!==t)el.textContent=t}
    if(pr||EBUF>0){EBUF=0;mount(best,'press')}}
  else EBUF=pr&&!own&&!P.ground?.25:Math.max(0,EBUF-dt)};                     // an early press in the air still catches the back

// grapple: a fresh shot (or a press that found no world surface) whose line meets a mech's hull first bites into the hull, and the
// line reels the pilot in over a scripted arc (over the shoulders when coming from the front) onto the back, where the takedown
// starts. The arc is a cubic from the pilot's eye and velocity to the ride eye, re-aimed each tick at the moving mech.
const ray=new THREE.Raycaster(),hitList=[];
function grappleCheck(){const P=G.P;const fresh=P.grap&&P.grap!==lastGrap;const miss=!P.grap&&G.KP('alt')&&P.grapCD<=0;
  lastGrap=P.grap;if(!fresh&&!miss)return;
  hitList.length=0;for(const o of PANELS)if(alive(o)){const hs=o.R.g&&o.R.g.userData&&o.R.g.userData.hit;if(hs)for(const m of hs)hitList.push(m)}
  if(!hitList.length)return;
  camera.updateMatrixWorld();_v.set(0,0,-1).applyQuaternion(camera.quaternion);ray.set(camera.position,_v);ray.far=fresh?camera.position.distanceTo(P.grap)+.5:95;
  const h=ray.intersectObjects(hitList,false)[0];if(!h)return;
  let o=null;for(const p of PANELS)if(p.R.g&&p.R.g.userData.hit&&p.R.g.userData.hit.indexOf(h.object)>=0){o=p;break}
  if(!o)return;
  // the cable is drawn to the bite point (js/fx.js keeps the first point it gets for a grapple target)
  REEL.on=true;RD.busy=true;REEL.o=o;REEL.t=0;REEL.e=o.src&&o.src.type==='mech'?o.src:null;REEL.aim=torsoYaw(o.R);REEL.pt.copy(h.point);REEL.obj=h.object;h.object.updateMatrixWorld();REEL.loc.copy(h.point);h.object.worldToLocal(REEL.loc);P.grap=REEL.pt;lastGrap=REEL.pt;P.wall=null;P.slam=false;P.lunge=null;P.vault=null;
  REEL.p0.set(P.pos.x,P.pos.y+G.eyeY,P.pos.z);G.eyeY=1.6;
  rideTarget(o,_w);socket(o,_v2,_nrm);_sc.copy(_nrm);_sc.y=0;_sc.normalize();REEL.nh.copy(_sc);
  REEL.f=sst(.2,-1.4,(REEL.p0.x-_v2.x)*_sc.x+(REEL.p0.z-_v2.z)*_sc.z);           // 1 = in front of the torso: arc over the top
  // ...past a shoulder on the pilot's side rather than straight over the head (no view flip while tracking the hatch)
  REEL.sd.set(1,0,0).transformDirection(_pm);const sx=(REEL.p0.x-_v2.x)*REEL.sd.x+(REEL.p0.z-_v2.z)*REEL.sd.z;REEL.sd.multiplyScalar((sx<0?-1:1)*1.6*REEL.f);
  const L=REEL.p0.distanceTo(_w);REEL.dur=clamp(.28+L/24,.42,1.15)+.3*REEL.f;
  // planned view turn: from the current view to the ride view over the arc, turning the way the shoulder pass goes
  finalAim(o);let D=wrap(AIM.y-G.yaw);const side=REEL.sd.x*Math.cos(G.yaw)-REEL.sd.z*Math.sin(G.yaw);
  if(side>.05&&D<-1.2)D+=2*Math.PI;else if(side<-.05&&D>1.2)D-=2*Math.PI;
  REEL.dy=D;REEL.yf=AIM.y;REEL.pa=G.pitch;REEL.dp=AIM.p-G.pitch;REEL.ly=0;REEL.lp=0;
  _v.copy(P.vel);if(_v.length()>20)_v.setLength(20);REEL.p1.copy(REEL.p0).addScaledVector(_v,REEL.dur/3);REEL.p1.y+=.6+1.4*REEL.f;
  if(miss)sfx('click',.6,1.3)||snd(.2,2500,.15,'highpass');sfx('clang',.4,1.6)}
// where the reel ends: just behind and above the ride eye, so the latch blend is short
function rideTarget(o,out){panelWorld(o,_pm);return out.set(L_EYE.x,L_EYE.y+.12,L_EYE.z+.4).applyMatrix4(_pm)}
const _b0=new V3(),_b1=new V3();
function reelStep(dt){const P=G.P,o=REEL.o;REEL.t+=dt;
  if(!alive(o)||G.KP('jump')||G.KP('alt')||G.inMech){reelEnd();return}
  const x=Math.min(1,REEL.t/REEL.dur),u=x*x*(2-x),du=(4*x-3*x*x)/REEL.dur,f=REEL.f,n=REEL.nh;
  rideTarget(o,_b1);                                                              // P3 (live)
  _b0.copy(_b1).addScaledVector(n,.9*(1-f)-1.5*f).add(REEL.sd);_b0.y+=1.1+1.9*f;  // P2: above-behind, or over a shoulder
  const p0=REEL.p0,p1=REEL.p1,w=1-u;
  _v.copy(p0).multiplyScalar(w*w*w).addScaledVector(p1,3*w*w*u).addScaledVector(_b0,3*w*u*u).addScaledVector(_b1,u*u*u);
  _v2.copy(p1).sub(p0).multiplyScalar(3*w*w).addScaledVector(_c.copy(_b0).sub(p1),6*w*u).addScaledVector(_c.copy(_b1).sub(_b0),3*u*u).multiplyScalar(du);
  P.pos.set(_v.x,_v.y-G.eyeY,_v.z);P.vel.copy(_v2);P.ground=false;camera.position.copy(_v);
  if(REEL.obj){REEL.pt.copy(REEL.loc);REEL.obj.localToWorld(REEL.pt)}                 // the bite point rides the walking mech
  P.grap=REEL.pt;if(G.grapLine)G.grapLine.visible=true;if(FX&&FX.grap)FX.grap(REEL.pt);
  camera.fov+=(G.S.fov+6-camera.fov)*Math.min(1,dt*8);
  P.hurtT+=dt;P.parryT-=dt;P.parryCD-=dt;P.meleeCD-=dt;P.gunCD-=dt;P.slideCD-=dt;P.wallCD-=dt;
  if(x>=1){P.grap=null;P.grapCD=.6;mount(o,'grapple')}}
function reelEnd(){const P=G.P;REEL.on=false;REEL.obj=null;RD.busy=RIDE.on;if(P.grap===REEL.pt){P.grap=null;P.grapCD=.6}if(G.grapLine)G.grapLine.visible=false}

// a hooked / ridden mech stops shooting and its upper body stops tracking the pilot (it would spin round to face its own back as
// the pilot passes overhead): the torso holds the heading it had when the hook bit, the legs walk on
function suppress(e,aim){if(!e||e.dead)return;e.cd=Math.max(e.cd,1.5);e.burst=0;e.aimYaw=aim}
const torsoYaw=R=>{const m=R.b.torso.matrixWorld.elements;return Math.atan2(m[8],m[10])};   // model front is -Z

/* ------------------------------------------------------------------------------------------------ mount / tear / launch */
function mount(o,how){const P=G.P;REEL.on=false;
  if(RIDE.o&&RIDE.o!==o&&RIDE.o.m){RIDE.o.m.material=MATS.dead}                       // a previous victim's cables still flailing: go dark
  RIDE.p0.set(P.pos.x,P.pos.y+G.eyeY,P.pos.z);G.eyeY=1.6;
  RIDE.on=true;RD.busy=true;RIDE.o=o;RIDE.e=o.src&&o.src.type==='mech'?o.src:null;RIDE.rf=RIDE.e?null:o.src;RIDE.mp=!RIDE.e;
  RIDE.T=0;RIDE.HT=0;RIDE.torn=false;RIDE.launched=false;RIDE.ev={};RIDE.shk=0;RIDE.lean=0;RIDE.flick=0;RIDE.arc=0;RIDE.arcN=0;RIDE.post=0;RIDE.cone=0;RIDE.roll=0;
  RIDE.v0.copy(P.vel);HS.ab=0;
  const R=o.R;R.root.updateMatrixWorld(true);relPose(R,RIDE.sP,RIDE.sQ);RIDE.aim0=torsoYaw(R);
  panelWorld(o,_pm);{const m=_pm.elements;RIDE.hy=Math.atan2(m[8],m[10])}
  P.grap=null;P.wall=null;P.slide=false;P.slam=false;P.lunge=null;P.vault=null;P.dashT=0;P.jbuf=0;if(G.grapLine)G.grapLine.visible=false;
  // the panel splits into body + hatch + live cables for the takedown
  o.m.geometry=o.set.body;DOOR.geometry=o.set.door;DOORP.position.copy(L_HINGE);DOORP.quaternion.identity();o.m.add(DOORP);DOORP.visible=true;DOORP.rotation.x=0;RIDE.door=0;RIDE.doorV=0;
  panelWorld(o,RIDE.pmW);if(ROPE.C!==o.set.C)ropeColors(o.set.C);_ref.set(1,0,0).transformDirection(RIDE.pmW);ropeInit(RIDE.pmW);ropeWrite();HOLD.add(ROPE.mesh);
  MATS.live.userData.k.value=1;MATS.dying.userData.k.value=1;
  // the mech jolts under the landing; clank
  if(R.a){R.a.fvx=(R.a.fvx||0)+2.2;R.a.fvz=(R.a.fvz||0)+rnd(-1,1)}
  if(RIDE.e){RIDE.e.burst=0;RIDE.e.cd=Math.max(RIDE.e.cd,1.5)}
  sfx('plate',.85,.75)||snd(.25,300,.5);sfx('clang',.55,.7);if(how==='grapple')sfx('cloth',.5,.8);
  G.shake=Math.max(G.shake,.12);
  HS.k=0;HS.draw=0;HS.stow=false;
  mpSend('start',o);RD.count=(RD.count||0)+1}

function tear(){const o=RIDE.o,R=o.R;RIDE.torn=true;const pmW=panelWorld(o,_pm),c=_v.set(0,0,.05).applyMatrix4(pmW),n=_nrm.set(0,0,1).transformDirection(pmW);
  ROPE.pinB=false;ROPE.t=0;ROPE.mesh.material=MATS.dying;o.m.material=MATS.dying;DOOR.material=MATS.dying;RIDE.doorV=-14;   // hatch blows open
  // kick the free ends up and back (they whip out of the deck sockets)
  {const P=ROPE.P,Q=ROPE.Q;for(let k=0;k<NC;k++){const i=(k*NR+NR-1)*3;Q[i]-=n.x*.05+rnd(-.02,.02);Q[i+1]-=.07;Q[i+2]-=n.z*.05+rnd(-.02,.02)}}
  // FX: hot metal burst + sparks off the box, glowing coolant spray, steam, a light kick
  if(FX){FX.boom(c,1.1,0xffe2c4);_v2.copy(n).negate();FX.impact(c,n,_v2,true);
    _w.copy(c).addScaledVector(n,.25);FX.boom(_w,.9,0x8affdc);_w.y+=.2;FX.boom(_w,1.6,0xd4d0d0);_w.y+=.3;FX.boom(_w,1.2,0xc8c8c8)}
  if(WB.gfx&&WB.gfx.flash)WB.gfx.flash(.1);
  // audio: snap, clang, power-down whine
  sfx('punch',.95,.65)||snd(.18,500,.7);sfx('clang',.8,.55);sfx('glitch',.8,.7)||snd(.3,2600,.3,'highpass');
  sweep(520,38,1.25,.55,'sawtooth',2600,160);sweep(1900,140,.7,.25,'square',5000,600);
  // feel: short hitstop + slow-mo tail (parry family, shorter), fov punch, shake
  if(G.S.hitstop!==false)G.hitstop=Math.max(G.hitstop,.11);G.slowmo=Math.max(G.slowmo,.32);G.shake=Math.max(G.shake,.32);camera.fov-=6*G.S.shake;
  if(R.a){R.a.fvx=(R.a.fvx||0)-3;R.a.fvz=(R.a.fvz||0)+rnd(-2,2)}
  for(const q of R.glow)if(q.tag==='eye'||q.tag==='hot')q.k=0;          // optics die
  // credit
  if(RIDE.e){if(G.takedown(RIDE.e,c)){}}
  else mpSend('tear',o)}

function launch(clean){const P=G.P,o=RIDE.o;RIDE.launched=true;RIDE.on=false;RD.busy=false;
  const n=_nrm.set(0,0,1).transformDirection(panelWorld(o,_pm));n.y=0;if(n.lengthSq()<1e-4)n.set(0,0,1);n.normalize();
  const ev=RIDE.e?RIDE.e.vel:null;
  P.vel.set(n.x*(clean?8.5:6)+(ev?ev.x:0),clean?11.5:8,n.z*(clean?8.5:6)+(ev?ev.z:0));
  P.ground=false;P.wasGround=false;P.lastVy=P.vel.y;P.jumps=1;P.coy=0;P.jbuf=0;P.wall=null;P.wallCD=.25;P.grap=null;P.grapCD=Math.min(P.grapCD,.2);P.slam=false;P.dashT=0;P.landOff=0;P.stepOff=0;P.vault=null;P.lunge=null;
  // keep the rendered eye continuous into the game's camera (the tick camera lags the per-frame ride camera by a few cm)
  RIDE.corr.subVectors(RIDE.eye,_v.set(P.pos.x,P.pos.y+G.eyeY,P.pos.z));if(RIDE.corr.lengthSq()>.25)RIDE.corr.set(0,0,0);RIDE.post=.14;
  sfx('field',.5,1.6)||snd(.2,1800,.18);sfx('cloth',.5,1.1);
  if(!clean){if(RIDE.HT<TL.launch)RIDE.HT=TL.launch;HS.ab=1e-3;ROPE.pinH=false;ROPE.pinB=false;ROPE.mesh.material=MATS.dying;o.m.material=MATS.dying}
  mpSend('off',o)}

/* per tick while riding: replaces the game's updPilot (movement and weapons are locked; the rider is carried by the torso) */
RD.tick=function(dt){if(REEL.on){reelStep(dt);return}
  const P=G.P,o=RIDE.o;if(!o||!RIDE.on){RIDE.on=false;RD.busy=false;return}
  RIDE.T+=dt;const T=RIDE.T;
  const gone=!o.R||o.R.dead||(RIDE.e&&RIDE.e.dead&&!RIDE.torn)||(!RIDE.e&&!RIDE.torn&&!alive(o));
  if(gone){launch(false);return}
  // eye from the smoothed torso frame (render corrects per frame); P follows so AI, radar and multiplayer see the rider there
  rideEye(T,RIDE.eye,true);P.pos.set(RIDE.eye.x,RIDE.eye.y-G.eyeY,RIDE.eye.z);
  if(RIDE.e)P.vel.set(RIDE.e.vel.x,0,RIDE.e.vel.z);else P.vel.set(0,0,0);
  camera.position.copy(RIDE.eye);
  camera.fov+=(G.S.fov-camera.fov)*Math.min(1,dt*10);
  P.hurtT+=dt;P.parryT-=dt;P.parryCD-=dt;P.meleeCD-=dt;P.gunCD-=dt;P.grapCD-=dt;P.slideCD-=dt;P.wallCD-=dt;
  if(!RIDE.ev.grip&&T>=TL.grip){RIDE.ev.grip=1;sfx('cloth',.55,.7);sfx('click',.4,.6)}
  if(!RIDE.ev.heave&&T>=TL.heave+.04){RIDE.ev.heave=1;sfx('plate',.45,.55);sweep(90,60,.35,.35,'sawtooth',500,200)}
  if(!RIDE.torn&&T>=TL.tear)tear();
  if(T>=TL.launch)launch(true)};

// rider eye: panel-local offset (+ heave lean / tear kick) through the torso frame with smoothed bob/roll, blended from the
// latch point over TL.mount (cubic Hermite from the incoming velocity: no stop-jerk, no snap)
function relPose(R,p,q){_m2.copy(R.root.matrixWorld).invert();_m3.multiplyMatrices(_m2,R.b.torso.matrixWorld);_m3.decompose(p,q,_sc)}
const _eL=new V3();
function rideEye(T,out,tickOnly){const o=RIDE.o,R=o.R;
  _m2.compose(RIDE.sP,RIDE.sQ,ONE);_m3.multiplyMatrices(R.root.matrixWorld,_m2).multiply(TYPE[o.key].pm);
  const h=sst(TL.heave,TL.tear,T)*(1-sst(TL.tear+.04,TL.launch,T)),kick=T>TL.tear?Math.sin(clamp((T-TL.tear)/.14,0,1)*PI):0;
  _eL.copy(L_EYE);_eL.z+=.1*h+.07*kick;_eL.y+=.03*h+.05*kick-.04*sst(0,TL.mount,T);
  out.copy(_eL).applyMatrix4(_m3);
  const u=T/TL.mount;if(u<1){const p0=RIDE.p0,u2=u*u,u3=u2*u,h00=2*u3-3*u2+1,h10=u3-2*u2+u,h01=-2*u3+3*u2;
    const L=p0.distanceTo(out),vm=RIDE.v0.length()*TL.mount,s=vm>L*1.2&&vm>0?L*1.2/vm:1;
    out.x=h00*p0.x+h10*RIDE.v0.x*TL.mount*s+h01*out.x;out.y=h00*p0.y+h10*RIDE.v0.y*TL.mount*s+h01*out.y;out.z=h00*p0.z+h10*RIDE.v0.z*TL.mount*s+h01*out.z}
  return out}

/* ------------------------------------------------------------------------------------------------ per rendered frame */
const _bk=new V3();
RD.frame=function(rdt){if(!ready)return;HS.frame++;
  const st=G.state,ts=st==='play'?(G.hitstop>0?0:G.slowmo>0?.3:1):0,dt=Math.min(.05,rdt)*ts;
  // pulse of the live cables (a slow breathing glow that reads at 40 m)
  const t=G.time||0;MATS.live.userData.k.value=.72+.28*Math.sin(t*3.3)+.08*Math.sin(t*11.7);
  panelsUpdate();
  if(REEL.on&&st==='play')reelLook(dt);
  if(RIDE.on&&st==='play')rideFrame(dt);
  else if(RIDE.post>0&&st==='play'){RIDE.post-=rdt;const k=Math.max(0,RIDE.post/.14);camera.position.addScaledVector(RIDE.corr,k*k)}
  if(RIDE.o&&(RIDE.on||RIDE.launched))fxFrame(dt);
  if(ROPE.on)ropeFrame(dt);
  if(HS.k>0||RIDE.on||HS.stow||HS.draw)handsFrame(dt);
  mpFrame(rdt)};

function panelsUpdate(){
  const E=G.enemies;if(E)for(let i=0;i<E.length;i++){const e=E[i];if(e.type!=='mech'||!e.g)continue;const R=e.g.userData.rig;if(R&&!R.rdPanel&&R.b&&R.b.torso)attach(R,e,SET.enemy)}
  const F=G.frame;if(F&&F.g){const R=F.g.userData.rig;if(R&&!R.rdPanel&&R.b&&R.b.torso)attach(R,null,SET.frame)}
  const mp=MP();if(mp&&typeof mp.remoteFrames==='function'){SEEN++;const L=mp.remoteFrames();if(L)for(let i=0;i<L.length;i++){const rf=L[i],ob=rf&&rf.obj;const R=ob&&ob.userData&&ob.userData.rig;
    if(!R||!R.b||!R.b.torso)continue;if(!R.rdPanel)attach(R,{peer:rf.peer},SET.frame);const o=R.rdPanel.userData.o;if(o){o.seen=SEEN;o.src.peer=rf.peer}}}
  for(let i=PANELS.length-1;i>=0;i--){const o=PANELS[i];
    if(o.R.dead||(o.src&&o.src.peer!=null&&o.seen!==SEEN&&!o.R.root.parent&&RIDE.o!==o&&REEL.o!==o)){PANELS.splice(i,1);continue}   // dead, or a remote frame mp removed
    if(o.R.phase&&o.m.material===MATS.live&&!(RIDE.o===o))o.m.material=MATS.dead;
  }}

// reel: the view follows a planned turn (smoothstep over the arc) from where the pilot was looking to the ride view, re-aimed at the
// moving mech each frame; it is applied as deltas, so mouse input during the reel still adds on top
const AIM={y:0,p:0};
function finalAim(o){panelWorld(o,_pm);_v.copy(L_LOOK).applyMatrix4(_pm);_v2.copy(L_EYE).applyMatrix4(_pm);_v.sub(_v2).normalize();
  AIM.y=Math.atan2(-_v.x,-_v.z);AIM.p=Math.asin(clamp(_v.y,-1,1))}
function reelLook(dt){const o=REEL.o;if(!o||!o.R)return;const x=Math.min(1,REEL.t/REEL.dur),e=sst(.04,1,x);
  finalAim(o);REEL.dy+=wrap(AIM.y-REEL.yf);REEL.yf=AIM.y;REEL.dp=AIM.p-REEL.pa;
  const ty=REEL.dy*e,tp=REEL.dp*e-.25*REEL.f*Math.sin(Math.PI*x);
  G.yaw+=ty-REEL.ly;G.pitch=clamp(G.pitch+tp-REEL.lp,-1.5,1.5);REEL.ly=ty;REEL.lp=tp;
  camera.rotation.x=G.pitch;camera.rotation.y=G.yaw;camera.updateMatrixWorld()}
// apply a view correction (yaw, pitch deltas to remove) at a capped angular speed: assisted turns never whip
function steer(dy,dp,dt,rate){const cy=Math.max(.5,Math.cos(G.pitch)),m=Math.hypot(dy*cy,dp),cap=(rate||2.6)*dt;const s=m>1e-6?Math.min(1,cap/Math.hypot(m,cap)*1.0001):1;G.yaw=G.yaw-dy*s;G.pitch=clamp(G.pitch-dp*s,-1.5,1.5)}
function rideFrame(dt){const o=RIDE.o,R=o.R,T=RIDE.T;
  R.root.updateMatrixWorld(true);
  // damped ride: smooth the torso's motion relative to the hips (step bob, roll, recoil) before it reaches the camera
  relPose(R,_p,_q2);const a=1-Math.exp(-dt*9);RIDE.sP.lerp(_p,a);RIDE.sQ.slerp(_q2,a);
  rideEye(T,RIDE.eye,false);
  // carry the look with the hull's turn
  {const m=_m3.elements,hy=Math.atan2(m[8],m[10]),dh=wrap(hy-RIDE.hy);RIDE.hy=hy;G.yaw=G.yaw+dh}
  // soft look cone toward the cables: inside it the mouse is free; outside, the view is drawn back smoothly (never snapped)
  panelWorld(o,RIDE.pmW);RIDE.grabW.copy(L_GRAB).applyMatrix4(RIDE.pmW);
  _v.copy(L_LOOK).applyMatrix4(RIDE.pmW).sub(RIDE.eye).normalize();const yc=Math.atan2(-_v.x,-_v.z),pc=Math.asin(clamp(_v.y,-1,1));
  RIDE.cone=Math.min(1,RIDE.cone+dt/.3);const w=sst(0,1,RIDE.cone),kc=1-Math.exp(-dt*9*w),ka=1-Math.exp(-dt*3*w*(1-sst(.7,.86,T)));
  let dy=wrap(G.yaw-yc);const ey=dy-clamp(dy,-.42,.42);dy=ey*kc+(dy-ey)*ka;
  let dp=G.pitch-pc;const ep=dp-clamp(dp,-.3,.3);dp=ep*kc+(dp-ep)*ka;steer(dy,dp,dt);
  // camera: exact ride eye this frame (+ the game's shake) and a little of the torso's roll
  const sh=G.shake*G.S.shake,tt=G.time;camera.position.copy(RIDE.eye);
  if(sh>0){camera.position.x+=(Math.sin(tt*53)+Math.sin(tt*31+1.3)*.6)*sh*.2;camera.position.y+=(Math.sin(tt*61+2.1)+Math.sin(tt*37)*.6)*sh*.2}
  const h=T>TL.heave&&T<TL.tear?1:0;if(h){const j=.0035*sst(TL.heave,TL.tear,T);camera.position.x+=rnd(-j,j);camera.position.y+=rnd(-j,j)}
  _e.setFromQuaternion(RIDE.sQ,'YXZ');RIDE.roll+=(_e.z*.5-RIDE.roll)*Math.min(1,dt*8);
  camera.rotation.x=G.pitch;camera.rotation.y=G.yaw;camera.rotation.z+=RIDE.roll;camera.updateMatrixWorld()}

// victim reaction + takedown fx over time (both while riding and after the spring-off)
function fxFrame(dt){const o=RIDE.o,R=o.R;if(!R||R.dead)return;const T=RIDE.T;RIDE.HT+=dt;
  // hatch: closed, then blown open on a damped spring (bounces against its stop, settles hanging)
  if(RIDE.torn){RIDE.doorV+=(-2.35-RIDE.door)*120*dt-RIDE.doorV*7*dt;RIDE.door+=RIDE.doorV*dt;if(RIDE.door<-2.6){RIDE.door=-2.6;RIDE.doorV*=-.35}DOORP.rotation.x=-RIDE.door}
  // strain: the mech bucks while the cables are pulled, optics stutter
  if(!RIDE.torn&&R.a&&T>TL.heave){RIDE.flick-=dt;if(RIDE.flick<=0){RIDE.flick=rnd(.07,.13);R.a.fvx=(R.a.fvx||0)+rnd(-1.4,1.4);R.a.fvz=(R.a.fvz||0)+rnd(-1.6,1.6);
      for(const q of R.glow)if(q.tag==='eye')q.k=Math.random()<.5?.15:1;
      if(FX&&Math.random()<.6){panelWorld(o,_pm);_v.set(rnd(-.3,.3),rnd(.3,.5),rnd(-.1,0)).applyMatrix4(_pm);FX.boom(_v,.25,0xffd8b0)}}}
  // after the tear: arcs crawl over the hull for ~.9 s
  if(RIDE.torn&&RIDE.arcN<9&&FX){RIDE.arc-=dt;if(RIDE.arc<=0){RIDE.arc=rnd(.06,.12);RIDE.arcN++;const B=R.B,bn=B[1+Math.floor(Math.random()*Math.min(B.length-1,10))];
    bn.getWorldPosition(_v);_v.x+=rnd(-.5,.5);_v.y+=rnd(-.3,.5);_v.z+=rnd(-.5,.5);FX.boom(_v,rnd(.3,.5),0xa8dcff);if(Math.random()<.5)sfx('glitch',.25,rnd(1.2,1.8))}}
  if(RIDE.launched&&RIDE.HT>3.2){RIDE.o=null;RIDE.launched=false}}

function ropeFrame(dt){const o=RIDE.o;ROPE.t+=dt;
  const R=o&&o.R;if(!R||R.dead||ROPE.t>6&&!RIDE.on){ROPE.on=false;ROPE.mesh.visible=false;HOLD.add(DOORP);DOORP.visible=false;if(o&&o.m&&!R.dead)o.m.material=MATS.dead;return}
  if(R.cg)R.cg.updateMatrixWorld(true);R.root.updateMatrixWorld(true);
  panelWorld(o,_pm);_ref.set(1,0,0).transformDirection(_pm);
  const HT=RIDE.HT;ROPE.pinH=HT>=TL.grip-.02&&HT<TL.launch+.06&&!!HS.hand;
  if(ROPE.pinH){ROPE.hx.copy(_ref);ROPE.hy.set(0,1,0).transformDirection(_pm)}
  ropeSim(dt,_pm,HS.hand);ropeWrite();
  // dying glow: flicker, then dark
  if(RIDE.torn){const k=ROPE.t<.08?2.2:Math.max(0,1-ROPE.t/1.6);MATS.dying.userData.k.value=k*(Math.random()<.35?.15:1)}
  // torn ends spit sparks
  if(!ROPE.pinB&&FX){ROPE.spark-=dt;if(ROPE.spark<=0&&ROPE.t<2){ROPE.spark=rnd(.05,.14)*(1+ROPE.t);const c=Math.floor(Math.random()*NC),i=(c*NR+NR-1)*3;_v.set(ROPE.P[i],ROPE.P[i+1],ROPE.P[i+2]);
    FX.boom(_v,ROPE.t<.4?.35:.22,0xffe0c0);if(Math.random()<.4)sfx('click',.2,rnd(1.4,2.2))}}}

/* ------------------------------------------------------------------------------------------------ first-person hands (vm arm rig) */
// hand targets are world points on the hull projected into the viewmodel (same screen spot, viewmodel depth), so the hands stay
// on the cables / deck while the ride sways. The arm IK is the vm module's two-bone solve, re-run on the blended hand pose.
const HP={L:{p:new V3(),q:new Q4(),cur:new Q4(),curl:0,on:0},R:{p:new V3(),q:new Q4(),curl:0,on:0}};
const PULL_P=new V3(.22,-.12,-.3),PULL_Q=new Q4(),LOWQ=new Q4().setFromEuler(new THREE.Euler(-.8,0,0));
{const z=new V3(.25,.45,.86).normalize(),y=new V3(0,1,0),x=new V3().crossVectors(y,z).normalize();y.crossVectors(z,x);PULL_Q.setFromRotationMatrix(new M4().makeBasis(x,y,z))}
function handsFrame(dt){const T=RIDE.HT;if(HS.ab>0)HS.ab+=dt;
  if(RIDE.o==null&&!HS.draw&&!HS.stow){HS.k=0;return}
  // weight + weapon visibility: stow (hands drop out of view, weapons put away), takedown, hands drop again, then the vm's own
  // draw animation brings the weapons back (toggling the gun group for one frame re-arms it)
  if(HS.draw===1){const H=VMH;if(H){H.gun.visible=true;H.blade.visible=true}HS.draw=0;HS.k=0;return}
  if(RIDE.o&&T<1.04){HS.k=sst(0,.08,T);if(T>=.12&&!HS.stow)stowWeapons()}
  else if(HS.stow&&T>=1.04){restoreWeapons(false);HS.draw=1;HS.k=0;return}
  else HS.k=0}
function stowWeapons(){const H=VMH;if(!H)return;HS.stow=true;if(H.gunPose)H.gunPose.visible=false;if(H.bladePose)H.bladePose.visible=false;if(H.trail)H.trail.visible=false}
function restoreWeapons(now){const H=VMH;if(!H)return;HS.stow=false;if(H.gunPose)H.gunPose.visible=true;if(H.bladePose)H.bladePose.visible=true;
  if(!now){H.gun.visible=false;H.blade.visible=false}else{H.gun.visible=true;H.blade.visible=true}}
const _wq=new Q4(),_iq=new Q4(),_lp=new V3(),_lq=new Q4(),_tp=new V3(),_tq=new Q4(),_xa=new V3(),_ya=new V3(),_za=new V3(),_mb=new M4();
// world point -> viewmodel (vscene) point on the same pixel at depth d
function toVM(wp,d,out){out.copy(wp).project(camera);out.z=.5;out.unproject(vcam);out.sub(_v2.setFromMatrixPosition(vcam.matrixWorld)).setLength(d).add(_v2);return out}
// viewmodel point -> world point (the game's vmWorld)
function toWorld(vp,out,dw){const d=dw||_v2.setFromMatrixPosition(vcam.matrixWorld).distanceTo(vp);out.copy(vp).project(vcam);out.z=.5;out.unproject(camera).sub(camera.position).setLength(d).add(camera.position);return out}
function basisQ(q,x,y,z){_mb.makeBasis(x,y,z);return q.setFromRotationMatrix(_mb)}
const FL0={c:[[.12,.16,.08],[.06,.1,.06],[.06,.1,.06],[.1,.14,.08]],sp:[-.18,-.05,.07,.2],th:[1,.25,.1],tc:[.08,.06]};
const FIST={c:[[1.3,1.5,.95],[1.4,1.6,1],[1.45,1.6,1],[1.45,1.55,.95]],sp:[-.05,0,.04,.1],th:[.5,1.05,.9],tc:[.6,.55]};
const RLX={c:[[.4,.55,.3],[.45,.6,.35],[.5,.65,.35],[.55,.7,.4]],sp:[-.1,0,.06,.14],th:[.7,.6,.2],tc:[.2,.2]};
function handsApply(H){if(HS.applied===HS.frame)return;HS.applied=HS.frame;const k=HS.k;if(!(k>0)||!H||!H.L||!H.R)return;
  const cfg=WB.vm.cfg||{},kit=WB.vm.kit||{},SH=cfg.SH,PO=cfg.POLE;if(!SH||!PO)return;const LU=kit.LU||.29,LF=kit.LF||.265;
  const o=RIDE.o,T=RIDE.HT;if(!o||!o.R)return;
  camera.updateMatrixWorld();vcam.updateMatrixWorld();H.armL.updateWorldMatrix(true,false);H.armR.updateWorldMatrix(true,false);
  panelWorld(o,_pm);_xa.set(1,0,0).transformDirection(_pm);_za.set(0,0,1).transformDirection(_pm);
  const eye=camera.position,heave=sst(TL.heave,TL.tear,T),snap=T>TL.tear?sst(TL.tear,TL.tear+.07,T):0,ab=HS.ab>0?1-sst(0,.12,HS.ab):1;
  // ---- right: reach, close on the loops, heave back to the shoulder, rip, ride the launch, let go, drop out of view
  {const arm=H.R,par=H.armR;let wl=sst(0,.13,T),wt=sst(.13,.34,T)*(1-sst(.92,1.03,T))*ab;
    _tp.copy(L_GRAB).applyMatrix4(_pm);_v.subVectors(_tp,eye).normalize();_tp.addScaledVector(_v,-.07);_tp.y+=.03;
    toVM(_tp,clamp(eye.distanceTo(_tp)*.66,.34,.47),_lp);par.worldToLocal(_lp);
    // overhand grip: fingers along the reach, back of the hand up, knuckles across the cables
    _za.copy(_v).negate();_ya.copy(UP).addScaledVector(_za,-UP.dot(_za)).normalize();_xa.crossVectors(_ya,_za).normalize();basisQ(_wq,_xa,_ya,_za);
    par.getWorldQuaternion(_iq).invert();_lq.copy(_iq).multiply(_wq).multiply(_q2.setFromAxisAngle(_v2.set(0,0,1),-.35));
    const h=Math.max(heave,0)-.0;const pull=Math.min(1,h+snap*.25);
    _lp.lerp(_tp.copy(PULL_P).add(_v2.set(.02*snap,.05*snap,.07*snap)),pull);_lq.slerp(PULL_Q,pull*.8);
    if(T>TL.heave&&T<TL.tear){const j=.006*heave;_lp.x+=rnd(-j,j);_lp.y+=rnd(-j,j)}
    if(T>TL.launch){const u=sst(TL.launch,TL.launch+.1,T);_lp.y+=.06*u;_lp.z+=.04*u}
    if(T<.34){_lp.y+=.07*Math.sin(clamp((T-.13)/.21,0,1)*PI)}                    // reach arcs up and over
    blendHand(arm,par,_lp,_lq,wl,wt,k);
    const grip=sst(.3,.4,T)*(1-sst(.9,.97,T));fingers(arm,grip>0?FIST:FL0,grip>0?grip:sst(.2,.3,T)*.6,k,T>.5?RLX:FL0);
    ik(arm,SH.R,PO.R,LU,LF);
    // world point of the fist (the rope bundle is held there)
    if(T>=TL.grip-.03&&T<TL.launch+.06){arm.ha.getWorldPosition(_v);_v3.set(0,-.012,-.06).applyQuaternion(arm.ha.getWorldQuaternion(_q3));_v.add(_v3);HS.hand=toWorld(_v,HS.handW,eye.distanceTo(_tp.copy(L_GRAB).applyMatrix4(_pm))*(1-.3*heave-.1*snap))}else HS.hand=null}
  // ---- left: brace flat on the deck beside the cables, press through the heave, push off
  {const arm=H.L,par=H.armL;let wl=sst(0,.13,T),wt=sst(.16,.36,T)*(1-sst(.86,.98,T))*ab;
    _tp.copy(L_BRACE).applyMatrix4(_pm);_ya.set(0,1,0).transformDirection(_pm);_ya.applyAxisAngle(_xa.set(1,0,0).transformDirection(_pm),-.76).normalize();   // deck normal
    _v.subVectors(_tp,eye);_za.copy(_v).addScaledVector(_ya,-_v.dot(_ya)).normalize().negate();_xa.crossVectors(_ya,_za).normalize();_za.crossVectors(_xa,_ya);
    _tp.addScaledVector(_za,.07).addScaledVector(_ya,.03-.015*heave);
    toVM(_tp,clamp(eye.distanceTo(_tp)*.55,.34,.46),_lp);par.worldToLocal(_lp);
    basisQ(_wq,_xa,_ya,_za);par.getWorldQuaternion(_iq).invert();_lq.copy(_iq).multiply(_wq).multiply(_q2.setFromAxisAngle(_v2.set(0,1,0),.25));
    if(T<.36){_lp.y+=.05*Math.sin(clamp((T-.16)/.2,0,1)*PI)}
    if(T>TL.tear&&T<TL.launch+.1){const u=Math.sin(clamp((T-TL.tear)/.2,0,1)*PI);_lp.y-=.02*u}
    blendHand(arm,par,_lp,_lq,wl,wt,k);
    fingers(arm,FL0,1,k,RLX);
    ik(arm,SH.L,PO.L,LU,LF)}}
const _v3=new V3(),_q3=new Q4(),_cp=new V3(),_cq=new Q4();
// blend: vm pose -> low (out of view) by wl, low -> target by wt, all by the override weight k
function blendHand(arm,par,tp,tq,wl,wt,k){_cp.copy(arm.W);_cq.copy(arm.hq);
  _v.copy(_cp);_v.y-=.3;_v.z+=.06;_q.copy(_cq).multiply(LOWQ);
  _v.lerp(tp,wt);_q.slerp(tq,wt);
  _cp.lerp(_v,wl*k);_cq.slerp(_q,wl*k);
  arm.W.copy(_cp);arm.hq.copy(_cq);arm.ha.position.copy(_cp);arm.ha.quaternion.copy(_cq)}
function fingers(arm,fp,w,k,base){const s=arm.side,f=arm.f;
  for(let i=0;i<4;i++)for(let j=0;j<3;j++){const v=lerp(base.c[i][j],fp.c[i][j],w),sp=j===0?lerp(base.sp[i],fp.sp[i],w)*s:0,r=f[i][j].rotation;r.x=lerp(r.x,-v,k);r.y=lerp(r.y,sp,k)}
  const t=arm.th,th0=lerp(base.th[0],fp.th[0],w),th1=lerp(base.th[1],fp.th[1],w),th2=lerp(base.th[2],fp.th[2],w);
  const r0=t[0].rotation;r0.set(lerp(r0.x,-th1,k),lerp(r0.y,th0*s,k),lerp(r0.z,th2*s,k),'YXZ');
  t[1].rotation.x=lerp(t[1].rotation.x,-lerp(base.tc[0],fp.tc[0],w),k);t[2].rotation.x=lerp(t[2].rotation.x,-lerp(base.tc[1],fp.tc[1],w),k)}
// two-bone arm IK: the vm's own solve (WB.vm.ik) when it is exposed, else the same construction here
function ik(arm,S,pole,a,b){if(WB.vm&&WB.vm.ik)WB.vm.ik(arm);else solve(arm,S,pole,a,b)}
const _S2=new V3(),_dd=new V3(),_pp=new V3(),_up2=new V3(),_x2=new V3(),_y2=new V3(),_z2=new V3(),_mq=new M4();
function lookQ(q,fwd,up){_z2.copy(fwd).normalize().negate();_x2.crossVectors(up,_z2);if(_x2.lengthSq()<1e-9)_x2.set(1,0,0);_x2.normalize();_y2.crossVectors(_z2,_x2);_mq.makeBasis(_x2,_y2,_z2);return q.setFromRotationMatrix(_mq)}
function solve(arm,S,pole,a,b){const W=arm.W;_dd.subVectors(W,S);let d=_dd.length();const mx=a+b-.004;
  if(d>mx){_S2.copy(W).addScaledVector(_dd,-mx/d);d=mx}else _S2.copy(S);
  if(d<.12)d=.12;_dd.subVectors(W,_S2).normalize();
  const ca=clamp((a*a+d*d-b*b)/(2*a*d),-1,1),sa=Math.sqrt(1-ca*ca);
  _pp.copy(pole).addScaledVector(_dd,-pole.dot(_dd)).normalize();
  arm.E.copy(_S2).addScaledVector(_dd,a*ca).addScaledVector(_pp,a*sa);
  _up2.set(0,1,0).applyQuaternion(arm.hq);
  arm.up.position.copy(_S2);lookQ(arm.up.quaternion,_v.subVectors(arm.E,_S2),_v2.copy(_up2).lerp(_pp,.5));
  arm.fo.position.copy(arm.E);lookQ(arm.fo.quaternion,_v.subVectors(W,arm.E),_up2)}

/* ------------------------------------------------------------------------------------------------ multiplayer (WB.mp, optional) */
// Attacker resolves (shooter authority): 'start' at the latch (owner shows a loud warning), 'tear' at the rip (owner validates timing
// and distance, then destroys its own frame and ejects), 'off' when the rider springs off. Teammates' frames are never candidates.
const MPS={on:false,warn:0,start:{},bound:null};
function MP(){const m=WB.mp;return m&&typeof m.active==='function'&&m.active()?m:null}
function mpSend(ph,o){const m=MP();if(!m||!o||!o.src||o.src.type==='mech')return;const rf=o.src,P=G.P;
  try{m.send('rodeo',{ph,to:rf.peer,x:+P.pos.x.toFixed(2),y:+P.pos.y.toFixed(2),z:+P.pos.z.toFixed(2)});
    if(typeof m.setRide==='function')m.setRide(ph==='off'?null:rf.peer,ph==='tear'?1:0)}catch(e){}}
function myId(m){try{const me=typeof m.me==='function'?m.me():null;return me&&me.id!=null?me.id:null}catch(e){return null}}
function mpFrame(dt){const m=MP();if(!m){if(MPS.on)mpReset();return}
  if(MPS.bound!==m&&typeof m.on==='function'){MPS.bound=m;m.on('rodeo',onMp)}MPS.on=true;
  if(RIDE.on&&RIDE.mp&&RIDE.o&&RIDE.o.src&&typeof m.setRide==='function')m.setRide(RIDE.o.src.peer,sst(TL.grip,TL.tear,RIDE.T));
  if(MPS.warn>0){MPS.warn-=dt;if(G.inMech&&G.state==='play')G.shake=Math.max(G.shake,.035+.03*Math.random());const el=G.promptEl;if(el){const t='RODEO — cables!';if(el.textContent!==t)el.textContent=t}}}
// wall clock in seconds (the dev lockstep harness supplies a virtual one, as js/mp.js uses)
const clock=()=>(typeof window.__wbClock==='function'?window.__wbClock():performance.now())/1000;
function mpReset(){MPS.on=false;MPS.warn=0;MPS.start={}}
function onMp(d,peer){try{
  if(!d||typeof d!=='object'||typeof d.ph!=='string')return;const m=MP();if(!m)return;const me=myId(m);
  if(me!=null&&d.to!==me)return;if(typeof m.isEnemy==='function'&&!m.isEnemy(peer))return;
  const pid=String(peer&&peer.id!=null?peer.id:peer),now=clock(),F=G.frame;
  if(d.ph==='start'){MPS.start[pid]=now;if(F){MPS.warn=1;G.hint('RODEO — cables!');sfx('glitch',.8,.6);sfx('bell',.4,.6)}return}
  if(d.ph==='off'){MPS.warn=0;return}
  if(d.ph!=='tear'||!F)return;
  const t0=MPS.start[pid];if(!(t0&&now-t0>.45&&now-t0<4))return;                   // a tear needs a latch .45-4 s before
  const x=+d.x,y=+d.y,z=+d.z;if(!isFinite(x)||!isFinite(y)||!isFinite(z))return;
  const R=F.g&&F.g.userData.rig;if(R&&R.b&&R.b.torso){const o=PANELS.find(p=>p.R===R);if(o){socket(o,_sock);if(_sock.distanceTo(_v.set(x,y+1,z))>8)return}}
  else if(F.pos.distanceTo(_v.set(x,y,z))>12)return;
  delete MPS.start[pid];MPS.warn=0;G.destroyOwnFrame(peer)}catch(e){}}

/* ------------------------------------------------------------------------------------------------ dev */
// dev: e = an enemy mech, 'own' (the local frame) or 'peer:<id>' (another pilot's frame)
const pick=e=>PANELS.find(typeof e==='string'?(e==='own'?p=>p.src===null:p=>p.src&&p.src.peer===e.slice(5)):p=>p.src===e);
RD.dbg={get ride(){return{on:RIDE.on,T:+RIDE.T.toFixed(3),HT:+RIDE.HT.toFixed(3),torn:RIDE.torn,launched:RIDE.launched,k:HS.k,stow:HS.stow,rope:ROPE.on,reel:REEL.on}},
  get panels(){return PANELS.length},
  // put the pilot in the air behind the nearest live mech, inside the latch range
  behind(e,dist,up){const o=pick(e);if(!o)return null;socket(o,_sock,_nrm);const P=G.P;_v.copy(_nrm);_v.y=0;_v.normalize();
    P.pos.copy(_sock).addScaledVector(_v,dist==null?1.6:dist);P.pos.y+=(up==null?.2:up)-1;P.vel.set(0,0,0);P.ground=false;return P.pos},
  mount(e){const o=pick(e);if(o)mount(o,'press');return !!o},
  socket(e){const o=pick(e);return o?socket(o,new V3()):null},
  place:PLACE,TL,L:{L_GRAB,L_BRACE,L_EYE}};
})();
