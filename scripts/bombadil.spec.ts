// Property-based UI specification for Slopculator (Bombadil).
// Run via `npm run fuzz:ui` (or `npx bombadil browser test --headless --exit-on-violation --time-limit 30s <url> scripts/bombadil.spec.ts`).
import { always, eventually } from '@antithesishq/bombadil';
import { actions, extract, registerCustomAction, weighted } from '@antithesishq/bombadil/browser';
import { clicks, inputs, scroll, waitOnce } from '@antithesishq/bombadil/browser/defaults/actions';
export { noConsoleErrors, noUncaughtExceptions, noUnhandledPromiseRejections } from '@antithesishq/bombadil/browser/defaults/properties';

const COMPOSER = 'input[aria-label="Math expression"]';

const uiState = extract((state) => {
  const win = state.window as unknown as { slopculator?: { lines?: () => unknown[] } };
  return {
    booted: typeof win.slopculator?.lines === 'function',
    crashed: !!state.document.querySelector('[data-app-crashed]'),
  };
});

/** The app boots, and nothing the fuzzer does afterward takes it down to its crash screen. */
export const app_keeps_running = eventually(() => uiState.current.booted).and(always(() => !uiState.current.crashed));

const SAMPLE_EXPRS = [
  '0.1 + 0.2',
  'sin(30)',
  'a = 2',
  'y = a x^2 - 1',
  'x^2 + y^2 = 9',
  'normalcdf(-1, 1)',
  '1/0',
  '2^64 + 1',
  'L = {1, 2, 3, 4}',
  'mean(L)',
];

const enterMath = registerCustomAction('enterMath', async (doc, win, expr: string) => {
  const field = doc.querySelector<HTMLInputElement>(COMPOSER);
  if (!field || field.closest('[inert]')) return;
  field.focus();
  // React keeps the field's value itself, so the text goes in through the element's own setter, as typing does.
  const setValue = Object.getOwnPropertyDescriptor((win as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement.prototype, 'value')?.set;
  setValue?.call(field, expr);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
});

const pressEscape = registerCustomAction('pressEscape', async (doc) => {
  const target = (doc.activeElement as HTMLElement | null) ?? doc.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
});

const triggerUndoRedo = registerCustomAction('triggerUndoRedo', async (doc, _win, redo: boolean) => {
  const target = (doc.activeElement as HTMLElement | null) ?? doc.body;
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'z',
    ctrlKey: true,
    shiftKey: redo,
    bubbles: true,
    cancelable: true,
  }));
});

const mathActions = actions(() => [
  ...SAMPLE_EXPRS.map((expr) => enterMath(expr)),
  pressEscape(),
  triggerUndoRedo(false),
  triggerUndoRedo(true),
]);

// Filter out external navigation links or file download triggers that leave the page.
const safeClicks = clicks.filter((action) => {
  if (typeof action !== 'object' || !('Click' in action)) return true;
  const fp = action.Click.fingerprint;
  if (fp.href) return false;
  const label = (fp.accessibleName ?? fp.textContent ?? '').toLowerCase();
  return !label.includes('export') && !label.includes('import') && !label.includes('png') && !label.includes('svg');
});

export const explore = weighted([
  [4, mathActions],
  [4, safeClicks],
  [2, inputs],
  [1, scroll],
  [1, waitOnce],
]);
