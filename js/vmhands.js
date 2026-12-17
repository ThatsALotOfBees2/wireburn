/* dev/hands/sculpt.js -- arm variant "sculpt" (label hands-sculpt).
   One continuous, organically sculpted glove surface per hand: the hand is an SDF sculpt (metacarpal plate, knuckle ridge,
   extensor tendons, thenar/hypothenar/distal pads, palm creases, finger tubes with pads, joint swelling and creases, thumb),
   polygonised with sparse surface nets, projected onto the iso-surface with analytic smooth normals, SDF-baked ambient
   occlusion and convexity wear, smooth multi-bone weights (wrist, knuckles, finger joints, thumb base) bound in a relaxed
   rest pose, and a painted 1024x512 glove atlas (suede palm, technical-fabric back, gussets, stitched seams, fingertip caps).
   Plus a moulded bevelled knuckle guard and finger plates projected onto the sculpt, a gauntlet cuff with a strap and buckle,
   a folded sleeve, bevelled forearm bracers, the left grapple launcher and the right heat cell.
   Swaps in through WB.vm.armBuilder (dev/HANDS.md rig contract). Built once for the right hand, mirrored for the left. */
(function(){
'use strict';
if(/[?&]base=1(&|$)/.test(location.search))return;          // dev pages: ?base=1 shows the stock arms for comparison
const WB=window.WB;if(!WB||!WB.vm)return;
const V3=THREE.Vector3,Q4=THREE.Quaternion,M4=THREE.Matrix4,EU=THREE.Euler;
const PI=Math.PI,TAU=PI*2,sqrt=Math.sqrt,abs=Math.abs,mn=Math.min,mx=Math.max,cos=Math.cos,sin=Math.sin;
const clamp=(v,a,b)=>v<a?a:v>b?b:v,lerp=(a,b,t)=>a+(b-a)*t;
const sst=(a,b,x)=>{let t=(x-a)/(b-a);t=t<0?0:t>1?1:t;return t*t*(3-2*t)};
const smin=(a,b,k)=>{const h=k-abs(a-b),m=a<b?a:b;return h>0?m-h*h*.25/k:m};
const smax=(a,b,k)=>{const h=k-abs(a-b),m=a>b?a:b;return h>0?m+h*h*.25/k:m};

/* rest (bind) pose, right hand: fingers relaxed (slight curl, spread so they mesh apart), thumb half opposed.
   The animation writes absolute joint rotations every frame; binding in this pose halves the deviation LBS has to absorb. */
const BF=[[.42,.5,.32],[.42,.5,.32],[.42,.5,.32],[.42,.5,.32]],BSP=[.21,.065,-.08,-.24],BTH=[.55,.8,.35],BTC=[.3,.28];
// gloved radii at MCP, PIP, DIP, tip (index..pinky) and thumb CMC, MCP, IP, tip
const FRAD=[[.0091,.0083,.0075,.0068],[.0093,.0086,.0077,.007],[.0089,.0082,.0074,.0067],[.0079,.0073,.0066,.0061]];
const TRAD=[.0118,.0104,.0092,.0071];                         // thumb tip tapered to finger-tip size (was a .0083 ball)
const WRIST_Z0=.036,WRIST_Z1=-.009;                           // hand-frame z band where skin blends forearm -> hand
const handW=z=>sst(WRIST_Z0,WRIST_Z1,z);

function chains(kit){const{FX,FY,FZ,FL,TP,TL}=kit,root=new THREE.Object3D(),out=[];
  const mk=(p,rots,L,ord)=>{let par=root;const o=[];for(let j=0;j<4;j++){const b=new THREE.Object3D();par.add(b);
      if(j===0)b.position.set(p[0],p[1],p[2]);else b.position.set(0,0,-L[j-1]);
      if(j<3)b.rotation.set(rots[j][0],rots[j][1],rots[j][2],j===0?ord:'XYZ');o.push(b);par=b}return o};
  for(let i=0;i<4;i++)out.push(mk([FX[i],FY[i],FZ[i]],[[-BF[i][0],BSP[i],0],[-BF[i][1],0,0],[-BF[i][2],0,0]],FL[i],'XYZ'));
  out.push(mk(TP,[[-BTH[1],BTH[0],BTH[2]],[-BTC[0],0,0],[-BTC[1],0,0]],TL,'YXZ'));
  root.updateMatrixWorld(true);
  return out.map((o,c)=>({J:o.map(b=>new V3().setFromMatrixPosition(b.matrixWorld)),
    R:o.slice(0,3).map(b=>{const e=b.matrixWorld.elements;return[e[0],e[1],e[2],e[4],e[5],e[6],e[8],e[9],e[10]]}),L:c<4?FL[c]:TL,rad:c<4?FRAD[c]:TRAD}))}

/* ---------------------------------------------------------------- SDF primitives */
function RC(a,b,r1,r2){const bax=b[0]-a[0],bay=b[1]-a[1],baz=b[2]-a[2],l2=bax*bax+bay*bay+baz*baz,rr=r1-r2;
  return{ax:a[0],ay:a[1],az:a[2],bax,bay,baz,l2,rr,a2:l2-rr*rr,il2:1/l2,r1,r2,sr:rr>0?1:rr<0?-1:0,
    cx:a[0]+bax*.5,cy:a[1]+bay*.5,cz:a[2]+baz*.5,R:sqrt(l2)*.5+mx(r1,r2)}}
const far=(x,y,z,P,lim)=>{const dx=x-P.cx,dy=y-P.cy,dz=z-P.cz;return dx*dx+dy*dy+dz*dz>(P.R+lim)*(P.R+lim)};   // bounding-sphere skip test
function rcone(x,y,z,P){const pax=x-P.ax,pay=y-P.ay,paz=z-P.az,l2=P.l2,yy=pax*P.bax+pay*P.bay+paz*P.baz,zz=yy-l2;
  const qx=pax*l2-P.bax*yy,qy=pay*l2-P.bay*yy,qz=paz*l2-P.baz*yy,x2=qx*qx+qy*qy+qz*qz,y2=yy*yy*l2,z2=zz*zz*l2,k=P.sr*P.rr*P.rr*x2;
  if((zz>0?1:zz<0?-1:0)*P.a2*z2>k)return sqrt(x2+z2)*P.il2-P.r2;
  if((yy>0?1:yy<0?-1:0)*P.a2*y2<k)return sqrt(x2+y2)*P.il2-P.r1;
  return(sqrt(x2*P.a2*P.il2)+yy*P.rr)*P.il2-P.r1}
function rc2(rho,a,r1,r2,h){const b=(r1-r2)/h,q=sqrt(1-b*b),k=-b*rho+q*a;
  if(k<0)return sqrt(rho*rho+a*a)-r1;if(k>q*h){const t=a-h;return sqrt(rho*rho+t*t)-r2}return rho*q+a*b-r1}
function rbox(x,y,z,hx,hy,hz,r){const qx=abs(x)-hx+r,qy=abs(y)-hy+r,qz=abs(z)-hz+r,ox=qx>0?qx:0,oy=qy>0?qy:0,oz=qz>0?qz:0;
  return sqrt(ox*ox+oy*oy+oz*oz)+mn(mx(qx,mx(qy,qz)),0)-r}

/* the hand sculpt (right hand, hand-bone frame: wrist at the origin, -Z toward the fingers, +Y back of the hand, thumb -X) */
function makeSculpt(kit){
  const{FX,FY,FZ}=kit,CH=chains(kit),SG=[],CB=[];
  for(let c=0;c<5;c++){const ch=CH[c],R=ch.rad,isT=c===4,arr=[];ch.cum=[0,ch.L[0],ch.L[0]+ch.L[1]];ch.tip=ch.cum[2]+ch.L[2]+.75*R[3];
    for(let k=0;k<3;k++){const J=ch.J[k],r=ch.R[k],L=ch.L[k],h=k===2?L-.25*R[3]:L;
      const s={jx:J.x,jy:J.y,jz:J.z,xx:r[0],xy:r[1],xz:r[2],yx:r[3],yy:r[4],yz:r[5],zx:r[6],zy:r[7],zz:r[8],dx:-r[6],dy:-r[7],dz:-r[8],L,h,
        ra:R[k]*.965,rb:k===2?R[3]:R[k+1]*.965,rj:R[k]*.975,ky1:isT?(k===2?1.24:1.1):1.13,ky0:.97,pad:!(isT&&k===0),pa:R[k]*.8,pb:R[k]*.66,py:-R[k]*.4,
        pz:h*(k===2?.6:.52),pc:h*.36,cr:k>0,cy:-(R[k]*1.03+.0003),cw:R[k]*.72,bx:0,by:0,bz:0,br:0};
      s.bx=J.x+s.dx*h*.5;s.by=J.y+s.dy*h*.5;s.bz=J.z+s.dz*h*.5;s.br=h*.5+R[k]*1.3+.004;arr.push(s)}
    SG.push(arr);let cx=0,cy=0,cz=0;for(const s of arr){cx+=s.bx/3;cy+=s.by/3;cz+=s.bz/3}
    let rr=0;for(const s of arr)rr=mx(rr,Math.hypot(s.bx-cx,s.by-cy,s.bz-cz)+s.br);CB.push({x:cx,y:cy,z:cz,r:rr})}
  function segD(s,x,y,z){const dx=x-s.jx,dy=y-s.jy,dz=z-s.jz,qx=dx*s.xx+dy*s.xy+dz*s.xz,qy=dx*s.yx+dy*s.yy+dz*s.yz,a=-(dx*s.zx+dy*s.zy+dz*s.zz);
    const sy=qy*(qy>0?s.ky1:s.ky0),rho=sqrt(qx*qx+sy*sy);
    let d=rc2(rho,a,s.ra,s.rb,s.h);d=smin(d,sqrt(rho*rho+a*a)-s.rj,.008);                       // joint swelling at the segment base
    if(s.pad){const ex=qx/s.pa,ey=(qy-s.py)/s.pb,ez=(a-s.pz)/s.pc,k0=sqrt(ex*ex+ey*ey+ez*ez);   // finger pad on the palm side
      if(k0<2.5){const k1=sqrt(ex*ex/(s.pa*s.pa)+ey*ey/(s.pb*s.pb)+ez*ez/(s.pc*s.pc));d=smin(d,k0*(k0-1)/k1,.004)}}
    if(s.cr&&a<.005&&a>-.005){const ex=abs(qx)-s.cw,ey=qy-s.cy,ez=a-.0004,e2=ex>0?ex:0;d=smax(d,-(sqrt(e2*e2+ey*ey+ez*ez)-.0011),.0012)} // flexion crease
    return d*.95}
  function chainD(c,x,y,z,cut){const S=SG[c];let d=1e9;
    for(let k=0;k<3;k++){const s=S[k],bx=x-s.bx,by=y-s.by,bz=z-s.bz;if(sqrt(bx*bx+by*by+bz*bz)-s.br>mn(d,cut)+.004)continue;d=smin(d,segD(s,x,y,z),.0035)}return d}
  // palm: flattened metacarpal plate, palm body, wrist, hypothenar, thenar mass, distal pads, knuckle heads, extensor tendons
  const PY0=.0035,CX=[-.016,-.0055,.0055,.0165];
  const MC=[0,1,2,3].map(i=>RC([CX[i],PY0,-.004],[FX[i],FY[i]+.001,FZ[i]+.006],.0125,.0098));
  const KN=[0,1,2,3].map(i=>[FX[i],FY[i]+.0035,FZ[i]+.0025,[.0091,.0095,.009,.0082][i]]);
  const TD=[0,1,2,3].map(i=>RC([CX[i]*.7,.0118,-.014],[FX[i]*.98,FY[i]+.0112,FZ[i]+.011],.0021,.0024));
  const WR=RC([0,.0015*1.45,-.012],[0,.0015*1.45,.06],.0272,.0272);
  const HY=RC([.0205,-.0072,-.016],[.0285,-.0088,-.066],.0098,.0088);
  const DP=RC([-.026,-.0088,-.0795],[.0265,-.0095,-.0745],.0092,.0082);
  const T0=CH[4].J[0],T1=CH[4].J[1];
  const TH=RC([T0.x+.01,T0.y+.004,T0.z+.004],[lerp(T0.x,T1.x,.55)+.01,lerp(T0.y,T1.y,.55)+.006,lerp(T0.z,T1.z,.55)+.002],.0125,.0105);
  function palmD(x,y,z){const ys=PY0+(y-PY0)*1.38;
    let d=rcone(x,ys,z,MC[0])*.8;for(let i=1;i<4;i++)d=smin(d,rcone(x,ys,z,MC[i])*.8,.016);
    d=smin(d,rbox(x-.001,y+.0035,z+.046,.0285,.0085,.037,.0085),.012);
    if(!far(x,y*1.45,z,WR,(d+.02)/.72))d=smin(d,rcone(x,y*1.45,z,WR)*.72,.02);
    if(!far(x,y,z,HY,d+.01))d=smin(d,rcone(x,y,z,HY),.01);
    if(!far(x,y,z,TH,d+.013))d=smin(d,rcone(x,y,z,TH),.013);
    if(z<-.055){if(!far(x,y,z,DP,d+.008))d=smin(d,rcone(x,y,z,DP),.008);for(let i=0;i<4;i++){const k=KN[i],a=x-k[0],b=y-k[1],c=z-k[2];d=smin(d,sqrt(a*a+b*b+c*c)-k[3],.006)}}
    if(y>.004&&z>-.095&&z<0)for(let i=0;i<4;i++)if(!far(x,y,z,TD[i],d+.0045))d=smin(d,rcone(x,y,z,TD[i]),.0045);
    return d}
  const PD=new Float64Array(6),CR=[];let REC=0;
  function sdf(x,y,z){
    // far from the palm's bounding box its distance is only needed as a bound (the fingers decide the surface there)
    const ox=abs(x)-.05,oy=abs(y)-.031,oz=mx(-.104-z,z-.04),ob=sqrt((ox>0?ox*ox:0)+(oy>0?oy*oy:0)+(oz>0?oz*oz:0));
    let d=ob>.012?ob:palmD(x,y,z);if(REC)PD[0]=d;
    let df=1e9;const cut=d+.0076,rm=REC?.012:0;
    for(let c=0;c<4;c++){const b=CB[c],ax=x-b.x,ay=y-b.y,az=z-b.z;if(REC)PD[c+1]=1e9;if(sqrt(ax*ax+ay*ay+az*az)-b.r>mn(df,cut)+rm)continue;
      const v=chainD(c,x,y,z,REC?1e9:mn(df,cut));if(REC)PD[c+1]=v;if(v<df)df=v}
    d=smin(d,df,.0075);
    {const b=CB[4],ax=x-b.x,ay=y-b.y,az=z-b.z;if(REC)PD[5]=1e9;if(sqrt(ax*ax+ay*ay+az*az)-b.r<d+.011+rm){const v=chainD(4,x,y,z,REC?1e9:d+.011);if(REC)PD[5]=v;d=smin(d,v,.011)}}
    return mx(d,z-.034)}
  // palm creases: polylines laid onto the palm surface (probed); painted into the palm chart (sub-voxel grooves would alias)
  const up=(x,z)=>{let y=-.05;for(let i=0;i<60;i++){const d=sdf(x,y,z);if(d<2e-5)break;y+=d*.8}return y};
  for(const L of[[[.036,-.064],[.022,-.068],[.006,-.072],[-.008,-.078],[-.016,-.082]],
                 [[-.037,-.06],[-.022,-.056],[-.006,-.051],[.012,-.046],[.022,-.043]],
                 [[-.036,-.062],[-.022,-.054],[-.013,-.042],[-.009,-.028],[-.008,-.012]]])CR.push(L.map(p=>[p[0],up(p[0],p[1]),p[1]]));
  function chainDists(x,y,z){let m=1e9;
    for(let c=0;c<5;c++){const b=CB[c],ax=x-b.x,ay=y-b.y,az=z-b.z;PD[c+1]=1e9;if(sqrt(ax*ax+ay*ay+az*az)-b.r>m+.02)continue;const v=chainD(c,x,y,z,1e9);PD[c+1]=v;if(v<m)m=v}}
  return{CH,SG,CB,PD,CR,sdf,chainDists,setRec:v=>{REC=v}}}

/* ---------------------------------------------------------------- sparse surface nets */
function nets(f,lo,hi,s){
  const nx=Math.ceil((hi[0]-lo[0])/s/4)*4+1,ny=Math.ceil((hi[1]-lo[1])/s/4)*4+1,nz=Math.ceil((hi[2]-lo[2])/s/4)*4+1;
  const x0=lo[0],y0=lo[1],z0=hi[2]-(nz-1)*s,sxy=nx*ny,N=sxy*nz,F=new Float32Array(N),E=new Uint8Array(N);let evals=0;
  const val=(i,j,k)=>{const q=i+nx*j+sxy*k;if(!E[q]){F[q]=f(x0+i*s,y0+j*s,z0+k*s);E[q]=1;evals++}return F[q]};
  let cells=[];for(let k=0;k<nz-1;k+=4)for(let j=0;j<ny-1;j+=4)for(let i=0;i<nx-1;i+=4)cells.push(i,j,k);
  for(const st of[4,2]){const nxt=[],thr=1.05*st*s,h=st>>1;
    for(let c=0;c<cells.length;c+=3){const i=cells[c],j=cells[c+1],k=cells[c+2];let lo2=1e9,ps=0;
      for(let q=0;q<8;q++){const v=val(i+(q&1)*st,j+(q>>1&1)*st,k+(q>>2&1)*st);if(v>0)ps++;const a=v<0?-v:v;if(a<lo2)lo2=a}
      if((ps>0&&ps<8)||lo2<thr)for(let q=0;q<8;q++)nxt.push(i+(q&1)*h,j+(q>>1&1)*h,k+(q>>2&1)*h)}
    cells=nxt}
  const V=new Int32Array(N).fill(-1),P=[],own=[],cv=new Float32Array(8);
  for(let c=0;c<cells.length;c+=3){const i=cells[c],j=cells[c+1],k=cells[c+2];let ps=0;
    for(let q=0;q<8;q++){const v=val(i+(q&1),j+(q>>1&1),k+(q>>2&1));cv[q]=v;if(v>0)ps++}
    if(ps===0||ps===8)continue;let ax=0,ay=0,az=0,n=0;
    for(let q=0;q<8;q++)for(let b=1;b<8;b<<=1){if(q&b)continue;const r=q|b,va=cv[q],vb=cv[r];if((va>0)===(vb>0))continue;const t=va/(va-vb);
      ax+=(q&1)+((r&1)-(q&1))*t;ay+=(q>>1&1)+((r>>1&1)-(q>>1&1))*t;az+=(q>>2&1)+((r>>2&1)-(q>>2&1))*t;n++}
    V[i+nx*j+sxy*k]=P.length/3;P.push(x0+(i+ax/n)*s,y0+(j+ay/n)*s,z0+(k+az/n)*s);own.push(i,j,k)}
  const I=[];
  const quad=(a,b,c,d,ex,ey,ez)=>{let ux=P[c*3]-P[a*3],uy=P[c*3+1]-P[a*3+1],uz=P[c*3+2]-P[a*3+2],vx=P[d*3]-P[b*3],vy=P[d*3+1]-P[b*3+1],vz=P[d*3+2]-P[b*3+2];
    if((uy*vz-uz*vy)*ex+(uz*vx-ux*vz)*ey+(ux*vy-uy*vx)*ez<0){const t=b;b=d;d=t}
    if(ux*ux+uy*uy+uz*uz<vx*vx+vy*vy+vz*vz)I.push(a,b,c,a,c,d);else I.push(a,b,d,b,c,d)};
  const id=(i,j,k)=>i+nx*j+sxy*k;
  for(let c=0;c<own.length;c+=3){const i=own[c],j=own[c+1],k=own[c+2],v0=F[id(i,j,k)],p0=v0>0,sg=p0?-1:1;
    if(j>0&&k>0&&(F[id(i+1,j,k)]>0)!==p0){const a=V[id(i,j-1,k-1)],b=V[id(i,j,k-1)],cc=V[id(i,j,k)],d=V[id(i,j-1,k)];if(a>=0&&b>=0&&d>=0)quad(a,b,cc,d,sg,0,0)}
    if(i>0&&k>0&&(F[id(i,j+1,k)]>0)!==p0){const a=V[id(i-1,j,k-1)],b=V[id(i,j,k-1)],cc=V[id(i,j,k)],d=V[id(i-1,j,k)];if(a>=0&&b>=0&&d>=0)quad(a,b,cc,d,0,sg,0)}
    if(i>0&&j>0&&(F[id(i,j,k+1)]>0)!==p0){const a=V[id(i-1,j-1,k)],b=V[id(i,j-1,k)],cc=V[id(i,j,k)],d=V[id(i-1,j,k)];if(a>=0&&b>=0&&d>=0)quad(a,b,cc,d,0,0,sg)}}
  return{P:new Float32Array(P),I:new Uint32Array(I),evals}}

/* ---------------------------------------------------------------- glove atlas layout (1024x512) */
const AW=1024,AH=512,PZ0=-.122,PZ1=.06,VMIN=-.08,CZ0=-.006,CZ1=.038;
const PALM={x0:18,w:448},FING={x0:522,w:224},CUFF={x0:768,w:128},STRP={x0:896,w:128};
const palmU=(x,y)=>(Math.atan2((y-.001)/.0145,-x/.034)+PI)/TAU,palmV=z=>(z-PZ0)/(PZ1-PZ0);
// finger chart (shared by all five chains): u around the finger (.25 pad side, .75 back), v along it with the joints aligned:
// 0 knuckle, .44 middle joint, .72 last joint, 1 tip. The chart starts at cutV (behind the knuckle on the back, past the crease on the pad side).
const VK=[0,.44,.72,1],cutVs=sp=>lerp(-.02,.1,sst(.3,-.7,sp)),cutV=u=>cutVs(sin(u*TAU-PI)),capV=u=>.851+.036*sin((u-.5)*TAU),fingV=v=>(v-VMIN)/(1-VMIN);

/* ---------------------------------------------------------------- the glove mesh: refine, bake, weight, chart */
function gloveMesh(SC,kit,vox){
  const{CH,SG,PD,sdf,chainDists}=SC,f=sdf;
  const lo=[-.047,-.036,-.112],hi=[.047,.028,.0065];   // the glove ends inside the cuff (open end hidden by cuff and sleeve)
  for(const ch of CH)for(const J of ch.J){lo[0]=mn(lo[0],J.x-.015);lo[1]=mn(lo[1],J.y-.015);lo[2]=mn(lo[2],J.z-.015);hi[0]=mx(hi[0],J.x+.015);hi[1]=mx(hi[1],J.y+.015);}
  const G=nets(f,lo,hi,vox),P0=G.P,I=G.I,nv=P0.length/3,NR=new Float32Array(nv*3);
  // project onto the iso-surface; smooth normals from the field gradient
  const e=.00035;
  for(let v=0;v<nv;v++){const x=P0[v*3],y=P0[v*3+1],z=P0[v*3+2];
    const f1=f(x+e,y-e,z-e),f2=f(x-e,y-e,z+e),f3=f(x-e,y+e,z-e),f4=f(x+e,y+e,z+e);
    let gx=f1-f2-f3+f4,gy=-f1-f2+f3+f4,gz=-f1+f2-f3+f4;const gl=sqrt(gx*gx+gy*gy+gz*gz)||1e-9;gx/=gl;gy/=gl;gz/=gl;
    const st=clamp((f1+f2+f3+f4)*.25/(gl/(4*e)),-.0015,.0015);P0[v*3]=x-gx*st;P0[v*3+1]=y-gy*st;P0[v*3+2]=z-gz*st;NR[v*3]=gx;NR[v*3+1]=gy;NR[v*3+2]=gz}
  // convexity (umbrella operator) for edge wear, SDF ambient occlusion
  const LS=new Float32Array(nv*3),LC=new Float32Array(nv);
  for(let t=0;t<I.length;t+=3)for(let k=0;k<3;k++){const a=I[t+k],b=I[t+(k+1)%3];for(let q=0;q<3;q++){LS[a*3+q]+=P0[b*3+q];LS[b*3+q]+=P0[a*3+q]}LC[a]++;LC[b]++}
  const AO=new Float32Array(nv),WE=new Float32Array(nv);
  for(let v=0;v<nv;v++){const x=P0[v*3],y=P0[v*3+1],z=P0[v*3+2],nx=NR[v*3],ny=NR[v*3+1],nz=NR[v*3+2];
    const q1=f(x+nx*.004,y+ny*.004,z+nz*.004),q2=f(x+nx*.011,y+ny*.011,z+nz*.011);
    AO[v]=clamp(1-1.4*(.55*clamp((.004-q1)/.004,0,1)+.45*clamp((.011-q2)/.011,0,1)),.18,1);
    const c=LC[v]||1,lx=LS[v*3]/c-x,ly=LS[v*3+1]/c-y,lz=LS[v*3+2]/c-z;WE[v]=-(lx*nx+ly*ny+lz*nz)/vox}
  // chain helpers
  const JP=CH.map((ch,c)=>{const S=SG[c],nrm=a=>{const l=Math.hypot(a[0],a[1],a[2]);return[a[0]/l,a[1]/l,a[2]/l]};
    const d0=[S[0].dx,S[0].dy,S[0].dz],d1=[S[1].dx,S[1].dy,S[1].dz],d2=[S[2].dx,S[2].dy,S[2].dz];
    return{J:ch.J,n:[c<4?nrm([d0[0],d0[1],d0[2]-1]):d0,nrm([d0[0]+d1[0],d0[1]+d1[1],d0[2]+d1[2]]),nrm([d1[0]+d2[0],d1[1]+d2[1],d1[2]+d2[2]])],b:c<4?[4+3*c,5+3*c,6+3*c]:[16,17,18]}});
  const SK=CH.map((ch,c)=>[c<4?0:.014,ch.cum[1],ch.cum[2],ch.tip]),DSV=SK.map(K=>(K[1]-K[0])/VK[1]);
  const vOf=(c,s)=>{const K=SK[c];const i=s>K[2]?2:s>K[1]?1:0;return VK[i]+(s-K[i])*(VK[i+1]-VK[i])/(K[i+1]-K[i])};
  const BL=[[.006,.011],[.0065,.0065],[.005,.005]],BLT=[[.004,.024],[.0075,.0075],[.0055,.0055]];
  const CI={dm:0,s:0,phi:0,sp:0};
  function chainInfo(c,x,y,z){const S=SG[c],ch=CH[c];let best=1e9,bk=0,bt=0;
    for(let k=0;k<3;k++){const s=S[k],dx=x-s.jx,dy=y-s.jy,dz=z-s.jz,t=dx*s.dx+dy*s.dy+dz*s.dz,tc=t<0?0:t>s.h?s.h:t,ex=dx-s.dx*tc,ey=dy-s.dy*tc,ez=dz-s.dz*tc,d2=ex*ex+ey*ey+ez*ez;if(d2<best){best=d2;bk=k;bt=t}}
    const s=S[bk];let t=bt;if(bk>0&&t<0)t=0;if(bk<2&&t>s.L)t=s.L;
    const dx=x-s.jx,dy=y-s.jy,dz=z-s.jz,qx=dx*s.xx+dy*s.xy+dz*s.xz,qy=dx*s.yx+dy*s.yy+dz*s.yz,ql=sqrt(qx*qx+qy*qy)||1e-9;
    CI.dm=sqrt(best);CI.s=ch.cum[bk]+t;CI.phi=Math.atan2(qy,-qx);CI.sp=qy/ql;return CI}
  const radAt=(c,s)=>{const ch=CH[c],R=ch.rad;if(s<=0)return R[0];if(s<ch.cum[1])return lerp(R[0],R[1],s/ch.L[0]);if(s<ch.cum[2])return lerp(R[1],R[2],(s-ch.cum[1])/ch.L[1]);return lerp(R[2],R[3],clamp((s-ch.cum[2])/ch.L[2],0,1))};
  // weights per vertex + chart scores F (0 palm, 1..5 chains): a vertex belongs to the chart with the highest score
  const SI=new Float32Array(nv*4),SW=new Float32Array(nv*4),FS=new Float32Array(nv*6);
  const W=new Float64Array(20),ES=new Float64Array(5);
  for(let v=0;v<nv;v++){const x=P0[v*3],y=P0[v*3+1],z=P0[v*3+2];
    chainDists(x,y,z);
    let m=1e9;for(let c=0;c<5;c++)m=mn(m,PD[c+1]);let es=0;for(let c=0;c<5;c++){ES[c]=Math.exp(-(PD[c+1]-m)/.0012);es+=ES[c]}
    W.fill(0);let as=0;for(let c=0;c<6;c++)FS[v*6+c]=c?-1:0;
    for(let c=0;c<5;c++){const sc=ES[c]/es;if(sc<.004)continue;const ci=chainInfo(c,x,y,z),r=radAt(c,ci.s);
      const memb=c<4?1-sst(r+.0022,r+.0085,ci.dm):1-sst(r+.003,r+.011,ci.dm),a=memb*sc;
      FS[v*6+c+1]=mn((a-.45)*.006,(vOf(c,ci.s)-cutVs(ci.sp))*DSV[c]);if(a<.003)continue;
      const jp=JP[c],bl=c<4?BL:BLT,J=jp.J,n=jp.n;
      const t0=(x-J[0].x)*n[0][0]+(y-J[0].y)*n[0][1]+(z-J[0].z)*n[0][2],t1=(x-J[1].x)*n[1][0]+(y-J[1].y)*n[1][1]+(z-J[1].z)*n[1][2],t2=(x-J[2].x)*n[2][0]+(y-J[2].y)*n[2][1]+(z-J[2].z)*n[2][2];
      const s0=sst(-bl[0][0],bl[0][1],t0),s1=sst(-bl[1][0],bl[1][1],t1),s2=sst(-bl[2][0],bl[2][1],t2);
      W[3]+=a*(1-s0);W[jp.b[0]]+=a*s0*(1-s1);W[jp.b[1]]+=a*s0*s1*(1-s2);W[jp.b[2]]+=a*s0*s1*s2;as+=a}
    W[3]+=mx(0,1-as);const hw=handW(z);for(let i=0;i<20;i++)W[i]*=hw;W[2]+=1-hw;
    let tot=0;for(let q=0;q<4;q++){let bi=0,bw=-1;for(let i=0;i<20;i++)if(W[i]>bw){bw=W[i];bi=i}
      if(bw<.004)bw=0;SI[v*4+q]=bi;SW[v*4+q]=bw;tot+=bw;W[bi]=-1}
    for(let q=0;q<4;q++)SW[v*4+q]/=tot}
  // vertex pool: original vertices + split points where a chart boundary crosses an edge (shared per edge, so no cracks)
  let cap=nv+8192,P=new Float32Array(cap*3),N=new Float32Array(cap*3),A=new Float32Array(cap*2),X=new Float32Array(cap*4),Y=new Float32Array(cap*4),np=nv;
  P.set(P0);N.set(NR);X.set(SI);Y.set(SW);for(let v=0;v<nv;v++){A[v*2]=AO[v];A[v*2+1]=WE[v]}
  const CHT=new Uint8Array(nv);for(let v=0;v<nv;v++){let b=0;for(let c=1;c<6;c++)if(FS[v*6+c]>FS[v*6+b])b=c;CHT[v]=b}
  const grow=()=>{cap*=2;const g=(a,k)=>{const b=new Float32Array(cap*k);b.set(a);return b};P=g(P,3);N=g(N,3);A=g(A,2);X=g(X,4);Y=g(Y,4)};
  const EC=new Map(),mw=new Map();
  function split(a,b,p,q){const key=a<b?a*nv+b:b*nv+a;let r=EC.get(key);if(r!==undefined)return r;
    const ga=FS[a*6+p]-FS[a*6+q],gb=FS[b*6+p]-FS[b*6+q],t=clamp(ga/((ga-gb)||1e-9),.04,.96);
    if(np>=cap)grow();r=np++;
    for(let k=0;k<3;k++){P[r*3+k]=lerp(P[a*3+k],P[b*3+k],t);N[r*3+k]=lerp(N[a*3+k],N[b*3+k],t)}
    const nl=Math.hypot(N[r*3],N[r*3+1],N[r*3+2])||1;for(let k=0;k<3;k++)N[r*3+k]/=nl;
    A[r*2]=lerp(A[a*2],A[b*2],t);A[r*2+1]=lerp(A[a*2+1],A[b*2+1],t);
    mw.clear();for(let k=0;k<4;k++){const ia=X[a*4+k],ib=X[b*4+k];mw.set(ia,(mw.get(ia)||0)+Y[a*4+k]*(1-t));mw.set(ib,(mw.get(ib)||0)+Y[b*4+k]*t)}
    const L=[...mw.entries()].sort((u,w)=>w[1]-u[1]);let tot=0;for(let k=0;k<4;k++){const e2=L[k]||[0,0];X[r*4+k]=e2[0];Y[r*4+k]=e2[1];tot+=e2[1]}for(let k=0;k<4;k++)Y[r*4+k]/=tot;
    EC.set(key,r);return r}
  const TV=[],TC=[];
  for(let t=0;t<I.length;t+=3){let a=I[t],b=I[t+1],c=I[t+2];const ca=CHT[a],cb=CHT[b],cc=CHT[c];
    if(ca===cb&&cb===cc){TV.push(a,b,c);TC.push(ca);continue}
    if(ca!==cb&&cb!==cc&&ca!==cc){const ch=ca;TV.push(a,b,c);TC.push(ch);continue}
    if(ca===cc){const o=a;a=c;c=b;b=o}else if(cb===cc){const o=a;a=b;b=c;c=o}   // rotate: a,b share a chart, c is the odd one
    const p=CHT[a],q=CHT[c],x1=split(a,c,p,q),y1=split(b,c,p,q);
    TV.push(a,b,y1,a,y1,x1,x1,y1,c);TC.push(p,p,q)}
  // per-(vertex,chart) UVs
  const UVC=new Map();
  function uvOf(v,ch){const k=v*6+ch;let r=UVC.get(k);if(r)return r;const x=P[v*3],y=P[v*3+1],z=P[v*3+2];
    if(ch===0)r=[palmU(x,y),palmV(z)];else{const ci=chainInfo(ch-1,x,y,z);r=[(ci.phi+PI)/TAU,fingV(vOf(ch-1,ci.s))]}
    UVC.set(k,r);return r}
  const nt=TC.length,pos=new Float32Array(nt*9),nor=new Float32Array(nt*9),uv=new Float32Array(nt*6),col=new Float32Array(nt*9),si=new Float32Array(nt*12),sw=new Float32Array(nt*12);
  const tu=[0,0,0],tv=[0,0,0];
  for(let t=0;t<nt;t++){const ch=TC[t];
    for(let k=0;k<3;k++){const r=uvOf(TV[t*3+k],ch);tu[k]=r[0];tv[k]=r[1]}
    if(mx(tu[0],tu[1],tu[2])-mn(tu[0],tu[1],tu[2])>.5)for(let k=0;k<3;k++)if(tu[k]<.5)tu[k]+=1;
    for(let k=0;k<3;k++){const v=TV[t*3+k],o=t*3+k;
      for(let q=0;q<3;q++){pos[o*3+q]=P[v*3+q];nor[o*3+q]=N[v*3+q]}
      uv[o*2]=ch===0?(PALM.x0+tu[k]*PALM.w)/AW:(FING.x0+tu[k]*FING.w)/AW;uv[o*2+1]=tv[k];
      const ao=A[v*2]*.88,w=sst(.25,.9,A[v*2+1])*.16;col[o*3]=mn(1,ao*(1+w));col[o*3+1]=mn(1,ao*(1+w*.95));col[o*3+2]=mn(1,ao*(1+w*.9));
      for(let q=0;q<4;q++){si[o*4+q]=X[v*4+q];sw[o*4+q]=Y[v*4+q]}}}
  return{pos,nor,uv,col,si,sw,stats:{verts:nv,tris:nt,evals:G.evals}}}

/* ---------------------------------------------------------------- collector: parts grouped per material, mirrored at the end */
const Z3=[0,0,0],O3=[1,1,1],_m=new M4(),_q=new Q4(),_e=new EU(),_p=new V3(),_s=new V3();
function projUV(p,n,d){const cnt=p.length/3,a=new Float32Array(cnt*2);
  for(let t=0;t<cnt;t+=3){let nx=0,ny=0,nz=0;for(let k=0;k<3;k++){nx+=n[(t+k)*3];ny+=n[(t+k)*3+1];nz+=n[(t+k)*3+2]}nx=abs(nx);ny=abs(ny);nz=abs(nz);
    for(let k=0;k<3;k++){const i=t+k,x=p[i*3],y=p[i*3+1],z=p[i*3+2];if(nx>=ny&&nx>=nz){a[i*2]=z*d;a[i*2+1]=y*d}else if(ny>=nz){a[i*2]=x*d;a[i*2+1]=z*d}else{a[i*2]=x*d;a[i*2+1]=y*d}}}return a}
function fillSkin(n,bi,wi){const si=new Float32Array(n*4),sw=new Float32Array(n*4);
  for(let i=0;i<n;i++)for(let q=0;q<bi.length;q++){si[i*4+q]=bi[q];sw[i*4+q]=wi[q]}return{si,sw}}
class Col{
  constructor(mir,kit){this.mir=mir;this.kit=kit;this.parts={}}
  put(key,o){(this.parts[key]||(this.parts[key]=[])).push(o)}
  // rigid part authored in the local frame of bone `bone` (bm = that bone's bind matrix in arm space)
  add(key,src,o,bone,bm){o=o||{};const g=src.index?src.toNonIndexed():src.clone(),r=o.r||Z3;
    _e.set(r[0],r[1],r[2],o.ro||'XYZ');_m.compose(_p.fromArray(o.p||Z3),_q.setFromEuler(_e),_s.fromArray(o.s||O3));
    if(o.m)_m.premultiply(o.m);if(bm)_m.premultiply(bm);g.applyMatrix4(_m);
    const pos=g.attributes.position.array,nor=g.attributes.normal.array,n=pos.length/3;
    if(_m.determinant()<0)for(let t=0;t<n;t+=3)for(let q=0;q<3;q++){let a=pos[(t+1)*3+q];pos[(t+1)*3+q]=pos[(t+2)*3+q];pos[(t+2)*3+q]=a;a=nor[(t+1)*3+q];nor[(t+1)*3+q]=nor[(t+2)*3+q];nor[(t+2)*3+q]=a}
    const uv=projUV(pos,nor,o.d||this.kit.DENS[key]||this.kit.DENS.metal),col=new Float32Array(n*3),cc=Array.isArray(o.c)?o.c:this.kit.lin(o.c===undefined?0xffffff:o.c,o.k||1);
    for(let i=0;i<n;i++){col[i*3]=cc[0];col[i*3+1]=cc[1];col[i*3+2]=cc[2]}
    const sk=o.w?fillSkin(n,o.w[0],o.w[1]):fillSkin(n,[bone],[1]);
    this.put(key,{pos:new Float32Array(pos),nor:new Float32Array(nor),uv,col,si:sk.si,sw:sk.sw});g.dispose()}
  // raw triangle arrays (right-hand authoring), offset along z into arm space
  raw(key,d,dz){const pos=new Float32Array(d.pos);if(dz)for(let i=2;i<pos.length;i+=3)pos[i]+=dz;this.put(key,{pos,nor:d.nor,uv:d.uv,col:d.col,si:d.si,sw:d.sw})}
  mesh(mats){const keys=Object.keys(this.parts);let n=0;for(const k of keys)for(const p of this.parts[k])n+=p.pos.length/3;
    const P=new Float32Array(n*3),N=new Float32Array(n*3),U=new Float32Array(n*2),C=new Float32Array(n*3),SI=new Float32Array(n*4),SW=new Float32Array(n*4);
    const g=new THREE.BufferGeometry(),ms=[];let o=0;
    keys.forEach((k,mi)=>{const s0=o;for(const p of this.parts[k]){P.set(p.pos,o*3);N.set(p.nor,o*3);U.set(p.uv,o*2);C.set(p.col,o*3);SI.set(p.si,o*4);SW.set(p.sw,o*4);o+=p.pos.length/3}
      g.addGroup(s0,o-s0,mi);ms.push(mats[k])});
    if(this.mir){for(let i=0;i<n;i++){P[i*3]=-P[i*3];N[i*3]=-N[i*3]}
      const sw=(A,w)=>{for(let t=0;t<n;t+=3)for(let q=0;q<w;q++){const a=A[(t+1)*w+q];A[(t+1)*w+q]=A[(t+2)*w+q];A[(t+2)*w+q]=a}};
      sw(P,3);sw(N,3);sw(U,2);sw(C,3);sw(SI,4);sw(SW,4)}
    g.setAttribute('position',new THREE.BufferAttribute(P,3));g.setAttribute('normal',new THREE.BufferAttribute(N,3));g.setAttribute('uv',new THREE.BufferAttribute(U,2));
    g.setAttribute('color',new THREE.BufferAttribute(C,3));g.setAttribute('skinIndex',new THREE.BufferAttribute(SI,4));g.setAttribute('skinWeight',new THREE.BufferAttribute(SW,4));
    g.computeBoundingSphere();this.parts={};return new THREE.SkinnedMesh(g,ms)}}

/* parametric grid surface -> raw triangles with smooth normals from the grid */
function grid(nu,nv,wrapU,fn,attr){const W=nu+1,Hh=nv+1,Pp=new Float32Array(W*Hh*3),Nn=new Float32Array(W*Hh*3);
  for(let j=0;j<Hh;j++)for(let i=0;i<W;i++){const p=fn(i/nu,j/nv,i,j),o=(j*W+i)*3;Pp[o]=p[0];Pp[o+1]=p[1];Pp[o+2]=p[2]}
  const at=(i,j,q)=>{if(wrapU){i=((i%nu)+nu)%nu}else i=clamp(i,0,nu);j=clamp(j,0,nv);return Pp[(j*W+i)*3+q]};
  for(let j=0;j<Hh;j++)for(let i=0;i<W;i++){const ux=at(i+1,j,0)-at(i-1,j,0),uy=at(i+1,j,1)-at(i-1,j,1),uz=at(i+1,j,2)-at(i-1,j,2),vx=at(i,j+1,0)-at(i,j-1,0),vy=at(i,j+1,1)-at(i,j-1,1),vz=at(i,j+1,2)-at(i,j-1,2);
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const l=Math.hypot(nx,ny,nz)||1;const o=(j*W+i)*3;Nn[o]=nx/l;Nn[o+1]=ny/l;Nn[o+2]=nz/l}
  const nt=nu*nv*2,pos=new Float32Array(nt*9),nor=new Float32Array(nt*9),uv=new Float32Array(nt*6),col=new Float32Array(nt*9),si=new Float32Array(nt*12),sw=new Float32Array(nt*12);
  let t=0;const cache=new Map();
  const vtx=(i,j,o)=>{const q=(j*W+i)*3;for(let k=0;k<3;k++){pos[o*3+k]=Pp[q+k];nor[o*3+k]=Nn[q+k]}
    let a=cache.get(q);if(!a){a=attr(i/nu,j/nv,Pp[q],Pp[q+1],Pp[q+2]);cache.set(q,a)}
    uv[o*2]=a.uv[0];uv[o*2+1]=a.uv[1];col[o*3]=a.c[0];col[o*3+1]=a.c[1];col[o*3+2]=a.c[2];for(let k=0;k<4;k++){si[o*4+k]=a.si[k]||0;sw[o*4+k]=a.sw[k]||0}};
  for(let j=0;j<nv;j++)for(let i=0;i<nu;i++){vtx(i,j,t*3);vtx(i+1,j,t*3+1);vtx(i+1,j+1,t*3+2);t++;vtx(i,j,t*3);vtx(i+1,j+1,t*3+1);vtx(i,j+1,t*3+2);t++}
  return{pos,nor,uv,col,si,sw}}
function cat(list){let n=0;for(const d of list)n+=d.pos.length/3;const o={pos:new Float32Array(n*3),nor:new Float32Array(n*3),uv:new Float32Array(n*2),col:new Float32Array(n*3),si:new Float32Array(n*4),sw:new Float32Array(n*4)};
  let k=0;for(const d of list){const c=d.pos.length/3;o.pos.set(d.pos,k*3);o.nor.set(d.nor,k*3);o.uv.set(d.uv,k*2);o.col.set(d.col,k*3);o.si.set(d.si,k*4);o.sw.set(d.sw,k*4);k+=c}return o}

/* hard shells moulded onto the sculpt (knuckle guard, finger plates): ray-cast an outline grid onto the surface,
   offset along the surface normal with a bevelled thickness profile, plus a lip down to the glove */
function shell(SC,kit,nu,nv,ray,thick,color,bone,gap){const f=SC.sdf,S=[],Nn=[];
  const e=.0003,grad=(x,y,z,o)=>{const f1=f(x+e,y-e,z-e),f2=f(x-e,y-e,z+e),f3=f(x-e,y+e,z-e),f4=f(x+e,y+e,z+e);
    let gx=f1-f2-f3+f4,gy=-f1-f2+f3+f4,gz=-f1+f2-f3+f4;const l=Math.hypot(gx,gy,gz)||1;o[0]=gx/l;o[1]=gy/l;o[2]=gz/l;return(f1+f2+f3+f4)*.25},G=[0,0,0];
  for(let j=0;j<=nv;j++)for(let i=0;i<=nu;i++){const r=ray(i/nu,j/nv);let t=0,bt=0,bd=1e9;
    for(let k=0;k<64;k++){const d=f(r[0]+r[3]*t,r[1]+r[4]*t,r[2]+r[5]*t);if(d<bd){bd=d;bt=t}if(d<1e-5)break;t+=d*.9;if(t>.065)break}
    let x=r[0]+r[3]*bt,y=r[1]+r[4]*bt,z=r[2]+r[5]*bt;
    if(bd>1e-4)for(let k=0;k<4;k++){const d=grad(x,y,z,G);x-=G[0]*d;y-=G[1]*d;z-=G[2]*d}   // ray missed (outline edge): pull the closest approach onto the surface
    grad(x,y,z,G);S.push([x,y,z]);Nn.push([G[0],G[1],G[2]])}
  // smooth the projected normals a little so the shell reads as one moulded piece
  const W=nu+1,NS=Nn.map((n,q)=>{const i=q%W,j=(q/W)|0;let a=[0,0,0];for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++){const ii=clamp(i+di,0,nu),jj=clamp(j+dj,0,nv),m=Nn[jj*W+ii];a[0]+=m[0];a[1]+=m[1];a[2]+=m[2]}const l=Math.hypot(a[0],a[1],a[2]);return[a[0]/l,a[1]/l,a[2]/l]});
  const top=(u,v,i,j)=>{const q=j*W+i,s=S[q],n=NS[q],h=gap+thick(u,v);return[s[0]+n[0]*h,s[1]+n[1]*h,s[2]+n[2]*h]};
  const at=(u,v,x,y,z)=>({uv:[x*kit.DENS.metal,z*kit.DENS.metal],c:color(u,v),si:[bone],sw:[1]});
  const a=grid(nu,nv,false,top,at);
  // lip: a narrow band from the outline edge down to the glove surface
  const ring=[];for(let i=0;i<nu;i++)ring.push([i,0]);for(let j=0;j<nv;j++)ring.push([nu,j]);for(let i=nu;i>0;i--)ring.push([i,nv]);for(let j=nv;j>0;j--)ring.push([0,j]);
  const L=ring.length,lip=grid(L,1,true,(u,v,i,j)=>{const[a1,b1]=ring[i%L],q=b1*W+a1,s=S[q],n=NS[q],h=j?gap+thick(a1/nu,b1/nv):gap*.3;return[s[0]+n[0]*h,s[1]+n[1]*h,s[2]+n[2]*h]},
    (u,v,x,y,z)=>{const[a1,b1]=ring[Math.round(u*L)%L];const c=color(a1/nu,b1/nv);return{uv:[x*kit.DENS.metal,z*kit.DENS.metal],c:[c[0]*1.15,c[1]*1.15,c[2]*1.15],si:[bone],sw:[1]}});
  return cat([a,lip])}

/* ---------------------------------------------------------------- glove atlas: colour + (height, roughness) painted per chart */
function paintAtlas(kit,CRS){const T=kit.T;
  const PAT={
    weave:T.pixels(16,(u,v,x,y)=>{const a=sin(PI*((x&3)+.5)/4),b=sin(PI*((y&3)+.5)/4),w=(((x>>2)+(y>>2))&1)?a:b,rip=(x===0||y===0)?.3:0,k=clamp(.3+.4*w+rip,0,1)*255;return[k,k,k]}),
    grain:T.pixels(96,(u,v)=>{const c=T.cell(u,v,30,7),n=T.fbm(u,v,12,2,11),k=clamp(.3+.55*c+.15*n,0,1)*255;return[k,k,k]}),
    rib:T.canvas(6,6,x=>{for(let i=0;i<6;i++){const k=(128+100*sin(i/6*TAU))|0;x.fillStyle=`rgb(${k},${k},${k})`;x.fillRect(i,0,1,6)}})};
  // c colour, h height, r roughness (0..255), p detail pattern, a its strength
  const S={leather:{c:'#514338',h:150,r:168,p:'grain',a:.3},fabric:{c:'#212027',h:140,r:214,p:'weave',a:.5},gusset:{c:'#2b2930',h:134,r:220,p:'weave',a:.38},
    cap:{c:'#463a31',h:166,r:150,p:'grain',a:.36},overlay:{c:'#3d342e',h:178,r:160,p:'grain',a:.32},knit:{c:'#1b1a1f',h:128,r:236,p:'rib',a:.7},
    cuff:{c:'#322e35',h:150,r:172,p:'grain',a:.26},strap:{c:'#262329',h:164,r:160,p:'grain',a:.22}};
  const hr=(h,r)=>`rgb(${h|0},${r|0},0)`;
  function panel(x,m,st,path){x.save();x.beginPath();path(x);x.clip();const W=x.canvas.width,H=x.canvas.height;
    x.fillStyle=m?hr(st.h,st.r):st.c;x.fillRect(0,0,W,H);
    x.globalCompositeOperation='overlay';x.globalAlpha=m?mn(1,st.a*1.5):st.a;x.fillStyle=x.createPattern(PAT[st.p],'repeat');x.fillRect(0,0,W,H);
    x.restore()}
  const off=(p,d)=>d?p.map((q,i)=>{const a=p[mx(0,i-1)],b=p[mn(p.length-1,i+1)],tx=b[0]-a[0],ty=b[1]-a[1],l=Math.hypot(tx,ty)||1;return[q[0]-ty/l*d,q[1]+tx/l*d]}):p;
  function seam(x,m,pts,st,thread){x.save();x.lineCap='round';x.lineJoin='round';
    const line=(o,w,s,dash)=>{const q=off(pts,o);x.beginPath();x.moveTo(q[0][0],q[0][1]);for(let i=1;i<q.length;i++)x.lineTo(q[i][0],q[i][1]);x.lineWidth=w;x.strokeStyle=s;x.setLineDash(dash||[]);x.stroke()};
    if(!m){line(0,2,'rgba(12,10,15,.9)');line(1.1,.9,'rgba(150,140,155,.16)');for(const o of st)line(o,1.2,thread||'#787080',[2.6,2])}
    else{line(0,2.4,hr(36,246));line(1.3,1.1,hr(168,200));for(const o of st)line(o,1.4,hr(222,205),[2.6,2])}
    x.restore()}
  function ribs(x,m,x0,y0,x1,y1,p,vert){x.save();x.beginPath();x.rect(x0,y0,x1-x0,y1-y0);x.clip();
    for(let t=(vert?x0:y0);t<(vert?x1:y1);t+=p){x.beginPath();if(vert){x.moveTo(t,y0);x.lineTo(t,y1)}else{x.moveTo(x0,t);x.lineTo(x1,t)}
      x.lineWidth=p*.42;x.strokeStyle=m?hr(84,240):'rgba(8,6,10,.3)';x.stroke()}x.restore()}
  function dots(x,m,x0,y0,x1,y1,sp,r){x.save();x.beginPath();x.rect(x0,y0,x1-x0,y1-y0);x.clip();x.fillStyle=m?hr(186,128):'rgba(20,17,22,.34)';
    for(let j=0,y=y0;y<y1+sp;y+=sp*.87,j++)for(let xx=x0+(j&1)*sp*.5;xx<x1+sp;xx+=sp){x.beginPath();x.arc(xx,y,r,0,TAU);x.fill()}x.restore()}
  const rrect=(x,a,b,w,h,r)=>{x.moveTo(a+r,b);x.arcTo(a+w,b,a+w,b+h,r);x.arcTo(a+w,b+h,a,b+h,r);x.arcTo(a,b+h,a,b,r);x.arcTo(a,b,a+w,b,r);x.closePath()};
  const rrPts=(a,b,w,h,r)=>{const p=[];const arc=(cx,cy,a0)=>{for(let i=0;i<=6;i++){const t=a0+i/6*PI/2;p.push([cx+cos(t)*r,cy+sin(t)*r])}};
    arc(a+w-r,b+r,-PI/2);arc(a+w-r,b+h-r,0);arc(a+r,b+h-r,PI/2);arc(a+r,b+r,PI);p.push(p[0]);return p};
  // palm chart: u around the hand (0/1 pinky edge, .25 palm, .5 thumb side, .75 back), v along z
  function palmChart(x,m){const W=PALM.w,H=AH,zY=z=>(PZ1-z)/(PZ1-PZ0)*H,uX=u=>u*W,yW=zY(-.0045);
    panel(x,m,S.leather,q=>q.rect(0,0,W,H));
    dots(x,m,uX(.12),zY(-.036),uX(.3),zY(-.08),4.4,.85);
    panel(x,m,S.fabric,q=>q.rect(uX(.565),yW,uX(.935)-uX(.565),H-yW));
    ribs(x,m,uX(.575),zY(-.059),uX(.925),zY(-.07),3.2);
    const a=uX(.335),b=zY(-.043),w=uX(.535)-a,h=zY(-.095)-b;panel(x,m,S.overlay,q=>rrect(q,a,b,w,h,12));seam(x,m,rrPts(a,b,w,h,12),[3],'#b45c34');
    // palm creases (probed on the sculpt): soft grooves
    x.save();x.lineCap='round';x.lineJoin='round';
    for(const L of CRS||[]){const q=L.map(p=>[uX(p[0]),H-p[1]*H]),path=()=>{x.beginPath();x.moveTo(q[0][0],q[0][1]);for(let i=1;i<q.length-1;i++)x.quadraticCurveTo(q[i][0],q[i][1],(q[i][0]+q[i+1][0])/2,(q[i][1]+q[i+1][1])/2);x.lineTo(q[q.length-1][0],q[q.length-1][1])};
      path();x.lineWidth=9;x.strokeStyle=m?'rgba(110,228,0,.3)':'rgba(10,8,12,.07)';x.stroke();
      path();x.lineWidth=3;x.strokeStyle=m?'rgba(96,232,0,.45)':'rgba(10,8,12,.09)';x.stroke()}
    x.restore();
    panel(x,m,S.knit,q=>q.rect(0,0,W,yW));
    seam(x,m,[[uX(.565),yW],[uX(.565),H]],[3.2]);seam(x,m,[[uX(.935),yW],[uX(.935),H]],[-3.2]);seam(x,m,[[-4,yW],[W+4,yW]],[-3]);}
  // finger chart (all five chains): u around the finger, v knuckle (0) .. tip (1), joints aligned
  function fingerChart(x,m){const W=FING.w,H=AH,vY=v=>(1-v)/(1-VMIN)*H,uX=u=>u*W,curve=(fn,o)=>{const p=[];for(let i=-3;i<=43;i++){const u=i/40;p.push([uX(u),vY(fn(u)+(o||0))])}return p};
    panel(x,m,S.gusset,q=>q.rect(0,0,W,H));
    panel(x,m,Object.assign({},S.leather,{c:'#433830'}),q=>q.rect(uX(.085),0,uX(.415)-uX(.085),H));   // finger pads
    panel(x,m,S.fabric,q=>q.rect(uX(.585),0,uX(.915)-uX(.585),H));
    ribs(x,m,uX(.6),vY(.5),uX(.9),vY(.39),2.8);ribs(x,m,uX(.6),vY(.76),uX(.9),vY(.68),2.6);
    const cp=curve(capV),capPath=q=>{q.moveTo(cp[0][0],-2);for(const p of cp)q.lineTo(p[0],p[1]);q.lineTo(cp[cp.length-1][0],-2);q.closePath()};
    panel(x,m,S.cap,capPath);
    x.save();x.beginPath();capPath(x);x.clip();dots(x,m,uX(.12),0,uX(.38),vY(.84),3.8,1);x.restore();
    for(const[u,o]of[[.085,3],[.415,-3],[.585,3],[.915,-3]])seam(x,m,[[uX(u),vY(capV(u))],[uX(u),vY(cutV(u))+2]],[o]);
    seam(x,m,cp,[-3]);
    seam(x,m,curve(cutV,.012),[3]);
    // fingertip pole: fade every pattern out so the converging u lines do not pinch into a star
    const gr=x.createLinearGradient(0,0,0,vY(.95)),c0=m?hr(S.cap.h,S.cap.r):S.cap.c;gr.addColorStop(0,c0);gr.addColorStop(.45,c0);gr.addColorStop(1,m?'rgba(166,150,0,0)':'rgba(61,55,59,0)');
    x.fillStyle=gr;x.fillRect(0,0,W,vY(.95));}
  function cuffChart(x,m){const W=CUFF.w,H=AH;
    panel(x,m,S.cuff,q=>q.rect(0,0,W,H));
    x.save();const gr=x.createLinearGradient(0,0,W,0),e0=m?hr(196,150):'rgba(8,6,10,.5)',e1=m?'rgba(150,172,0,0)':'rgba(0,0,0,0)';
    gr.addColorStop(0,e0);gr.addColorStop(.09,e1);gr.addColorStop(.91,e1);gr.addColorStop(1,e0);x.fillStyle=gr;x.fillRect(0,0,W,H);x.restore();
    x.fillStyle=m?hr(176,170):'#a8532f';x.fillRect(W-11,0,2,H);
    seam(x,m,[[13,-4],[13,H+4]],[-3]);seam(x,m,[[W-16,-4],[W-16,H+4]],[3]);}
  function strapChart(x,m){const W=STRP.w,H=AH;
    panel(x,m,S.strap,q=>q.rect(0,0,W,H));
    seam(x,m,[[14,-4],[14,H+4]],[0]);seam(x,m,[[W-14,-4],[W-14,H+4]],[0]);
    x.save();x.beginPath();rrect(x,30,H-70,W-60,50,10);x.fillStyle=m?hr(118,205):'rgba(10,8,12,.4)';x.fill();x.restore();
    ribs(x,m,34,H-66,W-34,H-24,4,true);}
  // paint each chart into its atlas slot; the wrapping charts are painted three times (shifted by one period) so seams have margins
  const out=[0,1].map(m=>{const c=T.canvas(AW,AH),x=c.getContext('2d');
    const chart=(w,fn)=>{const t=T.canvas(w,AH);fn(t.getContext('2d'),m);return t};
    const slot=(x0,x1,offs,img)=>{x.save();x.beginPath();x.rect(x0,0,x1-x0,AH);x.clip();for(const o of offs)x.drawImage(img,o,0);x.restore()};
    slot(0,512,[PALM.x0-PALM.w,PALM.x0,PALM.x0+PALM.w],chart(PALM.w,palmChart));
    slot(512,768,[FING.x0-FING.w,FING.x0,FING.x0+FING.w],chart(FING.w,fingerChart));
    slot(CUFF.x0,CUFF.x0+CUFF.w,[CUFF.x0],chart(CUFF.w,cuffChart));slot(STRP.x0,AW,[STRP.x0],chart(STRP.w,strapChart));return c});
  return{map:T.tex(out[0],{srgb:true,wrap:false}),hr:T.tex(out[1],{wrap:false})}}

let MATS=null;
function getMats(MAT,kit,D){if(MATS)return MATS;const A=paintAtlas(kit,D.creases);
  // height (R) drives a bump map, roughness (G) the roughness map: one texture, no CPU normal-map pass
  const glove=new THREE.MeshStandardMaterial({map:A.map,bumpMap:A.hr,bumpScale:.0011,roughnessMap:A.hr,roughness:1,metalness:0,vertexColors:true,skinning:true});
  MATS={glove,fabric:MAT.sk.fabric,metal:MAT.sk.metal,led:MAT.sk.led,heat:MAT.sk.heat};return MATS}

/* ---------------------------------------------------------------- hand-frame parts (built once for the right hand) */
let DATA=null,COMMON=null,VOX=.0028;
const CUFF_C=[0,.0015],CUFF_P=[[-.0058,0],[-.0055,.0012],[-.0046,.0023],[-.0032,.003],[-.0005,.0029],[.01,.0028],[.022,.0028],[.03,.0029],[.0328,.0032],[.035,.0034],[.0366,.0031],[.0376,.002],[.038,.0007],[.038,0]];
const STRAP_T0=-.55,STRAP_T1=2.72,STRAP_Z=[.0105,.0255];
function handData(kit){if(DATA)return DATA;const t0=performance.now(),{FX,FZ,C,lin}=kit;
  const SC=makeSculpt(kit),f=SC.sdf,t1=performance.now();
  const glove=gloveMesh(SC,kit,VOX),t2=performance.now();
  // knuckle guard: a moulded, bevelled shell following the knuckle curve, lobed over each knuckle, segmented between them
  const zk=x=>{if(x<=FX[0])return FZ[0]+(x-FX[0])*.3*(FZ[1]-FZ[0])/(FX[1]-FX[0]);for(let i=0;i<3;i++)if(x<=FX[i+1])return lerp(FZ[i],FZ[i+1],(x-FX[i])/(FX[i+1]-FX[i]));return FZ[3]+(x-FX[3])*.3*(FZ[3]-FZ[2])/(FX[3]-FX[2])};
  const lob=x=>{let s=0;for(let i=0;i<4;i++)s+=Math.exp(-(((x-FX[i])/.0068)**2));return mn(1,s)};
  const gro=x=>{let s=0;for(let i=0;i<3;i++)s+=Math.exp(-(((x-(FX[i]+FX[i+1])/2)/.0011)**2));return s};
  const xL=-.0372,xR=.0352,gw=u=>.021*(.62+.38*sqrt(sin(PI*u))),zf=x=>zk(x)+.001-.0035*lob(x);
  const cg=lin(C.gun,1.3),co=lin(C.org,1.1),cw=lin(C.gun,2.3);
  const guard=shell(SC,kit,52,15,(u,v)=>{const x=lerp(xL,xR,u),z=lerp(zf(x)+gw(u),zf(x),v);return[x,.05,z,0,-1,0]},
    (u,v)=>{const x=lerp(xL,xR,u),w=gw(u),e=mn(u*(xR-xL),(1-u)*(xR-xL),v*w,(1-v)*w),b=sst(0,.003,e);
      return .0008+.0042*Math.pow(sst(0,.0045,e),.7)+.0009*lob(x)*sin(PI*v)*b-.0014*gro(x)*b},
    (u,v)=>{const x=lerp(xL,xR,u);if(v>.1&&v<.17&&x>-.03&&x<.028)return co;   // edge wear: lighter bevel so the guard reads as a moulded part edge-on
      const e=sst(.1,0,mn(v,1-v,u*5,(1-u)*5))*.85+.15*lob(x)*sin(PI*v);return[lerp(cg[0],cw[0],e),lerp(cg[1],cw[1],e),lerp(cg[2],cw[2],e)]},3,.0009);
  // gauntlet cuff around the wrist (probed onto the sculpt), rolled lips, orange piping painted in the atlas
  // wrist cross-section radius around the cuff axis: a (theta, z) table sphere-traced inward once, sampled bilinearly
  const NT=64,NZ=13,Z0=-.0065,Z1=.027,RT=new Float32Array(NT*NZ);
  for(let k=0;k<NZ;k++){const z=Z0+(Z1-Z0)*k/(NZ-1);for(let i=0;i<NT;i++){const th=i/NT*TAU,dx=cos(th),dy=sin(th);let r=.046;
    for(let q=0;q<10;q++){const d=f(CUFF_C[0]+dx*r,CUFF_C[1]+dy*r,z);r-=d*.97;if(d<2e-5&&d>-2e-5)break}RT[k*NT+i]=r}}
  const rs=(th,z)=>{let a=(th/TAU%1+1)%1*NT,b=clamp((z-Z0)/(Z1-Z0),0,1)*(NZ-1);const i0=Math.floor(a),k0=mn(Math.floor(b),NZ-2),fa=a-i0,fb=b-k0,i1=(i0+1)%NT,j0=i0%NT;
    return lerp(lerp(RT[k0*NT+j0],RT[k0*NT+i1],fa),lerp(RT[(k0+1)*NT+j0],RT[(k0+1)*NT+i1],fa),fb)};
  const NP=CUFF_P.length-1;
  const cuff=grid(64,NP,true,(u,v,i,j)=>{const th=u*TAU,p=CUFF_P[j],r=rs(th,p[0])+.0006+p[1];return[CUFF_C[0]+cos(th)*r,CUFF_C[1]+sin(th)*r,p[0]]},
    (u,v,x,y,z)=>{const h=handW(z),cz=(z-CZ0)/(CZ1-CZ0);return{uv:[(CUFF.x0+clamp(cz,0,1)*CUFF.w)/AW,1-u],c:[1,1,1],si:[3,2],sw:[h,1-h]}});
  // strap over the cuff, raised with bevelled edges, tapering to a rounded tab on the thumb side
  const strap=grid(48,8,false,(u,v)=>{const th=lerp(STRAP_T0,STRAP_T1,u),zc=(STRAP_Z[0]+STRAP_Z[1])/2;let hw=(STRAP_Z[1]-STRAP_Z[0])/2;
      const te=sst(STRAP_T1-.28,STRAP_T1,th);hw*=sqrt(mx(0,1-te*te))*.9+.1;const z=zc+(v-.5)*2*hw,b=sst(0,.2,v)*sst(1,.8,v);
      const r=rs(th,z)+.0006+.0026+.0018*b+.0012*te;return[CUFF_C[0]+cos(th)*r,CUFF_C[1]+sin(th)*r,z]},
    (u,v,x,y,z)=>{const h=handW(z);return{uv:[(STRP.x0+v*STRP.w)/AW,1-u],c:[1,1,1],si:[3,2],sw:[h,1-h]}});
  DATA={glove,guard,cuff,strap,rs,creases:SC.CR.map(L=>L.map(p=>[palmU(p[0],p[1]),palmV(p[2])])),ms:{sculpt:t1-t0,glove:t2-t1,total:performance.now()-t0},stats:glove.stats};
  return DATA}

/* buckle, pull tab and status LED on the strap (blended wrist weights so they ride with the cuff) */
function handHardware(col,kit,D,bm){const{RB,C}=kit;
  const put=(key,g,th,z,lift,o)=>{const r=D.rs(th,z)+.0006+.0028+lift,h=handW(z);
    col.add(key,g,Object.assign({p:[CUFF_C[0]+cos(th)*r,CUFF_C[1]+sin(th)*r,z],r:[0,0,th-PI/2],w:[[3,2],[h,1-h]]},o),3,bm)};
  const zc=(STRAP_Z[0]+STRAP_Z[1])/2,tb=STRAP_T0+.32;
  put('metal',RB(.009,.0042,.0215,.0016,2),tb,zc,.0036,{c:C.gun});
  put('metal',RB(.0058,.0016,.017,.0006),tb,zc,.0059,{c:C.steel,k:.9});
  put('led',RB(.0026,.0012,.0042,.0005,1),tb+.06,zc,.0062,{c:C.cyan,k:4});
  put('metal',RB(.0105,.0026,.0118,.0011,2),STRAP_T1+.1,zc,.0032,{c:C.org,k:1.1})}

/* forearm: folded sleeve, bevelled bracers with off-white inserts, launcher (left) or heat cell (right) */
const SLV=[[-.036,.004],[-.033,.022],[-.026,.036],[-.012,.047],[0,.051],[.06,.0495],[.12,.0465],[.18,.042],[.205,.0385],[.222,.034],[.233,.0285]];
const slvR=z=>{for(let i=0;i<SLV.length-1;i++)if(z<=SLV[i+1][0]){const t=(z-SLV[i][0])/(SLV[i+1][0]-SLV[i][0]);return lerp(SLV[i][1],SLV[i+1][1],t)}return SLV[SLV.length-1][1]};
const fold=(th,z)=>{let s=.045*sin(th*2+z*70+.4)*sst(0,.05,z)*sst(.2,.12,z)+.035*sin(-th*3+z*95+1.7)*sst(.02,.08,z)*sst(.21,.15,z);
  const b=sst(.165,.19,z)*sst(.232,.222,z);return s+.075*b*(Math.pow(.5+.5*sin(z*430+th*.8),3)-.3)};
function forearmCommon(col,kit,bm){const{RB,CY,EXT,ARC,C,LF,LROT}=kit,FO=2,AUX=19;
  const sl=grid(36,36,true,(u,v)=>{const th=u*TAU,z=lerp(.233,-.036,v),rx=slvR(z)*(1+fold(th,z)),ry=rx*lerp(.92,.7,sst(0,.23,z));return[cos(th)*rx,sin(th)*ry,-z]},
    (u,v,x,y,z)=>{const zz=-z,th=u*TAU,fv=fold(th,zz),k=clamp(.8+2.4*fv,.5,1.08)*lerp(.8,1,sst(-.03,.02,zz)),h=handW(LF-zz);return{uv:[u*.3*36,zz*36],c:[k,k,k],si:[3,FO],sw:[h,1-h]}});
  col.raw('fabric',sl,bm.elements[14]);
  const a=(key,g,o,b)=>col.add(key,g,o,b===undefined?FO:b,bm);
  for(const[z0,z1]of[[.062,.138],[.145,.221]]){const L=z1-z0,zc=-(z0+z1)/2,sc=[1,.92,1];
    a('metal',EXT(ARC(.0452,.0512,-.42,PI+.42),L,.0032,11),{p:[0,0,zc],s:sc,c:C.gun});
    a('metal',EXT(ARC(.0508,.0532,1.2,1.94),L-.016,.0012,8),{p:[0,0,zc],s:sc,c:C.off,k:.62});
    a('metal',EXT(ARC(.053,.0538,1.26,1.36),L-.022,.0005,4),{p:[0,0,zc],s:sc,c:C.org,k:1.1});
    for(let i=0;i<3;i++)a('metal',RB(.0024,.0068,.011,.001,1),{p:[cos(-.12)*.0512,sin(-.12)*.0512*.92,zc-.018+i*.018],r:[0,0,-.12],c:C.dark});
    for(const an of[-.3,PI+.3])for(const z of[zc+L/2-.011,zc-L/2+.011])a('metal',CY(.0031,.0031,.0045,10),{p:[cos(an)*.0514,sin(an)*.0514*.92,z],r:[0,0,an-PI/2],c:C.steel,k:1.1})}
  for(let i=0;i<3;i++)a('led',RB(.0026,.0048,.0075,.0011,1),{p:[cos(2.35)*.0525,sin(2.35)*.0525*.92,-.165+i*.016],r:[0,0,2.35],c:C.cyan,k:3.4});
  a('metal',CY(.0462,.0462,.007,28,true),{p:[0,0,-.1415],r:[PI/2,0,0],s:[1,1,.92],c:C.dark});
}
function forearmAux(col,kit,side,bm){const{RB,CY,C,LROT}=kit,FO=2,AUX=19;
  const a=(key,g,o,b)=>col.add(key,g,o,b===undefined?FO:b,bm);
  if(side<0){const m=LROT,b=(key,g,o)=>a(key,g,Object.assign({m},o),AUX);   // left: wrist grapple launcher on the aux bone (recoils)
    b('metal',RB(.034,.03,.11,.009,2),{p:[0,.062,-.165],c:C.gun});
    b('metal',RB(.026,.014,.088,.004,2),{p:[0,.049,-.165],c:C.dark});
    b('metal',RB(.035,.008,.064,.003,2),{p:[0,.078,-.153],c:C.off,k:.82});
    b('metal',RB(.0052,.0086,.066,.0018),{p:[.0158,.0778,-.153],c:C.org,k:1.1});
    b('led',RB(.0058,.0026,.046,.0012,1),{p:[-.006,.0826,-.153],c:C.cyan,k:3.4});
    b('metal',CY(.0105,.0105,.05,16),{p:[0,.064,-.24],r:[PI/2,0,0],c:C.steel,k:.95});
    b('metal',CY(.0138,.0138,.012,18),{p:[0,.064,-.222],r:[PI/2,0,0],c:C.dark});
    b('metal',CY(.0118,.013,.007,18),{p:[0,.064,-.2625],r:[PI/2,0,0],c:C.dark});
    b('led',CY(.0122,.0122,.0028,18,true),{p:[0,.064,-.2665],r:[PI/2,0,0],c:C.cyan,k:4});
    b('metal',CY(.0112,.0046,.017,18),{p:[0,.064,-.2775],r:[PI/2,0,0],c:C.steel,k:.95});   // claw: compact cone head, flukes folded flush
    b('metal',CY(.0046,.0016,.006,12),{p:[0,.064,-.289],r:[PI/2,0,0],c:C.dark});
    for(let i=0;i<3;i++){const al=i/3*TAU+.5,cx=cos(al)*.0094,cy=.064+sin(al)*.0094;
      b('metal',RB(.0042,.0026,.0165,.0011,1),{p:[cx,cy,-.2745],r:[-.3,0,al-PI/2],ro:'ZXY',c:C.gun,k:1.2})}
    b('metal',CY(.02,.02,.016,20),{p:[-.026,.056,-.14],r:[0,0,PI/2],c:C.org,k:1.1});
    b('metal',CY(.009,.009,.018,12),{p:[-.026,.056,-.14],r:[0,0,PI/2],c:C.steel});
    b('metal',CY(.004,.004,.06,8),{p:[.018,.05,-.12],r:[PI/2-.2,0,0],c:C.dark})}
  else{const b=(key,g,o)=>a(key,g,o,AUX);                                      // right: blade heat cell
    b('metal',RB(.034,.022,.078,.006,3),{p:[0,.058,-.155],c:C.dark});
    for(let i=0;i<5;i++)b('metal',RB(.038,.0035,.005,.0012,1),{p:[0,.0695,-.127-i*.0125],c:C.gun});
    b('heat',RB(.0075,.004,.062,.0015,1),{p:[.0128,.0698,-.155],c:[1,1,1]});
    b('led',RB(.0042,.004,.0042,.001,1),{p:[-.0125,.07,-.121],c:C.cyan,k:4})}}
function upperArm(col,kit){const{LATHE,EXT,ARC,C}=kit,UP=1;
  col.add('fabric',LATHE([[0,-.04],[.04,-.03],[.057,-.005],[.056,.08],[.052,.2],[.048,.27],[.046,.29],[.03,.305],[0,.31]],18),{r:[-PI/2,0,0],s:[1,1,.92]},UP,null);
  col.add('metal',EXT(ARC(.058,.066,-.2,1.6),.12,.004,10),{p:[0,0,-.07],c:C.gun},UP,null);
  col.add('metal',EXT(ARC(.0655,.0675,.5,.85),.1,.001,4),{p:[0,0,-.07],c:C.org,k:1.1},UP,null)}

/* ---------------------------------------------------------------- the arm builder (rig contract of dev/HANDS.md) */
WB.vm.armBuilder=function(side,MAT,kit){const t0=performance.now();
  const D=handData(kit),M=getMats(MAT,kit,D),{LU,LF,FX,FY,FZ,FL,TP,TL,LROT}=kit;
  const bones=[],mk=p=>{const b=new THREE.Bone();bones.push(b);if(p)p.add(b);return b};
  const root=mk(),up=mk(root),fo=mk(root),ha=mk(root),f=[];for(let i=0;i<4;i++){const a=mk(ha),b=mk(a),c=mk(b);f.push([a,b,c])}
  const th=[mk(ha)];th.push(mk(th[1-1]));th.push(mk(th[1]));const aux=mk(fo);
  // rest pose: arm straight down -Z, hand relaxed (fingers keep their contract offsets; only rotations differ from zero)
  const HZ=-(LU+LF),FOZ=-LU;fo.position.set(0,0,FOZ);ha.position.set(0,0,HZ);
  for(let i=0;i<4;i++){f[i][0].position.set(FX[i]*side,FY[i],FZ[i]);f[i][1].position.set(0,0,-FL[i][0]);f[i][2].position.set(0,0,-FL[i][1]);
    f[i][0].rotation.set(-BF[i][0],BSP[i]*side,0);f[i][1].rotation.set(-BF[i][1],0,0);f[i][2].rotation.set(-BF[i][2],0,0)}
  th[0].position.set(TP[0]*side,TP[1],TP[2]);th[1].position.set(0,0,-TL[0]);th[2].position.set(0,0,-TL[1]);
  th[0].rotation.set(-BTH[1],BTH[0]*side,BTH[2]*side,'YXZ');th[1].rotation.set(-BTC[0],0,0);th[2].rotation.set(-BTC[1],0,0);
  const bmH=new M4().makeTranslation(0,0,HZ),bmF=new M4().makeTranslation(0,0,FOZ);
  if(!COMMON){const c=new Col(false,kit);                                  // parts shared by both arms (authored right-handed, mirrored per arm)
    c.raw('glove',D.glove,HZ);c.raw('glove',D.cuff,HZ);c.raw('glove',D.strap,HZ);c.raw('metal',D.guard,HZ);
    handHardware(c,kit,D,bmH);forearmCommon(c,kit,bmF);upperArm(c,kit);COMMON=c.parts}
  const col=new Col(side<0,kit);for(const k in COMMON)col.parts[k]=COMMON[k].slice();forearmAux(col,kit,side,bmF);
  const mesh=col.mesh(M);mesh.add(root);mesh.updateMatrixWorld(true);mesh.bind(new THREE.Skeleton(bones));mesh.frustumCulled=false;
  const tip=new THREE.Object3D();tip.position.set(0,.064,-.28).applyMatrix4(LROT);tip.position.x*=side;aux.add(tip);
  const st=WB.vm.sculpt||(WB.vm.sculpt={});st.hand=D.ms;st.glove=D.stats;const ms=performance.now()-t0;if(side<0)st.total=0;st.total=+(st.total+ms).toFixed(1);st['arm'+(side<0?'L':'R')]={ms:+ms.toFixed(1),tris:mesh.geometry.attributes.position.count/3,groups:mesh.geometry.groups.length};
  return{mesh,side,up,fo,ha,f,th,aux,tip,S:new V3(),E:new V3(),W:new V3(),hq:new Q4()}};
// launcher rests slid back along the bracer like the stock arm (only the housing front shows); chain any earlier hook
const prevOnBuild=WB.vm.onBuild;
WB.vm.onBuild=function(H,kit){if(prevOnBuild)prevOnBuild(H,kit);H.clawStow=.045};
WB.vm.sculptDev={get VOX(){return VOX},set VOX(v){VOX=v;DATA=null;COMMON=null}};
})();
