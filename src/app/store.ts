import { evaluateDocument, type RowInput, type RowResult } from '../engine/document';
import { paletteCurve, paletteFor } from '../ui/palettes';
import { newTableColumns } from '../ui/tables';
import type { Settings } from '../engine/evaluator';
import type { DisplayOpts } from '../engine/format';
import {
  blankBody,
  asObject,
  cleanAppearance,
  cleanSheetName,
  cleanBody,
  cleanSheetView,
  CURRENT_SHEET_KEY,
  hasSheetRows,
  nextColor,
  restoreDoc,
  restoredSheetName,
  saveFailureReporter,
  SAVED_SHEETS_FAILED,
  sheetAsText,
  sheetStore,
  storedSheetName,
  type AppearancePrefs,
  type DocBody,
  type DocRow,
  type KeyValueStorage,
  type SavedSheet,
  type SheetView,
} from '../ui/document';
import {
  addEntry,
  historyStore,
  HISTORY_KEY,
  removeEntry,
  shouldRecord,
  fullAnswer,
  type HistoryEntry,
} from '../ui/history';
import { isExampleRow } from '../ui/canvas';
import { starterRows, WELCOME } from '../ui/starters';
import { appearanceOf, motionOf, type ColorPref, type ModePref, type MotionPref } from '../ui/appearance';
import { ROUND_MAX } from '../ui/rounding';
import { pushRecent } from '../ui/search';

export interface WebDoc extends DocBody<DocRow> {
  ui: AppearancePrefs & SheetView;
}

export const STORAGE_KEYS = {
  document: 'slopculator:v1',
  sessions: 'slopculator:sessions',
  current: CURRENT_SHEET_KEY,
  recentFunctions: 'slopculator.recentFunctions',
  firstRun: 'slopculator:first-run',
  history: HISTORY_KEY,
} as const;

let seq = 0;
export const newRowId = (): string => `r${Date.now().toString(36)}_${++seq}`;

export const makeExprRow = (text = '', color = 0, extra: Partial<DocRow> = {}): DocRow =>
  ({ id: newRowId(), kind: 'expr', text, color, ...extra }) as DocRow;

export const makeTableRow = (rows: readonly DocRow[], columns = newTableColumns(rows)): DocRow => ({
  id: newRowId(),
  kind: 'table',
  columns,
  color: nextColor(rows),
});

/** The lines with something on them. The sheet keeps one empty line when it has nothing else; nothing shows or evaluates it. */
export const filledRows = <R extends RowInput>(rows: readonly R[]): R[] => rows.filter((r) => r.kind === 'table' || r.text.trim().length > 0);

/**
 * Whether what another tab saved is the unnamed sheet open here, with changes, so taking it loses nothing. One line in
 * common says it's the same sheet, and any others went on purpose. Saved under a name, it needs every line: the name may
 * have been given to a copy from before this tab's last ones. An example nobody has added to is nothing to keep.
 */
export function isSameSheet(mine: readonly DocRow[], theirs: readonly DocRow[], named: boolean): boolean {
  const ids = new Set(theirs.map((r) => r.id));
  const own = filledRows(mine).filter((r) => !isExampleRow(r));
  return !own.length || (named ? own.every((r) => ids.has(r.id)) : own.some((r) => ids.has(r.id)));
}

/** Fast structural check for whether two row lists are identical, avoiding JSON.stringify on cross-tab events. */
export function sameRows(a: readonly DocRow[], b: readonly DocRow[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ra = a[i], rb = b[i];
    if (ra === rb) continue;
    if (
      ra.kind !== rb.kind ||
      ra.id !== rb.id ||
      ra.color !== rb.color ||
      ra.hidden !== rb.hidden ||
      ra.note !== rb.note ||
      ra.example !== rb.example ||
      ra.open !== rb.open ||
      ra.view !== rb.view ||
      Boolean(ra.at) !== Boolean(rb.at) ||
      (ra.at && rb.at && (ra.at.x !== rb.at.x || ra.at.y !== rb.at.y))
    ) return false;
    if (ra.kind === 'expr') {
      const eb = rb as Extract<DocRow, { kind: 'expr' }>;
      if (ra.text !== eb.text) return false;
      if (Boolean(ra.slider) !== Boolean(eb.slider)) return false;
      if (ra.slider && eb.slider && (ra.slider.min !== eb.slider.min || ra.slider.max !== eb.slider.max || ra.slider.step !== eb.slider.step)) return false;
      if (Boolean(ra.dist) !== Boolean(eb.dist)) return false;
      if (ra.dist && eb.dist && (ra.dist.cdf !== eb.dist.cdf || ra.dist.min !== eb.dist.min || ra.dist.max !== eb.dist.max)) return false;
    } else {
      const tb = rb as Extract<DocRow, { kind: 'table' }>;
      if (ra.columns.length !== tb.columns.length) return false;
      for (let c = 0; c < ra.columns.length; c++) {
        const ca = ra.columns[c], cb = tb.columns[c];
        if (ca.header !== cb.header || ca.cells.length !== cb.cells.length) return false;
        for (let k = 0; k < ca.cells.length; k++) if (ca.cells[k] !== cb.cells[k]) return false;
      }
    }
  }
  return true;
}

/** localStorage as it is: a write that fails (full, or turned off) throws, and the callers below say so. */
const storage: KeyValueStorage = {
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
};

const read = (key: string): string | null => {
  try { return storage.getItem(key); } catch { return null; }
};

const heldStorageLocks = new Set<string>();

// A lock can reach the next tab before the corresponding localStorage update. Leave a
// checksum for queued writers, never sheet names or calculations, in a temporary lock.
function checksum(value: string | null): string {
  if (value === null) return 'empty';
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `${value.length}-${hash}`;
}

function waitForStorage(key: string, expected: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    // An external clear or a blocked store must not stall the entire queue.
    const timeout = AbortSignal.timeout(1500);
    const check = (event: StorageEvent) => {
      if (event.key !== key) return;
      const value = read(key);
      if (checksum(value) !== expected) return;
      window.removeEventListener('storage', check);
      resolve(value);
    };
    window.addEventListener('storage', check, { signal: timeout });
    timeout.addEventListener('abort', () => reject(timeout.reason), { once: true });
  });
}

function markWrite(locks: LockManager, key: string, marker: string): Promise<void> {
  return new Promise((resolve, reject) => {
    void locks.request(marker, () => {
      // Hold the marker through the writers already in line. The current writer waits
      // only for registration. Waiting for the queue here would deadlock it.
      const drained = locks.request(key, () => {});
      resolve();
      return drained;
    }).catch(reject);
  });
}

/** Serialize list changes across tabs. A sheet action can flush its own autosave synchronously. */
export async function withStorageLock<T>(key: string, change: () => T): Promise<T> {
  const locks = navigator.locks;
  if (!locks || heldStorageLocks.has(key)) return change();
  return locks.request(key, async () => {
    const prefix = key + ':write:';
    let latest = 0;
    let expected = '';
    for (const { name } of (await locks.query()).held ?? []) {
      if (!name?.startsWith(prefix)) continue;
      const [order, tag] = name.slice(prefix.length).split('/');
      if (Number(order) > latest) {
        latest = Number(order);
        expected = tag;
      }
    }
    let before = read(key);
    if (expected && checksum(before) !== expected) before = await waitForStorage(key, expected);
    heldStorageLocks.add(key);
    try { return change(); } finally {
      heldStorageLocks.delete(key);
      const after = read(key);
      if (before !== after) await markWrite(locks, key, `${prefix}${latest + 1}/${checksum(after)}`);
    }
  });
}

/** Whether the value was stored. */
const write = (key: string, value: string | null): boolean => {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

let reportTrouble: (message: string) => void = () => {};
/** Where a failed write to History or the saved sheets is reported; the page's toast. */
export function reportStorageTroubleTo(report: (message: string) => void): void {
  reportTrouble = report;
}

export function blankWebDoc(): WebDoc {
  return {
    ...blankBody(makeExprRow('', 0)),
    ui: { mode: 'dark', pureBlack: true, color: 'default' },
  };
}

export function normalizeWebDoc(raw: unknown): WebDoc {
  const obj = asObject(raw);
  const uiRaw = asObject(obj.ui);
  const body = cleanBody(obj, newRowId, () => makeExprRow('', 0));
  return {
    ...body,
    ui: {
      ...cleanAppearance(uiRaw),
      ...cleanSheetView(uiRaw),
    },
  };
}

function exampleWebDoc(): WebDoc {
  const rows = starterRows(WELCOME).map((line, i): DocRow => ({ ...line, id: newRowId(), kind: 'expr', color: i, example: true }));
  return {
    rows,
    settings: blankWebDoc().settings,
    display: blankWebDoc().display,
    ui: { mode: 'dark', pureBlack: true, color: 'default', graph: true },
  };
}

export function loadInitialDoc(fromLink = false): { doc: WebDoc; sheetName: string | null; restored: boolean } {
  const { doc, restored, name } = restoreDoc(
    () => storage.getItem(STORAGE_KEYS.document),
    normalizeWebDoc,
    blankWebDoc,
  );
  const sheetName = name === undefined ? restoredSheetName(storage, restored) : name;
  const seenFirstRun = read(STORAGE_KEYS.firstRun) !== null;
  const hasContent = filledRows(doc.rows).length > 0;
  if (!restored && !seenFirstRun && !hasContent) {
    write(STORAGE_KEYS.firstRun, '1');
    if (!fromLink) return { doc: exampleWebDoc(), sheetName: null, restored: false };
  }
  return { doc, sheetName, restored };
}

export function saveDocToStorage(doc: WebDoc, sheetName: string | null): boolean {
  return write(STORAGE_KEYS.document, JSON.stringify({ ...doc, sheetName }));
}

/** Both files and storage events must contain a sheet before they can replace the working one. */
export function parseWebSheet(raw: string): { doc: WebDoc; name?: string | null } | null {
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    return hasSheetRows(parsed) ? { doc: normalizeWebDoc(parsed), name: storedSheetName(parsed) } : null;
  } catch {
    return null;
  }
}

export const loadCurrentSheetName = (): string | null => cleanSheetName(read(STORAGE_KEYS.current));

const sessionsApi = sheetStore(storage, STORAGE_KEYS.sessions, normalizeWebDoc);
export type WebSavedSheet = SavedSheet<WebDoc>;

export function loadSavedSheets(): WebSavedSheet[] {
  return sessionsApi.load();
}

export function writeSavedSheet(name: string, doc: WebDoc, drop?: string): WebSavedSheet[] | null {
  try {
    return drop === undefined ? sessionsApi.write(name, doc) : sessionsApi.update(name, doc, drop);
  } catch {
    return null;
  }
}

export function updateSavedSheet(name: string, doc: WebDoc): 'saved' | 'missing' | 'failed' {
  try {
    return sessionsApi.updateExisting(name, doc) ? 'saved' : 'missing';
  } catch {
    return 'failed';
  }
}

export function deleteSavedSheet(name: string): WebSavedSheet[] | null {
  try {
    return sessionsApi.remove(name);
  } catch {
    reportTrouble(SAVED_SHEETS_FAILED);
    return null;
  }
}

function readRecentFunctions(): string[] {
  const raw = storage.getItem(STORAGE_KEYS.recentFunctions);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function loadRecentFunctions(): string[] {
  try { return readRecentFunctions(); } catch { return []; }
}

const reportRecentSave = saveFailureReporter((message) => reportTrouble(message),
  "Recent functions couldn't be saved. This device's storage may be full or turned off.");

export function recordRecentFunction(name: string, recent: readonly string[]): string[] {
  try {
    const next = pushRecent(readRecentFunctions(), name);
    const saved = write(STORAGE_KEYS.recentFunctions, JSON.stringify(next));
    reportRecentSave(saved);
    return saved ? next : pushRecent(recent, name);
  } catch {
    reportRecentSave(false);
    return pushRecent(recent, name);
  }
}

const histApi = historyStore(storage, (message) => reportTrouble(message), undefined, true);

export function loadHistoryEntries(): HistoryEntry[] {
  return histApi.load() ?? [];
}

export function recordHistoryEntry(
  rows: RowInput[],
  settings: Settings,
  rowId: string,
  sheetName: string | null,
  precomputed?: RowResult | readonly RowResult[],
): HistoryEntry[] {
  const row = rows.find((r) => r.id === rowId);
  if (!row || row.kind !== 'expr') return loadHistoryEntries();
  const text = row.text.trim();
  const res = precomputed
    ? Array.isArray(precomputed)
      ? precomputed.find((x) => x.id === rowId)
      : precomputed
    : evaluateDocument(rows, settings).find((x) => x.id === rowId);
  if (!shouldRecord(text, res)) return loadHistoryEntries();
  const entry: HistoryEntry = {
    text,
    result: fullAnswer(res),
    at: Date.now(),
    sheet: sheetName ?? undefined,
  };
  return histApi.change((list) => addEntry(list, entry)) ?? loadHistoryEntries();
}

export function deleteHistoryEntry(entry: HistoryEntry): HistoryEntry[] {
  return histApi.change((list) => removeEntry(list, entry)) ?? loadHistoryEntries();
}

export function clearHistoryEntries(): HistoryEntry[] {
  return histApi.change(() => []) ?? loadHistoryEntries();
}

export { sheetAsText };

/** Display options from outside the app (the page API): anything out of range is dropped, not stored. */
export function displayPatch(patch: Partial<DisplayOpts>): Partial<DisplayOpts> {
  const { places, exact, percent } = patch;
  return {
    ...(places === null || (Number.isInteger(places) && places! >= 0 && places! <= ROUND_MAX) ? { places } : {}),
    ...(typeof exact === 'boolean' ? { exact } : {}),
    ...(typeof percent === 'boolean' ? { percent } : {}),
  };
}

export function curveColor(index: number, isDark: boolean): string {
  return paletteCurve(paletteFor(undefined, isDark ? 'ink' : 'paper'), index);
}

export const ACCENT_SWATCHES: { id: ColorPref; label: string; light: string; dark: string }[] = [
  { id: 'default', label: 'System Blue', light: '#007aff', dark: '#0a84ff' },
  { id: 'teal', label: 'Teal', light: '#00a2b8', dark: '#40c8e0' },
  { id: 'green', label: 'Green', light: '#28cd41', dark: '#30d158' },
  { id: 'amber', label: 'Amber', light: '#ff9500', dark: '#ff9f0a' },
  { id: 'rose', label: 'Rose', light: '#ff2d55', dark: '#ff375f' },
  { id: 'violet', label: 'Violet', light: '#af52de', dark: '#bf5af2' },
  { id: 'graphite', label: 'Graphite', light: '#586069', dark: '#8e8e93' },
];

export interface Appearance {
  isDark: boolean;
  mode: ModePref;
  pureBlack: boolean;
  contrast: boolean;
  motion: MotionPref;
  accent: string;
}

/** What the page shows for the stored choices, the system's color scheme and its Reduce Motion setting. */
export function resolveAppearance(ui: AppearancePrefs, systemDark: boolean, systemReducedMotion = false): Appearance {
  // appearanceOf reads the single theme value that sheets saved before 0.5 carry, so those keep the look they had.
  const { mode, pureBlack, contrast } = appearanceOf(ui);
  const isDark = mode === 'dark' || (mode === 'system' && systemDark);
  const swatch = ACCENT_SWATCHES.find((s) => s.id === ui.color) ?? ACCENT_SWATCHES[0];
  return { isDark, mode, pureBlack, contrast, motion: motionOf(ui.motion, systemReducedMotion), accent: isDark ? swatch.dark : swatch.light };
}

export { nextColor };
