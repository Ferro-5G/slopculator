// Draws every pane of glass with @moerat/liquid-glass: one WebGL renderer, in a worker, that repaints the page and bends
// it through each pane. Native library components (GlassButton, GlassToolbar, GlassSegmented, GlassMenu, GlassSlider,
// GlassSwitch, GlassGroup, GlassSurface) register themselves; plain .glass/.glass-thick panels are wired by Panes.
import { GlassScene, preloadGlassEngine, useGlassScene } from '@moerat/liquid-glass/react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { focusedPlace, liveControl, type Place } from '../focus';
import { useMediaQuery } from '../hooks';

// Start warming the WebGL worker as soon as the bundle loads so glass renders on first paint.
preloadGlassEngine();

/** The library's own controls and surfaces register themselves. */
const PANES = ':is(.glass, .glass-thick):not([data-lg-own], [data-lg-segmented], [data-lg-button], [data-lg-toolbar], [data-lg-menu-popup], [data-lg-group])';
/** The page's own canvases. The library can't see one being redrawn, so each is fed to it (paced.ts says when). */
const PICTURES = 'canvas:not([data-lg-canvas])';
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
    const add = (el: Element) => {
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
    const look = (el: Element) => {
      if (el.matches(`${PANES}, ${PICTURES}`)) add(el);
      el.querySelectorAll(`${PANES}, ${PICTURES}`).forEach(add);
    };
    const watcher = new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        if (type === 'attributes') look(target as Element);
        for (const node of addedNodes) if (node instanceof Element && node.isConnected) look(node);
      }
      for (const [el, stop] of drawn) if (!el.isConnected || !el.matches(`${PANES}, ${PICTURES}`)) { stop(); drawn.delete(el); }
    });
    look(document.body);
    watcher.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    return () => {
      watcher.disconnect();
      drawn.forEach((stop) => stop());
    };
  }, [scene]);
  return null;
}

/** Wraps the app. The page is captured from the body, since menus, dialogs and toasts are drawn outside the app's root. */
export function Glass({ dark, solid, motionFull = !solid, children }: { dark: boolean; solid: boolean; motionFull?: boolean; children: ReactNode }) {
  const controls = useMemo(() => ({ glass: !solid, motion: !solid && motionFull }), [solid, motionFull]);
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
  return (
    // The app picks its text colors by theme, so a pane may not turn light or dark by itself.
    // tintAmount="clear" keeps frosted glass translucent and luminous instead of milky, and specular={false} keeps
    // rim lighting calm and uniform instead of flashing unevenly as the pointer moves across cards.
    <GlassScene
      className="contents"
      captureRoot={document.body}
      appearance={dark ? 'dark' : 'light'}
      tintAmount="clear"
      adaptive={false}
      specular={false}
    >
      <GlassControlsContext.Provider value={controls}>
        {!solid && <Panes />}
        {children}
      </GlassControlsContext.Provider>
    </GlassScene>
  );
}
