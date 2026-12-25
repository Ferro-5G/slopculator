// Draws every pane of glass with @moerat/liquid-glass: one WebGL renderer, in a worker, that repaints the page and bends
// it through each pane. Native library components (GlassButton, GlassToolbar, GlassSegmented, GlassMenu, GlassSlider,
// GlassSwitch, GlassGroup, GlassSurface) register themselves; plain .glass/.glass-thick panels are wired by Panes.
import { GlassScene, useGlassScene } from '@moerat/liquid-glass/react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { focusedPlace, liveControl, type Place } from '../focus';
import { useMediaQuery } from '../hooks';

let softwareWebGlCache: boolean | undefined;

/** Software WebGL renderers (SwiftShader, llvmpipe, etc.) stall for seconds on glass shaders; fall back to CSS glass. */
function isSoftwareWebGL(): boolean {
  if (softwareWebGlCache !== undefined) return softwareWebGlCache;
  if (typeof HTMLCanvasElement === 'undefined' || !('transferControlToOffscreen' in HTMLCanvasElement.prototype)) {
    return (softwareWebGlCache = false);
  }
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    const gl = canvas.getContext('webgl') as WebGLRenderingContext | null;
    if (!gl) return (softwareWebGlCache = false);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    softwareWebGlCache = /SwiftShader|llvmpipe|Software/i.test(renderer);
  } catch {
    softwareWebGlCache = false;
  }
  return softwareWebGlCache;
}

/** The library's own controls and surfaces register themselves. */
const PANES = ':is(.glass, .glass-thick):not([data-lg-own], [data-lg-segmented], [data-lg-button], [data-lg-toolbar], [data-lg-menu-popup], [data-lg-group])';
/** Row cards are culled when far outside the viewport so large sheets only allocate surfaces near the screen. */
const ROW_PANE = 'article[data-row-id]';
/** Vertical sheet scrollers whose rapid scroll defers new row-card surface attachments until scroll pauses. */
const SHEET_SCROLLER = '.print-flow, .ph-canvas';
/** Keep recently attached row surfaces warm up to this cap so scrolling back up reuses them without re-capturing. */
const MAX_WARM_ROWS = 48;
/** Pace deferred row-card attachments after scroll settles so main-thread capture never spikes. */
const ATTACH_BATCH = 4;
/** Treat scrolling as settled once no sheet scroll event arrives for this long. */
const SCROLL_SETTLE_MS = 150;
/** The page's own canvases. The library can't see one being redrawn, so each is fed to it (paced.ts says when). */
const PICTURES = 'canvas:not([data-lg-canvas], [data-lg-ignore])';
/** Small controls are clear glass. The bars of a line's actions are not: they lie over other lines, whose text would show through. */
const CLEAR_CONTROLS = 'button.glass, [role="radiogroup"].glass, .composer-option';

/** High Contrast and Reduce Transparency want solid panes, which glass.css paints by itself. */
export const useSolidGlass = (contrast: boolean) => useMediaQuery('(prefers-reduced-transparency: reduce)') || contrast;

/** Whether WebGL glass controls (sliders, switches, glass buttons, toolbars, menus) and glass motion are active. */
const GlassControlsContext = createContext({ glass: true, motion: true });
export const useGlassControls = () => useContext(GlassControlsContext);

function Panes() {
  const scene = useGlassScene();
  useEffect(() => {
    if (!scene) return;
    const drawn = new Map<Element, () => void>();
    const watched = new Set<Element>();
    const inRange = new Set<Element>();
    const pending = new Set<Element>();
    const canIdle = typeof requestIdleCallback === 'function';
    let scrolling = false;
    let settleTimer = 0;
    let idleHandle = 0;
    let disposed = false;

    const mount = (el: Element) => {
      if (drawn.has(el)) return;
      if (el instanceof HTMLCanvasElement) drawn.set(el, scene.addSource(el));
      else if (el instanceof HTMLElement) {
        const thick = el.matches('.glass-thick');
        const clearControl = !thick && el.matches(CLEAR_CONTROLS);
        const pane = scene.addSurface(el, {
          material: clearControl ? 'clear' : 'regular',
          floating: thick,
          tint: 'var(--glass-tint)',
        });
        drawn.set(el, () => pane.remove());
      }
    };
    const unmount = (el: Element) => {
      pending.delete(el);
      const stop = drawn.get(el);
      if (!stop) return;
      stop();
      drawn.delete(el);
    };
    const evictCold = () => {
      if (drawn.size <= MAX_WARM_ROWS) return;
      for (const el of drawn.keys()) {
        if (drawn.size <= MAX_WARM_ROWS) break;
        if (!inRange.has(el) && el.matches(ROW_PANE)) unmount(el);
      }
    };
    const cancelIdle = () => {
      if (!idleHandle) return;
      if (typeof cancelIdleCallback === 'function') cancelIdleCallback(idleHandle);
      idleHandle = 0;
    };
    const drain = () => {
      idleHandle = 0;
      if (disposed || scrolling) return;
      evictCold();
      let budget = ATTACH_BATCH;
      for (const el of pending) {
        pending.delete(el);
        if (!el.isConnected || !inRange.has(el) || !el.matches(PANES)) continue;
        mount(el);
        if (--budget <= 0) break;
      }
      if (pending.size > 0) scheduleFlush();
    };
    const scheduleFlush = () => {
      if (disposed || scrolling || idleHandle) return;
      if (canIdle) idleHandle = requestIdleCallback(drain, { timeout: 180 });
      else drain();
    };
    const onSettle = () => {
      settleTimer = 0;
      scrolling = false;
      if (pending.size > 0 || drawn.size > MAX_WARM_ROWS) scheduleFlush();
    };
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.matches(SHEET_SCROLLER)) return;
      scrolling = true;
      cancelIdle();
      window.clearTimeout(settleTimer);
      // Debounce scroll settle so rapid scrolling keeps incoming cards on CSS .glass instead of triggering mid-scroll DOM capture stalls.
      settleTimer = window.setTimeout(onSettle, SCROLL_SETTLE_MS);
    };

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const el = entry.target;
          if (entry.isIntersecting && el.isConnected && el.matches(PANES)) {
            inRange.add(el);
            if (!drawn.has(el)) {
              // While a sheet is actively scrolling, CSS .glass covers incoming cards seamlessly without mid-scroll capture stalls.
              if (scrolling) pending.add(el);
              else {
                pending.delete(el);
                mount(el);
              }
            }
          } else {
            inRange.delete(el);
            pending.delete(el);
          }
        }
        if (!scrolling && drawn.size > MAX_WARM_ROWS) evictCold();
      }, { rootMargin: '400px 0px' })
      : null;
    const add = (el: Element) => {
      if (io && el.matches(ROW_PANE)) {
        if (!watched.has(el)) {
          watched.add(el);
          io.observe(el);
        }
        return;
      }
      mount(el);
    };
    const look = (el: Element) => {
      if (el.matches(`${PANES}, ${PICTURES}`)) add(el);
      el.querySelectorAll(`${PANES}, ${PICTURES}`).forEach(add);
    };
    const watcher = new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        if (type === 'attributes') look(target as Element);
        for (const node of addedNodes) if (node instanceof Element && node.isConnected) look(node);
      }
      for (const el of watched) {
        if (!el.isConnected || !el.matches(PANES)) {
          io?.unobserve(el);
          watched.delete(el);
          inRange.delete(el);
          unmount(el);
        }
      }
      for (const [el, stop] of drawn) if (!el.isConnected || !el.matches(`${PANES}, ${PICTURES}`)) { inRange.delete(el); pending.delete(el); stop(); drawn.delete(el); }
    });
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    look(document.body);
    watcher.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    return () => {
      disposed = true;
      window.clearTimeout(settleTimer);
      cancelIdle();
      document.removeEventListener('scroll', onScroll, true);
      io?.disconnect();
      watched.clear();
      inRange.clear();
      pending.clear();
      watcher.disconnect();
      drawn.forEach((stop) => stop());
    };
  }, [scene]);
  return null;
}

/** Wraps the app. The page is captured from the body, since menus, dialogs and toasts are drawn outside the app's root. */
export function Glass({ dark, solid, motionFull = !solid, children }: { dark: boolean; solid: boolean; motionFull?: boolean; children: ReactNode }) {
  const softwareGL = !solid && isSoftwareWebGL();
  const useGlass = !solid && !softwareGL;
  const controls = useMemo(() => ({ glass: useGlass, motion: useGlass && motionFull }), [useGlass, motionFull]);
  // Swapping the controls for plain ones, or back, removes the one with focus. Its place is noted before and refilled after.
  const drawn = useRef(controls);
  const place = useRef<Place | null>(null);
  if (drawn.current !== controls) {
    drawn.current = controls;
    place.current = focusedPlace();
  }
  useLayoutEffect(() => {
    if (place.current && !place.current.el.isConnected) liveControl(place.current)?.focus({ preventScroll: true });
    place.current = null;
  }, [controls]);
  if (softwareGL) {
    return <GlassControlsContext.Provider value={controls}>{children}</GlassControlsContext.Provider>;
  }
  return (
    // The app picks its text colors by theme, so a pane may not turn light or dark by itself.
    // tintAmount="clear" keeps frosted glass translucent and luminous instead of milky, and specular={false} keeps
    // rim lighting calm and uniform instead of flashing unevenly as the pointer moves across cards.
    // captureRoot={null} skips starting the glass worker when solid mode is active, without unmounting children on toggle.
    <GlassScene
      className="contents"
      captureRoot={useGlass ? document.body : (null as unknown as HTMLElement)}
      appearance={dark ? 'dark' : 'light'}
      tintAmount="clear"
      adaptive={false}
      specular={false}
    >
      <GlassControlsContext.Provider value={controls}>
        {useGlass && <Panes />}
        {children}
      </GlassControlsContext.Provider>
    </GlassScene>
  );
}
