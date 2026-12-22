// Draws every pane of glass with @moerat/liquid-glass: one WebGL renderer, in a worker, that repaints the page and bends
// it through each pane. A pane is any element wearing .glass or .glass-thick (glass.css), so no panel has to know the
// library. Until a pane's first frame, and wherever WebGL can't run, it keeps the look glass.css gives it.
import { GlassScene, useGlassScene } from '@moerat/liquid-glass/react';
import { useEffect, type ReactNode } from 'react';
import { useMediaQuery } from '../hooks';

/** The library's own controls add themselves. */
const PANES = ':is(.glass, .glass-thick):not([data-lg-segmented])';
/** The page's own canvases, such as the graph. The library can't see one being redrawn, so each is fed to it. */
const PICTURES = 'canvas:not([data-lg-canvas])';

/** High Contrast and Reduce Transparency want solid panes, which glass.css paints by itself. */
export const useSolidGlass = (contrast: boolean) => useMediaQuery('(prefers-reduced-transparency: reduce)') || contrast;

function Panes() {
  const scene = useGlassScene();
  useEffect(() => {
    if (!scene) return;
    const drawn = new Map<Element, () => void>();
    const add = (el: Element) => {
      if (drawn.has(el)) return;
      if (el instanceof HTMLCanvasElement) drawn.set(el, scene.addSource(el));
      else if (el instanceof HTMLElement) {
        const pane = scene.addSurface(el, { floating: el.matches('.glass-thick'), tint: 'var(--glass-tint)' });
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
export function Glass({ dark, solid, children }: { dark: boolean; solid: boolean; children: ReactNode }) {
  return (
    // The app picks its text colors by theme, so a pane may not turn light or dark by itself.
    <GlassScene className="contents" captureRoot={document.body} appearance={dark ? 'dark' : 'light'} adaptive={false}>
      {!solid && <Panes />}
      {children}
    </GlassScene>
  );
}
