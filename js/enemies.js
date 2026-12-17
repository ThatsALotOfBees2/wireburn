/* Wireburn enemies: the Ashline faction's three combat machines, built as fielded military hardware
   (realism pass, dev/ENEMIES.md + dev/enemies/FINAL.md). One finish for the whole faction (FAC below): violet-tinted gunmetal
   armour over dark steel understructure, red-orange unit accents, red optics, the same wear / grime / soot language.
   - runner "Ashline stalker" (~2.1 m melee unit): mechanical skeleton with actuator drums on the joint axes, rams with chrome
     rods, hoses and cable looms, faceted armour shells with thickness, sensor head with the optic slit, forearm blade, back pack
   - drone "Wasp": faceted composite hull with bolted armour panels, four ducted fans on trunnions, chin EO/IR ball with the
     main optic between twin guns, skids, radome, stinger boom
   - mech "HW-13 Bulwark" (6.5 m walker): hull on a slewing ring, forked link-plate legs with pinned clevises and the MPIST rams,
     tread feet, recoiling rocket pods, autocannon arms, exhaust stacks
   Contract (kept exact, see dev/ENEMIES.md): each builder returns a TYPES entry with the stock rig defs / idx / inv, one
   rigid-skinned geometry with the shared actor-material attributes (one draw call + shadow), the same glow tags, rim and (drone)
   blur discs. Hit proxies come from actors.js hitRig() and are untouched; geoR (single-bone copy for deaths) is left to actors.js.
   Everything is baked at build time: no per-frame cost. If a builder throws, the stock model is used.
   Registers WB.actors.typeBuilders.{runner,drone,mech}; load right after js/actors.js. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};WB.actors=WB.actors||{};
const PI=Math.PI,V3=THREE.Vector3,QT=THREE.Quaternion,M4=THREE.Matrix4,cl=(v,a,b)=>v<a?a:v>b?b:v,sm=(a,b,x)=>{const t=cl((x-a)/(b-a),0,1);return t*t*(3-2*t)};

/* faction finish (sRGB paint colours), shared by the three builders */
const FAC={
  paint:0x5e5c6b,     // primary armour: violet-tinted gunmetal
  paint2:0x52505e,    // secondary plates / replacement panels
  paintD:0x444250,    // dark painted housings
  frame:0x33313a,     // dark coated understructure / structural steel
  frame2:0x413f48,
  steel:0x9a97a2,chrome:0xd6d4dc,bolt:0x5f5c66,brass:0x8e6c44,
  rubber:0x151317,hose:0x1c1a1f,glass:0x060609,cav:0x0b0a0e,
  dust:0x6e6254,mud:0x5a4c3b,mudD:0x3e3329,soot:0x141110,oil:0x17130f};
// shared surface responses: painted armour is dielectric, wears to bare alloy on edges and scratches
const PAINT={r:.52,m:.14,w:.62,d:1},ACC={r:.5,m:.1,w:.7,d:.8};
const facPaint=(c,o)=>Object.assign({c,e:0},PAINT,o||{}),facAcc=(pal,o)=>Object.assign({c:pal.enemyAccent,e:0},ACC,o||{});
const STATS=WB.actors.typeStats={};

/* RUNNER */
const RUNNER=(function(){
function buildAshlineRunner(kit){
  const {Kit,cbox,cyl,sph,tube,rigDef,DC,RUN_DEFS,T,PAL}=kit;
  const V3=THREE.Vector3,QT=THREE.Quaternion,M4=THREE.Matrix4,EU=THREE.Euler,PI=Math.PI,S=[-1,1];
  const sm=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)};
  const R=rigDef(RUN_DEFS),K=new Kit(.5,101),bi=n=>R.idx[n],B=n=>{K.b=bi(n);K.wf=null};
  const rng=T.rng(7311);

  /* ---------------- materials: c sRGB paint, r rough, m metal, w paint wear, e emissive, d panel-normal detail; j = per-part paint jitter ---- */
  const M={
    pnt:facPaint(FAC.paint,{j:.06}),                      // primary armour paint
    pnt2:facPaint(FAC.paint2,{r:.55,j:.06}),              // secondary plates / lames
    pntD:facPaint(FAC.paintD,{r:.56,w:.5,d:.9,j:.05}),    // dark painted housings
    frm:{c:FAC.frame,r:.46,m:.4,w:.2,e:0,d:.5},           // dark coated skeleton / frame
    frm2:{c:FAC.frame2,r:.5,m:.4,w:.25,e:0,d:.7},
    stl:{c:FAC.steel,r:.28,m:1,w:0,e:0,d:.15},            // machined steel (drum caps, hubs, rings)
    chr:{c:FAC.chrome,r:.1,m:1,w:0,e:0,d:0},              // chrome actuator rods
    brs:{c:FAC.brass,r:.38,m:1,w:0,e:0,d:.1},             // brass hydraulic fittings
    rub:{c:FAC.rubber,r:.86,m:0,w:0,e:0,d:.3},            // rubber pads / boots
    hose:{c:FAC.hose,r:.55,m:0,w:0,e:0,d:.1},             // hydraulic hose
    brd:{c:0x7a7981,r:.45,m:.9,w:0,e:0,d:0},              // braided steel line
    gls:{c:FAC.glass,r:.04,m:.4,w:0,e:0,d:0},
    eye:{c:PAL.enemyEye,r:.3,m:0,w:0,e:6,d:0},eyeD:{c:PAL.enemyEye,r:.3,m:0,w:0,e:1.8,d:0},
    hot:{c:0xff5a1e,r:.4,m:0,w:0,e:2.6,d:0},
    acc:facAcc(PAL),                                      // faction accent (stencil stripes)
    bld:{c:0x74747e,r:.3,m:.92,w:0,e:0,d:0},              // blade flats
    edg:{c:0xe4e4ec,r:.1,m:1,w:0,e:0,d:0},                // ground bevel
    cav:{c:FAC.cav,r:.9,m:.1,w:0,e:0,d:0}};
  const hexMul=(c,k)=>{const r=Math.min(255,((c>>16)&255)*k),g=Math.min(255,((c>>8)&255)*k),b=Math.min(255,(c&255)*k);return(r<<16)|(g<<8)|b};
  const jit=mt=>mt.j?Object.assign({},mt,{c:hexMul(mt.c,1+(rng()-.5)*2*mt.j)}):mt;

  /* ---------------- geometry helpers ---------------- */
  const cy=(rt,rb,h,s,open)=>cyl(rt,rb,h,s,open);
  // chamfered box with per-vertex "edge" flags (chamfer + corner triangles) for edge paint chipping
  function bx(w,h,d,c,o){const g=cbox(w,h,d,c,o),n=g.attributes.normal.array,cnt=n.length/3,f=new Uint8Array(cnt);
    for(let i=0;i<cnt;i++){const a=Math.max(Math.abs(n[i*3]),Math.abs(n[i*3+1]),Math.abs(n[i*3+2]));f[i]=a<.93?1:0}g.userData.edge=f;return g}
  // flat-shaded triangle soup, every triangle turned away from its reference point
  const _a=new V3(),_b=new V3(),_c=new V3(),_n=new V3(),_u=new V3();
  function tris(P,ref){const pos=new Float32Array(P.length*3);let o=0;
    for(let t=0;t<P.length;t+=3){_a.fromArray(P[t]);_b.fromArray(P[t+1]);_c.fromArray(P[t+2]);_n.subVectors(_b,_a).cross(_u.subVectors(_c,_a));if(_n.lengthSq()<1e-14)continue;
      const r=ref[t/3],cx=(_a.x+_b.x+_c.x)/3-r[0],cy2=(_a.y+_b.y+_c.y)/3-r[1],cz=(_a.z+_b.z+_c.z)/3-r[2];
      const v=(_n.x*cx+_n.y*cy2+_n.z*cz)<0?[_a,_c,_b]:[_a,_b,_c];for(const p of v){pos[o++]=p.x;pos[o++]=p.y;pos[o++]=p.z}}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos.slice(0,o),3));g.computeVertexNormals();return g}
  // loft through rings (same point count); caps optional
  function loft(rings,capA,capB){const n=rings[0].length,P=[],ref=[];
    const cen=rings.map(r=>{let x=0,y=0,z=0;for(const p of r){x+=p[0];y+=p[1];z+=p[2]}return[x/n,y/n,z/n]});
    let gx=0,gy=0,gz=0;for(const c of cen){gx+=c[0];gy+=c[1];gz+=c[2]}const G=[gx/cen.length,gy/cen.length,gz/cen.length];
    for(let i=0;i<rings.length-1;i++){const A=rings[i],Bq=rings[i+1],c=[(cen[i][0]+cen[i+1][0])/2,(cen[i][1]+cen[i+1][1])/2,(cen[i][2]+cen[i+1][2])/2];
      for(let j=0;j<n;j++){const k=(j+1)%n;P.push(A[j],Bq[j],Bq[k],A[j],Bq[k],A[k]);ref.push(c,c)}}
    const cap=(Rg)=>{for(let j=1;j<n-1;j++){P.push(Rg[0],Rg[j],Rg[j+1]);ref.push(G)}};if(capA)cap(rings[0]);if(capB)cap(rings[rings.length-1]);
    return tris(P,ref)}
  // curved armour shell: elliptical arc section around the local Y axis (x = sg*rw*k*sin a, z = -rd*k*cos a + dz; a = 0 is the
  // front), thickness t, swept through rings [y,k,dz]; flat facets read as pressed / welded plate. Edge flags on the bevels / sides.
  function shellPt(o,a,r,inn){const q=o.rings[r],W=o.rw*q[1]-(inn?o.t:0),D=o.rd*q[1]-(inn?o.t:0);return[(o.sg||1)*W*Math.sin(a),q[0],-D*Math.cos(a)+(q[2]||0)]}
  function shellG(o){const{t,a0,a1,n,rings}=o,P=[],ref=[],L=rings.length-1,A=i=>a0+(a1-a0)*i/n,pt=(a,r,i)=>shellPt(o,a,r,i);
    const mp=(a,r0,r1)=>{const p=pt(a,r0),q=pt(a,r1),pi=pt(a,r0,1),qi=pt(a,r1,1);return[(p[0]+q[0]+pi[0]+qi[0])/4,(p[1]+q[1]+pi[1]+qi[1])/4,(p[2]+q[2]+pi[2]+qi[2])/4]};
    const quad=(p,q,r,s,c)=>{P.push(p,q,r,p,r,s);ref.push(c,c)};
    for(let r=0;r<L;r++){for(let i=0;i<n;i++){const a=A(i),b=A(i+1),c=mp((a+b)/2,r,r+1);quad(pt(a,r),pt(b,r),pt(b,r+1),pt(a,r+1),c);quad(pt(a,r,1),pt(b,r,1),pt(b,r+1,1),pt(a,r+1,1),c)}
      quad(pt(a0,r),pt(a0,r+1),pt(a0,r+1,1),pt(a0,r,1),mp(A(.5),r,r+1));quad(pt(a1,r),pt(a1,r+1),pt(a1,r+1,1),pt(a1,r,1),mp(A(n-.5),r,r+1))}
    for(const[r,r2]of[[0,1],[L,L-1]])for(let i=0;i<n;i++){const a=A(i),b=A(i+1);quad(pt(a,r),pt(b,r),pt(b,r,1),pt(a,r,1),mp((a+b)/2,r,r2))}
    const g=tris(P,ref),p=g.attributes.position.array,nn=g.attributes.normal.array,cnt=p.length/3,f=new Uint8Array(cnt);
    for(let i=0;i<cnt;i+=3){const cx=(p[i*3]+p[i*3+3]+p[i*3+6])/3,cz=(p[i*3+2]+p[i*3+5]+p[i*3+8])/3,L2=Math.hypot(cx,cz)||1,nx=nn[i*3],ny=nn[i*3+1],nz=nn[i*3+2];
      const e=Math.abs(ny)>.35||Math.abs(nx*cx/L2+nz*cz/L2)<.45?1:0;f[i]=f[i+1]=f[i+2]=e}
    g.userData.edge=f;return g}
  // point + outward normal on the middle of facet fi of a shell at height y (shell placed at `at`, no rotation)
  function onShell(o,at,fi,y,off){const{a0,a1,n,rings}=o;let r=0;while(r<rings.length-2&&rings[r+1][0]<y)r++;
    const q0=rings[r],q1=rings[r+1],u=Math.min(1,Math.max(0,(y-q0[0])/(q1[0]-q0[0]))),k=q0[1]+(q1[1]-q0[1])*u,dz=(q0[2]||0)+((q1[2]||0)-(q0[2]||0))*u;
    const P2=a=>[(o.sg||1)*o.rw*k*Math.sin(a),y,-o.rd*k*Math.cos(a)+dz],a=a0+(a1-a0)*fi/n,b=a0+(a1-a0)*(fi+1)/n,pa=P2(a),pb=P2(b);
    const pos=new V3((pa[0]+pb[0])/2,y,(pa[2]+pb[2])/2),nrm=new V3(pb[2]-pa[2],0,-(pb[0]-pa[0])).normalize();if(nrm.x*pos.x+nrm.z*(pos.z-dz)<0)nrm.negate();
    // tilt with the ring slope
    const dk=(q1[1]-q0[1])/(q1[0]-q0[0]);nrm.y=-dk*Math.hypot(pos.x,pos.z-dz);nrm.normalize();
    pos.addScaledVector(nrm,off||0).add(new V3(at[0],at[1],at[2]));return{pos,nrm}}
  // rings for a shell from y0 to y1, scale k0 -> k1, z offset dz0 -> dz1, with bevelled ends
  const rg=(y0,y1,k0,k1,dz0,dz1,c,rw)=>{c=c||.012;const e=c/(rw||.08);return[[y0,k0-e,dz0||0],[y0+c,k0,dz0||0],[y1-c,k1,dz1||0],[y1,k1-e,dz1||0]]};
  // hex bolt head (axis +Y, sits on y=0), 16 triangles
  const BOLT={};function boltG(r,h){const k=r+'|'+h;if(!BOLT[k]){const ring=y=>{const a=[];for(let i=0;i<6;i++){const t=i/6*PI*2+PI/6;a.push([Math.cos(t)*r,y,Math.sin(t)*r])}return a};BOLT[k]=loft([ring(0),ring(h)],false,true)}return BOLT[k].clone()}

  /* ---------------- placement: optional local frames ---------------- */
  const _m=new M4(),_q=new QT(),_e=new EU(),_p=new V3(),_s=new V3(1,1,1),_d=new V3(),_up=new V3(0,1,0),_zf=new V3(0,0,1);
  const Fr=(x,y,z,rx,ry,rz,par)=>{const m=new M4().compose(new V3(x,y,z),new QT().setFromEuler(new EU(rx||0,ry||0,rz||0)),new V3(1,1,1));if(par)m.premultiply(par.m);return{m}};
  function put(f,geo,mt,x,y,z,rx,ry,rz,sx,sy,sz){_m.compose(_p.set(x||0,y||0,z||0),_q.setFromEuler(_e.set(rx||0,ry||0,rz||0)),_s);if(f)_m.premultiply(f.m);
    const pos=new V3(),q=new QT(),sc=new V3();_m.decompose(pos,q,sc);return K.putq(geo,jit(mt),pos,q,sx,sy,sz)}
  const P_=(geo,mt,x,y,z,rx,ry,rz)=>put(null,geo,mt,x,y,z,rx,ry,rz);
  // place a +Z-facing geometry on a surface point with normal nrm (keeps "up" roughly up)
  const _bx=new V3(),_by=new V3(),_bm=new M4();
  const onN=(geo,mt,pos,nrm,spin)=>{_bx.crossVectors(_up,nrm);if(_bx.lengthSq()<1e-6)_bx.set(1,0,0);_bx.normalize();_by.crossVectors(nrm,_bx);
    const q=new QT().setFromRotationMatrix(_bm.makeBasis(_bx,_by,nrm));if(spin)q.multiply(new QT().setFromAxisAngle(_zf,spin));return K.putq(geo,jit(mt),pos.clone(),q)};
  const decalN=(cell,w,h,mt,pos,nrm)=>{const p=onN(new THREE.PlaneGeometry(w,h),mt,pos,nrm);p.dec=cell;return p};
  // cylinder / rod between two model-space points
  function rod(a,b,r,mt,seg,open){_d.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]);const L=_d.length();_d.divideScalar(L);
    const q=new QT().setFromUnitVectors(_up,_d);return K.putq(cy(r,r,L,seg||10,open),jit(mt),new V3((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2),q)}
  // linear actuator a -> b: body, gland ring, chrome rod, clevis eyes (axis x)
  function ram(a,b,r,body,ext){const k=ext==null?.56:ext,m=[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k];
    rod(a,m,r,body||M.frm2,10);const g=[m[0]+(b[0]-a[0])*.035,m[1]+(b[1]-a[1])*.035,m[2]+(b[2]-a[2])*.035];rod(m,g,r*1.2,M.stl,10,true);rod(g,b,r*.46,M.chr,6,true);
    for(const p of[a,b])P_(cy(r*.75,r*.75,r*1.9,8),M.frm,p[0],p[1],p[2],0,0,PI/2)}
  // bolt on a face: position + outward normal (model space or frame)
  function bolt(f,x,y,z,nx,ny,nz,r){_d.set(nx,ny,nz).normalize();const q=new QT().setFromUnitVectors(_up,_d);
    _m.compose(_p.set(x,y,z),q,_s);if(f)_m.premultiply(f.m);const pos=new V3(),qq=new QT(),sc=new V3();_m.decompose(pos,qq,sc);return K.putq(boltG(r||.0075,.006),M.stl,pos,qq)}
  const boltN=(s,r)=>bolt(null,s.pos.x,s.pos.y,s.pos.z,s.nrm.x,s.nrm.y,s.nrm.z,r);
  // bolted flat armour plate with real thickness: painted plate over a slightly smaller dark backing, bolts on the outer (-z local) face
  function plate(f,w,h,t,mt,o,bolts){put(f,bx(w*.9,h*.9,t*.9,t*.3),M.frm,0,0,t*.55);const p=put(f,bx(w,h,t,Math.min(t*.42,.016),o),mt,0,0,0);
    if(bolts){const bw=w/2-Math.max(.014,w*.09),bh=h/2-Math.max(.014,h*.09);for(const[sx,sy]of bolts==='4'?[[-1,-1],[1,-1],[-1,1],[1,1]]:[[-1,1],[1,1]])bolt(f,sx*bw*(o&&o.tx&&sy>0?o.tx:1),sy*bh,-t/2-.001,0,0,-1)}return p}
  // shell placed at `at` (+ optional rotation)
  const shell=(o,mt,at,rx)=>put(null,shellG(o),mt,at[0],at[1],at[2],rx||0);
  // hose / cable along points + optional clamps
  function hose(pts,r,mt,seg,clamps){K.put(tube(pts,r,seg||8,5),jit(mt||M.hose));
    if(clamps)for(const i of clamps){const a=pts[i],b=pts[Math.min(i+1,pts.length-1)],c=pts[Math.max(i-1,0)];_d.set(b[0]-c[0],b[1]-c[1],b[2]-c[2]).normalize();
      K.putq(cy(r*1.6,r*1.6,r*2.2,8),M.frm2,new V3(a[0],a[1],a[2]),new QT().setFromUnitVectors(_up,_d))}}
  // oil / soot streak: thin tapered quad just off a surface, coloured from c0 (top) to the surface colour (bottom) in the bake
  const streaks=[];
  function streakN(pos,nrm,w,L,c0,base){const g=new THREE.PlaneGeometry(w,L),p=g.attributes.position;for(let i=0;i<p.count;i++)if(p.getY(i)<0)p.setX(i,p.getX(i)*.35);
    g.translate(0,-L/2,0);const pt=onN(g,{c:base,r:.25,m:.3,w:0,e:0,d:.4},pos.clone().addScaledVector(nrm,.0025),nrm);streaks.push({p:pt,c0});return pt}

  /* =========================================== PELVIS =========================================== */
  B('pelvis');
  P_(bx(.27,.15,.2,.03),M.frm,0,.99,0);                                   // cast hip frame
  P_(bx(.33,.05,.24,.015,{tx:.92,tz:.92}),M.frm2,0,1.085,.01);            // waist deck
  P_(cy(.078,.084,.045,16),M.stl,0,1.115,.02);P_(cy(.066,.066,.05,16),M.frm,0,1.14,.02);   // waist slew bearing
  {const f=Fr(0,.945,-.122,.16);plate(f,.19,.16,.034,M.pnt,{bx:.62},'2');put(f,bx(.05,.11,.008,.003,{bx:.6}),M.acc,0,-.01,-.02)}   // groin plate
  {const f=Fr(0,1.035,-.112,.05);plate(f,.3,.055,.03,M.pnt2,{bx:.95},null);for(const s of S)bolt(f,s*.12,0,-.016,0,0,-1)}          // hip belt plate
  for(const s of S){const x=s*.2;
    P_(cy(.072,.072,.07,16),M.frm,x,.97,0,0,0,PI/2);                       // hip actuator drum (coaxial with the thigh swing)
    P_(cy(.064,.064,.012,16),M.stl,x+s*.038,.97,0,0,0,PI/2);P_(cy(.024,.024,.02,10),M.chr,x+s*.046,.97,0,0,0,PI/2);
    for(let i=0;i<4;i++){const a=i/4*PI*2+PI/4;bolt(null,x+s*.044,.97+Math.cos(a)*.046,Math.sin(a)*.046,s,0,0,.006)}
    P_(bx(.065,.032,.17,.01,{bz:.8}),M.pnt,s*.228,1.05,0,0,0,-s*.42);       // hip drum hood
    P_(bx(.04,.1,.07,.01),M.frm2,s*.14,1.0,.1)}                            // rear hip brackets
  P_(bx(.22,.12,.1,.02),M.pntD,0,1.0,.14);                                // hydraulic pump / battery block
  for(let i=0;i<3;i++)P_(bx(.19,.008,.028,.003),M.frm,0,.96+i*.03,.2);  // pump cooling fins
  for(const s of S)P_(cy(.012,.012,.03,8),M.brs,s*.08,1.07,.17,PI/2-.4);

  /* =========================================== SPINE =========================================== */
  B('spine');
  P_(cy(.026,.026,.27,10),M.chr,0,1.245,.06);                             // exposed spinal column
  for(let i=0;i<3;i++){const y=1.165+i*.068;P_(cy(.066,.06,.03,14),M.frm,0,y,.055);P_(bx(.045,.035,.075,.01,{tz:.7}),M.frm2,0,y,.125);
  }
  for(const s of S)ram([s*.1,1.13,.02],[s*.1,1.33,.02],.019,M.frm2,.5);  // flanking spinal rams
  {const f=Fr(0,1.17,-.09,.14);plate(f,.25,.075,.034,M.pnt,{tx:1.1},null)}
  {const f=Fr(0,1.247,-.1,.05);plate(f,.28,.078,.034,M.pnt2,{tx:1.08},null)}
  for(const s of S)P_(bx(.035,.14,.13,.01),M.pntD,s*.16,1.205,.0,0,0,-s*.08);
  // cable looms down the back (blended pelvis -> chest so they bend with the torso)
  K.wf=(x,y)=>[bi('pelvis'),bi('chest'),sm(1.06,1.4,y)];
  for(const s of S){hose([[s*.05,1.03,.19],[s*.058,1.14,.155],[s*.062,1.28,.16],[s*.07,1.42,.235]],.013,M.hose,9);
    hose([[s*.085,1.05,.17],[s*.095,1.16,.14],[s*.1,1.3,.14],[s*.11,1.43,.22]],.007,M.brd,9)}
  K.wf=null;

  /* =========================================== CHEST =========================================== */
  B('chest');
  P_(bx(.34,.3,.22,.03),M.frm,0,1.5,.03);                                 // internal frame
  for(const s of S)for(let i=0;i<3;i++)P_(bx(.028,.02,.2,.006),M.frm2,s*.205,1.4+i*.058,.06);   // exposed rib frames
  // faceted breastplate (keel down the middle)
  const CH={rw:.25,rd:.18,t:.032,a0:-1.42,a1:1.42,n:8,rings:[[1.375,.8,.015],[1.4,.86,.012],[1.5,.96,0],[1.615,1.0,-.006],[1.672,.96,0],[1.692,.9,.012]]},CHat=[0,0,.04];
  shell(CH,M.pnt,CHat);
  decalN(DC.emb,.06,.06,M.pnt,onShell(CH,CHat,2,1.57,.002).pos,onShell(CH,CHat,2,1.57).nrm);
  {const a=onShell(CH,CHat,5,1.605,.003),b=onShell(CH,CHat,5,1.578,.003);onN(bx(.085,.016,.006,.002),M.acc,a.pos,a.nrm,-.35);onN(bx(.085,.016,.006,.002),M.acc,b.pos,b.nrm,-.35)}
  {const a=onShell(CH,CHat,6,1.5,.002);decalN(DC.n13,.05,.05,M.pnt,a.pos,a.nrm)}
  for(const fi of[1,3,4,6])boltN(onShell(CH,CHat,fi,1.655,0),.006);
  for(const fi of[0,7])boltN(onShell(CH,CHat,fi,1.45,0),.006);
  // sternum heat vent: glowing core behind dark louvres
  P_(bx(.09,.13,.05,.012),M.frm2,0,1.43,-.135);P_(bx(.06,.09,.006,.002),M.hot,0,1.43,-.158);
  for(let i=0;i<4;i++)P_(bx(.075,.007,.016,.002),M.frm,0,1.396+i*.022,-.163,-.5);
  P_(bx(.44,.06,.3,.02,{tx:.82,tz:.9}),M.pnt2,0,1.705,.03);               // collar deck
  for(const s of S)P_(bx(.06,.11,.18,.018,{tx:.7,tz:.8}),M.pnt,s*.1,1.765,.03,0,0,s*.25);   // neck guards
  // back power pack: hatch, heat sinks, exhausts, coolant lines
  {const f=Fr(0,1.51,.21);put(f,bx(.38,.32,.15,.03,{tx:.9}),M.pntD,0,0,0);
    put(f,bx(.16,.11,.012,.004),M.pnt,.0,.05,.079);put(f,bx(.05,.012,.012,.003),M.stl,0,.0,.089);
    for(const[sx,sy]of[[-1,-1],[1,-1],[-1,1],[1,1]])bolt(f,sx*.07,.05+sy*.045,.085,0,0,1,.006);
    for(let i=0;i<5;i++)put(f,bx(.3,.009,.05,.003),M.frm,0,-.135+i*.024,.09);
    const d=put(f,new THREE.PlaneGeometry(.085,.085),M.pnt,-.115,.08,.0785);d.dec=DC.n07;
    const d2=put(f,new THREE.PlaneGeometry(.085,.085),M.pnt,.12,.08,.0785);d2.dec=DC.serial}
  for(const s of S){const x=s*.12;streakN(new V3(x,1.64,.286),new V3(0,0,1),.05,.15,0x15110e,M.pntD.c);
    P_(cy(.033,.04,.08,12),M.frm,x,1.69,.285,-.55);P_(cy(.026,.026,.012,12),M.hot,x,1.715,.305,-.55);P_(cy(.04,.04,.012,12),M.stl,x,1.663,.27,-.55)}
  for(const s of S){hose([[s*.16,1.61,.285],[s*.21,1.67,.21],[s*.25,1.68,.1],[s*.26,1.645,.04]],.011,M.hose,8,[1]);
    P_(bx(.08,.12,.14,.02),M.frm,s*.2,1.6,.03)}                           // shoulder sockets

  /* =========================================== NECK / HEAD =========================================== */
  B('neck');P_(cy(.045,.052,.12,12),M.frm,0,1.76,-.01);P_(cy(.068,.068,.02,14),M.stl,0,1.722,-.01);
  for(const s of S)rod([s*.05,1.72,.03],[s*.04,1.81,.0],.008,M.chr,6);
  K.wf=(x,y)=>[bi('chest'),bi('head'),sm(1.67,1.82,y)];
  for(const s of S)hose([[s*.065,1.66,-.1],[s*.065,1.73,-.11],[s*.05,1.79,-.095],[s*.045,1.82,-.08]],.013,M.hose,8);
  hose([[0,1.66,.12],[0,1.74,.13],[0,1.82,.12],[0,1.86,.1]],.011,M.brd,8);
  K.wf=null;
  B('head');
  P_(bx(.24,.18,.3,.036,{tx:.86,tz:.88,fy:.78,fx:.84}),M.pnt,0,1.9,-.02);           // armoured sensor housing
  P_(bx(.27,.045,.13,.014,{bz:.75}),M.pnt2,0,1.958,-.135,.26);P_(bx(.24,.02,.11,.006),M.frm,0,1.934,-.13,.26);   // brow hood
  P_(bx(.19,.06,.04,.012,{fx:.9}),M.gls,0,1.885,-.17);                           // sensor glass
  P_(bx(.15,.016,.01,.003),M.eye,0,1.888,-.191);                                 // optic slit
  for(const s of S){P_(cy(.019,.019,.012,14),M.stl,s*.058,1.888,-.188,PI/2);P_(cy(.013,.013,.01,12),M.eye,s*.058,1.888,-.195,PI/2)}
  for(const s of S){const f=Fr(s*.13,1.868,-.07,0,s*.14,0);put(f,bx(.034,.125,.2,.011,{tz:.85,fy:.8}),M.pnt2,0,0,0);     // cheek armour with vent slots
    for(let i=0;i<3;i++)put(f,bx(.006,.06,.012,.002),M.cav,s*.018,-.005,-.03+i*.028);bolt(f,s*.018,.045,-.075,s,0,0,.005)}
  P_(bx(.16,.05,.11,.015,{bx:.62,fy:.75}),M.pnt2,0,1.822,-.118,-.22);P_(bx(.12,.03,.08,.01),M.frm,0,1.8,-.1,-.22);   // armoured jaw + intake under it
  // asymmetric side sensors: camera block (left), ear pod + antenna mast (right)
  P_(bx(.05,.055,.08,.012),M.frm2,-.162,1.915,-.03);P_(cy(.016,.016,.012,10),M.stl,-.162,1.915,-.072,PI/2);P_(cy(.012,.012,.01,10),M.gls,-.162,1.915,-.078,PI/2);
  P_(cy(.038,.038,.045,12),M.frm2,.145,1.905,.03,0,0,PI/2);P_(cy(.03,.03,.008,10),M.stl,.169,1.905,.03,0,0,PI/2);
  P_(bx(.026,.035,.2,.008,{tz:.5,oz:.04}),M.pnt2,0,1.995,-.03);                   // crest fin
  P_(cy(.038,.043,.034,12),M.frm,0,1.995,.075);P_(cy(.034,.034,.012,12,true),M.gls,0,2.017,.075);P_(cy(.038,.038,.008,12),M.frm2,0,2.027,.075);  // lidar puck
  P_(cy(.004,.006,.19,5),M.stl,.17,1.99,.06,-.25,0,-.12);P_(cy(.009,.009,.025,6),M.frm,.165,1.92,.05);   // whip antenna on the ear pod
  P_(bx(.15,.1,.07,.015),M.frm,0,1.865,.12);for(const s of S)P_(cy(.012,.012,.03,8),M.brs,s*.045,1.86,.16,PI/2);   // rear junction box

  /* =========================================== ARMS =========================================== */
  for(const s of S){const sd=s<0?'_l':'_r';
    B('clav'+sd);
    P_(cy(.072,.072,.1,16),M.frm,s*.235,1.6,.03,0,0,PI/2);P_(cy(.06,.06,.012,16),M.stl,s*.185,1.6,.03,0,0,PI/2);
    // pauldron: curved shell swept front -> back over the shoulder drum, a top lame, an accent edge and a sensor lamp
    shell({rw:.165,rd:.13,t:.03,a0:-.4,a1:2.05,n:7,sg:s,rings:rg(-.17,.16,.9,1.0,0,0,.014,.165)},M.pnt,[s*.3,1.585,.03],PI/2);
    shell({rw:.155,rd:.115,t:.02,a0:-.25,a1:1.2,n:4,sg:s,rings:rg(-.16,.07,.95,1.0,-.022,-.022,.01,.155)},M.pnt2,[s*.3,1.585,.03],PI/2);
    P_(bx(.1,.012,.008,.002),M.acc,s*.33,1.674,-.143,0,0,-s*.2);P_(bx(.13,.085,.23,.02),M.frm,s*.36,1.618,.03);P_(bx(.05,.06,.012,.004),M.frm2,s*.39,1.61,.152);
    P_(bx(.03,.013,.01,.003),M.eye,s*.395,1.638,-.143,0,0,-s*.95);
    for(const z of[-.1,.0,.1])bolt(null,s*.3+s*.164*Math.sin(1.45),1.585+.13*Math.cos(1.45),.03+z,s*Math.sin(1.45),Math.cos(1.45)*.8,0,.006);
    B('uarm'+sd);
    P_(sph(.062,14,10),M.frm2,s*.29,1.6,.03);
    P_(bx(.06,.24,.06,.012),M.frm,s*.31,1.45,.03);
    shell({rw:.068,rd:.07,t:.018,a0:.45,a1:3.1,n:6,sg:s,rings:rg(1.36,1.545,.88,1.0,0,0,.012,.07)},M.pnt,[s*.322,0,.03]);
    ram([s*.3,1.56,-.035],[s*.322,1.33,-.04],.018,M.frm2,.55);
    hose([[s*.29,1.6,.095],[s*.33,1.48,.1],[s*.335,1.34,.085]],.008,M.hose,7,[1]);
    P_(cy(.05,.05,.1,14),M.frm,s*.33,1.3,.03,0,0,PI/2);P_(cy(.04,.04,.106,12),M.stl,s*.33,1.3,.03,0,0,PI/2);
    B('farm'+sd);
    P_(bx(.07,.07,.06,.015),M.pnt2,s*.33,1.31,.088);
    if(s<0){const o={rw:.064,rd:.07,t:.016,a0:-2.6,a1:2.6,n:8,sg:s,rings:rg(1.06,1.265,.82,1.0,0,0,.012,.065)};shell(o,M.pnt,[s*.34,0,.03]);
      shell({rw:.066,rd:.072,t:.01,a0:-2.6,a1:2.6,n:8,sg:s,rings:[[1.225,.995,0],[1.245,1.0,0]]},M.acc,[s*.34,0,.03])}
    else{const o={rw:.082,rd:.088,t:.02,a0:-2.7,a1:2.7,n:8,sg:s,rings:rg(1.04,1.28,.85,1.0,0,0,.014,.085)};shell(o,M.pnt,[s*.345,0,.03]);
      shell({rw:.084,rd:.09,t:.01,a0:-2.7,a1:2.7,n:8,sg:s,rings:[[1.235,.995,0],[1.257,1.0,0]]},M.acc,[s*.345,0,.03]);
      const d=onShell(o,[s*.345,0,.03],4,1.14,.002);decalN(DC.warn,.04,.04,M.pnt,d.pos,d.nrm);
      P_(bx(.045,.24,.095,.012),M.frm,s*.445,1.16,.03);                   // blade rail
      for(let i=0;i<4;i++)P_(bx(.008,.012,.07,.002),M.frm2,s*.469,1.09+i*.035,.03);P_(bx(.004,.13,.055,.001),M.hot,s*.465,1.142,.03);
      for(const z of[-.008,.068])bolt(null,s*.468,1.25,z,s,0,0,.006)}
    ram([s*.33,1.26,-.04],[s*.345,1.07,-.035],.014,M.frm2,.5);
    P_(cy(.036,.036,.035,12),M.stl,s*.35,1.045,.02);
    B('hand'+sd);
    P_(bx(.07,.075,.05,.012),M.frm,s*.352,.972,.02);P_(bx(.012,.065,.055,.004),M.pnt2,s*.392,.975,.02);
    const curl=s<0?.45:1.1;
    for(let k=0;k<3;k++){const z=.02+(k-1)*.022,f1=Fr(s*.352,.935,z,curl*.45),f2=Fr(0,-.038,0,curl*.6,0,0,f1);
      put(f1,cy(.011,.011,.022,6,true),M.stl,0,0,0,0,0,PI/2);put(f1,bx(.019,.038,.019,.005),M.frm2,0,-.019,0);put(f2,bx(.017,.04,.017,.004),M.frm,0,-.02,-.001)}
    {const f=Fr(s*.33,.955,-.012,.55,0,s*.35);put(f,bx(.019,.04,.02,.005),M.frm2,0,-.02,0);put(f,bx(.017,.03,.018,.004),M.frm,0,-.05,-.004,.3)}}
  // forearm blade (right): ground blade with spine, polished bevel and heated edge
  B('blade');
  {const st=[[1.175,-.014,.05],[1.12,-.016,.068],[.82,-.017,.076],[.64,-.014,.074],[.52,-.008,.056],[.44,-.001,.028],[.395,.006,.008]];   // [y, spine z, edge z]
    const ring=(y,zs,ze,tk)=>{const zm=zs+(ze-zs)*.6;return[[-tk,y,zs],[tk,y,zs],[tk,y,zm],[.0008,y,ze],[-.0008,y,ze],[-tk,y,zm]]};
    const rs=st.map((q,i)=>ring(q[0],q[1],q[2],i===st.length-1?.0006:.0062*(1-i/st.length*.35)));
    const Pb=[],Rb=[],Pe=[],Re=[];
    for(let i=0;i<rs.length-1;i++){const A=rs[i],C=rs[i+1],c=[0,(st[i][0]+st[i+1][0])/2,(st[i][1]+st[i][2]+st[i+1][1]+st[i+1][2])/4];
      for(let j=0;j<6;j++){const k=(j+1)%6,isBev=(j===2||j===4||j===3),D=isBev?Pe:Pb,Rr=isBev?Re:Rb;D.push(A[j],C[j],C[k],A[j],C[k],A[k]);Rr.push(c,c)}}
    {const A=rs[0],c=[0,1.0,.03];for(let j=1;j<5;j++){Pb.push(A[0],A[j],A[j+1]);Rb.push(c)}}
    const gb=tris(Pb,Rb),ge=tris(Pe,Re);gb.translate(.44,0,.025);ge.translate(.44,0,.025);K.put(gb,M.bld);K.put(ge,M.edg);
    // heated edge filament
    const hr=[];for(let i=1;i<st.length-1;i++){const y=st[i][0],ze=st[i][2]+.025;hr.push([[0,y,ze+.0022],[.0016,y,ze-.002],[0,y,ze-.0055],[-.0016,y,ze-.002]].map(p=>[p[0]+.44,p[1],p[2]]))}
    K.put(loft(hr,true,true),M.hot);
    for(const sx of[-1,1])P_(bx(.0015,.3,.011,.0005),M.frm,.44+sx*.0058,.95,.021);   // fullers
    P_(bx(.03,.13,.075,.01),M.frm,.44,1.115,.03);P_(cy(.012,.012,.04,10),M.chr,.44,1.15,.03,0,0,PI/2);   // tang clamp + hinge pin
    for(const z of[.0,.06])bolt(null,.456,1.09,z,1,0,0,.005)}

  /* =========================================== LEGS =========================================== */
  for(const s of S){const sd=s<0?'_l':'_r',x=s*.135;
    B('thigh'+sd);
    P_(cy(.058,.058,.075,14),M.frm2,s*.13,.97,0,0,0,PI/2);
    P_(bx(.07,.36,.08,.014),M.frm,x,.76,.005);
    const TH={rw:.1,rd:.098,t:.022,a0:-.6,a1:2.0,n:7,sg:s,rings:[[.575,.76,-.004],[.59,.82,-.006],[.7,.97,-.01],[.815,1.0,-.006],[.875,.95,0],[.89,.89,0]]},THat=[x,0,.005];
    shell(TH,M.pnt,THat);
    shell({rw:.108,rd:.106,t:.016,a0:-.75,a1:.95,n:5,sg:s,rings:rg(.6,.715,.82,.93,-.006,-.01,.01,.108)},M.pnt2,THat);   // knee lame
    {const a=onShell(TH,THat,5,.84,.002);decalN(DC.haz,.09,.045,M.pnt,a.pos,a.nrm);const b=onShell(TH,THat,5,.75,.002);decalN(DC.text,.07,.07,M.pnt,b.pos,b.nrm);
      const c=onShell(TH,THat,1,.86,0);boltN(c,.006);const c2=onShell(TH,THat,3,.86,0);boltN(c2,.006);
      const st=onShell(TH,THat,4,.83,0);streakN(st.pos,st.nrm,.026,.16,0x100d0b,M.pnt.c);const ac=onShell(TH,THat,3,.73,.002);onN(bx(.02,.15,.005,.002),M.acc,ac.pos,ac.nrm)}
    ram([x,.92,.075],[x,.6,.065],.024,M.frm2,.55);
    hose([[x-s*.04,.93,.06],[x-s*.05,.75,.06],[x-s*.045,.58,.05]],.008,M.hose,7,[1]);
    B('shin'+sd);
    P_(cy(.056,.056,.105,14),M.frm,x,.53,-.01,0,0,PI/2);for(const k of S)P_(cy(.04,.04,.008,12),M.stl,x+k*.056,.53,-.01,0,0,PI/2);
    {const f=Fr(x,.555,-.078,-.2);plate(f,.11,.12,.04,M.pnt2,{tx:.7},'2')}
    P_(bx(.065,.38,.07,.014),M.frm,x,.31,0);
    const SH={rw:.078,rd:.09,t:.02,a0:-1.35,a1:1.35,n:8,sg:s,rings:[[.15,.74,0],[.165,.8,0],[.3,.95,-.004],[.44,1.0,-.006],[.462,.94,0],[.472,.88,0]]},SHat=[x,0,-.012];
    shell(SH,M.pnt,SHat);
    {const a=onShell(SH,SHat,6,.3,.002);onN(bx(.024,.22,.005,.002),M.acc,a.pos,a.nrm);
      const b=onShell(SH,SHat,3,.4,0),b2=onShell(SH,SHat,4,.4,0);boltN(b,.006);boltN(b2,.006);
      const st=onShell(SH,SHat,5,.45,0);streakN(st.pos,st.nrm,.024,.14,0x100d0b,M.pnt.c)}
    shell({rw:.07,rd:.078,t:.018,a0:2.05,a1:4.23,n:5,sg:s,rings:rg(.25,.46,.8,1.0,0,0,.012,.072)},M.pntD,[x,0,.012]);   // calf housing
    ram([x,.3,.106],[x,.13,.058],.014,M.frm2,.45);
    B('foot'+sd);
    P_(cy(.044,.044,.115,14),M.frm,x,.1,0,0,0,PI/2);for(const k of S)P_(cy(.03,.03,.008,12),M.stl,x+k*.06,.1,0,0,0,PI/2);
    for(const k of S)P_(bx(.014,.09,.08,.004),M.frm2,x+k*.066,.075,0);
    P_(bx(.12,.06,.2,.018,{tx:.85}),M.frm,x,.045,-.03);
    P_(bx(.115,.04,.15,.014,{tz:.85}),M.pnt,x,.083,-.075,.16);
    P_(bx(.125,.045,.09,.014,{fy:.6}),M.pnt2,x,.03,-.168);
    P_(bx(.07,.06,.08,.014,{bz:.6}),M.frm2,x,.045,.09);
    P_(bx(.13,.02,.13,.005),M.rub,x,.01,-.13);P_(bx(.1,.02,.08,.005),M.rub,x,.01,.06)}

  /* ---------------- bake: vertex ranges per part (edges, streaks) before Kit.build disposes the parts ---------------- */
  let off=0;const edges=[],strk=[];for(const p of K.parts){const c=p.g.attributes.position.count;if(p.g.userData.edge)edges.push([off,p.g.userData.edge]);
    for(const q of streaks)if(q.p===p)strk.push([off,c,q]);off+=c}
  R.geo=K.build();
  // battle wear: per-vertex paint / roughness / wear from bind-pose position and normal
  {const g=R.geo,Pp=g.attributes.position.array,N=g.attributes.normal.array,C=g.attributes.color.array,PB=g.attributes.aPbr.array,n=Pp.length/3;
    const lin=h=>{const c=new THREE.Color(h).convertSRGBToLinear();return[c.r,c.g,c.b]},DUST=lin(FAC.dust),MUD=lin(FAC.mudD),SOOT=lin(FAC.soot);
    const mix=(i,c,k)=>{const j=i*3;C[j]+=(c[0]-C[j])*k;C[j+1]+=(c[1]-C[j+1])*k;C[j+2]+=(c[2]-C[j+2])*k};
    for(let i=0;i<n;i++){if(PB[i*4+3]>0)continue;const y=Pp[i*3+1],ny=N[i*3+1];
      const gr=1-sm(.05,.75,y);if(gr>0){mix(i,DUST,gr*.3);PB[i*4]=Math.min(1,PB[i*4]+gr*.2)}             // dust / grime toward the feet
      if(y<.13){const k=1-sm(.02,.13,y);mix(i,MUD,k*.55);PB[i*4]=Math.min(1,PB[i*4]+k*.3);PB[i*4+2]*=1-k*.6}   // mud on the feet
      if(ny>.55)mix(i,DUST,.12*(ny-.55)/.45);                                              // settled dust on top faces
      if(ny<-.5){C[i*3]*=.8;C[i*3+1]*=.8;C[i*3+2]*=.8}                                     // under-faces darker
      const dz=Pp[i*3+2]-.315;if(dz>-.16&&y>1.55){for(const ex of[-.12,.12]){const dx=Pp[i*3]-ex,dy=y-1.715,d2=dx*dx+dy*dy+dz*dz;if(d2<.0256){const k=(1-Math.sqrt(d2)/.16)*.75;mix(i,SOOT,k);PB[i*4]=Math.min(1,PB[i*4]+k*.3)}}}}   // soot over the exhausts
    for(const[o,f]of edges)for(let j=0;j<f.length;j++)if(f[j]){const i=o+j;if(PB[i*4+3]>0)continue;PB[i*4+2]=Math.min(1.6,PB[i*4+2]*2.2+.15)}   // chipped paint on bevels
    for(const[o,c,q]of strk){let y0=1e9,y1=-1e9;for(let j=0;j<c;j++){const y=Pp[(o+j)*3+1];y0=Math.min(y0,y);y1=Math.max(y1,y)}
      const top=lin(q.c0);for(let j=0;j<c;j++){const i=o+j,k=sm(y0,y1,Pp[i*3+1]);mix(i,top,k*.9);PB[i*4]=.55-.35*k}}
    g.attributes.color.needsUpdate=g.attributes.aPbr.needsUpdate=true}
  R.rim=0x3a1a14;
  // glow sprites: [bone, x,y,z, colour, size, tag, min px]
  R.glow=[['head',-.058,1.888,-.205,PAL.enemyEye,.08,'eye'],['head',.058,1.888,-.205,PAL.enemyEye,.08,'eye'],['head',0,1.888,-.2,0xff3a1a,.15,'eye',4],
    ['clav_l',-.395,1.638,-.153,PAL.enemyEye,.04,'eye'],['clav_r',.395,1.638,-.153,PAL.enemyEye,.04,'eye'],['chest',0,1.43,-.165,0xff6a2a,.08,'hot'],
    ['chest',-.12,1.72,.315,0xff6a2a,.06,'hot'],['chest',.12,1.72,.315,0xff6a2a,.06,'hot']];
  return R}

return buildAshlineRunner})();

/* DRONE */
const DRONE=(function(){
// triangle soup [p,q,r,hint] -> flat-shaded BufferGeometry; each triangle is turned so its normal agrees with hint
function soup(tris){const n=tris.length,pos=new Float32Array(n*9),nor=new Float32Array(n*9),c=new V3(),a=new V3(),b=new V3();
  for(let i=0;i<n;i++){let[p,q,r,h]=tris[i];a.set(q.x-p.x,q.y-p.y,q.z-p.z);b.set(r.x-p.x,r.y-p.y,r.z-p.z);c.crossVectors(a,b).normalize();
    if(c.dot(h)<0){const t=q;q=r;r=t;c.negate()}
    [p,q,r].forEach((v,k)=>{const o=i*9+k*3;pos[o]=v.x;pos[o+1]=v.y;pos[o+2]=v.z;nor[o]=c.x;nor[o+1]=c.y;nor[o+2]=c.z})}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));return g}
const quad=(T,a,b,c,d,h)=>{T.push([a,b,c,h],[a,c,d,h])};

/* hull: hexagonal sections [z, top half-width, top y, chine half-width, chine y, belly half-width, belly y]; narrow at the
   trunnion stations (z = +-.56) where the ducts sit, a wide "thorax" between them. Facets k: 0 right shoulder, 1 right flank,
   2 belly, 3 left flank, 4 left shoulder, 5 top deck */
const HS=[[-.66,.05,.03,.08,-.03,.05,-.09],[-.6,.09,.08,.15,-.01,.1,-.13],[-.48,.13,.14,.2,.0,.15,-.165],[-.3,.16,.185,.3,.015,.19,-.18],
  [-.08,.17,.2,.36,.02,.21,-.185],[.14,.17,.2,.35,.02,.21,-.185],[.32,.15,.18,.27,.015,.18,-.17],[.5,.12,.14,.19,.0,.14,-.15],[.64,.08,.09,.12,-.01,.09,-.11]];
function secAt(z){let i=0;while(i<HS.length-2&&HS[i+1][0]<z)i++;const a=HS[i],b=HS[i+1],t=Math.min(1,Math.max(0,(z-a[0])/(b[0]-a[0])));return a.map((v,k)=>v+(b[k]-v)*t)}
function ringAt(z){const[,wt,yt,wm,yc,wb,yb]=secAt(z);return[[wt,yt],[wm,yc],[wb,yb],[-wb,yb],[-wm,yc],[-wt,yt]]}
function hp(k,u,z){const r=ringAt(z),a=r[k],b=r[(k+1)%6];return new V3(a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u,z)}
// point on facet k + true outward normal n, across-facet unit e (toward u+), along-hull unit t
function onHull(k,u,z){const p=hp(k,u,z),e=hp(k,Math.min(1,u+.01),z).sub(hp(k,Math.max(0,u-.01),z)).normalize(),t=hp(k,u,z+.01).sub(hp(k,u,z-.01)).normalize(),
  n=new V3().crossVectors(e,t).normalize(),s=secAt(z),cy=(s[2]+s[6])/2;if(n.x*p.x+n.y*(p.y-cy)<0)n.negate();return{p,n,e,t}}
function hullGeo(){const R=HS.map(s=>ringAt(s[0]).map(q=>new V3(q[0],q[1],s[0]))),T=[];
  for(let i=0;i+1<R.length;i++){const cy=(HS[i][2]+HS[i][6])/2;for(let k=0;k<6;k++){const a=R[i][k],b=R[i][(k+1)%6],c=R[i+1][(k+1)%6],d=R[i+1][k];
    quad(T,a,b,c,d,new V3((a.x+c.x)/2,(a.y+c.y)/2-cy,0))}}
  for(const[i,h]of[[0,new V3(0,0,-1)],[R.length-1,new V3(0,0,1)]]){const s=HS[i],cc=new V3(0,(s[2]+s[6])/2,s[0]);for(let k=0;k<6;k++)T.push([cc,R[i][k],R[i][(k+1)%6],h])}
  return soup(T)}
// conforming armour plate on facet k between u0..u1 and z0..z1: thickness th, bevelled top edges (bev)
function panelGeo(k,u0,u1,z0,z1,th,bev){const zs=[z0];for(const s of HS)if(s[0]>z0+.01&&s[0]<z1-.01)zs.push(s[0]);zs.push(z1);
  const I0=[],I1=[],O0=[],O1=[],N=[],E=[];
  for(const z of zs){const A=onHull(k,u0,z),Bq=onHull(k,u1,z),w=A.p.distanceTo(Bq.p),iu=Math.min(.4,bev/w)*(u1-u0),zo=Math.min(z1-bev,Math.max(z0+bev,z));
    I0.push(A.p.clone().addScaledVector(A.n,.002));I1.push(Bq.p.clone().addScaledVector(Bq.n,.002));
    const C=onHull(k,u0+iu,zo),D=onHull(k,u1-iu,zo);O0.push(C.p.addScaledVector(C.n,th));O1.push(D.p.addScaledVector(D.n,th));N.push(A.n);E.push(A.e)}
  const T=[],m=zs.length;
  for(let i=0;i+1<m;i++){const n=N[i],e=E[i];quad(T,O0[i],O1[i],O1[i+1],O0[i+1],n);quad(T,I0[i],I1[i],I1[i+1],I0[i+1],n.clone().negate());
    quad(T,I0[i],O0[i],O0[i+1],I0[i+1],e.clone().negate().addScaledVector(n,.3));quad(T,I1[i],O1[i],O1[i+1],I1[i+1],e.clone().addScaledVector(n,.3))}
  quad(T,I0[0],I1[0],O1[0],O0[0],new V3(0,0,-1));quad(T,I0[m-1],I1[m-1],O1[m-1],O0[m-1],new V3(0,0,1));
  return soup(T)}
// basis quaternion: local x -> X, local y -> Y, local z -> X x Y
const qBasis=(X,Y)=>{const x=X.clone().normalize(),z=new V3().crossVectors(x,Y).normalize(),y=new V3().crossVectors(z,x);return new QT().setFromRotationMatrix(new M4().makeBasis(x,y,z))};

function buildWasp(kit){
  const{Kit,cbox,cyl,sph,tube,lathe,rigDef,DC,DRN_DEFS,DRN_DUCT,EPAL}=kit;
  const R=rigDef(DRN_DEFS),K=new Kit(.45,202),B=n=>{K.b=R.idx[n]},rng=kit.T.rng(4711);
  // material presets (c sRGB paint, r rough, m metal, w paint wear, e emissive, d panel-normal strength) + v: per-part paint drift
  const M={
    pnt:facPaint(FAC.paint,{r:.54,v:1}),                // armour paint over alloy (wears to bare metal on edges)
    pn2:facPaint(FAC.paint2,{r:.56,v:1}),               // replacement panels
    cfk:{c:0x2a2930,r:.3,m:.05,w:.12,e:0,d:.35,v:1},     // clear-coated carbon composite
    cfm:{c:FAC.frame,r:.68,m:.02,w:.2,e:0,d:.55,v:1},    // matte composite
    aly:{c:FAC.steel,r:.32,m:1,w:0,e:0,d:.1},            // machined alloy
    stl:{c:0xc2bec9,r:.24,m:1,w:0,e:0,d:.08},            // fasteners / bright steel
    gun:{c:0x3d3b43,r:.38,m:.9,w:.35,e:0,d:.3},          // parkerised gun steel
    brn:{c:0x2a2321,r:.68,m:.65,w:0,e:0,d:.2},           // heat-scorched steel (muzzles, exhaust)
    rub:{c:FAC.rubber,r:.86,m:0,w:0,e:0,d:.3},           // rubber boots, seals, harness
    rad:{c:0x7c7985,r:.62,m:0,w:.35,e:0,d:.25},          // radome / sensor ball
    acc:facAcc(kit.PAL),                                 // unit accent (enemy red-orange)
    gls:{c:FAC.glass,r:.04,m:.3,w:0,e:0,d:0},            // optical windows
    cav:{c:FAC.cav,r:.9,m:.1,w:0,e:0,d:0},               // deep recesses / vents
    hot:{c:0xff6a2a,r:.5,m:0,w:0,e:1.1,d:0},              // exhaust heat glow
    eye:{c:EPAL.eye,r:.3,m:0,w:0,e:6,d:0},eyD:{c:EPAL.eye,r:.3,m:0,w:0,e:1.6,d:0},nav:{c:0xff3a22,r:.3,m:0,w:0,e:3.2,d:0}};
  const P=(g,mt,x,y,z,rx,ry,rz,sx,sy,sz)=>K.put(g,mt,x,y,z,rx,ry,rz,sx,sy,sz);
  const PQ=(g,mt,p,q)=>K.putq(g,mt,p,q),bx=(w,h,d)=>new THREE.BoxGeometry(w,h,d);
  const bolt=(x,y,z,rx,ry,rz,r)=>P(cyl(r||.008,r||.008,.008,5),M.stl,x,y,z,rx,ry,rz);
  const rod=(a,b,r,mt,seg)=>{const d=new V3(b[0]-a[0],b[1]-a[1],b[2]-a[2]),L=d.length(),q=new QT().setFromUnitVectors(new V3(0,1,0),d.normalize());
    return PQ(cyl(r,r,L,seg||6),mt,new V3((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2),q)};
  // hull-attached helpers: armour panel, decal, and an oriented part sitting on facet k (local y = facet normal)
  const panel=(k,u0,u1,z0,z1,mt,th,bev,bolts)=>{const pp=P(panelGeo(k,u0,u1,z0,z1,th||.014,bev==null?.006:bev),mt,0,0,0);
    if(bolts)for(const[u,z]of[[u0,z0],[u1,z0],[u0,z1],[u1,z1]]){const uu=u+(u===u0?1:-1)*.12*(u1-u0),zz=z+(z===z0?1:-1)*.022,h=onHull(k,uu,zz);
      PQ(cyl(.0065,.0065,.006,5),M.stl,h.p.addScaledVector(h.n,(th||.014)+.002),qBasis(h.e,h.n))}return pp};
  const onF=(g,mt,k,u,z,off,spin)=>{const h=onHull(k,u,z);let X=h.e;if(spin)X=X.clone().applyAxisAngle(h.n,spin);return PQ(g,mt,h.p.addScaledVector(h.n,off),qBasis(X,h.n))};
  const decal=(cell,s,k,u,z,off,mt,upZ,host)=>{const h=onHull(k,u,z);let up=upZ?new V3(0,0,-1):new V3(0,1,0);up.addScaledVector(h.n,-up.dot(h.n)).normalize();
    const X=new V3().crossVectors(up,h.n);const p=PQ(new THREE.PlaneGeometry(s,s),mt,h.p.addScaledVector(h.n,off),qBasis(X,up));p.dec=cell;p.host=host;return p};
  const S=[-1,1];

  /* ---------------- hull (body bone) ---------------- */
  B('body');
  P(hullGeo(),M.cfk,0,0,0);
  // top deck: nose cap, forward avionics hatch, centre deck, rear power deck (with seams between panels)
  panel(5,.12,.88,-.6,-.49,M.pn2,.012,.005);
  const hatch=panel(5,.1,.9,-.47,-.31,M.pnt,.014,.006,true);
  panel(5,.06,.94,-.29,.08,M.pnt,.016,.007);
  const rdeck=panel(5,.08,.92,.1,.31,M.pn2,.014,.006,true);
  // shoulders (upper facets) and flanks (lower facets): two panels per side with a seam, belly panels
  for(const[k,f]of[[0,1],[4,3]]){
    panel(k,.06,.86,-.5,-.31,M.pn2,.014,.006);const sf=panel(k,.04,.88,-.29,.05,M.pnt,.016,.007,true),sa=panel(k,.04,.88,.07,.33,M.pnt,.016,.007,true);panel(k,.08,.82,.35,.52,M.pn2,.012,.005);
    decal(DC.emb,.1,k,.5,.2,.0175,M.pnt,false,sa);decal(DC.serial,.09,k,.46,-.2,.0175,M.pnt,false,sf);
    panel(f,.1,.9,-.46,-.3,M.pnt,.012,.005);panel(f,.12,.9,.18,.46,M.pnt,.012,.005);
    // ESC heat sink on the mid flank: dark backing + alloy fins
    panel(f,.1,.9,-.27,.15,M.cfm,.008,.003);
    for(let j=0;j<9;j++)onF(bx(.16,.026,.007),M.aly,f,.55,-.24+j*.045,.017);
    // cable run under the chine: power + data harness to the rear stations, held by P-clamps
    for(const[u,r,o,mt]of[[.06,.009,.014,M.rub],[.105,.006,.011,M.gun]]){const pts=[-.47,-.32,-.12,.08,.28,.46].map(z=>{const h=onHull(f,u,z);return h.p.addScaledVector(h.n,o).toArray()});
      K.put(tube(pts,r,14,5),mt)}
    for(const z of[-.38,-.29,.2,.36])onF(cbox(.075,.012,.016,.004),M.aly,f,.085,z,.018);
    // chine rub strip (bare alloy edge that takes the knocks)
    panel(k,.93,1,-.44,.44,M.acc,.007,.002)}
  panel(2,.12,.88,-.6,-.45,M.pn2,.012,.005);panel(2,.1,.9,-.06,.36,M.pnt,.014,.006);panel(2,.12,.88,.38,.56,M.pn2,.012,.005);
  // nose: sensor window on the front slope, pitot probe, cheek cameras
  onF(cbox(.11,.012,.07,.004),M.gls,5,.5,-.635,.004);onF(bx(.08,.004,.014),M.eyD,5,.5,-.628,.0095);
  rod([0,-.03,-.655],[0,-.03,-.8],.0055,M.stl);P(cyl(.013,.013,.05,8),M.aly,0,-.03,-.675,PI/2);
  for(const s of S){const h=onHull(s>0?1:3,.1,-.5),dir=h.n.clone().add(new V3(0,0,-1.3)).normalize(),q=new QT().setFromUnitVectors(new V3(0,1,0),dir);
    PQ(cyl(.022,.026,.045,10),M.gun,h.p.clone().addScaledVector(dir,.012),q);PQ(cyl(.016,.016,.006,10),M.gls,h.p.clone().addScaledVector(dir,.036),q)}
  // forward hatch hardware: latches + hinge; avionics stencil
  for(const s of S)for(const z of[-.45,-.33])onF(cbox(.024,.01,.016,.003),M.aly,5,.5+s*.3,z,.017);
  onF(cyl(.007,.007,.2,6).rotateZ(PI/2),M.aly,5,.5,-.315,.016);
  decal(DC.text,.1,5,.5,-.39,.0155,M.pnt,true,hatch);
  // dorsal spine: datalink fairing, SATCOM radome, GPS pucks, blade antenna, lift eyes
  P(cbox(.12,.045,.44,.012,{tx:.75,fx:.6,kx:.7}),M.cfm,0,.232,.07);
  P(cbox(.022,.008,.26,.003),M.acc,0,.257,-.01);
  P(lathe([[0,0],[.08,0],[.078,.012],[.07,.032],[.055,.052],[.03,.066],[0,.07]],16),M.rad,0,.252,.22);
  P(cyl(.086,.086,.012,16),M.pn2,0,.252,.22);
  for(const s of S){P(cyl(.028,.032,.014,12),M.rad,s*.11,.207,.27);P(cyl(.02,.02,.01,8),M.pn2,s*.1,.214,-.18)}
  for(const s of S)P(new THREE.TorusGeometry(.024,.006,4,8,PI),M.aly,s*.12,.218,-.04,0,PI/2,0);
  P(cbox(.008,.08,.07,.003,{tz:.4,oz:.03}),M.cfm,0,.29,-.06);
  // belly hardware: hatch latches, drain, slew-ring base of the weapon station
  for(const s of S)for(const z of[-.02,.3])onF(cbox(.02,.012,.032,.003),M.aly,2,.5+s*.3,z,.016);
  P(cyl(.118,.124,.03,20),M.gun,0,-.188,-.3);
  // rear power deck: louvred cooling grille, twin scorched exhausts, warning stencil, stinger boot
  onF(cbox(.2,.012,.14,.004),M.cav,5,.5,.42,.006);
  for(let j=0;j<5;j++)onF(bx(.19,.005,.024),M.aly,5,.5,.365+j*.028,.016);
  for(const s of S){const h=onHull(5,.5+s*.25,.53);const qe=qBasis(new V3(1,0,0),new V3(0,.3,1)),pe=h.p.addScaledVector(h.n,.01);PQ(lathe([[.03,0],[.034,.02],[.036,.055],[.028,.06],[.026,.02]],12),M.brn,pe,qe);
    PQ(cyl(.026,.026,.004,10),M.hot,pe.clone().add(new V3(0,.3,1).normalize().multiplyScalar(.03)),qe);
    onF(cbox(.07,.006,.09,.003),M.brn,5,.5+s*.25,.51,.003)}
  decal(DC.warn,.05,5,.5+.3,.2,.0155,M.pn2,true,rdeck);
  P(cyl(.06,.064,.03,14),M.rub,0,-.01,.645,PI/2);P(cyl(.052,.056,.02,14),M.rub,0,-.01,.668,PI/2);
  // transverse spar stations: trunnion housings carrying the ducts (duct pitch turns about this axis)
  for(const[dx,dy,dz]of DRN_DUCT){const s=Math.sign(dx);
    P(cyl(.056,.056,.13,12,true),M.pnt,s*.185,dy,dz,0,0,PI/2);P(cyl(.064,.064,.016,12),M.aly,s*.246,dy,dz,0,0,PI/2);
    P(cyl(.07,.07,.02,12),M.pn2,s*.14,dy,dz,0,0,PI/2);
    for(let j=0;j<4;j++){const a=j/4*PI*2+PI/4;bolt(s*.256,dy+Math.cos(a)*.048,dz+Math.sin(a)*.048,0,0,PI/2,.006)}
    K.put(tube([[s*.1,dy-.07,dz+(dz<0?.1:-.1)],[s*.17,dy-.075,dz+(dz<0?.06:-.06)],[s*.21,dy-.045,dz+(dz<0?.02:-.02)]],.011,8,5),M.rub)}
  // skids (the drone lands on these, not on its guns)
  for(const s of S){K.put(tube([[s*.23,-.39,-.44],[s*.235,-.43,-.36],[s*.24,-.44,.0],[s*.235,-.432,.32],[s*.23,-.405,.4]],.014,14,6),M.gun);
    for(const z of[-.24,.22]){rod([s*.13,-.175,z],[s*.235,-.435,z],.012,M.pnt);P(cbox(.04,.02,.05,.006),M.rub,s*.24,-.447,z)}}

  /* ---------------- chin weapon station: bound to the body bone. animDrone sets gun.position=(0,0,rec*.07), which
     drops the bone's (0,-.26,-.28) rest offset and would shove anything skinned to it up into the hull; parts on the
     body bone stay put whether or not that is ever changed (the whole body still kicks back on each shot) ---------------- */
  P(cyl(.1,.104,.034,20),M.pn2,0,-.22,-.3);P(cbox(.2,.05,.2,.016,{bx:.85}),M.pnt,0,-.258,-.31);
  for(const s of S){P(cbox(.034,.15,.11,.012,{bz:.75}),M.pnt,s*.142,-.33,-.33);P(cyl(.042,.042,.03,14),M.aly,s*.124,-.335,-.34,0,0,PI/2);
    P(cbox(.03,.05,.07,.008),M.gun,s*.168,-.335,-.34);bolt(s*.16,-.31,-.31,0,0,PI/2,.007);bolt(s*.16,-.36,-.37,0,0,PI/2,.007)}
  // EO/IR ball: big window = the red main optic, TV camera + laser designator windows below it
  P(sph(.112,16,11),M.rad,0,-.335,-.34);
  P(cyl(.084,.088,.032,20),M.gun,0,-.335,-.438,PI/2);
  P(cyl(.074,.074,.012,20),M.gls,0,-.335,-.453,PI/2);
  P(cyl(.056,.056,.006,18),M.eyD,0,-.335,-.458,PI/2);P(cyl(.03,.03,.006,14),M.eye,0,-.335,-.461,PI/2);
  for(const s of S){P(cyl(.016,.019,.02,10),M.gun,s*.058,-.405,-.418,PI/2-.5);P(cyl(.011,.011,.006,10),s<0?M.gls:M.eyD,s*.058,-.41,-.428,PI/2-.5)}
  // twin guns outboard of the yoke: receiver, cooling shroud with rings, barrel, scorched muzzle brake, ammo chute
  for(const s of S){const x=s*.205;
    P(cbox(.062,.078,.25,.014,{fx:.85}),M.gun,x,-.335,-.32);P(cbox(.07,.02,.12,.006),M.pn2,x,-.29,-.3);
    P(cyl(.025,.025,.15,10),M.gun,x,-.34,-.52,PI/2);for(let j=0;j<3;j++)P(cyl(.029,.029,.012,10),M.aly,x,-.34,-.46-j*.045,PI/2);
    P(cyl(.014,.014,.13,8),M.gun,x,-.34,-.655,PI/2);
    P(cbox(.044,.036,.06,.008),M.brn,x,-.34,-.74);P(cbox(.046,.01,.04,.002),M.cav,x,-.34,-.745);
    K.put(tube([[x,-.3,-.21],[x*.98,-.25,-.2],[x*.8,-.225,-.24],[x*.55,-.24,-.28]],.019,8,6),M.rub);
    for(let j=0;j<3;j++)P(cbox(.044,.01,.044,.004),M.aly,x*(.97-.1*j),-.27+.016*j,-.205-.012*j)}

  /* ---------------- comms stinger boom (abd bone, pivot 0,0,.38) ---------------- */
  B('abd');
  P(cyl(.03,.03,.34,10),M.cfk,0,-.01,.72,PI/2);for(const z of[.7,.78])P(cyl(.036,.036,.02,10),M.aly,0,-.01,z,PI/2);
  P(lathe([[0,-.09],[.036,-.085],[.055,-.06],[.06,-.02],[.058,.03],[.045,.07],[.024,.095],[0,.1]],12),M.pnt,0,-.01,.88,PI/2,0,0,1.15,1,.9);
  P(cyl(.03,.03,.012,10),M.eyD,0,-.01,.975,PI/2);P(cbox(.034,.02,.012,.004),M.eye,0,-.01,.978);
  for(const s of S){const th=.55,L=.28,x=s*.035,y=.045,z=.86;P(cyl(.003,.005,L,5),M.gun,x,y+Math.cos(th)*L/2,z+Math.sin(th)*L/2,th,0,s*-.15);P(cyl(.009,.009,.014,6),M.rub,x,y,z)}
  P(cbox(.006,.06,.09,.002,{tz:.45,oz:.03}),M.cfm,0,-.09,.87,PI);

  /* ---------------- ducted fans (duct bones) + rotors (rot bones) ---------------- */
  const shroud=lathe([[.305,-.07],[.312,-.077],[.322,-.072],[.334,-.052],[.345,-.022],[.353,.012],[.358,.042],[.358,.056]],24),
    lip=lathe([[.358,.056],[.358,.063],[.35,.078],[.336,.087],[.32,.085],[.309,.074],[.305,.056]],24),
    ductIn=lathe([[.305,.056],[.305,-.071]],24);
  for(let i=0;i<4;i++){const d=DRN_DUCT[i],sx=Math.sign(d[0]),sz=Math.sign(d[2]),[X,Y,Z]=d;
    B('duct'+i);
    const shp=K.put(shroud.clone(),M.pnt,X,Y,Z);K.put(lip.clone(),M.gun,X,Y,Z);K.put(ductIn.clone(),M.cfm,X,Y,Z);
    // outer stiffening band; accent lip on the front pair
    P(cyl(.349,.341,.022,24,true),M.acc,X,Y-.032,Z);
    // stator vanes (X pattern, clear of the trunnion axis) holding the motor nacelle, motor power lead
    for(let j=0;j<4;j++){const a=PI/4+j*PI/2;P(bx(.25,.05,.012),M.cfm,X+Math.cos(a)*.178,Y-.04,Z-Math.sin(a)*.178,0,a,0)}
    P(lathe([[0,-.14],[.03,-.132],[.052,-.105],[.062,-.06],[.063,-.01],[.058,0],[0,0]],12),M.gun,X,Y,Z);
    for(let j=0;j<2;j++)P(cyl(.066,.066,.006,12,true),M.aly,X,Y-.03-j*.025,Z);
    rod([X-sx*.06,Y-.07,Z],[X-sx*.3,Y-.07,Z],.008,M.rub,5);
    // top rotor guard: two rings + six spokes + hub plate
    for(const r of[.2,.29])P(new THREE.TorusGeometry(r,.0055,3,20),M.gun,X,Y+.089,Z,PI/2);
    for(let j=0;j<6;j++){const a=j/6*PI*2+.26;P(bx(.3,.008,.011),M.gun,X+Math.cos(a)*.19,Y+.09,Z-Math.sin(a)*.19,0,a,0)}
    P(cyl(.05,.05,.012,12),M.gun,X,Y+.09,Z);
    // trunnion pad on the inboard wall + flex coupling into the hull housing (skin-blended body->duct: takes the duct roll)
    P(cbox(.032,.11,.13,.008),M.pn2,X-sx*.357,Y,Z);
    K.wf=x=>[R.idx.body,R.idx['duct'+i],sm(.258,.284,Math.abs(x))];
    P(cyl(.034,.034,.036,10,true),M.rub,sx*.271,Y,Z,0,0,PI/2);K.wf=null;
    // nav light housing on the outboard diagonal + unit number on the outboard wall
    const ox=sx*.7071,oz=sz*.7071,ry=Math.atan2(-oz,ox);P(cbox(.045,.03,.04,.008),M.gun,X+ox*.365,Y+.05,Z+oz*.365,0,ry,0);
    P(cbox(.016,.018,.022,.004),M.nav,X+ox*.388,Y+.05,Z+oz*.388,0,ry,0);
    // stencils on the outboard wall, tilted with the wall's taper (r grows ~.22 per unit y there)
    const dd=(cell,w,h,a,y,r)=>{const rd=new V3(Math.cos(a),0,-Math.sin(a)),T=rd.clone().multiplyScalar(.22).add(new V3(0,1,0)).normalize(),N=rd.clone().addScaledVector(new V3(0,1,0),-.22).normalize();
      const p=PQ(new THREE.PlaneGeometry(w,h),M.pnt,new V3(X,Y+y,Z).addScaledVector(rd,r),qBasis(new V3().crossVectors(T,N),T));p.dec=cell;p.host=shp};
    const a0=sx>0?0:PI;dd(DC.n07,.048,.048,a0,.028,.3575);dd(DC.warn,.034,.034,a0+.42,.03,.358);
    // rotor: spinner + six pitched blades
    B('rot'+i);
    P(lathe([[0,-.004],[.047,-.004],[.045,.02],[.024,.044],[0,.05]],10),M.aly,X,Y+.01,Z);
    for(let j=0;j<6;j++){const a=j/6*PI*2,q=new QT().setFromAxisAngle(new V3(0,1,0),a).multiply(new QT().setFromAxisAngle(new V3(1,0,0),.36*(i===1||i===2?-1:1)));
      PQ(bx(.235,.008,.048),M.cfk,new V3(X+Math.cos(a)*.165,Y+.012,Z-Math.sin(a)*.165),q)}}

  // per-part vertex ranges (paint drift), then bake
  const ranges=[];let o=0;for(const p of K.parts){const c=p.g.attributes.position.count;ranges.push([o,c,p]);o+=c}
  const geo=K.build();
  const C=geo.attributes.color.array,PB=geo.attributes.aPbr.array,PS=geo.attributes.position.array;
  // fielded finish: per-part paint drift (replacement panels), grime / oil toward the belly, scorch near muzzles and exhausts
  const SC=[[.11,.13,.62,.08],[-.11,.13,.62,.08],[.205,-.34,-.75,.06],[-.205,-.34,-.75,.06]];
  for(const[,,p]of ranges)if(!p.host){p.dv=p.mt.v?(rng()-.5)*.1:0;p.dh=p.mt.v?(rng()-.5)*.04:0}
  for(const[o0,c,p]of ranges){const mt=p.mt,hp_=p.host||p,v=hp_.dv||0,h=hp_.dh||0;if(mt.e||mt===M.gls)continue;
    for(let j=o0;j<o0+c;j++){const q=j*3,q4=j*4,k=1+v;C[q]*=k*(1+h);C[q+1]*=k;C[q+2]*=k*(1-h);
      const g=sm(.02,-.3,PS[q+1])*.4;C[q]=C[q]*(1-.55*g)+.012*g;C[q+1]=C[q+1]*(1-.58*g)+.008*g;C[q+2]=C[q+2]*(1-.62*g)+.005*g;PB[q4]=Math.min(1,PB[q4]*(1+g*.5));
      for(const s of SC){const dd=Math.hypot(PS[q]-s[0],PS[q+1]-s[1],PS[q+2]-s[2]);if(dd<s[3]*2){const f=1-sm(s[3]*.4,s[3]*2,dd);C[q]*=1-.5*f;C[q+1]*=1-.58*f;C[q+2]*=1-.66*f;PB[q4]=Math.min(1,PB[q4]+.25*f);PB[q4+2]*=1-f}}}}
  R.geo=geo;
  // rotor blur discs (separate transparent call, skinned to the rotor bones)
  const K2=new Kit(1,3,true);for(let i=0;i<4;i++){const d=DRN_DUCT[i];K2.b=R.idx['rot'+i];K2.put(new THREE.CircleGeometry(.292,28),{c:0xffffff,r:1,m:0,w:0,d:0},d[0],d[1]+.016,d[2],-PI/2)}
  R.blur=K2.build();R.rim=0x2a1612;
  // glows: main optic on the EO/IR ball (rides the gimbal), its hot core, the stinger's tail light, four nav beacons
  R.glow=[['body',0,-.335,-.476,0xff2a1a,.6,'eye',4.5],['body',0,-.335,-.468,0xff8060,.2,'eye'],['abd',0,-.01,.99,0xff2a1a,.12,'eye']];
  DRN_DUCT.forEach((d,i)=>{const sx=Math.sign(d[0]),sz=Math.sign(d[2]);R.glow.push(['duct'+i,d[0]+sx*.7071*.4,d[1]+.05,d[2]+sz*.7071*.4,0xff2a1a,.08,'nav'])});
  return R}

return buildWasp})();

/* MECH */
const MECH=(function(){
/* ---------- small helpers ---------- */
// smooth, cheap 3D noise in 0..1 (three skewed sine waves) for the bake pass; no per-call allocation
const sn=(x,y,z)=>.5+.165*(Math.sin(x*1.93+y*1.07+1.3)+Math.sin(y*1.41-z*1.83+.4)+Math.sin(z*1.19+x*1.62-y*.51+2.1));
// convex hull (CCW) of sampled circles [z,y,r] -> outline for link plates
function hullC(circ,n){const pts=[];for(const[cz,cy,r]of circ)for(let i=0;i<n;i++){const a=i/n*PI*2+.2;pts.push([cz+Math.cos(a)*r,cy+Math.sin(a)*r])}
  pts.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]),lo=[],up=[];
  for(const p of pts){while(lo.length>=2&&cr(lo[lo.length-2],lo[lo.length-1],p)<=1e-9)lo.pop();lo.push(p)}
  for(let i=pts.length-1;i>=0;i--){const p=pts[i];while(up.length>=2&&cr(up[up.length-2],up[up.length-1],p)<=1e-9)up.pop();up.push(p)}
  up.pop();lo.pop();return lo.concat(up)}
function ext(pts,th,bv){const b=Math.min(bv||0,th*.3),d=Math.max(.002,th-2*b),s=new THREE.Shape();s.moveTo(pts[0][0],pts[0][1]);for(let i=1;i<pts.length;i++)s.lineTo(pts[i][0],pts[i][1]);s.closePath();
  return{g:new THREE.ExtrudeGeometry(s,{depth:d,bevelEnabled:b>0,bevelThickness:b,bevelSize:b,bevelOffset:-b,bevelSegments:1,steps:1,curveSegments:4}),d}}
// side-view plate: outline in (z,y), centred on x0, thickness th (extruded along x)
function profS(pts,x0,th,bv){const e=ext(pts,th,bv);e.g.applyMatrix4(new THREE.Matrix4().set(0,0,-1,x0+e.d/2, 0,1,0,0, 1,0,0,0, 0,0,0,1));return e.g}
// front-view plate: outline in (x,y), centred on z0
function profF(pts,z0,th,bv){const e=ext(pts,th,bv);e.g.translate(0,0,z0-e.d/2);return e.g}

/* materials: c sRGB paint, r rough, m metal, w paint wear, e emissive, d panel normal detail; jv per-plate tone variation, g grime pickup */
function mkM(pal){const m=(c,r,me,w,e,d,o)=>Object.assign({c,r,m:me,w,e,d},o||{});return{
  pA:facPaint(FAC.paint,{jv:.1}),pB:facPaint(FAC.paint2,{r:.55,jv:.1}),pC:facPaint(0x666473,{r:.5,jv:.08}),
  acc:facAcc({enemyAccent:pal.acc},{jv:.07}),
  str:m(FAC.frame,.46,.45,.18,0,.7,{jv:.05}),str2:m(FAC.frame2,.48,.45,.18,0,.8,{jv:.05}),
  stl:m(FAC.steel,.34,1,0,0,.15,{jv:.04,g:.7}),blt:m(FAC.bolt,.42,.8,0,0,.2,{jv:.05,g:.8}),chr:m(FAC.chrome,.09,1,0,0,0,{jv:0,g:.3}),
  rub:m(FAC.rubber,.86,0,0,0,.25,{jv:.03}),hose:m(FAC.hose,.58,.05,0,0,.1,{jv:.04}),brs:m(FAC.brass,.32,1,0,0,.1,{jv:.05,g:.6}),
  exh:m(0x3d3532,.6,.75,.2,0,.5,{jv:.05}),
  gls:m(FAC.glass,.05,.4,0,0,0,{jv:0,g:0}),eye:m(pal.eye,.3,0,0,6,0,{jv:0,g:0}),
  hot:m(0xff5a1e,.4,0,0,1.5,0,{jv:0,g:0}),cav:m(FAC.cav,.9,.1,0,0,0,{jv:0,g:.3}),rkt:m(0x6e2a1a,.5,.2,0,.3,0,{jv:0,g:0}),
  mud:m(FAC.mud,.95,0,0,0,.4,{jv:.1,g:0})}}

function buildHW(kit,pal){
  const {Kit,cbox,sph,tube,rigDef,DC,MECH_DEFS,ML,MPIST}=kit,V3=THREE.Vector3,QT=THREE.Quaternion,UP=new V3(0,1,0);
  const cyl=(rt,rb,h,sg,open)=>kit.cyl(rt,rb,h,Math.max(6,Math.round((sg||12)*.75)),open);
  const BG=(()=>{const a=new THREE.CylinderGeometry(1,1,1,6,1,true),c=new THREE.CircleGeometry(1,6);c.rotateX(-PI/2);c.translate(0,.5,0);return THREE.BufferGeometryUtils.mergeBufferGeometries([a.toNonIndexed(),c.toNonIndexed()])})();
  const R=rigDef(MECH_DEFS),K=new Kit(1.3,313),M=mkM(pal),S=[-1,1],rr=kit.T.rng(4711),I=n=>R.idx[n],B=n=>{K.b=I(n)};
  // part helpers (every part gets a tone-variation key j; decals copy their base plate's key and panel-texture offsets)
  const P=(g,mt,x,y,z,rx,ry,rz,sx,sy,sz)=>{const p=K.put(g,mt,x||0,y||0,z||0,rx,ry,rz,sx,sy,sz);p.j=rr();return p};
  const PQ=(g,mt,pos,q)=>{const p=K.putq(g,mt,pos,q);p.j=rr();return p};
  const DEC=(cell,w,h,base,x,y,z,rx,ry,rz)=>{const p=K.decal(cell,w,h,base.mt,x,y,z,rx,ry,rz);p.j=base.j;p.uo=base.uo;p.vo=base.vo;return p};
  const _q=new QT(),bx=(w,h,d)=>new THREE.BoxGeometry(w,h,d);   // plain box (12 tris) for thin strips, slats, bars
  // cylinder between two points
  const rod=(a,b,r,seg,mt,open,r2)=>{const A=new V3(a[0],a[1],a[2]),D=new V3(b[0]-a[0],b[1]-a[1],b[2]-a[2]),L=D.length();D.divideScalar(L);
    return PQ(new THREE.CylinderGeometry(r2==null?r:r2,r,L,seg||8,1,!!open),mt,A.addScaledVector(D,L/2),new QT().setFromUnitVectors(UP,D))};
  const bolt=(x,y,z,nx,ny,nz,r,mt)=>{const n=new V3(nx,ny,nz).normalize(),g=BG.clone();g.scale(r||.03,.035,r||.03);_q.setFromUnitVectors(UP,n);return PQ(g,mt||M.blt,new V3(x,y,z).addScaledVector(n,.012),_q.clone())};
  const hose=(pts,r,mt,wf,seg,rs)=>{K.wf=wf||null;const p=P(tube(pts,r,Math.max(4,Math.round((seg||12)*.67)),Math.min(rs||5,r>.045?8:4)),mt||M.hose);K.wf=null;return p};
  // U-shaped grab handle / ladder step between a and b, standing out along o
  const handle=(a,b,o,r,mt)=>{const A=new V3(...a),Bv=new V3(...b),O=new V3(...o),D=Bv.clone().sub(A);
    const pts=[A,A.clone().addScaledVector(O,.75),A.clone().add(O).addScaledVector(D,.12),Bv.clone().add(O).addScaledVector(D,-.12),Bv.clone().addScaledVector(O,.75),Bv].map(v=>[v.x,v.y,v.z]);
    return P(tube(pts,r||.022,7,4),mt||M.stl)};
  // plate laid on a hull outline segment p0->p1 (z,y; outline traversed clockwise so the outward normal is (-dy,dz))
  const plateOn=(p0,p1,w,th,mt,x,o)=>{o=o||{};const dz=p1[0]-p0[0],dy=p1[1]-p0[1],L=Math.hypot(dz,dy),nz=-dy/L,ny=dz/L,k=(o.gap||0)+th/2,sh=o.sh||0;
    const p=P(cbox(w,L-2*sh,th,o.c==null?.025:o.c,o.t),mt,x||0,(p0[1]+p1[1])/2+ny*k,(p0[0]+p1[0])/2+nz*k,Math.atan2(dz,dy)),f=k+th/2+.006;
    p.rx0=Math.atan2(dz,dy);p.fp=(t,lx)=>[(x||0)+(lx||0),p0[1]+dy*t+ny*f,p0[0]+dz*t+nz*f];return p};
  // segment frame between two bind points given as (y,z): local -Y runs along the segment, local -Z = front perpendicular
  const fr=(P0,P1)=>{const dy=P1[0]-P0[0],dz=P1[1]-P0[1],L=Math.hypot(dy,dz),fy=-dz/L,fz=dy/L;
    return{L,rx:Math.atan2(-dz,-dy),at:(t,f)=>[P0[0]+dy*t+fy*(f||0),P0[1]+dz*t+fz*(f||0)]}};
  const C=(p,r)=>[p[1],p[0],r];
  const wp=(c,r,l)=>{const v=new V3(l[0],l[1],l[2]).applyEuler(new THREE.Euler(r[0]||0,r[1]||0,r[2]||0));return[c[0]+v.x,c[1]+v.y,c[2]+v.z]};   // circle at a (y,z) point -> hull input (z,y,r)

  /* ================= PELVIS: cast girder, skirts, slewing ring base, hip mounts ================= */
  B('pelvis');
  P(profS([[-.5,2.98],[-.6,3.26],[-.5,3.5],[.48,3.5],[.6,3.28],[.46,2.98],[.2,2.86],[-.22,2.86]],0,1.34,.03),M.str,0,0,0);
  {const c=[0,3.06,-.66],r=[.3,0,0],sk=P(cbox(1.0,.5,.08,.025,{bx:.78}),M.pA,...c,...r);DEC(DC.haz,.6,.09,sk,...wp(c,r,[0,-.17,-.046]),.3,PI,0);
    P(bx(.12,.3,.02),M.acc,...wp(c,r,[0,.07,-.048]),.3);
    P(cbox(1.0,.42,.08,.025,{bx:.8}),M.pB,0,3.1,.64,-.3);P(cbox(.16,.16,.14,.03),M.str2,0,2.94,.66);P(cyl(.035,.035,.24,6),M.stl,0,2.92,.72,0,0,PI/2)}
  P(cyl(.8,.82,.1,28),M.str2,0,3.56,.05);P(cyl(.77,.77,.025,28),M.stl,0,3.62,.05);
  for(let i=0;i<8;i++){const a=i/8*PI*2+.15;bolt(Math.cos(a)*.73,3.61,.05+Math.sin(a)*.73,0,1,0,.028)}
  for(const s of S){P(cyl(.28,.3,.12,16),M.str2,s*.7,3.15,.05,0,0,PI/2);P(cbox(.12,.4,.5,.03),M.str,s*.64,3.2,.05);
    // hoses from the pelvis valve block across the hip pivot onto the thigh (blended: they flex as the leg swings)
    const th=I('thigh'+(s<0?'_l':'_r')),pv=I('pelvis'),wf=(x,y)=>[pv,th,sm(3.34,2.9,y)];
    const tf=fr([ML.H[1],ML.H[2]],[ML.K[1],ML.K[2]]),e1=tf.at(.42,-.25);
    for(const o of[0,.07])hose([[s*(.42+o),3.42,.5],[s*(.68+o),3.38,.54],[s*(.9+o),3.15,.47],[s*(.95+o),2.83,.31],[s*(.96+o),e1[0],e1[1]]],.032,M.hose,wf,12,5)}
  P(cbox(.34,.2,.24,.04),M.str2,0,3.42,.46);

  /* ================= LEGS: forked link plates, pinned clevises, MPIST rams between the cheeks, tread feet ================= */
  for(const s of S){const sd=s<0?'_l':'_r',x0=s*ML.H[0],X=o=>x0+s*o;
    const yz=k=>[ML[k][1],ML[k][2]],H=yz('H'),Kn=yz('K'),An=yz('A'),F=yz('F');
    const pa=MPIST.find(p=>p.c==='pa1'+sd),pb=MPIST.find(p=>p.c==='pb1'+sd);
    const a1=[pa.a[1],pa.a[2]],a2=[pa.b[1],pa.b[2]],b1=[pb.a[1],pb.a[2]],b2=[pb.b[1],pb.b[2]];
    const th=fr(H,Kn),sh=fr(Kn,An),mt=fr(An,F),xp=(o,p)=>[X(o),p[0],p[1]];
    // ---- thigh: hip actuator drum, fork cheeks, back web, outer guard
    B('thigh'+sd);
    P(cyl(.36,.36,.5,20),M.str2,x0,H[0],H[1],0,0,PI/2);
    const cov=P(cyl(.25,.25,.05,18),M.pA,X(.27),H[0],H[1],0,0,PI/2);
    P(cyl(.09,.11,.05,10),M.blt,X(.31),H[0],H[1],0,0,PI/2);
    for(let i=0;i<5;i++){const a=i/5*PI*2+.4;bolt(X(.29),H[0]+Math.cos(a)*.19,H[1]+Math.sin(a)*.19,s,0,0,.026)}
    const chT=hullC([C(H,.3),C(a1,.15),C(Kn,.19)],8);
    P(profS(chT,X(.21),.08,.015),M.str2);P(profS(chT,X(-.21),.08,.015),M.str);
    P(cbox(.4,.98,.1,.02),M.str,x0,...th.at(.5,-.18),th.rx);
    P(cyl(.05,.05,.54,8),M.stl,x0,a1[0],a1[1],0,0,PI/2);for(const o of[.27,-.27])P(cyl(.075,.075,.04,10),M.blt,X(o),a1[0],a1[1],0,0,PI/2);
    const gT=hullC([C(th.at(.03,.0),.27),C(th.at(.36,.15),.2),C(th.at(.66,-.03),.15)],8);
    const gd=P(profS(gT,X(.3),.07,.02),M.pA);
    DEC(DC.n13,.27,.27,gd,X(.342),...th.at(.33,.05),0,s*PI/2,0);DEC(DC.haz,.3,.08,gd,X(.342),...th.at(.62,-.04),0,s*PI/2,0);
    P(bx(.02,.34,.045),M.acc,X(.345),...th.at(.2,-.2),th.rx);
    for(const t of[.18,.5])bolt(X(.335),...th.at(t,-.2),s,0,0,.024);
    // thigh -> shin hydraulic lines crossing the knee on the outside, at the pivot (blended)
    {const ti=I('thigh'+sd),si=I('shin'+sd),wf=(x,y)=>[ti,si,sm(2.3,2.0,y)];
      for(const o of[0,.06])hose([xp(.36+o,th.at(.45,-.3)),xp(.38+o,th.at(.85,-.27)),[X(.44+o),Kn[0]-.02,Kn[1]+.25],xp(.4+o,sh.at(.22,-.3)),xp(.36+o,sh.at(.42,-.28))],.026,M.hose,wf,12,5)
      for(const t of[.5,.75])P(bx(.14,.06,.07),M.str2,X(.39),...th.at(t,-.29),th.rx)}
    // ---- shin: kite-shaped fork plates (knee, ram clevises, ankle), front guard, back web
    B('shin'+sd);
    const chS=hullC([C(Kn,.24),C(a2,.14),C(b1,.13),C(An,.19)],7);
    const sc=P(profS(chS,X(.3),.08,.015),M.pB);P(profS(chS,X(-.3),.08,.015),M.str);
    for(const o of[.37,-.37])P(cyl(.16,.16,.06,14),M.str2,X(o),Kn[0],Kn[1],0,0,PI/2);
    P(cyl(.085,.085,.05,10),M.blt,X(.41),Kn[0],Kn[1],0,0,PI/2);
    for(let i=0;i<4;i++){const a=i/4*PI*2+.8;bolt(X(.4),Kn[0]+Math.cos(a)*.12,Kn[1]+Math.sin(a)*.12,s,0,0,.022)}
    for(const p of[a2,b1])P(cyl(.05,.05,.68,8),M.stl,x0,p[0],p[1],0,0,PI/2);
    for(const p of[a2,b1])for(const o of[.35,-.35])P(cyl(.07,.07,.04,10),M.blt,X(o),p[0],p[1],0,0,PI/2);
    const sg=P(cbox(.64,.66,.07,.022,{bx:.86}),M.pA,x0,...sh.at(.68,.21),sh.rx);
    DEC(DC.haz,.46,.09,sg,x0,...sh.at(.84,.251),sh.rx,PI,0);
    P(cbox(.54,.4,.07,.02),M.str,x0,...sh.at(.3,-.21),sh.rx);
    for(const o of[.37,-.37])P(cyl(.14,.14,.06,12),M.str2,X(o),An[0],An[1],0,0,PI/2);
    P(cyl(.07,.07,.05,10),M.blt,X(.41),An[0],An[1],0,0,PI/2);
    DEC(DC.text,.3,.3,sc,X(.346),...sh.at(.55,.02),0,s*PI/2,0);
    // climbing steps on the outer shin plate
    for(const t of[.45,.75]){const p=sh.at(t,-.05),q=sh.at(t+.12,-.05);handle([X(.34),p[0],p[1]],[X(.34),q[0],q[1]],[s*.12,0,0],.02,M.stl)}
    // ---- metatarsal: inner fork, front web
    B('meta'+sd);
    const chM=hullC([C(An,.17),C(b2,.12),C(F,.15)],7);
    for(const o of[.2,-.2])P(profS(chM,X(o),.08,.015),o>0?M.str2:M.str);
    P(cbox(.42,.5,.07,.02),M.pB,x0,...mt.at(.52,.12),mt.rx);
    P(cyl(.045,.045,.46,8),M.stl,x0,b2[0],b2[1],0,0,PI/2);
    // ---- foot: ankle lugs, pad, tread sole, splayed toes with steel claws, heel spur, mud
    B('foot'+sd);
    const lg=hullC([C(F,.14),[-.58,.2,.06],[.16,.2,.06]],7);
    for(const o of[.29,-.29])P(profS(lg,X(o),.08,.015),M.str2);
    P(cyl(.05,.05,.72,8),M.stl,x0,F[0],F[1],0,0,PI/2);P(cyl(.085,.085,.04,10),M.blt,X(.35),F[0],F[1],0,0,PI/2);
    P(cbox(.8,.14,1.12,.04,{tx:.92,tz:.94}),M.str2,x0,.16,-.3);
    {const tr=[[.6,.13],[.62,.03]];let z=.58;while(z-.2>-.8){tr.push([z,0],[z-.13,0],[z-.145,.04],[z-.2,.04]);z-=.21}tr.push([z,0],[-.84,0],[-.86,.03],[-.84,.13]);
      P(profS(tr,x0,.82,0),M.rub)}
    for(const t of[-1,0,1]){const ry=-t*.1,dx=-Math.sin(ry),dz=-Math.cos(ry),tx0=x0+t*.17,bz=-.62;
      P(cbox(.25,.15,.5,.04,{fy:.55,tx:.86}),M.pA,tx0+dx*.25,.12,bz+dz*.25,0,ry);
      P(cbox(.21,.075,.17,.025,{fx:.75,fy:.7}),M.blt,tx0+dx*.54,.07,bz+dz*.54,0,ry);
    }
    {const c=[x0,.15,.44],r=[-.15,0,0],hl=P(cbox(.44,.2,.42,.05,{tx:.8,kx:.9}),M.pA,...c,...r);DEC(DC.haz,.32,.09,hl,...wp(c,r,[0,-.01,.216]),...r)}
    P(cbox(.66,.07,.4,.02),M.pB,x0,.27,-.64,.1);
    for(const[mx,mz,mr]of[[-.3,-.25,.13],[.3,-.5,.11],[.05,.5,.12]])P(sph(mr,6,4),M.mud,x0+mx*s,.2+mr*.2,mz,0,mx*3,0,1.5,.55,1.2)
  }
  /* hydraulic rams (MPIST): clevis eye + capped barrel with gland and a steel line between its ports on the cylinder bone,
     chrome rod + rod-end eye on the rod bone; both sit on the stock piston bones so the IK drives them */
  for(const pp of MPIST){const big=pp.c.slice(0,2)==='pa',rb=big?.12:.1,rd=big?.058:.05,a=new V3(...pp.a),b=new V3(...pp.b),d=b.clone().sub(a).normalize(),q=new QT().setFromUnitVectors(UP,d);
    const at=(p,k)=>p.clone().addScaledVector(d,k),e=new V3(0,-d.z,d.y).multiplyScalar(big?1:-1),ap=v=>[v.x,v.y,v.z];
    B(pp.c);
    P(cyl(rb*.85,rb*.85,.2,12),M.str2,a.x,a.y,a.z,0,0,PI/2);
    PQ(cyl(rb+.018,rb+.018,.1,14),M.str2,at(a,.12),q);
    PQ(cyl(rb,rb,pp.cl-.22,14,true),M.pB,at(a,.17+(pp.cl-.22)/2),q);
    PQ(cyl(rb+.024,rb+.024,.1,14),M.str2,at(a,pp.cl-.05),q);PQ(cyl(rd+.014,rd+.014,.03,10),M.rub,at(a,pp.cl+.01),q);
    for(const k of[.25,pp.cl-.14]){const c=at(a,k).addScaledVector(e,rb);rod(ap(c),ap(c.clone().addScaledVector(e,.07)),.028,6,M.brs)}
    {const c0=at(a,.25).addScaledVector(e,rb+.06),c1=at(a,pp.cl-.14).addScaledVector(e,rb+.06);rod(ap(c0),ap(c1),.017,6,M.stl,true)}
    B(pp.r);
    PQ(cyl(rd,rd,pp.rl,10,true),M.chr,at(b,-pp.rl/2-.07),q);
    P(cyl(rb*.78,rb*.78,.18,12),M.str2,b.x,b.y,b.z,0,0,PI/2);PQ(cbox(rd*2.5,.12,rd*2.5,.015),M.str2,at(b,-.11),q)}

  /* ================= TORSO: armoured hull on the slewing ring ================= */
  B('torso');
  const HULL=[[-.8,3.7],[-1.18,4.18],[-1.2,4.45],[-.88,5.12],[-.6,5.3],[.72,5.32],[1.22,5.06],[1.3,4.05],[1.02,3.7]];
  P(profS(HULL,0,2.0,.05),M.str2);
  P(cyl(.75,.75,.1,28),M.str2,0,3.68,.05);
  // glacis / roof / rear plates (proud of the hull, with gaps)
  const gU=plateOn(HULL[2],HULL[3],1.94,.07,M.pA,0,{sh:.03,gap:.0});
  const gL=plateOn(HULL[0],HULL[1],1.84,.07,M.pB,0,{sh:.03});
  DEC(DC.emb,.34,.34,gL,...gL.fp(.5,0),gL.rx0,PI,0);
  P(cbox(2.06,.3,.16,.04),M.str2,0,4.31,-1.22);for(const s of S){P(bx(.14,.28,.02),M.acc,s*.62,4.31,-1.305);P(cbox(.16,.14,.12,.03),M.str,s*.82,4.12,-1.25)}
  P(cyl(.035,.035,.3,6),M.stl,.82,4.07,-1.32,0,0,PI/2);P(cyl(.035,.035,.3,6),M.stl,-.82,4.07,-1.32,0,0,PI/2);
  plateOn(HULL[4],HULL[5],1.86,.05,M.pC,0,{sh:.04});
  const rw=plateOn(HULL[6],HULL[7],1.84,.06,M.pB,0,{sh:.04});
  // spaced side armour (two plates a side) with bolts and stencils
  for(const s of S){
    const up=P(profS([[-.84,4.52],[-.78,5.06],[-.55,5.22],[.74,5.24],[1.13,5.0],[1.17,4.52]],s*1.07,.1,.025),M.pA);
    const lo=P(profS([[-.92,3.84],[-1.1,4.42],[1.2,4.42],[1.23,3.92],[.98,3.8]],s*1.07,.1,.025),M.pB);
    DEC(DC.n13,.4,.4,up,s*1.127,4.86,.74,0,s*PI/2,0);DEC(DC.text,.34,.34,lo,s*1.127,4.12,.75,0,s*PI/2,0);
    DEC(DC.haz,.5,.1,lo,s*1.127,3.92,-.55,0,s*PI/2,0);
    for(const[z,y]of[[-.7,4.6],[1.05,4.6],[-.62,5.12],[-.9,4.0],[1.1,4.0]])bolt(s*1.12,y,z,s,0,0,.03);
    handle([s*1.12,4.64,.5],[s*1.12,4.64,.9],[s*.1,0,0],.022,M.stl)}
  // sensor head: armoured block on the glacis, hooded visor slit with the red optic, brow, chin
  P(profS([[-1.27,4.86],[-1.29,5.1],[-1.17,5.25],[-.62,5.37],[-.5,5.2],[-.62,4.86]],0,1.0,.035),M.pA);
  for(const s of S)P(profS([[-1.33,4.84],[-1.34,5.14],[-1.2,5.28],[-.66,5.38],[-.62,4.84]],s*.535,.07,.02),M.pB);
  P(cbox(1.14,.08,.26,.03,{fx:.92}),M.pC,0,5.2,-1.23,-.14);
  P(cbox(.92,.14,.06,.02),M.gls,0,5.0,-1.29);P(bx(.8,.034,.03),M.eye,0,5.0,-1.32);
  P(cbox(1.02,.09,.14,.025,{fy:.7}),M.pB,0,4.88,-1.3);
  P(cbox(.14,.1,.18,.03),M.str2,-.32,5.33,-.9);P(bx(.12,.06,.02),M.gls,-.32,5.34,-1.0);
  // targeting turret (right): two armoured lens barrels; work light (left)
  P(cbox(.3,.5,.34,.04),M.str2,.66,4.6,-1.12);P(cbox(.34,.06,.38,.02),M.pB,.66,4.88,-1.13);
  for(const y of[4.71,4.49]){P(cyl(.085,.09,.1,14),M.str,.66,y,-1.33,PI/2);P(cyl(.066,.066,.02,12),M.gls,.66,y,-1.385,PI/2);P(cyl(.03,.03,.02,10),M.eye,.66,y,-1.392,PI/2)}
  P(cbox(.3,.26,.3,.04),M.str2,-.66,4.66,-1.12);P(cyl(.1,.1,.03,12),M.gls,-.66,4.66,-1.28,PI/2);
  for(const x of[-.72,-.6])P(bx(.018,.24,.018),M.stl,x,4.66,-1.31);
  // smoke dischargers on the glacis shoulders
  for(const s of S){P(cbox(.38,.08,.18,.02),M.str2,s*.8,5.1,-.98,-.4,0,0);
    for(let i=0;i<3;i++){const x=s*(.68+i*.12),a=[x,5.12,-.98],b=[x+s*.06,5.24,-1.17],d=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],L=Math.hypot(...d);
      rod(a,b,.05,8,M.str,false);rod([b[0]-d[0]/L*.004,b[1]-d[1]/L*.004,b[2]-d[2]/L*.004],[b[0]+d[0]/L*.012,b[1]+d[1]/L*.012,b[2]+d[2]/L*.012],.038,8,M.cav)}}
  // roof: periscopes, grab rails, cable looms to the pods
  for(const[x,z]of[[-.12,-.42],[.2,-.42]]){P(cbox(.18,.1,.14,.02),M.str2,x,5.36,z);P(bx(.15,.06,.02),M.gls,x,5.37,z-.075)}
  for(const s of S){handle([s*.82,5.33,-.35],[s*.82,5.33,.45],[0,.1,0],.022,M.stl);
    for(const o of[0,.07])hose([[s*(.6+o*.4),5.39,-.62],[s*(.9+o*.3),5.41,-.3],[s*(.96+o*.2),5.41,.4],[s*(.98+o*.2),5.37,.76]],.026,M.hose,null,10,5);
    for(const z of[-.2,.3])P(bx(.16,.05,.06),M.str2,s*.97,5.41,z)}
  // rear: louvred radiator (glowing), exhaust stacks (left), ladder (right), stowage, tow hooks
  {const zw=y=>1.3-(y-4.05)*.079;
    for(const y of[4.29,4.91])P(bx(.7,.06,.1),M.str,.06,y,zw(y)+.05);for(const x of[-.26,.38])P(bx(.06,.62,.1),M.str,x,4.6,zw(4.6)+.05);
    P(bx(.6,.56,.02),M.hot,.06,4.6,zw(4.6)+.03);
    for(let i=0;i<4;i++){const y=4.38+i*.145;P(bx(.64,.035,.13),M.str2,.06,y,zw(y)+.1,.55)}
    for(const x of[.6,.92]){P(bx(.04,.98,.04),M.pB,x,4.56,zw(4.56)+.1,-.079);for(const y of[4.15,4.95])P(bx(.04,.04,.1),M.pB,x,y,zw(y)+.05)}
    for(let i=0;i<4;i++){const y=4.2+i*.25;P(cyl(.018,.018,.34,6),M.stl,.76,y,zw(y)+.1,0,0,PI/2)}
    handle([.6,5.06,1.27],[.92,5.06,1.27],[0,.18,0],.02,M.stl);
    const sb=P(cbox(.5,.34,.26,.03),M.pB,-.55,3.98,1.37);P(bx(.06,.06,.03),M.stl,-.55,4.12,1.51);DEC(DC.warn,.17,.17,sb,-.55,3.95,1.506,0,0,0);
    for(const s of S)P(cbox(.14,.12,.16,.03),M.str,s*.45,3.77,1.08)}
  // exhaust: main stack + auxiliary pipe on the left rear, elbows out of the hull, clamps, open rain flap
  for(const[x,r,top]of[[-.8,.11,5.92],[-.52,.065,5.62]]){
    hose([[x,4.48,1.2],[x,4.56,1.38],[x,4.72,1.46]],r,M.exh,null,8,10);
    P(cyl(r,r,top-4.72,12,true),M.exh,x,(top+4.72)/2,1.46);P(cyl(r+.012,r+.012,.06,12),M.str2,x,top-.02,1.46);
    for(const y of[4.95,5.4])if(y<top-.1)P(cyl(r+.014,r+.014,.035,12),M.str2,x,y,1.46);
    P(bx(.05,.05,.2),M.str2,x,5.02,1.36);
    P(bx(r*2.3,.018,r*2.3),M.stl,x,top+.04+r*.6,1.46+r*.75,-.95)}
  // antenna mast stub (torso) + whip (ant bone), sensor dome mast
  P(cyl(.05,.07,.55,8),M.str2,.72,5.56,.78);P(cbox(.2,.05,.2,.015),M.str2,.72,5.31,.78);
  P(cyl(.025,.025,.42,6),M.str2,-.55,5.5,.55);P(sph(.1,8,5),M.pC,-.55,5.73,.55,0,0,0,1,.6,1);
  B('ant');P(cyl(.04,.04,.12,8),M.stl,.72,5.9,.78);P(cyl(.009,.02,.8,6),M.stl,.72,6.36,.78);P(bx(.04,.05,.04),M.eye,.72,6.74,.78);
  // commander hatch on the roof (canopy bone: static on the enemy)
  B('canopy');
  P(cyl(.3,.32,.07,18),M.pA,.32,5.36,.12);P(cbox(.3,.06,.1,.02),M.stl,.32,5.37,.42);
  handle([.22,5.4,.05],[.42,5.4,.05],[0,.07,0],.016,M.stl);

  /* ================= PODS: 6-cell rocket launchers on slide rails (the pod bone's kick slides them back) ================= */
  for(const s of S){const sd=s<0?'_l':'_r',x=s*1.84;
    B('torso');
    P(cbox(.3,.32,.96,.04),M.str,s*1.2,5.02,.12);P(cbox(.13,.1,1.5,.025),M.str2,s*1.38,5.0,.1);
    for(const z of[-.5,.1,.7])bolt(s*1.38,5.05,z,0,1,0,.024);
    B('pod'+sd);
    const pod=P(cbox(.86,.74,1.56,.06),M.pA,x,5.36,.05);
    const cv=P(cbox(.92,.07,1.64,.025),M.pB,x,5.765,.04);P(bx(.06,.02,1.4),M.acc,x+s*.36,5.805,.06);
    DEC(DC.hazW,.84,.05,cv,x,5.765,-.786,0,PI,0);
    P(cbox(.8,.68,.06,.02),M.str,x,5.36,-.75);
    for(let i=0;i<6;i++){const tx=x+(i%3-1)*.25,ty=5.36+(i<3?.16:-.16);
      // launch tube standing proud of the face plate, dark bore, rocket nose sitting in the bore
      P(cyl(.1,.1,.12,11),M.str2,tx,ty,-.81,PI/2);P(new THREE.CircleGeometry(.074,8),M.cav,tx,ty,-.8725,0,PI,0);
      P(cyl(0,.048,.07,11,true),M.rkt,tx,ty,-.905,-PI/2)}
    const sp=P(cbox(.07,.66,1.42,.02),M.pB,s*2.29,5.36,.05);DEC(DC.warn,.24,.24,sp,s*2.327,5.42,-.38,0,s*PI/2,0);DEC(DC.serial,.34,.34,sp,s*2.327,5.38,.32,0,s*PI/2,0);
    P(cbox(.78,.64,.06,.02),M.str,x,5.36,.85);for(const y of[5.22,5.5])P(bx(.7,.04,.05),M.str2,x,y,.89);
    for(const xx of[-.3,.3])P(cyl(.04,.04,.12,8),M.stl,x+xx,5.78,-.8,0,0,PI/2);
    P(bx(.2,.1,.62),M.stl,s*1.42,5.03,.12);P(cbox(.12,.3,.9,.03),M.str2,s*1.44,5.18,.1);
    handle([x-.2,5.8,.45],[x+.2,5.8,.45],[0,.08,0],.018,M.stl);
    // cable loom from the hull into the pod back (blended torso -> pod: it flexes with the pod recoil)
    {const tI=I('torso'),pI=I('pod'+sd),wf=x=>[tI,pI,sm(1.15,1.5,Math.abs(x))];
      for(const o of[0,.07])hose([[s*(1.0+o*.5),5.3,.8],[s*(1.12+o*.4),5.42,1.0],[s*(1.4+o*.3),5.46,1.04],[s*(1.6+o*.3),5.4,.9]],.03,M.hose,wf,12,5)}}

  /* ================= ARMS: shoulder actuator, armoured upper arm with ram, autocannon ================= */
  for(const s of S){const sd=s<0?'_l':'_r',x=s*1.62;
    B('arm'+sd);
    P(cyl(.3,.3,.42,18),M.str2,s*1.45,4.85,.05,0,0,PI/2);const ca=P(cyl(.22,.22,.05,16),M.pA,s*1.68,4.85,.05,0,0,PI/2);
    for(let i=0;i<5;i++){const a=i/5*PI*2;bolt(s*1.7,4.85+Math.cos(a)*.15,.05+Math.sin(a)*.15,s,0,0,.022)}
    P(cbox(.34,.9,.44,.05),M.str,x,4.38,-.05);
    const ua=P(cbox(.1,.8,.56,.03,{bz:.86}),M.pA,s*1.84,4.42,-.06);P(bx(.02,.6,.05),M.acc,s*1.893,4.45,-.26);
    DEC(DC.n07,.22,.22,ua,s*1.892,4.3,.08,0,s*PI/2,0);
    P(cbox(.36,.6,.08,.02),M.pB,x,4.45,-.3);
    rod([x,4.78,.26],[x,4.3,.22],.07,10,M.pB);rod([x,4.32,.22],[x,4.02,.16],.035,8,M.chr,true);
    B('gun'+sd);
    P(cyl(.25,.25,.46,16),M.str2,x,3.95,-.15,0,0,PI/2);P(cyl(.12,.12,.04,12),M.stl,s*1.87,3.95,-.15,0,0,PI/2);
    const rc=P(cbox(.46,.46,1.0,.05),M.pA,x,3.82,-.62);P(bx(.47,.04,.8),M.acc,x,4.06,-.66);
    DEC(DC.haz,.32,.08,rc,x+s*.236,3.66,-.95,0,s*PI/2,0);
    P(cbox(.22,.38,.5,.03),M.str2,s*1.96,3.78,-.4);hose([[s*1.96,3.98,-.5],[s*1.92,4.08,-.62],[s*1.76,4.06,-.74]],.05,M.str,null,8,6);
    P(cyl(.15,.15,.72,14),M.str,x,3.82,-1.44,PI/2);for(const z of[-1.18,-1.44,-1.7])P(cyl(.17,.17,.04,14),M.str2,x,3.82,z,PI/2);
    P(cyl(.07,.07,.44,10,true),M.stl,x,3.82,-2.0,PI/2);
    P(cbox(.22,.18,.28,.03),M.str,x,3.82,-2.32);P(bx(.236,.1,.06),M.cav,x,3.82,-2.3);P(cyl(.05,.05,.02,10),M.cav,x,3.82,-2.462,PI/2);
    P(bx(.12,.1,.3),M.str2,x,3.55,-1.0);P(cyl(.035,.035,.02,8),M.gls,x,3.55,-1.152,PI/2)}

  /* ================= bake ================= */
  const info=K.parts.map(p=>({n:p.g.attributes.position.count,mt:p.mt,j:p.j==null?.5:p.j}));
  const geo=K.build();
  weather(geo,info,M);
  R.geo=geo;R.rim=0x2a1612;
  const ey=pal.eye;
  R.glow=[['torso',-.3,5.0,-1.36,ey,.4,'eye'],['torso',0,5.0,-1.36,ey,.55,'eye',4.5],['torso',.3,5.0,-1.36,ey,.4,'eye'],['torso',.66,4.71,-1.42,ey,.26,'eye'],['torso',.66,4.49,-1.42,ey,.26,'eye'],
    ['ant',.72,6.74,.78,ey,.32,'nav'],['torso',-.8,6.0,1.46,0xff5a22,.32,'hot'],['torso',.06,4.6,1.4,0xff5a22,.3,'hot'],
    ['torso',-.5,3.45,1.78,0xff9a4a,2.2,'jet'],['torso',.5,3.45,1.78,0xff9a4a,2.2,'jet']];
  return R}

/* per-vertex field wear: plate tone variation, mud/grime rising from the feet, soot at exhausts / muzzles / launch cells,
   oil weeping below joints and ram glands (all in bind pose, written into the colour and aPbr attributes) */
function weather(geo,info,M){
  const P=geo.attributes.position.array,N=geo.attributes.normal.array,C=geo.attributes.color.array,PB=geo.attributes.aPbr.array;
  const lin=h=>new THREE.Color(h).convertSRGBToLinear(),mud=lin(FAC.mud),mudD=lin(FAC.mudD),dust=lin(FAC.dust),soot=lin(FAC.soot),oil=lin(FAC.oil);
  // soot spots [x,y,z,radius,strength]; oil spots (stretched 1.8x below the pivot)
  const hot=[[-.8,5.95,1.46,.55,1],[-.52,5.65,1.46,.38,.9],[1.62,3.82,-2.42,.5,.95],[-1.62,3.82,-2.42,.5,.95],[1.84,5.36,-.84,.55,.55],[-1.84,5.36,-.84,.55,.55],[.06,4.95,1.32,.45,.4]];
  const oilP=[[0,3.55,.05,.9,.35]];for(const s of[-1,1])oilP.push([s*.98,3.15,.05,.5,.6],[s*.98,2.15,-.75,.42,.7],[s*.98,1.0,.25,.38,.7],[s*.98,.2,-.2,.3,.5]);
  const hs=[],os=[];let o=0;
  for(let q=0;q<info.length;q++){const pi=info[q],mt=pi.mt,g=mt.g==null?1:mt.g,jv=mt.jv==null?.06:mt.jv,j=pi.j,kv=1+(j-.5)*2*jv,kh=((j*7919.13)%1-.5)*jv*.5,e=o+pi.n;
    // per-part bounds: keep only the soot / oil spots that can reach this part
    let x0=1e9,y0=1e9,z0=1e9,x1=-1e9,y1=-1e9,z1=-1e9;
    if(g>0)for(let v=o;v<e;v++){const x=P[v*3],y=P[v*3+1],z=P[v*3+2];if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;if(z<z0)z0=z;if(z>z1)z1=z}
    hs.length=os.length=0;
    if(g>0){for(let k=0;k<hot.length;k++){const h=hot[k],r=h[3];if(h[0]>x0-r&&h[0]<x1+r&&h[1]>y0-r&&h[1]<y1+r&&h[2]>z0-r&&h[2]<z1+r)hs.push(h)}
      for(let k=0;k<oilP.length;k++){const h=oilP[k],r=h[3];if(h[0]>x0-r&&h[0]<x1+r&&h[1]>y0-r&&h[1]<y1+r*1.82&&h[2]>z0-r&&h[2]<z1+r)os.push(h)}}
    const mudOn=g>0&&y0<2.2;
    for(let v=o;v<e;v++){const i=v*3,i4=v*4;let r=C[i]*kv*(1+kh),gg=C[i+1]*kv,b=C[i+2]*kv*(1-kh*.8),ro=PB[i4],me=PB[i4+1],we=PB[i4+2];
      if(g>0){const x=P[i],y=P[i+1],z=P[i+2],ny=N[i+1],n1=sn(x*1.6+3,y*1.6,z*1.6),n2=sn(x*4.3,y*4.3+11,z*4.3);
        // mud: heavy on the feet, splashes up the legs, more on upward-facing faces
        if(mudOn&&y<2.2){const dh=1-sm(0,2.2,y);let m=dh*dh*(.6+.9*n1)+dh*.35*(n2-.3);m=cl(m*(1+.35*Math.max(ny,0)),0,1)*g;
          if(m>0){const mc=y<.35?mudD:mud;r+=(mc.r-r)*m*.85;gg+=(mc.g-gg)*m*.85;b+=(mc.b-b)*m*.85;ro+=(.96-ro)*m;me*=1-.9*m;we*=1-.7*m}}
        // general grime toward the lower body; paint wear in patches rather than everywhere
        const gk=(.1*sm(5.4,1.6,y)+.05*(n1-.5))*g;r*=1-gk;gg*=1-gk;b*=1-gk*.9;we*=.3+.9*sm(.3,.72,n2);
        // dust settled on upward faces
        if(ny>.6){const du=sm(.6,.95,ny)*(.1+.3*n2)*g*(y>2.5?1:.4);r+=(dust.r-r)*du;gg+=(dust.g-gg)*du;b+=(dust.b-b)*du;ro+=(.9-ro)*du;we*=1-du}
        // soot
        if(hs.length){let st=0;for(let k=0;k<hs.length;k++){const h=hs[k],ax=x-h[0],ay=y-h[1],az=z-h[2],d2=ax*ax+ay*ay+az*az;if(d2<h[3]*h[3]){const t=1-Math.sqrt(d2)/h[3];st=Math.max(st,t*t*h[4]*(.65+.6*n2))}}
          st=cl(st,0,1)*g;if(st>0){r+=(soot.r-r)*st;gg+=(soot.g-gg)*st;b+=(soot.b-b)*st;ro+=(.85-ro)*st*.8;me*=1-.6*st;we*=1-.5*st}}
        // oil: weeps downward from pivots (elongated below), glossy
        if(os.length){let ol=0;for(let k=0;k<os.length;k++){const h=os[k],dy=y-h[1],ax=x-h[0],az=z-h[2],ey=dy>0?dy*2.2:dy*.55,d2=ax*ax+az*az+ey*ey;if(d2<h[3]*h[3]){const t=1-Math.sqrt(d2)/h[3];ol=Math.max(ol,t*t*h[4]*(.5+.8*n2))}}
          ol=cl(ol,0,1)*g;if(ol>0){r+=(oil.r-r)*ol*.6;gg+=(oil.g-gg)*ol*.6;b+=(oil.b-b)*ol*.6;ro*=1-.45*ol;we*=1-.3*ol}}}
      C[i]=r;C[i+1]=gg;C[i+2]=b;PB[i4]=cl(ro,.04,1);PB[i4+1]=cl(me,0,1);PB[i4+2]=we}
    o=e}
  geo.attributes.color.needsUpdate=geo.attributes.aPbr.needsUpdate=true}

// actors.js calls TB.mech(pal,false) for the enemy only (the player's frame keeps the stock builder); the kit is read from WB.actors.kit
function buildMech(pal,frame){const kit=WB.actors.kit;return frame?kit.buildMech(pal,frame):buildHW(kit,pal)}
return buildMech})();

/* registration: each builder is timed; on any error the stock model is used */
function guard(name,f,stock){return function(){const t0=performance.now();
  try{const R=f.apply(null,arguments);if(R&&R.geo){STATS[name]={ms:+(performance.now()-t0).toFixed(1),tris:R.geo.attributes.position.count/3};return R}}
  catch(err){console.warn('enemies: '+name+' builder failed, using the stock model',err)}
  return stock.apply(null,arguments)}}
WB.actors.typeBuilders=Object.assign(WB.actors.typeBuilders||{},{
  runner:guard('runner',RUNNER,kit=>kit.buildRunner(kit)),
  drone:guard('drone',DRONE,kit=>kit.buildDrone(kit)),
  mech:guard('mech',MECH,(pal,frame)=>WB.actors.kit.buildMech(pal,frame))});
})();
