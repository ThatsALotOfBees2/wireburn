/* Wireburn city module (WB.city): the map's visuals.
   The collision layout still comes from the game's seeded generator (identical boxes); every box is recorded with
   WB.city.add() and dressed here: interior-mapped facades, LED billboards on truss frames, containers, grated
   platforms, grapple beacons, jump pads, street furniture, a megastructure boundary, a distant skyline, flying traffic
   and the plaza hologram. A few extra walkable boxes (rooftop machinery, water tanks, sky-bridges, parked cars, vending
   machines) are added through the game's own addBox so collision stays the single source of truth.
   Static geometry is merged per material in 80 m chunks (frustum culled); animation runs in shaders off one time uniform. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const T=WB.T,PAL=WB.PAL,TAU=Math.PI*2;
const C=WB.city={};
const items=[];let busy=false;C.items=items;
C.add=function(x,z,w,d,h,y0,kind,s){if(!busy)items.push({x,z,w,d,h,y0:y0||0,kind,s:s||0})};

/* ---------- shared uniforms (one time base for every animated city shader) ---------- */
const U={uTime:{value:0},uFar:{value:520},uFog:{value:new THREE.Color(PAL.fog).convertSRGBToLinear()},uHor:{value:new THREE.Color(PAL.horizon).convertSRGBToLinear()},
  uSun:{value:PAL.sunDir.clone()},uDetail:{value:1},uGrime:{value:null},uAtlas:{value:null},
  // rain (stage 2): copied from WB.weather every frame (absent -> 0 = the dry look). uWetK = (fake reflection gain, march taps, ripples on, -)
  uWet:{value:0},uRain:{value:0},uLtn:{value:0},uWetK:{value:new THREE.Vector4(1,8,1,0)},uEmit:{value:null},uCD:{value:null},uDmg:{value:null}};
C.U=U; // read-only (dev tests)

/* ---------- utilities ---------- */
const zoneOf=(x,z)=>{const i=Math.round(x/26),j=Math.round(z/26),dd=Math.hypot(i,j);return dd<1.5?0:dd<4.5?1:dd<8?2:3};
const L3=hex=>{const c=new THREE.Color(hex).convertSRGBToLinear();return[c.r,c.g,c.b]};
const sc3=(c,k)=>[c[0]*k,c[1]*k,c[2]*k];
const seedOf=s=>((s*4294967296)>>>0)||7;
// JS twin of the GLSL hash cbH(vec2) (used to line props up with features painted by the ground shader)
const fr=v=>v-Math.floor(v);function cbHJ(x,y){let a=fr(x*.1031),b=fr(y*.1031),c=a;const d=a*(b+33.33)+b*(c+33.33)+c*(a+33.33);a+=d;b+=d;c+=d;return fr((a+b)*c)}

/* geometry builder: plain arrays, flushed to one indexed BufferGeometry */
const SPEC={fac:[['aB',4],['aF',4],['aD',4]],prop:[['aC',3],['aP',4]],glow:[['aC',3],['aG',2]],bill:[['aS',4],['aD',4]],sky:[['aK',4]],pool:[['aC',3]],vol:[['aC',3]],padfx:[['aC',3]],holo:[['aC',3]]};
// destruction recording (DESTRUCTION lane, dev/DESIGN-arsenal.md 11.2): while a destructible is open (dOpen..dClose) every builder
// it writes to notes the index of its first vertex; dClose() turns that into vertex ranges, build() resolves them to meshes.
// Recording never changes what is built (no rnd() draws, no extra vertices).
const DR={on:false,id:0,t:[],list:[],cur:null};
class GB{
  constructor(spec){this.P=[];this.N=[];this.UV=[];this.I=[];this.n=0;this.xs=spec;this.X={};this.s={};for(const[k,n]of spec){this.X[k]=[];this.s[k]=new Array(n).fill(0)}}
  v(x,y,z,nx,ny,nz,u,w){if(DR.on&&this.mk!==DR.id){this.mk=DR.id;DR.t.push(this,this.n)}this.P.push(x,y,z);this.N.push(nx,ny,nz);this.UV.push(u,w);
    for(let i=0;i<this.xs.length;i++){const k=this.xs[i][0],a=this.X[k],s=this.s[k];for(let j=0;j<s.length;j++)a.push(s[j])}return this.n++}
  quad(ox,oy,oz,ux,uy,uz,vx,vy,vz,u0,v0,u1,v1){let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const L=Math.hypot(nx,ny,nz)||1;nx/=L;ny/=L;nz/=L;
    const a=this.v(ox,oy,oz,nx,ny,nz,u0,v0),b=this.v(ox+ux,oy+uy,oz+uz,nx,ny,nz,u1,v0),c=this.v(ox+ux+vx,oy+uy+vy,oz+uz+vz,nx,ny,nz,u1,v1),d=this.v(ox+vx,oy+vy,oz+vz,nx,ny,nz,u0,v1);
    this.I.push(a,b,c,a,c,d)}
  // quad from 4 points (counter-clockwise seen from outside); uv = metres along a->b and a->d
  q4(a,b,c,d){const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=d[0]-a[0],vy=d[1]-a[1],vz=d[2]-a[2];let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const L=Math.hypot(nx,ny,nz)||1;nx/=L;ny/=L;nz/=L;
    const lu=Math.hypot(ux,uy,uz),lv=Math.hypot(vx,vy,vz);
    const i0=this.v(a[0],a[1],a[2],nx,ny,nz,0,a[1]),i1=this.v(b[0],b[1],b[2],nx,ny,nz,lu,b[1]),i2=this.v(c[0],c[1],c[2],nx,ny,nz,lu,c[1]),i3=this.v(d[0],d[1],d[2],nx,ny,nz,0,d[1]);
    if(Math.abs(ny)>.7){this.UV[i0*2+1]=0;this.UV[i1*2+1]=0;this.UV[i2*2+1]=lv;this.UV[i3*2+1]=lv}
    this.I.push(i0,i1,i2,i0,i2,i3)}
  // axis-aligned box; face bits 1 +x 2 -x 4 +y 8 -y 16 +z 32 -z; side uv = (metres along face, world y), top uv = world (x,-z)
  box(x0,y0,z0,x1,y1,z1,f){if(f===undefined)f=63;if(y0<=.001)f&=~8;const dx=x1-x0,dy=y1-y0,dz=z1-z0;
    if(f&16)this.quad(x0,y0,z1,dx,0,0,0,dy,0,0,y0,dx,y1);
    if(f&32)this.quad(x1,y0,z0,-dx,0,0,0,dy,0,0,y0,dx,y1);
    if(f&1)this.quad(x1,y0,z1,0,0,-dz,0,dy,0,0,y0,dz,y1);
    if(f&2)this.quad(x0,y0,z0,0,0,dz,0,dy,0,0,y0,dz,y1);
    if(f&4)this.quad(x0,y1,z1,dx,0,0,0,0,-dz,x0,-z1,x1,-z0);
    if(f&8)this.quad(x0,y0,z0,dx,0,0,0,0,dz,x0,z0,x1,z1)}
  // 8-corner hexahedron: p[0..3] bottom ring, p[4..7] top ring, both counter-clockwise seen from above
  hexa(p,f){if(f===undefined)f=63;const s=[[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];for(const[a,b,c,d]of s)this.q4(p[a],p[b],p[c],p[d]);
    if(f&4)this.q4(p[4],p[5],p[6],p[7]);if(f&8)this.q4(p[3],p[2],p[1],p[0])}
  cyl(x,y0,z,r,h,seg,caps,r2){r2=r2===undefined?r:r2;const base=this.n;for(let i=0;i<=seg;i++){const a=i/seg*TAU,c=Math.cos(a),s=Math.sin(a),sl=(r-r2)/h,L=Math.hypot(1,sl);
      this.v(x+c*r,y0,z+s*r,c/L,sl/L,s/L,a*r,y0);this.v(x+c*r2,y0+h,z+s*r2,c/L,sl/L,s/L,a*r,y0+h)}
    for(let i=0;i<seg;i++){const a=base+i*2;this.I.push(a,a+1,a+3,a,a+3,a+2)}
    if(caps){for(const top of[0,1]){if(!(caps&(top?1:2)))continue;const rr=top?r2:r,y=y0+(top?h:0),c0=this.v(x,y,z,0,top?1:-1,0,x,-z);const b=this.n;
      for(let i=0;i<=seg;i++){const a=i/seg*TAU;this.v(x+Math.cos(a)*rr,y,z+Math.sin(a)*rr,0,top?1:-1,0,x+Math.cos(a)*rr,-(z+Math.sin(a)*rr))}
      for(let i=0;i<seg;i++)top?this.I.push(c0,b+i+1,b+i):this.I.push(c0,b+i,b+i+1)}}}
  // cylinder with v normalised 0..1 along its height (volumetric beams)
  vcyl(x,y0,z,r,h,seg,r2){const b=this.n;this.cyl(x,y0,z,r,h,seg,0,r2);for(let i=b;i<this.n;i++)this.UV[i*2+1]=(this.P[i*3+1]-y0)/h}
  // tube through points (cables, rails)
  tube(pts,r,seg){const base=this.n,up=new THREE.Vector3(),t=new THREE.Vector3(),a=new THREE.Vector3(),b=new THREE.Vector3();
    for(let k=0;k<pts.length;k++){const p=pts[k],q=pts[Math.min(k+1,pts.length-1)],o=pts[Math.max(k-1,0)];t.set(q[0]-o[0],q[1]-o[1],q[2]-o[2]).normalize();
      up.set(0,1,0);if(Math.abs(t.y)>.9)up.set(1,0,0);a.crossVectors(t,up).normalize();b.crossVectors(a,t).normalize();
      for(let i=0;i<=seg;i++){const an=i/seg*TAU,c=Math.cos(an),s=Math.sin(an),nx=a.x*c+b.x*s,ny=a.y*c+b.y*s,nz=a.z*c+b.z*s;this.v(p[0]+nx*r,p[1]+ny*r,p[2]+nz*r,nx,ny,nz,k*.5,i/seg)}}
    for(let k=0;k<pts.length-1;k++)for(let i=0;i<seg;i++){const a0=base+k*(seg+1)+i,a1=a0+seg+1;this.I.push(a0,a1,a1+1,a0,a1+1,a0+1)}}
  geo(g,M){const p=g.attributes.position,nn=g.attributes.normal,uv=g.attributes.uv,nm=new THREE.Matrix3().getNormalMatrix(M),base=this.n,v=new THREE.Vector3(),w=new THREE.Vector3();
    for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(M);w.fromBufferAttribute(nn,i).applyMatrix3(nm).normalize();this.v(v.x,v.y,v.z,w.x,w.y,w.z,uv?uv.getX(i):0,uv?uv.getY(i):0)}
    if(g.index){const ix=g.index.array;for(let i=0;i<ix.length;i++)this.I.push(base+ix[i])}else for(let i=0;i<p.count;i++)this.I.push(base+i)}
  build(){if(!this.n)return null;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(this.P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(this.N,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(this.UV,2));for(const[k,n]of this.xs)g.setAttribute(k,new THREE.Float32BufferAttribute(this.X[k],n));
    g.setIndex(this.n>65535?new THREE.Uint32BufferAttribute(this.I,1):new THREE.Uint16BufferAttribute(this.I,1));g.computeBoundingSphere();return g}
}
// 6x6 chunks of ~107 m over the playfield (+-321): fewer, larger merged meshes keep the draw calls of the overview views under budget
const CH=107,CO=321,chunks=new Map(),globals={};
function B(kind,x,z){const k=Math.floor((Math.min(Math.max(x,-CO),CO-1)+CO)/CH)*64+Math.floor((Math.min(Math.max(z,-CO),CO-1)+CO)/CH);let c=chunks.get(k);if(!c)chunks.set(k,c={});return c[kind]||(c[kind]=new GB(SPEC[kind]))}
function G(kind,type){return globals[kind]||(globals[kind]=new GB(SPEC[type||kind]))}
// prop helpers: colour (linear rgb), roughness, metalness, pattern, emissive
// dark paints (COL.gun / COL.dsteel) are painted metal: dielectric-ish (metalness <= .25) so they keep a readable grey under the
// sky env instead of turning into black voids; COL.steel is capped at .45 for the same reason
let PAINT=null,STEEL=null;
function ps(g,c,r,m,p,e){if(c===PAINT[0]||c===PAINT[1])m=Math.min(m,.25);else if(c===STEEL)m=Math.min(m,.45);g.s.aC=c;g.s.aP=[r,m,p,e||0];return g}
function pbox(g,x0,y0,z0,x1,y1,z1,c,r,m,p,e,f){ps(g,c,r,m,p,e);g.box(x0,y0,z0,x1,y1,z1,f)}
function gs(g,c,rate,ph){g.s.aC=c;g.s.aG=[rate||0,ph||0];return g}
// oriented box: along axis a (x if ax else z), normal axis n; a0..a1, n0..n1 relative to (cx,cz)
function obox(g,cx,cz,ax,a0,a1,y0,y1,n0,n1,f){if(ax)g.box(cx+a0,y0,cz+n0,cx+a1,y1,cz+n1,f);else g.box(cx+n0,y0,cz+a0,cx+n1,y1,cz+a1,f)}
// vertical quad facing horizontal normal (nx,nz); centred at (cx,cz) offset along normal by off; width along tangent T=(nz,0,-nx)
function fquad(g,cx,cz,nx,nz,half,off,y0,y1,u0,u1,v0,v1){const tx=nz,tz=-nx;g.quad(cx+nx*off-tx*half,y0,cz+nz*off-tz*half,tx*half*2,0,tz*half*2,0,y1-y0,0,u0,v0,u1,v1)}
function hquad(g,x,y,z,hw,hd,up){if(up===false)g.quad(x-hw,y,z-hd,hw*2,0,0,0,0,hd*2,-1,-1,1,1);else g.quad(x-hw,y,z+hd,hw*2,0,0,0,0,-hd*2,-1,-1,1,1)}

/* ---------- textures ---------- */
function makeGrime(){const n=256;return T.tex(T.pixels(n,(u,v)=>{const a=T.fbm(u,v,4,4,11),b=T.fbm(u,v,8,3,23),c=T.fbm(u,v,32,2,37),d=T.ridged(u,v,6,3,51);return[a*255,b*255,c*255,d*255]}),{})}
const BRANDS=['KYRONEX','ZEPHRA','OKUMO','AURELIQ','HEXARC','VOLTRIX','LUMEN-9','SABLEX','IRIDA','NOXA','TESSARIN','MIRAGEN','PALEWAVE','DRIFT COLA','NEURAVEL','KAISEN-7'];
const TAGS=['FEEL THE BURN','RUN THE GRID','ALWAYS ONLINE','UPGRADE YOUR SPINE','TASTE THE STATIC','NEVER SLEEP','SECTOR 7 APPROVED','YOUR CITY  YOUR SIGNAL','FASTER THAN LIGHTRAIL','ZERO LAG LIVING','BUILT FOR THE NIGHT','CHROME IS FOREVER','OWN THE SKYLINE','SYNTH FLAVOUR','DREAM IN NEON','STAY WIRED'];
const SIGNS=['NOODLE BAR','RAMEN','CLINIC','PAWN','ARCADE','HOTEL','PHARMACY','REPAIRS','BAR','CAFE','TATTOO','24H MART','KARAOKE','DUMPLINGS','IMPLANTS','NETCAFE','LAUNDRY','BOOKS','PARTS','DELI','SUSHI','GYM','OPTICS','PARLOR','LIQUOR','BURGERS','DINER','HOSTEL','BANK','DENTAL','ROBOTICS','SHOES'];
const NEON=['#ff4a2e','#ff8a3a','#7fe6ff','#ff2a8a','#ffb066','#9dff6a','#c08bff','#ffffff'];
function glyph(x,cx,cy,s,r,w){x.lineWidth=w||s*.13;x.lineCap='square';x.beginPath();const P=()=>[cx+(Math.floor(r()*3)-1)*s*.42,cy+(Math.floor(r()*3)-1)*s*.42];
  for(let i=0;i<3+Math.floor(r()*3);i++){const a=P(),b=P();x.moveTo(a[0],a[1]);x.lineTo(b[0],b[1])}x.stroke()}
function drawAd(x,X,Y,W,H,k){const r=T.rng(1000+k*77),br=BRANDS[k],tag=TAGS[(k*7+3)%TAGS.length],t=k%6;
  const c1=NEON[k%7],c2=NEON[(k*3+2)%7],bg=['#120a1e','#0a0f1a','#1a0a0a','#06141a','#160a14','#0e0a06'][k%6];
  x.save();x.beginPath();x.rect(X+3,Y+3,W-6,H-6);x.clip();x.fillStyle=bg;x.fillRect(X,Y,W,H);x.textBaseline='middle';
  const font=(px,wt)=>(wt||900)+' '+px+'px "Arial Black","Segoe UI",Impact,sans-serif';
  const glowText=(s,px,cx,cy,col,al,blur)=>{x.font=font(px);x.textAlign=al||'center';x.shadowColor=col;x.shadowBlur=blur||18;x.fillStyle=col;x.fillText(s,cx,cy);x.shadowBlur=0;x.fillStyle='#fff';x.globalAlpha=.55;x.fillText(s,cx,cy);x.globalAlpha=1};
  if(t===0){const g=x.createLinearGradient(X,Y,X+W,Y+H);g.addColorStop(0,c1);g.addColorStop(1,bg);x.fillStyle=g;x.beginPath();x.moveTo(X,Y);x.lineTo(X+W*.62,Y);x.lineTo(X+W*.38,Y+H);x.lineTo(X,Y+H);x.fill();
    x.strokeStyle=c2;x.shadowColor=c2;x.shadowBlur=14;x.lineWidth=7;x.beginPath();x.arc(X+W*.2,Y+H*.48,H*.3,0,TAU);x.stroke();x.shadowBlur=0;x.strokeStyle='#fff';glyph(x,X+W*.2,Y+H*.48,H*.3,r,6);
    glowText(br,Math.min(70,W*.9/br.length*1.35),X+W*.66,Y+H*.42,'#fff','center',8);x.font=font(22,700);x.fillStyle=c2;x.textAlign='center';x.fillText(tag,X+W*.66,Y+H*.72)}
  else if(t===1){for(let i=14;i>0;i--){x.strokeStyle=i%2?c1:c2;x.globalAlpha=.08+.9*(1-i/14);x.lineWidth=5;x.beginPath();x.arc(X+W*.5,Y+H*1.05,i*20,Math.PI,TAU);x.stroke()}x.globalAlpha=1;
    glowText(br,Math.min(84,W*.9/br.length*1.4),X+W*.5,Y+H*.36,c1,'center',22);x.font=font(20,700);x.fillStyle='#fff';x.textAlign='center';x.fillText(tag,X+W*.5,Y+H*.62);
    x.fillStyle=c2;x.fillRect(X+W*.06,Y+H*.08,70,26);x.fillStyle=bg;x.font=font(18);x.fillText('NEW',X+W*.06+35,Y+H*.08+14)}
  else if(t===2){const g=x.createRadialGradient(X+W*.3,Y+H*.5,5,X+W*.3,Y+H*.5,H*.7);g.addColorStop(0,c1);g.addColorStop(1,bg);x.fillStyle=g;x.fillRect(X,Y,W,H);
    const cw=H*.32,ch=H*.72,cx=X+W*.28-cw/2,cy=Y+H*.14;x.fillStyle='#d8dce4';x.fillRect(cx,cy,cw,ch);x.fillStyle=c2;x.fillRect(cx,cy+ch*.3,cw,ch*.4);x.fillStyle='#fff';x.globalAlpha=.4;x.fillRect(cx+cw*.12,cy,cw*.14,ch);x.globalAlpha=1;
    x.fillStyle='#9aa0aa';x.fillRect(cx+cw*.1,cy-8,cw*.8,8);glowText(br,Math.min(64,W*.55/br.length*1.4),X+W*.68,Y+H*.36,'#fff','center',12);
    x.font=font(30);x.fillStyle=c2;x.textAlign='center';x.fillText('CR '+(2+Math.floor(r()*8))+'.99',X+W*.68,Y+H*.62);x.font=font(16,700);x.fillStyle='#fff';x.fillText(tag,X+W*.68,Y+H*.82)}
  else if(t===3){x.strokeStyle=c1;x.shadowColor=c1;x.shadowBlur=16;for(let i=0;i<4;i++)glyph(x,X+W*.14+i*W*.11,Y+H*.42,H*.36,r,9);x.shadowBlur=0;
    x.fillStyle=c2;x.fillRect(X+W*.6,Y+H*.15,4,H*.7);glowText(br,Math.min(48,W*.36/br.length*1.5),X+W*.8,Y+H*.4,c2,'center',12);x.font=font(15,700);x.fillStyle='#ddd';x.textAlign='center';x.fillText(tag,X+W*.8,Y+H*.64)}
  else if(t===4){x.fillStyle='#b8261a';x.fillRect(X,Y,W,H);for(let i=-4;i<30;i++){x.fillStyle=i%2?'#111':'#f0b020';x.beginPath();x.moveTo(X+i*24,Y);x.lineTo(X+i*24+12,Y);x.lineTo(X+i*24-12,Y+22);x.lineTo(X+i*24-24,Y+22);x.fill();x.beginPath();x.moveTo(X+i*24,Y+H-22);x.lineTo(X+i*24+12,Y+H-22);x.lineTo(X+i*24-12,Y+H);x.lineTo(X+i*24-24,Y+H);x.fill()}
    x.fillStyle='#fff';x.textAlign='center';x.font=font(26);x.fillText('SECTOR '+(3+k%6)+' NOTICE',X+W/2,Y+H*.32);x.font=font(42);x.fillText('CURFEW 02:00',X+W/2,Y+H*.56);x.font=font(18,700);x.fillText('STAY ON THE GRID  /  '+br,X+W/2,Y+H*.76)}
  else{const g=x.createLinearGradient(X,Y,X,Y+H);g.addColorStop(0,'#1c1530');g.addColorStop(.55,c1);g.addColorStop(.56,'#120a1e');g.addColorStop(1,'#120a1e');x.fillStyle=g;x.fillRect(X,Y,W,H);
    x.fillStyle='#ffd36a';x.beginPath();x.arc(X+W*.5,Y+H*.55,H*.22,Math.PI,TAU);x.fill();x.strokeStyle=c2;x.lineWidth=2;
    for(let i=0;i<9;i++){const yy=Y+H*.56+Math.pow(i/8,2)*H*.44;x.beginPath();x.moveTo(X,yy);x.lineTo(X+W,yy);x.stroke()}for(let i=-8;i<=8;i++){x.beginPath();x.moveTo(X+W/2+i*14,Y+H*.56);x.lineTo(X+W/2+i*70,Y+H);x.stroke()}
    glowText(br,Math.min(60,W*.85/br.length*1.4),X+W*.5,Y+H*.22,'#fff','center',16)}
  x.restore()}
function drawSign(x,X,Y,W,H,k){const r=T.rng(5000+k*31),txt=SIGNS[k%SIGNS.length],col=NEON[Math.floor(r()*7)],bgk=r();
  x.save();x.beginPath();x.rect(X+2,Y+2,W-4,H-4);x.clip();x.fillStyle=bgk<.35?'#0b0910':bgk<.6?col:'#1a1420';x.fillRect(X,Y,W,H);x.textAlign='center';x.textBaseline='middle';
  const fg=bgk>=.35&&bgk<.6?'#140c10':col;x.font='900 '+Math.min(40,Math.floor(W*1.25/txt.length))+'px "Arial Black","Segoe UI",Impact,sans-serif';
  if(fg!=='#140c10'){x.shadowColor=fg;x.shadowBlur=12}x.fillStyle=fg;x.fillText(txt,X+W/2+(r()<.3?16:0),Y+H/2+1);x.shadowBlur=0;
  if(fg!=='#140c10'){x.globalAlpha=.6;x.fillStyle='#fff';x.fillText(txt,X+W/2+(r()<.3?16:0),Y+H/2+1);x.globalAlpha=1}
  x.strokeStyle=fg;x.lineWidth=3;x.strokeRect(X+6,Y+6,W-12,H-12);x.restore()}
function makeAtlas(){const W=2048;const c=T.canvas(W,W,x=>{x.fillStyle='#000';x.fillRect(0,0,W,W);for(let k=0;k<16;k++)drawAd(x,(k%4)*512,Math.floor(k/4)*256,512,256,k);
  for(let k=0;k<128;k++)drawSign(x,(k%8)*256,1024+Math.floor(k/8)*64,256,64,k)});const t=T.tex(c,{srgb:true,wrap:false});t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;return t}

/* ---------- shaders ---------- */
const GLC=`
#define cTAU 6.2831853
float cbH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float cbS(float e,float x,float w){return smoothstep(e-w,e+w,x);}
float cbB(float x,float a,float b,float w){return cbS(a,x,w)*(1.-cbS(b,x,w));}
`;
// patch a built-in material; unique cache key so programs are never shared between different patches
function patch(mat,key,uni,vDecl,vMain,fDecl,fRep){mat.onBeforeCompile=s=>{for(const k in uni)s.uniforms[k]=uni[k];
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\n'+vDecl).replace('#include <project_vertex>','#include <project_vertex>\n'+vMain);
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\n'+GLC+fDecl);for(const[a,b]of fRep)s.fragmentShader=s.fragmentShader.replace(a,b)};
  mat.customProgramCacheKey=()=>key;return mat}
const NRM=`vec3 cq0=dFdx(-vViewPosition),cq1=dFdy(-vViewPosition);vec2 cs0=dFdx(cM),cs1=dFdy(cM);vec3 cN0=normal,cq1p=cross(cq1,cN0),cq0p=cross(cN0,cq0);
vec3 cTt=cq1p*cs0.x+cq0p*cs1.x,cBt=cq1p*cs0.y+cq0p*cs1.y;float cdet=max(dot(cTt,cTt),dot(cBt,cBt));float csc=cdet==0.?0.:inversesqrt(cdet);
normal=normalize(cTt*(tn.x*csc)+cBt*(tn.y*csc)+cN0*tn.z);`;

/* ---------- rain: wet shading (everything below is uniform-driven and skipped entirely while uWet == 0) ---------- */
// shared puddle mask (dev/WET.md): gfx reflects with the same function, so the mirror puddles line up with its SSR strength
const PUD_DEF=`float wbHash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float wbNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(wbHash2(i),wbHash2(i+vec2(1.,0.)),f.x),mix(wbHash2(i+vec2(0.,1.)),wbHash2(i+vec2(1.,1.)),f.x),f.y);}
float wbPuddle(vec2 xz){float n=wbNoise(xz*.11)*.6+wbNoise(xz*.37)*.3+wbNoise(xz*1.3)*.1;return smoothstep(.56,.66,n);} // world metres
`;
// take gfx's copy when it exposes one (so a retune there stays identical here), else the brief's version
function pudGL(){const g=WB.gfx&&WB.gfx.glsl&&WB.gfx.glsl.wbPuddle;return(typeof g==='string'&&/float\s+wbPuddle\s*\(\s*vec2/.test(g)&&/wbNoise/.test(g)&&!/uniform|varying|#/.test(g))?g+'\n':PUD_DEF}
const WU='uniform float uWet;uniform float uRain;uniform float uLtn;uniform vec4 uWetK;\n';
// rain rings: two layers of hashed cells (~38 and ~26 cm), one expanding ring each; returns the height slope (d/dx, d/dz).
// rate 1.25/s is periodic in the 1440 s uTime wrap
const RIP=()=>pudGL()+`
vec2 cRip(vec2 p,float t,float rain){vec2 g=vec2(0.);
  for(int L=0;L<2;L++){float fL=float(L);vec2 q=p*(2.6+fL*1.25)+fL*vec2(.37,.71);vec2 ci=floor(q),f=fract(q)-.5;float h=cbH(ci+fL*17.31);
    float ph=fract(t*1.25+h*7.31);vec2 d=f-(vec2(h,fract(h*31.7))-.5)*.24;float r=length(d);float x=(r-.04-ph*.26)*30.;
    float a=(1.-ph)*(1.-ph)*smoothstep(0.,.06,ph)*step(fract(h*91.7),rain*.5)*mix(.35,1.,fract(h*43.9));g+=d/max(r,1e-3)*sin(x)*exp(-x*x*.33)*a*(2.6+fL*1.25)*.055;}
  return g;}
`;
// ground only: reflected-ray march over two top-down maps (uEmit: emitter colour + height, uCD: building height / kerb distance).
// Each tap is an anisotropic footprint (texture gradients): long along the ray (so the streak is continuous between the doubling
// steps) and narrow across it (so an emitter keeps its width): wet-asphalt reflections smear vertically on screen, not sideways.
const MARCH=`uniform sampler2D uEmit;uniform sampler2D uCD;
#if __VERSION__>=300||defined(GL_EXT_shader_texture_lod)
#define cTexL(s,u,l) texture2DLodEXT(s,u,l)
#define cTexG(s,u,a,b) texture2DGradEXT(s,u,a,b)
#else
#define cTexL(s,u,l) texture2D(s,u)
#define cTexG(s,u,a,b) texture2D(s,u)
#endif
vec3 cMarch(vec3 P,vec3 R,float rough,out float vis){vis=1.;vec3 acc=vec3(0.);float hl=length(R.xz);if(hl<1e-3)return acc;
  vec2 dh=R.xz/hl,dc=vec2(-dh.y,dh.x);float tE=R.y/hl;float s=.5;
  for(int k=0;k<8;k++){if(float(k)>=uWetK.y)break;
    float st=s*.75;vec2 uv=(P.xz+dh*s+320.)/640.;vec2 ga=dh*(st*2./640.),gc=dc*(max(.5,s*(.03+rough*.2))/640.);
    vec4 e=cTexG(uEmit,uv,ga,gc);float bh=cTexG(uCD,uv,ga,gc).r*80.;
    float y=P.y+tE*s;float L=max(max(e.r,e.g),e.b);float eh=64.*e.a/max(L,.004);
    float sg=.45+rough*(.6+y*.5)+tE*st*.7;float dy=(eh-y)/sg;
    acc+=e.rgb*e.rgb*exp(-dy*dy)*vis*min(st*.8,6.); // the footprint averages a thin emitter over ~2*st metres: undo most of it
    vis*=1.-.9*smoothstep(y-1.5,y+2.,bh);
    s*=2.;}
  return acc*6.;}
`;

/* facades: 6 styles + roofs, interior-mapped windows, storefronts, weathering */
const FAC_F=`
uniform sampler2D uGrime;uniform float uTime;uniform float uDetail;
varying vec4 cB;varying vec4 cF;varying vec2 cM;varying vec3 cWP;varying vec3 cWN;
uniform sampler2D uDmg;varying vec4 cD;
float dhs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float dnz(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(dhs(i),dhs(i+vec2(1.,0.)),f.x),mix(dhs(i+vec2(0.,1.)),dhs(i+vec2(1.)),f.x),f.y);}
vec3 cbRoom(vec2 f,vec3 rd,vec2 rs,float dep,float rA,float rB,float lit,float shop,out vec3 dif){
  vec3 d=rd/vec3(rs,dep);d.x=abs(d.x)<1e-4?1e-4:d.x;d.y=abs(d.y)<1e-4?1e-4:d.y;d.z=min(d.z,-1e-4);
  vec3 p=vec3(f,0.);vec3 id=1./d;
  float tx=max((1.-p.x)*id.x,-p.x*id.x),ty=max((1.-p.y)*id.y,-p.y*id.y),tz=-id.z;
  float t=min(min(tx,ty),tz);vec3 h=p+d*t;
  vec3 wc=mix(vec3(.8,.72,.6),vec3(.6,.66,.74),step(.55,rB));wc=mix(wc,vec3(.72,.42,.34),step(.87,rB));
  // ground floor: shop = 1 (stocked shelves on the back and side walls), 2 = lobby (warm stone, dark ceiling, reception desk, light cove)
  if(shop>1.5)wc=mix(vec3(.3,.25,.2),vec3(.22,.2,.19),step(.5,rB))*(.8+.4*rA);
  else if(shop>.5)wc=wc*.28+.14*vec3(fract(rA*3.1),fract(rA*5.7),fract(rA*9.3));
  vec3 c;float shelf=0.;
  if(t==tz){c=wc;
    if(shop>.5&&shop<1.5){float sh=step(.45,fract(h.y*4.5))*step(.1,h.y)*step(h.y,.85);float pr=cbH(floor(vec2(h.x*16.,h.y*4.5))+rA*9.);
      c=mix(c*.5,vec3(.25+.75*pr,.2+.7*fract(pr*7.3),.2+.8*fract(pr*3.1)),sh);shelf=sh;}
    if(shop>1.5){float cove=step(.8,h.y)*step(h.y,.83);c=mix(c,vec3(.06,.05,.05),step(.86,h.y));shelf=cove*3.;}
  }else if(t==tx){c=wc*.8;
    if(shop>.5&&shop<1.5){float sh=step(.45,fract(h.y*4.5))*step(.1,h.y)*step(h.y,.85)*step(h.z,-.08);float pr=cbH(floor(vec2(h.z*12.,h.y*4.5))+rA*7.+sign(d.x));
      c=mix(c*.6,vec3(.22+.6*pr,.2+.55*fract(pr*7.3),.2+.6*fract(pr*3.1)),sh);shelf=sh;}
  }else if(d.y<0.){c=vec3(.3,.26,.23)*(.7+.5*rA)*(shop>.5&&shop<1.5?.6+.4*mod(floor(h.x*5.)+floor(h.z*3.),2.):1.)*(shop>1.5?.45:1.);}
  else{c=shop>.5?vec3(.16,.15,.15):vec3(.8);}
  vec3 dv=h-vec3(.5,.98,-.45);float L=1./(1.+dot(dv,dv)*4.);
  float pnl=(t==ty&&d.y>0.&&abs(h.x-.5)<.26&&abs(h.z+.45)<.2)?1.:0.;
  if(shop>.5&&t==ty&&d.y>0.)pnl=step(.82,fract(h.x*3.))*step(-.9,h.z)*step(h.z,-.1);
  float tp=-.5*id.z;vec3 hp=p+d*tp;
  float desk=(tp<t&&hp.y<.3&&hp.x>.14&&hp.x<.86&&shop<.5)?1.:0.;
  if(shop>1.5)desk=(tp<t&&hp.y<.34&&abs(hp.x-.5)<.3)?1.:0.;
  c=mix(c,shop>1.5?vec3(.09,.06,.045):vec3(.04,.035,.04),desk);
  vec3 lc=rA<.45?vec3(1.,.68,.4):rA<.82?vec3(1.,.86,.68):vec3(.68,.84,1.);
  vec3 e=lit*(c*lc*(.12+1.15*L)*(shop>.5?.75:1.)+pnl*lc*2.2+(shop>1.5?shelf*lc*.6:shelf*.08*lc));
  dif=c*.05*(1.-lit)*(.4+.6*L);
  return e;
}`;
const FAC_M=`{
vec2 m=cM;float sty=cB.x,sd=cB.y,bw=max(cB.z,.5),fh=max(cB.w,.5);float fW=cF.x,fH=cF.y,gf=cF.z,kind=cF.w;
vec3 Nw=normalize(cWN);vec3 Tw=kind>.5?vec3(0.,0.,1.):vec3(Nw.z,0.,-Nw.x);vec3 Bw=kind>.5?vec3(1.,0.,0.):vec3(0.,1.,0.);
vec3 Vw=normalize(cWP-cameraPosition);vec3 rd=vec3(dot(Vw,Tw),dot(Vw,Bw),dot(Vw,Nw));
vec2 fw=fwidth(m)+1e-4;
vec4 g1=texture2D(uGrime,m*vec2(.07,.05)+vec2(sd*.37,sd*.71));float fine=texture2D(uGrime,m*.6+sd).b;float stk=texture2D(uGrime,vec2(m.x*.13+sd,m.y*.011)).g;
vec3 alb=vec3(.5);float rg=.85,mt=0.;vec3 tn=vec3(0.,0.,1.);vec3 em=vec3(0.);
float win=0.;vec2 wf=vec2(.5);vec2 wr=vec2(1.);float gM=0.;vec3 gT=vec3(1.);float dep=1.;float litP=.45;float shop=0.;vec2 ci=vec2(0.);
if(kind>.5){
  vec3 mem=mix(vec3(.11,.108,.118),vec3(.17,.16,.155),step(.5,fract(sd*.31)))*(.86+.28*g1.r)*(.85+.3*fine);
  float sr=abs(fract(m.x/1.8)-.5)*1.8;float seam=1.-cbS(.035,sr,fw.x);mem*=1.+.3*seam;
  vec2 pc=floor(m/3.7);mem*=mix(1.,.7+.6*cbH(pc*1.3+sd),step(.72,cbH(pc+sd)));
  alb=mem;rg=.9-.1*seam;
  float pud=smoothstep(.63,.69,texture2D(uGrime,m*.035+sd).r);alb*=1.-.3*pud;rg=mix(rg,.12,pud);
  if(gf>8.5){vec2 c=m-vec2(fW,fH)*.5;float r=length(c);float R=min(fW,fH)*.42;float pad=1.-cbS(R,r,fw.x);
    alb=mix(alb,vec3(.06,.065,.075)*(.8+.4*fine),pad);rg=mix(rg,.5,pad);
    float ring=cbB(r,R-.6,R-.3,fw.x);
    float hb=max(cbB(abs(c.y),R*.2,R*.3,fw.x)*(1.-cbS(R*.42,abs(c.x),fw.y)),(1.-cbS(R*.06,abs(c.x),fw.y))*(1.-cbS(R*.25,abs(c.y),fw.x)));
    alb=mix(alb,vec3(.9,.7,.1)*(.7+.3*g1.r),ring);alb=mix(alb,vec3(.85,.85,.82)*(.7+.3*g1.r),hb*pad);}
}else if(sty>4.5){
  vec2 pq=vec2(m.x/12.,m.y/7.);vec2 pi=floor(pq),pf=fract(pq);
  float seamM=1.-cbB(pf.x,.008,.992,fw.x/12.)*cbB(pf.y,.012,.988,fw.y/7.);float ph=cbH(pi+sd);
  // stains: every 12 x 7 m panel samples the grime at its own hashed offset (and half of them rotated), plus a very low-frequency
  // tone, so the 600 m wall shows no repeating tile pattern
  vec2 po=vec2(cbH(pi+sd*.7),cbH(pi.yx+sd*1.3+4.1));vec2 mm=cbH(pi+9.7)>.5?m.yx:m;
  g1=texture2D(uGrime,mm*vec2(.043,.031)+po);stk=texture2D(uGrime,vec2(m.x*.071+po.x*3.,m.y*.006+po.y)).g;float big=texture2D(uGrime,m*.0021+sd*.1).r;
  vec3 mc=vec3(.2,.19,.215)*(.8+.35*ph)*(.7+.6*g1.r)*(.78+.44*big);
  float rx=mod(m.x,36.);float rib=cbB(rx,0.,2.6,fw.x);
  mc=mix(mc,vec3(.1,.095,.11)*(.8+.4*g1.g),rib);tn.x=(cbB(rx,0.,.2,fw.x)-cbB(rx,2.4,2.6,fw.x))*.7;
  alb=mc*(1.-.55*seamM);rg=.72-.25*rib;mt=.5;alb*=1.-.5*smoothstep(.45,.85,stk);
  float dy=abs(m.y-14.*floor(m.y/14.+.5));float strip=(1.-cbS(.1,dy,fw.y))*step(7.,m.y)*step(m.y,fH-4.)*step(fract(m.x/5.),.72);
  em+=strip*vec3(2.2,1.1,.45);
  float pw=cbB(pf.y,.42,.52,fw.y/7.)*cbB(fract(m.x/1.5),.2,.8,fw.x/1.5)*step(.7,ph)*(1.-rib)*step(.4,cbH(floor(vec2(m.x/1.5,pi.y))+sd));
  em+=pw*vec3(1.,.72,.42)*1.4;
  float hz=1.-cbS(3.5,m.y,fw.y);float st=cbS(.5,fract((m.x+m.y)/1.8),fw.x);
  alb=mix(alb,mix(vec3(.04),vec3(.72,.48,.06),st)*(.55+.5*g1.r),hz*(1.-rib));
  alb*=mix(.5,1.,smoothstep(0.,2.,m.y));
}else{
  float gfH=(gf>.5&&fH>7.)?4.4:0.;float y=m.y-gfH;
  vec2 q=vec2(m.x,y)/vec2(bw,fh);ci=floor(q);vec2 f=fract(q);
  float corner=1.-cbB(m.x,0.,fW,fw.x);
  vec3 wallC=vec3(.5);float wallR=.85,wallM=0.;
  if(sty<.5){
    gT=mix(vec3(.3,.44,.5),vec3(.52,.4,.3),step(.5,fract(sd*.37)));gT=mix(gT,vec3(.27,.29,.34),step(.75,fract(sd*.61)));
    float mu=.06/bw,sp=.95/fh;float mx=min(f.x,1.-f.x);
    float mull=1.-cbS(mu,mx,fw.x/bw);float spd=1.-cbS(sp,f.y,fw.y/fh);
    win=(1.-mull)*(1.-spd)*(1.-corner);
    wf=vec2((f.x-mu)/(1.-2.*mu),(f.y-sp)/(1.-sp));wr=vec2(bw,fh-.95);
    vec3 spc=gT*.18*(.8+.4*g1.r);
    wallC=mix(spc,vec3(.3,.31,.34)*(.85+.3*g1.r),max(mull,corner));wallR=mix(.15,.35,mull);wallM=mix(.6,.85,mull);
    tn.x=(cbB(f.x,0.,mu,fw.x/bw)-cbB(f.x,1.-mu,1.,fw.x/bw))*.5;
    gM=.5;litP=.4;dep=1.3;
  }else if(sty<1.5){
    vec3 cc=mix(vec3(.5,.48,.46),vec3(.56,.5,.43),fract(sd*.73))*(.78+.45*g1.r)*(.9+.2*fine);
    vec2 a=vec2(.2,.3),b=vec2(.8,.86);
    win=cbB(f.x,a.x,b.x,fw.x/bw)*cbB(f.y,a.y,b.y,fw.y/fh)*(1.-corner);
    wf=(f-a)/(b-a);wr=(b-a)*vec2(bw,fh);
    float jt=1.-cbS(.018,min(f.y,1.-f.y)*fh,fw.y);float jv=1.-cbS(.018,abs(fract(m.x/(2.*bw)+.5)-.5)*2.*bw,fw.x);
    float sill=cbB(f.y,a.y-.045,a.y,fw.y/fh)*cbB(f.x,a.x-.03,b.x+.03,fw.x/bw);
    float under=cbB(f.x,a.x,b.x,.02)*(1.-step(a.y,f.y));
    wallC=cc*(1.-.35*max(jt,jv))*(1.-.4*stk*under);wallC=mix(wallC,cc*1.25,sill);
    float rev=cbB(f.x,a.x-.025,b.x+.025,fw.x/bw)*cbB(f.y,a.y-.03,b.y+.025,fw.y/fh)*(1.-win);wallC*=1.-.55*rev;
    tn.y=sill*.4;wallR=.9;gM=.12;litP=.5;dep=1.;
  }else if(sty<2.5){
    vec3 bc=mix(vec3(.34,.14,.09),vec3(.29,.19,.14),step(.5,fract(sd*.29)));bc=mix(bc,vec3(.42,.38,.34),step(.82,fract(sd*.53)));
    vec2 bq=vec2(m.x/.25,m.y/.075);float row=floor(bq.y);bq.x+=mod(row,2.)*.5;vec2 bi=floor(bq),bf=fract(bq);
    float mort=1.-cbB(bf.x,.06,.94,fw.x/.25*1.2)*cbB(bf.y,.14,.86,fw.y/.075*1.2);float far=smoothstep(.012,.04,max(fw.x,fw.y));
    vec3 br=bc*(.72+.56*cbH(bi+sd))*(.8+.4*g1.r);br=mix(br,vec3(.4,.38,.35),mort*.8);br=mix(br,bc*(.85+.3*g1.r)*1.02,far);
    vec2 a=vec2(.27,.28),b=vec2(.73,.84);
    win=cbB(f.x,a.x,b.x,fw.x/bw)*cbB(f.y,a.y,b.y,fw.y/fh)*(1.-corner);wf=(f-a)/(b-a);wr=(b-a)*vec2(bw,fh);
    float lint=cbB(f.y,b.y,b.y+.07,fw.y/fh)*cbB(f.x,a.x-.05,b.x+.05,fw.x/bw);
    float sill=cbB(f.y,a.y-.05,a.y,fw.y/fh)*cbB(f.x,a.x-.05,b.x+.05,fw.x/bw);
    float belt=cbB(f.y,0.,.06,fw.y/fh)*step(2.5,mod(ci.y+1.,3.));
    vec3 stone=vec3(.58,.54,.48)*(.8+.3*g1.r);
    wallC=mix(br,stone,max(max(lint,sill),belt));tn.y=(sill+belt)*.4;
    wallC*=1.-.35*stk*(1.-cbB(f.x,a.x,b.x,.02));
    float rev=cbB(f.x,a.x-.02,b.x+.02,fw.x/bw)*cbB(f.y,a.y-.02,b.y+.02,fw.y/fh)*(1.-win);wallC*=1.-.6*rev;
    wallR=.92;gM=.1;litP=.55;dep=1.1;
  }else if(sty<3.5){
    vec3 pc=mix(vec3(.34,.4,.4),vec3(.55,.52,.46),step(.5,fract(sd*.41)));pc=mix(pc,vec3(.44,.17,.11),step(.78,fract(sd*.67)));pc=mix(pc,vec3(.19,.25,.36),step(.9,fract(sd*.83)));
    float ribF=1.-smoothstep(.03,.1,fw.x);float s=sin(m.x*cTAU/.3);tn.x=s*.5*ribF;
    float seam=1.-cbS(.025,abs(fract(m.y/2.4+.5)-.5)*2.4,fw.y);
    wallC=pc*(.72+.5*g1.r)*(1.-.12*ribF*(s*.5+.5))*(1.-.4*seam);
    float rust=smoothstep(.5,.85,stk)*(.4+.6*g1.g);wallC=mix(wallC,vec3(.27,.12,.06),rust*.6);wallR=mix(.5,.9,rust);wallM=mix(.55,.1,rust);
    float cy0=fH-2.6,cy1=fH-1.5;float cw=cbB(m.y,cy0,cy1,fw.y)*step(5.,fH)*(1.-corner);
    float pane=abs(fract(m.x/1.25)-.5)*1.25;float pm=cbS(.05,pane,fw.x);
    win=cw*pm;wf=vec2(fract(m.x/1.25),(m.y-cy0)/(cy1-cy0));wr=vec2(1.25,cy1-cy0);ci=vec2(floor(m.x/1.25),7.);
    wallC=mix(wallC,vec3(.1),cw*(1.-pm));gM=.1;litP=.35;dep=3.;
    if(gf>2.5){float dx=mod(m.x+1.,9.);float door=cbB(dx,0.,4.4,fw.x)*(1.-cbS(4.2,m.y,fw.y))*(1.-corner);float dsl=sin(m.y*cTAU/.14);
      float hzf=max(cbB(dx,-.01,.25,fw.x),cbB(dx,4.15,4.41,fw.x))*(1.-cbS(4.4,m.y,fw.y));
      wallC=mix(wallC,vec3(.5,.5,.48)*(.7+.5*g1.r)*(1.-.12*(dsl*.5+.5)),door);tn.y=mix(tn.y,dsl*.35*ribF,door);tn.x*=1.-door;
      wallC=mix(wallC,mix(vec3(.05),vec3(.8,.55,.06),cbS(.5,fract((m.x+m.y)/.8),fw.x)),hzf);}
  }else{
    vec3 pc=vec3(.085,.085,.105)*(.75+.5*g1.r);
    float pnl=1.-cbS(.36,f.y,fw.y/fh);float fin=1.-cbS(.03,min(f.x,1.-f.x)*bw,fw.x);
    win=(1.-pnl)*(1.-cbS(.975,f.y,fw.y/fh))*(1.-corner)*(1.-fin);wf=vec2(f.x,(f.y-.36)/.615);wr=vec2(bw,fh*.615);
    wallC=mix(pc,vec3(.22,.23,.26),fin);wallR=.3;wallM=.75;
    float led=cbB(f.y,.352,.372,fw.y/fh)*step(.35,cbH(vec2(ci.y,sd)));
    vec3 lc=mix(vec3(.3,1.4,1.8),vec3(2.,.7,.25),step(.5,fract(sd*.77)));
    em+=led*lc*(.75+.25*sin(uTime*1.3+ci.y*.7+sd))*(1.-corner);
    gT=vec3(.4,.45,.5);gM=.4;litP=.5;dep=1.4;
  }
  alb=wallC;rg=wallR;mt=wallM;
  float par=cbS(fH-.95,m.y,fw.y);win*=1.-par;em*=1.-par;
  alb=mix(alb,(sty<.5||sty>3.5)?vec3(.13,.13,.15)*(.8+.4*g1.r):alb*1.1,par);
  if(m.y<gfH){
    float ns=max(1.,floor(fW/5.5+.5));float sw=fW/ns;float sx=m.x/sw;float si=floor(sx),sf=fract(sx);float rs=cbH(vec2(si,3.7)+sd);
    float pil=max(1.-cbB(sf,.35/sw,1.-.35/sw,fw.x/sw),corner);
    float glassZ=cbB(m.y,.45,3.3,fw.y)*(1.-pil);
    vec3 pcol=(sty<.5||sty>3.5)?vec3(.11,.11,.13)*(.8+.4*g1.r):alb*.85;
    alb=pcol;rg=.6;mt=(sty<.5||sty>3.5)?.7:0.;tn=vec3(0.,0.,1.);em=vec3(0.);
    float fas=cbB(m.y,3.35,4.3,fw.y)*(1.-pil);alb=mix(alb,vec3(.025,.025,.03),fas);rg=mix(rg,.35,fas);
    if(rs<.22&&gf<1.5){float sl=sin(m.y*cTAU/.11);float ff=1.-smoothstep(.02,.08,fw.y);
      vec3 shc=vec3(.4,.4,.42)*(.7+.5*g1.r)*(1.-.15*ff*(sl*.5+.5));
      float gr=smoothstep(.56,.62,texture2D(uGrime,m*.21+rs).r)*step(m.y,2.5);
      shc=mix(shc,mix(vec3(.85,.15,.45),vec3(.15,.75,.85),step(.5,fract(rs*7.))),gr*.75);
      alb=mix(alb,shc,glassZ);tn.y=sl*.4*ff*glassZ;rg=mix(rg,.6,glassZ);mt=mix(mt,.4,glassZ);glassZ=0.;}
    win=glassZ;wf=vec2((sf-.35/sw)/(1.-.7/sw),(m.y-.45)/2.85);wr=vec2(sw-.7,2.85);ci=vec2(si,-1.);
    dep=gf>1.5?2.:1.6;litP=gf>1.5?1.:.9;shop=gf>1.5?2.:1.;gT=vec3(.9,.92,.95);gM=.12;
  }
  alb*=mix(.55,1.,smoothstep(0.,1.6,m.y))*(.9+.2*g1.g);
  if(win>.001){
    float rA2=cbH(ci+sd*1.37+.5),rB2=cbH(ci.yx*1.71+sd*.53+.25);float lit=step(rA2,litP);
    vec3 dif=vec3(.02);vec3 e;
    if(uDetail>.5)e=cbRoom(clamp(wf,0.,1.),rd,wr,wr.x*dep,rB2,fract(rB2*7.7),lit,shop,dif);else e=lit*vec3(1.,.8,.55)*.45;
    float bl=rB2<.4?0.:fract(rB2*5.3)*.85;bl*=1.-step(.5,shop);float inb=step(1.-bl,wf.y);
    float slat=mix(.65+.35*smoothstep(.2,.6,abs(fract(m.y*10.)-.5)*2.),.82,smoothstep(.02,.06,fw.y));
    vec3 blc=mix(vec3(.6,.55,.47),vec3(.78,.74,.66),rA2);
    e=mix(e,lit*blc*vec3(1.,.78,.55)*.7*slat,inb);dif=mix(dif,blc*.35*slat,inb);
    e*=gT;dif*=gT;
    alb=mix(alb,mix(dif,gT*.45,gM),win);rg=mix(rg,mix(.04,.5,inb),win);mt=mix(mt,gM*(1.-inb),win);em+=e*win;
  }
}
// destruction (js/destruct.js): one uDmg texel per facade cell (aD = texel origin+1, columns, cell width, row height). r: 0 intact
// (exactly the old pixels), .5 cracked (soot, cracks, shattered glass, lights out), 1 holed (jagged hole with a burnt rim, the
// cavity mesh behind it shows the pocket); g: which neighbours are holed (1 left, 2 right, 4 up) so joined holes merge; b: seed.
// The texel fetch is unconditional (Nearest, no mips) and the noise inside the branch is procedural: no gradients in dynamic flow.
float dO=max(floor(cD.x+.5)-1.,0.),dC=max(floor(cD.y+.5),1.),dW=max(cD.z,.01),dH=max(cD.w,.01);
float dG=(gf>.5&&fH>7.)?4.4:0.;float dR=step(.5,dG)+ceil((fH-dG)/dH-.001);
float dc=clamp(floor(m.x/dW),0.,dC-1.);float dr=max(m.y<dG?0.:min(floor((m.y-dG)/dH)+step(.5,dG),dR-1.),0.);
float di=dO+dr*dC+dc;vec4 dm=texture2D(uDmg,(vec2(mod(di,256.),floor(di/256.))+.5)/256.);
if(cD.x>.5&&kind<.5&&dm.r>.1){
  float y0=dr<.5?0.:dG+(dr-step(.5,dG))*dH;float y1=min(dr<.5?(dG>0.?dG:dH):y0+dH,fH);float x0=dc*dW,x1=x0+dW;
  float hc=fract(dm.b*7.13+di*.618);vec2 lc=vec2((m.x-x0)/dW,(m.y-y0)/max(y1-y0,.1));
  float na=dnz(m*1.7+hc*31.),nb=dnz(m*3.9+hc*17.+5.3),nc=dnz(m*7.3+hc*11.+2.1),nd=dnz(m*.9+hc*5.);
  float holed=step(.75,dm.r);
  float sb=1.-smoothstep(.12,.9,length((lc-.5)*vec2(1.,1.2))*1.3+(na-.5)*.7);
  float rid=abs(nb+.5*nc-.75);float crk=(1.-smoothstep(.015,.045+fw.x*1.5,rid))*smoothstep(.15,.55,sb+nd*.45);
  alb*=1.-.62*sb*(.55+.45*holed);alb*=1.-.7*crk;rg=mix(rg,.95,max(sb,crk));mt*=1.-.8*sb;tn.xy+=(vec2(na,nc)-.5)*.22*sb;
  float shd=step(.55,fract((nb+nc)*7.3));
  em*=max(0.,1.-win*.94-sb*.6);alb=mix(alb,vec3(.022,.024,.028)+shd*.04,win*.9);rg=mix(rg,.55+.4*shd,win);mt*=1.-.6*win;
  if(holed>.5){
    float bits=floor(dm.g*255.+.5);float hL=mod(bits,2.),hR=mod(floor(bits/2.),2.),hU=mod(floor(bits/4.),2.);
    float e=min(min(hL>.5?1e3:m.x-x0,hR>.5?1e3:x1-m.x),min(hU>.5?1e3:y1-m.y,dr<.5?1e3:m.y-y0-.35));
    float jag=.14+.46*nd+.14*nb;
    if(e>jag)discard;
    float rim=smoothstep(jag-.34,jag,e);
    alb=mix(alb,vec3(.045,.04,.036)*(.6+.7*nc),rim);rg=mix(rg,1.,rim);mt*=1.-rim;tn.xy*=1.-rim;em*=1.-rim;
  }
}
if(uWet>.001){float wv=uWet;float fd=1.-smoothstep(.015,.06,max(fw.x,fw.y));
  if(kind>.5){ // roofs: the membrane soaks and darkens, water ponds in the shared puddle mask and the old low spots; rain rings in the water
    float pz=max(wbPuddle(cWP.xz),smoothstep(.6,.69,texture2D(uGrime,m*.035+sd).r))*(gf>8.5?.55:1.);
    alb*=(1.-.45*wv)*mix(vec3(1.),vec3(.5,.55,.63),pz*wv);rg=mix(rg,mix(.28+.12*fine,.025,pz),wv);mt*=1.-pz*wv;
    vec2 rp=cRip(cWP.xz,uTime,uRain)*uWetK.z*(.2+.8*pz)*wv*fd;tn.xy=tn.xy*(1.-pz*wv)-vec2(rp.y,rp.x);
  }else{ // walls: porous stone/brick/concrete darken most, glass and metal least; water runs down in streaks that slide slowly
    float por=sty<.5?.25:sty<1.5?.85:sty<2.5?.9:sty<3.5?.3:sty<4.5?.25:.5;por*=1.-win;
    float sk=texture2D(uGrime,vec2(m.x*.19+sd*.17,m.y*.014+.3)).g;float run=smoothstep(.4,.7,sk);
    float fl=texture2D(uGrime,vec2(m.x*.8+sd,m.y*.045+uTime*.25)).b;float gl=smoothstep(.5,.8,fl)*run;
    // drip lines: thin dark wet trails hanging under every floor ledge (hashed per 9 cm column, 0.3-1.7 m long)
    float dc=floor(m.x*11.+sd*7.);float dh=cbH(vec2(dc,floor(m.y/fh)+sd));float dl=(1.-fract(m.y/fh))*fh;
    float drip=step(.62,dh)*(1.-smoothstep(.3,.3+1.4*fract(dh*13.7),dl))*fd*(1.-win);run=max(run,drip);
    alb*=1.-wv*(.06+por*(.36+.3*run));alb*=1.-wv*.3*por*(1.-smoothstep(0.,.8,m.y));
    rg=mix(rg,min(rg,mix(.36,.13,run)-.1*gl),wv*(1.-win));
    tn.x+=(fl-.5)*.14*run*wv*fd*(1.-win);
    // glass: rivulets wobble the reflection and the room behind it, slowly sliding down. Kept subtle: the glass is near-mirror, so a
    // stronger wobble smeared every street-lamp highlight into an orange flame shape on the shop windows
    float rv=texture2D(uGrime,vec2(m.x*1.7+sd,m.y*.09+uTime*.4)).b;tn.xy+=vec2((rv-.5)*.05,(fl-.5)*.02)*win*wv*fd*smoothstep(.35,.6,sk);
  }
}
diffuseColor.rgb=alb;roughnessFactor=rg;metalnessFactor=mt;
normal=normalize((viewMatrix*vec4(normalize(Tw*tn.x+Bw*tn.y+Nw*tn.z),0.)).xyz);
totalEmissiveRadiance=em;
}`;
function facMat(){const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:0});
  return patch(m,'cityFAC',{uGrime:U.uGrime,uTime:U.uTime,uDetail:U.uDetail,uWet:U.uWet,uRain:U.uRain,uLtn:U.uLtn,uWetK:U.uWetK,uDmg:U.uDmg},
    'attribute vec4 aB;attribute vec4 aF;attribute vec4 aD;varying vec4 cB;varying vec4 cF;varying vec4 cD;varying vec2 cM;varying vec3 cWP;varying vec3 cWN;',
    'cB=aB;cF=aF;cD=aD;cM=uv;cWP=(modelMatrix*vec4(transformed,1.)).xyz;cWN=normalize(mat3(modelMatrix)*objectNormal);',FAC_F+WU+RIP(),[['#include <normal_fragment_maps>',FAC_M]])}

/* props: vertex colour + procedural surface pattern (corrugated, grating, hazard, panels, truss, paving, wood, foliage, glass, vents, concrete, rubber) */
const PROP_F=`uniform sampler2D uGrime;varying vec3 cC;varying vec4 cP;varying vec2 cM;varying vec3 cWP;`;
const PROP_M=`{
vec2 m=cM;vec2 fw=fwidth(m)+1e-4;float pat=cP.z;vec3 alb=cC;float rg=cP.x,mt=cP.y;vec3 tn=vec3(0.,0.,1.);
vec4 g=texture2D(uGrime,m*.13+cWP.xz*.002);alb*=.8+.4*g.r;
if(pat<.5){}
else if(pat<1.5){float fd=1.-smoothstep(.03,.1,fw.x);float s=sin(m.x*cTAU/.28);tn.x=s*.55*fd;alb*=1.-.15*fd*(s*.5+.5);}
else if(pat<2.5){vec2 q=abs(fract(m/.09)-.5)*2.;float bar=max(step(.7,q.x),step(.7,q.y));float fd=smoothstep(.01,.04,max(fw.x,fw.y));float hole=mix(1.-bar,.3,fd);alb*=1.-.6*hole;rg=mix(rg,1.,hole*.7);}
else if(pat<3.5){float st=cbS(.5,fract((m.x+m.y)/.7),max(fw.x,fw.y)*2.);float fd=smoothstep(.06,.2,max(fw.x,fw.y));st=mix(st,.5,fd);alb=mix(vec3(.035),vec3(.8,.5,.04),st)*(.65+.5*g.r);rg=.7;mt=.2;}
else if(pat<4.5){vec2 q=abs(fract(m/1.2+.5)-.5)*1.2;float sm=1.-cbS(.015,min(q.x,q.y),max(fw.x,fw.y));alb*=1.-.45*sm;float rv=step(length(fract(m/.3)-.5),.12)*(1.-cbS(.04,min(q.x,q.y),.01));alb*=1.+.3*rv*(1.-smoothstep(.01,.03,fw.x));}
else if(pat<5.5){vec2 q=m/1.6;float a1=abs(fract(q.x+q.y)-.5),b1=abs(fract(q.x-q.y)-.5),ch=abs(fract(q.y)-.5);float w=max(fw.x,fw.y)/1.6;
  float bars=max(max(1.-cbS(.05,a1,w),1.-cbS(.05,b1,w)),1.-cbS(.06,.5-ch,w));float fd=smoothstep(.04,.12,max(fw.x,fw.y));bars=mix(bars,.6,fd);alb=mix(alb*.06,alb,bars);rg=mix(1.,rg,bars);}
else if(pat<6.5){vec2 q=m/.6;vec2 ti=floor(q),tf=abs(fract(q)-.5)*2.;float j=max(cbS(.92,tf.x,fw.x/.6*2.),cbS(.92,tf.y,fw.y/.6*2.));alb*=(.82+.36*cbH(ti))*(1.-.45*j);rg=mix(rg,.95,j);
  float pud=smoothstep(.62,.68,texture2D(uGrime,cWP.xz*.021).r);alb*=1.-.35*pud;rg=mix(rg,.1,pud);}
else if(pat<7.5){float sl=abs(fract(m.y/.11)-.5)*2.;float gp=cbS(.86,sl,fw.y/.11*2.);alb*=(1.-.75*gp)*(.8+.4*texture2D(uGrime,vec2(m.x*.04,m.y*2.)).b);}
else if(pat<8.5){alb*=.5+1.*texture2D(uGrime,m*.9).b;rg=1.;}
else if(pat<9.5){rg=.05;mt=.4;alb*=.6;}
else if(pat<10.5){float s=sin(m.y*cTAU/.075);float fd=1.-smoothstep(.015,.06,fw.y);tn.y=s*.6*fd;alb*=1.-.45*fd*(s*.5+.5);}
else if(pat<11.5){alb*=.8+.35*texture2D(uGrime,m*.5).b;}
else if(pat<12.5){alb*=.9;}
else{ // 13: cast concrete: formwork joints, tie holes, rain streaks from the top, darker splash zone at the base
  float j=1.-cbS(.025,abs(fract(m.x/1.5+.5)-.5)*1.5,fw.x);float tie=step(length(fract(vec2(m.x/.75,m.y/.6))-.5),.05)*(1.-smoothstep(.006,.02,max(fw.x,fw.y)));
  float stk=texture2D(uGrime,vec2(m.x*.23,m.y*.018)+.31).g;alb*=(.8+.3*texture2D(uGrime,m*.45).b)*(1.-.3*j)*(1.-.22*tie)*(1.-.4*smoothstep(.45,.85,stk));
  alb*=mix(.6,1.,smoothstep(0.,.5,cWP.y));}
alb*=.72+.28*smoothstep(0.,.9,cWP.y);
if(uWet>.001){float wv=uWet;vec3 gN=normalize((vec4(vNormal,0.)*viewMatrix).xyz);float up=smoothstep(.75,.95,gN.y);float fd=1.-smoothstep(.015,.06,max(fw.x,fw.y));
  // porosity by surface pattern (paving, timber, concrete soak; paint, metal, glass, rubber do not)
  float por=pat<.5?.3:pat<1.5?.2:pat<2.5?.25:pat<3.5?.35:pat<5.5?.2:pat<6.5?.75:pat<7.5?.8:pat<8.5?.5:pat<9.5?0.:pat<10.5?.3:pat<11.5?.8:pat<12.5?.25:.85;
  por*=1.-.75*mt;alb*=1.-wv*(.1+por*.45);
  float wl=0.;
  if(up>.01&&(pat<1.5||pat>2.5)){ // flat tops hold water: the shared puddle mask (shallower on raised slabs and small props)
    wl=wbPuddle(cWP.xz)*up*((pat>5.5&&pat<6.5)||pat>10.5?.85:.45);
    vec2 rp=cRip(cWP.xz,uTime,uRain)*uWetK.z*(.15+.85*wl)*wv*up*fd;tn.xy=tn.xy*(1.-wl*wv)+vec2(-rp.x,rp.y);}
  else if(up<.5){float fl=texture2D(uGrime,vec2(m.x*.8+cWP.x*.05,m.y*.045+uTime*.25)).b;float run=smoothstep(.42,.7,texture2D(uGrime,vec2(m.x*.21+cWP.z*.03,m.y*.016+.6)).g);
    tn.x+=(fl-.5)*.25*wv*fd*(1.-up);rg-=(.08*smoothstep(.5,.8,fl)+.06*run)*wv;alb*=1.-.2*run*wv;}
  rg=mix(rg,min(rg,mix(.12,.34,por)),wv);rg=mix(rg,.03,wl*wv);
  alb*=mix(vec3(1.),vec3(.55,.6,.68),wl*wv);mt*=1.-wl*wv;rg=max(rg,.02);}
diffuseColor.rgb=alb;roughnessFactor=rg;metalnessFactor=mt;
${NRM}
totalEmissiveRadiance=cC*cP.w;
}`;
function propMat(){const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:0});
  return patch(m,'cityPROP',{uGrime:U.uGrime,uTime:U.uTime,uWet:U.uWet,uRain:U.uRain,uLtn:U.uLtn,uWetK:U.uWetK},'attribute vec3 aC;attribute vec4 aP;varying vec3 cC;varying vec4 cP;varying vec2 cM;varying vec3 cWP;',
    'cC=aC;cP=aP;cM=uv;cWP=(modelMatrix*vec4(transformed,1.)).xyz;',PROP_F+'uniform float uTime;\n'+WU+RIP(),[['#include <normal_fragment_maps>',PROP_M]])}

/* emissive bits: HDR vertex colour, optional blink (rate>0) or pulse (rate<0) */
function glowMat(){const m=new THREE.MeshBasicMaterial({color:0xffffff});
  return patch(m,'cityGLOW',{uTime:U.uTime},'attribute vec3 aC;attribute vec2 aG;uniform float uTime;varying vec3 cC;',
    'float cbk=1.;if(aG.x>0.)cbk=mix(.03,1.,step(fract(uTime*aG.x+aG.y),.45));else if(aG.x<0.)cbk=.55+.45*sin(uTime*-aG.x*6.2832+aG.y*6.2832);cC=aC*cbk;',
    'varying vec3 cC;',[['#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb*=cC;']])}

/* LED billboards and shop signs from one canvas atlas; animated in the shader */
const BILL_M=`{
vec2 u=cU;float typ=cD.w;vec3 col;
if(typ<.5){float pn=max(cD.z,1.);float py=u.y*pn;float pid=floor(py);vec2 p=vec2(u.x,fract(py));
  float asp=cD.x/(cD.y/pn);vec2 c=p-.5;if(asp>2.)c.y*=2./asp;else c.x*=asp/2.;p=c+.5;
  float t=uTime/9.+cS.z+pid*.37;float cy=floor(t),ft=fract(t);
  float ia=mod(cy,2.)<.5?cS.x:cS.y;float ib=mod(cy,2.)<.5?cS.y:cS.x;
  float tr=clamp(ft/.045,0.,1.);float band=cbH(vec2(floor(p.y*22.),cy));
  float idx=p.y>1.-tr*1.2+band*.2?ia:ib;
  p.x+=(1.-tr)*step(.001,1.-tr)*(band-.5)*.12;
  vec2 cl=vec2(mod(idx,4.),floor(idx/4.));
  vec2 auv=vec2((cl.x+clamp(p.x,.01,.99))/4.,1.-(cl.y+1.-clamp(p.y,.015,.985))/8.);
  col=texture2D(uAtlas,auv).rgb;
  col*=1.+.4*exp(-pow((fract(uTime*.21+cS.z)-p.y)*12.,2.));
  col*=.93+.07*sin(uTime*31.+cS.z*50.);
}else{float idx=cS.x;vec2 cl=vec2(mod(idx,8.),floor(idx/8.));vec2 p=u;if(typ>1.5)p=vec2(1.-u.y,u.x);
  vec2 auv=vec2((cl.x+clamp(p.x,.01,.99))/8.,1.-(1024.+(cl.y+1.-clamp(p.y,.03,.97))*64.)/2048.);
  col=texture2D(uAtlas,auv).rgb;col*=step(.012,fract(uTime*.13+cS.z))*(.9+.1*sin(uTime*90.+cS.z*20.));}
vec2 pm=u*vec2(cD.x,cD.y)/.055;vec2 pf=abs(fract(pm)-.5)*2.;float led=(1.-smoothstep(.45,.95,pf.x))*(1.-smoothstep(.45,.95,pf.y));
// LED grid fades out earlier (no moire at distance); +20 % saturation, x.62 intensity and an HDR clamp so bloom does not smear the glyphs
float lf=smoothstep(.15,.45,max(fwidth(pm.x),fwidth(pm.y)));col*=mix(.45+led*1.25,1.,lf);
float lum=dot(col,vec3(.2126,.7152,.0722));col=max(mix(vec3(lum),col,1.2),0.);
vec3 Vw=normalize(cWP-cameraPosition);float ndv=abs(dot(Vw,normalize(cWN)));
totalEmissiveRadiance=min(col*cS.w*.62*mix(.45,1.,ndv),vec3(1.5));
if(uWet>.001)roughnessFactor=mix(roughnessFactor,.22,uWet);
}`;
function billMat(){const m=new THREE.MeshStandardMaterial({color:0x08080b,roughness:.55,metalness:.05}); // matte screen: less pale sky glare
  return patch(m,'cityBILL',{uAtlas:U.uAtlas,uTime:U.uTime,uWet:U.uWet},'attribute vec4 aS;attribute vec4 aD;varying vec4 cS;varying vec4 cD;varying vec2 cU;varying vec3 cWP;varying vec3 cWN;',
    'cS=aS;cD=aD;cU=uv;cWP=(modelMatrix*vec4(transformed,1.)).xyz;cWN=normalize(mat3(modelMatrix)*objectNormal);',
    'uniform sampler2D uAtlas;uniform float uTime;uniform float uWet;varying vec4 cS;varying vec4 cD;varying vec2 cU;varying vec3 cWP;varying vec3 cWN;',[['#include <emissivemap_fragment>',BILL_M]])}

/* streets: asphalt, markings, crosswalks, manholes, puddles; plaza paving with lit inlays; industrial yards */
const GROUND_M=`vec3 cWE=vec3(0.);float cWV=1.,cWK=0.;
{
vec2 p=cWP.xz;vec2 fw=fwidth(p)+1e-4;
vec4 g=texture2D(uGrime,p*.027);vec4 g2=texture2D(uGrime,p*.0063+.37);float fine=texture2D(uGrime,p*.37).b;
vec3 alb;float rg=.9,mt=0.;vec3 em=vec3(0.);float ax=abs(p.x),az=abs(p.y);float bh=0.;float fade=1.-smoothstep(.015,.08,max(fw.x,fw.y));
vec2 cell=floor((p+13.)/26.);float dd=length(cell);
float cPor=.7,cWl=0.,cSt=0.,cPz=0.; // rain: porosity, extra standing water (ruts, old ponding), street flag, final water level
if(max(ax,az)<39.){
  float r=length(p);float an=atan(p.y,p.x);
  // paving: tile tone varies only +-8 %, joints are analytic lines that fade to a faint average with distance (no dark insets / mosaic noise)
  float fwm=max(fw.x,fw.y);float jfar=1.-.65*smoothstep(.025,.11,fwm);
  vec2 tq=p/1.25;vec2 ti=floor(tq),tf=abs(fract(tq)-.5)*2.;
  float jt=max(cbS(.93,tf.x,fw.x/1.25*2.),cbS(.93,tf.y,fw.y/1.25*2.));
  vec3 st=vec3(.35,.33,.32)*(.92+.16*cbH(ti))*(.88+.24*fine)*(.86+.28*g.r);
  if(r<21.){float rq=r/1.4;float ri=floor(rq);
    // tile count per ring comes from the ring index (not the pixel radius), so each ring's radial joints run the full ring width
    // and the ring joints are true circles (no tile-quantised steps)
    float nA=max(6.,floor((ri+.5)*1.4*cTAU/1.6));float aq=(an/cTAU+.5)*nA;float ai=floor(aq);
    float wr=fwidth(r)*1.5+1e-4;float da=abs(fract(aq)-.5)*2.;
    jt=max(1.-smoothstep(.05,.05+wr/1.4*2.,1.-abs(fract(rq)-.5)*2.),1.-smoothstep(.05,.05+fwm*1.5*nA/(cTAU*max(r,.5))*2.,1.-da));
    st=vec3(.33,.31,.3)*(.92+.16*cbH(vec2(ri,ai)))*(.88+.24*fine)*(.86+.28*g.r);
    float dk=max(cbB(r,5.5,6.4,wr),max(cbB(r,11.4,12.3,wr),cbB(r,20.1,21.,wr)));st=mix(st,vec3(.17,.16,.175)*(.85+.3*fine),dk);
    float spoke=(1.-cbS(.12,abs(fract(an/cTAU*12.+.5)-.5)*cTAU/12.*r,fw.x))*cbB(r,6.4,20.1,wr);st=mix(st,vec3(.21,.2,.215),spoke);jt*=1.-dk;
    em+=vec3(.25,1.1,1.5)*cbB(r,3.9,4.1,fw.x)*(.75+.25*sin(uTime*1.7));
    em+=vec3(2.,.65,.22)*cbB(r,11.78,11.92,fw.x)*step(.45,fract(an/cTAU*24.+uTime*.05));
    if(r<3.9){st=vec3(.42,.42,.45)*(.8+.3*fine);mt=.85;rg=.42;
      float ang=fract(an/cTAU*3.+.0833);float tri=abs(ang-.5)*2.;float ch=cbB(r*(.6+.4*tri),1.2,1.45,fw.x)+cbB(r,2.6,2.75,fw.x)+cbB(r,3.55,3.7,fw.x);
      st=mix(st,vec3(.06),clamp(ch,0.,1.));em+=vec3(.2,.9,1.2)*(1.-cbS(.45,r,fw.x))*.8;}
  }
  float edge=cbS(37.2,max(ax,az),fw.x);st=mix(st,vec3(.46,.43,.4)*(.85+.3*fine),edge);jt*=(1.-edge)*jfar;
  em+=vec3(2.,.75,.3)*cbB(max(ax,az),37.0,37.12,fw.x)*.8;
  // bump only from the analytic joints: texture-noise bump turns into texel-sized blocks on the polished emblem and in puddles at grazing angles
  alb=st*(1.-.38*jt);if(r>=3.9)rg=mix(.6,.85,jt)-.12*fine;bh=r<3.9?0.:-.004*jt;
  float pud=smoothstep(.62,.68,g2.r)*(1.-edge)*step(3.9,r);alb*=1.-.35*pud;rg=mix(rg,.06,pud);bh*=1.-pud;
  cPor=r<3.9?.12:mix(.62,.4,edge);cWl=pud*.7;
}else{
  vec2 sl=p-13.-26.*floor((p-13.)/26.+.5);
  vec2 li=floor((p-13.)/26.+.5);
  float yard=step(7.5,dd);
  vec3 asph=vec3(.068,.066,.073)*(.72+.56*g.r)*(.8+.4*fine);
  vec2 cq=abs(fract(p/6.)-.5)*6.;float cj=1.-cbS(.03,min(cq.x,cq.y),max(fw.x,fw.y));
  vec3 conc=vec3(.25,.24,.235)*(.75+.5*g.r)*(.85+.3*fine)*(1.-.35*cj);
  alb=mix(asph,conc,yard);rg=mix(.82-.12*g.g,.85,yard);
  float inX=step(6.,abs(sl.y)),inZ=step(6.,abs(sl.x));
  float wear=max(cbB(abs(sl.x),1.4,3.,.6)*inX,cbB(abs(sl.y),1.4,3.,.6)*inZ)*(1.-yard);alb*=1.-.18*wear;rg-=.12*wear;
  float yl=max((1.-cbS(.06,abs(abs(sl.x)-.14),fw.x))*inX,(1.-cbS(.06,abs(abs(sl.y)-.14),fw.y))*inZ);
  float dsh=max((1.-cbS(.07,abs(sl.x),fw.x))*step(fract(p.y/7.),.5)*inX,(1.-cbS(.07,abs(sl.y),fw.y))*step(fract(p.x/7.),.5)*inZ);
  float cw=max(cbB(abs(sl.y),6.6,9.4,fw.y)*(1.-cbS(4.8,abs(sl.x),fw.x))*cbS(.5,fract(sl.x/1.1),fw.x/1.1*2.),cbB(abs(sl.x),6.6,9.4,fw.x)*(1.-cbS(4.8,abs(sl.y),fw.y))*cbS(.5,fract(sl.y/1.1),fw.y/1.1*2.));
  float stp=max(cbB(abs(sl.y),9.8,10.2,fw.y)*step(0.,sl.x*sign(sl.y))*(1.-cbS(4.6,abs(sl.x),fw.x)),cbB(abs(sl.x),9.8,10.2,fw.x)*step(0.,-sl.y*sign(sl.x))*(1.-cbS(4.6,abs(sl.y),fw.y)));
  float wear2=.55+.45*smoothstep(.25,.6,g.b);
  float core=1.-step(4.5,dd);
  vec3 paintW=vec3(.8,.78,.72)*wear2,paintY=vec3(.85,.6,.12)*wear2;
  alb=mix(alb,paintY,yl*core*(1.-yard));alb=mix(alb,paintW,dsh*(1.-core)*(1.-yard));alb=mix(alb,paintW,max(cw,stp)*(1.-yard));
  alb=mix(alb,paintY*.9,(1.-cbS(.08,abs(abs(sl.x)-.0),fw.x))*step(fract(p.y/3.),.5)*inX*yard);
  alb=mix(alb,paintY*.9,(1.-cbS(.08,abs(abs(sl.y)-.0),fw.y))*step(fract(p.x/3.),.5)*inZ*yard);
  rg=mix(rg,.55,max(max(yl,dsh),max(cw,stp))*(1.-yard));
  float k1=floor(p.y/26.+.5);float mz=26.*k1+(cbH(vec2(li.x,k1))-.5)*9.;float mx=13.+26.*li.x+(cbH(vec2(k1,li.x)+3.)>.5?1.8:-1.8);
  float k2=floor(p.x/26.+.5);float mx2=26.*k2+(cbH(vec2(li.y,k2)+7.)-.5)*9.;float mz2=13.+26.*li.y+(cbH(vec2(k2,li.y)+9.)>.5?1.8:-1.8);
  float dm=min(length(p-vec2(mx,mz)),length(p-vec2(mx2,mz2)));
  float mh=1.-cbS(.42,dm,fw.x);float mhr=cbB(dm,.34,.42,fw.x);float grd=step(.5,fract((p.x+p.y)*4.));
  alb=mix(alb,vec3(.09,.085,.08)*(.7+.5*grd)*(.8+.4*g.r),mh);alb*=1.-.4*mhr;mt=mix(mt,.75,mh);rg=mix(rg,.45,mh);
  float pud=smoothstep(.6,.66,g2.r)*(1.-mh);alb*=1.-.45*pud;rg=mix(rg,.04,pud);
  float cr=smoothstep(.935,.97,texture2D(uGrime,p*.05+.5).a);alb*=1.-.45*cr*(1.-pud);
  float oil=smoothstep(.65,.8,texture2D(uGrime,p*.09+.21).r)*max(cbB(abs(sl.x),1.2,3.2,.5)*inX,cbB(abs(sl.y),1.2,3.2,.5)*inZ);alb*=1.-.35*oil;rg-=.25*oil;
  float bnd=1.-cbS(290.,max(ax,az),2.);alb*=.55+.45*bnd;
  float ag=texture2D(uGrime,p*.83).b+texture2D(uGrime,p*2.3+.4).b*.5;bh=(ag*.0022-.004*cr-.003*mhr)*(1.-pud)-.0035*cj*yard;
  cSt=1.;cPor=mix(mix(.85,.78,yard),.3,max(max(yl,dsh),max(cw,stp))*(1.-yard));cPor=mix(cPor,.12,mh);cWl=max(wear*.5,pud*.8);
}
if(uWet>.001){float wv=uWet;
  // water: the shared puddle mask, tyre ruts, old ponding and a thin layer in the kerb gutters (kerb distance from uCD.g)
  if(cSt>.5){float kd=cTexL(uCD,(p+320.)/640.,0.).g*4.;cWl=max(cWl,(1.-smoothstep(.1,.5,kd))*.95);}
  cPz=clamp(max(wbPuddle(p),cWl),0.,1.);
  // wet asphalt / paving reads cool and neutral under the overcast deck (the dry reddish-brown base made canyon streets look brown)
  alb=mix(alb,vec3(dot(alb,vec3(.3,.59,.11)))*vec3(.9,.97,1.1),.55*wv);
  alb*=1.-wv*.52*cPor;alb*=mix(vec3(1.),vec3(.5,.55,.63),cPz*wv);
  rg=mix(rg,min(rg,.15+.14*fine+.1*(1.-cPor)),wv);rg=mix(rg,.02,cPz*wv);mt*=1.-.8*cPz*wv;bh*=1.-cPz*wv;
}
{vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);vec3 R1=cross(sy,normal),R2=cross(normal,sx);float det=dot(sx,R1);float hx=dFdx(bh),hy=dFdy(bh);
 vec3 grd=sign(det)*(hx*R1+hy*R2)*fade;normal=normalize(abs(det)*normal-grd);}
if(uWet>.001){float wv=uWet;
  // rain rings (strong in standing water, faint on the wet film), then the reflected-ray march for the streaky light reflections and
  // the sky visibility that darkens the env reflection where facades would be mirrored instead
  vec2 rp=cRip(p,uTime,uRain)*uWetK.z*(.12+.88*cPz)*wv*(1.-smoothstep(.012,.05,max(fw.x,fw.y)));
  normal=normalize(normal-(viewMatrix*vec4(rp.x,0.,rp.y,0.)).xyz);
  vec3 Vw=normalize(cWP-cameraPosition);vec3 Rw=reflect(Vw,normalize(vec3(-rp.x,1.,-rp.y)));
  cWE=cMarch(cWP,Rw,clamp(rg,.03,1.),cWV)*uWetK.x*wv;
  cWE+=vec3(.55,.62,.85)*uLtn*1.6*smoothstep(0.,.5,Rw.y)*cWV*wv;
  cWV=mix(1.,.15+.85*cWV,wv);cWK=1.;
  if(uWetK.w>.5){alb=vec3(0.);rg=1.;em=uWetK.w<1.5?cWE:uWetK.w<2.5?vec3(cPz):vec3(cWV);cWE=vec3(0.);cWV=0.;}/*DBG*/
}
diffuseColor.rgb=alb;roughnessFactor=clamp(rg,.03,1.);metalnessFactor=mt;totalEmissiveRadiance=em;
}`;
// added after the env lookup (lights_fragment_maps): occlude / add to the specular radiance (Fresnel and roughness then apply as usual)
const GROUND_R=`
#if defined( RE_IndirectSpecular )
if(cWK>0.)radiance=radiance*cWV+cWE;
#endif
`;
function groundMat(){const m=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,metalness:0});
  return patch(m,'cityGROUND',{uGrime:U.uGrime,uTime:U.uTime,uWet:U.uWet,uRain:U.uRain,uLtn:U.uLtn,uWetK:U.uWetK,uEmit:U.uEmit,uCD:U.uCD},'varying vec3 cWP;','cWP=(modelMatrix*vec4(transformed,1.)).xyz;',
    'uniform sampler2D uGrime;uniform float uTime;varying vec3 cWP;\n'+WU+RIP()+MARCH,[['#include <normal_fragment_maps>',GROUND_M],['#include <lights_fragment_maps>','#include <lights_fragment_maps>\n'+GROUND_R]])}

/* custom (unlit) shader materials: light pools, volumetric beams, pad fields, halos, skyline, traffic, steam, hologram */
const TM='\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n';
function smat(uni,vs,fs,o){return new THREE.ShaderMaterial(Object.assign({uniforms:uni,vertexShader:vs,fragmentShader:GLC+fs,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,fog:false},o||{}))}
function poolMat(){return smat({uWet:U.uWet},`attribute vec3 aC;varying vec3 vC;varying vec2 vQ;varying float vD;void main(){vC=aC;vQ=uv;vec4 mv=modelViewMatrix*vec4(position,1.);vD=-mv.z;gl_Position=projectionMatrix*mv;}`,
  `uniform float uWet;varying vec3 vC;varying vec2 vQ;varying float vD;void main(){float r=dot(vQ,vQ);float a=max(0.,1.-r);a*=a;gl_FragColor=vec4(vC*a*(1.-smoothstep(140.,240.,vD))*(1.-.88*uWet),1.);}`,{polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-4})}
function volMat(){return smat({},`attribute vec3 aC;varying vec3 vC;varying float vY;varying vec3 vN;varying vec3 vV;varying float vD;void main(){vC=aC;vY=uv.y;vN=normalize(normalMatrix*normal);vec4 mv=modelViewMatrix*vec4(position,1.);vV=-mv.xyz;vD=-mv.z;gl_Position=projectionMatrix*mv;}`,
  `varying vec3 vC;varying float vY;varying vec3 vN;varying vec3 vV;varying float vD;void main(){float nv=abs(dot(vN,normalize(vV)));float a=nv*nv*pow(1.-clamp(vY,0.,1.),1.6)*smoothstep(0.,.06,vY);gl_FragColor=vec4(vC*a*(1.-smoothstep(380.,520.,vD)),1.);${TM}}`)}
function padMat(){return smat({uTime:U.uTime},`attribute vec3 aC;varying vec3 vC;varying vec2 vQ;void main(){vC=aC;vQ=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  `uniform float uTime;varying vec3 vC;varying vec2 vQ;void main(){float r=length(vQ);if(r>1.)discard;float an=atan(vQ.y,vQ.x);
   float rings=pow(max(0.,1.-abs(fract(r*2.4-uTime*1.3)-.5)*2.*2.6),2.)*(1.-smoothstep(.3,1.,r));
   float rim=exp(-pow((r-.93)*22.,2.))*1.6;
   float ch=fract(r*3.-uTime*.9);float sec=abs(fract(an/cTAU*6.)-.5);float chev=(1.-smoothstep(0.,.06,abs(ch-.5-sec*.9)))*step(.25,r)*step(r,.85);
   float core=exp(-r*r*14.)*.9;
   gl_FragColor=vec4(vC*(rings*.7+rim+chev*.9+core),1.);${TM}}`)}
function haloMat(){return smat({uTime:U.uTime},`attribute vec3 iPos;attribute vec4 iD;uniform float uTime;varying vec2 vQ;varying float vF;varying vec3 vC;
  void main(){vec4 mv=viewMatrix*vec4(iPos,1.);float d=-mv.z;float s=max(iD.x,d*iD.y)*(.85+.15*sin(uTime*3.+iD.z));mv.xy+=position.xy*s;mv.z+=min(1.3,d*.5); // drawn just in front of its own housing so the core glow is never hidden by it
  vQ=position.xy*2.;
   vF=1.-smoothstep(420.,520.,d);vC=iD.w>.5?vec3(2.,.25,.15):vec3(.45,1.3,1.6);gl_Position=projectionMatrix*mv;}`,
  `varying vec2 vQ;varying float vF;varying vec3 vC;void main(){float r2=dot(vQ,vQ);float a=exp(-r2*5.)*.8+exp(-r2*34.)*1.9;float st=max(0.,1.-abs(vQ.y)*14.)*max(0.,1.-abs(vQ.x))*.35;gl_FragColor=vec4(vC*(a+st)*vF,1.);${TM}}`)}
// skyline: unlit silhouettes with window dots, haze toward the fog colour, and depth squashed into the last slice so it draws beyond camera.far
const SQUASH=`float cdd=-mv.z;float cdr=uFar*.92;if(cdd>cdr){float ndr=-projectionMatrix[2][2]+projectionMatrix[3][2]/cdr;float ck=1.-1./(1.+(cdd-cdr)/500.);gl_Position.z=mix(ndr,.999995,ck)*gl_Position.w;}`;
// with the gfx module present the skyline takes the scene's own height fog (fog chunks), so it hazes exactly like the near city and the sky
// horizon; without it (lookdev) it keeps its built-in haze
function skyMat(){const gf=!!(WB.gfx&&WB.gfx.glsl&&/gfxFogRel/.test(THREE.ShaderChunk.fog_vertex));const uni={uTime:U.uTime,uFar:U.uFar,uFog:U.uFog,uHor:U.uHor,uSun:U.uSun};
  if(gf)Object.assign(uni,THREE.UniformsUtils.clone(THREE.UniformsLib.fog));
  return new THREE.ShaderMaterial({uniforms:uni,fog:gf,defines:gf?{CITY_SCENE_FOG:''}:{},extensions:{derivatives:true}, // fwidth (WebGL1 needs the extension)
  vertexShader:`#include <fog_pars_vertex>
attribute vec4 aK;uniform float uFar;varying vec4 vK;varying vec2 vM;varying vec3 vN;varying vec3 vW;void main(){vK=aK;vM=uv;vN=normal;vec4 wp=modelMatrix*vec4(position,1.);vW=wp.xyz;vec4 mv=viewMatrix*wp;vec4 mvPosition=mv;
#include <fog_vertex>
gl_Position=projectionMatrix*mv;${SQUASH}}`,
  fragmentShader:'#include <fog_pars_fragment>\n'+GLC+`uniform float uTime;uniform vec3 uFog;uniform vec3 uHor;uniform vec3 uSun;varying vec4 vK;varying vec2 vM;varying vec3 vN;varying vec3 vW;
  void main(){vec3 V=vW-cameraPosition;float d=length(V);V/=d;vec3 N=normalize(vN);float kind=vK.y;
   vec3 col=vec3(.04,.036,.055)*(.7+.6*vK.w);float sunF=max(dot(N,uSun),0.);col+=vec3(1.,.5,.28)*sunF*.06*(.5+vK.w);vec3 em=vec3(0.);
   if(kind<.5){vec2 gq=vM/vec2(3.2,3.6);vec2 gi=floor(gq),gf=fract(gq);float lit=step(cbH(gi+vK.x),vK.z);
     float dt=step(.22,gf.x)*step(gf.x,.78)*step(.28,gf.y)*step(gf.y,.72);float far=smoothstep(.25,.9,max(fwidth(gq.x),fwidth(gq.y)));
     float wv=mix(dt*lit,vK.z*.09,far);vec3 wc=mix(vec3(1.,.66,.36),vec3(.65,.82,1.),step(.72,cbH(gi.yx+vK.x*3.)));em=wc*wv*1.25;
     float strip=step(.86,fract(vK.x*3.7))*(1.-smoothstep(.0,.35,abs(fract(vM.x/24.)-.5)*24.-.0))*.0;em+=strip*vec3(.4,1.,1.2);}
   else if(kind<1.5){col*=.7;}
   else if(kind<2.5){col=vec3(0.);em=vec3(3.,.3,.18)*step(fract(uTime*.6+vK.x),.4);}
   else if(kind<3.5){vec2 gq=vW.xz/22.;vec2 gf=abs(fract(gq)-.5);float ln=max(step(gf.x,.03),step(gf.y,.03));col=vec3(.03,.025,.035);em=vec3(1.,.55,.25)*ln*.35*step(.35,cbH(floor(gq)));}
   else if(kind<4.5){col=vec3(.05,.05,.07)+vec3(1.,.5,.28)*sunF*.22;float s=1.-smoothstep(.0,.6,abs(fract(vM.x/9.)-.5)*9.);em=vec3(.35,1.,1.3)*s*(.6+.4*sin(vM.y*.05-uTime*1.5))*1.6;}
   else{em=vec3(1.2,.5,.2)*2.5+vec3(.4,1.,1.2)*(.5+.5*sin(uTime*2.+vM.x*.3));}
   float hz=1.-exp(-d/900.);float sv=pow(max(dot(V,uSun),0.),4.);float lo=1.-smoothstep(10.,240.,vW.y);vec3 hc=mix(uFog*.55,uHor*.3,clamp((.1+.6*sv)*lo,0.,1.));
   #ifndef CITY_SCENE_FOG
   col=mix(col,hc,clamp(hz*1.1,0.,.82));em*=1.-hz*.6;
   #endif
   gl_FragColor=vec4(col+em,1.);${TM}
#include <fog_fragment>
}`})}
// flying traffic: 4 lanes along street axes at fixed altitudes; each vehicle is a short streak aligned with its lane, white
// headlights when it comes toward the camera and red tail lights when it moves away; faded by distance (gone by 350 m), at the
// playfield edge (they enter/leave over the megawall) and near the zenith (nothing straight overhead)
function trafficMat(){return smat({uTime:U.uTime,uFar:U.uFar},`attribute vec3 iA;attribute vec3 iB;attribute vec3 iC;uniform float uTime;uniform float uFar;varying vec2 vQ;varying float vF;varying float vT;
  void main(){float s=mod(uTime*iC.x+iC.y,720.)-360.;vec3 pos=iA+iB*s+vec3(0.,sin(uTime*.4+iC.y)*.3,0.);vec3 V=pos-cameraPosition;float d=length(V);vec3 Vn=V/d;
   vec3 sd=normalize(cross(iB,Vn));float w=max(.42,d*.0016),l=max(1.1,d*.0025);vec3 wp=pos+iB*position.x*l+sd*position.y*w;vQ=position.xy*2.;
   vT=smoothstep(-.2,.2,-dot(iB,Vn));
   vF=(1.-smoothstep(220.,340.,d))*(1.-smoothstep(285.,340.,abs(s)))*(1.-smoothstep(.68,.8,Vn.y))*iC.z;
   vec4 mv=viewMatrix*vec4(wp,1.);gl_Position=projectionMatrix*mv;${SQUASH}}`,
  `varying vec2 vQ;varying float vF;varying float vT;void main(){vec2 q=vQ*vec2(.9,1.);float a=max(0.,1.-dot(q,q));a*=a;float core=exp(-dot(q,q)*9.)*1.5;
   vec3 c=mix(vec3(1.9,.14,.07),vec3(2.1,1.95,1.7),vT);gl_FragColor=vec4(c*(a+core)*vF,1.);${TM}}`)}
function steamMat(){return smat({uTime:U.uTime,uGrime:U.uGrime,uFog:U.uFog},`attribute vec3 iPos;attribute vec4 iD;uniform float uTime;varying vec2 vQ;varying float vA;varying float vS;
  void main(){float age=fract(uTime*iD.x+iD.y);vec3 p=iPos+vec3(sin(iD.y*40.+age*2.)*.6*age,age*iD.z,cos(iD.y*31.)*.5*age);float s=.6+age*iD.w;
   vec4 mv=viewMatrix*vec4(p,1.);mv.xy+=position.xy*s;vQ=position.xy+.5;vA=sin(age*3.1416)*(1.-age)*.8;vS=iD.y;gl_Position=projectionMatrix*mv;}`,
  `uniform sampler2D uGrime;uniform vec3 uFog;varying vec2 vQ;varying float vA;varying float vS;void main(){vec2 c=vQ-.5;float r=length(c)*2.;float n=texture2D(uGrime,vQ*.5+vS).r;float a=(1.-smoothstep(.2,1.,r))*(.5+.8*n)*vA;
   gl_FragColor=vec4(mix(uFog*2.2,vec3(.75,.62,.55),.6),a);${TM}}`,{blending:THREE.NormalBlending})}
function holoMat(){return smat({uTime:U.uTime},`attribute vec3 aC;varying vec3 vC;varying vec3 vN;varying vec3 vV;varying float vY;void main(){vC=aC;vN=normalize(normalMatrix*normal);vec4 wp=modelMatrix*vec4(position,1.);vY=wp.y;vec4 mv=viewMatrix*wp;vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`,
  `uniform float uTime;varying vec3 vC;varying vec3 vN;varying vec3 vV;varying float vY;void main(){float nv=abs(dot(normalize(vN),normalize(vV)));float f=pow(1.-nv,2.)*1.2+.18;
   float scan=.65+.35*step(.5,fract(vY*3.-uTime*2.));float fl=.9+.1*sin(uTime*23.)*sin(uTime*7.1);gl_FragColor=vec4(vC*f*scan*fl,1.);${TM}}`,{side:THREE.DoubleSide})}

/* ---------- palette (linear) ---------- */
// gun / dsteel are lifted to ~.06-.09 linear albedo (painted metal); darker values read as pure black under the HDR grade
const COL={steel:L3(0x4c505a),dsteel:L3(0x43464f),gun:L3(0x4e4c5a),lsteel:L3(0x6c707a),conc:L3(0x8a8580),lconc:L3(0xa8a29a),dconc:L3(0x5a5652),asph:L3(0x222026),white:L3(0xe8e4dc),
  hazard:L3(0xd8a020),orange:L3(PAL.orange),hot:L3(PAL.hot),cyan:L3(PAL.cyan),wood:L3(0x7a5034),green:L3(0x3d5a2a),dgreen:L3(0x25381c),glass:L3(0x1a2530),rubber:L3(0x141416),beige:L3(0xb8ae9c),alu:L3(0xa6a8ae)};
PAINT=[COL.gun,COL.dsteel];STEEL=COL.steel;
const CONT=[0x8a2a1c,0x1f3a66,0x1a5a5c,0xc06018,0x6a6c70,0x34502c,0xc8c4b8,0xb89020,0x5a2a4a].map(L3);
const CARS=[0x15161a,0xd8d6d0,0x8a8c92,0x6a1418,0x1c3a4a,0xc8a020,0x2a2a32,0x48505a].map(L3);
const HDR=(hex,k)=>sc3(L3(hex),k);
const AWN=[0x6a1e1a,0x1e4a4a,0x4a4a2a,0x2a2a30,0x7a4a1a,0x3a2050].map(L3);

/* ---------- rain: top-down maps for the wet-street reflections ---------- */
// emitters (lamps, signs, shop windows, billboards, pads, beacons, hologram...): x,z, half extents, height, linear HDR rgb, soft radius.
// Collected while the builders run (no rnd() draws), splatted into uEmit after; released with the other build data.
let EM=[];const ADC=[],SIGNC=[];
// emitter gains (linear HDR, roughly the emissive level x visible coverage)
const EK={lamp:4,ring:3,sign:.75,shop:.35,bill:.8,vend:.8,pad:1,holo:.6,beacon:3,plat:.45,bridge:.6,screen:.7};
function emit(x,z,hx,hz,y,c,k,soft){EM.push(x,z,hx,hz,y,c[0]*k,c[1]*k,c[2]*k,soft||1)}
// average colour of every ad / shop sign in the atlas (4 cheap canvas downscales, then one 32x32 read)
function atlasAvg(src){try{let c=src;for(const n of[512,128,32]){const d=T.canvas(n,n);const x=d.getContext('2d');x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high';x.drawImage(c,0,0,n,n);c=d}
    const px=c.getContext('2d').getImageData(0,0,32,32).data,lin=v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)};
    const avg=(x0,y0,w,h)=>{let r=0,g=0,b=0;for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++){const i=(y*32+x)*4;r+=lin(px[i]);g+=lin(px[i+1]);b+=lin(px[i+2])}const n=w*h;return[r/n,g/n,b/n]};
    for(let k=0;k<16;k++)ADC[k]=avg((k%4)*8,Math.floor(k/4)*4,8,4);for(let k=0;k<128;k++){SIGNC[k]=avg((k%8)*4,16+Math.floor(k/8),4,1);}}
  catch(e){for(let k=0;k<16;k++)ADC[k]=L3(NEON[k%7]).map(v=>v*.4);for(let k=0;k<128;k++)SIGNC[k]=L3(NEON[k%7]).map(v=>v*.4)}}
function makeWetMaps(blds){const N=512,E=320,cs=2*E/N,EMAX=8;
  // uEmit: rgb = sqrt(colour/EMAX), a = height/64 x max(rgb) (luminance-weighted so the mip averages keep a sensible height)
  const R=new Float32Array(N*N*3),Hs=new Float32Array(N*N),Ws=new Float32Array(N*N);
  for(let e=0;e<EM.length;e+=9){const cx=EM[e],cz=EM[e+1],hx=EM[e+2],hz=EM[e+3],y=EM[e+4],r=EM[e+5],g=EM[e+6],b=EM[e+7],sf=Math.max(.5,EM[e+8]),l=r+g+b;if(!(l>0))continue;
    const i0=Math.max(0,Math.floor((cx-hx-2*sf+E)/cs)),i1=Math.min(N-1,Math.ceil((cx+hx+2*sf+E)/cs)),j0=Math.max(0,Math.floor((cz-hz-2*sf+E)/cs)),j1=Math.min(N-1,Math.ceil((cz+hz+2*sf+E)/cs));
    for(let j=j0;j<=j1;j++){const z=-E+(j+.5)*cs,dz=Math.max(0,Math.abs(z-cz)-hz)/sf;
      for(let i=i0;i<=i1;i++){const x=-E+(i+.5)*cs,dx=Math.max(0,Math.abs(x-cx)-hx)/sf,q=dx*dx+dz*dz;if(q>4)continue;
        const w=Math.exp(-q*1.6),k=j*N+i;R[k*3]+=r*w;R[k*3+1]+=g*w;R[k*3+2]+=b*w;Hs[k]+=y*l*w;Ws[k]+=l*w}}}
  const d=new Uint8Array(N*N*4);
  for(let k=0;k<N*N;k++){let m=0;for(let c=0;c<3;c++){const v=Math.sqrt(Math.min(1,R[k*3+c]/EMAX));d[k*4+c]=Math.round(v*255);m=Math.max(m,Math.round(v*255)/255)}
    d[k*4+3]=Ws[k]>0?Math.round(255*Math.min(1,Hs[k]/Ws[k]/64)*m):0}
  const an=O.renderer&&O.renderer.capabilities?Math.min(16,O.renderer.capabilities.getMaxAnisotropy()):1;
  const mk=(data)=>{const t=new THREE.DataTexture(data,N,N,THREE.RGBAFormat,THREE.UnsignedByteType);t.generateMipmaps=true;t.minFilter=THREE.LinearMipmapLinearFilter;t.anisotropy=an;
    t.magFilter=THREE.LinearFilter;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.needsUpdate=true;return t};
  U.uEmit.value=mk(d);
  // uCD: r = building height / 80 (occludes the reflected rays), g = distance to the nearest sidewalk slab / 4 m (kerb gutters)
  const c=new Uint8Array(N*N*4),byCell=new Map();for(const b of blds)byCell.set(Math.round(b.x/26)*1000+Math.round(b.z/26),b);
  for(const b of items){if(b.kind!=='bld'&&b.kind!=='edge')continue;const v=Math.round(255*Math.min(1,(b.y0+b.h)/80));
    const i0=Math.max(0,Math.ceil((b.x-b.w/2+E)/cs-.5)),i1=Math.min(N-1,Math.floor((b.x+b.w/2+E)/cs-.5)),j0=Math.max(0,Math.ceil((b.z-b.d/2+E)/cs-.5)),j1=Math.min(N-1,Math.floor((b.z+b.d/2+E)/cs-.5));
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){const k=(j*N+i)*4;if(c[k]<v)c[k]=v}}
  for(let j=0;j<N;j++){const z=-E+(j+.5)*cs,cj=Math.round(z/26);for(let i=0;i<N;i++){const x=-E+(i+.5)*cs,ci=Math.round(x/26);let best=4;
    for(let a=-1;a<=1;a++)for(let bb=-1;bb<=1;bb++){const B2=byCell.get((ci+a)*1000+cj+bb);if(!B2)continue;const s=B2.slab;
      const dx=Math.max(s.x0-x,0,x-s.x1),dz=Math.max(s.z0-z,0,z-s.z1),dd=Math.hypot(dx,dz);if(dd<best)best=dd}
    const k=(j*N+i)*4;c[k+1]=Math.round(255*best/4);c[k+3]=255}}
  U.uCD.value=mk(c);
  stats.emitters=EM.length/9}

/* ---------- builders ---------- */
let O=null;      // build options (scene, addBox, near, boxes, pads)
let haloList=[],steamList=[],ringList=[],stats={};
// is the box free of every collision box (with margin)?
function free(x0,y0,z0,x1,y1,z1,m){m=m||0;for(const b of O.near(x0-m-1,z0-m-1,x1+m+1,z1+m+1))if(x0-m<b.max.x&&x1+m>b.min.x&&z0-m<b.max.z&&z1+m>b.min.z&&y0<b.max.y-.001&&y1>b.min.y+.001)return false;return true}
function solid(x0,y0,z0,x1,y1,z1){O.addBox((x0+x1)/2,(z0+z1)/2,x1-x0,z1-z0,y1-y0,y0,'prop');stats.extraBoxes=(stats.extraBoxes||0)+1}

/* destruction records (DESTRUCTION lane, dev/DESIGN-arsenal.md 11.2; read by js/destruct.js through C.destructibles / C.faces / C.blds) */
const Z4=[0,0,0,0],FACES=[],BLDS=[],DTEX=256;let dOrg=0;
const HPK={glass:1,sign:30,awning:30,bin:60,bench:60,bollard:60,vent:60,lamp:120,antenna:120,kiosk:250,machine:250,vending:300,crate:200,tank:300,car:450,barrier:600};
function dOpen(kind){DR.on=true;DR.id++;DR.t.length=0;DR.cur={kind}}
// close the open record: vertex ranges per builder, world AABB (light pools and beams excluded), up to 4 sampled paint colours
function dClose(x){const t=DR.t,k=DR.cur;DR.on=false;DR.cur=null;if(!k){t.length=0;return null}
  const parts=[],pal=[];let a0=1e9,b0=1e9,c0=1e9,a1=-1e9,b1=-1e9,c1=-1e9;
  for(let i=0;i<t.length;i+=2){const gb=t[i],s0=t[i+1],c=gb.n-s0;if(c<=0)continue;parts.push({gb,start:s0,count:c});
    if(gb.xs!==SPEC.pool&&gb.xs!==SPEC.vol){const P=gb.P;for(let j=s0*3;j<gb.n*3;j+=3){const px=P[j],py=P[j+1],pz=P[j+2];if(px<a0)a0=px;if(px>a1)a1=px;if(py<b0)b0=py;if(py>b1)b1=py;if(pz<c0)c0=pz;if(pz>c1)c1=pz}}
    if(gb.xs===SPEC.prop){const A=gb.X.aC;for(let q=0;q<3&&pal.length<4;q++){const j=(s0+Math.floor(c*q/3))*3;pal.push([A[j],A[j+1],A[j+2]])}}}
  t.length=0;if(!parts.length||a0>a1)return null;
  const r={id:DR.list.length,kind:k.kind,aabb:[a0,b0,c0,a1,b1,c1],hp:HPK[k.kind]||100,box:x&&x.box?x.box.filter(Boolean):null,hb:(x&&x.hb)||null,parts,wreck:null,pal,car:(x&&x.car)||null};
  DR.list.push(r);return r}
// a lamp's hit boxes: the pole and the head (its AABB would block bullets in the empty air under the arm)
function lampHB(x,z,nx,nz,kind){if(kind===1){const hx=x+nx*1.7,hz=z+nz*1.7;return[[x-.2,0,z-.2,x+.2,7.45,z+.2],[hx-.4,7.12,hz-.4,hx+.4,7.45,hz+.4]]}
  return[[x-.2,0,z-.2,x+.2,8.55,z+.2],[x-.85,8.25,z-.85,x+.85,8.55,z+.85]]}
// collision boxes added by f() (rooftop machinery) are remembered on the plan entry
function sbx(e,f){const n0=O.boxes.length;f();e.bx=O.boxes.slice(n0)}
// facade cells: ~3 m wide, one storey high (the storefront band is its own row; tall towers merge storeys so a face has <= 16 rows)
function dFace(bd,ox,oz,ux,uz,len,L,h,S){if(h<3||L<1.5)return Z4;
  const cols=Math.min(32,Math.max(1,Math.round(L/3))),cw=L/cols,gfH=(S.gf>.5&&h>7)?4.4:0,nf=Math.ceil((h-gfH)/S.fh-.001),k=Math.max(1,Math.ceil(nf/(gfH>0?15:16))),rowH=S.fh*k;
  const rows=(gfH>0?1:0)+Math.ceil((h-gfH)/rowH-.001);if(dOrg+cols*rows>DTEX*DTEX)return Z4;
  const f={id:FACES.length,b:bd.id,ox,oz,ux,uz,nx:-uz,nz:ux,len,L,h,cols,rows,cw,rowH,gfH,org:dOrg};dOrg+=cols*rows;FACES.push(f);bd.faces.push(f.id);
  return[f.org+1,cols,cw,rowH]}
function dTex(){const t=new THREE.DataTexture(new Uint8Array(DTEX*DTEX*4),DTEX,DTEX,THREE.RGBAFormat);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;t.flipY=false;t.needsUpdate=true;return t}
// after the meshes exist: builder ranges -> mesh ranges (the builders are released right after)
function dResolve(MAT){for(const r of DR.list){r.parts=r.parts.filter(p=>p.gb.mesh).map(p=>({mesh:p.gb.mesh,start:p.start,count:p.count}))}
  C.destructibles=DR.list;C.faces=FACES;C.blds=BLDS;C.MAT=MAT;C.dmgTex=U.uDmg.value;C.dmgN=dOrg;DR.t.length=0}
/* buildings: facade quads (FAC), coping, plinth, fins, signs, aviation lights */
function bldStyle(it){const r=T.rng(seedOf(it.s)),zn=zoneOf(it.x,it.z),west=it.x<-190;let sty;
  if(zn<=1)sty=[0,0,4,0,4,1][Math.floor(r()*6)];else if(zn===2)sty=[1,2,2,1,4,2][Math.floor(r()*6)];else sty=west?[3,3,3,2][Math.floor(r()*4)]:[3,2,3,1,2][Math.floor(r()*5)];
  if(it.h<9&&(sty===0||sty===4))sty=1;
  const bw=sty===0?1.5+r()*.5:sty===1?2.4+r()*.6:sty===2?2.1+r()*.5:sty===3?1.3:2.6+r()*.6,fh=sty===0?3.7+r()*.3:sty===3?4.2:sty===4?3.8:3.3+r()*.3;
  const gf=sty===3?3:(zn<=2&&it.h>7?(r()<.78?1:2):(r()<.35?1:0));return{sty,bw,fh,gf,r,zn,sd:(it.s*997)%100}}
function facade(g,x0,z0,x1,z1,y0,h,S,roofFlag,noRoof,bd){const w=x1-x0,d=z1-z0;
  const face=(ox,oz,ux,uz,len)=>{const L=len-.7,nb=Math.max(1,Math.round(L/S.bw)),bw=L/nb;g.s.aB=[S.sty,S.sd,bw,S.fh];g.s.aF=[L,h,S.gf,0];g.s.aD=bd?dFace(bd,ox,oz,ux,uz,len,L,h,S):Z4;g.quad(ox,y0,oz,ux*len,0,uz*len,0,h,0,-.35,0,L+.35,h)};
  face(x0,z1,1,0,w);face(x1,z0,-1,0,w);face(x1,z1,0,-1,d);face(x0,z0,0,1,d);g.s.aD=Z4;
  if(!noRoof){g.s.aB=[6,S.sd,0,0];g.s.aF=[d-.7,w-.7,roofFlag||0,1];g.quad(x0+.35,y0+h,z0+.35,0,0,d-.7,w-.7,0,0,0,0,d-.7,w-.7)}}
function coping(g,x0,z0,x1,z1,y,c,glassy){const o=.12,t=.35,hh=.42;ps(g,glassy?COL.lsteel:c,glassy?.42:.8,glassy?.35:0,glassy?4:11); // light anodised coping reads as a clean roof edge (dark metal went black)
  g.box(x0-o,y-hh,z1-t,x1+o,y,z1+o);g.box(x0-o,y-hh,z0-o,x1+o,y,z0+t);g.box(x0-o,y-hh,z0+t,x0+t,y,z1-t);g.box(x1-t,y-hh,z0+t,x1+o,y,z1-t)}
function building(it){const{x,z,w,d,h}=it,x0=x-w/2,x1=x+w/2,z0=z-d/2,z1=z+d/2,S=it.S||bldStyle(it),r=S.r;
  const g=B('fac',x,z),p=B('prop',x,z),gl=B('glow',x,z),bl=B('bill',x,z);
  const bd={id:BLDS.length,x0,z0,x1,z1,h,box:O.boxes[it.bi]||null,faces:[]};BLDS.push(bd);
  facade(g,x0,z0,x1,z1,0,h,S,it.heli?9:0,false,bd);
  const glassy=S.sty===0||S.sty===4;coping(p,x0,z0,x1,z1,h,glassy?COL.dsteel:S.sty===3?COL.steel:S.sty===2?COL.lconc:COL.conc,glassy);
  ps(p,glassy?COL.dsteel:COL.dconc,.7,glassy?.6:0,glassy?4:11);p.box(x0-.08,0,z0-.08,x1+.08,.42,z1+.08,1|2|4|16|32);
  // glass towers: vertical fins every other bay
  if(S.sty===0&&h>20){ps(p,COL.dsteel,.35,.85,0);const fin=(ax,len,mk)=>{const L=len-.7,nb=Math.max(1,Math.round(L/S.bw)),bw=L/nb;for(let k=2;k<nb;k+=2)mk(-L/2+k*bw)};
    fin(1,w,a=>{p.box(x+a-.05,4.4,z1,x+a+.05,h-.45,z1+.14);p.box(x+a-.05,4.4,z0-.14,x+a+.05,h-.45,z0)});
    fin(0,d,a=>{p.box(x1,4.4,z+a-.05,x1+.14,h-.45,z+a+.05);p.box(x0-.14,4.4,z+a-.05,x0,h-.45,z+a+.05)})}
  // storefront signs + light spill on the pavement
  if(S.gf===1&&h>7){const pool=G('pool');const sides=[[0,1,w],[0,-1,w],[1,0,d],[-1,0,d]];
    for(const[nx,nz,len]of sides){const L=len-.7,ns=Math.max(1,Math.round(L/5.5)),sw=L/ns;const cx=x+nx*w/2,cz=z+nz*d/2,tx=nz,tz=-nx;
      for(let k=0;k<ns;k++){const a=-L/2+(k+.5)*sw,sx=cx+tx*a,sz=cz+tz*a;
        emit(sx+nx*.5,sz+nz*.5,nx?.3:sw*.38,nx?sw*.38:.3,1.9,L3(0xffc890),EK.shop,1);
        if(r()<.72){dOpen('sign');bl.s.aS=[Math.floor(r()*128),0,r()*10,1.5+r()*.8];bl.s.aD=[sw-1.3,.8,1,1];fquad(bl,sx,sz,nx,nz,(sw-1.3)/2,.07,3.42,4.22,0,1,0,1);
          emit(sx+nx*.35,sz+nz*.35,nx?.25:(sw-1.3)/2,nx?(sw-1.3)/2:.25,3.82,SIGNC[bl.s.aS[0]],EK.sign*bl.s.aS[3],.7);
          ps(p,COL.dsteel,.5,.6,0);
          if(nx)p.box(cx+(nx>0?0:-.065),3.38,sz-(sw-1.2)/2,cx+(nx>0?.065:0),4.26,sz+(sw-1.2)/2);else p.box(sx-(sw-1.2)/2,3.38,cz+(nz>0?0:-.065),sx+(sw-1.2)/2,4.26,cz+(nz>0?.065:0));dClose()}
        if(r()<.4){dOpen('awning');const hw=(sw-1.1)/2,ac=AWN[Math.floor(r()*AWN.length)];ps(p,ac,.9,0,11);const ox=sx+nx*.03-tx*hw,oz=sz+nz*.03-tz*hw; // fabric awning over the shop window (thin, visual only: 2.6 m clearance)
          p.quad(ox,3.3,oz,tx*hw*2,0,tz*hw*2,nx*1.05,-.42,nz*1.05,0,0,sw,1.1);p.quad(ox,3.32,oz,nx*1.05,-.42,nz*1.05,tx*hw*2,0,tz*hw*2,0,0,1.1,sw);
          const fx=ox+nx*1.05,fz=oz+nz*1.05;p.quad(fx,2.88,fz,0,-.26,0,tx*hw*2,0,tz*hw*2,0,0,.26,sw);p.quad(fx,2.88,fz,tx*hw*2,0,tz*hw*2,0,-.26,0,0,0,sw,.26);dClose()}
        if(r()<.8){pool.s.aC=sc3(r()<.7?L3(0xffb070):L3(0x9fe0ff),.16);const px=sx+nx*1.8,pz=sz+nz*1.8;
          if(nx)hquad(pool,px,.15,pz,1.8,sw*.48);else hquad(pool,px,.15,pz,sw*.48,1.8)}}}}
  // vertical neon blade-style signs (flush) on mid-rise corners
  if(S.zn<=2&&h>12&&S.sty!==0&&r()<.55){dOpen('sign');const nx=r()<.5?1:-1;const sx=x+nx*w/2,sz=z+(d/2-1.1)*(r()<.5?1:-1),hh=Math.min(8,h-6.5);
    bl.s.aS=[Math.floor(r()*128),0,r()*10,1.9];bl.s.aD=[1.4,hh,1,2];fquad(bl,sx,sz,nx,0,.7,.1,5.2,5.2+hh,0,1,0,1);emit(sx+nx*.3,sz,.2,.7,5.2+hh*.5,SIGNC[bl.s.aS[0]],EK.sign*1.9,.8);ps(p,COL.dsteel,.5,.6,0);p.box(sx+(nx>0?0:-.09),5.1,sz-.78,sx+(nx>0?.09:0),5.3+hh,sz+.78);dClose()}
  // aviation lights + antenna
  if(h>30){gs(gl,HDR(0xff2a1a,4),.55,r());for(const[ax,az]of[[x0+.25,z0+.25],[x1-.25,z0+.25],[x0+.25,z1-.25],[x1-.25,z1-.25]])gl.box(ax-.13,h,az-.13,ax+.13,h+.22,az+.13)}
  if(h>40&&!it.heli&&r()<.5){const ax=x+(r()-.5)*(w-4),az=z+(r()-.5)*(d-4);if(free(ax-.3,h,az-.3,ax+.3,h+14,az+.3)){dOpen('antenna');const mh=6+r()*10;ps(p,COL.steel,.5,.8,0);p.cyl(ax,h,az,.12,mh,6,1,.05);
      p.cyl(ax,h,az,.5,.3,8,1);for(let k=1;k<4;k++)p.box(ax-.6,h+mh*k/4-.03,az-.03,ax+.6,h+mh*k/4+.03,az+.03);gs(gl,HDR(0xff2a1a,6),.8,r());gl.box(ax-.12,h+mh,az-.12,ax+.12,h+mh+.24,az+.12);dClose({hb:[[ax-.55,h,az-.55,ax+.55,h+.4,az+.55],[ax-.25,h,az-.25,ax+.25,h+mh+.3,az+.25]]})}}
  if(it.heli){const R=Math.min(w,d)*.42;gs(gl,HDR(0x9dff6a,3),-.5,0);for(let k=0;k<12;k++){const a=k/12*TAU;gl.box(x+Math.cos(a)*R-.1,h,z+Math.sin(a)*R-.1,x+Math.cos(a)*R+.1,h+.08,z+Math.sin(a)*R+.1)}}
}
/* rooftop machinery: collidable boxes go in first (decided before any visuals), dressing comes later */
function rooftopPlan(it){const{x,z,w,d,h}=it;const S=it.S;const r=T.rng(seedOf(it.s)^0x5bd1),zn=S.zn;it.roof=[];
  const x0=x-w/2+1.3,x1=x+w/2-1.3,z0=z-d/2+1.3,z1=z+d/2-1.3;if(x1-x0<3.5||z1-z0<3.5)return;
  const place=(sw,sd,y0,sh,type,o)=>{for(let k=0;k<10;k++){const cx=x0+sw/2+r()*Math.max(0,x1-x0-sw),cz=z0+sd/2+r()*Math.max(0,z1-z0-sd);
      if(cx-sw/2<x0-1e-6||cx+sw/2>x1+1e-6||cz-sd/2<z0-1e-6||cz+sd/2>z1+1e-6)continue;
      if(free(cx-sw/2,h,cz-sd/2,cx+sw/2,h+sh+2.4,cz+sd/2,.7)){const e=Object.assign({type,x:cx,z:cz,w:sw,d:sd,y0:h+(y0||0),h:sh},o||{});it.roof.push(e);return e}}return null};
  if(zn<=1){
    if(h>44&&w>11.5&&d>11.5&&r()<.45&&free(x-w/2,h,z-d/2,x+w/2,h+4,z+d/2,0))it.heli=true;
    else if(r()<.55){const e=place((w-2.6)*(.45+r()*.2),(d-2.6)*(.4+r()*.2),0,3.2+r()*1.6,'pent');if(e)sbx(e,()=>solid(e.x-e.w/2,h,e.z-e.d/2,e.x+e.w/2,h+e.h,e.z+e.d/2))}
    if(!it.heli)for(let k=0;k<1+Math.floor(r()*3);k++){const e=place(1.7,1.2,0,1.15,'ac');if(e)sbx(e,()=>solid(e.x-e.w/2,h,e.z-e.d/2,e.x+e.w/2,h+e.h,e.z+e.d/2))}
    if(!it.heli&&r()<.35){const e=place(3,3,0,2.6,'cool');if(e)sbx(e,()=>solid(e.x-1.5,h,e.z-1.5,e.x+1.5,h+2.6,e.z+1.5))}
  }else{
    if(zn===2&&r()<.5){const e=place(3,3,0,6.2,'tank');if(e)sbx(e,()=>{ // round tank: a plus of two slabs and a square approximate the cylinder (within ~.12 m), plus a small box under the shallow cone roof
        for(const[a,b]of[[1.45,.6],[.6,1.45],[1.1,1.1]])solid(e.x-a,h+2.5,e.z-b,e.x+a,h+5.4,e.z+b);solid(e.x-.8,h+5.4,e.z-.8,e.x+.8,h+5.66,e.z+.8);for(const[a,b]of[[-1,-1],[1,-1],[-1,1],[1,1]])solid(e.x+a*1.05-.14,h,e.z+b*1.05-.14,e.x+a*1.05+.14,h+2.5,e.z+b*1.05+.14)})}
    if(r()<.45){const e=place(2.6,3.2,0,2.7,'hut');if(e)solid(e.x-1.3,h,e.z-1.6,e.x+1.3,h+2.7,e.z+1.6)}
    for(let k=0;k<1+Math.floor(r()*(zn===2?3:2));k++){const e=place(1.7,1.2,0,1.15,'ac');if(e)sbx(e,()=>solid(e.x-e.w/2,h,e.z-e.d/2,e.x+e.w/2,h+e.h,e.z+e.d/2))}
  }
  // purely visual small kit (vents, pipes, skylights); density follows the detail knob
  const nv=Math.round((2+r()*4)*(WB.Q.detail||1));for(let k=0;k<nv;k++){const e=place(.7,.7,0,.6,'vent');}
  if(zn>=2&&r()<.5)place(2.2,3.2,0,.35,'sky');
}
function rooftopDress(it){if(!it.roof)return;const p=B('prop',it.x,it.z),gl=B('glow',it.x,it.z),r=T.rng(seedOf(it.s)^0x99);
  for(const e of it.roof){const{x,z,w,d,y0,h}=e;const dk={ac:'crate',cool:'machine',tank:'tank',vent:'vent',sky:'glass'}[e.type];if(dk)dOpen(dk);
    if(e.type==='pent'){const S={sty:r()<.5?1:3,bw:2.6,fh:3.4,gf:0,sd:(it.s*331)%100,zn:1};facade(B('fac',x,z),x-w/2,z-d/2,x+w/2,z+d/2,y0,h,S,0);coping(p,x-w/2,z-d/2,x+w/2,z+d/2,y0+h,COL.dconc,false);
      ps(p,COL.alu,.4,.8,10);p.box(x-w/2+.6,y0+.5,z+d/2,x-w/2+2.2,y0+2.2,z+d/2+.08)}
    else if(e.type==='ac'){ps(p,COL.beige,.6,.3,10);p.box(x-w/2,y0,z-d/2,x+w/2,y0+h-.05,z+d/2,1|2|16|32);ps(p,COL.beige,.6,.3,4);p.box(x-w/2,y0+h-.05,z-d/2,x+w/2,y0+h,z+d/2,4|1|2|16|32);
      ps(p,COL.rubber,.8,.2,2);p.cyl(x-w/4,y0+h,z,.36,.02,12,1);p.cyl(x+w/4,y0+h,z,.36,.02,12,1);ps(p,COL.steel,.5,.7,0);p.box(x-w/2-.15,y0,z-.06,x-w/2,y0+.6,z+.06)}
    else if(e.type==='cool'){ // square packaged cooling tower that fills its 3x3x2.6 collision box: louvred casing, steel frame, fan deck
      ps(p,COL.lconc,.7,.1,10);p.box(x-1.42,y0,z-1.42,x+1.42,y0+2.0,z+1.42,1|2|16|32);
      ps(p,COL.steel,.5,.7,0);for(const[a,b]of[[-1,-1],[1,-1],[-1,1],[1,1]])p.box(x+a*1.5-(a>0?.16:0),y0,z+b*1.5-(b>0?.16:0),x+a*1.5+(a<0?.16:0),y0+2.6,z+b*1.5+(b<0?.16:0));
      ps(p,COL.dsteel,.6,.5,4);p.box(x-1.5,y0+2.0,z-1.5,x+1.5,y0+2.6,z+1.5,1|2|16|32);p.box(x-1.5,y0+2.56,z-1.5,x+1.5,y0+2.6,z+1.5,4);
      ps(p,COL.rubber,.8,.2,2);p.cyl(x,y0+2.6,z,1.2,.03,20,1);ps(p,COL.steel,.5,.8,0);p.cyl(x,y0+2.6,z,.22,.08,10,1)}
    else if(e.type==='tank'){ps(p,L3(0x6a4a34),.85,0,7);p.cyl(x,y0+2.5,z,1.45,2.9,18,2);ps(p,L3(0x4a3a30),.8,.1,0);p.cyl(x,y0+5.4,z,1.5,.5,18,1,.15);
      ps(p,COL.dsteel,.6,.7,0);for(const[a,b]of[[-1,-1],[1,-1],[-1,1],[1,1]])p.box(x+a*1.05-.12,y0,z+b*1.05-.12,x+a*1.05+.12,y0+2.5,z+b*1.05+.12);
      p.box(x-1.2,y0+1.2,z-.05,x+1.2,y0+1.3,z+.05);p.box(x-.05,y0+1.2,z-1.2,x+.05,y0+1.3,z+1.2);ps(p,COL.steel,.5,.8,0);for(let k=0;k<3;k++)p.cyl(x,y0+2.9+k*.9,z,1.47,.07,18,0)}
    else if(e.type==='hut'){const S={sty:1,bw:2.6,fh:3.2,gf:0,sd:(it.s*177)%100,zn:2};facade(B('fac',x,z),x-w/2,z-d/2,x+w/2,z+d/2,y0,h,S,0);coping(p,x-w/2,z-d/2,x+w/2,z+d/2,y0+h,COL.dconc,false);
      ps(p,L3(0x3a4a5a),.5,.6,4);p.box(x-.5,y0,z+d/2,x+.5,y0+2.1,z+d/2+.06);gs(gl,HDR(0xffc080,2.5),0,0);gl.box(x-.15,y0+2.25,z+d/2,x+.15,y0+2.35,z+d/2+.12)}
    else if(e.type==='vent'){if(r()<.5){ps(p,COL.alu,.45,.85,1);p.cyl(x,y0,z,.22,.45,8,1);ps(p,COL.steel,.5,.8,0);p.cyl(x,y0+.45,z,.32,.08,8,1,.05)}else{ps(p,COL.steel,.55,.7,10);p.box(x-.35,y0,z-.3,x+.35,y0+.5,z+.3)}}
    else if(e.type==='sky'){ps(p,COL.dsteel,.5,.7,0);p.box(x-w/2,y0,z-d/2,x+w/2,y0+.12,z+d/2);ps(p,COL.glass,.06,.4,9);p.box(x-w/2+.1,y0+.12,z-d/2+.1,x+w/2-.1,y0+.3,z+d/2-.1)}
    if(dk)dClose({box:e.bx})}
}
/* run walls: steel truss LED billboards, readable from both sides */
function billboard(it,idx){const{x,z,w,d,h}=it,ax=w>d,L=ax?w:d,hl=L/2,r=T.rng(9000+idx*13);
  const p=B('prop',x,z),bl=B('bill',x,z),gl=B('glow',x,z);
  ps(p,COL.conc,.85,0,13);obox(p,x,z,ax,-hl,hl,.16,1.55,-.4,.4,1|2|16|32);ps(p,COL.rubber,.8,.1,0);obox(p,x,z,ax,-hl-.01,hl+.01,0,.16,-.41,.41,1|2|16|32);
  ps(p,COL.hazard,.7,.2,3);obox(p,x,z,ax,-hl,hl,1.55,2.0,-.4,.4,1|2|16|32); // all four sides: the end faces used to leave an open see-through slot under the screens
  ps(p,COL.dsteel,.5,.7,4);obox(p,x,z,ax,-hl,hl,1.97,2.05,-.4,.4,4);
  ps(p,COL.gun,.45,.8,4);obox(p,x,z,ax,-hl,-hl+.55,2.0,h,-.4,.4);obox(p,x,z,ax,hl-.55,hl,2.0,h,-.4,.4);obox(p,x,z,ax,-hl+.55,hl-.55,h-.5,h,-.4,.4);
  const sw=L-1.1,sh=h-2.55,pn=Math.max(1,Math.round(sh/(sw/2)));const a=Math.floor(r()*16);let b=Math.floor(r()*16);if(b===a)b=(a+5)%16;
  for(const s of[1,-1]){bl.s.aS=[s>0?a:b,s>0?b:a,r()*20,1.35];bl.s.aD=[sw,sh,pn,0];fquad(bl,x,z,ax?0:s,ax?s:0,sw/2,.37,2.05,h-.5,0,1,0,1);
    const ac=[0,1,2].map(i=>(ADC[a][i]+ADC[b][i])*.5);emit(x+(ax?0:s*.75),z+(ax?s*.75:0),ax?sw/2:.3,ax?.3:sw/2,(1.55+h)*.5,ac,EK.bill,1)}
  gs(gl,HDR(0xff2a1a,4),.7,r());for(const s of[-1,1])obox(gl,x,z,ax,s*(hl-.28)-.1,s*(hl-.28)+.1,h,h+.15,-.1,.1);
  gs(gl,HDR(0xffa060,2.2),0,0);for(const s of[-1,1])obox(gl,x,z,ax,-hl+.6,hl-.6,1.92,1.97,s*.405-.01,s*.405+.01);
  const pool=G('pool');pool.s.aC=sc3(r()<.5?L3(0xff7a4a):L3(0x7fe6ff),.14);for(const s of[-1,1]){if(ax)hquad(pool,x,.05,z+s*3.4,hl+1,3.2);else hquad(pool,x+s*3.4,.05,z,3.2,hl+1)}
  if(it.single){ps(p,COL.conc,.85,0,11);obox(p,x,z,ax,-hl-1,hl+1,0,.1,-.9,.9);ps(p,COL.hazard,.7,.2,3);obox(p,x,z,ax,-hl-1,-hl-.4,.1,.12,-.9,.9,4);obox(p,x,z,ax,hl+.4,hl+1,.1,.12,-.9,.9,4)}
}
/* containers, rooftop cargo, plaza furniture */
function container(it,idx){const{x,z,w,d,h}=it,ax=w>d,L=ax?w:d,hl=L/2,r=T.rng(7000+idx*7),c=CONT[Math.floor(r()*CONT.length)],dk=sc3(c,.6);const p=B('prop',x,z);
  // walls sit within .01-.02 m of the 2.6 x 6 collision box (grazing rays used to find a visible gap)
  ps(p,c,.6,.45,1);obox(p,x,z,ax,-hl+.12,hl-.12,.15,h-.15,-1.29,1.29,ax?(16|32):(1|2));
  ps(p,c,.6,.45,1);obox(p,x,z,ax,-hl+.12,hl-.12,.15,h-.15,-1.24,1.24,4);
  ps(p,c,.6,.45,4);obox(p,x,z,ax,-hl+.02,hl-.02,.15,h-.15,-1.25,1.25,ax?(1|2):(16|32));
  ps(p,dk,.65,.5,0);for(const s of[-1,1])for(const t of[-1,1])obox(p,x,z,ax,s*hl-(s>0?.14:0),s*hl+(s<0?.14:0),0,h,t*1.3-(t>0?.14:0),t*1.3+(t<0?.14:0));
  for(const s of[-1,1])for(const yy of[[0,.15],[h-.15,h]])obox(p,x,z,ax,-hl,hl,yy[0],yy[1],s*1.3-(s>0?.16:0),s*1.3+(s<0?.16:0));
  for(const yy of[[0,.15],[h-.15,h]])for(const s of[-1,1])obox(p,x,z,ax,s*hl-(s>0?.14:0),s*hl+(s<0?.14:0),yy[0],yy[1],-1.3,1.3);
  ps(p,COL.alu,.4,.85,0);const de=r()<.5?1:-1;for(const t of[-.75,-.3,.3,.75])obox(p,x,z,ax,de*(hl+.0)-.03,de*(hl+.0)+.03,.3,h-.3,t-.03,t+.03);
}
function roofCargo(it,idx){const{x,z,w,d,h,y0}=it,r=T.rng(7700+idx*3);const p=B('prop',x,z);
  if(r()<.55){ps(p,COL.beige,.6,.3,10);p.box(x-w/2,y0,z-d/2,x+w/2,y0+h-.08,z+d/2,1|2|16|32);ps(p,COL.lconc,.6,.3,4);p.box(x-w/2,y0+h-.08,z-d/2,x+w/2,y0+h,z+d/2);
    ps(p,COL.rubber,.8,.2,2);p.cyl(x-w/4,y0+h,z-d/4,.45,.02,12,1);p.cyl(x+w/4,y0+h,z+d/4,.45,.02,12,1);p.cyl(x-w/4,y0+h,z+d/4,.45,.02,12,1);p.cyl(x+w/4,y0+h,z-d/4,.45,.02,12,1)}
  else{const tc=[L3(0x2a4a6a),L3(0x5a5a3a),L3(0x6a2a1e)][Math.floor(r()*3)];ps(p,COL.wood,.85,0,7);p.box(x-w/2,y0,z-d/2,x+w/2,y0+.16,z+d/2);
    ps(p,tc,.9,0,0);p.box(x-w/2+.04,y0+.16,z-d/2+.04,x+w/2-.04,y0+h,z+d/2-.04);ps(p,COL.hazard,.7,.1,0);p.box(x-.08,y0+.16,z-d/2+.02,x+.08,y0+h+.01,z+d/2-.02);p.box(x-w/2+.02,y0+.16,z-.08,x+w/2-.02,y0+h+.01,z+.08)}}
function plazaPiece(it,idx){const{x,z,w,d,h}=it,x0=x-w/2,x1=x+w/2,z0=z-d/2,z1=z+d/2,r=T.rng(6600+idx);const p=B('prop',x,z),gl=B('glow',x,z),bl=B('bill',x,z);
  const stone=L3(0x9a948c),dark=L3(0x4a4650);
  if(h>2.0&&Math.min(w,d)<=2.2){if(DR.cur)DR.cur.kind='kiosk'; // info kiosk with screens
    ps(p,COL.gun,.4,.7,4);p.box(x0,0,z0,x1,h,z1);gs(gl,HDR(0x7fe6ff,3),-.4,0);p.box(x0-.02,h-.1,z0-.02,x1+.02,h,z1+.02);gl.box(x0-.03,h-.14,z0-.03,x1+.03,h-.1,z1+.03);
    const ax=w>d,L=ax?w:d,S=ax?d:w;for(const s of[1,-1]){bl.s.aS=[Math.floor(r()*16),Math.floor(r()*16),r()*5,1.3];bl.s.aD=[L-.4,h-.9,1,0];fquad(bl,x,z,ax?0:s,ax?s:0,(L-.4)/2,S/2+.01,.5,h-.4,0,1,0,1)}
    // poster screens on the short ends too (the end faces the spawn; a bare painted slab read as a black box)
    for(const s of[1,-1]){bl.s.aS=[(idx*5+(s>0?3:11))%16,(idx*7+(s>0?9:1))%16,s*2.3+idx,1.2];bl.s.aD=[S-.4,h-.9,1,0];fquad(bl,x,z,ax?s:0,ax?0:s,(S-.4)/2,L/2+.01,.5,h-.4,0,1,0,1)}
    emit(x,z,w/2+.25,d/2+.25,h*.5,ADC[idx%16],EK.bill,.8);return}
  if(h>2.6){if(DR.cur)DR.cur.kind='kiosk'; // kiosk / food stall
    ps(p,COL.white,.5,.2,4);p.box(x0,0,z0,x1,h,z1,1|2|4|16|32);ps(p,dark,.6,.5,10);p.box(x0+.4,.9,z1,x1-.4,h-.7,z1+.05);ps(p,COL.orange,.6,.1,0);p.box(x0-.03,h-.6,z0-.03,x1+.03,h-.35,z1+.03);
    bl.s.aS=[Math.floor(r()*128),0,r()*5,1.7];bl.s.aD=[w-1,.5,1,1];fquad(bl,x,z,0,1,(w-1)/2,d/2+.06,h-.62,h-.08,0,1,0,1);emit(x,z+d/2+.3,(w-1)/2,.25,h-.35,SIGNC[bl.s.aS[0]],EK.sign*1.7,.7);gs(gl,HDR(0xffb070,2.5),0,0);gl.box(x0+.4,h-.72,z1,x1-.4,h-.68,z1+.08);return}
  if(r()<.45&&Math.min(w,d)>=2.4){ // planter with clipped hedge
    ps(p,stone,.75,0,11);p.box(x0,0,z0,x1,h,z1,1|2|16|32);ps(p,L3(0xb0aaa0),.7,0,11);p.box(x0,h-.1,z0,x1,h,z0+.3,4);p.box(x0,h-.1,z1-.3,x1,h,z1,4);p.box(x0,h-.1,z0+.3,x0+.3,h,z1-.3,4);p.box(x1-.3,h-.1,z0+.3,x1,h,z1-.3,4);
    ps(p,COL.dgreen,1,0,8);p.box(x0+.3,h-.2,z0+.3,x1-.3,h-.04,z1-.3,4);ps(p,COL.green,1,0,8);for(let k=0;k<6;k++){const bx=x0+.8+r()*(w-1.6),bz=z0+.8+r()*(d-1.6);p.cyl(bx,h-.1,bz,.35+r()*.25,.12,7,1,.15)}
    gs(gl,HDR(0xffc890,1.6),0,0);gl.box(x0-.01,.12,z0-.01,x1+.01,.16,z1+.01);return}
  // seating block: stone base, timber top, LED reveal
  ps(p,L3(0x6a6460),.8,0,13);p.box(x0+.04,0,z0+.04,x1-.04,h-.18,z1-.04,1|2|16|32);ps(p,COL.wood,.65,0,7);p.box(x0,h-.18,z0,x1,h-.04,z1,1|2|8|16|32);p.box(x0+.04,h-.04,z0+.04,x1-.04,h,z1-.04);
  ps(p,L3(0x4a3020),.7,0,7);p.box(x0,h-.04,z0,x1,h-.03,z1,4);
  gs(gl,HDR(0xffa060,2.2),0,0);gl.box(x0+.03,h-.22,z0+.03,x1-.03,h-.18,z1-.03);
}
/* hovering grated platforms with hazard edges and under-glow */
function platform(it,idx){const{x,z,w,d,h,y0}=it,x0=x-w/2,x1=x+w/2,z0=z-d/2,z1=z+d/2,r=T.rng(8100+idx);const p=B('prop',x,z),gl=B('glow',x,z);
  ps(p,COL.gun,.45,.75,4);p.box(x0,y0,z0,x1,y0+h-.12,z1,1|2|8|16|32);ps(p,COL.hazard,.7,.2,3);p.box(x0,y0+h-.12,z0,x1,y0+h,z1,1|2|16|32);
  ps(p,COL.hazard,.7,.2,3);p.box(x0,y0+h-.02,z0,x1,y0+h,z0+.3,4);p.box(x0,y0+h-.02,z1-.3,x1,y0+h,z1,4);p.box(x0,y0+h-.02,z0+.3,x0+.3,y0+h,z1-.3,4);p.box(x1-.3,y0+h-.02,z0+.3,x1,y0+h,z1-.3,4);
  ps(p,COL.steel,.55,.4,2);p.box(x0+.3,y0+h-.04,z0+.3,x1-.3,y0+h-.02,z1-.3,4);
  const cc=r()<.6?HDR(0x7fe6ff,3.2):HDR(0xff8a3a,3.2);gs(gl,cc,-.25,r());
  for(const[a,b]of[[x0+.7,z0+.7],[x1-.7,z0+.7],[x0+.7,z1-.7],[x1-.7,z1-.7]]){gl.cyl(a,y0-.02,b,.32,.02,10,2)}
  gl.box(x0-.01,y0+.08,z0-.01,x1+.01,y0+.14,z1+.01,1|2|16|32);
  const pool=G('pool');pool.s.aC=sc3(cc,.07);hquad(pool,x,y0-.08,z,w*.9+1.2,d*.9+1.2,false);emit(x,z,w/2,d/2,y0,cc,EK.plat,1.2);
}
/* grapple beacons: armoured housing, pulsing cyan core, spinning ring, far-visible halo and sky beam */
function beacon(it){const{x,z,y0}=it,cy=y0+.7;const p=B('prop',x,z),gl=B('glow',x,z);
  // housing fills the 1.4 m anchor box (octagon r .68), so the grapple hook lands on a visible surface
  ps(p,COL.gun,.4,.8,4);p.cyl(x,cy-.42,z,.68,.84,8,0);p.cyl(x,cy+.42,z,.68,.24,8,1,.3);p.cyl(x,cy-.66,z,.3,.24,8,2,.68);
  ps(p,COL.dsteel,.5,.8,0);for(let k=0;k<4;k++){const a=k*TAU/4+TAU/8;p.box(x+Math.cos(a)*.64-.06,cy-.6,z+Math.sin(a)*.64-.06,x+Math.cos(a)*.64+.06,cy+.6,z+Math.sin(a)*.64+.06)}
  gs(gl,HDR(0x7fe6ff,4.5),-.9,Math.random());gl.cyl(x,cy-.1,z,.7,.2,16,0);gl.cyl(x,cy+.66,z,.1,.06,8,1);gl.cyl(x,cy-.7,z,.12,.03,8,2);
  ringList.push([x,cy,z]);haloList.push([x,cy,z,3.4,.042,Math.random()*6,0]);emit(x,z,.5,.5,cy,L3(0x7fe6ff),EK.beacon,.8);
  const v=G('vol');v.s.aC=HDR(0x7fe6ff,.55);v.vcyl(x,cy+.7,z,.22,170,8,.6);
}
/* stepped stair towers: steel modules with mesh infill, hazard nosing and ladders */
function stairT(it){const{x,z,w,d,h}=it,x0=x-w/2,x1=x+w/2,z0=z-d/2,z1=z+d/2;const p=B('prop',x,z);
  ps(p,L3(0x2c3440),.55,.6,2);p.box(x0+.02,0,z0+.02,x1-.02,h-.02,z1-.02,1|2|16|32);
  ps(p,L3(0x46505e),.45,.8,0);for(const[a,b]of[[x0,z0],[x1-.14,z0],[x0,z1-.14],[x1-.14,z1-.14]])p.box(a,0,b,a+.14,h,b+.14);
  for(let y=2.2;y<h-.1;y+=2.2){p.box(x0,y-.08,z0,x1,y+.04,z0+.1);p.box(x0,y-.08,z1-.1,x1,y+.04,z1);p.box(x0,y-.08,z0,x0+.1,y+.04,z1);p.box(x1-.1,y-.08,z0,x1,y+.04,z1)}
  ps(p,L3(0x3a4450),.5,.8,2);p.box(x0+.12,h-.04,z0+.12,x1-.12,h,z1-.12,4);ps(p,COL.hazard,.7,.2,3);p.box(x0,h-.06,z0,x1,h,z0+.12);p.box(x0,h-.06,z1-.12,x1,h,z1);p.box(x0,h-.06,z0+.12,x0+.12,h,z1-.12);p.box(x1-.12,h-.06,z0+.12,x1,h,z1-.12);
  if(h>2.3){ps(p,COL.hazard,.6,.3,0);const y0=h-2.2;p.box(x-.45,y0,z1,x-.38,h,z1+.07);p.box(x+.38,y0,z1,x+.45,h,z1+.07);for(let yy=y0+.3;yy<h;yy+=.3)p.box(x-.4,yy,z1+.01,x+.4,yy+.04,z1+.06)}
}
/* jump pads */
function padV(pd,i){const{x,z}=pd;const p=B('prop',x,z),gl=B('glow',x,z);
  ps(p,COL.hazard,.65,.3,3);p.cyl(x,0,z,2.35,.08,32,1);ps(p,COL.gun,.4,.8,0);p.cyl(x,.08,z,2.0,.04,32,1);ps(p,COL.dsteel,.5,.8,4);p.cyl(x,.12,z,1.9,.01,32,1);
  gs(gl,HDR(0x7fe6ff,3.5),-.7,i*.37);for(let k=0;k<8;k++){const a=k/8*TAU;gl.box(x+Math.cos(a)*2.17-.1,.08,z+Math.sin(a)*2.17-.1,x+Math.cos(a)*2.17+.1,.11,z+Math.sin(a)*2.17+.1)}
  const f=G('padfx');f.s.aC=HDR(0x7fe6ff,1.3);hquad(f,x,.14,z,2,2);
  const v=G('vol');v.s.aC=HDR(0x7fe6ff,.35);v.vcyl(x,.15,z,1.75,9,16,1.3);
  const pool=G('pool');pool.s.aC=HDR(0x7fe6ff,.3);hquad(pool,x,.03,z,5,5);emit(x,z,1.7,1.7,.6,L3(0x7fe6ff),EK.pad,1.2);
}
/* megastructure boundary: panelled inner wall, giant screens, blast doors, buttresses rising behind it */
function megawall(it,idx){const{x,z,w,d,h}=it,ax=w>d,L=ax?w:d,hl=L/2,s=ax?(z>0?-1:1):(x>0?-1:1);  // s: inward normal sign
  const g=G('wallf'+idx,'fac'),p=G('wallp'+idx,'prop'),bl=G('wallb'+idx,'bill'),gl=G('glowG','glow');const x0=x-w/2,x1=x+w/2,z0=z-d/2,z1=z+d/2,r=T.rng(4400+idx);
  const S={sty:5,bw:1,fh:1,gf:0,sd:idx*17.3};facade(g,x0,z0,x1,z1,0,h,S,0,true);
  ps(p,COL.dsteel,.6,.7,4);p.box(x0,h-.02,z0,x1,h,z1,4);
  gs(gl,HDR(0xff2a1a,5),.5,0);for(let a=-hl+10;a<hl;a+=30){if(ax)gl.box(x+a-.2,h,z+s*.8-.2,x+a+.2,h+.35,z+s*.8+.2);else gl.box(x+s*.8-.2,h,z+a-.2,x+s*.8+.2,h+.35,z+a+.2)}
  // giant screens on the inner face
  for(const a of[-150,150]){const sw=46,sh=24,yb=26;bl.s.aS=[Math.floor(r()*16),Math.floor(r()*16),r()*9,1.25];bl.s.aD=[sw,sh,1,0];
    if(ax)fquad(bl,x+a,z,0,s,sw/2,1.13,yb,yb+sh,0,1,0,1);else fquad(bl,x,z+a,s,0,sw/2,1.13,yb,yb+sh,0,1,0,1);
    ps(p,COL.gun,.5,.8,4);const fr=(a0,a1,y0,y1)=>{if(ax)p.box(x+a+a0,y0,z+s*1-(s>0?0:.15),x+a+a1,y1,z+s*1+(s>0?.15:0));else p.box(x+s*1-(s>0?0:.15),y0,z+a+a0,x+s*1+(s>0?.15:0),y1,z+a+a1)};
    fr(-sw/2-.8,sw/2+.8,yb-.8,yb);fr(-sw/2-.8,sw/2+.8,yb+sh,yb+sh+.8);fr(-sw/2-.8,-sw/2,yb,yb+sh);fr(sw/2,sw/2+.8,yb,yb+sh);
    const pool=G('pool');pool.s.aC=HDR(0xff8060,.12);if(ax)hquad(pool,x+a,.06,z+s*14,sw/2+6,13);else hquad(pool,x+s*14,.06,z+a,13,sw/2+6);
    {const k=bl.s.aS[0],k2=bl.s.aS[1],ac=[0,1,2].map(i=>(ADC[k][i]+ADC[k2][i])*.5);if(ax)emit(x+a,z+s*1.6,sw/2,.4,yb+sh/2,ac,EK.screen,2);else emit(x+s*1.6,z+a,.4,sw/2,yb+sh/2,ac,EK.screen,2)}}
  // blast doors at street ends
  for(let a=-hl+60;a<hl-30;a+=104){ps(p,L3(0x4a4448),.6,.6,4);const dw=14,dh=15;if(ax)p.box(x+a-dw/2,0,z+s*1-(s>0?0:.12),x+a+dw/2,dh,z+s*1+(s>0?.12:0));else p.box(x+s*1-(s>0?0:.12),0,z+a-dw/2,x+s*1+(s>0?.12:0),dh,z+a+dw/2);
    ps(p,COL.hazard,.7,.2,3);if(ax)p.box(x+a-dw/2,dh,z+s*1-(s>0?0:.14),x+a+dw/2,dh+1,z+s*1+(s>0?.14:0));else p.box(x+s*1-(s>0?0:.14),dh,z+a-dw/2,x+s*1+(s>0?.14:0),dh+1,z+a+dw/2);
    gs(gl,HDR(0xff8a3a,3),.8,r());if(ax)gl.box(x+a-.4,dh+1.2,z+s*1.1-.2,x+a+.4,dh+1.6,z+s*1.1+.2);else gl.box(x+s*1.1-.2,dh+1.2,z+a-.4,x+s*1.1+.2,dh+1.6,z+a+.4)}
  // buttress towers outside
  const o=-s;for(let a=-hl+24;a<=hl-24;a+=64){const bw=12+r()*6,bd=14+r()*16,bh=82+r()*46;const S2={sty:5,bw:1,fh:1,gf:0,sd:idx*17.3+a};
    if(ax){const zz=z+o*(1+bd/2);facade(g,x+a-bw/2,zz-bd/2,x+a+bw/2,zz+bd/2,0,bh,S2,0,true);ps(p,COL.dsteel,.6,.7,0);p.box(x+a-bw/2,bh,zz-bd/2,x+a+bw/2,bh+.3,zz+bd/2,4);gs(gl,HDR(0xff2a1a,5),.5,r());gl.box(x+a-.3,bh+.3,zz-.3,x+a+.3,bh+.8,zz+.3)}
    else{const xx=x+o*(1+bd/2);facade(g,xx-bd/2,z+a-bw/2,xx+bd/2,z+a+bw/2,0,bh,S2,0,true);ps(p,COL.dsteel,.6,.7,0);p.box(xx-bd/2,bh,z+a-bw/2,xx+bd/2,bh+.3,z+a+bw/2,4);gs(gl,HDR(0xff2a1a,5),.5,r());gl.box(xx-.3,bh+.3,z+a-.3,xx+.3,bh+.8,z+a+.3)}}
}
/* sidewalk slabs around each building; returns rect for kerb-side props */
function slabRect(it){const ci=Math.round(it.x/26),cj=Math.round(it.z/26),cx=ci*26,cz=cj*26,m=2.3;
  return{x0:Math.max(it.x-it.w/2-m,cx-10.4),x1:Math.min(it.x+it.w/2+m,cx+10.4),z0:Math.max(it.z-it.d/2-m,cz-10.4),z1:Math.min(it.z+it.d/2+m,cz+10.4),cx,cz}}
function sidewalk(it){const s=it.slab,p=B('prop',it.x,it.z),yard=it.S.zn===3,y=yard?.06:.13;
  ps(p,yard?COL.dconc:COL.lconc,.8,0,11);p.box(s.x0,0,s.z0,s.x1,y,s.z1,1|2|16|32);p.box(s.x0,y-.01,s.z0,s.x1,y,s.z0+.25,4);p.box(s.x0,y-.01,s.z1-.25,s.x1,y,s.z1,4);p.box(s.x0,y-.01,s.z0+.25,s.x0+.25,y,s.z1-.25,4);p.box(s.x1-.25,y-.01,s.z0+.25,s.x1,y,s.z1-.25,4);
  ps(p,yard?COL.dconc:L3(0x7a746e),.85,0,yard?11:6);p.box(s.x0+.25,y-.01,s.z0+.25,s.x1-.25,y,s.z1-.25,4)}
/* street furniture along kerbs: lamps (with light pools), bollards, benches, bins */
function lampAt(x,z,nx,nz,kind){const p=B('prop',x,z),gl=B('glow',x,z),pool=G('pool');
  if(kind===1){ps(p,COL.dsteel,.45,.8,0);p.cyl(x,0,z,.11,7.4,8,0,.08);p.cyl(x,0,z,.2,.5,8,1,.16);const hx=x+nx*1.7,hz=z+nz*1.7;
    ps(p,COL.dsteel,.45,.8,0);if(nx)p.box(Math.min(x,hx),7.25,z-.06,Math.max(x,hx),7.37,z+.06);else p.box(x-.06,7.25,Math.min(z,hz),x+.06,7.37,Math.max(z,hz));
    p.box(hx-.35,7.2,hz-.35,hx+.35,7.42,hz+.35);gs(gl,HDR(0xffb070,7),0,0);gl.box(hx-.3,7.15,hz-.3,hx+.3,7.2,hz+.3);
    pool.s.aC=HDR(0xffa060,.2);hquad(pool,hx,.16,hz,7,7);emit(hx,hz,.3,.3,7.2,L3(0xffb070),EK.lamp,.8)}
  else{ps(p,COL.gun,.4,.8,0);p.cyl(x,0,z,.13,8.5,10,0,.1);gs(gl,HDR(0x7fe6ff,4),0,0);gl.cyl(x,8.3,z,.75,.12,20,3);gl.cyl(x,3,z,.135,1.2,8,0);ps(p,COL.gun,.4,.8,0);p.cyl(x,8.42,z,.8,.08,20,1);
    pool.s.aC=HDR(0xbfefff,.25);hquad(pool,x,.03,z,6,6);emit(x,z,.6,.6,8.3,L3(0x7fe6ff),EK.ring,.8)}}
function streetProps(it,r){const s=it.slab,yard=it.S.zn===3;if(yard&&r()>.45)return;const spacing=yard?24:13;
  const sides=[[s.x0,s.z0,s.x1,s.z0,0,-1],[s.x0,s.z1,s.x1,s.z1,0,1],[s.x0,s.z0,s.x0,s.z1,-1,0],[s.x1,s.z0,s.x1,s.z1,1,0]];
  for(const[ax0,az0,ax1,az1,nx,nz]of sides){const len=Math.hypot(ax1-ax0,az1-az0);if(len<6)continue;
    // only kerbs that face a road (the slab edge is away from the building)
    const bEdge=nx?it.x+nx*it.w/2:it.z+nz*it.d/2,sEdge=nx?(nx>0?s.x1:s.x0):(nz>0?s.z1:s.z0);if(Math.abs(sEdge-bEdge)<1.2)continue;
    const n=Math.max(1,Math.floor((len-4)/spacing)+1),st=(len-(n-1)*spacing)/2;
    for(let k=0;k<n;k++){const t=(st+k*spacing)/len,lx=ax0+(ax1-ax0)*t-nx*.45,lz=az0+(az1-az0)*t-nz*.45;
      if(free(lx-.5,0,lz-.5,lx+.5,8,lz+.5,0)&&free(lx+nx*1.7-.4,6.8,lz+nz*1.7-.4,lx+nx*1.7+.4,7.6,lz+nz*1.7+.4,0)){dOpen('lamp');lampAt(lx,lz,nx,nz,1);dClose({hb:lampHB(lx,lz,nx,nz,1)})}}
    if(yard)continue;
    const p=B('prop',it.x,it.z);
    // bollards near corners, a bench and a bin mid-way
    for(const t of[.08,.92]){const bx=ax0+(ax1-ax0)*t-nx*.35,bz=az0+(az1-az0)*t-nz*.35;if(free(bx-.2,0,bz-.2,bx+.2,1,bz+.2,0)){dOpen('bollard');ps(p,COL.dsteel,.5,.7,0);p.cyl(bx,.1,bz,.12,.85,8,1);ps(p,COL.hazard,.6,.2,0);p.cyl(bx,.75,bz,.125,.08,8,0);dClose()}}
    if(r()<.55*(WB.Q.detail||1)){const t=.3+r()*.4,bx=ax0+(ax1-ax0)*t-nx*1.3,bz=az0+(az1-az0)*t-nz*1.3;
      if(free(bx-1.2,0,bz-1.2,bx+1.2,1.2,bz+1.2,0)){const al=!nx;dOpen('bench');ps(p,COL.dsteel,.5,.7,0);obox(p,bx,bz,al,-.8,-.7,.12,.45,-.2,.2);obox(p,bx,bz,al,.7,.8,.12,.45,-.2,.2);
        ps(p,COL.wood,.7,0,7);obox(p,bx,bz,al,-.85,.85,.45,.52,-.25,.25);obox(p,bx,bz,al,-.85,.85,.52,.95,(nx||nz)>0?.22:-.27,(nx||nz)>0?.27:-.22);
        dClose();dOpen('bin');ps(p,COL.gun,.5,.6,0);const bb=al?[bx+1.3,bz]:[bx,bz+1.3];p.cyl(bb[0],.12,bb[1],.28,.85,10,1);dClose()}}}}
/* parked cars: collidable; decided before visuals */
function carGeo(x,z,ax,L,W,c,rv){const p=B('prop',x,z);const hl=L/2,hw=W/2;  // front is +a (long bonnet), matching the cabin collision box
  const pt=(a,y,n)=>ax?[x+a,y,z+n]:[x+n,y,z-a];const cb=(a0,a1,y0,y1,n0,n1,f)=>ax?p.box(x+a0,y0,z+n0,x+a1,y1,z+n1,f):p.box(x+n0,y0,z-a1,x+n1,y1,z-a0,f);
  const M=new THREE.Matrix4().makeRotationY(ax?0:Math.PI/2);
  // lower body + shoulder (bonnet/boot line at .9), two-tone skirt, bumpers
  const rb=(w,h,d,r)=>THREE.RoundedBoxGeometry?new THREE.RoundedBoxGeometry(w,h,d,2,r):new THREE.BoxGeometry(w,h,d);
  const g0=rb(L,.46,W*.995,.12),g1=rb(L*.98,.24,W*.97,.08);M.setPosition(x,.52,z);ps(p,c,.3,.65,0);p.geo(g0,M);M.setPosition(x,.79,z);p.geo(g1,M);g0.dispose();g1.dispose();
  ps(p,COL.rubber,.7,.2,0);cb(-hl*.5,hl*.5,.3,.38,-hw*.99,hw*.99,1|2|4|16|32);cb(hl-.08,hl+.03,.3,.52,-hw*.9,hw*.9);cb(-hl-.03,-hl+.08,.3,.52,-hw*.9,hw*.9);
  // glass cabin with body-colour roof, B-pillars and mirrors
  const cab=[[-hl*.55,.9],[hl*.25,.9],[hl*.05,1.42],[-hl*.45,1.42]];
  ps(p,COL.glass,.05,.5,9);const c0=cab.map(([a,y])=>pt(a,y,-hw*.86)),c1=cab.map(([a,y])=>pt(a,y,hw*.86));
  p.hexa([c1[0],c1[1],c0[1],c0[0],c1[3],c1[2],c0[2],c0[3]],4);
  ps(p,c,.3,.65,0);cb(-hl*.44,hl*.04,1.42,1.47,-hw*.82,hw*.82);for(const s of[-1,1]){cb(-hl*.17,-hl*.11,.9,1.42,s>0?hw*.85:-hw*.87,s>0?hw*.87:-hw*.85);cb(hl*.2,hl*.27,.95,1.05,s>0?hw*.86:-hw-.1,s>0?hw+.1:-hw*.86)}
  // wheels with alloy faces
  for(const a of[-hl*.62,hl*.62])for(const n of[-hw+.12,hw-.12]){const q=pt(a,.33,n);const Mw=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax?Math.PI/2:0,0,ax?0:Math.PI/2));Mw.setPosition(q[0],q[1],q[2]);
    ps(p,COL.rubber,.85,.1,12);p.geo(WHEEL,Mw);ps(p,COL.alu,.35,.9,0);const q2=pt(a,.33,n+(n>0?.112:-.112));Mw.setPosition(q2[0],q2[1],q2[2]);p.geo(HUB,Mw)}
  // LED light bars (white front, red rear) and plates
  ps(p,HDR(0xfff2d8,1),.2,0,0,3.2);cb(hl-.01,hl+.035,.68,.75,-hw*.8,hw*.8,1|2|4|8|16|32);ps(p,HDR(0xff2010,1),.2,0,0,2.6);cb(-hl-.035,-hl+.01,.7,.78,-hw*.82,hw*.82);
  ps(p,COL.white,.5,.1,0);cb(hl+.03,hl+.04,.38,.48,-.24,.24);cb(-hl-.04,-hl-.03,.38,.48,-.24,.24);
  if(rv<.25){ps(p,HDR(0xffb040,1),.2,0,0,2.5);cb(-hl*.42,-hl*.1,1.47,1.53,-.2,.2)}} // some are cabs: roof sign
let WHEEL=null,HUB=null;
function carsPlan(list){const r=T.rng(3131),cars=[];const runs=items.filter(i=>i.kind==='run');
  // a car closer than 1.5 m to a run wall clips anyone wallrunning along it (the wallrun attach band reaches ~.7 m off the face)
  const nearRun=(x0,z0,x1,z1)=>runs.some(w=>x0-1.5<w.x+w.w/2&&x1+1.5>w.x-w.w/2&&z0-1.5<w.z+w.d/2&&z1+1.5>w.z-w.d/2);
  for(const it of list){if(it.S.zn>2||r()>.55)continue;const s=it.slab;
    const sides=[[0,-1],[0,1],[-1,0],[1,0]];for(const[nx,nz]of sides){if(r()>.45)continue;
      const sEdge=nx?(nx>0?s.x1:s.x0):(nz>0?s.z1:s.z0),ax=!nx,L=4.4+r()*.4,W=1.85;
      const along=(ax?s.cx:s.cz)+(r()-.5)*8;const off=sEdge+(nx||nz)*(.35+W/2);
      const cx=ax?along:off,cz=ax?off:along;const x0=cx-(ax?L/2:W/2),x1=cx+(ax?L/2:W/2),z0=cz-(ax?W/2:L/2),z1=cz+(ax?W/2:L/2);
      if(Math.hypot(cx,cz)<16)continue;let nearPad=false;for(const pd of O.pads)if(Math.abs(pd.x-cx)<5&&Math.abs(pd.z-cz)<5)nearPad=true;if(nearPad)continue;
      // stay out of the street centre line (run walls) and intersections
      const lx=Math.abs(((cx-13)%26+39)%26-13),lz=Math.abs(((cz-13)%26+39)%26-13);if(ax?lz<2.2:lx<2.2)continue;
      if(!free(x0,0,z0,x1,1.5,z1,.8))continue;
      const col=CARS[Math.floor(r()*CARS.length)],rv=r();if(nearRun(x0,z0,x1,z1))continue; // draws first: every other car keeps its old place
      // two boxes that follow the visible car: the body (to the bonnet/boot line) and the narrower, shorter cabin on top
      // the body box starts at the sill (.3 m): the visible car has open space under it, so low shots and rays pass beneath (still blocks movement, step is .6)
      solid(x0,.3,z0,x1,.9,z1);const ca0=-L/2*.5,ca1=L/2*.14,cw=W/2*.86;if(ax)solid(cx+ca0,.9,cz-cw,cx+ca1,1.46,cz+cw);else solid(cx-cw,.9,cz-ca1,cx+cw,1.46,cz-ca0);
      cars.push([cx,cz,ax,L,W,col,rv,O.boxes.slice(-2)])}}return cars}
/* vending machines built into facades: the machine face sits .15 m proud of the wall and the building box is its collision
   (free-standing 1 m boxes 5 cm off the wall made corner pockets that wedged runners) */
function vendPlan(list){const r=T.rng(2323),out=[];for(const it of list){if(it.S.zn>2||r()>.3)continue;const s=it.slab;const nx=r()<.5?(r()<.5?1:-1):0,nz=nx?0:(r()<.5?1:-1);
  const fx=nx?it.x+nx*it.w/2:it.x+(r()-.5)*(it.w-4),fz=nz?it.z+nz*it.d/2:it.z+(r()-.5)*(it.d-4);const room=nx?Math.abs((nx>0?s.x1:s.x0)-fx):Math.abs((nz>0?s.z1:s.z0)-fz);if(room<1.8)continue;
  const ax=!nx,cx=fx+nx*.47,cz=fz+nz*.47;const x0=cx-(ax?.55:.42),x1=cx+(ax?.55:.42),z0=cz-(ax?.42:.55),z1=cz+(ax?.42:.55);
  // keep .5 m clear on every side except the facade it stands against (the margin test would otherwise always hit its own building)
  const X0=nx>0?fx+.02:x0-.5,X1=nx<0?fx-.02:x1+.5,Z0=nz>0?fz+.02:z0-.5,Z1=nz<0?fz-.02:z1+.5;if(!free(X0,0,Z0,X1,2.1,Z1,0))continue;
  if(out.some(o=>Math.abs(o[0]-fx)<1.6&&Math.abs(o[1]-fz)<1.6))continue;out.push([fx,fz,nx,nz,r()])}return out}
function vendGeo(fx,fz,nx,nz,rv){const p=B('prop',fx,fz),gl=B('glow',fx,fz),bl=B('bill',fx,fz),ax=!nx,sg=nx||nz,c=[L3(0xc0261a),L3(0x1a4a8a),L3(0xe0e0e0),L3(0x1a1a1e)][Math.floor(rv*4)];
  const N=(a,b)=>[Math.min(sg*a,sg*b),Math.max(sg*a,sg*b)];let n;
  ps(p,COL.dsteel,.5,.6,4);n=N(0,.05);obox(p,fx,fz,ax,-.68,.68,0,2.26,n[0],n[1]);           // recess frame on the wall
  ps(p,c,.4,.3,0);n=N(.05,.15);obox(p,fx,fz,ax,-.55,.55,0,2.08,n[0],n[1]);                    // machine front (protrudes .15 m)
  ps(p,COL.rubber,.6,.2,0);n=N(.15,.16);obox(p,fx,fz,ax,-.42,.42,.16,.4,n[0],n[1],sg>0?(ax?16:1):(ax?32:2)); // dispense slot
  bl.s.aS=[Math.floor(rv*16),(Math.floor(rv*16)+3)%16,rv*7,1.1];bl.s.aD=[.8,1.2,1,0];fquad(bl,fx,fz,nx,nz,.4,.155,.75,1.95,0,1,0,1);
  gs(gl,HDR(0xffffff,2.2),0,0);if(nx)gl.box(fx+nx*.155-.01,.48,fz-.3,fx+nx*.155+.01,.6,fz+.3);else gl.box(fx-.3,.48,fz+nz*.155-.01,fx+.3,.6,fz+nz*.155+.01);
  const pool=G('pool');pool.s.aC=HDR(0xffffff,.1);hquad(pool,fx+nx*.9,.15,fz+nz*.9,1.3,1.3);emit(fx+nx*.45,fz+nz*.45,.45,.45,1.35,ADC[Math.floor(rv*16)],EK.vend,.6)}
/* sky-bridges between core towers: walkable decks with LED edges */
// collision for everything visible: the deck, both glass railings (vaultable, 1.08 m) and the two girders under the deck
function bridgeSolids(ax,a0,a1,c,y){const sb=(n0,n1,y0,y1)=>ax?solid(a0,y0,c+n0,a1,y1,c+n1):solid(c+n0,y0,a0,c+n1,y1,a1);
  sb(-1.6,1.6,y,y+.6);sb(-1.56,-1.48,y+.6,y+1.68);sb(1.48,1.56,y+.6,y+1.68);sb(-1.28,-1.12,y-1.4,y);sb(1.12,1.28,y-1.4,y)}
function bridgesPlan(blds){const r=T.rng(5151),byCell=new Map(),out=[];for(const b of blds)byCell.set(Math.round(b.x/26)+','+Math.round(b.z/26),b);
  for(const a of blds){if(a.S.zn!==1||a.h<30)continue;const i=Math.round(a.x/26),j=Math.round(a.z/26);
    for(const[di,dj]of[[1,0],[0,1]]){const b=byCell.get((i+di)+','+(j+dj));if(!b||b.h<30||b.S.zn>1||r()>.42)continue;
      const top=Math.min(a.h,b.h)-5;if(top<22)continue;const y=22+r()*(top-22);
      if(di){const lo=Math.max(a.z-a.d/2,b.z-b.d/2)+1.8,hi=Math.min(a.z+a.d/2,b.z+b.d/2)-1.8;if(hi-lo<0)continue;const zc=(lo+hi)/2,x0=a.x+a.w/2,x1=b.x-b.w/2;if(x1-x0<4)continue;
        if(!free(x0+.05,y-2,zc-2.5,x1-.05,y+3.5,zc+2.5,0))continue;bridgeSolids(true,x0,x1,zc,y);out.push({ax:true,a0:x0,a1:x1,c:zc,y})}
      else{const lo=Math.max(a.x-a.w/2,b.x-b.w/2)+1.8,hi=Math.min(a.x+a.w/2,b.x+b.w/2)-1.8;if(hi-lo<0)continue;const xc=(lo+hi)/2,z0=a.z+a.d/2,z1=b.z-b.d/2;if(z1-z0<4)continue;
        if(!free(xc-2.5,y-2,z0+.05,xc+2.5,y+3.5,z1-.05,0))continue;bridgeSolids(false,z0,z1,xc,y);out.push({ax:false,a0:z0,a1:z1,c:xc,y})}}}return out}
function bridgeGeo(b){const mid=(b.a0+b.a1)/2,cx=b.ax?mid:b.c,cz=b.ax?b.c:mid,p=B('prop',cx,cz),gl=B('glow',cx,cz),y=b.y,hl=(b.a1-b.a0)/2;
  const ob=(a0,a1,y0,y1,n0,n1,f)=>obox(p,cx,cz,b.ax,a0,a1,y0,y1,n0,n1,f);
  ps(p,COL.gun,.45,.8,4);ob(-hl,hl,y,y+.48,-1.6,1.6,1|2|8|16|32);ps(p,COL.steel,.5,.8,2);ob(-hl,hl,y+.48,y+.6,-1.4,1.4,4);ps(p,COL.hazard,.7,.2,3);ob(-hl,hl,y+.48,y+.6,-1.6,-1.4,4|1|2|16|32);ob(-hl,hl,y+.48,y+.6,1.4,1.6,4|1|2|16|32);
  ps(p,COL.dsteel,.5,.8,0);for(let a=-hl+.5;a<=hl-.4;a+=1.6)for(const n of[-1.52,1.52])ob(a-.04,a+.04,y+.6,y+1.65,n-.04,n+.04);ob(-hl,hl,y+1.6,y+1.68,-1.56,-1.48);ob(-hl,hl,y+1.6,y+1.68,1.48,1.56);
  ps(p,COL.glass,.05,.3,9);ob(-hl,hl,y+.65,y+1.55,-1.53,-1.51,16|32|1|2);ob(-hl,hl,y+.65,y+1.55,1.51,1.53,16|32|1|2);
  ps(p,COL.dsteel,.5,.8,5);for(const n of[-1.2,1.2])ob(-hl,hl,y-1.4,y,n-.08,n+.08,1|2|8|16|32);
  gs(gl,HDR(0x7fe6ff,3),0,0);ob(-hl,hl,y+.02,y+.08,-1.62,-1.6);ob(-hl,hl,y+.02,y+.08,1.6,1.62);gs(gl,HDR(0xffa060,2.5),0,0);ob(-hl,hl,y-.02,y,-.15,.15);
  emit(cx,cz,b.ax?hl:1.7,b.ax?1.7:hl,y,L3(0x7fe6ff),EK.bridge,.8)}
/* hanging cables across streets (catenaries), some strung with bulbs */
function cables(blds){const r=T.rng(6161),byCell=new Map();for(const b of blds)byCell.set(Math.round(b.x/26)+','+Math.round(b.z/26),b);let n=0;
  for(const a of blds){if(a.S.zn>2)continue;const i=Math.round(a.x/26),j=Math.round(a.z/26);
    for(const[di,dj]of[[1,0],[0,1]]){const b=byCell.get((i+di)+','+(j+dj));if(!b||r()>.5*(WB.Q.detail||1))continue;
      for(let k=0;k<1+Math.floor(r()*2);k++){const y=Math.min(a.h,b.h)-1-r()*Math.min(10,Math.min(a.h,b.h)-7);if(y<6)continue;
        let p0,p1;if(di){const zz=Math.max(a.z-a.d/2,b.z-b.d/2)+.5+r()*Math.max(0,Math.min(a.z+a.d/2,b.z+b.d/2)-Math.max(a.z-a.d/2,b.z-b.d/2)-1);p0=[a.x+a.w/2,y,zz];p1=[b.x-b.w/2,y+(r()-.5)*2,zz]}
        else{const xx=Math.max(a.x-a.w/2,b.x-b.w/2)+.5+r()*Math.max(0,Math.min(a.x+a.w/2,b.x+b.w/2)-Math.max(a.x-a.w/2,b.x-b.w/2)-1);p0=[xx,y,a.z+a.d/2];p1=[xx,y+(r()-.5)*2,b.z-b.d/2]}
        const span=Math.hypot(p1[0]-p0[0],p1[2]-p0[2]);if(span<3)continue;const sag=.4+span*.06+r()*.8,pts=[];for(let t=0;t<=12;t++){const u=t/12;pts.push([p0[0]+(p1[0]-p0[0])*u,p0[1]+(p1[1]-p0[1])*u-sag*4*u*(1-u),p0[2]+(p1[2]-p0[2])*u])}
        let ok=true;for(const q of pts.slice(1,-1))if(!free(q[0]-.05,q[1]-.05,q[2]-.05,q[0]+.05,q[1]+.05,q[2]+.05,0)){ok=false;break}if(!ok)continue;
        const g=B('prop',(p0[0]+p1[0])/2,(p0[2]+p1[2])/2);ps(g,COL.rubber,.7,.2,0);g.tube(pts,.045,4);n++;
        if(r()<.35){const gl=B('glow',(p0[0]+p1[0])/2,(p0[2]+p1[2])/2);gs(gl,HDR([0xffb066,0xff4a2e,0x7fe6ff,0xff2a8a][Math.floor(r()*4)],3.5),r()<.3?-.6:0,r());
          for(let t=1;t<24;t++){const u=t/24,q=[p0[0]+(p1[0]-p0[0])*u,p0[1]+(p1[1]-p0[1])*u-sag*4*u*(1-u)-.12,p0[2]+(p1[2]-p0[2])*u];gl.box(q[0]-.07,q[1]-.07,q[2]-.07,q[0]+.07,q[1]+.07,q[2]+.07)}}}}}stats.cables=n}
/* plaza landmark: floating hologram over the spawn, fed by four projector beams */
let holo=null;
function plazaLandmark(scene){const grp=new THREE.Group();grp.position.set(0,27,0);const hb=new GB(SPEC.holo);const hm=holoMat();
  const add=(geo,c,M)=>{hb.s.aC=c;hb.geo(geo,M||new THREE.Matrix4())};
  const rings=[];for(const[rad,c,tilt]of[[8,HDR(0x7fe6ff,.9),.35],[6.2,HDR(0xff8a3a,.9),-.6],[4.6,HDR(0x7fe6ff,.7),1.1]]){const rb=new GB(SPEC.holo);rb.s.aC=c;rb.geo(new THREE.TorusGeometry(rad,.09,6,96),new THREE.Matrix4());
    for(let k=0;k<24;k++){const a=k/24*TAU;rb.box(Math.cos(a)*rad-.05,-.35,Math.sin(a)*rad-.05,Math.cos(a)*rad+.05,.35,Math.sin(a)*rad+.05)}
    const m=new THREE.Mesh(rb.build(),hm);m.rotation.x=Math.PI/2+tilt;m.userData.spin=.15+rings.length*.11;grp.add(m);rings.push(m)}
  add(new THREE.IcosahedronGeometry(2.4,1),HDR(0x7fe6ff,.8));add(new THREE.OctahedronGeometry(1.1,0),HDR(0xffb066,1.2));
  const core=new THREE.Mesh(hb.build(),hm);grp.add(core);
  const wire=new THREE.Mesh(new THREE.IcosahedronGeometry(2.55,1),new THREE.MeshBasicMaterial({color:new THREE.Color(.5,1.6,2),wireframe:true,transparent:true,opacity:.5,blending:THREE.AdditiveBlending,depthWrite:false}));grp.add(wire);
  scene.add(grp);holo={grp,rings,core,wire};emit(0,0,4,4,27,L3(0x7fe6ff),EK.holo,3);
  const v=G('vol'),gl=G('glowG','glow'),p=G('propG','prop');for(let k=0;k<4;k++){const a=k/4*TAU+TAU/8,ex=Math.cos(a)*15.5,ez=Math.sin(a)*15.5;
    ps(p,COL.gun,.4,.8,4);p.cyl(ex,0,ez,.55,.18,12,1,.45);gs(gl,HDR(0x7fe6ff,4),-.5,k*.25);gl.cyl(ex,.18,ez,.3,.03,12,1);
    const dx=-ex,dz=-ez,dy=27,len=Math.hypot(dx,dy,dz);const M=new THREE.Matrix4().lookAt(new THREE.Vector3(0,0,0),new THREE.Vector3(dx,dy,dz),new THREE.Vector3(0,1,0));
    const cg=new THREE.CylinderGeometry(1.6,.25,len,12,1,true);cg.rotateX(-Math.PI/2);cg.translate(0,0,-len/2);
    // vol uses uv.y as length fade (CylinderGeometry: 0 at the narrow emitter end)
    M.setPosition(ex,.2,ez);v.s.aC=HDR(0x7fe6ff,.22);v.geo(cg,M)}}
/* distant skyline, landmark megatower and the port cranes behind the west wall */
function skyline(){const g=G('sky'),r=T.rng(777);const tower=(x,z,w,d,h,lit,tone,seed)=>{g.s.aK=[seed,0,lit,tone];g.box(x-w/2,0,z-d/2,x+w/2,h,z+d/2,1|2|16|32);g.s.aK=[seed,1,lit,tone];g.box(x-w/2,0,z-d/2,x+w/2,h,z+d/2,4)};
  for(let k=0;k<620;k++){const a=r()*TAU,D=345+Math.pow(r(),.75)*1150,x=Math.cos(a)*D,z=Math.sin(a)*D;if(Math.max(Math.abs(x),Math.abs(z))<330)continue;
    const H=(.07+r()*.2)*D+25+(r()<.08?D*.18:0),w=16+r()*38,d=16+r()*38,seed=r()*100,lit=.15+r()*.35,tone=r();tower(x,z,w,d,H,lit,tone,seed);
    if(r()<.45)tower(x+(r()-.5)*w*.3,z+(r()-.5)*d*.3,w*.62,d*.62,H*(1.12+r()*.2),lit,tone,seed+1);
    if(r()<.3){g.s.aK=[seed,1,0,tone];g.cyl(x,H,z,.6,14+r()*30,4,0,.2)}
    if(H>150||r()<.25){g.s.aK=[r(),2,0,0];g.box(x-.9,H*(r()<.3?1.14:1)+.2,z-.9,x+.9,H*(1)+2,z+.9)}}
  // a staggered band of towers right behind the megawall (75-170 m) so the 70 m wall top never reads as one flat ring from rooftops/air
  for(let side=0;side<4;side++){const sx=side<2?(side?1:-1):0,sz=side<2?0:(side>2?1:-1);let a=-330+r()*10;
    while(a<330){const w=14+r()*18,dd=12+r()*14,off=312+r()*10+dd/2,H=74+Math.pow(r(),1.4)*96,seed=r()*100,lit=.15+r()*.3,tone=r();
      const x=sx?sx*off:a+w/2,z=sz?sz*off:a+w/2;if(sx)tower(x,z,dd,w,H,lit,tone,seed);else tower(x,z,w,dd,H,lit,tone,seed);
      if(r()<.3){g.s.aK=[r(),2,0,0];g.box(x-.8,H,z-.8,x+.8,H+1.6,z+.8)}a+=w+2+r()*9}}
  // landmark megatower (east): stacked tapering sections, lit fins, glowing crown
  const lx=980,lz=-260;let h0=0,ww=110;for(let k=0;k<7;k++){const hh=100-k*6;g.s.aK=[k*7.1,4,.5,.6];g.box(lx-ww/2,h0,lz-ww/2,lx+ww/2,h0+hh,lz+ww/2,1|2|16|32);g.s.aK=[k,1,0,.6];g.box(lx-ww/2,h0,lz-ww/2,lx+ww/2,h0+hh,lz+ww/2,4);h0+=hh;ww*=.84}
  g.s.aK=[0,5,0,0];g.cyl(lx,h0,lz,ww*.45,12,24,1,ww*.3);g.s.aK=[0,4,0,.6];g.cyl(lx,h0+12,lz,2.5,120,8,0,.6);g.s.aK=[0,2,0,0];g.box(lx-2,h0+132,lz-2,lx+2,h0+136,lz+2);
  // far ground with street-light grid
  g.s.aK=[0,3,0,0];const E=[];for(let e=-3010;e<-310;e+=150)E.push(e);for(let e=-310;e<310;e+=155)E.push(e);for(let e=310;e<=3010;e+=150)E.push(e);for(let i=0;i<E.length-1;i++)for(let j=0;j<E.length-1;j++){const x0=E[i],x1=E[i+1],z0=E[j],z1=E[j+1];if(x0>=-310&&x1<=310&&z0>=-310&&z1<=310)continue;g.quad(x0,-.6,z1,x1-x0,0,0,0,0,z0-z1,0,0,1,1)}
  // port cranes behind the west wall (ship-to-shore gantries, boom raised)
  const p=G('propG','prop'),gl=G('glowG','glow');for(const cz of[-170,-60,60,175]){const cx=-352,c=r()<.5?L3(0xc23a24):L3(0xd8d2c4);ps(p,c,.6,.5,0);
    for(const[a,b]of[[-9,-8],[9,-8],[-9,8],[9,8]])p.box(cx+a-.9,0,cz+b-.9,cx+a+.9,58,cz+b+.9);p.box(cx-11,54,cz-9,cx+11,58,cz+9);p.box(cx-10,58,cz-1.2,cx+10,92,cz+1.2);
    p.box(cx-60,70,cz-3,cx+32,74,cz+3);p.box(cx+18,74,cz-2,cx+22,112,cz+2);ps(p,c,.6,.5,5);p.box(cx-60,74,cz-2.8,cx+30,80,cz-2.4);p.box(cx-60,74,cz+2.4,cx+30,80,cz+2.8);
    gs(gl,HDR(0xff2a1a,6),.5,r());gl.box(cx+19,112,cz-1,cx+21,113.2,cz+1);gl.box(cx-60,80,cz-.6,cx-58.8,81,cz+.6);gs(gl,HDR(0xffc070,4),0,0);for(let a=-56;a<30;a+=10)gl.box(cx+a-.3,69.4,cz-.3,cx+a+.3,69.8,cz+.3)}
}
/* flying traffic lanes (instanced quads moved in the vertex shader) */
function traffic(scene){const r=T.rng(9191),A=[],Bv=[],Cv=[];
  // [axis x?, street line (m), altitude (m)]: above every tower (60 m) and the megawall (70 m), on street axes so streaks run parallel to the grid
  const lanes=[[1,-65,74],[0,-117,80],[1,117,86],[0,65,92]];
  for(const[ax,line,y]of lanes)for(const dir of[1,-1]){const n=32,sp=34+r()*8,dx=ax?dir:0,dz=ax?0:dir,lat=dir*4;
    for(let k=0;k<n;k++){A.push(ax?0:line+lat,y+(r()-.5)*1.2,ax?line+lat:0);Bv.push(dx,0,dz);Cv.push(Math.round(sp*(.95+r()*.1)*2)/2,(k+r()*.7)/n*720,.75+r()*.25)}} // speeds in .5 m/s steps: seamless when uTime wraps (1440 s)
  const g=new THREE.InstancedBufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0],3));g.setIndex([0,1,2,0,2,3]);
  g.setAttribute('iA',new THREE.InstancedBufferAttribute(new Float32Array(A),3));g.setAttribute('iB',new THREE.InstancedBufferAttribute(new Float32Array(Bv),3));g.setAttribute('iC',new THREE.InstancedBufferAttribute(new Float32Array(Cv),3));
  g.instanceCount=A.length/3;const m=new THREE.Mesh(g,trafficMat());m.frustumCulled=false;m.renderOrder=2;scene.add(m);stats.traffic=g.instanceCount;return m}
function instQuads(list,stride,mat,names,sizes){const g=new THREE.InstancedBufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0],3));g.setIndex([0,1,2,0,2,3]);
  let off=0;for(let i=0;i<names.length;i++){const n=sizes[i],a=new Float32Array(list.length*n);list.forEach((e,k)=>{for(let j=0;j<n;j++)a[k*n+j]=e[off+j]});off+=n;g.setAttribute(names[i],new THREE.InstancedBufferAttribute(a,n))}
  g.instanceCount=list.length;const m=new THREE.Mesh(g,mat);m.frustumCulled=false;return m}

/* ---------- build ---------- */
C.build=function(o){const t0=performance.now();busy=true;O=o;stats={};const scene=o.scene;const solids=[];
  U.uGrime.value=makeGrime();const tTex0=performance.now();U.uAtlas.value=makeAtlas();atlasAvg(U.uAtlas.value.image);stats.texMs=+(performance.now()-t0).toFixed(1);stats.atlasMs=+(performance.now()-tTex0).toFixed(1);EM=[];
  const MAT={fac:facMat(),prop:propMat(),glow:glowMat(),bill:billMat()};WHEEL=new THREE.CylinderGeometry(.33,.33,.22,12);HUB=new THREE.CylinderGeometry(.21,.21,.01,10);
  items.forEach((it,i)=>{it.bi=i});U.uDmg.value=dTex();DR.list=[];FACES.length=0;BLDS.length=0;dOrg=0; // destruction: item i is boxes[i]
  const blds=items.filter(i=>i.kind==='bld');for(const b of blds){b.S=bldStyle(b);b.slab=slabRect(b)}
  // 1) collision-affecting additions, in a fixed order (independent of quality settings)
  for(const b of blds)rooftopPlan(b);
  const brs=bridgesPlan(blds),cars=carsPlan(blds),vend=vendPlan(blds);stats.bridges=brs.length;stats.cars=cars.length;stats.vending=vend.length;
  // 2) visuals
  let ri=0,ci=0,pi=0,qi=0;
  for(const it of items){switch(it.kind){
    case'bld':building(it);rooftopDress(it);sidewalk(it);break;
    case'run':{it.single=!items.some(o2=>o2!==it&&o2.kind==='run'&&Math.abs(o2.x-it.x)<6&&Math.abs(o2.z-it.z)<6);billboard(it,ri++);break}
    case'crate':if(it.y0>.1){dOpen('crate');roofCargo(it,ci++);dClose({box:[O.boxes[it.bi]]})}else if(Math.abs(it.x)<40&&Math.abs(it.z)<40){dOpen('barrier');plazaPiece(it,ci++);dClose({box:[O.boxes[it.bi]]})}else container(it,ci++);break;
    case'plat':platform(it,pi++);break;case'anchor':beacon(it);break;case'stair':stairT(it);break;case'edge':megawall(it,qi++);break}}
  O.pads.forEach(padV);C.pads=O.pads;
  const sr=T.rng(1212);for(const b of blds)streetProps(b,sr);
  for(const c of cars){dOpen('car');carGeo(...c);dClose({box:c[7],car:{x:c[0],z:c[1],ax:c[2],L:c[3],W:c[4],c:c[5]}})}for(const v of vend){dOpen('vending');vendGeo(...v);dClose()}for(const b of brs)bridgeGeo(b);cables(blds);
  // plaza perimeter lamps (cyan ring lamps)
  for(let k=0;k<16;k++){const a=k/16*TAU,lx=Math.cos(a)*30,lz=Math.sin(a)*30;if(free(lx-.4,0,lz-.4,lx+.4,9,lz+.4,.3)){dOpen('lamp');lampAt(lx,lz,0,0,2);dClose({hb:lampHB(lx,lz,0,0,2)})}}
  plazaLandmark(scene);skyline();
  {const tw=performance.now();makeWetMaps(blds);stats.wetMs=+(performance.now()-tw).toFixed(1)}
  // steam from manholes/vents near the core
  // steam rises from the manholes the ground shader paints (same hash, same placement rule)
  const stR=T.rng(4545);for(let k=0;k<28;k++){const i=Math.floor((stR()-.5)*14),j=Math.floor((stR()-.5)*14),sx=13+26*i+(cbHJ(j+3,i+3)>.5?1.8:-1.8),sz=26*j+(cbHJ(i,j)-.5)*9;if(Math.max(Math.abs(sx),Math.abs(sz))<40||!free(sx-1,0,sz-1,sx+1,4,sz+1,0))continue;
    for(let q=0;q<7;q++)steamList.push([sx,.1,sz,.09+stR()*.05,q/7+stR()*.1,4+stR()*3,2.5+stR()*2])}
  // 3) meshes
  const ML=C.meshes=[];const mk=(gb,mat,cast,recv,order)=>{if(!gb)return null;const geo=gb.build();if(!geo)return null;const m=new THREE.Mesh(geo,mat);gb.mesh=m;ML.push(m);m.name=mat.name||'';m.castShadow=cast;m.receiveShadow=recv;m.matrixAutoUpdate=false;if(order)m.renderOrder=order;scene.add(m);return m};
  const propCast=[];let nch=0;for(const[,c]of chunks){nch++;if(c.fac){const m=mk(c.fac,MAT.fac,true,true);solids.push(m)}if(c.prop)propCast.push(mk(c.prop,MAT.prop,true,true));if(c.bill)mk(c.bill,MAT.bill,true,false);if(c.glow)mk(c.glow,MAT.glow,false,false)}
  for(let i=0;i<4;i++){const f=globals['wallf'+i];if(f)solids.push(mk(f,MAT.fac,true,true));if(globals['wallp'+i])propCast.push(mk(globals['wallp'+i],MAT.prop,true,true));if(globals['wallb'+i])mk(globals['wallb'+i],MAT.bill,false,false)}
  if(globals.propG)mk(globals.propG,MAT.prop,false,true);if(globals.glowG)mk(globals.glowG,MAT.glow,false,false);
  const gm=new THREE.Mesh(new THREE.PlaneGeometry(620,620),groundMat());gm.rotation.x=-Math.PI/2;gm.receiveShadow=true;scene.add(gm);solids.push(gm);
  const sky=mk(globals.sky,skyMat(),false,false);sky.frustumCulled=false;
  const extra=C.extra={};
  extra.pools=mk(globals.pool,poolMat(),false,false,3);extra.vol=mk(globals.vol,volMat(),false,false,4);extra.pad=mk(globals.padfx,padMat(),false,false,3);
  extra.halo=instQuads(haloList,7,haloMat(),['iPos','iD'],[3,4]);extra.halo.renderOrder=5;scene.add(extra.halo);
  extra.steam=instQuads(steamList,7,steamMat(),['iPos','iD'],[3,4]);extra.steam.renderOrder=4;scene.add(extra.steam);
  extra.traffic=traffic(scene);
  // spinning beacon rings
  const rg=new THREE.TorusGeometry(.92,.05,6,32),rm=new THREE.MeshBasicMaterial({color:new THREE.Color(.5,2.2,2.8)});const im=new THREE.InstancedMesh(rg,rm,Math.max(1,ringList.length));im.frustumCulled=false;scene.add(im);extra.rings=im;
  dResolve(MAT);
  // release the geometry builders (plain JS arrays duplicating every vertex: ~230 MB of heap) now that the meshes exist
  for(const[,c]of chunks)for(const k in c)c[k]=null;chunks.clear();for(const k in globals)delete globals[k];haloList=[];steamList=[];EM=[];
  // (the typed-array CPU copies of the meshes are kept on purpose: three needs them to re-upload after a WebGL context restore)
  C.solids=solids;busy=false;
  // rain: Low marches 4 taps and has no ripples; High/Ultra (gfx SSR) keep the march for the glow streaks
  const apply=q=>{U.uDetail.value=q.level>=1?1:0;U.uWetK.value.set([1,.75,.6,.6][q.level]||.6,q.level>=1?8:4,q.level>=1?1:0,0);for(const m of propCast)if(m)m.castShadow=q.level>=1;/* perf-12: Low casts facade+billboard shadows only */for(const k of['pools','steam','traffic','vol'])if(extra[k])extra[k].visible=q.level>=1||k==='vol'};WB.Q.on.push(apply);apply(WB.Q);
  // compile every city program now (incl. ones first seen from far views) so nothing compiles mid-run
  stats.genMs=+(performance.now()-t0).toFixed(1);const tc=performance.now();
  // under the gfx HDR pipeline these would be canvas-target variants that are never drawn (gfx.warmAll compiles the real
  // render-target variants on the first frame); the compile is only useful on the plain (non-HDR) path
  if(o.renderer&&o.camera&&!(WB.gfx&&WB.gfx.isHDR)){try{o.renderer.compile(scene,o.camera)}catch(e){}}
  stats.compileMs=+(performance.now()-tc).toFixed(1);stats.chunks=nch;stats.items=items.length;stats.ms=+(performance.now()-t0).toFixed(1);C.stats=stats;
  console.log('[city] built',JSON.stringify(stats));
  return{solids,stats};
};

/* ---------- per-frame ---------- */
let clock=0;const _M=new THREE.Matrix4(),_Q=new THREE.Quaternion(),_E=new THREE.Euler(),_P=new THREE.Vector3(),_S=new THREE.Vector3(1,1,1);
// the shader clock wraps every 1440 s so float32 precision never degrades in long sessions (blink/pulse rates, pad rings, billboard
// cycles and traffic speeds are chosen to be periodic in 1440 s); the JS rotations below use the unwrapped double clock
const WRAP=1440;
const cl01=v=>v>0?(v<1?v:1):0;
C.update=function(dt,camera,scene,state){C.cam=camera;if(afov!==null&&state&&state!=='menu')C.leaveAttract(camera);clock+=Math.min(dt||0,.1);U.uTime.value=clock%WRAP;if(camera)U.uFar.value=camera.far;if(scene&&scene.fog)U.uFog.value.copy(scene.fog.color);
  // rain: read the weather state into our own uniforms (no weather module -> 0 -> the dry look; never a define, so no recompiles)
  const Wx=WB.weather;U.uWet.value=Wx?cl01(+Wx.wet):0;U.uRain.value=Wx?cl01(+Wx.rain):0;U.uLtn.value=Wx?Math.max(0,+Wx.lightning||0):0;
  if(holo){holo.grp.rotation.y=clock*.12;for(const m of holo.rings)m.rotation.z=clock*m.userData.spin;holo.core.rotation.set(clock*.3,clock*.5,0);holo.wire.rotation.copy(holo.core.rotation);holo.grp.position.y=27+Math.sin(clock*.6)*.4}
  const im=C.extra&&C.extra.rings;if(im){for(let i=0;i<ringList.length;i++){const q=ringList[i];_E.set(Math.PI/2+Math.sin(clock*.7+i)*.5,clock*1.6+i,0);_Q.setFromEuler(_E);_P.set(q[0],q[1],q[2]);_M.compose(_P,_Q,_S);im.setMatrixAt(i,_M)}im.instanceMatrix.needsUpdate=true}};
/* menu attract camera: a slow orbit high over the plaza edge (above lamps and run walls) looking out over the towers, with a
   narrower 62 deg lens. The play fov is put back exactly as it was before the first play frame (pointer-lock start runs before it) */
const AFOV=62;let afov=null;
C.attract=function(cam,t){const a=t*.045;cam.position.set(Math.sin(a)*34,24+Math.sin(t*.09)*4,Math.cos(a)*34);cam.lookAt(Math.sin(a+.9)*140,26+Math.sin(t*.07)*8,Math.cos(a+.9)*140);
  if(cam.fov!==AFOV){afov=cam.fov;cam.fov=AFOV;cam.updateProjectionMatrix()}C.acam=cam};
C.leaveAttract=function(cam){cam=cam||C.acam;if(afov!==null&&cam&&cam.fov===AFOV){cam.fov=afov;cam.updateProjectionMatrix()}afov=null};
// the game starts a run from the menu on pointer lock; this listener is registered before the game's own (city.js loads first)
try{document.addEventListener('pointerlockchange',()=>{if(afov!==null)C.leaveAttract()})}catch(e){}
})();
