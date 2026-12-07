import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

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

const onResize = (changed: () => void) => {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
};

/** The window's height, kept current through rotation and the on-screen keyboard. */
export function useWindowHeight(): number {
  return useSyncExternalStore(onResize, () => window.innerHeight);
}

export interface Autosave {
  /** Whether a change is waiting to be saved. */
  pending: () => boolean;
  /** Saves a waiting change now. */
  flush: () => void;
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

  const flush = useCallback(() => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
    saver.current(latest.current);
  }, []);

  useEffect(() => {
    latest.current = value;
    if (timer.current !== null) window.clearTimeout(timer.current);
    // A slider drag or Play changes the sheet every frame. Writing each frame to storage would stall the drag and send
    // every other open tab a storage event per frame, so the write waits for the changes to pause.
    timer.current = window.setTimeout(() => {
      timer.current = null;
      saver.current(latest.current);
    }, delayMs);
  }, [value, delayMs]);

  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, [flush]);

  return useRef<Autosave>({ pending: () => timer.current !== null, flush }).current;
}
