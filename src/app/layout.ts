import { Graph } from './graph';
import { h } from './dom';

// The shell. A wide window is a full-bleed split: the top bar, then the sheet's column (its head, the lines with their
// answers, the docked composer and the keypad) and the stage, which holds the graph or, in Nodes, the canvas. A narrow
// window shows one of the two at a time, chosen by the tab bar at its foot (src/app/shell.ts).
export const app = document.getElementById('app')!;
export const modeBar = h('header', { class: 'modebar' });
export const listEl = h('div', { class: 'rows', role: 'list' });
export const listTools = h('div', { class: 'list-tools' });
export const keypadEl = h('section', { class: 'keypad', id: 'keypad' });
/** The lines' viewport: the sheet's scrolling list, or in Nodes the canvas, which clips its world and takes the pan and zoom gestures. */
export const tape = h('div', { class: 'tape' }, listEl);
export const sheetCount = h('span', { class: 'sheet-count' });
/** Over the lines: the sheet's name (src/app/file.ts), how many there are, and the buttons that add to them or clear them (src/app/listtools.ts). */
export const sheetHead = h('div', { class: 'sheet-head' }, sheetCount, listTools);
/** In Nodes the lines are cards on the stage, and this list of them keeps their order in the sheet's column. */
export const railList = h('div', { class: 'rail-list', role: 'list', 'aria-label': 'Sheet lines', hidden: true });
/** Where the composer docks; src/app/composer.ts fills it. */
export const composerDock = h('div', { class: 'composer-dock' });
export const leftPane = h('section', { class: 'left', 'aria-label': 'Sheet' }, sheetHead, tape, railList, composerDock, keypadEl);
export const graphHost = h('div', { class: 'graph-host' });
export const graphTools = h('div', { class: 'graph-tools' });
export const graphChips = h('div', { class: 'graph-chips', role: 'toolbar', 'aria-label': 'Plotted lines', hidden: true });
export const marksHint = h('div', { class: 'marks-hint', 'aria-hidden': 'true' }, h('kbd', {}, '['), ' ', h('kbd', {}, ']'), ' step through points');
export const graphSliders = h('div', { class: 'graph-sliders', role: 'group', 'aria-label': 'Sliders', hidden: true });
/** What sits over or under the plot. On a phone it floats, and the graph is told how much it covers. */
export const graphDock = h('div', { class: 'graph-dock' }, graphChips, graphSliders, graphTools);
/** On the canvas the graph is a card, with a bar to drag it by, its tools, and a corner to resize it by. */
export const graphUnpin = h('button', {
  type: 'button',
  class: 'blk-unpin',
  title: 'Reset graph layout',
  'aria-label': 'Reset graph position and size',
  hidden: true,
}, 'Auto');
export const graphGrip = h('div', { class: 'blk-grip' },
  h('span', { class: 'blk-grip-dots', 'aria-hidden': 'true' }),
  h('span', { class: 'blk-grip-title', 'aria-hidden': 'true' }, 'Graph'),
  graphUnpin,
);
export const graphResize = h('div', { class: 'blk-resize', 'aria-hidden': 'true' });
export const graphPane = h('section', { class: 'graph-pane', 'aria-label': 'Graph' }, graphGrip, graphHost, graphDock, marksHint, graphResize);
export const splitter = h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize the sheet', title: 'Drag to resize. Double-click to reset.' });
/** The right of a wide window, and the Graph and Nodes tabs of a narrow one. */
export const stage = h('div', { class: 'stage' });
export const main = h('main', { class: 'main' }, leftPane, splitter, stage);
export const toast = h('div', { class: 'toast', role: 'status' });
toast.inert = true;
/** A narrow window's tabs: Sheet, Graph and Nodes (src/app/shell.ts). */
export const tabBar = h('nav', { class: 'tab-bar', 'aria-label': 'View' });
app.append(modeBar, main, tabBar, toast);
// Each line carries its curve's color, so the plot draws no names over them, at any width.
export const graph = new Graph(graphHost, () => true);
/** The example's own small graph, under its lines: only the example's curves draw on it. */
export const exampleGraphHost = h('div', { class: 'example-graph-host' });
export const exampleGraphPane = h('section', { class: 'blk-example-graph', 'aria-label': 'Example graph' }, exampleGraphHost);
export const exampleGraph = new Graph(exampleGraphHost, () => true);
exampleGraph.canvas.className = 'example-graph-canvas';
export const announcer = h('div', { class: 'sr-only', 'aria-live': 'polite', role: 'status' });
app.append(announcer);
