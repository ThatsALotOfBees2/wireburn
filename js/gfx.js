/* Wireburn gfx: renderer setup, dusk sky dome, height + aerial-perspective fog (global ShaderChunk patch), sun with
   camera-following texel-snapped shadows, PMREM environment, HDR post stack (auto exposure, bloom with lens dirt,
   light shafts, sun flare, speed blur, chromatic aberration, ACES + grading, hurt look, vignette, grain, FXAA/MSAA),
   render scale + dynamic resolution, and the Graphics settings tab.
   Classic script: attaches WB.gfx. Loaded after three r128 + js/texcore.js, before the game script.
   The fog patch is applied at load so every material compiled later gets it. */
(function(){
'use strict';
const WB=window.WB=window.WB||{};
const PAL=WB.PAL,T=WB.T,V3=THREE.Vector3;
const G=WB.gfx={};
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const sstep=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};

/* =============================== settings & quality presets =============================== */
// keys live in the game's settings object S (persisted in localStorage 'wb-settings' with everything else)
// dynamic resolution defaults on for HiDPI screens (the Ultra pixel ratio can quadruple the pixel count there)
G.DEF={gq:'2',gscale:1,gdyn:(window.devicePixelRatio||1)>1,gshad:'auto',gbloom:true,gblur:true,ggrain:true,gbright:1};
const KEYS=Object.keys(G.DEF);
// per preset: pixel-ratio cap, shadow map size/half-extent (m), MSAA samples, FXAA, bloom mip count, light shafts,
// sun flare, lens dirt, auto exposure; particles/detail are the WB.Q multipliers other modules read.
// Pixel ratio: Low..High render at CSS resolution (pr 1: a dpr-1.5 screen at High cost ~2.25x the pixels and ~60 B/px of
// targets); only Ultra goes up to 2. Render scale / dynamic resolution tune further.
// ssr: screen-space reflections on wet upward surfaces (rain only): [march steps, binary refine steps, blur passes], 0 = off
const PRE=G.PRESETS=[
  {name:'Low',   pr:1,   smap:0,   sext:0,  msaa:0,fxaa:0,bloom:0,rays:0,flare:0,dirt:0,ae:1,particles:.45,detail:.5, ssr:0},
  {name:'Medium',pr:1,   smap:1024,sext:55, msaa:0,fxaa:1,bloom:4,rays:0,flare:1,dirt:0,ae:1,particles:.7, detail:.75,ssr:[12,4,1]},
  {name:'High',  pr:1,   smap:2048,sext:80, msaa:4,fxaa:0,bloom:5,rays:1,flare:1,dirt:1,ae:1,particles:1,  detail:1,  ssr:[20,5,2]},
  {name:'Ultra', pr:2,   smap:4096,sext:110,msaa:4,fxaa:0,bloom:6,rays:1,flare:1,dirt:1,ae:1,particles:1.3,detail:1.25,ssr:[28,6,2]}];
// rows for the settings screen (same format as the game's OPTS)
G.OPTS=[
  ['gq','choice','Quality preset','Shadows, anti-aliasing, bloom and light shafts; world detail applies after a reload',[['0','Low'],['1','Medium'],['2','High'],['3','Ultra']]],
  ['gscale','slider','Render scale','Below 100% renders fewer pixels and sharpens the upscale',.5,1,.05,v=>Math.round(v*100)+'%'],
  ['gdyn','toggle','Dynamic resolution','Drops render scale on the fly to hold 60 fps'],
  ['gshad','choice','Sun shadows','Off saves the most on weak GPUs',[['auto','Follow preset'],['off','Off'],['on','On']]],
  ['gbloom','toggle','Bloom','Glow around the sun, neon and explosions'],
  ['gblur','toggle','Speed blur','Radial blur and colour fringing when you go fast'],
  ['ggrain','toggle','Film grain'],
  ['gbright','slider','Brightness','',.7,1.4,.05,v=>Math.round(v*100)+'%']];
const cfg=G.cfg=Object.assign({},G.DEF);
try{const v=JSON.parse(localStorage.getItem('wb-settings')||'null');if(v)for(const k of KEYS)if(v[k]!==undefined)cfg[k]=v[k]}catch(e){}
const level=()=>clamp(parseInt(cfg.gq,10)||0,0,3);
const shadowsOn=()=>cfg.gshad==='on'||(cfg.gshad!=='off'&&PRE[level()].smap>0);
function pushQ(){const p=PRE[level()];WB.Q.set({level:level(),particles:p.particles,detail:p.detail,shadows:shadowsOn()})}
pushQ(); // before the city/actors build, so they can read WB.Q at load

/* =============================== colour: palette -> HDR scene values =============================== */
const s2l=v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4);
const l2s=v=>v<=.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055;
// three r128 ACESFilmicToneMapping (exposure 1), identical to the GLSL in the final pass
function acesF(c){const x=c[0]/.6,y=c[1]/.6,z=c[2]/.6,f=v=>(v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081);
  const r=f(.59719*x+.35458*y+.04823*z),g=f(.076*x+.90834*y+.01566*z),b=f(.0284*x+.13383*y+.83777*z);
  return[clamp(1.60475*r-.53108*g-.07367*b,0,1),clamp(-.10208*r+1.10813*g-.00605*b,0,1),clamp(-.00327*r-.07276*g+1.07602*b,0,1)]}
// grading parameters shared by the final pass and its JS mirror
// split-tone tints are half as strong as at the build (the image leaned pink/lavender); shadows stay a touch cool, no magenta
const GR=G.grade={expo:1,contrast:.2,sat:1.06,hue:.6,shadow:[.96,.98,1.05],high:[1.035,1,.95]};
// per-channel ACES blended with a hue-preserving curve (applied to the max channel) so saturated emissives keep their colour; very bright (sun) still goes to white
function tmF(c){const a=acesF(c),m=Math.max(c[0],c[1],c[2],1e-5),k=GR.hue*(1-sstep(3,24,m)),f=acesF([m,m,m])[0]/m;return a.map((v,i)=>v+(c[i]*f-v)*k)}
function gradeF(c){let x=tmF(c.map(v=>v*GR.expo));const l=.2126*x[0]+.7152*x[1]+.0722*x[2],k=sstep(.04,.55,l);
  x=x.map((v,i)=>clamp(v*(GR.shadow[i]+(GR.high[i]-GR.shadow[i])*k),0,1));let s=x.map(l2s);s=s.map(v=>v+(v*v*(3-2*v)-v)*GR.contrast);
  const ls=.2126*s[0]+.7152*s[1]+.0722*s[2];return s.map(v=>clamp(ls+(v-ls)*GR.sat,0,1))}
// HDR linear value that the final pass displays as the given sRGB swatch (so the sky matches WB.PAL on screen)
function hdr(hex,mul){const t=[(hex>>16&255)/255,(hex>>8&255)/255,(hex&255)/255].map(v=>clamp(v,.006,.95)),x=t.map(s2l);
  for(let i=0;i<80;i++){const y=gradeF(x);for(let k=0;k<3;k++)x[k]=clamp(x[k]*Math.pow(s2l(t[k])/Math.max(s2l(y[k]),1e-5),.7),1e-5,1e3)}
  return x.map(v=>v*(mul||1))}
G.hdr=hdr; // NB: the HDR-capability flag is G.isHDR (it used to overwrite this function at init)
G.srgb=hex=>new THREE.Color(hex).convertSRGBToLinear(); // palette hex -> linear Color for material.color (r128 treats hex as linear)
const g3=a=>'vec3('+a.map(v=>(+v).toFixed(5)).join(',')+')';

const SUN=G.sunDir=PAL.sunDir.clone().normalize();
// dusk, not night: the away side and the zenith are lifted toward twilight blue-violet with a pink band above the horizon
const C=G.colors={
  top:hdr(0x22285a),midS:hdr(0x763a5c),midA:hdr(0x464479),lowS:hdr(0xcf5a3c),lowA:hdr(0xae6676),
  horS:hdr(0xf2a35a),horA:hdr(0x683e56),below:hdr(0x3c2338),city:hdr(0x150f18),
  clLit:hdr(0xffc08a),clDark:hdr(0x452c4e),
  glow:[1.7,.66,.24],disc:[42,20,7]};
// height fog: density at y=0 (1/m), falloff (1/m), start distance (m), uniform base density everywhere (1/m)
const FOG=G.fog={a:.0032,b:.02,start:4,base:.0004};

/* =============================== rain (wet world): colours + the shared wet uniform =============================== */
// Rainy dusk under a low overcast deck lit from below by the city. Everything below is uniform-driven: wet = 0 is the exact
// clear look, and switching Rain/Clear never compiles or allocates. Wetness is read each frame from WB.weather (absent = dry).
const RC=G.rainColors={
  mist:hdr(0x384357),   // cool blue-grey mist near the ground (fogColor in rain)
  hor:hdr(0x4a4d64),    // horizon under the deck: city glow seen through the rain, muted violet-grey (fog far colour = sky horizon)
  lo:hdr(0x3e3e58),     // deck underside low over the city (lit from below, cool violet; was brown-orange and tinted every wet street)
  hi:hdr(0x1a2030),     // deck overhead (cool, dark)
  glow:[.3,.33,.44],    // city light pollution on the deck underside (cool LED glow: a warm deck, mirrored by every wet street, made them brown), raw HDR
  neon:[.36,.12,.52],    // and its magenta neon component
  flash:[.8,.86,1.15]}; // lightning inside the deck
// one plain object shared by every fog-enabled program: x wet, y rain, z lightning, w spare. three's cloneUniforms copies
// plain-object values by reference, so the ShaderLib/UniformsLib entries below hand the same object to every built-in material
// and to every ShaderMaterial that merges UniformsLib.fog; programs that lack it read 0 (GL default) = the clear look.
const WU=G.wetU={x:0,y:0,z:0,w:0};
THREE.UniformsLib.fog.gfxWet={value:WU};
for(const k in THREE.ShaderLib){const u=THREE.ShaderLib[k]&&THREE.ShaderLib[k].uniforms;if(u&&u.fogColor&&!u.gfxWet)u.gfxWet={value:WU}}
// shared puddle mask (city shades puddles with it, gfx reflects with it: keep both identical; world metres)
const WBP=`float wbHash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float wbNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(wbHash2(i),wbHash2(i+vec2(1.,0.)),f.x),mix(wbHash2(i+vec2(0.,1.)),wbHash2(i+vec2(1.,1.)),f.x),f.y);}
float wbPuddle(vec2 xz){float n=wbNoise(xz*.11)*.6+wbNoise(xz*.37)*.3+wbNoise(xz*1.3)*.1;return smoothstep(.56,.66,n);}
`;

/* =============================== global fog patch (every material, incl. other modules' ShaderMaterials with fog:true) =============================== */
const sxz=new THREE.Vector2(SUN.x,SUN.z).normalize();
const COMMON=`#ifndef GFX_COMMON
#define GFX_COMMON
#define GFX_SUN ${g3([SUN.x,SUN.y,SUN.z])}
#define GFX_SUNXZ vec2(${sxz.x.toFixed(5)},${sxz.y.toFixed(5)})
#define GFX_HOR_SUN ${g3(C.horS)}
#define GFX_HOR_AWAY ${g3(C.horA)}
#define GFX_GLOW ${g3(C.glow)}
float gfxSunSide(vec3 gfD){vec2 gfH=gfD.xz;float gfL=length(gfH);float gfA=gfL>1e-4?dot(gfH/gfL,GFX_SUNXZ):0.;float gfS=gfA*.5+.5;return gfS*gfS*(3.-2.*gfS);}
vec3 gfxGlow(float gfMu){float gfM=max(gfMu,0.);float gfM2=gfM*gfM,gfM4=gfM2*gfM2,gfM8=gfM4*gfM4;return GFX_GLOW*(gfM8*.3+gfM8*gfM8*gfM8*1.25);}
// narrower sun in-scatter lobe for haze within play range (lobes cos^16 / cos^48 instead of cos^8 / cos^24)
vec3 gfxGlowN(float gfMu){float gfM=max(gfMu,0.);float gfM2=gfM*gfM,gfM4=gfM2*gfM2,gfM8=gfM4*gfM4,gfM16=gfM8*gfM8;return GFX_GLOW*(gfM16*.3+gfM16*gfM16*gfM16*1.25);}
// haze colour along gfD. gfFar 0 = play range (in-scatter cut ~40% and narrowed, sun-side tint softened, so mid-range
// buildings and enemies toward the sun keep their contrast), 1 = horizon (matches the sky dome exactly)
vec3 gfxHazeK(vec3 gfD,vec3 gfAway,float gfFar){float gfS=gfxSunSide(gfD),gfMu=dot(gfD,GFX_SUN);
  return mix(gfAway,GFX_HOR_SUN*mix(.8,1.,gfFar),gfS*gfS)+mix(gfxGlowN(gfMu)*.42,gfxGlow(gfMu)*.7,gfFar);}
vec3 gfxHaze(vec3 gfD,vec3 gfAway){return gfxHazeK(gfD,gfAway,0.);}
#endif
`;
G.glsl={common:COMMON,wbPuddle:WBP};
const CH=THREE.ShaderChunk;
CH.fog_pars_vertex='#ifdef USE_FOG\n\tvarying float fogDepth;\n\tvarying vec3 gfxFogRel;\n#endif';
// camera->vertex vector in world space without needing worldPosition: R^T * mvPosition
CH.fog_vertex='#ifdef USE_FOG\n\tfogDepth = - mvPosition.z;\n\tgfxFogRel = vec3( dot( viewMatrix[ 0 ].xyz, mvPosition.xyz ), dot( viewMatrix[ 1 ].xyz, mvPosition.xyz ), dot( viewMatrix[ 2 ].xyz, mvPosition.xyz ) );\n#endif';
CH.fog_pars_fragment=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float fogDepth;
	varying vec3 gfxFogRel;
	#ifdef FOG_EXP2
		uniform float fogDensity;
		#define GFX_FOG_A fogDensity
		#define GFX_FOG_B 0.02
	#else
		uniform float fogNear;
		uniform float fogFar;
		#define GFX_FOG_A fogNear
		#define GFX_FOG_B fogFar
	#endif
${COMMON}
	// camera height from the view matrix (cameraPosition is not uploaded for MeshBasicMaterial in r128)
	#define GFX_CAMY ( - dot( viewMatrix[ 1 ].xyz, viewMatrix[ 3 ].xyz ) )
	float gfxFogAmount( vec3 gfRel ) {
		float gfDist = max( length( gfRel ) - ${FOG.start.toFixed(2)}, 0.0 );
		float gfH = GFX_FOG_B * gfRel.y;
		float gfK = abs( gfH ) > 1e-4 ? ( 1.0 - exp( - gfH ) ) / gfH : 1.0;
		float gfOd = GFX_FOG_A * exp( - GFX_FOG_B * GFX_CAMY ) * gfK * gfDist + ${FOG.base.toFixed(6)} * gfDist;
		return 1.0 - exp( - gfOd );
	}
	// rain (gfxWet.x = wet): overcast mist with no sun lobes. fogColor (set from JS) is the cool near mist (it also carries the
	// lightning); toward the horizon it warms into the city glow under the deck, which is the sky dome's rain horizon colour
	uniform vec4 gfxWet;
	vec3 gfxRainHaze( vec3 gfD, float gfFar, float gfLit ) {
		vec3 gfH = ${g3(RC.hor)} * ( 1.0 + gfxWet.z * 1.6 );
		return mix( fogColor * mix( 0.82, 1.0, gfLit ), gfH, gfFar * gfFar * ( 3.0 - 2.0 * gfFar ) );
	}
#endif`;
// fogColor = haze colour away from the sun (linear HDR); toward the sun it warms and glows (aerial perspective).
// define GFX_FOG_ADD on additive materials to fade them out instead of tinting them toward the haze.
CH.fog_fragment=`#ifdef USE_FOG
	float fogFactor = gfxFogAmount( gfxFogRel );
	float gfLen = length( gfxFogRel );
	#ifdef GFX_FOG_K
		fogFactor *= GFX_FOG_K; // per-material fog scale (e.g. enemies: defines.GFX_FOG_K = '0.5' keeps them readable at range)
	#endif
	#ifdef GFX_FOG_ADD
		gl_FragColor.rgb *= 1.0 - fogFactor;
	#else
		// most of the optical depth sits low near the target, so judge "in the canyon shade" there (0.8 along the ray, not the
		// midpoint): looking down on the streets from a roof or the frame drop is no longer washed out by sunlit haze
		float gfLit = max( smoothstep( 4.0, 70.0, GFX_CAMY + gfxFogRel.y * 0.8 ), smoothstep( 120.0, 520.0, gfLen ) );
		float gfFar = smoothstep( 180.0, 650.0, gfLen );
		vec3 gfxFc = gfxHazeK( normalize( gfxFogRel + vec3( 0.0, 1e-6, 0.0 ) ), fogColor, gfFar ) * mix( 0.55, 1.0, gfLit ); // never normalize(0): NaN would survive the mix and spread through bloom
		if ( gfxWet.x > 0.0 ) gfxFc = mix( gfxFc, gfxRainHaze( normalize( gfxFogRel + vec3( 0.0, 1e-6, 0.0 ) ), gfFar, gfLit ), gfxWet.x );
		// within play range at least ~28% of the surface's own contrast survives; the horizon still melts into the sky
		fogFactor = min( fogFactor, mix( 0.72, 1.0, gfFar ) );
		#ifdef TONE_MAPPING
			gfxFc = toneMapping( gfxFc );
		#endif
		gfxFc = linearToOutputTexel( vec4( gfxFc, 1.0 ) ).rgb;
		gl_FragColor.rgb = mix( gl_FragColor.rgb, gfxFc, fogFactor );
	#endif
#endif`;
// JS mirrors (for CPU-side colouring of far sprites etc.)
// (reads the live scene.fog.near/far, which carry density/falloff, so it stays in step if they are tuned at runtime)
G.fogAmount=function(cam,p){const f=SC&&SC.fog,fa=f?f.near:FOG.a,fb=f?f.far:FOG.b,dx=p.x-cam.x,dy=p.y-cam.y,dz=p.z-cam.z,d=Math.hypot(dx,dy,dz),dd=Math.max(d-FOG.start,0),h=fb*dy,k=Math.abs(h)>1e-4?(1-Math.exp(-h))/h:1;
  return 1-Math.exp(-(fa*Math.exp(-fb*cam.y)*k*dd+FOG.base*dd))};
// far: 0 = play range, 1 = horizon (mirrors gfxHazeK)
G.haze=function(d,out,far){out=out||new THREE.Color();far=clamp(far||0,0,1);const hl=Math.hypot(d.x,d.z),a=hl>1e-4?(d.x*sxz.x+d.z*sxz.y)/hl:0;let s=a*.5+.5;s=s*s*(3-2*s);s*=s;
  const m=Math.max(0,d.x*SUN.x+d.y*SUN.y+d.z*SUN.z),m8=Math.pow(m,8),m16=m8*m8,gl=(m8*.3+m8*m8*m8*1.25)*.7*far+(m16*.3+m16*m16*m16*1.25)*.42*(1-far),hs=.8+.2*far;
  out.setRGB(C.horA[0]+(C.horS[0]*hs-C.horA[0])*s+C.glow[0]*gl,C.horA[1]+(C.horS[1]*hs-C.horA[1])*s+C.glow[1]*gl,C.horA[2]+(C.horS[2]*hs-C.horA[2])*s+C.glow[2]*gl);
  // rain: mirrors gfxRainHaze (lit = 1)
  if(WU.x>0){const f=far*far*(3-2*far),fc=SC&&SC.fog?SC.fog.color:null,mi=fc?[fc.r,fc.g,fc.b]:RC.mist,hk=1+WU.z*1.6;
    out.r+=(mi[0]+(RC.hor[0]*hk-mi[0])*f-out.r)*WU.x;out.g+=(mi[1]+(RC.hor[1]*hk-mi[1])*f-out.g)*WU.x;out.b+=(mi[2]+(RC.hor[2]*hk-mi[2])*f-out.b)*WU.x}
  return out};

/* =============================== procedural textures =============================== */
function makeNoise(){const n=256,f=[[],[],[]];
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){const u=i/n,v=j/n;f[0].push(T.fbm(u,v,4,5,11));f[1].push(T.ridged(u,v,8,4,23));f[2].push(T.fbm(u,v,16,3,37))}
  const r=f.map(a=>{let lo=1,hi=0;for(const x of a){if(x<lo)lo=x;if(x>hi)hi=x}return[lo,hi-lo]});
  const c=T.pixels(n,(u,v,i,j)=>{const k=j*n+i;return[(f[0][k]-r[0][0])/r[0][1]*255,(f[1][k]-r[1][0])/r[1][1]*255,(f[2][k]-r[2][0])/r[2][1]*255,255]});
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(4,T.aniso());return t}
function makeDirt(){const n=512,rng=T.rng(4242);
  const c=T.canvas(n,n,(x)=>{x.fillStyle='#000';x.fillRect(0,0,n,n);x.globalCompositeOperation='lighter';
    const blob=(px,py,r,a,col)=>{const g=x.createRadialGradient(px,py,0,px,py,r);g.addColorStop(0,`rgba(${col},${a})`);g.addColorStop(.6,`rgba(${col},${a*.55})`);g.addColorStop(1,`rgba(${col},0)`);x.fillStyle=g;x.beginPath();x.arc(px,py,r,0,7);x.fill()};
    for(let i=0;i<14;i++)blob(rng()*n,rng()*n,60+rng()*120,.05+rng()*.06,'255,236,214');      // greasy smudges
    for(let i=0;i<110;i++){const r=3+rng()*rng()*26;blob(rng()*n,rng()*n,r,.08+rng()*.22,rng()<.5?'255,240,226':'226,236,255')} // dust specks
    x.filter='blur(1.5px)';x.globalAlpha=.10;x.lineCap='round';
    for(let i=0;i<10;i++){x.strokeStyle='#fff';x.lineWidth=2+rng()*6;x.beginPath();let px=rng()*n,py=rng()*n;x.moveTo(px,py);for(let k=0;k<4;k++){px+=(rng()-.5)*120;py+=(rng()-.3)*90;x.lineTo(px,py)}x.stroke()}
    x.filter='none';x.globalAlpha=1});
  const t=new THREE.CanvasTexture(c);t.minFilter=THREE.LinearFilter;t.generateMipmaps=false;return t}

/* =============================== sky dome =============================== */
const U={time:{value:0}};
const SKY_VS=`varying vec3 vDir;
void main(){vDir=position;gl_Position=projectionMatrix*vec4((modelViewMatrix*vec4(position,0.)).xyz,1.);}`;
const SKY_FS=`uniform float uTime,uMode;uniform sampler2D uNoise;uniform vec4 uWet;varying vec3 vDir;
${COMMON}
float hash12(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
// rain: a low overcast deck, layered and drifting with the wind, lit from below by the city (warm, magenta over the neon
// districts), dark blue-grey overhead; the sun is only a soft glow behind it; lightning lights it from inside (uWet.z, toward
// the bolt azimuth uWet.w). Above the horizon only.
vec3 rainDeck(vec3 d,float mu,bool sym){
  float e=max(d.y,0.);
  vec3 base=mix(${g3(RC.hor)},${g3(RC.lo)},smoothstep(0.,.16,e));
  base=mix(base,${g3(RC.hi)},smoothstep(.12,.8,e));
  // deck plane: features stay a visible size overhead (a cloud base ~600 m up)
  vec2 p=d.xz/(e+.09);
  vec2 q=p*.2+uTime*vec2(.0045,.0016);
  float n=texture2D(uNoise,q).r;
  float n2=texture2D(uNoise,q*2.7+vec2(n*.18,uTime*.0013)).g;   // ridged: rolls and folds in the base
  float n3=texture2D(uNoise,q*7.9-vec2(uTime*.005,n2*.12)).b;
  float th=smoothstep(.32,.82,n*.6+n2*.32+n3*.14);
  float rl=smoothstep(.55,.9,n2)*smoothstep(.35,.7,n);            // lumpy undersides catch more light
  th=mix(.5,th,smoothstep(0.,.06,e));
  float low=1.-smoothstep(0.,.6,e);
  vec3 col=base*mix(.5,1.35,th)*(1.+rl*.35);
  float mg=smoothstep(.5,.82,texture2D(uNoise,q*.23+.37).b);
  col+=(${g3(RC.glow)}*(1.-.5*mg)+${g3(RC.neon)}*mg)*(th*.8+rl*.5)*mix(.16,1.,low*low)*.5;
  if(!sym)col+=GFX_GLOW*pow(max(mu,0.),6.)*.05*(1.-th*.7);
  if(uWet.z>0.){vec2 bd=vec2(cos(uWet.w),sin(uWet.w));float hl=length(d.xz);float az=hl>1e-4?dot(d.xz/hl,bd)*.5+.5:.5;
    col+=${g3(RC.flash)}*uWet.z*(.25+1.75*az*az*az)*(.35+1.3*th)*(1.-.55*smoothstep(0.,.8,e));}
  return col;}
void main(){
  vec3 d=normalize(vDir);float y=d.y,mu=dot(d,GFX_SUN),e=max(y,0.);
  bool sym=uMode>1.5;
  float s=sym?.42:gfxSunSide(d);
  vec3 hz=mix(GFX_HOR_AWAY,GFX_HOR_SUN,s*s);
  vec3 low=mix(${g3(C.lowA)},${g3(C.lowS)},s),mid=mix(${g3(C.midA)},${g3(C.midS)},s*s);
  vec3 col=mix(hz,low,smoothstep(0.,.1,e));
  col=mix(col,mid,smoothstep(.06,.38,e));
  col=mix(col,${g3(C.top)},smoothstep(.3,.95,e));
  vec3 gl=sym?GFX_GLOW*.12*(1.-smoothstep(0.,.35,abs(y))):gfxGlow(mu)+GFX_GLOW*pow(max(mu,0.),3.)*.08;
  col+=gl;
  float cloud=0.;
  if(y>0.){
    vec2 p=d.xz/(y+.1);
    vec2 q=vec2(p.x*.55-p.y*.26,p.y*1.3+p.x*.2)*.15+uTime*vec2(.0022,.0008);
    float n=texture2D(uNoise,q).r;
    float n2=texture2D(uNoise,q*3.3+vec2(n*.12,uTime*.001)).g;
    float c=n*.78+n2*.34-.2;
    float band=smoothstep(.012,.08,y)*(1.-smoothstep(.42,.8,y));
    cloud=smoothstep(.32,.6,c)*band;
    float thin=1.-smoothstep(.32,.62,c);
    vec3 cl=mix(${g3(C.clDark)},${g3(C.clLit)},clamp(s*.9+.1-y*.4,0.,1.));
    cl+=gfxGlow(mu)*(.35+1.4*thin)+GFX_GLOW*pow(max(mu,0.),4.)*.5*thin;
    col=mix(col,cl,cloud*.88);
  }
  if(uMode<.5){
    float disc=smoothstep(.99972,.99986,mu);
    col+=${g3(C.disc)}*disc*(1.-cloud*.9);
    col+=GFX_GLOW*smoothstep(.9990,.99986,mu)*3.*(1.-cloud*.7);
    // first stars only high up (above ~35 deg) and only where the sky is already dark
    float skL=dot(col,vec3(.2126,.7152,.0722));
    if(y>.55){
      vec2 sp=d.xz/(y+.6)*150.;vec2 id=floor(sp),f=fract(sp)-.5;float h=hash12(id);
      if(h>.982){vec2 o=vec2(hash12(id+3.1),hash12(id+7.7))-.5;float r=length(f-o*.6);
        float b=smoothstep(.2,0.,r)*(h-.982)*55.*(.6+.4*sin(uTime*(1.5+h*4.)+h*80.));
        col+=vec3(.8,.84,1.)*b*.4*smoothstep(.57,.85,y)*(1.-smoothstep(.022,.045,skL))*(1.-smoothstep(-.3,.5,mu))*(1.-cloud);}
    }
  }
  vec3 cityL=vec3(0.);
  if(y<0.){
    float k=smoothstep(0.,-.28,y);
    col=mix(hz+gfxGlow(mu)*(1.-k),uMode>.5?${g3(C.city)}:${g3(C.below)},k);
    if(uMode>.5){vec2 g=d.xz/(-y+.04)*.6;float w=texture2D(uNoise,g).b,w2=texture2D(uNoise,g*3.7).r;
      cityL=vec3(1.4,.62,.24)*smoothstep(.62,.8,w)*smoothstep(.45,.7,w2)*smoothstep(0.,-.12,y)*.9;col+=cityL;}
  }
  float al=cloud*.7;
  if(uWet.x>0.){
    vec3 rc=y<0.?mix(${g3(RC.hor)},uMode>.5?${g3(C.city)}:${g3(RC.mist)}*.8,smoothstep(0.,-.28,y))+cityL*1.15:rainDeck(d,mu,sym);
    col=mix(col,rc,uWet.x);al=mix(al,.9,uWet.x);}
  gl_FragColor=vec4(col,al);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;
function skyMesh(mode,noise,wet){const m=new THREE.Mesh(new THREE.SphereGeometry(10,48,24),new THREE.ShaderMaterial({uniforms:{uTime:U.time,uMode:{value:mode},uNoise:{value:noise},uWet:{value:new THREE.Vector4(wet||0,0,0,0)}},
  vertexShader:SKY_VS,fragmentShader:SKY_FS,side:THREE.BackSide,depthWrite:false,depthTest:false,fog:false}));m.frustumCulled=false;m.renderOrder=-1e6;m.name='gfx-sky';return m}

/* =============================== post-processing passes =============================== */
const VS=`precision highp float;attribute vec3 position;varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const HEAD=`precision highp float;varying vec2 vUv;const vec3 LW=vec3(.2126,.7152,.0722);
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
// finite, non-negative (NaN fails every comparison): content shaders can write slightly negative colours (seen on the blade's
// silhouette) or NaN/Inf; log() of those poisoned the auto-exposure state for the rest of the session, 1/(1+l) the bloom
float fin1(float x){return x>0.?min(x,6e4):0.;}
vec3 fin(vec3 c){return vec3(fin1(c.r),fin1(c.g),fin1(c.b));}
float sat1(float x){return x>0.?min(x,1.):0.;}
`;
const FS={
// half-res bright pass: 4 bilinear taps (4x4 texels) with Karis weighting (kills fireflies) + soft knee threshold
pre:`uniform sampler2D tIn,tRefl,tDepth;uniform vec2 uPx;uniform vec2 uThr;uniform float uRefl,uVm;
vec3 k(vec3 c){return c/(1.+dot(c,LW));}
void main(){vec3 a=fin(texture2D(tIn,vUv+uPx*vec2(-1.,-1.)).rgb),b=fin(texture2D(tIn,vUv+uPx*vec2(1.,-1.)).rgb),c=fin(texture2D(tIn,vUv+uPx*vec2(-1.,1.)).rgb),d=fin(texture2D(tIn,vUv+uPx*vec2(1.,1.)).rgb);
  float wa=1./(1.+dot(a,LW)),wb=1./(1.+dot(b,LW)),wc=1./(1.+dot(c,LW)),wd=1./(1.+dot(d,LW));
  vec3 col=(a*wa+b*wb+c*wc+d*wd)/(wa+wb+wc+wd);
  // wet reflections (premultiplied, half res like this pass) bloom too: neon streaks on the street get their halo
  if(uRefl>0.){vec4 rf=texture2D(tRefl,vUv);float m=uVm>.5?step(.99999,texture2D(tDepth,vUv).r):1.;col=col*(1.-sat1(rf.a)*m)+fin(rf.rgb)*m;}
  float br=max(col.r,max(col.g,col.b)),kn=uThr.y,rq=clamp(br-uThr.x+kn,0.,2.*kn);rq=rq*rq/(4.*kn+1e-4);
  col*=max(rq,br-uThr.x)/max(br,1e-4);
  gl_FragColor=vec4(min(col,vec3(60.)),1.);}`,
// 13-tap downsample (Jimenez 2014)
down:`uniform sampler2D tIn;uniform vec2 uPx;
vec3 t(float x,float y){return texture2D(tIn,vUv+uPx*vec2(x,y)).rgb;}
void main(){vec3 A=t(-2.,-2.),B=t(0.,-2.),C=t(2.,-2.),D=t(-1.,-1.),E=t(1.,-1.),F=t(-2.,0.),G=t(0.,0.),H=t(2.,0.),I=t(-1.,1.),J=t(1.,1.),K=t(-2.,2.),L=t(0.,2.),M=t(2.,2.);
  gl_FragColor=vec4((D+E+I+J)*.125+(A+B+G+F)*.03125+(B+C+H+G)*.03125+(F+G+L+K)*.03125+(G+H+M+L)*.03125,1.);}`,
// 9-tap tent upsample, added onto the next-larger mip
up:`uniform sampler2D tIn;uniform vec2 uPx;uniform float uW;
vec3 t(float x,float y){return texture2D(tIn,vUv+uPx*vec2(x,y)).rgb;}
void main(){vec3 s=t(-1.,-1.)+t(1.,-1.)+t(-1.,1.)+t(1.,1.)+2.*(t(0.,-1.)+t(-1.,0.)+t(1.,0.)+t(0.,1.))+4.*t(0.,0.);gl_FragColor=vec4(s*(uW/16.),1.);}`,
// 1x1 running state: r = log average luminance (auto exposure), g = sun visibility (flare)
// scene alpha = occlusion (sky 0, clouds up to .7, opaque 1); clamped because a half-float target can hold alpha > 1
// (additive blending used to add srcA^2 on top of opaque pixels, see the blendFunc guard in init), and 1-a < 0 drove the
// flare negative: a black full-width streak and dark ghosts whenever additive fx/holograms covered the sun
// 16x16 centre-weighted taps on a grid jittered every frame (R2 sequence); with the temporal smoothing this integrates many
// more samples, so single bright pixels (windows, signs) entering/leaving a tap no longer make the exposure shimmer
aux:`uniform sampler2D tScene,tPrev;uniform vec2 uSun,uJit;uniform float uK,uKv,uAsp;
void main(){float s=0.,ws=0.;
  for(int y=0;y<16;y++)for(int x=0;x<16;x++){vec2 p=(vec2(float(x),float(y))+uJit)/16.;vec3 c=texture2D(tScene,p).rgb;float w=1.-.5*length(p-.5)*1.414;s+=log(fin1(dot(c,LW))+.003)*w;ws+=w;}
  s/=ws;float v=0.;
  if(uSun.x>-.02&&uSun.x<1.02&&uSun.y>-.02&&uSun.y<1.02){
    v=1.-sat1(texture2D(tScene,clamp(uSun,0.,1.)).a);
    for(int i=0;i<12;i++){float a=float(i)*.5236;vec2 o=vec2(cos(a)/uAsp,sin(a))*(mod(float(i),2.)<.5?.012:.006);v+=1.-sat1(texture2D(tScene,clamp(uSun+o,0.,1.)).a);}
    v/=13.;}
  vec4 pr=texture2D(tPrev,vec2(.5));if(!(abs(pr.r)<50.))pr.r=s;if(!(abs(pr.g)<50.))pr.g=v; // self-heal a bad state
  gl_FragColor=vec4(mix(pr.r,s,uK),mix(pr.g,v,uKv),0.,1.);}`,
// light shafts: sky-only bright mask near the sun at quarter res
rmask:`uniform sampler2D tIn;uniform vec2 uPx,uSun;uniform float uAsp,uThr;
void main(){vec4 a=texture2D(tIn,vUv+uPx*vec2(-1.,-1.)),b=texture2D(tIn,vUv+uPx*vec2(1.,-1.)),c=texture2D(tIn,vUv+uPx*vec2(-1.,1.)),d=texture2D(tIn,vUv+uPx*vec2(1.,1.));
  vec3 col=(fin(a.rgb)*(1.-sat1(a.a))+fin(b.rgb)*(1.-sat1(b.a))+fin(c.rgb)*(1.-sat1(c.a))+fin(d.rgb)*(1.-sat1(d.a)))*.25;
  float l=dot(col,LW),ds=length((vUv-uSun)*vec2(uAsp,1.));
  gl_FragColor=vec4(min(col*max(l-uThr,0.)/max(l,1e-4),vec3(12.))*exp(-ds*2.2),1.);}`,
// radial blur toward the sun (two passes = long smooth shafts)
radial:`uniform sampler2D tIn;uniform vec2 uSun;uniform float uLen,uDecay;
void main(){vec2 dv=(uSun-vUv)*uLen/24.;vec2 p=vUv+dv*ign(gl_FragCoord.xy);vec3 acc=vec3(0.);float w=1.,ws=0.;
  for(int i=0;i<24;i++){acc+=texture2D(tIn,p).rgb*w;ws+=w;w*=uDecay;p+=dv;}gl_FragColor=vec4(acc/ws,1.);}`,
// ---- wet screen-space reflections (rain only), half res, between the scene pass and the viewmodel pass (scene depth is
// still in the depth texture then). Trace: position from depth, normal from the smaller depth step per axis (no smearing over
// silhouettes); only upward surfaces. The reflected ray of the up normal (tilted by rain rings in puddles) is marched in view
// space with quadratically growing steps (static per-pixel IGN jitter: no temporal shimmer), then binary-refined. Miss / screen
// edge: the sky pixel where the reflected direction meets the screen (the real deck, lightning included), else a deck colour.
// out: rgb = reflected radiance, a = puddle level (0..7, integer part) + strength (fract, .005...995); a < 0 = not reflective.
ssr:`uniform sampler2D tCol,tDep;uniform mat4 uProj,uIProj,uCamW,uView;uniform vec2 uNF,uFPx;uniform vec4 uW;uniform vec3 uSkyLo,uSkyHi;uniform float uSteps,uRef,uMaxD,uDbg;
${WBP}
float vZ(float d){return uNF.x*uNF.y/((uNF.y-uNF.x)*d-uNF.y);}
vec3 vP(vec2 uv){vec4 p=uIProj*vec4(vec3(uv,texture2D(tDep,uv).r)*2.-1.,1.);return p.xyz/p.w;}
vec2 prj(vec3 q){vec4 c=uProj*vec4(q,1.);return c.xy/c.w*.5+.5;}
// rain rings on puddles: one expanding ring per ~0.6 m cell on two offset grids -> normal tilt (xz)
vec2 ripple(vec2 p,float t){vec2 n=vec2(0.);
  for(int g=0;g<2;g++){vec2 q=p*1.7+float(g)*vec2(.37,.71);vec2 id=floor(q),f=fract(q)-.5;float h=wbHash2(id+float(g)*13.1);
    vec2 c=(vec2(wbHash2(id+3.7),wbHash2(id+9.1))-.5)*.4;float ph=fract(t*(.75+h*.5)+h*7.);vec2 dv=f-c;float r=length(dv);
    float x=(r-ph*.42)*30.;n+=dv/max(r,1e-3)*sin(x)*exp(-x*x*.1)*(1.-ph)*(1.-ph)*step(fract(h*57.3),.35)*mix(.4,1.,fract(h*13.1));} // ~1 cell in 3
  return n;}
void main(){
  // a half-res pixel centre is a full-res texel corner: snap to a texel centre so every depth tap is exactly the texel whose
  // position is reconstructed (otherwise grazing ground gets a wrong normal)
  vec2 uc=(floor(vUv/uFPx)+.5)*uFPx;
  float d=texture2D(tDep,uc).r;
  if(d>.99999){gl_FragColor=vec4(0.,0.,0.,-1.);return;}
  vec3 P=vP(uc);
  vec3 px=vP(uc+vec2(uFPx.x,0.))-P,nx=P-vP(uc-vec2(uFPx.x,0.)),py=vP(uc+vec2(0.,uFPx.y))-P,ny=P-vP(uc-vec2(0.,uFPx.y));
  vec3 N=normalize(cross(abs(px.z)<abs(nx.z)?px:nx,abs(py.z)<abs(ny.z)?py:ny));
  if(dot(N,P)>0.)N=-N;
  float up=smoothstep(.8,.94,(uCamW*vec4(N,0.)).y);
  vec3 Pw=(uCamW*vec4(P,1.)).xyz,Cw=uCamW[3].xyz,V=Pw-Cw;float dist=length(V);V/=dist;
  float fade=up*(1.-smoothstep(110.,200.,dist));
  if(fade<=0.){gl_FragColor=vec4(0.,0.,0.,-1.);return;}
  float pud=wbPuddle(Pw.xz);
  vec2 rp=ripple(Pw.xz,uW.z)*uW.y*pud*.07;
  vec3 Rw=reflect(V,normalize(vec3(rp.x,1.,rp.y)));Rw.y=max(Rw.y,.003);
  // Schlick (water film F0 ~.03) flattened toward rough wet asphalt (exponent 4); strength = wet x fresnel x surface x up
  float c1=1.-max(-V.y,0.),c2=c1*c1,F=.03+.97*c2*c2;
  float k=uW.x*F*mix(.3,.92,pud)*fade*uRef;
  vec3 R=(uView*vec4(Rw,0.)).xyz;
  float maxT=uMaxD;if(R.z>1e-4)maxT=min(maxT,(-P.z-uNF.x*4.)/R.z);
  float j=ign(gl_FragCoord.xy),t0=.05+dist*.004,tP=t0,tH=-1.;
  for(int i=1;i<=40;i++){
    if(float(i)>uSteps||maxT<=t0)break;
    float s=(float(i)-j)/uSteps,t=t0+(maxT-t0)*s*s;
    vec3 Q=P+R*t;vec2 uv=prj(Q);
    if(uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.)break;
    float sz=vZ(texture2D(tDep,uv).r),dz=sz-Q.z;
    if(dz>0.&&dz<max(.3,(t-tP)*1.6)+.012*(-sz)){tH=t;break;}
    tP=t;}
  vec3 hc=vec3(0.);float conf=0.;
  if(tH>0.){float a=tP,b=tH;
    for(int i=0;i<6;i++){if(float(i)>=uW.w)break;float m=(a+b)*.5;vec3 Q=P+R*m;if(vZ(texture2D(tDep,prj(Q)).r)-Q.z>0.)b=m;else a=m;}
    vec2 uv=prj(P+R*b);hc=fin(texture2D(tCol,uv).rgb);
    vec2 e=smoothstep(0.,.06,uv)*(1.-smoothstep(.92,1.,uv));
    conf=e.x*e.y*(1.-smoothstep(.55,1.,b/uMaxD));}
  vec4 ci=uProj*vec4(R,0.);vec2 ui=ci.xy/max(ci.w,1e-5)*.5+.5;
  vec3 fb=mix(uSkyLo,uSkyHi,smoothstep(0.,.55,Rw.y));
  if(ci.w>0.&&ui.x>.002&&ui.x<.998&&ui.y>.002&&ui.y<.998&&texture2D(tDep,ui).r>.99999)fb=fin(texture2D(tCol,ui).rgb);
  gl_FragColor=vec4(min(mix(fb,hc,conf),vec3(60.)),floor(pud*7.99)+.005+min(k,.99));
  if(uDbg>1.5)gl_FragColor=vec4(gl_FragColor.rgb,1.);else if(uDbg>.5)gl_FragColor=vec4(conf,tH>0.?1.:0.,k*4.,1.);}`,
// streak blur: vertical gather at whole-texel offsets (packed alpha survives), wet asphalt smears into long vertical streaks,
// puddles stay sharp. The window reaches further up than down, so a reflection trails down toward the viewer.
// uStep 1 = coarse pass (keeps the packing), .25 = fine pass; uFin writes premultiplied (rgb*k, k) for the composite.
ssrb:`uniform sampler2D tIn;uniform vec2 uPx;uniform float uR,uStep,uFin;
void main(){vec4 c=texture2D(tIn,vUv);
  if(c.a<0.){gl_FragColor=uFin>.5?vec4(0.):c;return;}
  float pl=floor(c.a),k=c.a-pl-.005,r=mix(uR,1.,pl/7.)*uStep*.25;
  vec3 acc=vec3(0.);float ws=0.;
  for(int i=-4;i<=4;i++){float fi=float(i),o=floor(fi*r*(i>0?1.35:.65)+.5);
    vec4 s=texture2D(tIn,vUv+vec2(uFin>.5&&mod(fi,2.)>.5?sign(fi):0.,o)*uPx);
    float w=s.a<0.?0.:exp(-fi*fi*.09);acc+=s.rgb*w;ws+=w;}
  vec3 L=acc/max(ws,1e-4);
  gl_FragColor=uFin>.5?vec4(L*k,k):vec4(L,c.a);}`,
// blend two PMREM (cubeUV, RGBE) environments texel by texel into the live one; exact copies at 0 and 1
envmix:`uniform sampler2D tA,tB;uniform float uK;
vec3 dE(vec4 v){return v.rgb*exp2(v.a*255.-128.);}
vec4 eE(vec3 c){float m=max(max(c.r,c.g),max(c.b,1e-30));float e=clamp(ceil(log2(m)),-128.,127.);return vec4(c/exp2(e),(e+128.)/255.);}
void main(){vec4 a=texture2D(tA,vUv),b=texture2D(tB,vUv);gl_FragColor=uK<=0.?a:uK>=1.?b:eE(mix(dE(a),dE(b),uK));}`,
// final: AA, speed blur, CA, bloom + dirt, shafts, sun flare, exposure, ACES, grading, hurt, vignette, sRGB, grain, dither
comp:`uniform sampler2D tScene,tBloom,tRays,tAux,tDirt,tDepth,tRefl;uniform float uVm,uRefl;
uniform vec2 uPx,uFocus;uniform vec3 uSun;
uniform float uHue,uView,uAsp,uExpo,uAE,uKey,uBloom,uDirt,uRays,uFlare,uFxaa,uSharp,uBlur,uCA,uHurt,uLow,uGrain,uTime,uVig,uHeat,uCon,uSat;
uniform vec3 uShTint,uHiTint;
vec3 S(vec2 p){return texture2D(tScene,p).rgb;}
// scene + wet reflection (premultiplied, half res, bilinear up); callers mask the viewmodel themselves
vec3 RFL(vec3 c,vec2 p){vec4 r=texture2D(tRefl,p);return c*(1.-sat1(r.a))+fin(r.rgb);}
vec3 SR(vec2 p){return uRefl>0.?RFL(S(p),p):S(p);}
vec3 tmR(vec3 c){return c/(1.+max(c.r,max(c.g,c.b)));}
vec3 itmR(vec3 c){return c/max(1.-max(c.r,max(c.g,c.b)),.002);}
float L(vec3 c){return dot(c,LW);}
vec3 fxaa(vec2 uv){vec3 nw=tmR(S(uv+vec2(-1.,-1.)*uPx)),ne=tmR(S(uv+vec2(1.,-1.)*uPx)),sw=tmR(S(uv+vec2(-1.,1.)*uPx)),se=tmR(S(uv+vec2(1.,1.)*uPx)),m=tmR(S(uv));
  float a=L(nw),b=L(ne),c=L(sw),d=L(se),lm=L(m),lo=min(lm,min(min(a,b),min(c,d))),hi=max(lm,max(max(a,b),max(c,d)));
  if(hi-lo<max(.04,hi*.125))return itmR(m);
  vec2 dir=vec2(-((a+b)-(c+d)),(a+c)-(b+d));float rd=max((a+b+c+d)*.03125,1./128.);
  dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+rd),-8.,8.)*uPx;
  vec3 A=.5*(tmR(S(uv+dir*(1./3.-.5)))+tmR(S(uv+dir*(2./3.-.5)))),B=A*.5+.25*(tmR(S(uv-dir*.5))+tmR(S(uv+dir*.5)));
  float lb=L(B);return itmR((lb<lo||lb>hi)?A:B);}
vec3 aces(vec3 c){const mat3 I=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777);const mat3 O=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  c=I*(c/.6);vec3 a=c*(c+.0245786)-.000090537,b=c*(.983729*c+.432951)+.238081;return clamp(O*(a/b),0.,1.);}
vec3 tonemap(vec3 c){vec3 a=aces(c);float m=max(max(c.r,c.g),max(c.b,1e-5));float f=aces(vec3(m)).r/m;return mix(a,clamp(c*f,0.,1.),uHue*(1.-smoothstep(3.,24.,m)));}
vec3 l2s(vec3 c){return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
float h12(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
float disc(vec2 uv,vec2 c,float r){return smoothstep(r,r*.55,length((uv-c)*vec2(uAsp,1.)));}
void main(){vec2 uv=vUv,cd=uv-.5;float r2=dot(cd,cd);
  vec3 base=S(uv),col=uFxaa>.5?fxaa(uv):base;
  if(uSharp>0.){vec3 c0=tmR(col),n=(tmR(S(uv+vec2(uPx.x,0.)))+tmR(S(uv-vec2(uPx.x,0.)))+tmR(S(uv+vec2(0.,uPx.y)))+tmR(S(uv-vec2(0.,uPx.y))))*.25;col=itmR(clamp(c0+(c0-n)*uSharp,0.,.995));}
  // wet reflections (rain): not over the viewmodel (after its pass, depth < 1 only where the arms/weapons are)
  if(uRefl>0.&&(uVm<.5||texture2D(tDepth,uv).r>.99999))col=RFL(col,uv);
  // CA as a delta on top of the anti-aliased/sharpened colour (replacing r/b with raw taps undid FXAA in those channels)
  if(uCA>0.){vec2 o=cd*r2*uCA;col.r+=S(uv+o).r-base.r;col.b+=S(uv-o).b-base.b;}
  // speed blur: after the viewmodel pass the depth buffer holds only viewmodel depth, so depth<1 masks the arms/weapons out
  if(uBlur>0.&&(uVm<.5||texture2D(tDepth,uv).r>.99999)){vec2 dv=(uv-uFocus)*uBlur*smoothstep(.05,.45,length((uv-uFocus)*vec2(uAsp,1.)));float j=ign(gl_FragCoord.xy);vec3 acc=col;float ws=1.;
    for(int i=1;i<=8;i++){float t=(float(i)-j)/8.;vec2 q=uv-dv*t;float w=(1.-t*.55)*(uVm>.5?step(.99999,texture2D(tDepth,q).r):1.);acc+=SR(q)*w;ws+=w;}col=acc/ws;}
  if(uBloom>0.){vec3 bl=texture2D(tBloom,uv).rgb;col+=bl*uBloom;if(uDirt>0.)col+=bl*texture2D(tDirt,uv).rgb*uDirt;}
  if(uRays>0.)col+=texture2D(tRays,uv).rgb*uRays;
  vec4 aux=texture2D(tAux,vec2(.5));
  if(uFlare>0.){float vis=sat1(aux.g)*uFlare;vec2 sp=uSun.xy,ax=(vec2(.5)-sp)*2.;vec2 sd=(uv-sp)*vec2(uAsp,1.);
    vec3 f=vec3(1.,.62,.34)*exp(-abs(sd.y)*240.)*exp(-abs(sd.x)*2.6)*.9;
    f+=vec3(1.,.5,.25)*disc(uv,sp+ax*.22,.03)*.10+vec3(.3,.75,.9)*disc(uv,sp+ax*.62,.075)*.05+vec3(.6,.35,.9)*disc(uv,sp+ax*.98,.14)*.035
      +vec3(1.,.55,.2)*disc(uv,sp+ax*1.3,.045)*.07+vec3(.35,.9,.7)*disc(uv,sp+ax*1.7,.2)*.022;
    float rr=length(sd);f+=vec3(1.,.6,.4)*exp(-pow((rr-.36)*22.,2.))*.035;
    col+=f*vis;}
  float ae=uAE>0.?clamp(exp((uKey-aux.r)*uAE),.7,1.6):1.;
  col=tonemap(max(col,0.)*uExpo*ae);
  float l=L(col);col=clamp(col*mix(uShTint,uHiTint,smoothstep(.04,.55,l)),0.,1.);
  vec3 s=l2s(col);s=s+(s*s*(3.-2.*s)-s)*uCon;
  float ls=L(s);s=mix(vec3(ls),s,uSat);
  float edge=smoothstep(.04,.42,r2);
  // low HP (uLow pulses with a heartbeat from the JS side): the red edge creeps inward as HP falls, ~15% into the frame at 10% HP
  float eL=smoothstep(mix(.2,.07,uLow),mix(.5,.27,uLow),r2);
  s=mix(s,vec3(ls*1.05,ls*.92,ls*.9),clamp(uLow*.55+uHurt*.45,0.,1.)*(.3+.7*edge));
  s=mix(s,vec3(.62,.05,.04)*(.35+ls),clamp(uHurt*.6*edge*edge+uLow*.62*eL,0.,1.));
  vec3 vt=mix(mix(vec3(.72,.70,.80),vec3(.95,.45,.32),uHeat),vec3(.5,.1,.08),clamp(uLow*.85,0.,1.));
  s*=mix(vec3(1.),vt,clamp(uVig+uLow*.35,0.,1.)*smoothstep(mix(.06,.02,uLow),.5,r2));
  s+=(h12(gl_FragCoord.xy+fract(uTime*7.31)*vec2(311.,173.))-.5)*uGrain*(1.-.6*ls);
  s+=(ign(gl_FragCoord.xy+fract(uTime*3.7)*vec2(59.,41.))-.5)/255.;
  gl_FragColor=vec4(s,1.);
  if(uView>.5){vec3 dv=uView<1.5?texture2D(tRays,uv).rgb:uView<2.5?texture2D(tBloom,uv).rgb:uView<3.5?vec3(texture2D(tAux,vec2(.5)).rg,0.):uView<4.5?fin(texture2D(tRefl,uv).rgb):vec3(texture2D(tRefl,uv).a);gl_FragColor=vec4(l2s(aces(dv)),1.);}}`};
// colour of the clear (only visible if nothing draws): unused alpha 0 marks "sky" for the shaft/flare masks
const _black=new THREE.DataTexture(new Uint8Array([0,0,0,255]),1,1);_black.needsUpdate=true;

/* =============================== state =============================== */
let R=null,SC=null,CAM=null,sky=null,sun=null,hemi=null,qScene,qCam,quad,M={},rtScene=null,mips=[],rays=[],aux=[],auxI=0,dirtTex=null,noiseTex=null,rtR=[];
// rain state (wet/rain/lightning copied from WB.weather each frame; ENV = clear/rain/live PMREM targets and the blend applied)
const WS={wet:-1,rain:0,light:0,az:0,ssr:false,envK:-1,envVMK:-1};const ENV={};
let time=0,dynScale=1,lastNow=0,shadowExt=80,shadowRes=2048,warmed=false,flash=0,auxN=0,hbPh=0,lastVS=null,lastVC=null;
const W={w:1,h:1,sw:1,sh:1,rw:0,rh:0,pend:false}; // rw/rh: size requested by the page (resize events are coalesced into the next frame)
const _v2=new THREE.Vector2(),_f=new V3(),_c=new V3(),_p=new V3(),_lastCam=new V3(1e9,0,0);
const LX=new V3().crossVectors(new V3(0,1,0),SUN).normalize(),LY=new V3().crossVectors(SUN,LX).normalize();
const HT=THREE.HalfFloatType;
G.state={};
const K=G.k={bloom:1,rays:1,flare:1,expo:1,ca:1,vig:1,dirt:1,grain:1,ssr:1}; // tuning multipliers (ssr 0 = reflections off)

function pass(name,uniforms,o){return M[name]=new THREE.RawShaderMaterial(Object.assign({vertexShader:VS,fragmentShader:HEAD+FS[name],uniforms,depthTest:false,depthWrite:false},o||{}))}
function run(mat,target){quad.material=mat;R.setRenderTarget(target);R.render(qScene,qCam)}
function rt(w,h){return new THREE.WebGLRenderTarget(Math.max(1,w),Math.max(1,h),{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,type:HT,depthBuffer:false,stencilBuffer:false,generateMipmaps:false})}

// Environment maps. Clear (a) and rain/overcast (b) variants of the scene env and the viewmodel env are prefiltered once at
// init; the live maps (c) that scene.environment / vscene.environment always point to are re-blended from them (envmix, RGBE
// texel lerp) only when the wetness changes. The env texture object never changes, so no material ever re-evaluates its
// program, and at wet 0 the live map is an exact copy of the clear one.
function buildEnv(){
  const pm=new THREE.PMREMGenerator(R);
  const mk=(mode,wet)=>{const es=new THREE.Scene();es.add(skyMesh(mode,noiseTex,wet));
    if(mode===1){// a few bright city-glow blobs low on the horizon: warm windows, neon cyan/magenta, a hot red sign
      const glow=(r,g,b,az,el,rad)=>{const m=new THREE.Mesh(new THREE.SphereGeometry(rad,12,8),new THREE.MeshBasicMaterial({color:new THREE.Color(r,g,b)}));m.position.set(Math.cos(az)*Math.cos(el),Math.sin(el),Math.sin(az)*Math.cos(el)).multiplyScalar(8);es.add(m)};
      glow(2.2,1.,.35,.4,-.04,.9);glow(2.,.9,.3,2.3,-.06,1.1);glow(.4,1.6,2.2,1.4,-.02,.5);glow(2.,.3,1.2,3.6,-.03,.5);glow(2.4,.5,.25,5.,-.05,.7);glow(.5,1.7,2.2,4.4,.0,.35)}
    const t=pm.fromScene(es,mode===2?.04:.02,.1,100);es.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose()});return t};
  // live maps: same size/format/mapping/encoding as the prefiltered ones (filled by envBlend on the first frame); full
  // viewport, no scissor (PMREM leaves its targets' viewport on the last mip it drew)
  const live=t=>{const c=t.clone();c.viewport.set(0,0,t.width,t.height);c.scissor.set(0,0,t.width,t.height);c.scissorTest=false;return c};
  ENV.a=mk(1,0);ENV.b=mk(1,1);ENV.c=live(ENV.a);ENV.va=mk(2,0);ENV.vb=mk(2,1);ENV.vc=live(ENV.va);pm.dispose();
  G.env=ENV.c.texture;G.envVM=ENV.vc.texture;G.envClear=ENV.a.texture;G.envRain=ENV.b.texture;
  SC.environment=G.env;
}
function envBlend(k){
  k=k<.002?0:k>.998?1:Math.round(k*200)/200;
  if(k===WS.envK||!M.envmix||!ENV.c)return;WS.envK=k;const u=M.envmix.uniforms;u.uK.value=k;
  u.tA.value=ENV.a.texture;u.tB.value=ENV.b.texture;run(M.envmix,ENV.c);
  u.tA.value=ENV.va.texture;u.tB.value=ENV.vb.texture;run(M.envmix,ENV.vc);
  u.tA.value=u.tB.value=null;
}

function disposeTargets(){if(rtScene){if(rtScene.depthTexture)rtScene.depthTexture.dispose();rtScene.dispose();rtScene=null}for(const t of mips)t.dispose();mips.length=0;for(const t of rays)t.dispose();rays.length=0;for(const t of rtR)t.dispose();rtR.length=0}
function effScale(){const u=clamp(+cfg.gscale||1,.5,1);return cfg.gdyn?Math.min(u,dynScale):u}
function makeTargets(){
  disposeTargets();
  const db=R.getDrawingBufferSize(_v2),s=effScale(),w=Math.max(16,Math.round(db.x*s)),h=Math.max(16,Math.round(db.y*s)),p=PRE[level()];
  W.sw=w;W.sh=h;W.w=db.x;W.h=db.y;
  if(!G.isHDR){G.state.size=[db.x,db.y];G.state.scale=1;return} // no renderable half-float: the scene draws straight to the canvas
  const o={minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,type:HT,depthBuffer:true,stencilBuffer:false,generateMipmaps:false};
  const ms=p.msaa&&R.capabilities.isWebGL2&&THREE.WebGLMultisampleRenderTarget;
  rtScene=ms?new THREE.WebGLMultisampleRenderTarget(w,h,o):new THREE.WebGLRenderTarget(w,h,o);
  if(ms)rtScene.samples=Math.min(p.msaa,R.capabilities.maxSamples||4);
  rtScene.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType); // 24-bit depth (r128 RTs default to 16-bit)
  const nb=p.bloom;for(let i=0;i<nb;i++)mips.push(rt(w>>(i+1),h>>(i+1)));
  if(p.rays){rays.push(rt(w>>2,h>>2),rt(w>>2,h>>2))}
  // wet reflections: two half-res targets (trace / streak blur ping-pong), made with the preset (not on Rain/Clear)
  if(p.ssr){rtR.push(rt(w>>1,h>>1),rt(w>>1,h>>1))}
  G.state.size=[w,h];G.state.scale=s;
}

function applyPreset(){
  const lv=level(),p=PRE[lv],sOn=shadowsOn();
  R.setPixelRatio(Math.min(window.devicePixelRatio||1,p.pr));
  R.setSize(W.rw||window.innerWidth,W.rh||window.innerHeight);W.pend=false;
  // PCFSoft at every level: in r128 it is 16 bilinear-weighted compares vs PCF's 17 binary ones (same cost), and plain PCF
  // with radius 1 stair-steps badly at 1024/±55 m (Medium)
  const typ=THREE.PCFSoftShadowMap;
  const changed=R.shadowMap.enabled!==sOn||R.shadowMap.type!==typ||sun.castShadow!==sOn;
  R.shadowMap.enabled=sOn;R.shadowMap.type=typ;sun.castShadow=sOn;
  shadowRes=p.smap||1024;shadowExt=p.sext||55;
  if(sun.shadow.mapSize.x!==shadowRes){sun.shadow.mapSize.set(shadowRes,shadowRes);if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null}}
  const c=sun.shadow.camera;c.left=c.bottom=-shadowExt;c.right=c.top=shadowExt;c.near=1;c.far=760;c.updateProjectionMatrix();
  const tx=2*shadowExt/shadowRes;sun.shadow.bias=-.00004;sun.shadow.normalBias=tx*.8;
  makeTargets();pushQ();
  G.state.preset=p.name;G.state.shadows=sOn;
  return changed;
}

/* sliced warm-up (preset / shadow switches change every program key). One (material set, object variant) is compiled at a
   time through R.compile on a proxy scene that exposes the real lights, fog and environment, ~10 ms of work per frame, so
   the settings screen stays responsive instead of freezing ~2 s on the click. While it runs outside of play the scene is not
   redrawn (the canvas keeps the last frame; otherwise the visible materials would all compile in one frame anyway). It ends
   with one warmAll() pass for the shadow-depth and hidden-object variants. If play resumes first, the rest is done at once. */
let WQ=null;
const WP={isScene:true,fog:null,environment:null,background:null,_s:null,_o:null,
  traverseVisible(fn){this._s.traverseVisible(o=>{if(o.isLight)fn(o)})},traverse(fn){fn(this._o)}};
// exemplar registry: every (material, object variant) a full warm-up has seen, kept after the object leaves the scene. Enemy
// materials are only in the scene during the load-time warm-up (js/actors.js warm rigs) and while enemies live, so a preset
// switch from the menu used to miss them: the first enemy after Low/High compiled its program mid-run (~0.4 s hitch).
const EXW=new Map();
const exKey=o=>{const m=o.material,g=o.geometry,ca=g&&g.attributes&&g.attributes.color;
  return (Array.isArray(m)?m.map(x=>x.uuid).join():m.uuid)+(o.isInstancedMesh?(o.instanceColor?'I':'i'):'')+(o.isSkinnedMesh?'s':'')+(o.isPoints?'p':o.isLine?'l':o.isSprite?'S':'')+(ca?'c'+ca.itemSize:'')};
function warmQueue(scene,camera,vscene,vcam){
  const list=[],seen=new Set();
  const add=(root,cam)=>{if(!root||!cam)return;root.traverse(o=>{const m=o.material;if(!m||o.isLight)return;
    const k=exKey(o);
    if(!seen.has(k)){seen.add(k);list.push(o,root,cam)}})};
  add(scene,camera);add(vscene,vcam);
  for(const[k,e]of EXW)if(!seen.has(k)){seen.add(k);list.push(e[0],e[1]===1?vscene:scene,e[1]===1?vcam:camera)}
  WQ={list,i:0,scene,camera,vscene,vcam,t0:performance.now(),p0:(R.info.programs||[]).length};
}
function warmStep(budget){
  const t0=performance.now(),L=WQ.list;
  R.setRenderTarget(G.isHDR?rtScene:null);
  while(WQ.i<L.length){const o=L[WQ.i],root=L[WQ.i+1],cam=L[WQ.i+2];WQ.i+=3;
    WP._s=root;WP._o=o;WP.fog=root.fog;WP.environment=root.environment;
    try{R.compile(WP,cam)}catch(e){console.warn(e)}
    if(performance.now()-t0>budget)break}
  WP._s=WP._o=WP.environment=WP.fog=null;
  if(WQ.i>=L.length){const q=WQ;WQ=null;G.warmAll(q.scene,q.camera,q.vscene,q.vcam);
    G.state.warmSwitch={ms:+(performance.now()-q.t0).toFixed(0),programs:(R.info.programs||[]).length-q.p0}}
}
G.warmPending=()=>!!WQ;

/* =============================== rain: per-frame wet state =============================== */
// clear values (exactly what init sets) and their rain targets; everything lerps with wet, so wet 0 is the old look bit for bit
const LC={sun:new THREE.Color(PAL.sun),sunI:3.1,hSky:new THREE.Color(.45,.42,.68),hGnd:new THREE.Color(.24,.15,.14),fog:new THREE.Color().fromArray(C.horA)};
const LR={sun:new THREE.Color(.78,.84,1),sunI:.42,hSky:new THREE.Color(.5,.56,.8),hGnd:new THREE.Color(.27,.24,.32),fog:new THREE.Color().fromArray(RC.mist)};
// rain grade: cool blue shadows, neutral highlights (the neon keeps its own colour and pops against the cool street), a bit more
// contrast and saturation, lower exposure key (moody, not grey), more bloom
const RG=G.rainGrade={shadow:[.88,.98,1.12],high:[.985,1,1.02],contrast:.26,sat:1.1,key:-1.85,vig:.4,bloom:1.55,thr:1.05,fogA:.0052,fogB:.026};
const lerp=(a,b,t)=>a+(b-a)*t;
let wetN=-1;
// reads WB.weather (absent = dry) and drives the lights, fog, sky, environment and the wet uniform. Called from sync (before
// the weather module's lightning boost on hemi.intensity, which gfx never writes) and again from render (idempotent).
function wetFrame(){
  const Wx=WB.weather,f=v=>{v=+v;return v>0?v:0};
  const wet=Wx?Math.min(1,f(Wx.wet)):0,rain=Wx?Math.min(1,f(Wx.rain)):0,li=Wx?Math.min(4,f(Wx.lightning)):0;
  if(Wx&&li>0){const a=Wx.boltAz!=null?Wx.boltAz:(Wx._dbg&&Wx._dbg.LG?Wx._dbg.LG.az:WS.az);if(isFinite(a))WS.az=+a}
  WS.rain=rain;WS.light=li;WU.x=wet;WU.y=rain;WU.z=li;
  if(sky)sky.material.uniforms.uWet.value.set(wet,rain,li,WS.az);
  envBlend(wet);
  WS.ssr=wet>.01&&K.ssr>0;
  if(wet===WS.wet&&li===0&&wetN===0)return;wetN=li>0?1:0;WS.wet=wet; // lights/fog only change with wet or lightning
  if(sun){sun.color.copy(LC.sun).lerp(LR.sun,wet);sun.intensity=lerp(LC.sunI,LR.sunI,wet)}
  if(hemi){hemi.color.copy(LC.hSky).lerp(LR.hSky,wet);hemi.groundColor.copy(LC.hGnd).lerp(LR.hGnd,wet)} // intensity is the weather module's (lightning boost)
  if(SC&&SC.fog){SC.fog.color.copy(LC.fog).lerp(LR.fog,wet);if(li>0)SC.fog.color.multiplyScalar(1+li*1.2*wet);
    SC.fog.near=lerp(FOG.a,RG.fogA,wet);SC.fog.far=lerp(FOG.b,RG.fogB,wet)}
}
G.wet=()=>({wet:WS.wet,rain:WS.rain,lightning:WS.light,ssr:WS.ssr,envK:WS.envK});

/* =============================== public: init / resize / sync / render =============================== */
// call once in the renderer section, right after creating scene + camera
G.init=function(renderer,scene,camera){
  R=renderer;SC=scene;CAM=camera;
  // Additive blending must not touch alpha. r128 sets AdditiveBlending with a single gl.blendFunc(SRC_ALPHA|ONE, ONE), which
  // also adds srcA^2 to the target alpha. gfx reads scene alpha as the sky/occlusion mask (sun visibility for the flare and
  // the light-shaft mask), so holograms, halos, beams and jets over the sky counted as occluders and pushed alpha above 1.
  // Every single-factor blendFunc therefore keeps the destination alpha (separate alpha factors ZERO, ONE). Normal and
  // custom blending use blendFuncSeparate and are unchanged; nothing reads the alpha of the canvas (alpha:false).
  {const gl=R.getContext();if(!gl.__gfxBlend){const bfs=gl.blendFuncSeparate.bind(gl),Z=gl.ZERO,O=gl.ONE;gl.blendFunc=function(a,b){bfs(a,b,Z,O)};gl.__gfxBlend=true}}
  const t0=performance.now(),ex=R.extensions,has=n=>{try{return ex.has?ex.has(n):!!R.getContext().getExtension(n)}catch(e){return false}};
  G.isHDR=R.capabilities.isWebGL2?(has('EXT_color_buffer_float')||has('EXT_color_buffer_half_float')):(has('OES_texture_half_float')&&has('OES_texture_half_float_linear')&&has('EXT_color_buffer_half_float')&&has('WEBGL_depth_texture'));
  R.outputEncoding=THREE.sRGBEncoding;
  // HDR path: materials write linear HDR into a half-float target, the final pass does ACES + grading + sRGB
  // (r128 tone-maps per material even into render targets, so tone mapping must stay off there)
  R.toneMapping=G.isHDR?THREE.NoToneMapping:THREE.ACESFilmicToneMapping;R.toneMappingExposure=1;
  R.autoClear=false;R.shadowMap.autoUpdate=true;
  noiseTex=makeNoise();dirtTex=makeDirt();
  scene.background=null;
  scene.fog=new THREE.Fog(new THREE.Color().fromArray(C.horA),FOG.a,FOG.b); // near/far carry density + height falloff (see fog patch)
  sky=skyMesh(0,noiseTex);scene.add(sky);
  hemi=G.hemi=new THREE.HemisphereLight(new THREE.Color(.45,.42,.68),new THREE.Color(.24,.15,.14),.47);scene.add(hemi); // dusk fill: -15%, less violet
  sun=G.sun=new THREE.DirectionalLight(new THREE.Color(PAL.sun),3.1);sun.position.copy(SUN).multiplyScalar(320);scene.add(sun);scene.add(sun.target);
  sun.shadow.mapSize.set(2048,2048);
  // post
  const qg=new THREE.BufferGeometry();qg.setAttribute('position',new THREE.BufferAttribute(new Float32Array([-1,-1,0,3,-1,0,-1,3,0]),3));
  quad=new THREE.Mesh(qg,new THREE.MeshBasicMaterial());quad.frustumCulled=false;qScene=new THREE.Scene();qScene.add(quad);qCam=new THREE.Camera();
  const v2=()=>({value:new THREE.Vector2()});
  pass('pre',{tIn:{value:null},uPx:v2(),uThr:{value:new THREE.Vector2(1.3,.7)},tRefl:{value:_black},tDepth:{value:null},uRefl:{value:0},uVm:{value:0}});
  const m4=()=>({value:new THREE.Matrix4()});
  pass('ssr',{tCol:{value:null},tDep:{value:null},uProj:m4(),uIProj:m4(),uCamW:m4(),uView:m4(),uNF:v2(),uFPx:v2(),uW:{value:new THREE.Vector4()},
    uSkyLo:{value:new V3()},uSkyHi:{value:new V3()},uSteps:{value:20},uRef:{value:1},uMaxD:{value:110},uDbg:{value:0}});
  pass('ssrb',{tIn:{value:null},uPx:v2(),uR:{value:30},uStep:{value:1},uFin:{value:0}});
  pass('envmix',{tA:{value:null},tB:{value:null},uK:{value:0}});
  pass('down',{tIn:{value:null},uPx:v2()});
  pass('up',{tIn:{value:null},uPx:v2(),uW:{value:1}},{blending:THREE.AdditiveBlending});
  pass('aux',{tScene:{value:null},tPrev:{value:null},uSun:v2(),uJit:{value:new THREE.Vector2(.5,.5)},uK:{value:1},uKv:{value:1},uAsp:{value:1}});
  pass('rmask',{tIn:{value:null},uPx:v2(),uSun:v2(),uAsp:{value:1},uThr:{value:.9}});
  pass('radial',{tIn:{value:null},uSun:v2(),uLen:{value:.9},uDecay:{value:.96}});
  pass('comp',{uVm:{value:0},tDepth:{value:null},tRefl:{value:_black},uRefl:{value:0},uHue:{value:GR.hue},uView:{value:0},tScene:{value:null},tBloom:{value:_black},tRays:{value:_black},tAux:{value:null},tDirt:{value:dirtTex},uPx:v2(),uFocus:{value:new THREE.Vector2(.5,.5)},uSun:{value:new V3()},
    uAsp:{value:1},uExpo:{value:1},uAE:{value:.45},uKey:{value:-1.6},uBloom:{value:.06},uDirt:{value:.5},uRays:{value:.6},uFlare:{value:0},uFxaa:{value:0},uSharp:{value:0},uBlur:{value:0},uCA:{value:.01},
    uHurt:{value:0},uLow:{value:0},uGrain:{value:.03},uTime:{value:0},uVig:{value:.32},uHeat:{value:0},uCon:{value:GR.contrast},uSat:{value:GR.sat},
    uShTint:{value:new V3().fromArray(GR.shadow)},uHiTint:{value:new V3().fromArray(GR.high)}});
  if(G.isHDR){aux=[rt(1,1),rt(1,1)];for(const a of aux){R.setRenderTarget(a);R.setClearColor(0,1);R.clear()}R.setRenderTarget(null)}
  buildEnv();
  applyPreset();
  G.state.initMs=+(performance.now()-t0).toFixed(1);
  return{sun,hemi};
};
// call from the page's resize handler. A window drag fires many events: the size is stored and applied once at the next
// render (pixel ratio re-applied, so a browser zoom / monitor dpr change takes effect), and the targets are rebuilt only
// if the drawing-buffer size really changed
G.resize=function(w,h){W.rw=w||window.innerWidth;W.rh=h||window.innerHeight;W.pend=true};
function applyResize(){W.pend=false;R.setPixelRatio(Math.min(window.devicePixelRatio||1,PRE[level()].pr));R.setSize(W.rw,W.rh);
  const db=R.getDrawingBufferSize(_v2);if(db.x!==W.w||db.y!==W.h)makeTargets()}
// live settings: compares the gfx keys of the game's settings object each frame, applies what changed
G.sync=function(S,scene,camera){
  if(R)wetFrame();
  let heavy=false,size=false,any=false;
  for(let i=0;i<KEYS.length;i++){const k=KEYS[i],v=S[k];if(v===undefined||v===cfg[k])continue;cfg[k]=v;any=true;if(k==='gq'||k==='gshad')heavy=true;else if(k==='gscale'||k==='gdyn')size=true}
  if(!any)return;
  if(heavy){const ch=applyPreset();if(ch&&scene)warmQueue(scene,camera||CAM,lastVS,lastVC)}else if(size){dynScale=1;DY.ema=0;makeTargets()}
};
// full warm-up: draw every object once (hidden ones and the shadow pass included) and compile every post pass,
// so no shader program compiles in the middle of a run. Lights keep their visibility (light count is part of every program key).
G.warmAll=function(scene,camera,vscene,vcam){if(!R||!scene||!camera||(G.isHDR&&!rtScene))return;const t0=performance.now(),hid=[],cul=[];
  const reg=(root,w)=>{if(root)root.traverse(o=>{const m=o.material;if(!m||o.isLight||!(o.isMesh||o.isPoints||o.isLine||o.isSprite))return;const k=exKey(o);if(!EXW.has(k))EXW.set(k,[o,w])})};
  reg(scene,0);reg(vscene,1);
  const force=root=>root.traverse(o=>{if(o.isLight)return;if(!o.material&&(o.isMesh||o.isPoints||o.isLine||o.isSprite))return; // a hidden placeholder mesh without a material (e.g. js/rodeo.js 'rodeo-rope' until a takedown) would throw inside R.render and abort the whole warm-up
  if(!o.visible){o.visible=true;hid.push(o)}if(o.frustumCulled){o.frustumCulled=false;cul.push(o)}});
  force(scene);if(vscene)force(vscene);
  // the non-HDR fallback draws straight to the canvas (sRGB + ACES variants), so warm those, not render-target variants
  try{R.shadowMap.needsUpdate=true;R.setRenderTarget(G.isHDR?rtScene:null);R.render(scene,camera);if(vscene&&vcam){R.clearDepth();R.render(vscene,vcam)}}catch(e){console.warn(e)}
  for(const o of hid)o.visible=false;for(const o of cul)o.frustumCulled=true;R.setRenderTarget(null);
  if(G.isHDR){const q=quad.material;for(const k in M){quad.material=M[k];try{R.compile(qScene,qCam)}catch(e){}}quad.material=q}
  G.state.warmMs=+(performance.now()-t0).toFixed(1)};
G.flash=function(k){flash=Math.max(flash,k||1)}; // brief bloom/exposure kick (big explosions)
// opt-in helper for content modules: sun shadows on every opaque mesh under root (skips transparent/additive/unlit-glow and the sky)
G.shadows=function(root,cast,receive){cast=cast!==false;receive=receive!==false;
  root.traverse(o=>{if(!o.isMesh||o.name==='gfx-sky')return;const m=Array.isArray(o.material)?o.material[0]:o.material;
    if(m&&(m.transparent||m.blending===THREE.AdditiveBlending))return;o.castShadow=cast;o.receiveShadow=receive&&!(m&&m.isMeshBasicMaterial)});return root};

function followShadow(camera){
  if(!sun.castShadow)return;
  camera.getWorldDirection(_f);_f.y=0;if(_f.lengthSq()<1e-6)_f.set(0,0,-1);_f.normalize();
  _c.copy(camera.position).addScaledVector(_f,shadowExt*.4);_c.y=Math.min(camera.position.y,40)*.5;
  const tx=2*shadowExt/shadowRes,x=Math.round(_c.dot(LX)/tx)*tx,y=Math.round(_c.dot(LY)/tx)*tx,z=_c.dot(SUN);
  _c.set(0,0,0).addScaledVector(LX,x).addScaledVector(LY,y).addScaledVector(SUN,z);
  sun.target.position.copy(_c);sun.position.copy(_c).addScaledVector(SUN,380);sun.target.updateMatrixWorld();sun.updateMatrixWorld();
}
/* dynamic resolution. Judged on GPU busy time (all gfx passes, EXT_disjoint_timer_query_webgl2), not on the wall-clock
   frame delta: render scale only changes GPU cost, so a CPU-bound frame (stats().dyn.cpu) must not cost resolution. The
   budget is the display's frame interval (learned from frames where the GPU was clearly idle, floor 60 Hz) x1.05, so a 50 Hz
   screen or a tab throttled to 30 fps no longer ratchets the scale down with an idle GPU. Without the timer it falls back
   to the wall delta against the fastest recent interval.
   Drops are proportional (busy ~ pixels ~ scale^2), climbs are +5% about once a second; the back-off after an early drop
   stays. Each step re-creates the targets, so the next few frames are not counted. */
const DY={ema:0,t:0,hold:0,back:3000,upAt:-1e9,skip:0,est:16.7,ring:new Float32Array(120),ri:0,rn:0,end:0,cpu:0,gpu:0,
  ext:undefined,qa:null,pend:[],free:[]};
function gpuBegin(){
  if(DY.ext===undefined){try{DY.ext=R.capabilities.isWebGL2&&R.getContext().getExtension('EXT_disjoint_timer_query_webgl2')||null}catch(e){DY.ext=null}}
  if(!DY.ext||DY.qa||DY.pend.length>5)return;const gl=R.getContext();DY.qa=DY.free.pop()||gl.createQuery();gl.beginQuery(DY.ext.TIME_ELAPSED_EXT,DY.qa)}
function gpuEnd(){if(!DY.qa)return;const gl=R.getContext();gl.endQuery(DY.ext.TIME_ELAPSED_EXT);DY.pend.push(DY.qa);DY.qa=null}
function gpuPoll(){if(!DY.ext||!DY.pend.length)return;const gl=R.getContext();
  if(gl.getParameter(DY.ext.GPU_DISJOINT_EXT)){while(DY.pend.length)DY.free.push(DY.pend.shift());return}
  while(DY.pend.length&&gl.getQueryParameter(DY.pend[0],gl.QUERY_RESULT_AVAILABLE)){const q=DY.pend.shift();DY.gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;DY.free.push(q)}}
function dynres(state,now){
  const fd=now-lastNow;lastNow=now;
  if(!cfg.gdyn||state!=='play'||!(fd>0&&fd<250)){DY.ema=0;return}
  DY.ring[DY.ri]=fd;DY.ri=(DY.ri+1)%DY.ring.length;if(DY.rn<DY.ring.length)DY.rn++;
  gpuPoll();
  if(DY.skip>0){DY.skip--;return}
  const timed=!!DY.ext&&DY.gpu>0,busy=timed?DY.gpu:fd;
  if(timed){if(busy<fd*.5)DY.est+=(clamp(fd,6.9,34)-DY.est)*.05} // idle frame: its delta is the display / throttle cadence
  else if(DY.ri%30===0&&DY.rn>=60){let m=1e9;for(let i=0;i<DY.rn;i++)if(DY.ring[i]<m)m=DY.ring[i];DY.est=clamp(m,6.9,34)}
  const B=Math.max(DY.est,16.7)*(timed?1.05:1.1),user=clamp(+cfg.gscale||1,.5,1);
  DY.ema=DY.ema>0?DY.ema+(busy-DY.ema)*.1:busy;DY.t+=fd;DY.hold-=fd;
  if(DY.ema>B&&DY.t>300&&dynScale>.5){
    // a drop within 10 s of a climb means the climb was too optimistic: double the wait before the next climb (up to 48 s)
    DY.back=now-DY.upAt<10000?Math.min(DY.back*2,48000):3000;
    const ns=Math.max(.5,Math.floor(dynScale*clamp(Math.sqrt(B/DY.ema)*.97,.8,.95)*20+1e-6)/20);
    DY.ema*=(ns/dynScale)*(ns/dynScale);dynScale=ns;DY.t=0;DY.hold=DY.back;DY.skip=4;makeTargets()}
  else if(DY.ema<.75*B&&DY.t>1000&&DY.hold<=0&&dynScale<user){
    const ns=Math.min(user,Math.round((dynScale+.05)*20)/20);DY.ema*=(ns/dynScale)*(ns/dynScale);dynScale=ns;DY.t=0;DY.upAt=now;DY.skip=4;makeTargets()}
}

// dev: K.gtime = per-section GPU time (EXT_disjoint_timer_query_webgl2, EMA ms in G.state.gpu); skipped while dynres times the frame
const GQ={ext:null,init:false,free:[],pend:[],ema:{}};G.state.gpu=GQ.ema;
function gqB(){if(!K.gtime)return null;const gl=R.getContext();if(!GQ.init){GQ.init=true;try{GQ.ext=R.capabilities.isWebGL2&&gl.getExtension('EXT_disjoint_timer_query_webgl2')||null}catch(e){}}
  if(!GQ.ext||GQ.pend.length>64)return null;const q=GQ.free.pop()||gl.createQuery();gl.beginQuery(GQ.ext.TIME_ELAPSED_EXT,q);return q}
function gqE(q,name){if(!q)return;const gl=R.getContext();gl.endQuery(GQ.ext.TIME_ELAPSED_EXT);GQ.pend.push(q,name)}
function gqPoll(){if(!GQ.ext||!GQ.pend.length)return;const gl=R.getContext();
  if(gl.getParameter(GQ.ext.GPU_DISJOINT_EXT)){while(GQ.pend.length){GQ.free.push(GQ.pend.shift());GQ.pend.shift()}return}
  while(GQ.pend.length&&gl.getQueryParameter(GQ.pend[0],gl.QUERY_RESULT_AVAILABLE)){const q=GQ.pend.shift(),n=GQ.pend.shift(),v=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
    GQ.ema[n]=GQ.ema[n]==null?v:GQ.ema[n]+(v-GQ.ema[n])*.08;GQ.free.push(q)}}

/* wet screen-space reflections: trace at half res, then the streak blur (1 or 2 passes); returns the premultiplied result */
function ssrPass(camera){
  const cf=PRE[level()].ssr,s=M.ssr.uniforms,t0=rtR[0],w=t0.width,h=t0.height,wet=WS.wet,lk=1+WS.light*1.5;
  s.tCol.value=rtScene.texture;s.tDep.value=rtScene.depthTexture;
  s.uProj.value=camera.projectionMatrix;s.uIProj.value=camera.projectionMatrixInverse;s.uCamW.value=camera.matrixWorld;s.uView.value=camera.matrixWorldInverse;
  s.uNF.value.set(camera.near,camera.far);s.uFPx.value.set(1/W.sw,1/W.sh);
  s.uW.value.set(wet,WS.rain,time%600,cf[1]);s.uSteps.value=cf[0];s.uRef.value=K.ssr;
  // miss colour: the sky toward the reflected direction (horizon -> overhead), lit by lightning
  s.uSkyLo.value.set(lerp(C.horA[0],RC.hor[0],wet)*lk,lerp(C.horA[1],RC.hor[1],wet)*lk,lerp(C.horA[2],RC.hor[2],wet)*lk);
  s.uSkyHi.value.set(lerp(C.midA[0],RC.lo[0],wet)*lk,lerp(C.midA[1],RC.lo[1],wet)*lk,lerp(C.midA[2],RC.lo[2],wet)*lk);
  s.uDbg.value=K.ssrDbg||0;run(M.ssr,t0);if(K.ssrDbg)return t0;
  const b=M.ssrb.uniforms;b.uPx.value.set(1/w,1/h);b.uR.value=Math.max(3,h*.075);
  if(cf[2]>1){b.tIn.value=t0.texture;b.uStep.value=1;b.uFin.value=0;run(M.ssrb,rtR[1]);
    b.tIn.value=rtR[1].texture;b.uStep.value=.25;b.uFin.value=1;run(M.ssrb,t0);return t0}
  b.tIn.value=t0.texture;b.uStep.value=1;b.uFin.value=1;run(M.ssrb,rtR[1]);return rtR[1];
}

/* per frame, replaces renderer.render(scene,camera) + the viewmodel render.
   vmOn: draw vscene/vcam on top (depth cleared) so the viewmodel also gets bloom/grading.
   vel: player velocity (speed blur), hurtT: seconds since the pilot took damage, hp: 0..1, flux: >=1, mech: in the frame */
G.render=function(dt,scene,camera,vscene,vcam,vmOn,state,vel,hurtT,hp,flux,mech){
  if(vscene&&vcam){lastVS=vscene;lastVC=vcam}
  if(W.pend)applyResize();
  if(WQ){if(state==='play')warmStep(1e9);else{warmStep(10);if(WQ)return}} // preset switch warm-up (see warmQueue)
  time+=dt;U.time.value=time;flash=Math.max(0,flash-dt*3);hbPh=(hbPh+dt*1.1)%1;
  wetFrame();
  if(vscene&&!vscene.environment&&G.envVM)vscene.environment=G.envVM;
  followShadow(camera);
  if(!G.isHDR){R.setRenderTarget(null);R.setClearColor(0x2a1c30,1);R.clear();R.render(scene,camera);if(vmOn){R.clearDepth();R.render(vscene,vcam)}
    else if(!warmed&&vscene&&vcam){warmed=true;try{R.compile(vscene,vcam)}catch(e){}}return}
  const now=performance.now();dynres(state,now);
  const p=PRE[level()],u=M.comp.uniforms,dyn=cfg.gdyn&&state==='play';
  // 1. scene (+ viewmodel) into the HDR target
  const tm=K.timing,gl=tm&&R.getContext();let t0=0,t1=0;if(tm){gl.finish();t0=performance.now()}
  R.setRenderTarget(rtScene);R.setClearColor(0,0);R.clear(true,true,false);
  if(dyn)gpuBegin();else gqPoll();
  let gq=dyn?null:gqB();
  R.render(scene,camera);
  gqE(gq,'scene');
  // wet reflections: after the scene, before the viewmodel (the depth texture still holds the scene's depth)
  const ssrOn=WS.ssr&&rtR.length>0;let rfl=null;
  if(ssrOn){gq=dyn?null:gqB();rfl=ssrPass(camera);gqE(gq,'ssr');R.setRenderTarget(rtScene)}
  if(vmOn){R.clearDepth();R.render(vscene,vcam)}
  else if(!warmed&&vscene&&vcam){warmed=true;try{R.compile(vscene,vcam)}catch(e){}} // pre-compile the viewmodel while in the menu
  gq=dyn?null:gqB();
  if(tm){gl.finish();t1=performance.now()}
  // 2. sun on screen
  camera.getWorldDirection(_f);const fd=_f.dot(SUN);
  _p.copy(camera.position).addScaledVector(SUN,600).project(camera);
  const su=_p.x*.5+.5,sv=_p.y*.5+.5,asp=W.w/W.h,ox=Math.max(Math.abs(su-.5),Math.abs(sv-.5));
  const dry=1-WS.wet; // rain: the sun is behind the deck (no flare, no shafts)
  const front=sstep(.02,.3,fd),flareK=p.flare?front*(1-sstep(.44,.56,ox))*dry:0,raysK=p.rays?front*(1-sstep(.65,1.3,ox))*dry:0;
  // 3. auto exposure + sun visibility (1x1 ping-pong)
  // snap only on real camera cuts (teleports, run start, free-cam shots); the menu orbit and pause adapt smoothly like play
  const cut=_lastCam.distanceToSquared(camera.position)>64;_lastCam.copy(camera.position);auxN++;
  const a=M.aux.uniforms;a.tScene.value=rtScene.texture;a.tPrev.value=aux[auxI].texture;a.uSun.value.set(su,sv);a.uAsp.value=asp;
  a.uJit.value.set((.5+auxN*.7548776662)%1,(.5+auxN*.5698402910)%1);
  a.uK.value=cut?1:1-Math.exp(-dt*2.2);a.uKv.value=cut?1:1-Math.exp(-dt*25);
  auxI^=1;run(M.aux,aux[auxI]);
  // 4. bloom
  const bloomOn=cfg.gbloom&&mips.length>0;
  if(bloomOn){
    const pr=M.pre.uniforms;pr.tIn.value=rtScene.texture;pr.uPx.value.set(1/W.sw,1/W.sh);
    pr.tRefl.value=rfl?rfl.texture:_black;pr.uRefl.value=rfl?1:0;pr.tDepth.value=rtScene.depthTexture;pr.uVm.value=vmOn?1:0;pr.uThr.value.x=lerp(1.3,RG.thr,WS.wet);run(M.pre,mips[0]);
    const dn=M.down.uniforms;for(let i=1;i<mips.length;i++){dn.tIn.value=mips[i-1].texture;dn.uPx.value.set(1/mips[i-1].width,1/mips[i-1].height);run(M.down,mips[i])}
    const up=M.up.uniforms;for(let i=mips.length-2;i>=0;i--){up.tIn.value=mips[i+1].texture;up.uPx.value.set(1/mips[i+1].width,1/mips[i+1].height);up.uW.value=1;run(M.up,mips[i])}
  }
  // 5. light shafts
  const raysOn=rays.length>0&&raysK>.01;
  if(raysOn){const m=M.rmask.uniforms;m.tIn.value=rtScene.texture;m.uPx.value.set(1/W.sw,1/W.sh);m.uSun.value.set(su,sv);m.uAsp.value=asp;run(M.rmask,rays[0]);
    const r=M.radial.uniforms;r.uSun.value.set(su,sv);r.tIn.value=rays[0].texture;r.uLen.value=.95;r.uDecay.value=.965;run(M.radial,rays[1]);
    r.tIn.value=rays[1].texture;r.uLen.value=.3;r.uDecay.value=.985;run(M.radial,rays[0])}
  // 6. final composite to the canvas
  const hs=vel?Math.hypot(vel.x,vel.z):0,hurt=clamp(1-(hurtT==null?9:hurtT)/.55,0,1),low=clamp((.5-(hp==null?1:hp))/.5,0,1);
  u.tScene.value=rtScene.texture;u.tDepth.value=rtScene.depthTexture;u.uVm.value=vmOn?1:0;u.tRefl.value=rfl?rfl.texture:_black;u.uRefl.value=rfl?1:0;u.tBloom.value=bloomOn?mips[0].texture:_black;u.tRays.value=raysOn?rays[0].texture:_black;u.tAux.value=aux[auxI].texture;
  u.uPx.value.set(1/W.sw,1/W.sh);u.uAsp.value=asp;u.uSun.value.set(su,sv,flareK);u.uFlare.value=flareK*K.flare;
  u.uExpo.value=GR.expo*K.expo*(+cfg.gbright||1)*(1+flash*.25);u.uAE.value=p.ae?.45:0;
  const wt=WS.wet;
  u.uKey.value=lerp(-1.6,RG.key,wt);u.uCon.value=lerp(GR.contrast,RG.contrast,wt);u.uSat.value=lerp(GR.sat,RG.sat,wt);
  u.uShTint.value.set(lerp(GR.shadow[0],RG.shadow[0],wt),lerp(GR.shadow[1],RG.shadow[1],wt),lerp(GR.shadow[2],RG.shadow[2],wt));
  u.uHiTint.value.set(lerp(GR.high[0],RG.high[0],wt),lerp(GR.high[1],RG.high[1],wt),lerp(GR.high[2],RG.high[2],wt));
  u.uBloom.value=bloomOn?.055*K.bloom*(1+flash)*lerp(1,RG.bloom,wt):0;u.uDirt.value=bloomOn&&p.dirt?.55*K.dirt:0;u.uRays.value=raysOn?.85*K.rays*raysK:0;
  u.uFxaa.value=p.fxaa;const sc=W.sw/W.w;u.uSharp.value=sc<.97?clamp((1-sc)*1.6,0,.6):(level()===3?.12:0);
  let blur=0;
  if(cfg.gblur&&!mech&&hs>18&&vel){blur=sstep(20,55,hs)*.045;
    _c.set(vel.x,vel.y*.5,vel.z).normalize();if(_c.dot(_f)>.25){_p.copy(camera.position).addScaledVector(_c,30).project(camera);u.uFocus.value.set(clamp(_p.x*.5+.5,.2,.8),clamp(_p.y*.5+.5,.2,.8))}else u.uFocus.value.set(.5,.5)}
  u.uBlur.value=blur;
  u.uCA.value=K.ca*((mech?.005:.008)+(cfg.gblur&&!mech?sstep(14,45,hs)*.03:0)+hurt*.035)*(1-.7*wt); // rain: little CA (it split the streaks into orange/blue fringes)
  u.uHurt.value=mech?0:hurt;u.uLow.value=low*(mech?.5:1)*(.75+.25*Math.sin(hbPh*6.2832));u.uHeat.value=mech?0:clamp(((flux||1)-1)*.8,0,1)*.6; // uLow: 1.1 Hz heartbeat
  u.uView.value=K.view||0;u.uGrain.value=cfg.ggrain?(level()===0?.022:.032)*K.grain:0;u.uVig.value=lerp(.32,RG.vig,wt)*K.vig;u.uTime.value=time;
  run(M.comp,null);gqE(gq,'post');
  if(dyn){gpuEnd();const e=performance.now(),tl=document.timeline&&document.timeline.currentTime||0;DY.cpu=e-Math.max(tl,DY.end);DY.end=e}
  if(tm){gl.finish();const t2=performance.now(),T=G.state.timing=G.state.timing||{n:0,scene:0,post:0};T.n++;T.scene+=t1-t0;T.post+=t2-t1}
};
G.U=()=>M.comp.uniforms;G.M=M;G.rtR=rtR; // dev: the reflection targets
// dev: read the 1x1 auto-exposure state -> {logLum, sunVis, ae}
G.readAux=function(){if(!aux.length)return null;const b=new Uint16Array(4);R.readRenderTargetPixels(aux[auxI],0,0,1,1,b);
  const h=x=>{const e=(x>>10)&31,f=x&1023,s=x>>15?-1:1;return e===0?s*Math.pow(2,-14)*f/1024:e===31?NaN:s*Math.pow(2,e-15)*(1+f/1024)};
  const r=h(b[0]),g=h(b[1]),u=M.comp.uniforms;return{logLum:+r.toFixed(3),sunVis:+g.toFixed(3),ae:+clamp(Math.exp((u.uKey.value-r)*u.uAE.value),.7,1.6).toFixed(3)}};
G.stats=()=>Object.assign({level:level(),scale:effScale(),dynScale,hdr:G.isHDR,msaa:rtScene&&rtScene.samples||0,
  dyn:{ema:+DY.ema.toFixed(2),est:+DY.est.toFixed(2),gpu:+DY.gpu.toFixed(2),cpu:+DY.cpu.toFixed(2),timer:!!DY.ext}},G.state);
})();
