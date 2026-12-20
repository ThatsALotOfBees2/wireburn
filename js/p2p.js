/* Wireburn peer-to-peer room transport. For the copy hosted outside claude.ai (GitHub Pages build, dev/p2p.hooks loads this before
   js/mp.js); never part of the claude.ai build.
   On claude.ai the artifact runtime provides window.claude.use('room'). Elsewhere there is no runtime, so this file defines
   window.claude = {use} and use('room') resolves a namespace with the room calls js/mp.js uses, carried over WebRTC data channels
   between the players' browsers: Trystero (MIT, loaded from jsDelivr at run time, exact version pinned) finds the other players
   through 7 public Nostr relays (only encrypted connection offers pass through them; no accounts, no keys, no server of ours), then
   every game message goes browser to browser. Semantics mirror dev/roomshim.js, which mp.js was verified against:
   - Lobby = the namespace itself (one P2P room for the app); join(name) = a separate P2P room. The lobby and the first join of a
     name use the page's peer id; joining a name this page was in before uses a fresh peer id (Trystero keeps handshake state for an
     id that just left for up to ~60 s, and the same id coming back would be cut off from the players who stayed). mp.js never
     compares ids across rooms (it reads its own room id from sameTab). Two join(name) calls in flight share one promise.
   - presence(patch): merges per top-level field (null removes; a '__proto__' key is ignored), keys /^[A-Za-z_][A-Za-z0-9_-]*$/, whole
     object <= 4 KiB as UTF-8 JSON (else rejects {code:'invalid_argument'}); resolves at once. The absolute state goes to every peer,
     coalesced (<= ~33 writes/s; an unchanged state is not re-sent), and in full to each peer that connects.
   - peers(): frozen snapshot, you included (isMe/sameTab true): {peer,by:null,isMe,sameTab,kind:'viewer',guest:false,presence (frozen),
     updatedAt}; updatedAt = this tab's Date.now() when that peer's presence last CHANGED (an identical state is no update).
   - onPeers(fn,onErr) -> unsubscribe: {peers,joined,left,updated} at most once per microtask burst; the first delivery presents
     everyone (you included) as joined. onConnection(fn) hears connected() at once and on every change.
   - connected(): navigator.onLine and at least one signaling relay socket open. Peers already linked keep playing while it is false;
     only finding new peers needs the relays.
   - Everything from a peer is untrusted: a message over 4097 B, a presence that is not a plain object, has a bad key or a null field,
     is nested deeper than 16 levels, or an unknown message type is dropped; <= 60 messages/s per peer (burst 120), extras dropped; a
     peer's ask for my state is answered at most once a second. A heartbeat goes out every 3 s; a peer silent for 30 s is dropped, as
     in roomshim (a closed tab says bye at once, a lost link ends within ~10 s; a peer that was only stalled asks for state again with
     its next heartbeat and rejoins).
   - use('room') resolves null (mp.js then shows its "Multiplayer isn't available here" panel, solo unaffected) when WebRTC or the
     library is missing or no relay answers within 15 s. Errors use the codes mp.js classifies: invalid_argument, limit_reached,
     upstream_error (a room whose P2P setup broke; mp.js goes back to the server list).
   - Not provided (mp.js uses none of them): emit/on topics. sendToClaudeSession / canSendToClaudeSession answer as roomshim's do.
   Debug: ?net=nostr (default) | mqtt | torrent picks the signaling strategy; ?net=offline points it at a closed local port (relays
   unreachable); any other value = unavailable. Tests: window.__p2pApp (set by dev/p2ptest.hooks on dev pages) or ?app=test<...>
   moves the page into a separate test lobby and rooms, away from real players. window.__p2p holds counters (no peer data). */
(function(){
'use strict';
if(window.claude&&typeof window.claude.use==='function')return;   // a real runtime (or the dev shim) is already here: leave it alone
try{if(/(^|\.)(claude\.ai|claudeusercontent\.com)$/.test(location.hostname))return}catch(e){}   // claude.ai injects its own, maybe late

let Q=null;try{Q=new URLSearchParams(location.search)}catch(e){}
// test lobbies: real players never share an app id with test pages (a dev page's window.__p2pApp, or ?app=test... on any page)
const TEST_RE=/^[a-z0-9][a-z0-9-]{0,23}$/,qApp=Q&&Q.get('app'),wApp=typeof window.__p2pApp==='string'?window.__p2pApp:'';
const TAPP=qApp&&/^test/.test(qApp)&&TEST_RE.test(qApp)?qApp:TEST_RE.test(wApp)?wApp:'';
const VER='0.27.0',CDN='https://cdn.jsdelivr.net/npm/@trystero-p2p/',APP=TAPP?'wireburn-p2p-t-'+TAPP:'wireburn-p2p-v1',LOBBY='@lobby',RPRE='r/';
// Nostr relays (7 operators) that each carried Trystero signaling between two browsers on their own when this was built (Dec 2026).
// Peers only need one relay in common, and every client uses this same list.
const NOSTR=['wss://relay.primal.net','wss://relay.snort.social','wss://nostr.azzamo.net','wss://nostr.hifish.org','wss://relay.guggero.org',
  'wss://nostr.sathoarder.com','wss://nostrelay.circum.space'];
const NETS={nostr:{pkg:'nostr',urls:NOSTR},mqtt:{pkg:'mqtt'},torrent:{pkg:'torrent'},offline:{pkg:'nostr',urls:['wss://127.0.0.1:9']}};
const MAXB=4096,WIRE=MAXB+1,GAP=30,QGAP=1000,KA=3000,DEAD=30000,RATE=60,BURST=120,USE_T=15000,JOIN_T=8000,LEAVE_T=3000,ROOMS=16,PCAP=64,
  LOBBY_MAX=64,ROOM_MAX=32,RECV_BUDGET=65536,DEPTH=16,EVER=4096;
const KEY_RE=/^[A-Za-z_][A-Za-z0-9_-]*$/,NAME_RE=/^[a-z0-9][a-z0-9_.-]{0,47}$/;
const netName=(Q&&Q.get('net'))||'nostr',NET=Object.prototype.hasOwnProperty.call(NETS,netName)?NETS[netName]:null;

const noop=()=>{},sleep=ms=>new Promise(r=>setTimeout(r,ms)),pnow=()=>performance.now();
const ERR=(code,message)=>{const e=new Error(message||code);e.code=code;return e};
const deep=o=>{if(o&&typeof o==='object'){Object.freeze(o);for(const k in o)deep(o[k])}return o};
const enc=new TextEncoder(),over=(s,max)=>s.length>max||(s.length*3>max&&enc.encode(s).length>max);   // UTF-8 bytes > max
// no object / array inside o deeper than d levels (o itself = level 1). Chromium's JSON.stringify overflows its stack on a deep-frozen
// value about 1900 levels deep, which would break mp.js's copy of a match state (elect) planted by a hostile host.
const shallow=(o,d)=>{for(const k in o){const v=o[k];if(v&&typeof v==='object'&&(d<=1||!shallow(v,d-1)))return false}return true};

// counters for tests and debugging (no peer data): messages / bytes of payload sent and received, drops by reason, P2P errors
const ST=window.__p2p={net:netName,ver:VER,app:APP,state:'idle',why:'',me:'',tx:0,txB:0,rx:0,rxB:0,drop:{size:0,rate:0,bad:0},errs:{},recvMs:0,log:[],
  note(k,room){if(ST.log.length<200)ST.log.push([Math.round(pnow()),k,room])},
  conn:()=>sig,rooms:()=>[...rooms.values()].map(R=>({name:R.name,me:R.me,peers:R.peers.size-1,linked:R.TR?Object.keys(R.TR.getPeers()).length:0})),
  // transport bytes from the WebRTC stats of every live peer link, per room
  async wire(){const out={};for(const R of rooms.values()){let s=0,r=0,n=0;const ps=R.TR?R.TR.getPeers():{};for(const id in ps){const c=ps[id]&&ps[id].connection;if(!c)continue;n++;
      try{const st=await c.getStats();st.forEach(x=>{if(x.type==='transport'){s+=x.bytesSent||0;r+=x.bytesReceived||0}})}catch(e){}}out[R.name||'lobby']={links:n,sent:s,recv:r}}return out}};

let T=null,sig=false,pageDead=null,ns=null,timer=0;
const rooms=new Map(),leaving=new Map(),joining=new Map(),ever=new Set();   // ever: room names this page has joined (fresh id on a return)

function relayUp(){if(!T||navigator.onLine===false)return false;try{const so=T.getRelaySockets();for(const k in so){const w=so[k];if(w&&w.readyState===1)return true}}catch(e){}return false}
function setSig(on){if(on===sig)return;sig=on;for(const R of rooms.values())R.connEv()}

function trRoom(rid,max){const cfg={appId:APP,identity:'none',maxUsers:max,maxReceiveBytes:RECV_BUDGET,relayConfig:{warnOnRelayFailure:false}};
  if(NET.urls)cfg.relayConfig.urls=NET.urls;return T.joinRoom(cfg,rid)}

/* one room (the lobby '' or a joined name) over one Trystero room TR; me = my peer id there */
function makeRoom(name,TR,me){
  const R={name,TR,me,peers:new Map(),raw:new Map(),seen:new Map(),bucket:new Map(),qT:new Map(),myS:'{}',my:{},sentS:null,snap:Object.freeze([]),dirty:true,
    subs:[],conn:[],pend:{j:new Map(),l:new Map(),u:new Map()},first:true,alive:true,dead:null,lastTx:-1e9,lastKA:pnow(),txTimer:0,txQ:false,offs:[]};
  const meRec=()=>deep({peer:me,by:null,isMe:true,sameTab:true,kind:'viewer',guest:false,presence:deep(JSON.parse(R.myS)),updatedAt:Date.now()});
  R.peers.set(me,meRec());
  const snapshot=()=>{if(R.dirty){R.snap=Object.freeze([...R.peers.values()]);R.dirty=false}return R.snap};
  let qd=false;
  function queue(){if(qd)return;qd=true;queueMicrotask(()=>{qd=false;if(!R.alive||R.dead)return;const peers=snapshot();
    if(R.first){if(!R.subs.length)return;R.first=false;const ch={peers,joined:Object.freeze([...peers]),left:Object.freeze([]),updated:Object.freeze([])};R.pend.j.clear();R.pend.l.clear();R.pend.u.clear();for(const s of R.subs.slice())try{s.fn(ch)}catch(e){console.error(e)}return}
    const ch={peers,joined:Object.freeze([...R.pend.j.values()]),left:Object.freeze([...R.pend.l.values()]),updated:Object.freeze([...R.pend.u.values()])};
    R.pend.j.clear();R.pend.l.clear();R.pend.u.clear();if(!ch.joined.length&&!ch.left.length&&!ch.updated.length)return;
    for(const s of R.subs.slice())try{s.fn(ch)}catch(e){console.error(e)}})}
  function upsert(id,rec){const was=R.peers.get(id);R.peers.set(id,rec);R.dirty=true;
    if(!was){R.pend.l.delete(id);R.pend.j.set(id,rec)}else if(R.pend.j.has(id))R.pend.j.set(id,rec);else R.pend.u.set(id,rec);queue()}
  function drop(id){R.raw.delete(id);R.seen.delete(id);R.bucket.delete(id);R.qT.delete(id);const was=R.peers.get(id);if(!was||id===me)return;R.peers.delete(id);R.dirty=true;
    if(R.pend.j.has(id))R.pend.j.delete(id);else{R.pend.u.delete(id);R.pend.l.set(id,was)}queue()}
  // wire: 's'+JSON = my whole presence, 'k' heartbeat, 'q' = send me your state, 'b' = bye
  let A=null;
  const send=(s,to)=>{if(!A||!R.alive)return;let n=1;if(!to){n=0;try{n=Object.keys(TR.getPeers()).length}catch(e){}if(!n)return}ST.tx+=n;ST.txB+=s.length*n;
    try{const p=A.send(s,to?{target:to}:undefined);if(p&&p.catch)p.catch(noop)}catch(e){}};
  function flush(){R.txQ=false;R.txTimer=0;if(!R.alive||R.dead||R.sentS===R.myS)return;R.sentS=R.myS;R.lastTx=R.lastKA=pnow();send('s'+R.myS)}
  function schedule(){if(R.txTimer||R.txQ)return;const wait=R.lastTx+GAP-pnow();if(wait<=0){R.txQ=true;queueMicrotask(flush)}else R.txTimer=setTimeout(flush,wait)}
  function recv(id,data){if(!R.alive||R.dead||id===me||typeof id!=='string')return;const t0=pnow();
    if(typeof data!=='string'||!data.length){ST.drop.bad++;return}
    if(over(data,WIRE)){ST.drop.size++;return}
    let b=R.bucket.get(id);if(!b){b={t:t0,n:BURST};R.bucket.set(id,b)}b.n=Math.min(BURST,b.n+(t0-b.t)*RATE/1000);b.t=t0;if(b.n<1){ST.drop.rate++;return}b.n--;
    ST.rx++;ST.rxB+=data.length;R.seen.set(id,t0);
    const ty=data[0];
    if(ty==='k'){if(!R.peers.has(id))send('q',id)}
    else if(ty==='q'){if(t0-(R.qT.get(id)||-1e9)>=QGAP){R.qT.set(id,t0);send('s'+R.myS,id)}}   // <= 1/s: a 1-byte ask must not pull my whole state 60 times a second
    else if(ty==='b')drop(id);
    else if(ty==='s'){const s=data.slice(1);
      if(R.raw.get(id)===s){ST.recvMs+=pnow()-t0;return}   // unchanged: no update (it only kept the peer alive)
      let p;try{p=JSON.parse(s)}catch(e){ST.drop.bad++;return}
      if(!p||typeof p!=='object'||Array.isArray(p)){ST.drop.bad++;return}
      for(const k in p)if(!KEY_RE.test(k)||k==='__proto__'||p[k]===null){ST.drop.bad++;return}
      if(!shallow(p,DEPTH)){ST.drop.bad++;return}
      if(!R.peers.has(id)&&R.peers.size>PCAP){ST.drop.bad++;return}
      R.raw.set(id,s);upsert(id,deep({peer:id,by:null,isMe:false,sameTab:false,kind:'viewer',guest:false,presence:p,updatedAt:Date.now()}))}
    else ST.drop.bad++;
    ST.recvMs+=pnow()-t0}
  try{
    A=TR.makeAction('w');
    R.offs.push(A.onMessage((d,c)=>recv(c&&c.peerId,d)));
    R.offs.push(TR.onPeerJoin(c=>{if(!R.alive||!c)return;ST.note('join',name);R.seen.set(c.peerId,pnow());send('s'+R.myS,c.peerId)}));
    R.offs.push(TR.onPeerLeave(c=>{if(c){ST.note('leave',name);drop(c.peerId)}}));
    R.offs.push(TR.onError(e=>{const c=String(e&&e.code||'error').slice(0,32);ST.errs[c]=(ST.errs[c]||0)+1;if(c==='identity-failed')R.fail('upstream_error',false)}));
  }catch(e){R.alive=false;throw e}
  R.tick=t=>{if(!R.alive||R.dead)return;if(t-R.lastKA>=KA){R.lastKA=t;send('k')}for(const[id,s]of R.seen)if(t-s>DEAD)drop(id)};
  R.connEv=()=>{const on=R.alive&&!R.dead&&sig;for(const s of R.conn.slice())try{s.fn(on)}catch(e){console.error(e)}};
  // one error to every listener of this room (each listener's onError fires at most once, and the listener is dead afterwards)
  R.fail=(code,terminal)=>{const e={code,message:'p2p: '+code};const all=[...R.subs,...R.conn];R.subs.length=0;R.conn.length=0;
    if(terminal){R.dead=code;R.peers.clear();R.peers.set(me,meRec());R.dirty=true}
    for(const s of all)if(s.err)try{s.err(e)}catch(x){console.error(x)}};
  R.close=()=>{R.alive=false;clearTimeout(R.txTimer);R.subs.length=0;R.conn.length=0;for(const f of R.offs)try{f()}catch(e){}R.offs.length=0;
    rooms.delete(name);const p=Promise.race([Promise.resolve().then(()=>TR.leave()).catch(noop),sleep(LEAVE_T)]);leaving.set(name,p);
    p.then(()=>{if(leaving.get(name)===p)leaving.delete(name)});return p};
  const rej=()=>Promise.reject(ERR(R.dead||'invalid_argument',R.dead?'room ended':'left'));
  const lateErr=err=>{if(err){const c=R.dead;queueMicrotask(()=>{try{err({code:c,message:'p2p: '+c})}catch(e){}})}return noop};
  R.api={name,
    presence(patch){if(!R.alive||R.dead)return rej();
      if(!patch||typeof patch!=='object'||Array.isArray(patch))return Promise.reject(ERR('invalid_argument','patch must be an object'));
      const next=Object.assign({},R.my);for(const k in patch){if(!KEY_RE.test(k))return Promise.reject(ERR('invalid_argument','bad key '+k));
        if(k==='__proto__')continue;if(patch[k]===null)delete next[k];else next[k]=patch[k]}   // (roomshim: '__proto__' never reaches the JSON)
      let s;try{s=JSON.stringify(next)}catch(e){return Promise.reject(ERR('invalid_argument','not JSON'))}
      if(typeof s!=='string')return Promise.reject(ERR('invalid_argument','not JSON'));
      if(over(s,MAXB))return Promise.reject(ERR('invalid_argument','presence over 4 KiB ('+enc.encode(s).length+')'));
      if(s!==R.myS){R.myS=s;R.my=JSON.parse(s);upsert(me,meRec())}
      schedule();return Promise.resolve()},
    peers:()=>snapshot(),
    onPeers(fn,onErr){if(typeof fn!=='function')throw new TypeError('handler');if(R.dead)return lateErr(onErr);const s={fn,err:typeof onErr==='function'?onErr:null};R.subs.push(s);if(R.first)queue();
      return()=>{const i=R.subs.indexOf(s);if(i>=0)R.subs.splice(i,1)}},
    connected:()=>R.alive&&!R.dead&&sig,
    onConnection(fn,onErr){if(typeof fn!=='function')throw new TypeError('handler');if(R.dead)return lateErr(onErr);const s={fn,err:typeof onErr==='function'?onErr:null};R.conn.push(s);
      queueMicrotask(()=>{if(R.conn.includes(s))try{fn(R.alive&&!R.dead&&sig)}catch(e){console.error(e)}});return()=>{const i=R.conn.indexOf(s);if(i>=0)R.conn.splice(i,1)}},
    leave(){if(!R.alive)return Promise.resolve();if(!R.dead)send('b');return R.close()}};
  return R}

async function selfId(TR,until){const v=await Promise.race([TR.getSelf().then(s=>s&&typeof s.peerId==='string'?s.peerId:null,()=>null),sleep(Math.max(0,until-Date.now())).then(()=>null)]);return v}

/* A room this page was in before gets a fresh peer id. Trystero on the players who stayed keeps its handshake state for the id that
   left (an offer that expires ~57 s later); while it lasts, the lower-id side skips the returning id's announcements, so with the old
   id the returning player would see an empty room (and host it) for up to a minute. clearUserIdentity moves Trystero's identity
   epoch on, synchronously, so the next joinRoom makes a new id; rooms already open keep theirs. (With identity:'none' nothing is
   stored; Trystero also clears the app's key in its IndexedDB, which may create that empty database.) */
function freshId(name){
  if(!ever.has(name)&&ever.size<EVER){ever.add(name);return}
  try{const p=T.clearUserIdentity(APP);if(p&&p.catch)p.catch(noop)}catch(e){}}

async function joinNamed(name){
  const lv=leaving.get(name);if(lv)await lv;                         // the same room left a moment ago: let it finish first
  if(pageDead)throw ERR(pageDead,'room ended');
  if(rooms.has(name))return rooms.get(name).api;
  if(rooms.size>ROOMS)throw ERR('limit_reached',ROOMS+' rooms');
  if(typeof T.clearUserIdentity==='function')freshId(name);
  let TR;try{TR=trRoom(RPRE+name,ROOM_MAX)}catch(e){throw ERR('upstream_error',String(e&&e.message||e).slice(0,120))}
  const me=await selfId(TR,Date.now()+JOIN_T);
  if(!me){try{TR.leave()}catch(e){}throw ERR('upstream_error','no identity')}
  if(rooms.has(name)){try{TR.leave()}catch(e){}return rooms.get(name).api}   // two joins of one name raced: keep the first
  const R=makeRoom(name,TR,me);rooms.set(name,R);return R.api}

async function openLobby(){
  ST.state='loading';ST.note('use','');const until=Date.now()+USE_T,left=()=>Math.max(0,until-Date.now());
  const no=why=>{ST.state='none';ST.why=why;return null};
  if(!NET)return no('net');
  if(typeof RTCPeerConnection!=='function'||typeof WebSocket!=='function'||!(window.crypto&&crypto.subtle))return no('webrtc');
  let mod=null;try{mod=await Promise.race([import(CDN+NET.pkg+'@'+VER+'/+esm'),sleep(left())])}catch(e){mod=null}
  if(!mod||typeof mod.joinRoom!=='function'||typeof mod.getRelaySockets!=='function')return no('import');
  T=mod;
  let TR,failed=false;try{TR=trRoom(LOBBY,LOBBY_MAX)}catch(e){return no('join')}
  const offErr=TR.onError(e=>{if(e&&e.code==='relay-failed')failed=true});
  const me=await selfId(TR,until);
  while(me&&!failed&&!relayUp()&&left()>0)await sleep(150);
  try{offErr()}catch(e){}
  if(!me||!relayUp()){try{TR.leave()}catch(e){}T=null;return no(!me?'identity':'relays')}
  const R=makeRoom('',TR,me);rooms.set('',R);ST.me=me;sig=true;
  ns=Object.assign({},R.api,{join(name){
      if(pageDead)return Promise.reject(ERR(pageDead,'room ended'));
      if(typeof name!=='string'||!NAME_RE.test(name))return Promise.reject(ERR('invalid_argument','room name'));
      if(rooms.has(name)&&!leaving.has(name))return Promise.resolve(rooms.get(name).api);
      const jp=joining.get(name);if(jp)return jp;                    // a join of this name is on its way: the same answer for both
      const p=joinNamed(name);joining.set(name,p);const done=()=>{if(joining.get(name)===p)joining.delete(name)};p.then(done,done);return p},
    sendToClaudeSession:()=>Promise.reject(ERR('claude_unavailable')),canSendToClaudeSession:()=>Promise.resolve('no_session')});
  delete ns.leave;Object.freeze(ns);
  timer=setInterval(()=>{setSig(relayUp());const t=pnow();for(const R of rooms.values())R.tick(t)},1000);
  addEventListener('online',()=>setSig(relayUp()));addEventListener('offline',()=>setSig(false));
  addEventListener('pagehide',e=>{if(e&&e.persisted)return;for(const R of [...rooms.values()])try{R.api.leave()}catch(x){}});
  ST.state='ok';ST.note('ok','');return ns}

const memo=new Map();
const use=n=>{n=String(n);if(!memo.has(n))memo.set(n,n==='room'?openLobby().catch(()=>{ST.state='none';ST.why='error';return null}):Promise.resolve(null));return memo.get(n)};
// lazy: mp.js calls use('room') only when the player first opens the Multiplayer panel, so solo players never join the lobby (nobody
// links to them or sees their IP). Without mp.js's support for that flag, use('room') simply runs on its first call as before.
window.claude={use,lazy:true};
})();
