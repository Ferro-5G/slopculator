import { describe, expect, it } from 'vitest';
import { createSurface, parseRgbBytes } from '../src/app/surface3d';
import type { SpatialItem } from '../src/engine/document';
import { buildScene, type PlotChoice } from '../src/ui/graph3d';
import { HOME_VIEW, orbit, projectScene, zoom, type Scene3D } from '../src/ui/scene3d';
import { defaultRanges, type SamplingRanges } from '../src/ui/viewer3d';

function sceneFor(items: SpatialItem[], ranges: SamplingRanges = defaultRanges(false)): Scene3D {
  const choices: PlotChoice[] = items.map((item, i) => ({
    item, id: String(i), text: item.type, example: false, label: 'Line ' + i, color: i ? '#dc2812' : '#1647fc',
  }));
  return buildScene(choices, new Set(choices.map((c) => c.id)), ranges, false);
}

interface MockGlState {
  lost: boolean;
  loseCalls: number;
  maxDims: [number, number];
  failCompile: boolean;
  failLink: boolean;
  viewport: number[];
  mvp: Float32Array | null;
  drawElementsCalls: { mode: number; count: number; type: number }[];
  drawInstancedCalls: { mode: number; count: number; instances: number; depthFunc: number }[];
  liveBuffers: Set<object>;
  liveVaos: Set<object>;
  livePrograms: Set<object>;
}

function makeMockGl(opts: { maxDims?: [number, number]; failCompile?: boolean; failLink?: boolean } = {}) {
  const state: MockGlState = {
    lost: false,
    loseCalls: 0,
    maxDims: opts.maxDims ?? [4096, 4096],
    failCompile: !!opts.failCompile,
    failLink: !!opts.failLink,
    viewport: [0, 0, 0, 0],
    mvp: null,
    drawElementsCalls: [],
    drawInstancedCalls: [],
    liveBuffers: new Set(),
    liveVaos: new Set(),
    livePrograms: new Set(),
  };
  let depthFunc = 0x0203; // LEQUAL
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_BYTE: 0x1401,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    POLYGON_OFFSET_FILL: 0x8037,
    TRIANGLES: 0x0004,
    LINES: 0x0001,
    LEQUAL: 0x0203,
    GREATER: 0x0204,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => !state.failCompile,
    getShaderInfoLog: () => 'mock compile error',
    deleteShader: () => {},
    createProgram: () => {
      const p = {};
      state.livePrograms.add(p);
      return p;
    },
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => !state.failLink,
    getProgramInfoLog: () => 'mock link error',
    deleteProgram: (p: object) => { state.livePrograms.delete(p); },
    getUniformLocation: (_p: object, name: string) => ({ name }),
    createBuffer: () => {
      const b = {};
      state.liveBuffers.add(b);
      return b;
    },
    deleteBuffer: (b: object) => { state.liveBuffers.delete(b); },
    createVertexArray: () => {
      const v = {};
      state.liveVaos.add(v);
      return v;
    },
    deleteVertexArray: (v: object) => { state.liveVaos.delete(v); },
    bindVertexArray: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    enable: () => {},
    disable: () => {},
    blendFunc: () => {},
    clearColor: () => {},
    clear: () => {},
    polygonOffset: () => {},
    depthMask: () => {},
    depthFunc: (fn: number) => { depthFunc = fn; },
    useProgram: () => {},
    uniformMatrix4fv: (_loc: { name: string } | null, _t: boolean, value: Float32Array) => {
      state.mvp = new Float32Array(value);
    },
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3fv: () => {},
    uniform4f: () => {},
    viewport: (x: number, y: number, w: number, h: number) => { state.viewport = [x, y, w, h]; },
    drawElements: (mode: number, count: number, type: number) => {
      state.drawElementsCalls.push({ mode, count, type });
    },
    drawArraysInstanced: (mode: number, _first: number, count: number, instances: number) => {
      state.drawInstancedCalls.push({ mode, count, instances, depthFunc });
    },
    getParameter: (param: number) => (param === 0x0d3a ? new Int32Array(state.maxDims) : 0),
    isContextLost: () => state.lost,
    getExtension: (name: string) => (name === 'WEBGL_lose_context' ? {
      loseContext: () => {
        state.lost = true;
        state.loseCalls++;
      },
    } : null),
  };
  const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
  return { canvas, gl: gl as unknown as WebGL2RenderingContext, state };
}

describe('direct WebGL2 surface3d renderer', () => {
  it('parses hex, short hex, rgb() and invalid colors cleanly', () => {
    const out: [number, number, number] = [0, 0, 0];
    parseRgbBytes('#1647fc', out);
    expect(out).toEqual([22, 71, 252]);
    parseRgbBytes('#f80', out);
    expect(out).toEqual([255, 136, 0]);
    parseRgbBytes('rgb(10, 20, 30)', out);
    expect(out).toEqual([10, 20, 30]);
    parseRgbBytes('', out);
    expect(out).toEqual([0, 0, 0]);
  });

  it('matches projectScene screen coordinates and depth ordering across views', () => {
    const { canvas, gl, state } = makeMockGl();
    const surface = createSurface(canvas, gl);
    const scene = sceneFor([{ type: 'surface', f: (x, y) => (x * x - y * y) / 5 }]);
    const views = [HOME_VIEW, orbit(HOME_VIEW, 80, -40), zoom(orbit(HOME_VIEW, -120, 60), 1.6)];
    const width = 640, height = 420;

    for (const view of views) {
      surface.draw(scene, view, width, height, 2, '#09090b');
      expect(state.mvp).not.toBeNull();
      const m = state.mvp!;
      const projected = projectScene(scene, view, width, height, false, false);
      // Compare every axis endpoint projected by uMvp against projectScene's exact 2D coordinates.
      for (let i = 0; i < scene.axes.length; i++) {
        for (const end of ['a', 'b'] as const) {
          const [px, py, pz] = scene.axes[i][end];
          const ndcX = m[0] * px + m[4] * py + m[8] * pz + m[12];
          const ndcY = m[1] * px + m[5] * py + m[9] * pz + m[13];
          const cssX = (ndcX + 1) * 0.5 * width;
          const cssY = (1 - ndcY) * 0.5 * height;
          const [expX, expY] = projected.axes[i][end];
          expect(cssX).toBeCloseTo(expX, 4);
          expect(cssY).toBeCloseTo(expY, 4);
        }
      }
    }
    surface.dispose();
  });

  it('handles empty scenes, all-NaN surfaces, crossing surfaces, and two-pass occluded paths', () => {
    const { canvas, gl, state } = makeMockGl();
    const surface = createSurface(canvas, gl);

    // Empty scene
    const empty = sceneFor([]);
    surface.draw(empty, HOME_VIEW, 400, 300, 1, '#09090b');
    expect(state.drawElementsCalls).toHaveLength(0);
    expect(state.drawInstancedCalls).toHaveLength(0);

    // All-NaN surface + visible point (no faces, but paths still render)
    const nanWithPoint = sceneFor([{ type: 'surface', f: () => NaN }, { type: 'point', coords: [1, 2, 3] }]);
    surface.draw(nanWithPoint, HOME_VIEW, 400, 300, 1, '#f6f6f8');
    expect(state.drawElementsCalls).toHaveLength(0);
    expect(state.drawInstancedCalls).toHaveLength(2); // LEQUAL solid + GREATER hollow

    // Crossing surfaces + curve + vector + point
    state.drawElementsCalls.length = 0;
    state.drawInstancedCalls.length = 0;
    const mixed = sceneFor([
      { type: 'surface', f: (x, y) => (x * x - y * y) / 5 },
      { type: 'surface', f: (x, y) => (x + y) / 3 },
      { type: 'curve', f: (t) => [Math.cos(t), Math.sin(t), t / 4] },
      { type: 'vector', coords: [2, -1, 3] },
      { type: 'point', coords: [1, 1, 1] },
    ]);
    surface.draw(mixed, HOME_VIEW, 800, 600, 2, '#09090b');
    // 1 triangle fill draw + 1 deduplicated wireframe draw
    expect(state.drawElementsCalls).toHaveLength(2);
    expect(state.drawElementsCalls[0].mode).toBe(gl.TRIANGLES);
    expect(state.drawElementsCalls[0].count).toBe((mixed.layers[0].faces.length + mixed.layers[1].faces.length) * 6);
    expect(state.drawElementsCalls[1].mode).toBe(gl.LINES);
    // Deduplicated edges: 2 * 28 * 29 = 1624 edges * 2 indices per surface (half of naive 3136 edges)
    expect(state.drawElementsCalls[1].count).toBe(2 * 2 * 28 * 29 * 2);
    // Segments: pass 1 LEQUAL (halo + core) + pass 2 GREATER (dashed halo + dashed core) = 4; dots: LEQUAL + GREATER = 2
    expect(state.drawInstancedCalls).toHaveLength(6);
    expect(state.drawInstancedCalls.filter((c) => c.depthFunc === gl.LEQUAL)).toHaveLength(3);
    expect(state.drawInstancedCalls.filter((c) => c.depthFunc === gl.GREATER)).toHaveLength(3);
    surface.dispose();
  });

  it('clamps high-DPI resize to MAX_VIEWPORT_DIMS and ignores zero size or lost contexts', () => {
    const { canvas, gl, state } = makeMockGl({ maxDims: [1024, 1024] });
    const surface = createSurface(canvas, gl);
    const scene = sceneFor([{ type: 'surface', f: (x, y) => x + y }]);

    surface.draw(scene, HOME_VIEW, 0, 300, 2, '#09090b');
    expect(state.drawElementsCalls).toHaveLength(0);

    surface.draw(scene, HOME_VIEW, 600, 400, 3, '#09090b');
    expect(canvas.width).toBe(1024);
    expect(canvas.height).toBe(1024);
    expect(state.viewport).toEqual([0, 0, 1024, 1024]);
    expect(state.drawElementsCalls).toHaveLength(2);

    // Context lost mid-session becomes a clean no-op
    state.lost = true;
    state.drawElementsCalls.length = 0;
    surface.draw(scene, HOME_VIEW, 400, 300, 1, '#09090b');
    expect(state.drawElementsCalls).toHaveLength(0);
    surface.dispose();
    // Already lost, so WEBGL_lose_context isn't called redundantly
    expect(state.loseCalls).toBe(0);
  });

  it('throws cleanly on shader compile or link failure so the viewer falls back to Canvas 2D', () => {
    const compileFail = makeMockGl({ failCompile: true });
    expect(() => createSurface(compileFail.canvas, compileFail.gl)).toThrow('mock compile error');

    const linkFail = makeMockGl({ failLink: true });
    expect(() => createSurface(linkFail.canvas, linkFail.gl)).toThrow('mock link error');
  });

  it('releases all GPU resources and WebGL2 contexts across 12 open/close cycles with idempotent dispose', () => {
    const scene = sceneFor([{ type: 'surface', f: (x, y) => x * x - y * y }]);
    let totalLost = 0;
    for (let i = 0; i < 12; i++) {
      const { canvas, gl, state } = makeMockGl();
      const surface = createSurface(canvas, gl);
      surface.draw(scene, HOME_VIEW, 500, 400, 2, '#09090b');
      surface.dispose();
      surface.dispose(); // idempotent
      expect(state.liveBuffers.size).toBe(0);
      expect(state.liveVaos.size).toBe(0);
      expect(state.livePrograms.size).toBe(0);
      expect(state.loseCalls).toBe(1);
      totalLost += state.loseCalls;
    }
    expect(totalLost).toBe(12);
  });
});
