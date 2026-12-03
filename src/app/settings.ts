import { closePopovers } from './overlay';
import { appearanceOf, MODE_NAMES } from '../ui/appearance';
import { CHOICES, SWITCHES } from '../ui/modes';
import { ROUND_SLIDER_MAX, roundToSlider } from '../ui/rounding';
import { syncers, seg, MODES, setMode, bindRound } from './controls';
import { h, icon, iconLabel, roving } from './dom';
import { runRedo, runUndo, undos } from './edits';
import { motionNow } from './feedback';
import { helpBtn, historyBtn } from './file';
import { app, modeBar } from './layout';
import { openPalette } from './palette';
import { kb, narrow, isMac } from './platform';
import { isLineField } from './rowviews';
import { doc } from './sheet';
import { setKeypad, keypadOn, setGraph, graphOn, setNodesMode, nodesOn } from './shell';
import { appearBody, setAppearance } from './theme';
import { PresenceMotion } from './motion';

syncers.push(() => { app.toggleAttribute('data-full-input', !!doc.display.fullInput); });
app.toggleAttribute('data-full-input', !!doc.display.fullInput);

// The bar: the name and File; then what changes how every answer reads and what the stage shows; then the tools. Every
// other mode is in the Modes panel. A phone keeps the angle unit and the tools, and has tabs for the stage.
const angleSeg = seg('Angle unit', 'Deg', 'Rad', MODES.angle.on, (v) => setMode(MODES.angle, v), MODES.angle.key ?? '');
const answersSeg = seg('Answers', 'Dec', 'Exact', MODES.answers.on, (v) => setMode(MODES.answers, v), MODES.answers.key ?? '');
const stageSeg = seg('Stage', 'Graph', 'Nodes', () => !nodesOn(), (graph) => {
  if (graph && !graphOn()) setGraph(true);
  setNodesMode(!graph);
}, '');
stageSeg.classList.add('stage-seg');
answersSeg.classList.add('answers-seg');
const barCentre = h('div', { class: 'bar-centre' }, angleSeg, answersSeg, stageSeg);
const barBtn = (cls: string, ic: string, label: string, keys: string, run: () => void) => {
  const b = h('button', { type: 'button', class: `bar-btn ${cls}`, 'aria-label': label, title: kb(keys ? `${label} (${keys})` : label), onclick: run }, icon(ic));
  return b;
};
const undoBtn = barBtn('bar-undo', 'undo', 'Undo', 'Ctrl+Z', runUndo);
const redoBtn = barBtn('bar-redo', 'redo', 'Redo', 'Ctrl+Shift+Z', runRedo);
export const barKeypad = barBtn('bar-keypad', 'keys', 'Keypad', 'Ctrl+Alt+Shift+K', () => setKeypad(!keypadOn()));
barKeypad.setAttribute('aria-controls', 'keypad');
const headFind = h('button', { type: 'button', class: 'bar-btn head-find', 'aria-label': 'Find a function', 'aria-keyshortcuts': isMac ? 'Meta+K' : 'Control+K', onclick: () => openPalette() }, ...iconLabel('search', 'Find'), h('kbd', { class: 'find-key', 'aria-hidden': 'true' }, isMac ? '⌘K' : 'Ctrl K'));
const modesBtn = h('button', { type: 'button', class: 'bar-btn modes-btn', 'aria-label': 'Modes and settings', title: 'Modes and settings', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, ...iconLabel('sliders', 'Modes'));
const barTools = h('div', { class: 'bar-tools', role: 'group', 'aria-label': 'Tools' });
/** Undo and Redo dim while there is nothing for them to do. */
function syncUndo(): void {
  undoBtn.disabled = !undos.canUndo;
  redoBtn.disabled = !undos.canRedo;
}

function choice(label: string, a: [string, string], b: [string, string], isA: () => boolean, set: (a: boolean) => void): HTMLElement {
  const opt = ([name, hint]: [string, string], v: boolean) => {
    const el = h('button', { type: 'button', role: 'radio' }, h('span', { class: 'name' }, name), h('span', { class: 'hint' }, hint));
    el.addEventListener('click', () => { if (isA() !== v) set(v); });
    return el;
  };
  const ea = opt(a, true), eb = opt(b, false);
  const box = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': label }, ea, eb);
  const sync = () => {
    ea.setAttribute('aria-checked', String(isA()));
    eb.setAttribute('aria-checked', String(!isA()));
    box.classList.toggle('b', !isA());
  };
  syncers.push(sync);
  sync();
  return h('section', { class: 'ms-group' }, h('h3', {}, label), box);
}
function switchRow(name: string, hint: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
  const el = h('button', { type: 'button', role: 'switch', class: 'ms-switch' },
    h('span', { class: 'ms-text' }, h('span', { class: 'name' }, name), h('span', { class: 'hint' }, hint)),
    h('span', { class: 'knob', 'aria-hidden': 'true' }));
  el.addEventListener('click', () => set(!get()));
  const sync = () => el.setAttribute('aria-checked', String(get()));
  syncers.push(sync);
  sync();
  return el;
}
const sheetRound = h('input', { type: 'range', class: 'ms-round', min: '0', max: String(ROUND_SLIDER_MAX), step: '1', 'aria-label': 'Rounding' }) as HTMLInputElement;
const sheetRoundOut = h('output', { class: 'ms-round-out' });
const toAppear = h('button', { type: 'button', class: 'ms-to-appear' }, 'Appearance');
const modeSheetDone = h('button', { type: 'button', class: 'ms-done' }, 'Done');
const look = () => appearanceOf(doc.ui);
const themeBtns = MODE_NAMES.map(([mode, name]) => h('button', { type: 'button', onclick: () => setAppearance({ mode }) }, h('span', { class: 'seg-l', 'data-label': name }, name)));
// High contrast and Light have no use for a black background, so its switch is there only when it changes something.
const blackSwitch = switchRow('Black background', 'Pure black when the theme is dark', () => look().pureBlack, (pureBlack) => setAppearance({ pureBlack }));
const syncThemes = () => {
  const now = look();
  themeBtns.forEach((b, k) => b.setAttribute('aria-pressed', String(MODE_NAMES[k][0] === now.mode)));
  blackSwitch.hidden = now.contrast || now.mode === 'light';
};
syncers.push(syncThemes);
syncThemes();
const msAppear = h('section', { class: 'ms-group ms-appear' }, h('h3', {}, 'Appearance'),
  h('div', { class: 'seg ms-themes', role: 'group', 'aria-label': 'Theme' }, ...themeBtns),
  switchRow('High contrast', 'Solid fills and thick outlines', () => look().contrast, (contrast) => setAppearance({ contrast })),
  blackSwitch);
const graphSwitch = switchRow('Graph beside the sheet', 'Off gives the sheet the whole window', graphOn, setGraph);
graphSwitch.classList.add('ms-graph');
const msBody = h('div', { class: 'ms-body' },
  ...(Object.keys(CHOICES) as (keyof typeof CHOICES)[]).map((id) => choice(CHOICES[id].title, CHOICES[id].a, CHOICES[id].b, MODES[id].on, (v) => setMode(MODES[id], v))),
  h('section', { class: 'ms-group' }, h('h3', {}, 'Also'), h('div', { class: 'ms-list' },
    graphSwitch,
    ...(Object.keys(SWITCHES) as (keyof typeof SWITCHES)[]).map((id) => switchRow(SWITCHES[id].title, SWITCHES[id].hint, MODES[id].on, (v) => setMode(MODES[id], v))),
  )),
  h('section', { class: 'ms-group' }, h('h3', {}, 'Rounding', sheetRoundOut),
    h('div', { class: 'ms-round-wrap' }, sheetRound, h('div', { class: 'ms-round-ends', 'aria-hidden': 'true' }, h('span', {}, 'Auto'), h('span', {}, String(ROUND_SLIDER_MAX - 1))))),
  msAppear,
);
const modeSheet = h('div', { class: 'mode-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Modes', hidden: true },
  h('div', { class: 'ms-grab', 'aria-hidden': 'true' }),
  h('header', {}, h('h2', {}, 'Modes'), toAppear, modeSheetDone),
  msBody,
);
const modeScrim = h('div', { class: 'mode-scrim', hidden: true });
let modeSheetReturn: HTMLElement | null = null;
let modeSheetInert: HTMLElement[] = [];
function modeSheetKeys(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeModeSheet();
  } else if (e.key === 'Tab') {
    const stops = [...modeSheet.querySelectorAll<HTMLElement>('button, input, select')].filter((el) => !el.closest('[hidden]'));
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1];
    const at = document.activeElement;
    if (e.shiftKey ? at === first || !modeSheet.contains(at) : at === last || !modeSheet.contains(at)) {
      e.preventDefault();
      e.stopPropagation();
      (e.shiftKey ? last : first).focus();
    }
  }
}
const modeSheetMotion = new PresenceMotion([modeSheet, modeScrim], (phase) => {
  modesBtn.setAttribute('aria-expanded', String(phase === 'opening' || phase === 'open'));
  if (phase !== 'closed') return;
  window.removeEventListener('keydown', modeSheetKeys, true);
  for (const el of modeSheetInert) el.inert = false;
  modeSheetInert = [];
  if (modeSheetReturn?.isConnected && !isLineField(modeSheetReturn)) modeSheetReturn.focus({ preventScroll: true });
  modeSheetReturn = null;
});
/** Every mode and how the app looks and moves: a sheet from the foot of a phone, a panel under its button elsewhere. */
export function openModeSheet(section?: 'appear'): void {
  const focusTheme = () => msAppear.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
  if (modeSheetMotion.open) {
    if (section === 'appear') {
      msAppear.scrollIntoView({ block: 'start', behavior: motionNow() === 'full' ? 'smooth' : 'auto' });
      focusTheme();
    }
    return;
  }
  closePopovers();
  if (modeSheetMotion.phase === 'closed') {
    modeSheetReturn = document.activeElement as HTMLElement | null;
    if (isLineField(modeSheetReturn)) modeSheetReturn.blur();
    modeSheetInert = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== modeSheet && el !== modeScrim && !el.inert);
    for (const el of modeSheetInert) el.inert = true;
  }
  window.addEventListener('keydown', modeSheetKeys, true);
  modeSheetMotion.set(true, motionNow() === 'full');
  if (section === 'appear') {
    requestAnimationFrame(() => {
      msBody.scrollTop = Math.max(0, msAppear.offsetTop - 8);
      focusTheme();
    });
  } else {
    msBody.scrollTop = 0;
    modeSheet.querySelector<HTMLElement>('[aria-checked=true]')?.focus({ preventScroll: true });
  }
}
function closeModeSheet(): void {
  if (modeSheetMotion.open) modeSheetMotion.set(false, motionNow() === 'full');
}
const refreshBar = roving(modeBar, '.brand-home, .menu-btn, .seg button, .bar-btn');
export function refreshModeBar(): void {
  syncUndo();
  refreshBar();
}

export function initSettings(): void {
  msAppear.append(appearBody);
  barTools.append(undoBtn, redoBtn, headFind, historyBtn, barKeypad, modesBtn, helpBtn);
  modeBar.append(barCentre, h('div', { class: 'spacer' }), barTools);
  modesBtn.addEventListener('click', (e) => { e.stopPropagation(); openModeSheet(); });
  undos.onChange = syncUndo;
  const round = (pl: number | null) => {
    sheetRound.style.setProperty('--fill', `${(roundToSlider(pl) / ROUND_SLIDER_MAX) * 100}%`);
    sheetRoundOut.textContent = pl === null ? 'Auto' : pl === 0 ? 'Whole numbers' : `${pl} decimal place${pl === 1 ? '' : 's'}`;
  };
  bindRound(sheetRound, round);
  document.body.append(modeScrim, modeSheet);
  modeSheet.addEventListener('click', (e) => e.stopPropagation());
  modeSheetDone.addEventListener('click', closeModeSheet);
  toAppear.addEventListener('click', () => openModeSheet('appear'));
  modeScrim.addEventListener('click', (e) => { e.stopPropagation(); closeModeSheet(); });
  {
    let y0 = -1, dy = 0;
    modeSheet.addEventListener('touchstart', (e) => {
      if (!narrow.matches) return;
      const body = modeSheet.querySelector('.ms-body')!;
      y0 = body.scrollTop > 0 && body.contains(e.target as Node) ? -1 : e.touches[0].clientY;
      dy = 0;
    }, { passive: true });
    modeSheet.addEventListener('touchmove', (e) => {
      if (y0 < 0 || (e.target as HTMLElement).closest('input')) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      modeSheet.style.transform = dy ? `translateY(${dy}px)` : '';
      modeSheet.style.transition = 'none';
    }, { passive: true });
    modeSheet.addEventListener('touchend', () => {
      modeSheet.style.transition = '';
      modeSheet.style.transform = '';
      if (dy > 90) closeModeSheet();
      y0 = -1;
    });
    // The system took the touch (a call, a gesture): the sheet goes back up where it was.
    modeSheet.addEventListener('touchcancel', () => {
      modeSheet.style.transition = '';
      modeSheet.style.transform = '';
      y0 = -1;
      dy = 0;
    });
  }
  narrow.addEventListener('change', closeModeSheet);
  modeBar.setAttribute('role', 'toolbar');
  modeBar.setAttribute('aria-label', 'Sheet and modes');
  syncers.push(refreshModeBar);
}
