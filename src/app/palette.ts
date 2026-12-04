import { COMMANDS } from './commands';
import { addMathNode, wide } from './canvas';
import { closePopovers, mountDialog } from './overlay';
import { KEYS, store } from './persistence';
import { GRAPH_RATE_NAMES, MOTION_NAMES } from '../ui/appearance';
import { USAGE, PRIORITY } from '../ui/complete';
import { ROUND_CHOICES } from '../ui/rounding';
import { type FnEntry, pushRecent, functionCatalog, findInsert, searchScore, SHOW_FROM, findDefaults } from '../ui/search';
import { homeOf, TABS } from '../ui/thumbindex';
import { setSetting, MODES, flipMode } from './controls';
import { escapeRegExp } from '../ui/text';
import { h } from './dom';
import { combineAll, runUndo, runRedo, addTable, appendLine } from './edits';
import { copy } from './feedback';
import { duplicateSheet, renameSheet, sheetAsText, exportJSON, importJSON } from './file';
import { copyGraphImage, exportSVG, fitGraph } from './graphpane';
import { switchPadSide } from './keypad';
import { graph } from './layout';
import { insertFromSearch } from './lineeditor';
import { COMBINE_HELP, COMBINE_OPS } from '../ui/combine';
import { openBuilder, openMatrixEditor, openShapeEditor, openVectorEditor } from './editors';
import { phoneGlassActive } from './liquidglass';
import { coarse, kb, narrow } from './platform';
import { showPrivacy } from './privacydialog';
import { focusLine } from './rowviews';
import { setReorder } from './rows';
import { doc } from './sheet';
import { setKeypad, keypadOn, setNodesMode, nodesOn } from './shell';
import { setGraphRate, setMotion } from './theme';
import { ti, toggleTab, flashTab } from './thumb';

interface Command {
  label: string;
  detail: string;
  group: 'Function' | 'Action' | 'Example';
  keys?: string;
  fn?: FnEntry;
  danger?: boolean;
  run: () => void;
}
let recentFns: string[] = (() => {
  try {
    const v = JSON.parse(store.get(KEYS.recentFunctions) ?? '[]');
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
})();
function noteRecent(name: string): void {
  recentFns = pushRecent(recentFns, name);
  store.set(KEYS.recentFunctions, JSON.stringify(recentFns));
}
function paletteCommands(): Command[] {
  const cmds: Command[] = [];
  for (const e of functionCatalog())
    cmds.push({ label: e.name, detail: e.detail || USAGE.get(e.name) || '', group: 'Function', keys: homeOf(e.name) ?? e.bank, fn: e, run: () => { noteRecent(e.name); insertFromSearch(findInsert(e, ti.fluid)); flashTab(e.name); } });
  const action = (label: string, detail: string, run: () => void, keys?: string, danger = false) => cmds.push({ label, detail, group: 'Action', keys, run, danger });
  action('Clear every line', '', COMMANDS.clearAll.run, COMMANDS.clearAll.keys.replace('Backspace', '⌫'), true);
  for (const [op, label, word] of COMBINE_OPS) action(`${word} all lines (${label})`, COMBINE_HELP, () => combineAll(op));
  action('Undo', '', runUndo, 'Ctrl+Z');
  action('Redo', '', runRedo, 'Ctrl+Shift+Z');
  action('Add a normal curve', 'normaldist with a Cumulative probability box', COMMANDS.normalCurve.run, COMMANDS.normalCurve.keys);
  if (wide()) action('Add math node…', '', () => addMathNode());
  if (narrow.matches) action(nodesOn() ? 'Back to list view' : 'Switch to node canvas', 'Toggle the 2D node canvas on a narrow screen', () => setNodesMode(!nodesOn()));
  action('Add a table', 'Outcomes and probabilities, or data columns', addTable);
  action('Matrix builder…', 'Fill in a matrix up to 6×6', openMatrixEditor);
  action('Shape builder…', 'Plot a triangle or polygon from its corners', openShapeEditor);
  action('Vector builder…', 'Build a 2D to 6D vector', openVectorEditor);
  action('Calculus builder…', 'Integral, derivative, or series sum', () => openBuilder('calc'));
  action('Normal curve builder…', 'Normal area, tail, or z-score', () => openBuilder('normal'));
  action('Data list builder…', 'Paste or type a list of numbers', () => openBuilder('data'));
  action('Probability builder…', 'Binomial or Poisson probability', () => openBuilder('chance'));
  action('HVAC builder…', 'Superheat, subcool, moist air, coil, or duct', () => openBuilder('hvac'));
  action('Toggle degrees / radians', doc.settings.deg ? 'Now: degrees' : 'Now: radians', () => flipMode(MODES.angle), 'Ctrl+Alt+D');
  action('Toggle exact answers', 'Fractions, √ and π forms', () => flipMode(MODES.answers), 'Ctrl+Alt+E');
  action('Percent: of the number / as a number', MODES.addPercent.on() ? 'Now: of the number, 80 + 15% = 92' : 'Now: as a number, 80 + 15% = 80.15', () => flipMode(MODES.addPercent));
  action('Toggle sample SD', doc.settings.sample ? 'Now: sample (÷ n−1)' : 'Now: population (÷ n)', () => flipMode(MODES.sd), 'Ctrl+Alt+M');
  action('Toggle probabilities as %', '', () => flipMode(MODES.percent), 'Ctrl+Alt+P');
  action('Toggle line letters', 'Line 1 is A, line 2 is B, …', () => flipMode(MODES.letters), 'Ctrl+Alt+L');
  action('Toggle complex numbers', '√(−1) = i', () => flipMode(MODES.complex));
  for (const pl of ROUND_CHOICES) action(pl === null ? 'Round: automatic' : `Round to ${pl} decimal place${pl === 1 ? '' : 's'}`, '', () => setSetting(() => { doc.display.places = pl; }));
  for (const [m, name] of MOTION_NAMES) action(`Motion: ${name}`, m === 'reduced' ? 'Quick fades without bounce or slide' : '', () => setMotion(m));
  for (const [r, name] of GRAPH_RATE_NAMES) action(`Graph frame rate: ${name}`, r === '60' ? 'A little less battery while the graph moves' : "The display's full rate while the graph moves", () => setGraphRate(r));
  action('Fit the graph', 'Zoom to what is plotted', () => fitGraph(), 'Ctrl+Alt+F');
  action('Reset the graph', 'Back to −10 … 10', () => graph.reset(true));
  action('Save the graph as PNG', '', () => graph.exportPNG());
  action('Copy the graph image', '', copyGraphImage, 'C in the graph');
  action('Save the graph as SVG', 'Vector image', exportSVG);
  action('Clear pinned labels', '', () => graph.clearPins());
  action('Show or hide the keypad', '', COMMANDS.toggleKeypad.run, COMMANDS.toggleKeypad.keys);
  action('Show or hide the graph', '', COMMANDS.toggleGraph.run, COMMANDS.toggleGraph.keys);
  if (coarse.matches) action('Reorder lines', '', () => setReorder(true));
  action('New sheet', '', COMMANDS.newSheet.run, COMMANDS.newSheet.keys, true);
  action('Save sheet', '', COMMANDS.saveSheet.run, COMMANDS.saveSheet.keys);
  action('Duplicate sheet', '', duplicateSheet);
  action('Rename sheet…', '', renameSheet);
  action('Open sheet…', '', COMMANDS.openSheet.run, COMMANDS.openSheet.keys);
  action('History', '', COMMANDS.history.run, COMMANDS.history.keys);
  action('Switch number pad side', 'Keys laid out for the right thumb or mirrored for the left', switchPadSide);
  action('Copy sheet as text', '', () => copy(sheetAsText()));
  action('Export sheet…', 'JSON file', exportJSON);
  action('Import sheet…', 'JSON file', importJSON);
  action('Keyboard shortcuts', '', COMMANDS.help.run, COMMANDS.help.keys);
  action('Privacy', '', showPrivacy);
  TABS.forEach((t, i) => action(`Keypad: ${t.name}`, t.subtitle, () => { if (!keypadOn()) setKeypad(true); if (ti.tab !== i) toggleTab(i, true); }, `Ctrl+Alt+${i + 1}`));
  const example = (label: string, lines: string[], detail: string) => cmds.push({ label, detail, group: 'Example', run: () => { for (const l of lines) appendLine(l); } });
  example('Shade a normal curve', ['μ = 400', 'σ = 50', 'normaldist(μ, σ)'], 'Mean and SD sliders with a normal curve');
  example('z-score and area', ['zscore(180, 280, 40)', 'normalcdf(-inf, ans)'], 'z-score, then left-tail area');
  example('Binomial probability', ['binompdf(10, 0.5, 6)', 'binomcdf(10, 0.5, 6)'], 'Exactly 6 and at most 6 in 10 flips');
  example('Compound interest', ['compound(1000, 0.05, 12, 10)', 'solve(1000(1 + 0.05/12)^(12t) = 2000, t)'], 'Future value, then time to double');
  example('Graph a sine wave with sliders', ['a = 2', 'b = 1', 'y = a sin(b x)'], 'Drag a and b');
  example('Matrix inverse', ['A = [[1, 2], [3, 4]]', 'det(A)', 'inv(A)'], 'Define a matrix and invert it');
  example('Drag a parabola\'s vertex', ['h = 1', 'k = -2', 'y = (x - h)^2 + k', '(h, k)'], 'Grab the ringed point on the graph and move it');
  example('HVAC: moist air from a sling reading', ['psychwb(75, 62.6)', 'psych(75, 50, 5280)'], 'Sea level and 5280 ft');
  example('HVAC: check a refrigerant charge', ['superheat("R410A", 118, 50)', 'subcool("R410A", 340, 95)', 'targetsuperheat(62, 85)'], 'Gauge pressures and line temperatures');
  example('HVAC: cooling coil load', ['coil(1200, 75, 50, 55, 90)', 'sensibleheat(1200, 20)'], 'Load, tons, and condensate');
  example('HVAC: size a duct', ['ductsize(1000, 0.1)', 'ductvel(1000, 14)', 'eqdia(18, 10)'], '1000 CFM at 0.1 in. w.c. per 100 ft');
  example('HVAC: refrigeration cycle', ['refcycle("R454B", 45, 105, 10, 10, 70)', 'ptchart("R454B", 45)'], 'COP, EER, kW/ton, discharge temperature');
  example('HVAC: psychrometric chart', ['y = grains(x, 100)', 'y = grains(x, 50)', 'y = grains(x, 25)'], '100%, 50%, and 25% RH');
  // The homework guide (docs/guide.md), one example per typical problem, tagged by unit.
  example('Unit 7: change of base', ['log_3(81)', 'ln(81)/ln(3)'], 'log₃ 81 two ways');
  example('Unit 7: doubling time', ['solve(1000(1 + 0.05/12)^(12t) = 2000, t)'], 'Monthly compounding at 5%');
  example('Unit 8: rational function', ['y = 1/(x - 2) + 3'], 'Asymptotes at x = 2 and y = 3');
  example('Unit 9: arithmetic sequence and sum', ['seq(2n + 1, n, 1, 4)', 'sum(2n + 1, n, 1, 20)'], 'Terms, then a partial sum');
  example('Unit 9: geometric sequence', ['a(n) = 3·2^(n − 1)', 'a(5)', 'sum(a(n), n, 1, 5)'], 'Define it, use it, add it up');
  example('Unit 10: circle and ellipse', ['x^2 + y^2 = 25', 'x^2/9 + y^2/4 = 1'], 'Conics as equations');
  example('Unit 11: list statistics', ['L = {2, 4, 4, 4, 5, 5, 7, 9}', 'mean(L)', 'sdp(L)', 'fivenum(L)'], 'Mean, population SD, box plot');
  example('Unit 11: empirical rule vs exact', ['empirical(400, 50, 350, 500)', 'normalcdf(350, 500, 400, 50)'], '0.815 by the rule, 0.8186 exact');
  example('Unit 11: percentile score', ['invNorm(0.9, 100, 15)'], 'The 90th percentile when μ = 100, σ = 15');
  example('Unit 11: expected value of a game', ['EV({-1, 5}, {0.8, 0.2})', 'netgain({0, 10}, {0.9, 0.1}, 2)'], 'Average outcome, then net of the cost');
  example('Unit 12: solve a system', ['linsolve([[2, 1], [1, 3]], [3, 5])'], '2x + y = 3, x + 3y = 5');
  example('Unit 12: transform a triangle', ['T = polygon((0,0), (2,0), (1,2))', 'rotation(90) * T', 'dilation(2) * T'], 'Rotate and dilate a shape');
  example('Unit 13: unit circle, exact', ['unitcircle(60)', 'unitcircle(135)'], 'Turn on Exact for √ forms');
  example('Unit 13: transformed sine with sliders', ['a = 2', 'b = 3', 'c = 0', 'd = 1', 'y = a sin(b(x − c)) + d', 'trigform(a, b, c, d)'], 'Drag the sliders');
  return cmds;
}
/** Higher is better; -1 is no match. */
function fuzzy(q: string, text: string): number {
  if (!q) return 0;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 1000 - t.length;
  const at = (w: string) => { const m = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}`, 'u').exec(t); return m ? m.index + m[1].length : -1; };
  const i0 = at(q);
  if (i0 > 0) return 700 - i0 - t.length / 10;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => at(w) >= 0)) return 400 - t.length / 10;
  return -1;
}
type LayerGroup = Command['group'];
const LAYERS: readonly { id: LayerGroup; short: string; label: string }[] = [
  { id: 'Function', short: 'f(x)', label: 'Functions' },
  { id: 'Action', short: 'do', label: 'Actions' },
  { id: 'Example', short: 'try', label: 'Examples' },
];
const SEARCH_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

export function openPalette(): void {
  if (document.querySelector('dialog.palette[open]')) return;
  closePopovers();
  const all = paletteCommands();
  const glassMode = phoneGlassActive();
  const input = h('input', { class: 'pal-input', type: 'text', placeholder: glassMode ? 'Search' : 'Search functions, actions, and examples', spellcheck: 'false', autocomplete: 'off',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list', 'aria-label': 'Command palette' });
  const list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' });
  let activeLayer: LayerGroup | null = null;
  let ghostEl: HTMLElement | null = null;
  let scopeBadge: HTMLButtonElement | null = null;
  let barEl: HTMLElement | null = null;
  let dialog: HTMLDialogElement;

  const setLayer = (next: LayerGroup | null) => {
    activeLayer = activeLayer === next ? null : next;
    sel = input.value.trim() || activeLayer || recentFns.length ? 0 : -1;
    draw();
    input.focus();
  };

  if (glassMode) {
    const iconWrap = h('span', { class: 'pal-lens', 'aria-hidden': 'true' });
    iconWrap.innerHTML = SEARCH_SVG;
    ghostEl = h('span', { class: 'pal-ghost', 'aria-hidden': 'true' });
    scopeBadge = h('button', { type: 'button', class: 'pal-scope', hidden: true, 'aria-label': 'Clear filter' });
    scopeBadge.addEventListener('mousedown', (e) => e.preventDefault());
    scopeBadge.addEventListener('click', () => setLayer(null));
    const fieldWrap = h('div', { class: 'pal-field-wrap' }, scopeBadge, input, ghostEl);
    const barRow = h('div', { class: 'pal-bar-row' }, iconWrap, fieldWrap);
    const drops = LAYERS.map((layer, idx) => {
      const btn = h('button', {
        type: 'button',
        class: `pal-drop d${idx}`,
        'data-glass-drop': '',
        'aria-label': `Filter by ${layer.label}`,
      }, layer.short);
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => setLayer(layer.id));
      return btn;
    });
    const closeBtn = h('button', { type: 'button', class: 'pal-close', 'aria-label': 'Close Find' }, '×');
    closeBtn.addEventListener('click', () => dialog.close());
    barEl = h('div', { class: 'pal-bar' }, barRow, ...drops, closeBtn);
    const sheetEl = h('div', { class: 'pal-glass-sheet' }, list);
    dialog = h('dialog', { class: 'palette pal-glass', 'aria-label': 'Command palette' }, barEl, sheetEl);
  } else {
    dialog = h('dialog', { class: 'palette', 'aria-label': 'Command palette' }, input, list);
  }

  if (coarse.matches) input.inputMode = 'search';
  let shown: Command[] = [];
  // Nothing chosen yet and nothing typed: nothing is selected, so Enter on a fresh palette does nothing (it once inserted
  // ln()). With recent functions the newest is selected, ready to insert again.
  let sel = recentFns.length ? 0 : -1;
  const syncGlassUi = (q: string) => {
    if (!glassMode || !barEl) return;
    const apart = !q && !activeLayer;
    barEl.classList.toggle('budding', apart);
    if (scopeBadge) {
      const layer = LAYERS.find((l) => l.id === activeLayer);
      scopeBadge.hidden = !layer;
      scopeBadge.textContent = layer ? `${layer.label} ×` : '';
    }
    if (ghostEl) {
      const top = q && shown[0] ? shown[0] : null;
      const raw = input.value;
      if (top && raw && top.label.toLowerCase().startsWith(raw.toLowerCase()) && top.label.length > raw.length) {
        ghostEl.replaceChildren(
          h('span', { class: 'pal-ghost-pad' }, raw),
          h('span', { class: 'pal-ghost-tail' }, top.label.slice(raw.length)),
        );
      } else {
        ghostEl.replaceChildren();
      }
    }
  };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const pool = activeLayer ? all.filter((c) => c.group === activeLayer) : all;
    const rank = (c: Command): number => {
      if (!c.fn) return Math.max(fuzzy(q, c.label), fuzzy(q, c.detail) - 300, c.keys ? fuzzy(q, c.keys) - 400 : -1);
      const s = searchScore(q, c.fn);
      return s < SHOW_FROM ? -1 : s + (PRIORITY.includes(c.label) ? 40 : 0);
    };
    const scored = pool
      .map((c) => ({ c, s: q ? rank(c) : 0 }))
      .filter((x) => x.s >= 0 || !q)
      .sort((a, b) => b.s - a.s || (a.c.group === b.c.group ? 0 : a.c.group === 'Action' ? -1 : 1));
    if (!q) {
      const fns = new Map(pool.filter((c) => c.fn).map((c) => [c.label, c]));
      const first = findDefaults(pool.flatMap((c) => (c.fn ? [c.fn] : [])), recentFns).map((e) => fns.get(e.name)!).filter(Boolean);
      const rest = pool.filter((c) => !c.fn);
      shown = [...first, ...rest.filter((c) => !c.danger), ...rest.filter((c) => c.danger)].slice(0, 60);
    } else shown = scored.slice(0, 60).map((x) => x.c);
    sel = Math.min(sel, shown.length - 1);
    list.replaceChildren(...shown.map((c, i) => {
      const item = h('div', { class: `pal-item${i === sel ? ' sel' : ''}`, role: 'option', id: `pal-${i}`, 'aria-selected': String(i === sel) },
        h('span', { class: `pal-tag ${c.group.toLowerCase()}` }, c.group === 'Function' ? 'f(x)' : c.group === 'Action' ? 'do' : 'try'),
        h('span', { class: 'pal-label' }, c.label),
        h('span', { class: 'pal-detail' }, c.detail),
        c.keys ? h('kbd', { class: c.fn && homeOf(c.fn.name) ? 'pal-keys home' : 'pal-keys' }, kb(c.keys)) : null,
      );
      item.addEventListener('mousedown', (e) => { e.preventDefault(); sel = i; choose(); });
      item.addEventListener('mousemove', () => { if (sel !== i) { sel = i; mark(); } });
      return item;
    }));
    if (!shown.length) list.append(h('div', { class: 'pal-empty' }, 'No matches.'));
    input.setAttribute('aria-activedescendant', shown.length && sel >= 0 ? `pal-${sel}` : '');
    syncGlassUi(q);
  };
  const mark = () => {
    list.querySelectorAll('.pal-item').forEach((el, i) => { el.classList.toggle('sel', i === sel); el.setAttribute('aria-selected', String(i === sel)); });
    input.setAttribute('aria-activedescendant', `pal-${sel}`);
    list.querySelector('.pal-item.sel')?.scrollIntoView({ block: 'nearest' });
  };
  const choose = () => {
    const c = shown[sel];
    if (!c) return;
    dialog.close();
    if (c.group === 'Function') focusLine();
    c.run();
  };
  input.addEventListener('input', () => { sel = input.value.trim() || activeLayer || recentFns.length ? 0 : -1; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && !input.value && activeLayer) {
      e.preventDefault();
      activeLayer = null;
      sel = recentFns.length ? 0 : -1;
      draw();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      sel = sel < 0 ? (e.key === 'ArrowDown' ? 0 : shown.length - 1) : (sel + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      mark();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose();
    }
  });
  dialog.addEventListener('close', () => {
    if (!document.activeElement || document.activeElement === document.body) focusLine();
  });
  dialog.addEventListener('mousedown', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  mountDialog(dialog);
  draw();
  dialog.showModal();
  input.focus();
}
