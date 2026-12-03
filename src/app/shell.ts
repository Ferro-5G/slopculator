import { syncers } from './controls';
import { h, icon } from './dom';
import { motionNow } from './feedback';
import { buildMenu } from './file';
import { app, keypadEl, graphHost, tabBar } from './layout';
import { narrow, coarse } from './platform';
import { lineInputMode } from './rows';
import { views, focusLine, isLineField } from './rowviews';
import { barKeypad, refreshModeBar } from './settings';
import { doc, renderNow, saveSoon } from './sheet';
import { closeThumb, syncTabs } from './thumb';
import { replaceToast } from './toast';
import { finishPresence, initialPresence, presenceOpen, requestPresence } from '../ui/presence';
import { registerMotionSettler } from './motion';
import { layoutCanvas, resetCanvasView } from './canvas';
import { composerBox, composerKeys } from './composer';
import { DURATIONS } from '../ui/motiontokens';

/** Whether the graph has the stage beside the sheet. On a narrow window it's a tab, always there. */
export function graphOn(): boolean {
  return doc.ui.graph !== false;
}
export function setGraph(show: boolean): void {
  doc.ui.graph = show;
  if (show) doc.ui.graphPinned = true;
  else delete doc.ui.graphPinned;
  applyUI({ glide: true });
  saveSoon();
}
export function keypadOn(): boolean {
  return narrow.matches ? doc.ui.keypad : doc.ui.deskKeypad !== false;
}
export function setKeypad(show: boolean): void {
  if (narrow.matches) doc.ui.keypad = show;
  else doc.ui.deskKeypad = show;
  // The keys type into the sheet, so on a phone they bring it up.
  if (show && narrow.matches && tabNow() === 'graph') doc.ui.view = 'calc';
  applyUI({ glide: true });
  saveSoon();
}
/** Whether the stage shows the node canvas. */
export function nodesOn(): boolean {
  return doc.ui.nodes === true;
}
export function setNodesMode(show: boolean): void {
  if (show === nodesOn()) return;
  if (show) doc.ui.nodes = true;
  else delete doc.ui.nodes;
  resetCanvasView();
  applyUI();
  // Where each curve draws, and how each line is measured, depends on which of the two is up.
  renderNow();
  saveSoon();
}
/** A narrow window's tabs. */
export type Tab = 'sheet' | 'graph' | 'nodes';
export const tabNow = (): Tab => (nodesOn() ? 'nodes' : doc.ui.view === 'graph' ? 'graph' : 'sheet');
export function setTab(tab: Tab): void {
  const was = tabNow();
  if (tab === was) return;
  doc.ui.view = tab === 'graph' ? 'graph' : 'calc';
  if ((tab === 'nodes') !== nodesOn()) setNodesMode(tab === 'nodes');
  else applyUI();
  saveSoon();
  if (tab === 'graph') graphHost.focus({ preventScroll: true });
}
let keypadFold: Animation | null = null;
let keypadPresence = initialPresence(true);
keypadEl.dataset.presence = keypadPresence.phase;
function foldKeypad(open: boolean, glide: boolean): void {
  const animate = glide && motionNow() === 'full' && !narrow.matches;
  const next = requestPresence(keypadPresence, open, animate);
  if (next === keypadPresence) return;
  const from = keypadFold ? { height: keypadEl.getBoundingClientRect().height, opacity: Number(getComputedStyle(keypadEl).opacity) } : null;
  keypadPresence = next;
  keypadEl.dataset.presence = next.phase;
  keypadFold?.cancel();
  keypadFold = null;
  keypadEl.style.overflow = '';
  if (!animate) {
    keypadEl.hidden = !open;
    return;
  }
  keypadEl.hidden = false;
  const full = keypadEl.offsetHeight;
  const start = from ?? (open ? { height: 0, opacity: 0 } : { height: full, opacity: 1 });
  const end = open ? { height: full, opacity: 1 } : { height: 0, opacity: 0 };
  keypadEl.style.overflow = 'hidden';
  const anim = keypadEl.animate(
    [{ height: `${start.height}px`, opacity: start.opacity }, { height: `${end.height}px`, opacity: end.opacity }],
    { duration: full > 0 ? Math.max(60, (DURATIONS.keypad * Math.abs(end.height - start.height)) / full) : DURATIONS.keypad, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
  );
  keypadFold = anim;
  anim.onfinish = () => {
    if (keypadPresence.generation !== next.generation) return;
    keypadPresence = finishPresence(keypadPresence, next.generation);
    keypadEl.dataset.presence = keypadPresence.phase;
    keypadEl.style.overflow = '';
    if (!open) keypadEl.hidden = true;
    keypadFold = null;
    if (views.size) layoutCanvas();
    replaceToast();
  };
  anim.oncancel = () => { if (keypadPresence.generation === next.generation) keypadEl.style.overflow = ''; };
}
registerMotionSettler(() => foldKeypad(presenceOpen(keypadPresence), false));
export function applyUI({ glide = false } = {}): void {
  const tab = narrow.matches ? tabNow() : null;
  const sysKeyboard = coarse.matches && !!doc.ui.sysKeyboard;
  const showPad = keypadOn() && !sysKeyboard && tab !== 'graph';
  app.dataset.tab = tab ?? 'wide';
  app.classList.toggle('keys-up', showPad);
  foldKeypad(showPad, glide);
  barKeypad.setAttribute('aria-pressed', String(keypadOn()));
  for (const v of views.values()) if (v.input) v.input.inputMode = lineInputMode();
  syncers.forEach((s) => s());
  if (!showPad) closeThumb();
  syncTabs();
  refreshModeBar();
  syncTabBar();
  syncComposerKeys(showPad, sysKeyboard);
  buildMenu();
  if (views.size) layoutCanvas();
  replaceToast();
}
const TABS: [Tab, string, string][] = [['sheet', 'Sheet', 'sheet'], ['graph', 'Graph', 'plot'], ['nodes', 'Nodes', 'nodes']];
const tabBtns = TABS.map(([id, name, ic]) => {
  const b = h('button', { type: 'button', class: 'tab', 'data-tab': id }, icon(ic), h('span', { class: 'tab-name' }, name));
  b.addEventListener('click', () => setTab(id));
  return b;
});
const tabLens = h('span', { class: 'tab-lens', 'aria-hidden': 'true' });
function syncTabBar(): void {
  const now = tabNow();
  tabBtns.forEach((b, i) => {
    const on = TABS[i][0] === now;
    b.setAttribute('aria-current', on ? 'page' : 'false');
    if (on) tabBar.style.setProperty('--at', String(i));
  });
}
/** On a touch screen the composer's end switches between the app's keys and the system's, and puts the keys away. */
const keysSwap = h('button', { type: 'button', class: 'composer-key keys-swap' });
const keysDown = h('button', { type: 'button', class: 'composer-key keys-down', 'aria-label': 'Hide the keypad', title: 'Hide the keypad' }, icon('keysDown'));
function syncComposerKeys(showPad: boolean, sysKeyboard: boolean): void {
  keysSwap.hidden = !coarse.matches || (!showPad && !sysKeyboard);
  keysSwap.textContent = sysKeyboard ? '123' : 'ABC';
  keysSwap.setAttribute('aria-label', sysKeyboard ? 'Use the keypad' : 'Use the system keyboard');
  keysDown.hidden = !narrow.matches || !showPad;
  composerBox.classList.toggle('with-keys', showPad);
}

/** The tallest the window has been at its current width with no keyboard up. */
let tallestAt = { width: 0, height: 0 };
function syncVisualViewport(): void {
  const vv = window.visualViewport;
  const root = document.documentElement;
  if (!vv || !coarse.matches || vv.scale > 1.01) {
    if (root.classList.contains('kb-open')) {
      root.classList.remove('kb-open');
      root.style.removeProperty('--vvh');
      replaceToast();
    }
    return;
  }
  // The keyboard either overlays the page (the visual viewport shrinks under the layout viewport, as iOS Safari does)
  // or resizes it (both shrink together). The second shows only against the tallest the page has been at this width,
  // and only while a field that takes the system keyboard is focused, so a browser toolbar sliding never counts.
  if (window.innerWidth !== tallestAt.width) tallestAt = { width: window.innerWidth, height: 0 };
  const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement
    ? (document.activeElement as HTMLInputElement).inputMode !== 'none'
    : false;
  if (!typing) tallestAt.height = Math.max(tallestAt.height, window.innerHeight);
  const kbOpen = window.innerHeight - vv.height > 80 || (typing && tallestAt.height - vv.height > 80);
  if (kbOpen) {
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    root.classList.add('kb-open');
    if (vv.offsetTop > 0) window.scrollTo(0, 0);
  } else if (root.classList.contains('kb-open')) {
    root.classList.remove('kb-open');
    root.style.removeProperty('--vvh');
  }
  replaceToast();
}

export function initShell(): void {
  tabBar.append(tabLens, ...tabBtns);
  composerKeys.append(keysSwap, keysDown);
  for (const b of [keysSwap, keysDown]) b.addEventListener('mousedown', (e) => e.preventDefault());
  keysSwap.addEventListener('click', () => toggleSysKeyboard());
  keysDown.addEventListener('click', () => {
    if (isLineField(document.activeElement)) document.activeElement.blur();
    setKeypad(false);
  });
  narrow.addEventListener('change', () => applyUI());
  coarse.addEventListener('change', () => {
    syncVisualViewport();
    applyUI();
  });
  tallestAt = { width: window.innerWidth, height: window.innerHeight };
  window.visualViewport?.addEventListener('resize', syncVisualViewport);
  window.visualViewport?.addEventListener('scroll', syncVisualViewport);
  document.addEventListener('focusin', syncVisualViewport);
  document.addEventListener('focusout', syncVisualViewport);
}
/** Between the app's keypad and the system keyboard, on a touch screen. */
export function toggleSysKeyboard(): void {
  doc.ui.sysKeyboard = !doc.ui.sysKeyboard;
  if (!doc.ui.sysKeyboard && narrow.matches) doc.ui.keypad = true;
  saveSoon();
  applyUI();
  // Refocus so the keyboard appears or goes away right now.
  const active = document.activeElement as HTMLElement | null;
  if (isLineField(active)) { active.blur(); active.focus(); }
  else focusLine();
}
