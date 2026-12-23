import { flushSync } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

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

const onResize = (changed: () => void) => {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
};

export function useWindowWidth(): number {
  return useSyncExternalStore(onResize, () => window.innerWidth);
}

const onViewport = (changed: () => void) => {
  const view = window.visualViewport;
  if (!view) return () => {};
  view.addEventListener('resize', changed);
  view.addEventListener('scroll', changed);
  return () => {
    view.removeEventListener('resize', changed);
    view.removeEventListener('scroll', changed);
  };
};

/**
 * How much of the window's foot an on-screen keyboard covers, in px. iOS lays its keyboard over the page without
 * resizing it, so what is pinned to the bottom has to lift by this; Android resizes the page itself and reports 0.
 */
export function useKeyboardInset(): number {
  return useSyncExternalStore(onViewport, () => {
    const view = window.visualViewport;
    // A pinch-zoom shrinks the visual viewport too, and is not a keyboard.
    if (!view || view.scale > 1.01) return 0;
    const covered = Math.round(window.innerHeight - view.height - view.offsetTop);
    return covered > 80 ? covered : 0;
  });
}

export interface Autosave {
  /** Whether a change is waiting to be saved. */
  pending: () => boolean;
  /** Saves a waiting change now. */
  flush: () => void;
  /** Something else has been saved over this. It's saved again when the page closes, so a reload brings it back. */
  owe: () => void;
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
  const owed = useRef(false);

  const run = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    owed.current = false;
    saver.current(latest.current);
  }, []);
  const flush = useCallback(() => { if (timer.current !== null) run(); }, [run]);

  useEffect(() => {
    latest.current = value;
    if (timer.current !== null) window.clearTimeout(timer.current);
    // A slider drag or Play changes the sheet every frame. Writing each frame to storage would stall the drag and send
    // every other open tab a storage event per frame, so the write waits for the changes to pause.
    timer.current = window.setTimeout(run, delayMs);
  }, [value, delayMs, run]);

  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    const onClose = () => { if (timer.current !== null || owed.current) run(); };
    window.addEventListener('pagehide', onClose);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', onClose);
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, [flush, run]);

  return useRef<Autosave>({ pending: () => timer.current !== null, flush, owe: () => { owed.current = true; } }).current;
}
