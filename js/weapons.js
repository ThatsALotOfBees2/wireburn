/* Wireburn weapons (ARSENAL lane, dev/DESIGN-arsenal.md sections 5.3 and 6): the pilot arsenal as pure data + math.
   WB.weapons = { V, list (31 defs: [0] = the Burnline sword, then 30 guns; index = network index, APPEND ONLY), byId,
   ATT (22 attachments), ATT_LIST (index = network index, append only), SLOT_KEYS, defaults, resolve, attCode, attFrom,
   allowed, validate, sound, statBars }. No DOM, no THREE: loads anywhere (node too). All designs and names are original. */
(function(){
'use strict';
const G=typeof window!=='undefined'?window:globalThis;
const WB=G.WB=G.WB||{};
const SLOT_KEYS=['optic','muzzle','mag','under','stock','laser'];

/* ---------------------------------------------------------------- attachments (ATT_LIST order = network order) */
const ATT_LIST=[
  {id:'rd1',name:'Pip reflex',slot:'optic',blurb:'Small red dot on a low mount. 1.25x',mods:{zoom:['=',1.25]},reticle:'dot'},
  {id:'holo',name:'Ring holo',slot:'optic',blurb:'Ring and centre dot, wide window. 1.35x',mods:{zoom:['=',1.35],adsT:['*',1.04]},reticle:'ring'},
  {id:'x2',name:'Bracket 2x',slot:'optic',blurb:'Chevron reticle in a short tube. 2x',mods:{zoom:['=',2],adsT:['*',1.12]},reticle:'chev'},
  {id:'x3',name:'Prism 3x',slot:'optic',blurb:'Boxy prism sight with an etched post. 3x',mods:{zoom:['=',3],adsT:['*',1.2],hip:['*',1.05]},reticle:'post'},
  {id:'x6',name:'Longeye 6x',slot:'optic',blurb:'Long scope, fine cross reticle and a dark eye-box. 6x',mods:{zoom:['=',6],adsT:['*',1.3],hip:['*',1.1]},reticle:'cross'},
  {id:'comp',name:'Kicker brake',slot:'muzzle',blurb:'Ported brake: steadier sustained fire, louder report',mods:{bloom:['*',.75],kickVm:['*',.8]}},
  {id:'supp',name:'Hush can',slot:'muzzle',blurb:'Suppressor: no tracer, soft report, slightly shorter reach',mods:{quiet:['=',true],fallNear:['*',.9],dmg:['*',.95]}},
  {id:'flash',name:'Damper hider',slot:'muzzle',blurb:'Flash hider: no muzzle flash, tighter hip fire',mods:{hip:['*',.95],flash:['=',false]}},
  {id:'choke',name:'Choke',slot:'muzzle',blurb:'Tightens the pellet pattern, longer full-damage reach',mods:{hip:['*',.6],adsSpread:['*',.6],fallNear:['*',1.25]}},
  {id:'long',name:'Long barrel',slot:'muzzle',blurb:'Longer reach before falloff, a little slower to handle',mods:{fallNear:['*',1.2],fallFar:['*',1.2],adsT:['*',1.08],swap:['*',1.05]}},
  {id:'ext',name:'Extended mag',slot:'mag',blurb:'+50% magazine, slower reloads',mods:{mag:['*',1.5],tac:['*',1.1],empty:['*',1.1]}},
  {id:'drum',name:'Drum',slot:'mag',blurb:'Double magazine, slow reloads and handling',mods:{mag:['*',2],tac:['*',1.3],empty:['*',1.3],adsT:['*',1.1],swap:['*',1.1]}},
  {id:'fast',name:'Quickpull',slot:'mag',blurb:'Pull-tab magazine: 25% faster reloads',mods:{tac:['*',.75],empty:['*',.75]}},
  {id:'hot',name:'Hotload rounds',slot:'mag',blurb:'+10% damage, more bloom (energy guns: overcharged cells)',mods:{dmg:['*',1.1],bloom:['*',1.2]}},
  {id:'vgrip',name:'Upright grip',slot:'under',blurb:'Steadier hip fire and less bloom',mods:{hip:['*',.85],bloom:['*',.85]}},
  {id:'agrip',name:'Angled grip',slot:'under',blurb:'Faster aim down sights',mods:{adsT:['*',.85]}},
  {id:'stub',name:'Stub grip',slot:'under',blurb:'More accurate on the move and in the air',mods:{moveMul:['*',.8],airMul:['*',.8]}},
  {id:'light',name:'Skeleton stock',slot:'stock',blurb:'Faster aim and swap, slower bloom recovery',mods:{adsT:['*',.88],swap:['*',.85],bloomRec:['*',.9]}},
  {id:'heavy',name:'Brace stock',slot:'stock',blurb:'Less bloom, faster recovery, slower aim',mods:{bloom:['*',.8],bloomRec:['*',1.2],adsT:['*',1.08]}},
  {id:'nostock',name:'Stockless',slot:'stock',blurb:'Fastest swap, looser hip fire',mods:{swap:['*',.75],hip:['*',1.15]}},
  {id:'laser',name:'Line laser',slot:'laser',blurb:'Visible beam, tighter hip fire',mods:{hip:['*',.75],laser:['=',true]}},
  {id:'x1p',name:'Pip mini',slot:'optic',blurb:'Pistol-size red dot. 1.15x',mods:{zoom:['=',1.15]},reticle:'dot'}];
const ATT={};ATT_LIST.forEach((a,i)=>{a.idx=i;ATT[a.id]=a});

// allowed attachments per class (DESIGN 6.4); defs may restrict further with att:{...}
const CLS_ATT={
  ar:{optic:['rd1','holo','x2','x3'],muzzle:['comp','supp','flash','long'],mag:['ext','drum','fast','hot'],under:['vgrip','agrip','stub'],stock:['light','heavy'],laser:['laser']},
  smg:{optic:['rd1','holo','x2'],muzzle:['comp','supp','flash'],mag:['ext','drum','fast','hot'],under:['vgrip','agrip','stub'],stock:['light','nostock'],laser:['laser']},
  lmg:{optic:['rd1','holo','x2','x3'],muzzle:['comp','flash','long'],mag:['ext','fast','hot'],under:['vgrip','agrip'],stock:['light','heavy'],laser:['laser']},
  dmr:{optic:['rd1','holo','x2','x3','x6'],muzzle:['comp','supp','long'],mag:['ext','fast','hot'],under:['vgrip','agrip'],stock:['light','heavy'],laser:[]},
  sr:{optic:['holo','x3','x6'],muzzle:['comp','supp','long'],mag:['ext','fast','hot'],under:[],stock:['light','heavy'],laser:[]},
  sg:{optic:['rd1','holo'],muzzle:['choke','comp','long'],mag:['ext','fast','hot'],under:['vgrip','stub'],stock:['light','nostock'],laser:['laser']},
  pistol:{optic:['x1p'],muzzle:['comp','supp','flash'],mag:['ext','fast','hot'],under:[],stock:[],laser:['laser']},
  af:{optic:['rd1','holo','x2'],muzzle:[],mag:['fast'],under:[],stock:['light','heavy'],laser:[]},
  sword:{optic:[],muzzle:[],mag:[],under:[],stock:[],laser:[]}};

/* ---------------------------------------------------------------- weapon defs (list index = network index: APPEND ONLY) */
// compact constructor: d(id,name,cls,slot,mode,{...}) fills the schema defaults per class
const RL=(tac,empty,o)=>Object.assign({tac,empty,out:+(tac*.2).toFixed(2),in:+(tac*.66).toFixed(2),rack:+(empty*.84).toFixed(2),shell:0,shellStart:0},o||{});
const SND={ar:['laser',.32,.95],smg:['laser',.26,1.28],lmg:['laser',.38,.78],dmr:['boomS',.3,1.7],sr:['boomS',.42,1.45],sg:['boomS',.4,1.22],pistol:['laser',.34,1.12],af:['rocket',.42,1.15],sword:['swish',.5,1.3]};
const DSRC={ar:'gun',smg:'gun',lmg:'gun',pistol:'gun',dmr:'marksman',sr:'marksman',sg:'shotgun',af:'antiframe',sword:'blade'};
const HOLD={ar:'rifle',smg:'rifle',lmg:'rifle',dmr:'rifle',sr:'long',sg:'rifle',pistol:'pistol',af:'shoulder',sword:'sword'};
function d(id,name,cls,slot,mode,o){
  const def=Object.assign({id,name,cls,slot,blurb:'',mode,dmg:20,pellets:1,rpm:600,burst:0,burstRpm:0,burstCd:0,charge:0,chargeMin:0,dmgMax:0,chargeAmmo:1,spin:0,rpm0:0,
    fall:[30,70,.6],vsArmor:1,pierce:0,spread:{hip:1.6,ads:.15,move:1.3,air:1.6,bloom:.25,bloomMax:2.5,rec:6},mag:30,reserve:5,reload:RL(2,2.5),
    ads:{t:.22,zoom:1.35},swap:.45,proj:null,kick:{vm:1,cam:0},casing:true,tracer:0xffd9a0,quiet:false,flash:true,
    sfx:{shot:SND[cls],tail:null,dry:['click',.4,1.6]},dsrc:DSRC[cls],att:null,defAtt:{},vm:{hold:HOLD[cls],model:id},energy:false},o);
  def.spread=Object.assign({hip:1.6,ads:.15,move:1.3,air:1.6,bloom:.25,bloomMax:2.5,rec:6},o.spread||{});
  if(o.sfx)def.sfx=Object.assign({shot:SND[cls],tail:null,dry:['click',.4,1.6]},o.sfx);
  if(o.vm)def.vm=Object.assign({hold:HOLD[cls],model:id},o.vm);
  const base=CLS_ATT[slot==='A'?'af':cls],a={};for(const k of SLOT_KEYS)a[k]=(o.att&&o.att[k]!==undefined?o.att[k]:base[k]).slice();def.att=a;
  return def}
const sp=(hip,ads,o)=>Object.assign({hip,ads},o||{});
const list=[
/* 0 */ d('burnline','Burnline','sword','P','melee',{blurb:'The heat blade. Hold right click to block bullets; a well-timed block is a perfect parry.',dmg:55,dmgMech:90,rpm:143,mag:0,reserve:0,
  reload:RL(0,0,{out:0,in:0,rack:0}),ads:{t:.12,zoom:1},swap:.35,casing:false,tracer:0xff8a3a,fall:[3,3,1],spread:sp(0,0,{move:1,air:1,bloom:0,bloomMax:0,rec:0}),sfx:{shot:['swish',.5,1.3],dry:null}}),
/* ---- primaries: assault rifles */
/* 1 */ d('tallow','Tallow AR','ar','P','auto',{blurb:'Baseline rifle: boxy receiver, long flat rail, straight magazine.',dmg:21,rpm:640,mag:30,reserve:5,reload:RL(1.9,2.4),fall:[30,70,.6],ads:{t:.22,zoom:1.35},spread:sp(1.6,.15),swap:.5}),
/* 2 */ d('quill','Quill BR','ar','P','burst',{blurb:'Precision three-round burst, slim fluted barrel, forward-raked magazine.',dmg:26,rpm:1100,burst:3,burstRpm:1100,burstCd:.3,mag:27,reserve:5,reload:RL(2,2.5),fall:[40,90,.65],ads:{t:.24,zoom:1.5},spread:sp(1.4,.1,{bloom:.3}),swap:.5}),
/* 3 */ d('hexbar','Hexbar AR','ar','P','auto',{blurb:'Heavy bullpup with a hexagonal barrel shroud. Hits hard, a bit slower.',dmg:30,rpm:480,mag:24,reserve:5,reload:RL(2.2,2.7),fall:[35,80,.6],vsArmor:1.1,ads:{t:.25,zoom:1.4},spread:sp(1.8,.18,{bloom:.32,bloomMax:3}),swap:.55,vm:{hold:'bullpup'}}),
/* 4 */ d('lumen','Lumen AR','ar','P','auto',{blurb:'Energy rifle: no casings, a cyan cell pack and coil rings that glow with the fire rate.',dmg:18,rpm:720,mag:40,reserve:4,reload:RL(1.7,2.2),fall:[50,110,.75],ads:{t:.2,zoom:1.35},spread:sp(1.3,.12,{bloom:.22}),swap:.48,casing:false,tracer:0x7fe6ff,energy:true,sfx:{shot:['laser',.3,1.55]}}),
/* ---- smgs */
/* 5 */ d('gnat','Gnat-SM','smg','P','auto',{blurb:'Buzzsaw: tiny folded frame, stubby barrel, side-folding stock.',dmg:13,rpm:1000,mag:36,reserve:6,reload:RL(1.5,1.9),fall:[12,35,.5],vsArmor:.7,ads:{t:.16,zoom:1.2},spread:sp(2,.3,{bloom:.18,bloomMax:2.8,rec:8}),swap:.38}),
/* 6 */ d('wren','Wren PDW','smg','P','auto',{blurb:'Compact carbine with a curved drum hung under the barrel.',dmg:15,rpm:800,mag:45,reserve:5,reload:RL(1.8,2.2),fall:[15,40,.55],vsArmor:.7,ads:{t:.17,zoom:1.25},spread:sp(1.8,.25,{bloom:.2,rec:7}),swap:.4}),
/* 7 */ d('rivet','Rivet SMG','smg','P','auto',{blurb:'Run-and-gun skeleton frame with riveted plates; steady on the move.',dmg:19,rpm:650,mag:30,reserve:5,reload:RL(1.6,2),fall:[15,40,.55],vsArmor:.7,ads:{t:.18,zoom:1.25},spread:sp(1.4,.22,{move:.7,air:1.3,bloom:.22,rec:7}),swap:.4}),
/* 8 */ d('spool','Spool-9','smg','P','spin',{blurb:'Four short barrels in a rotating cluster; spins up from 500 to 1100 rounds a minute.',dmg:12,rpm:1100,rpm0:500,spin:.8,mag:60,reserve:4,reload:RL(2.1,2.6),fall:[12,35,.5],vsArmor:.7,ads:{t:.2,zoom:1.2},spread:sp(2,.3,{bloom:.12,bloomMax:2.4,rec:7}),swap:.45}),
/* ---- lmgs */
/* 9 */ d('brakeman','Brakeman LMG','lmg','P','auto',{blurb:'Belt-fed: side ammo box with a visible belt, carry handle, finned barrel.',dmg:24,rpm:600,mag:80,reserve:3,reload:RL(3.4,4),fall:[35,80,.6],vsArmor:1.1,ads:{t:.32,zoom:1.4},spread:sp(2.2,.2,{bloom:.2,bloomMax:2.6,rec:5}),swap:.65}),
/* 10 */ d('furnace','Furnace LMG','lmg','P','auto',{blurb:'Gets more accurate the longer it fires; the shroud glows with heat. Top-mounted drum.',dmg:21,rpm:720,mag:100,reserve:3,reload:RL(3.6,4.2),fall:[30,70,.6],vsArmor:1.1,ads:{t:.34,zoom:1.35},spread:sp(2.6,.3,{bloom:-.08,bloomMax:-1.56,rec:4}),swap:.68}),
/* 11 */ d('anvil','Trestle LMG','lmg','P','auto',{blurb:'Heavy calibre that dents frames: thick square receiver, muzzle brake block.',dmg:36,rpm:420,mag:50,reserve:3,reload:RL(3,3.6),fall:[40,90,.65],vsArmor:1.6,ads:{t:.35,zoom:1.5},spread:sp(2,.2,{bloom:.35,bloomMax:3,rec:5}),swap:.7,kick:{vm:1.4,cam:0},sfx:{shot:['laser',.42,.62]}}),
/* ---- marksman */
/* 12 */ d('tern','Tern DMR','dmr','P','semi',{blurb:'Two-shot marksman rifle: long free-float tube, thumbhole stock.',dmg:55,rpm:300,mag:15,reserve:5,reload:RL(2.1,2.6),fall:[60,140,.7],vsArmor:1.2,ads:{t:.26,zoom:2},spread:sp(2.2,.05,{bloom:.6,bloomMax:2.4,rec:8}),swap:.55,defAtt:{optic:'x2'},kick:{vm:1.3,cam:0}}),
/* 13 */ d('lathe','Lathe-M','dmr','P','burst',{blurb:'Double-tap: over-under twin barrels firing alternately, machined slab sides.',dmg:38,rpm:1200,burst:2,burstRpm:1200,burstCd:.38,mag:20,reserve:5,reload:RL(2.2,2.7),fall:[50,120,.7],vsArmor:1.1,ads:{t:.27,zoom:1.8},spread:sp(2,.06,{bloom:.5,rec:8}),swap:.55}),
/* 14 */ d('pike','Pike DMR','dmr','P','charge',{blurb:'Capacitor rifle: hold to charge (40 to 90 damage), fires on release.',dmg:40,dmgMax:90,charge:.6,chargeMin:0,rpm:171,mag:10,reserve:5,reload:RL(2.3,2.8),fall:[70,160,.75],vsArmor:1.3,ads:{t:.28,zoom:2.2},spread:sp(2.4,.04,{bloom:.5,rec:8}),swap:.58,tracer:0xff9a5a,sfx:{shot:['laser',.4,.7]}}),
/* ---- snipers */
/* 15 */ d('longwire','Longwire SR','sr','P','bolt',{blurb:'Bolt-action: wire-wrapped barrel, straight bolt. Punches through one target.',dmg:110,rpm:55,mag:5,reserve:4,reload:RL(2.8,3.4),fall:[80,200,.8],vsArmor:1.4,pierce:1,ads:{t:.36,zoom:2},spread:sp(6,0,{move:1.4,air:2,bloom:0,bloomMax:0,rec:10}),swap:.7,defAtt:{optic:'x6'},kick:{vm:1.8,cam:0},boltT:.75}),
/* 16 */ d('spindle','Spindle Rail','sr','P','charge',{blurb:'Magnetic rail: charge a full second, release to fire through three targets.',dmg:150,dmgMax:150,charge:1,chargeMin:1,rpm:50,mag:4,reserve:4,reload:RL(3,3.6),fall:[200,300,.9],vsArmor:1.8,pierce:3,ads:{t:.38,zoom:4},spread:sp(7,0,{move:1.4,air:2,bloom:0,bloomMax:0,rec:10}),swap:.75,casing:false,tracer:0xdff4ff,energy:true,kick:{vm:2,cam:0},sfx:{shot:['glitch',.42,.8],tail:['big',.18,1.9]},
  att:{muzzle:['comp','long']}}),
/* 17 */ d('heron','Heron SR','sr','P','semi',{blurb:'Semi-auto sniper: tall thin skeleton stock, long slim receiver.',dmg:80,rpm:120,mag:8,reserve:4,reload:RL(2.6,3.1),fall:[70,180,.75],vsArmor:1.2,ads:{t:.32,zoom:3},spread:sp(5,.02,{move:1.4,air:2,bloom:.8,bloomMax:3,rec:9}),swap:.65,defAtt:{optic:'x3'},kick:{vm:1.5,cam:0}}),
/* ---- shotguns */
/* 18 */ d('bramble','Bramble SG','sg','P','pump',{blurb:'Pump-action: tube magazine under the barrel, ribbed pump slide. Loads shell by shell.',dmg:11,pellets:9,rpm:70,mag:6,reserve:5,reload:RL(3.2,3.55,{out:0,in:0,rack:3.2,shell:.45,shellStart:.5}),fall:[7,18,.3],vsArmor:.8,ads:{t:.2,zoom:1.15},spread:sp(6,3.5,{move:1.1,air:1.2,bloom:0,bloomMax:0,rec:10}),swap:.5,kick:{vm:1.6,cam:0},pumpT:.35}),
/* 19 */ d('scatterjack','Scatterjack','sg','P','auto',{blurb:'Drum-fed automatic shotgun: flat round drum, short wide barrel.',dmg:9,pellets:7,rpm:210,mag:10,reserve:4,reload:RL(2.3,2.8),fall:[6,16,.3],vsArmor:.8,ads:{t:.2,zoom:1.15},spread:sp(6.5,4.5,{move:1.1,air:1.2,bloom:.3,bloomMax:2,rec:8}),swap:.5,kick:{vm:1.3,cam:0}}),
/* 20 */ d('clinch','Clinch SG','sg','P','semi',{blurb:'Break-action double: side-by-side barrels, the hinge drops open to reload both.',dmg:10,pellets:12,rpm:500,mag:2,reserve:8,reload:RL(1.5,1.6,{out:.28,in:.9,rack:1.3,shell:.38,shellStart:.55}),fall:[5,14,.25],vsArmor:.8,ads:{t:.18,zoom:1.1},spread:sp(8,6,{move:1.05,air:1.1,bloom:0,bloomMax:0,rec:10}),swap:.45,kick:{vm:1.7,cam:0},
  att:{mag:['fast','hot']}}),
/* ---- secondaries (infinite reserve) */
/* 21 */ d('ember12','Ember-12','pistol','S','auto',{blurb:'The service pistol you start with. Holds the trigger like a short burst.',dmg:16,rpm:461.5,mag:12,reserve:Infinity,reload:RL(1.25,1.4,{out:.3,in:.7,rack:.9}),fall:[25,60,.6],vsArmor:.8,ads:{t:.15,zoom:1.2},spread:sp(.57,.2,{move:1.2,air:1.4,bloom:.05,bloomMax:.6,rec:8}),swap:.32,kick:{vm:1,cam:.006},sfx:{shot:['laser',.35,1]},
  att:{optic:[]}}),   // the stock sidearm keeps its own viewmodel (no optic rail); muzzle, magazine and laser hang on it
/* 22 */ d('mallet6','Mallet-6','pistol','S','semi',{blurb:'Heavy revolver: long top strap, chunky cylinder, speed-loader reload.',dmg:60,rpm:140,mag:6,reserve:Infinity,reload:RL(2,2,{out:.45,in:1.3,rack:1.7}),fall:[25,60,.6],vsArmor:1,ads:{t:.18,zoom:1.25},spread:sp(1.5,.08,{bloom:.5,bloomMax:2,rec:8}),swap:.36,casing:false,kick:{vm:1.7,cam:0},sfx:{shot:['boomS',.36,1.85]},
  att:{mag:['fast','hot']}}),
/* 23 */ d('flicker','Flicker MP','pistol','S','auto',{blurb:'Machine pistol: extended magazine, folding front grip nub.',dmg:11,rpm:900,mag:20,reserve:Infinity,reload:RL(1.3,1.6),fall:[10,30,.5],vsArmor:.6,ads:{t:.14,zoom:1.15},spread:sp(2.2,.4,{bloom:.16,bloomMax:2.4,rec:9}),swap:.3}),
/* 24 */ d('tack2','Tack-2','pistol','S','semi',{blurb:'Heavy semi-auto: squared slide, big ported muzzle.',dmg:35,rpm:260,mag:8,reserve:Infinity,reload:RL(1.4,1.7),fall:[25,55,.6],vsArmor:.9,ads:{t:.15,zoom:1.2},spread:sp(1.2,.1,{bloom:.4,bloomMax:2,rec:9}),swap:.32,kick:{vm:1.3,cam:0}}),
/* 25 */ d('glint','Glint','pistol','S','charge',{blurb:'Energy pistol: tap for a quick bolt, hold to charge a heavy one (3 cells).',dmg:20,dmgMax:75,charge:.7,chargeMin:0,chargeAmmo:3,rpm:300,mag:12,reserve:Infinity,reload:RL(1.5,1.8),fall:[30,70,.6],vsArmor:1,ads:{t:.15,zoom:1.2},spread:sp(1,.1,{bloom:.25,rec:9}),swap:.32,casing:false,tracer:0x7fe6ff,energy:true,sfx:{shot:['laser',.32,1.7]}}),
/* 26 */ d('stub2','Stub-2','pistol','S','semi',{blurb:'Double-barrel coach pistol: stacked stubby barrels, top lever. Two blasts, then reload.',dmg:9,pellets:8,rpm:300,mag:2,reserve:Infinity,reload:RL(1.4,1.4,{out:.25,in:.85,rack:1.2,shell:.32,shellStart:.45}),fall:[5,12,.25],vsArmor:.8,ads:{t:.14,zoom:1.1},spread:sp(7,5.5,{move:1.05,air:1.1,bloom:0,bloomMax:0,rec:10}),swap:.32,dsrc:'shotgun',casing:false,kick:{vm:1.6,cam:0},sfx:{shot:['boomS',.36,1.4]},
  att:{optic:[],muzzle:['choke','flash'],mag:['fast','hot']}}),
/* ---- anti-frame */
/* 27 */ d('cudgel','Cudgel GL-4','af','A','proj-semi',{blurb:'Rangefinder airburst launcher: shells burst at the range under your crosshair, or on contact.',dmg:90,rpm:120,mag:4,reserve:3,reload:RL(2.6,2.6,{out:.5,in:1.6,rack:2.2}),fall:[999,999,1],vsArmor:3,ads:{t:.24,zoom:1.3},spread:sp(.6,.15,{move:1.1,air:1.2,bloom:0,bloomMax:0,rec:10}),swap:.6,casing:false,tracer:0xffa040,kick:{vm:1.5,cam:0},
  proj:{speed:45,grav:14,r:4.5,dmg:90,direct:40,size:.22,color:0xffa040,airburst:true,fuseMin:6,fuseMax:80,fuse:0,bounce:0,guide:0,cluster:null,stick:0}}),
/* 28 */ d('lance','Lance RL','af','A','proj-semi',{blurb:'Shoulder rocket: while you aim down sights the rocket steers to your crosshair.',dmg:120,rpm:60,mag:1,reserve:4,reload:RL(3,3,{out:.6,in:1.9,rack:2.5}),fall:[999,999,1],vsArmor:3.5,ads:{t:.3,zoom:1.6},spread:sp(.8,.1,{move:1.1,air:1.2,bloom:0,bloomMax:0,rec:10}),swap:.65,casing:false,tracer:0xffa040,kick:{vm:1.8,cam:0},
  proj:{speed:55,grav:0,r:5,dmg:120,direct:80,size:.3,color:0xffa040,airburst:false,fuse:0,bounce:0,guide:70,cluster:null,stick:0}}),
/* 29 */ d('tine3','Tine-3 Spike Driver','af','A','proj-semi',{blurb:'Drives a spike that sticks to anything and detonates 0.8 s later.',dmg:90,rpm:133,mag:3,reserve:4,reload:RL(2.4,2.4,{out:.45,in:1.5,rack:2}),fall:[999,999,1],vsArmor:3,ads:{t:.25,zoom:1.5},spread:sp(.6,.08,{move:1.1,air:1.2,bloom:0,bloomMax:0,rec:10}),swap:.58,casing:false,tracer:0xff6a3a,kick:{vm:1.4,cam:0},
  proj:{speed:120,grav:0,r:3,dmg:90,direct:0,size:.14,color:0xff6a3a,airburst:false,fuse:0,bounce:0,guide:0,cluster:null,stick:.8}}),
/* 30 */ d('pinwheel','Pinwheel CL','af','A','proj-semi',{blurb:'Cluster launcher: the shell splits into six bomblets on impact.',dmg:60,rpm:100,mag:2,reserve:4,reload:RL(2.8,2.8,{out:.5,in:1.8,rack:2.4}),fall:[999,999,1],vsArmor:2.5,ads:{t:.28,zoom:1.3},spread:sp(.7,.15,{move:1.1,air:1.2,bloom:0,bloomMax:0,rec:10}),swap:.62,casing:false,tracer:0xffc060,kick:{vm:1.5,cam:0},
  proj:{speed:40,grav:10,r:2.5,dmg:60,direct:60,size:.24,color:0xffc060,airburst:false,fuse:0,bounce:0,guide:0,cluster:{n:6,min:3,max:6,delay:.35,dmg:45,r:3},stick:0}})];
const byId={};list.forEach((w,i)=>{w.idx=i;byId[w.id]=w});
// per-weapon viewmodel reload style (vmarsenal): mag | belt | drum | cell | shell | break | cyl | tube | pistol | none
const RSTY={burnline:'none',tallow:'mag',quill:'mag',hexbar:'mag',lumen:'cell',gnat:'mag',wren:'drum',rivet:'mag',spool:'drum',brakeman:'belt',furnace:'drum',anvil:'mag',
  tern:'mag',lathe:'mag',pike:'cell',longwire:'mag',spindle:'cell',heron:'mag',bramble:'shell',scatterjack:'drum',clinch:'break',ember12:'pistol',mallet6:'cyl',flicker:'pistol',
  tack2:'pistol',glint:'pistol',stub2:'break',cudgel:'cyl',lance:'tube',tine3:'tube',pinwheel:'tube'};
for(const w of list)w.vm.reload=RSTY[w.id];

/* ---------------------------------------------------------------- resolve: def + attachments -> flat stats (cached, frozen) */
const cache=new Map();
function allowed(id,slot){const w=byId[id];return w&&w.att[slot]?w.att[slot]:[]}
function cleanAtt(id,att){const o={};if(!att)return o;for(const k of SLOT_KEYS){const a=att[k];if(a&&allowed(id,k).indexOf(a)>=0)o[k]=a}return o}
function attCode(id,att){att=cleanAtt(id,att);let s='';for(const k of SLOT_KEYS){const i=att[k]?allowed(id,k).indexOf(att[k])+1:0;s+=i.toString(36)}return s}
function attFrom(id,code){const o={};code=String(code||'');SLOT_KEYS.forEach((k,j)=>{const n=parseInt(code[j]||'0',36);if(n>0){const a=allowed(id,k)[n-1];if(a)o[k]=a}});return o}
function resolve(id,att){const w=byId[id]||byId.burnline;const ac=attCode(w.id,att),key=w.id+'|'+ac;let r=cache.get(key);if(r)return r;
  const A=attFrom(w.id,ac),sp=w.spread,rl=w.reload;
  r={id:w.id,name:w.name,cls:w.cls,slot:w.slot,mode:w.mode,dmg:w.dmg,dmgMech:w.dmgMech||0,pellets:w.pellets,rpm:w.rpm,cd:60/w.rpm,
    burst:w.burst,burstCd:w.burstCd,burstGap:w.burstRpm?60/w.burstRpm:0,charge:w.charge,chargeMin:w.chargeMin,dmgMax:w.dmgMax,chargeAmmo:w.chargeAmmo,spin:w.spin,rpm0:w.rpm0,
    fallNear:w.fall[0],fallFar:w.fall[1],fallMin:w.fall[2],vsArmor:w.vsArmor,pierce:w.pierce,
    hip:sp.hip,adsSpread:sp.ads,moveMul:sp.move,airMul:sp.air,bloom:sp.bloom,bloomMax:sp.bloomMax,bloomRec:sp.rec,
    mag:w.mag,reserve:w.reserve,tac:rl.tac,empty:rl.empty,evOut:rl.out,evIn:rl.in,evRack:rl.rack,shell:rl.shell,shellStart:rl.shellStart,
    adsT:w.ads.t,zoom:w.ads.zoom,swap:w.swap,proj:w.proj?Object.assign({},w.proj,w.proj.cluster?{cluster:Object.assign({},w.proj.cluster)}:{}):null,
    kickVm:w.kick.vm,camKick:w.kick.cam,casing:w.casing&&!w.energy,tracer:w.tracer,quiet:w.quiet,flash:w.flash,laser:false,
    sfx:{shot:w.sfx.shot&&w.sfx.shot.slice(),tail:w.sfx.tail&&w.sfx.tail.slice(),dry:w.sfx.dry&&w.sfx.dry.slice()},dsrc:w.dsrc,hold:w.vm.hold,model:w.vm.model,rstyle:w.vm.reload,
    energy:!!w.energy,boltT:w.boltT||0,pumpT:w.pumpT||0,optic:A.optic||null,reticle:null,att:A,attCode:ac,idx:w.idx,blurb:w.blurb};
  // event times scale with the reload time the attachments give (tac/empty multipliers)
  const t0=r.tac,e0=r.empty;
  for(const k of SLOT_KEYS){const a=A[k]&&ATT[A[k]];if(!a)continue;
    for(const s in a.mods){const[op,v]=a.mods[s];if(!(s in r))continue;if(op==='*')r[s]*=v;else if(op==='+')r[s]+=v;else r[s]=v}
    if(a.reticle)r.reticle=a.reticle}
  if(w.proj&&A.mag==='hot'&&r.proj){r.proj.dmg*=1.1}
  // clamps
  if(r.mag>0)r.mag=Math.max(1,Math.ceil(r.mag-1e-9));r.rpm=Math.max(30,r.rpm);r.cd=w.mode==='burst'?r.burstCd:60/r.rpm;
  for(const s of['hip','adsSpread'])r[s]=Math.max(0,r[s]);r.adsT=Math.max(.08,r.adsT);r.swap=Math.max(.2,r.swap);r.zoom=Math.max(1,r.zoom);
  if(t0>0){const kt=r.tac/t0;r.evOut=+(r.evOut*kt).toFixed(3);r.evIn=+(r.evIn*kt).toFixed(3)}
  if(e0>0){r.evRack=+(r.evRack*r.empty/e0).toFixed(3)}
  if(r.shell){const ks=r.tac/t0;r.shell=+(r.shell*ks).toFixed(3);r.shellStart=+(r.shellStart*ks).toFixed(3)}
  if(r.quiet){r.tracer=0;if(r.sfx.shot){r.sfx.shot[1]*=.45;r.sfx.shot[2]*=1.18}}
  if(A.muzzle==='comp'&&r.sfx.shot)r.sfx.shot[1]*=1.1;
  if(w.mode==='melee'){r.cd=.42}
  cache.set(key,Object.freeze(r));return r}

/* ---------------------------------------------------------------- sounds: [sfxName, volume, rate] for the game's SFX table */
function sound(s,kind){if(!s)return null;
  switch(kind){
    case'shot':return s.sfx.shot;case'tail':return s.sfx.tail;case'dry':return s.sfx.dry||['click',.4,1.6];
    case'out':return s.energy?['glitch',.25,1.8]:['click',.5,1.3];
    case'drop':return['swish',.45,.85];
    case'in':return s.energy?['up',.35,1.4]:['click',.65,s.cls==='lmg'||s.slot==='A'?.8:1];
    case'rack':return['sw',.6,s.cls==='pistol'?.95:.85];
    case'shell':return['click',.55,1.15];
    case'charge':return['up',.3,s.id==='spindle'?.7:1.1];
    case'bolt':return['sw',.55,1.15];
    case'pump':return['sw',.65,.75];
    case'switch':return['cloth',.35,1.2];
    case'open':return['click',.5,.8];
    default:return null}}

/* ---------------------------------------------------------------- stat bars (0..1) for the Armory: damage, rate, range, handling, mobility, magazine */
function statBars(s){const c=(v,a,b)=>Math.max(0,Math.min(1,(v-a)/(b-a)));
  if(s.mode==='melee')return{damage:c(s.dmg,0,120),rate:.55,range:.08,handling:c(1/s.swap,1.2,3.4),mobility:1,magazine:0};
  const per=(s.proj?s.proj.dmg+(s.proj.direct||0)*.5:Math.max(s.dmg,s.dmgMax||0)*s.pellets);
  const rate=s.mode==='burst'?s.burst/(s.burstCd+s.burst*s.burstGap)*60:s.rpm;
  return{damage:c(Math.log(per),Math.log(8),Math.log(260)),rate:c(rate,40,1100),range:s.proj?c(s.proj.speed,30,130):c((s.fallNear+s.fallFar)*.5,6,240),
    handling:c(1/(s.adsT+s.swap*.6),1.2,3.6),mobility:c(1/((s.moveMul+s.airMul)*.5),.55,1.15),magazine:c(s.mag,1,100)}}

/* ---------------------------------------------------------------- validate (tests call it; [] = valid) */
function validate(){const e=[],ids=new Set(),names=new Set();
  if(list.length!==31)e.push('list length '+list.length+' != 31');
  if(list[0].id!=='burnline')e.push('list[0] must be burnline');
  list.forEach((w,i)=>{if(ids.has(w.id))e.push('dup id '+w.id);ids.add(w.id);if(names.has(w.name))e.push('dup name '+w.name);names.add(w.name);
    if(w.idx!==i)e.push('idx '+w.id);if(['P','S','A'].indexOf(w.slot)<0)e.push('slot '+w.id);
    if(['auto','semi','burst','pump','bolt','charge','spin','proj-semi','melee'].indexOf(w.mode)<0)e.push('mode '+w.id);
    for(const k of['dmg','rpm','swap','vsArmor'])if(!(w[k]>0))e.push(k+' '+w.id);
    if(w.mode!=='melee'&&!(w.mag>0))e.push('mag '+w.id);
    if(w.mode==='burst'&&!(w.burst>1&&w.burstRpm>0&&w.burstCd>0))e.push('burst '+w.id);
    if(w.mode==='charge'&&!(w.charge>0&&w.dmgMax>=w.dmg))e.push('charge '+w.id);
    if(w.mode==='spin'&&!(w.spin>0&&w.rpm0>0))e.push('spin '+w.id);
    if(w.mode==='proj-semi'&&!w.proj)e.push('proj '+w.id);
    if(w.slot==='S'&&w.reserve!==Infinity)e.push('sidearm reserve '+w.id);
    if(w.reload.shell>0&&!(w.reload.shellStart>0))e.push('shellStart '+w.id);
    if(w.mode!=='melee'&&!w.reload.shell&&!(w.reload.out<w.reload.in&&w.reload.in<=w.reload.tac))e.push('reload events '+w.id);
    let slots=0;for(const k of SLOT_KEYS){const L=w.att[k];if(!Array.isArray(L))e.push('att '+w.id+'.'+k);
      for(const a of L){if(!ATT[a])e.push('unknown att '+a+' on '+w.id);else if(ATT[a].slot!==k)e.push('att '+a+' in wrong slot on '+w.id)}if(L.length)slots++}
    if(w.mode!=='melee'&&slots<3)e.push('fewer than 3 attachment slots '+w.id);
    for(const k in w.defAtt)if(allowed(w.id,k).indexOf(w.defAtt[k])<0)e.push('defAtt '+w.id+'.'+k);
    if(w.slot==='S'&&(w.att.stock.length||w.att.mag.indexOf('drum')>=0))e.push('sidearm stock/drum '+w.id);
    if(w.att.mag.indexOf('drum')>=0&&w.cls!=='ar'&&w.cls!=='smg')e.push('drum on '+w.id);
    if(w.att.muzzle.indexOf('choke')>=0&&w.dsrc!=='shotgun')e.push('choke on '+w.id)});
  const ai=new Set();ATT_LIST.forEach((a,i)=>{if(ai.has(a.id))e.push('dup att '+a.id);ai.add(a.id);if(a.idx!==i)e.push('att idx '+a.id);if(SLOT_KEYS.indexOf(a.slot)<0)e.push('att slot '+a.id)});
  // resolve sanity + determinism + purity
  const snap=JSON.stringify(list,(k,v)=>v===Infinity?'inf':v);
  for(const w of list){const full={};for(const k of SLOT_KEYS){const L=w.att[k];if(L.length)full[k]=L[L.length-1]}
    for(const att of[{},w.defAtt,full]){const a=resolve(w.id,att);cache.clear();const b=resolve(w.id,att);
      if(JSON.stringify(a)!==JSON.stringify(b))e.push('resolve not deterministic '+w.id);
      if(w.mode!=='melee'&&!(a.mag>=1&&a.cd>0&&a.adsT>=.08&&a.swap>=.2&&a.zoom>=1))e.push('resolve clamps '+w.id);
      const c=attCode(w.id,att);if(c.length!==6||attCode(w.id,attFrom(w.id,c))!==c)e.push('attCode roundtrip '+w.id)}}
  if(JSON.stringify(list,(k,v)=>v===Infinity?'inf':v)!==snap)e.push('resolve mutated defs');
  return e}

WB.weapons={V:1,list,byId,ATT,ATT_LIST,SLOT_KEYS,CLS_ATT,defaults:{P:'burnline',S:'ember12',A:'cudgel'},resolve,attCode,attFrom,allowed,validate,sound,statBars,
  defAttOf:id=>Object.assign({},(byId[id]||{}).defAtt||{}),
  ids:slot=>list.filter(w=>w.slot===slot).map(w=>w.id)};
})();
