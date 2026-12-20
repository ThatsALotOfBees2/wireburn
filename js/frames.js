/* Wireburn frames: five new frame (mech) types + the stock frame. MECHS lane. Contract: dev/DESIGN-arsenal.md section 10.
   Every type is built with WB.actors.kit on the unchanged MECH_DEFS skeleton (same bones, rest positions and leg joints, rigid
   skin only), so the actors rig / IK / animation code drives it unchanged. A type is applied by swapping the geometry of an
   existing rig (same SkinnedMesh, skeleton and shared patched material: no new shader programs) and its glow list.
   Roles: 'frame' (the player's own frame, type palette), 'remote' (another pilot's frame, same palette and cache), 'mech'
   (enemy palette). Geometry is built lazily (time-sliced through prebuild), cached per role (LRU <= 3) and disposed when evicted
   and no live rig still shows it. */
(function(){'use strict';
const WB=window.WB=window.WB||{};
const PI=Math.PI,TAU=PI*2,S2=[-1,1],cl=(v,a,b)=>v<a?a:v>b?b:v;
let THREEok=typeof THREE!=='undefined';
const V3=THREEok?THREE.Vector3:null;
const FR=WB.frames={TYPES:[],byId:{},stats:{tris:{},ms:{},stock:0},ver:1};

/* =================================================================================================================== roster */
// ui: 1..5 bars (armor, speed, firepower, range); hud.color = cockpit tint (CSS colour); rd = rodeo spine panel centre / normal
const TYPES=FR.TYPES=[
  {id:'ironside',idx:0,name:'WB-1 Ironside',cls:'All-rounder',blurb:'The standard drop frame. Twin rotary cannons and a six-rocket salvo.',
    hp:2500,speed:1,jetFuel:1,dashN:1,ehp:1200,
    weapon:{name:'Twin rotary cannons',desc:'Hitscan, 30 per round, heat builds while firing.'},
    ability:{name:'Hailrack',desc:'Six rockets, 110 each, splash. 5 s reload.',cd:5},
    ui:{armor:3,speed:3,firepower:3,range:3},hud:{color:'#7fe6ff'},rd:null},
  {id:'wisp',idx:1,name:'LX-4 Wisp',cls:'Light skirmisher',blurb:'Tall and quick. Lives on its dashes and a fast sliver gun.',
    hp:1700,speed:1.2,jetFuel:1.3,dashN:3,ehp:900,
    weapon:{name:'Sliver repeater',desc:'Hitscan, 18 per round, 1100 rpm, tight spread. Heat builds while firing.',dmg:18,rpm:1100,spread:.012},
    ability:{name:'Overdrive',desc:'4 s: +35% move speed, dashes recharge 4x faster, jet fuel refills.',cd:18,dur:4},
    ui:{armor:1,speed:5,firepower:3,range:3},hud:{color:'#6ff0dc'},rd:{c:[0,5.12,1.31],n:[0,.45,.89]}},
  {id:'brunt',idx:2,name:'HV-9 Brunt',cls:'Heavy brawler',blurb:'A wall of armour with shotgun fists. Closes the gap and rams through.',
    hp:3600,speed:.82,jetFuel:.4,dashN:2,ehp:1700,
    weapon:{name:'Breach scatter',desc:'10 pellets x 22, 75 rpm, 8 shells. Refills a shell every .35 s when not firing.',pellets:10,dmg:22,rpm:75,mag:8,refill:.35,spread:.065},
    ability:{name:'Ram',desc:'.5 s charge up to 16 m: 450 to everything in the path, knockback, breaks cover.',cd:10,dur:.5,dist:16,dmg:450},
    ui:{armor:5,speed:2,firepower:4,range:1},hud:{color:'#ffb347'},rd:{c:[0,5.5,1.45],n:[0,.62,.78]}},
  {id:'sunder',idx:3,name:'LB-2 Sunder',cls:'Artillery',blurb:'Lobs shells over cover and calls a barrage onto any point in view.',
    hp:2700,speed:.92,jetFuel:1,dashN:2,ehp:1100,
    weapon:{name:'Arc mortar',desc:'Lobbed shell, 160 splash r6. 4-shell clip, 1.2 s cadence, 3 s reload.',speed:38,grav:20,dmg:160,r:6,cad:1.2,mag:4,reload:3},
    ability:{name:'Barrage',desc:'Mark a point up to 120 m away: 8 shells land there over 2 s after 1.5 s, 140 each.',cd:20,delay:1.5,n:8,span:2,r:10,dmg:140,range:120},
    ui:{armor:3,speed:2,firepower:5,range:5},hud:{color:'#ffe066'},rd:{c:[0,5.2,1.42],n:[0,.4,.92]}},
  {id:'palisade',idx:4,name:'SH-6 Palisade',cls:'Defender',blurb:'Carries a slab shield and throws up a screen wall that stops enemy fire.',
    hp:3000,speed:.95,jetFuel:1,dashN:2,ehp:1400,
    weapon:{name:'Stave carbine',desc:'3-round hitscan burst, 55 per round, .45 s between bursts.',dmg:55,n:3,gap:.07,cad:.45,spread:.006},
    ability:{name:'Screen wall',desc:'A 12 x 7 m barrier 8 m ahead for 10 s (1800 HP). Blocks enemy fire, yours passes.',cd:22,dur:10,w:12,h:7,ahead:8,hp:1800},
    ui:{armor:4,speed:2,firepower:3,range:3},hud:{color:'#7cc4ff'},rd:{c:[0,5.38,1.36],n:[0,.6,.8]}},
  {id:'gyre',idx:5,name:'GV-5 Gyre',cls:'Control',blurb:'Plasma coil and a gravity charge that drags targets together and crushes them.',
    hp:2400,speed:1,jetFuel:1,dashN:2,ehp:1000,
    weapon:{name:'Coil repeater',desc:'Plasma bolts 70 m/s, 60 + splash r2, 300 rpm. Heat builds while firing.',speed:70,dmg:60,r:2,rpm:300},
    ability:{name:'Undertow',desc:'Gravity charge: a 10 m well pulls targets and debris in for 3 s, then implodes for 300 (r6).',cd:16,r:10,dur:3,dmg:300,ir:6},
    ui:{armor:2,speed:3,firepower:4,range:4},hud:{color:'#c89bff'},rd:{c:[0,4.98,1.14],n:[0,.35,.94]}}];
for(const t of TYPES)FR.byId[t.id]=t;

// player-frame paint per type (cockpit tint / variant). Enemy versions all use the enemy mech family (dark violet-grey, red optics).
const PPAL={
  wisp:{arm:0xd9dee4,arm2:0xb7c1cb,acc:0x26b3a2,drk:0x2d3340,drk2:0x3b4250,eye:0x8ffff0,hot:0x5ae8ff},
  brunt:{arm:0xc7b088,arm2:0xa4916c,acc:0xe5601c,drk:0x33302c,drk2:0x47413a,eye:0xffb347,hot:0xff7a2e},
  sunder:{arm:0x8e9878,arm2:0x737e5d,acc:0xf0c419,drk:0x2b2e29,drk2:0x3a3e36,eye:0xffe066,hot:0xff8a2e},
  palisade:{arm:0xa3b6c9,arm2:0x8599ae,acc:0x2f6fd6,drk:0x29313e,drk2:0x37414f,eye:0x7cc4ff,hot:0x6ab8ff},
  gyre:{arm:0xd6d0e6,arm2:0xb9b0d0,acc:0x9c44dc,drk:0x2d2939,drk2:0x3c364a,eye:0xd9a8ff,hot:0xc070ff}};
function epal(K){return{arm:0x5a5666,arm2:0x484554,acc:K.PAL.enemyAccent,drk:0x2b2832,drk2:0x37343f,eye:K.PAL.enemyEye,hot:0xff5a1e}}

/* =================================================================================================================== builders */
// Each builder returns {steps:[fn], done()} so prebuild can run it a few parts per frame (<= 8 ms slices). All parts are placed in
// bind-pose model space (front = -Z) and bound rigidly to one MECH_DEFS bone via B(name).
const rxTo=(dy,dz)=>Math.atan2(-dz,-dy);
function ctxFor(K0,pal,frame,seed){const R=K0.rigDef(K0.MECH_DEFS),K=new K0.Kit(1.3,seed),M=K0.mats(pal);
  M.lens={c:pal.eye,r:.15,m:.2,w:0,e:3.2,d:0};M.hot2={c:pal.hot||0xff5a1e,r:.4,m:0,w:0,e:1.6,d:0};M.acc2={c:pal.acc,r:.4,m:.2,w:.5,e:0,d:.6};
  return{K0,R,K,M,B:n=>{K.b=R.idx[n]},pal,frame,cbox:K0.cbox,cyl:K0.cyl,sph:K0.sph,lathe:K0.lathe,tube:K0.tube,DC:K0.DC,ML:K0.ML,MPIST:K0.MPIST}}
// joint positions of one leg (side s) as Vector3s plus the segment rotations / frames the parts are laid along
function legFrame(c,s){const ML=c.ML,J=k=>new V3(s*ML[k][0],ML[k][1],ML[k][2]),H=J('H'),Kn=J('K'),An=J('A'),F=J('F');
  const seg=(a,b)=>{const m=a.clone().add(b).multiplyScalar(.5),u=[0,b.y-a.y,b.z-a.z],l=Math.hypot(u[1],u[2]);return{m,u:[0,u[1]/l,u[2]/l],f:[0,-u[2]/l,u[1]/l],l,r:rxTo(b.y-a.y,b.z-a.z)}};
  return{H,Kn,An,F,x:s*ML.H[0],T:seg(H,Kn),Sh:seg(Kn,An),Me:seg(An,F)}}
// point along a segment: centre + u*a + f*b (+ x offset)
const at=(G,a,b,dx)=>[G.m.x+(dx||0),G.m.y+G.u[1]*a+G.f[1]*b,G.m.z+G.u[2]*a+G.f[2]*b];
// hydraulic pistons on the MPIST bones (cylinder bone at a aims at b, rod bone at b aims back at a), radius scale k
function pistons(c,k,mat){const{K,M,B,cyl}=c;const UP=new V3(0,1,0);
  for(const P of c.MPIST){const a=new V3(...P.a),b=new V3(...P.b),d=b.clone().sub(a).normalize(),q=new THREE.Quaternion().setFromUnitVectors(UP,d);
    B(P.c);K.putq(cyl(.11*k,.11*k,P.cl,12),mat||M.drk,a.clone().addScaledVector(d,P.cl/2),q);K.putq(cyl(.13*k,.13*k,.1,12),M.drk2,a.clone(),q);
    B(P.r);K.putq(cyl(.055*k,.055*k,P.rl,8),M.stl,b.clone().addScaledVector(d,-P.rl/2),q);K.putq(cyl(.1*k,.1*k,.1,10),M.drk2,b.clone(),q)}}
// cockpit interior seen when the hatch (canopy bone) opens: cavity, seat back, three dim screens
function interior(c,y,z,w){const{K,M,cbox}=c;w=w||1;
  K.put(cbox(1.2*w,.48,.95,.05),M.cav,0,y,z);K.put(cbox(.46,.32,.12,.03),M.drk2,0,y+.12,z+.42);K.put(cbox(.8*w,.06,.02,.01),M.eyeD,0,y+.04,z-.46);
  K.put(cbox(.28,.15,.02,.01),M.eyeD,-.34*w,y+.08,z-.44,0,.3,0);K.put(cbox(.28,.15,.02,.01),M.eyeD,.34*w,y+.08,z-.44,0,-.3,0)}
// twin thruster bells low on the back at the stock nozzle positions (the actors drop flame and jet anchors sit there)
function bells(c,y,z,r){const{K,M,cyl,lathe}=c;r=r||1;
  for(const s of S2){K.put(lathe([[.1*r,.02],[.2*r,-.03],[.29*r,-.42],[.255*r,-.42],[.17*r,-.08],[.08*r,-.02]],16),M.drk,s*.5,y,z,-.35);K.put(cyl(.2*r,.2*r,.02,12),M.hot,s*.5,y-.36,z+.13,-.35)}}

/* ------------------------------------------------------------------------------------------------ LX-4 WISP: tall, narrow */
function bWisp(c){const{K,M,B,cbox,cyl,sph,lathe,DC,frame}=c;const st=[];
  st.push(()=>{B('pelvis');
    K.put(cbox(1.22,.5,.86,.07,{tx:.9}),M.drk,0,3.25,.08);K.put(cbox(1.4,.18,.98,.05),M.arm,0,3.49,.08);
    K.put(cbox(.46,.5,.2,.05,{bx:.45}),M.arm,0,3.0,-.37,.15);K.put(cbox(.1,.36,.03,.01,{bx:.5}),M.acc,0,3.02,-.48,.15);
    K.put(cbox(.9,.34,.3,.05),M.arm2,0,3.22,.56,-.25);
    for(const s of S2){K.put(cyl(.29,.29,.4,16),M.drk,s*.98,3.15,.05,0,0,PI/2);K.put(cyl(.34,.34,.08,16),M.arm,s*1.2,3.15,.05,0,0,PI/2);K.put(cyl(.15,.15,.04,10),M.acc,s*1.25,3.15,.05,0,0,PI/2);
      K.put(cbox(.07,.66,.52,.02,{bz:.7}),M.arm2,s*1.31,2.86,.02,0,0,-s*.08)}});
  st.push(()=>{B('torso');
    // slim wedge chest: a V of two armour plates meeting at a forward keel
    K.put(cbox(1.55,1.12,1.45,.1,{tx:1.05,fx:.72}),M.drk,0,4.5,.12);
    for(const s of S2){K.put(cbox(.98,1.12,.17,.05,{tx:.82,bx:.6}),M.arm,s*.39,4.55,-.79,.08,-s*.55,0);K.put(cbox(.05,.8,.18,.015),M.acc,s*.79,4.6,-.55,.08,-s*.55,0);
      K.put(cbox(.22,.92,1.22,.06,{tz:.78}),M.arm2,s*.84,4.52,.22);K.put(cbox(.03,.1,.95,.01),M.acc,s*.955,4.85,.2);
      K.put(cyl(.32,.32,.46,16),M.drk,s*1.2,4.85,.05,0,0,PI/2);K.put(cyl(.36,.36,.06,16),M.arm2,s*1.42,4.85,.05,0,0,PI/2)}
    K.put(cbox(.13,1.0,.16,.03),M.acc,0,4.55,-1.04,.08);
    K.put(cbox(1.24,.3,.42,.05,{tx:.85}),M.arm,0,5.24,-.84,.3);K.put(cbox(1.3,.24,.95,.06,{tx:.82}),M.arm,0,5.14,-.32);
    K.put(cbox(.86,.3,.38,.05,{bx:.6}),M.drk2,0,3.95,-.7,.3);for(let i=0;i<3;i++)K.put(cbox(.66,.03,.05,.01),M.drk,0,3.88+i*.08,-.9,.3);
    K.decal(frame?DC.embF:DC.emb,.3,.3,M.arm,.4,4.75,-.9,.08,PI-.55,0);K.decal(frame?DC.call:DC.n13,.42,.42,M.arm2,.952,4.45,.3,0,PI/2,0);K.decal(DC.text,.38,.38,M.arm2,-.952,4.45,.3,0,-PI/2,0);
    K.decal(DC.haz,.5,.12,M.drk2,0,4.02,-.89,.3,PI,0);
    // back: slim pack, spine vents, side nacelles with hot tips, bells
    K.put(cbox(1.08,1.36,.62,.08,{tx:.78}),M.arm,0,4.5,1.02);for(let i=0;i<4;i++)K.put(cbox(.74,.035,.1,.012),M.drk,0,4.3+i*.18,1.34);
    K.put(cbox(1.3,.34,.62,.06,{bx:.8}),M.drk,0,3.95,1.36);K.put(cbox(1.1,.06,.5,.02),M.acc2,0,4.13,1.36);
    for(const s of S2){K.put(cyl(.13,.17,1.05,14),M.drk,s*.64,4.62,1.2);K.put(cyl(.1,.1,.04,12),M.hot,s*.64,5.14,1.2);for(let i=0;i<3;i++)K.put(cbox(.02,.4,.04,.008),M.hot,s*.555,4.6,.86+i*.1)}
    bells(c,3.86,1.55,.9);
    K.put(cyl(.06,.08,.18,10),M.drk,.72,5.78,.78);
    interior(c,5.36,-.4,.92)});
  st.push(()=>{B('canopy');
    K.put(cbox(1.08,.18,1.12,.06,{tx:.88}),M.arm,0,5.5,-.36);
    K.put(sph(.6,16,10),M.arm,0,5.64,-.4,0,0,0,1,.66,1.08);
    K.put(cbox(.82,.15,.1,.04),M.gls,0,5.7,-.98,.38);K.put(cbox(.64,.045,.03,.01),M.eye,0,5.7,-1.025,.38);
    K.put(cbox(.06,.2,.92,.02,{fy:.4}),M.acc,0,6.0,-.4);
    for(const s of S2){K.put(cyl(.07,.07,.1,12),M.drk,s*.5,5.6,-.82,PI/2);K.put(cyl(.04,.04,.02,10),M.eye,s*.5,5.6,-.875,PI/2)}
    K.put(cbox(1.2,.08,.08,.03),M.drk,0,5.42,-.96);
    B('ant');K.put(cyl(.013,.02,1.25,6),M.stl,.72,6.45,.78);K.put(cbox(.04,.05,.04,.012),M.eye,.72,7.08,.78);K.put(cbox(.15,.025,.025,.01),M.drk,.72,6.05,.78)});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r';B('pod'+sd);
    // long back-swept shoulder vanes
    K.put(cbox(.66,.46,.86,.08,{tz:.8,tx:.85}),M.arm,s*1.58,5.17,.02);K.put(cbox(.3,.36,.44,.05),M.drk,s*1.72,5.44,.22);
    K.put(cbox(.08,.46,2.6,.03,{fy:.35,ky:.5}),M.arm,s*1.82,5.66,1.0,-.3,0,s*.14);K.put(cbox(.09,.05,2.3,.015),M.acc,s*1.85,5.88,.95,-.3,0,s*.14);
    K.put(cbox(.065,.32,1.95,.025,{fy:.45,ky:.5}),M.arm2,s*2.0,5.36,.82,-.18,0,s*.2);K.put(cbox(.04,.08,.25,.01),M.drk,s*2.03,5.5,1.7,-.18,0,s*.2);
    K.decal(DC.warn,.18,.18,M.arm,s*1.87,5.62,.45,-.3,s*PI/2,0)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.62;B('arm'+sd);
    K.put(cbox(.6,.36,.8,.06,{tx:.8}),M.arm,x,4.62,0,0,0,-s*.15);K.put(cbox(.62,.05,.5,.015),M.acc,x,4.77,0,0,0,-s*.15);
    K.put(cbox(.3,.75,.34,.05),M.drk,x,4.25,-.05);K.put(cyl(.04,.04,.6,8),M.stl,s*1.42,4.25,-.05);K.put(cyl(.2,.2,.42,14),M.drk,x,3.95,-.15,0,0,PI/2);
    B('gun'+sd);
    K.put(cbox(.34,.36,1.25,.05,{fx:.8,fy:.85}),M.arm,x,3.88,-.7);K.put(cbox(.36,.05,.9,.015),M.acc2,x,4.07,-.68);
    if(s>0){// one long needle barrel on the right forearm
      K.put(cyl(.085,.095,2.2,12),M.drk,x,3.86,-2.3,PI/2);K.put(cbox(.2,.17,.32,.03),M.drk,x,3.86,-3.38);K.put(cyl(.04,.04,.06,10),M.cav,x,3.86,-3.55,PI/2);
      for(let i=0;i<4;i++)K.put(cyl(.115,.115,.04,12),M.drk2,x,3.86,-1.5-i*.24,PI/2);
      K.put(cbox(.17,.1,1.05,.03),M.arm2,x,3.99,-1.85);K.put(cyl(.05,.05,.5,10),M.drk,x,4.12,-1.0,PI/2);K.put(cyl(.035,.035,.02,10),M.lens,x,4.12,-1.26,PI/2);
      K.put(cbox(.12,.2,.3,.03),M.drk,x,3.68,-1.05);K.decal(DC.n07,.22,.22,M.arm,x+.172,3.88,-.6,0,PI/2,0)}
    else{K.put(cbox(.05,.3,1.0,.02,{fy:.3}),M.bld,x,3.66,-.85);K.put(cyl(.08,.08,.16,10),M.drk,x,3.88,-1.38,PI/2);K.put(cyl(.05,.05,.02,10),M.hot2,x,3.88,-1.47,PI/2);
      K.put(cbox(.24,.28,.3,.04),M.drk,x,3.78,-1.4)}}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',L=legFrame(c,s),x=L.x,T=L.T,Sh=L.Sh,Me=L.Me;
    B('thigh'+sd);K.put(cbox(.3,1.32,.42,.05),M.drk,...at(T,0,0),T.r);K.put(cbox(.5,1.22,.66,.08,{bx:.75,bz:.8}),M.arm,...at(T,0,.04),T.r);
    K.put(cbox(.035,.85,.08,.012),M.acc,...at(T,0,.3,s*.255),T.r);K.decal(DC.haz,.3,.13,M.arm,...at(T,-.28,0,s*.252),T.r,s*PI/2,0);
    K.put(cyl(.26,.26,.52,14),M.drk,x,L.Kn.y,L.Kn.z,0,0,PI/2);
    B('shin'+sd);K.put(cbox(.42,.4,.32,.06,{tz:.55}),M.arm,x,L.Kn.y+.06,L.Kn.z-.25,.35);
    K.put(cbox(.32,1.5,.38,.05),M.drk,...at(Sh,0,0),Sh.r);K.put(cbox(.44,1.2,.18,.05,{tx:.82}),M.arm,...at(Sh,0,.24),Sh.r);K.put(cbox(.08,.85,.04,.012),M.acc,...at(Sh,0,.34),Sh.r);
    // blade fin: a long thin plate off the back of the shin, sweeping up past the knee
    K.put(cbox(.07,2.1,.62,.02,{tz:.3,bz:.55}),M.drk2,...at(Sh,-.32,-.55,s*.05),Sh.r);K.put(cbox(.08,1.75,.06,.012),M.acc,...at(Sh,-.38,-.86,s*.05),Sh.r);
    K.put(cbox(.05,.9,.3,.02,{tz:.4}),M.arm,...at(Sh,.35,-.36,-s*.1),Sh.r+.1);
    K.put(cyl(.2,.2,.46,12),M.drk,x,L.An.y,L.An.z,0,0,PI/2);K.put(cbox(.3,.26,.3,.05,{bz:.5}),M.arm2,x,L.An.y+.05,L.An.z+.22);
    B('meta'+sd);K.put(cbox(.26,.92,.3,.05),M.drk,...at(Me,0,0),Me.r);K.put(cbox(.34,.7,.12,.04),M.arm,...at(Me,0,.18),Me.r);
    B('foot'+sd);K.put(cyl(.18,.18,.42,12),M.drk,x,L.F.y,L.F.z,0,0,PI/2);
    for(const t of S2){K.put(cbox(.22,.18,1.0,.05,{tx:.65,fy:.45,fx:.55}),M.arm,x+t*.17,.1,-.68,0,-t*.1,0);K.put(cbox(.16,.08,.14,.03),M.drk,x+t*.22,.045,-1.18,0,-t*.1,0)}
    K.put(cbox(.14,.16,.6,.04,{ky:.4}),M.arm2,x,.12,.3);K.put(cbox(.66,.05,1.4,.02),M.rub,x,.025,-.4)}});
  st.push(()=>pistons(c,.85));
  return{steps:st,glow(ey,mech){return[['canopy',-.18,5.7,-1.05,ey,.32,'eye'],['canopy',0,5.7,-1.06,ey,.45,'eye',mech?5:0],['canopy',.18,5.7,-1.05,ey,.32,'eye'],
    ['canopy',-.5,5.6,-.89,ey,.2,'eye'],['canopy',.5,5.6,-.89,ey,.2,'eye'],['gun_r',1.62,4.12,-1.28,ey,.16,'eye'],
    ['ant',.72,7.08,.78,ey,.3,'nav'],['pod_l',-1.76,6.27,1.95,ey,.22,'nav'],['pod_r',1.76,6.27,1.95,ey,.22,'nav'],
    ['torso',-.62,5.15,1.18,0x5ae8ff,.42,'hot'],['torso',.62,5.15,1.18,0x5ae8ff,.42,'hot'],
    ['torso',-.5,3.45,1.7,0x9ad8ff,2,'jet'],['torso',.5,3.45,1.7,0x9ad8ff,2,'jet']]},
    hit:[[3.8,.7,2.4,0,5.8,.9],[.5,.65,3.5,1.62,3.88,-1.83],[.45,.6,1.5,-1.62,3.8,-.8]]}}

/* ------------------------------------------------------------------------------------------------ HV-9 BRUNT: very wide */
function bBrunt(c){const{K,M,B,cbox,cyl,sph,lathe,DC,frame}=c;const st=[];
  st.push(()=>{B('pelvis');
    K.put(cbox(1.8,.66,1.2,.1,{tx:.92}),M.drk,0,3.24,.08);K.put(cbox(2.05,.26,1.3,.07),M.arm,0,3.52,.08);
    K.put(cbox(.9,.62,.3,.07,{bx:.6}),M.arm,0,2.98,-.48,.12);K.put(cbox(.14,.44,.03,.01,{bx:.6}),M.acc,0,3.0,-.64,.12);
    K.put(cbox(1.5,.46,.4,.07),M.arm2,0,3.18,.68,-.18);
    // skirt plates over the hips, front and side
    for(const s of S2){K.put(cyl(.4,.4,.5,18),M.drk,s*.98,3.15,.05,0,0,PI/2);K.put(cyl(.45,.45,.1,18),M.arm,s*1.27,3.15,.05,0,0,PI/2);K.put(cyl(.22,.22,.04,12),M.acc,s*1.33,3.15,.05,0,0,PI/2);
      K.put(cbox(.12,.95,1.05,.04,{bz:.85,bx:1.2}),M.arm,s*1.46,2.86,.0,0,0,-s*.12);K.put(cbox(.13,.08,.95,.02),M.acc,s*1.43,3.25,0,0,0,-s*.12);
      K.put(cbox(.62,.7,.1,.03,{bx:1.15}),M.arm2,s*.6,2.9,-.62,.18,s*.12,0);for(let i=0;i<2;i++)K.put(cyl(.035,.035,.04,8),M.stl,s*.6+(i-.5)*.3,3.15,-.67,PI/2)}});
  st.push(()=>{B('torso');
    K.put(cbox(2.7,1.35,2.0,.14,{tx:1.04}),M.drk,0,4.45,.15);
    // sloped glacis plate and heavy cheeks
    K.put(cbox(2.4,1.1,.6,.12,{tx:.82,oz:.3,bx:.92}),M.arm,0,4.42,-1.0);K.put(cbox(1.8,.45,.55,.08,{bx:.7}),M.arm2,0,3.84,-.88,.25);
    for(let i=0;i<3;i++)K.put(cbox(1.5-i*.2,.05,.06,.015),M.drk,0,4.15+i*.25,-1.33+i*.07,.3);
    for(const s of S2){K.put(cbox(.5,1.15,1.0,.08,{fx:.6,tz:.82}),M.arm,s*1.28,4.42,-.86,.1,s*.32,0);K.put(cbox(.06,.8,.55,.02),M.acc,s*1.5,4.45,-1.02,.1,s*.32,0);
      K.put(cbox(.36,1.2,1.8,.08,{tz:.86}),M.arm,s*1.38,4.5,.18);K.put(cbox(.04,.14,1.45,.015),M.acc,s*1.56,4.92,.15);
      K.put(cyl(.5,.5,.6,18),M.drk,s*1.5,4.85,.05,0,0,PI/2);K.put(cbox(.2,.2,.2,.04),M.drk,s*.9,3.95,-1.26)}
    K.decal(frame?DC.embF:DC.emb,.46,.46,M.arm,0,4.38,-1.33,.3,PI,0);K.decal(frame?DC.call:DC.n13,.6,.6,M.arm,1.562,4.35,.3,0,PI/2,0);K.decal(DC.text,.5,.5,M.arm,-1.562,4.35,.3,0,-PI/2,0);
    K.decal(DC.hazW,.9,.14,M.arm2,0,3.86,-1.16,.25,PI,0);
    // low brow: the head sits sunk between the shoulders
    K.put(cbox(1.5,.3,.6,.06,{tx:.86}),M.arm,0,5.16,-.92,.35);K.put(cbox(1.2,.2,.08,.04),M.drk,0,5.02,-1.18,.3);K.put(cbox(1.05,.13,.05,.02),M.gls,0,5.02,-1.22,.3);K.put(cbox(.9,.04,.03,.01),M.eye,0,5.02,-1.245,.3);
    // back: big reactor block, two exhaust stacks, bells
    K.put(cbox(2.1,.7,1.25,.1,{tx:.86,tz:.86}),M.arm,0,5.25,.8);for(let i=0;i<5;i++)K.put(cbox(1.2,.04,.12,.015),M.drk,0,5.62,.45+i*.18);
    K.put(cbox(1.8,1.4,.85,.1),M.drk,0,4.4,1.45);for(let i=0;i<6;i++)K.put(cbox(1.55,.05,.3,.015),M.drk2,0,3.92+i*.19,1.9);
    for(const s of S2){for(let i=0;i<2;i++)K.put(cbox(.03,.6,.06,.01),M.hot,s*.905,4.4,1.3+i*.3);K.put(cyl(.17,.2,.9,14),M.drk2,s*.62,5.7,1.55);K.put(cyl(.13,.13,.04,12),M.hot,s*.62,6.16,1.55);K.put(cyl(.2,.2,.06,14),M.drk,s*.62,5.95,1.55)}
    bells(c,3.86,1.7,1.12);
    K.put(cyl(.08,.1,.2,10),M.drk,.72,5.66,.78);
    interior(c,5.3,-.42,1)});
  st.push(()=>{B('canopy');
    // low armoured head: a flat, wide hatch with a narrow vision block
    K.put(cbox(1.5,.32,1.3,.1,{tx:.82,tz:.9,fy:.6}),M.arm,0,5.48,-.42);K.put(cbox(.12,.05,1.15,.02),M.acc,.38,5.65,-.42);K.put(cbox(.12,.05,1.15,.02),M.acc,-.38,5.65,-.42);
    K.put(cbox(.6,.16,.4,.05,{tx:.7}),M.drk2,0,5.68,-.2);K.put(cyl(.05,.05,.12,10),M.drk,.22,5.78,-.2);K.put(cbox(1.3,.1,.1,.03),M.drk,0,5.34,-1.05);
    B('ant');K.put(cyl(.018,.026,.7,6),M.stl,.72,6.08,.78);K.put(cbox(.05,.06,.05,.015),M.eye,.72,6.45,.78)});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.95;B('pod'+sd);
    // round pauldrons: a big domed shell with a rim band, studs and a hazard stencil
    K.put(new THREE.SphereGeometry(.95,18,8,0,TAU,0,PI*.62),M.arm,x,4.98,.08,0,0,0,1.02,.72,1.1);K.put(cyl(.97,1.0,.22,18),M.drk,x,4.88,.08);
    K.put(cyl(1.0,1.0,.06,18),M.acc,x,4.98,.08);for(let i=0;i<5;i++){const a=-PI*.7+i*PI*.35;K.put(cyl(.05,.05,.05,8),M.stl,x+Math.cos(a)*.6*s,5.48,.08+Math.sin(a)*.62)}
    K.put(cbox(.7,.12,.5,.03),M.drk2,x,5.6,.3);K.put(cbox(.5,.5,.5,.06),M.drk,s*1.6,4.8,.05);K.decal(DC.warn,.26,.26,M.arm,x+s*.85,5.12,.08,0,s*PI/2,0)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.75;B('arm'+sd);
    K.put(cbox(.6,.95,.66,.07),M.drk,x,4.2,-.05);K.put(cyl(.07,.07,.8,8),M.stl,s*1.42,4.2,-.05);K.put(cbox(.7,.3,.7,.05),M.arm2,x,4.55,-.05);
    K.put(cyl(.34,.34,.66,16),M.drk,x,3.95,-.15,0,0,PI/2);
    B('gun'+sd);
    // huge forearm with knuckle plates; scatter muzzles between the knuckles
    K.put(cbox(1.0,1.0,1.55,.12,{fx:.9,fy:.9}),M.arm,x,3.78,-.72);K.put(cbox(1.02,.1,1.2,.03),M.acc,x,4.25,-.68);
    K.put(cbox(.1,.75,1.2,.03),M.arm2,x+s*.53,3.78,-.7);K.put(cbox(.8,.1,1.3,.03),M.drk2,x,3.3,-.7);
    K.put(cbox(.95,.92,.32,.08),M.drk,x,3.76,-1.6);
    for(let i=0;i<4;i++){const ky=4.05-i*.2;K.put(cbox(1.02,.15,.26,.05,{fx:.85}),M.arm,x,ky,-1.82)}
    for(let i=0;i<3;i++){const ky=3.95-i*.2;K.put(cyl(.06,.06,.1,10),M.cav,x-.2*s,ky,-1.95,PI/2);K.put(cyl(.06,.06,.1,10),M.cav,x+.2*s,ky,-1.95,PI/2)}
    K.put(cyl(.13,.13,.6,10),M.rub,x+s*.55,3.55,-.45,PI/2);K.decal(DC.n07,.36,.36,M.arm,x+s*.502,3.85,-.5,0,s*PI/2,0)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',L=legFrame(c,s),x=L.x,T=L.T,Sh=L.Sh,Me=L.Me;
    // thick column legs
    B('thigh'+sd);K.put(cbox(.5,1.38,.6,.06),M.drk,...at(T,0,0),T.r);K.put(cbox(.9,1.32,.98,.12,{bx:.86,bz:.88}),M.arm,...at(T,0,.04),T.r);
    K.put(cbox(.05,.95,.12,.015),M.acc,...at(T,0,.35,s*.46),T.r);K.decal(DC.text,.36,.36,M.arm,...at(T,.1,0,s*.452),T.r,s*PI/2,0);
    K.put(cyl(.4,.4,.7,16),M.drk,x,L.Kn.y,L.Kn.z,0,0,PI/2);
    B('shin'+sd);K.put(cbox(.72,.6,.48,.08,{tz:.6}),M.arm,x,L.Kn.y+.08,L.Kn.z-.32,.35);
    K.put(cbox(.56,1.6,.6,.06),M.drk,...at(Sh,0,0),Sh.r);K.put(cbox(.82,1.36,.32,.08,{tx:.88}),M.arm,...at(Sh,0,.3),Sh.r);
    for(const t of S2)K.put(cbox(.12,1.2,.5,.04),M.arm2,...at(Sh,.05,.05,t*.43),Sh.r);K.put(cbox(.12,.9,.04,.015),M.acc,...at(Sh,0,.47),Sh.r);
    K.put(cyl(.3,.3,.66,14),M.drk,x,L.An.y,L.An.z,0,0,PI/2);K.put(cbox(.5,.36,.42,.06,{bz:.5}),M.arm2,x,L.An.y+.05,L.An.z+.28);
    B('meta'+sd);K.put(cbox(.42,1.0,.48,.06),M.drk,...at(Me,0,0),Me.r);K.put(cbox(.6,.8,.2,.05),M.arm,...at(Me,0,.25),Me.r);
    B('foot'+sd);K.put(cyl(.2,.2,.6,12),M.drk,x,L.F.y,L.F.z,0,0,PI/2);
    for(const t of[-1,0,1]){K.put(cbox(.34,.26,1.0,.07,{tx:.72,fy:.6,fx:.8}),M.arm,x+t*.33,.13,-.66,0,-t*.1,0);K.put(cbox(.28,.12,.18,.03),M.drk,x+t*.38,.06,-1.17,0,-t*.1,0)}
    K.put(cbox(.4,.26,.62,.06,{fy:.6}),M.arm2,x,.13,.28);K.put(cbox(1.15,.06,1.6,.02),M.rub,x,.03,-.4)}});
  st.push(()=>pistons(c,1.3));
  return{steps:st,glow(ey,mech){return[['torso',-.3,5.02,-1.27,ey,.42,'eye'],['torso',0,5.02,-1.27,ey,.5,'eye',mech?5:0],['torso',.3,5.02,-1.27,ey,.42,'eye'],
    ['ant',.72,6.46,.78,ey,.3,'nav'],['pod_l',-1.95,5.62,.55,ey,.18,'nav'],['pod_r',1.95,5.62,.55,ey,.18,'nav'],
    ['torso',-.62,6.17,1.55,0xff6a2a,.55,'hot'],['torso',.62,6.17,1.55,0xff6a2a,.55,'hot'],['torso',-.91,4.4,1.45,0xff6a2a,.5,'hot'],['torso',.91,4.4,1.45,0xff6a2a,.5,'hot'],
    ['torso',-.5,3.45,1.86,0xff9a4a,2.4,'jet'],['torso',.5,3.45,1.86,0xff9a4a,2.4,'jet']]},
    hit:[[6.0,1.6,2.0,0,5.1,.1],[1.25,1.1,2.1,1.83,3.78,-.98],[1.25,1.1,2.1,-1.83,3.78,-.98]]}}

/* ------------------------------------------------------------------------------------------------ LB-2 SUNDER: artillery */
function bSunder(c){const{K,M,B,cbox,cyl,sph,lathe,DC,frame}=c;const st=[];
  st.push(()=>{B('pelvis');
    K.put(cbox(1.55,.6,1.1,.08,{tx:.92}),M.drk,0,3.25,.1);K.put(cbox(1.78,.22,1.2,.06),M.arm,0,3.5,.1);
    K.put(cbox(.76,.52,.26,.06,{bx:.55}),M.arm,0,3.0,-.42,.15);K.put(cbox(.12,.4,.03,.01,{bx:.6}),M.acc,0,3.02,-.555,.15);
    K.put(cbox(1.3,.42,.38,.06),M.arm2,0,3.2,.66,-.2);K.put(cbox(1.0,.25,.5,.05),M.drk2,0,2.95,.55);
    for(const s of S2){K.put(cyl(.36,.36,.44,18),M.drk,s*.98,3.15,.05,0,0,PI/2);K.put(cyl(.41,.41,.09,18),M.arm,s*1.24,3.15,.05,0,0,PI/2);K.put(cyl(.2,.2,.04,12),M.acc,s*1.29,3.15,.05,0,0,PI/2)}});
  st.push(()=>{B('torso');
    // boxy hull leaning forward over the hips
    K.put(cbox(2.2,1.3,2.15,.1,{tx:.98,oz:-.3}),M.drk,0,4.45,.05,-.1);
    K.put(cbox(2.1,1.15,.7,.08,{tx:.9,bx:.96}),M.arm,0,4.38,-1.12,-.1);K.put(cbox(1.6,.4,.5,.06,{bx:.75}),M.arm2,0,3.8,-.98,.15);
    for(const s of S2){K.put(cbox(.34,1.2,2.0,.07,{tz:.9,oz:-.2}),M.arm,s*1.18,4.45,.05,-.1);K.put(cbox(.04,.12,1.7,.015),M.acc,s*1.35,4.85,0,-.1);
      K.put(cbox(.5,.08,.5,.02),M.drk2,s*.7,5.12,-1.0,-.1);K.put(cyl(.42,.42,.5,18),M.drk,s*1.4,4.85,.05,0,0,PI/2);K.put(cbox(.16,.16,.16,.03),M.drk,s*.78,3.92,-1.32)}
    for(let i=0;i<4;i++)K.put(cbox(.05,.6,.03,.01),M.drk,-.6+i*.4,4.35,-1.49,-.1);
    K.decal(frame?DC.embF:DC.emb,.36,.36,M.arm,.62,4.6,-1.48,-.1,PI,0);K.decal(frame?DC.call:DC.n13,.5,.5,M.arm,1.352,4.38,.1,-.1,PI/2,0);K.decal(DC.text,.44,.44,M.arm,-1.352,4.38,.1,-.1,-PI/2,0);
    K.decal(DC.chev,.5,.18,M.arm2,0,3.86,-1.24,.15,PI,0);
    // narrow visor slit across the front of the head block
    K.put(cbox(1.6,.42,.7,.07,{tx:.9}),M.arm,0,5.2,-1.05,-.1);K.put(cbox(1.3,.12,.1,.03),M.drk,0,5.12,-1.42,-.1);K.put(cbox(1.15,.06,.05,.015),M.gls,0,5.12,-1.46,-.1);K.put(cbox(1.0,.025,.03,.01),M.eye,0,5.12,-1.48,-.1);
    K.put(cyl(.08,.08,.12,12),M.drk,.66,4.82,-1.47,PI/2-.1);K.put(cyl(.05,.05,.02,10),M.eye,.66,4.82,-1.535,PI/2-.1);
    // back: ammo magazine, feed chutes, bells
    K.put(cbox(1.7,1.3,.8,.1),M.drk,0,4.5,1.38);for(let i=0;i<5;i++)K.put(cbox(1.5,.05,.3,.015),M.drk2,0,4.0+i*.22,1.8);
    for(const s of S2){for(let i=0;i<3;i++)K.put(cbox(.03,.55,.05,.01),M.hot,s*.865,4.5,1.2+i*.18);K.put(cbox(.3,.6,.3,.04),M.arm2,s*.62,5.35,1.25,-.3)}
    bells(c,3.86,1.62,1);
    K.put(cyl(.08,.1,.2,10),M.drk,.72,5.78,.78);
    interior(c,5.36,-.45,1)});
  st.push(()=>{B('canopy');
    K.put(cbox(1.65,.34,1.38,.1,{tx:.88,tz:.9,fy:.7}),M.arm,0,5.6,-.5);K.put(cbox(.14,.05,1.2,.02),M.acc,.42,5.78,-.5);K.put(cbox(.14,.05,1.2,.02),M.acc,-.42,5.78,-.5);
    K.put(cbox(.4,.12,.4,.04),M.drk2,-.3,5.82,-.25);K.put(cyl(.1,.1,.06,12),M.lens,-.3,5.9,-.25);
    B('ant');K.put(cyl(.016,.024,.95,6),M.stl,.72,6.32,.78);K.put(cbox(.05,.06,.05,.015),M.eye,.72,6.82,.78);K.put(cbox(.36,.03,.03,.01),M.drk,.72,6.15,.78);K.put(cbox(.03,.03,.36,.01),M.drk,.72,6.15,.78)});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r';B('pod'+sd);
    // tall mortar tubes over the back, angled up and forward
    const tx=s*.92,ty=6.15,tz=1.05,rx=-.38,A=(k,dx)=>[tx+(dx||0),ty+Math.cos(rx)*k,tz+Math.sin(rx)*k];
    K.put(cbox(.7,.5,.8,.08),M.arm,s*1.55,5.18,.3);K.put(cbox(.5,.45,.7,.05),M.drk,s*1.12,5.3,.95);K.put(cbox(.36,.3,.5,.05),M.arm2,s*1.1,5.0,1.45);
    K.put(cyl(.27,.3,2.5,16),M.drk,...A(0),rx);K.put(cyl(.34,.34,.16,16),M.arm,...A(-1.0),rx);K.put(cyl(.33,.33,.12,16),M.arm,...A(.15),rx);
    K.put(cyl(.31,.31,.07,16),M.acc,...A(.75),rx);K.put(cyl(.31,.29,.14,16),M.drk2,...A(1.2),rx);K.put(cyl(.22,.22,.02,14),M.cav,...A(1.275),rx);
    K.put(cbox(.12,1.8,.14,.03),M.arm2,...A(0,s*.31),rx);K.decal(DC.hazW,.6,.08,M.arm,...A(-.2,s*.375),rx,s*PI/2,0)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.66;B('arm'+sd);
    // loader arms: shell rack on the forearm, short spotter cannon
    K.put(cbox(.82,.42,1.05,.08,{tx:.8,tz:.9}),M.arm,s*1.8,4.56,0,0,0,-s*.18);K.put(cbox(.4,.82,.48,.06),M.drk,x,4.22,-.05);K.put(cyl(.06,.06,.7,8),M.stl,s*1.42,4.22,-.05);
    K.put(cyl(.26,.26,.5,16),M.drk,x,3.95,-.15,0,0,PI/2);
    B('gun'+sd);
    K.put(cbox(.56,.58,1.3,.08,{fx:.85,fy:.85}),M.arm,x,3.85,-.72);K.put(cbox(.58,.08,.95,.02),M.acc,x,4.12,-.68);
    for(let i=0;i<3;i++){K.put(cyl(.1,.1,.42,12),M.arm2,x+s*.36,3.95-i*.2,-.7,PI/2);K.put(cyl(.07,.07,.03,10),M.hot2,x+s*.36,3.95-i*.2,-.93,PI/2)}
    K.put(cyl(.16,.18,.6,14),M.drk,x,3.82,-1.6,PI/2);K.put(cbox(.3,.2,.22,.04),M.drk,x,3.82,-1.95);K.put(cyl(.07,.07,.24,10),M.stl,x,3.82,-2.0,PI/2)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',L=legFrame(c,s),x=L.x,T=L.T,Sh=L.Sh,Me=L.Me;
    B('thigh'+sd);K.put(cbox(.38,1.36,.5,.05),M.drk,...at(T,0,0),T.r);K.put(cbox(.68,1.3,.82,.09,{bx:.8,bz:.85}),M.arm,...at(T,0,.04),T.r);
    K.put(cbox(.04,.9,.1,.015),M.acc,...at(T,0,.3,s*.355),T.r);K.decal(DC.haz,.36,.16,M.arm,...at(T,-.3,0,s*.342),T.r,s*PI/2,0);
    K.put(cyl(.3,.3,.6,16),M.drk,x,L.Kn.y,L.Kn.z,0,0,PI/2);
    B('shin'+sd);K.put(cbox(.52,.46,.36,.07,{tz:.55}),M.arm,x,L.Kn.y+.06,L.Kn.z-.27,.35);
    K.put(cbox(.42,1.55,.46,.06),M.drk,...at(Sh,0,0),Sh.r);K.put(cbox(.58,1.25,.2,.06,{tx:.85}),M.arm,...at(Sh,0,.27),Sh.r);
    // stabiliser spade on the calf: hinged plate pointing down-back with a ram
    K.put(cbox(.66,1.35,.13,.04,{bx:1.3,tx:.8}),M.arm2,...at(Sh,.3,-.5),Sh.r-.4);K.put(cbox(.82,.14,.22,.03),M.acc,...at(Sh,.95,-.78),Sh.r-.4);
    for(const t of S2)K.put(cbox(.05,.9,.08,.015),M.drk,...at(Sh,.25,-.58,t*.24),Sh.r-.4);
    K.put(cyl(.07,.07,.8,8),M.stl,...at(Sh,.05,-.32,s*.2),Sh.r-.22);K.put(cbox(.26,.24,.24,.04),M.drk,...at(Sh,-.45,-.32),Sh.r);
    K.put(cyl(.24,.24,.52,14),M.drk,x,L.An.y,L.An.z,0,0,PI/2);K.put(cbox(.36,.3,.36,.05,{bz:.5}),M.arm2,x,L.An.y+.05,L.An.z+.24);
    B('meta'+sd);K.put(cbox(.3,.96,.36,.05),M.drk,...at(Me,0,0),Me.r);K.put(cbox(.42,.75,.14,.04),M.arm,...at(Me,0,.2),Me.r);
    B('foot'+sd);K.put(cyl(.2,.2,.46,12),M.drk,x,L.F.y,L.F.z,0,0,PI/2);
    // wide pad feet
    K.put(cbox(.78,.22,1.2,.07,{tx:.8,fy:.55}),M.arm,x,.11,-.6);K.put(cbox(.7,.1,.2,.03),M.drk,x,.05,-1.22);
    K.put(cbox(.3,.2,.56,.05,{fy:.6}),M.arm2,x,.1,.24);K.put(cbox(.9,.06,1.6,.02),M.rub,x,.03,-.4)}});
  st.push(()=>pistons(c,1));
  return{steps:st,glow(ey,mech){return[['torso',-.3,5.12,-1.5,ey,.36,'eye'],['torso',0,5.12,-1.51,ey,.48,'eye',mech?5:0],['torso',.3,5.12,-1.5,ey,.36,'eye'],
    ['torso',.66,4.82,-1.55,ey,.26,'eye'],['canopy',-.3,5.93,-.25,ey,.22,'eye'],
    ['ant',.72,6.83,.78,ey,.3,'nav'],['pod_l',-.92,7.4,1.55,0xff6a2a,.4,'hot'],['pod_r',.92,7.4,1.55,0xff6a2a,.4,'hot'],
    ['torso',-.87,4.5,1.38,0xff6a2a,.5,'hot'],['torso',.87,4.5,1.38,0xff6a2a,.5,'hot'],
    ['torso',-.5,3.45,1.78,0xff9a4a,2.2,'jet'],['torso',.5,3.45,1.78,0xff9a4a,2.2,'jet']]},
    hit:[[.75,2.6,.75,.92,6.2,1.05],[.75,2.6,.75,-.92,6.2,1.05]]}}

/* ------------------------------------------------------------------------------------------------ SH-6 PALISADE: defender */
function bPalisade(c){const{K,M,B,cbox,cyl,sph,lathe,DC,frame}=c;const st=[];
  st.push(()=>{B('pelvis');
    K.put(cbox(1.45,.6,1.05,.08,{tx:.92}),M.drk,0,3.25,.08);K.put(cbox(1.66,.22,1.16,.06),M.arm,0,3.5,.08);
    K.put(cbox(.7,.56,.26,.06,{bx:.55}),M.arm,0,3.0,-.42,.15);K.put(cbox(.12,.4,.03,.01,{bx:.6}),M.acc,0,3.02,-.555,.15);
    K.put(cbox(1.2,.4,.35,.06),M.arm2,0,3.2,.62,-.2);
    for(const s of S2){K.put(cyl(.36,.36,.44,18),M.drk,s*.98,3.15,.05,0,0,PI/2);K.put(cyl(.42,.42,.09,18),M.arm,s*1.24,3.15,.05,0,0,PI/2);K.put(cyl(.2,.2,.04,12),M.acc,s*1.29,3.15,.05,0,0,PI/2);
      K.put(cbox(.1,.7,.8,.03,{bz:.8}),M.arm2,s*1.36,2.9,.05,0,0,-s*.1)}});
  st.push(()=>{B('torso');
    // broad trapezoid: wide at the shoulders, narrow at the waist
    K.put(cbox(2.7,1.4,1.85,.12,{bx:.62,tx:1.0}),M.drk,0,4.5,.15);
    K.put(cbox(2.55,1.25,.6,.1,{bx:.6,tx:.95,oz:.2}),M.arm,0,4.5,-.92);K.put(cbox(1.2,.36,.5,.06,{bx:.7}),M.arm2,0,3.86,-.82,.25);
    for(const s of S2){K.put(cbox(.5,.6,1.7,.08,{tz:.88}),M.arm,s*1.3,4.98,.15);K.put(cbox(.05,.1,1.4,.015),M.acc,s*1.55,5.12,.12);
      K.put(cbox(.9,.06,.05,.015),M.acc2,s*.7,5.12,-1.23,.2,s*.18,0);K.put(cyl(.44,.44,.55,18),M.drk,s*1.45,4.85,.05,0,0,PI/2)}
    // chest projector lens: a big ringed lens in the middle of the chest
    K.put(cyl(.36,.4,.18,24),M.drk,0,4.55,-1.24,PI/2);K.put(cyl(.42,.42,.06,24),M.acc,0,4.55,-1.2,PI/2);K.put(cyl(.27,.27,.05,20),M.lens,0,4.55,-1.335,PI/2);
    K.put(cyl(.1,.1,.04,12),M.gls,0,4.55,-1.36,PI/2);for(let i=0;i<4;i++){const a=i*PI/2+PI/4;K.put(cbox(.08,.08,.08,.02),M.stl,Math.cos(a)*.36,4.55+Math.sin(a)*.36,-1.3)}
    K.decal(frame?DC.embF:DC.emb,.32,.32,M.arm,-.8,4.5,-1.21,.0,PI,0);K.decal(frame?DC.call:DC.n13,.5,.5,M.arm,1.555,4.98,.25,0,PI/2,0);K.decal(DC.text,.44,.44,M.arm,-1.555,4.98,.25,0,-PI/2,0);
    K.decal(DC.haz,.6,.14,M.arm2,0,3.92,-1.08,.25,PI,0);
    // visor
    K.put(cbox(1.5,.26,.12,.04),M.drk,0,5.06,-1.15,.2);K.put(cbox(1.3,.15,.06,.02),M.gls,0,5.06,-1.2,.2);K.put(cbox(1.1,.04,.03,.01),M.eye,0,5.06,-1.225,.2);
    // back: plain armoured pack, crest along the spine, bells
    K.put(cbox(1.9,.7,1.2,.1,{tx:.85,tz:.85}),M.arm,0,5.3,.8);K.put(cbox(1.5,1.3,.76,.1),M.drk,0,4.45,1.36);
    for(let i=0;i<6;i++)K.put(cbox(1.3,.05,.3,.015),M.drk2,0,3.98+i*.18,1.84);
    for(let i=0;i<6;i++){const z=.25+i*.33,y=5.95-i*i*.09,h=.75-i*.06;K.put(cbox(.12,h,.3,.02,{tz:.45}),i%2?M.arm2:M.arm,0,y,z,-.25);K.put(cbox(.13,.06,.22,.01),M.acc,0,y+h/2-.02,z-.06,-.25)}
    for(const s of S2)for(let i=0;i<3;i++)K.put(cbox(.03,.55,.05,.01),M.hot,s*.765,4.45,1.2+i*.15);
    bells(c,3.86,1.62,1);
    K.put(cyl(.08,.1,.2,10),M.drk,.72,5.78,.78);
    interior(c,5.38,-.45,1)});
  st.push(()=>{B('canopy');
    K.put(cbox(1.7,.36,1.4,.1,{tx:.85,tz:.9,fy:.7}),M.arm,0,5.6,-.44);K.put(cbox(.14,.05,1.2,.02),M.acc,.44,5.79,-.44);K.put(cbox(.14,.05,1.2,.02),M.acc,-.44,5.79,-.44);
    K.put(cbox(1.4,.1,.1,.03),M.drk,0,5.45,-1.12);K.put(cbox(.12,.2,.8,.03,{fy:.5}),M.arm2,0,5.85,-.3);
    B('ant');K.put(cyl(.016,.024,.85,6),M.stl,.72,6.28,.78);K.put(cbox(.05,.06,.05,.015),M.eye,.72,6.72,.78)});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.85;B('pod'+sd);
    // compact shoulder blocks with wall emitter nodes
    K.put(cbox(.9,.7,1.25,.09,{tz:.9,tx:.85}),M.arm,x,5.25,.1);K.put(cbox(.7,.05,1.1,.02),M.acc,x,5.61,.12);K.put(cbox(.08,.5,1.0,.03),M.arm2,x+s*.46,5.2,.12);
    for(let i=0;i<2;i++){K.put(cyl(.12,.12,.14,12),M.drk2,x+s*.2,5.25,-.45+i*.4,0,0,PI/2);K.put(cyl(.08,.08,.03,10),M.hot2,x+s*.28,5.25,-.45+i*.4,0,0,PI/2)}
    K.decal(DC.warn,.22,.22,M.arm,x+s*.452,5.3,.55,0,s*PI/2,0)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.62;B('arm'+sd);
    K.put(cbox(.86,.45,1.1,.08,{tx:.8,tz:.9}),M.arm,s*1.78,4.56,0,0,0,-s*.18);K.put(cbox(.42,.85,.5,.06),M.drk,x,4.22,-.05);K.put(cyl(.06,.06,.72,8),M.stl,s*1.38,4.22,-.05);
    K.put(cyl(.27,.27,.52,16),M.drk,x,3.95,-.15,0,0,PI/2);
    B('gun'+sd);
    if(s<0){// slab shield plate standing on the outside of the left forearm
      K.put(cbox(.52,.55,1.2,.07),M.drk,x,3.85,-.7);
      K.put(cbox(.22,2.5,1.7,.08,{tx:.88,bx:.92,fy:.92}),M.arm,x-.42,3.75,-.9);K.put(cbox(.24,2.2,.1,.03),M.acc,x-.43,3.75,-1.72);
      K.put(cbox(.05,2.1,1.4,.02),M.arm2,x-.545,3.75,-.88);for(let i=0;i<3;i++)K.put(cbox(.06,.06,1.2,.015),M.drk,x-.57,4.5-i*.75,-.88);
      K.decal(DC.hazW,1.2,.12,M.arm2,x-.575,2.62,-.88,0,-PI/2,0);K.decal(DC.n07,.42,.42,M.arm2,x-.575,4.15,-.6,0,-PI/2,0);
      K.put(cbox(.3,.12,.5,.03),M.drk,x-.2,4.4,-.7)}
    else{// stave carbine: boxy receiver with a long shroud
      K.put(cbox(.6,.6,1.4,.08,{fx:.85,fy:.85}),M.arm,x,3.85,-.75);K.put(cbox(.62,.08,1.0,.02),M.acc,x,4.13,-.7);
      K.put(cbox(.34,.34,1.3,.05),M.drk,x,3.82,-1.95);for(let i=0;i<5;i++)K.put(cbox(.36,.04,.08,.01),M.drk2,x,4.0,-1.5-i*.2);
      K.put(cbox(.2,.2,.2,.04),M.drk2,x,3.82,-2.66);K.put(cyl(.06,.06,.04,10),M.hot2,x,3.82,-2.77,PI/2);K.put(cbox(.12,.24,.3,.03),M.drk,x,3.55,-1.0);
      K.put(cyl(.12,.12,.62,10),M.rub,s*1.97,3.72,-.5,PI/2)}}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',L=legFrame(c,s),x=L.x,T=L.T,Sh=L.Sh,Me=L.Me;
    B('thigh'+sd);K.put(cbox(.38,1.36,.52,.05),M.drk,...at(T,0,0),T.r);K.put(cbox(.7,1.3,.84,.09,{bx:.8,bz:.85}),M.arm,...at(T,0,.04),T.r);
    K.put(cbox(.04,.9,.1,.015),M.acc,...at(T,0,.3,s*.365),T.r);K.decal(DC.text,.3,.3,M.arm,...at(T,.2,0,s*.352),T.r,s*PI/2,0);
    K.put(cyl(.32,.32,.6,16),M.drk,x,L.Kn.y,L.Kn.z,0,0,PI/2);
    B('shin'+sd);
    // big knee guards
    K.put(cbox(.68,.7,.42,.08,{tz:.5,bx:.8}),M.arm,x,L.Kn.y+.08,L.Kn.z-.32,.35);K.put(cbox(.7,.08,.3,.02),M.acc,x,L.Kn.y+.4,L.Kn.z-.38,.35);
    K.put(cbox(.42,1.55,.46,.06),M.drk,...at(Sh,0,0),Sh.r);K.put(cbox(.62,1.25,.22,.06,{tx:.85}),M.arm,...at(Sh,0,.28),Sh.r);
    K.put(cyl(.24,.24,.54,14),M.drk,x,L.An.y,L.An.z,0,0,PI/2);K.put(cbox(.38,.3,.36,.05,{bz:.5}),M.arm2,x,L.An.y+.05,L.An.z+.24);
    B('meta'+sd);K.put(cbox(.3,.96,.36,.05),M.drk,...at(Me,0,0),Me.r);K.put(cbox(.44,.75,.14,.04),M.arm,...at(Me,0,.2),Me.r);
    B('foot'+sd);K.put(cyl(.2,.2,.48,12),M.drk,x,L.F.y,L.F.z,0,0,PI/2);
    for(const t of S2){K.put(cbox(.32,.22,.95,.06,{tx:.72,fy:.6,fx:.8}),M.arm,x+t*.21,.11,-.66,0,-t*.08,0);K.put(cbox(.26,.1,.16,.03),M.drk,x+t*.26,.055,-1.15,0,-t*.08,0)}
    K.put(cbox(.3,.2,.56,.05,{fy:.6}),M.arm2,x,.1,.24);K.put(cbox(.82,.06,1.5,.02),M.rub,x,.03,-.4)}});
  st.push(()=>pistons(c,1.05));
  return{steps:st,glow(ey,mech){return[['torso',0,4.55,-1.38,ey,.7,'eye',mech?5:0],['torso',-.35,5.06,-1.24,ey,.4,'eye'],['torso',.35,5.06,-1.24,ey,.4,'eye'],
    ['ant',.72,6.73,.78,ey,.3,'nav'],['pod_l',-2.13,5.25,-.45,ey,.2,'nav'],['pod_r',2.13,5.25,-.45,ey,.2,'nav'],
    ['torso',-.78,4.45,1.36,0xff6a2a,.5,'hot'],['torso',.78,4.45,1.36,0xff6a2a,.5,'hot'],
    ['torso',-.5,3.45,1.78,0xff9a4a,2.2,'jet'],['torso',.5,3.45,1.78,0xff9a4a,2.2,'jet']]},
    hit:[[.5,2.6,1.8,-2.42,3.75,-.95],[.8,.75,2.8,1.7,3.8,-1.42]]}}

/* ------------------------------------------------------------------------------------------------ GV-5 GYRE: control */
function bGyre(c){const{K,M,B,cbox,cyl,sph,lathe,DC,frame}=c;const st=[];
  st.push(()=>{B('pelvis');
    K.put(cyl(.58,.66,.55,18),M.drk,0,3.25,.08);K.put(cyl(.66,.62,.2,20),M.arm,0,3.52,.08);
    K.put(cbox(.5,.5,.22,.05,{bx:.5}),M.arm,0,3.0,-.42,.15);K.put(cbox(.1,.36,.03,.01,{bx:.5}),M.acc,0,3.02,-.53,.15);
    for(const s of S2){K.put(cyl(.3,.3,.42,16),M.drk,s*.98,3.15,.05,0,0,PI/2);K.put(sph(.36,12,8),M.arm,s*1.2,3.15,.05,0,0,0,.45,1,1);K.put(cyl(.14,.14,.04,10),M.acc,s*1.37,3.15,.05,0,0,PI/2)}});
  st.push(()=>{B('torso');
    // slender rounded torso: an egg-shaped core with a smooth chest shell
    K.put(lathe([[.01,3.7],[.62,3.8],[.84,4.2],[.88,4.7],[.8,5.1],[.55,5.32],[.01,5.36]],20),M.drk,0,0,.15,0,0,0,1,1,1.1);
    K.put(sph(.9,18,10),M.arm,0,4.58,-.3,0,0,0,.92,.95,.78);
    K.put(cbox(.1,1.1,.14,.03),M.acc,0,4.45,-1.02,.1);for(const s of S2){K.put(cbox(.05,.75,.3,.015),M.acc2,s*.55,4.5,-.88,.05,-s*.5,0);K.put(sph(.36,12,8),M.drk,s*1.2,4.85,.05)}
    K.decal(frame?DC.embF:DC.emb,.3,.3,M.arm,-.42,4.75,-1.0,.1,PI+.4,0);K.decal(frame?DC.call:DC.n13,.42,.42,M.arm,.98,4.5,.0,0,PI/2,0);
    K.put(cbox(.8,.26,.4,.05,{bx:.6}),M.drk2,0,3.98,-.78,.3);
    // back: halo mount and ring standing on the back, struts, bells
    K.put(cbox(1.0,1.2,.6,.1,{tx:.8}),M.arm2,0,4.5,1.0);for(let i=0;i<3;i++)K.put(cbox(.7,.035,.1,.012),M.drk,0,4.3+i*.2,1.31);
    K.put(cbox(1.25,.32,.55,.06,{bx:.8}),M.drk,0,3.92,1.3);
    K.put(cyl(.22,.22,.5,14),M.drk,0,5.0,1.35,PI/2);K.put(cyl(.3,.3,.08,16),M.acc,0,5.0,1.62,PI/2);
    K.put(new THREE.TorusGeometry(1.25,.085,8,36),M.arm,0,5.45,1.62);K.put(new THREE.TorusGeometry(1.25,.035,6,36),M.hot2,0,5.45,1.58);
    for(const s of S2){K.put(cbox(.08,.9,.08,.02),M.drk,s*.44,5.15,1.6,0,0,s*.6);K.put(cbox(.08,.08,.42,.02),M.drk,s*1.25,5.45,1.45)}
    for(let i=0;i<6;i++){const a=i/6*TAU;K.put(cbox(.12,.12,.16,.03),M.drk2,Math.cos(a)*1.25,5.45+Math.sin(a)*1.25,1.62,0,0,a)}
    bells(c,3.86,1.45,.9);
    K.put(cyl(.06,.08,.18,10),M.drk,.72,5.6,.78);
    interior(c,5.3,-.4,.72)});
  st.push(()=>{B('canopy');
    // tall forked head
    K.put(cbox(1.2,.82,1.2,.14,{tx:.66,tz:.82,fy:.75}),M.arm,0,5.78,-.42);K.put(cbox(.8,.12,.08,.04),M.gls,0,5.78,-1.04,.2);K.put(cbox(.64,.04,.03,.01),M.eye,0,5.78,-1.08,.2);
    for(const s of S2){K.put(cbox(.14,1.05,.22,.04,{tx:.5}),M.arm2,s*.3,6.4,-.3,-.12,0,-s*.22);K.put(cbox(.05,.85,.05,.012),M.acc,s*.36,6.4,-.42,-.12,0,-s*.22);K.put(cbox(.06,.08,.08,.02),M.eye,s*.43,6.92,-.36)}
    K.put(cbox(.9,.08,.08,.03),M.drk,0,5.42,-.98);
    B('ant');K.put(cyl(.013,.02,.8,6),M.stl,.72,6.2,.78);K.put(cbox(.04,.05,.04,.012),M.eye,.72,6.62,.78)});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.7;B('pod'+sd);
    // small rounded shoulder shells
    K.put(sph(.55,14,8),M.arm,x,5.1,.05,0,0,0,1,.75,1.15);K.put(cyl(.58,.58,.08,16),M.acc,x,4.98,.05);K.put(cbox(.4,.08,.3,.02),M.drk2,x,5.48,.2)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',x=s*1.6;B('arm'+sd);
    K.put(cbox(.3,.8,.32,.05),M.drk,x,4.22,-.05);K.put(cyl(.045,.045,.6,8),M.stl,s*1.4,4.22,-.05);K.put(sph(.22,12,8),M.drk,x,3.95,-.15);
    B('gun'+sd);
    // thin forearm with twin prong emitters and a coil between them
    K.put(cyl(.2,.24,1.1,14),M.arm,x,3.88,-.7,PI/2);K.put(cyl(.25,.25,.08,14),M.acc,x,3.88,-.4,PI/2);
    for(const t of S2){K.put(cbox(.07,.08,1.15,.02,{fx:.4}),M.arm2,x+t*.15,3.88,-1.7);K.put(cbox(.05,.05,.05,.015),M.hot2,x+t*.15,3.88,-2.3)}
    for(let i=0;i<4;i++)K.put(cyl(.09,.09,.05,12),M.hot2,x,3.88,-1.3-i*.2,PI/2);K.put(cyl(.04,.04,.9,8),M.stl,x,3.88,-1.6,PI/2);
    K.put(cbox(.14,.2,.3,.03),M.drk,x,3.66,-.8)}});
  st.push(()=>{for(const s of S2){const sd=s<0?'_l':'_r',L=legFrame(c,s),x=L.x,T=L.T,Sh=L.Sh,Me=L.Me;
    B('thigh'+sd);K.put(cyl(.22,.18,1.3,12),M.drk,...at(T,0,0),T.r);K.put(cyl(.32,.26,1.15,14),M.arm,...at(T,0,.05),T.r,0,0,1,1,1.15);
    K.put(cbox(.04,.8,.08,.012),M.acc,...at(T,0,.33),T.r);
    K.put(sph(.27,12,8),M.drk,x,L.Kn.y,L.Kn.z);K.put(cyl(.3,.3,.06,14),M.acc,x,L.Kn.y,L.Kn.z,0,0,PI/2);
    B('shin'+sd);K.put(cyl(.18,.14,1.5,12),M.drk,...at(Sh,0,0),Sh.r);K.put(cyl(.26,.2,1.2,14),M.arm,...at(Sh,-.05,.08),Sh.r,0,0,1,1,1.2);
    K.put(cbox(.06,.7,.06,.015),M.hot2,...at(Sh,0,.33),Sh.r);
    K.put(sph(.2,12,8),M.drk,x,L.An.y,L.An.z);
    B('meta'+sd);K.put(cyl(.13,.11,.92,10),M.drk,...at(Me,0,0),Me.r);K.put(cbox(.3,.6,.12,.04),M.arm,...at(Me,0,.15),Me.r);
    B('foot'+sd);K.put(sph(.17,10,8),M.drk,x,L.F.y,L.F.z);
    for(const t of S2){K.put(cbox(.18,.16,.9,.05,{tx:.5,fy:.35,fx:.4}),M.arm,x+t*.16,.09,-.66,0,-t*.14,0)}
    K.put(cbox(.12,.12,.5,.03,{ky:.4}),M.arm2,x,.1,.28);K.put(cbox(.6,.05,1.3,.02),M.rub,x,.025,-.4)}});
  st.push(()=>pistons(c,.8));
  // glow: halo nodes (tag 'halo') are animated around the ring in frame() (offsets rewritten each frame)
  const halo=[];for(let i=0;i<6;i++){const a=i/6*TAU;halo.push(['torso',Math.cos(a)*1.25,5.45+Math.sin(a)*1.25,1.62,0,.3,'halo'])}
  return{steps:st,glow(ey,mech){return[['canopy',-.2,5.78,-1.1,ey,.3,'eye'],['canopy',0,5.78,-1.11,ey,.45,'eye',mech?5:0],['canopy',.2,5.78,-1.1,ey,.3,'eye'],
    ['canopy',-.43,6.95,-.36,ey,.22,'eye'],['canopy',.43,6.95,-.36,ey,.22,'eye'],
    ['gun_l',-1.45,3.88,-2.33,ey,.16,'eye'],['gun_l',-1.75,3.88,-2.33,ey,.16,'eye'],['gun_r',1.45,3.88,-2.33,ey,.16,'eye'],['gun_r',1.75,3.88,-2.33,ey,.16,'eye'],
    ['ant',.72,6.63,.78,ey,.28,'nav'],['torso',0,5.0,1.68,ey,.35,'hot'],
    ...halo.map(h=>{h[4]=ey;return h}),
    ['torso',-.5,3.45,1.62,0xc89bff,2,'jet'],['torso',.5,3.45,1.62,0xc89bff,2,'jet']]},
    hit:[[2.9,2.9,.4,0,5.45,1.62],[1.15,1.6,1.3,0,6.17,-.47],[3.7,.6,2.2,0,3.85,-1.25]]}}

const BUILD={wisp:bWisp,brunt:bBrunt,sunder:bSunder,palisade:bPalisade,gyre:bGyre};
const SEED={wisp:401,brunt:409,sunder:419,palisade:421,gyre:431};

/* =================================================================================================================== cache */
// key = typeId + '|' + palette role ('f' frame/remote, 'm' enemy). Each entry {geo, glow, hit, uvs, users:Set(R), t, ms, tris}
const CACHE=new Map(),JOBS=new Map(),MAXC=3;
const pr=role=>role==='mech'?'m':'f';
function kit(){return WB.actors&&WB.actors.kit}
// metres per UV unit, same estimate actors uses for its own types (uWetS of the shared patched material)
function uvScale(geo){const P=geo.attributes.position.array,U=geo.attributes.uv.array,r=[],n=P.length/9|0,stp=Math.max(1,n/1500|0);
  for(let t=0;t<n;t+=stp){const a=t*9,b=t*6,L=Math.hypot(P[a+3]-P[a],P[a+4]-P[a+1],P[a+5]-P[a+2]),l=Math.hypot(U[b+2]-U[b],U[b+3]-U[b+1]);if(L>1e-4&&l>1e-6)r.push(L/l)}
  if(!r.length)return 1;r.sort((x,y)=>x-y);return cl(r[r.length*.2|0],.05,20)}
function job(id,role){const key=id+'|'+pr(role);if(CACHE.has(key))return null;let j=JOBS.get(key);if(j)return j;
  const K0=kit();if(!K0||!BUILD[id])return null;const mech=pr(role)==='m',pal=mech?epal(K0):PPAL[id];
  const c=ctxFor(K0,pal,!mech,SEED[id]+(mech?7:0)),b=BUILD[id](c);j={key,id,mech,c,b,i:0,ms:0};JOBS.set(key,j);return j}
function stepJob(j,budget){const t0=performance.now();
  while(j.i<j.b.steps.length){const t=performance.now();j.b.steps[j.i++]();j.ms+=performance.now()-t;if(performance.now()-t0>budget)return false}
  const t=performance.now(),geo=j.c.K.build();j.ms+=performance.now()-t;
  const D=j.c.R,ey=j.c.pal.eye,gl=j.b.glow(ey,j.mech),glow=gl.map(q=>{const r=D.defs[D.idx[q[0]]];return{bn:q[0],o:[q[1]-r[2],q[2]-r[3],q[3]-r[4]],c:q[4],s:q[5],tag:q[6],mn:q[7]||0}});
  const e={key:j.key,id:j.id,geo,glow,hit:j.b.hit||[],uvs:uvScale(geo),users:new Set(),t:performance.now(),ms:+j.ms.toFixed(1),tris:geo.attributes.position.count/3};
  CACHE.set(j.key,e);JOBS.delete(j.key);FR.stats.tris[j.key]=e.tris;FR.stats.ms[j.key]=e.ms;evict(pr(j.mech?'mech':'frame'),j.key);return true}
// a rig only holds its geometry while it is in the scene: pooled or reset rigs are re-skinned before they are shown again
function inUse(e){for(const R of e.users){if(R.dead||!R.mesh||R.mesh.geometry!==e.geo||!inScene(R.mesh))e.users.delete(R)}return e.users.size>0}
const PIN=new Set();   // keys never evicted (the selected player type)
function evict(p,keep){const L=[...CACHE.values()].filter(e=>e.key.slice(-1)===p);if(L.length<=MAXC)return;
  L.sort((a,b)=>a.t-b.t);for(const e of L.slice()){if(L.length<=MAXC)break;if(e.key===keep||PIN.has(e.key)||inUse(e))continue;e.geo.dispose();CACHE.delete(e.key);L.splice(L.indexOf(e),1)}}
FR.evict=()=>{evict('f');evict('m')};
FR.geo=function(id,role){if(!BUILD[id])return null;const key=id+'|'+pr(role);let e=CACHE.get(key);
  if(!e){const j=job(id,role);if(!j)return null;stepJob(j,1e9);e=CACHE.get(key)}
  if(e)e.t=performance.now();return e?e.geo:null};
FR.entry=(id,role)=>CACHE.get(id+'|'+pr(role))||null;
FR.cached=()=>[...CACHE.keys()];
// time-sliced builds: list of [typeId, role] (or typeIds = frame role); runs inside HK.frame within msPerFrame
const PRE=[];
FR.prebuild=function(list,ms){const h={done:false,list:[],ms:ms||8};for(const x of list||[]){const a=Array.isArray(x)?x:[x,'frame'];if(BUILD[a[0]])h.list.push(a)}
  if(!h.list.length)h.done=true;else PRE.push(h);return h};
let preQuiet=0;   // frames to skip after a frame call (the stock rig is built on that frame: do not stack a type build on it)
function preTick(){if(!PRE.length)return;if(preQuiet>0){preQuiet--;return}const h=PRE[0],t0=performance.now();
  while(h.list.length){const[id,role]=h.list[0];const j=job(id,role);if(!j){h.list.shift();continue}
    const left=h.ms-(performance.now()-t0);if(left<=.5)return;if(stepJob(j,left))h.list.shift();else return}
  h.done=true;PRE.shift()}
FR._preTick=preTick;

/* =================================================================================================================== skin */
const _hb={};
FR.skin=function(R,id,role){if(!R||!R.mesh)return R;const def=FR.byId[id];if(!def)return R;
  if(id==='ironside'){R.ftype='ironside';return R}
  const geo=FR.geo(id,role),e=FR.entry(id,role);if(!geo||!e)return R;
  const T=R.mesh.geometry;if(!R.fstock)R.fstock={geo:T,glow:R.glow.slice(),uvs:R.mat&&R.mat.userData.u?R.mat.userData.u.uWetS.value:null};   // for FR.unskin
  if(T!==geo){R.mesh.geometry=geo;if(R.mat&&R.mat.userData.u)R.mat.userData.u.uWetS.value=e.uvs}
  e.users.add(R);R.fgeo=geo;LIVE.add(R);
  // glow list in the actors format (bone, offset from the bone's rest position, linear colour, size, tag, min px)
  R.glow.length=0;for(const q of e.glow){const b=R.b[q.bn];if(!b)continue;R.glow.push({b,o:new THREE.Vector3(q.o[0],q.o[1],q.o[2]),o0:new THREE.Vector3(q.o[0],q.o[1],q.o[2]),c:new THREE.Color(q.c).convertSRGBToLinear(),s:q.s,tag:q.tag,k:1,mn:q.mn})}
  R.ftype=id;R.rdKey='t_'+id;R.frole=role;
  // enemy rigs: extra hit boxes where this silhouette leaves the stock proxy envelope (the hit group follows position and yaw)
  if(role==='mech'&&e.hit.length&&R.g.userData.hg&&!R.fhit){const K0=kit(),hg=R.g.userData.hg,hit=R.g.userData.hit;R.fhit=[];
    for(const h of e.hit.slice(0,3)){const k=h.slice(0,3).join(',');const g=_hb[k]||(_hb[k]=new THREE.BoxGeometry(h[0],h[1],h[2]));
      const m=new THREE.Mesh(g,K0.HITMAT);m.visible=false;m.position.set(h[3],h[4],h[5]);hg.add(m);hit.push(m);R.fhit.push(m)}}
  return R};
// glow animation for typed rigs (halo nodes chase around Gyre's ring); called once per rendered frame for the live typed rigs
const LIVE=new Set();FR.track=R=>{LIVE.add(R)};
function inScene(o){while(o&&o.parent)o=o.parent;return !!o&&o===scene}
function glowTick(t){for(const R of LIVE){if(!R.ftype||R.ftype==='ironside'||!R.mesh||!inScene(R.mesh)){LIVE.delete(R);continue}
  if(R.fgeo&&R.mesh.geometry!==R.fgeo)R.mesh.geometry=R.fgeo;   // typed geometry is already rigid (one bone per vertex): keep it through the death shatter
  if(R.ftype==='gyre'){let i=0;for(const q of R.glow){if(q.tag!=='halo')continue;const a=t*2.2+i/6*TAU,sp=.5+.5*Math.sin(t*4-i*1.05);
    q.o.set(Math.cos(a)*1.25,5.45-3.75+Math.sin(a)*1.25,1.62-.05);q.sz=.6+.8*sp;q.k=.5+.9*sp;i++}}}}
FR._glowTick=glowTick;

/* =================================================================================================================== rodeo places */
function rodeoPlaces(){const RD=WB.rodeo;if(!RD||!RD.addPlace)return false;for(const t of TYPES)if(t.rd)RD.addPlace('t_'+t.id,t.rd.c,t.rd.n);return true}
FR.rodeoPlaces=rodeoPlaces;

/* =================================================================================================================== stock reference */
// MP (DESIGN 13.1, wired by the integrator in mp.js): the pilot's frame type travels as its idx in presence x.lo[2] (CORE writes it).
// The receiver calls FR.remote(rig, rp.x.lo[2]) on every remote-frame update (after A.remoteFrameMake). It skins the rig once the
// type's geometry is cached and queues a time-sliced build on first sight (never a synchronous build mid-fight); a rig that mp.js keeps
// across two frame calls of different types is re-skinned (or reverted to stock with FR.unskin).
FR.code=id=>{const d=FR.byId[id];return d?d.idx:0};
FR.fromCode=n=>{n=n|0;const t=TYPES.find(d=>d.idx===n);return t?t.id:'ironside'};
// back to the stock look (a remote rig whose pilot called a stock frame right after a typed one keeps the same rig in mp.js)
FR.unskin=function(R){const s=R&&R.fstock;if(!s){if(R)R.ftype=null;return R}R.mesh.geometry=s.geo;R.glow.length=0;for(const q of s.glow)R.glow.push(q);
  if(s.uvs!=null&&R.mat&&R.mat.userData.u)R.mat.userData.u.uWetS.value=s.uvs;
  if(R.fhit){for(const m of R.fhit){if(m.parent)m.parent.remove(m);const h=R.g.userData.hit,i=h?h.indexOf(m):-1;if(i>=0)h.splice(i,1)}R.fhit=null}
  R.ftype=null;R.rdKey=null;R.fgeo=null;R.fstock=null;LIVE.delete(R);return R};
FR.remote=function(R,code){const id=typeof code==='string'?(FR.byId[code]?code:'ironside'):FR.fromCode(code);
  if(!R||!R.mesh||(R.ftype||'ironside')===id)return true;if(id==='ironside'){FR.unskin(R);return true}
  if(FR.entry(id,'frame')){FR.skin(R,id,'remote');return true}
  if(!JOBS.has(id+'|f')&&!PRE.some(h=>h.list.some(a=>a[0]===id&&pr(a[1])==='f')))FR.prebuild([[id,'frame']],6);return false};
FR.stockTris=function(){const A=WB.actors;return A&&A.stats&&A.stats.tris?{frame:A.stats.tris.frame,mech:A.stats.tris.mech}:null};


/* =================================================================================================================== selection */
// The player's frame type: WB.loadout (CORE, Armory Frame tab) when present, else this module's own saved choice (localStorage may throw).
const LSK='wb-frame';let localSel='ironside';try{const v=localStorage.getItem(LSK);if(v&&FR.byId[v])localSel=v}catch(e){}
FR.selected=function(){let id=null;try{if(WB.loadout&&WB.loadout.frameType)id=WB.loadout.frameType()}catch(e){}return FR.byId[id]?id:localSel};
FR.select=function(id){if(!FR.byId[id])return false;try{if(WB.loadout&&WB.loadout.setFrame)WB.loadout.setFrame(id)}catch(e){}
  localSel=id;try{localStorage.setItem(LSK,id)}catch(e){}pinSel();if(id!=='ironside'&&!FR.entry(id,'frame'))FR.prebuild([[id,'frame']],6);return true};
function pinSel(){PIN.clear();const id=FR.selected();if(id!=='ironside')PIN.add(id+'|f')}

/* =================================================================================================================== world fx */
// Marker rings, screen walls and gravity wells: one MeshBasicMaterial each with exactly the parameters of the actors call-in beam
// material (vertex colours, additive, double sided, no fog), so they share its shader program (0 new programs). The look comes
// from vertex colours; the material colour is the tint.
let G=null,scene=null,FX=null;
const _v=new THREE.Vector3(),_w=new THREE.Vector3(),_u=new THREE.Vector3(),UPV=new THREE.Vector3(0,1,0);
const RAY=new THREE.Raycaster();
const rr=(a,b)=>a+Math.random()*(b-a);
function addMat(hex){const m=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,fog:false});m.color.setHex(hex==null?0xffffff:hex);return m}
function colGeo(g,f){g=g.index?g.toNonIndexed():g;const p=g.attributes.position,c=new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++){const v=f(p.getX(i),p.getY(i),p.getZ(i));c[i*3]=v;c[i*3+1]=v;c[i*3+2]=v}g.setAttribute('color',new THREE.BufferAttribute(c,3));return g}
let RING_G=null,WALL_G=null,WELL_G=null;
function geos(){if(RING_G)return;const U=THREE.BufferGeometryUtils;
  // marker ring: bright rim, dashed inner band, faint fill (unit radius, flat on the ground)
  RING_G=U.mergeBufferGeometries([colGeo(new THREE.RingGeometry(.93,1,64,1),()=>1.6),
    colGeo(new THREE.RingGeometry(.78,.86,64,1),(x,y)=>((Math.floor((Math.atan2(y,x)+PI)/(PI/16))%2)?1.1:.15)),
    colGeo(new THREE.CircleGeometry(.78,48),(x,y)=>.1+.12*Math.hypot(x,y))]);RING_G.rotateX(-PI/2);
  // screen wall (1 x 1, centred, XY plane): faint fill, bright frame, hex lattice
  const parts=[colGeo(new THREE.PlaneGeometry(1,1,1,1),()=>.07)];
  const strip=(x0,y0,x1,y1,w,k)=>{const L=Math.hypot(x1-x0,y1-y0),g=new THREE.PlaneGeometry(L,w);g.rotateZ(Math.atan2(y1-y0,x1-x0));g.translate((x0+x1)/2,(y0+y1)/2,0);parts.push(colGeo(g,()=>k))};
  strip(-.5,-.5,.5,-.5,.025,1.4);strip(-.5,.5,.5,.5,.025,1.4);strip(-.5,-.5,-.5,.5,.02,1.4);strip(.5,-.5,.5,.5,.02,1.4);
  const R=.05,H=R*Math.sqrt(3);
  for(let row=0;row*H*.85<=1.02;row++)for(let col=0;col*R*3<=1.1;col++){const cx=-.5+col*R*3+(row%2?R*1.5:0),cy=-.5+row*H*.85;
    for(let k=0;k<3;k++){const a0=k*PI/3,a1=a0+PI/3,x0=cx+Math.cos(a0)*R,y0=cy+Math.sin(a0)*R*1.7,x1=cx+Math.cos(a1)*R,y1=cy+Math.sin(a1)*R*1.7;
      if(Math.abs(x0)<.49&&Math.abs(x1)<.49&&Math.abs(y0)<.49&&Math.abs(y1)<.49)strip(x0,y0,x1,y1,.005,.4)}}
  WALL_G=U.mergeBufferGeometries(parts);
  // gravity well: soft funnel and a dashed rim (unit radius, unit height)
  const fun=new THREE.CylinderGeometry(1,.12,1,32,6,true);fun.translate(0,.5,0);
  WELL_G=U.mergeBufferGeometries([colGeo(fun,(x,y)=>.04+.5*Math.pow(1-y,3)),
    colGeo(new THREE.RingGeometry(.9,1,64,1).rotateX(-PI/2),(x,y,z)=>((Math.floor((Math.atan2(z,x)+PI)/(PI/10))%2)?1.4:.2))])}
const POOL={ring:[],wall:[],well:[]};
function mk(kind){const L=POOL[kind];for(const o of L)if(!o.on)return o;geos();
  const m=new THREE.Mesh(kind==='ring'?RING_G:kind==='wall'?WALL_G:WELL_G,addMat());m.frustumCulled=false;m.renderOrder=3;m.visible=false;scene.add(m);
  const o={m,on:false,base:new THREE.Color()};L.push(o);return o}
function ring(pos,r,hex,life){const o=mk('ring');o.on=true;o.t=0;o.life=life;o.m.position.set(pos.x,pos.y+.08,pos.z);o.m.scale.set(r,1,r);o.base.setHex(hex);o.m.visible=true;return o}
function off(o){if(!o)return;o.on=false;o.m.visible=false}
function sfx(n,v,r){return G&&G.sfx?G.sfx(n,v,r):false}
function snd(a,b,c,d){if(G&&G.snd)G.snd(a,b,c,d)}
function blast(p,r,dmg,kind){const D=WB.destruct;if(D&&D.blast)try{D.blast(p,r,dmg,kind)}catch(e){}}

/* ---- projectiles this module tracks (lobbed shells, gravity charges): they live in the game's projs list ---- */
const SPEC=[];
function lastProj(){const L=G.projs;return L[L.length-1]}
function fireP(owner,from,dir,speed,dmg,r,color,size,src){G.fire(owner,from,dir,speed,dmg,r,color,size);const p=lastProj();if(src)p.src=src;return p}
function track(p,o){o.p=p;o.owner=p.owner;SPEC.push(o);return o}

/* ---- screen walls ---- */
const WALLS=[];
// c centre, n unit normal pointing to the side whose shots it stops ("outside"), w x h metres
function wallMake(owner,c,n,w,h,hp,life){const o=mk('wall');o.on=true;const m=o.m;m.position.copy(c);m.scale.set(w,h,1);m.lookAt(_v.copy(c).add(n));m.visible=true;
  const W={o,owner,c:c.clone(),n:n.clone(),rt:new THREE.Vector3().crossVectors(UPV,n).normalize(),w,h,hp,hp0:hp,t:0,life,fl:0,dead:false,bm:null};
  // an enemy wall also stops the player's hitscan: an invisible box in the enemy hit list whose entity reads as dead (damage() ignores it)
  if(owner==='e'){const bm=new THREE.Mesh(new THREE.BoxGeometry(w,h,.6),kit().HITMAT);bm.visible=false;bm.position.copy(c);bm.lookAt(_v.copy(c).add(n));bm.updateMatrixWorld(true);
    bm.userData.e={type:'wall',isWall:true,dead:true,mp:false,hp:1,rad:0,pos:W.c,flash:0,mats:[],wall:W,center(){return W.c.clone()}};W.bm=bm;G.eMeshes.push(bm)}
  WALLS.push(W);sfx('field',.7,.8)||snd(.4,600,.3);return W}
function wallEnd(W,broke){if(W.dead)return;W.dead=true;const i=WALLS.indexOf(W);if(i>=0)WALLS.splice(i,1);off(W.o);
  if(W.bm){const L=G.eMeshes,j=L.indexOf(W.bm);if(j>=0)L.splice(j,1);W.bm.geometry.dispose();W.bm=null}
  if(broke){FX.boom(W.c,3,W.owner==='p'?0x6ab8ff:0xff6a4a);sfx('glitch',.6,.7)}}
function wallHit(W,d,p){W.hp-=d;W.fl=1;if(p)FX.boom(p,.6,W.owner==='p'?0x6ab8ff:0xff6a4a);if(W.hp<=0)wallEnd(W,true)}
// segment a->b against wall W, crossing from the outside only; returns the crossing point or null
function wallCross(W,a,b){const s0=_u.subVectors(a,W.c).dot(W.n),s1=_w.subVectors(b,W.c).dot(W.n);if(!(s0>0&&s1<=0))return null;
  const q=new THREE.Vector3().lerpVectors(a,b,s0/(s0-s1)),dx=_u.subVectors(q,W.c);if(Math.abs(dx.dot(W.rt))>W.w/2||Math.abs(dx.y)>W.h/2)return null;return q}

/* ---- gravity wells ---- */
const WELLS=[];
function wellMake(owner,c,A){const o=mk('well');o.on=true;const gy=G.groundAt(c.x,c.z);o.m.position.set(c.x,Math.max(c.y-.5,gy+.05),c.z);o.m.scale.set(A.r,3,A.r);o.m.visible=true;
  const W={o,owner,c:c.clone(),r:A.r,t:0,dur:A.dur,dmg:A.dmg,ir:A.ir,pd:A.pd};WELLS.push(W);sfx('glitch',.6,.5)||snd(.5,200,.4);return W}

/* ---- barrages ---- */
const BAR=[];

/* ---- helpers ---- */
const fwd=yaw=>new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw));
// what the crosshair points at (world ray, then the enemy hit list), never bent: no aim assist in a frame
function aimPoint(far){const cam=G.camera,dir=new THREE.Vector3(0,0,-1).applyQuaternion(cam.quaternion),wh=G.rayHit(cam.position,dir,far);
  RAY.set(cam.position,dir);RAY.far=wh?wh.t:far;const h=RAY.intersectObjects(G.eMeshes,false)[0];
  return{p:h?h.point.clone():wh?wh.point.clone():cam.position.clone().addScaledVector(dir,far),hit:!!(h||wh),dir}}
// muzzle -> aim point; point blank (aim point not past the muzzle) fires along the view instead of sideways/backwards
function toward(from,ap){const d=ap.p.clone().sub(from);return d.dot(ap.dir)<1.5?ap.dir.clone():d.normalize()}
function muzzle(){const cz=G.VMX.altMuz?G.VMX.altMuz():null;return cz?(cz.userData.vis||cz):null}
function cannonEv(){const cz=G.VMX.altMuz?G.VMX.altMuz():null;if(cz&&WB.vm&&WB.vm.ev)try{WB.vm.ev('cannon',cz)}catch(e){}}
// hitscan for frame-type weapons: the game's hitscan rules (world ray first, then the enemy hit list, tracer from the visual
// muzzle) without aim assist, with this module's damage source ('frameweap') and the destructible-prop ray (kind 'frame')
function hs(dmg,spread,color,heavy){const cam=G.camera,dir=new THREE.Vector3(0,0,-1).applyQuaternion(cam.quaternion);
  dir.x+=rr(-spread,spread);dir.y+=rr(-spread,spread);dir.z+=rr(-spread,spread);dir.normalize();
  const wh=G.rayHit(cam.position,dir,300);RAY.set(cam.position,dir);RAY.far=wh?wh.t:300;const eh=RAY.intersectObjects(G.eMeshes,false)[0],h=eh||wh;
  let end=h?h.point:cam.position.clone().addScaledVector(dir,300);const tHit=h?(eh?eh.distance:wh.t):300;
  const D=WB.destruct;let dz=null;if(D&&D.ray)try{dz=D.ray(cam.position,dir,tHit,dmg,'frame')}catch(e){dz=null}
  cam.updateMatrixWorld();const mz=muzzle();
  if(dz&&dz.stop&&dz.t<tHit){if(mz)G.tracer(G.vmWorld(mz),dz.point,color);return}
  if(mz)G.tracer(G.vmWorld(mz),end,color);
  if(eh&&eh.object.userData.e){const e=eh.object.userData.e;FX.hitEnemy(eh.point,dir,e.type==='wall'?'mech':e.type);
    if(e.isWall){wallHit(e.wall,dmg,null);return}G.dsrc='frameweap';G.damage(e,dmg);sfx('marker',.4,1.2)||snd(.04,5000,.15,'highpass')}
  else if(wh)FX.impact(wh.point,wh.n,dir,heavy)}
// ballistic launch direction from a to b at speed v under gravity g (low arc; 45 degrees when out of reach)
function lob(a,b,v,g){const dx=b.x-a.x,dz=b.z-a.z,d=Math.hypot(dx,dz),dy=b.y-a.y;if(d<.5)return new THREE.Vector3(0,1,0);
  const v2=v*v,disc=v2*v2-g*(g*d*d+2*dy*v2),th=disc<0?PI/4:Math.atan((v2-Math.sqrt(disc))/(g*d));
  return new THREE.Vector3(dx/d*Math.cos(th),Math.sin(th),dz/d*Math.cos(th))}
// push an entity through the world (collision-safe): one moveBody step with a temporary velocity
function shove(e,v,dt){const v0=e.vel.clone();e.vel.copy(v);G.moveBody(e,dt);e.vel.copy(v0)}

/* =================================================================================================================== player frame */
// M1: after the stock frame object is made. Sets the type, HP, jet / dash budget and skins the frame before it becomes visible.
FR.callFrame=function(F,g){G=g||G;const d=FR.byId[FR.selected()]||TYPES[0];F.ftype=d.id;F.ft=d.id==='ironside'?null:d;if(!F.ft)return F;
  F.hp=F.max=d.hp;F.jetMax=G.JETMAX()*d.jetFuel;F.fuel=F.jetMax;F.dashN=d.dashN;F.dashR=0;F.abCD=0;F.od=0;F.ramT=0;F.ramV=null;
  F.ws={cd:0,mag:d.weapon.mag||0,rl:0,burst:0,bt:0,ref:0,idle:0};
  pinSel();
  // not built yet (type picked just now): the frame drops from 150 m for ~1.5 s, so build it time-sliced and skin it when ready instead of
  // a synchronous ~15 ms build on the call frame
  if(FR.entry(d.id,'frame'))FR.skin(F.g.userData.rig,d.id,'frame');else{FR.prebuild([[d.id,'frame']],6);pendSkin={F,id:d.id};preQuiet=2}
  return F};
let pendSkin=null;
function skinTick(){const p=pendSkin;if(!p||!FR.entry(p.id,'frame'))return;pendSkin=null;const g=p.F&&p.F.g;if(g&&g.parent&&p.F.ftype===p.id)FR.skin(g.userData.rig,p.id,'frame')}
FR.aimKey=()=>G&&G.S&&G.S.binds&&G.S.binds.aim?'aim':'alt';
FR.speedMul=F=>F.ft?F.ft.speed*(F.od>0?1.35:1):1;
FR.ramVel=F=>F.ramT>0&&F.ramV?F.ramV:null;
// M2: typed-frame weapon / ability, after movement. Writes the game's cannon heat / spin (viewmodel arms read them).
FR.tick=function(F,dt,g){G=g||G;const d=F.ft;if(!d)return;const ws=F.ws,W=d.weapon,A=d.ability,firing=G.K('melee'),ab=G.KP(FR.aimKey());
  F.abCD=Math.max(0,F.abCD-dt);F.od=Math.max(0,F.od-dt);ws.cd-=dt;if(!firing&&ws.cd<0)ws.cd=0;
  let heat=G.mheat,spin=G.spinV;const id=d.id;
  if(id==='wisp'){
    while(firing&&ws.cd<=0){ws.cd+=60/W.rpm;hs(W.dmg,W.spread,0x9ff7ff,false);cannonEv();sfx('laser',.14,1.4)||snd(.05,1500,.15)}
    heat=cl(heat+(firing?dt*.16:-dt*.4),0,1);spin+=((firing?46:0)-spin)*Math.min(1,dt*(firing?6:1.5));
    if(ab&&F.abCD<=0){F.abCD=A.cd;F.od=A.dur;F.fuel=F.jetMax;F.jetCool=0;F.dashN=d.dashN;G.hint('Overdrive');sfx('up',.6,1.2)||snd(.4,1500,.3)}}
  else if(id==='brunt'){
    if(firing&&ws.cd<=0){if(ws.mag>0){ws.cd=60/W.rpm;ws.mag--;for(let i=0;i<W.pellets;i++)hs(W.dmg,W.spread,0xffc080,true);cannonEv();sfx('boomS',.45,1.35)||snd(.25,300,.6)}
      else{ws.cd=.35;sfx('click',.4,.8)}}
    if(firing)ws.ref=0;else if(ws.mag<W.mag){ws.ref+=dt;if(ws.ref>=W.refill){ws.ref=0;ws.mag++;sfx('click',.2,1.3)}}
    heat=cl(1-ws.mag/W.mag,0,1);spin+=(0-spin)*Math.min(1,dt*2);
    if(ab&&F.abCD<=0&&F.ramT<=0){F.abCD=A.cd;F.ramT=A.dur;F.ramV=fwd(G.yaw).multiplyScalar(A.dist/A.dur);F.ramHit=new Set();F.ramB=0;
      G.hint('Ram');sfx('big',.7,1.3)||snd(.5,250,.6);G.shake=Math.max(G.shake,.3)}
    if(F.ramT>0)ramTick(F,dt,A)}
  else if(id==='sunder'){
    if(ws.rl>0){ws.rl-=dt;if(ws.rl<=0){ws.rl=0;ws.mag=W.mag;sfx('click',.4,1)}}
    else if(!firing&&ws.mag<W.mag){ws.idle+=dt;if(ws.idle>2){ws.idle=0;ws.rl=W.reload}}
    if(firing)ws.idle=0;
    if(firing&&ws.cd<=0&&ws.mag>0&&ws.rl<=0){ws.cd=W.cad;ws.mag--;if(ws.mag<=0)ws.rl=W.reload;
      const ap=aimPoint(400),side=ws.mag%2?1:-1,f=fwd(F.yaw),rt=new THREE.Vector3(-f.z,0,f.x),from=F.pos.clone().add(new THREE.Vector3(0,7.3,0)).addScaledVector(rt,side*.92).addScaledVector(f,-.3);
      const p=fireP('p',from,lob(from,ap.p,W.speed,W.grav),W.speed,W.dmg,W.r,0xffa040,.45,'frameweap');p.life=8;track(p,{kind:'shell',g:W.grav});
      cannonEv();sfx('rocket',.5,.55)||snd(.3,300,.4)}
    heat=ws.rl>0?1-ws.rl/W.reload:0;spin+=(0-spin)*Math.min(1,dt*2);
    if(ab&&F.abCD<=0){const ap=aimPoint(A.range),p=ap.p;p.y=G.groundAt(p.x,p.z);F.abCD=A.cd;
      BAR.push({owner:'p',c:p,t:0,n:0,A,mk:ring(p,A.r,0xffd040,A.delay+A.span+.3)});G.hint('Barrage marked');sfx('bell',.5,1.1)||snd(.2,2000,.2)}}
  else if(id==='palisade'){
    if(firing&&ws.cd<=0&&ws.burst<=0){ws.cd=W.cad+W.gap*(W.n-1);ws.burst=W.n;ws.bt=0}
    if(ws.burst>0){ws.bt-=dt;if(ws.bt<=0){ws.bt=W.gap;ws.burst--;hs(W.dmg,W.spread,0x9fd0ff,true);cannonEv();sfx('laser',.3,.9)||snd(.08,1100,.25)}}
    heat=cl(heat+(firing?dt*.1:-dt*.5),0,1);spin+=(0-spin)*Math.min(1,dt*2);
    if(ab&&F.abCD<=0){const f=fwd(G.yaw),c=F.pos.clone().addScaledVector(f,A.ahead);c.y=G.groundAt(c.x,c.z)+A.h/2;F.abCD=A.cd;
      wallMake('p',c,f,A.w,A.h,A.hp,A.dur);G.hint('Screen wall')}}
  else if(id==='gyre'){
    if(firing&&ws.cd<=0){ws.cd=60/W.rpm;const mz=muzzle();G.camera.updateMatrixWorld();const from=mz?G.vmWorld(mz):G.camera.position.clone(),ap=aimPoint(300);
      fireP('p',from,toward(from,ap),W.speed,W.dmg,W.r,0xb070ff,.3,'frameweap');cannonEv();sfx('laser',.25,.6)||snd(.1,700,.25)}
    heat=cl(heat+(firing?dt*.2:-dt*.45),0,1);spin+=((firing?20:0)-spin)*Math.min(1,dt*3);
    if(ab&&F.abCD<=0){const mz=muzzle();G.camera.updateMatrixWorld();const from=mz?G.vmWorld(mz):G.camera.position.clone(),ap=aimPoint(160);F.abCD=A.cd;
      const p=fireP('p',from,toward(from,ap),45,1,.5,0x8a5cff,.55,'frameab');p.life=4;track(p,{kind:'well',A});G.hint('Undertow');sfx('swish',.6,.6)||snd(.3,500,.3)}}
  G.mheat=heat;G.spinV=spin};
function ramTick(F,dt,A){F.ramT-=dt;const c=F.pos.clone().add(new THREE.Vector3(0,3,0)),k=F.ramV.clone().normalize();
  for(const e of G.enemies.slice()){if(F.ramHit.has(e)||e.dead)continue;const ec=e.center();if(ec.distanceTo(c)>3.6+(e.rad||1)*.6)continue;F.ramHit.add(e);
    G.dsrc='frameab';G.damage(e,A.dmg);FX.hitEnemy(ec,k,e.type);sfx('clang',.8,.7)||snd(.2,200,.6);G.shake=Math.max(G.shake,.35);
    if(!e.mp&&!e.dead&&e.vel){shove(e,k.clone().multiplyScalar(e.type==='mech'?10:18).setY(e.type==='drone'?4:0),.12);if(e.type!=='mech')e.stun=Math.max(e.stun||0,1)}}
  F.ramB-=dt;if(F.ramB<=0){F.ramB=.08;blast(c.clone().addScaledVector(k,2.2),3.4,A.dmg,'ram')}
  if(F.hitWall&&F.ramT<A.dur-.06){F.ramT=0;FX.boom(c.clone().addScaledVector(k,1.8),2.4,0xc8b8a0);blast(c.clone().addScaledVector(k,2.4),4,A.dmg,'ram');sfx('big',.6,1.1);G.shake=Math.max(G.shake,.4)}
  if(F.ramT<=0){F.ramT=0;F.ramV=null;F.vel.x*=.3;F.vel.z*=.3}}

/* =================================================================================================================== enemies */
// spawn plan: the next wave's mech types are rolled during the countdown / pick screen so their geometry builds between waves
const UNLOCK={brunt:3,wisp:4,sunder:5,palisade:6,gyre:7};
FR.pick=function(wave,rnd){rnd=rnd||Math.random;const L=[['bulwark',2]];for(const k in UNLOCK)if(wave>=UNLOCK[k])L.push([k,1]);
  let s=0;for(const x of L)s+=x[1];let r=rnd()*s;for(const x of L){r-=x[1];if(r<0)return x[0]}return 'bulwark'};
let PLAN={wave:-1,list:[]};
FR.plan=function(wave){if(PLAN.wave===wave)return PLAN;const n=Math.max(0,Math.floor((wave-1)/2)),list=[],typed=[];
  for(let i=0;i<n;i++){let id=FR.pick(wave);if(id!=='bulwark'&&!typed.includes(id)){if(typed.length>=MAXC)id=typed[i%typed.length];else typed.push(id)}list.push(id)}
  PLAN={wave,list};if(typed.length)FR.prebuild(typed.map(id=>[id,'mech']),8);return PLAN};
FR.nextType=function(wave){if(FR.dbg.force)return FR.dbg.force;if(PLAN.wave===wave&&PLAN.list.length)return PLAN.list.shift();return FR.pick(wave)};
// M4: called for every enemy mech spawn before reg(e)
FR.enemy=function(e,g){G=g||G;const id=FR.nextType(G.wave);if(!FR.byId[id]||id==='ironside')return e;const d=FR.byId[id],R=e.g.userData.rig;
  FR.skin(R,id,'mech');if(R.ftype!==id)return e;e.ft=d;e.ftype=id;e.hp=d.ehp;
  e.fs={cd:rr(2,4),burst:0,bt:0,abCD:rr(5,9),ram:null,lastHp:e.hp,str:Math.random()<.5?1:-1,strT:rr(2,4),eyeK:0};return e};
// M5: per-tick AI for a typed enemy mech in place of the stock burst block. c centre, tg target point, tv target velocity, L distance,
// fl flat unit vector to the target, sp the stock walk speed the base code already moved this tick
FR.enemyTick=function(e,dt,g,c,tg,tv,L,fl,sp){G=g||G;const d=e.ft,fs=e.fs,id=d.id,side=new THREE.Vector3(-fl.z,0,fl.x),R=e.g.userData.rig;
  let sp2=sp,lat=0;fs.cd-=dt;fs.abCD-=dt;
  // line of sight to the target, refreshed 5 times a second (a world ray per mech per tick would cost more than everything else here)
  fs.losT=(fs.losT||0)-dt;if(fs.losT<=0){fs.losT=.2;fs.see=L<110&&G.los(_u.copy(c).setY(c.y+1.5),tg)}const see=fs.see;
  if(id==='wisp'){sp2=L>40?6:L<25?-5:0;fs.strT-=dt;if(fs.strT<=0){fs.strT=rr(1.6,3.2);fs.str=-fs.str}lat=fs.str*3.2}
  else if(id==='brunt')sp2=fs.ram?0:L>12?5:0;
  else if(id==='sunder')sp2=L>80?4:L<50?-3.5:0;
  else if(id==='gyre')sp2=L>45?4.5:L<20?-3:0;
  let ramV=null;
  if(id==='brunt'){const rm=fs.ram;   // ram: .6 s glow telegraph standing still, then a straight charge
    if(!rm){if(fs.abCD<=0&&L<18&&L>4&&see){fs.ram={ph:'tele',t:.6,dir:fl.clone(),hit:false};sfx('field',.6,.5)||snd(.4,300,.4)}}
    else{rm.t-=dt;
      if(rm.ph==='tele'){rm.dir.copy(fl);if(rm.t<=0){rm.ph='go';rm.t=.75;sfx('big',.5,1.3)||snd(.4,250,.5)}}
      else{ramV=rm.dir.clone().multiplyScalar(26);
        if(!rm.hit&&tg.distanceTo(c)<(G.inMech?4.6:3.4)){rm.hit=true;G.hurt(G.inMech?300:40,c);
          if(!G.inMech){G.P.vel.addScaledVector(rm.dir,14);G.P.vel.y=Math.max(G.P.vel.y,8)}else if(G.frame)shove(G.frame,rm.dir.clone().multiplyScalar(14),.15);
          sfx('clang',.9,.6)||snd(.3,180,.7)}
        if(Math.random()<dt*12)blast(c.clone().addScaledVector(rm.dir,2),3,300,'ram');
        if(rm.t<=0||e.hitWall&&rm.t<.65){fs.ram=null;fs.abCD=rr(7,9);fs.cd=Math.max(fs.cd,.8)}}}
    fs.eyeK+=((fs.ram&&fs.ram.ph==='tele'?1:0)-fs.eyeK)*Math.min(1,dt*10);
    for(const q of R.glow)if(q.tag==='eye'){q.k=1+2.5*fs.eyeK;q.sz=1+.8*fs.eyeK}}
  // movement: the base moved sp along fl already; move the difference (and strafe / ram) through moveBody so collisions hold
  const want=ramV?ramV.clone():fl.clone().multiplyScalar(sp2).addScaledVector(side,lat),ex=want.clone().addScaledVector(fl,-sp);ex.y=0;
  if(ex.lengthSq()>1e-4){const vy=e.vel.y;e.vel.set(ex.x,0,ex.z);G.moveBody(e,dt);e.vel.set(want.x,vy,want.z);
    e.g.position.copy(e.pos);const hg=e.g.userData.hg;if(hg){hg.position.copy(e.pos);hg.updateMatrixWorld(true)}e.g.updateMatrixWorld(true)}
  // weapons: every shot is a fire('e') projectile, so the sword block reflects it
  const from=new THREE.Vector3();
  const aimAt=(fr,spd,jit)=>{const a=tg.clone().addScaledVector(tv,L/spd*.5).sub(fr).normalize();a.x+=rr(-jit,jit);a.y+=rr(-jit*.7,jit*.7);a.z+=rr(-jit,jit);return a.normalize()};
  if(id==='wisp'){if(fs.cd<=0&&fs.burst<=0&&L<80&&see){fs.cd=rr(2.4,3.6);fs.burst=8;fs.bt=0}
    if(fs.burst>0){fs.bt-=dt;if(fs.bt<=0){fs.bt=.06;fs.burst--;from.copy(c).add(new THREE.Vector3(0,.3,0)).addScaledVector(side,1.62).addScaledVector(fl,3.2);
      G.fire('e',from,aimAt(from,60,.03),60,10,.5,0xff5a3a,.16);e.kick=1;sfx('laser',.12,1.5)||snd(.05,1500,.12)}}}
  else if(id==='brunt'){if(!fs.ram&&fs.cd<=0&&L<32&&see){fs.cd=rr(1.8,2.6);const s=Math.random()<.5?1:-1;from.copy(c).add(new THREE.Vector3(0,.2,0)).addScaledVector(side,s*1.75).addScaledVector(fl,2.1);
      for(let i=0;i<6;i++)G.fire('e',from,aimAt(from,42,.075),42,9,.6,0xff8a3a,.2);e.kick=s;sfx('boomS',.4,1.3)||snd(.2,300,.5)}}
  else if(id==='sunder'){if(fs.cd<=0&&fs.burst<=0&&L<110){fs.cd=rr(3.8,5.2);fs.burst=2;fs.bt=0}
    if(fs.burst>0){fs.bt-=dt;if(fs.bt<=0){fs.bt=.4;fs.burst--;const s=fs.burst%2?1:-1;from.copy(c).add(new THREE.Vector3(0,3.7,0)).addScaledVector(side,s*.92).addScaledVector(fl,-.5);
      const T=cl(L/22,1.6,3.2),aim=tg.clone().addScaledVector(tv,T*.5);aim.x+=rr(-2,2);aim.z+=rr(-2,2);aim.y=G.groundAt(aim.x,aim.z);
      const v=new THREE.Vector3((aim.x-from.x)/T,(aim.y-from.y+.5*20*T*T)/T,(aim.z-from.z)/T),spd=v.length();
      G.fire('e',from,v.clone().normalize(),spd,30,4.5,0xff7a3a,.42);const p=lastProj();p.life=T+2;track(p,{kind:'shell',g:20,mark:{at:aim.clone(),t:T-1,r:4.5}});
      e.kick=s;sfx('rocket',.35,.5)||snd(.25,300,.4)}}}
  else if(id==='palisade'){if(e.hp<fs.lastHp&&fs.abCD<=0&&L<70){fs.abCD=14;const cc=e.pos.clone().addScaledVector(fl,6);cc.y=G.groundAt(cc.x,cc.z)+3.2;wallMake('e',cc,fl,10,6.4,1200,6)}
    fs.lastHp=e.hp;
    if(fs.cd<=0&&fs.burst<=0&&L<90&&see){fs.cd=rr(2.2,3.2);fs.burst=3;fs.bt=0}
    if(fs.burst>0){fs.bt-=dt;if(fs.bt<=0){fs.bt=.1;fs.burst--;from.copy(c).add(new THREE.Vector3(0,.2,0)).addScaledVector(side,1.62).addScaledVector(fl,2.8);
      G.fire('e',from,aimAt(from,32,.025),32,16,2.2,0xff4a3a,.3);e.kick=1;sfx('laser',.25,.8)||snd(.08,900,.2)}}}
  else if(id==='gyre'){if(fs.cd<=0&&L<70&&see){fs.cd=rr(.9,1.3);const s=Math.random()<.5?1:-1;from.copy(c).add(new THREE.Vector3(0,.3,0)).addScaledVector(side,s*1.6).addScaledVector(fl,2.4);
      G.fire('e',from,aimAt(from,22,.02),22,20,2,0xff4a8a,.3);e.kick=s;sfx('laser',.2,.55)||snd(.1,600,.2)}
    if(fs.abCD<=0&&L<60&&see){fs.abCD=16;from.copy(c).add(new THREE.Vector3(0,.3,0)).addScaledVector(fl,2.4);
      G.fire('e',from,aimAt(from,28,0),28,5,.6,0xff3a7a,.55);const p=lastProj();p.life=4;track(p,{kind:'well',A:{r:10,dur:3,dmg:160,pd:35,ir:6}});sfx('swish',.6,.5)||snd(.3,500,.3)}}};

/* =================================================================================================================== world tick */
function tickWorld(dt){if(!G)return;const projs=G.projs;
  // tracked projectiles: gravity while still owned by whoever fired them (a parried shell flies straight), effects when they end
  for(let i=SPEC.length-1;i>=0;i--){const o=SPEC[i],p=o.p;
    if(projs.indexOf(p)>=0){const mine=p.owner===o.owner;if(o.g&&mine)p.vel.y-=o.g*dt;
      if(o.mark){o.mark.t-=dt;if(o.mark.t<=0&&!o.mk&&mine)o.mk=ring(o.mark.at,o.mark.r,0xff4a2a,1.3)}
      if(!mine&&o.mk){off(o.mk);o.mk=null}continue}
    SPEC.splice(i,1);if(o.mk){off(o.mk);o.mk=null}
    if(o.kind==='well'&&p.owner!=='v')wellMake(p.owner,p.pos,o.A)}
  // walls: stop the other side's projectiles crossing from the outside, expire
  for(let i=WALLS.length-1;i>=0;i--){const W=WALLS[i];W.t+=dt;W.fl=Math.max(0,W.fl-dt*4);if(W.t>=W.life){wallEnd(W,false);continue}
    const foe=W.owner==='p'?'e':'p';
    for(let j=projs.length-1;j>=0&&!W.dead;j--){const p=projs[j];if(p.owner!==foe)continue;const q=wallCross(W,_v.copy(p.pos).addScaledVector(p.vel,-dt*1.5),p.pos);
      if(q){projs.splice(j,1);FX.projEnd(p.m);wallHit(W,p.dmg,q)}}}
  // wells: pull, then implode
  for(let i=WELLS.length-1;i>=0;i--){const W=WELLS[i];W.t+=dt;const k=Math.min(1,W.t/W.dur);
    if(W.owner==='p'){for(const e of G.enemies){if(e.mp||e.dead||e.type==='mech'||!e.vel)continue;const ec=e.center();_v.subVectors(W.c,ec);const L=_v.length();if(L>W.r||L<.7)continue;
        _v.normalize().multiplyScalar(Math.min(L*3,6+10*(1-L/W.r)));if(e.type!=='drone')_v.y=0;shove(e,_v,dt)}}
    else{const me=G.inMech&&G.frame?G.frame:G.P;_v.subVectors(W.c,me.pos);_v.y=0;const L=_v.length();
      if(L<W.r&&L>.8)me.vel.addScaledVector(_v.normalize(),(G.inMech?6:12)*(1-L/W.r)*dt)}
    if(G.debris)for(const db of G.debris){if(!db.m||!db.vel)continue;_v.subVectors(W.c,db.m.position);const L=_v.length();if(L<W.r&&L>.3)db.vel.addScaledVector(_v.normalize(),26*dt)}
    const m=W.o.m;m.rotation.y+=dt*(2+k*7);m.scale.set(W.r*(1-.7*k),3+2*k,W.r*(1-.7*k));
    m.material.color.setHex(W.owner==='p'?0x9a6cff:0xff4a6a).multiplyScalar((.75+.25*Math.sin(W.t*18))*Math.min(1,W.t*4));
    if(W.t>=W.dur){WELLS.splice(i,1);off(W.o);G.dsrc='frameab';
      if(W.owner==='p')G.splash(W.c,W.ir,W.dmg,'p');else G.splash(W.c,W.ir,G.inMech?W.dmg:(W.pd||W.dmg),'e');
      FX.boom(W.c.clone().add(new THREE.Vector3(0,1,0)),5,W.owner==='p'?0x8a7cff:0xff5a8a);sfx('boomS',.8,.6)||snd(.5,200,.6)}}
  // barrages: shells fall from 60 m at 80 m/s so the first lands A.delay after the mark, the rest spread over A.span
  for(let i=BAR.length-1;i>=0;i--){const B=BAR[i],A=B.A,fall=60,spd=80,lead=fall/spd;B.t+=dt;
    while(B.n<A.n&&B.t>=A.delay-lead+B.n*(A.span/A.n)){B.n++;const a=rr(0,TAU),r=Math.sqrt(Math.random())*A.r,x=B.c.x+Math.cos(a)*r,z=B.c.z+Math.sin(a)*r;
      const p=fireP(B.owner,new THREE.Vector3(x,B.c.y+fall,z),new THREE.Vector3(0,-1,0),spd,A.dmg,5,0xffa040,.5,'frameab');p.life=3;sfx('rocket',.15,.4)}
    if(B.n>=A.n&&B.t>A.delay+A.span+.5)BAR.splice(i,1)}
  // marker rings pulse; walls fade in / out and flash when hit
  for(const o of POOL.ring){if(!o.on)continue;o.t+=dt;if(o.t>=o.life){off(o);continue}o.m.material.color.copy(o.base).multiplyScalar((.65+.35*Math.sin(o.t*14))*Math.min(1,o.t*6))}
  for(const W of WALLS){const fade=Math.min(1,W.t*5)*Math.min(1,(W.life-W.t)*2);W.o.m.material.color.setHex(W.owner==='p'?0x6ab8ff:0xff5a3a).multiplyScalar(fade*(.6+.4*W.hp/W.hp0+W.fl*1.5))}}
FR._tickWorld=tickWorld;
function resetWorld(){for(const W of WALLS.slice())wallEnd(W,false);WALLS.length=0;for(const W of WELLS)off(W.o);WELLS.length=0;for(const o of SPEC)if(o.mk)off(o.mk);SPEC.length=0;BAR.length=0;
  for(const o of POOL.ring)off(o);PLAN={wave:-1,list:[]};FR.evict()}
FR.dbg={force:null,WALLS,WELLS,SPEC,BAR,POOL,get plan(){return PLAN},wallMake:(...a)=>wallMake(...a),wellMake:(...a)=>wellMake(...a)};

/* =================================================================================================================== HUD */
// M3, typed frames (ironside keeps the stock lines). chip(id,text,cls) is the game's chip helper.
FR.hud=function(F,g,chip){G=g||G;const d=F.ft,$=G.$,ws=F.ws,KN=G.KN,W=d.weapon,A=d.ability;
  chip('d1','Dash '+F.dashN+'/'+d.dashN,F.dashN>0?'on':'');chip('d2','Jet',F.jetCool>0?'':F.jetOn?'act':'on');chip('gch',KN('use')+' · exit','');
  $('fl').textContent=F.jetCool>0?'Jetpack overheated':F.od>0?'Overdrive '+F.od.toFixed(1)+'s':'Jet fuel';
  $('fb').style.width=(F.jetCool>0?(1-F.jetCool/15):F.fuel/F.jetMax)*100+'%';$('fs').textContent=F.jetCool>0?'Ready in '+Math.ceil(F.jetCool)+'s':'Hold '+KN('jump')+' to fly';
  $('wn').textContent=W.name;
  if(d.id==='brunt'){$('amn').textContent=ws.mag;$('amx').textContent='/ '+W.mag;G.setPips(W.mag,ws.mag,'rk');$('wbf').style.width=ws.mag/W.mag*100+'%'}
  else if(d.id==='sunder'){$('amn').textContent=ws.rl>0?'--':ws.mag;$('amx').textContent=ws.rl>0?'reload':'/ '+W.mag;G.setPips(W.mag,ws.rl>0?0:ws.mag,'rk');$('wbf').style.width=(ws.rl>0?1-ws.rl/W.reload:ws.mag/W.mag)*100+'%'}
  else{$('amn').textContent=Math.round(G.mheat*100)+'%';$('amx').textContent='heat';const f=cl(1-F.abCD/A.cd,0,1);G.setPips(6,F.abCD<=0?6:Math.floor(f*6),'rk');$('wbf').style.width=G.mheat*100+'%'}
  $('wst').textContent=F.abCD>0?A.name+' '+F.abCD.toFixed(1)+'s':A.name+' ready · '+KN(FR.aimKey())};
// cockpit tint (CSS variable on #cock) and first-person arms (WB.vm.frameArms from ARSENAL; stock arms when it is absent)
let CSSOK=false;
function css(){if(CSSOK)return;CSSOK=true;const st=document.createElement('style');st.id='wb-frames-css';
  st.textContent='#cock[data-ft] .ctag{color:var(--ft)}#cock[data-ft] i{border-color:var(--ft)}#cock[data-ft] .scan{background:repeating-linear-gradient(0deg,color-mix(in srgb,var(--ft) 5%,transparent) 0 1px,transparent 1px 4px)}'+
  '.wbf-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.wbf-card{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:5px;padding:10px;border:1px solid rgba(255,255,255,.12);background:rgba(12,14,22,.94);border-radius:6px;color:#dfe6ef;font:12px/1.35 inherit}'+
  '.wbf-card:hover{border-color:rgba(255,255,255,.3)}.wbf-card.sel{border-color:var(--c);box-shadow:0 0 0 1px var(--c) inset,0 0 18px -6px var(--c)}.wbf-card canvas{width:100%;height:auto;aspect-ratio:4/3;max-height:31vh;object-fit:contain;background:radial-gradient(ellipse at 50% 70%,rgba(255,255,255,.08),transparent 70%);border-radius:4px}'+
  '.wbf-card b{font-size:14px;letter-spacing:.02em;color:#fff}.wbf-card small{color:var(--c);text-transform:uppercase;letter-spacing:.12em;font-size:10px}'+
  '.wbf-bars{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;align-items:center;font-size:10px;color:#9aa6b4;text-transform:uppercase;letter-spacing:.08em}.wbf-bar{display:flex;gap:2px}.wbf-bar i{flex:1;height:5px;background:rgba(255,255,255,.12)}.wbf-bar i.on{background:var(--c)}'+
  '.wbf-card p{margin:0;color:#b8c2ce}.wbf-card p em{font-style:normal;color:#fff}.wbf-card p span{color:#7d8896;font-size:10px;margin-right:4px}';
  document.head.appendChild(st)}
// ARMS: the type whose arms the viewmodel shows now (null = stock). frameArms rebuilds geometry, so it only runs on a change.
let ARMS=null,TINT=null;
function arms(id){if(id===ARMS||!(WB.vm&&WB.vm.frameArms))return;try{if(WB.vm.frameArms(id,id?FR.cockpit(id):null)!==false)ARMS=id}catch(e){console.warn('frames: frameArms',e)}}
function tint(d){const el=G&&G.$?G.$('cock'):null,id=d?d.id:null;if(!el||id===TINT)return;TINT=id;
  if(d){el.dataset.ft=d.id;el.style.setProperty('--ft',d.hud.color)}else{delete el.dataset.ft;el.style.removeProperty('--ft')}}
FR.embark=function(F,g){G=g||G;const d=F&&F.ft;tint(d);arms(d?d.id:null)};
FR.eject=function(g){G=g||G;tint(null);arms(null)};
FR.armsNow=()=>ARMS;

/* =================================================================================================================== cockpit arms */
// builders with the cannonBuilder contract (s, a, M, kit) -> {spin, pod, caps, cover}; built under group a (one per side, s=-1 left,
// s=+1 right) in viewmodel space. js/vm.js positions spin at z -.55 and rotates it by the cannon spin, kicks a, flips cover open when
// the ability is ready and lights the 6 cap groups. Materials are the viewmodel's shared ones (M.st): no new programs.
FR.cockpit=function(id){const d=FR.byId[id];if(!d||id==='ironside')return null;const P=PPAL[id];
  return function(s,a,M,kit){const{Bin,RB,CY}=kit,acc=P.acc,arm=P.arm,arm2=P.arm2,drk=P.drk,glow=P.eye;
    const hb=new Bin(false,false),sb=new Bin(false,false),pb=new Bin(false,false),cv=new Bin(false,false),cb=new Bin(false,false);
    const spin=new THREE.Group();spin.position.set(0,-.02,-.55);a.add(spin);
    const pod=new THREE.Group();pod.position.set(s*.12,.22,-.2);pod.rotation.z=-s*.08;a.add(pod);
    const cover=new THREE.Group();cover.position.set(0,.06,-.14);pod.add(cover);
    const led=(x,y,z,r)=>cb.add('led',CY(r||.012,r||.012,.006,10),{p:[x,y,z],r:[PI/2,0,0],c:[1,1,1]});
    if(id==='wisp'){   // sliver repeater: slim receiver, one long fluted needle barrel inside a triple rail
      hb.add('metal',RB(.15,.16,.56,.03,3),{p:[0,0,-.12],c:arm});hb.add('metal',RB(.16,.05,.4,.015),{p:[0,.09,-.1],c:arm2});
      hb.add('metal',RB(.02,.004,.36,.002),{p:[s*.05,.118,-.1],c:acc,k:1.1});hb.add('led',RB(.006,.006,.2,.002),{p:[-s*.077,.03,-.14],c:glow,k:2.5});
      for(let i=0;i<4;i++)hb.add('metal',RB(.006,.1,.03,.002),{p:[s*.077,0,-.02-i*.06],c:drk});
      hb.add('metal',CY(.06,.07,.1,16),{p:[0,-.02,-.44],r:[PI/2,0,0],c:drk});
      for(let i=0;i<3;i++){const t=i/3*TAU+PI/2;sb.add('metal',RB(.014,.014,.78,.004),{p:[Math.cos(t)*.045,Math.sin(t)*.045,-.42],c:i?arm2:acc})}
      sb.add('heatm',CY(.016,.016,.86,10),{p:[0,0,-.43],r:[PI/2,0,0],c:0x56525e});
      for(const z of[-.12,-.42,-.72])sb.add('metal',CY(.055,.055,.02,12),{p:[0,0,z],r:[PI/2,0,0],c:drk});
      sb.add('metal',CY(.024,.03,.08,10),{p:[0,0,-.88],r:[PI/2,0,0],c:drk});
      pb.add('metal',RB(.12,.07,.22,.02),{c:arm2});pb.add('metal',RB(.1,.05,.02,.01),{p:[0,0,-.11],c:drk});
      for(let i=0;i<6;i++)led(((i%3)-1)*.03,i<3?.012:-.012,-.122,.008);
      cv.add('metal',RB(.13,.08,.014,.006),{c:arm});cv.add('metal',RB(.09,.01,.016,.003),{p:[0,.02,0],c:acc})}
    else if(id==='brunt'){   // breach scatter: armoured fist with knuckle plates and a short wide four-bore cluster
      hb.add('metal',RB(.3,.26,.5,.05,3),{p:[0,-.01,-.1],c:arm});hb.add('metal',RB(.32,.08,.42,.02),{p:[0,.13,-.08],c:arm2});
      for(let i=0;i<4;i++)hb.add('metal',RB(.065,.07,.06,.012),{p:[(i-1.5)*.072,.1,-.36],c:i%2?drk:arm2});
      hb.add('metal',RB(.05,.006,.3,.002),{p:[s*.08,.172,-.08],c:acc,k:1.1});hb.add('led',RB(.006,.05,.006,.002),{p:[-s*.152,.02,-.2],c:glow,k:2.5});
      for(let i=0;i<5;i++)hb.add('metal',RB(.006,.16,.03,.002),{p:[s*.152,-.01,.05-i*.06],c:drk});
      hb.add('metal',CY(.15,.16,.08,20),{p:[0,-.02,-.42],r:[PI/2,0,0],c:drk});
      for(let i=0;i<4;i++){const t=i/4*TAU+PI/4;sb.add('heatm',CY(.034,.034,.42,14),{p:[Math.cos(t)*.07,Math.sin(t)*.07,-.2],r:[PI/2,0,0],c:0x56525e});
        sb.add('metal',CY(.022,.022,.01,12),{p:[Math.cos(t)*.07,Math.sin(t)*.07,-.415],r:[PI/2,0,0],c:0x050407})}
      sb.add('metal',CY(.13,.13,.05,8),{p:[0,0,-.08],r:[PI/2,0,0],c:arm2});sb.add('metal',CY(.135,.12,.06,16),{p:[0,0,-.38],r:[PI/2,0,0],c:drk});
      pb.add('metal',CY(.09,.09,.24,16),{r:[PI/2,0,0],c:arm2});pb.add('metal',CY(.094,.094,.02,16),{p:[0,0,-.1],r:[PI/2,0,0],c:drk});
      for(let i=0;i<6;i++){const t=i/6*TAU;led(Math.cos(t)*.055,Math.sin(t)*.055,-.122,.013)}
      cv.add('metal',RB(.2,.12,.016,.006),{c:arm});cv.add('metal',RB(.14,.012,.018,.003),{p:[0,.03,0],c:acc})}
    else if(id==='sunder'){   // arc mortar loader arm: hydraulic forearm, clamp jaws holding a ready shell, rangefinder pod
      hb.add('metal',RB(.2,.22,.56,.04,3),{p:[0,0,-.12],c:arm});hb.add('metal',RB(.22,.06,.44,.02),{p:[0,.12,-.1],c:arm2});
      hb.add('metal',RB(.03,.006,.34,.002),{p:[s*.06,.152,-.1],c:acc,k:1.1});
      for(const x of[-.07,.07]){hb.add('steel',CY(.016,.016,.36,10),{p:[x,-.13,-.12],r:[PI/2,0,0],c:0xc2bdc9});hb.add('metal',CY(.026,.026,.14,10),{p:[x,-.13,.02],r:[PI/2,0,0],c:drk})}
      for(const x of[-.08,.08])hb.add('metal',RB(.03,.09,.26,.01),{p:[x,-.02,-.46],c:drk});
      hb.add('led',RB(.05,.006,.006,.002),{p:[0,.07,-.4],c:glow,k:2.5});
      for(let i=0;i<4;i++){const t=i/4*TAU;sb.add('metal',CY(.032,.032,.2,12),{p:[Math.cos(t)*.05,Math.sin(t)*.05,-.1],r:[PI/2,0,0],c:i?0xc8963e:acc,k:i?.9:1});
        sb.add('metal',CY(.02,.032,.05,12),{p:[Math.cos(t)*.05,Math.sin(t)*.05,-.225],r:[PI/2,0,0],c:drk})}
      sb.add('metal',CY(.1,.1,.03,8),{p:[0,0,.02],r:[PI/2,0,0],c:drk});
      pb.add('metal',RB(.1,.09,.24,.02),{c:arm2});pb.add('metal',CY(.035,.035,.06,12),{p:[0,.01,-.14],r:[PI/2,0,0],c:drk});pb.add('led',CY(.025,.025,.004,12),{p:[0,.01,-.171],r:[PI/2,0,0],c:glow,k:2});
      for(let i=0;i<6;i++)led(-.04+((i%3))*.04,-.035,-.122,.007);
      cv.add('metal',RB(.11,.1,.014,.006),{c:arm});cv.add('metal',RB(.08,.01,.016,.003),{p:[0,.03,0],c:acc})}
    else if(id==='palisade'){   // stave carbine on both arms; the left arm also carries the edge of the slab shield
      hb.add('metal',RB(.17,.19,.62,.03,3),{p:[0,0,-.14],c:arm});hb.add('metal',RB(.18,.05,.5,.015),{p:[0,.11,-.12],c:arm2});
      hb.add('metal',RB(.02,.004,.4,.002),{p:[s*.05,.137,-.12],c:acc,k:1.1});hb.add('led',RB(.006,.006,.24,.002),{p:[-s*.087,.02,-.16],c:glow,k:2.5});
      for(let i=0;i<6;i++)hb.add('metal',RB(.15,.006,.02,.002),{p:[0,-.098,-.02-i*.06],c:drk});
      if(s<0){hb.add('metal',RB(.05,.62,.9,.03,2),{p:[-.19,.12,-.2],r:[0,0,-.12],c:arm2});hb.add('metal',RB(.054,.04,.86,.01),{p:[-.19,.42,-.2],r:[0,0,-.12],c:acc});
        hb.add('led',RB(.056,.006,.6,.002),{p:[-.19,-.1,-.2],r:[0,0,-.12],c:glow,k:2})}
      sb.add('heatm',CY(.03,.03,.7,12),{p:[0,0,-.35],r:[PI/2,0,0],c:0x56525e});
      for(let i=0;i<7;i++)sb.add('metal',CY(.058,.058,.012,6),{p:[0,0,-.06-i*.07],r:[PI/2,0,0],c:i%3?drk:arm2});
      sb.add('metal',CY(.05,.044,.1,12),{p:[0,0,-.72],r:[PI/2,0,0],c:drk});
      pb.add('metal',RB(.14,.08,.22,.02),{c:arm2});pb.add('metal',RB(.12,.06,.02,.01),{p:[0,0,-.11],c:drk});
      for(let i=0;i<6;i++)led(((i%3)-1)*.035,i<3?.014:-.014,-.122,.009);
      cv.add('metal',RB(.15,.09,.014,.006),{c:arm});cv.add('metal',RB(.1,.01,.016,.003),{p:[0,.025,0],c:acc})}
    else{   // gyre: prong emitter, rounded housing, two forked prongs with coil rings between them
      hb.add('metal',CY(.1,.11,.46,18),{p:[0,0,-.12],r:[PI/2,0,0],c:arm});hb.add('metal',RB(.16,.04,.3,.015),{p:[0,.1,-.08],c:arm2});
      hb.add('metal',RB(.02,.004,.26,.002),{p:[s*.04,.122,-.08],c:acc,k:1.1});hb.add('led',CY(.112,.112,.012,18),{p:[0,0,-.3],r:[PI/2,0,0],c:glow,k:2});
      for(const y of[-1,1]){hb.add('metal',RB(.04,.03,.56,.01),{p:[0,y*.085,-.52],c:arm2});hb.add('metal',RB(.03,.05,.08,.01),{p:[0,y*.07,-.8],r:[y*.4,0,0],c:drk})}
      for(let i=0;i<4;i++)sb.add('led',new THREE.TorusGeometry(.06-i*.006,.006,6,24),{p:[0,0,-.06-i*.1],c:glow,k:1.5+i*.3});
      sb.add('steel',CY(.012,.012,.5,8),{p:[0,0,-.2],r:[PI/2,0,0],c:0xc2bdc9});
      pb.add('metal',CY(.07,.07,.16,16),{r:[PI/2,0,0],c:arm2});pb.add('metal',CY(.074,.074,.02,16),{p:[0,0,-.07],r:[PI/2,0,0],c:drk});
      for(let i=0;i<6;i++){const t=i/6*TAU;led(Math.cos(t)*.042,Math.sin(t)*.042,-.082,.008)}
      cv.add('metal',RB(.15,.15,.014,.006),{c:arm});cv.add('metal',RB(.1,.01,.016,.003),{p:[0,.03,0],c:acc})}
    a.add(hb.mesh(M.st));spin.add(sb.mesh(M.st));pod.add(pb.mesh(M.st));cover.add(cv.mesh(M.st));
    const caps=new THREE.Mesh(cb.geo().g,M.st.led);pod.add(caps);
    return{spin,pod,caps,cover}}};

/* =================================================================================================================== Armory panel */
// Frame tab body (the Armory calls WB.frames.panel(el)): one card per type with a silhouette thumbnail drawn on a 2D canvas from the
// type's geometry (CPU, one thumbnail per animation frame, cached), stat bars, weapon and ability text. Click selects.
const THUMB={};
function stockFrameGeo(){const A=WB.actors;if(!A||!A.make)return null;const g=A.make('frame'),R=g.userData.rig,geo=R.mesh.geometry;try{R.mat.dispose();R.sk.dispose()}catch(e){}return geo}
function drawThumb(id){if(THUMB[id])return THUMB[id];const geo=id==='ironside'?stockFrameGeo():FR.geo(id,'frame');if(!geo)return null;
  const W=400,H=300,cv=document.createElement('canvas');cv.width=W;cv.height=H;const x=cv.getContext('2d');
  const P=geo.attributes.position.array,C=geo.attributes.color?geo.attributes.color.array:null,idx=geo.index?geo.index.array:null,nt=idx?idx.length/3:P.length/9;
  const yaw=.62,cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(.2),sp=Math.sin(.2),sc=H/8.4,ox=W/2,oy=H-20;
  const pr=new Float32Array(P.length/3*3);for(let i=0,n=P.length/3;i<n;i++){const X=P[i*3],Y=P[i*3+1],Z=P[i*3+2],x1=X*cy-Z*sy,z1=X*sy+Z*cy,y2=Y*cp-z1*sp,z2=Y*sp+z1*cp;pr[i*3]=ox+x1*sc;pr[i*3+1]=oy-y2*sc;pr[i*3+2]=z2}
  const T=[];for(let t=0;t<nt;t++){const a=idx?idx[t*3]:t*3,b=idx?idx[t*3+1]:t*3+1,c=idx?idx[t*3+2]:t*3+2;
    const ax=pr[b*3]-pr[a*3],ay=pr[b*3+1]-pr[a*3+1],bx=pr[c*3]-pr[a*3],by=pr[c*3+1]-pr[a*3+1];if(ax*by-ay*bx>=0)continue;   // back face
    T.push([a,b,c,(pr[a*3+2]+pr[b*3+2]+pr[c*3+2])])}
  T.sort((p,q)=>p[3]-q[3]);const L=[.45,.75,.48],ll=Math.hypot(...L);
  for(const[a,b,c]of T){const ux=P[b*3]-P[a*3],uy=P[b*3+1]-P[a*3+1],uz=P[b*3+2]-P[a*3+2],vx=P[c*3]-P[a*3],vy=P[c*3+1]-P[a*3+1],vz=P[c*3+2]-P[a*3+2];
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const nl=Math.hypot(nx,ny,nz)||1;nx/=nl;ny/=nl;nz/=nl;
    const sh=.35+.65*Math.max(0,(nx*L[0]+ny*L[1]+nz*L[2])/ll);let r=.6,g=.6,bl=.62;if(C){r=C[a*3];g=C[a*3+1];bl=C[a*3+2]}
    const f=v=>Math.round(255*Math.min(1,Math.pow(Math.max(0,v*sh),1/2.2)));x.fillStyle='rgb('+f(r)+','+f(g)+','+f(bl)+')';
    x.beginPath();x.moveTo(pr[a*3],pr[a*3+1]);x.lineTo(pr[b*3],pr[b*3+1]);x.lineTo(pr[c*3],pr[c*3+1]);x.closePath();x.fill()}
  THUMB[id]=cv;return cv}
FR.panel=function(el){if(!el)return;css();const sel=FR.selected();const bar=(k,v)=>'<span>'+k+'</span><span class="wbf-bar">'+[1,2,3,4,5].map(i=>'<i class="'+(i<=v?'on':'')+'"></i>').join('')+'</span>';
  el.innerHTML='<div class="wbf-grid">'+TYPES.map(d=>'<button type="button" class="wbf-card'+(d.id===sel?' sel':'')+'" data-ft="'+d.id+'" style="--c:'+d.hud.color+'">'+
    '<canvas width="400" height="300"></canvas><small>'+d.cls+'</small><b>'+d.name+'</b>'+
    '<div class="wbf-bars">'+bar('Armor',d.ui.armor)+bar('Speed',d.ui.speed)+bar('Firepower',d.ui.firepower)+bar('Range',d.ui.range)+'</div>'+
    '<p><span>LMB</span><em>'+d.weapon.name+'</em>: '+d.weapon.desc+'</p><p><span>RMB</span><em>'+d.ability.name+'</em>: '+d.ability.desc+'</p>'+
    '<p><span>HP</span>'+d.hp+' · <span>Speed</span>x'+d.speed+' · <span>Dash</span>'+d.dashN+'</p></button>').join('')+'</div>';
  el.querySelectorAll('.wbf-card').forEach(b=>b.addEventListener('click',()=>{FR.select(b.dataset.ft);el.querySelectorAll('.wbf-card').forEach(o=>o.classList.toggle('sel',o===b))}));
  // thumbnails: one per animation frame while the panel is in the document (never while playing)
  const todo=[...el.querySelectorAll('.wbf-card canvas')];
  const step=()=>{if(!todo.length||!el.isConnected)return;if(G&&G.state==='play'){requestAnimationFrame(step);return}const cv=todo.shift(),id=cv.parentElement.dataset.ft;
    try{const t=drawThumb(id);if(t)cv.getContext('2d').drawImage(t,0,0)}catch(e){console.warn('frames: thumb',e)}requestAnimationFrame(step)};
  requestAnimationFrame(step);return el};

/* =================================================================================================================== init */
// S2: one adapter object over the game scope (getters for reassigned state). Registers the per-frame and per-tick hooks.
FR.init=function(g){G=g;scene=g.scene;FX=g.FX||WB.fx;rodeoPlaces();geos();pinSel();css();   // style sheet at load: injecting it later restyles the whole HUD mid-play
  // one hidden pool item of each kind exists from the start, so its material is in the scene for the menu shader warm-up
  for(const k of['ring','wall','well'])mk(k);
  const sel=FR.selected();if(sel!=='ironside')FR.prebuild([[sel,'frame']],6);   // time-sliced while the menu is up
  g.HK.frame.push(()=>{skinTick();preTick();glowTick(g.time)});   // skin (geometry upload) one frame after its build
  g.HK.tick.push(dt=>tickWorld(dt));
  g.HK.reset.push(()=>{pendSkin=null;resetWorld();FR.eject(g)});
  return g};

})();
