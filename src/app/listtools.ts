import { EXAMPLE_LINES, WELCOME_EXAMPLE } from '../ui/canvas';
import { STARTERS, starterRows, type Starter, type StarterId } from '../ui/starters';
import { hasExample, showExample } from './example';
import { roving, h, icon, iconLabel, ICONS } from './dom';
import { clearAll, addRow, addTable, addNormalCurve, appendLine } from './edits';
import { composerRowId, finishEdit } from './composer';
import { linesLabel } from '../ui/document';
import { listTools, sheetCount } from './layout';
import { cancelButton, dialogShell } from './overlay';
import { kb, narrow } from './platform';
import { focusRow } from './rowviews';
import { doc } from './sheet';
import { setKeypad, keypadOn } from './shell';

const refreshListTools = roving(listTools, 'button');
const tool = (cls: string, label: string, title: string, run: () => void, ...face: (Node | string)[]) => {
  const b = h('button', { type: 'button', class: `head-btn ${cls}`, 'aria-label': label, title: kb(title), onclick: run }, ...face);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
};
/** AC, in red ink by the sheet's name: it clears the sheet, so it stays clear of the keys. Undo brings the lines back. */
const acBtn = tool('clear-all', 'AC: Clear all', 'Clear all (Ctrl+Alt+Backspace)', () => clearAll(), 'AC');
export function syncListTools(empty: boolean, lines: number): void {
  sheetCount.textContent = lines ? linesLabel(lines) : '';
  acBtn.disabled = empty;
  refreshListTools();
}
/** A new line starts in the composer, whatever was being edited there. */
function startLine(): void {
  finishEdit();
  if (narrow.matches && !keypadOn()) setKeypad(true);
  focusRow(composerRowId());
}
const STARTER_ICONS: Partial<Record<StarterId, keyof typeof ICONS>> = { normal: 'curve', zscore: 'func', binomial: 'bars', sliders: 'sliders', moistAir: 'curve', charge: 'func', coil: 'sliders' };
/** Puts a starter's lines on the sheet, ready to edit, with a fresh line after them. */
export function loadStarter(ex: Starter): void {
  for (const { text, dist } of starterRows(ex)) {
    if (dist) addRow(doc.rows[doc.rows.length - 1].id, { kind: 'expr', text, dist }, false);
    else appendLine(text);
  }
  addRow(doc.rows[doc.rows.length - 1].id, { kind: 'expr', text: '' });
}
function starterCard(ex: Starter): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'starter-card' },
    h('span', { class: 'sc-title' }, icon(STARTER_ICONS[ex.id] ?? 'func'), h('span', {}, ex.title)),
    ex.subtitle ? h('span', { class: 'sc-sub' }, ex.subtitle) : null,
    h('span', { class: 'sc-lines' }, ex.lines.join('\n')),
  ) as HTMLButtonElement;
  b.addEventListener('click', () => {
    b.closest('dialog')?.close('ok');
    loadStarter(ex);
  });
  return b;
}
/** The first run's example, first in the list while it's off the sheet. */
const welcomeCard = h('button', { type: 'button', class: 'starter-card' },
  h('span', { class: 'sc-title' }, icon('sliders'), h('span', {}, WELCOME_EXAMPLE.title)),
  h('span', { class: 'sc-lines' }, EXAMPLE_LINES.map((l) => l.text).join('\n')),
) as HTMLButtonElement;
welcomeCard.addEventListener('click', () => {
  welcomeCard.closest('dialog')?.close('ok');
  showExample();
});
export const starter = h('div', { class: 'starter', role: 'group', 'aria-label': 'Start with an example' },
  h('div', { class: 'starter-section' }, 'Math & Statistics'),
  h('div', { class: 'starter-grid' }, welcomeCard, ...STARTERS.filter((ex) => !ex.hvac).map(starterCard)),
  h('div', { class: 'starter-section' }, 'HVAC Engineering'),
  h('div', { class: 'starter-grid' }, ...STARTERS.filter((ex) => ex.hvac).map(starterCard)),
);

export function initListtools(): void {
  listTools.setAttribute('role', 'toolbar');
  listTools.setAttribute('aria-label', 'Add or clear lines');
  listTools.append(
    tool('add-line', 'Add a line', 'Add a line', startLine, ...iconLabel('plus', 'Line')),
    tool('add-table', 'Add a table', 'Add a table', () => addTable(), icon('table')),
    tool('add-normal', 'Add a normal curve', 'Add a normal curve (Ctrl+Alt+N)', () => addNormalCurve(), icon('bell')),
    acBtn,
  );
  roving(starter, '.starter-card');
}

/** The starters, from File: each puts its lines on the canvas, ready to edit. */
export function openExamples(): void {
  welcomeCard.hidden = hasExample();
  const dialog = dialogShell('Start with an example', starter, h('div', { class: 'mx-actions' }, cancelButton()));
  dialog.classList.add('examples-dialog');
  dialog.showModal();
  dialog.querySelector<HTMLButtonElement>('.starter-card:not([hidden])')?.focus();
}
