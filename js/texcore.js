/* Wireburn shared core: palette, seeded noise, procedural PBR texture helpers.
   Loaded after three.min.js and before every module. Everything hangs off window.WB. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};

/* ---------- art direction: one palette for every module ---------- */
WB.PAL={
  // dusk: sun low in the west, warm key light, violet sky fill
  sunDir:new THREE.Vector3(-80,50,-60).normalize(),   // points FROM the scene TOWARD the sun
  sun:0xffa060, sky:0x6a4a8a, ground:0x2a2238,
  skyTop:0x1c1530, skyMid:0x4e2a4a, skyLow:0xc9553a, horizon:0xf0a058,
  fog:0x5a3048,
  // factions
  enemyArmor:0x2c2a36, enemyDark:0x1e1b25, enemyAccent:0xd2452c, enemyEye:0xff2a1a,
  frameBody:0xe8e0d4, frameAccent:0xd2452c, frameEye:0x7fe6ff,
  // accents used across the HUD and world
  hot:0xff4a2e, orange:0xff8a3a, cyan:0x7fe6ff, magenta:0xff2a8a, amber:0xffb066,
  concrete:0x6e6872, steel:0xc4bfcb
};

/* shared quality knobs: gfx owns and updates these from the Graphics settings; other modules read them.
   level 0 low .. 3 ultra; particles = multiplier on particle counts; detail = multiplier on prop density */
WB.Q=WB.Q||{level:2,particles:1,detail:1,shadows:true,on:[]};
WB.Q.set=function(o){Object.assign(WB.Q,o);for(const f of WB.Q.on)try{f(WB.Q)}catch(e){console.error(e)}};

const T=WB.T={};
let ANISO=4;
T.init=function(renderer){try{ANISO=Math.min(8,renderer.capabilities.getMaxAnisotropy())}catch(e){}};
T.aniso=()=>ANISO;
T.cache={};
T.once=(k,f)=>T.cache[k]||(T.cache[k]=f());

/* seeded RNG (mulberry32) */
T.rng=function(seed){let s=(seed>>>0)||1;return()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}};

/* tileable value noise with period p (in lattice cells), fbm, ridged, cellular */
function hash(x,y,s){let h=(Math.imul(x,374761393)+Math.imul(y,668265263)+Math.imul(s,1442695041))|0;h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296}
T.hash=hash;
T.vnoise=function(x,y,p,s){s=s||0;const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
  const m=a=>((a%p)+p)%p,x0=m(xi),x1=m(xi+1),y0=m(yi),y1=m(yi+1);
  const a=hash(x0,y0,s),b=hash(x1,y0,s),c=hash(x0,y1,s),d=hash(x1,y1,s);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v};
// u,v in [0,1): tileable fbm, base frequency f cells across the tile
T.fbm=function(u,v,f,oct,s){oct=oct||4;s=s||0;let a=0,amp=.5,norm=0;for(let i=0;i<oct;i++){a+=amp*T.vnoise(u*f,v*f,f,s+i*17);norm+=amp;amp*=.5;f*=2}return a/norm};
T.ridged=function(u,v,f,oct,s){oct=oct||4;s=s||0;let a=0,amp=.5,norm=0;for(let i=0;i<oct;i++){a+=amp*(1-Math.abs(T.vnoise(u*f,v*f,f,s+i*31)*2-1));norm+=amp;amp*=.5;f*=2}return a/norm};
// tileable worley: distance to nearest feature point, f cells across
T.cell=function(u,v,f,s){s=s||0;const x=u*f,y=v*f,xi=Math.floor(x),yi=Math.floor(y);let best=9;
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const cx=xi+i,cy=yi+j,mx=((cx%f)+f)%f,my=((cy%f)+f)%f;const px=cx+hash(mx,my,s),py=cy+hash(mx,my,s+7);const d=Math.hypot(px-x,py-y);if(d<best)best=d}return best};

/* canvas helpers */
T.canvas=function(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h||w;if(draw)draw(c.getContext('2d'),c.width,c.height,c);return c};
// configure a texture: repeat [x,y], srgb for colour maps, wrap repeat, anisotropy
T.tex=function(src,o){o=o||{};const t=src.isTexture?src:new THREE.CanvasTexture(src);
  if(o.wrap!==false){t.wrapS=t.wrapT=THREE.RepeatWrapping}if(o.repeat)t.repeat.set(o.repeat[0],o.repeat[1]);
  if(o.srgb)t.encoding=THREE.sRGBEncoding;t.anisotropy=o.aniso===false?1:ANISO;t.needsUpdate=true;return t};

/* height field helpers: n x n Float32Array, fn(u,v,x,y) */
T.field=function(n,fn){const h=new Float32Array(n*n);for(let y=0;y<n;y++)for(let x=0;x<n;x++)h[y*n+x]=fn(x/n,y/n,x,y);return h};
// tangent-space normal map canvas from a wrapping height field (row 0 = top of canvas = v=1 with flipY)
T.normalCanvas=function(h,n,strength){strength=strength||2;return T.canvas(n,n,(x)=>{const im=x.createImageData(n,n),d=im.data;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){const l=h[j*n+(i-1+n)%n],r=h[j*n+(i+1)%n],up=h[((j-1+n)%n)*n+i],dn=h[((j+1)%n)*n+i];
    let nx=(l-r)*strength,ny=(dn-up)*strength,nz=1;const L=Math.hypot(nx,ny,nz);nx/=L;ny/=L;nz/=L;const k=(j*n+i)*4;
    d[k]=(nx*.5+.5)*255;d[k+1]=(ny*.5+.5)*255;d[k+2]=(nz*.5+.5)*255;d[k+3]=255}x.putImageData(im,0,0)})};
// canvas from per-pixel fn(u,v,x,y)->[r,g,b] (0..255) or [r,g,b,a]
T.pixels=function(n,fn,m){m=m||n;return T.canvas(n,m,(x)=>{const im=x.createImageData(n,m),d=im.data;for(let j=0;j<m;j++)for(let i=0;i<n;i++){const c=fn(i/n,j/m,i,j),k=(j*n+i)*4;d[k]=c[0];d[k+1]=c[1];d[k+2]=c[2];d[k+3]=c.length>3?c[3]:255}x.putImageData(im,0,0)})};

/* One-call PBR set from functions of (u,v,x,y), all tileable over n x n.
   o.height(u,v)->0..1, o.color(u,v,h)->[r,g,b] 0..255, o.rough(u,v,h)->0..1, o.metal(u,v,h)->0..1, o.ao(u,v,h)->0..1
   Returns {map, normalMap, roughnessMap(=metalnessMap, packed G=rough B=metal), h}. Cached by o.key. */
T.pbr=function(o){const make=()=>{const n=o.size||256,h=T.field(n,o.height||(()=>0));
  const map=o.color?T.tex(T.pixels(n,(u,v,x,y)=>o.color(u,v,h[y*n+x])),{srgb:true,repeat:o.repeat}):null;
  const normalMap=o.height?T.tex(T.normalCanvas(h,n,o.normal||2),{repeat:o.repeat}):null;
  const orm=(o.rough||o.metal||o.ao)?T.tex(T.pixels(n,(u,v,x,y)=>{const hh=h[y*n+x];return[(o.ao?o.ao(u,v,hh):1)*255,(o.rough?o.rough(u,v,hh):1)*255,(o.metal?o.metal(u,v,hh):0)*255]}),{repeat:o.repeat}):null;
  return{map,normalMap,roughnessMap:orm,metalnessMap:o.metal?orm:null,h,n}};return o.key?T.once('pbr:'+o.key,make):make()};
// Standard material from a T.pbr() set: the colour multiplies the map; roughness/metalness multiply the packed map
T.mat=function(set,o){o=o||{};const m=new THREE.MeshStandardMaterial(Object.assign({color:0xffffff,roughness:1,metalness:set&&set.metalnessMap?1:0},o));
  if(set){if(set.map)m.map=set.map;if(set.normalMap){m.normalMap=set.normalMap;m.normalScale=new THREE.Vector2(o.ns||1,o.ns||1)}if(set.roughnessMap)m.roughnessMap=set.roughnessMap;if(set.metalnessMap)m.metalnessMap=set.metalnessMap}
  delete m.ns;return m};
const c3=(hex)=>[(hex>>16&255),(hex>>8&255),(hex&255)];T.rgb=c3;
T.mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
T.smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t)};

/* geometry helpers shared by modules */
T.rbox=function(w,h,d,r,seg){const k='rb'+w+'|'+h+'|'+d+'|'+r+'|'+(seg||2);return T.once(k,()=>THREE.RoundedBoxGeometry?new THREE.RoundedBoxGeometry(w,h,d,seg||2,Math.min(r,w/2-.0001,h/2-.0001,d/2-.0001)):new THREE.BoxGeometry(w,h,d))};
// merge an array of BufferGeometries (non-indexed or all indexed) after applying each object's matrix; groups by material in the caller
T.merge=function(geos){if(!geos.length)return null;const g=THREE.BufferGeometryUtils.mergeBufferGeometries(geos.map(x=>x.index?x.toNonIndexed():x),false);return g};
})();
