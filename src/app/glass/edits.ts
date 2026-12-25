/**
 * Targeted build-time patches for `@moerat/liquid-glass` (pinned to 0.1.0).
 *
 * Kept in a standalone, zero-dependency module so `vite.config.ts`, `test/glass-edits.test.ts`, and
 * `test/glass-shaders-capture.test.ts` execute and verify the exact same edit list against the installed package chunks.
 */

export type GlassChunkPart = 'scene' | 'client' | 'capture' | 'react' | 'styles';
export type GlassEdit = readonly [part: GlassChunkPart, find: RegExp, replace: string];

/**
 * Branchless equivalent of @moerat/liquid-glass's squircle SDF (transition, cornerOf, curveAt, shapeDistance,
 * shapeDistanceOnly). Eliminating nested control-flow branches inside the per-shape loops avoids exponential CFG
 * blowup in ANGLE/D3D11 FXC shader compilation while preserving identical math for all circular and squircle corners.
 */
const BRANCHLESS_SDF = [
  'vec2 transition(float s,float psi){float on=step(1e-3,s);float se=mix(SQUIRCLE,s,on);float pa=HALF_PI-0.7853982*se;float span=HALF_PI+atan(se)-pa;float invSpan=1.0/span;float root=sqrt(1.0+se*se);float m1=se*root*span;float s2=se*se;float k1=s2*(-0.76417+se*(0.00658+se*(1.63745-0.77474*se)));float k2=s2*(0.29963+se*(-0.15395+se*(0.60184+0.57503*se)));float u=clamp((psi-pa)*invSpan,0.0,1.0)*on;float u2=u*u;float v=1.0-u;float rootMinus1=root-1.0;float hermite=1.0+u2*((3.0-2.0*u)*rootMinus1+(u-1.0)*m1);float dHermite=u*(6.0*v*rootMinus1+(3.0*u-2.0)*m1);float bump=u2*v*v;float dBump=2.0*u*v*v-2.0*u2*v;float value=hermite+k1*bump+k2*bump*u;float slope=dHermite+k1*dBump+k2*(dBump*u+bump);return vec2(value,slope*invSpan*on);}',
  'struct Corner{vec2 q;vec2 side;float r;float sTop;float sSide;float edge;float span;float quadrant;};',
  'Corner cornerOf(int i,vec2 p){vec4 box=uBox[i];vec2 rel=p-box.xy;vec2 h=box.zw;vec4 radii=uRadii[i];float splitLeft=h.y*(2.0*radii.x/max(radii.x+radii.w,1e-3)-1.0);float splitRight=h.y*(2.0*radii.y/max(radii.y+radii.z,1e-3)-1.0);float rxL=float(rel.x<0.0);float ryT=float(rel.y<0.0);float topF=float(rel.y<mix(splitRight,splitLeft,rxL));float splitTop=h.x*(2.0*radii.x/max(radii.x+radii.y,1e-3)-1.0);float splitBottom=h.x*(2.0*radii.w/max(radii.w+radii.z,1e-3)-1.0);float leftF=float(rel.x<mix(splitBottom,splitTop,topF));float r=mix(mix(radii.z,radii.y,topF),mix(radii.w,radii.x,topF),leftF);float shareY=mix(mix(h.y-splitRight,splitRight+h.y,topF),mix(h.y-splitLeft,splitLeft+h.y,topF),leftF);float shareX=mix(mix(h.x-splitBottom,splitBottom+h.x,leftF),mix(h.x-splitTop,splitTop+h.x,leftF),topF);Corner c;c.r=min(r,min(shareX,shareY));float qr=mix(mix(radii.z,radii.y,ryT),mix(radii.w,radii.x,ryT),rxL);c.quadrant=min(qr,min(h.x,h.y));float most=SQUIRCLE*clamp(uSmoothing[i],0.0,1.0);float hasR=float(c.r>1e-3);float safeR=max(c.r,1e-3);c.sTop=hasR*clamp(shareX/safeR-1.0,0.0,most);c.sSide=hasR*clamp(shareY/safeR-1.0,0.0,most);c.side=vec2(1.0-2.0*leftF,1.0-2.0*topF);c.q=rel*c.side-(h-c.r);c.edge=max(c.q.x,c.q.y)-c.r;c.span=length(c.q);return c;}',
  'vec2 curveAt(Corner c,float inC){vec2 aq=mix(vec2(1.0,0.0),c.q,inC);float phi=atan(aq.y,aq.x);float useTop=float(phi>0.7853982);vec2 shape=transition(mix(c.sSide,c.sTop,useTop),mix(HALF_PI-phi,phi,useTop));return vec2(c.r*shape.x,mix(-shape.y,shape.y,useTop)/shape.x);}',
  'float shapeDistance(int i,vec2 p,out vec2 normal,out float radius){Corner c=cornerOf(i,p);radius=c.quadrant;float inC=float(c.r>1e-3&&c.span>1e-4&&c.q.y>=-c.sSide*c.q.x&&c.q.x>=-c.sTop*c.q.y);vec2 u=c.q/max(c.span,1e-4);vec2 curve=curveAt(c,inC);float invStretch=inversesqrt(1.0+curve.y*curve.y);vec2 curveN=(u-curve.y*vec2(-u.y,u.x))*invStretch*c.side;float curveD=max((c.span-curve.x)*invStretch,c.edge);float qMax=max(c.q.x,c.q.y);vec2 outN=mix(vec2(0.0,1.0),vec2(1.0,0.0),float(c.q.x>c.q.y))*c.side;vec2 w=exp(min(c.q-qMax,vec2(0.0))/max(uOptics.y*0.35,1.0));vec2 inN=normalize(w*c.side);vec2 flatN=mix(inN,outN,float(qMax>0.0));normal=mix(flatN,curveN,inC);return mix(c.edge,curveD,inC);}',
  'float shapeDistanceOnly(int i,vec2 p){Corner c=cornerOf(i,p);float inC=float(c.r>1e-3&&c.span>1e-4&&c.q.y>=-c.sSide*c.q.x&&c.q.x>=-c.sTop*c.q.y);vec2 curve=curveAt(c,inC);float curveD=max((c.span-curve.x)*inversesqrt(1.0+curve.y*curve.y),c.edge);return mix(c.edge,curveD,inC);}',
].join('');

/**
 * Specialized fragment entry point for slider and switch thumbs (uBodyEnd == 0, uThumbKind != 0).
 * Omits groundAt/pillsAt/lensLabels and the 4-tap ground loop, matching composeWithLens bit-for-bit.
 */
const COMPOSE_THUMB_GLSL = [
  'vec4 composeThumb(vec2 p){Field f;f.d=1e6;f.n=vec2(0.0,-1.0);f.c=vec2(0.0);f.h=vec2(1.0);f.r=0.0;f.alpha=0.0;f.lift=0.0;f.magnify=1.0;f.light=0.0;f.tint=vec4(0.0);bool toggle=uThumbKind==2;float cover=0.0;float halfMin=1.0;float fit=0.25;float lift=0.0;float shade=0.0;bool skipLoneResting=false;if(uLensEnd-uBodyEnd==1&&uShape[uBodyEnd].x<=0.0){vec2 outLens=abs(p-uBox[uBodyEnd].xy)-uBox[uBodyEnd].zw;skipLoneResting=max(outLens.x,outLens.y)>HAIRLINE_WIDTH+2.0*uPixel+0.0625;}if(!skipLoneResting){f=groupField(uBodyEnd,uLensEnd,p);f.d+=0.5;cover=coverage(f.d)*f.alpha;halfMin=max(min(f.h.x,f.h.y),1.0);fit=clamp(halfMin/42.0,0.25,1.5);lift=clamp(f.lift,0.0,1.0);}if(lift>0.0&&cover<1.0){float sigma=9.0*fit;float drop=groupDistance(uBodyEnd,uLensEnd,p-vec2(0.0,19.0*fit));float width=min(15.0*fit,halfMin*0.9);float ring=gaussianEdge((drop+width)/sigma)-gaussianEdge(drop/sigma);float strength=mix(0.13,0.33,uOptics.x);shade=clamp(strength*lift*f.alpha*ring*(1.0-cover),0.0,1.0);float weight=1.45+0.6*abs(f.n.y);shade+=min(weight*hairline(p,f.n,f.d),0.95)*f.alpha*(1.0-shade);}vec4 result=vec4(0.0,0.0,0.0,shade);if(cover<=0.0)return result;float within=max(-f.d,0.0);float size=2.0*halfMin;vec2 image=p;vec2 at=p;float split=0.0;int taps=0;if(f.tint.a<1.0){float bodyPull=rimPull(within,max(min(f.r,halfMin),1.0));vec2 bodyShift=-f.n*bodyPull;float lensBand=max((toggle?0.1:0.16)*size,1.0);float t=clamp(within/lensBand,0.0,1.0);float lensCurve=1.0-sqrt(max(t*(2.0-t),0.0));vec2 lensShift=-f.n*0.26*size*lensCurve;float dispersion=0.03*size*lensCurve*lensCurve;if(toggle){float depth=clamp(within/halfMin,0.0,1.0);float enter=smoothstep(0.0,0.31,depth);float bend=(1.0-depth)*(1.0-depth);lensShift=f.n*vec2(0.44,0.34)*size*bend;lensShift.x+=0.18*(p.x-f.c.x);lensShift*=enter;}vec2 shift=mix(bodyShift,lensShift,lift);split=mix(uParams.x*bodyPull,dispersion,lift);image=f.c+(p-f.c)/max(f.magnify,1e-3);at=image+shift;taps=!toggle&&abs(split)>0.01?3:1;}vec3 seen=vec3(0.0);if(taps==1){seen=sharpAt(at);}else if(taps==3){seen=vec3(sharpAt(at-f.n*split).r,sharpAt(at).g,sharpAt(at+f.n*split).b);}if(f.tint.a>0.0)seen=mix(seen,f.tint.rgb,f.tint.a);seen+=(1.0-seen)*f.light*(uOptics.x>0.5?0.18:0.3);seen=thumbFace(seen,f,within/halfMin,toggle);if(toggle&&within<1.2+uPixel){float bevel=rimCoverage(-f.d,1.2)/max(coverage(f.d),1e-4);float reach=max(0.28*size*abs(f.n.y),uPixel);float x=p.x-f.c.x;float y=p.y-f.n.y*(0.135*size);vec3 left=sharpAt(vec2(min(p.x,f.c.x-reach),y));vec3 right=sharpAt(vec2(max(p.x,f.c.x+reach),y));vec3 reflected=mix(left,right,smoothstep(-reach,reach,x));seen=mix(seen,reflected,bevel*abs(f.n.y)*lift);}seen=finish(seen,f.n,f.d);float rim=rimCoverage(-f.d,uPixel*0.9)/max(coverage(f.d),1e-4);seen*=1.0-rim*mix(0.16,(toggle?0.4:0.07)*(1.0-abs(f.n.y)),uOptics.x);return vec4(seen*cover,cover)+result*(1.0-cover);}',
].join('');

/**
 * The worker, told not to wait on its shaders. On Windows D3D11, FXC compiles shaders sequentially, so starting
 * extra variants upfront delays first paint. Stage 1 compiles only the small core programs (painter, frost, glass
 * body, meter) and signals `ready` (~1.2 s); then pill, thumb, and extended compile one-by-one in the background.
 * Any surface needing a not-yet-compiled variant stays in `unlit` (keeping its CSS look) until its stage finishes.
 */
export const COMPILE_WITHOUT_BLOCKING =
  'var begun=null,held=null,stageProg=null,unlit=[];' +
  'function whenCompiled(gl,then){held=[];begun=[De.begin(gl),ne.begin(gl),xe.begin(gl),Ce.begin(gl)];' +
  'const small=[begun[0],begun[1].down,begun[1].blur,begun[2].body,begun[3]],asks=gl.getExtension(`KHR_parallel_shader_compile`);' +
  'const done=p=>!asks||gl.isContextLost()||gl.getProgramParameter(p.program,asks.COMPLETION_STATUS_KHR);' +
  'const stages=[[()=>xe.beginPill(gl),`pendingPill`],[()=>xe.beginThumb(gl),`pendingThumb`],[()=>xe.beginExtended(gl),`pendingExtended`]];' +
  'let stageIdx=0;' +
  'const look=()=>{if(!W)return;' +
  'if(held&&small.every(done)){then();if(W&&!gl.isContextLost())stageProg=stages[0][0]();const kept=held;held=null;kept.forEach(St)}' +
  'if(!held&&stageProg){if(done(stageProg)){const ready=stageProg;stageProg=null;if(U&&U.gpu)U.gpu.glass[stages[stageIdx][1]]=ready;stageIdx+=1;if(stageIdx<stages.length&&W&&!gl.isContextLost())stageProg=stages[stageIdx][0]();if(ht){at=ht;gt()}}' +
  'if(stageProg)setTimeout(look,50)}else if(held)setTimeout(look,50)};look()}';

export const GLASS_EDITS: readonly GlassEdit[] = [
  // Static <style data-lg-styles> is inlined into <head> at build/serve time, so runtime injection is a no-op.
  ['styles', /l\.add\(e\);\s*let n = e\.createElement\("style"\);/,
    'l.add(e);\n\tif (e.querySelector("style[data-lg-styles]")) return;\n\tlet n = e.createElement("style");'],
  // GlassSlider reads its rail width from ResizeObserver instead of forcing a synchronous offsetWidth reflow on mount.
  ['react', /if \(!e \|\| \(ge\.current = e\.offsetWidth, typeof ResizeObserver > "u"\)\) return;\s*let t = new ResizeObserver\(\(\) => \{\s*e\.offsetWidth !== ge\.current && \(ge\.current = e\.offsetWidth, _e\(\)\);\s*\}\);/,
    'if (!e) return;\n\t\tif (typeof ResizeObserver > "u") { ge.current = e.offsetWidth; return; }\n\t\tlet t = new ResizeObserver((r) => {\n\t\t\tlet n = r[0]?.borderBoxSize?.[0]?.inlineSize ?? r[0]?.contentRect?.width ?? e.offsetWidth;\n\t\t\tn !== ge.current && (ge.current = n, _e());\n\t\t});'],
  ['react', /let t = ue\(G\.current, H\);\s*if \(t\.width <= 0\) return !1;/,
    'let t = ue(G.current, H);\n\t\tif (t.width <= 0) return !1;\n\t\tif (!ge.current) ge.current = t.width;'],
  // Cache GlassGroup member dimensions via ResizeObserver instead of polling offsetWidth/offsetHeight on every tick.
  ['react', /function Jn\(e\) \{\s*let t = e\.element\.offsetWidth, n = e\.element\.offsetHeight;\s*return \(t !== e\.size\.width \|\| n !== e\.size\.height\) && \(e\.size = \{\s*width: t,\s*height: n\s*\}, e\.radii = null\), e\.size;\s*\}/,
    'var _lgGroupRoMap = /* @__PURE__ */ new WeakMap();\nvar _lgGroupRo = typeof ResizeObserver < "u" ? new ResizeObserver((entries) => {\n\tfor (let entry of entries) {\n\t\tlet rec = _lgGroupRoMap.get(entry.target);\n\t\tif (!rec) continue;\n\t\tlet box = entry.borderBoxSize?.[0];\n\t\tif (box) {\n\t\t\tlet w = Math.round(box.inlineSize), h = Math.round(box.blockSize);\n\t\t\t(w !== rec.size.width || h !== rec.size.height) && (rec.size = { width: w, height: h }, rec.radii = null);\n\t\t\trec.measured = !0;\n\t\t} else rec.measured = !1;\n\t}\n}) : null;\nfunction Jn(e) {\n\tif (e.measured) return e.size;\n\tlet t = e.element.offsetWidth, n = e.element.offsetHeight;\n\treturn (t !== e.size.width || n !== e.size.height) && (e.size = { width: t, height: n }, e.radii = null), _lgGroupRo && (e.measured = !0), e.size;\n}'],
  ['react', /return f\.current\.set\(n\.id, n\), \{/,
    'return n.measured = !1, _lgGroupRo && (_lgGroupRoMap.set(e, n), _lgGroupRo.observe(e)), f.current.set(n.id, n), {'],
  ['react', /remove\(\) \{\s*f\.current\.delete\(n\.id\), k\(\);\s*\}/,
    'remove() { _lgGroupRo?.unobserve(e), _lgGroupRoMap.delete(e), f.current.delete(n.id), k(); }'],
  // Allow GlassScene captureRoot={null} to pause/skip engine initialization cleanly without unmounting children.
  ['react', /S\(\(\) => i\(\), \[\]\), P\(\(\) => \{\s*if \(!p\) return;/, 'S(() => i(), []), P(() => {\n\t\tif (!p || e === null) return;'],
  ['scene', /function (\w+)(\(e\) \{\s*let \{ kind: t, appearance: n, tint: r \} = e)/, 'function $1(e) { return paneMaterial(libraryMaterial(e), e); }\nfunction libraryMaterial$2'],
  // Only recompute surface stacking order / styleDirty on childList mutations that touch a glass surface or stylesheet,
  // and ignore --lg-* / --_lg-* inline CSS custom property updates on slider/control ancestors.
  ['scene', /if \(r\.type === "childList"\) H \+= 1, L = !0, n = !0;/,
    'if (r.type === "childList") { H += 1; if (!n) { let _hs = (a) => { for (let x of a) if (x instanceof Element && (x.hasAttribute("data-lg-surface") || x.tagName === "STYLE" || x.tagName === "LINK" || x.querySelector("[data-lg-surface]"))) return !0; return !1; }; if (_hs(r.addedNodes) || _hs(r.removedNodes)) L = !0, n = !0; } }'],
  ['scene', /t \? \(t\.cssRadii = null, t\.styleDirty = !0\) : !n && e\.querySelector\("\[data-lg-surface\]"\) && \(L = !0, n = !0\);/,
    't ? (t.cssRadii = null, t.styleDirty = !0) : !n && !(r.attributeName === "style" && (r.oldValue ?? "").replace(/--_?lg-[^;]*;?/g, "").trim() === (e.getAttribute("style") ?? "").replace(/--_?lg-[^;]*;?/g, "").trim()) && e.querySelector("[data-lg-surface]") && (L = !0, n = !0);'],
  ['client', /const float SHADE=0\.019;/g, 'const float SHADE=0.0;'],
  // Bit-exact branchless squircle SDF + split GLASS_PILLS / GLASS_THUMB / GLASS_EXTENDED shaders.
  ['client', /vec2 transition\(float s,float psi\)\{[\s\S]*?float shapeDistanceOnly\(int i,vec2 p\)\{Corner c=cornerOf\(i,p\);if\(!inCurve\(c\)\)return c\.edge;if\(circular\(c\)\)return max\(c\.span-c\.r,c\.edge\);vec2 curve=curveAt\(c\);return max\(\(c\.span-curve\.x\)\*inversesqrt\(1\.0\+curve\.y\*curve\.y\),c\.edge\);\}/g, BRANCHLESS_SDF],
  ['client', /#ifdef GLASS_EXTENDED\\nvec4 pillsAt\(/g, '#if defined(GLASS_EXTENDED)||defined(GLASS_PILLS)\\nvec4 pillsAt('],
  ['client', /float selected=0\.0;\\n#ifdef GLASS_EXTENDED\\nvec4 pill=pillsAt\(p,selected\);/g, 'float selected=0.0;\\n#if defined(GLASS_EXTENDED)||defined(GLASS_PILLS)\\nvec4 pill=pillsAt(p,selected);'],
  ['client', /return vec4\(body\*cover,cover\)\+outside;\}\\n#ifdef GLASS_EXTENDED\\n(vec3 thumbFace\([\s\S]*?return max\(seen-0\.032\*shade,vec3\(0\.0\)\);\})vec3 lensLabels\(/g,
    `return vec4(body*cover,cover)+outside;}\\n#if defined(GLASS_EXTENDED)||defined(GLASS_THUMB)\\n$1\\n#endif\\n#ifdef GLASS_THUMB\\n${COMPOSE_THUMB_GLSL}\\n#endif\\n#ifdef GLASS_EXTENDED\\nvec3 lensLabels(`],
  ['client', /#ifdef GLASS_EXTENDED\\nvec4 color=composeWithLens\(p\);\\n#else\\nvec4 color=groundAt\(p,true,0\.0\);\\n#endif/g,
    '#ifdef GLASS_EXTENDED\\nvec4 color=composeWithLens(p);\\n#elif defined(GLASS_THUMB)\\nvec4 color=composeThumb(p);\\n#else\\nvec4 color=groundAt(p,true,0.0);\\n#endif'],
  ['client', /function he\(e\)\{return e\.lensEnd!==e\.bodyEnd\|\|e\.shapes\.length!==e\.lensEnd\}function ge\(e\)\{return e\.appearance===`dark`\?\.8:1\.4\}const _e=le\.replace\(\/\^\(#version 300 es\\\\r\?\\\\n\)\/,`\$1#define GLASS_EXTENDED\\n`\);/,
    'function he(e){return e.lensEnd!==e.bodyEnd||e.shapes.length!==e.lensEnd}function _lgKind(e){if(e.lensEnd===e.bodyEnd)return e.shapes.length===e.lensEnd?0:1;if(e.bodyEnd===0&&e.lensEnd===1&&e.shapes.length===1){let r=e.shapes[0]?.role;if(r===`slider`||r===`thumb`)return 2}return 3}function ge(e){return e.appearance===`dark`?.8:1.4}const _lgPill=le.replace(/^(#version 300 es\\\\r?\\\\n)/,`$$1#define GLASS_PILLS\\n`),_lgThumb=le.replace(/^(#version 300 es\\\\r?\\\\n)/,`$$1#define GLASS_THUMB\\n`),_e=le.replace(/^(#version 300 es\\\\r?\\\\n)/,`$$1#define GLASS_EXTENDED\\n`);'],
  ['client', /var xe=class\{gl;body;extended=null;pendingExtended=null;/,
    'var xe=class{gl;body;pill=null;pendingPill=null;thumb=null;pendingThumb=null;extended=null;pendingExtended=null;'],
  ['client', /static begin\(t\)\{return\{body:e\(t,`glass`,L,le\),extended:e\(t,`glass extended`,L,_e\)\}\}/,
    'static begin(t){return{body:e(t,`glass`,L,le)}}static beginPill(t){return e(t,`glass pill`,L,_lgPill)}static beginThumb(t){return e(t,`glass thumb`,L,_lgThumb)}static beginExtended(t){return e(t,`glass extended`,L,_e)}'],
  ['client', /this\.pendingExtended=n\?\.extended\?\?e\(t,`glass extended`,`#version 300 es\\nvoid main\(\)\{vec2 corner=vec2\(float\(\(gl_VertexID&1\)\*4-1\),float\(\(gl_VertexID>>1\)\*4-1\)\);gl_Position=vec4\(corner,0\.0,1\.0\);\}\\n`,_e\),/,
    'this.pendingPill=n?.pill??null,this.pendingThumb=n?.thumb??null,this.pendingExtended=n?.extended??null,'],
  ['client', /programFor\(t\)\{if\(!he\(t\)\)return this\.body;if\(!this\.extended\)\{let t=this\.pendingExtended\?\?e\(this\.gl,`glass extended`,`#version 300 es\\nvoid main\(\)\{vec2 corner=vec2\(float\(\(gl_VertexID&1\)\*4-1\),float\(\(gl_VertexID>>1\)\*4-1\)\);gl_Position=vec4\(corner,0\.0,1\.0\);\}\\n`,_e\);this\.pendingExtended=null,this\.extended=this\.finish\(t\),this\.bound\.program=null\}return this\.extended\}/,
    'programFor(t){let k=_lgKind(t);if(k===0)return this.body;if(k===1){if(!this.pill){let p=this.pendingPill??e(this.gl,`glass pill`,L,_lgPill);this.pendingPill=null,this.pill=this.finish(p),this.bound.program=null}return this.pill}if(k===2){if(!this.thumb){let p=this.pendingThumb??e(this.gl,`glass thumb`,L,_lgThumb);this.pendingThumb=null,this.thumb=this.finish(p),this.bound.program=null}return this.thumb}if(!this.extended){let t=this.pendingExtended??e(this.gl,`glass extended`,L,_e);this.pendingExtended=null,this.extended=this.finish(t),this.bound.program=null}return this.extended}'],
  ['client', /ye\(this\.body\.held\),this\.extended&&ye\(this\.extended\.held\)/,
    'ye(this.body.held),this.pill&&ye(this.pill.held),this.thumb&&ye(this.thumb.held),this.extended&&ye(this.extended.held)'],
  ['client', /dispose\(\)\{this\.gl\.deleteProgram\(this\.body\.program\),this\.extended&&this\.gl\.deleteProgram\(this\.extended\.program\),this\.pendingExtended&&=\(n\(this\.gl,this\.pendingExtended\),null\),this\.gl\.deleteTexture\(this\.empty\)\}/,
    'dispose(){this.gl.deleteProgram(this.body.program),this.pill&&this.gl.deleteProgram(this.pill.program),this.pendingPill&&=(n(this.gl,this.pendingPill),null),this.thumb&&this.gl.deleteProgram(this.thumb.program),this.pendingThumb&&=(n(this.gl,this.pendingThumb),null),this.extended&&this.gl.deleteProgram(this.extended.program),this.pendingExtended&&=(n(this.gl,this.pendingExtended),null),this.gl.deleteTexture(this.empty)}'],
  ['client', /c\?c\.dispose\(\):\(n\(e,i\.body\),n\(e,i\.extended\)\)/,
    'c?c.dispose():(n(e,i.body),n(e,i.pill),n(e,i.thumb),n(e,i.extended))'],
  ['client', /createGpu\(\)\{let e=this\.gl,t=De\.begin\(e\),r=ne\.begin\(e\),i=xe\.begin\(e\),a=Ce\.begin\(e\),/, 'createGpu(){let e=this.gl,[t,r,i,a]=begun??[De.begin(e),ne.begin(e),xe.begin(e),Ce.begin(e)];begun=null;let '],
  ['client', /try\{U=new Oe\(W,t,G\)\}catch\(e\)\{Q\(xt\(e\)\);return\}Z\(\{type:`ready`\}\)\}\}/, `whenCompiled(t,()=>{try{U=new Oe(W,t,G)}catch(e){Q(xt(e));return}Z({type:\`ready\`})})}}${COMPILE_WITHOUT_BLOCKING}`],
  ['client', /rt\.addEventListener\(`message`,e=>St\(e\.data\)\)/, 'rt.addEventListener(`message`,e=>held&&e.data.type!==`dispose`?held.push(e.data):St(e.data))'],
  ['client', /(for\(let t of e\.surfaces\)\{if\(!this\.slots\.get\(t\.id\)\)continue;let e=ke\(t,this\.factsFor\(t\),u,o\);)/, '$1let _k=_lgKind(e.set);if(stageProg&&(_k===1&&!n.glass.pill&&!n.glass.pendingPill||_k===2&&!n.glass.thumb&&!n.glass.pendingThumb||_k===3&&!n.glass.extended&&!n.glass.pendingExtended)){unlit.push(t.id);continue}'],
  ['client', /try\{n=U\.render\(e\)\}/, 'try{unlit=[];n=U.render(e)}'],
  ['client', /Z\(\{type:`presented`,/, 'Z({type:`presented`,unlit,'],
  ['client', /for \(let n of t\) n\(i\.sequence, e\);/, 'for (let n of t) n(i.sequence, e, i.unlit);'],
  // Only surfaces whose actual screen rects overlap stack into separate FBO layers, preventing an O(N) layer cascade across
  // non-overlapping sibling cards; backdrop hashing only includes surfaces in strictly lower layers.
  ['client', /!t\|\|t\.surface\.rank>=e\.surface\.rank\|\|t\.level<n\|\|\(v\(t\.footprint,e\.paint\)\|\|v\(e\.footprint,t\.paint\)\)&&\(n=t\.level\+1\)/,
    '!t||t.surface.rank>=e.surface.rank||t.level<n||(t.surface.screen.x<e.surface.screen.x+e.surface.screen.width&&e.surface.screen.x<t.surface.screen.x+t.surface.screen.width&&t.surface.screen.y<e.surface.screen.y+e.surface.screen.height&&e.surface.screen.y<t.surface.screen.y+t.surface.screen.height)&&(n=t.level+1)'],
  ['client', /t\.surface\.rank<e\.surface\.rank&&v\(t\.footprint,e\.paint\)&&V\.pair\(t\.lo,t\.hi\)/,
    't.level<e.level&&v(t.footprint,e.paint)&&V.pair(t.lo,t.hi)'],
  // Skip GPU luminance readback (readPixels / getBufferSubData / meter shader) when adaptive glass is disabled.
  ['client', /render\(e\)\{let t=\{underlay:0,/, 'render(e){this.adaptive=e.adaptive!==!1;let t={underlay:0,'],
  ['client', /for\(let\{plan:r,backdrop:i\}of t\)\{let t=Re\(r\);h\(t\)\|\|e\.meter\.measure\(r\.surface\.id,i\.texture,t,n\)\}/,
    'if(this.adaptive)for(let{plan:r,backdrop:i}of t){let t=Re(r);h(t)||e.meter.measure(r.surface.id,i.texture,t,n)}'],
  ['client', /,n\.meter\.flush\(\),/, ',this.adaptive&&n.meter.flush(),'],
  ['scene', /offscreen: y(\s*\}\);)/, 'offscreen: y, adaptive: (() => { for (let s of O.values()) if (v(s)) return !0; return !1; })()$1'],
  // Park the frame pacer while the worker is still compiling shaders (inFlight === Infinity); onReady wakes it via drawNow.
  ['scene', /let \{ draw: c, awake: l \} = e\.wants\(i\), u = Math\.min\(Math\.max\(0, i - p\) \/ 1e3, Q\.stepCapFrames \/ Q\.displayHz\);/,
    'if (e.inFlight() === Infinity) { h = !1; S(); return; }\n\t\tlet { draw: c, awake: l } = e.wants(i), u = Math.min(Math.max(0, i - p) / 1e3, Q.stepCapFrames / Q.displayHz);'],
  // Downscale <canvas> glass-source bitmaps (frosted behind 24px blur) to max 480px with fast resampling.
  ['capture', /resizeQuality: "high",/, 'resizeQuality: e instanceof HTMLCanvasElement ? "low" : "high",'],
  ['capture', /let o = a\.size \?\? i;\s*a\.busy = !0, q\(e, o\.width, o\.height\)\.then\(/,
    'let o = a.size ?? i, _w = o.width, _h = o.height;\n\t\t\tif (!t) { let _s = Math.min(1, 480 / Math.max(_w, _h)); _w = Math.max(1, Math.round(_w * _s)); _h = Math.max(1, Math.round(_h * _s)); }\n\t\t\ta.busy = !0, q(e, _w, _h).then('],
  // Deduplicate fonts.loadingdone so already-loaded faces never wipe the page text cache.
  ['capture', /q\(\), document\.fonts\?\.addEventListener\("loadingdone", \(\) => \{\s*C\.epoch \+= 1, Ne\(\), k\(e, "deep"\), M\(\);\s*\}, \{ signal: S \}\);/,
    'let _lgFonts = new Set(); if (document.fonts) for (let _f of document.fonts) if (_f.status === "loaded") _lgFonts.add(`${_f.family}|${_f.weight}|${_f.style}|${_f.unicodeRange}`);\n\tq(), document.fonts?.addEventListener("loadingdone", (_ev) => {\n\t\tlet _fresh = !_ev?.fontfaces;\n\t\tif (_ev?.fontfaces) for (let _f of _ev.fontfaces) { let _k = `${_f.family}|${_f.weight}|${_f.style}|${_f.unicodeRange}`; if (!_lgFonts.has(_k)) _lgFonts.add(_k), _fresh = !0; }\n\t\tif (_fresh && C.records.size) C.epoch += 1, Ne(), k(e, "deep"), M();\n\t}, { signal: S });'],
  // Keep pointerover/pointerout shallow and gated to elements that actually overlap a glass pane or labelsInGlass surface.
  ['capture', /let ue = \(t\) => \{\s*let n = G\(t\);\s*if \(!n \|\| K\(n\)\) return;\s*let r = t\.relatedTarget, i = n;\s*if \(r instanceof Node\) \{\s*let t = 0;\s*for \(let a = \$\(n\); a && a !== e && !a\.contains\(r\) && t < sn; a = \$\(a\)\) i = a, t \+= 1;\s*\}\s*k\(i, "deep"\) && M\(\);\s*\};/,
    'let ue = (t) => {\n\t\tlet n = G(t);\n\t\tif (!n || n === e || n instanceof HTMLCanvasElement || K(n)) return;\n\t\tlet r = t.relatedTarget, _hit = !1;\n\t\tfor (let a = n, _d = 0; a && a !== e && !(r instanceof Node && a.contains(r)) && _d <= sn; a = $(a), _d += 1) if (X(a) && k(a, "shallow")) _hit = !0;\n\t\t_hit && M();\n\t};'],
  // A canvas that announces its drawing (glass/paced.ts) is copied then, and not 60 times a second while it rests.
  // Also pause unpaced canvas capture when the document is hidden, resuming on visibilitychange.
  ['capture', /a = \(\) => \{\s*t = 0, !r && n && \(o\(\), t = requestAnimationFrame\(a\)\);\s*\}, s = typeof IntersectionObserver/,
    'stale = !1, copying = () => this.bindings.get(e)?.busy, a = () => { t = 0; if (r || !n) return; if (document.visibilityState !== "visible") { stale = !0; return; } stale = !1; const late = copying(); o(); if (!e.paced || late || !copying()) t = requestAnimationFrame(a); }, drawn = () => { if (document.visibilityState === "visible") t ||= requestAnimationFrame(a); else stale = !0; }, vis = () => { if (!r && n && document.visibilityState === "visible" && (!e.paced || stale)) { stale = !1; t ||= requestAnimationFrame(a); } }, s = typeof IntersectionObserver'],
  ['capture', /s\?\.observe\(e\), i\.push\(\(\) => \{\s*s\?\.disconnect\(\),/, 's?.observe(e), e.addEventListener("drawn", drawn), document.addEventListener("visibilitychange", vis), i.push(() => { e.removeEventListener("drawn", drawn), document.removeEventListener("visibilitychange", vis), s?.disconnect(),'],
  // The size a copy is made at follows the layout, which is measured after the drawing. Copy again when it changes, or the last
  // copy keeps the old size; and scale each side on its own, so a copy of another shape can't read past its end into other images.
  ['capture', /return n \? \(t && \(n\.size = t\), n\.resource\) : null;/,
    'if (n && t) { const same = n.size?.width === t.width && n.size.height === t.height; n.size = t; if (e.paced && !same) e.dispatchEvent(new Event("drawn")); } return n ? n.resource : null;'],
  ['capture', /let t = m\.state === "ready" \? m\.width \/ c\.width : 0, n = \{\s*x: l\.source\.x \* t,\s*y: l\.source\.y \* t,\s*width: l\.source\.width \* t,\s*height: l\.source\.height \* t\s*\};/,
    'const t = m.state === "ready" ? m.width / c.width : 0, down = m.state === "ready" ? m.height / c.height : 0, n = { x: l.source.x * t, y: l.source.y * down, width: l.source.width * t, height: l.source.height * down };'],
  ['scene', /function Be\(e\) \{([\s\S]*?)for \(let t of O\.values\(\)\) /, 'function Be(e, _, unlit) {$1for (let t of O.values()) if (!unlit.includes(t.id)) '],
  // A pane keeps its CSS look until the screen shows its glass, labels included, and goes back to it while the theme changes.
  ['scene', /t\.element\.setAttribute\("data-lg-entered", ""\)/,
    'whenOnScreen(t, () => !P && O.get(t.element) === t, () => { t.element.removeAttribute("data-lg-stale"); t.element.setAttribute("data-lg-entered", ""); })'],
  ['scene', /t\.element\.setAttribute\("data-lg-labels", ""\)/,
    'whenOnScreen(t, () => !P && O.get(t.element) === t && t.labelsShown, () => t.element.setAttribute("data-lg-labels", ""))'],
  ['scene', /e\.material = null, e\.element\.setAttribute\("data-lg-appearance", _\(e\)\)/,
    'e.material = null, takeCssLook(e, _(e)), e.element.setAttribute("data-lg-appearance", _(e))'],
  ['scene', /e\.enterFrom === 0 && \(e\.enterFrom = M \+ 1\)/,
    'e.enterFrom === 0 && (isCurrent(e, K.settled()) ? e.enterFrom = M + 1 : Z.requestFrame())'],
  ['scene', /e\.labelsFrom === 0 && \(e\.labelsFrom = M\)/, 'e.labelsFrom === 0 && e.enterFrom !== 0 && (e.labelsFrom = M)'],
  // A renderer that fails later on gives every pane its CSS look back too.
  ['scene', /e\.element\.removeAttribute\("data-lg-labels"\), e\.options\.body/,
    'e.element.removeAttribute("data-lg-labels"), e.element.removeAttribute("data-lg-entered"), e.options.body'],
  ['scene', /\{ alpha: e\.pillAlpha \}/, '{ alpha: e.pillAlpha, tint: chosenPill() }'],
  ['client', /if\(uLabeled==2&&uShapeTint\[i\]\.a==0\.0&&uOptics\.x>0\.5\)tint=vec4\(0\.0,0\.0,0\.0,0\.34\);/g, 'if(uLabeled==2&&uShapeTint[i].a==0.0)tint=uOptics.x>0.5?vec4(1.0,1.0,1.0,0.19):vec4(1.0,1.0,1.0,0.96);'],
];

/** Identify which `@moerat/liquid-glass` file a module ID corresponds to, if any. */
export function glassChunkPart(id: string): GlassChunkPart | undefined {
  const cleanId = id.split('?')[0];
  const match = /@moerat[\\/]liquid-glass[\\/]dist[\\/](?:chunks[\\/](\w+)-|(react)\.js$)/.exec(cleanId);
  const part = match?.[1] ?? match?.[2];
  if (part === 'scene' || part === 'client' || part === 'capture' || part === 'react' || part === 'styles') return part;
  return undefined;
}

/** Apply all `GLASS_EDITS` targeting `part`, returning the transformed code and matched regexes. */
export function applyGlassEdits(part: string, code: string): { code: string; matched: Set<RegExp> } {
  let next = code;
  const matched = new Set<RegExp>();
  for (const [where, find, replace] of GLASS_EDITS) {
    if (where !== part) continue;
    const edited = next.replace(find, replace);
    if (edited !== next) matched.add(find);
    next = edited;
  }
  return { code: next, matched };
}
