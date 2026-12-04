import { initOverlay } from './overlay';
import { initAgentapi, linesFromUrl } from './agentapi';
import { initCommands } from './commands';
import { buildMenu, initFile } from './file';
import { initGraphpane, restoreLeft } from './graphpane';
import { fitKeyLabels, buildKeypad, initKeypad } from './keypad';
import { graph } from './layout';
import { initCanvas, layoutCanvas } from './canvas';
import { composerRowId, initComposer } from './composer';
import { firstRunExample } from './example';
import { initLineoutput } from './lineoutput';
import { initListscroll } from './listscroll';
import { initListtools } from './listtools';
import { rebuildRows, initRows } from './rows';
import { focusRow, views } from './rowviews';
import { fitBar, initSettings } from './settings';
import { connectScreen, recompute } from './sheet';
import { renderResults } from './render';
import { applyUI, initShell } from './shell';
import { applyTheme, initTheme } from './theme';
import { initEdits } from './edits';
import { initLiquidGlass } from './liquidglass';
import { initThumb } from './thumb';

/**
 * Starts the app, synchronously. Modules only declare things when they load: elements, functions, tables, and the
 * sheet read from storage. Everything that reaches outside its module (the listeners on document and window, the bar's
 * assembly, the first render) runs here, in this order.
 */
export function boot(): void {
  connectScreen({ rebuildRows, renderResults, focusRow, inputOf: (id) => views.get(id)?.input });
  initOverlay();
  initListscroll();
  initGraphpane();
  initFile();
  initEdits();
  initSettings();
  initTheme();
  initShell();
  initListtools();
  initRows();
  initLineoutput();
  initKeypad();
  initThumb();
  initCommands();
  initAgentapi();
  // Canvas text can't use a web font until it has loaded, so the plot redraws once they have.
  void document.fonts.ready.then(() => { graph.refreshTheme(); fitKeyLabels(); fitBar(); layoutCanvas(); });
  // A look's faces load when it's first chosen, after its refit: fold the bar again once they're in. A face a line
  // first uses (an italic, a weight) loads late too, and initLineoutput's listener, which runs before this one, has just
  // re-measured the lines with it: lay the canvas out in the same task, so no frame shows wires to the old sizes.
  document.fonts.addEventListener('loadingdone', () => { fitBar(); layoutCanvas(); });
  applyTheme();
  restoreLeft();
  buildMenu();
  buildKeypad();
  initComposer();
  initCanvas();
  firstRunExample();
  applyUI();
  rebuildRows();
  recompute();
  linesFromUrl();
  initLiquidGlass();
  requestAnimationFrame(() => focusRow(composerRowId()));
}
