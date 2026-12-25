import { vectorArrow } from '../ui/plotmodel';
import { cameraFrame, type OrbitView, type Scene3D } from '../ui/scene3d';

const FILL_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
uniform mat4 uMvp;
flat out vec3 vColor;
void main(){gl_Position=uMvp*vec4(aPos,1.0);vColor=aColor;}`;

const FILL_FS = `#version 300 es
precision highp float;
flat in vec3 vColor;
out vec4 oColor;
void main(){oColor=vec4(vColor,1.0);}`;

const WIRE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uMvp;
void main(){gl_Position=uMvp*vec4(aPos,1.0);}`;

const WIRE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 oColor;
void main(){oColor=uColor;}`;

// Instanced screen-space thick segments with round caps and optional screen-space dashing.
const SEG_VS = `#version 300 es
layout(location=0) in vec3 aP0;
layout(location=1) in vec3 aP1;
layout(location=2) in vec2 aDist;
layout(location=3) in vec3 aColor;
uniform vec2 uViewport;
uniform float uHalfWidth;
uniform float uZBias;
uniform vec3 uOverride;
uniform float uUseOverride;
out vec2 vLocal;
out float vLen;
out float vDist;
out vec3 vColor;
const vec2 QUAD[6]=vec2[6](vec2(0.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(0.,-1.),vec2(1.,1.),vec2(0.,1.));
void main(){
  vec2 q=QUAD[gl_VertexID];
  vec2 d=aP1.xy-aP0.xy;
  float len=length(d);
  vec2 dir=len>1e-4?d/len:vec2(1.0,0.0);
  vec2 perp=vec2(-dir.y,dir.x);
  float along=mix(-uHalfWidth,len+uHalfWidth,q.x);
  float across=q.y*(uHalfWidth+1.0);
  vec2 p=aP0.xy+dir*along+perp*across;
  float t=len>1e-4?clamp(along/len,0.0,1.0):0.0;
  float z=mix(aP0.z,aP1.z,t)+uZBias;
  gl_Position=vec4((p.x/uViewport.x)*2.0-1.0,1.0-(p.y/uViewport.y)*2.0,z,1.0);
  vLocal=vec2(along,across);
  vLen=len;
  vDist=mix(aDist.x,aDist.y,t);
  vColor=mix(aColor,uOverride,uUseOverride);
}`;

const SEG_FS = `#version 300 es
precision highp float;
uniform float uHalfWidth;
uniform float uAa;
uniform float uDashed;
in vec2 vLocal;
in float vLen;
in float vDist;
in vec3 vColor;
out vec4 oColor;
void main(){
  if(uDashed>0.5&&mod(vDist,13.0)>=6.0)discard;
  float cx=clamp(vLocal.x,0.0,vLen);
  float dist=length(vLocal-vec2(cx,0.0));
  float a=1.0-smoothstep(uHalfWidth-uAa,uHalfWidth+uAa,dist);
  if(a<=0.01)discard;
  oColor=vec4(vColor*a,a);
}`;

// Instanced screen-space dots for points (solid or hollow when occluded) and vector tips.
const DOT_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in vec2 aMeta;
uniform vec2 uViewport;
uniform float uZBias;
out vec2 vOff;
out vec3 vColor;
out vec2 vMeta;
const vec2 QUAD[6]=vec2[6](vec2(-1.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(-1.,-1.),vec2(1.,1.),vec2(-1.,1.));
void main(){
  float extent=aMeta.x+(aMeta.y>0.5?1.5:0.0)+1.0;
  vec2 off=QUAD[gl_VertexID]*extent;
  vec2 p=aPos.xy+off;
  gl_Position=vec4((p.x/uViewport.x)*2.0-1.0,1.0-(p.y/uViewport.y)*2.0,aPos.z+uZBias,1.0);
  vOff=off;
  vColor=aColor;
  vMeta=aMeta;
}`;

const DOT_FS = `#version 300 es
precision highp float;
uniform vec3 uGround;
uniform float uAa;
uniform float uHollow;
in vec2 vOff;
in vec3 vColor;
in vec2 vMeta;
out vec4 oColor;
void main(){
  float r=vMeta.x, outlined=vMeta.y, d=length(vOff);
  float outer=r+(outlined>0.5?1.5:0.0);
  float alpha=1.0-smoothstep(outer-uAa,outer+uAa,d);
  if(alpha<=0.01)discard;
  vec3 col=vColor;
  if(outlined>0.5){
    float ring=smoothstep(r-uAa,r+uAa,d);
    col=mix(col,uGround,ring);
  }
  if(uHollow>0.5&&r>3.0){
    float hole=1.0-smoothstep(r*0.5-uAa,r*0.5+uAa,d);
    col=mix(col,uGround,hole);
  }
  oColor=vec4(col*alpha,alpha);
}`;

function requireResource<T>(resource: T | null, what: string): T {
  if (!resource) throw new Error(`webgl2: failed to allocate ${what}`);
  return resource;
}

function compileProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const compile = (type: number, src: string) => {
    const sh = requireResource(gl.createShader(type), 'shader');
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(sh) ?? 'compile failed';
      gl.deleteShader(sh);
      throw new Error(info);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  let fs: WebGLShader | null = null;
  let prog: WebGLProgram | null = null;
  try {
    fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    prog = requireResource(gl.createProgram(), 'program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(prog) ?? 'link failed';
      gl.deleteProgram(prog);
      prog = null;
      throw new Error(info);
    }
    return prog;
  } finally {
    gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
  }
}

export function parseRgbBytes(color: string, out: [number, number, number]): void {
  if (color.charCodeAt(0) === 35) {
    if (color.length === 4) {
      out[0] = (parseInt(color[1], 16) || 0) * 17;
      out[1] = (parseInt(color[2], 16) || 0) * 17;
      out[2] = (parseInt(color[3], 16) || 0) * 17;
      return;
    }
    const n = parseInt(color.slice(1, 7), 16);
    if (Number.isFinite(n)) {
      out[0] = (n >> 16) & 255;
      out[1] = (n >> 8) & 255;
      out[2] = n & 255;
      return;
    }
  }
  const m = color.match(/\d+/g);
  if (m && m.length >= 3) {
    out[0] = Math.min(255, Number(m[0]));
    out[1] = Math.min(255, Number(m[1]));
    out[2] = Math.min(255, Number(m[2]));
  } else {
    out[0] = out[1] = out[2] = 0;
  }
}

function parseRgb(color: string, out: Float32Array, scratch: [number, number, number]): void {
  parseRgbBytes(color, scratch);
  out[0] = scratch[0] / 255;
  out[1] = scratch[1] / 255;
  out[2] = scratch[2] / 255;
}

/** Direct WebGL2 renderer: indexed flat-colored surfaces, deduplicated wireframes, and depth-tested paths. */
export function createSurface(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
  const fillProg = compileProgram(gl, FILL_VS, FILL_FS);
  const wireProg = compileProgram(gl, WIRE_VS, WIRE_FS);
  const segProg = compileProgram(gl, SEG_VS, SEG_FS);
  const dotProg = compileProgram(gl, DOT_VS, DOT_FS);

  const fillMvpLoc = gl.getUniformLocation(fillProg, 'uMvp');
  const wireMvpLoc = gl.getUniformLocation(wireProg, 'uMvp');
  const wireColorLoc = gl.getUniformLocation(wireProg, 'uColor');
  const segViewportLoc = gl.getUniformLocation(segProg, 'uViewport');
  const segHalfLoc = gl.getUniformLocation(segProg, 'uHalfWidth');
  const segAaLoc = gl.getUniformLocation(segProg, 'uAa');
  const segBiasLoc = gl.getUniformLocation(segProg, 'uZBias');
  const segOverrideLoc = gl.getUniformLocation(segProg, 'uOverride');
  const segUseOverrideLoc = gl.getUniformLocation(segProg, 'uUseOverride');
  const segDashedLoc = gl.getUniformLocation(segProg, 'uDashed');
  const dotViewportLoc = gl.getUniformLocation(dotProg, 'uViewport');
  const dotAaLoc = gl.getUniformLocation(dotProg, 'uAa');
  const dotBiasLoc = gl.getUniformLocation(dotProg, 'uZBias');
  const dotGroundLoc = gl.getUniformLocation(dotProg, 'uGround');
  const dotHollowLoc = gl.getUniformLocation(dotProg, 'uHollow');

  const posBuf = requireResource(gl.createBuffer(), 'posBuf');
  const colBuf = requireResource(gl.createBuffer(), 'colBuf');
  const triBuf = requireResource(gl.createBuffer(), 'triBuf');
  const edgeBuf = requireResource(gl.createBuffer(), 'edgeBuf');
  const segBuf = requireResource(gl.createBuffer(), 'segBuf');
  const dotBuf = requireResource(gl.createBuffer(), 'dotBuf');

  const fillVao = requireResource(gl.createVertexArray(), 'fillVao');
  gl.bindVertexArray(fillVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triBuf);

  const wireVao = requireResource(gl.createVertexArray(), 'wireVao');
  gl.bindVertexArray(wireVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, edgeBuf);

  const segVao = requireResource(gl.createVertexArray(), 'segVao');
  gl.bindVertexArray(segVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, segBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 44, 0);
  gl.vertexAttribDivisor(0, 1);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 44, 12);
  gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 44, 24);
  gl.vertexAttribDivisor(2, 1);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 44, 32);
  gl.vertexAttribDivisor(3, 1);

  const dotVao = requireResource(gl.createVertexArray(), 'dotVao');
  gl.bindVertexArray(dotVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.vertexAttribDivisor(0, 1);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  const maxDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | number[] | null;
  const maxW = maxDims && maxDims[0] > 0 ? maxDims[0] : 8192;
  const maxH = maxDims && maxDims[1] > 0 ? maxDims[1] : 8192;

  let disposed = false;
  let current: Scene3D | undefined;
  let triCount = 0, edgeCount = 0;
  let idxType: number = gl.UNSIGNED_SHORT;
  let hasPaths = false;
  const mvp = new Float32Array(16);
  const groundRgb = new Float32Array(3);
  const layerRgb = new Float32Array(3);
  const byteRgb: [number, number, number] = [0, 0, 0];
  let projScratch = new Float32Array(1024);
  let segData = new Float32Array(11 * 512);
  let dotData = new Float32Array(8 * 32);

  function setGeometry(plot: Scene3D) {
    let baseVerts = 0, faceCount = 0;
    hasPaths = false;
    for (const layer of plot.layers) {
      if (layer.faces.length) {
        baseVerts += layer.vertices.length;
        faceCount += layer.faces.length;
      } else if (layer.type !== 'surface' && layer.vertices.length) {
        hasPaths = true;
      }
    }
    const pos: number[] = [];
    const col: number[] = [];
    const tris: number[] = [];
    const edges: number[] = [];
    // Reserve shared vertices and only duplicate a provoking corner if two faces share corners[2].
    let vertOffset = 0;
    for (const layer of plot.layers) {
      if (!layer.faces.length) continue;
      const vLen = layer.vertices.length;
      for (let i = 0; i < vLen; i++) {
        const p = layer.vertices[i];
        pos.push(Number.isFinite(p[0]) ? p[0] : 0, Number.isFinite(p[1]) ? p[1] : 0, Number.isFinite(p[2]) ? p[2] : 0);
        col.push(0, 0, 0);
      }
      const usedProv = new Uint8Array(vLen);
      const seenEdge = new Set<number>();
      let extra = 0;
      for (let f = 0; f < layer.faces.length; f++) {
        const { corners, color } = layer.faces[f];
        const a = corners[0], b0 = corners[1], c = corners[2], d = corners[3];
        if (a < 0 || b0 < 0 || c < 0 || d < 0 || a >= vLen || b0 >= vLen || c >= vLen || d >= vLen) continue;
        parseRgbBytes(color, byteRgb);
        const r = byteRgb[0], g = byteRgb[1], b = byteRgb[2];
        let prov: number;
        if (!usedProv[c]) {
          usedProv[c] = 1;
          prov = vertOffset + c;
          const ci = prov * 3;
          col[ci] = r; col[ci + 1] = g; col[ci + 2] = b;
        } else {
          const pc = layer.vertices[c];
          prov = vertOffset + vLen + extra++;
          pos.push(Number.isFinite(pc[0]) ? pc[0] : 0, Number.isFinite(pc[1]) ? pc[1] : 0, Number.isFinite(pc[2]) ? pc[2] : 0);
          col.push(r, g, b);
        }
        const va = vertOffset + a, vb = vertOffset + b0, vd = vertOffset + d;
        tris.push(va, vb, prov, va, vd, prov);
        const addEdge = (u: number, v: number) => {
          const lo = u < v ? u : v, hi = u < v ? v : u;
          const key = lo * vLen + hi;
          if (!seenEdge.has(key)) {
            seenEdge.add(key);
            edges.push(vertOffset + lo, vertOffset + hi);
          }
        };
        addEdge(a, b0); addEdge(b0, c); addEdge(c, d); addEdge(d, a);
      }
      vertOffset += vLen + extra;
    }

    const totalVerts = vertOffset || baseVerts;
    const use32 = totalVerts > 65535;
    idxType = use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(col), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? new Uint32Array(tris) : new Uint16Array(tris), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, edgeBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? new Uint32Array(edges) : new Uint16Array(edges), gl.STATIC_DRAW);
    triCount = tris.length;
    edgeCount = edges.length;
    current = plot;
    void faceCount;
  }

  function drawPaths(plot: Scene3D, view: OrbitView, width: number, height: number, dpr: number, background: string) {
    const { right, up, eye, scale } = cameraFrame(view, width, height);
    const hw = width * 0.5, hh = height * 0.5;
    const rx = right[0] * scale, ry = right[1] * scale;
    const ux = up[0] * scale, uy = up[1] * scale, uz = up[2] * scale;
    const ex = -eye[0] * 0.25, ey = -eye[1] * 0.25, ez = -eye[2] * 0.25;
    let segFloats = 0, dotFloats = 0;

    const pushSeg = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, d0: number, d1: number, r: number, g: number, b: number) => {
      if (segFloats + 11 > segData.length) {
        const next = new Float32Array(segData.length * 2);
        next.set(segData);
        segData = next;
      }
      segData[segFloats++] = x0; segData[segFloats++] = y0; segData[segFloats++] = z0;
      segData[segFloats++] = x1; segData[segFloats++] = y1; segData[segFloats++] = z1;
      segData[segFloats++] = d0; segData[segFloats++] = d1;
      segData[segFloats++] = r; segData[segFloats++] = g; segData[segFloats++] = b;
    };

    for (const layer of plot.layers) {
      if (layer.type === 'surface' || !layer.vertices.length) continue;
      parseRgb(layer.color, layerRgb, byteRgb);
      const r = layerRgb[0], g = layerRgb[1], b = layerRgb[2];
      const vLen = layer.vertices.length;
      if (vLen * 3 > projScratch.length) projScratch = new Float32Array(vLen * 6);
      for (let i = 0; i < vLen; i++) {
        const p = layer.vertices[i];
        const o = i * 3;
        projScratch[o] = hw + rx * p[0] + ry * p[1];
        projScratch[o + 1] = hh - (ux * p[0] + uy * p[1] + uz * p[2]);
        projScratch[o + 2] = ex * p[0] + ey * p[1] + ez * p[2];
      }
      let dist = 0;
      for (let s = 0; s < layer.segments.length; s++) {
        const [i, j] = layer.segments[s];
        const o0 = i * 3, o1 = j * 3;
        const x0 = projScratch[o0], y0 = projScratch[o0 + 1], z0 = projScratch[o0 + 2];
        const x1 = projScratch[o1], y1 = projScratch[o1 + 1], z1 = projScratch[o1 + 2];
        const len = Math.hypot(x1 - x0, y1 - y0);
        pushSeg(x0, y0, z0, x1, y1, z1, dist, dist + len, r, g, b);
        dist += len;
      }
      if (layer.type !== 'curve') {
        const tip = (vLen - 1) * 3;
        const tx = projScratch[tip], ty = projScratch[tip + 1], tz = projScratch[tip + 2];
        if (layer.type === 'vector' && vLen >= 2) {
          const head = vectorArrow(projScratch[0], projScratch[1], tx, ty);
          if (head) {
            pushSeg(tx, ty, tz, head.left[0], head.left[1], tz, 0, 0, r, g, b);
            pushSeg(tx, ty, tz, head.right[0], head.right[1], tz, 0, 0, r, g, b);
          }
        }
        if (dotFloats + 8 > dotData.length) {
          const next = new Float32Array(dotData.length * 2);
          next.set(dotData);
          dotData = next;
        }
        dotData[dotFloats++] = tx; dotData[dotFloats++] = ty; dotData[dotFloats++] = tz;
        dotData[dotFloats++] = r; dotData[dotFloats++] = g; dotData[dotFloats++] = b;
        dotData[dotFloats++] = layer.type === 'point' ? 6 : 2;
        dotData[dotFloats++] = layer.type === 'point' ? 1 : 0;
      }
    }

    parseRgb(background, groundRgb, byteRgb);
    const aa = 0.5 / Math.max(1, dpr);
    const segCount = segFloats / 11;
    const dotCount = dotFloats / 8;
    gl.depthMask(false);

    if (segCount > 0) {
      gl.bindVertexArray(segVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, segBuf);
      gl.bufferData(gl.ARRAY_BUFFER, segData.subarray(0, segFloats), gl.DYNAMIC_DRAW);
      gl.useProgram(segProg);
      gl.uniform2f(segViewportLoc, width, height);
      gl.uniform1f(segAaLoc, aa);
      gl.uniform1f(segBiasLoc, -0.0008);
      gl.uniform3fv(segOverrideLoc, groundRgb);

      // Pass 1: visible segments solid. Pass 2: occluded segments dashed.
      for (let pass = 0; pass < 2; pass++) {
        gl.depthFunc(pass === 0 ? gl.LEQUAL : gl.GREATER);
        gl.uniform1f(segDashedLoc, pass);
        gl.uniform1f(segHalfLoc, 2.5);
        gl.uniform1f(segUseOverrideLoc, 1);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, segCount);
        gl.uniform1f(segHalfLoc, 1.5);
        gl.uniform1f(segUseOverrideLoc, 0);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, segCount);
      }
    }

    if (dotCount > 0) {
      gl.bindVertexArray(dotVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
      gl.bufferData(gl.ARRAY_BUFFER, dotData.subarray(0, dotFloats), gl.DYNAMIC_DRAW);
      gl.useProgram(dotProg);
      gl.uniform2f(dotViewportLoc, width, height);
      gl.uniform1f(dotAaLoc, aa);
      gl.uniform1f(dotBiasLoc, -0.0012);
      gl.uniform3fv(dotGroundLoc, groundRgb);
      gl.depthFunc(gl.LEQUAL);
      gl.uniform1f(dotHollowLoc, 0);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, dotCount);
      gl.depthFunc(gl.GREATER);
      gl.uniform1f(dotHollowLoc, 1);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, dotCount);
    }

    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
  }

  return {
    draw(plot: Scene3D, view: OrbitView, width: number, height: number, dpr: number, background: string) {
      if (disposed || gl.isContextLost() || width <= 0 || height <= 0 || dpr <= 0) return;
      if (plot !== current) setGeometry(plot);
      const w = Math.max(1, Math.min(maxW, Math.round(width * dpr)));
      const h = Math.max(1, Math.min(maxH, Math.round(height * dpr)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      if (triCount > 0) {
        const { right, up, eye, scale } = cameraFrame(view, width, height);
        const sx = (2 * scale) / width, sy = (2 * scale) / height, sz = -0.25;
        mvp[0] = right[0] * sx; mvp[1] = up[0] * sy; mvp[2] = eye[0] * sz; mvp[3] = 0;
        mvp[4] = right[1] * sx; mvp[5] = up[1] * sy; mvp[6] = eye[1] * sz; mvp[7] = 0;
        mvp[8] = right[2] * sx; mvp[9] = up[2] * sy; mvp[10] = eye[2] * sz; mvp[11] = 0;
        mvp[12] = 0; mvp[13] = 0; mvp[14] = 0; mvp[15] = 1;

        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1, 1);
        gl.useProgram(fillProg);
        gl.uniformMatrix4fv(fillMvpLoc, false, mvp);
        gl.bindVertexArray(fillVao);
        gl.drawElements(gl.TRIANGLES, triCount, idxType, 0);
        gl.disable(gl.POLYGON_OFFSET_FILL);

        if (edgeCount > 0) {
          gl.depthMask(false);
          gl.useProgram(wireProg);
          gl.uniformMatrix4fv(wireMvpLoc, false, mvp);
          // Premultiplied #0b1537 at alpha 0.4
          gl.uniform4f(wireColorLoc, (11 / 255) * 0.4, (21 / 255) * 0.4, (55 / 255) * 0.4, 0.4);
          gl.bindVertexArray(wireVao);
          gl.drawElements(gl.LINES, edgeCount, idxType, 0);
          gl.depthMask(true);
        }
      }

      if (hasPaths) drawPaths(plot, view, width, height, dpr, background);
      gl.bindVertexArray(null);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      gl.deleteVertexArray(fillVao);
      gl.deleteVertexArray(wireVao);
      gl.deleteVertexArray(segVao);
      gl.deleteVertexArray(dotVao);
      gl.deleteBuffer(posBuf);
      gl.deleteBuffer(colBuf);
      gl.deleteBuffer(triBuf);
      gl.deleteBuffer(edgeBuf);
      gl.deleteBuffer(segBuf);
      gl.deleteBuffer(dotBuf);
      gl.deleteProgram(fillProg);
      gl.deleteProgram(wireProg);
      gl.deleteProgram(segProg);
      gl.deleteProgram(dotProg);
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
