import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Clock, FileText, Home, LineChart, Moon, Redo2, Search, SlidersHorizontal, Sun, Table2, Trash2, Undo2 } from 'lucide-react';
import { cleanSettings, evaluateDocument, MAX_EXPR_LENGTH, MAX_SHEET_ROWS, type RowInput, type RowResult } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { plainValue, type DisplayOpts } from '../engine/format';
import { WIDE_MIN_W } from '../ui/breakpoints';
import { composerPlaceholder, EXAMPLE_CLEARED, isExampleRow, sheetWires } from '../ui/canvas';
import { BUILTIN_CANDIDATES, sheetCandidates } from '../ui/complete';
import { hasSheetRows, SAVE_DELAY_MS, SAVED_SHEETS_FAILED, saveFailureReporter, withSheetView, type AppearancePrefs, type DocRow } from '../ui/document';
import { pairedRows, type FigureEdit } from '../ui/figures';
import { linkLines, linkLinesLabel, sheetProtectedNames } from '../ui/links';
import { CHOICES, SWITCHES, type ModePatch } from '../ui/modes';
import { findInsert, pushRecent, type FnEntry } from '../ui/search';
import { stepSliderAnimation, type SliderDirection, type SliderRange } from '../ui/slider';
import { starterRows, type Starter } from '../ui/starters';
import { sheetNames } from '../ui/typeset';
import { UndoStack, type Step } from '../ui/undo';
import { ComposerDock, type ComposerDockHandle } from './ComposerDock';
import { downloadBlob, fileDate, fileStem } from './download';
import { BottomSheet, type SheetDetent } from './BottomSheet';
import { GraphPane, type GraphPaneHandle } from './GraphPane';
import { useAutosave, useMediaQuery, useWindowHeight } from './hooks';
import { BrandMark } from './icons';
import { FindModal, HistoryModal, ModesOverlay, PrivacyModal, SaveSheetDialog, SheetsModal, type ActiveOverlay } from './Overlays';
import { createPageApi } from './pageapi';
import { SheetRows, type RowActions, type SheetPlacement } from './SheetRows';
import {
  blankWebDoc,
  clearHistoryEntries,
  deleteHistoryEntry,
  deleteSavedSheet,
  filledRows,
  loadCurrentSheetName,
  loadHistoryEntries,
  loadInitialDoc,
  loadRecentFunctions,
  loadSavedSheets,
  makeExprRow,
  makeTableRow,
  nextColor,
  normalizeWebDoc,
  recordHistoryEntry,
  reportStorageTroubleTo,
  resolveAppearance,
  saveCurrentSheetName,
  saveDocToStorage,
  saveRecentFunctions,
  sheetAsText,
  STORAGE_KEYS,
  writeSavedSheet,
  type WebDoc,
  type WebSavedSheet,
} from './store';
import { Toast } from './Toast';
import { cn, Button, Menu, Segmented } from './ui';

/** Auto shows the graph once a line plots; the other two hold the sheet or the graph whatever the lines do. */
type WorkspaceView = 'auto' | 'sheet' | 'graph';

/** Narrower than the wide canvas, the sheet rides in a bottom sheet over the graph. */
const PHONE_QUERY = `(max-width: ${WIDE_MIN_W - 1}px)`;
/** How much of the window the phone's sheet covers at each stop. The graph keeps its curves clear of that part. */
const SHEET_COVER: Record<SheetDetent, number> = { peek: 0.19, half: 0.58, full: 0.91 };
const SPEEDS = [0.5, 1, 2];
const nextSpeed = (speed: number): number => SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
/** A sheet file is a few kilobytes. Past this it is something else, and reading it would only stall the page. */
const MAX_IMPORT_BYTES = 5_000_000;
/** The hosted copy names its landing page here (vite.config.ts); a copy opened from a file has none. */
const HOME_URL = document.querySelector<HTMLMetaElement>('meta[name="slopculator-home"]')?.content;

/** Ctrl+Alt and a letter flips a mode. The letters are the shared list's, so they match every front end's. */
const MODE_KEYS = new Map<string, (doc: WebDoc) => ModePatch>(
  [...Object.values(CHOICES), ...Object.values(SWITCHES)].flatMap((mode) =>
    'key' in mode && mode.key ? [[mode.key.toLowerCase(), (doc: WebDoc) => mode.patch(!mode.read(doc))] as const] : []),
);

/** The parts of a document an undo step can change. The look in `ui` belongs to the device, and no step holds it. */
const STEP_PARTS = ['rows', 'settings', 'display'] as const;
/**
 * `now` with the parts that differ between `from` and `to` set to `to`'s. Undo and redo go through it, so taking back
 * a line leaves alone a switch to radians made since.
 */
function withParts(now: WebDoc, from: WebDoc, to: WebDoc): WebDoc {
  const next = { ...now };
  for (const part of STEP_PARTS) if (from[part] !== to[part]) Object.assign(next, { [part]: to[part] });
  return next;
}

/** One line's new text, as a drag writes it. */
interface LineEdit { rowId: string; text: string }

const withLineEdits = (doc: WebDoc, edits: readonly LineEdit[]): WebDoc => {
  const texts = new Map(edits.map((e) => [e.rowId, e.text]));
  const rows = doc.rows.map((r) => {
    const text = texts.get(r.id);
    return r.kind === 'expr' && text !== undefined && text !== r.text ? { ...r, text } : r;
  });
  return rows.some((r, k) => r !== doc.rows[k]) ? { ...doc, rows } : doc;
};

/** A slider's line for a value, rounded so a drag doesn't write float noise into the sheet. */
function sliderLine(name: string, value: number, digits: number): string {
  const rounded = Number(value.toPrecision(digits));
  return `${name} = ${Object.is(rounded, -0) ? 0 : rounded}`;
}

interface Notice { id: number; message: string; step?: Step }

export function App() {
  const initial = useMemo(() => loadInitialDoc(), []);
  const [doc, setDoc] = useState<WebDoc>(initial.doc);
  const [sheetName, setSheetName] = useState<string | null>(initial.sheetName);
  const [savedSheets, setSavedSheets] = useState<WebSavedSheet[]>(() => loadSavedSheets());
  const [history, setHistory] = useState(() => loadHistoryEntries());
  const [recentFns, setRecentFns] = useState<string[]>(() => loadRecentFunctions());

  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hoverRowId, setHoverRowId] = useState<string | null>(null);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [overlay, setOverlay] = useState<ActiveOverlay>('none');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [viewMode, setViewMode] = useState<WorkspaceView>('auto');
  const [phoneDetent, setPhoneDetent] = useState<SheetDetent>('half');
  const [playingRowId, setPlayingRowId] = useState<string | null>(null);
  const [playSpeed, setPlaySpeed] = useState(1);

  const isPhone = useMediaQuery(PHONE_QUERY);
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const systemReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const windowHeight = useWindowHeight();

  const composerRef = useRef<ComposerDockHandle>(null);
  const graphRef = useRef<GraphPaneHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Handlers read the sheet through these, so one that runs twice before a render sees its own first change.
  const docRef = useRef(doc);
  docRef.current = doc;
  const sheetNameRef = useRef(sheetName);
  sheetNameRef.current = sheetName;

  const undoRef = useRef(new UndoStack());
  const [, setUndoTick] = useState(0);
  useEffect(() => {
    undoRef.current.onChange = () => setUndoTick((t) => t + 1);
  }, []);

  const playMetaRef = useRef<{ range: SliderRange; dir: SliderDirection; value: number; name: string } | null>(null);
  /** The undo step a slider drag or Play is still writing into. */
  const slideRef = useRef<{ lines: string; step: Step; before: WebDoc; after: WebDoc } | null>(null);
  const figureDragBeforeRef = useRef<WebDoc | null>(null);
  /** The document as the named sheet has it stored. Only a change from it is written back to that sheet. */
  const storedAsNamedRef = useRef<WebDoc | null>(initial.doc);
  /** A document taken from another tab. It is already in storage, and writing it back would bounce it to that tab. */
  const adoptedRef = useRef<WebDoc | null>(null);

  // ---- Appearance ------------------------------------------------------------------------------------------------

  const appearance = useMemo(() => resolveAppearance(doc.ui, systemDark, systemReducedMotion), [doc.ui, systemDark, systemReducedMotion]);

  // In a layout effect: the graph reads the computed colors when it draws, which is in an effect of its own.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', appearance.isDark);
    root.dataset.theme = appearance.isDark ? 'dark' : 'light';
    root.dataset.oled = appearance.pureBlack && appearance.isDark ? 'true' : 'false';
    root.dataset.contrast = appearance.contrast ? 'true' : 'false';
    root.dataset.motion = appearance.motion;
    root.style.setProperty('--accent', appearance.accent);
    root.style.setProperty('--ring', appearance.accent);
  }, [appearance]);

  // ---- Notices ---------------------------------------------------------------------------------------------------

  const noticeSeq = useRef(0);
  /** Shows a toast. With `step`, it offers Undo for as long as that step is the newest. */
  const notify = useCallback((message: string, step?: Step) => {
    setNotice({ id: ++noticeSeq.current, message, step });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    reportStorageTroubleTo(notify);
    return () => reportStorageTroubleTo(() => {});
  }, [notify]);

  // ---- Saving ----------------------------------------------------------------------------------------------------

  const reportSave = useMemo(() => saveFailureReporter(notify), [notify]);
  const autosave = useAutosave(doc, (latest: WebDoc) => {
    if (latest === adoptedRef.current) return;
    const name = sheetNameRef.current;
    const saved = saveDocToStorage(latest) && (!name || latest === storedAsNamedRef.current || writeSavedSheet(name, latest));
    if (saved) storedAsNamedRef.current = latest;
    reportSave(saved);
  }, SAVE_DELAY_MS);

  useEffect(() => { saveCurrentSheetName(sheetName); }, [sheetName]);

  /** Names the open sheet. A change still waiting is saved under the old name first. */
  const nameSheet = useCallback((name: string | null) => {
    if (name === sheetNameRef.current) return;
    autosave.flush();
    sheetNameRef.current = name;
    setSheetName(name);
  }, [autosave]);

  const showOverlay = useCallback((next: ActiveOverlay) => {
    if (next === 'sheets' || next === 'save') setSavedSheets(loadSavedSheets());
    setOverlay(next);
  }, []);

  // ---- The sheet, evaluated ----------------------------------------------------------------------------------------

  const rows = useMemo(() => filledRows(doc.rows), [doc.rows]);
  const results = useMemo<RowResult[]>(() => evaluateDocument(rows, doc.settings), [rows, doc.settings]);

  /** The composer's line evaluated in place, before it is committed. */
  const previewResult = useMemo<RowResult | undefined>(() => {
    if (!draft.trim()) return undefined;
    const at = editingId ? rows.findIndex((r) => r.id === editingId) : rows.length;
    if (at < 0) return undefined;
    const probe: RowInput[] = editingId
      ? rows.map((r) => (r.id === editingId && r.kind === 'expr' ? { ...r, text: draft } : r))
      : [...rows, { id: '__draft', kind: 'expr', text: draft }];
    return evaluateDocument(probe, doc.settings)[at];
  }, [draft, editingId, rows, doc.settings]);

  const names = useMemo(() => sheetNames(rows, results, doc.settings.lineNames), [rows, results, doc.settings.lineNames]);

  /** For each line, the names it reads from other lines. */
  const depsByRow = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const w of sheetWires(rows, results, { lineNames: doc.settings.lineNames })) {
      const list = map.get(w.to) ?? [];
      if (!list.includes(w.name)) list.push(w.name);
      map.set(w.to, list);
    }
    return map;
  }, [rows, results, doc.settings.lineNames]);

  const candidates = useMemo(() => [...sheetCandidates(rows, results), ...BUILTIN_CANDIDATES], [rows, results]);

  const definedVars = useMemo(() => {
    const out: { name: string; value: string }[] = [];
    for (const r of results) {
      if (!r.defines || r.error || r.value === undefined) continue;
      out.push({ name: r.defines, value: plainValue(r.value, doc.display, r.prob, r.precise) });
    }
    return out;
  }, [results, doc.display]);

  const hasGraphItems = useMemo(() => results.some((r, k) => r.graph.length > 0 && !rows[k]?.hidden), [results, rows]);
  const hasExampleRows = useMemo(() => rows.some(isExampleRow), [rows]);
  const pairedIds = useMemo(() => pairedRows(rows, results), [rows, results]);

  // ---- Layout ----------------------------------------------------------------------------------------------------

  const showGraph = isPhone || viewMode === 'graph' || (viewMode === 'auto' && hasGraphItems);
  const placement: SheetPlacement | null = isPhone ? 'phone' : !showGraph ? 'centered' : viewMode === 'graph' ? null : 'floating';
  const graphCoverBottomPx = isPhone ? Math.round(windowHeight * SHEET_COVER[phoneDetent]) : 72;

  const changeDetent = useCallback((next: SheetDetent) => {
    setPhoneDetent(next);
    // At its lowest stop the sheet shows the composer alone; open keys would be cut off under it.
    if (next === 'peek') setKeypadOpen(false);
  }, []);

  const toggleKeypad = useCallback(() => {
    setKeypadOpen((open) => {
      if (isPhone && !open) setPhoneDetent('full');
      return !open;
    });
  }, [isPhone]);

  const cycleDesktopView = useCallback(() => {
    setViewMode((v) => (v === 'auto' ? (hasGraphItems ? 'graph' : 'sheet') : v === 'graph' ? 'sheet' : 'auto'));
  }, [hasGraphItems]);

  // ---- Changing the sheet ------------------------------------------------------------------------------------------

  const applyDoc = useCallback((next: WebDoc) => {
    docRef.current = next;
    setDoc(next);
  }, []);

  const stopPlay = useCallback(() => {
    setPlayingRowId(null);
    playMetaRef.current = null;
    slideRef.current = null;
  }, []);

  const leaveEdit = useCallback(() => {
    setEditingId(null);
    setDraft('');
  }, []);

  /**
   * Changes the sheet as one undo step, and says so in a toast unless `quiet`. `sheetName` renames the open sheet with
   * it (null for none), and undo puts the name back too. False when nothing changed or the sheet is full.
   */
  const change = useCallback((label: string, edit: (now: WebDoc) => WebDoc, opts: { quiet?: boolean; sheetName?: string | null } = {}): boolean => {
    const before = docRef.current;
    const after = edit(before);
    if (after === before) return false;
    if (after.rows.length > MAX_SHEET_ROWS && after.rows.length > before.rows.length) {
      notify(`A sheet holds up to ${MAX_SHEET_ROWS} lines.`);
      return false;
    }
    const nameBefore = sheetNameRef.current;
    const nameAfter = opts.sheetName === undefined ? nameBefore : opts.sheetName;
    const go = (from: WebDoc, to: WebDoc, name: string | null) => () => {
      stopPlay();
      leaveEdit();
      nameSheet(name);
      applyDoc(withParts(docRef.current, from, to));
    };
    stopPlay();
    nameSheet(nameAfter);
    applyDoc(after);
    const step = undoRef.current.push({ label, quiet: opts.quiet, undo: go(after, before, nameBefore), redo: go(before, after, nameAfter) });
    if (opts.quiet) setNotice(null);
    else notify(label, step);
    return true;
  }, [applyDoc, leaveEdit, nameSheet, notify, stopPlay]);

  const changeRows = useCallback((label: string, edit: (now: DocRow[]) => DocRow[], opts?: { quiet?: boolean }) =>
    change(label, (now) => ({ ...now, rows: edit(now.rows) }), opts), [change]);

  const handleUndo = useCallback(() => {
    const step = undoRef.current.undo();
    if (step && !step.quiet) notify(`Undid ${step.label}`);
  }, [notify]);

  const handleRedo = useCallback(() => {
    const step = undoRef.current.redo();
    if (step && !step.quiet) notify(`Redid ${step.label}`);
  }, [notify]);

  const recordHistory = useCallback((rowId: string) => {
    setHistory(recordHistoryEntry(docRef.current.rows, docRef.current.settings, rowId, sheetNameRef.current));
  }, []);

  const handleCommit = useCallback(() => {
    const text = draft.trim();
    if (!text) {
      leaveEdit();
      return;
    }
    if (text.length > MAX_EXPR_LENGTH) {
      notify(`A line holds up to ${MAX_EXPR_LENGTH.toLocaleString()} characters.`);
      return;
    }
    const row = editingId ? null : makeExprRow(text, nextColor(docRef.current.rows));
    const rowId = editingId ?? row!.id;
    const changed = row
      ? changeRows('Added line', (now) => [...filledRows(now), row], { quiet: true })
      : change('Edited line', (now) => withLineEdits(now, [{ rowId, text }]), { quiet: true });
    if (!changed && row) return;
    recordHistory(rowId);
    leaveEdit();
  }, [change, changeRows, draft, editingId, leaveEdit, notify, recordHistory]);

  const handleEditRow = useCallback((rowId: string) => {
    const row = docRef.current.rows.find((r) => r.id === rowId);
    if (!row || row.kind !== 'expr') return;
    stopPlay();
    setEditingId(rowId);
    setDraft(row.text);
    composerRef.current?.focus();
  }, [stopPlay]);

  const handleEditLast = useCallback(() => {
    const last = filledRows(docRef.current.rows).reverse().find((r) => r.kind === 'expr');
    if (last) handleEditRow(last.id);
  }, [handleEditRow]);

  const handleUpdateExpr = useCallback((rowId: string, text: string, label?: string) => {
    change(label ?? 'Updated line', (now) => withLineEdits(now, [{ rowId, text }]), { quiet: !label });
  }, [change]);

  const handleUpdateRow = useCallback((rowId: string, patch: Partial<DocRow>) => {
    changeRows('Updated line', (now) => now.map((r) => (r.id === rowId ? ({ ...r, ...patch } as DocRow) : r)), { quiet: true });
  }, [changeRows]);

  const handleDeleteRow = useCallback((rowId: string) => {
    if (editingId === rowId) leaveEdit();
    changeRows('Deleted line', (now) => {
      const kept = now.filter((r) => r.id !== rowId);
      return kept.length ? kept : [makeExprRow('', 0)];
    });
  }, [changeRows, editingId, leaveEdit]);

  const handleClearAll = useCallback(() => {
    leaveEdit();
    changeRows('Cleared sheet', () => [makeExprRow('', 0)]);
  }, [changeRows, leaveEdit]);

  const handleClearExample = useCallback(() => {
    leaveEdit();
    changeRows(EXAMPLE_CLEARED, (now) => {
      const kept = now.filter((r) => !isExampleRow(r));
      return kept.length ? kept : [makeExprRow('', 0)];
    });
  }, [changeRows, leaveEdit]);

  const handleAddTable = useCallback(() => {
    changeRows('Added table', (now) => {
      const kept = filledRows(now);
      return [...kept, makeTableRow(nextColor(kept))];
    });
  }, [changeRows]);

  // ---- Sliders, Play and figures -------------------------------------------------------------------------------------

  /**
   * Writes a slider's line from a drag or from Play. Every frame of one drag goes into a single undo step: a new step
   * starts only when another change, or the end of the drag, has come between.
   */
  const slide = useCallback((edits: readonly LineEdit[]) => {
    const before = docRef.current;
    const after = withLineEdits(before, edits);
    if (after === before) return;
    applyDoc(after);
    const lines = edits.map((e) => e.rowId).join(' ');
    const open = slideRef.current;
    if (open && open.lines === lines && undoRef.current.top() === open.step) {
      open.after = after;
      return;
    }
    const entry = { lines, before, after, step: undefined as unknown as Step };
    entry.step = undoRef.current.push({
      label: 'Moved slider',
      quiet: true,
      undo: () => { stopPlay(); applyDoc(withParts(docRef.current, entry.after, entry.before)); },
      redo: () => { stopPlay(); applyDoc(withParts(docRef.current, entry.before, entry.after)); },
    });
    slideRef.current = entry;
  }, [applyDoc, stopPlay]);

  // Lifting the finger ends a drag, so the next drag of the same slider is its own undo step. Play ends in stopPlay.
  useEffect(() => {
    const endDrag = () => { if (!playMetaRef.current) slideRef.current = null; };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, []);

  const handleSliderDrag = useCallback((rowId: string, name: string, value: number) => {
    if (playMetaRef.current) stopPlay();
    slide([{ rowId, text: sliderLine(name, value, 6) }]);
  }, [slide, stopPlay]);

  /** A point dragged on the graph writes the two sliders it is built from, as one step for the whole drag. */
  const handlePointDrag = useCallback((edits: readonly LineEdit[]) => {
    if (playMetaRef.current) stopPlay();
    slide(edits);
  }, [slide, stopPlay]);

  const handleTogglePlay = useCallback((rowId: string, range: SliderRange) => {
    if (playingRowId === rowId) {
      stopPlay();
      return;
    }
    const slider = results[rows.findIndex((r) => r.id === rowId)]?.slider;
    if (!slider) return;
    stopPlay();
    playMetaRef.current = { range, dir: 1, value: slider.value, name: slider.name };
    setPlayingRowId(rowId);
  }, [playingRowId, results, rows, stopPlay]);

  useEffect(() => {
    if (!playingRowId) return;
    // Reduced motion keeps Play, since the sweep is the answer being asked for, at half the pace.
    const pace = appearance.motion === 'full' ? playSpeed : playSpeed / 2;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const meta = playMetaRef.current;
      if (!meta) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const next = stepSliderAnimation(meta.value, meta.range, meta.dir, dt, pace);
      meta.value = next.position;
      meta.dir = next.dir;
      slide([{ rowId: playingRowId, text: sliderLine(meta.name, next.value, 5) }]);
      // The sweep is drawn frame by frame for as long as Play is on; pause, an edit, a drag or a hidden tab ends it.
      frame = requestAnimationFrame(tick);
    };
    // The first frame, which gives the loop its clock.
    frame = requestAnimationFrame(tick);
    const onHidden = () => { if (document.hidden) stopPlay(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [appearance.motion, playSpeed, playingRowId, slide, stopPlay]);

  /** A figure's handle moved. The lines follow at once; `commit` (the release) makes the whole drag one undo step. */
  const handleApplyFigureEdits = useCallback((ownId: string, edits: readonly FigureEdit[], commit: boolean) => {
    if (edits.length > 0) {
      stopPlay();
      figureDragBeforeRef.current ??= docRef.current;
      applyDoc({
        ...docRef.current,
        rows: docRef.current.rows.map((r) => {
          if (r.kind !== 'expr') return r;
          const edit = edits.find((e) => (e.kind === 'line' ? r.id === ownId : r.id === e.id));
          return edit && edit.text !== r.text ? { ...r, text: edit.text } : r;
        }),
      });
    }
    const before = figureDragBeforeRef.current;
    if (!commit || !before) return;
    figureDragBeforeRef.current = null;
    const after = docRef.current;
    if (before === after) return;
    const go = (from: WebDoc, to: WebDoc) => () => { stopPlay(); leaveEdit(); applyDoc(withParts(docRef.current, from, to)); };
    undoRef.current.push({ label: 'Adjusted figure', quiet: true, undo: go(after, before), redo: go(before, after) });
  }, [applyDoc, leaveEdit, stopPlay]);

  // ---- Sheets ----------------------------------------------------------------------------------------------------

  /** Swaps in another sheet as one undo step, so a sheet replaced by mistake is one Undo away. */
  const openDoc = useCallback((label: string, name: string | null, open: (now: WebDoc) => WebDoc) => {
    leaveEdit();
    autosave.flush();
    change(label, open, { sheetName: name });
    // A sheet just opened by name is what that name already stores; only edits from here are written back to it.
    if (name) storedAsNamedRef.current = docRef.current;
  }, [autosave, change, leaveEdit]);

  const handleNewSheet = useCallback(() => {
    openDoc('New blank sheet', null, (now) => ({ ...blankWebDoc(), ui: withSheetView(now.ui, {}) }));
  }, [openDoc]);

  const handleOpenSheet = useCallback((sheet: WebSavedSheet) => {
    openDoc(`Opened “${sheet.name}”`, sheet.name, (now) => ({ ...sheet.doc, ui: withSheetView(now.ui, sheet.doc.ui) }));
  }, [openDoc]);

  const handleLoadStarter = useCallback((starter: Starter) => {
    const starterDocRows: DocRow[] = starterRows(starter).map((s, i) => ({ ...makeExprRow(s.text, i), ...(s.dist ? { dist: s.dist } : {}) }));
    openDoc(`Loaded ${starter.title}`, null, (now) => ({ ...now, rows: starterDocRows }));
  }, [openDoc]);

  const handleSaveSheet = useCallback((name: string) => {
    if (!writeSavedSheet(name, docRef.current)) {
      notify(SAVED_SHEETS_FAILED);
      return;
    }
    storedAsNamedRef.current = docRef.current;
    nameSheet(name);
    setSavedSheets(loadSavedSheets());
    notify(`Saved “${name}”`);
  }, [nameSheet, notify]);

  const handleDeleteSavedSheet = useCallback((name: string) => {
    // The open sheet lets go of its name first. That flushes a save that was waiting, which would otherwise run after
    // the delete and write the sheet straight back.
    const wasOpen = sheetNameRef.current === name;
    if (wasOpen) nameSheet(null);
    const sheet = loadSavedSheets().find((s) => s.name === name);
    if (!sheet || !deleteSavedSheet(name)) {
      if (wasOpen) nameSheet(name);
      return;
    }
    setSavedSheets(loadSavedSheets());
    const step = undoRef.current.push({
      label: `Deleted “${name}”`,
      undo: () => {
        writeSavedSheet(name, sheet.doc);
        if (wasOpen && sheetNameRef.current === null) nameSheet(name);
        setSavedSheets(loadSavedSheets());
      },
      redo: () => {
        if (sheetNameRef.current === name) nameSheet(null);
        deleteSavedSheet(name);
        setSavedSheets(loadSavedSheets());
      },
    });
    notify(step.label, step);
  }, [nameSheet, notify]);

  const handleExportJson = useCallback(() => {
    const payload = JSON.stringify({ app: 'slopculator', ...docRef.current }, null, 2);
    downloadBlob(new Blob([payload], { type: 'application/json' }), `${fileStem(sheetNameRef.current)}-${fileDate(true)}.json`);
    notify('Exported sheet JSON');
  }, [notify]);

  const handleImportJson = useCallback((file: File) => {
    const unreadable = () => notify('Could not read that JSON file');
    if (file.size > MAX_IMPORT_BYTES) {
      notify('That file is too large to be a sheet');
      return;
    }
    file.text().then((raw) => {
      const parsed: unknown = JSON.parse(raw);
      if (!hasSheetRows(parsed)) throw new Error('not a sheet');
      const imported = normalizeWebDoc(parsed);
      openDoc(`Imported ${file.name}`, null, (now) => ({ ...imported, ui: withSheetView(now.ui, imported.ui) }));
    }).catch(unreadable);
  }, [notify, openDoc]);

  const handleCopySheet = useCallback(() => {
    const text = sheetAsText(rows, results, doc.display);
    if (!text) {
      notify('Nothing on the sheet to copy');
      return;
    }
    (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'))).then(() => notify('Copied sheet as text'), () => notify('Clipboard unavailable'));
  }, [rows, results, doc.display, notify]);

  const handleInsertFunction = useCallback((entry: FnEntry) => {
    const recent = pushRecent(recentFns, entry.name);
    setRecentFns(recent);
    saveRecentFunctions(recent);
    composerRef.current?.insertTemplate(findInsert(entry, '"R410A"'));
  }, [recentFns]);

  // ---- Modes and the look, which are not undo steps ------------------------------------------------------------------

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    applyDoc({ ...docRef.current, settings: cleanSettings({ ...docRef.current.settings, ...patch }) });
  }, [applyDoc]);

  const updateDisplay = useCallback((patch: Partial<DisplayOpts>) => {
    applyDoc({ ...docRef.current, display: { ...docRef.current.display, ...patch } });
  }, [applyDoc]);

  const applyMode = useCallback((patch: ModePatch) => {
    const now = docRef.current;
    applyDoc({ ...now, settings: cleanSettings({ ...now.settings, ...patch.settings }), display: { ...now.display, ...patch.display } });
  }, [applyDoc]);

  const updateUI = useCallback((patch: Partial<AppearancePrefs>) => {
    applyDoc({ ...docRef.current, ui: { ...docRef.current.ui, ...patch } });
  }, [applyDoc]);

  // ---- The page's edges: links, other tabs, the keyboard, scripts ----------------------------------------------------

  // A link's lines (`#q=...`) join the sheet once, as the page opens. The hash is cleared so a reload doesn't add them again.
  useEffect(() => {
    const asked = new URLSearchParams(location.hash.slice(1)).getAll('q');
    if (!asked.length) return;
    const { lines, dropped, clashes } = linkLines(asked, sheetProtectedNames(docRef.current.rows, docRef.current.settings.lineNames));
    window.history.replaceState(null, '', location.pathname);
    const label = linkLinesLabel(lines.length, dropped, clashes);
    if (lines.length) {
      changeRows(label, (now) => {
        const kept = filledRows(now);
        return [...kept, ...lines.map((text, i) => makeExprRow(text, nextColor(kept) + i))];
      });
    } else if (label) {
      notify(label);
    }
  }, [changeRows, notify]);

  // Another tab saved. Its sheet replaces this one unless this tab has a change of its own still waiting to be saved.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.sessions) setSavedSheets(loadSavedSheets());
      if (e.key === STORAGE_KEYS.history) setHistory(loadHistoryEntries());
      if (e.key !== STORAGE_KEYS.document || !e.newValue || autosave.pending()) return;
      let theirs: WebDoc;
      try {
        theirs = normalizeWebDoc(JSON.parse(e.newValue));
      } catch {
        return;
      }
      stopPlay();
      leaveEdit();
      // The steps and any open dialog belong to the sheet that was just replaced.
      undoRef.current.clear();
      setOverlay('none');
      adoptedRef.current = theirs;
      storedAsNamedRef.current = theirs;
      // Their sheet comes with its name, or this tab's next edit would be saved into the sheet it had open before.
      sheetNameRef.current = loadCurrentSheetName();
      setSheetName(sheetNameRef.current);
      applyDoc(theirs);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [applyDoc, autosave, leaveEdit, stopPlay]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      // With Alt held, a Mac's Option turns the letter into a symbol (Option+S is ß), so those chords go by the key's position.
      const key = e.altKey && e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
      const chord = `${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key}`;
      const run: Record<string, (() => void) | undefined> = {
        'k': () => setOverlay((o) => (o === 'find' ? 'none' : 'find')),
        '/': () => setOverlay((o) => (o === 'find' ? 'none' : 'find')),
        's': () => showOverlay('save'),
        'alt+s': () => showOverlay('save'),
        'alt+o': () => showOverlay('sheets'),
        'alt+y': () => showOverlay('history'),
        'alt+shift+k': () => setKeypadOpen((open) => !open),
        'alt+shift+n': handleNewSheet,
        'alt+backspace': handleClearAll,
        'z': handleUndo,
        'shift+z': handleRedo,
      };
      const mode = e.altKey && !e.shiftKey ? MODE_KEYS.get(key) : undefined;
      const action = run[chord] ?? (mode && (() => applyMode(mode(docRef.current))));
      if (!action) return;
      if (key === 'z') {
        // A field with text in it has its own undo for that text. The composer is nearly always focused, so the
        // sheet's undo takes the keys whenever the focused field is empty.
        const field = document.activeElement;
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== '') return;
      }
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyMode, handleClearAll, handleNewSheet, handleRedo, handleUndo, showOverlay]);

  useEffect(() => {
    window.slopculator = createPageApi({
      doc: () => docRef.current,
      setRows: (label, edit) => { changeRows(label, (now) => edit(now), { quiet: true }); },
      setPrefs: applyDoc,
      clear: handleClearAll,
      graph: () => graphRef.current,
    });
  }, [applyDoc, changeRows, handleClearAll]);

  // ---- Drawing ---------------------------------------------------------------------------------------------------

  const rowActions = useMemo<RowActions>(() => ({
    onEdit: handleEditRow,
    onUpdateExpr: handleUpdateExpr,
    onUpdateRow: handleUpdateRow,
    onApplyFigureEdits: handleApplyFigureEdits,
    onSliderDrag: handleSliderDrag,
    onTogglePlay: handleTogglePlay,
    onCycleSpeed: () => setPlaySpeed(nextSpeed),
    onDelete: handleDeleteRow,
    onHover: setHoverRowId,
    onToast: (message) => notify(message),
  }), [handleApplyFigureEdits, handleDeleteRow, handleEditRow, handleSliderDrag, handleTogglePlay, handleUpdateExpr, handleUpdateRow, notify]);

  /** On a phone, opening a line lifts the sheet off its lowest stop so the line and the composer are both in view. */
  const phoneRowActions = useMemo<RowActions>(() => ({
    ...rowActions,
    onEdit: (rowId) => {
      handleEditRow(rowId);
      setPhoneDetent((d) => (d === 'peek' ? 'half' : d));
    },
  }), [handleEditRow, rowActions]);

  const sheet = placement && (
    <SheetRows
      placement={placement}
      rows={rows}
      results={results}
      settings={doc.settings}
      display={doc.display}
      names={names}
      depsByRow={depsByRow}
      pairedIds={pairedIds}
      isDark={appearance.isDark}
      editingId={editingId}
      playingRowId={playingRowId}
      playSpeed={playSpeed}
      hasExample={hasExampleRows}
      actions={placement === 'phone' ? phoneRowActions : rowActions}
      onClearExample={handleClearExample}
      onLoadStarter={handleLoadStarter}
    />
  );

  const composer = (
    <ComposerDock
      ref={composerRef}
      text={draft}
      editingId={editingId}
      placeholder={composerPlaceholder(rows)}
      previewResult={previewResult}
      display={doc.display}
      names={names}
      candidates={candidates}
      keypadOpen={keypadOpen}
      embedded={isPhone}
      onTextChange={setDraft}
      onCommit={handleCommit}
      onCancelEdit={leaveEdit}
      onToggleKeypad={toggleKeypad}
      onClearAll={handleClearAll}
      onAddTable={handleAddTable}
      onEditPrev={handleEditLast}
    />
  );

  const { canUndo, canRedo } = undoRef.current;
  const undoNotice = notice?.step && undoRef.current.top() === notice.step ? handleUndo : undefined;

  return (
    <div className={cn('relative flex h-dvh w-full flex-col overflow-hidden', !showGraph && 'dot-grid')}>
      <header className="pointer-events-none absolute inset-x-3 top-2.5 z-20 flex items-center justify-between gap-2 sm:inset-x-4 sm:top-3">
        <div className="pointer-events-auto flex items-center gap-1.5">
          <Button size="md" onClick={() => showOverlay('sheets')} className="surface-glass gap-2 px-2.5">
            <BrandMark size={18} />
            <span className="max-w-[140px] truncate font-semibold tracking-[-0.015em]">
              {sheetName ?? (isPhone ? 'Slopculator' : 'Untitled Sheet')}
            </span>
            <span className="rounded-md bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--muted-foreground)]">
              {rows.length}
            </span>
            <ChevronDown className="size-3.5 text-[var(--muted-foreground)]" />
          </Button>

          {!isPhone && (
            <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
              <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!canUndo} onClick={handleUndo}>
                <Undo2 className="size-3.5" />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!canRedo} onClick={handleRedo}>
                <Redo2 className="size-3.5" />
              </Button>
            </div>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {!isPhone && (
            <Segmented
              aria-label="Angle unit"
              items={[{ value: 'deg', label: 'Deg' }, { value: 'rad', label: 'Rad' }]}
              value={doc.settings.deg ? 'deg' : 'rad'}
              onValueChange={(v) => updateSettings({ deg: v === 'deg' })}
              className="surface-glass"
            />
          )}

          <div className="surface-glass inline-flex items-center gap-0.5 rounded-lg p-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Find (Ctrl+K)" title="Find (Ctrl+K)" onClick={() => showOverlay('find')}>
              <Search className="size-3.5" />
            </Button>
            {!isPhone && (
              <Button
                variant={showGraph ? 'primary' : 'ghost'}
                size="icon-sm"
                aria-label={placement === 'floating' ? 'Full-screen graph' : placement === null ? 'Sheet focus' : 'Show graph'}
                title="Cycle layout"
                onClick={cycleDesktopView}
              >
                {placement === 'centered' ? <FileText className="size-3.5" /> : <LineChart className="size-3.5" />}
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" aria-label="Modes" title="Modes & Appearance" onClick={() => showOverlay('modes')}>
              <SlidersHorizontal className="size-3.5" />
            </Button>
          </div>

          <Menu
            aria-label="Sheet actions"
            items={[
              { label: 'Sheets & Examples…', icon: <FileText className="size-3.5" />, onSelect: () => showOverlay('sheets') },
              { label: 'Save Sheet…', onSelect: () => showOverlay('save') },
              { label: 'Add Data Table', icon: <Table2 className="size-3.5" />, onSelect: handleAddTable },
              'separator',
              ...(isPhone
                ? [
                    { label: 'Undo', icon: <Undo2 className="size-3.5" />, disabled: !canUndo, onSelect: handleUndo },
                    { label: 'Redo', icon: <Redo2 className="size-3.5" />, disabled: !canRedo, onSelect: handleRedo },
                    { label: doc.settings.deg ? 'Switch to Radians' : 'Switch to Degrees', onSelect: () => updateSettings({ deg: !doc.settings.deg }) },
                    'separator' as const,
                  ]
                : []),
              {
                label: appearance.isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
                icon: appearance.isDark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />,
                onSelect: () => updateUI({ mode: appearance.isDark ? 'light' : 'dark' }),
              },
              { label: 'History', icon: <Clock className="size-3.5" />, onSelect: () => showOverlay('history') },
              'separator',
              { label: 'Copy Sheet as Text', onSelect: handleCopySheet },
              // A wide window has these beside the graph; a phone's graph has room for Fit and Reset only.
              ...(isPhone && hasGraphItems ? [
                { label: 'Copy Graph as PNG', onSelect: () => graphRef.current?.copyPng() },
                { label: 'Download Graph as PNG', onSelect: () => graphRef.current?.downloadPng() },
              ] : []),
              { label: 'Export JSON', onSelect: handleExportJson },
              { label: 'Import JSON…', onSelect: () => fileInputRef.current?.click() },
              { label: 'Privacy', onSelect: () => showOverlay('privacy') },
              ...(HOME_URL ? [{ label: 'Slopculator home', icon: <Home className="size-3.5" />, onSelect: () => location.assign(HOME_URL) }] : []),
              'separator',
              { label: 'Clear Sheet', icon: <Trash2 className="size-3.5" />, destructive: true, onSelect: handleClearAll },
            ]}
          />
        </div>
      </header>

      <main className="relative min-h-0 flex-1">
        {showGraph && (
          <GraphPane
            ref={graphRef}
            rows={rows}
            results={results}
            isDark={appearance.isDark}
            isPhone={isPhone}
            showQuickSliders={placement === null}
            offsetLeftPx={placement === 'floating' ? 428 : 0}
            coverBottomPx={graphCoverBottomPx}
            deg={doc.settings.deg}
            motionOff={appearance.motion !== 'full'}
            themeKey={`${appearance.isDark}-${appearance.pureBlack}-${appearance.contrast}-${appearance.accent}`}
            activeRowId={editingId}
            hoverRowId={hoverRowId}
            playingRowId={playingRowId}
            onSliderChange={handleSliderDrag}
            onPointDrag={handlePointDrag}
            onTogglePlay={handleTogglePlay}
            onToast={(message) => notify(message)}
          />
        )}

        {placement === 'phone' && (
          <BottomSheet
            detent={phoneDetent}
            onDetentChange={changeDetent}
            header={
              <>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateSettings({ deg: !doc.settings.deg })}
                    className="rounded-md border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-2 py-0.5 font-mono text-[10.5px] font-semibold tracking-[0.05em] text-[var(--accent)] cursor-pointer"
                  >
                    {doc.settings.deg ? 'DEG' : 'RAD'}
                  </button>
                  <span className="rounded-md border border-[var(--border)] bg-[var(--well)] px-2 py-0.5 font-mono text-[10.5px] font-medium tracking-[0.04em] text-[var(--muted-foreground)]">
                    {hasGraphItems ? 'LIVE PLOT' : `${rows.length} ${rows.length === 1 ? 'LINE' : 'LINES'}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button variant="default" size="icon-sm" aria-label="Undo" disabled={!canUndo} onClick={handleUndo}>
                    <Undo2 className="size-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant={phoneDetent === 'peek' ? 'primary' : 'default'}
                    onClick={() => changeDetent(phoneDetent === 'peek' ? 'half' : 'peek')}
                  >
                    {phoneDetent === 'peek' ? 'Sheet' : 'Map'}
                  </Button>
                </div>
              </>
            }
            composer={composer}
          >
            <div className="flex flex-col gap-2">{sheet}</div>
          </BottomSheet>
        )}

        {placement === 'floating' && (
          <aside
            aria-label="Calculator sheet"
            className="pointer-events-none absolute top-[60px] bottom-4 left-4 z-10 flex w-[min(410px,calc(100vw-32px))] flex-col justify-between gap-3"
          >
            <div className="scroll-area pointer-events-auto flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1 pb-2">{sheet}</div>
            {composer}
          </aside>
        )}

        {placement === 'centered' && (
          <section aria-label="Calculator sheet" className="relative flex h-full flex-col">
            <div className="scroll-area flex-1 overflow-y-auto px-4 pt-[68px] pb-[136px]">
              <div className="mx-auto flex max-w-[700px] flex-col gap-2.5">{sheet}</div>
            </div>
            <div className="pointer-events-none absolute inset-x-4 bottom-4 z-10">{composer}</div>
          </section>
        )}
      </main>

      {notice && <Toast toast={{ id: notice.id, message: notice.message, onUndo: undoNotice }} onDismiss={dismissNotice} />}

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleImportJson(file);
          e.target.value = '';
        }}
      />

      <FindModal
        open={overlay === 'find'}
        recentFunctions={recentFns}
        onOpenChange={(open) => setOverlay(open ? 'find' : 'none')}
        onInsertFunction={handleInsertFunction}
        onLoadStarter={handleLoadStarter}
      />
      <ModesOverlay
        open={overlay === 'modes'}
        settings={doc.settings}
        display={doc.display}
        ui={doc.ui}
        onOpenChange={(open) => setOverlay(open ? 'modes' : 'none')}
        onChangeSettings={updateSettings}
        onChangeDisplay={updateDisplay}
        onChangeUI={updateUI}
      />
      <HistoryModal
        open={overlay === 'history'}
        entries={history}
        onOpenChange={(open) => setOverlay(open ? 'history' : 'none')}
        onInsert={(expr) => composerRef.current?.insertTemplate(expr)}
        onDelete={(entry) => setHistory(deleteHistoryEntry(entry))}
        onClearAll={() => setHistory(clearHistoryEntries())}
      />
      <SaveSheetDialog
        open={overlay === 'save'}
        initialName={sheetName ?? ''}
        otherNames={savedSheets.map((s) => s.name).filter((name) => name !== sheetName)}
        onOpenChange={(open) => setOverlay(open ? 'save' : 'none')}
        onSave={handleSaveSheet}
      />
      <SheetsModal
        open={overlay === 'sheets'}
        currentName={sheetName}
        lineCount={rows.length}
        savedSheets={savedSheets}
        variables={definedVars}
        onOpenChange={(open) => setOverlay(open ? 'sheets' : 'none')}
        onNewSheet={handleNewSheet}
        onSaveCurrent={() => showOverlay('save')}
        onOpenSheet={handleOpenSheet}
        onDeleteSheet={handleDeleteSavedSheet}
        onLoadStarter={handleLoadStarter}
        onInsertVar={(name) => composerRef.current?.insertTemplate(name)}
      />
      <PrivacyModal open={overlay === 'privacy'} onOpenChange={(open) => setOverlay(open ? 'privacy' : 'none')} />
    </div>
  );
}
