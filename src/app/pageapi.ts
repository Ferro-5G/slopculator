import { BUILTIN_NAMES, BUILTINS } from '../engine/builtins';
import { cleanSettings, evaluateDocument, type RowInput, type RowResult } from '../engine/document';
import { SETTINGS, type Settings } from '../engine/evaluator';
import { plainValue, type DisplayOpts } from '../engine/format';
import type { ModePref } from '../ui/appearance';
import { USAGE } from '../ui/complete';
import { nextColor, type DocRow } from '../ui/document';
import type { GraphPaneHandle } from './GraphPane';
import { displayPatch, filledRows, makeExprRow, resolveAppearance, sheetAsText, type WebDoc } from './store';

/** What the page API needs from the page. Each call reads the sheet as it is now, not as it was last drawn. */
export interface PageApiHost {
  doc: () => WebDoc;
  /** Changes the lines as one undoable step. */
  setRows: (label: string, rows: (now: readonly DocRow[]) => DocRow[]) => void;
  /** Changes modes or the look, which aren't undo steps. */
  setPrefs: (next: WebDoc) => void;
  clear: () => void;
  graph: () => GraphPaneHandle | null;
}

/** The version of this API, not of the app: it moves when a method changes shape. */
const API_VERSION = '0.5';

/** The old single `theme` value, which scripts written for earlier versions still pass. */
const MODE_OF_THEME: Record<string, { mode: ModePref; pureBlack?: boolean }> = {
  light: { mode: 'light' },
  paper: { mode: 'light' },
  dark: { mode: 'dark' },
  ink: { mode: 'dark', pureBlack: false },
  oled: { mode: 'dark', pureBlack: true },
  system: { mode: 'system' },
};

const HELP = [
  'window.slopculator',
  '  evaluate(expr)            the answer to one expression, without adding it',
  '  lines()                   every line with its result or error',
  '  addLine(text)             adds a line and returns it',
  '  setLines([text, ...])     replaces the sheet',
  '  clear()                   clears the sheet',
  '  text()                    the sheet as plain text',
  '  settings()                the modes in force',
  '  setSettings({ deg, exact, sample, percent, percentOf, complex, lineNames, places, theme })',
  '  functions()               every built-in name',
  '  usage(name)               a built-in\'s signature',
  '  graph.fit() / reset() / png() / names() / view()',
  '  graphReadout(x, y)        what the graph reads at a point on the page',
].join('\n');

/** `window.slopculator`: the sheet for scripts and agents. docs/page-api.md describes it. */
export function createPageApi(host: PageApiHost) {
  const evaluated = (): { rows: DocRow[]; results: RowResult[] } => {
    const doc = host.doc();
    const rows = filledRows(doc.rows);
    return { rows, results: evaluateDocument(rows, doc.settings) };
  };

  const shown = (r: RowResult | undefined): string | undefined =>
    r?.value !== undefined && !r.error ? plainValue(r.value, host.doc().display, r.prob, r.precise) : undefined;

  const lineInfo = (row: DocRow, r: RowResult | undefined, k: number) => ({
    line: k + 1,
    letter: r?.lineName,
    text: row.kind === 'expr' ? row.text : '[table]',
    result: shown(r),
    value: r?.value,
    error: r?.error,
    probability: r?.distProb,
  });

  const lines = () => {
    const { rows, results } = evaluated();
    return rows.map((row, k) => lineInfo(row, results[k], k));
  };

  const settings = () => {
    const doc = host.doc();
    return { ...doc.settings, ...doc.display, theme: resolveAppearance(doc.ui, false).mode };
  };

  return {
    version: API_VERSION,
    help: () => HELP,
    evaluate(expr: string) {
      const doc = host.doc();
      const probe: RowInput[] = [...filledRows(doc.rows), { id: '__probe', kind: 'expr', text: String(expr) }];
      const r = evaluateDocument(probe, doc.settings).at(-1)!;
      if (r.error) return { ok: false, error: r.error };
      if (r.value === undefined) return { ok: true, result: r.graph.length ? '[graph]' : '', value: undefined };
      return { ok: true, result: shown(r), value: r.value, notes: r.notes };
    },
    lines,
    addLine(text: string) {
      host.setRows('Added line', (now) => {
        const kept = filledRows(now);
        return [...kept, makeExprRow(String(text), nextColor(kept))];
      });
      return lines().at(-1);
    },
    setLines(texts: string[]) {
      host.setRows('Replaced sheet', () => (texts.length ? texts.map((t, i) => makeExprRow(String(t), i)) : [makeExprRow('', 0)]));
      return lines();
    },
    clear: () => host.clear(),
    text: () => {
      const { results } = evaluated();
      const { rows, display } = host.doc();
      return sheetAsText(rows, results, display);
    },
    settings,
    setSettings(patch: Partial<Settings & DisplayOpts & { theme: string }>) {
      const { theme, exact, percent, places, ...modes } = patch;
      const doc = host.doc();
      const validModes: Partial<Settings> = {};
      for (const name of Object.keys(SETTINGS) as (keyof Settings)[]) {
        const v = Object.hasOwn(modes, name) ? (modes as Record<string, unknown>)[name] : undefined;
        if (typeof v === 'boolean') validModes[name] = v;
      }
      host.setPrefs({
        ...doc,
        settings: cleanSettings({ ...doc.settings, ...validModes }),
        display: { ...doc.display, ...displayPatch({ exact, percent, places }) },
        ui: { ...doc.ui, ...(typeof theme === 'string' && Object.hasOwn(MODE_OF_THEME, theme) ? MODE_OF_THEME[theme] : undefined) },
      });
      return settings();
    },
    functions: () => [...BUILTIN_NAMES].sort(),
    usage: (name: string) => USAGE.get(name) ?? (BUILTINS[name] ? `${name}(…)` : `No built-in named ${name}`),
    graph: {
      fit: () => host.graph()?.fitAll(),
      reset: () => host.graph()?.reset(),
      png: () => host.graph()?.toDataURL() ?? '',
      names: () => host.graph()?.names() ?? [],
      view: () => host.graph()?.view() ?? { xmin: -10, xmax: 10, ymin: -7, ymax: 7 },
    },
    graphReadout: (x: number, y: number, dx = 0, dy = 0) => host.graph()?.readoutAt(x, y, dx, dy) ?? null,
  };
}

export type PageApi = ReturnType<typeof createPageApi>;

declare global {
  interface Window { slopculator: PageApi }
}
