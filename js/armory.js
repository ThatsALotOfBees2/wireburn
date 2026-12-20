/* Wireburn Armory (ARSENAL lane, dev/DESIGN-arsenal.md 9.3): WB.armory.open(tab) / close() / isOpen().
   Full-screen overlay over the main menu or the pause card (never during play). Tabs Primary / Secondary / Anti-frame / Frame
   (the Frame tab body comes from WB.frames.panel when present). Weapon list grouped by class, 3D preview of the cached viewmodel
   model, stat bars with attachment deltas, one row per attachment slot. Every change saves at once through WB.loadout.set.
   The preview uses the game's renderer: after GFX.render it draws a small scene (vscene's lights, same materials, so no new shader
   variants besides one blit) into an offscreen target and blits it into the preview rect with viewport + scissor. No second WebGL
   context, no readPixels, nothing drawn while closed. Models built for the preview are released on close unless equipped. */
(function(){'use strict';
const WB=window.WB=window.WB||{};
const A=WB.armory={};
let G=null,root=null,isOpen=false,tab='P',hidden=null,built=false,frameBody=null;
const sel={P:null,S:null,A:null};           // {id,att} per slot (mirrors WB.loadout when present)
const TABS=[['P','Primary'],['S','Secondary'],['A','Anti-frame'],['F','Frame']];
const CLS={sword:'Sword',ar:'Assault rifles',smg:'Submachine guns',lmg:'Light machine guns',dmr:'Marksman rifles',sr:'Sniper rifles',sg:'Shotguns',pistol:'Sidearms',af:'Anti-frame launchers'};
const CLS_ORDER=['sword','ar','smg','lmg','dmr','sr','sg','pistol','af'];
const BARS=[['damage','Damage'],['rate','Fire rate'],['range','Range'],['handling','Handling'],['mobility','Move accuracy'],['magazine','Magazine']];
const SLOT_NAME={optic:'Optic',muzzle:'Muzzle',mag:'Magazine',under:'Underbarrel',stock:'Stock',laser:'Laser'};
const el=(t,c,txt)=>{const e=document.createElement(t);if(c)e.className=c;if(txt!=null)e.textContent=txt;return e};
const W=()=>WB.weapons;

/* ---------------------------------------------------------------- styles (the menu language: Chakra Petch, --hot, dark glass) */
const CSS=`
#armory{position:fixed;inset:0;z-index:60;display:grid;grid-template-columns:minmax(250px,23vw) minmax(0,1fr) minmax(300px,29vw);grid-template-rows:auto minmax(0,1fr);
  font-family:'Chakra Petch',system-ui,sans-serif;color:var(--ink,#f6efe6);user-select:none;-webkit-user-select:none}
#armory[hidden],#armory .arMid[hidden],#armory .arList[hidden],#armory .arSide[hidden],#armory .arFrame[hidden]{display:none}
#armory::before{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,rgba(9,6,15,.96) 0,rgba(12,8,20,.9) 23%,rgba(12,8,20,.35) 40%,rgba(12,8,20,.35) 64%,rgba(12,8,20,.9) 72%,rgba(9,6,15,.96)),linear-gradient(0deg,rgba(9,6,15,.7),transparent 30%)}
#armory>*{position:relative}
body.wbArOpen #hud{visibility:hidden!important}   /* opened from pause: the ring HUD / score bar must not show through the preview */
#armory.fr::before{background:linear-gradient(0deg,rgba(9,6,15,.96),rgba(12,8,20,.9))}
.arHead{grid-column:1/-1;display:flex;align-items:flex-end;gap:clamp(12px,2vw,34px);padding:clamp(14px,3.2vh,34px) clamp(18px,2.6vw,44px) 10px;border-bottom:1px solid rgba(246,239,230,.08)}
.arHead h1{margin:0;font:italic 700 clamp(30px,3.6vw,58px)/.9 'Chakra Petch',sans-serif;letter-spacing:-.01em;text-transform:uppercase}
.arHead h1 span{color:var(--hot,#ff4a2e);text-shadow:0 0 30px rgba(255,74,46,.45)}
.arTabs{display:flex;gap:4px;margin-left:clamp(8px,2vw,30px);flex-wrap:wrap}
.arTab{all:unset;cursor:pointer;padding:8px 16px 7px;font:700 13px 'Chakra Petch';letter-spacing:.18em;text-transform:uppercase;color:var(--dim,#a89fae);border-bottom:2px solid transparent;transition:color .15s,border-color .15s,background .15s}
.arTab:hover,.arTab:focus-visible{color:var(--ink,#f6efe6);background:rgba(255,74,46,.08)}
.arTab.on{color:#fff;border-color:var(--hot,#ff4a2e);background:linear-gradient(0deg,rgba(255,74,46,.18),transparent)}
.arClose{all:unset;cursor:pointer;margin-left:auto;padding:8px 14px;font:700 12px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim,#a89fae);border:1px solid rgba(246,239,230,.16);border-radius:2px}
.arClose:hover,.arClose:focus-visible{color:#fff;border-color:var(--hot,#ff4a2e)}
.arClose kbd{font:700 11px 'Chakra Petch';background:rgba(246,239,230,.1);padding:1px 5px;margin-right:6px;border-radius:2px}
.arList{overflow:auto;padding:10px 8px 24px clamp(14px,2.2vw,40px);scrollbar-width:thin;scrollbar-color:rgba(255,74,46,.4) transparent}
.arGrp{margin:14px 0 4px;font:700 11px 'Chakra Petch';letter-spacing:.24em;text-transform:uppercase;color:var(--hot,#ff4a2e);opacity:.8}
.arW{all:unset;box-sizing:border-box;cursor:pointer;display:block;width:100%;padding:7px 10px 7px 12px;border-left:2px solid transparent;border-radius:2px;transition:background .15s,border-color .15s,transform .18s cubic-bezier(.2,.9,.3,1.25)}
.arW b{display:block;font:italic 700 clamp(17px,1.35vw,22px)/1.1 'Chakra Petch';text-transform:uppercase;opacity:.72}
.arW small{display:block;font-size:12px;color:var(--dim,#a89fae);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.arW:hover,.arW:focus-visible{background:rgba(255,74,46,.08);transform:translateX(4px)}.arW:hover b,.arW:focus-visible b{opacity:.95}
.arW.on{border-color:var(--hot,#ff4a2e);background:linear-gradient(90deg,rgba(255,74,46,.2),transparent 85%)}.arW.on b{opacity:1;color:#fff}
.arMid{display:flex;flex-direction:column;min-width:0;min-height:0}
.arPv{flex:1;min-height:120px;cursor:grab;touch-action:none}.arPv:active{cursor:grabbing}
.arInfo{padding:0 clamp(12px,2vw,30px) clamp(14px,3vh,30px)}
.arInfo h2{margin:0;font:italic 700 clamp(28px,3vw,50px)/1 'Chakra Petch';text-transform:uppercase;text-shadow:0 6px 30px rgba(0,0,0,.6)}
.arInfo .k{font:700 12px 'Chakra Petch';letter-spacing:.22em;text-transform:uppercase;color:var(--hot,#ff4a2e)}
.arInfo p{margin:6px 0 0;max-width:560px;color:var(--ink,#f6efe6);opacity:.78;font-size:14px}
.arInfo .hint{margin-top:8px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--dim,#a89fae);opacity:.7}
.arSide{overflow:auto;padding:10px clamp(14px,2.2vw,40px) 24px 10px;scrollbar-width:thin;scrollbar-color:rgba(255,74,46,.4) transparent}
.arH{margin:14px 0 8px;font:700 11px 'Chakra Petch';letter-spacing:.24em;text-transform:uppercase;color:var(--dim,#a89fae)}
.arBar{display:grid;grid-template-columns:9.2em minmax(0,1fr) 3.4em;align-items:center;gap:8px;margin:5px 0;font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.arBar i{position:relative;height:6px;background:rgba(246,239,230,.09);clip-path:polygon(0 0,100% 0,calc(100% - 4px) 100%,0 100%)}
.arBar i u,.arBar i s{position:absolute;top:0;bottom:0;left:0}
.arBar i u{background:var(--ink,#f6efe6);opacity:.85}.arBar i s.up{background:#5fe08a}.arBar i s.dn{background:#ff5a4a;opacity:.9}
.arBar em{font-style:normal;text-align:right;font-weight:700}.arBar em.up{color:#5fe08a}.arBar em.dn{color:#ff6a5a}
.arNum{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:10px 0 4px}
.arNum div{background:rgba(246,239,230,.05);padding:6px 8px;border-radius:2px}.arNum b{display:block;font:700 16px 'Chakra Petch'}.arNum small{font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--dim,#a89fae)}
.arSlot{margin:10px 0 0}.arSlot>div{display:flex;flex-wrap:wrap;gap:5px}
.arSlot h4{margin:0 0 5px;font:700 11px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--ink,#f6efe6);opacity:.8}
.arA{all:unset;box-sizing:border-box;cursor:pointer;padding:5px 10px;border:1px solid rgba(246,239,230,.14);border-radius:2px;font:700 12px 'Chakra Petch';letter-spacing:.06em;color:var(--ink,#f6efe6);opacity:.78;transition:border-color .15s,background .15s,opacity .15s}
.arA:hover,.arA:focus-visible{opacity:1;border-color:rgba(255,74,46,.6)}
.arA.on{opacity:1;color:#fff;border-color:var(--hot,#ff4a2e);background:rgba(255,74,46,.18)}
.arMod{min-height:2.6em;margin-top:5px;font-size:12px;color:var(--dim,#a89fae)}
.arNote{margin-top:16px;font-size:12px;color:var(--dim,#a89fae)}
.arFrame{grid-column:1/-1;overflow:auto;padding:20px clamp(18px,2.6vw,44px)}
@media(max-width:900px){#armory{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(180px,1fr) auto}.arList{max-height:28vh}.arSide{max-height:34vh}}
`;

/* ---------------------------------------------------------------- data helpers */
function loadSel(){const L=WB.loadout;let s=null;try{s=L&&L.get?L.get():null}catch(e){}const df=W().defaults;
  for(const k of['P','S','A']){const v=s&&s[k];sel[k]=v&&W().byId[v.id]?{id:v.id,att:Object.assign({},v.att||{})}:(sel[k]||{id:df[k],att:Object.assign({},W().defAttOf(df[k]))})}}
function save(k){const L=WB.loadout,v=sel[k];if(L&&L.set){try{L.set(k,v.id,v.att)}catch(e){}}}
const resolve=(id,att)=>W().resolve(id,att||{});
function listFor(k){return W().list.filter(w=>w.slot===k)}

/* ---------------------------------------------------------------- DOM */
let D={};
function build(){if(built)return;built=true;
  const st=el('style');st.textContent=CSS;document.head.appendChild(st);
  root=el('div');root.id='armory';root.hidden=true;root.setAttribute('role','dialog');root.setAttribute('aria-label','Armory');
  const hd=el('div','arHead');const h1=el('h1');h1.append('Arm');h1.appendChild(el('span','','ory'));hd.appendChild(h1);
  const tabs=el('div','arTabs');D.tabs={};for(const[k,t]of TABS){const b=el('button','arTab',t);b.onclick=()=>{snd('sel');setTab(k)};tabs.appendChild(b);D.tabs[k]=b}
  hd.appendChild(tabs);const cl=el('button','arClose');cl.appendChild(el('kbd','','Esc'));cl.append('Back');cl.onclick=()=>{snd('sel');A.close()};hd.appendChild(cl);root.appendChild(hd);
  D.list=el('div','arList');root.appendChild(D.list);
  const mid=el('div','arMid');D.pv=el('div','arPv');mid.appendChild(D.pv);
  const inf=el('div','arInfo');D.kind=el('div','k');D.name=el('h2');D.blurb=el('p');const hint=el('div','hint','Drag to turn · wheel to zoom');
  inf.append(D.kind,D.name,D.blurb,hint);mid.appendChild(inf);root.appendChild(mid);
  D.side=el('div','arSide');root.appendChild(D.side);
  D.frame=el('div','arFrame');D.frame.hidden=true;root.appendChild(D.frame);
  document.body.appendChild(root);
  // preview: drag to turn, wheel to zoom a little
  let drag=null;
  D.pv.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,yaw:PV.yaw,pitch:PV.pitch};PV.idle=0;try{D.pv.setPointerCapture(e.pointerId)}catch(_){}});
  D.pv.addEventListener('pointermove',e=>{if(!drag)return;PV.yaw=drag.yaw+(e.clientX-drag.x)*.01;PV.pitch=Math.max(-.6,Math.min(.6,drag.pitch+(e.clientY-drag.y)*.006));PV.idle=0});
  const end=()=>{drag=null};D.pv.addEventListener('pointerup',end);D.pv.addEventListener('pointercancel',end);
  D.pv.addEventListener('wheel',e=>{e.preventDefault();PV.zoom=Math.max(.8,Math.min(1.35,PV.zoom*(e.deltaY>0?1.06:1/1.06)));PV.idle=0},{passive:false})}
function snd(k){try{G&&G.menuSound&&G.menuSound(k)}catch(e){}}

function setTab(k){tab=k;for(const t in D.tabs){D.tabs[t].classList.toggle('on',t===k);D.tabs[t].setAttribute('aria-selected',t===k)}
  const fr=k==='F';root.classList.toggle('fr',fr);D.frame.hidden=!fr;D.list.hidden=fr;D.side.hidden=fr;D.pv.parentNode.hidden=fr;
  if(fr){A.preview(null);if(!frameBody){frameBody=el('div');D.frame.appendChild(frameBody)}frameBody.textContent='';
    if(WB.frames&&WB.frames.panel){try{WB.frames.panel(frameBody)}catch(e){frameBody.textContent='Frame selection is not available in this build.'}}
    else frameBody.appendChild(el('p','arNote','Frame selection arrives with the frame roster. Your frame stays the Ironside.'));return}
  renderList();renderWeapon()}

function renderList(){const L=D.list;L.textContent='';const s=sel[tab];let last='';
  const ws=listFor(tab).slice().sort((a,b)=>CLS_ORDER.indexOf(a.cls)-CLS_ORDER.indexOf(b.cls)||a.idx-b.idx);
  for(const w of ws){if(w.cls!==last){last=w.cls;L.appendChild(el('div','arGrp',CLS[w.cls]||w.cls))}
    const b=el('button','arW');b.appendChild(el('b','',w.name));b.appendChild(el('small','',w.blurb||''));b.classList.toggle('on',s&&s.id===w.id);b.dataset.id=w.id;
    b.onclick=()=>{snd('sel');if(sel[tab].id!==w.id){sel[tab]={id:w.id,att:Object.assign({},W().defAttOf(w.id))};save(tab)}renderList();renderWeapon()};
    b.onmouseenter=()=>snd('hov');L.appendChild(b)}}

function fmt(v,d){return(Math.round(v*Math.pow(10,d||0))/Math.pow(10,d||0)).toString()}
function renderWeapon(){const s=sel[tab],w=W().byId[s.id];if(!w)return;const st=resolve(s.id,s.att),bare=resolve(s.id,{});
  D.kind.textContent=(w.cls==='pistol'?'Handgun':(CLS[w.cls]||w.cls).replace(/s$/,''))+(tab==='P'?' · primary':tab==='S'?' · sidearm':' · anti-frame');D.name.textContent=w.name;D.blurb.textContent=w.blurb||'';
  const S=D.side;S.textContent='';S.appendChild(el('div','arH','Performance'));
  const b0=W().statBars(bare),b1=W().statBars(st);
  for(const[k,t]of BARS){const r=el('div','arBar');r.appendChild(el('span','',t));const bar=el('i');const v0=b0[k]||0,v1=b1[k]||0,lo=Math.min(v0,v1),hi=Math.max(v0,v1);
    const u=el('u');u.style.width=(lo*100).toFixed(1)+'%';bar.appendChild(u);
    if(hi-lo>.004){const d=el('s',v1>v0?'up':'dn');d.style.left=(lo*100).toFixed(1)+'%';d.style.width=((hi-lo)*100).toFixed(1)+'%';bar.appendChild(d)}
    r.appendChild(bar);const dv=Math.round((v1-v0)*100);const em=el('em',dv>0?'up':dv<0?'dn':'',dv?(dv>0?'+':'')+dv:'');r.appendChild(em);S.appendChild(r)}
  const nums=el('div','arNum');const add=(v,l)=>{const d=el('div');d.appendChild(el('b','',v));d.appendChild(el('small','',l));nums.appendChild(d)};
  if(st.mode==='melee'){add(fmt(st.dmg),'Damage');add('Block','Right click');add('Lunge','Into reach')}
  else{const dmg=st.proj?fmt(st.proj.dmg):fmt(st.dmg)+(st.pellets>1?'x'+st.pellets:'');add(dmg,'Damage');
    add(st.mode==='burst'?st.burst+'-burst':st.charge?'Charge':fmt(st.rpm),st.mode==='burst'||st.charge?'Mode':'RPM');
    add(st.reserve===null||st.reserve===Infinity?st.mag+' / inf':st.mag+' / '+(st.mag*st.reserve),'Magazine');
    add(fmt(st.tac,2)+' s','Reload');add(fmt(st.adsT,2)+' s','Aim time');add(st.zoom>1?fmt(st.zoom,2)+'x':'1x','Zoom')}
  S.appendChild(nums);
  const slots=W().SLOT_KEYS.filter(k=>(w.att[k]||[]).length);
  if(slots.length){S.appendChild(el('div','arH','Attachments'));
    for(const k of slots){const box=el('div','arSlot');box.appendChild(el('h4','',SLOT_NAME[k]||k));const row=el('div');const mod=el('div','arMod');
      const cur=s.att[k]||null;const opts=[null].concat(w.att[k]);
      for(const o of opts){const a=o?W().ATT[o]:null;const b=el('button','arA',a?a.name:(k==='optic'?'Iron sights':k==='stock'?'Standard':'None'));b.classList.toggle('on',cur===o);
        b.onclick=()=>{snd('sel');if(o)s.att[k]=o;else delete s.att[k];save(tab);renderWeapon()};
        b.onmouseenter=()=>{mod.textContent=a?a.blurb:'Stock configuration.';snd('hov')};b.onfocus=b.onmouseenter;
        b.onmouseleave=()=>{const c=s.att[k]?W().ATT[s.att[k]]:null;mod.textContent=c?c.blurb:''};row.appendChild(b)}
      const c=cur?W().ATT[cur]:null;mod.textContent=c?c.blurb:'';box.appendChild(row);box.appendChild(mod);S.appendChild(box)}}
  const mp=G&&G.mpLive&&G.mpLive();S.appendChild(el('div','arNote',G&&G.state==='paused'?(mp?'Changes apply at your next respawn.':'Changes apply when you resume.'):'Saved. Takes effect in your next run.'));
  PV.want={id:s.id,att:s.att,st};PV.idle=PV.idle||0}

/* ---------------------------------------------------------------- 3D preview */
const PV={want:null,cur:null,key:'',obj:null,handle:null,scene:null,cam:null,rt:null,quad:null,yaw:-1.15,pitch:.12,zoom:1,idle:0,el:null,ext:null,ms:0,frames:0,
  rect:{x:0,y:0,w:0,h:0},size:new (window.THREE?THREE.Vector3:Object)()};
function pvInit(){if(PV.scene||!G)return;const T=THREE;PV.scene=new T.Scene();PV.scene.name='armory-preview';
  // same light rig as vscene (same counts and types: the cached models reuse their viewmodel shader variants)
  G.vscene.traverse(o=>{if(!o.isLight)return;const c=o.clone(false);c.castShadow=!!o.castShadow;if(o.target){c.target=new T.Object3D();c.target.position.copy(o.target.position);PV.scene.add(c.target)}
    o.updateWorldMatrix(true,false);c.position.setFromMatrixPosition(o.matrixWorld);c.userData.src=o;PV.scene.add(c)});
  PV.scene.traverse(o=>{if(o.isLight&&o.isPointLight)o.intensity=0});   // the muzzle light sleeps
  PV.cam=new T.PerspectiveCamera(26,1.6,.02,12);PV.holder=new T.Group();PV.scene.add(PV.holder)}
function pvTarget(w,h){const T=THREE,hdr=!!(G.GFX&&G.GFX.isHDR);if(!hdr)return null;
  if(PV.rt&&PV.rt.width===w&&PV.rt.height===h)return PV.rt;if(PV.rt)PV.rt.dispose();
  PV.rt=new T.WebGLRenderTarget(w,h,{type:T.HalfFloatType});
  mkQuad();
  return PV.rt}
function mkQuad(){const T=THREE;
  if(!PV.quad){const m=new T.ShaderMaterial({uniforms:{t:{value:null},a:{value:1},px:{value:new T.Vector2(1e-3,1e-3)}},depthTest:false,depthWrite:false,
      vertexShader:'varying vec2 vU;void main(){vU=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:'uniform sampler2D t;uniform float a;varying vec2 vU;vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}'+
        'uniform vec2 px;void main(){vec4 c=texture2D(t,vU);vec3 col=aces(c.rgb*1.7);col=pow(col,vec3(1./2.2));vec2 d=vU-.5;float v=1.-dot(d,d)*1.3;'+
        'vec3 bg=mix(vec3(.04,.03,.055),vec3(.15,.115,.17),v)*v;float al=clamp(c.a,0.,1.);'+
        'float n=min(min(texture2D(t,vU+vec2(px.x,0.)).a,texture2D(t,vU-vec2(px.x,0.)).a),min(texture2D(t,vU+vec2(0.,px.y)).a,texture2D(t,vU-vec2(0.,px.y)).a));'+
        'float rim=clamp(al-clamp(n,0.,1.),0.,1.);gl_FragColor=vec4((mix(bg,col,al)+vec3(.55,.5,.62)*rim*.55)*a,1.);}'});
    PV.quad=new T.Mesh(new T.PlaneGeometry(2,2),m);PV.quad.frustumCulled=false;PV.qScene=new T.Scene();PV.qScene.add(PV.quad);PV.qCam=new T.OrthographicCamera(-1,1,1,-1,0,1)}}
// the object to show: a clone sharing geometry + materials with the cached viewmodel model (built time-sliced if needed)
function pvObject(want){const T=THREE,st=want.st;
  if(st.cls==='sword'){const H=WB.vm&&WB.vm.handles&&WB.vm.handles();if(!H||!H.bladeMesh)return null;const g=new T.Group();const m=H.bladeMesh.clone();m.position.set(0,0,0);m.quaternion.identity();g.add(m);return g}
  if(st.id==='ember12'||!WB.arsenal||!WB.arsenal.GUNS[st.model]){const H=WB.vm&&WB.vm.handles&&WB.vm.handles();if(!H||!H.spinG)return null;const g=new T.Group();const c=H.spinG.clone(true);c.rotation.set(0,0,0);c.position.set(0,0,0);
    for(const o of c.children.slice())if(o.name&&o.name.indexOf('ars-')===0)c.remove(o);   // mods hung on the live pistol
    c.traverse(o=>{o.visible=true});
    if(st.id==='ember12'&&(st.att.muzzle||st.att.laser)&&WB.vm.emberKit){try{const K=WB.vm.emberKit(st);if(K)c.add(K.root.clone(true))}catch(e){}}
    g.add(c);return g}
  const key=st.id+'|'+st.attCode,E=WB.arsenal.cache.get(key);
  if(!E||!E.done){if(!PV.handle||PV.hkey!==key){PV.handle=WB.arsenal.prebuild([st],5);PV.hkey=key}return undefined}   // not yet: keep the previous one
  const M=E.M,g=new T.Group(),c=M.root.clone(true);c.position.set(0,0,0);c.quaternion.identity();
  // rest pose for moving parts, reload shells hidden
  for(const k in M.rest){c.traverse(o=>{if(o.name===k&&o!==c){o.position.copy(M.rest[k].p);o.quaternion.copy(M.rest[k].q)}})}
  if(M.extra&&M.extra.hideMag)c.traverse(o=>{if(o.name==='mag')o.visible=false});
  // the laser beam (8 m quad) stays out of the preview
  c.traverse(o=>{if(o.name==='ars-ret'&&M.hasLaser)o.visible=false});
  g.add(c);return g}
function fit(obj){const T=THREE,bb=new T.Box3();obj.updateMatrixWorld(true);obj.traverse(o=>{if(o.isMesh&&o.visible&&o.name!=='ars-ret'){if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();bb.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld))}});
  if(bb.isEmpty())bb.set(new T.Vector3(-.1,-.1,-.3),new T.Vector3(.1,.1,.3));const c=bb.getCenter(new T.Vector3()),s=bb.getSize(new T.Vector3());
  obj.children[0].position.sub(c);PV.ext=Math.max(s.x,s.y,s.z);PV.rxz=Math.hypot(s.x,s.z)*.5;PV.ry=s.y*.5}
function pvUpdate(dt){const w=PV.want;if(!w)return;const key=w.st.id+'|'+w.st.attCode+(w.st.cls==='sword'?'s':'');
  if(key!==PV.key){const o=pvObject(w);if(o===undefined)return;PV.key=key;if(PV.obj){PV.holder.remove(PV.obj)}PV.obj=o;if(o){fit(o);PV.holder.add(o)}}
  PV.idle+=dt;if(PV.idle>2.5)PV.yaw+=dt*.35*Math.min(1,(PV.idle-2.5)*.5)}
// draw into the preview rect (canvas CSS px). Called right after the frame's GFX.render.
function pvRender(dt){if(!G||!PV.want||!(isOpen&&tab!=='F'||PV.ext_rect))return;const t0=performance.now();pvInit();pvUpdate(dt||.016);if(!PV.obj)return;
  const R=G.renderer,cv=R.domElement,cr=cv.getBoundingClientRect();const r=(PV.ext_rect||D.pv.getBoundingClientRect());if(r.width<8||r.height<8||cr.width<8)return;
  const pr=R.getPixelRatio(),sz=R.getSize(PV.size),sx=sz.x/cr.width,sy=sz.y/cr.height;
  const x=Math.max(0,(r.left-cr.left)*sx),y=Math.max(0,(cr.bottom-r.bottom)*sy),w=Math.min(sz.x-x,r.width*sx),h=Math.min(sz.y-y,r.height*sy);if(w<4||h<4)return;
  const cam=PV.cam;cam.aspect=w/h;cam.updateProjectionMatrix();
  const hv=cam.fov*Math.PI/360,hh=Math.atan(Math.tan(hv)*cam.aspect),rxz=PV.rxz||.3,ry=PV.ry||.1;   // the gun's turning circle fits the width, its height (+ pitch) the height, at every yaw
  const d=(Math.max(rxz/Math.tan(hh),Math.hypot(ry,rxz*.35)/Math.tan(hv))+rxz*.3)*1.12/PV.zoom;
  PV.holder.rotation.set(PV.pitch,PV.yaw,0,'YXZ');cam.position.set(0,0,d);cam.lookAt(0,0,0);
  G.vcam.getWorldQuaternion(PV.q||(PV.q=new THREE.Quaternion())).invert();   // lights as the viewmodel sees them (vscene lights live in world orientation)
  for(const o of PV.scene.children)if(o.isLight&&o.userData.src){const s=o.userData.src;o.intensity=o.isPointLight?0:s.intensity;o.color.copy(s.color);s.updateWorldMatrix(true,false);o.position.setFromMatrixPosition(s.matrixWorld).applyQuaternion(PV.q);if(o.target)o.target.position.set(0,0,0)}
  PV.scene.environment=G.vscene.environment||null;
  const prevT=R.getRenderTarget(),ac=R.autoClear,cc=R.getClearColor(new THREE.Color()),ca=R.getClearAlpha();
  try{const rt=pvTarget(Math.max(1,Math.round(w*pr)),Math.max(1,Math.round(h*pr)));
    if(rt){R.setRenderTarget(rt);R.setClearColor(0,0);R.clear(true,true,false);R.render(PV.scene,cam);
      R.setRenderTarget(null);R.autoClear=false;R.setViewport(x,y,w,h);R.setScissor(x,y,w,h);R.setScissorTest(true);PV.quad.material.uniforms.t.value=rt.texture;PV.quad.material.uniforms.px.value.set(2/rt.width,2/rt.height);R.render(PV.qScene,PV.qCam)}
    else{R.setRenderTarget(null);R.autoClear=false;R.setViewport(x,y,w,h);R.setScissor(x,y,w,h);R.setScissorTest(true);R.setClearColor(0x0b0812,1);R.clear(true,true,false);R.render(PV.scene,cam)}}
  finally{R.setScissorTest(false);R.setViewport(0,0,sz.x,sz.y);R.setScissor(0,0,sz.x,sz.y);R.autoClear=ac;R.setClearColor(cc,ca);R.setRenderTarget(prevT)}
  PV.ms+=performance.now()-t0;PV.frames++}
A.render=pvRender;
// WB.vm.preview contract (5.4): o={x,y,w,h,id,att,yaw,pitch} in canvas CSS px; null stops
A.preview=function(o){if(!o){PV.want=null;PV.ext_rect=null;return}const st=resolve(o.id,o.att||{});PV.want={id:o.id,att:o.att||{},st};
  if(o.w&&o.h){const cr=G.renderer.domElement.getBoundingClientRect();PV.ext_rect={left:cr.left+o.x,top:cr.top+o.y,width:o.w,height:o.h,bottom:cr.top+o.y+o.h}}
  if(o.yaw!=null)PV.yaw=o.yaw;if(o.pitch!=null)PV.pitch=o.pitch};
function pvDrop(){if(PV.obj&&PV.holder)PV.holder.remove(PV.obj);PV.obj=null;PV.key='';PV.want=null;PV.handle=null;PV.hkey='';if(PV.rt){PV.rt.dispose();PV.rt=null}}

/* ---------------------------------------------------------------- open / close */
A.isOpen=()=>isOpen;
A.open=function(t){if(!G||isOpen)return false;if(G.state==='play')return false;if(!W())return false;build();loadSel();isOpen=true;
  hidden=[];for(const id of['menu','pause']){const e=document.getElementById(id);if(e&&!e.hidden){e.hidden=true;hidden.push(e)}}
  root.hidden=false;document.body.classList.add('wbArOpen');PV.yaw=-1.15;PV.pitch=.1;PV.zoom=1;PV.idle=0;PV.ms=0;PV.frames=0;setTab(t&&(t in sel||t==='F')?t:'P');
  setTimeout(()=>{const b=D.list.querySelector('.arW.on')||D.tabs[tab];if(b)try{b.focus({preventScroll:false})}catch(e){}},0);return true};
A.close=function(){if(!isOpen)return;isOpen=false;root.hidden=true;document.body.classList.remove('wbArOpen');for(const e of hidden||[])e.hidden=false;hidden=null;pvDrop();
  // models built for the preview go unless equipped
  const keep=[];for(const k of['P','S','A'])if(sel[k])keep.push(sel[k].id);try{const L=WB.loadout,cur=L&&L.stats?['P','S','A'].map(k=>L.stats(k)).filter(Boolean):[];for(const s of cur)keep.push(s.id)}catch(e){}
  try{WB.vm&&WB.vm.release&&WB.vm.release(keep)}catch(e){}
  if(G&&G.onClose)try{G.onClose()}catch(e){}};
A.stats=()=>({ms:PV.frames?PV.ms/PV.frames:0,frames:PV.frames,key:PV.key});A._pv=PV;   // test pages: preview yaw / pitch / zoom
A.sel=sel;

// Esc closes (capture, registered at load so it runs before the menu's own keys); everything else stays in the overlay
addEventListener('keydown',e=>{if(!isOpen)return;if(e.code==='Escape'){e.preventDefault();e.stopImmediatePropagation();snd('sel');A.close();return}
  if(e.target&&e.target.tagName==='INPUT')return;e.stopImmediatePropagation()},true);

/* ---------------------------------------------------------------- entry points */
function inject(){let done=true;
  const nav=document.getElementById('mmNav');
  if(nav&&!nav.querySelector('[data-wb="armory"]')){const b=el('button','mmI');b.dataset.wb='armory';b.appendChild(el('i','',String(nav.children.length+1).padStart(2,'0')));b.appendChild(el('b','','Armory'));
    b.appendChild(el('small','','Guns · mods · frame'));b.onclick=()=>{snd('sel');A.open('P')};b.onmouseenter=()=>snd('hov');b.onfocus=()=>snd('hov');
    const set=nav.querySelector('[data-p="set"]');nav.insertBefore(b,set||null)}else if(!nav)done=false;
  const pb=document.querySelector('#pause .btns');
  if(pb&&!pb.querySelector('[data-wb="armory"]')){const b=el('button','ghost','Armory');b.dataset.wb='armory';b.onclick=()=>A.open('P');const o=document.getElementById('opt2');pb.insertBefore(b,o||null)}else if(!pb)done=false;
  return done}
// g: {renderer,vscene,vcam,GFX,HK,menuSound,mpLive, get state}
A.init=function(g){G=g;try{inject()}catch(e){}
  // the preview blit compiles here, while the game loads (HDR path; it draws to the canvas), not on the first Armory open
  try{if(g.GFX&&g.GFX.isHDR&&g.renderer){mkQuad();const R=g.renderer,p=R.getRenderTarget();R.setRenderTarget(null);R.compile(PV.qScene,PV.qCam);R.setRenderTarget(p)}}catch(e){}
  if(g.HK&&g.HK.frame){let n=0;const f=()=>{if(n++>600)return;try{if(!inject())requestAnimationFrame(f)}catch(e){}};requestAnimationFrame(f)}};
})();
