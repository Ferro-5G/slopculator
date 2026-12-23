// Keeps the keyboard's place when a control is swapped for another that does the same job. High Contrast, reduced motion and
// less transparency replace the glass controls with plain ones, and the browser drops focus with the element that had it.

const CONTROLS = 'button, input, textarea, select, a[href], [role="slider"], [role="switch"], [role="radio"]';
const GROUPS = '[data-row-id], [role="radiogroup"], [role="toolbar"], [role="dialog"], section[aria-label]';

/** Where a control is, in words that its replacement answers to as well. */
export interface Place { readonly el: HTMLElement; readonly name: string; readonly at: number }

const nameOf = (el: Element): string => {
  const group = el.parentElement?.closest(GROUPS);
  return [group?.getAttribute('data-row-id') ?? group?.getAttribute('aria-label') ?? '', el.getAttribute('aria-label') ?? el.textContent ?? ''].join('|');
};
const named = (name: string) => [...document.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => nameOf(el) === name);

export function focusedPlace(): Place | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.matches(CONTROLS)) return null;
  const name = nameOf(el);
  return { el, name, at: named(name).indexOf(el) };
}

/** The control itself while it's on the page, otherwise the one that took its place. */
export function liveControl(place: Place): HTMLElement | null {
  if (place.el.isConnected) return place.el;
  const now = named(place.name);
  return now[place.at] ?? now[0] ?? null;
}
