import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { evaluateDocument } from '../src/engine/document';
import { paletteFor } from '../src/ui/palettes';
import { sliderLine, stepSliderAnimation } from '../src/ui/slider';
import { composerError, composerState } from '../src/ui/composerline';
import { heldBack, typingState } from '../src/ui/linestate';
import { pickGraphSliders, buildGraphDrawables } from '../src/app/GraphPane';
import { Graph } from '../src/app/graph';
import { createPageApi } from '../src/app/pageapi';
import { workspaceChord, shortcutFor } from '../src/app/shortcuts';
import { RowCard } from '../src/app/RowCard';
import { blankBody } from '../src/ui/document';
import { makeExprRow, resolveAppearance, type WebDoc } from '../src/app/store';

const S = { deg: false, complex: false, sample: false, lineNames: true, percentOf: true };

function makeFakeGraph(width = 800, height = 600) {
  const noop = () => {};
  const ctx = {
    setTransform: noop,
    clearRect: noop,
    drawImage: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    stroke: noop,
    fill: noop,
    clip: noop,
    fillRect: noop,
    strokeRect: noop,
    setLineDash: noop,
    fillText: noop,
    strokeText: noop,
    measureText: (t: string) => ({ width: t.length * 7 }),
    createRadialGradient: () => ({ addColorStop: noop }),
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
  };
  const makeCanvas = () => ({
    width,
    height,
    style: {} as Record<string, string>,
    classList: { add: noop, remove: noop, toggle: noop },
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    addEventListener: noop,
    removeEventListener: noop,
    setPointerCapture: noop,
    toDataURL: () => 'data:image/png;base64,',
  });
  const fakeDoc = {
    createElement: (tag: string) => (tag === 'canvas' ? makeCanvas() : { style: {} }),
    documentElement: { classList: { contains: () => false } },
  };
  const fakeWin = {
    devicePixelRatio: 1,
    addEventListener: noop,
    removeEventListener: noop,
    getComputedStyle: () => ({ getPropertyValue: () => '#888888' }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    setTimeout: () => 0,
    clearTimeout: noop,
  };
  vi.stubGlobal('document', fakeDoc);
  vi.stubGlobal('window', fakeWin);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('getComputedStyle', fakeWin.getComputedStyle);
  vi.stubGlobal('requestAnimationFrame', fakeWin.requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', fakeWin.cancelAnimationFrame);

  const host = {
    clientWidth: width,
    clientHeight: height,
    appendChild: noop,
    removeChild: noop,
  } as unknown as HTMLElement;
  const g = new Graph(host, () => false);
  // Ensure dimensions are populated immediately.
  (g as unknown as { w: number; h: number }).w = width;
  (g as unknown as { w: number; h: number }).h = height;
  return g;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('src/app audit fixes (batch 1: graph, pageapi, shortcuts)', () => {
  it('pickGraphSliders shows only sliders used by drawn curves, plus any playing slider', () => {
    const rows = [
      makeExprRow('a = 1', 0),
      makeExprRow('b = 2', 1),
      makeExprRow('c = 3', 2),
      makeExprRow('d = 4', 3),
      makeExprRow('k = 5', 4),
      makeExprRow('y = k x', 5),
    ];
    const results = evaluateDocument(rows, S);
    const palette = paletteFor('modern', 'oled');
    expect(pickGraphSliders(rows, results, palette, null).map((s) => s.name)).toEqual(['k']);
    expect(pickGraphSliders(rows, results, palette, rows[0].id).map((s) => s.name)).toEqual(['k', 'a']);
  });

  it('Graph drops pinned labels when their curve changes', () => {
    const g = makeFakeGraph();
    const palette = paletteFor('modern', 'oled');
    const r1 = [makeExprRow('y = x^2 - 1', 0)];
    const res1 = evaluateDocument(r1, S);
    g.update({ items: buildGraphDrawables(r1, res1, palette, true), draggables: [], piTicks: false, degreeWaves: false, asymptotes: true, activeRowId: null, hoverRowId: null });
    // Pin the zero (1, 0) on row 0.
    const pins = (g as unknown as { pins: { x: number; y: number; kind?: string; color: string; rowId: string | null }[] }).pins;
    pins.push({ x: 1, y: 0, kind: 'zero', color: '#fff', rowId: r1[0].id });
    expect(pins).toHaveLength(1);

    // Updating the curve must drop the stale pin.
    const r2 = [{ ...r1[0], text: 'y = x^2 - 4' }];
    const res2 = evaluateDocument(r2, S);
    g.update({ items: buildGraphDrawables(r2, res2, palette, true), draggables: [], piTicks: false, degreeWaves: false, asymptotes: true, activeRowId: null, hoverRowId: null });
    expect((g as unknown as { pins: unknown[] }).pins).toHaveLength(0);
  });

  it('Graph sampleFy breaks across poles and step jumps (x = tan(y) and x = floor(y))', () => {
    const g = makeFakeGraph(1000, 700);
    const sampleFy = (g as unknown as { sampleFy: (f: (y: number) => number) => Float32Array[] }).sampleFy.bind(g);

    const tanRuns = sampleFy((y) => Math.tan(y));
    expect(tanRuns.length).toBeGreaterThan(3);
    for (const run of tanRuns) {
      for (let i = 2; i < run.length; i += 2) {
        const [a, b] = [run[i - 2], run[i]];
        expect(Math.min(a, b) < 0 && Math.max(a, b) > 1000).toBe(false);
      }
    }

    const floorRuns = sampleFy((y) => Math.floor(y));
    expect(floorRuns.length).toBeGreaterThan(8);
  });

  it('pageapi setSettings ignores invalid or undefined mode values instead of resetting to defaults', () => {
    let doc: WebDoc = {
      ...blankBody(makeExprRow('', 0)),
      ui: {},
      settings: { deg: false, complex: true, sample: true, lineNames: false, percentOf: false, working: false },
    };
    const api = createPageApi({
      doc: () => doc,
      setRows: () => {},
      setPrefs: (next) => { doc = next; },
      clear: () => {},
      graph: () => null,
    });
    api.setSettings({ deg: 'rad' as unknown as boolean });
    expect(api.settings().deg).toBe(false);
    api.setSettings({ deg: undefined });
    expect(api.settings().deg).toBe(false);
    api.setSettings({ complex: 'x' as unknown as boolean, percentOf: 1 as unknown as boolean, sample: null as unknown as boolean });
    expect(api.settings().complex).toBe(true);
    expect(api.settings().percentOf).toBe(false);
    expect(api.settings().sample).toBe(true);
    // Valid boolean values still apply.
    api.setSettings({ deg: true });
    expect(api.settings().deg).toBe(true);
  });

  it('workspaceChord matches Ctrl/Cmd shortcuts on non-Latin keyboard layouts while preserving Latin layouts', () => {
    const mk = (key: string, code: string, opts: { shiftKey?: boolean; altKey?: boolean } = {}) => ({
      defaultPrevented: false,
      isComposing: false,
      getModifierState: () => false,
      metaKey: false,
      ctrlKey: true,
      altKey: !!opts.altKey,
      shiftKey: !!opts.shiftKey,
      key,
      code,
    });
    expect(shortcutFor(workspaceChord(mk('я', 'KeyZ'))!)).toBe('undo');
    expect(shortcutFor(workspaceChord(mk('Я', 'KeyZ', { shiftKey: true }))!)).toBe('redo');
    expect(shortcutFor(workspaceChord(mk('л', 'KeyK'))!)).toBe('find');
    expect(shortcutFor(workspaceChord(mk('ы', 'KeyS'))!)).toBe('save');
    // Latin alternate layout (e.g. Dvorak where physical Slash is 'z') still follows e.key.
    expect(shortcutFor(workspaceChord(mk('z', 'Slash'))!)).toBe('undo');
  });
});

describe('src/app audit fixes (batch 2: sliders, composer, appearance, headings)', () => {
  it('sliderLine without digits preserves large slider stops and Play stops without rounding to 5 or 6 digits', () => {
    expect(sliderLine('a = 1250000', 'a', 1250001)).toBe('a = 1250001');
    expect(sliderLine('a = 1234567', 'a', 1234568)).toBe('a = 1234568');
    let pos = 2000000, dir: 1 | -1 = 1, val = 2000000;
    for (let k = 0; k < 20; k++) {
      const next = stepSliderAnimation(pos, { min: 2000000, max: 2000010, step: 1 }, dir, 0.05, 1);
      pos = next.position; dir = next.dir; val = next.value;
    }
    expect(val).toBeGreaterThan(2000000);
    expect(sliderLine('a = 2000000', 'a', val)).toBe(`a = ${val}`);
    expect(sliderLine('r = 6.5%', 'r', 7.25)).toBe('r = 7.25%');
  });

  it('resolveAppearance reports actual pureBlack and contrast for legacy theme values', () => {
    const ink = resolveAppearance({ theme: 'ink' }, false);
    expect(ink.pureBlack).toBe(false);
    expect(ink.contrast).toBe(false);

    const contrast = resolveAppearance({ theme: 'contrast' }, false);
    expect(contrast.contrast).toBe(true);

    const darkOnly = resolveAppearance({ mode: 'dark' }, false);
    expect(darkOnly.pureBlack).toBe(false);
  });

  it('composer error and state report errors once typing pauses and do not mark edited error lines ok', () => {
    const res1 = evaluateDocument([{ id: '0', kind: 'expr', text: '1/0' }], S)[0];
    const calm1 = heldBack(typingState('1/0', res1.error, { start: 3, end: 3 }, false));
    expect(calm1).toBe(false);
    expect(composerError('1/0', res1, { typing: false, calm: calm1 })?.short).toBe('÷ 0');
    expect(composerState('1/0', res1, { calm: calm1 })).toBe('err');

    const res2 = evaluateDocument([{ id: '0', kind: 'expr', text: '2 + + )' }], S)[0];
    const calm2 = heldBack(typingState('2 + + )', res2.error, { start: 7, end: 7 }, false));
    expect(calm2).toBe(false);
    expect(composerError('2 + + )', res2, { typing: false, calm: calm2 })).not.toBeNull();
    expect(composerState('2 + + )', res2, { calm: calm2 })).toBe('err');
  });

  it('RowCard heading renders data-row-id, Line options menu, and no invisible touch delete button', () => {
    const row = makeExprRow('# Budget', 0);
    const results = evaluateDocument([row], S);
    const noop = () => {};
    const baseProps = {
      row,
      tableScroll: new Map(),
      rows: [row],
      results,
      result: results[0],
      settings: { deg: false, complex: false, sample: false, lineNames: true, percentOf: true, working: false },
      display: { exact: false, percent: false, places: null },
      names: { vars: new Set<string>(), funcs: new Set<string>() },
      deps: [],
      isDark: true,
      isEditing: false,
      playing: false,
      playSpeed: 1,
      onEdit: noop,
      onUpdateExpr: noop,
      onUpdateRow: noop,
      onApplyFigureEdits: noop,
      onSliderDrag: noop,
      onNumberDragStart: noop,
      onNumberDrag: noop,
      onNumberDragEnd: noop,
      onNumberDragCancel: noop,
      onTogglePlay: noop,
      onCycleSpeed: noop,
      onDuplicate: noop,
      onInsertAbove: noop,
      onSpatial: noop,
      onFit: noop,
      onMove: noop,
      onDelete: noop,
      onHover: noop,
      onToast: noop,
    };

    const phoneHtml = renderToStaticMarkup(createElement(RowCard, { ...baseProps, inSheet: true }));
    expect(phoneHtml).toContain(`data-row-id="${row.id}"`);
    expect(phoneHtml).toContain('Line options');
    expect(phoneHtml).not.toContain('Delete heading');

    const deskHtml = renderToStaticMarkup(createElement(RowCard, { ...baseProps, inSheet: false }));
    expect(deskHtml).toContain(`data-row-id="${row.id}"`);
    expect(deskHtml).toContain('Line options');
    expect(deskHtml).toContain('pointer-events-none');
  });
});

describe('src/app audit fixes (batch 3: CSS focus rings, print colors, drop marker)', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/app.css'), 'utf8');

  it('phone glass buttons, keypad keys, Enter, and tabs draw focus rings with outline so box-shadow resets cannot hide them', () => {
    for (const sel of ['.ph-glass:focus-visible', '.ph-enter:focus-visible', '.ph-tab:focus-visible', '.ph-key:focus-visible']) {
      const m = css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
      expect(m, sel).not.toBeNull();
      expect(m![1]).toContain('outline:');
    }
  });

  it('print media query overrides dark-theme figure curve variables with light-theme colors', () => {
    const printBlock = css.slice(css.indexOf('@media print'));
    for (const token of ['--fig-coral', '--fig-violet', '--fig-c0', '--fig-c1', '--fig-c2', '--fig-c3', '--fig-c4', '--fig-c5', '--fig-c6', '--fig-c7']) {
      expect(printBlock).toContain(`${token}:`);
    }
    expect(printBlock).toContain('--fig-c7: #18181b');
  });

  it('row drop markers override glass-entered and high-contrast box-shadow resets', () => {
    expect(css).toContain('.glass[data-lg-entered][data-row-drop="before"]');
    expect(css).toContain(":root[data-contrast='true'] .glass[data-row-drop=\"before\"]");
    expect(css).toContain('.glass[data-lg-entered][data-row-drop="after"]');
    expect(css).toContain(":root[data-contrast='true'] .glass[data-row-drop=\"after\"]");
  });
});
