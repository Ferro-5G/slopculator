import { DIV } from '../ui/keypad';
import { USAGE } from '../ui/complete';
import { matrixAddRow } from '../ui/slots';
import { FLUIDS, TABS, ROW1, type Tile, tileKey, faceRuns, tileLabel, tileCaption, tileFor, hasFluidChips } from '../ui/thumbindex';
import { h } from './dom';
import { pulse } from './feedback';
import { keyButton, runKeyAction } from './keypad';
import { tape, keypadEl } from './layout';
import { openBuilder } from './editors';
import { editText, insertFromSearch } from './lineeditor';
import { coarse, narrow, kb } from './platform';
import { focusLine, views } from './rowviews';
import { activeId, doc } from './sheet';
import { toggleSysKeyboard } from './shell';

export const ti = { tab: null as number | null, page: 0, fluid: FLUIDS[0].key.ins! };
export const tiRows = h('div', { class: 'ti-rows' });
export const tiPage = h('div', { class: 'ti-page', id: 'ti-page', role: 'dialog', hidden: true });
export const tiTabs: HTMLButtonElement[] = [];
/** The second row of keys: the five function tabs and ÷. */
export const deckBar = h('div', { class: 'krow deck-bar', role: 'group', 'aria-label': 'Function tabs' });
const DECK_COLS = 3;
export function buildThumbRows(): void {
  tiTabs.length = 0;
  TABS.forEach((t, i) => {
    const b = h('button', {
      type: 'button', class: 'key fn word ti-tab',
      'aria-label': t.name, 'aria-description': t.subtitle, 'aria-expanded': 'false', 'aria-controls': 'ti-page', 'aria-haspopup': 'dialog',
    }, h('span', { class: 'kl' }, t.name));
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      toggleTab(i, e.detail === 0);
    });
    tiTabs.push(b);
  });
  tiRows.replaceChildren(h('div', { class: 'ti-row', role: 'group', 'aria-label': 'Everyday keys' }, ...ROW1.map((k) => keyButton(k))));
  deckBar.replaceChildren(...(doc.ui.padLeft ? [keyButton(DIV), ...tiTabs] : [...tiTabs, keyButton(DIV)]));
  syncTabs();
}
export function syncTabs(): void {
  tiTabs.forEach((b, i) => {
    b.classList.toggle('lit', ti.tab === i);
    b.setAttribute('aria-expanded', String(ti.tab === i));
  });
}

export function toggleTab(i: number, keyboard = false): void {
  if (coarse.matches && doc.ui.sysKeyboard) toggleSysKeyboard();
  if (ti.tab === i) { closeThumb(); return; }
  const was = ti.tab;
  ti.tab = i;
  ti.page = 0;
  syncTabs();
  drawThumbPage();
  tiPage.hidden = false;
  keypadEl.classList.add('deck-open');
  placeThumbPage();
  // The page comes in from the side of the deck it left: the number pad counts as left of every tab.
  tiPage.style.setProperty('--ti-dx', String(Math.sign(i - (was ?? -1))));
  pulse(tiPage, 'ti-in');
  if (keyboard) tiPage.querySelector<HTMLElement>(narrow.matches ? '.ti-grid .ti-tile, .ti-seg[aria-selected=true]' : '.ti-grid .ti-tile')?.focus({ preventScroll: true });
}
export function turnPage(dir: number): void {
  if (ti.tab === null) return;
  const n = TABS[ti.tab].pages.length;
  if (n < 2) return;
  const onTile = (document.activeElement as HTMLElement | null)?.classList.contains('ti-tile');
  const onSeg = (document.activeElement as HTMLElement | null)?.classList.contains('ti-seg');
  ti.page = (ti.page + dir + n) % n;
  drawThumbPage();
  placeThumbPage();
  if (onTile) tiPage.querySelector<HTMLElement>('.ti-tile')?.focus({ preventScroll: true });
  else if (onSeg) tiPage.querySelector<HTMLElement>('.ti-seg[aria-selected=true]')?.focus({ preventScroll: true });
}
export function closeThumb(): void {
  if (ti.tab === null) return;
  const hadFocus = tiPage.contains(document.activeElement);
  ti.tab = null;
  syncTabs();
  tiPage.hidden = true;
  keypadEl.classList.remove('deck-open');
  if (hadFocus) focusLine();
}
function chooseTile(tile: Tile): void {
  closeThumb();
  const view = activeId ? views.get(activeId) : undefined;
  const inp = view?.input;
  if (tile.matrixRow && inp) {
    const added = matrixAddRow(inp.value, inp.selectionStart ?? inp.value.length);
    if (added) {
      editText(inp, added.text, 0, inp.value.length);
      inp.setSelectionRange(added.caret, added.caret);
      view?.refresh?.();
      return;
    }
  }
  const k = tileKey(tile, ti.fluid);
  if (k.action) runKeyAction(k.action);
  else insertFromSearch(k.ins ?? k.label);
}

function drawThumbPage(): void {
  if (ti.tab === null) return;
  const t = TABS[ti.tab];
  const pg = t.pages[Math.min(ti.page, t.pages.length - 1)];
  const tapButton = (b: HTMLElement) => { b.addEventListener('mousedown', (e) => e.preventDefault()); return b; };
  const head = t.pages.length > 1
    ? h('div', { class: 'ti-segs', role: 'tablist', 'aria-label': `${t.name} pages` }, ...t.pages.map((q, j) => {
      const b = tapButton(h('button', { type: 'button', role: 'tab', class: 'ti-seg', 'aria-selected': String(j === ti.page), tabindex: j === ti.page ? '0' : '-1' }, q.name));
      b.addEventListener('click', () => {
        if (ti.page === j) return;
        ti.page = j;
        drawThumbPage();
        placeThumbPage();
        tiPage.querySelector<HTMLElement>('.ti-seg[aria-selected=true]')?.focus({ preventScroll: true });
      });
      return b;
    }))
    : h('span', { class: 'ti-title' }, t.subtitle);
  const back = tapButton(h('button', { type: 'button', class: 'ti-back', 'aria-label': 'Back to the number pad', title: 'Back to the number pad (Esc)' }, '123'));
  back.addEventListener('click', () => closeThumb());
  const chips = hasFluidChips(pg)
    ? h('div', { class: 'ti-chips', role: 'radiogroup', 'aria-label': 'Refrigerant' }, h('span', { class: 'ti-chips-label', 'aria-hidden': 'true' }, 'Fluid'), ...FLUIDS.map((f) => {
      const on = f.key.ins === ti.fluid;
      const b = tapButton(h('button', { type: 'button', role: 'radio', class: 'ti-chip', 'aria-checked': String(on), 'aria-label': `R-${f.label}` }, f.label));
      b.addEventListener('click', () => { ti.fluid = f.key.ins!; drawThumbPage(); placeThumbPage(); });
      return b;
    }))
    : null;
  const note = h('div', { class: 'ti-note', 'aria-live': 'polite' });
  const resetNote = () => { note.replaceChildren(); };
  const setNote = (sig: string, what: string) => {
    note.replaceChildren(h('b', { class: 'ti-note-sig' }, sig), ' ', h('span', { class: 'ti-note-what' }, what));
  };
  const helpFor = (tile: Tile) => {
    const k = tileKey(tile, ti.fluid);
    const callOf = (txt: string) => /^[A-Za-z_]\w*\([^)]*\)/.exec(txt)?.[0];
    const title = k.title ? kb(k.title) : '';
    const usage = USAGE.get(tile.name) ?? '';
    const sig = callOf(usage) ?? callOf(title) ?? tile.name;
    const rest = (txt: string) => { const c = callOf(txt); return (c ? txt.slice(c.length) : txt).replace(/^\s*[:=—-]?\s*/, ''); };
    const what = rest(title) || rest(usage) || tile.say;
    return { sig, what };
  };
  const grid = h('div', { class: 'ti-grid' }, ...pg.tiles.map((tile) => {
    const face = h('span', { class: 'ti-face' }, ...faceRuns(tile.face).map((r) => (r.sub ? h('sub', {}, r.text) : r.text)));
    const b = tapButton(h('button', { type: 'button', class: 'ti-tile', 'aria-label': tileLabel(tile) }, face, h('span', { class: 'ti-name', 'aria-hidden': 'true', hidden: !tileCaption(tile) }, tile.name)));
    const enter = () => { const { sig, what } = helpFor(tile); setNote(sig, what); };
        b.addEventListener('click', () => chooseTile(tile));
    b.addEventListener('mouseenter', enter);
    b.addEventListener('focus', enter);
    b.addEventListener('mouseleave', resetNote);
    b.addEventListener('blur', resetNote);
    return b;
  }));
  const editor = pg.editor;
  let hero: HTMLElement | null = null;
  if (editor) {
    hero = tapButton(h('button', { type: 'button', class: 'ti-tile ti-editor ti-hero', 'aria-label': editor.label, title: editor.title },
      h('span', { class: 'ti-hero-copy' }, h('span', { class: 'ti-face' }, editor.face), h('span', { class: 'ti-name', 'aria-hidden': 'true' }, editor.name)),
      h('span', { class: 'ti-hero-chev', 'aria-hidden': 'true' }, '›')));
    hero.addEventListener('click', () => { closeThumb(); openBuilder(editor.editor, editor.mode); });
    hero.addEventListener('mouseenter', () => setNote(editor.face, editor.title));
    hero.addEventListener('focus', () => setNote(editor.face, editor.title));
    hero.addEventListener('mouseleave', resetNote);
    hero.addEventListener('blur', resetNote);
  }
  const scroll = h('div', { class: 'ti-scroll' }, hero ?? '', grid);
  tiPage.setAttribute('aria-label', t.pages.length > 1 ? `${t.name}: ${pg.name}` : t.name);
  tiPage.replaceChildren(h('div', { class: 'ti-strip' }, back, head), chips ?? '', scroll, note);
}
export function placeThumbPage(): void {
  if (ti.tab === null || tiPage.hidden) return;
  tiPage.style.setProperty('--ti-cols', String(DECK_COLS));
  fitTiles();
}
/** A face or name too wide for its tile shrinks to fit rather than run off it: a face to 10 px, a name to 8.25 (¾ of 11, as iOS). */
function fitTiles(): void {
  const els = [...tiPage.querySelectorAll<HTMLElement>('.ti-face, .ti-name, .ti-seg')];
  for (const e of els) e.style.fontSize = '';
  const fits = els.map((e) => [e, e.clientWidth && e.scrollWidth > e.clientWidth ? parseFloat(getComputedStyle(e).fontSize) * (e.clientWidth / e.scrollWidth) * 0.97 : 0] as const);
  for (const [e, px] of fits) if (px) e.style.fontSize = `${Math.max(e.classList.contains('ti-face') ? 10 : 8.25, Math.floor(px * 10) / 10)}px`;
}
export function flashTab(name: string): void {
  const at = tileFor(name);
  const tab = at ? tiTabs[at.tab] : undefined;
  if (!tab) return;
  tab.classList.remove('found');
  void tab.offsetWidth;
  tab.classList.add('found');
  setTimeout(() => tab.classList.remove('found'), 2000);
}

export function initThumb(): void {
  // buildKeypad() puts tiPage over the number pad, under the tabs.
  new ResizeObserver(() => placeThumbPage()).observe(tape);
  tiPage.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const tab = ti.tab !== null ? tiTabs[ti.tab] : null;
      closeThumb();
      if (narrow.matches) tab?.focus();
      else focusLine();
      return;
    }
    if (e.ctrlKey && e.altKey) return;
    const seg = (e.target as HTMLElement).closest('.ti-seg');
    if (seg && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && ti.tab !== null) {
      e.preventDefault();
      const n = TABS[ti.tab].pages.length;
      (tiPage.querySelectorAll<HTMLButtonElement>('.ti-seg')[(ti.page + (e.key === 'ArrowRight' ? 1 : n - 1)) % n])?.click();
      return;
    }
    if (!e.key.startsWith('Arrow') || e.altKey || e.metaKey || e.ctrlKey) return;
    const tiles = [...tiPage.querySelectorAll<HTMLButtonElement>('.ti-tile')];
    const at = tiles.indexOf(document.activeElement as HTMLButtonElement);
    const cols = getComputedStyle(tiPage.querySelector('.ti-grid')!).gridTemplateColumns.split(' ').length || 4;
    if (at < 0) {
      if (e.key === 'ArrowDown' && tiles[0]) { e.preventDefault(); tiles[0].focus(); }
      return;
    }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key] ?? 0;
    const to = at + step;
    e.preventDefault();
    if (to >= 0 && to < tiles.length) tiles[to].focus();
    else if (e.key === 'ArrowDown' && Math.floor(at / cols) < Math.floor((tiles.length - 1) / cols)) tiles[tiles.length - 1].focus();
    else if (e.key === 'ArrowUp') (tiPage.querySelector<HTMLElement>('.ti-seg[aria-selected=true], .ti-chip[aria-checked=true]') ?? tiPage.querySelector<HTMLElement>('.ti-back'))?.focus();
  });
}
