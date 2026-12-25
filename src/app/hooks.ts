import { flushSync } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { TYPING_PAUSE_MS } from '../ui/text';

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** The print dialog can snapshot the DOM as soon as beforeprint returns. */
export function usePrintMode(): boolean {
  const [printing, setPrinting] = useState(() => window.matchMedia('print').matches);
  useLayoutEffect(() => {
    const media = window.matchMedia('print');
    const sync = () => setPrinting(media.matches);
    const before = () => flushSync(() => setPrinting(true));
    const after = () => flushSync(sync);
    media.addEventListener('change', sync);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      media.removeEventListener('change', sync);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}

function readWindowWidth(): number {
  return typeof window === 'undefined' ? 0 : window.innerWidth;
}

let cachedWindowWidth: number | null = null;
const widthListeners = new Set<() => void>();

const handleWindowResize = () => {
  const next = readWindowWidth();
  if (next !== cachedWindowWidth) {
    cachedWindowWidth = next;
    for (const notify of widthListeners) notify();
  }
};

const subscribeWindowWidth = (changed: () => void) => {
  if (widthListeners.size === 0 && typeof window !== 'undefined') {
    window.addEventListener('resize', handleWindowResize);
  }
  widthListeners.add(changed);
  return () => {
    widthListeners.delete(changed);
    if (widthListeners.size === 0) {
      if (typeof window !== 'undefined') window.removeEventListener('resize', handleWindowResize);
      cachedWindowWidth = null;
    }
  };
};

const getWindowWidth = (): number => {
  if (cachedWindowWidth === null) cachedWindowWidth = readWindowWidth();
  return cachedWindowWidth;
};

export const windowWidthStore = {
  subscribe: subscribeWindowWidth,
  getSnapshot: getWindowWidth,
};

export function useWindowWidth(): number {
  return useSyncExternalStore(subscribeWindowWidth, getWindowWidth);
}

function readKeyboardInset(): number {
  if (typeof window === 'undefined') return 0;
  const view = window.visualViewport;
  // A pinch-zoom shrinks the visual viewport too, and is not a keyboard.
  if (!view || view.scale > 1.01) return 0;
  const covered = Math.round(window.innerHeight - view.height - view.offsetTop);
  return covered > 80 ? covered : 0;
}

let cachedKeyboardInset: number | null = null;
const viewportListeners = new Set<() => void>();
let attachedViewport: VisualViewport | null = null;

const handleViewportChange = () => {
  const next = readKeyboardInset();
  if (next !== cachedKeyboardInset) {
    cachedKeyboardInset = next;
    for (const notify of viewportListeners) notify();
  }
};

const subscribeKeyboardInset = (changed: () => void) => {
  if (viewportListeners.size === 0 && typeof window !== 'undefined') {
    const view = window.visualViewport ?? null;
    attachedViewport = view;
    if (view) {
      view.addEventListener('resize', handleViewportChange);
      view.addEventListener('scroll', handleViewportChange);
    }
    window.addEventListener('resize', handleViewportChange);
  }
  viewportListeners.add(changed);
  return () => {
    viewportListeners.delete(changed);
    if (viewportListeners.size === 0) {
      if (attachedViewport) {
        attachedViewport.removeEventListener('resize', handleViewportChange);
        attachedViewport.removeEventListener('scroll', handleViewportChange);
        attachedViewport = null;
      }
      if (typeof window !== 'undefined') window.removeEventListener('resize', handleViewportChange);
      cachedKeyboardInset = null;
    }
  };
};

const getKeyboardInset = (): number => {
  if (cachedKeyboardInset === null) cachedKeyboardInset = readKeyboardInset();
  return cachedKeyboardInset;
};

export const keyboardInsetStore = {
  subscribe: subscribeKeyboardInset,
  getSnapshot: getKeyboardInset,
};

/**
 * How much of the window's foot an on-screen keyboard covers, in px. iOS lays its keyboard over the page without
 * resizing it, so what is pinned to the bottom has to lift by this; Android resizes the page itself and reports 0.
 */
export function useKeyboardInset(): number {
  return useSyncExternalStore(subscribeKeyboardInset, getKeyboardInset);
}

export interface Autosave {
  /** Whether a change is waiting to be saved. */
  pending: () => boolean;
  /** Saves a waiting change now. */
  flush: () => void;
  /** Something else has been saved over this. It's saved again when the page closes, so a reload brings it back. */
  owe: () => void;
  /** Pauses scheduled saves while a slider/figure drag or Play animation is active. */
  pause: () => void;
  /** Resumes saving and flushes immediately if anything changed while paused. */
  resume: () => void;
}

/**
 * Saves `value` once it has stopped changing for `delayMs`, and at once when the page is hidden or closed, which is
 * the last moment a phone's browser gives.
 */
export function useAutosave<T>(value: T, save: (value: T) => void, delayMs: number): Autosave {
  const latest = useRef(value);
  const saver = useRef(save);
  saver.current = save;
  const timer = useRef<number | null>(null);
  const dirty = useRef(false);
  const paused = useRef(false);
  const owed = useRef(false);

  const run = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    dirty.current = false;
    owed.current = false;
    saver.current(latest.current);
  }, []);
  const flush = useCallback(() => { if (timer.current !== null || dirty.current) run(); }, [run]);
  const pause = useCallback(() => {
    paused.current = true;
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  const resume = useCallback(() => {
    if (!paused.current) return;
    paused.current = false;
    if (dirty.current) run();
  }, [run]);

  useEffect(() => {
    latest.current = value;
    dirty.current = true;
    if (timer.current !== null) window.clearTimeout(timer.current);
    // A slider drag or Play changes the sheet every frame. Writing each frame to storage would stall the drag and send
    // every other open tab a storage event per frame, so the write waits for the changes to pause.
    timer.current = paused.current ? null : window.setTimeout(run, delayMs);
  }, [value, delayMs, run]);

  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    const onClose = () => { if (timer.current !== null || dirty.current || owed.current) run(); };
    window.addEventListener('pagehide', onClose);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', onClose);
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, [flush, run]);

  return useRef<Autosave>({
    pending: () => timer.current !== null || (paused.current && dirty.current),
    flush,
    owe: () => { owed.current = true; },
    pause,
    resume,
  }).current;
}

/** True while a line is actively changing, until typing pauses for TYPING_PAUSE_MS (matches mobile/src/lib/lines.ts). */
export function useTyping(id: string | null, text: string): boolean {
  const [settled, setSettled] = useState({ id, text });
  // Waits for a real typing pause before surfacing live syntax/eval errors in the composer.
  useEffect(() => {
    const t = window.setTimeout(() => setSettled({ id, text }), TYPING_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [id, text]);
  return settled.id === id && settled.text !== text;
}
