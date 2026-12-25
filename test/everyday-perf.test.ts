import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyboardInsetStore, windowWidthStore } from '../src/app/hooks';

type Handler = () => void;

function makeEmitter() {
  const map = new Map<string, Set<Handler>>();
  return {
    addEventListener(type: string, fn: Handler) {
      let set = map.get(type);
      if (!set) { set = new Set(); map.set(type, set); }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Handler) {
      map.get(type)?.delete(fn);
    },
    emit(type: string) {
      for (const fn of [...(map.get(type) ?? [])]) fn();
    },
    listenerCount(type: string) {
      return map.get(type)?.size ?? 0;
    },
  };
}

describe('viewport hook snapshot caching', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('caches window.innerWidth across repeated getSnapshot calls and refreshes on resize', () => {
    const winEmitter = makeEmitter();
    let width = 1280;
    let reads = 0;
    const fakeWindow = {
      ...winEmitter,
      get innerWidth() { reads++; return width; },
    };
    (globalThis as { window?: unknown }).window = fakeWindow;

    const onChange = vi.fn();
    const unsub = windowWidthStore.subscribe(onChange);
    try {
      expect(windowWidthStore.getSnapshot()).toBe(1280);
      for (let i = 0; i < 20; i++) expect(windowWidthStore.getSnapshot()).toBe(1280);
      expect(reads).toBe(1);

      // No-op resize should not notify listeners.
      winEmitter.emit('resize');
      expect(onChange).toHaveBeenCalledTimes(0);

      // Real resize updates cache and notifies once.
      width = 800;
      winEmitter.emit('resize');
      expect(onChange).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 20; i++) expect(windowWidthStore.getSnapshot()).toBe(800);
      expect(reads).toBe(3); // 1 initial + 2 resize reads
    } finally {
      unsub();
    }
    expect(winEmitter.listenerCount('resize')).toBe(0);

    // After last unsubscribe, next read lazily re-initializes from current window width.
    width = 1440;
    const unsub2 = windowWidthStore.subscribe(vi.fn());
    try {
      expect(windowWidthStore.getSnapshot()).toBe(1440);
    } finally {
      unsub2();
    }
  });

  it('caches visualViewport keyboard inset across renders and updates on resize/scroll', () => {
    const winEmitter = makeEmitter();
    const vvEmitter = makeEmitter();
    let innerHeight = 844;
    let vvHeight = 844;
    let vvOffsetTop = 0;
    let vvScale = 1;
    let heightReads = 0;
    const fakeVisualViewport = {
      ...vvEmitter,
      get height() { heightReads++; return vvHeight; },
      get offsetTop() { return vvOffsetTop; },
      get scale() { return vvScale; },
    };
    const fakeWindow = {
      ...winEmitter,
      get innerHeight() { return innerHeight; },
      visualViewport: fakeVisualViewport,
    };
    (globalThis as { window?: unknown }).window = fakeWindow;

    const onChange = vi.fn();
    const unsub = keyboardInsetStore.subscribe(onChange);
    try {
      expect(keyboardInsetStore.getSnapshot()).toBe(0);
      for (let i = 0; i < 20; i++) expect(keyboardInsetStore.getSnapshot()).toBe(0);
      expect(heightReads).toBe(1);

      // On-screen keyboard covers 300px.
      vvHeight = 544;
      vvEmitter.emit('resize');
      expect(onChange).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 20; i++) expect(keyboardInsetStore.getSnapshot()).toBe(300);
      expect(heightReads).toBe(2);

      // Pinch zoom is not treated as a keyboard.
      vvScale = 1.5;
      vvEmitter.emit('resize');
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(keyboardInsetStore.getSnapshot()).toBe(0);

      // Zoom back and close keyboard via scroll/resize.
      vvScale = 1;
      vvHeight = 844;
      vvOffsetTop = 0;
      vvEmitter.emit('scroll');
      expect(keyboardInsetStore.getSnapshot()).toBe(0);
    } finally {
      unsub();
    }
    expect(vvEmitter.listenerCount('resize')).toBe(0);
    expect(vvEmitter.listenerCount('scroll')).toBe(0);
    expect(winEmitter.listenerCount('resize')).toBe(0);
  });
});

describe('everyday CSS perf guards', () => {
  const appCss = readFileSync(resolve('src/app/app.css'), 'utf8');

  it('avoids global :root:has() and row-level :has() recalc bombs and isolates .row-card layout/style', () => {
    expect(appCss).not.toContain(':root:has(');
    expect(appCss).not.toMatch(/\.row-(?:card|main|actions)[^{]*:has\(/);
    expect(appCss).toMatch(/\.row-card\s*\{\s*contain:\s*layout style;/);
  });

  it('scopes --ph-deck-tint transition off .ph onto .ph-air and .ph-dock', () => {
    const phBlock = /\.ph\s*\{[^}]*\}/.exec(appCss)?.[0] ?? '';
    expect(phBlock).not.toContain('--ph-deck-tint');
    expect(appCss).toMatch(/\.ph-air,\s*\.ph-dock\s*\{[^}]*--ph-deck-tint/);
  });
});
