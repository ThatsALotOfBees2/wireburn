/* Wireburn multiplayer + game modes + main menu (mp lane). Attaches to window.WB.mp.
   - transport: ONLY the artifact room capability's presence (await claude.use("room")): each client publishes its own absolute state
     ~20 Hz (+ a rolling event list `ev` for hits / kills / parries / rockets / frame losses, deduped by (peer,id)) and reads everyone's.
   - modes: free-for-all (10), Duel 1v1, Squads 3v3, Teams 5v5 in named rooms wb-<mode>-<code>; lobby with team slots / ready / host
     start; the host (oldest pilot in the room) carries the authoritative match state (epoch, phase, roster, team scores, kills/deaths).
   - shooter resolves the damage it deals against the rendered (interpolated) avatars and sends a hit; the victim applies it (parry
     window negates blade hits) and is authoritative for its own death (kill event). Each client is authoritative for its own frame.
   - remote pilots: interpolated (100 ms buffer on the sender clock), armoured avatar (js/actors.js pilot rig), markers + edge arrows +
     radar for everyone, remote frames, tracers / rockets / slams / explosions / audio from the presence.
   - main menu redesign (Solo / Multiplayer / Settings / Profile over the rainy city), pause + end screens restyled.
   - Multiplayer panel = live server browser built from the LOBBY presence: every client publishes {wb,n} there, plus {m,c,j} while
     in a listed room ({m,pv:1} in a private one) and the room's host a small summary r={nm,ph,tl,sc,ld} (<= 1 Hz). The four official
     rooms (code 'public') are always listed. The connection waits for window.claude (it may appear late) and for use('room')
     (60+ s possible) without ever holding up solo; null / terminal room errors show the plain single-viewer panel (Play solo, Retry).
   Solo play is untouched: every game hook is guarded by WB.mp.live (false outside a match); no Math.random here (crypto only).
   Needs the game adapter from dev/mp.hooks: WB.mp.init(G). */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const PI=Math.PI,cl=(v,a,b)=>v<a?a:v>b?b:v,sm=(a,b,x)=>{const t=cl((x-a)/(b-a),0,1);return t*t*(3-2*t)},lerp=(a,b,t)=>a+(b-a)*t,
  angD=(a,b)=>{let d=(a-b)%(2*PI);if(d>PI)d-=2*PI;else if(d<-PI)d+=2*PI;return d},dmp=(k,dt)=>1-Math.exp(-k*dt),fin=v=>typeof v==='number'&&isFinite(v);
const now=()=>window.__wbClock?window.__wbClock():performance.timeOrigin+performance.now();
const crand=()=>{const a=new Uint32Array(1);crypto.getRandomValues(a);return a[0]/4294967296};
const rid=n=>{let s='';const a=new Uint8Array(n);crypto.getRandomValues(a);for(const b of a)s+='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b&31];return s};
const lsGet=(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},lsSet=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};

/* ------------------------------------------------------------------------------------------------ constants */
const MODES={ffa:{id:'ffa',name:'Free-for-all',tag:'FFA',slots:10,teams:0,limit:20,desc:'Everyone for themselves. First to 20 eliminations.'},
  duel:{id:'duel',name:'Duel',tag:'1v1',slots:1,teams:2,limit:10,desc:'One on one. First to 10.'},
  squads:{id:'squads',name:'Squads',tag:'3v3',slots:3,teams:2,limit:25,desc:'Three a side, team deathmatch to 25.'},
  teams:{id:'teams',name:'Teams',tag:'5v5',slots:5,teams:2,limit:40,desc:'Five a side, team deathmatch to 40.'}};
const ORDER=['ffa','duel','squads','teams'];
const TEAMC=['#38d6ff','#ffb02e'],TEAMN=['Cyan','Amber'],FFAC=['#38d6ff','#ffb02e','#b48cff','#7dff8a','#ff6ad5','#fff36b','#6f8dff','#5effd8','#f2f2f2','#ff9a5c'];
const SEND_MS=50,SOON_MS=30,DELAY=100,EXTRAP=200,SILENT=3000,EV_KEEP=1200,DUR=600,COUNT=4,ENDT=10,RESPAWN=3;
const QUIET=2500,STALL=3000,HOST_SILENT=4000,KEEP_SLOT=30000,EV_STALE=1500,EV_LONG=6000;
// QUIET: a newcomer does not claim the host; STALL: my own loop stalled this long -> I resign the host; HOST_SILENT: a host not heard
// this long is passed over; KEEP_SLOT: a silent pilot keeps its slot + score; EV_STALE: older moments are not replayed; EV_LONG: kill
// and frame-loss events stay in the presence list this long (they survive a host hand-over or a connection blip)
const LONGEV={k:1,fd:1},PRES_MAX=1500,HIT_MS=100;   // presence budget (bytes, well under the 4 KiB cap); hitscan hits are summed per target over HIT_MS
// max damage per hit event by weapon (frames: x1.6 for the blade). 'x' (takedown) is only a kill-feed credit, never a hit event.
const CAP={g:45,b:150,c:35,r:125,s:320,d:520,p:240,m:160,q:140,a:150,n:220,u:500};
// arsenal update (DESIGN-arsenal 13.2): caps vs a frame for the new codes (g / c / b keep the rules in capOf)
const CAPF={m:320,q:280,a:700,n:450,u:900};
const RANGE={g:340,c:340,r:340,b:30,p:30,s:60,d:60,m:340,q:120,a:340,n:340,u:340};                   // max attacker-victim distance per weapon (m)
const WNAME={g:'Ember-12',b:'Heat blade',c:'Cannons',r:'Rockets',s:'Ground slam',d:'Frame drop',p:'Parry',x:'Takedown',m:'Marksman',q:'Shotgun',a:'Anti-frame',n:'Frame weapon',u:'Frame ability'};
const DSRC={gun:'g',blade:'b',cannon:'c',rocket:'r',slam:'s',drop:'d',parry:'p',marksman:'m',shotgun:'q',antiframe:'a',frameweap:'n',frameab:'u'};
// direct-fire hit codes a held sword block can stop (WB.loadout.blockShot: front cone, guard drain, perfect parry)
const BLOCKW={g:1,m:1,q:1,c:1,n:1};
const NAME_RE=/[^A-Za-z0-9 _-]/g,ID_RE=/^[A-Za-z0-9_-]{1,40}$/,TYPE_RE=/^[a-z][a-z0-9_]{0,15}$/;
const FL={GROUND:1,SLIDE:2,WALL:4,GRAP:16,SLAM:32,DASH:64,VAULT:128,PARRY:256,GUN:512,RELOAD:1024,LUNGE:2048,JET:4096};
const cleanName=s=>{s=String(s==null?'':s).slice(0,200).replace(NAME_RE,'').trim().slice(0,16);return s||'PILOT'};
const cleanCode=s=>{s=String(s==null?'':s).toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,16);return s||'public'};
// server list: room code grammar, room-name length, rows shown, list refresh period, rooms aggregated per mode; room error codes that
// end the page's rooms; a host summary not changed for R_STALE ms is stale (the host's tab stopped: hidden, stalled, gone);
// join times outside [now - J_PAST, now + J_FUTURE] are not believed (they could never be the host)
const CODE_RE=/^[a-z0-9-]{1,16}$/,ROOM_NAME=24,SL_MAX=60,SL_MS=250,SL_AGG=128,R_STALE=6000,J_PAST=864e5,J_FUTURE=6e5;
const TERMINAL={revoked:1,not_granted:1,capability_disabled:1,capability_removed:1,transform_error:1};
// free text from other viewers (room names): no control / format / bidi / zero-width / private-use / tag characters or lone surrogates,
// emoji joiners (ZWJ) and the emoji variation selector kept only inside an emoji sequence, stacked combining marks collapsed to one,
// whitespace runs to one space, cut to `max` characters + an ellipsis
const BADCH=/[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200c\u200e\u200f\u2028-\u202f\u205f-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\uffff\ue000-\uf8ff]|\udb40[\udc00-\udfff]|[\udb80-\udbff][\udc00-\udfff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const EMOJI_J=/(?<!\p{Extended_Pictographic}\p{Emoji_Modifier}?\ufe0f?)\u200d|\u200d(?!\p{Extended_Pictographic})|(?<![\p{Extended_Pictographic}#*0-9])\ufe0f/gu;
// the list cleans the same few hundred names on every refresh: remembered (bounded) per (max, raw string)
const CTM=new Map(),cleanTextM=(s,max)=>{const k=max+'|'+s;let v=CTM.get(k);if(v===undefined){v=cleanText(s,max);if(CTM.size>=2048)CTM.clear();CTM.set(k,v)}return v};
const cleanText=(s,max)=>{s=String(s==null?'':s).slice(0,300).replace(BADCH,'').replace(EMOJI_J,'').replace(/(\p{M})(?!\u20e3)\p{M}+/gu,'$1').replace(/\s+/g,' ').trim();const a=Array.from(s);return a.length>max?a.slice(0,max).join('').replace(/\u200d$/,'').trimEnd()+'…':s};
/* room codes: 6 characters, the first names the mode (f free-for-all, d duel, s squads, t teams) so a code alone finds its room, then
   5 from an alphabet without look-alikes (the lobby shows codes in capitals, where O/0, I/1/L, Z/2, S/5, G/6 and B/8 read alike) */
const CODE_AB='abcdefghjkmnpqrstuvwxyz3479',CODE_PFX={ffa:'f',duel:'d',squads:'s',teams:'t'},PFX_MODE={f:'ffa',d:'duel',s:'squads',t:'teams'},GEN_RE=/^[fdst][abcdefghjkmnpqrstuvwxyz3479]{5}$/;
const rcode=mode=>{let s=CODE_PFX[mode]||'f';while(s.length<6){const a=new Uint8Array(8);crypto.getRandomValues(a);for(const b of a)if(b<243&&s.length<6)s+=CODE_AB[b%27]}return s};
// a typed code: a look-alike digit read off the screen (2 5 6 8) becomes the letter such a code really has (z s g b)
const codeNorm=v=>{if(v.length===6&&!GEN_RE.test(v)){const n=v.replace(/[2568]/g,c=>({2:'z',5:'s',6:'g',8:'b'})[c]);if(GEN_RE.test(n))return n}return v};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* ------------------------------------------------------------------------------------------------ module state */
let G=null,THREEok=typeof THREE!=='undefined';
const MP=WB.mp={live:false,hold:false,menu:false,noLook:false};
const M={lobby:null,lobbyState:'wait',naCode:'',connT0:0,reconn:false,everConn:false,discTO:0,lpS:'',lpT:0,lpNow:false,
  filter:ORDER.includes(lsGet('wb-mp-filter','all'))?lsGet('wb-mp-filter','all'):'all',joinMode:'ffa',codeIn:'',slSel:null,slT:0,slDirty:true,slCreate:null,rObs:new Map(),
  meta:null,metaProv:false,created:false,byCode:'',leaving:new Map(),
  room:null,roomName:'',joining:null,mode:'ffa',code:'public',name:cleanName(lsGet('wb-mp-name','PILOT-'+rid(4))),
  myId:null,j:0,joinT:0,lastPre:0,klog:[],hostSeenT:0,lastHitFlush:0,hitUrgent:false,peers:new Map(),order:[],hostId:null,ms:null,msT:0,msOff:0,myM:null,rq:[-1,0],bladeTo:new Map(),
  team:-2,deployedEp:0,dead:false,deadT:0,deathPos:null,killer:null,frozen:false,local:'none',endShownEp:0,xpEp:0,
  ev:[],evId:1+Math.floor(crand()*1000),lastSend:0,sendN:0,hitQ:new Map(),last:{},credit:null,frameCredit:null,
  stats:Object.assign({matches:0,wins:0,kills:0,deaths:0,best:0},lsGet('wb-mp-stats',{})),
  matchK:0,matchD:0,cpu:0,specIdx:0,specId:null,sbHeld:false,ovOn:false,lastLobbyDraw:0,menuOpenAt:0,wantLock:false};
if(M.filter!=='all')M.joinMode=M.filter;   // Join by code starts on the restored mode chip

/* ------------------------------------------------------------------------------------------------ styles */
const CSS=`
#menu.ov{display:block;padding:0;background:none;overflow:hidden;place-items:unset}
#menu.ov[hidden]{display:none}
#mm{position:absolute;inset:0;display:grid;grid-template-columns:minmax(300px,34vw) minmax(0,1fr)}
#mm::before{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,rgba(9,6,15,.95) 0,rgba(12,8,20,.84) 24%,rgba(14,10,24,.42) 46%,rgba(14,10,24,.06) 70%,transparent),linear-gradient(0deg,rgba(9,6,15,.75),transparent 34%),linear-gradient(180deg,rgba(9,6,15,.5),transparent 20%)}
#mmL{position:relative;display:flex;flex-direction:column;padding:clamp(20px,6vh,72px) 0 clamp(16px,4vh,44px) clamp(22px,3.6vw,72px);gap:clamp(8px,2.2vh,26px);min-height:0}
.mmLogo h1{font:italic 700 clamp(48px,6.6vw,118px)/.86 'Chakra Petch',sans-serif;letter-spacing:-.015em;margin:0;text-shadow:0 8px 50px rgba(0,0,0,.65)}
.mmLogo h1 span{color:var(--hot);text-shadow:0 0 38px rgba(255,74,46,.45)}
.mmTag{margin:10px 0 0;font-size:clamp(12px,1.05vw,15px);letter-spacing:.32em;text-transform:uppercase;color:var(--dim)}
#mmNav{display:flex;flex-direction:column;gap:clamp(0px,.6vh,6px);margin-top:clamp(6px,4vh,56px)}
.mmI{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:2.6em minmax(0,1fr);align-items:baseline;column-gap:6px;padding:clamp(6px,1.1vh,12px) 18px clamp(6px,1.1vh,12px) 16px;position:relative;
  transition:transform .22s cubic-bezier(.2,.9,.3,1.25),background .2s;border-radius:2px;max-width:470px}
.mmI i{font:700 12px 'Chakra Petch';font-style:normal;color:var(--hot);letter-spacing:.16em;opacity:.65;transition:opacity .2s}
.mmI b{font:italic 700 clamp(26px,3.1vw,50px)/1.02 'Chakra Petch',sans-serif;text-transform:uppercase;color:var(--ink);opacity:.58;transition:opacity .2s,color .2s,text-shadow .2s;white-space:nowrap}
.mmI small{grid-column:2;font-size:clamp(10px,.85vw,12px);letter-spacing:.2em;text-transform:uppercase;color:var(--dim);max-height:0;opacity:0;overflow:hidden;transition:max-height .25s,opacity .25s,margin .25s}
.mmI::before{content:'';position:absolute;left:0;top:14%;bottom:14%;width:3px;background:var(--hot);transform:scaleY(0);transform-origin:50% 50%;transition:transform .22s cubic-bezier(.2,.9,.3,1.2);box-shadow:0 0 14px var(--hot)}
.mmI::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,rgba(255,74,46,.16),transparent 70%);opacity:0;transition:opacity .2s;pointer-events:none}
.mmI:hover,.mmI:focus-visible,.mmI.on{transform:translateX(12px)}
.mmI:hover b,.mmI:focus-visible b{opacity:.92}.mmI:hover::after,.mmI:focus-visible::after{opacity:.6}
.mmI.on b{opacity:1;color:#fff;text-shadow:0 0 30px rgba(255,74,46,.5)}.mmI.on i{opacity:1}.mmI.on::before,.mmI:focus-visible::before{transform:scaleY(1)}.mmI.on::after{opacity:1}
.mmI.on small,.mmI:focus-visible small{max-height:2em;opacity:1;margin-top:2px}
.mmI:active{transform:translateX(16px) scale(.985)}
.mmI:focus-visible{outline:0}
#mmFoot{margin-top:auto;font-size:12px;color:var(--dim);max-width:420px;padding-right:20px}#mmFoot .note{margin:0;font-size:12px}
#mmFoot .mmKeys{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:8px;letter-spacing:.08em;text-transform:uppercase;font-size:11px}#mmFoot kbd{font:700 11px 'Chakra Petch';background:rgba(246,239,230,.1);padding:1px 6px;margin-right:5px;border-radius:2px}
#mmR{position:relative;display:flex;align-items:center;justify-content:center;padding:clamp(14px,4vh,64px) clamp(16px,4.5vw,88px) clamp(14px,4vh,64px) clamp(8px,2vw,32px);min-height:0}
.mmP{display:none;width:min(820px,100%);max-height:100%;overflow:auto;background:linear-gradient(180deg,rgba(28,20,46,.8),rgba(17,12,29,.9));backdrop-filter:blur(16px) saturate(1.25);-webkit-backdrop-filter:blur(16px) saturate(1.25);
  border:1px solid rgba(246,239,230,.08);border-top:3px solid var(--hot);padding:clamp(16px,3vh,36px) clamp(18px,2.6vw,40px);box-shadow:0 40px 90px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.04);scrollbar-width:thin}
.mmP.on{display:block;animation:mmIn .42s cubic-bezier(.16,.9,.25,1) both}
@keyframes mmIn{from{opacity:0;transform:translateX(26px)}}
.mmH{display:flex;align-items:baseline;justify-content:space-between;gap:14px;flex-wrap:wrap;margin:0 0 clamp(10px,2vh,18px)}
.mmH h2{font:italic 700 clamp(28px,3vw,44px)/1 'Chakra Petch',sans-serif;margin:0;text-transform:uppercase}
.mmH .kick{font-size:12px;letter-spacing:.24em;text-transform:uppercase;color:var(--hot);font-weight:700}
.mmP .sub{margin:0 0 clamp(10px,2vh,20px);font-size:clamp(14px,1.15vw,16px)}
.mmP .mgrid{margin-bottom:clamp(12px,2.2vh,22px)}
.mmP .btns{align-items:center}
.mmP button:not(.x):not(.kc):not(.sw),.ov .card button{transition:transform .16s cubic-bezier(.2,.9,.3,1.3),background .15s,box-shadow .15s,filter .15s,color .15s}
.mmP button:not(.x):not([disabled]):hover,.ov .card button:hover{transform:skewX(-10deg) translateY(-2px);box-shadow:0 8px 22px rgba(255,74,46,.25)}
.mmP button:not(.x):not([disabled]):active,.ov .card button:active{transform:skewX(-10deg) translateY(1px) scale(.98)}
.mmP button[disabled]{opacity:.38;cursor:default;filter:saturate(.4)}.mmP button.ghost[disabled]{opacity:.24}.mmP input[disabled]{opacity:.35;cursor:default}
#play{min-width:200px}
@keyframes mmPulse{50%{opacity:.35}}
.mmMsg{font-size:14px;color:var(--dim);margin:12px 0 0;min-height:1.45em}.mmMsg.warn{color:#ffb070}
/* server browser */
.mmP.slP{width:min(1120px,100%);height:min(840px,100%);max-height:none;flex-direction:column;overflow:hidden;position:relative}
.mmP.slP.on{display:flex}
.slTop{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px 18px;flex-wrap:wrap;margin:0 0 clamp(12px,2.2vh,22px)}
.slTop h2{font:italic 700 clamp(28px,3vw,44px)/1 'Chakra Petch',sans-serif;margin:0;text-transform:uppercase}
.slOn{display:inline-flex;align-items:center;gap:10px;height:34px;padding:0 16px;box-sizing:border-box;background:rgba(10,7,18,.62);border:1px solid rgba(246,239,230,.1);transform:skewX(-12deg);font:700 12px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim);white-space:nowrap}
.slOn b,.slOn span{display:inline-block;transform:skewX(12deg)}.slOn b{color:var(--ink);font-size:17px;letter-spacing:.02em;font-variant-numeric:tabular-nums}.slOn b:empty{display:none}
.slOn i{flex:none;width:8px;height:8px;border-radius:50%;background:#7dff8a;box-shadow:0 0 10px #7dff8a;animation:mmPulse 1.6s infinite}
.slOn.wait i{width:12px;height:12px;box-sizing:border-box;background:none;border:2px solid rgba(246,239,230,.2);border-top-color:var(--hot);box-shadow:none;animation:slSpin .8s linear infinite}
.slOn.warn{color:#ffb070;border-color:rgba(255,176,112,.35)}.slOn.warn i{background:#ffb070;box-shadow:0 0 10px #ffb070;animation:mmPulse .7s infinite}
.slOn.na{color:#ffb070}.slOn.na i{background:#ffb070;box-shadow:none;animation:none}
@keyframes slSpin{to{transform:rotate(360deg)}}
.slBar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px 20px;flex-wrap:wrap;margin:0 0 14px}
.slChips{display:flex;border:1px solid rgba(246,239,230,.14);background:rgba(10,7,18,.55);transform:skewX(-12deg)}
.slChip{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:baseline;gap:8px;padding:9px clamp(12px,1.2vw,19px);font:700 13px/1 'Chakra Petch';letter-spacing:.16em;text-transform:uppercase;color:var(--dim);transition:background .15s,color .15s;position:relative}
.slChip+.slChip{border-left:1px solid rgba(246,239,230,.08)}
.slChip span,.slChip small{display:inline-block;transform:skewX(12deg)}
.slChip small{font-size:12px;letter-spacing:.02em;color:rgba(246,239,230,.66);font-variant-numeric:tabular-nums;min-width:.7em}
.slChip:hover{color:var(--ink);background:rgba(246,239,230,.07)}
.slChip.on{background:var(--hot);color:#1c1530}.slChip.on small{color:#1c1530;opacity:.82}
.slChip:focus-visible{outline:2px solid var(--ink);outline-offset:2px;z-index:1}
.slCs{display:flex;align-items:center;gap:12px;font:700 11px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim)}
.slCs input,.slCode input,.slF input{font:700 16px 'Chakra Petch';color:var(--ink);background:rgba(10,7,18,.72);border:1px solid rgba(246,239,230,.18);padding:0 12px;height:38px;box-sizing:border-box;border-radius:0;outline:0;letter-spacing:.06em;transition:border-color .15s,box-shadow .15s}
.slCs input{width:12.5em}
.slCs input:focus,.slCode input:focus,.slF input:focus{border-color:var(--hot);box-shadow:0 0 0 3px rgba(255,74,46,.18)}
.slCode input::placeholder,.slF input::placeholder{color:rgba(246,239,230,.3);letter-spacing:.1em}
.slTbl{flex:1 1 auto;min-height:0;position:relative;display:flex;flex-direction:column;border:1px solid rgba(246,239,230,.08);background:linear-gradient(180deg,rgba(10,7,18,.4),rgba(10,7,18,.62))}
.slHd,.slRow,.slSk{display:grid;grid-template-columns:minmax(0,1fr) 60px 120px minmax(150px,212px) 112px;align-items:center;column-gap:18px;padding:0 16px 0 20px}
.slHd{flex:none;height:34px;overflow:hidden;scrollbar-gutter:stable;scrollbar-width:thin;font:700 11px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:rgba(246,239,230,.42);border-bottom:1px solid rgba(246,239,230,.1);background:rgba(10,7,18,.35)}
.slList{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;position:relative;scrollbar-width:thin;scrollbar-color:rgba(246,239,230,.22) transparent;overscroll-behavior:contain}
.slRow{position:relative;height:58px;box-sizing:border-box;cursor:pointer;border-bottom:1px solid rgba(246,239,230,.055);outline:0;transition:background .15s;contain:layout paint;user-select:none;-webkit-user-select:none}
.slRow::before{content:'';position:absolute;left:0;top:9px;bottom:9px;width:3px;background:var(--hot);box-shadow:0 0 12px var(--hot);transform:scaleY(0);transition:transform .2s cubic-bezier(.2,.9,.3,1.2)}
.slRow:hover{background:rgba(246,239,230,.045)}
.slRow.sel{background:linear-gradient(90deg,rgba(255,74,46,.2),rgba(255,74,46,.03) 78%)}
.slRow.sel::before,.slRow:focus-visible::before{transform:scaleY(1)}
.slRow:focus-visible{background:linear-gradient(90deg,rgba(255,74,46,.27),rgba(255,74,46,.05) 78%);box-shadow:inset 0 0 0 1px rgba(255,74,46,.4)}
.slRow.new{animation:slIn .38s cubic-bezier(.16,.9,.25,1) both}
@keyframes slIn{from{opacity:0;transform:translateX(16px)}}
.slN{min-width:0;display:flex;flex-direction:column;justify-content:center;gap:3px;overflow:hidden;height:100%}
.slN .t{display:flex;align-items:center;gap:10px;min-width:0}
.slN .nm{font:700 17px/1.2 'Chakra Petch';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;max-height:1.25em}
.slN .ofc{display:inline-block;margin-right:9px;font:700 9.5px/1.5 'Chakra Petch';letter-spacing:.16em;text-transform:uppercase;color:#7fe6ff;border:1px solid rgba(127,230,255,.42);padding:0 5px;transform:skewX(-12deg);vertical-align:1px}
.slN small{font-size:12.5px;line-height:1.3;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.03em;max-height:1.3em}
.slN small b{color:rgba(246,239,230,.88);font-weight:700;letter-spacing:.06em}
.slM em{font:italic 700 21px/1 'Chakra Petch';color:var(--hot)}
.slRow.empty .slM em,.slRow.empty .nm{opacity:.6}
.slPl{display:flex;flex-direction:column;gap:7px;min-width:0}
.slPl b{font:700 15px/1 'Chakra Petch';font-variant-numeric:tabular-nums;letter-spacing:.04em;white-space:nowrap}
.slPl b small{font-size:11px;color:#ffb02e;margin-left:7px;letter-spacing:.08em}
.slPl>i{display:block;height:4px;background:rgba(246,239,230,.1);transform:skewX(-20deg);overflow:hidden}
.slPl>i>i{display:block;height:100%;background:#7fe6ff;box-shadow:0 0 8px rgba(127,230,255,.55);transform-origin:0 50%;transition:transform .45s cubic-bezier(.2,.8,.2,1)}
.slPl.full>i>i{background:var(--hot);box-shadow:0 0 8px rgba(255,74,46,.6)}
.slS{display:flex;flex-direction:column;gap:4px;min-width:0;overflow:hidden}
.slS .st{font:700 12px/1.1 'Chakra Petch';letter-spacing:.16em;text-transform:uppercase;display:flex;align-items:center;gap:8px;white-space:nowrap}
.slS .st::before{content:'';flex:none;width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.slS .st.lobby{color:#7dff8a}.slS .st.wait{color:#7fe6ff}.slS .st.count{color:#ffb02e}.slS .st.live{color:var(--hot)}.slS .st.end{color:#b48cff}
.slS .st.empty{color:rgba(246,239,230,.4)}.slS .st.empty::before{box-shadow:none;background:none;border:1.5px solid currentColor;box-sizing:border-box}
.slS .st.count::before,.slS .st.live::before{animation:mmPulse 1.2s infinite}
.slS small{font-size:12.5px;color:var(--dim);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.03em;min-height:1.2em}
.slJ{display:flex;justify-content:flex-end}
.mmP .slJ button{font-size:15px;padding:0;width:100px;min-height:34px;height:34px}
.slRow:not(:hover):not(.sel):not(:focus-visible) .slJ button{background:transparent;color:var(--ink);box-shadow:inset 0 0 0 1px rgba(246,239,230,.26)}
.mmP .slJ button.spec{background:transparent;color:#ffb02e;box-shadow:inset 0 0 0 1px rgba(255,176,46,.6)}.mmP .slJ button.spec:hover{background:rgba(255,176,46,.12)}
.mmP .slJ button.jn,.slRow:not(:hover):not(.sel):not(:focus-visible) .slJ button.jn{background:rgba(255,74,46,.16);color:var(--ink);box-shadow:inset 0 0 0 1px var(--hot);animation:mmPulse 1.1s infinite}
.slSk{height:58px;border-bottom:1px solid rgba(246,239,230,.04)}
.slSk i{display:block;height:11px;background:linear-gradient(90deg,rgba(246,239,230,.04),rgba(246,239,230,.11),rgba(246,239,230,.04));background-size:200% 100%;animation:slShim 1.5s linear infinite;transform:skewX(-14deg)}
.slSk i+i{margin-top:8px;height:8px;opacity:.6}
@keyframes slShim{from{background-position:120% 0}to{background-position:-80% 0}}
.slConn{position:absolute;left:0;right:0;top:34px;bottom:0;display:grid;place-items:center;align-content:center;gap:0;text-align:center;pointer-events:none;padding:20px;background:radial-gradient(ellipse at 50% 50%,rgba(14,10,24,.86),rgba(14,10,24,.35) 72%)}
.slConn b{display:block;font:italic 700 clamp(20px,2vw,28px)/1.1 'Chakra Petch';text-transform:uppercase}
.slConn span{display:block;margin-top:8px;font-size:14px;color:var(--dim);max-width:34em}
.slConn button{pointer-events:auto;margin-top:14px;font-size:16px;padding:8px 26px;min-height:40px}
.slSpin{width:30px;height:30px;margin:0 auto 14px;box-sizing:border-box;border:3px solid rgba(246,239,230,.12);border-top-color:var(--hot);border-right-color:var(--hot);border-radius:50%;animation:slSpin .9s linear infinite}
.slAct{flex:none;display:flex;align-items:center;gap:12px 14px;flex-wrap:wrap;margin-top:16px}
.slAct .sp{flex:1 1 0;min-width:0}
.mmP .slAct>button{font-size:18px;padding:0 26px;min-height:44px;height:44px}
.slCode{display:flex;align-items:center;gap:10px}
.slCode>span{font:700 11px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim);white-space:nowrap}
.slCode input{width:13.6em;height:44px;letter-spacing:.06em;text-transform:uppercase}
.mmP .slCode button{font-size:16px;padding:0 18px;min-height:44px;height:44px}
.slToast{position:absolute;left:50%;top:0;z-index:4;max-width:calc(100% - 40px);height:34px;line-height:34px;box-sizing:border-box;padding:0 18px;background:rgba(14,10,24,.95);border-left:3px solid #7fe6ff;font:700 14px 'Chakra Petch';letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 12px 34px rgba(0,0,0,.55);opacity:0;transform:translate(-50%,-6px);transition:opacity .2s,transform .25s cubic-bezier(.2,.9,.3,1.2);pointer-events:none}
.slToast.on{opacity:1;transform:translate(-50%,0)}.slToast.warn{border-left-color:#ffb070;color:#ffd6b0}
.mmP .slCyc{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:0 12px;min-width:66px;font-style:normal}
.slCyc small{font:700 9px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim);display:block}.slCyc b{font:italic 700 16px/1 'Chakra Petch';color:var(--hot);display:block}
.mmP button.slCyc.auto,.mmP button.slCyc.auto:hover,.mmP button.slCyc.auto:active{transform:skewX(-10deg);cursor:default;background:rgba(127,230,255,.08);box-shadow:inset 0 0 0 2px rgba(127,230,255,.55)}
.slCyc.auto small{color:#7fe6ff}.slCyc.auto small::before{content:'';display:inline-block;width:5px;height:5px;margin:0 5px 1px 0;border-radius:50%;background:#7fe6ff;box-shadow:0 0 6px #7fe6ff}
.slNA{display:flex;flex-direction:column;gap:12px;padding:22px 24px 22px 26px;background:rgba(10,7,18,.6);border-left:3px solid #ffb070}
.slNA h3{margin:0;font:italic 700 clamp(22px,2.2vw,30px)/1.1 'Chakra Petch';text-transform:uppercase}
.slNA p{margin:0;font-size:15px;line-height:1.5;color:var(--dim)}
.slNA .btns{margin-top:4px}
.slModal{position:absolute;inset:0;z-index:3;display:grid;place-items:center;padding:16px;background:rgba(9,6,15,.7);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);animation:slFade .18s both}
@keyframes slFade{from{opacity:0}}
.slForm{width:min(580px,100%);max-height:100%;overflow:auto;box-sizing:border-box;display:flex;flex-direction:column;gap:clamp(12px,2vh,18px);background:linear-gradient(180deg,rgba(36,26,58,.97),rgba(17,12,29,.98));border:1px solid rgba(246,239,230,.08);border-top:3px solid var(--hot);padding:clamp(16px,3vh,28px) clamp(18px,2.4vw,32px);box-shadow:0 30px 90px rgba(0,0,0,.65);animation:mmIn2 .3s cubic-bezier(.16,.9,.25,1) both}
.slForm .mmH{margin:0}.slForm h3{margin:0;font:italic 700 clamp(24px,2.4vw,32px)/1 'Chakra Petch';text-transform:uppercase}
.slF{display:flex;flex-direction:column;gap:8px}
.slF>span{font:700 11px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim)}
.slF input{font-size:18px;height:44px;width:100%}
.slF .hint{margin:0;font-size:13px;color:var(--dim);min-height:1.4em}
.slSeg{display:flex;border:1px solid rgba(246,239,230,.16);background:rgba(10,7,18,.55);transform:skewX(-12deg)}
.slSeg button{all:unset;box-sizing:border-box;flex:1 1 0;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:9px 6px 8px;color:var(--dim);transition:background .15s,color .15s;text-align:center}
.slSeg button+button{border-left:1px solid rgba(246,239,230,.08)}
.slSeg button>*{transform:skewX(12deg)}
.slSeg em{font:italic 700 20px/1 'Chakra Petch'}.slSeg small{font:700 10px 'Chakra Petch';letter-spacing:.16em;text-transform:uppercase;opacity:.8}
.slSeg button:hover{background:rgba(246,239,230,.07);color:var(--ink)}
.slSeg button.on{background:var(--hot);color:#1c1530}
.slSeg button:focus-visible{outline:2px solid var(--ink);outline-offset:2px;z-index:1}
.slForm .btns{margin-top:2px}
.slErr{margin:0;padding:8px 12px;font-size:14px;line-height:1.4;color:#ffd6b0;background:rgba(255,176,112,.1);border-left:3px solid #ffb070}
.mmP button.busy{opacity:.6;cursor:progress;animation:mmPulse 1.1s infinite}
.lobCode{display:flex;align-items:center;gap:8px 16px;flex-wrap:wrap;margin:0 0 14px;padding:10px 14px 10px 16px;background:rgba(10,7,18,.55);border-left:3px solid #7fe6ff}
.lobCode small{font:700 11px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:var(--dim)}
.lobCode b{font:700 28px/1 'Chakra Petch';letter-spacing:.24em;color:#7fe6ff;text-transform:uppercase;font-variant-numeric:tabular-nums}
.lobCode span{font-size:14px;color:var(--dim)}
.lobHint{margin:-6px 0 14px;padding:8px 12px;font-size:14px;line-height:1.4;color:#ffd6b0;background:rgba(255,176,112,.08);border-left:3px solid #ffb070}
.lobCode.pub{border-left-color:#7dff8a}.lobCode.pub b{font-size:14px;letter-spacing:.16em;color:#7dff8a}
.mmP .lobCode button{font-size:14px;padding:0 16px;min-height:32px;height:32px;margin-left:auto}
.lob .lobH{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.lob .lobH b{font:italic 700 clamp(24px,2.6vw,36px)/1 'Chakra Petch';text-transform:uppercase}.lob .lobH span{color:var(--dim);font-size:13px;letter-spacing:.06em}
.lobPh{display:block;font:700 14px 'Chakra Petch';letter-spacing:.2em;text-transform:uppercase;color:#7dff8a;margin:-4px 0 12px}.lobPh.go{color:var(--hot);animation:mmPulse .8s infinite}
.lobT{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-bottom:12px}.lobT.one{grid-template-columns:minmax(0,1fr)}
.lteam{background:rgba(10,7,18,.55);border-top:3px solid var(--tc);padding:10px 12px}
.lteam h4{margin:0 0 8px;font:700 13px 'Chakra Petch';letter-spacing:.22em;text-transform:uppercase;color:var(--tc);display:flex;justify-content:space-between}
.lteam ol{list-style:none;margin:0;padding:0;display:grid;gap:4px}.lobT.one ol{grid-template-columns:repeat(2,minmax(0,1fr))}
.lteam li{display:flex;align-items:center;gap:8px;min-height:30px;padding:3px 10px;background:rgba(246,239,230,.04);font-weight:700;font-size:15px;transition:background .2s}
.lteam li.me{background:rgba(246,239,230,.1);box-shadow:inset 3px 0 0 var(--tc)}.lteam li.empty{color:rgba(246,239,230,.25);font-weight:500;font-style:italic}
.lteam li .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lteam li .tg{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
.lteam li .rd{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#7dff8a}.lteam li .nr{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:rgba(246,239,230,.35)}
.lspec{font-size:13px;color:var(--dim);margin:0 0 14px}
.lbtns{display:flex;gap:10px;flex-wrap:wrap}.lbtns button{padding:10px 20px;font-size:17px;min-height:44px}
.lbtns button.on{background:#7dff8a;color:#10301a}.lbtns button[disabled]{opacity:.45;cursor:default}
.mmStats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin:14px 0}
.mmStats div{background:rgba(10,7,18,.5);padding:10px 12px;display:flex;flex-direction:column;gap:2px}.mmStats small{font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--dim)}
.mmStats b{font:italic 700 28px/1.1 'Chakra Petch'}
.ov:not(#menu){background:radial-gradient(ellipse at 30% 40%,rgba(28,18,44,.55),rgba(10,7,16,.88));backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.ov:not(#menu) .card{background:linear-gradient(180deg,rgba(28,20,46,.86),rgba(17,12,29,.93));border:1px solid rgba(246,239,230,.08);border-top:3px solid var(--hot);box-shadow:0 40px 90px rgba(0,0,0,.55);animation:mmIn2 .35s cubic-bezier(.16,.9,.25,1) both}
@keyframes mmIn2{from{opacity:0;transform:translateY(18px) scale(.985)}}
#pause .card h1,#over .card h1{font-size:clamp(46px,7vw,84px);text-transform:uppercase;letter-spacing:-.01em}
#pause .card .sub{letter-spacing:.06em}
#mpov{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;display:none}
#mpui{position:fixed;inset:0;pointer-events:none;z-index:4;display:none;font-family:'Chakra Petch',sans-serif}
#mpui .top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;align-items:stretch;gap:0;filter:drop-shadow(0 4px 14px rgba(0,0,0,.6))}
#mpui .sc{min-width:clamp(84px,9vw,130px);padding:4px 16px 6px;background:rgba(14,10,24,.78);display:flex;flex-direction:column;align-items:center;transform:skewX(-12deg);border-bottom:3px solid var(--tc)}
#mpui .sc b{font:italic 700 clamp(26px,2.6vw,38px)/1 'Chakra Petch';color:var(--tc);transform:skewX(12deg)}#mpui .sc small{font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--dim);transform:skewX(12deg)}
#mpui .sc i{display:block;height:3px;background:var(--tc);margin-top:3px;align-self:stretch;transform-origin:0 50%;transition:transform .4s}
#mpui .clk{padding:6px 18px;background:rgba(246,239,230,.92);color:#140f1c;display:flex;flex-direction:column;align-items:center;justify-content:center;transform:skewX(-12deg);min-width:96px}
#mpui .clk b{font:700 24px/1 'Chakra Petch';transform:skewX(12deg);font-variant-numeric:tabular-nums}#mpui .clk small{font-size:10px;letter-spacing:.2em;text-transform:uppercase;transform:skewX(12deg);font-weight:700}
#mpui .clk.low{background:var(--hot)}
#mpui .cen{position:absolute;left:0;right:0;top:30%;text-align:center;text-shadow:0 0 3px #000,0 2px 14px #000}
#mpui .cen b{display:block;font:italic 700 clamp(30px,4.6vw,62px)/1.05 'Chakra Petch';text-transform:uppercase}#mpui .cen span{display:block;font-size:clamp(14px,1.3vw,18px);letter-spacing:.2em;text-transform:uppercase;color:var(--dim);margin-top:6px}
#mpui .cen.big b{font-size:clamp(70px,11vw,150px);color:#fff;-webkit-text-stroke:3px #140f1c;paint-order:stroke}
#mpui .hint{position:absolute;left:50%;bottom:110px;transform:translateX(-50%);font-weight:700;font-size:14px;letter-spacing:.16em;text-transform:uppercase;padding:6px 14px;background:rgba(14,10,24,.7);border-left:3px solid var(--hot)}
#mpui .spec{position:absolute;left:50%;bottom:28px;transform:translateX(-50%);font-weight:700;font-size:15px;letter-spacing:.14em;text-transform:uppercase;padding:8px 18px;background:rgba(14,10,24,.75);border-bottom:3px solid var(--tc,#fff);text-align:center}
#mpui .spec small{display:block;font-size:11px;color:var(--dim);letter-spacing:.2em;margin-top:2px}
#mpsb{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(720px,94vw);z-index:6;display:none;background:linear-gradient(180deg,rgba(28,20,46,.92),rgba(14,10,24,.95));border-top:3px solid var(--hot);padding:18px 22px;font-family:'Chakra Petch',sans-serif;box-shadow:0 30px 80px rgba(0,0,0,.6)}
#mpsb h3{margin:0 0 10px;font:italic 700 26px 'Chakra Petch';text-transform:uppercase;display:flex;justify-content:space-between;align-items:baseline}#mpsb h3 small{font-size:13px;color:var(--dim);font-style:normal;letter-spacing:.14em}
#mpsb table{width:100%;border-collapse:collapse;font-size:15px}#mpsb th{font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--dim);text-align:right;padding:4px 8px;font-weight:700}
#mpsb th:first-child,#mpsb td:first-child{text-align:left}#mpsb td{padding:6px 8px;text-align:right;border-top:1px solid rgba(246,239,230,.06);font-weight:700;font-variant-numeric:tabular-nums}
#mpsb tr.me td{background:rgba(246,239,230,.08)}#mpsb td .mpsw,#mpsbE td .mpsw{display:inline-block;width:8px;height:14px;margin-right:10px;vertical-align:-2px;transform:skewX(-14deg)}#mpsb tr.dead td{color:var(--dim)}
#mpsb .tsep td{border:0;padding:10px 8px 2px;font-size:12px;letter-spacing:.2em;text-transform:uppercase}
#mpend .card{width:min(820px,100%)}#mpend h1{font-size:clamp(44px,7vw,88px);text-transform:uppercase;margin:0}#mpend .mvp{display:flex;gap:16px;align-items:center;margin:10px 0 16px;padding:12px 16px;background:rgba(10,7,18,.55);border-left:3px solid var(--tc,#fff)}
#mpend .mvp small{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:var(--dim);display:block}#mpend .mvp b{font:italic 700 28px 'Chakra Petch'}
#mpend .bar{height:4px;background:rgba(246,239,230,.12);margin:12px 0 0;transform:none;border:0}#mpend .bar i{display:block;height:100%;background:var(--hot);width:0;transition:width 10s linear}
#mpend #mpsbE table{width:100%;border-collapse:collapse;font-size:15px}#mpend #mpsbE td,#mpend #mpsbE th{padding:5px 8px;text-align:right}#mpend #mpsbE td:first-child,#mpend #mpsbE th:first-child{text-align:left}
#mpend #mpsbE th{font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--dim)}#mpend #mpsbE tr.me td{background:rgba(246,239,230,.08)}
#feed .mpk{display:flex;gap:8px;align-items:center}#feed .mpk em{font-style:normal;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
@media(max-width:1600px){.slCode>span{display:none}}
@media(max-width:1440px){.slHd,.slRow,.slSk{grid-template-columns:minmax(0,1fr) 46px 100px minmax(128px,172px) 96px;column-gap:12px;padding:0 12px 0 16px}.mmP .slJ button{width:90px}.slCs input{width:10.5em}.mmP .slAct>button{padding:0 20px;font-size:17px}.slCode input{width:13em;letter-spacing:.03em;padding:0 10px}}
@media(max-width:900px){#mm{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}#mmL{padding:16px 18px 0}#mmNav{flex-direction:row;flex-wrap:wrap;margin-top:6px}.mmI{grid-template-columns:auto;padding:6px 10px}.mmI i,.mmI small{display:none}.mmI b{font-size:22px}#mmFoot{display:none}#mmR{padding:10px 14px 14px}
  .slHd,.slRow,.slSk{grid-template-columns:minmax(0,1fr) 40px 76px 84px;column-gap:8px;padding:0 8px 0 12px}.slHd span:nth-child(4),.slS,.slSk span:nth-child(4){display:none}.mmP .slJ button{width:80px}.slCode>span{display:none}}
@media(max-height:760px){.mmLogo h1{font-size:clamp(40px,5vw,72px)}.mmI b{font-size:clamp(22px,2.4vw,34px)}.mmP .keys{font-size:13px;gap:3px 12px}.mmP .sub{font-size:13px}.slRow,.slSk{height:52px}.slN .nm{font-size:16px}.slAct{margin-top:12px}.slBar{margin-bottom:10px}}
@media(max-height:620px){#mmNav{margin-top:4px}.mmTag{display:none}.mmP .mgrid{gap:14px}.mmP .keys{font-size:12px}}
`;

/* ------------------------------------------------------------------------------------------------ audio (menu + remote, spatialised) */
function msfx(n,v,r){if(!G)return;try{G.sfx(n,v,r)}catch(e){}}
const _sv=new THREE.Vector3();
function sfx3(name,pos,vol,rate,range){if(!G)return;const ac=G.ac,sb=G.sbuf,L=G.SFX[name];if(!ac||!L)return;const cam=G.camera;
  const d=pos.distanceTo(cam.position);range=range||90;if(d>range)return;const fall=Math.pow(1-d/range,2);if(fall<.01)return;
  const ok=L.filter(n=>sb[n]);if(!ok.length)return;
  _sv.copy(pos).sub(cam.position);const yaw=G.yaw,rx=Math.cos(yaw),rz=-Math.sin(yaw);const pan=cl((_sv.x*rx+_sv.z*rz)/(d||1),-1,1)*.85;
  try{const s=ac.createBufferSource(),g=ac.createGain();s.buffer=sb[ok[Math.floor(crand()*ok.length)]];s.playbackRate.value=(rate||1)*(.94+crand()*.12);g.gain.value=(vol||1)*fall*G.S.vol;
    let node=s.connect(g);if(ac.createStereoPanner){const p=ac.createStereoPanner();p.pan.value=pan;node=node.connect(p)}node.connect(ac.destination);s.start()}catch(e){}}

/* ------------------------------------------------------------------------------------------------ menu */
const UI={};
function buildMenu(){
  const $=G.$,menu=$('menu');if(!menu)return;
  const keylist=$('keylist'),prof=$('prof'),play=$('play'),opt1=$('opt1'),mnote=$('mnote'),sub=menu.querySelector('.sub');
  menu.textContent='';
  const mm=el('div');mm.id='mm';menu.appendChild(mm);
  const L=el('div');L.id='mmL';mm.appendChild(L);
  const logo=el('div','mmLogo');const h1=el('h1');h1.append('WIRE');const sp=el('span','', 'BURN');h1.appendChild(sp);logo.appendChild(h1);logo.appendChild(el('p','mmTag','Blade first · gun second · no speed cap'));L.appendChild(logo);
  const nav=el('nav');nav.id='mmNav';nav.setAttribute('aria-label','Main menu');L.appendChild(nav);
  const items=[['solo','01','Solo','Waves · score attack'],['mp','02','Multiplayer','FFA · 1v1 · 3v3 · 5v5'],['arm','03','Armory','Guns · mods · frame'],['set','04','Settings','Controls · look · graphics'],['prof','05','Profile','Level · stats']].filter(i=>i[0]!=='arm'||WB.armory);
  UI.nav={};for(const[id,n,t,s]of items){const b=el('button','mmI');b.dataset.p=id;b.appendChild(el('i','',n));b.appendChild(el('b','',t));b.appendChild(el('small','',s));nav.appendChild(b);UI.nav[id]=b;
    if(id==='arm')b.dataset.wb='armory';
    b.onclick=()=>{menuSound('sel');if(id==='set'){G.openSettings('menu');return}if(id==='arm'){try{WB.armory.open('P')}catch(e){}return}showPanel(id,true)};b.onmouseenter=()=>menuSound('hov');b.onfocus=()=>menuSound('hov')}
  const foot=el('div');foot.id='mmFoot';const ks=el('div','mmKeys');for(const[k,t]of[['↑↓','Navigate'],['Enter','Select'],['Esc','Back']]){const s=el('span');s.appendChild(el('kbd','',k));s.append(t);ks.appendChild(s)}
  foot.appendChild(ks);if(mnote){mnote.classList.add('note');foot.appendChild(mnote)}L.appendChild(foot);
  const Rr=el('div');Rr.id='mmR';mm.appendChild(Rr);
  // solo: everything the old menu had
  const ps=el('section','mmP');ps.dataset.p='solo';const hs=el('div','mmH');hs.appendChild(el('h2','','Solo'));hs.appendChild(el('span','kick','The waves'));ps.appendChild(hs);
  if(sub)ps.appendChild(sub);const mg=el('div','mgrid');if(keylist)mg.appendChild(keylist);if(prof)mg.appendChild(prof);ps.appendChild(mg);
  const bt=el('div','btns');if(play){bt.appendChild(play);play.addEventListener('click',()=>cancelJoin(true))}if(opt1)bt.appendChild(opt1);ps.appendChild(bt);Rr.appendChild(ps);   // (solo Play drops a pending join)
  // multiplayer
  const pm=el('section','mmP');pm.dataset.p='mp';Rr.appendChild(pm);UI.mp=pm;
  // profile
  const pp=el('section','mmP');pp.dataset.p='prof';Rr.appendChild(pp);UI.prof=pp;
  UI.panels={solo:ps,mp:pm,prof:pp};
  showPanel('solo',false);
  // menu keyboard: arrows move focus (nav column / panel column), Esc returns to the nav
  addEventListener('keydown',menuKeys,true);
  menu.addEventListener('pointerdown',()=>{try{G.initAudio();G.ac&&G.ac.resume()}catch(e){}},true);
}
let curPanel='solo';
function showPanel(id,focus){curPanel=id;for(const k in UI.panels){const on=k===id;UI.panels[k].classList.toggle('on',on)}for(const k in UI.nav)UI.nav[k].classList.toggle('on',k===id);
  if(id==='mp'){if(M.lazy===1){M.lazy=2;connectLobby()}renderMP()}if(id==='prof')renderProf();if(id==='solo'){try{G.renderProfile()}catch(e){}}
  if(focus){const P=UI.panels[id];const f=id==='mp'&&!M.room&&slRowEl(M.slSel)||P&&P.querySelector('button:not([disabled]),input:not([disabled])');if(f)setTimeout(()=>{f.focus({preventScroll:true});slReveal(f)},0)}}
let lastHov=0;
function menuSound(k){const t=performance.now();if(k==='hov'){if(t-lastHov<60)return;lastHov=t;msfx('marker',.22,1.7)}else if(k==='sel')msfx('sw',.45,1.15);else if(k==='back')msfx('sw',.35,.8);else if(k==='err')msfx('glitch',.35,1.2)}
function menuKeys(e){const menu=G.$('menu');if(!menu||menu.hidden)return;const set=G.$('settings');if(set&&!set.hidden)return;
  const a=document.activeElement,inInput=a&&a.tagName==='INPUT';
  if(curPanel==='mp'&&slKeys(e,a,inInput))return;
  if(e.key==='Escape'){if(a&&UI.panels[curPanel]&&UI.panels[curPanel].contains(a)){e.preventDefault();UI.nav[curPanel].focus();menuSound('back')}return}
  if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
  if(inInput&&(e.key==='ArrowLeft'||e.key==='ArrowRight'))return;
  const navIn=a&&a.classList&&a.classList.contains('mmI');
  if(navIn){const ids=Object.keys(UI.nav),i=ids.indexOf(a.dataset.p);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const j=(i+(e.key==='ArrowDown'?1:-1)+ids.length)%ids.length;UI.nav[ids[j]].focus();if(ids[j]!=='set')showPanel(ids[j],false)}
    else if(e.key==='ArrowRight'){e.preventDefault();if(a.dataset.p==='set')return;showPanel(a.dataset.p,true)}return}
  const P=UI.panels[curPanel];if(P&&a&&P.contains(a)){const L=[...P.querySelectorAll('button:not([disabled]),input:not([disabled]),[tabindex="0"]')].filter(x=>x.offsetParent&&x.tabIndex>=0);const i=L.indexOf(a);
    if(e.key==='ArrowLeft'&&!inInput&&i<=0){e.preventDefault();UI.nav[curPanel].focus();return}
    e.preventDefault();const j=cl(i+(e.key==='ArrowDown'||e.key==='ArrowRight'?1:-1),0,L.length-1);if(L[j]){L[j].focus();menuSound('hov')}return}
  if(!a||a===document.body){e.preventDefault();UI.nav[curPanel].focus()}}
/* server browser keys: the toolbar (mode chips, callsign), the room list (Up/Down, Home/End, PgUp/PgDn, Enter joins, Space selects) and
   the action bar form a column; Left/Right move along a row, Left from the first item returns to the nav. The create-room dialog
   keeps focus inside itself (Esc closes it). Returns true when the key was handled here. */
function slKeys(e,a,inInput){const P=UI.mp,k=e.key;if(!P||M.room)return false;
  const md=P.querySelector('.slModal');
  if(md){if(k==='Escape'){e.preventDefault();e.stopPropagation();closeCreate();menuSound('back');return true}
    if(!md.contains(a)){if(k.startsWith('Arrow')||k==='Tab'||k==='Enter'){e.preventDefault();const f=md.querySelector('input');if(f)f.focus()}return true}
    if(k==='Tab'){const fs=[...md.querySelectorAll('input,button')].filter(x=>!x.disabled&&x.tabIndex>=0);const i=fs.indexOf(a);if((e.shiftKey&&i<=0)||(!e.shiftKey&&i===fs.length-1)){e.preventDefault();fs[e.shiftKey?fs.length-1:0].focus()}return true}
    if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(k))return false;
    const groups=[...md.querySelectorAll('.slF input,.slSeg,.slForm .btns')],gi=groups.findIndex(g=>g===a||g.contains(a));
    if(k==='ArrowLeft'||k==='ArrowRight'){if(inInput)return true;e.preventDefault();const g=groups[gi];if(!g||g===a)return true;const bs=[...g.querySelectorAll('button')].filter(x=>!x.disabled);
      const j=cl(bs.indexOf(a)+(k==='ArrowRight'?1:-1),0,bs.length-1);if(bs[j]&&bs[j]!==a){bs[j].focus();if(g.classList.contains('slSeg'))bs[j].click();else menuSound('hov')}return true}
    e.preventDefault();const g=groups[cl(gi+(k==='ArrowDown'?1:-1),0,groups.length-1)];if(g&&!(g===a||g.contains(a))){const f=g.tagName==='INPUT'?g:g.querySelector('button.on')||g.querySelector('button:not([disabled])');if(f){f.focus();menuSound('hov')}}return true}
  if(!a||!P.contains(a)||!UI.slList||M.lobbyState!=='ok')return false;
  const rows=()=>[...UI.slList.children].filter(x=>x.classList.contains('slRow'));
  const bar=[...P.querySelectorAll('.slChip,.slCs input')],act=[...P.querySelectorAll('.slAct button,.slAct input')].filter(x=>!x.disabled);
  const toList=()=>{const r=slRowEl(M.slSel)||rows()[0];if(r){slSelect(r.dataset.key,true);menuSound('hov')}};
  if(a.classList.contains('slRow')){const L=rows(),i=L.indexOf(a);
    if(k==='Enter'){e.preventDefault();slJoinKey(a.dataset.key);return true}
    if(k===' '){e.preventDefault();slSelect(a.dataset.key,true);return true}
    const mv={ArrowDown:1,ArrowUp:-1,PageDown:5,PageUp:-5}[k];
    if(mv!=null||k==='Home'||k==='End'){e.preventDefault();let j=k==='Home'?0:k==='End'?L.length-1:i+mv;
      if(j<0){if(i>0)j=0;else{const c=UI.slChips&&UI.slChips[M.filter];if(c){c.b.focus();menuSound('hov')}return true}}
      if(j>=L.length){if(i<L.length-1)j=L.length-1;else{if(act[0]){act[0].focus();menuSound('hov')}return true}}
      slSelect(L[j].dataset.key,true);menuSound('hov');return true}
    if(k==='ArrowLeft'){e.preventDefault();UI.nav.mp.focus();menuSound('back');return true}
    if(k==='ArrowRight'){e.preventDefault();return true}
    return false}
  const inBar=bar.includes(a),inAct=act.includes(a);if(!inBar&&!inAct)return false;
  if(k==='ArrowDown'&&inBar||k==='ArrowUp'&&inAct){e.preventDefault();toList();return true}
  if(k==='ArrowUp'||k==='ArrowDown'){e.preventDefault();return true}
  if(k!=='ArrowLeft'&&k!=='ArrowRight')return false;
  if(inInput)return true;   // caret
  e.preventDefault();const L=inBar?bar:act,i=L.indexOf(a),j=i+(k==='ArrowRight'?1:-1);
  if(j<0){UI.nav.mp.focus();menuSound('back');return true}
  const n=L[Math.min(j,L.length-1)];if(n&&n!==a){n.focus();if(n.classList.contains('slChip'))n.click();else menuSound('hov')}return true}

function renderProf(){const p=UI.prof;if(!p)return;p.textContent='';const m=G.meta,st=M.stats;
  const h=el('div','mmH');h.appendChild(el('h2','','Profile'));h.appendChild(el('span','kick',M.name));p.appendChild(h);
  const lv=el('div','lvrow');lv.appendChild(el('b','','Level '+m.level));lv.appendChild(el('span','',m.xp+' / '+G.xpFor(m.level)+' XP'));p.appendChild(lv);
  const xb=el('div','xpb');const xi=el('i');xi.style.width=(m.xp/G.xpFor(m.level)*100)+'%';xb.appendChild(xi);p.appendChild(xb);
  const mk=(t,rows)=>{p.appendChild(el('h3','',t));const g=el('div','mmStats');for(const[k,v]of rows){const d=el('div');d.appendChild(el('small','',k));d.appendChild(el('b','',String(v)));g.appendChild(d)}p.appendChild(g)};
  mk('Solo',[['Runs',m.runs||0],['Best score',(m.bestScore||0).toLocaleString()],['Best wave',m.bestWave||0]]);
  mk('Multiplayer',[['Matches',st.matches],['Wins',st.wins],['Eliminations',st.kills],['Deaths',st.deaths],['K/D',(st.kills/Math.max(1,st.deaths)).toFixed(2)],['Best match',st.best+' kills']]);
  const n=el('p','note','Level and XP are shared by solo runs and multiplayer matches.');p.appendChild(n)}

/* multiplayer panel: the server browser (or its connecting / unavailable states); the lobby once in a room.
   Every rebuild keeps keyboard focus on the equivalent control (data-k). */
function refreshMP(){if(curPanel==='mp'&&UI.mp)renderMP()}
function renderMP(){const p=UI.mp;if(!p)return;const a=document.activeElement,fk=a&&p.contains(a)&&a.dataset?a.dataset.k:null,
    sel=fk&&a.tagName==='INPUT'?[a.selectionStart,a.selectionEnd,a.selectionDirection]:null;   // and the caret where it was in a text field
  p.textContent='';p.classList.remove('slP');UI.slList=null;UI.slConn=null;UI.slOn=null;UI.lobPh=null;UI.lobHint=null;UI.mpMsg=null;UI.sa=null;UI.cr=null;
  if(M.room)renderLobby();else renderBrowser();
  if(UI.slList&&UI.slScroll)UI.slList.scrollTop=UI.slScroll;   // the list keeps its scroll position across rebuilds and room visits
  if(fk){for(const x of p.querySelectorAll('[data-k]'))if(x.dataset.k===fk){if(!x.disabled){x.focus({preventScroll:true});slReveal(x);if(sel&&x.tagName==='INPUT'&&sel[0]!=null)try{x.setSelectionRange(sel[0],sel[1],sel[2]||'none')}catch(e){}}break}}}
/* multiplayer unavailable: the single-viewer page. The room contract leaves access messaging to the surrounding app, so for null
   and the terminal codes this says only that multiplayer isn't available and solo is ready (the code stays out of sight, in
   data-reason, for debugging). Only a copy that runs outside claude.ai (no runtime at all) gets the one fact that explains it. */
function renderNA(p){const off=M.naCode==='no_runtime';
  const d=el('div','slNA');d.dataset.reason=M.naCode||'unavailable';d.appendChild(el('h3','','Multiplayer isn\'t available here'));
  d.appendChild(el('p','',off?'This copy of the game isn\'t running on claude.ai, where the rooms are. Solo is ready.':'Solo is ready.'));
  const bt=el('div','btns');const s=el('button','','Play solo');s.dataset.k='solo';s.onclick=()=>{menuSound('sel');showPanel('solo',true)};
  const r=el('button','ghost','Retry');r.dataset.k='retry';r.onclick=()=>{menuSound('sel');try{location.reload()}catch(e){}};bt.append(s,r);d.appendChild(bt);p.appendChild(d)}
function renderBrowser(){const p=UI.mp,ok=M.lobbyState==='ok';
  const top=el('div','slTop');top.appendChild(el('h2','','Multiplayer'));const on=el('div','slOn');on.append(el('i'),el('b'),el('span'));UI.slOn=on;top.appendChild(on);p.appendChild(top);
  if(M.lobbyState==='none'){renderNA(p);slHead(null);return}
  p.classList.add('slP');
  // toolbar: mode filter + callsign
  const bar=el('div','slBar');const chips=el('div','slChips');chips.setAttribute('role','tablist');chips.setAttribute('aria-label','Mode filter');UI.slChips={};
  for(const id of['all',...ORDER]){const b=el('button','slChip x'+(M.filter===id?' on':''));b.type='button';b.dataset.k='chip:'+id;b.setAttribute('role','tab');b.setAttribute('aria-selected',String(M.filter===id));
    b.title=id==='all'?'All modes':MODES[id].name;b.appendChild(el('span','',id==='all'?'All':MODES[id].tag));const n=el('small','','');b.appendChild(n);UI.slChips[id]={b,n};
    b.onclick=()=>{if(M.filter!==id)menuSound('sel');slFilter(id)};b.onmouseenter=()=>menuSound('hov');chips.appendChild(b)}
  bar.appendChild(chips);
  const cs=el('label','slCs');cs.appendChild(el('span','','Callsign'));const ni=el('input');ni.value=M.name;ni.maxLength=16;ni.spellcheck=false;ni.autocomplete='off';ni.dataset.k='name';
  ni.oninput=()=>{const v=ni.value.replace(NAME_RE,'').slice(0,16);if(v!==ni.value)ni.value=v;M.name=cleanName(v);lsSet('wb-mp-name',M.name);M.lpNow=true};
  ni.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const r=slRowEl(M.slSel);if(r)slSelect(r.dataset.key,true)}};cs.appendChild(ni);bar.appendChild(cs);p.appendChild(bar);
  // room table
  const tb=el('div','slTbl');const hd=el('div','slHd');hd.setAttribute('aria-hidden','true');for(const s of['Room','Mode','Pilots','Status',''])hd.appendChild(el('span','',s));tb.appendChild(hd);
  const L=el('div','slList');L.setAttribute('role','listbox');L.setAttribute('aria-label','Rooms');tb.appendChild(L);p.appendChild(tb);
  UI.slList=L;UI.slRows=new Map();UI.slOrder=null;UI.slTouch=0;
  // rows keep their order while the pointer is moving over the list or keys move through it (3 s after the last touch)
  const touch=()=>{UI.slTouch=performance.now()};L.addEventListener('mousemove',touch,{passive:true});L.addEventListener('wheel',touch,{passive:true});L.addEventListener('keydown',touch);L.onmouseleave=()=>{UI.slTouch=0;M.slDirty=true};
  L.addEventListener('scroll',()=>{UI.slScroll=L.scrollTop},{passive:true});   // (read here: a hidden panel's list reads 0)
  if(!ok){for(let i=0;i<8;i++){const s=el('div','slSk');for(let k=0;k<5;k++){const c=el('span'),w=[[58,34],[70],[64,88],[72,50],[100]][k];for(const x of w){const b=el('i');b.style.width=Math.max(20,x-(i*7+k*13)%22)+'%';c.appendChild(b)}s.appendChild(c)}L.appendChild(s)}
    const cn=el('div','slConn');cn.setAttribute('role','status');tb.appendChild(cn);UI.slConn=cn;slConnText()}
  const toast=el('div','slToast');toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');tb.appendChild(toast);UI.mpMsg=toast;
  if(M.joining&&!M.joining.created)slMsg('Joining '+M.joining.label+'…',false,true);
  // actions: quick play (Cancel join while a join is on its way), create, join by code (our codes and listed rooms set the mode themselves)
  const act=el('div','slAct');
  const qp=el('button','','Quick play');qp.dataset.k='qp';qp.onclick=()=>{if(M.joining){menuSound('back');cancelJoin(false)}else{menuSound('sel');quickPlay()}};
  const cr=el('button','ghost','Create room');cr.dataset.k='create';cr.onclick=()=>{menuSound('sel');openCreate()};
  act.append(qp,cr,el('div','sp'));
  const jc=el('div','slCode');jc.appendChild(el('span','','Join by code'));const ci=el('input');ci.placeholder='Room code';ci.maxLength=16;ci.spellcheck=false;ci.autocomplete='off';ci.dataset.k='code';ci.value=M.codeIn;ci.setAttribute('aria-label','Room code');
  const cy=el('button','ghost slCyc');cy.dataset.k='jmode';const cys=el('small','','Mode'),cyb=el('b','',MODES[M.joinMode].tag);cy.append(cys,cyb);
  cy.onclick=()=>{if(cy.getAttribute('aria-disabled')==='true')return;M.joinMode=ORDER[(ORDER.indexOf(M.joinMode)+1)%ORDER.length];slActSync();menuSound('hov')};   // (locked while the code sets the mode)
  const jb=el('button','ghost','Join');jb.dataset.k='jbtn';
  ci.oninput=()=>{const v=ci.value.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,16);if(v!==ci.value)ci.value=v;M.codeIn=v;slActSync()};
  ci.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(!jb.disabled)jb.click()}};
  jb.onclick=()=>{if(!CODE_RE.test(M.codeIn)||M.joining)return;menuSound('sel');joinCode(M.codeIn)};
  jc.append(ci,cy,jb);act.appendChild(jc);p.appendChild(act);UI.sa={act,qp,cr,ci,cy,cys,cyb,jb};slActSync();
  if(M.slCreate)renderCreate();
  if(ok)slRender(true);else slHead(null)}
/* Join by code: a code that a listed room has, or one of ours (its first letter names the mode), sets the mode by itself; any other
   code uses the Mode toggle. Returns {mode, code, src: 'list' | 'code' | ''}. */
function codeInfo(v){let best=null;const D=UI.slD;
  if(D&&v&&v!=='public')for(const R of D.rooms)if(R.c===v&&R.n&&(!best||R.n>best.n))best=R;
  if(best)return{mode:best.m,code:v,src:'list',R:best};
  const n=codeNorm(v);if(GEN_RE.test(n))return{mode:PFX_MODE[n[0]],code:n,src:'code'};
  return{mode:M.joinMode,code:v,src:''}}
function joinCode(v){const inf=codeInfo(v);if(inf.src==='list')return joinRoom(inf.mode,inf.code,{nm:inf.R.name,pv:0,prov:1});
  return joinRoom(inf.mode,inf.code,{prov:1,pv:1,byCode:inf.src||'mode'})}
// the action bar follows the connection, a pending join (Quick play turns into Cancel join) and the typed code
function slActSync(){const A=UI.sa;if(!A||!A.qp.isConnected)return;const ok=M.lobbyState==='ok',J=M.joining,fa=document.activeElement,had=!!fa&&A.act.contains(fa);
  const qt=J?'Cancel join':'Quick play';if(A.qp.textContent!==qt)A.qp.textContent=qt;A.qp.classList.toggle('ghost',!!J);A.qp.disabled=!ok;
  A.qp.title=J?'Stop joining '+J.label:M.filter==='all'?'Join the open room closest to starting, any mode':'Join the best open '+MODES[M.filter].name+' room';
  A.cr.disabled=!ok||!!J;A.ci.disabled=!ok||!!J;
  const inf=codeInfo(M.codeIn),md=MODES[inf.mode],cs=inf.src?'Auto':'Mode';if(A.cyb.textContent!==md.tag)A.cyb.textContent=md.tag;if(A.cys.textContent!==cs)A.cys.textContent=cs;
  A.cy.disabled=!ok||!!J;const au=!!inf.src;A.cy.classList.toggle('auto',au);if(A.cy.getAttribute('aria-disabled')!==String(au))A.cy.setAttribute('aria-disabled',String(au));A.cy.title=inf.src==='list'?'A listed '+md.name+' room has this code':inf.src==='code'?'This code is a '+md.name+' room':'Mode of the room (click to change)';
  A.cy.setAttribute('aria-label','Mode '+md.name+(inf.src?', set by the code':''));
  A.jb.disabled=!ok||!!J||!CODE_RE.test(M.codeIn);
  if(had&&fa.disabled&&!A.qp.disabled)A.qp.focus({preventScroll:true})}   // the focused control just switched off (a join started): Cancel join takes the keyboard
function slJoinUI(){slActSync();if(!M.room&&UI.slList&&UI.slList.isConnected&&M.lobbyState==='ok')slRender(false)}
// toast at the bottom of the list; `sticky` stays until replaced (the "Joining …" line lasts as long as the join)
let toastTO=0;function slMsg(t,warn,sticky){const m=UI.mpMsg;if(!m)return;m.textContent=t||'';m.classList.toggle('warn',!!warn);m.classList.toggle('on',!!t);clearTimeout(toastTO);if(t&&!sticky)toastTO=setTimeout(()=>{m.classList.remove('on')},warn?7000:4000)}
// "Connecting" overlay text: honest about long waits (use('room') can take a minute); Retry (reload) after 90 s, still waiting meanwhile
function slConnText(){const c=UI.slConn;if(!c||!c.isConnected||M.lobbyState==='ok'||M.lobbyState==='none')return;const dt=Date.now()-M.connT0;
  c.textContent='';c.appendChild(el('div','slSpin'));c.appendChild(el('b','','Connecting to multiplayer…'));
  c.appendChild(el('span','',dt>90000?'No answer from the room service yet. It keeps trying in the background.':dt>20000?'Still connecting. The room service can take up to a minute to answer.':'Finding rooms. Solo is ready any time.'));
  if(dt>90000){const b=el('button','ghost','Retry');b.dataset.k='retry';b.onclick=()=>{try{location.reload()}catch(e){}};c.appendChild(b)}}
// header badge: live pilot count / connecting / reconnecting / offline
function slHead(D){const o=UI.slOn;if(!o)return;let cls='',num='',txt='';
  if(M.lobbyState==='none'){cls='na';txt='Unavailable'}else if(M.lobbyState!=='ok'){cls='wait';txt='Connecting…'}else if(M.reconn){cls='warn';txt='Reconnecting…'}
  else{const n=D?D.online:1;num=String(n);txt=n===1?'pilot online':'pilots online'}
  if(o.className!=='slOn '+cls){o.className='slOn '+cls;o.title=cls?'':'Everyone with the game open, in a room or not'}const b=o.children[1],s=o.children[2];if(b.textContent!==num)b.textContent=num;if(s.textContent!==txt)s.textContent=txt}
function slFilter(id){if(id!=='all'&&!ORDER.includes(id))id='all';M.filter=id;lsSet('wb-mp-filter',id);if(id!=='all')M.joinMode=id;slActSync();
  if(UI.slChips)for(const k in UI.slChips){const c=UI.slChips[k];c.b.classList.toggle('on',k===id);c.b.setAttribute('aria-selected',String(k===id))}
  UI.slOrder=null;slRender(false)}
const slRowEl=key=>{const u=key&&UI.slRows&&UI.slRows.get(key);return u&&u.row.isConnected?u.row:null};
// scroll the list (only the list) so a row is fully in view; anything that is not a row of the list is left alone
function slReveal(r){const L=UI.slList;if(!r||!L||!L.isConnected||r.parentNode!==L)return;const t=r.offsetTop,b=t+r.offsetHeight;
  if(t<L.scrollTop)L.scrollTop=t;else if(b>L.scrollTop+L.clientHeight)L.scrollTop=b-L.clientHeight}
function slSelect(key,focus){if(!UI.slRows||!UI.slRows.has(key))return;M.slSel=key;
  for(const[k,u]of UI.slRows){const on=k===key;if(u.row.classList.contains('sel')!==on){u.row.classList.toggle('sel',on);u.row.setAttribute('aria-selected',String(on))}if(u.row.tabIndex!==(on?0:-1))u.row.tabIndex=on?0:-1}
  const r=slRowEl(key);if(focus&&r){r.focus({preventScroll:true});slReveal(r)}}
function slJoinKey(key){const D=UI.slD,R=D&&D.rooms.find(r=>r.key===key);if(!R||M.joining)return;menuSound('sel');joinRoom(R.m,R.c,{nm:R.name,pv:0,prov:1})}

/* server list data, from the lobby presence of everyone with the game open (all of it untrusted: validated, clamped, text only).
   Rooms = (mode, code) pairs presented by at least one non-agent peer (private rooms are never presented) + the four official
   'public' rooms. Count = distinct peers presenting it. Summary = from the pilots that claim host (publish r): the earliest-joined one
   whose summary is still changing (a host beats every 2 s; a hidden / stalled tab stops, and its match has passed the host on), else
   the latest word; none = "Waiting", host = the first player's callsign. Order: joinable rooms first (waiting / in lobby / starting),
   then in a match, ending, full; then more pilots first, official before player-made, then mode and name; empty rooms last.
   Every room is returned (the mode filter and the row cap are the list's, see slCap). */
function slData(){const out={rooms:[],online:0,modeN:{ffa:0,duel:0,squads:0,teams:0},all:0};let ps=null;
  try{ps=M.lobby&&M.lobbyState==='ok'?M.lobby.peers():null}catch(e){ps=null}
  const map=new Map(),seen=new Set(),agg={ffa:0,duel:0,squads:0,teams:0},tn=now(),dn=Date.now(),obs=M.rObs,obs2=new Map();
  if(ps&&typeof ps.length==='number')for(let i=0;i<ps.length&&i<512;i++){const p=ps[i];try{
    if(!p||p.kind==='agent'||seen.has(p.peer))continue;const pr=p.presence;if(!pr||typeof pr!=='object'||pr.wb!==1)continue;seen.add(p.peer);out.online++;
    const m=pr.m,c=pr.c;if(typeof m!=='string'||!ORDER.includes(m)||pr.pv||typeof c!=='string'||!CODE_RE.test(c))continue;
    const key=m+'/'+c,off=c==='public';let R=map.get(key);if(!R){if(!off&&agg[m]>=SL_AGG)continue;if(!off)agg[m]++;R={key,m,c,off,pl:[],rs:[],hc:null};map.set(key,R)}
    const j=fin(pr.j)&&pr.j>tn-J_PAST&&pr.j<tn+J_FUTURE?pr.j:Infinity,id=String(p.peer),nm=cleanName(pr.n);R.pl.push({j,id,nm});
    const r=pr.r;if(r&&typeof r==='object'&&!Array.isArray(r)&&j<Infinity){
      // time since this summary last changed: when I see a new updatedAt (the platform's clock on this viewer, bumped only by a change)
      // I note when that change happened on my own steady clock, and count from there (so a wall-clock jump, or the dev harness's
      // virtual clock, does not age it)
      const u=fin(p.updatedAt)?p.updatedAt:0,o=obs.get(id),t0=o&&o.u===u?o.t:tn-(u?cl(dn-u,0,J_PAST):0);obs2.set(id,{u,t:t0});
      R.rs.push({j,id,nm,r,age:tn-t0})}
  }catch(e){}}
  M.rObs=obs2;
  out.online=Math.max(1,out.online);   // you are online (the platform's first answers can lag behind)
  for(const id of ORDER)if(!map.has(id+'/public'))map.set(id+'/public',{key:id+'/public',m:id,c:'public',off:true,pl:[],rs:[],hc:null});
  const PH=['lobby','count','live','end'],
    better=(a,b)=>{const fa=a.age<R_STALE,fb=b.age<R_STALE;if(fa!==fb)return fa;if(fa)return a.j<b.j||a.j===b.j&&a.id<b.id;return a.age<b.age};
  for(const R of map.values()){const mode=MODES[R.m];R.max=mode.slots*(mode.teams?2:1);R.n=R.pl.length;R.full=R.n>=R.max;
    R.pl.sort((a,b)=>a.j-b.j||(a.id<b.id?-1:a.id>b.id?1:0));
    for(const h of R.rs)if(!R.hc||better(h,R.hc))R.hc=h;
    const r=R.hc?R.hc.r:null,nm=r&&typeof r.nm==='string'?cleanTextM(r.nm.slice(0,300),ROOM_NAME):'';
    R.name=R.off?'Public · '+mode.name:nm||(R.pl[0]?cleanTextM(R.pl[0].nm+"'s room",ROOM_NAME):'Room '+R.c);
    R.host=R.hc?R.hc.nm:R.pl[0]?R.pl[0].nm:'';R.ph=R.n?'wait':'empty';R.tl=null;R.sc=null;R.ld='';
    if(R.n&&r){R.ph=PH.includes(r.ph)?r.ph:'lobby';
      if(R.ph!=='lobby'&&fin(r.tl))R.tl=Math.max(0,cl(r.tl,0,R.ph==='live'?DUR:R.ph==='count'?COUNT:ENDT)-R.hc.age/1000);   // the match clock runs on without its last word (a frozen host's too: the match carries on)
      if(Array.isArray(r.sc)){const a=fin(r.sc[0])?Math.round(cl(r.sc[0],0,mode.limit)):null,b=fin(r.sc[1])?Math.round(cl(r.sc[1],0,mode.limit)):0;if(a!=null)R.sc=mode.teams?[a,b]:[a]}
      if(!mode.teams&&typeof r.ld==='string')R.ld=cleanName(r.ld)}
    out.all+=R.n;out.modeN[R.m]+=R.n}
  const rank=R=>!R.n?4:R.full?3:R.ph==='live'?1:R.ph==='end'?2:0;
  out.rooms=[...map.values()].sort((a,b)=>rank(a)-rank(b)||b.n-a.n||(b.off-a.off)||ORDER.indexOf(a.m)-ORDER.indexOf(b.m)||(a.name<b.name?-1:a.name>b.name?1:0)||(a.c<b.c?-1:1));
  return out}
// the rows shown: the official room(s) always, then the best SL_MAX-ish others (cut after the mode filter, so every mode gets its rooms)
const slCap=list=>{const offN=list.reduce((n,R)=>n+(R.off?1:0),0);let k=0;return list.filter(R=>R.off||k++<SL_MAX-offN)};
const SL_ST={empty:'Empty',wait:'Waiting',lobby:'In lobby',count:'Starting',live:'In match',end:'Ending'};
function slStatus(R){const mode=MODES[R.m],sc=R.sc,tl=R.tl;
  if(R.ph==='empty')return 'Be the first in';
  if(R.ph==='wait')return R.n===1?'1 pilot in the lobby':R.n+' pilots in the lobby';
  if(R.ph==='lobby')return R.full?'Full · spectators welcome':(R.max-R.n)+' open slot'+(R.max-R.n===1?'':'s');
  if(R.ph==='count')return 'Match starts'+(tl!=null?' in '+Math.max(1,Math.ceil(tl))+' s':'');
  const sc0=sc?sc[0]:0,sc1=sc&&sc.length>1?sc[1]:0;
  if(R.ph==='live'){const a=mode.teams?sc0+' – '+sc1:sc?'Lead '+(R.ld?R.ld+' ':'')+sc0:'',b=tl!=null?fmtT(tl)+' left':'';return a&&b?a+' · '+b:a||b||'Match on'}
  return mode.teams?'Final '+sc0+' – '+sc1:R.ld?R.ld+' wins':'Back to the lobby soon'}
function slRow(R){const row=el('div','slRow');row.setAttribute('role','option');row.tabIndex=-1;row.dataset.key=R.key;row.dataset.k='row:'+R.key;
  const n=el('div','slN'),t=el('div','t'),nm=el('span','nm');t.append(nm);const hs=el('small'),of=el('span','ofc','Official'),hk=el('span'),hb=el('b');hs.append(of,hk,hb);n.append(t,hs);
  const m=el('div','slM'),me=el('em');m.appendChild(me);
  const pl=el('div','slPl'),pb=el('b'),pt=document.createTextNode(''),px=el('small'),bar=el('i'),fill=el('i');pb.append(pt,px);bar.appendChild(fill);pl.append(pb,bar);
  const s=el('div','slS'),st=el('span','st'),sd=el('small');s.append(st,sd);
  const j=el('div','slJ'),jb=el('button','','Join');jb.type='button';jb.tabIndex=-1;j.appendChild(jb);
  row.append(n,m,pl,s,j);
  const u={row,nm,of,hk,hb,me,pt,px,fill,pl,st,sd,jb,key:R.key,aria:''};
  row.onclick=()=>{if(M.slSel!==u.key)menuSound('hov');slSelect(u.key,true)};
  row.ondblclick=e=>{e.preventDefault();slJoinKey(u.key)};
  jb.onclick=e=>{e.stopPropagation();slSelect(u.key,false);slJoinKey(u.key)};
  row.onmouseenter=()=>menuSound('hov');
  row.addEventListener('animationend',()=>row.classList.remove('new'));
  return u}
function slUpd(u,R){const mode=MODES[R.m],tx=(e,v)=>{if(e.textContent!==v)e.textContent=v};
  tx(u.nm,R.name);const offD=R.off?'':'none';if(u.of.style.display!==offD)u.of.style.display=offD;
  tx(u.hk,R.n?'Host ':'No pilots yet');tx(u.hb,R.n?R.host:'');
  tx(u.me,mode.tag);if(u.me.title!==mode.name)u.me.title=mode.name;
  tx(u.pt,Math.min(R.n,R.max)+' / '+R.max);tx(u.px,R.n>R.max?'+'+(R.n-R.max):'');
  const f='scaleX('+cl(R.n/R.max,0,1).toFixed(3)+')';if(u.fill.style.transform!==f)u.fill.style.transform=f;u.pl.classList.toggle('full',R.full);
  const sc='st '+R.ph;if(u.st.className!==sc)u.st.className=sc;tx(u.st,SL_ST[R.ph]);tx(u.sd,slStatus(R));
  const jn=!!M.joining&&M.joining.key===R.key,jd=!!M.joining&&!jn;tx(u.jb,jn?'Joining…':R.full?'Spectate':'Join');u.jb.classList.toggle('spec',R.full&&!jn);u.jb.classList.toggle('jn',jn);if(u.jb.disabled!==jd)u.jb.disabled=jd;
  u.row.classList.toggle('empty',!R.n);
  const ar=R.name+', '+mode.name+', '+Math.min(R.n,R.max)+' of '+R.max+' pilots, '+SL_ST[R.ph]+(R.n?', host '+R.host:'');if(u.aria!==ar){u.aria=ar;u.row.setAttribute('aria-label',ar)}}
// diff-render the list: rows keyed by room, text touched only when it changed, order frozen while the player is pointing / stepping through it
function slRender(force){const L=UI.slList;if(!L||!L.isConnected||M.lobbyState!=='ok')return;M.slT=now();M.slDirty=false;
  const D=slData();UI.slD=D;slHead(D);slActSync();
  if(UI.slChips)for(const id in UI.slChips){const v=String(id==='all'?D.all:D.modeN[id]||0);const c=UI.slChips[id].n;if(c.textContent!==v){c.textContent=v;
    const t=(id==='all'?'All modes':MODES[id].name)+' · '+v+(v==='1'?' pilot':' pilots')+' in '+(id==='all'?'':MODES[id].tag+' ')+'rooms';UI.slChips[id].b.title=t;UI.slChips[id].b.setAttribute('aria-label',t)}}
  const list=slCap(D.rooms.filter(R=>M.filter==='all'||R.m===M.filter));
  const act=document.activeElement,hold=performance.now()-UI.slTouch<3000;
  if(hold&&UI.slOrder){const pos=new Map(UI.slOrder.map((k,i)=>[k,i]));list.sort((a,b)=>(pos.has(a.key)?pos.get(a.key):1e6)-(pos.has(b.key)?pos.get(b.key):1e6))}
  UI.slOrder=list.map(R=>R.key);
  const keep=new Set(UI.slOrder);let lost=false,selIdx=-1;
  if(M.slSel&&!keep.has(M.slSel)){const u=UI.slRows.get(M.slSel);if(u){selIdx=[...L.children].indexOf(u.row)}}
  for(const[k,u]of UI.slRows)if(!keep.has(k)){if(act&&u.row.contains(act))lost=true;u.row.remove();UI.slRows.delete(k)}
  let prev=null;
  for(const R of list){let u=UI.slRows.get(R.key);if(!u){u=slRow(R);UI.slRows.set(R.key,u);if(!force)u.row.classList.add('new')}slUpd(u,R);
    const want=prev?prev.nextSibling:L.firstChild;if(want!==u.row)L.insertBefore(u.row,want);prev=u.row}
  if(!M.slSel||!UI.slRows.has(M.slSel))M.slSel=list.length?list[Math.max(0,Math.min(selIdx<0?0:selIdx,list.length-1))].key:null;
  slSelect(M.slSel,false);
  if(act&&act.isConnected&&document.activeElement!==act)act.focus({preventScroll:true});
  else if(lost){const r=slRowEl(M.slSel);if(r){r.focus({preventScroll:true});slReveal(r)}}}
/* Quick play: among the rooms of the chosen mode (every mode under "All"; all rooms, not just the rows shown) the open one with the most
   pilots waiting in its lobby (then official first, then fewest open slots). A player-made room counts only while a host vouches for it
   (a summary that is still changing, from a believable join time): a lone presence that names a room nobody hosts is never picked.
   Else the official room of that mode (free-for-all under "All"); else the busiest open official / hosted room; else the official
   room even when full (as a spectator). */
const slHosted=R=>R.off||!!R.hc&&R.hc.age<R_STALE;
function quickPlay(){if(M.joining||M.room||M.lobbyState!=='ok')return Promise.resolve(false);const any=M.filter==='all',D=slData();UI.slD=D;
  const rs=D.rooms.filter(R=>(any||R.m===M.filter)&&slHosted(R)),open=rs.filter(R=>!R.full),pub=D.rooms.find(R=>R.off&&R.m===(any?'ffa':M.filter)),gap=R=>R.max-R.n;
  let pick=open.filter(R=>R.n>0&&(R.ph==='lobby'||R.ph==='count'||R.off&&R.ph==='wait')).sort((a,b)=>b.n-a.n||(b.off-a.off)||gap(a)-gap(b))[0];
  if(!pick&&pub&&!pub.full)pick=pub;if(!pick)pick=open.filter(R=>R.n>0).sort((a,b)=>b.n-a.n||(b.off-a.off))[0];if(!pick)pick=pub;
  return pick?joinRoom(pick.m,pick.c,{nm:pick.name,pv:0,prov:1}):Promise.resolve(false)}
/* create room: inline dialog over the list (name, mode, public / private); a random 6-character code */
const defRoomName=()=>cleanText(M.name+"'s room",ROOM_NAME);
function openCreate(){if(M.lobbyState!=='ok'||M.room||M.joining)return;M.slCreate={nm:'',mode:M.filter==='all'?'ffa':M.filter,pv:0,busy:false,err:''};renderCreate()}
function closeCreate(){const C=M.slCreate;M.slCreate=null;if(C&&C.busy)cancelJoin(true);const md=UI.mp&&UI.mp.querySelector('.slModal');if(md)md.remove();const b=UI.mp&&UI.mp.querySelector('[data-k="create"]');if(b)b.focus({preventScroll:true})}
function renderCreate(){const p=UI.mp,C=M.slCreate;if(!p||!C)return;const old=p.querySelector('.slModal');if(old)old.remove();
  const md=el('div','slModal');md.setAttribute('role','dialog');md.setAttribute('aria-modal','true');md.setAttribute('aria-label','Create room');
  const f=el('div','slForm');md.appendChild(f);const h=el('div','mmH');h.appendChild(el('h3','','Create room'));h.appendChild(el('span','kick','You host it'));f.appendChild(h);
  const f1=el('label','slF');f1.appendChild(el('span','','Room name'));const ni=el('input');ni.maxLength=ROOM_NAME;ni.value=C.nm;ni.placeholder=defRoomName();ni.spellcheck=false;ni.autocomplete='off';ni.dataset.k='cname';
  ni.oninput=()=>{C.nm=ni.value};ni.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();doCreate()}};f1.appendChild(ni);f.appendChild(f1);
  const seg=(lab,opts,get,set,hintOf)=>{const w=el('div','slF');w.appendChild(el('span','',lab));const g=el('div','slSeg');g.setAttribute('role','radiogroup');g.setAttribute('aria-label',lab);const hint=el('p','hint','');
    const sync=()=>{for(const b of g.children){const on=b.dataset.v===String(get());b.classList.toggle('on',on);b.setAttribute('aria-checked',String(on))}hint.textContent=hintOf(get())};
    for(const[v,a,b]of opts){const x=el('button','x');x.type='button';x.dataset.v=String(v);x.dataset.k='c'+lab+':'+v;x.setAttribute('role','radio');x.append(el('em','',a),el('small','',b));
      x.onclick=()=>{if(String(get())!==String(v)){set(v);menuSound('hov')}sync()};x.onmouseenter=()=>menuSound('hov');g.appendChild(x)}
    sync();w.append(g,hint);f.appendChild(w)};
  seg('Mode',ORDER.map(id=>[id,MODES[id].tag,MODES[id].name]),()=>C.mode,v=>{C.mode=v},v=>{const m=MODES[v];return m.desc+' Up to '+m.slots*(m.teams?2:1)+' pilots.'});
  seg('Visibility',[[0,'Public','Listed'],[1,'Private','Code only']],()=>C.pv,v=>{C.pv=+v},v=>+v?'Not listed. Friends join with the room code you get in the lobby.':'Listed in the server list. Anyone can join.');
  const er=el('p','slErr');er.setAttribute('role','alert');er.style.display='none';f.appendChild(er);
  const bt=el('div','btns');const ok=el('button','','Create & join');ok.dataset.k='cgo';ok.onclick=()=>doCreate();const cn=el('button','ghost','Cancel');cn.dataset.k='cno';cn.onclick=()=>{menuSound('back');closeCreate()};bt.append(ok,cn);f.appendChild(bt);
  UI.cr={ok,er};
  md.onmousedown=e=>{if(e.target===md){e.preventDefault();closeCreate()}};
  p.appendChild(md);syncCreate();setTimeout(()=>{if(ni.isConnected&&!md.contains(document.activeElement))ni.focus({preventScroll:true})},0)}
// the dialog stays up until the room is joined: "Creating…" meanwhile (Cancel / Esc stop it), the reason inside it if the join fails
function syncCreate(){const C=M.slCreate,U=UI.cr;if(!C||!U||!U.ok.isConnected)return;const t=C.busy?'Creating…':'Create & join';if(U.ok.textContent!==t)U.ok.textContent=t;
  U.ok.classList.toggle('busy',!!C.busy);U.ok.setAttribute('aria-busy',String(!!C.busy));U.er.textContent=C.err||'';U.er.style.display=C.err?'':'none'}
async function doCreate(){const C=M.slCreate;if(!C||C.busy||M.joining||M.room)return false;const nm=cleanText(C.nm,ROOM_NAME)||defRoomName(),mode=ORDER.includes(C.mode)?C.mode:'ffa';
  C.busy=true;C.err='';syncCreate();menuSound('sel');
  const res=await joinRoom(mode,rcode(mode),{nm,pv:C.pv?1:0,created:1});
  if(M.slCreate!==C)return res===true;                  // closed meanwhile
  C.busy=false;if(res===true){M.slCreate=null;return true}
  C.err=typeof res==='string'?res:'';syncCreate();
  const U=UI.cr,md=U&&U.ok.isConnected&&U.ok.closest('.slModal');if(md&&!md.contains(document.activeElement))U.ok.focus({preventScroll:true});return false}

function renderLobby(){const p=UI.mp;if(!p)return;const mode=MODES[M.mode],ms=M.ms;p.textContent='';p.classList.remove('slP');const lob=el('div','lob');p.appendChild(lob);UI.lob=lob;
  const h=el('div','lobH');h.appendChild(el('b','',M.meta?M.meta.nm:mode.name));const host=M.peers.get(M.hostId);
  // until the room's state arrives (a newcomer listens QUIET ms before it may host) nobody is shown as host or spectator: "setting up"
  h.appendChild(el('span','',mode.name+' '+mode.tag+' · '+(M.order.length)+' pilot'+(M.order.length===1?'':'s')+' · '+(!ms?'setting up':'host '+(M.hostId===M.myId?'you':host?host.name:'…'))));lob.appendChild(h);
  const ph=el('span','lobPh','');UI.lobPh=ph;lob.appendChild(ph);
  // room code: private rooms show it big (friends use Join by code); listed rooms say so
  const pv=!M.meta||M.meta.pv,cs=el('div','lobCode'+(pv?'':' pub'));
  if(pv){cs.appendChild(el('small','','Room code'));cs.appendChild(el('b','',M.code));cs.appendChild(el('span','',M.metaProv?'Joined by code · '+mode.name+' '+mode.tag:'Private · friends join with this code (Join by code'+(GEN_RE.test(M.code)?')':', mode '+mode.name+' '+mode.tag+')')));
    const cp=el('button','ghost','Copy code');cp.dataset.k='copy';cp.onclick=()=>{menuSound('sel');let ok=false;try{const q=navigator.clipboard&&navigator.clipboard.writeText(M.code);if(q&&q.then){q.then(()=>{cp.textContent='Copied'},()=>{cp.textContent='Copy blocked'});ok=true}}catch(e){}if(!ok)cp.textContent='Copy blocked'};cs.appendChild(cp)}
  else{cs.appendChild(el('b','',M.code==='public'?'Official room':'Public room'));cs.appendChild(el('span','','Listed in the server list · code '+M.code))}
  lob.appendChild(cs);const hint=el('p','lobHint');hint.style.display='none';lob.appendChild(hint);UI.lobHint=hint;
  const ro=rosterMap(),T=el('div','lobT'+(mode.teams?'':' one'));lob.appendChild(T);
  const cols=mode.teams?[0,1]:[2];
  for(const t of cols){const box=el('div','lteam');box.style.setProperty('--tc',mode.teams?TEAMC[t]:'#f6efe6');const hh=el('h4');hh.appendChild(el('span','',mode.teams?TEAMN[t]:'Pilots'));
    const mem=[...ro.entries()].filter(([id,r])=>r.t===t);hh.appendChild(el('span','',mem.length+' / '+mode.slots));box.appendChild(hh);const ol=el('ol');
    for(let i=0;i<mode.slots;i++){const li=el('li');const e=mem[i];
      if(e){const id=e[0],pr=id===M.myId?null:M.peers.get(id),nm=id===M.myId?M.name:pr?pr.name:'…',rd=id===M.myId?M.rq[1]:pr?pr.rd:0;
        if(id===M.myId)li.classList.add('me');if(!mode.teams){const sw=el('i');sw.style.cssText='width:8px;height:14px;transform:skewX(-14deg);background:'+FFAC[i%FFAC.length];li.appendChild(sw)}
        li.appendChild(el('span','nm',nm));if(id===M.hostId)li.appendChild(el('span','tg','Host'));if(id===M.myId)li.appendChild(el('span','tg','You'));li.appendChild(el('span',rd?'rd':'nr',rd?'Ready':'Not ready'))}
      else{li.classList.add('empty');li.appendChild(el('span','nm','Open slot'))}ol.appendChild(li)}
    box.appendChild(ol);T.appendChild(box)}
  const spec=ms?[...M.order].filter(id=>!ro.has(id)).map(id=>id===M.myId?M.name+' (you)':(M.peers.get(id)||{}).name||'…'):[];
  lob.appendChild(el('p','lspec',spec.length?'Spectating: '+spec.join(', '):'Spectators fill open slots between matches.'));
  const bt=el('div','lbtns');lob.appendChild(bt);UI.lb={};
  const mkB=(k,t,cls,on)=>{const b=el('button',cls||'',t);b.dataset.k='lb:'+k;b.onclick=()=>{menuSound('sel');on()};b.onmouseenter=()=>menuSound('hov');bt.appendChild(b);UI.lb[k]=b;return b};
  if(mode.teams){mkB('t0','Join '+TEAMN[0],'ghost',()=>{M.rq[0]=0;M.rq[1]=0;sendSoon()});mkB('t1','Join '+TEAMN[1],'ghost',()=>{M.rq[0]=1;M.rq[1]=0;sendSoon()});mkB('ta','Auto','ghost',()=>{M.rq[0]=-1;sendSoon()})}
  mkB('rd',M.rq[1]?'Ready ✓':'Ready',M.rq[1]?'on':'',()=>{M.rq[1]=M.rq[1]?0:1;sendSoon();renderMP()});
  mkB('st','Start match','',()=>{if(M.hostId===M.myId)hostStart(false)});
  mkB('lv','Leave','ghost',()=>leaveRoom());
  updLobbyLive()}
function updLobbyLive(){if(!UI.lobPh||!M.room)return;const ms=M.ms,mode=MODES[M.mode],ro=rosterMap(),me=ro.get(M.myId);let t='';let go=false;
  if(!ms)t='Setting up the room…';
  else if(ms.ph==='lobby'){const n=ro.size,rd=[...ro.keys()].filter(id=>id===M.myId?M.rq[1]:(M.peers.get(id)||{}).rd).length;t=n<2?'Waiting for pilots · '+n+' in slots':rd+' / '+n+' ready'+(M.hostId===M.myId?' · start when everyone is ready':' · waiting for the host')}
  else if(ms.ph==='count'){t='Dropping in '+Math.max(1,Math.ceil(COUNT-phaseT()));go=true}
  else if(ms.ph==='live'){t='Match in progress · '+fmtT(DUR-phaseT())+(me?'':' · you will join an open slot')}
  else if(ms.ph==='end')t='Match over · back to the lobby soon';
  if(UI.lobPh.textContent!==t)UI.lobPh.textContent=t;UI.lobPh.classList.toggle('go',go);
  const L=UI.lb||{};if(L.st){const ok=M.hostId===M.myId&&ms&&ms.ph==='lobby'&&canStart(ro);L.st.style.display=M.hostId===M.myId?'':'none';L.st.disabled=!ok}
  if(L.rd){L.rd.disabled=!me||!ms||ms.ph!=='lobby'}
  // joined by code and still alone after the room had time to answer: the code (or, for other codes, the mode) is probably not the friend's
  if(UI.lobHint){let h='';if(M.byCode){if(M.order.length>1)M.byCode='';else if(now()-M.joinT>2500)h='No one else is in this room yet. If a friend gave you the code, check it with them'+(M.byCode==='mode'?' (and the mode: '+mode.name+' '+mode.tag+')':'')+'.'}
    if(UI.lobHint.textContent!==h){UI.lobHint.textContent=h;UI.lobHint.style.display=h?'':'none'}}
  for(const k of['t0','t1']){if(L[k]){const t2=+k[1],full=[...ro.values()].filter(r=>r.t===t2).length>=mode.slots;L[k].disabled=!ms||ms.ph!=='lobby'&&!!me||(me&&me.t===t2)||(full&&!(me&&me.t===t2));L[k].classList.toggle('on',!!me&&me.t===t2)}}}
const fmtT=s=>{s=Math.max(0,Math.ceil(s));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};

/* ------------------------------------------------------------------------------------------------ room connection */
/* window.claude may appear only after the page script's first run, and use('room') can take a minute (null = cannot connect): poll
   for it (250 ms, up to 90 s), then wait as long as it takes. The panel shows "Connecting" meanwhile; solo never waits on any of it.
   Terminal codes (revoked, not_granted, capability_*, transform_error) end multiplayer for this page load (use() is memoized, so
   Retry reloads). Anything else (upstream_error, limit_reached, unknown) is transient: a listener that hears it is dead, so it is
   registered again; the list also re-reads peers() every second. connected() false at load is normal; only a true -> false edge
   that lasts 2 s shows "Reconnecting". */
async function connectLobby(){M.lobbyState='wait';M.connT0=Date.now();
  setTimeout(slConnText,20100);setTimeout(slConnText,90100);
  while(!(window.claude&&typeof window.claude.use==='function')){if(Date.now()-M.connT0>90000){setNA('no_runtime');return}await sleep(250)}
  M.lobbyState='use';
  let L=null,err=null;try{L=await window.claude.use('room')}catch(e){err=e;L=null}
  if(M.lobbyState==='none')return;
  if(!L||typeof L!=='object'||typeof L.peers!=='function'){const c=err&&err.code;setNA(TERMINAL[c]?c:'null');return}
  M.lobby=L;M.lobbyState='ok';M.slDirty=true;
  subPeers();subConn();lobbySend(true);refreshMP()}
function setNA(code){if(M.lobbyState==='none')return;M.lobbyState='none';M.naCode=code||'null';cancelJoin(true);M.slCreate=null;M.reconn=false;
  if(M.room)leaveRoom();else refreshMP()}
function lobbyErr(e,resub){const c=e&&e.code;if(TERMINAL[c]){setNA(c);return}
  M.lobbyErrN=(M.lobbyErrN||0)+1;if(M.lobbyErrN<=40)setTimeout(()=>{if(M.lobbyState==='ok')resub()},M.lobbyErrN<4?500:3000)}
function subPeers(){try{M.lobby.onPeers(()=>{M.slDirty=true},e=>lobbyErr(e,subPeers))}catch(e){}}
function subConn(){try{M.lobby.onConnection(c=>{
    if(c){M.everConn=true;if(M.discTO){clearTimeout(M.discTO);M.discTO=0}if(M.reconn){M.reconn=false;slHead(UI.slD)}return}
    if(!M.everConn||M.discTO)return;
    M.discTO=setTimeout(()=>{M.discTO=0;let on=false;try{on=!!M.lobby.connected()}catch(e){}if(!on&&M.lobbyState==='ok'){M.reconn=true;slHead(UI.slD)}},2000)},
  e=>lobbyErr(e,subConn))}catch(e){}}
/* lobby presence (the server list's only data): {wb:1,n} always; in a listed room also m, c, j (join time) and, from the room's host,
   r = {nm room name, ph phase, tl seconds left, sc scores (teams) / [top] (FFA), ld leader callsign}; in a private room only m + pv:1.
   Fields not in use are sent as null (presence merges per field). Sent when it changes, at most about once a second. */
const amRoomHost=()=>!!M.room&&(!!M.myId&&M.hostId===M.myId||!M.hostId&&M.created);
// b: a beat that changes every 2 s, so the server list can tell a host whose tab still runs from one that stopped (hidden, stalled)
function roomSum(){const ms=M.ms,mode=MODES[M.mode],r={nm:M.meta.nm,ph:ms&&ms.ph||'lobby',b:Math.floor(now()/2000)%30};
  if(ms&&ms.ph!=='lobby'){const T=ms.ph==='live'?DUR-phaseT():ms.ph==='count'?COUNT-phaseT():ENDT-phaseT();r.tl=Math.max(0,Math.ceil(T));
    if(mode.teams)r.sc=[ms.sc[0]|0,ms.sc[1]|0];else{let ld=null;for(const[id,v]of rosterMap())if(!ld||v.k>ld.k)ld={id,k:v.k};if(ld&&ld.k>0){r.sc=[ld.k|0];r.ld=nameOf(ld.id)}}}   // no leader before the first elimination
  return r}
function lobbyPres(){const o={wb:1,n:cleanName(M.name),m:null,c:null,pv:null,j:null,r:null};
  if(M.room&&M.meta){o.m=M.mode;o.j=Math.round(M.j);if(M.meta.pv)o.pv=1;else{o.c=M.code;if(amRoomHost())o.r=roomSum()}}return o}
function lobbySend(force){if(!M.lobby||M.lobbyState!=='ok')return;M.lpNow=false;M.lpT=now();const o=lobbyPres(),s=JSON.stringify(o);if(!force&&s===M.lpS)return;M.lpS=s;
  try{const q=M.lobby.presence(o);if(q&&q.catch)q.catch(e=>{M.lpS='';const c=e&&e.code;if(TERMINAL[c])setNA(c)})}catch(e){}}
// in a room, the room's name and privacy come from its host (official rooms are fixed); a pilot that joined by code alone names it
function adoptMeta(){if(!M.room||M.code==='public')return;
  if(M.hostId&&M.hostId===M.myId){if(M.metaProv){M.metaProv=false;if(M.meta&&M.meta.nm==='Private room')M.meta={nm:defRoomName(),pv:M.meta.pv};M.lpNow=true}return}
  const h=M.hostId&&M.peers.get(M.hostId);if(!h||!h.rm)return;const a=h.rm;
  if(!M.meta||a.nm!==M.meta.nm||a.pv!==M.meta.pv){M.meta={nm:a.nm,pv:a.pv};M.lpNow=true}M.metaProv=false}
/* join a match room. While the platform answers (up to 10 s) the list shows "Joining …" on the row and in a toast, Quick play turns into
   Cancel join, and the other join controls rest. A join that was cancelled (Cancel join, Create's Cancel, solo Play, multiplayer became
   unavailable) or that answers after a solo run started is let go. Resolves true (joined), false (cancelled / not applicable) or the
   error text (failed; also shown in the toast unless the Create dialog shows it). */
let joinTok=0;
async function joinRoom(mode,code,meta){if(!M.lobby||M.lobbyState!=='ok'||M.joining||M.room)return false;
  code=cleanCode(code);mode=ORDER.includes(mode)?mode:'ffa';meta=meta||{prov:1};const name='wb-'+mode+'-'+code,tok=++joinTok;
  const label=code==='public'?'Public · '+MODES[mode].name:meta.nm?cleanText(meta.nm,ROOM_NAME):'room '+code.toUpperCase();
  M.joining={tok,name,key:mode+'/'+code,label,created:!!meta.created};if(!meta.created)slMsg('Joining '+label+'…',false,true);slJoinUI();
  let R=null,err=null;try{const lv=M.leaving.get(name);if(lv)await lv;R=await M.lobby.join(name)}catch(e){err=e;R=null}
  if(!M.joining||M.joining.tok!==tok){if(R&&R!==M.room&&!(M.joining&&M.joining.name===name))try{R.leave()}catch(e){}return false}   // cancelled meanwhile
  M.joining=null;
  if(!R){const c=err&&err.code;slJoinUI();if(TERMINAL[c]){setNA(c);return false}menuSound('err');
    const msg=c==='not_permitted'?'Rooms are not open to this viewer (not_permitted).':c==='limit_reached'?'Too many rooms open right now (limit_reached). Try again in a moment.':'Could not join that room ('+(c||'error')+'). Try again.';
    slMsg(meta.created?'':msg,true);return msg}
  if(M.room||M.lobbyState!=='ok'||G.state!=='menu'){if(R!==M.room)try{R.leave()}catch(e){}slMsg('');slJoinUI();return false}
  M.code=code;M.mode=mode;M.created=!!meta.created;M.byCode=meta.byCode||'';
  M.meta=code==='public'?{nm:'Public · '+MODES[mode].name,pv:0}:{nm:cleanText(meta.nm,ROOM_NAME)||(meta.pv?'Private room':defRoomName()),pv:meta.pv?1:0};
  M.metaProv=code!=='public'&&!!meta.prov&&!meta.created;
  M.room=R;M.roomName=name;M.sentKeys=null;M.j=now();M.joinT=M.j;M.lastPre=0;M.rq=[-1,0];M.ms=null;M.myM=null;M.hostId=null;M.peers.clear();M.order=[];M.team=-2;M.deployedEp=0;M.endShownEp=0;M.ev.length=0;M.hitQ.clear();M.bladeTo.clear();M.myId=null;M.lobbyKey='';
  // a named room's listener error means that room ended (reconnect could not re-join it): back to the server list
  try{R.onPeers(ch=>{if(M.room===R)onPeers(ch)},e=>roomLost(R,e&&e.code))}catch(e){}
  lobbySend(true);sendPresence(true);renderMP();return true}
function cancelJoin(quiet){const J=M.joining;if(!J)return;M.joining=null;joinTok++;slJoinUI();if(!J.created)slMsg(quiet?'':'Join cancelled.')}
// leave: the list is back at once (local state first); the platform's leave() finishes in the background
async function leaveRoom(){const R=M.room;if(!R)return;
  if(MP.live||G.state==='spec'||G.state==='mpend'){endLocal(true)}
  const fo=!!UI.mp&&UI.mp.contains(document.activeElement);   // keyboard users keep their place: back on the selected room
  M.room=null;M.created=false;M.metaProv=false;M.byCode='';lobbySend(true);   // m / c / j / r cleared at once: the list drops me within a second
  for(const rp of M.peers.values())dropPeer(rp);M.peers.clear();M.order=[];M.ms=null;M.myM=null;M.hostId=null;M.myId=null;M.meta=null;
  if(M.mode&&M.code)M.slSel=M.mode+'/'+M.code;               // the room just left stays selected while it is still listed
  hideMPUI();M.slDirty=true;renderMP();
  if(fo&&curPanel==='mp'&&!M.room){const f=slRowEl(M.slSel)||UI.mp.querySelector('.slRow')||UI.mp.querySelector('button:not([disabled])');if(f){f.focus({preventScroll:true});slReveal(f)}}
  let p;try{p=Promise.resolve(R.leave()).catch(()=>{})}catch(e){p=Promise.resolve()}
  const nm=M.roomName;M.leaving.set(nm,p);await p;if(M.leaving.get(nm)===p)M.leaving.delete(nm)}   // (a re-join of that name waits for it)
function roomLost(R,code){if(M.room!==R)return;if(TERMINAL[code]){setNA(code);return}leaveRoom();slMsg('Lost the connection to that room'+(code?' ('+code+')':'')+'. Join again to continue.',true)}

/* ------------------------------------------------------------------------------------------------ presence: send */
let sendNow=false;const sendSoon=()=>{sendNow=true};
const r2=v=>Math.round(v*100)/100,r1=v=>Math.round(v*10)/10,r3=v=>Math.round(v*1000)/1000;
function evPush(k,d){const t=now();M.ev.push({i:M.evId++,k,d,t});if(M.ev.length>64)M.ev.shift();return M.evId-1}
function buildPresence(){const t=now(),P=G.P,o={wb:1,n:M.name,j:Math.round(M.j),t:Math.round(t),rq:[M.rq[0],M.rq[1]]};
  // state: 0 lobby/menu, 1 alive pilot, 2 dead, 3 spectating
  let s=0;if(MP.live&&G.state==='play')s=M.dead?2:1;else if(G.state==='spec')s=3;o.s=s;
  if(s===1||s===2){const inM=G.inMech&&G.frame;const pos=inM?G.frame.pos:P.pos,vel=inM?G.frame.vel:P.vel;
    o.p=[r2(pos.x),r2(pos.y),r2(pos.z)];o.v=[r1(vel.x),r1(vel.y),r1(vel.z)];o.y=r3(G.yaw);o.pi=r3(G.pitch);o.hp=Math.max(0,Math.round(inM?G.frame.hp:P.hp));
    let f=0;if(P.ground)f|=FL.GROUND;if(P.slide)f|=FL.SLIDE;if(P.wall){f|=FL.WALL;o.wn=r2(Math.atan2(P.wall.x,P.wall.z))}if(P.grap){f|=FL.GRAP;o.g=[r1(P.grap.x),r1(P.grap.y),r1(P.grap.z)]}
    if(P.slam)f|=FL.SLAM;if(P.dashT>0)f|=FL.DASH;if(P.vault)f|=FL.VAULT;if(P.parryT>0)f|=FL.PARRY;if(P.gunCD>0&&!inM)f|=FL.GUN;if(P.reload>0)f|=FL.RELOAD;if(P.lunge)f|=FL.LUNGE;
    if(inM)f|=8192;o.f=f;o.sw=[M.last.sc|0,M.last.sd|0];o.gc=M.last.gc|0}
  const F=G.frame;if(F&&(s===1||s===2)){let ff=0;if(F.dropping)ff|=1;if(G.inMech)ff|=2;if(G.inMech&&G.K('melee'))ff|=4;if(F.jetOn)ff|=8;
    o.fr=[r2(F.pos.x),r2(F.pos.y),r2(F.pos.z),r3(F.yaw),Math.max(0,Math.round(F.hp)),ff,r2(F.gy),r1(F.vel.x),r1(F.vel.y),r1(F.vel.z)]}
  // flush pending hits (one event per target per send)
  // flush pending hits: one event per target per HIT_MS for the rapid hitscan weapons (blade / slam / drop / rocket hits go at once)
  if(M.hitQ.size&&(M.hitUrgent||t-M.lastHitFlush>=HIT_MS)){for(const[k,h]of M.hitQ){evPush('h',h);if(h.w==='b'&&!h.f)M.bladeTo.set(h.to,t)}M.hitQ.clear();M.lastHitFlush=t;M.hitUrgent=false}
  // expire (kills / frame losses last longer), then keep at most 28, dropping the oldest short-lived moment first (order is kept)
  for(let i=M.ev.length-1;i>=0;i--){const e=M.ev[i];if(t-e.t>(LONGEV[e.k]?EV_LONG:EV_KEEP))M.ev.splice(i,1)}
  while(M.ev.length>28){let i=0;while(i<M.ev.length&&LONGEV[M.ev[i].k])i++;M.ev.splice(i<M.ev.length?i:0,1)}
  if(M.ev.length)o.ev=M.ev.map(e=>[e.i,e.k,e.d]);
  const x=MP.state;if(x&&typeof x==='object'){let ok=false;for(const k in x){ok=true;break}if(ok){try{const s2=JSON.stringify(x);if(s2.length<=220)o.x=x}catch(e){}}}
  if(M.hostId&&M.hostId===M.myId&&M.myM)o.m=M.myM;
  if(amRoomHost()&&M.meta)o.rm={nm:M.meta.nm,pv:M.meta.pv?1:0};   // room name + privacy (joiners adopt it from the host)
  return o}
function sendPresence(force){if(!M.room)return;const t=now();if(!force&&t-M.lastSend<(sendNow?SOON_MS:SEND_MS))return;M.lastSend=t;sendNow=false;M.sendN++;
  const o=buildPresence();
  // presence merges per top-level field: fields I stopped sending must be removed explicitly (null)
  const ks=M.sentKeys||(M.sentKeys=new Set());for(const k of ks)if(!(k in o))o[k]=null;ks.clear();for(const k in o)if(o[k]!==null)ks.add(k);
  // byte budget: under heavy fire (many targets) drop the oldest short-lived moments that already went out a few times
  if(o.ev&&o.ev.length>4){let n=JSON.stringify(o).length;while(n>PRES_MAX&&o.ev.length>4){let i=0;while(i<M.ev.length&&LONGEV[M.ev[i].k])i++;if(i>=M.ev.length||t-M.ev[i].t<120)break;
    n-=JSON.stringify(o.ev[i]).length+1;M.ev.splice(i,1);o.ev.splice(i,1)}}
  try{const pr=M.room.presence(o);if(pr&&pr.catch)pr.catch(e=>{if(e&&e.code==='invalid_argument'&&M.ev.length>6){M.ev.splice(0,M.ev.length-6)}})}catch(e){}}

/* ------------------------------------------------------------------------------------------------ presence: receive */
function onPeers(ch){
  for(const p of ch.joined)upd(p);for(const p of ch.updated)upd(p);for(const p of ch.left){const rp=M.peers.get(p.peer);if(rp){feedMsg(rp.name+' left',null);dropPeer(rp);M.peers.delete(p.peer)}}
  if(!M.myId){for(const p of ch.peers)if(p.sameTab){M.myId=p.peer;break}}
  elect()}
const isV3=a=>Array.isArray(a)&&a.length===3&&fin(a[0])&&fin(a[1])&&fin(a[2]);
const cP=a=>[cl(a[0],-400,400),cl(a[1],-50,400),cl(a[2],-400,400)],cV=a=>[cl(a[0],-150,150),cl(a[1],-150,150),cl(a[2],-150,150)];
function upd(p){if(p.sameTab){M.myId=p.peer;return}if(p.kind==='agent')return;const pr=p.presence;if(!pr||pr.wb!==1)return;
  let rp=M.peers.get(p.peer);const recv=now();   // (j is re-read every time: a host that stalled re-keys itself as the newest pilot)
  if(!rp){rp=newPeer(p.peer);M.peers.set(p.peer,rp);rp.firstEv=true}
  rp.name=cleanName(pr.n);if(fin(pr.j))rp.j=pr.j;rp.rq=Array.isArray(pr.rq)?[[-1,0,1].includes(pr.rq[0])?pr.rq[0]:-1,pr.rq[1]?1:0]:[-1,0];rp.rd=rp.rq[1];
  rp.s=[0,1,2,3].includes(pr.s)?pr.s:0;if(rp.s===1)rp.aliveSeen=true;rp.x=pr.x&&typeof pr.x==='object'&&!Array.isArray(pr.x)?pr.x:null;
  if(pr.m&&typeof pr.m==='object'){if(rp.m!==pr.m){rp.m=pr.m;rp.mOk=validM(pr.m)}}else{rp.m=null;rp.mOk=false}
  const rm=pr.rm;if(rm&&typeof rm==='object'&&!Array.isArray(rm)&&typeof rm.nm==='string'){if(!rp.rm||rm.nm!==rp.rmRaw||(rm.pv?1:0)!==rp.rm.pv){rp.rmRaw=rm.nm;rp.rm={nm:cleanText(rm.nm,ROOM_NAME)||'Room',pv:rm.pv?1:0}}}else{rp.rm=null;rp.rmRaw=null}
  if(fin(pr.t)&&pr.t!==rp.lastT){rp.lastT=pr.t;rp.lastRecv=recv;const d=recv-pr.t;if(rp.off==null||d<rp.off)rp.off=d;else rp.off+=(d-rp.off)*.002;rp.lag=d-rp.off;
    if((rp.s===1||rp.s===2)&&isV3(pr.p)){const sn=rp.buf[rp.bi=(rp.bi+1)%rp.buf.length];sn.t=pr.t;const pp=cP(pr.p),vv=isV3(pr.v)?cV(pr.v):[0,0,0];sn.p.set(pp[0],pp[1],pp[2]);sn.v.set(vv[0],vv[1],vv[2]);
      sn.y=fin(pr.y)&&Math.abs(pr.y)<1e4?pr.y:0;sn.pi=fin(pr.pi)?cl(pr.pi,-1.6,1.6):0;sn.f=fin(pr.f)?pr.f|0:0;sn.wn=fin(pr.wn)?pr.wn:0;sn.g=isV3(pr.g)?sn.gv.set(pr.g[0],pr.g[1],pr.g[2]):null;sn.ok=true;
      const prv=rp.buf[(rp.bi+rp.buf.length-1)%rp.buf.length];if(prv.ok&&prv.t<sn.t&&prv.p.distanceTo(sn.p)>Math.max(8,prv.v.length()*(sn.t-prv.t)/1000*1.6+6)){for(const b of rp.buf)if(b!==sn)b.ok=false;rp.snap=true}
      if(Array.isArray(pr.sw)&&fin(pr.sw[0])){if(rp.sc!=null&&pr.sw[0]!==rp.sc){rp.swT=0;rp.sd=cl(pr.sw[1]|0,-1,1);rp.swPend=true}rp.sc=pr.sw[0]}
      if(fin(pr.gc)){if(rp.gc!=null&&pr.gc>rp.gc)rp.gcPend=Math.min(8,rp.gcPend+Math.min(4,pr.gc-rp.gc));rp.gc=pr.gc}
      rp.hp=fin(pr.hp)?cl(pr.hp,0,5000):100}
    // frame
    const fr=pr.fr;if(Array.isArray(fr)&&fr.length>=10&&fr.every(fin)){const F=rp.fbuf[rp.fbi=(rp.fbi+1)%rp.fbuf.length];F.t=pr.t;const pp=cP(fr);F.p.set(pp[0],pp[1],pp[2]);F.y=Math.abs(fr[3])<1e4?fr[3]:0;F.hp=cl(fr[4],0,5000);F.f=fr[5]|0;F.gy=cl(fr[6],-10,300);F.v.set(cl(fr[7],-150,150),cl(fr[8],-150,150),cl(fr[9],-150,150));F.ok=true;rp.hasFrame=true}
    else rp.hasFrame=false;
    rp.alive=rp.s===1;rp.inFrame=rp.alive&&!!(pr.f&8192)&&rp.hasFrame}
  // events (after state): only new ids, in order; on first sight skip the backlog
  if(Array.isArray(pr.ev)){let mx=rp.seq;for(const e of pr.ev){if(!Array.isArray(e)||!fin(e[0]))continue;if(rp.firstEv){mx=Math.max(mx,e[0]);continue}if(e[0]<=rp.seq)continue;mx=Math.max(mx,e[0]);
      if(typeof e[1]!=='string'||!TYPE_RE.test(e[1]))continue;if(!KNOWN[e[1]]&&!LIS[e[1]])continue;   // nobody handles it: never queued or rate-tracked
      const d=e[2]&&typeof e[2]==='object'&&!Array.isArray(e[2])?e[2]:{};rp.evq.push([e[1],d,recv]);if(rp.evq.length>120)rp.evq.shift()}rp.seq=mx}
  rp.firstEv=false}
function newPeer(id){const mk=()=>({t:0,p:new THREE.Vector3(),v:new THREE.Vector3(),y:0,pi:0,f:0,wn:0,g:null,gv:new THREE.Vector3(),ok:false});
  return{id,name:'PILOT',j:null,rq:[-1,0],rd:0,s:0,x:null,m:null,lastT:0,lastRecv:0,off:null,lag:0,buf:Array.from({length:12},mk),bi:0,fbuf:Array.from({length:8},()=>({t:0,p:new THREE.Vector3(),v:new THREE.Vector3(),y:0,hp:0,f:0,gy:0,ok:false})),fbi:0,
    hasFrame:false,alive:false,inFrame:false,seq:0,evq:[],firstEv:true,sc:null,sd:1,swT:9,swPend:false,gc:null,gcPend:0,gcT:0,hp:100,
    pos:new THREE.Vector3(),vel:new THREE.Vector3(),yaw:0,pitch:0,f:0,wn:0,grap:null,grapV:new THREE.Vector3(),snap:true,team:-1,color:'#ffffff',colorK:'',
    R:null,ent:null,proxy:null,fr:null,deadT:-1,rate:{},flash:0,lastPosSeen:new THREE.Vector3(),stepPh:0,cannonT:0,frameDrop:false,kills:0,deaths:0}}
function dropPeer(rp){if(rp.R){unGun(rp);G.ACT.pilotRemove(rp.R);rp.R=null}if(rp.cab){if(rp.cab.parent)rp.cab.parent.remove(rp.cab);rp.cab.material.dispose();rp.cab=null}removeEnt(rp);if(rp.fr){if(rp.fr.R)G.ACT.remoteFrameRemove(rp.fr.R);removeFrameEnt(rp);rp.fr=null}}

/* host election. M.order = pilots heard in the last 8 s (me included), oldest published join time first.
   The host is the oldest pilot that PUBLISHES a valid match state; only when nobody does (fresh room, or the host left) the oldest
   pilot overall takes it. So a newcomer never takes over a running match, whatever its clock says (join times are sender clocks),
   and for its first QUIET ms (the room answers over a second or two) it does not claim the host at all; while it would be the one, it
   names nobody (not the next, younger pilot, who would name it back). The creator of a room is exempt: its code is new, so there
   is no match to protect and it hosts from the first answer. Every client evaluates the same published values, so they agree. */
const jOf=id=>{if(id===M.myId)return M.j;const rp=M.peers.get(id);return rp&&rp.j!=null?rp.j:Infinity};
const byJ=(a,b)=>jOf(a)-jOf(b)||(a<b?-1:a>b?1:0);
function elect(){const t=now(),L=M.order;L.length=0;if(M.myId)L.push(M.myId);
  for(const rp of M.peers.values()){if(rp.j==null)continue;if(t-rp.lastRecv>8000&&rp.lastRecv)continue;L.push(rp.id)}
  L.sort(byJ);let h=null,hp=null,hold=false;
  for(const id of L){const mine=id===M.myId,rp=mine?null:M.peers.get(id);if(rp&&t-rp.lastRecv>HOST_SILENT)continue;   // not heard lately: passed over
    const pub=mine?M.hostId===M.myId&&!!M.myM:!!rp.mOk;
    if(pub){if(!hp)hp=id}else if(!h&&!hold){if(mine&&!M.created&&t-M.joinT<QUIET)hold=true;else h=id}}
  h=hp||h;
  if(h!==M.hostId){const was=M.hostId;M.hostId=h;if(h===M.myId){const pt=M.ms?phaseT():0;M.myM=M.ms?JSON.parse(JSON.stringify(M.ms.raw)):null;if(!M.myM)M.myM=freshM();M.myM.at=now()-pt*1000;M.myM.autoT=0;M.myM.lonely=0;
      // taking over from a host that went away or stalled: re-apply the kills that reached me after its last state did
      if(was&&was!==M.myId&&M.ms)for(const q of M.klog)if(q.t>M.hostSeenT&&q.ep===M.myM.ep)hostKill(q.v,q.by)}if(was&&h&&M.room)feedMsg(h===M.myId?'You are now the host':'Host: '+nameOf(h),null)}}
function nameOf(id){if(id===M.myId)return M.name;const rp=M.peers.get(id);return rp?rp.name:'?'}

/* ------------------------------------------------------------------------------------------------ match state (host authoritative) */
function freshM(){return{md:M.mode,ep:0,ph:'lobby',pt:0,ro:[],sc:[0,0],win:null,mvp:null}}
let RMk=null,RMc=new Map();   // cached: rebuilt only when the host's roster array changes (read-only for callers)
function rosterMap(){const ro=M.ms&&M.ms.ro||null;if(ro===RMk)return RMc;RMk=ro;const m=RMc=new Map();if(ro)for(let i=0;i+3<ro.length;i+=4)m.set(ro[i],{t:ro[i+1],k:ro[i+2],d:ro[i+3],i:i/4});return m}
function validM(m){const mode=MODES[M.mode];if(!m||m.md!==M.mode||!['lobby','count','live','end'].includes(m.ph)||!fin(m.ep)||!fin(m.pt)||m.pt<0||m.pt>DUR+60)return false;
  if(!Array.isArray(m.ro)||m.ro.length>4*12||m.ro.length%4)return false;const cnt=[0,0,0];
  for(let i=0;i<m.ro.length;i+=4){const id=m.ro[i],t=m.ro[i+1],k=m.ro[i+2],d=m.ro[i+3];if(typeof id!=='string'||!ID_RE.test(id)||![0,1,2].includes(t)||!fin(k)||!fin(d)||k<0||d<0||k>999||d>999)return false;
    if(mode.teams?t===2:t!==2)return false;cnt[t]++}
  if(cnt[0]>mode.slots||cnt[1]>mode.slots||cnt[2]>mode.slots)return false;
  if(!Array.isArray(m.sc)||m.sc.length!==2||!m.sc.every(v=>fin(v)&&v>=0&&v<=mode.limit+5))return false;return true}
// adopt the host's state (or my own when I am host); phase clock: host's phase time + time since it was sent (on our clock)
function readMatch(){let raw=null,at=0,pt=0;
  if(M.hostId===M.myId){raw=M.myM;if(raw)at=raw.at||now()}else{const h=M.peers.get(M.hostId);if(h&&h.m){raw=h.m;at=h.lastT+(h.off||0);pt=fin(raw.pt)?raw.pt:0;M.hostSeenT=h.lastRecv}}
  if(!raw||!validM(raw))return;const ms=M.ms||(M.ms={});
  ms.raw=raw;ms.ep=raw.ep;ms.ph=raw.ph;ms.pt=pt;ms.ro=raw.ro;ms.sc=raw.sc;ms.win=raw.win;ms.mvp=raw.mvp;ms.at=at}
function phaseT(){const ms=M.ms;if(!ms)return 0;return ms.pt+Math.max(0,(now()-ms.at))/1000}
function canStart(ro){const mode=MODES[M.mode];if(window.__wbMpSolo)return ro.size>=1;if(ro.size<2)return false;if(mode.teams&&(![...ro.values()].some(r=>r.t===0)||![...ro.values()].some(r=>r.t===1)))return false;
  for(const id of ro.keys()){const rd=id===M.myId?M.rq[1]:(M.peers.get(id)||{}).rd;if(!rd&&id!==M.myId)return false}return true}
function hostStart(auto){const H=M.myM;if(!H||H.ph!=='lobby')return;const ro=rosterMapFrom(H);if(!canStart(ro)&&!auto)return;
  H.ep=Math.floor(now()/1000)*16+Math.floor(crand()*16);H.autoT=0;H.ph='count';H.pt=0;H.at=now();H.sc=[0,0];H.win=null;H.mvp=null;for(let i=0;i<H.ro.length;i+=4){H.ro[i+2]=0;H.ro[i+3]=0}sendSoon()}
function rosterMapFrom(H){const m=new Map();for(let i=0;i+3<H.ro.length;i+=4)m.set(H.ro[i],{t:H.ro[i+1],k:H.ro[i+2],d:H.ro[i+3]});return m}
function hostTick(){const H=M.myM;if(!H||M.hostId!==M.myId)return;const mode=MODES[M.mode],t=now();if(!H.at)H.at=t;
  H.md=M.mode;const el_=(t-H.at)/1000;H.pt=Math.round(el_*100)/100;
  // roster: drop absent pilots, keep slots, place newcomers / spectators into open slots, honour lobby team requests
  const present=new Set(M.order);for(const rp of M.peers.values())if(rp.j!=null&&rp.lastRecv&&t-rp.lastRecv<KEEP_SLOT)present.add(rp.id);const ro=[];for(let i=0;i+3<H.ro.length;i+=4)if(present.has(H.ro[i]))ro.push([H.ro[i],H.ro[i+1],H.ro[i+2],H.ro[i+3]]);
  const size=tm=>ro.filter(r=>r[1]===tm).length,req=id=>id===M.myId?M.rq:(M.peers.get(id)||{}).rq||[-1,0],stOf=id=>id===M.myId?(G.state==='spec'?3:0):(M.peers.get(id)||{}).s;
  for(const id of M.order){let r=ro.find(x=>x[0]===id);const q=req(id);
    if(!r){if(!mode.teams){if(size(2)<mode.slots)ro.push([id,2,0,0])}else{let tm=q[0];if(tm!==0&&tm!==1)tm=size(0)<=size(1)?0:1;if(size(tm)>=mode.slots)tm=1-tm;if(size(tm)<mode.slots)ro.push([id,tm,0,0])}}
    else if(mode.teams&&H.ph==='lobby'&&(q[0]===0||q[0]===1)&&q[0]!==r[1]&&size(q[0])<mode.slots){r[1]=q[0]}}
  H.ro=[].concat(...ro);
  const rm=rosterMapFrom(H);
  if(H.ph==='lobby'){if(rm.size>=2&&rm.size===mode.slots*(mode.teams?2:1)&&M.rq[1]&&canStart(rm)){H.autoT=(H.autoT||0)+1;if(H.autoT>90)hostStart(true)}else H.autoT=0}
  else if(H.ph==='count'){if(el_>=COUNT){H.ph='live';H.at=t;H.pt=0}}
  else if(H.ph==='live'){
    let done=el_>=DUR;if(mode.teams){if(H.sc[0]>=mode.limit||H.sc[1]>=mode.limit)done=true}else{for(const v of rm.values())if(v.k>=mode.limit)done=true}
    if(rm.size<(window.__wbMpSolo?1:2)){H.lonely=(H.lonely||0)+1;if(H.lonely>300)done=true}else H.lonely=0;
    if(done){H.ph='end';H.at=t;H.pt=0;
      let best=null,bv=-1;for(const[id,v]of rm){const s=v.k*3-v.d;if(s>bv){bv=s;best=id}}H.mvp=best;
      if(mode.teams)H.win=H.sc[0]>H.sc[1]?0:H.sc[1]>H.sc[0]?1:-1;else{let w=null,wk=-1,tie=false;for(const[id,v]of rm){if(v.k>wk){wk=v.k;w=id;tie=false}else if(v.k===wk)tie=true}H.win=tie?-1:w}}}
  else if(H.ph==='end'){if(el_>=ENDT){H.ph='lobby';H.autoT=0;H.at=t;H.pt=0;H.sc=[0,0];H.win=null;H.mvp=null;for(let i=0;i<H.ro.length;i+=4){H.ro[i+2]=0;H.ro[i+3]=0}}}}
function logKill(v,by){const t=now(),L=M.klog;while(L.length&&t-L[0].t>12000)L.shift();L.push({v,by,t,ep:M.ms?M.ms.ep:0})}
// host bookkeeping for a kill event (victim = sender)
function hostKill(victim,by){const H=M.myM;if(!H||M.hostId!==M.myId||H.ph!=='live')return;const mode=MODES[M.mode];let vi=-1,ki=-1;
  for(let i=0;i<H.ro.length;i+=4){if(H.ro[i]===victim)vi=i;if(H.ro[i]===by)ki=i}if(vi<0)return;H.ro[vi+3]=Math.min(999,H.ro[vi+3]+1);
  if(ki>=0&&ki!==vi&&(!mode.teams||H.ro[ki+1]!==H.ro[vi+1])){H.ro[ki+2]=Math.min(999,H.ro[ki+2]+1);if(mode.teams)H.sc[H.ro[ki+1]]=Math.min(mode.limit,H.sc[H.ro[ki+1]]+1)}sendSoon()}

/* ------------------------------------------------------------------------------------------------ teams / colours */
function teamOf(id){if(id===M.myId)return M.team;const r=rosterMap().get(id);return r?r.t:-2}
function isEnemyId(id){if(!id||id===M.myId)return false;const mode=MODES[M.mode];const t=teamOf(id);if(t<0)return false;if(!mode.teams)return true;return M.team>=0&&M.team<2&&t!==M.team}
function colorOf(id){const mode=MODES[M.mode],r=rosterMap().get(id);if(!r)return'#c8c0d0';if(mode.teams)return TEAMC[r.t]||'#c8c0d0';return FFAC[r.i%FFAC.length]}

/* ------------------------------------------------------------------------------------------------ remote avatars + entities */
const UP1=new THREE.Vector3(0,1,0),_a=new THREE.Vector3(),_b=new THREE.Vector3(),_c=new THREE.Vector3(),PCYL=THREEok?new THREE.CylinderGeometry(.42,.42,1.8,10):null,PMAT=THREEok?new THREE.MeshBasicMaterial({visible:false}):null;
/* remote pilot weapon (arsenal update): presence x.lo[0] = WB.weapons index. Sword: the baked heat blade (as before). Ember-12: the
   baked left-hand sidearm (as before, blade hidden). Any other gun: WB.arsenal.worldModel in the right fist (shared geometry +
   material, <= 272 tris), the baked blade collapsed by scaling its bone, the right arm carries it and points it along the look. */
const LOCODE=/^[0-9a-z]{6}$/;
function loDef(rp){const W=WB.weapons,lo=rp.x&&rp.x.lo;if(!W||!Array.isArray(lo))return null;const i=lo[0];if(!Number.isInteger(i)||i<0||i>=W.list.length)return null;
  const d=W.list[i];if(!d)return null;const code=typeof lo[1]==='string'&&LOCODE.test(lo[1])?lo[1]:'000000';return{d,code}}
function unGun(rp){if(rp.gunM){if(rp.gunM.parent)rp.gunM.parent.remove(rp.gunM);rp.gunM=null}if(rp.gunR&&rp.gunR.b&&rp.gunR.b.blade)rp.gunR.b.blade.scale.setScalar(1);rp.gunR=null;rp.gunK='';rp.gunSt=null}
function remoteGun(rp){const R=rp.R;if(!R||!R.b)return;const L=loDef(rp),k=L?L.d.id+'|'+L.code:'';
  if(rp.gunR!==R||rp.gunK!==k){unGun(rp);rp.gunR=R;rp.gunK=k;let st=null;try{st=L&&WB.weapons.resolve(L.d.id,WB.weapons.attFrom(L.d.id,L.code))}catch(e){}rp.gunSt=st;
    const gun=!!(L&&L.d.cls!=='sword');if(R.b.blade)R.b.blade.scale.setScalar(gun?1e-4:1);
    if(gun&&L.d.id!=='ember12'&&WB.arsenal&&WB.arsenal.worldModel&&R.b.hand_r){let m=null;try{m=WB.arsenal.worldModel(L.d.id,st?st.att:{})}catch(e){}
      if(m){m.position.set(.005,-.065,0);R.b.hand_r.add(m);rp.gunM=m}   /* world models are built muzzle-forward (-Z), like the blade */}}}
// right arm carry / aim for a held gun (after ACT.update posed the bones): forearm forward, hand turned so the gun lies along the look
const _gq=new THREE.Quaternion(),_gq2=new THREE.Quaternion(),_gm=new THREE.Matrix4(),_gz=new THREE.Vector3();
function gunArm(rp,dt){const R=rp.R;if(!R||!rp.gunM||rp.gunR!==R||!R.st.vis||rp.s!==1||rp.inFrame||R.st.ride)return;const b=R.b,aw=rp.f&(FL.GUN|FL.RELOAD)?1:0;
  rp.gunA=(rp.gunA||0)+(aw-(rp.gunA||0))*Math.min(1,dt*(aw?16:5));const w=.55+.45*rp.gunA;
  b.uarm_r.rotation.x=lerp(b.uarm_r.rotation.x,.25+.25*rp.gunA,w);b.uarm_r.rotation.z=lerp(b.uarm_r.rotation.z,.12,w);b.farm_r.rotation.x=lerp(b.farm_r.rotation.x,1.05+.25*rp.gunA,w);
  R.g.updateMatrixWorld(true);const cp=Math.cos(rp.pitch);_gz.set(-Math.sin(rp.yaw)*cp,Math.sin(rp.pitch),-Math.cos(rp.yaw)*cp);   // look dir; lookAt(0,look) puts the hand's -Z (gun) on it
  _gm.lookAt(_c.set(0,0,0),_gz,UP1);_gq.setFromRotationMatrix(_gm);b.hand_r.parent.getWorldQuaternion(_gq2);_gq2.invert().multiply(_gq);b.hand_r.quaternion.slerp(_gq2,w);b.hand_r.updateMatrixWorld(true)}
function ensureAvatar(rp){const mode=MODES[M.mode],r=rosterMap().get(rp.id),team=r?r.t:-1,col=colorOf(rp.id),type=mode.teams&&team>=0&&team<2?(team?'pilot_a':'pilot_c'):'pilot',key=type+col;
  rp.team=team;rp.color=col;
  if(rp.R&&rp.colorK!==key){unGun(rp);G.ACT.pilotRemove(rp.R);rp.R=null}
  if(!rp.R){rp.R=G.ACT.pilotMake(type,col);G.scene.add(rp.R.g);rp.colorK=key;rp.R.st.snap=true}
}
function ensureEnt(rp){if(rp.ent)return;const e={mp:true,type:'pilot',peer:rp.id,pos:new THREE.Vector3(),vel:new THREE.Vector3(),hp:100,rad:.9,r:.4,h:1.8,dead:false,flash:0,stun:0,center(){return this.pos.clone().add(UP1)}};
  const m=new THREE.Mesh(PCYL,PMAT);m.userData.e=e;e.mesh=m;rp.ent=e}
function syncEnt(rp,want){const en=G.enemies,em=G.eMeshes;if(!en||!em)return;const e=rp.ent;if(!e)return;const iE=en.indexOf(e),iM=em.indexOf(e.mesh);
  if(want){if(iE<0)en.push(e);if(iM<0)em.push(e.mesh)}else{if(iE>=0)en.splice(iE,1);if(iM>=0)em.splice(iM,1)}}
function removeEnt(rp){if(rp.ent)syncEnt(rp,false)}
function frameHP(rp){try{const F=WB.frames,lo=rp.x&&rp.x.lo;const t=F&&F.byId&&Array.isArray(lo)?F.byId[F.fromCode(lo[2])]:null;return t&&t.hp>0?t.hp:2500}catch(e){return 2500}}
function ensureFrameEnt(rp){const fr=rp.fr;if(fr.ent)return;const px=G.ACT.hitProxy('mech');const e={mp:true,type:'mech',peer:rp.id,isFrame:true,pos:new THREE.Vector3(),vel:new THREE.Vector3(),hp:frameHP(rp),rad:2.6,r:1.6,h:6,dead:false,flash:0,stun:0,center(){return this.pos.clone().add(_c.set(0,3.5,0))},px};
  for(const m of px.hit)m.userData.e=e;fr.ent=e}
function syncFrameEnt(rp,want){const fr=rp.fr;if(!fr||!fr.ent)return;const en=G.enemies,em=G.eMeshes,e=fr.ent,i=en.indexOf(e);
  if(want){if(i<0){en.push(e);for(const m of e.px.hit)em.push(m)}}else if(i>=0){en.splice(i,1);for(const m of e.px.hit){const j=em.indexOf(m);if(j>=0)em.splice(j,1)}}}
function removeFrameEnt(rp){if(rp.fr&&rp.fr.ent)syncFrameEnt(rp,false)}
// after reset() (new arrays): re-add every live hostile entity
function onReset(){if(!M.room)return;for(const rp of M.peers.values()){if(rp.ent&&rp.alive&&!rp.inFrame&&isEnemyId(rp.id)&&MP.live)syncEnt(rp,true);if(rp.fr&&rp.fr.ent&&isEnemyId(rp.id)&&MP.live)syncFrameEnt(rp,true)}}

// interpolation: render time = now - clock offset - 100 ms; lerp between the bracketing snapshots, extrapolate <= 200 ms
function sample(buf,rt,outP,outV,o){let a=null,b=null;
  for(const s of buf){if(!s.ok)continue;if(s.t<=rt&&(!a||s.t>a.t))a=s;if(s.t>=rt&&(!b||s.t<b.t))b=s}
  if(!a&&!b)return false;
  if(a&&b&&b!==a){const k=(rt-a.t)/(b.t-a.t);outP.lerpVectors(a.p,b.p,k);outV.lerpVectors(a.v,b.v,k);if(o){o.y=a.y+angD(b.y,a.y)*k;o.pi=lerp(a.pi,b.pi,k);o.f=b.f;o.wn=b.wn;o.g=b.g;o.hp=b.hp;o.ff=b.f;o.gy=b.gy}return true}
  const s=a||b;const ex=a?cl((rt-a.t)/1000,0,EXTRAP/1000):0;outP.copy(s.p).addScaledVector(s.v,ex);outV.copy(s.v);
  if(o){o.y=s.y;o.pi=s.pi;o.f=s.f;o.wn=s.wn;o.g=s.g;o.hp=s.hp;o.ff=s.f;o.gy=s.gy}return true}
const SO={y:0,pi:0,f:0,wn:0,g:null,hp:0,ff:0,gy:0};
function updRemote(rp,dt,t){const active=MP.live||G.state==='spec'||G.state==='mpend';
  const silent=t-rp.lastRecv>SILENT,show=active&&(rp.s===1||rp.s===2)&&!silent;
  if(!show){if(rp.R){rp.R.st.vis=false}syncEnt(rp,false);if(rp.fr){if(rp.fr.R&&(!active||!rp.hasFrame)){G.ACT.remoteFrameRemove(rp.fr.R);rp.fr.R=null}syncFrameEnt(rp,false);if(!rp.hasFrame||!active){rp.fr=null}}
    if(rp.s!==2)rp.deadT=-1;return}
  ensureAvatar(rp);const R=rp.R,st=R.st,rt=t-(rp.off||0)-DELAY;
  if(sample(rp.buf,rt,rp.pos,rp.vel,SO)){rp.yaw=SO.y;rp.pitch=SO.pi;rp.f=SO.f;rp.wn=SO.wn;rp.grap=SO.g}
  if(rp.snap){st.snap=true;rp.snap=false}
  // death state
  if(rp.s===2){if(rp.deadT<0)rp.deadT=0;rp.deadT+=dt}else rp.deadT=-1;
  const inF=rp.inFrame;
  remoteGun(rp);st.vis=!inF;st.pos.copy(rp.pos);st.vel.copy(rp.vel);st.yaw=rp.yaw;st.pitch=rp.pitch;st.f=rp.gunM?rp.f&~(FL.GUN|FL.RELOAD):rp.f;st.wn=rp.wn;st.grap=rp.grap?rp.grapV.copy(rp.grap):null;st.dead=rp.deadT;
  rp.swT+=dt;st.sw=Math.min(1,rp.swT*5);st.sd=rp.sd;if(rp.swPend){rp.swPend=false;if(rp.sd!==0)sfx3('swish',rp.pos,.5,1.3,40)}
  if(rp.ent){rp.flash=Math.max(0,rp.flash-dt)}st.flash=rp.flash;
  // rodeo ride (another lane): x.ride=[ownerId,k] -> on that frame's back socket
  st.ride=null;st.rk=0;if(rp.x&&Array.isArray(rp.x.ride)){const own=rp.x.ride[0];const o=own===M.myId?(G.frame&&G.frame.g):(M.peers.get(own)||{}).fr;const g=own===M.myId?o:o&&o.R&&o.R.g;if(g){st.ride=g;st.rk=fin(rp.x.ride[1])?cl(rp.x.ride[1],0,1):0}}
  // hostile entity for the game's blade / lunge / hitscan / splash (rendered position)
  ensureEnt(rp);const e=rp.ent;e.pos.copy(st.ride?R.g.position:rp.pos);e.vel.copy(rp.vel);e.dead=rp.s!==1;e.hp=rp.hp;e.mesh.position.set(e.pos.x,e.pos.y+.9,e.pos.z);e.mesh.updateMatrixWorld(true);
  syncEnt(rp,MP.live&&rp.s===1&&!inF&&isEnemyId(rp.id));
  // remote sidearm tracers
  if(rp.gcPend>0){rp.gcT-=dt;if(rp.gcT<=0){rp.gcPend--;rp.gcT=.06;remoteShot(rp,false)}}
  // frame
  if(rp.hasFrame){if(!rp.fr)rp.fr={R:null,ent:null,col:'',was:null,firing:0,jetT:0};const fr=rp.fr;if(!fr.R){fr.R=G.ACT.remoteFrameMake();G.scene.add(fr.R.g)}
    if(WB.frames&&WB.frames.remote)try{WB.frames.remote(fr.R,rp.x&&Array.isArray(rp.x.lo)?rp.x.lo[2]|0:0)}catch(e){}
    const F=fr.R.F;sample(rp.fbuf,rt,F.pos,F.vel,null);F.own.pos.copy(rp.inFrame?F.pos:rp.pos);if(rp.inFrame)F.own.pos.y-=999;
    const fs=latestF(rp);if(fs){F.yaw=sampleYaw(rp,rt,F.yaw);F.dropping=!!(fs.f&1);F.piloted=!!(fs.f&2);F.gy=fs.gy;fr.hp=fs.hp;fr.firing=fs.f&4;fr.jet=fs.f&8}
    if(fr.was===true&&!F.dropping){G.boom(_a.copy(F.pos).add(UP1),10,0xffb070);sfx3('big',F.pos,1,.7,260)}fr.was=F.dropping;
    F.flash=Math.max(0,(F.flash||0)-dt);
    ensureFrameEnt(rp);const fe=fr.ent;fe.pos.copy(F.pos);fe.hp=fr.hp;fe.px.hg.position.copy(F.pos);fe.px.hg.rotation.y=F.yaw;fe.px.hg.updateMatrixWorld(true);
    syncFrameEnt(rp,MP.live&&!F.dropping&&isEnemyId(rp.id));
    if(fr.firing&&F.piloted){fr.cannonT-=dt;if(!(fr.cannonT>0)){fr.cannonT=.066;remoteShot(rp,true)}}
    if(fr.jet&&F.piloted){fr.jetT-=dt;if(!(fr.jetT>0)){fr.jetT=.06;for(const s of[-1,1]){_a.set(Math.cos(F.yaw)*s*.9+Math.sin(F.yaw)*1.1,1.2,-Math.sin(F.yaw)*s*.9+Math.cos(F.yaw)*1.1).add(F.pos);G.boom(_a,.6,0xff9a3a)}}}}
  else if(rp.fr){if(rp.fr.R){G.ACT.remoteFrameRemove(rp.fr.R)}syncFrameEnt(rp,false);rp.fr=null}
  // footsteps (spatial)
  if(st.vis&&rp.s===1&&(rp.f&FL.GROUND)&&!(rp.f&FL.SLIDE)){const sp=Math.hypot(rp.vel.x,rp.vel.z);if(sp>3){rp.stepPh+=dt*(1.6+.09*Math.min(sp,14));if(rp.stepPh>=1){rp.stepPh-=1;sfx3('step',rp.pos,.45,1.1,45)}}}}
function latestF(rp){let s=null;for(const b of rp.fbuf)if(b.ok&&(!s||b.t>s.t))s=b;return s}
function sampleYaw(rp,rt,cur){let a=null,b=null;for(const s of rp.fbuf){if(!s.ok)continue;if(s.t<=rt&&(!a||s.t>a.t))a=s;if(s.t>=rt&&(!b||s.t<b.t))b=s}if(a&&b&&a!==b){const k=(rt-a.t)/(b.t-a.t);return a.y+angD(b.y,a.y)*k}const s=a||b;return s?s.y:cur}
// a remote shot: tracer from the avatar's sidearm (or the frame's cannons) along its look direction to the first world hit
// remote grapple cable: a thin team-coloured strand from the avatar's left wrist launcher to the reported hook point
// (runs in MP.post, after ACT.update has posed the bones this frame, so the strand starts exactly at the hand)
const CABG=THREEok?new THREE.CylinderGeometry(.022,.022,1,5,1,true).translate(0,.5,0):null;
function cable(rp){const R=rp.R,on=!!(R&&R.st.vis&&rp.grap&&rp.s===1&&!rp.inFrame&&R.g.parent&&R.b&&R.b.hand_l);
  if(!on){if(rp.cab)rp.cab.visible=false;return}
  if(!rp.cab){rp.cab=new THREE.Mesh(CABG,new THREE.MeshBasicMaterial());rp.cab.frustumCulled=false;rp.cab.renderOrder=2}
  if(rp.cabK!==rp.color){rp.cabK=rp.color;rp.cab.material.color.set(rp.color).multiplyScalar(1.6)}
  if(rp.cab.parent!==R.g.parent)R.g.parent.add(rp.cab);
  R.b.hand_l.getWorldPosition(_a);_b.subVectors(rp.grap,_a);const L=_b.length();if(L<.3||L>120){rp.cab.visible=false;return}
  rp.cab.position.copy(_a);rp.cab.quaternion.setFromUnitVectors(UP1,_b.multiplyScalar(1/L));rp.cab.scale.set(1,L,1);rp.cab.visible=true}
function remoteShot(rp,cannon){const R=rp.R;let o=_a;
  if(cannon&&rp.fr&&rp.fr.R){const fR=rp.fr.R,s=(rp.cs=(rp.cs||1)*-1);const gb=fR.b[s<0?'gun_l':'gun_r'];if(gb){fR.g.updateMatrixWorld(true);o.set(0,0,-1.6).applyMatrix4(gb.matrixWorld)}else o.copy(rp.fr.R.F.pos).add(_c.set(0,4.4,0))}
  else if(R&&rp.gunM&&rp.gunR===R){R.g.updateMatrixWorld(true);rp.gunM.userData.muzzle.getWorldPosition(o)}
  else if(R&&R.b.hand_l){R.g.updateMatrixWorld(true);o.set(-.352,1.0,-.18).applyMatrix4(R.g.matrixWorld);R.b.hand_l.getWorldPosition(o)}else o.copy(rp.pos).add(UP1);
  const cp=Math.cos(rp.pitch);_b.set(-Math.sin(rp.yaw)*cp,Math.sin(rp.pitch),-Math.cos(rp.yaw)*cp);
  const eye=_c.copy(cannon&&rp.fr&&rp.fr.R?rp.fr.R.F.pos:rp.pos);eye.y+=cannon?5.4:1.6;const h=G.rayHit(eye,_b,300);const end=h?h.point:eye.clone().addScaledVector(_b,300);
  const gs=!cannon&&rp.gunSt;
  if(gs&&gs.proj){const pj=gs.proj;try{if(G.state==='play'||G.state==='spec')G.fire('v',o.clone(),_b.clone(),cl(+pj.speed||60,10,200),0,cl(+pj.r||3,.5,8),pj.color||0xffa040,cl(+pj.size||.3,.1,.8))}catch(e){}}
  else try{const n=gs&&gs.pellets>1?3:1;for(let i=0;i<n;i++){const e2=i?end.clone().add(_c.set(Math.random()-.5,Math.random()-.5,Math.random()-.5).multiplyScalar(end.distanceTo(o)*.06)):end;
      G.FX.tracer(o.clone(),e2,cannon?0xffb060:gs&&gs.tracer!=null?gs.tracer:0xffd9a0)}if(h&&G.FX.impact)G.FX.impact(h.point,h.n||UP1,_b,cannon)}catch(e){}
  let sn=null;if(gs&&WB.weapons&&WB.weapons.sound)try{sn=WB.weapons.sound(gs,'shot')}catch(e){}
  if(sn&&sn[0])sfx3(sn[0],o,cl(+sn[1]||.4,0,1)*.9,+sn[2]||1,gs.quiet?50:110);else sfx3('laser',o,cannon?.3:.4,cannon?.75:1,cannon?140:110)}

/* ------------------------------------------------------------------------------------------------ events */
const RATE={h:25,rk:15,sl:4,k:4,fd:3,pa:6},KNOWN={h:1,k:1,pa:1,fd:1,rk:1,sl:1},PERISH={h:1,pa:1,rk:1,sl:1};   // PERISH: moments that are dropped when stale
function rateOk(rp,k){const t=now(),r=rp.rate[k]||(rp.rate[k]={n:0,t:t});if(t-r.t>1000){r.t=t;r.n=0}r.n++;return r.n<=(RATE[k]||10)}
const LIS={};
// a tab that stalled (background, hitch) and comes back does not replay old hits, stuns, rockets or slams all at once
// hits addressed to other pilots are skipped before the rate window, so they never use up my share
function processEvents(){const t=now();for(const rp of M.peers.values()){if(!rp.evq.length)continue;const q=rp.evq;rp.evq=[];for(const[k,d,rt]of q){if(PERISH[k]&&t-rt>EV_STALE)continue;if(k==='h'&&(!d||d.to!==M.myId))continue;if(!rateOk(rp,k))continue;try{handleEv(rp,k,d)}catch(e){console.warn('mp ev',k,e)}}}}
const v3of=a=>isV3(a)?new THREE.Vector3(cl(a[0],-400,400),cl(a[1],-50,400),cl(a[2],-400,400)):null;
// per-event damage ceiling (same on both ends): hits are summed per target per presence write, so the rapid hitscan weapons may
// carry two rounds in one event (cannons fire every 65 ms, writes go out every 50-67 ms)
const capOf=(w,frame)=>frame&&CAPF[w]?CAPF[w]:CAP[w]*(frame&&w==='b'?1.6:1)*(w==='c'||w==='g'?2:1);
function handleEv(rp,k,d){const ms=M.ms,ep=ms&&ms.ep;
  if(k==='h'){if(d.to!==M.myId||!MP.live||M.dead||G.state!=='play'||!ms||ms.ph!=='live')return;if(!isEnemyId(rp.id))return;
    const w=typeof d.w==='string'&&CAP[d.w]!=null?d.w:null;if(!w||!fin(d.d)||d.d<=0)return;let dmg=Math.min(d.d,capOf(w,!!d.f));
    // plausibility: attacker's latest reported position vs mine
    const ap=rp.pos,me=(d.f||G.inMech)&&G.frame?G.frame.pos:G.P.pos,dist=ap.distanceTo(me);if(dist>RANGE[w])return;
    rp.dmgWin=(rp.dmgWin&&now()-rp.dmgWin.t<1000)?rp.dmgWin:{t:now(),d:0};if(rp.dmgWin.d+dmg>2200)return;rp.dmgWin.d+=dmg;
    if(d.f){const F=G.frame;if(!F)return;M.frameCredit={id:rp.id,w,t:now()};if(G.inMech){G.hurt(dmg,ap.clone().add(UP1))}else{F.hp-=dmg;if(F.hp<=0){G.wreckFrame();frameLost()}}return}
    if(G.inMech)return;
    if(w==='b'&&G.P.parryT>0){const perfect=G.parried();evPush('pa',{to:rp.id,pf:perfect?1:0});sendSoon();return}
    if(BLOCKW[w]&&G.P.parryT>0&&WB.loadout&&WB.loadout.blockShot){let bk=0;try{bk=WB.loadout.blockShot(ap.clone().add(UP1),dmg)}catch(e){}if(bk){msfx('clang',bk===2?.8:.5,bk===2?.8:1.35);return}}
    M.credit={id:rp.id,w,t:now()};if(w==='b'&&isV3(d.kb)){const kb=v3of(d.kb);if(kb.length()<14)G.P.vel.add(kb)}
    G.hurt(dmg,ap.clone().add(UP1));return}
  if(k==='k'){const by=typeof d.by==='string'?d.by:'',w=typeof d.w==='string'&&WNAME[d.w]?d.w:'';
    if(fin(d.ep)&&ep&&d.ep!==ep)return;
    // one death per life: the sender must have been seen alive since its last death, which was at least ~a respawn ago
    const tk=now();if(!rp.aliveSeen||rp.kAt&&tk-rp.kAt<(RESPAWN-.5)*1000)return;rp.aliveSeen=false;rp.kAt=tk;logKill(rp.id,by);
    killFeed(by,rp.id,w);rp.deaths++;if(by===M.myId&&rp.id!==M.myId&&isEnemyId(rp.id)){M.matchK++;onMyKill(rp,w)}else{const kp=M.peers.get(by);if(kp)kp.kills++}
    hostKill(rp.id,by);return}
  if(k==='pa'){if(d.to!==M.myId||!MP.live||M.dead||!isEnemyId(rp.id))return;const bt=M.bladeTo.get(rp.id);if(!bt||now()-bt>1500)return;M.bladeTo.delete(rp.id);   // only a blade I just swung at them
    const P=G.P;P.vel.multiplyScalar(.25);P.meleeCD=Math.max(P.meleeCD,.9);P.gunCD=Math.max(P.gunCD,.7);P.lunge=null;G.shake=Math.max(G.shake,.3);
    G.hint(d.pf?'Perfect parry · stunned':'Parried');msfx('clang',.8,.7);return}
  if(k==='fd'){const by=typeof d.by==='string'?d.by:'';if(rp.fr&&rp.fr.R){G.ACT.remoteFrameWreck(rp.fr.R);_a.copy(rp.fr.R.F.pos).add(_c.set(0,3,0));G.boom(_a,8);sfx3('big',_a,1,.8,280);rp.fr.R=null}
    if(rp.fr){syncFrameEnt(rp,false);rp.fr=null}feedFrame(by,rp.id,d.w);return}
  if(k==='rk'){const o=v3of(d.o),dir=v3of(d.d);if(!o||!dir||dir.lengthSq()<.5)return;dir.normalize();
    // launch from the sender's rocket pod on its (interpolated) frame, so the salvo leaves the pods everyone sees (no frame here: no rocket)
    const fR=rp.fr&&rp.fr.R;if(!fR||fR.F.pos.distanceTo(o)>30)return;if(fR.pods&&fR.pods[0]){const pb=fR.pods[d.s===1?1:0];fR.g.updateMatrixWorld(true);pb.getWorldPosition(_b);if(_b.distanceTo(o)<12)o.copy(_b).addScaledVector(dir,1.2)}if(G.state==='play'||G.state==='spec')G.fire('v',o,dir,55,0,5,0xffa040,.35);sfx3('rocket',o,.4,1,160);return}
  if(k==='sl'){const p=v3of(d.p);if(!p)return;const f=fin(d.f)?cl(d.f,0,200):10;try{G.FX.slam(p,f)}catch(e){}G.boom(_a.copy(p).add(_c.set(0,.5,0)),4+Math.min(f*.1,4),0x7fe6ff);sfx3('low',p,.9,1,120);return}
  // other lanes (WB.mp.on(type,fn))
  const L=LIS[k];if(L)for(const fn of L.slice())try{fn(d,pubPeer(rp))}catch(e){console.warn(e)}}

/* ------------------------------------------------------------------------------------------------ local combat glue (called from the game hooks) */
MP.damage=function(e,d){if(!MP.live||!e||e.dead||!fin(d)||d<=0)return;const w=DSRC[G.dsrc]||'g';const fr=!!e.isFrame;
  const key=e.peer+(fr?'f':'p');let h=M.hitQ.get(key);if(!h){h={to:e.peer,d:0,w};if(fr)h.f=1;M.hitQ.set(key,h)}
  if(h.d>0){M.hitUrgent=true;sendSoon()}   // second hit on this target inside the batch window: send now, so a batch never sums past the per-event cap
  h.d=Math.min(Math.round((h.d+d)*10)/10,capOf(w,fr));h.w=w;
  if(w==='b'&&!fr){const c=G.camDir();h.kb=[r1(c.x*6),r1(Math.max(0,c.y)*6+2),r1(c.z*6)]}
  G.hitMark(false);e.flash=.09;const rp=M.peers.get(e.peer);if(rp){if(fr&&rp.fr&&rp.fr.R)rp.fr.R.F.flash=.09;else rp.flash=.09}
  if(!G.frame)G.core=Math.min(100,G.core+G.cm()*d*.05);if(w==='b'||w==='s'||w==='d'||w==='r'){M.hitUrgent=true;sendSoon()}};
function onMyKill(rp,w){G.hitMark(true);G.styleAdd(60,'Eliminated');const P=G.P;if(!G.inMech&&!P.ground)G.styleAdd(25,'Airborne');if(Math.hypot(P.vel.x,P.vel.z)>25)G.styleAdd(20,'Blur');
  msfx('kill',.7);if(!G.inMech)P.hp=Math.min(G.MAXHP(),P.hp+(w==='b'?10:4));if(!G.frame)G.core=Math.min(100,G.core+G.cm()*5);
  centerMsg('Eliminated',rp.name,1.1,'#fff')}
MP.die=function(){if(!MP.live||M.dead)return;M.dead=true;M.deadT=0;MP.hold=true;M.matchD++;const P=G.P;M.deathPos=P.pos.clone();
  const c=M.credit&&now()-M.credit.t<10000?M.credit:null;M.killer=c?c.id:null;evPush('k',{by:c?c.id:'',w:c?c.w:'',ep:M.ms?M.ms.ep:0});sendSoon();
  logKill(M.myId,c?c.id:'');hostKill(M.myId,c?c.id:'');killFeed(c?c.id:'',M.myId,c?c.w:'');
  P.slide=false;P.grap=null;P.wall=null;P.slam=false;P.lunge=null;P.vault=null;P.vel.set(0,0,0);G.setVM(false);
  centerMsg('Eliminated',c?'by '+nameOf(c.id)+' · '+(WNAME[c.w]||''):'',RESPAWN,'#ff4a2e');msfx('glitch',.6,.7);M.credit=null};
function frameLost(){if(!MP.live)return;const c=M.frameCredit&&now()-M.frameCredit.t<10000?M.frameCredit:null;evPush('fd',{by:c?c.id:'',w:c?c.w:''});sendSoon();feedFrame(c?c.id:'',M.myId,c?c.w:'');
  for(const fn of FLL)try{fn(c?c.id:null,c?c.w:null)}catch(e){}M.frameCredit=null}
MP.frameLost=frameLost;const FLL=[];
// sim tick while dead (death cam) or frozen (pre-match countdown)
MP.holdTick=function(dt){const P=G.P,cam=G.camera;
  if(M.dead){M.deadT+=dt;const k=sm(0,.7,M.deadT),dp=M.deathPos||P.pos;let tg=null;const kr=M.killer&&M.peers.get(M.killer);if(kr&&kr.s===1&&now()-kr.lastRecv<SILENT)tg=_b.copy(kr.pos).add(_c.set(0,1.2,0));
    const look=tg||_b.copy(dp).add(_c.set(0,.8,0));const back=_a.copy(dp).sub(look);back.y=0;if(back.lengthSq()<1e-4)back.set(Math.sin(G.yaw),0,Math.cos(G.yaw));back.normalize();
    const want=_c.copy(dp).addScaledVector(back,3.2*k);want.y=dp.y+1.6+2.6*k;cam.position.lerp(want,dmp(6,dt));
    const dx=look.x-cam.position.x,dy=look.y-cam.position.y,dz=look.z-cam.position.z,yw=Math.atan2(-dx,-dz),pt=Math.atan2(dy,Math.hypot(dx,dz));
    G.yaw+=angD(yw,G.yaw)*dmp(4,dt);G.pitch+=(cl(pt,-1.4,1.4)-G.pitch)*dmp(4,dt);G.roll*=1-dmp(8,dt);
    if(M.deadT>=RESPAWN&&M.ms&&M.ms.ph==='live')respawn();return}
  cam.position.set(P.pos.x,P.pos.y+1.6,P.pos.z)};
function respawn(){const P=G.P,sp=pickSpawn();P.pos.copy(sp.p);P.vel.set(0,0,0);P.hp=G.MAXHP();P.hurtT=9;P.slide=false;P.wall=null;P.grap=null;P.slam=false;P.lunge=null;P.vault=null;P.dashN=G.MAXD();P.ammo=G.MAXA();P.reload=0;
  P.parryT=0;P.landOff=0;P.stepOff=0;P.ground=true;P.wasGround=true;P.jumps=1;P.slamStore=0;P.slamBounce=0;G.yaw=sp.yaw;G.pitch=0;G.roll=0;G.eyeY=1.6;
  G.camera.position.set(P.pos.x,P.pos.y+1.6,P.pos.z);G.camPrev.copy(G.camera.position);G.camCur.copy(G.camera.position);G.setVM(true);
  M.dead=false;MP.hold=M.frozen;M.deadT=0;M.killer=null;centerMsg('',null,0);msfx('up',.5,1.1);try{WB.loadout&&WB.loadout.respawn&&WB.loadout.respawn()}catch(e){}sendSoon()}

/* spawns: open street-level points (deterministic scan of the map); team modes use opposite sides; pick the one farthest from hostiles */
let SPW=null;
function buildSpawns(){SPW=[];for(let x=-250;x<=250;x+=12.5)for(let z=-250;z<=250;z+=12.5){const p=new THREE.Vector3(x,0,z);const gy=G.groundAt(x,z);if(gy>.3)continue;p.y=gy;if(G.blocked(p,1.2,3))continue;
  if(G.blocked(new THREE.Vector3(x,gy+.2,z),3.5,2.2))continue;SPW.push(p)}}
function pickSpawn(first){if(!SPW)buildSpawns();const mode=MODES[M.mode];let C=SPW.filter(p=>Math.abs(p.x)<170&&Math.abs(p.z)<170);if(!C.length)C=SPW;
  // team modes: Cyan spawns on the west side, Amber on the east (100-300 m apart); free-for-all: anywhere in the inner city
  if(mode.teams&&(M.team===0||M.team===1)){const s=M.team===0?-1:1;const side=C.filter(p=>p.x*s>50&&p.x*s<150&&Math.abs(p.z)<130);if(side.length)C=side}
  // first deploy of a match: everyone deploys in the same instant, so 'farthest from hostiles' sent team-mates to the same point;
  // spread by roster slot instead (team side sorted north-south, free-for-all sorted around the centre)
  if(first){const ro=[];for(const[id,r]of rosterMap())if(!mode.teams||r.t===M.team)ro.push(id);const n=ro.length,idx=ro.indexOf(M.myId);
    if(idx>=0&&n>1&&C.length>=n*2){const key=mode.teams?(p=>p.z):(p=>Math.atan2(p.z,p.x));const S=C.slice().sort((a,b)=>key(a)-key(b));
      const lo=Math.floor(idx/n*S.length),hi=Math.max(lo+1,Math.floor((idx+.7)/n*S.length));const p=S[lo+Math.floor(crand()*(hi-lo))];return{p:p.clone(),yaw:Math.atan2(p.x,p.z)}}}
  const foes=[],pals=[];for(const rp of M.peers.values())if(rp.s===1)(isEnemyId(rp.id)?foes:pals).push(rp.pos);
  // farthest from hostiles, but never on top of a teammate (team-mates deploying together used to land on the same point)
  let best=null,bs=-Infinity;const tries=Math.min(C.length,60);for(let i=0;i<tries;i++){const p=C[Math.floor(crand()*C.length)];let d=1e9;for(const f of foes)d=Math.min(d,f.distanceTo(p));if(!foes.length)d=crand()*100;else d=Math.min(d,110)*(.85+crand()*.3);   // beyond ~110 m every point is safe: jitter so pilots killed together do not respawn on one spot
    for(const f of pals)if(f.distanceTo(p)<6){d-=1e4;break}if(d>bs){bs=d;best=p}}
  if(!best)best=new THREE.Vector3(0,0,0);const yaw=Math.atan2(best.x,best.z);   // face the city centre
  return{p:best.clone(),yaw}}

/* ------------------------------------------------------------------------------------------------ local match flow */
function myTeam(){const r=rosterMap().get(M.myId);return r?r.t:-2}
function flow(dt){const ms=M.ms;if(!M.room||!ms)return;M.team=myTeam();const st=G.state;
  if(ms.ph==='lobby'&&M.lastPh&&M.lastPh!=='lobby'){M.rq[1]=0;sendSoon()}M.lastPh=ms.ph;
  // lobby: everyone in the menu
  if(ms.ph==='lobby'){if(MP.live||st==='spec'||st==='mpend'){endLocal(false)}return}
  if(ms.ph==='count'||ms.ph==='live'){
    const slotted=M.team>=0;
    if(slotted&&M.deployedEp!==ms.ep){deploy();return}
    if(slotted&&MP.live){M.frozen=ms.ph==='count';MP.hold=M.dead||M.frozen;if(ms.ph==='live'&&M.wasCount){M.wasCount=false;centerMsg('Go',null,.9,'#7dff8a',true);msfx('bell',.6,1.3)}if(ms.ph==='count'){M.wasCount=true;const n=Math.ceil(COUNT-phaseT());if(n!==M.lastN){M.lastN=n;centerMsg(String(Math.max(1,n)),'Match starts',1.05,'#fff',true);msfx('marker',.6,1)}}}
    if(!slotted&&st!=='spec'&&!MP.live){spectate();return}
    if(!slotted&&MP.live){endLocal(false);spectate();M.deployedEp=0;return}}
  if(ms.ph==='end'&&M.endShownEp!==ms.ep&&(MP.live||st==='spec')){showEnd()}}
function deploy(){const ms=M.ms;M.deployedEp=ms.ep;M.matchK=0;M.matchD=0;M.dead=false;M.credit=null;M.frameCredit=null;
  G.$('mpend').hidden=true;
  MP.live=true;G.reset();const sp=pickSpawn(true),P=G.P;P.pos.copy(sp.p);G.yaw=sp.yaw;G.pitch=0;G.camera.position.set(P.pos.x,P.pos.y+1.6,P.pos.z);G.camPrev.copy(G.camera.position);G.camCur.copy(G.camera.position);
  M.frozen=ms.ph==='count';MP.hold=M.frozen;M.lastN=-1;M.wasCount=M.frozen;G.start();showMPUI(true);MP.menu=false;
  if(!window.wb||!wb.manual){M.wantLock=true;try{G.lock()}catch(e){}}sendSoon()}
function spectate(){G.$('menu').hidden=true;G.$('mpend').hidden=true;G.state='spec';MP.live=false;MP.hold=false;showMPUI(false);M.specId=null}
function endLocal(toMenuNow){const wasPlay=G.state==='play';MP.live=false;MP.hold=false;MP.menu=false;M.dead=false;
  for(const rp of M.peers.values()){syncEnt(rp,false);if(rp.fr)syncFrameEnt(rp,false)}
  G.state='menu';if(document.pointerLockElement)try{document.exitPointerLock()}catch(e){}G.reset();
  ['pause','over','hud','mpend'].forEach(i=>{const e=G.$(i);if(e)e.hidden=true});restorePause();G.setVM(true);if(WB.weather&&WB.weather.targets)WB.weather.targets.length=0;G.$('menu').hidden=false;hideMPUI();showPanel('mp',false);try{G.renderProfile()}catch(e){}}
function showEnd(){const ms=M.ms,mode=MODES[M.mode];M.endShownEp=ms.ep;const wasPlay=MP.live;
  G.state='mpend';MP.hold=false;if(document.pointerLockElement)try{document.exitPointerLock()}catch(e){}G.$('hud').hidden=true;G.$('pause').hidden=true;MP.menu=false;
  const box=G.$('mpend'),c=box.querySelector('.card');c.textContent='';
  let title='Draw',tc='#f6efe6',sub='';const myT=M.team;
  if(mode.teams){if(ms.win===0||ms.win===1){title=TEAMN[ms.win]+' wins';tc=TEAMC[ms.win];sub=myT===ms.win?'Victory':myT>=0?'Defeat':'';}}
  else if(typeof ms.win==='string'){title=nameOf(ms.win)+' wins';tc=colorOf(ms.win);sub=ms.win===M.myId?'Victory':'';}
  const kick=el('div','mmH');kick.appendChild(el('span','kick',mode.name+' · '+mode.tag+' · '+(sub||'Match over')));c.appendChild(kick);
  const h=el('h1','',title);h.style.color=tc;c.appendChild(h);
  if(mode.teams){const s=el('p','sub',TEAMN[0]+' '+ms.sc[0]+'  ·  '+ms.sc[1]+' '+TEAMN[1]);c.appendChild(s)}
  if(ms.mvp){const m=el('div','mvp');m.style.setProperty('--tc',colorOf(ms.mvp));const d=el('div');d.appendChild(el('small','','Match MVP'));d.appendChild(el('b','',nameOf(ms.mvp)));m.appendChild(d);const r=rosterMap().get(ms.mvp);if(r)m.appendChild(el('span','',r.k+(r.k===1?' elimination · ':' eliminations · ')+r.d+(r.d===1?' death':' deaths')));c.appendChild(m)}
  const sb=el('div');sb.id='mpsbE';sb.appendChild(scoreTable());c.appendChild(sb);
  // XP + stats once per match (only pilots who played)
  if(wasPlay&&M.xpEp!==ms.ep){M.xpEp=ms.ep;const win=mode.teams?ms.win===myT:ms.win===M.myId;const xp=M.matchK*60+(win?300:100)+Math.min(M.matchK,20)*0;
    const st=M.stats;st.matches++;if(win)st.wins++;st.kills+=M.matchK;st.deaths+=M.matchD;st.best=Math.max(st.best,M.matchK);lsSet('wb-mp-stats',st);
    const m=G.meta,lv0=m.level;m.xp+=xp;while(m.xp>=G.xpFor(m.level)){m.xp-=G.xpFor(m.level);m.level++}G.saveMeta();
    const x=el('div','lvrow');x.appendChild(el('b','','+'+xp+' XP'));x.appendChild(el('span','',m.level>lv0?'Level '+m.level+' · level up!':'Level '+m.level));c.appendChild(x);
    const xb=el('div','xpb');const xi=el('i');xi.style.width=(m.xp/G.xpFor(m.level)*100)+'%';xb.appendChild(xi);c.appendChild(xb)}
  c.appendChild(el('p','note','Back to the lobby in a few seconds…'));const bar=el('div','bar');const bi=el('i');bar.appendChild(bi);c.appendChild(bar);requestAnimationFrame(()=>{bi.style.width='100%'});
  const bt=el('div','btns');const lv=el('button','ghost','Leave room');lv.onclick=()=>{box.hidden=true;leaveRoom()};bt.appendChild(lv);c.appendChild(bt);
  box.hidden=false;hideMPUI();msfx(sub==='Victory'?'bell':'glitch',.6,sub==='Victory'?1.2:.8)}

/* ------------------------------------------------------------------------------------------------ in-match UI (overlay canvas, score bar, feed, scoreboard) */
let OV=null,OX=null,UIb=null;
function buildMPUI(){const $=G.$;
  OV=el('canvas');OV.id='mpov';document.body.appendChild(OV);OX=OV.getContext('2d');
  UIb=el('div');UIb.id='mpui';document.body.appendChild(UIb);
  UI.top=el('div','top');UIb.appendChild(UI.top);UI.cen=el('div','cen');UIb.appendChild(UI.cen);UI.hint=el('div','hint');UI.hint.style.display='none';UIb.appendChild(UI.hint);
  UI.spec=el('div','spec');UI.spec.style.display='none';UIb.appendChild(UI.spec);
  const sb=el('div');sb.id='mpsb';document.body.appendChild(sb);UI.sb=sb;
  const end=el('div','ov');end.id='mpend';end.hidden=true;end.appendChild(el('div','card'));document.body.appendChild(end);
  // pause menu (MP): resume / settings / leave match
  const pz=$('pause'),card=pz&&pz.querySelector('.card .btns');if(card){const b=el('button','ghost','Leave match');b.id='mpleave';b.style.display='none';b.onclick=()=>{pz.hidden=true;leaveRoom()};card.appendChild(b);UI.leaveB=b}
  addEventListener('keydown',e=>{if(e.code==='Tab'&&(MP.live||G.state==='spec')){e.preventDefault();if(!M.sbHeld){M.sbHeld=true;drawSB()}}
    if(e.code==='Escape'&&MP.menu&&performance.now()-M.menuOpenAt>120){closePause(false)}});
  addEventListener('keyup',e=>{if(e.code==='Tab'){M.sbHeld=false;UI.sb.style.display='none'}});
  addEventListener('mousedown',e=>{if(G.state==='spec'&&e.target===G.cv||G.state==='spec'&&e.target===document.body){M.specStep=e.button===2?-1:1}});
  const rs=$('resume');if(rs){const r0=rs.onclick;rs.onclick=e=>{if(MP.live){closePause(true);return}if(r0)r0.call(rs,e)}}
  G.cv.addEventListener('click',()=>{if(MP.live&&!MP.menu&&document.pointerLockElement!==G.cv)try{G.lock()}catch(e){}})}
function showMPUI(play){OV.style.display='block';UIb.style.display='block';M.ovOn=true;G.$('top').style.display='none';UI.spec.style.display=play?'none':'block';drawTop(true)}
function hideMPUI(){if(!OV)return;OV.style.display='none';UIb.style.display='none';M.ovOn=false;UI.sb.style.display='none';const t=G.$('top');if(t)t.style.display='';centerMsg('',null,0)}
let cenT=0;function centerMsg(t,s,dur,col,big){if(!UI.cen)return;UI.cen.textContent='';cenT=dur||0;if(!t)return;const b=el('b','',t);if(col)b.style.color=col;UI.cen.appendChild(b);if(s)UI.cen.appendChild(el('span','',s));UI.cen.classList.toggle('big',!!big);UI.cen.style.opacity=1}
let topKey='';
function drawTop(force){const ms=M.ms,mode=MODES[M.mode];if(!ms||!UI.top)return;const T=ms.ph==='live'?DUR-phaseT():ms.ph==='count'?DUR:0,tt=fmtT(T);
  let key=ms.ph+tt+ms.sc.join()+M.team;let me=null,lead=null;if(!mode.teams){const ro=rosterMap();me=ro.get(M.myId);for(const[id,r]of ro)if(!lead||r.k>lead.k)lead={id,k:r.k};key+=(me?me.k:'')+(lead?lead.id+lead.k:'')}
  if(!force&&key===topKey)return;topKey=key;UI.top.textContent='';
  const sc=(lab,v,col,fr)=>{const d=el('div','sc');d.style.setProperty('--tc',col);d.appendChild(el('b','',String(v)));d.appendChild(el('small','',lab));const i=el('i');i.style.transform='scaleX('+cl(fr,0,1)+')';d.appendChild(i);return d};
  const clk=el('div','clk'+(T<60&&ms.ph==='live'?' low':''));clk.appendChild(el('b','',tt));clk.appendChild(el('small','',mode.tag+' · '+(mode.teams?'to '+mode.limit:'first to '+mode.limit)));
  if(mode.teams){UI.top.appendChild(sc(TEAMN[0]+(M.team===0?' · you':''),ms.sc[0],TEAMC[0],ms.sc[0]/mode.limit));UI.top.appendChild(clk);UI.top.appendChild(sc(TEAMN[1]+(M.team===1?' · you':''),ms.sc[1],TEAMC[1],ms.sc[1]/mode.limit))}
  else{UI.top.appendChild(sc('You',me?me.k:0,colorOf(M.myId),(me?me.k:0)/mode.limit));UI.top.appendChild(clk);UI.top.appendChild(sc(lead&&lead.id!==M.myId?nameOf(lead.id):'Leader',lead?lead.k:0,lead?colorOf(lead.id):'#fff',(lead?lead.k:0)/mode.limit))}}
function scoreTable(){const mode=MODES[M.mode],ro=rosterMap(),tb=el('table'),hd=el('tr');for(const h of['Pilot','Elims','Deaths','Link'])hd.appendChild(el('th','',h));tb.appendChild(hd);
  const rows=[...ro.entries()].sort((a,b)=>a[1].t-b[1].t||b[1].k-a[1].k||a[1].d-b[1].d);let lastT=null;
  for(const[id,r]of rows){if(mode.teams&&r.t!==lastT){lastT=r.t;const tr=el('tr','tsep');const td=el('td','',TEAMN[r.t]+' · '+M.ms.sc[r.t]);td.colSpan=4;td.style.color=TEAMC[r.t];tr.appendChild(td);tb.appendChild(tr)}
    const rp=M.peers.get(id),tr=el('tr',(id===M.myId?'me':'')+(rp&&rp.s===2||id===M.myId&&M.dead?' dead':''));const td=el('td');const sw=el('span','mpsw');sw.style.background=colorOf(id);td.appendChild(sw);td.append(nameOf(id)+(id===M.hostId?'  ★':''));tr.appendChild(td);
    tr.appendChild(el('td','',String(r.k)));tr.appendChild(el('td','',String(r.d)));tr.appendChild(el('td','',id===M.myId?'you':linkTxt(rp)));tb.appendChild(tr)}return tb}
// link quality from the age of the pilot's last presence update and its arrival jitter (no fabricated ping numbers)
function linkTxt(rp){if(!rp||!rp.lastRecv)return'—';const age=now()-rp.lastRecv;return age>1500?'lost':age>400||rp.lag>250?'●○○':age>150||rp.lag>120?'●●○':'●●●'}
function drawSB(){if(!UI.sb||!M.ms)return;const mode=MODES[M.mode];UI.sb.textContent='';const h=el('h3','',mode.name+' · '+mode.tag);h.appendChild(el('small','','Room '+M.code+' · '+fmtT(DUR-phaseT())));UI.sb.appendChild(h);UI.sb.appendChild(scoreTable());UI.sb.style.display='block'}
function feedRow(parts){const f=G.$('feed');if(!f)return;const d=el('div','mpk');for(const[t,c,s]of parts){const sp=el(s?'em':'span','',t);if(c)sp.style.color=c;d.appendChild(sp)}f.prepend(d);while(f.children.length>6)f.lastChild.remove();setTimeout(()=>d.remove(),4500)}
function feedMsg(t){if(!MP.live&&G.state!=='spec')return;feedRow([[t,'#f6efe6']])}
// weapon name for the feed: the attacker's loadout (presence x.lo = [weapon idx, attCode, frame type idx]) when it matches the hit code
function wName(by,w){try{const W=WB.weapons,F=WB.frames;const rp=by&&by!==M.myId?M.peers.get(by):null;const lo=by===M.myId?MP.state.lo:rp&&rp.x&&rp.x.lo;
    if(Array.isArray(lo)&&typeof w==='string'&&w.length===1){const d=W&&W.list[lo[0]|0];
      if(d&&('gmqa'.indexOf(w)>=0&&d.cls!=='sword'||w==='b'&&d.cls==='sword'))return d.name;
      if((w==='n'||w==='u')&&F&&F.byId){const t=F.byId[F.fromCode(lo[2])];const p=t&&(w==='n'?t.weapon:t.ability);if(p&&p.name)return p.name}}}catch(e){}
  return WNAME[w]||'✕'}
function killFeed(by,vic,w){if(!MP.live&&G.state!=='spec')return;if(by&&by!==vic)feedRow([[nameOf(by),colorOf(by)],[wName(by,w),'',1],[nameOf(vic),colorOf(vic)]]);else feedRow([[nameOf(vic),colorOf(vic)],['eliminated','',1]])}
function feedFrame(by,owner,w){if(!MP.live&&G.state!=='spec')return;feedRow(by?[[nameOf(by),colorOf(by)],[wName(by,w)+' ✕ frame','',1],[nameOf(owner),colorOf(owner)]]:[[nameOf(owner)+"'s frame",colorOf(owner)],['destroyed','',1]])}

/* markers, edge arrows and radar: one canvas, drawn every rendered frame from the interpolated positions */
const _p=new THREE.Vector3(),_q=new THREE.Vector3();let OW=0,OH=0,ODP=1;
function drawOverlay(){if(!OV||!M.ovOn)return;const dpr=Math.min(devicePixelRatio||1,1.5),W=innerWidth,H=innerHeight;
  if(OW!==W||OH!==H||ODP!==dpr){OW=W;OH=H;ODP=dpr;OV.width=Math.round(W*dpr);OV.height=Math.round(H*dpr)}
  const x=OX;x.setTransform(dpr,0,0,dpr,0,0);x.clearRect(0,0,W,H);const cam=G.camera;cam.updateMatrixWorld();cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  const me=G.inMech&&G.frame?G.frame.pos:G.state==='spec'?cam.position:G.P.pos,cx=W/2,cy=H/2;x.lineJoin='round';
  const list=[];for(const rp of M.peers.values()){if(!rp.R||!(rp.s===1||rp.s===2)||now()-rp.lastRecv>SILENT)continue;if(G.state==='spec'&&rp.id===M.specId)continue;list.push(rp)}
  for(const rp of list){const inF=rp.inFrame&&rp.fr&&rp.fr.R;const base=inF?rp.fr.R.F.pos:(rp.R.st.ride?rp.R.g.position:rp.pos);const top=inF?7.4:2.15;
    marker(x,base,top,rp,inF,W,H,cx,cy,me,cam)}
  for(const rp of list)if(rp.fr&&rp.fr.R&&!rp.inFrame)marker(x,rp.fr.R.F.pos,7.4,rp,2,W,H,cx,cy,me,cam);
  radar(x,list,me,W,H)}
function marker(x,base,top,rp,kind,W,H,cx,cy,me,cam){const col=rp.color,dead=rp.s===2,foe=isEnemyId(rp.id),dist=base.distanceTo(me);
  _p.set(base.x,base.y+top,base.z);_q.copy(_p).applyMatrix4(cam.matrixWorldInverse);const behind=_q.z>-.2;_p.project(cam);
  let sx=(_p.x+1)/2*W,sy=(1-_p.y)/2*H;const m=28,on=!behind&&sx>m&&sx<W-m&&sy>m&&sy<H-m;const dy=base.y-me.y;
  const label=(kind===2?nameOf(rp.id)+' · frame':rp.name),dtxt=Math.round(dist)+' m';
  if(on){const fc=Math.hypot(sx-cx,sy-cy);let a=sm(34,90,fc)*(dead?.4:1);if(a<=.02)return;x.globalAlpha=a;
    const s=cl(1.15-dist/300,.72,1.15);
    if(kind){x.save();x.translate(sx,sy-4);x.rotate(PI/4);x.fillStyle=col;x.strokeStyle='rgba(10,6,16,.9)';x.lineWidth=2.5;const q=7*s;x.strokeRect(-q,-q,2*q,2*q);x.fillRect(-q,-q,2*q,2*q);x.fillStyle='rgba(10,6,16,.85)';x.fillRect(-q*.45,-q*.45,q*.9,q*.9);x.restore()}
    else if(dead){x.strokeStyle='rgba(10,6,16,.9)';x.lineWidth=5;x.beginPath();x.moveTo(sx-6,sy-10);x.lineTo(sx+6,sy+2);x.moveTo(sx+6,sy-10);x.lineTo(sx-6,sy+2);x.stroke();x.strokeStyle=col;x.lineWidth=2.5;x.stroke()}
    else{const w=9*s,h=10*s;x.beginPath();x.moveTo(sx-w,sy-h-2);x.lineTo(sx+w,sy-h-2);x.lineTo(sx,sy-2);x.closePath();x.lineWidth=3;x.strokeStyle='rgba(10,6,16,.9)';x.stroke();x.fillStyle=col;x.fill();
      if(!foe){x.fillStyle='rgba(10,6,16,.85)';x.fillRect(sx-1.5,sy-h-.5,3,h*.55)}}
    x.font='700 '+Math.round(12.5*s)+'px "Chakra Petch",sans-serif';x.textAlign='center';x.textBaseline='bottom';x.lineWidth=3.5;x.strokeStyle='rgba(10,6,16,.88)';
    const ly=sy-(kind?20:14)*s-2;x.strokeText(label,sx,ly);x.fillStyle=col;x.fillText(label,sx,ly);
    x.font='600 '+Math.round(11*s)+'px "Chakra Petch",sans-serif';x.textBaseline='top';const tick=Math.abs(dy)>6?(dy>0?' ▲':' ▼'):'';x.strokeText(dtxt+tick,sx,sy+2);x.fillStyle='rgba(246,239,230,.92)';x.fillText(dtxt+tick,sx,sy+2);x.globalAlpha=1;return}
  // off-screen: arrow on an inset ellipse toward the target (camera-space direction works behind the camera too)
  let ax=_q.x,ay=-_q.y;if(behind&&Math.hypot(ax,ay)<1e-3)ay=1;const an=Math.atan2(ay,ax),rx=W/2-46,ry=H/2-46,ex=cx+Math.cos(an)*rx,ey=cy+Math.sin(an)*ry;
  x.globalAlpha=dead?.4:.95;x.save();x.translate(ex,ey);x.rotate(an);const q=kind?11:10;x.beginPath();x.moveTo(q,0);x.lineTo(-q*.7,-q*.75);x.lineTo(-q*.3,0);x.lineTo(-q*.7,q*.75);x.closePath();
  x.lineWidth=3;x.strokeStyle='rgba(10,6,16,.9)';x.stroke();x.fillStyle=col;x.fill();x.restore();
  x.font='700 11px "Chakra Petch",sans-serif';x.textAlign='center';x.textBaseline='middle';const tx=ex-Math.cos(an)*28,ty=ey-Math.sin(an)*22;x.lineWidth=3;x.strokeStyle='rgba(10,6,16,.88)';
  const t2=(kind===2?'▣ ':'')+dtxt+(Math.abs(dy)>6?(dy>0?' ▲':' ▼'):'');x.strokeText(t2,tx,ty);x.fillStyle='rgba(246,239,230,.95)';x.fillText(t2,tx,ty);x.globalAlpha=1}
function radar(x,list,me,W,H){const R0=Math.round(cl(Math.min(W,H)*.085,58,88)),ox=22+R0,oy=22+R0,RANGE=150,k=R0/RANGE,yaw=G.state==='spec'?Math.atan2(-(_q.set(0,0,-1).applyQuaternion(G.camera.quaternion)).x,-_q.z):G.yaw;
  x.save();x.globalAlpha=1;x.beginPath();x.arc(ox,oy,R0,0,2*PI);x.fillStyle='rgba(12,8,20,.62)';x.fill();x.lineWidth=1.5;x.strokeStyle='rgba(246,239,230,.28)';x.stroke();
  x.strokeStyle='rgba(246,239,230,.1)';x.lineWidth=1;for(const r of[50,100]){x.beginPath();x.arc(ox,oy,r*k,0,2*PI);x.stroke()}
  x.beginPath();x.moveTo(ox,oy);x.arc(ox,oy,R0,-PI/2-.65,-PI/2+.65);x.closePath();x.fillStyle='rgba(246,239,230,.06)';x.fill();
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const dot=(p,col,kind,dead)=>{const dx=p.x-me.x,dz=p.z-me.z;let rx=dx*c-dz*s,ry=dx*s+dz*c;const L=Math.hypot(rx,ry)*k;let out=false;if(L>R0-5){const f=(R0-5)/L;rx*=f;ry*=f;out=true}else{rx*=k;ry*=k}
    const px=ox+rx,py=oy+ry;x.globalAlpha=dead?.35:out?.75:1;x.fillStyle=col;x.strokeStyle='rgba(10,6,16,.9)';x.lineWidth=2;
    if(kind){x.fillRect(px-4,py-4,8,8);x.strokeRect(px-4,py-4,8,8)}else{x.beginPath();x.arc(px,py,out?3:3.8,0,2*PI);x.fill();x.stroke()}
    const dy=p.y-me.y;if(Math.abs(dy)>4&&!out){x.beginPath();if(dy>0){x.moveTo(px-3,py-6);x.lineTo(px+3,py-6);x.lineTo(px,py-10)}else{x.moveTo(px-3,py+6);x.lineTo(px+3,py+6);x.lineTo(px,py+10)}x.fill()}};
  for(const rp of list){if(rp.fr&&rp.fr.R)dot(rp.fr.R.F.pos,rp.color,1,false);if(!rp.inFrame)dot(rp.pos,rp.color,0,rp.s===2)}
  if(G.frame&&G.state==='play')dot(G.frame.pos,'#f6efe6',1,false);
  x.globalAlpha=1;x.fillStyle='#f6efe6';x.beginPath();x.moveTo(ox,oy-6);x.lineTo(ox+4.5,oy+5);x.lineTo(ox,oy+2.5);x.lineTo(ox-4.5,oy+5);x.closePath();x.fill();
  x.font='700 10px "Chakra Petch",sans-serif';x.textAlign='center';x.fillStyle='rgba(246,239,230,.5)';x.fillText(RANGE+' m',ox,oy+R0+12);x.restore()}

/* spectator camera: follows a pilot from behind and above, smoothed; click cycles */
const _sc=new THREE.Vector3(),_sl=new THREE.Vector3();
function specCam(dt){const L=[...M.peers.values()].filter(rp=>rp.s===1&&now()-rp.lastRecv<SILENT&&rp.R);const cam=G.camera;
  if(M.specStep){const i=L.findIndex(r=>r.id===M.specId);const n=L.length?L[((i<0?0:i)+M.specStep+L.length)%L.length]:null;M.specId=n?n.id:null;M.specStep=0}
  let t=L.find(r=>r.id===M.specId);if(!t&&L.length){t=L[0];M.specId=t.id}
  if(!t){cam.position.lerp(_sc.set(Math.sin(G.time*.05)*60,40,Math.cos(G.time*.05)*60),dmp(1,dt));cam.lookAt(0,10,0);UI.spec.textContent='Spectating · waiting for pilots';return}
  const base=t.inFrame&&t.fr&&t.fr.R?t.fr.R.F.pos:t.pos,ry=t.R?t.R.a.yaw||t.yaw:t.yaw,back=t.inFrame?11:5.2,up=t.inFrame?8:2.6;
  _sc.set(base.x+Math.sin(ry)*back,base.y+up,base.z+Math.cos(ry)*back);cam.position.lerp(_sc,dmp(5,dt));_sl.set(base.x,base.y+(t.inFrame?5:1.4),base.z);cam.lookAt(_sl);
  const tx=t.name+' · '+(MODES[M.mode].teams?TEAMN[t.team]||'':'pilot');if(UI.spec.firstChild?UI.spec.firstChild.textContent!==tx:true){UI.spec.textContent=tx;UI.spec.appendChild(el('small','','Spectating · click for the next pilot · Tab scores'))}UI.spec.style.setProperty('--tc',t.color)}

/* pause menu in a match: the simulation keeps running */
function restorePause(){const pz=G.$('pause'),h=pz&&pz.querySelector('h1'),s=pz&&pz.querySelector('.sub');if(UI.pz0){if(h)h.textContent=UI.pz0[0];if(s)s.textContent=UI.pz0[1]}if(UI.leaveB)UI.leaveB.style.display='none'}
MP.pauseMenu=function(){if(MP.menu)return;MP.menu=true;MP.noLook=true;M.menuOpenAt=performance.now();for(const k in G.keys)G.keys[k]=false;const pz=G.$('pause');pz.hidden=false;
  const h=pz.querySelector('h1'),s=pz.querySelector('.sub');if(!UI.pz0)UI.pz0=[h?h.textContent:'',s?s.textContent:''];if(h)h.textContent='Menu';if(s)s.textContent='The match keeps running. Click Resume to drop back in.';if(UI.leaveB)UI.leaveB.style.display=''};
function closePause(lock){MP.menu=false;MP.noLook=M.dead;const pz=G.$('pause');pz.hidden=true;restorePause();if(lock)try{G.lock()}catch(e){}}
MP.resume=()=>closePause(true);
MP.block=function(){if(MP.menu)return true;return false};

/* ------------------------------------------------------------------------------------------------ per-frame */
let lastFrameT=0;
MP.pre=function(dt){if(!G)return;const t=now(),p0=performance.now();try{pre(dt,t)}finally{M.cpu+=performance.now()-p0}};
function pre(dt,t){
  if(M.joining&&G.state!=='menu')cancelJoin(true);   // a solo run started while a join was on its way
  const lp=M.lobbyState==='ok'&&(M.lpNow||t-M.lpT>=1000);
  if(!M.room){if(lp)lobbySend(false);if(UI.slList&&curPanel==='mp'&&M.lobbyState==='ok'){const d=t-M.slT;if((d>=SL_MS&&M.slDirty||d>=1000||d<0)&&!G.$('menu').hidden)slRender(false)}return}
  MP.noLook=MP.live&&(MP.menu||M.dead);
  // my own loop stalled (background tab, long hitch): if I was the host, the others may have moved on without me. Resign and
  // re-key as the newest pilot, so the pilot that kept the match running (or the next oldest) hosts; I adopt its state.
  if(M.lastPre&&t-M.lastPre>STALL&&M.hostId===M.myId){M.j=t;M.joinT=t;M.hostId=null;M.myM=null;M.lpNow=true;sendSoon()}M.lastPre=t;
  elect();adoptMeta();processEvents();if(M.hostId===M.myId)hostTick();readMatch();flow(dt);
  // lobby presence after the stall check and the election: a tab that comes back never re-announces its old match as the host
  if(M.lobbyState==='ok'&&(lp||M.lpNow))lobbySend(false);
  const st=G.state;if(st==='spec'||st==='mpend')G.time+=dt;
  const WT=WB.weather&&WB.weather.targets;if(WT)WT.length=0;
  for(const rp of M.peers.values()){updRemote(rp,dt,t);if(WT&&rp.R&&rp.R.st.vis&&!rp.R.st.ride)WT.push(rp.wt||(rp.wt={pos:rp.pos,h:1.8,rad:.5}))}
  if(st==='spec')specCam(dt);
  // visual rockets explode on avatars / me (the shooter resolves their damage)
  const pr=G.projs;if(pr)for(const p of pr){if(p.owner!=='v')continue;for(const rp of M.peers.values()){if(rp.s===1&&!rp.inFrame&&rp.pos.distanceTo(p.pos)<1.3){p.life=0;break}if(rp.fr&&rp.fr.R&&rp.fr.R.F.pos.distanceTo(p.pos)<3.4){p.life=0;break}}
    if(MP.live&&G.P.pos.distanceTo(p.pos)<1.3)p.life=0}};
MP.post=function(dt){if(!G||!M.room)return;const t=now(),p0=performance.now();try{post(dt,t)}finally{M.cpu+=performance.now()-p0}};
function post(dt,t){
  if(MP.live){const P=G.P,L=M.last;
    // swing counter, shot counter, rockets, slam impacts (sender side bookkeeping for the presence)
    if(G.swing<(L.swing==null?1:L.swing)||(G.swingDir===0&&L.sd!==0&&G.swing<.5)){L.sc=(L.sc|0)+1;L.sd=G.swingDir}L.swing=G.swing;
    if(L.ammo!=null&&P.ammo<L.ammo&&!G.inMech)L.gc=(L.gc|0)+(L.ammo-P.ammo);L.ammo=P.ammo;
    if(G.inMech&&L.salvo!=null&&G.salvo<L.salvo){const pj=G.projs[G.projs.length-1];   // the rocket fire() just pushed
      if(pj&&pj.owner==='p'){const o=pj.pos,f=_a.copy(pj.vel).normalize();evPush('rk',{o:[r2(o.x),r2(o.y),r2(o.z)],d:[r3(f.x),r3(f.y),r3(f.z)],s:G.salvo%2});sendSoon()}}L.salvo=G.salvo;
    if(L.slam&&!P.slam&&P.ground){evPush('sl',{p:[r2(P.pos.x),r2(P.pos.y),r2(P.pos.z)],f:r1(Math.max(0,P.slamY0-P.pos.y))});sendSoon()}L.slam=P.slam;
    // local presentation stays short in a match (hitstop / parry freeze / impact frames do not desync anyone, but keep them brief)
    if(G.hitstop>.06)G.hitstop=.06;if(G.slowmo>.12)G.slowmo=.12;if(G.impT>.2)G.impT=.2}
  for(const rp of M.peers.values()){cable(rp);if(rp.gunM)gunArm(rp,dt)}
  sendPresence(false);
  if(M.ovOn)drawOverlay();if(M.ovOn)drawTop(false);if(M.sbHeld&&(t|0)%250<20)drawSB();
  if(cenT>0){cenT-=dt;if(cenT<=0&&UI.cen){UI.cen.style.opacity=0}}
  if(MP.live&&UI.hint){const need=!document.pointerLockElement&&!MP.menu&&!(window.wb&&wb.manual);UI.hint.style.display=need?'block':'none';if(need)UI.hint.textContent='Click to capture the mouse'}
  if(!G.$('menu').hidden&&curPanel==='mp'&&M.room&&t-M.lastLobbyDraw>250){M.lastLobbyDraw=t;const key=lobbyKey();if(key!==M.lobbyKey){M.lobbyKey=key;renderMP()}else updLobbyLive()}};
function lobbyKey(){const ms=M.ms;let k=(ms?ms.ph+ms.ro.join():'')+'|'+M.hostId+'|'+M.order.join()+'|'+M.rq.join()+'|'+(M.meta?M.meta.nm+M.meta.pv:'')+M.metaProv;for(const id of M.order){const rp=M.peers.get(id);if(rp)k+=rp.name+rp.rd}return k}

/* ------------------------------------------------------------------------------------------------ public API (other lanes) */
const PUB=[];const pubPeer=rp=>({id:rp.id,name:rp.name,team:rp.team,alive:rp.s===1,inFrame:!!rp.inFrame,pos:rp.pos,vel:rp.vel,yaw:rp.yaw,obj:rp.R?rp.R.g:null,frame:rp.fr&&rp.fr.R?{obj:rp.fr.R.g,pos:rp.fr.R.F.pos,piloted:rp.fr.R.F.piloted,hp:rp.fr.hp}:null,x:rp.x});
MP.active=()=>!!(M.room&&M.ms&&(MP.live||(G&&G.state==='spec'))&&(M.ms.ph==='live'||M.ms.ph==='count'));
MP.me=()=>({id:M.myId,name:M.name,team:M.team>=0&&M.team<2&&MODES[M.mode].teams?M.team:-1});
MP.state={};
MP.send=function(type,data){if(!M.room||!MP.active()||typeof type!=='string'||!TYPE_RE.test(type)||['h','k','pa','fd','rk','sl','ds','fr'].includes(type))return 0;
  if(!data||typeof data!=='object'||Array.isArray(data))data={};let s;try{s=JSON.stringify(data)}catch(e){return 0}if(s.length>300)return 0;
  const r=M.last['r_'+type]||(M.last['r_'+type]={t:now(),n:0});if(now()-r.t>1000){r.t=now();r.n=0}if(++r.n>10)return 0;const id=evPush(type,JSON.parse(s));sendSoon();return id};
MP.peers=function(){PUB.length=0;for(const rp of M.peers.values())if(rp.s===1||rp.s===2)PUB.push(pubPeer(rp));return PUB};
MP.peer=id=>{const rp=M.peers.get(id);return rp?pubPeer(rp):null};
const RF=[];MP.remoteFrames=function(){RF.length=0;for(const rp of M.peers.values())if(rp.fr&&rp.fr.R)RF.push({peer:rp.id,owner:rp.id,team:rp.team,obj:rp.fr.R.g,pos:rp.fr.R.F.pos,piloted:!!rp.fr.R.F.piloted,hp:rp.fr.hp});return RF};
MP.isEnemy=p=>isEnemyId(typeof p==='string'?p:p&&p.id);
MP.setRide=(id,k)=>{if(id==null)delete MP.state.ride;else MP.state.ride=[String(id).slice(0,40),fin(k)?r2(cl(k,0,1)):0]};
MP.credit=(id,w)=>{if(typeof id!=='string')return;const c={id,w:typeof w==='string'?(w==='rodeo'?'x':w).slice(0,8):'x',t:now()};M.credit=c;M.frameCredit=c};
MP.onFrameLost=fn=>{if(typeof fn==='function')FLL.push(fn)};
// WB.mp.on(type, fn) -> unsubscribe   (the game hooks read the in-match flag WB.mp.live)
MP.on=function(type,fn){if(typeof type!=='string'||typeof fn!=='function')return()=>{};(LIS[type]=LIS[type]||[]).push(fn);return()=>{const L=LIS[type],i=L?L.indexOf(fn):-1;if(i>=0)L.splice(i,1)}};

/* ------------------------------------------------------------------------------------------------ init */
MP.init=function(g){G=g;
  try{if(WB.arsenal&&WB.arsenal.exemplars&&G.scene)WB.arsenal.exemplars(G.scene)}catch(e){}
  const st=document.createElement('style');st.id='mp-css';st.textContent=CSS;document.head.appendChild(st);
  buildMenu();buildMPUI();
  G.HK.frame.unshift(MP.pre);G.HK.frame.push(MP.post);G.HK.reset.push(onReset);
  addEventListener('pagehide',()=>{try{M.room&&M.room.leave()}catch(e){}});
  // a lazy transport (the GitHub peer-to-peer build: every lobby member links straight to every other) is joined only when the
  // Multiplayer panel is first opened, so players who only play solo never connect to anyone; claude.ai's room connects at once
  if(window.claude&&window.claude.lazy===true)M.lazy=1;else setTimeout(connectLobby,0);
  return MP};

/* dev / test helpers (used by the multi-tab harness) */
MP.dev={M,MODES,join:(mode,code,name)=>{if(name){M.name=cleanName(name)}return joinRoom(mode||'ffa',code||'public')},leave:()=>leaveRoom(),
  team:t=>{M.rq[0]=t;sendSoon()},ready:b=>{M.rq[1]=b?1:0;sendSoon()},start:()=>hostStart(false),forceStart:()=>hostStart(true),
  info:()=>({me:M.myId,host:M.hostId,amHost:M.hostId===M.myId,name:M.name,mode:M.mode,state:G&&G.state,on:MP.live,hold:MP.hold,dead:M.dead,team:M.team,ph:M.ms&&M.ms.ph,ep:M.ms&&M.ms.ep,t:M.ms?+phaseT().toFixed(2):null,sc:M.ms&&M.ms.sc,
    ro:M.ms&&M.ms.ro,peers:[...M.peers.values()].map(r=>({id:r.id,name:r.name,s:r.s,team:r.team,pos:r.pos&&[+r.pos.x.toFixed(2),+r.pos.y.toFixed(2),+r.pos.z.toFixed(2)],hp:r.hp,inFrame:r.inFrame,frame:!!(r.fr&&r.fr.R),lag:Math.round(r.lag||0)})),
    enemies:G&&G.enemies?G.enemies.filter(e=>e.mp).length:0,evq:M.ev.length,presBytes:M.room?JSON.stringify(buildPresence()).length:0}),
  setEnd:s=>{if(M.myM){M.myM.at=now()-s*1000}},score:(a,b)=>{if(M.myM){M.myM.sc=[a,b]}},phase:p=>{if(M.myM){M.myM.ph=p;M.myM.at=now()}},
  // server list
  sl:()=>{const D=slData();return{online:D.online,all:D.all,modeN:D.modeN,rooms:D.rooms.map(R=>({key:R.key,name:R.name,m:R.m,c:R.c,off:R.off,n:R.n,max:R.max,full:R.full,ph:R.ph,host:R.host,tl:R.tl==null?null:Math.round(R.tl),sc:R.sc,ld:R.ld,status:slStatus(R)}))}},
  shown:()=>UI.slList&&UI.slList.isConnected?[...UI.slList.children].filter(x=>x.classList.contains('slRow')).map(x=>x.getAttribute('aria-label')):null,
  create:(name,mode,pv)=>{M.slCreate={nm:name||'',mode:mode||'ffa',pv:pv?1:0,busy:false,err:''};return doCreate()},quick:()=>quickPlay(),
  // as the Join-by-code field does it: `mode` is the toggle, used only when the code does not set the mode itself
  joinCode:(code,mode)=>{if(ORDER.includes(mode))M.joinMode=mode;const v=String(code==null?'':code).toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,16);return CODE_RE.test(v)?joinCode(v):Promise.resolve(false)},
  codeInfo:v=>{const i=codeInfo(String(v));return{mode:i.mode,code:i.code,src:i.src}},rcode:m=>rcode(m),
  joining:()=>M.joining?{key:M.joining.key,label:M.joining.label}:null,cancel:()=>cancelJoin(false),joinKey:k=>slJoinKey(k),filter:f=>slFilter(f),
  lobbyPres:()=>lobbyPres(),meta:()=>({meta:M.meta,prov:M.metaProv,created:M.created,code:M.code,mode:M.mode,amHost:amRoomHost()}),
  conn:()=>({state:M.lobbyState,na:M.naCode,reconn:M.reconn,waited:Date.now()-M.connT0})};
})();
