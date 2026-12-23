// When a pane swaps its CSS look for the glass the renderer drew, and when it takes the CSS look back. The build calls
// these from inside @moerat/liquid-glass (GLASS_EDITS in vite.config.ts), which has no option for either.

/** The part of the renderer's own record of a pane that this reads and resets. */
interface Pane {
  readonly element: HTMLElement;
  /** The first frame that shows the pane, or its labels: 0 until one is on its way. */
  enterFrom: number;
  labelsFrom: number;
  labelsShown: boolean;
}

/** The renderer reports a pane as drawn a frame before the screen shows it, or a few when the graphics card is busy. */
const SCREEN_LAG = 6;
/** A page that is always redrawing something is never quite copied. Its panes stop waiting for that after this many frames. */
const LONGEST_COPY = 60;

/** How often a pane has gone back to its CSS look. A swap that was under way when it did is dropped. */
const turns = new WeakMap<Pane, number>();
/** Frames built since a pane went back, for the panes still waiting for a copy of the page in its new colors. */
const waiting = new WeakMap<Pane, number>();

/**
 * Runs `show` once the screen has the glass, so a pane is never without both looks. A toast has no CSS look and starts its
 * entrance on this, and a menu grows out of its button as glass from the start, so neither waits.
 */
export function whenOnScreen(pane: Pane, stillDrawn: () => boolean, show: () => void) {
  const turn = turns.get(pane);
  const wait = (frames: number) => {
    // Nothing reports the frame a worker's canvas reaches the screen in, so this counts them.
    if (frames) requestAnimationFrame(() => wait(frames - 1));
    else if (stillDrawn() && turns.get(pane) === turn) show();
  };
  wait(pane.element.matches('[data-lg-enter], [data-lg-menu-popup]') ? 0 : SCREEN_LAG);
}

/** The theme changed. Text and CSS change at once, so a pane wears its CSS look until its glass has the new colors too. */
export function takeCssLook(pane: Pane, appearance: string) {
  const { element } = pane;
  if (element.getAttribute('data-lg-appearance') === appearance || element.hasAttribute('data-lg-enter')) return;
  turns.set(pane, (turns.get(pane) ?? 0) + 1);
  waiting.set(pane, 0);
  element.setAttribute('data-lg-stale', '');
  element.removeAttribute('data-lg-entered');
  element.removeAttribute('data-lg-labels');
  pane.enterFrom = pane.labelsFrom = 0;
  pane.labelsShown = false;
}

/** Whether the frame being built shows the pane as it should look now. `copied` is whether the page behind it is up to date. */
export function isCurrent(pane: Pane, copied: boolean): boolean {
  const frames = waiting.get(pane);
  if (frames === undefined) return true;
  waiting.set(pane, frames + 1);
  // The first frame may be built before the renderer has noticed that the page changed.
  if (!(copied && frames > 0) && frames < LONGEST_COPY) return false;
  waiting.delete(pane);
  return true;
}
