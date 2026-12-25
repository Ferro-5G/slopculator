import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyGlassEdits, GLASS_EDITS, glassChunkPart, type GlassChunkPart } from '../src/app/glass/edits';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const LG_DIST = join(ROOT, 'node_modules', '@moerat', 'liquid-glass', 'dist');

function loadInstalledGlassFiles(): Map<GlassChunkPart, { path: string; raw: string; transformed: string; matched: Set<RegExp> }> {
  const files = new Map<GlassChunkPart, { path: string; raw: string; transformed: string; matched: Set<RegExp> }>();
  const candidates = [
    join(LG_DIST, 'react.js'),
    ...readdirSync(join(LG_DIST, 'chunks')).map((name) => join(LG_DIST, 'chunks', name)),
  ];
  for (const fullPath of candidates) {
    const part = glassChunkPart(fullPath);
    if (!part) continue;
    const raw = readFileSync(fullPath, 'utf8');
    const { code: transformed, matched } = applyGlassEdits(part, raw);
    files.set(part, { path: fullPath, raw, transformed, matched });
  }
  return files;
}

describe('GLASS_EDITS against installed @moerat/liquid-glass chunks', () => {
  const files = loadInstalledGlassFiles();

  it('matches every GLASS_EDITS patch cleanly against the installed chunks', () => {
    expect([...files.keys()].sort()).toEqual(['capture', 'client', 'react', 'scene', 'styles']);
    const totalMatched = new Set<RegExp>();
    for (const entry of files.values()) {
      for (const regex of entry.matched) totalMatched.add(regex);
    }
    const missed = GLASS_EDITS.filter(([, find]) => !totalMatched.has(find)).map(([part, find]) => `${part}: ${find}`);
    expect(missed).toEqual([]);
    expect(totalMatched.size).toBe(GLASS_EDITS.length);
  });

  it('produces syntactically valid worker script inside the patched client chunk', () => {
    const client = files.get('client')!;
    // The worker source is embedded as a double-quoted JS string assigned to `var t = "..."` at the start of client-*.js.
    const workerStart = client.transformed.indexOf('var t = "');
    expect(workerStart).toBeGreaterThan(-1);
    const workerEnd = client.transformed.indexOf('", n = typeof self', workerStart);
    expect(workerEnd).toBeGreaterThan(workerStart);
    const workerSource = JSON.parse(client.transformed.slice(workerStart + 'var t = '.length, workerEnd + 1)) as string;
    // Compiling with `new Function` validates the worker script's JS syntax without executing it.
    expect(() => new Function(workerSource)).not.toThrow();
  });

  it('groups non-overlapping sibling cards into one layer while stacking overlapping overlays strictly higher', () => {
    const client = files.get('client')!;
    // Extract the exact patched layer-assignment loop from the worker source inside client-*.js.
    const levelLoopMatch = /let b=\[\];g\.forEach\(\(e,t\)=>\{[\s\S]*?\}\);/.exec(client.transformed);
    expect(levelLoopMatch).not.toBeNull();
    const hashLoopMatch = /for\(let t of g\)\{if\(t===e\)break;([^}]+)\}/.exec(client.transformed);
    expect(hashLoopMatch).not.toBeNull();

    type Plan = {
      surface: { id: number; rank: number; screen: { x: number; y: number; width: number; height: number } };
      footprint: [number, number, number, number];
      paint: [number, number, number, number];
      level: number;
      lo: number;
      hi: number;
    };

    const assignLevels = new Function('g', `${levelLoopMatch![0]} return b;`) as (g: Plan[]) => Plan[][];
    const v = (a: [number, number, number, number], b: [number, number, number, number]) =>
      a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const collectHashedLowerIds = new Function(
      'g', 'e', 'v',
      `const ids = []; const V = { pair(lo) { ids.push(lo); } }; for(let t of g){if(t===e)break;${hashLoopMatch![1]}} return ids;`,
    ) as (g: Plan[], e: Plan, overlap: typeof v) => number[];

    const makePlan = (id: number, rank: number, x: number, y: number, width: number, height: number): Plan => ({
      surface: { id, rank, screen: { x, y, width, height } },
      // Real shadow bleed (~58px) and frost reach (~70px) that overlap across a 12px gap.
      footprint: [x - 58, y - 58, x + width + 58, y + height + 58],
      paint: [x - 70, y - 70, x + width + 70, y + height + 70],
      level: 0,
      lo: id,
      hi: id,
    });

    // 1. 30 stacked .row-card siblings with a 12px gap share layer 0 (no O(N) cascade).
    const cards: Plan[] = Array.from({ length: 30 }, (_, i) => makePlan(i + 1, i + 1, 16, 60 + i * 72, 380, 60));
    const cardLayers = assignLevels(cards);
    expect(cardLayers).toHaveLength(1);
    expect(cards.every((c) => c.level === 0)).toBe(true);
    // Sibling cards on level 0 never invalidate each other's backdrop hash.
    expect(collectHashedLowerIds(cards, cards[5], v)).toEqual([]);

    // 2. Sibling header buttons with a 6px gap share the same layer.
    const headerButtons = [
      makePlan(101, 10, 16, 12, 120, 32),
      makePlan(102, 11, 142, 12, 80, 32),
      makePlan(103, 12, 228, 12, 96, 32),
    ];
    expect(assignLevels(headerButtons)).toHaveLength(1);

    // 3. Multi-tier stacking: cards (level 0) -> overlapping slider + floating header + row-actions (level 1) -> modal/menu over header & cards (level 2).
    const stacked: Plan[] = [
      makePlan(1, 1, 16, 40, 380, 72), // card 0 (under header)
      makePlan(2, 2, 16, 124, 380, 72), // card 1
      makePlan(3, 3, 16, 208, 380, 72), // card 2
      makePlan(10, 10, 40, 78, 320, 28), // slider inside card 0
      makePlan(11, 11, 240, 108, 140, 30), // .row-actions bar riding top edge of card 1 (overlaps card 0 and card 1)
      makePlan(12, 12, 16, 12, 420, 40), // floating header overlapping card 0
      makePlan(20, 20, 120, 24, 280, 240), // floating menu/dialog overlapping header, row-actions, slider, and cards
    ];
    const stackedLayers = assignLevels(stacked);
    expect(stackedLayers).toHaveLength(3);
    expect(stacked[0].level).toBe(0);
    expect(stacked[1].level).toBe(0);
    expect(stacked[2].level).toBe(0);
    expect(stacked[3].level).toBe(1);
    expect(stacked[4].level).toBe(1);
    expect(stacked[5].level).toBe(1);
    expect(stacked[6].level).toBe(2);

    // The modal at level 2 hashes strictly lower overlapping surfaces (level 0 cards and level 1 header/slider/actions).
    const modalDeps = collectHashedLowerIds(stacked, stacked[6], v);
    expect(modalDeps).toEqual([1, 2, 3, 10, 11, 12]);
  });

  it('gates meter.measure and meter.flush behind adaptive while preserving adaptive=true and default behavior', () => {
    const client = files.get('client')!;
    const scene = files.get('scene')!;

    // Scene computes and forwards adaptive in G.frame({...}).
    expect(scene.transformed).toContain('offscreen: y, adaptive: (() => { for (let s of O.values()) if (v(s)) return !0; return !1; })()');

    // Extract the exact patched statements from client-*.js and verify runtime behavior for false, true, and undefined.
    const adaptiveAssign = /render\(e\)\{(this\.adaptive=e\.adaptive!==!1;)/.exec(client.transformed)?.[1];
    const measureStmt = /(if\(this\.adaptive\)for\(let\{plan:r,backdrop:i\}of t\)\{[^}]+\})/.exec(client.transformed)?.[1];
    const flushExpr = /(this\.adaptive&&n\.meter\.flush\(\))/.exec(client.transformed)?.[1];
    expect(adaptiveAssign).toBeTruthy();
    expect(measureStmt).toBeTruthy();
    expect(flushExpr).toBeTruthy();

    const run = new Function(
      'frameArg', 'jobs', 'meter',
      `const gpu = { meter }, h = () => false, Re = () => [0, 0, 10, 10];
       const ctx = { adaptive: true };
       (function(e) { ${adaptiveAssign} }).call(ctx, frameArg);
       (function(e, t, n) { ${measureStmt} }).call(ctx, gpu, jobs, {});
       (function(n) { ${flushExpr}; }).call(ctx, gpu);
       return ctx.adaptive;`,
    ) as (frameArg: { adaptive?: boolean }, jobs: Array<{ plan: { surface: { id: number } }; backdrop: { texture: string } }>, meter: { measure: () => void; flush: () => void }) => boolean;

    const jobs = [{ plan: { surface: { id: 1 } }, backdrop: { texture: 'tex' } }];
    for (const [adaptive, expectedCalls] of [[false, 0], [true, 1], [undefined, 1]] as const) {
      let measured = 0;
      let flushed = 0;
      const result = run(adaptive === undefined ? {} : { adaptive }, jobs, {
        measure: () => { measured++; },
        flush: () => { flushed++; },
      });
      expect(result).toBe(expectedCalls === 1);
      expect(measured).toBe(expectedCalls);
      expect(flushed).toBe(expectedCalls);
    }
  });

  it('keeps captureRoot=null bypass in react, pre-ready pacer park in scene, and visibility guard in capture', () => {
    const react = files.get('react')!;
    const scene = files.get('scene')!;
    const capture = files.get('capture')!;

    expect(react.transformed).toContain('if (!p || e === null) return;');
    expect(scene.transformed).toContain('if (e.inFlight() === Infinity) { h = !1; S(); return; }');
    expect(capture.transformed).toContain('if (document.visibilityState !== "visible") { stale = !0; return; }');
    expect(capture.transformed).toContain('document.addEventListener("visibilitychange", vis)');
    expect(capture.transformed).toContain('document.removeEventListener("visibilitychange", vis)');
  });
});
