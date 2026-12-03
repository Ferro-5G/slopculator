import { h } from './dom';
import { app, composerDock, graphDock, listEl, tabBar, tape, toast } from './layout';
import { narrow } from './platform';
import { TOAST_GAP, TOAST_MS } from '../ui/feedback';

let toastTimer = 0;
/** Hidden, the toast's button can't be clicked or reached by Tab, so a tap where it was reaches what's under it. */
export function hideToast(): void {
  clearTimeout(toastTimer);
  toast.classList.remove('show');
  toast.inert = true;
  tape.style.removeProperty('--toast-room');
}
/**
 * Where the toast goes: centred over the composer, TOAST_GAP above it, or over the plot's tools on a phone's Graph tab.
 * That keeps it off the line being worked on, the keys and the bars, in the same place every time. The sheet's foot
 * grows by its height while it shows, so a list at its end keeps its last line in sight above it.
 */
function placeToast(): void {
  const over = [composerDock, graphDock, tabBar].find((el) => (el !== graphDock || narrow.matches) && el.getBoundingClientRect().height > 0);
  const box = over?.getBoundingClientRect();
  for (const k of ['left', 'bottom', 'maxWidth'] as const) toast.style[k] = '';
  if (!box || box.top >= window.innerHeight) return;
  // On a phone's side the plot's panel stands at the right, as tall as the screen allows, so the toast goes beside it.
  const beside = over === graphDock && box.top < toast.offsetHeight + 2 * TOAST_GAP + 60;
  toast.style.bottom = `${Math.round(beside ? window.innerHeight - box.bottom : window.innerHeight - box.top + TOAST_GAP)}px`;
  toast.style.left = `${Math.round(beside ? box.left / 2 : box.left + box.width / 2)}px`;
  toast.style.maxWidth = `${Math.max(200, box.width - 24)}px`;
  if (app.contains(listEl) && tape.classList.contains('sheet')) {
    const atEnd = listEl.scrollTop > 0 && listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 2;
    tape.style.setProperty('--toast-room', `${Math.ceil(toast.offsetHeight + 2 * TOAST_GAP)}px`);
    if (atEnd) listEl.scrollTop = listEl.scrollHeight;
  }
}
export function showToast(msg: string, undo?: () => void, actionOnly = false): void {
  hideToast();
  // A phone's narrow column leaves no room for the words beside Undo.
  const roomy = !narrow.matches;
  // Live before its text changes, so a screen reader announces it.
  toast.inert = false;
  toast.replaceChildren(h('span', actionOnly && !roomy ? { class: 'sr-only' } : {}, msg));
  toast.classList.toggle('undo-only', actionOnly && !roomy);
  if (undo) toast.append(h('button', { type: 'button', onclick: undo }, 'Undo'));
  toast.classList.toggle('actionable', !!undo);
  placeToast();
  toast.classList.add('show');
  toastTimer = window.setTimeout(hideToast, undo ? TOAST_MS.action : TOAST_MS.note);
}
// Keep an open toast centred over the composer if the window resizes, crosses the phone breakpoint, or the composer shifts.
export const replaceToast = () => { if (toast.classList.contains('show')) placeToast(); };
window.addEventListener('resize', replaceToast);
narrow.addEventListener('change', replaceToast);
composerDock.addEventListener('transitionend', (e) => { if (e.target === composerDock) replaceToast(); });
// The composer grows with what it holds: a tapped line's actions, a hint, a longer line.
new ResizeObserver(replaceToast).observe(composerDock);
