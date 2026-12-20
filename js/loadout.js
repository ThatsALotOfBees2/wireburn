/* Wireburn CORE lane (WB.loadout): weapon slots (Primary / Secondary / Anti-frame), the fire pipeline (auto, semi, burst, pump, bolt,
   charge, spin, projectiles), reloads, ADS, quick melee, the sword's block / guard / perfect-parry window, the ring HUD around the
   crosshair (health + ammo) and the shot-only aim assist inside that ring. Contract: dev/DESIGN-arsenal.md sections 4, 5, 7 and 8.
   The game block reaches this file only through dev/core.hooks; this file reaches the game only through the adapter G (init).
   Works alone: without js/weapons.js (ARSENAL) it uses three built-in weapons (Burnline sword, Ember-12 pistol, Cudgel launcher) and
   the stock pistol + blade viewmodel. Nothing here ever writes yaw/pitch except the Ember-12's existing .006 kick (stats.camKick). */
(function(){'use strict';
const WB=window.WB=window.WB||{};
const D2R=Math.PI/180,COS75=Math.cos(75*D2R),SLOTS=['P','S','A'],SNAME={P:'Primary',S:'Secondary',A:'Anti-frame'};
const clamp=(v,a,b)=>v<a?a:v>b?b:v,lerp=(a,b,k)=>a+(b-a)*k;
const LS='wb-loadout';

/* ---------- built-in fallback weapons (resolved-stats format, section 5.3), used only when WB.weapons is absent ---------- */
const BASE={id:'',name:'',cls:'',slot:'P',mode:'semi',dmg:0,pellets:1,rpm:0,cd:.2,burst:0,burstCd:0,burstGap:0,charge:0,chargeMin:0,dmgMax:0,spin:0,rpm0:0,
  fallNear:30,fallFar:70,fallMin:.6,vsArmor:1,pierce:0,hip:1,adsSpread:.2,moveMul:1,airMul:1,bloom:0,bloomMax:0,bloomRec:6,mag:1,reserve:0,
  tac:1.5,empty:1.5,evOut:.3,evIn:.9,evRack:0,shell:0,shellStart:0,adsT:.2,zoom:1.2,swap:.45,proj:null,kickVm:1,camKick:0,casing:true,
  tracer:0xffd9a0,quiet:false,laser:false,sfx:{shot:['laser',.35,1],dry:['click',.4,1.6]},dsrc:'gun',hold:'pistol',model:'',optic:null,reticle:null,
  att:{},attCode:'000000',idx:0};
const FB={
  burnline:Object.assign({},BASE,{id:'burnline',name:'Burnline',cls:'sword',slot:'P',mode:'melee',dmg:55,cd:.42,mag:0,reserve:0,swap:.35,hold:'sword',model:'burnline',dsrc:'blade',casing:false,idx:0}),
  ember12:Object.assign({},BASE,{id:'ember12',name:'Ember-12',cls:'pistol',slot:'S',mode:'auto',dmg:16,rpm:460,cd:.13,fallNear:25,fallFar:60,fallMin:.6,vsArmor:.8,hip:.57,adsSpread:.2,
    mag:12,reserve:Infinity,tac:1.25,empty:1.4,evOut:.3,evIn:.7,evRack:.9,adsT:.15,zoom:1.2,swap:.4,camKick:.006,hold:'pistol',model:'ember12',idx:21}),
  cudgel:Object.assign({},BASE,{id:'cudgel',name:'Cudgel GL-4',cls:'af',slot:'A',mode:'proj-semi',dmg:90,rpm:120,cd:.5,vsArmor:3,hip:.8,adsSpread:.15,mag:4,reserve:3,
    tac:2.6,empty:2.6,evOut:.55,evIn:1.9,evRack:2.3,adsT:.24,zoom:1.3,swap:.6,casing:false,tracer:0xff8a3a,
    proj:{speed:45,grav:14,r:4.5,dmg:90,direct:40,size:.3,color:0xff8a3a,airburst:true},sfx:{shot:['rocket',.45,1.25],dry:['click',.4,1.4]},dsrc:'antiframe',hold:'shoulder',model:'cudgel',idx:27})};
const FBD={P:'burnline',S:'ember12',A:'cudgel'};

const Wp=()=>{const w=WB.weapons;return w&&w.list&&w.byId&&w.resolve?w:null};
const defOf=id=>{const w=Wp();return w?w.byId[id]||null:FB[id]||null};
const defaults=()=>{const w=Wp();return w&&w.defaults||FBD};
function resolve(id,att){const w=Wp();if(w){try{const s=w.resolve(id,att||{});if(s)return s}catch(e){}}return FB[id]||FB[FBD[(defOf(id)||{}).slot||'P']]}
function cleanAtt(id,att){const w=Wp(),out={};if(!w||!att||typeof att!=='object')return out;
  for(const k of w.SLOT_KEYS||[]){const a=att[k];try{if(a&&w.allowed(id,k).includes(a))out[k]=a}catch(e){}}return out}
function cleanSlot(k,o){const d=defaults()[k];
  if(!o||typeof o!=='object'||!o.id)return{id:d,att:Object.assign({},(defOf(d)||{}).defAtt||{})};
  const df=defOf(o.id);if(!df||df.slot!==k)return{id:d,att:Object.assign({},(defOf(d)||{}).defAtt||{})};
  return{id:o.id,att:cleanAtt(o.id,o.att)}}
function frameOk(t){const F=WB.frames;if(!t||typeof t!=='string')return'ironside';if(F&&F.byId&&Object.keys(F.byId).length)return F.byId[t]?t:'ironside';return t}

const L=WB.loadout={V:1,sensK:1,adsW:0,shown:null,FB};
let G=null,V3=null,save=null,ready=false;
const st={act:'P',sl:{},sw:null,ads:0,bloom:0,shotT:9,trig:0,burstN:0,chg:0,chgOn:false,spin:0,guard:100,brk:0,idle:9,held:false,rel:9,
  qmCD:0,qmT:-1,rl:null,pend:{},wave:0,kills:0,magPk:0,inM:false,lastLo:'',lock:null,lockN:0,track:[]};
// live state for the viewmodel (5.4) and HUD numbers for tests (read-only outside this file)
L._st=st;   // read-only, for dev tests
const VMS=L.vm={id:'',stats:null,ads:0,reloadT:-1,reloadDur:0,reloadEmpty:false,shellN:0,block:false,blockW:0,guard:1,qmT:-1,chargeK:0,spinK:0,switching:null,mag:0,magMax:0,empty:false,fireT:9};
const UI=L.ui={hp:100,mag:0,reserve:0,guard:100,reloadK:0,adsW:0,lock:false,R:54};

/* ---------- persistence ---------- */
function loadSave(){let v=null;try{v=JSON.parse(localStorage.getItem(LS)||'null')}catch(e){}
  const o={v:1};for(const k of SLOTS)o[k]=cleanSlot(k,v&&v[k]);o.frame=frameOk(v&&v.frame);return o}
function persist(){try{localStorage.setItem(LS,JSON.stringify(save))}catch(e){}}
L.get=()=>JSON.parse(JSON.stringify(save||loadSave()));

/* ---------- slots ---------- */
const isSword=s=>!!s&&s.st.mode==='melee';
const cur=()=>st.sl[st.act];
const pk=id=>G?G.pk(id):0;
const magMax=s=>isSword(s)?0:Math.max(1,Math.round(s.st.mag*(1+.5*pk('mag'))));
const resMax=s=>isSword(s)?0:s.st.reserve===Infinity?Infinity:magMax(s)*Math.max(0,s.st.reserve);
function mkSlot(k){const o=save[k],s={k,id:o.id,att:o.att,st:resolve(o.id,o.att),mag:0,res:0};s.mag=magMax(s);s.res=resMax(s);return s}
L.stats=k=>{const s=st.sl[k||st.act];return s?s.st:resolve(defaults()[k||'P'])};
L.active=()=>st.act;
L.frameType=()=>save?save.frame:'ironside';
function vmCall(f,a){const v=WB.vm;if(v&&typeof v[f]==='function'){try{return v[f](a)}catch(e){}}return null}
const vmEv=(n,a)=>{const v=WB.vm;if(v&&v.ev)try{v.ev(n,a)}catch(e){}};
function prebuild(){if(!save)return;const L3=SLOTS.map(k=>resolve(save[k].id,save[k].att));vmCall('prebuild',L3);
  const keep=SLOTS.map(k=>save[k].id);for(const k of SLOTS)if(st.sl[k])keep.push(st.sl[k].id);vmCall('release',keep)}
function applySlot(k){st.sl[k]=mkSlot(k);if(k===st.act){cancelReload();st.chg=0;st.chgOn=false;st.burstN=0;st.spin=0;if(isSword(st.sl[k]))st.ads=0;else endBlock();vmCall('equip',st.sl[k].st)}publish()}
L.set=function(k,id,att){if(!SLOTS.includes(k)||!save)return false;const df=defOf(id);if(!df||df.slot!==k)return false;
  save[k]={id,att:att==null?Object.assign({},df.defAtt||{}):cleanAtt(id,att)};persist();
  const s=G&&G.state;if(!G||!ready||s==='menu'||s==='dead')applySlot(k);else st.pend[k]=true;   // paused run: on resume; MP match: next respawn
  prebuild();return true};
L.setFrame=function(t){if(!save)save=loadSave();const F=WB.frames;if(F&&F.byId&&Object.keys(F.byId).length&&!F.byId[t])return false;if(!t||typeof t!=='string')return false;
  save.frame=t;persist();publish();
  try{const F=WB.frames;if(F&&F.prebuild&&F.entry&&t!=='ironside'&&!F.entry(t,'frame'))F.prebuild([[t,'frame']],6)}catch(e){}   // time-sliced now, not on the call
  return true};
L.refill=function(f){for(const k of SLOTS){const s=st.sl[k];if(!s)continue;const m=resMax(s);if(m===Infinity){s.res=Infinity;continue}s.res=Math.min(m,s.res+Math.ceil(m*clamp(f==null?1:f,0,1)))}};
function fullReset(){if(!save)save=loadSave();st.pend={};for(const k of SLOTS)st.sl[k]=mkSlot(k);
  st.act='P';st.sw=null;st.ads=0;st.bloom=0;st.shotT=9;st.trig=0;st.burstN=0;st.chg=0;st.chgOn=false;st.spin=0;st.guard=100;st.brk=0;st.idle=9;st.held=false;st.rel=9;
  st.qmCD=0;st.qmT=-1;st.rl=null;st.inM=false;st.lock=null;st.track.length=0;L.adsW=0;L.sensK=1;L.shown=null;
  if(G){const P=G.P;if(P){P.reload=0;P.gunCD=0;P.parryT=0;P.parryCD=0;if(!(P.ammo>=1000))P.ammo=9999}G.RL=1.25;st.wave=G.wave|0;st.kills=G.kills|0}st.magPk=pk('mag');
  vmCall('equip',cur().st);publish();syncVM()}
L.reset=fullReset;
L.respawn=fullReset;

/* ---------- network presence (13.1): lo:[weapon index, attCode, frame type index], written on change only ---------- */
function publish(){const m=WB.mp;if(!m||!m.state||!st.sl[st.act])return;const s=cur(),F=WB.frames,ft=G&&G.frame&&G.frame.ftype||save&&save.frame;   // integrate: the called frame's type while it exists
  const fi=F&&F.byId&&F.byId[ft]&&F.byId[ft].idx!=null?F.byId[ft].idx:0;const lo=[s.st.idx|0,String(s.st.attCode||'000000'),fi|0],k=lo.join('|');
  if(k!==st.lastLo){st.lastLo=k;try{m.state.lo=lo}catch(e){}}}

/* ---------- reload ---------- */
function cancelReload(){if(st.rl){st.rl=null;if(G&&G.P)G.P.reload=0;vmEv('reloadStop')}}
function startReload(auto){const s=cur(),S=s.st,mm=magMax(s);if(isSword(s)||st.rl||s.mag>=mm||s.res<=0)return false;
  const empty=s.mag===0;let dur;
  if(S.shell>0){const n=Math.min(mm-s.mag,s.res);dur=S.shellStart+n*S.shell+(empty&&S.evRack?S.evRack:0)}else dur=empty?S.empty:S.tac;
  // an automatic reload (mag ran dry) starts after a .15 s beat that is PART of the empty time: Ember-12 empty 1.4 = today's RL 1.25 + .15
  const pre=auto?Math.min(.15,dur*.5):0;dur-=pre;
  st.rl={empty,dur,shell:S.shell>0,n:0,stop:false,id:s.id};G.RL=dur;G.P.reload=dur+pre;st.chg=0;st.chgOn=false;st.burstN=0;
  vmEv('reload',{empty,dur});return true}
function reloadTick(dt){const r=st.rl,P=G.P,s=cur();if(!r)return;
  if(P.reload<=0||r.id!==s.id){st.rl=null;P.reload=0;return}   // cleared from outside (respawn, rodeo) or slot changed
  const S=s.st,rl=G.RL,t0=rl-P.reload;P.reload-=dt*(1+.35*pk('quick'));const t1=rl-P.reload,at=x=>x>0&&t0<x&&t1>=x;
  if(r.shell){const mm=magMax(s);const k=Math.max(0,Math.floor((t1-S.shellStart)/S.shell)+1);
    while(r.n<k&&s.mag<mm&&s.res>0){r.n++;s.mag++;if(s.res!==Infinity)s.res--;vmEv('shell');G.sfx('click',.55,1.1+.05*r.n)||G.snd(.05,2400,.12,'highpass');if(r.stop)break}
    if(r.stop||s.mag>=mm||s.res<=0){if(r.empty&&S.evRack&&!r.racked&&!r.stop){r.racked=1;if(P.reload>S.evRack)P.reload=S.evRack;vmEv('bolt',{dur:S.evRack,pump:true});G.sfx('sw',.6,.8)||G.snd(.1,1600,.15);return}
      if(!r.racked||P.reload<=0){P.reload=0;st.rl=null}}
    return}
  if(at(Math.min(.12,S.evOut*.5)))G.sfx('click',.5,1.3)||G.snd(.06,2600,.12,'highpass');
  if(at(S.evOut)){const mo=WB.vm&&WB.vm.magObj?vmCall('magObj'):(S.cls==='af'||S.cls==='sg'||S.cls==='sword'?null:1);if(mo)G.ejectMag();G.sfx('swish',.45,.85)||G.snd(.16,1100,.18,'bandpass')}
  if(at(S.evIn))G.sfx('click',.65,1)||G.snd(.08,2500,.15,'highpass');
  if(S.evRack&&(r.empty||S.cls==='pistol')&&at(S.evRack))G.sfx('sw',.6,.85)||G.snd(.1,1600,.15);
  if(P.reload<=0){P.reload=0;const n=Math.min(magMax(s)-s.mag,s.res);s.mag+=n;if(s.res!==Infinity)s.res-=n;st.rl=null}}

/* ---------- shooting ---------- */
const O={src:'gun',near:30,far:70,min:.6,armor:1,pierce:0,quiet:false,pellet:null,tg:null,noTracer:false,kind:'bullet',snd:0};
function spreadDeg(S){const P=G.P,hs=Math.hypot(P.vel.x,P.vel.z);return Math.max(0,lerp(S.hip,S.adsSpread,st.ads)*(hs>2?S.moveMul:1)*(!P.ground?S.airMul:1)+st.bloom)}
function snd3(a,fb){if(a&&G.SFX[a[0]]&&G.sfx(a[0],a[1],a[2]))return;if(fb)fb()}
function wsnd(S,kind,fb){const w=Wp();let a=null;if(w&&w.sound){try{a=w.sound(S,kind)}catch(e){}}if(!a&&S.sfx)a=S.sfx[kind];snd3(a,fb)}
function dry(){vmEv('dry');const S=cur().st;wsnd(S,'dry',()=>G.sfx('click',.4,1.6)||G.snd(.03,3000,.1,'highpass'));const s=cur();if(s.mag<=0&&s.res>0)startReload(false)}
function shoot(s,k,cd){const S=s.st,P=G.P,n=Math.max(1,S.pellets|0);
  const cost=S.mode==='charge'&&S.ammoFull>1?Math.max(1,Math.round(lerp(1,S.ammoFull,k))):1;s.mag=Math.max(0,s.mag-cost);
  P.gunCD=cd>0?cd:(S.cd||.1);P.kick=1;P.slideK=1;if(--P.ammo<1000)P.ammo=9999;st.shotT=0;
  const dmg=(S.mode==='charge'&&S.dmgMax?lerp(S.dmg,S.dmgMax,k):S.dmg)*G.flux()*(1+.3*pk('coil')),spread=spreadDeg(S)*D2R,tg=assist(S);
  const muz=(WB.vm&&WB.vm.muzzle&&vmCall('muzzle'))||G.gunMuz;
  if(S.proj)launch(S,dmg,spread,tg,muz);
  else{O.src=S.dsrc||'gun';O.near=S.fallNear;O.far=S.fallFar;O.min=S.fallMin;O.armor=S.vsArmor;O.pierce=S.pierce|0;O.quiet=!!S.quiet;O.tg=tg;O.snd=0;O.kind=n>1?'pellet':'bullet';
    G.camera.updateMatrixWorld();for(let i=0;i<n;i++){O.pellet=n>1?i:null;O.noTracer=n>1&&i%3!==0;G.hitscan(dmg,spread,muz,S.quiet?null:S.tracer,O)}}
  const lo=S.bloom<0?-(S.bloomMax||S.hip*.6):0,hi=S.bloom<0?0:S.bloomMax;st.bloom=clamp(st.bloom+S.bloom,lo,hi);
  vmEv('shot',{kick:S.kickVm,pellets:n});wsnd(S,'shot',()=>G.snd(.08,2600,.22));if(S.casing)G.ejectCase();if(S.camKick)G.pitch=G.pitch+S.camKick;
  if(S.mode==='bolt'||S.mode==='pump')vmEv('bolt',{dur:P.gunCD,pump:S.mode==='pump'});
  if(s.mag<=0&&s.res>0)startReload(true)}
const _a=new THREE.Vector3(),_b=new THREE.Vector3(),_c=new THREE.Vector3(),_ray=new THREE.Raycaster();
function aimPoint(dir,out){const cam=G.camera.position,wh=G.rayHit(cam,dir,300);_ray.set(cam,dir);_ray.far=wh?wh.t:300;const eh=_ray.intersectObjects(G.eMeshes,false)[0];
  const d=eh?eh.distance:wh?wh.t:300;return out.copy(cam).addScaledVector(dir,d),d}
function launch(S,dmg,spread,tg,muz){const pj=S.proj,cam=G.camera;cam.updateMatrixWorld();const from=G.vmWorld(muz);
  const dir=G.camDir();if(tg)spread*=.4;dir.x+=(Math.random()*2-1)*spread;dir.y+=(Math.random()*2-1)*spread;dir.z+=(Math.random()*2-1)*spread;dir.normalize();
  let dist;if(tg){_a.copy(tg.center());dist=_a.distanceTo(cam.position)}else{const r=aimPoint(dir,_a);dist=_a.distanceTo(cam.position);if(dist<8)_a.copy(cam.position).addScaledVector(dir,8)}
  const d=_a.clone().sub(from).normalize();
  G.fire('p',from,d,pj.speed,(pj.dmg!=null&&S.dmg?pj.dmg*dmg/S.dmg:dmg),pj.r||3,pj.color||0xff8a3a,pj.size||.3);
  const p=G.projs[G.projs.length-1];if(!p)return;p.src=S.dsrc||'antiframe';
  const x=p.wbx={grav:pj.grav||0,armor:S.vsArmor||1,direct:(pj.direct||0)*dmg/Math.max(1,S.dmg),dist:0,fuse:0,guide:pj.guide===true?70:(pj.guide||0),stick:pj.stick===true?.8:(pj.stick||0),
    cluster:pj.cluster||null,bounce:pj.bounce|0,stuck:null,off:null,id:S.id,last:p.pos.clone()};
  if(pj.airburst)x.fuse=clamp(dist,6,80);if(pj.fuse>0&&!pj.airburst)p.life=pj.fuse;st.track.push(p)}
function clusterOf(c){if(!c)return null;if(typeof c==='number')return{n:c,dmg:45,r:3,t:.35};return{n:c.n||6,dmg:c.dmg||45,r:c.r||3,t:c.t||.35}}
function boomExtra(p){const x=p.wbx,pos=p.pos;
  for(const e of G.enemies.slice()){if(e.dead)continue;const d=e.center().distanceTo(pos);
    if(x.direct>0&&d<e.rad+.6){G.dsrc=p.src;G.damage(e,x.direct*((e.type==='mech'||e.isFrame)?x.armor:1))}
    if(x.armor!==1&&(e.type==='mech'||e.isFrame)&&d<p.r+e.rad&&!e.dead){G.dsrc=p.src;G.damage(e,p.dmg*(1-.5*clamp(d/p.r,0,1))*(x.armor-1))}}
  const c=clusterOf(x.cluster);if(c)for(let i=0;i<c.n;i++){const a=i/c.n*6.283+Math.random()*.5,sp=(3+Math.random()*3)/c.t;
    _b.set(Math.cos(a)*sp,4+Math.random()*2,Math.sin(a)*sp);G.fire('p',pos.clone().add(_c.set(0,.4,0)),_b.clone().normalize(),_b.length(),c.dmg,c.r,0xffb060,.14);
    const q=G.projs[G.projs.length-1];if(q){q.src=p.src;q.life=c.t+Math.random()*.08;q.wbx={grav:14,armor:x.armor,direct:0,dist:0,fuse:0,guide:0,stick:0,cluster:null,bounce:0,stuck:null,off:null,id:x.id,last:q.pos.clone()};st.track.push(q)}}}
function projTick(dt){const T=st.track;if(!T.length)return;const P=G.P,cam=G.camera;let gp=null;
  for(let i=T.length-1;i>=0;i--){const p=T[i],x=p.wbx;
    if(G.projs.indexOf(p)<0){T.splice(i,1);if(p.owner==='p')boomExtra(p);continue}
    if(x.stuck){if(x.stuck!==true&&!x.stuck.dead)p.pos.copy(x.stuck.center()).add(x.off);p.vel.set(0,0,0);p.m.position.copy(p.pos);continue}
    if(x.grav)p.vel.y-=x.grav*dt;
    const sp=p.vel.length();x.dist+=sp*dt;
    if(x.fuse>0&&x.dist>=x.fuse){p.life=0;continue}
    if(x.guide>0&&!G.inMech&&G.K('aim')&&cur().id===x.id){if(!gp){gp=_c;aimPoint(G.camDir(),gp)}
      _a.copy(gp).sub(p.pos);const L=_a.length();if(L>1){_a.divideScalar(L);_b.copy(p.vel).divideScalar(sp||1);const ang=Math.acos(clamp(_b.dot(_a),-1,1)),mx=x.guide*D2R*dt;
        if(ang>1e-4){const k=Math.min(1,mx/ang);_b.lerp(_a,k).normalize();p.vel.copy(_b).multiplyScalar(sp)}}}
    if(x.stick||x.bounce>0){const step=sp*dt*1.6;if(step>0){_a.copy(p.vel).divideScalar(sp);
      let hitE=null;for(const e of G.enemies){if(e.dead)continue;const c=e.center();_b.copy(p.pos).addScaledVector(p.vel,dt);if(c.distanceTo(_b)<e.rad*1.05){hitE=e;break}}
      if(x.stick&&hitE){x.stuck=hitE;x.off=p.pos.clone().sub(hitE.center()).setLength(hitE.rad*1.06);p.pos.copy(hitE.center()).add(x.off);p.vel.set(0,0,0);p.life=x.stick;G.sfx('clang',.5,1.6);continue}
      const wh=G.rayHit(p.pos,_a,step);
      if(wh){if(x.stick){x.stuck=true;p.pos.copy(wh.point).addScaledVector(_a,-.06);if(p.pos.y<.02)p.pos.y=.02;p.vel.set(0,0,0);p.life=x.stick;G.sfx('clang',.45,1.8);continue}
        if(x.bounce>0){x.bounce--;const n=wh.n;const vn=p.vel.dot(n);p.vel.addScaledVector(n,-1.6*vn).multiplyScalar(.6);p.pos.copy(wh.point).addScaledVector(n,.08)}}}}}}

/* ---------- aim assist (5.6): bends the shot only; never touches the camera ---------- */
const _p=new THREE.Vector3(),CAND=[];
function assist(S){if(!G)return null;const Ss=G.S;if(!Ss.aa||G.inMech||G.busy||G.state!=='play')return null;S=S||(st.sl[st.act]&&cur().st);if(!S||S.mode==='melee')return null;
  const cam=G.camera,W=innerWidth,H=innerHeight,R=Math.round(clamp(Ss.aaSize,.005,.5)*H),R2=R*R;
  const max=S.proj?120:Math.min(300,1.5*(S.fallFar||200)),MP=WB.mp;cam.updateMatrixWorld();CAND.length=0;
  for(const e of G.enemies){if(e.dead)continue;if(e.mp&&MP&&MP.isEnemy){try{if(!MP.isEnemy(e.peer))continue}catch(err){}}
    const c=e.center(),d=c.distanceTo(cam.position);if(d>max)continue;_p.copy(c).project(cam);if(_p.z>1||_p.z<-1)continue;
    const sx=_p.x*W/2,sy=_p.y*H/2,s2=sx*sx+sy*sy;if(s2>R2)continue;CAND.push({e,c,d,s2})}
  if(!CAND.length)return null;const byC=Ss.aaPri==='center';CAND.sort(byC?(a,b)=>a.s2-b.s2:(a,b)=>a.d-b.d);
  for(let i=0;i<CAND.length&&i<3;i++)if(G.los(cam.position,CAND[i].c))return CAND[i].e;return null}
L.assist=function(o){if(!G)return null;let S=null;if(o&&o.far!=null)S={proj:null,fallFar:o.far,mode:'x'};return assist(S)};

/* ---------- sword: block (hold aim), perfect-parry window on the press, guard ---------- */
function endBlock(){if(st.held){st.held=false;st.rel=0;vmEv('block',false)}}
L.sword=function(dt){if(!ready)return;const P=G.P,s=cur();st.rel+=dt;if(st.brk>0)st.brk-=dt;
  const down=isSword(s)&&!st.sw&&st.brk<=0&&G.K('aim');
  if(down&&!st.held){st.held=true;const fresh=G.KP('aim')&&st.rel>=.25;P.parryT=fresh?.32:Math.max(P.parryT,.12);
    G.swing=0;G.swingDir=0;G.sfx('sw',.4,1.3)||G.snd(.1,2400,.12,'highpass');vmEv('parry');vmEv('block',true)}
  else if(!down&&st.held)endBlock();
  if(st.held){P.parryT=Math.max(P.parryT,.12);st.idle=0}else st.idle+=dt;
  if(st.idle>.6&&st.guard<100)st.guard=Math.min(100,st.guard+35*dt);
  P.parryCD=0};
L.swingOK=()=>ready&&isSword(cur())&&!st.sw&&!st.held;
const _cd=new THREE.Vector3();
function camDirInto(v){return v.set(0,0,-1).applyQuaternion(G.camera.quaternion)}
L.coneVel=function(v){const L2=v.length();if(L2<1e-6)return true;camDirInto(_cd);return -(_cd.x*v.x+_cd.y*v.y+_cd.z*v.z)/L2>=COS75};
L.conePt=function(p){const o=G.camera.position,dx=p.x-o.x,dy=p.y-o.y,dz=p.z-o.z,L2=Math.hypot(dx,dy,dz);if(L2<1e-6)return true;camDirInto(_cd);return(_cd.x*dx+_cd.y*dy+_cd.z*dz)/L2>=COS75};
L.blocked=function(drain,perfect){if(perfect){st.guard=Math.min(100,st.guard+20);return}st.guard-=drain;
  if(st.guard<=0){st.guard=0;st.brk=.8;endBlock();G.P.parryT=0;vmEv('guardBreak');G.sfx('clang',.85,.55)||G.snd(.3,300,.5);G.shake=Math.max(G.shake,.18)}};

// MP (integrator, section 14): a remote pilot's gun hit arriving from world point `from` with damage `dmg`. Returns 0 = not blocked,
// 1 = blocked (guard drained dmg x .6), 2 = perfect (the game's parried(): freeze / flash as in solo). The caller zeroes the damage
// and sends the 'pa' event.
L.blockShot=function(from,dmg){if(!ready||G.inMech||!(G.P.parryT>0)||!isSword(cur())||!from||!L.conePt(from))return 0;
  const pf=!!G.parried();L.blocked((+dmg||0)*.6,pf);return pf?2:1};
/* ---------- quick melee (F) ---------- */
function qmStrike(e){G.dsrc='blade';G.damage(e,(e.type==='mech'?80:50)*G.flux());G.boom(e.center(),1.1,0xffe0d0);if(G.sfx('punch',.8,1.15))G.sfx('cloth',.4,.9);else G.snd(.1,300,.6);
  G.shake=Math.max(G.shake,.16);G.hitstop=Math.max(G.hitstop,e.dead?.09:.055);if(!e.dead&&e.type!=='mech'){e.vel.addScaledVector(camDirInto(_cd),10);e.stun=Math.max(e.stun||0,.3)}}
function qmTick(dt){const P=G.P;st.qmCD-=dt;if(st.qmT>=0){st.qmT+=dt;if(st.qmT>.45)st.qmT=-1}
  if(!G.KP('qm')||st.qmCD>0)return;st.qmCD=.8;st.qmT=0;cancelReload();st.chg=0;st.chgOn=false;st.burstN=0;endBlock();vmEv('qm');G.sfx('swish',.45,1.5)||G.snd(.12,900,.2,'bandpass');
  const t=G.meleeTarget(2.6,.6)||(G.S.lunge&&G.meleeTarget(4,.9));if(t){if(t.L<2.6)qmStrike(t.e);else if(!P.lunge){P.lunge=t.e;P.lungeT=.18}}
  else if(WB.destruct)try{WB.destruct.melee(G.camera.position,camDirInto(_cd),2.6,50*G.flux(),'melee')}catch(e){}}   // integrate: props / wall cracks

/* ---------- switching ---------- */
let wheelT=0,wheelQ=0;
L.wheel=function(dy){if(!ready||!G.S.wheel||G.inMech||G.state!=='play'||!dy)return;const t=performance.now();if(t-wheelT<90)return;wheelT=t;wheelQ+=dy>0?1:-1};
function nextSlot(dir){const i0=SLOTS.indexOf(st.sw?st.sw.to:st.act);for(let k=1;k<=3;k++){const c=SLOTS[(i0+dir*k+9)%3];if(st.sl[c]&&st.sl[c].id)return c}return null}
function switchTo(k){const s=st.sl[k];if(!s||!s.id)return;if(st.sw?st.sw.to===k:st.act===k)return;
  cancelReload();st.chg=0;st.chgOn=false;st.burstN=0;st.spin=0;endBlock();
  if(st.sw){st.sw.to=k;st.sw.dur=Math.max(st.sw.t+.05,s.st.swap)}else st.sw={from:st.act,to:k,t:0,dur:s.st.swap};
  st.act=k;vmCall('equip',s.st);G.sfx('cloth',.35,1.35)||G.snd(.08,1400,.08);publish()}
function switchTick(dt){const pick=G.pick;
  for(let i=0;i<3;i++){const a='w'+(i+1);if(!G.KP(a))continue;const code=G.S.binds[a];if(pick&&/^(Digit|Numpad)[1-3]$/.test(code||''))continue;switchTo(SLOTS[i])}
  if(wheelQ){const d=wheelQ>0?1:-1;wheelQ=0;const n=nextSlot(d);if(n)switchTo(n)}
  if(st.sw){st.sw.t+=dt;if(st.sw.t>=st.sw.dur)st.sw=null}}

/* ---------- per-tick (pilot, from updPilot via the C9 hook) ---------- */
L.tick=function(dt){if(!ready)return;const P=G.P;
  if(!G.mpLive()){for(const k in st.pend){delete st.pend[k];applySlot(k)}}
  if(G.wave!==st.wave){st.wave=G.wave;if(st.wave>0&&!G.mpLive())L.refill(1)}
  if(G.kills>st.kills){const n=G.kills-st.kills;for(const k of SLOTS){const s=st.sl[k];if(!s||isSword(s))continue;const m=resMax(s);if(m!==Infinity)s.res=Math.min(m,s.res+n*Math.ceil(.25*magMax(s)))}}st.kills=G.kills;
  if(pk('mag')!==st.magPk){st.magPk=pk('mag');for(const k of SLOTS){const s=st.sl[k];if(s&&!isSword(s)&&!(st.rl&&k===st.act))s.mag=magMax(s)}}
  switchTick(dt);
  const s=cur(),S=s.st,sword=isSword(s);
  // ADS: rate 1/adsT in, 1.5/adsT out; works in every movement state and during reloads
  const aim=!sword&&!st.sw&&G.K('aim');const at=Math.max(.08,S.adsT||.2);st.ads=aim?Math.min(1,st.ads+dt/at):Math.max(0,st.ads-dt*1.5/at);
  st.shotT+=dt;if(st.shotT>.12&&st.bloom){const r=(S.bloomRec||6)*dt;st.bloom=st.bloom>0?Math.max(0,st.bloom-r):Math.min(0,st.bloom+r)}
  if(!sword&&!st.sw){
    if(G.KP('reload'))startReload(false);
    reloadTick(dt);fireTick(dt,s,S)}
  else if(st.rl)reloadTick(dt);
  if(!G.K('melee')&&S.mode==='spin')st.spin=Math.max(0,st.spin-dt/Math.max(.05,S.spin*.6));
  qmTick(dt);syncVM()};
function fireTick(dt,s,S){const P=G.P,down=G.K('melee'),press=G.KP('melee');if(press)st.trig=.15;else st.trig-=dt;
  if(st.rl){if(st.rl.shell&&press&&s.mag>0)st.rl.stop=true;return}
  const mode=S.mode;
  if(mode==='charge'){
    if(down&&P.gunCD<=0&&s.mag>0){if(!st.chgOn){st.chgOn=true;st.chg=0}st.chg=Math.min(1,st.chg+dt/Math.max(.05,S.charge||.6));vmEv('charge',{k:st.chg})}
    else if(st.chgOn&&!down){st.chgOn=false;const k=st.chg;st.chg=0;vmEv('chargeEnd');if(k>=(S.chargeMin||0)-1e-6)shoot(s,k,S.cd)}
    else if(press&&s.mag<=0){st.trig=0;dry()}
    return}
  if(mode==='spin'){if(down&&s.mag>0)st.spin=Math.min(1,st.spin+dt/Math.max(.05,S.spin||.8));
    if(down&&P.gunCD<=0){if(s.mag>0)shoot(s,0,60/Math.max(30,lerp(S.rpm0||S.rpm*.45,S.rpm,st.spin)));else if(press){st.trig=0;dry()}}
    if(st.spin>0)vmEv('spin',{k:st.spin});return}
  if(mode==='burst'){
    if(st.burstN>0){if(P.gunCD<=0){if(s.mag>0){st.burstN--;shoot(s,0,st.burstN>0?S.burstGap:S.burstCd)}else st.burstN=0}return}
    if(st.trig>0&&P.gunCD<=0){st.trig=0;if(s.mag>0){st.burstN=Math.max(0,(S.burst|0)-1);shoot(s,0,st.burstN>0?S.burstGap:S.burstCd)}else dry()}return}
  if(mode==='auto'){if(down&&P.gunCD<=0){if(s.mag>0)shoot(s,0,S.cd);else if(press){st.trig=0;dry()}}return}
  if(st.trig>0&&P.gunCD<=0){st.trig=0;if(s.mag>0)shoot(s,0,S.cd);else dry()}}
function syncVM(){const s=cur();if(!s)return;const S=s.st,P=G&&G.P;
  VMS.id=s.id;VMS.stats=S;VMS.ads=st.ads;VMS.reloadT=st.rl&&P?Math.max(0,G.RL-P.reload):-1;VMS.reloadDur=st.rl?st.rl.dur:0;VMS.reloadEmpty=!!(st.rl&&st.rl.empty);VMS.shellN=st.rl?st.rl.n:0;
  VMS.block=st.held;VMS.blockW=st.held?Math.min(1,VMS.blockW+.12):Math.max(0,VMS.blockW-.12);VMS.guard=st.guard/100;VMS.qmT=st.qmT;VMS.chargeK=st.chg;VMS.spinK=st.spin;
  VMS.switching=st.sw;VMS.mag=s.mag;VMS.magMax=magMax(s);VMS.empty=!isSword(s)&&s.mag<=0;VMS.fireT=st.shotT;
  L.adsW=st.ads;const z=Math.max(1,S.zoom||1);L.sensK=st.ads>0?1+((G?G.S.adsSens:1)/z-1)*st.ads:1}
// camera FOV target with ADS on top of the speed FOV (C7): only the zoom, never yaw/pitch
L.fovAt=function(fh){const z=Math.max(1,cur().st.zoom||1);if(z<=1)return fh;const fa=2*Math.atan(Math.tan(fh*D2R/2)/z)/D2R;return fh+(fa-fh)*st.ads};
// game-scope digits for the Ember-12's rear screen (the pistol model stands in for every gun until ARSENAL lands)
L.screenAmmo=function(){if(!ready)return 12;const fb=!(WB.vm&&WB.vm.equip);let k=st.act;
  if(fb){if(isSword(cur()))k='S'}else{const e=SLOTS.find(q=>st.sl[q]&&st.sl[q].id==='ember12');if(e)k=e}
  const s=st.sl[k];if(!s||isSword(s))return 12;return st.rl&&k===st.act?-1:Math.min(99,s.mag)};

/* ---------- per-tick (always, HK.tick): projectiles, frame enter/exit ---------- */
L.post=function(dt){if(!ready)return;const P=G.P;
  // P.ammo < 1000 here was written outside CORE (shoot() keeps it >= 1000): mp.js respawn (P.ammo=MAXA()) or the mag perk pick.
  // In a live match that is a respawn: full mags + reserves, primary out, pending loadout applied (WB.loadout.respawn, section 5.2)
  if(P&&!(P.ammo>=1000)){P.ammo=9999;if(G.mpLive()&&!G.inMech)fullReset()}
  {const fk=G.frame&&G.frame.ftype||'';if(fk!==st.lastFk){st.lastFk=fk;publish()}}   // integrate: frame called / lost -> presence lo[2]
  if(G.inMech&&!st.inM){st.inM=true;st.ads=0;cancelReload();st.chg=0;st.chgOn=false;st.burstN=0;st.spin=0;endBlock();L.adsW=0;L.sensK=1}
  else if(!G.inMech&&st.inM){st.inM=false;vmCall('equip',cur().st)}
  if(G.inMech||G.busy){L.adsW=0;L.sensK=1;if(st.held)endBlock()}
  projTick(dt)};

/* ---------- ring HUD (section 8) ---------- */
let H={},lay={w:0,h:0,size:0,R:0},frameN=0,hudOn=null;
const NS='http://www.w3.org/2000/svg';
const CSS=`
#ring{position:absolute;left:var(--cx,50%);top:var(--cy,50%);width:0;height:0;display:none;pointer-events:none;transition:opacity .12s}
#hud.ring #ring{display:block}
#ring svg{position:absolute;overflow:visible;filter:drop-shadow(0 0 1.5px rgba(4,6,12,.55))}
#ring .ro{fill:none;stroke:rgba(240,244,250,.92);stroke-width:1.5;transition:stroke .1s}
#ring .rg{fill:none;stroke:rgba(127,230,255,.35);stroke-width:1;opacity:0;transition:opacity .1s}
#ring.lock .ro{stroke:#fff}#ring.lock .rg{opacity:1}
#ring .ri{fill:none;stroke:rgba(240,244,250,.36);stroke-width:1.2;filter:blur(.3px)}
#ring line,#ring path{fill:none;stroke:rgba(240,244,250,.2);stroke-width:1.2;stroke-linecap:butt}
#ring line.on,#ring path.bl{stroke:rgba(240,244,250,.72)}
#ring line.cap{stroke:rgba(240,244,250,.5)}
#ring .rl line.on,#ring .rl path.bl{stroke:rgba(127,230,255,.85)}
#ring .lo line.on,#ring .lo path.bl{stroke:rgba(255,179,71,.9)}
#ring .low line.on,#ring .low path.bl{stroke:rgba(255,74,61,.9)}
#ring .hp.low{animation:wbrp 1.2s ease-in-out infinite}@keyframes wbrp{50%{opacity:.5}}
#ringHP,#ringAm{position:absolute;top:0;transform:translateY(-50%);white-space:nowrap;font:600 15px/1 system-ui,'Segoe UI',Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;
  color:#e6eaf0;letter-spacing:.02em;text-shadow:0 1px 2px rgba(0,0,0,.6),0 0 1px rgba(0,0,0,.5)}
#ringHP.low{color:#ff4a3d}
#ringAm{display:flex;align-items:center}
#ringAm i{display:inline-block;width:1.5px;height:1.25em;margin:0 .35em;background:rgba(240,244,250,.75);box-shadow:0 0 1px rgba(0,0,0,.5)}
#ringAm b{font-weight:600}#ringAm b.lo{color:#ffb347}#ringAm b.em{color:#ff4a3d}#ringAm small{font-size:.7em;margin-left:.3em;opacity:.7;letter-spacing:.08em}
#hud.ring #xh{left:var(--cx);top:var(--cy);transition:opacity .08s}
#hud.ring #xh::after{display:none}
#hud.ring #xh i{background:#fff}
#hud.ring #xh i:nth-child(1){width:var(--t);height:var(--l);left:calc(var(--t)/-2);top:calc(-1*var(--l) - var(--s))}
#hud.ring #xh i:nth-child(2){width:var(--t);height:var(--l);left:calc(var(--t)/-2);top:var(--s)}
#hud.ring #xh i:nth-child(3){height:var(--t);width:var(--l);top:calc(var(--t)/-2);left:calc(-1*var(--l) - var(--s))}
#hud.ring #xh i:nth-child(4){height:var(--t);width:var(--l);top:calc(var(--t)/-2);left:var(--s)}
#hud.ring #xh.ads{opacity:0}
#hud.ring #hm{left:var(--cx);top:var(--cy)}
#hud.ring #aam{width:10px;height:10px;margin:-5px 0 0 -5px;border:1.5px solid rgba(127,230,255,.95);box-shadow:0 0 0 1px rgba(10,14,24,.45)}
#hud.ring #hpn,#hud.ring #rr,#hud.ring #br>.wn,#hud.ring #br>.row1,#hud.ring #pips,#hud.ring #wst,#hud.ring #aa{display:none}
#hud.ring #lowa{top:calc(var(--cy) + var(--R) + 14px)}
#hud.ring #slamS{top:calc(var(--cy) + var(--R) + 34px)}
#slots{display:none;margin-bottom:8px}#hud.ring #slots{display:block}
#slots div{display:flex;justify-content:flex-end;align-items:baseline;gap:8px;font-weight:700;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--dim);opacity:.6;line-height:1.55;white-space:nowrap}
#slots div b{flex:none;font-size:14px;letter-spacing:.04em;color:var(--ink);text-transform:none}#slots div kbd,#slots div small{flex:none}
#slots div kbd{font:700 11px/1.3 'Chakra Petch',sans-serif;border:1px solid rgba(246,239,230,.35);padding:0 5px;transform:skewX(-12deg);color:var(--ink)}
#slots div em{font-style:normal;font-size:11px;color:#7fe6ff;letter-spacing:.06em}
/* short screens (1280x720): the 17-row Controls tab and the longer Look tab keep Done above the fold */
@media (max-height:820px){#settings .card{padding-top:22px;padding-bottom:20px}#settings .row{padding:5px 0}#settings .kc{min-height:33px;padding:3px 12px}#settings .tip{margin-top:8px;font-size:13px}#settings .row small{font-size:12px}}
#slots div.on{opacity:1}#slots div.on b{font:italic 700 21px/1.15 'Chakra Petch',sans-serif;color:#fff;padding-right:.22em}#slots div.on kbd{background:var(--hot);color:#1c1530;border-color:var(--hot)}
`;
function el(tag,attrs,parent){const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);if(parent)parent.appendChild(e);return e}
function buildDOM(){const $=G.$,hud=$('hud');if(!hud||$('ring'))return;
  const css=document.createElement('style');css.id='wb-core-css';css.textContent=CSS;document.head.appendChild(css);
  const ring=document.createElement('div');ring.id='ring';ring.setAttribute('aria-hidden','true');
  const svg=el('svg',{},ring);const hp=document.createElement('div');hp.id='ringHP';const am=document.createElement('div');am.id='ringAm';ring.append(hp,am);
  const xh=$('xh');hud.insertBefore(ring,xh&&xh.nextSibling||null);
  const sl=document.createElement('div');sl.id='slots';sl.innerHTML=SLOTS.map((k,i)=>`<div data-k="${k}"><em></em><small>${SNAME[k]}</small><b></b><kbd>${i+1}</kbd></div>`).join('');
  const br=$('br');if(br)br.insertBefore(sl,br.firstChild);
  H={hud,ring,svg,hp,am,xh,aam:$('aam'),lowa:$('lowa'),wbf:$('wbf'),rr:$('rr'),slots:sl,rows:[...sl.children],amT:'',hpT:'',amTick:[],hpTick:[],amN:-1,hpN:-1,amCls:'',hpCls:'',gap:-1,lockC:null,xhAds:null,op:'',rowsT:''}}
function layout(){const w=innerWidth,h=innerHeight,R=Math.max(12,Math.round(clamp(G.S.aaSize,.005,.5)*h));if(w===lay.w&&h===lay.h&&R===lay.R)return;lay.w=w;lay.h=h;lay.R=R;UI.R=R;
  const cx=Math.round(w/2),cy=Math.round(h/2),hud=H.hud;hud.style.setProperty('--cx',cx+'px');hud.style.setProperty('--cy',cy+'px');hud.style.setProperty('--R',R+'px');
  const sc=R/54;lay.l=Math.max(9,Math.round(12*sc));hud.style.setProperty('--t',Math.max(1.5,Math.round(2*sc*2)/2)+'px');hud.style.setProperty('--l',lay.l+'px');
  const pad=8,sz=2*(R+pad),svg=H.svg;svg.setAttribute('width',sz);svg.setAttribute('height',sz);svg.setAttribute('viewBox',`${-R-pad} ${-R-pad} ${sz} ${sz}`);svg.style.left=svg.style.top=(-R-pad)+'px';
  while(svg.firstChild)svg.removeChild(svg.firstChild);
  el('circle',{class:'rg',r:R+1.5},svg);el('circle',{class:'ro',r:R},svg);el('circle',{class:'ri',r:(.9*R).toFixed(2)},svg);
  // AMMO arc: upper, .73R-.81R, 164 deg clockwise over the top to -12 deg; HEALTH arc: lower, .56R-.64R, 168 deg counter-clockwise under to -8 deg
  // each arc: a dim base line on its outer radius + a lit copy dashed to the current fraction, ticks pointing inward (every 5th
  // longer), an inward cap at both ends (the reference design)
  const arc=(cls,a0,a1,N,r0,r1)=>{const g=el('g',{class:cls},svg),out=[];const P=(a,r)=>[(r*Math.cos(a*D2R)).toFixed(2),(-r*Math.sin(a*D2R)).toFixed(2)];
    const[sx,sy]=P(a0,r1*R),[ex,ey]=P(a1,r1*R),span=a1-a0,d=`M${sx} ${sy}A${(r1*R).toFixed(2)} ${(r1*R).toFixed(2)} 0 ${Math.abs(span)>180?1:0} ${span<0?1:0} ${ex} ${ey}`;
    el('path',{d},g);const bl=el('path',{d,class:'bl',pathLength:1000,'stroke-dasharray':'0 1000'},g);
    for(let i=0;i<N;i++){const a=a0+(a1-a0)*i/(N-1),maj=i%5===0,ra=(maj?r0-.035:r0)*R,rb=r1*R,[x1,y1]=P(a,ra),[x2,y2]=P(a,rb);out.push(el('line',{x1,y1,x2,y2},g))}
    for(const a of[a0,a1]){const[x1,y1]=P(a,(r0-.06)*R),[x2,y2]=P(a,r1*R);el('line',{x1,y1,x2,y2,class:'cap'},g)}return{g,out,bl}};
  const am=arc('am',164,-12,30,.73,.81),hp=arc('hp',168,352,31,.56,.64);H.amG=am.g;H.amTick=am.out;H.amBL=am.bl;H.hpG=hp.g;H.hpTick=hp.out;H.hpBL=hp.bl;H.amN=H.hpN=-1;H.amCls=H.hpCls='';
  const fs=Math.max(12,.27*R).toFixed(1)+'px',gap=Math.round(1.12*R)+'px';H.hp.style.fontSize=H.am.style.fontSize=fs;H.hp.style.right=gap;H.am.style.left=gap;H.gap=-1}
function lit(ticks,n,prev,bl){if(n===prev)return n;if(bl)bl.setAttribute('stroke-dasharray',(n>=ticks.length?1000:Math.round(1000*Math.max(0,n-.5)/(ticks.length-1)))+' 1000');for(let i=0;i<ticks.length;i++){const on=i<n;if((i<prev)!==on||prev<0)ticks[i].classList.toggle('on',on)}return n}
function setCls(g,c,key){if(H[key]===c)return;H[key]=c;g.setAttribute('class',c)}
// pilot HUD, from hud() (C15): ring, numbers, crosshair gap, slot strip, reload bar
L.hud=function(){if(migEl){migEl.remove();migEl=null}if(!ready||!H.ring)return;layout();const P=G.P,s=cur(),S=s.st,sword=isSword(s),mm=magMax(s),R=lay.R;
  const hpMax=G.MAXHP(),hpf=clamp(P.hp/hpMax,0,1),low=hpf<.3;
  const hpT=String(Math.max(0,Math.ceil(P.hp)));if(hpT!==H.hpT){H.hpT=hpT;H.hp.textContent=hpT}H.hp.classList.toggle('low',low);
  H.hpN=lit(H.hpTick,Math.round(hpf*H.hpTick.length),H.hpN,H.hpBL);setCls(H.hpG,low?'hp low':'hp','hpCls');
  let amT,frac,cls='am';
  if(sword){const gd=Math.ceil(st.guard);amT=`<b class="${st.brk>0?'em':gd<30?'lo':''}">${gd}</b><small>GUARD</small>`;frac=st.guard/100;if(st.brk>0||gd<30)cls='am lo'}
  else if(st.rl){const p=clamp((G.RL-P.reload)/Math.max(.01,G.RL),0,1);amT=`<b>--</b><i></i><b>${s.res===Infinity?'\u221e':s.res}</b>`;frac=p;cls='am rl'}
  else{const lo=s.mag<=Math.floor(mm*.25),em=s.mag<=0;amT=`<b class="${em?'em':lo?'lo':''}">${s.mag}</b><i></i><b>${s.res===Infinity?'\u221e':s.res}</b>`;frac=mm?s.mag/mm:0;if(lo)cls='am lo'}
  if(amT!==H.amT){H.amT=amT;H.am.innerHTML=amT}
  H.amN=lit(H.amTick,Math.round(frac*H.amTick.length),H.amN,H.amBL);setCls(H.amG,cls,'amCls');
  // crosshair: a compact + well inside the health arc (the reference design): gap 5 px + the spread in pixels, eased into the room
  // left inside .5R (arm tips never reach the arcs or the numbers), + a small kick pulse, same cap
  const tipMax=.5*R-(lay.l||12),room=Math.max(1.5,tipMax-5);let gap=5;
  if(!sword){const sp=spreadDeg(S)*D2R,f=Math.tan(G.camera.fov*D2R/2),px=Math.tan(sp)/f*innerHeight/2;gap+=room*(1-Math.exp(-px/(1.5*room)))}
  gap=Math.min(gap+P.kick*4,Math.max(5,tipMax));gap=Math.round(gap*2)/2;
  H.xh.style.setProperty('--s',gap+'px');
  const hideX=!sword&&st.ads>=.6&&!!(S.optic||S.reticle);if(hideX!==H.xhAds){H.xhAds=hideX;H.xh.classList.toggle('ads',hideX)}
  const op=st.ads>0?String(+(1-.65*st.ads).toFixed(2)):'';if(op!==H.op){H.op=op;H.ring.style.opacity=op}
  // slot strip (#br) and the reload bar
  let rowsT='';for(const k of SLOTS){const x=st.sl[k];rowsT+=k+(x?x.id+(x.st.attCode||''):'')+(k===st.act?'*':'')}
  if(rowsT!==H.rowsT){H.rowsT=rowsT;H.rows.forEach((r,i)=>{const k=SLOTS[i],x=st.sl[k];r.classList.toggle('on',k===st.act);r.querySelector('b').textContent=x?x.st.name:'-';
    const na=x&&x.att?Object.keys(x.att).length:0;r.querySelector('em').textContent=k===st.act&&na?'+'+na+' mods':''})}
  const rp=st.rl?clamp((G.RL-P.reload)/Math.max(.01,G.RL),0,1):0;if(H.wbf){const w=Math.round(rp*100)+'%';if(H.wbf.style.width!==w)H.wbf.style.width=w}
  if(H.rr&&H.rr.style.opacity!=='0')H.rr.style.opacity=0;
  if(H.lowa){const t=sword||st.rl?'':s.mag<=0?(s.res>0?'Reload':'No ammo'):(mm>=8&&s.mag<=Math.floor(mm*.25)?'Low ammo':'');if(H.lowa.textContent!==t)H.lowa.textContent=t}
  UI.hp=Math.max(0,Math.ceil(P.hp));UI.mag=sword?null:s.mag;UI.reserve=sword?null:s.res;UI.guard=st.guard;UI.reloadK=rp;UI.adsW=st.ads;UI.lock=!!st.lock};
// chip text for #d2 (pilot): Guard with the sword, Melee (quick melee ready) with guns
L.chip=function(){const s=cur();if(isSword(s))return['Guard',st.brk>0?'':st.held?'act':'on'];return['Melee',st.qmCD<=0?'on':'']};
// every rendered frame (HK.frame): ring on/off, layout, assist lock + target marker (lock search every 3rd frame)
L.frame=function(){if(!ready||!H.ring)return;const on=!G.inMech;if(on!==hudOn){hudOn=on;H.hud.classList.toggle('ring',on)}
  if(G.state!=='play'||!on){if(st.lock){st.lock=null;H.ring.classList.remove('lock');if(H.aam)H.aam.style.display='none'}return}
  const s=cur(),gun=!isSword(s);
  if(++frameN%3===0)st.lock=gun?assist(s.st):null;
  const lk=!!st.lock;if(lk!==H.lockC){H.lockC=lk;H.ring.classList.toggle('lock',lk)}
  if(H.aam){if(lk&&G.S.aaShow){_p.copy(st.lock.center()).project(G.camera);H.aam.style.display='block';H.aam.style.transform=`translate(${((_p.x+1)/2*innerWidth).toFixed(1)}px,${((1-_p.y)/2*innerHeight).toFixed(1)}px) rotate(45deg)`}
    else if(H.aam.style.display!=='none')H.aam.style.display='none'}};

/* ---------- settings (4.2, 4.3) ---------- */
L.OPTS_LOOK=[['aa','toggle','Aim assist','Pilot shots bend to the closest target inside the ring. Never moves your view. Off in a frame. With it off the ring stays as your health / ammo HUD'],
  ['aaSize','slider','Ring size','Radius as a share of screen height: the crosshair HUD ring and, with aim assist on, the assist area',.02,.1,.005,v=>(v*100).toFixed(1)+'%'],
  ['aaPri','choice','Assist picks','Which target inside the ring a shot goes to',[['near','Closest to you'],['center','Closest to the crosshair']]],
  ['aaShow','toggle','Show assist target','Small marker on the target your next shot will go to'],
  ['adsSens','slider','Aim-down-sights sensitivity','1.00 = matched to the zoom',.5,1.5,.05,v=>v.toFixed(2)+'\u00d7'],
  ['wheel','toggle','Mouse wheel switches weapons']];
// one-time bind + settings migration (keyed on the SAVED object's versions: DEF already carries bindsV/setV 2 for fresh installs)
L.migrate=function(S,DEF,saveS){let v=null;try{v=JSON.parse(localStorage.getItem('wb-settings')||'null')}catch(e){}
  if(!v||typeof v!=='object')return false;let ch=false;
  if((v.bindsV|0)<2){const B=S.binds,was=Object.assign({},B);delete B.gun;const oldParry=B.parry;delete B.parry;
    B.alt='KeyQ';B.aim='Mouse2';B.qm=oldParry&&oldParry!=='KeyQ'&&oldParry!=='Mouse2'?oldParry:'KeyF';
    for(const id of['w1','w2','w3'])if(!B[id])B[id]=DEF.binds[id];
    const fixed=['alt','aim','qm','w1','w2','w3'];
    if(['alt','aim','w1','w2','w3'].some(f=>B[f]===B.qm))B.qm=['alt','aim','w1','w2','w3'].some(f=>B[f]==='KeyF')?null:'KeyF';
    for(const id of Object.keys(B))if(!fixed.includes(id)){const c=B[id];
      if(c!=null&&fixed.some(f=>B[f]===c)){const d=DEF.binds[id];B[id]=Object.entries(B).some(([k,x])=>k!==id&&x===d)?null:d}}
    for(const id of Object.keys(B))if(!(id in DEF.binds))delete B[id];
    L.moved=Object.keys(B).filter(id=>!fixed.includes(id)&&was[id]&&was[id]!==B[id]).map(id=>[id,was[id],B[id]]);   // custom keys the new layout took
    ch=true}
  if((v.setV|0)<2){S.aa=true;S.aaSize=.05;S.aaShow=true;ch=true}
  S.bindsV=2;S.setV=2;if(ch)saveS();return ch};

// one-time menu notice after the bind migration moved a player's own key (FEEL-4): what moved where, dismissed with OK
let migEl=null;
function migNote(){const lab=id=>{const a=(G.ACTIONS||[]).find(x=>x[0]===id);return a?a[1].replace(/ \(.*\)$/,''):id};
  const kn=c=>c==null?'unbound':({Mouse0:'Left click',Mouse1:'Middle click',Mouse2:'Right click',ShiftLeft:'L Shift',ShiftRight:'R Shift',ControlLeft:'L Ctrl',AltLeft:'L Alt',Space:'Space'})[c]||String(c).replace(/^Key|^Digit/,'');
  const d=document.createElement('div');d.id='wbMig';d.setAttribute('role','status');
  d.style.cssText='position:fixed;left:50%;bottom:clamp(10px,2.4vh,24px);transform:translateX(-50%);z-index:6;max-width:min(720px,92vw);display:flex;gap:14px;align-items:center;padding:10px 14px;background:rgba(28,21,48,.94);border-left:3px solid var(--hot,#ff4a2e);font:13px/1.45 "Chakra Petch",sans-serif;color:var(--ink,#f6efe6)';
  const t=document.createElement('span');t.textContent='Controls updated for loadouts: Grapple is Q, aim / block is right click, quick melee is F. '+L.moved.map(([id,a,b])=>lab(id)+' moved from '+kn(a)+' to '+kn(b)).join(', ')+'. Change keys in Settings > Controls.';
  const b=document.createElement('button');b.textContent='OK';b.className='ghost';b.style.cssText='flex:none;min-height:0;padding:4px 14px';b.onclick=()=>{d.remove();migEl=null;L.moved=null};d.append(t,b);
  document.body.appendChild(d);migEl=d;const m=G.$('menu');   // shown only while the main menu is (the menu rebuilds its own children)
  if(m&&window.MutationObserver){const f=()=>{d.style.display=m.hidden?'none':'flex'};f();new MutationObserver(f).observe(m,{attributes:true,attributeFilter:['hidden']})}}   // gone once the pilot HUD runs (first frame of play)
/* ---------- init (from the game block, dev/core.hooks S2) ---------- */
L.init=function(g){G=g;V3=THREE.Vector3;save=loadSave();save.frame=frameOk(save.frame);
  try{buildDOM()}catch(e){}
  for(const k of SLOTS)st.sl[k]=mkSlot(k);ready=true;fullReset();prebuild();
  if(L.moved&&L.moved.length)try{migNote()}catch(e){console.warn('loadout: migration note',e)}
  addEventListener('resize',()=>{lay.w=0});return L};
})();
