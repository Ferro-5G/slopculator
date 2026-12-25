import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Clock, FileText, Home, Moon, Redo2, Search, SlidersHorizontal, Sun, Table2, Trash2, Undo2 } from 'lucide-react';
import { flushSync } from 'react-dom';
import { cleanSettings, evaluateDocument, evaluateDraft, MAX_EXPR_LENGTH, MAX_SHEET_ROWS, type RowResult, type TableColumn } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { plainValue, type DisplayOpts } from '../engine/format';
import { formatDisplayPreview, needsDisplayPreview } from '../ui/answerlayout';
import { FIND_WORD_MIN_W, NARROW_QUERY } from '../ui/breakpoints';
import { composerPlaceholder, EXAMPLE_CLEARED, GRAPH_BLOCK, isExampleRow, sheetWires, withoutExample } from '../ui/canvas';
import { accentFill, atLeast, themeOfChoice } from '../ui/appearance';
import { sheetCandidates } from '../ui/complete';
import { copyName, insertBefore, moveRows, SAVE_DELAY_MS, SAVED_SHEETS_FAILED, saveFailureReporter, sheetTitleRefs, withSheetView, type AppearancePrefs, type DocRow } from '../ui/document';
import { friendlyError } from '../ui/errortext';
import { pairedRows, type FigureEdit } from '../ui/figures';
import type { HistoryEntry } from '../ui/history';
import { expressionLink, linkLines, linkLinesLabel, readLinkQueries, sheetProtectedNames } from '../ui/links';
import { analogousTint, paletteFor, tabColorFor } from '../ui/palettes';
import { airStrength, GLASS_RADIUS, glassCard } from '../ui/glass';
import { CHOICES, SWITCHES, type ModePatch } from '../ui/modes';
import { lineToEnter } from '../ui/lineedit';
import { findInsert, type FnEntry } from '../ui/search';
import { sliderLine, stepSliderAnimation, withPercentSliders, type SliderDirection, type SliderRange } from '../ui/slider';
import { CURVE_EXAMPLE, curveExample, starterRows, type Example } from '../ui/starters';
import { importTable, tableFit, TABLE_FILE_LIMIT, TABLE_FILE_TOO_LARGE, type FitModel } from '../ui/tableData';
import { copyTableColumns } from '../ui/tables';
import { namesKey, sheetNames, type SheetNames } from '../ui/typeset';
import { canUnfold } from '../ui/unfold';
import { movedLabel, UndoStack, type Step } from '../ui/undo';
import { DELTA_LINGER_MS, lineDeltas, lineNumbers } from '../ui/wiretags';
import { ComposerDock, type ComposerDockHandle } from './ComposerDock';
import { copyText } from './clipboard';
import { downloadBlob, fileDate, fileStem } from './download';
import { GraphPane, type GraphPaneHandle } from './GraphPane';
import { useAutosave, useKeyboardInset, useMediaQuery, usePrintMode, useWindowWidth } from './hooks';
import { BrandMark } from './icons';
import { SpatialModal } from './SpatialModal';
import { type Command, FindModal, HistoryModal, ModesOverlay, PasteTableModal, PrivacyModal, SaveSheetDialog, SheetsModal, ShortcutsModal, type ActiveOverlay } from './Overlays';
import { createPageApi } from './pageapi';
import { SheetRows, type RowActions, type SheetPlacement } from './SheetRows';
import { shortcutAria, shortcutFor, shortcuts, workspaceChord } from './shortcuts';
import {
  blankWebDoc,
  clearHistoryEntries,
  deleteHistoryEntry,
  deleteSavedSheet,
  filledRows,
  isSameSheet,
  loadCurrentSheetName,
  loadHistoryEntries,
  loadInitialDoc,
  loadRecentFunctions,
  loadSavedSheets,
  makeExprRow,
  makeTableRow,
  newRowId,
  nextColor,
  parseWebSheet,
  recordHistoryEntry,
  recordRecentFunction,
  reportStorageTroubleTo,
  resolveAppearance,
  sameRows,
  saveDocToStorage,
  sheetAsText,
  STORAGE_KEYS,
  updateSavedSheet,
  withStorageLock,
  writeSavedSheet,
  type WebDoc,
  type WebSavedSheet,
} from './store';
import { Toast, ToastAnnouncement } from './Toast';
import { PICKED_NUMBER_ID, type TableScroll } from './RowCard';
import { Glass, useSolidGlass } from './glass/scene';
import { cn, Button, GlassGroup, GlassPill, LiquidCluster, Menu, OverlayGate, Segmented, shortcutLabel, wrapDialogTab } from './ui';

/** Auto shows the graph once a line plots; the other two hold the sheet or the graph whatever the lines do. */
type WorkspaceView = 'auto' | 'sheet' | 'both' | 'graph';

/** A touch screen, where the app's own keys do the typing. */
const TOUCH_QUERY = '(pointer: coarse)';
const SPEEDS = [0.5, 1, 2];
const NO_DELTAS: ReadonlyMap<string, string> = new Map();
const nextSpeed = (speed: number): number => SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
/** A sheet file is a few kilobytes. Past this it is something else, and reading it would only stall the page. */
const MAX_IMPORT_BYTES = 5_000_000;
/** The hosted copy names its landing page here (vite.config.ts); a copy opened from a file has none. */
const HOME_URL = document.querySelector<HTMLMetaElement>('meta[name="slopculator-home"]')?.content;
const FIND_SHORTCUTS = `${shortcutAria(shortcuts.find.keys)} ${shortcutAria(shortcuts.find.alternate)}`;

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

const exampleRows = (ex: Example): DocRow[] => starterRows(ex).map((line, i) => ({ ...makeExprRow(line.text, i), ...line }));

class SavedSheetUndoError extends Error {}

interface Notice { id: number; message: string; step?: Step; actionOnly?: boolean }
const focusOpenedGraph = (button: HTMLButtonElement | null) => button?.focus();

export function App() {
  const initial = useMemo(() => loadInitialDoc(readLinkQueries(location.hash) !== null), []);
  const [doc, setDoc] = useState<WebDoc>(initial.doc);
  const [sheetName, setSheetName] = useState<string | null>(initial.sheetName);
  const [savedSheets, setSavedSheets] = useState<WebSavedSheet[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [recentFns, setRecentFns] = useState<string[]>(() => loadRecentFunctions());

  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [insertId, setInsertId] = useState<string | null>(null);
  const hoverRowRef = useRef<string | null>(null);
  const [keypadOpen, setKeypadOpen] = useState(false);
  /** On a phone: the line that was tapped, and whether the graph is open over the whole screen. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [spatialId, setSpatialId] = useState<string>();
  const [overlay, setOverlay] = useState<ActiveOverlay>('none');
  const [renameFrom, setRenameFrom] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [viewMode, setViewMode] = useState<WorkspaceView>('auto');
  const [playingRowId, setPlayingRowId] = useState<string | null>(null);
  const [playSpeed, setPlaySpeed] = useState(1);
  /** True while a slider, number, point or figure drag is live, so exact BigInt math defers until release. */
  const [isDragging, setIsDragging] = useState(false);
  /**
   * The line just entered or opened, which the sheet scrolls to: the canvas above a phone's keys shows a few lines,
   * and a new one lands under them. `ask` counts the requests, so asking for the same line again scrolls again.
   */
  const [reveal, setReveal] = useState<{ id: string; ask: number; fromCommit: boolean } | null>(null);
  const revealRow = useCallback((id: string, fromCommit = false) => setReveal((was) => ({ id, ask: (was?.ask ?? 0) + 1, fromCommit })), []);
  // React calls a ref callback again whenever it is a new function, so a new one for each request is what scrolls.
  const revealRef = useMemo(() => (card: HTMLElement | null) => card?.scrollIntoView({ block: 'nearest' }), [reveal]);

  const isPhone = useMediaQuery(NARROW_QUERY);
  const windowWidth = useWindowWidth();
  const printing = usePrintMode();
  // An open phone graph belongs to that layout. Resizing back to it starts on the sheet.
  if (graphOpen && !isPhone) setGraphOpen(false);
  const touchKeys = useMediaQuery(TOUCH_QUERY) && isPhone;
  /** A phone this wide has room for Find as a word; a narrower one shows the magnifier, as the phone app does. */
  const findAsWord = useMediaQuery(`(min-width: ${FIND_WORD_MIN_W}px)`);
  const keyboardInset = useKeyboardInset();
  useLayoutEffect(() => {
    // Safari resizes its visual viewport after focus and after the browser has scrolled the field.
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && field.closest('.ph-canvas')) field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [keyboardInset]);
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const systemReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const composerRef = useRef<ComposerDockHandle>(null);
  const graphRef = useRef<GraphPaneHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dataInputRef = useRef<HTMLInputElement>(null);
  const phoneGraphOpener = useRef<HTMLButtonElement>(null);
  const sheetButtonRef = useRef<HTMLButtonElement>(null);
  const fileMenuRef = useRef<HTMLButtonElement>(null);
  const tableScroll = useRef<TableScroll>(new Map());
  const saveFromSheets = useRef(false);
  const focusAfterInsert = useRef(false);

  // Handlers read the sheet through these, so one that runs twice before a render sees its own first change.
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const draftTargetRef = useRef({ editingId, insertId });
  draftTargetRef.current = { editingId, insertId };
  const docRef = useRef(doc);
  docRef.current = doc;
  const sheetNameRef = useRef(sheetName);
  sheetNameRef.current = sheetName;
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const dirtyListsRef = useRef({ sessions: true, history: true, recentFunctions: false });

  const undoRef = useRef(new UndoStack());
  const librarySteps = useRef(new WeakSet<Step>());
  const titles = useMemo(sheetTitleRefs, []);
  const [, setUndoTick] = useState(0);
  useEffect(() => {
    undoRef.current.onChange = () => setUndoTick((t) => t + 1);
  }, []);

  const playMetaRef = useRef<{ range: SliderRange; dir: SliderDirection; value: number; name: string } | null>(null);
  /** The undo step a slider drag or Play is still writing into. */
  const slideRef = useRef<{ lines: string; step: Step; before: WebDoc; after: WebDoc } | null>(null);
  /** The lines a drag is changing and every line's answer when it began, until a moment after it ends. */
  const [dragFrom, setDragFrom] = useState<{ lines: string; answers: ReadonlyMap<string, number> } | null>(null);
  const deltaTimer = useRef(0);
  const tableEditRef = useRef<{ field: symbol; step: Step; update: (next: WebDoc) => void } | null>(null);
  const figureDragBeforeRef = useRef<WebDoc | null>(null);
  /** The document as the named sheet has it stored. Only a change from it is written back to that sheet. */
  const storedAsNamedRef = useRef<WebDoc | null>(initial.doc);
  /** A document taken from another tab. It is already in storage, and writing it back would bounce it to that tab. */
  const adoptedRef = useRef<{ doc: WebDoc; name: string | null } | null>(
    initial.restored ? { doc: initial.doc, name: initial.sheetName } : null,
  );

  // ---- Appearance ------------------------------------------------------------------------------------------------

  const appearance = useMemo(() => resolveAppearance(doc.ui, systemDark, systemReducedMotion), [doc.ui, systemDark, systemReducedMotion]);
  const solid = useSolidGlass(appearance.contrast);
  const headerSlide = !solid && !systemReducedMotion && appearance.motion === 'full' ? 'glass' : 'plain';

  // Apply the page's colors before the browser paints.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const theme = appearance.isDark ? 'dark' : 'light';
    // A new theme lands whole. Otherwise each control fades from its old color by itself, behind the page around it.
    // On initial mount root.dataset.theme is undefined, so there is no previous theme to snap away from.
    const recolor = root.dataset.theme !== undefined && root.dataset.theme !== theme;
    if (recolor) root.dataset.recolor = '';
    root.classList.toggle('dark', appearance.isDark);
    root.dataset.theme = theme;
    root.dataset.oled = appearance.pureBlack && appearance.isDark ? 'true' : 'false';
    root.dataset.contrast = appearance.contrast ? 'true' : 'false';
    root.dataset.motion = appearance.motion;
    root.style.setProperty('--accent', appearance.accent);
    const tokens = getComputedStyle(root);
    // Text in the accent is read against the darkest light ground or the lightest dark one it is drawn on, the chips'.
    // Green and amber fills are far too pale for white words, so what is written on a fill is picked to be read too.
    const ground = tokens.getPropertyValue('--well-solid').trim();
    const ink = /^#[0-9a-f]{6}$/i.test(ground) ? atLeast(appearance.accent, ground, appearance.contrast ? 7 : 4.5) : appearance.accent;
    root.style.setProperty('--accent-ink', ink);
    root.style.setProperty('--ring', ink);
    const filled = accentFill(appearance.accent);
    root.style.setProperty('--accent-fill', filled.fill);
    root.style.setProperty('--accent-foreground', filled.ink);
    // The browser's own bars take the page's colour, whichever theme the app is in (it can differ from the system's).
    const page = tokens.getPropertyValue('--background').trim();
    if (page) document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', page));
    if (recolor) {
      void document.body.offsetHeight; // takes every new color now, while nothing can fade to it
      delete root.dataset.recolor;
    }
  }, [appearance]);

  // ---- Notices ---------------------------------------------------------------------------------------------------

  const noticeSeq = useRef(0);
  /** Shows a toast. With `step`, it offers Undo for as long as that step is the newest. */
  const notify = useCallback((message: string, step?: Step, actionOnly?: boolean) => {
    setNotice({ id: ++noticeSeq.current, message, step, actionOnly });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    reportStorageTroubleTo(notify);
    return () => reportStorageTroubleTo(() => {});
  }, [notify]);

  // ---- Saving ----------------------------------------------------------------------------------------------------

  const reportSave = useMemo(() => saveFailureReporter(notify), [notify]);
  const working = useMemo(() => ({ doc, name: sheetName }), [doc, sheetName]);
  const autosave = useAutosave(working, ({ doc: latest, name }) => {
    if (latest === adoptedRef.current?.doc && name === adoptedRef.current.name) return;
    // The working copy also saves on pagehide. Keep that write synchronous.
    const workingSaved = saveDocToStorage(latest, name);
    if (!name || latest === storedAsNamedRef.current) {
      reportSave(workingSaved);
      return;
    }
    void withStorageLock(STORAGE_KEYS.sessions, () => {
      const named = updateSavedSheet(name, latest);
      if (sheetNameRef.current === name && docRef.current === latest) {
        if (named === 'missing') {
          sheetNameRef.current = null;
          setSheetName(null);
        } else if (named === 'saved') {
          storedAsNamedRef.current = latest;
        }
      }
      reportSave(workingSaved && named !== 'failed');
    }).catch(() => reportSave(false));
  }, SAVE_DELAY_MS);

  /** Names the open sheet. A change still waiting is saved under the old name first. */
  const nameSheet = useCallback((name: string | null) => {
    if (name === sheetNameRef.current) return;
    autosave.flush();
    sheetNameRef.current = name;
    setSheetName(name);
  }, [autosave]);

  const showOverlay = useCallback((next: ActiveOverlay) => {
    if (next === 'sheets' || next === 'save') {
      setSavedSheets(loadSavedSheets());
      dirtyListsRef.current.sessions = false;
    }
    if (next === 'history') {
      setHistory(loadHistoryEntries());
      dirtyListsRef.current.history = false;
    }
    if (next === 'find' && dirtyListsRef.current.recentFunctions) {
      setRecentFns(loadRecentFunctions());
      dirtyListsRef.current.recentFunctions = false;
    }
    if (next === 'save') {
      setRenameFrom(null);
      saveFromSheets.current = false;
    }
    setOverlay(next);
  }, []);

  // ---- The sheet, evaluated ----------------------------------------------------------------------------------------

  const rows = useMemo(() => filledRows(doc.rows), [doc.rows]);
  // Pure UI row flags (view, open, hidden, color, example) don't change math evaluation; reuse the prior input array.
  const evalRowsRef = useRef<DocRow[]>([]);
  const evalRows = useMemo(() => {
    const prev = evalRowsRef.current;
    if (prev.length === rows.length && rows.every((r, i) => {
      const p = prev[i];
      if (r === p) return true;
      if (r.id !== p.id || r.kind !== p.kind) return false;
      if (r.kind === 'table') return p.kind === 'table' && r.columns === p.columns;
      return p.kind === 'expr' && r.text === p.text && r.dist === p.dist && r.slider === p.slider;
    })) return prev;
    evalRowsRef.current = rows;
    return rows;
  }, [rows]);
  const isInteractiveDrag = isDragging || playingRowId !== null;
  const results = useMemo<RowResult[]>(
    () => withPercentSliders(evalRows, evaluateDocument(evalRows, doc.settings, isInteractiveDrag ? { exact: false } : undefined)),
    [evalRows, doc.settings, isInteractiveDrag],
  );
  const answersRef = useRef({ rows, results });
  answersRef.current = { rows, results };
  const deltas = useMemo(() => (dragFrom ? lineDeltas(dragFrom.answers, rows, results) : NO_DELTAS), [dragFrom, rows, results]);
  const committedError = reveal?.fromCommit ? results.find((r) => r.id === reveal.id)?.error : undefined;

  /** The composer's line as Enter will commit it, evaluated in place. */
  const entering = useMemo(() => {
    if (!draft.trim()) return undefined;
    return lineToEnter(draft.trim(), (text) => {
      if (editingId) {
        const at = rows.findIndex((r) => r.id === editingId);
        if (at < 0) return undefined;
        return evaluateDocument(rows.map((r) => (r.id === editingId && r.kind === 'expr' ? { ...r, text } : r)), doc.settings)[at];
      }
      const insertAt = insertId ? evalRows.findIndex((r) => r.id === insertId) : evalRows.length;
      return evaluateDraft(evalRows, results, doc.settings, { id: '__draft', kind: 'expr', text }, insertAt < 0 ? evalRows.length : insertAt);
    });
  }, [draft, editingId, insertId, rows, evalRows, results, doc.settings]);

  const namesRef = useRef<{ key: string; value: SheetNames } | null>(null);
  const names = useMemo(() => {
    const next = sheetNames(rows, results, doc.settings.lineNames);
    const key = namesKey(next);
    if (namesRef.current?.key === key) return namesRef.current.value;
    namesRef.current = { key, value: next };
    return next;
  }, [rows, results, doc.settings.lineNames]);

  /** What reads what on the sheet, and which lines draw on the graph. */
  const wires = useMemo(() => sheetWires(rows, results, { lineNames: doc.settings.lineNames }), [rows, results, doc.settings.lineNames]);

  /** For each line, the names it reads from other lines. */
  const depsByRow = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const w of wires) {
      const list = map.get(w.to) ?? [];
      if (!list.includes(w.name)) list.push(w.name);
      map.set(w.to, list);
    }
    return map;
  }, [wires]);

  const candidates = useMemo(() => sheetCandidates(rows, results), [rows, results]);

  const sheetsOpen = overlay === 'sheets' || overlay === 'save';
  const definedVars = useMemo(() => {
    if (!sheetsOpen) return [];
    const out: { name: string; value: string }[] = [];
    for (const r of results) {
      if (!r.defines || r.error || r.value === undefined) continue;
      const v = r.value;
      const value = needsDisplayPreview(v)
        ? formatDisplayPreview(v, doc.display, r.prob, r.precise)
        : plainValue(v, doc.display, r.prob, r.precise);
      out.push({ name: r.defines, value });
    }
    return out;
  }, [sheetsOpen, results, doc.display]);

  const hasGraphItems = useMemo(() => results.some((r, k) => r.graph.length > 0 && !rows[k]?.hidden), [results, rows]);
  const hasExampleRows = useMemo(() => rows.some(isExampleRow), [rows]);
  const pairedIds = useMemo(() => pairedRows(rows, results), [rows, results]);

  // ---- Layout ----------------------------------------------------------------------------------------------------

  const showGraph = !isPhone && (viewMode === 'graph' || viewMode === 'both' || (viewMode === 'auto' && hasGraphItems));
  const placement: SheetPlacement | null = isPhone ? 'phone' : !showGraph ? 'centered' : viewMode === 'graph' && !printing ? null : 'floating';
  const desktopLayoutValue = placement === 'centered' ? 'sheet' : placement === null ? 'graph' : 'both';
  const floatingSheetWidth = Math.min(410, Math.round(windowWidth * 0.44));

  const toggleKeypad = useCallback(() => {
    if (!isPhone && placement !== null) setKeypadOpen((open) => !open);
  }, [isPhone, placement]);

  const closePhoneGraph = () => {
    flushSync(() => setGraphOpen(false));
    if (phoneGraphOpener.current) phoneGraphOpener.current.focus();
    else composerRef.current?.focus();
  };

  // ---- Changing the sheet ------------------------------------------------------------------------------------------

  const applyDoc = useCallback((next: WebDoc) => {
    docRef.current = next;
    setDoc(next);
    const present = (id: string | null) => id && next.rows.some((row) => row.id === id) ? id : null;
    setSelectedId(present);
    if (hoverRowRef.current && !present(hoverRowRef.current)) {
      hoverRowRef.current = null;
      graphRef.current?.setHoverRow(null);
    }
    const { editingId, insertId } = draftTargetRef.current;
    if ((editingId && !present(editingId)) || (insertId && !present(insertId))) {
      setEditingId(null);
      setInsertId(null);
      setDraft('');
    }
  }, []);

  const stopPlay = useCallback(() => {
    const wasPlaying = playMetaRef.current !== null;
    setPlayingRowId(null);
    setIsDragging(false);
    playMetaRef.current = null;
    slideRef.current = null;
    if (wasPlaying) autosave.resume();
  }, [autosave]);

  const leaveEdit = useCallback(() => {
    setEditingId(null);
    setInsertId(null);
    setSelectedId(null);
    setDraft('');
  }, []);

  /**
   * Takes what another tab saved, when it's the sheet that is open here with changes. A different sheet is left to that
   * tab, and this one keeps its lines.
   */
  const followTab = useCallback((stored: string) => {
    const fromStorage = docRef.current === adoptedRef.current?.doc && sheetNameRef.current === adoptedRef.current.name;
    const atStartup = docRef.current === initial.doc && sheetNameRef.current === initial.sheetName;
    if (autosave.pending() && !fromStorage && !atStartup) return;
    const theirs = parseWebSheet(stored);
    if (!theirs) return;
    const name = theirs.name === undefined ? loadCurrentSheetName() : theirs.name;
    const currentName = sheetNameRef.current;
    const same = currentName === null ? isSameSheet(docRef.current.rows, theirs.doc.rows, name !== null)
      // Follow a rename of the open sheet. Keep different named sheets open independently.
      : name === currentName || (!!name && sameRows(docRef.current.rows, theirs.doc.rows)
        && !loadSavedSheets().some((sheet) => sheet.name === currentName));
    if (!same) {
      // The working sheet in storage is now theirs, so a reload here would open it.
      adoptedRef.current = null;
      autosave.owe();
      return;
    }
    stopPlay();
    // What's half typed here stays in the composer. Keeping this tab's old sheet for it would write over theirs on
    // Enter. If the line it was changing is gone, it's a new line.
    const there = (id: string | null) => (id && theirs.doc.rows.some((r) => r.id === id) ? id : null);
    const target = { editingId: there(draftTargetRef.current.editingId), insertId: there(draftTargetRef.current.insertId) };
    draftTargetRef.current = target;
    setEditingId(target.editingId);
    setInsertId(target.insertId);
    // The undo steps belong to the sheet that was just replaced.
    undoRef.current.clear();
    adoptedRef.current = { doc: theirs.doc, name };
    storedAsNamedRef.current = theirs.doc;
    sheetNameRef.current = name;
    setSheetName(name);
    applyDoc(theirs.doc);
  }, [applyDoc, autosave, initial, stopPlay]);

  /**
   * Changes the sheet as one undo step, and says so in a toast unless `quiet`. `sheetName` renames the open sheet with
   * it (null for none), and undo puts the name back too. False when nothing changed or the sheet is full.
   */
  type ChangeOptions = { quiet?: boolean; sheetName?: string | null; selection?: string | null; field?: symbol; actionOnly?: boolean };
  const change = useCallback((label: string, edit: (now: WebDoc) => WebDoc, opts: ChangeOptions = {}): boolean => {
    let before = docRef.current;
    let after = edit(before);
    if (after === before) return false;
    if (after.rows.length > MAX_SHEET_ROWS && after.rows.length > before.rows.length) {
      notify(`A sheet holds up to ${MAX_SHEET_ROWS} lines.`);
      return false;
    }
    const open = tableEditRef.current;
    if (open && opts.field === open.field && undoRef.current.top() === open.step) {
      open.update(after);
      applyDoc(after);
      return true;
    }
    tableEditRef.current = null;
    const selectedBefore = selectedRef.current;
    const selectedAfter = opts.selection === undefined ? selectedBefore : opts.selection;
    let titleBefore = titles.get(sheetNameRef.current);
    let titleAfter = opts.sheetName === undefined ? titleBefore : titles.get(opts.sheetName);
    const go = (forward: boolean) => () => {
      const [from, to] = forward ? [before, after] : [after, before];
      stopPlay();
      leaveEdit();
      if (opts.sheetName !== undefined) {
        // Save As and Rename can happen while either side of this step is open.
        const leaving = titles.get(sheetNameRef.current);
        if (forward) titleBefore = leaving;
        else titleAfter = leaving;
        nameSheet((forward ? titleAfter : titleBefore).name);
      }
      const now = docRef.current;
      const next = withParts(now, from, to);
      if (opts.sheetName !== undefined && from.ui !== to.ui) {
        const patch = Object.fromEntries(Object.entries({ ...from.ui, ...to.ui }).flatMap(([key]) => {
          const field = key as keyof WebDoc['ui'];
          return from.ui[field] !== to.ui[field] && now.ui[field] === from.ui[field] ? [[field, to.ui[field]]] : [];
        }));
        next.ui = { ...now.ui, ...patch };
      }
      applyDoc(next);
      if (opts.selection !== undefined) {
        const id = forward ? selectedAfter : selectedBefore;
        setSelectedId(id && next.rows.some((row) => row.id === id) ? id : null);
        if (id) revealRow(id);
      }
    };
    stopPlay();
    nameSheet(titleAfter.name);
    applyDoc(after);
    if (opts.selection !== undefined) setSelectedId(selectedAfter);
    const step = undoRef.current.push({ label, quiet: opts.quiet, undo: go(false), redo: go(true) });
    if (opts.field) {
      tableEditRef.current = {
        field: opts.field,
        step,
        update: (next) => {
          // Keep unrelated mode switches made while editing a field out of this undo step.
          if (before.settings === after.settings) before = { ...before, settings: next.settings };
          if (before.display === after.display) before = { ...before, display: next.display };
          after = next;
        },
      };
    }
    if (opts.quiet) setNotice(null);
    else notify(label, step, opts.actionOnly);
    return true;
  }, [applyDoc, leaveEdit, nameSheet, notify, revealRow, stopPlay, titles]);

  const changeRows = useCallback((label: string, edit: (now: DocRow[]) => DocRow[], opts?: ChangeOptions) =>
    change(label, (now) => {
      const rows = edit(now.rows);
      return rows === now.rows ? now : { ...now, rows };
    }, opts), [change]);

  const replayStep = useCallback((direction: 'undo' | 'redo') => {
    const top = () => direction === 'undo' ? undoRef.current.top() : undoRef.current.peekRedo();
    const pending = top();
    if (!pending) return;
    const replay = () => {
      tableEditRef.current = null;
      const step = undoRef.current[direction]();
      if (step && !step.quiet) notify(`${direction === 'undo' ? 'Undid' : 'Redid'} ${step.label}`);
    };
    if (librarySteps.current.has(pending)) {
      void withStorageLock(STORAGE_KEYS.sessions, () => {
        if (top() === pending) replay();
      }).catch((error: unknown) => {
        if (!(error instanceof SavedSheetUndoError) && !(error instanceof DOMException && error.name === 'TimeoutError')) throw error;
        notify(SAVED_SHEETS_FAILED);
      });
    } else replay();
  }, [notify]);

  const handleUndo = useCallback(() => replayStep('undo'), [replayStep]);
  const handleRedo = useCallback(() => replayStep('redo'), [replayStep]);

  const recordHistory = useCallback((rowId: string, precomputed?: RowResult) => {
    const { rows, settings } = docRef.current;
    const name = sheetNameRef.current;
    void withStorageLock(STORAGE_KEYS.history, () => {
      const next = recordHistoryEntry(rows, settings, rowId, name, precomputed);
      if (overlayRef.current === 'history') {
        setHistory(next);
        dirtyListsRef.current.history = false;
      } else {
        dirtyListsRef.current.history = true;
      }
    }).catch(() => notify('Could not update history. Browser storage may be full or off.'));
  }, [notify]);

  const handleCommit = useCallback(() => {
    const text = entering?.text;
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
      ? changeRows(insertId ? 'Inserted line' : 'Added line', (now) => insertBefore(filledRows(now), row, insertId), { quiet: true, ...(insertId ? { selection: null } : {}) })
      : change('Edited line', (now) => withLineEdits(now, [{ rowId, text }]), { quiet: true });
    if (!changed && row) return;
    recordHistory(rowId, entering?.result ? { ...entering.result, id: rowId } : undefined);
    leaveEdit();
    revealRow(rowId, true);
  }, [change, changeRows, editingId, entering, insertId, leaveEdit, notify, recordHistory, revealRow]);

  const handleEditRow = useCallback((rowId: string) => {
    const row = docRef.current.rows.find((r) => r.id === rowId);
    if (!row || row.kind !== 'expr') return;
    stopPlay();
    setInsertId(null);
    setEditingId(rowId);
    setDraft(row.text);
    composerRef.current?.focus();
    revealRow(rowId);
  }, [revealRow, stopPlay]);

  const handleEditLast = useCallback(() => {
    const last = filledRows(docRef.current.rows).reverse().find((r) => r.kind === 'expr');
    if (last) handleEditRow(last.id);
  }, [handleEditRow]);

  const handleUpdateExpr = useCallback((rowId: string, text: string, label?: string) => {
    change(label ?? 'Updated line', (now) => withLineEdits(now, [{ rowId, text }]), { quiet: !label });
  }, [change]);

  const handleUpdateRow = useCallback((rowId: string, patch: Partial<DocRow>, field?: symbol) => {
    changeRows('Updated line', (now) => now.map((r) => (r.id === rowId ? ({ ...r, ...patch } as DocRow) : r)), { quiet: true, field });
  }, [changeRows]);

  const handleInsertAbove = useCallback((rowId: string) => {
    stopPlay();
    setEditingId(null);
    setInsertId(rowId);
    setDraft('');
    composerRef.current?.focus();
  }, [stopPlay]);

  const handleShowSteps = useCallback(() => {
    const line = rows.filter((row, k) => row.kind === 'expr' && canUnfold(row.text, results[k], names.vars)).at(-1);
    if (!line) return notify('No line here has steps to show. Try (2 + 3) * 4.');
    if (placement === null) setViewMode('both');
    if (!line.open) handleUpdateRow(line.id, { open: true });
    revealRow(line.id);
  }, [handleUpdateRow, names, notify, placement, results, revealRow, rows]);

  const handleMove = useCallback((rowId: string, targetId: string, after: boolean) => {
    const rows = docRef.current.rows;
    const from = rows.findIndex((row) => row.id === rowId);
    const to = rows.findIndex((row) => row.id === targetId);
    if (from < 0 || to < 0) return;
    const next = moveRows(rows, [from], to + Number(after));
    if (next === rows) return;
    changeRows(movedLabel(from + 1, to < from), () => next, { selection: selectedRef.current });
    revealRow(rowId);
  }, [changeRows, revealRow]);

  const handleDeleteRow = useCallback((rowId: string) => {
    const hadFocus = document.activeElement?.closest<HTMLElement>('[data-row-id]')?.dataset.rowId === rowId;
    if (editingId === rowId) leaveEdit();
    changeRows('Deleted line', (now) => {
      const kept = now.filter((r) => r.id !== rowId);
      return kept.length ? kept : [makeExprRow('', 0)];
    });
    setSelectedId(null);
    if (hadFocus) composerRef.current?.focus();
  }, [changeRows, editingId, leaveEdit]);

  const handleClearAll = useCallback(() => {
    leaveEdit();
    changeRows('Cleared sheet', () => [makeExprRow('', 0)], { actionOnly: true });
  }, [changeRows, leaveEdit]);

  /** Takes the example's lines out for `put` in their place. A new line half typed stays, and an edit of a line doesn't. */
  const replaceExample = useCallback((label: string, put: (kept: DocRow[]) => DocRow[]) => {
    if (editingId) leaveEdit();
    setInsertId(null);
    setSelectedId(null);
    changeRows(label, (now) => put(withoutExample(now, answersRef.current.results, { lineNames: docRef.current.settings.lineNames })));
  }, [changeRows, editingId, leaveEdit]);

  const handleClearExample = useCallback(() => {
    replaceExample(EXAMPLE_CLEARED, (kept) => (kept.length ? kept : [makeExprRow('', 0)]));
  }, [replaceExample]);

  /** From the welcome to a curve, in its place: the person's own lines stay. */
  const handlePlotExample = useCallback(() => {
    replaceExample(`Loaded ${CURVE_EXAMPLE.title}`, (kept) => [...exampleRows(curveExample(sheetNames(kept))), ...kept]);
  }, [replaceExample]);

  const handleDuplicateRow = useCallback((rowId: string) => {
    let copyId: string | null = null;
    changeRows('Duplicated line', (now) => {
      const idx = now.findIndex((r) => r.id === rowId);
      if (idx < 0) return now;
      const src = now[idx];
      const copy: DocRow = src.kind === 'table'
        ? { ...src, id: newRowId(), color: nextColor(now), columns: copyTableColumns(now, src.columns), example: undefined }
        : { ...src, id: newRowId(), color: nextColor(now), example: undefined };
      copyId = copy.id;
      return [...now.slice(0, idx + 1), copy, ...now.slice(idx + 1)];
    });
    if (copyId) {
      setSelectedId(null);
      revealRow(copyId);
    }
  }, [changeRows, revealRow]);

  const appendTable = useCallback((source?: string | TableColumn[]) => {
    const kept = filledRows(docRef.current.rows);
    const data = typeof source === 'string' ? importTable(source, kept, results) : source && { columns: source };
    if (data && 'message' in data) return notify(data.message);
    const table = makeTableRow(kept, data?.columns);
    if (changeRows(data ? 'Imported data table' : 'Added table', () => [...kept, table])) revealRow(table.id);
  }, [changeRows, notify, results, revealRow]);
  const handleAddTable = useCallback(() => appendTable(), [appendTable]);

  const handleImportTable = async (file: File) => {
    if (file.size > TABLE_FILE_LIMIT) return notify(TABLE_FILE_TOO_LARGE);
    const target = docRef.current.rows;
    try {
      const text = await file.text();
      if (target !== docRef.current.rows) return notify('The sheet changed. Choose the file again.');
      appendTable(text);
    } catch {
      notify('Could not read that file. Choose a UTF-8 CSV or TSV file.');
    }
  };

  const openSpatial = useCallback((id?: string) => {
    setSpatialId(id);
    setOverlay('spatial');
  }, []);
  const addPlotExample = (text: string) => {
    const kept = filledRows(docRef.current.rows);
    const line = makeExprRow(text, nextColor(kept));
    setOverlay('none');
    if (changeRows('Added 3D plot', () => [...kept, line])) {
      revealRow(line.id);
      recordHistory(line.id);
    }
  };

  const handleFit = useCallback((rowId: string, model: FitModel) => {
    const rows = docRef.current.rows;
    const i = rows.findIndex((r) => r.id === rowId);
    const table = rows[i];
    if (table?.kind !== 'table') return;
    const fit = tableFit(rows, table.columns, model, results);
    if ('message' in fit) return notify(fit.message);
    const line = makeExprRow(fit.text, nextColor(rows));
    if (changeRows('Added regression', () => insertBefore(rows, line, rows[i + 1]?.id))) {
      revealRow(line.id);
      recordHistory(line.id);
    }
  }, [changeRows, notify, recordHistory, results, revealRow]);

  // ---- Sliders, Play and figures -------------------------------------------------------------------------------------

  /**
   * Writes a line from a drag of its slider or of a number in it, or from Play. Every frame of one drag goes into a
   * single undo step: a new step starts only when another change, or the end of the drag, has come between.
   */
  const slide = useCallback((edits: readonly LineEdit[], label = 'Moved slider') => {
    const before = docRef.current;
    const after = withLineEdits(before, edits);
    if (after === before) return;
    autosave.pause();
    applyDoc(after);
    const lines = edits.map((e) => e.rowId).join(' ');
    const open = slideRef.current;
    // Play sweeps for as long as it likes, so it has no start to measure from.
    if (!playMetaRef.current) {
      setIsDragging(true);
      window.clearTimeout(deltaTimer.current);
      const { rows: were, results: read } = answersRef.current;
      // The last drag's changes stay up for a moment after it. A new drag of the same line measures from its own start.
      setDragFrom((from) => (from?.lines === lines && open?.lines === lines ? from : { lines, answers: lineNumbers(were, read) }));
    }
    if (open && open.lines === lines && undoRef.current.top() === open.step) {
      open.after = after;
      return;
    }
    const entry = { lines, before, after, step: undefined as unknown as Step };
    entry.step = undoRef.current.push({
      label,
      quiet: true,
      undo: () => { stopPlay(); applyDoc({ ...docRef.current, rows: entry.before.rows }); },
      redo: () => { stopPlay(); applyDoc({ ...docRef.current, rows: entry.after.rows }); },
    });
    slideRef.current = entry;
  }, [applyDoc, autosave, stopPlay]);

  /** Ends a drag, so the next one is its own undo step. One that came back to where it began leaves nothing to undo. */
  const endSlide = useCallback(() => {
    setIsDragging(false);
    const open = slideRef.current;
    slideRef.current = null;
    const text = (doc: WebDoc, id: string) => { const row = doc.rows.find((r) => r.id === id); return row?.kind === 'expr' ? row.text : undefined; };
    if (open && undoRef.current.top() === open.step && open.lines.split(' ').every((id) => text(open.before, id) === text(open.after, id))) undoRef.current.cancel(open.step);
    if (!playMetaRef.current) autosave.resume();
  }, [autosave]);

  // Lifting the finger ends a drag. Play ends in stopPlay.
  useEffect(() => {
    const linger = (e?: Event) => {
      // Shift or Alt let go in the middle of a drag only changes its pace.
      if (e instanceof KeyboardEvent && /^(Shift|Alt|Control|Meta)$/.test(e.key)) return;
      if (e instanceof KeyboardEvent) {
        setIsDragging(false);
        if (!playMetaRef.current) autosave.resume();
      }
      window.clearTimeout(deltaTimer.current);
      // Nothing on the page marks the moment the changes have been read, so they stay for the time the phone app gives them.
      deltaTimer.current = window.setTimeout(() => setDragFrom(null), DELTA_LINGER_MS);
    };
    const endDrag = () => {
      if (playMetaRef.current) return;
      endSlide();
      linger();
    };
    // The browser cancels a touch's pointer when it takes the finger for scrolling, which the glass slider then follows.
    const cancelled = (e: PointerEvent) => { if (e.pointerType !== 'touch') endDrag(); };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', cancelled);
    window.addEventListener('touchend', endDrag);
    window.addEventListener('touchcancel', endDrag);
    window.addEventListener('keyup', linger);
    return () => {
      window.clearTimeout(deltaTimer.current);
      window.removeEventListener('keyup', linger);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', cancelled);
      window.removeEventListener('touchend', endDrag);
      window.removeEventListener('touchcancel', endDrag);
    };
  }, [autosave, endSlide]);

  const slideTo = useCallback((rowId: string, name: string, value: number) => {
    const row = docRef.current.rows.find((r) => r.id === rowId);
    if (row?.kind === 'expr') slide([{ rowId, text: sliderLine(row.text, name, value) }]);
  }, [slide]);

  const handleSliderDrag = useCallback((rowId: string, name: string, value: number) => {
    if (playMetaRef.current) stopPlay();
    slideTo(rowId, name, value);
  }, [slideTo, stopPlay]);

  const handleNumberDrag = useCallback((rowId: string, text: string) => {
    if (playMetaRef.current) stopPlay();
    slide([{ rowId, text }], 'Changed number');
  }, [slide, stopPlay]);
  /** A drag of a number is its own step, whatever Play or a slider's keys have left open. */
  const handleNumberDragStart = useCallback(() => {
    if (playMetaRef.current) stopPlay();
    endSlide();
  }, [endSlide, stopPlay]);
  const handleNumberDragCancel = useCallback(() => {
    setIsDragging(false);
    const open = slideRef.current;
    slideRef.current = null;
    setDragFrom(null);
    if (open) undoRef.current.cancel(open.step);
    if (!playMetaRef.current) autosave.resume();
  }, [autosave]);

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
    window.clearTimeout(deltaTimer.current);
    setDragFrom(null);
    autosave.pause();
    playMetaRef.current = { range, dir: 1, value: slider.value, name: slider.name };
    setPlayingRowId(rowId);
  }, [autosave, playingRowId, results, rows, stopPlay]);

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
      slideTo(playingRowId, meta.name, next.value);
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
  }, [appearance.motion, playSpeed, playingRowId, slideTo, stopPlay]);

  /** A figure's handle moved. The lines follow at once; `commit` (the release) makes the whole drag one undo step. */
  const handleApplyFigureEdits = useCallback((ownId: string, edits: readonly FigureEdit[], commit: boolean) => {
    if (edits.length > 0) {
      let changed = false;
      const nextRows = docRef.current.rows.map((r) => {
        if (r.kind !== 'expr') return r;
        const edit = edits.find((e) => (e.kind === 'line' ? r.id === ownId : r.id === e.id));
        if (edit && edit.text !== r.text) {
          changed = true;
          return { ...r, text: edit.text };
        }
        return r;
      });
      if (changed) {
        if (playMetaRef.current) stopPlay();
        if (!commit) {
          setIsDragging(true);
          autosave.pause();
        }
        figureDragBeforeRef.current ??= docRef.current;
        applyDoc({ ...docRef.current, rows: nextRows });
      }
    }
    if (commit) setIsDragging(false);
    const before = figureDragBeforeRef.current;
    if (!commit) return;
    autosave.resume();
    if (!before) return;
    figureDragBeforeRef.current = null;
    const after = docRef.current;
    if (before === after) return;
    const go = (from: WebDoc, to: WebDoc) => () => { stopPlay(); leaveEdit(); applyDoc(withParts(docRef.current, from, to)); };
    undoRef.current.push({ label: 'Adjusted figure', quiet: true, undo: go(after, before), redo: go(before, after) });
  }, [applyDoc, autosave, leaveEdit, stopPlay]);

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
    if (sheet.name === sheetNameRef.current) return;
    // The library can change in another tab while the dialog is open.
    const latest = loadSavedSheets().find((saved) => saved.name === sheet.name);
    if (latest) openDoc(`Opened “${latest.name}”`, latest.name, (now) => ({ ...latest.doc, ui: withSheetView(now.ui, latest.doc.ui) }));
  }, [openDoc]);

  const handleLoadStarter = useCallback((starter: Example) => {
    openDoc(`Loaded ${starter.title}`, null, (now) => ({ ...now, rows: exampleRows(starter) }));
  }, [openDoc]);

  const handleSaveSheet = useCallback((name: string, replace: boolean) => withStorageLock(STORAGE_KEYS.sessions, () => {
    const sheets = loadSavedSheets();
    if ((renameFrom || name !== sheetNameRef.current) && !replace && sheets.some((sheet) => sheet.name === name)) {
      setSavedSheets(sheets);
      return false;
    }
    // Flush the old name before writing anything that removes or replaces it.
    autosave.flush();
    const isCurrent = !renameFrom || renameFrom === sheetNameRef.current;
    const source = isCurrent ? docRef.current : sheets.find((s) => s.name === renameFrom)?.doc;
    const updated = source ? writeSavedSheet(name, source, renameFrom ?? undefined) : null;
    if (!source || !updated) {
      notify(SAVED_SHEETS_FAILED);
      return false;
    }
    if (renameFrom) titles.rename(renameFrom, name);
    else if (name !== sheetNameRef.current) titles.replace(name);
    if (isCurrent) {
      storedAsNamedRef.current = docRef.current;
      nameSheet(name);
      if (!saveDocToStorage(source, name)) {
        setSavedSheets(updated);
        notify(`Saved “${name}” in Sheets. The working sheet couldn't be saved.`);
        return true;
      }
    }
    setSavedSheets(updated);
    notify(renameFrom ? `Renamed to “${name}”` : `Saved “${name}”`);
    return true;
  }), [autosave, nameSheet, notify, renameFrom, titles]);

  const handleRenameSheet = (name: string) => {
    saveFromSheets.current = true;
    setRenameFrom(name);
    setOverlay('save');
  };

  const handleDuplicateSheet = (from: string | null) => void withStorageLock(STORAGE_KEYS.sessions, () => {
    autosave.flush();
    const sheets = loadSavedSheets();
    const source = !from || from === sheetNameRef.current ? docRef.current : sheets.find((s) => s.name === from)?.doc;
    if (!source) return;
    const name = copyName(from ?? 'Sheet', sheets.map((s) => s.name));
    const updated = writeSavedSheet(name, source);
    if (!updated) {
      notify(SAVED_SHEETS_FAILED);
      return;
    }
    titles.replace(name);
    setSavedSheets(updated);
    const created = updated.find((s) => s.name === name);
    if (created) openDoc(`Opened “${created.name}”`, created.name, (now) => ({ ...created.doc, ui: withSheetView(now.ui, created.doc.ui) }));
    setOverlay('none');
  }).catch(() => notify(SAVED_SHEETS_FAILED));

  const handleDeleteSavedSheet = useCallback((name: string) => void withStorageLock(STORAGE_KEYS.sessions, () => {
    // The open sheet lets go of its name first. That flushes a save that was waiting, which would otherwise run after
    // the delete and write the sheet straight back.
    const wasOpen = sheetNameRef.current === name;
    if (wasOpen) nameSheet(null);
    const sheet = loadSavedSheets().find((s) => s.name === name);
    const afterDelete = sheet ? deleteSavedSheet(name) : null;
    if (!sheet || !afterDelete) {
      if (wasOpen) nameSheet(name);
      return;
    }
    setSavedSheets(afterDelete);
    let restoredTitle = titles.get(name);
    const step = undoRef.current.push({
      label: `Deleted “${name}”`,
      undo: () => {
        const names = loadSavedSheets().map((entry) => entry.name);
        const target = names.includes(name) ? copyName(name, names) : name;
        const restored = writeSavedSheet(target, sheet.doc);
        if (!restored) throw new SavedSheetUndoError();
        restoredTitle = titles.get(target);
        if (wasOpen && sheetNameRef.current === null) nameSheet(target);
        setSavedSheets(restored);
      },
      redo: () => {
        const target = restoredTitle.name;
        if (!target) return;
        autosave.flush();
        const remaining = deleteSavedSheet(target);
        if (!remaining) throw new SavedSheetUndoError();
        if (sheetNameRef.current === target) nameSheet(null);
        setSavedSheets(remaining);
      },
    });
    librarySteps.current.add(step);
    notify(step.label, step);
  }).catch(() => notify(SAVED_SHEETS_FAILED)), [autosave, nameSheet, notify, titles]);

  const handleExportJson = useCallback(() => {
    try {
      const payload = JSON.stringify({ app: 'slopculator', ...docRef.current }, null, 2);
      downloadBlob(new Blob([payload], { type: 'application/json' }), `${fileStem(sheetNameRef.current)}-${fileDate(true)}.json`);
      notify('Exported sheet JSON');
    } catch {
      notify('Could not download sheet JSON');
    }
  }, [notify]);

  const handleImportJson = useCallback((file: File) => {
    const unreadable = () => notify('Not a Slopculator sheet. Choose a JSON export from Slopculator.');
    if (file.size > MAX_IMPORT_BYTES) {
      notify('Choose a sheet file under 5 MB.');
      return;
    }
    file.text().then((raw) => {
      const imported = parseWebSheet(raw);
      if (!imported) return unreadable();
      openDoc(`Imported ${file.name}`, null, (now) => ({
        ...imported.doc,
        ui: { ...withSheetView(now.ui, imported.doc.ui), ...imported.doc.ui },
      }));
    }).catch(unreadable);
  }, [notify, openDoc]);

  const handleCopySheet = useCallback(() => {
    const text = sheetAsText(doc.rows, results, doc.display);
    if (!text) {
      notify('Nothing on the sheet to copy');
      return;
    }
    void copyText(text).then((ok) => notify(ok ? 'Copied sheet as text' : 'Clipboard blocked. Select and copy manually.'));
  }, [doc.rows, results, doc.display, notify]);

  const handleCopyLink = useCallback(() => {
    const link = expressionLink(rows, HOME_URL ? location.origin + location.pathname : undefined);
    if ('message' in link) return notify(link.message);
    void copyText(link.url).then((ok) => notify(ok ? 'Copied share link' : 'Clipboard blocked. Select and copy manually.'));
  }, [rows, notify]);

  const insertInComposer = useCallback((text: string) => {
    // Find, History, and Sheets also open over the full graph, where the composer is absent.
    if (placement === null) flushSync(() => setViewMode('both'));
    if (isPhone && graphOpen) flushSync(() => setGraphOpen(false));
    focusAfterInsert.current = true;
    composerRef.current?.insertTemplate(text);
  }, [graphOpen, isPhone, placement]);

  const handleInsertFunction = useCallback((entry: FnEntry) => {
    void withStorageLock(STORAGE_KEYS.recentFunctions, () => setRecentFns(recordRecentFunction(entry.name, recentFns)))
      .catch(() => notify("Recent functions couldn't be saved."));
    insertInComposer(findInsert(entry, '"R410A"'));
  }, [insertInComposer, notify, recentFns]);

  // On ordinary dismissal, Base UI preserves focus if the user has already moved it elsewhere.
  const returnAfterInsert = focusAfterInsert.current ? () => {
    focusAfterInsert.current = false;
    return composerRef.current?.input() ?? true;
  } : undefined;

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

  // Clear an expression link once consumed, including links followed within the current app tab.
  useEffect(() => {
    const addFromLink = () => {
      const query = readLinkQueries(location.hash);
      if (!query) return;
      window.history.replaceState(window.history.state, '', location.pathname + location.search);
      if (query.oversized) return notify('Link is too large to open. Use Export JSON to share big sheets.');
      const { lines, dropped, clashes } = linkLines(query.lines, sheetProtectedNames(docRef.current.rows, docRef.current.settings.lineNames, answersRef.current.results));
      const room = MAX_SHEET_ROWS - filledRows(docRef.current.rows).length;
      const added = lines.slice(0, room);
      const skipped = dropped + query.malformed + lines.length - added.length;
      if (!added.length && !skipped && !clashes.length) return;
      const label = linkLinesLabel(added.length, skipped, clashes);
      if (added.length) {
        changeRows(label, (now) => {
          const kept = filledRows(now);
          return [...kept, ...added.map((text, i) => makeExprRow(text, nextColor(kept) + i))];
        });
      } else {
        notify(label);
      }
    };
    addFromLink();
    window.addEventListener('hashchange', addFromLink);
    return () => window.removeEventListener('hashchange', addFromLink);
  }, [changeRows, notify]);

  // Refresh shared lists immediately when their overlay is open; otherwise mark dirty so opening loads them lazily.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      try {
        if (e.storageArea && e.storageArea !== window.localStorage) return;
      } catch {
        return;
      }
      const openOverlay = overlayRef.current;
      if (e.key === STORAGE_KEYS.sessions || e.key === null) {
        if (openOverlay === 'sheets' || openOverlay === 'save') {
          setSavedSheets(loadSavedSheets());
          dirtyListsRef.current.sessions = false;
        } else {
          dirtyListsRef.current.sessions = true;
        }
      }
      if (e.key === STORAGE_KEYS.history || e.key === null) {
        if (openOverlay === 'history') {
          setHistory(loadHistoryEntries());
          dirtyListsRef.current.history = false;
        } else {
          dirtyListsRef.current.history = true;
        }
      }
      if (e.key === STORAGE_KEYS.recentFunctions || e.key === null) {
        if (openOverlay === 'find') {
          setRecentFns(loadRecentFunctions());
          dirtyListsRef.current.recentFunctions = false;
        } else {
          dirtyListsRef.current.recentFunctions = true;
        }
      }
      if (e.key === STORAGE_KEYS.document && e.newValue) followTab(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [followTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const chord = workspaceChord(e);
      if (!chord) return;
      const command = shortcutFor(chord);
      if (command === 'keypad' && isPhone) return;
      const run: Record<NonNullable<typeof command>, () => void> = {
        find: () => { if (overlayRef.current === 'find') setOverlay('none'); else showOverlay('find'); },
        save: () => showOverlay('save'),
        sheets: () => showOverlay('sheets'),
        history: () => showOverlay('history'),
        keypad: toggleKeypad,
        newSheet: handleNewSheet,
        clear: handleClearAll,
        undo: handleUndo,
        redo: handleRedo,
        json: handleExportJson,
        print: () => window.print(),
      };
      const mode = e.altKey && !e.shiftKey ? MODE_KEYS.get(chord.slice(4)) : undefined;
      const action = command ? run[command] : mode && (() => applyMode(mode(docRef.current)));
      if (!action) return;
      const historyEdit = command === 'undo' || command === 'redo';
      if (graphOpen || (overlay !== 'none' && !(overlay === 'find' && command === 'find'))) {
        // Leave text undo and redo to the dialog's fields. Workspace actions stay behind the modal.
        if (!historyEdit) e.preventDefault();
        return;
      }
      if (historyEdit || command === 'clear' || command === 'newSheet') {
        const field = document.activeElement;
        // The overlay guard owns dialog fields, including the phone graph. An exiting dialog can still have focus.
        if (field instanceof HTMLElement && !field.closest('[role="dialog"]')) {
          if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
            && (field !== composerRef.current?.input() || field.value !== '')) return;
          if (field.isContentEditable) return;
        }
      }
      e.preventDefault();
      if (!e.repeat || historyEdit) action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyMode, graphOpen, handleClearAll, handleExportJson, handleNewSheet, handleRedo, handleUndo, isPhone, overlay, showOverlay, toggleKeypad]);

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

  const handleHoverRow = useCallback((rowId: string | null) => {
    if (hoverRowRef.current === rowId) return;
    hoverRowRef.current = rowId;
    graphRef.current?.setHoverRow(rowId);
  }, []);

  const rowActions = useMemo<RowActions>(() => ({
    onEdit: handleEditRow,
    onUpdateExpr: handleUpdateExpr,
    onUpdateRow: handleUpdateRow,
    onApplyFigureEdits: handleApplyFigureEdits,
    onSliderDrag: handleSliderDrag,
    onNumberDrag: handleNumberDrag,
    onNumberDragStart: handleNumberDragStart,
    onNumberDragEnd: endSlide,
    onNumberDragCancel: handleNumberDragCancel,
    onTogglePlay: handleTogglePlay,
    onCycleSpeed: () => setPlaySpeed(nextSpeed),
    onDuplicate: handleDuplicateRow,
    onInsertAbove: handleInsertAbove,
    onSpatial: openSpatial,
    onFit: handleFit,
    onMove: handleMove,
    onDelete: handleDeleteRow,
    onHover: handleHoverRow,
    onToast: (message) => notify(message),
  }), [handleApplyFigureEdits, handleDeleteRow, handleDuplicateRow, handleEditRow, handleFit, handleHoverRow, handleNumberDrag, handleNumberDragCancel, handleNumberDragStart, endSlide, handleSliderDrag, handleTogglePlay, handleUpdateExpr, handleUpdateRow, notify, openSpatial]);

  /** On a phone a tap picks a line; Edit in its bar opens it, and deleting it lets go of it. */
  const phoneRowActions = useMemo<RowActions>(() => ({
    ...rowActions,
    // A picked line comes far enough into view for its bar to hang clear of the composer.
    onSelect: (rowId) => {
      setSelectedId(rowId);
      if (rowId) revealRow(rowId);
    },
    onEdit: (rowId) => {
      setSelectedId(null);
      handleEditRow(rowId);
    },
  }), [handleEditRow, revealRow, rowActions]);

  // ---- The phone's screen, in the phone app's own colours ----------------------------------------------------------

  const [phoneTabIdx, setPhoneTabIdx] = useState<number | null>(null);
  const phonePalette = useMemo(() => paletteFor(
    undefined,
    themeOfChoice(appearance, systemDark),
    doc.ui.color ?? 'default',
  ), [appearance, systemDark, doc.ui.color]);
  const deckVars = useMemo(() => {
    const p = phonePalette;
    const deckTint = phoneTabIdx === null ? p.accent2 : tabColorFor(p, phoneTabIdx);
    const deckPartner = analogousTint(deckTint, p.dark);
    return {
      '--ph-deck-tint': deckTint,
      '--ph-deck-partner': deckPartner,
    } as React.CSSProperties;
  }, [phonePalette, phoneTabIdx]);
  const phoneVars = useMemo(() => {
    const p = phonePalette;
    const card = p.hc ? null : glassCard(p);
    const [airNear, airFar] = airStrength(p);
    return {
      '--ph-bg': p.bg,
      '--ph-surface': p.surfaceHigh,
      '--ph-rule': p.rule,
      '--ph-rule2': p.rule2,
      '--ph-ink': p.ink,
      '--ph-ink2': p.ink2,
      '--ph-ink3': p.ink3,
      '--ph-accent': p.accent2,
      '--ph-accent-ink': p.accent,
      '--ph-on-accent': p.onAccent,
      '--ph-air-a1': `${airNear * 100}%`,
      '--ph-air-a2': `${airFar * 100}%`,
      '--ph-error': p.error,
      '--ph-key-bed': p.keyBed,
      '--ph-key-num': p.caps.num.cap,
      '--ph-key-fn': p.caps.fn.cap,
      '--ph-op-ink': p.caps.op.ink,
      '--ph-act-ink': p.caps.act.ink,
      '--ph-red-ink': p.caps.red.ink,
      '--ph-card-fill': card ? card.fill : p.surface,
      '--ph-card-edge': card ? card.edge : p.rule,
      '--ph-card-shadow': card ? card.shadow : 'none',
      '--ph-radius': p.hc ? '22px' : `${GLASS_RADIUS}px`,
      '--ph-key-border': p.capRim ? `${p.capRim}px solid ${p.capRimColor ?? p.rule}` : 'none',
      // The wire, the dot grid and the example's frame have no palette entry: the phone app's own values.
      '--ph-wire': p.dark ? '#485266' : '#9aa1ae',
      '--ph-dot': p.dark ? '#232836' : '#d8d5cc',
      '--ph-group': p.dark ? '#374054' : '#c6c2b8',
    } as React.CSSProperties;
  }, [phonePalette]);

  /** The graph's block goes under the last line that draws on it. */
  const graphAfterId = useMemo(() => {
    let last: string | null = null;
    results.forEach((r, k) => { if (r.graph.length > 0 && !rows[k]?.hidden) last = rows[k].id; });
    return last;
  }, [results, rows]);

  const handleToggleCurve = useCallback((row: DocRow) => {
    handleUpdateRow(row.id, { hidden: row.hidden ? undefined : true });
  }, [handleUpdateRow]);

  const graphProps = useMemo(() => ({
    rows,
    results,
    palette: phonePalette,
    isPhone,
    deg: doc.settings.deg,
    lineNames: doc.settings.lineNames,
    motionOff: appearance.motion !== 'full',
    activeRowId: editingId,
    playingRowId,
    onSliderChange: handleSliderDrag,
    onPointDrag: handlePointDrag,
    onTogglePlay: handleTogglePlay,
    onToast: notify,
  }), [
    rows, results, phonePalette, appearance.motion,
    isPhone, doc.settings.deg, doc.settings.lineNames, editingId, playingRowId, handleSliderDrag, handlePointDrag, handleTogglePlay, notify,
  ]);

  // On the canvas the graph is a picture of itself; a tap opens it over the whole screen, where it pans and zooms.
  const graphBlock = useMemo(() => isPhone && hasGraphItems ? (
    <div key={GRAPH_BLOCK} className="ph-block ph-graph" data-row-id={GRAPH_BLOCK}>
      <GraphPane ref={graphOpen ? undefined : graphRef} {...graphProps} showQuickSliders={false} covered coverTopPx={10} coverBottomPx={10} />
      <button ref={phoneGraphOpener} type="button" className="ph-graph-open" aria-label="Open graph" onClick={() => setGraphOpen(true)} />
    </div>
  ) : null, [isPhone, hasGraphItems, graphOpen, graphProps]);

  const sheet = placement && (
    <SheetRows
      placement={placement}
      tableScroll={tableScroll.current}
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
      deltas={deltas}
      hasExample={hasExampleRows}
      revealId={reveal?.id ?? null}
      revealRef={revealRef}
      wires={wires}
      selectedId={selectedId}
      graphBlock={graphBlock}
      graphAfterId={graphAfterId}
      actions={placement === 'phone' ? phoneRowActions : rowActions}
      onClearExample={handleClearExample}
      onPlotExample={handlePlotExample}
      onLoadStarter={handleLoadStarter}
    />
  );

  const handleDraftChange = useCallback((next: string) => {
    setDraft(next);
    if (next.trim()) setNotice((cur) => (cur?.actionOnly ? null : cur));
  }, []);

  const composer = (
    <ComposerDock
      ref={composerRef}
      text={draft}
      editingId={editingId}
      inserting={insertId !== null}
      placeholder={insertId ? 'Insert line above' : composerPlaceholder(rows)}
      previewResult={entering?.result}
      display={doc.display}
      names={names}
      candidates={candidates}
      keypadOpen={isPhone || keypadOpen}
      embedded={isPhone}
      touchKeys={touchKeys}
      phonePalette={isPhone ? phonePalette : undefined}
      onPhoneTabChange={isPhone ? setPhoneTabIdx : undefined}
      onTextChange={handleDraftChange}
      onCommit={handleCommit}
      onCancelEdit={leaveEdit}
      onToggleKeypad={toggleKeypad}
      onClearAll={handleClearAll}
      onAddTable={handleAddTable}
      onPasteTable={appendTable}
      onEditPrev={handleEditLast}
    />
  );

  const graphMenu = [
    { label: 'Copy Graph as PNG', onSelect: () => graphRef.current?.copyPng() },
    { label: 'Download Graph as PNG', onSelect: () => graphRef.current?.downloadPng() },
    { label: 'Save the graph as SVG', onSelect: () => graphRef.current?.downloadSvg() },
  ];
  /** What can be done with the sheet: the wide window's menu, and File on a phone (which has no undo buttons of its own). */
  const sheetMenu: React.ComponentProps<typeof Menu>['items'] = [
              { label: 'Sheets & Examples…', icon: <FileText className="size-3.5" />, onSelect: () => showOverlay('sheets'), shortcut: shortcuts.sheets.keys },
              { label: 'Save Sheet…', onSelect: () => showOverlay('save'), shortcut: shortcuts.save.keys },
              { label: 'New Sheet', onSelect: handleNewSheet, shortcut: shortcuts.newSheet.keys },
              { label: 'Add Data Table', icon: <Table2 className="size-3.5" />, onSelect: handleAddTable },
              { label: 'Paste Table', onSelect: () => showOverlay('paste') },
              { label: 'Import CSV or TSV…', onSelect: () => dataInputRef.current?.click() },
              { label: '3D Graph…', onSelect: () => openSpatial() },
              'separator',
              ...(isPhone ? [
                { label: 'Undo', icon: <Undo2 className="size-3.5" />, disabled: !undoRef.current.canUndo, onSelect: handleUndo, shortcut: shortcuts.undo.keys },
                { label: 'Redo', icon: <Redo2 className="size-3.5" />, disabled: !undoRef.current.canRedo, onSelect: handleRedo, shortcut: shortcuts.redo.keys },
                'separator' as const,
              ] : []),
              {
                label: appearance.isDark ? 'Light Mode' : 'Dark Mode',
                icon: appearance.isDark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />,
                onSelect: () => updateUI({ mode: appearance.isDark ? 'light' : 'dark' }),
              },
              { label: 'History', icon: <Clock className="size-3.5" />, onSelect: () => showOverlay('history'), shortcut: shortcuts.history.keys },
              'separator',
              { label: 'Copy Sheet as Text', onSelect: handleCopySheet },
              { label: 'Copy Share Link', onSelect: handleCopyLink },
              // A wide window has these beside the graph; a phone's graph has room for Fit and Reset only.
              ...(isPhone && hasGraphItems ? graphMenu : []),
              { label: 'Export JSON', onSelect: handleExportJson, shortcut: shortcuts.json.keys },
              { label: 'Import JSON…', onSelect: () => fileInputRef.current?.click() },
              { label: 'Print / Save as PDF…', onSelect: () => window.print(), shortcut: shortcuts.print.keys },
              'separator',
              { label: 'Keyboard Shortcuts', onSelect: () => showOverlay('shortcuts') },
              { label: 'Privacy', onSelect: () => showOverlay('privacy') },
              ...(HOME_URL ? [{ label: 'Back to Website', icon: <Home className="size-3.5" />, onSelect: () => location.assign(HOME_URL) }] : []),
              'separator',
              { label: 'Clear Sheet', icon: <Trash2 className="size-3.5" />, destructive: true, onSelect: handleClearAll, shortcut: shortcuts.clear.keys },
  ];
  /** The same for Find, with what the wide window keeps on buttons. Built only when Find is mounted. */
  const findCommands = (): Command[] => {
    const offered: typeof sheetMenu = [
      ...sheetMenu,
      ...(isPhone ? [] : [
        { label: 'Undo', disabled: !undoRef.current.canUndo, onSelect: handleUndo, shortcut: shortcuts.undo.keys },
        { label: 'Redo', disabled: !undoRef.current.canRedo, onSelect: handleRedo, shortcut: shortcuts.redo.keys },
        { label: 'Keypad', disabled: placement === null, onSelect: toggleKeypad, shortcut: shortcuts.keypad.keys },
        ...(showGraph && hasGraphItems ? graphMenu : []),
      ]),
      { label: 'Show Steps', onSelect: handleShowSteps },
      { label: 'Modes & Appearance', onSelect: () => showOverlay('modes') },
    ];
    return offered.filter((item): item is Command => item !== 'separator' && !item.disabled);
  };

  const saveDialog = (
    <OverlayGate open={overlay === 'save'}>
      {(onOpenChangeComplete) => (
        <SaveSheetDialog
          open={overlay === 'save'}
          onOpenChangeComplete={onOpenChangeComplete}
          initialName={renameFrom ?? sheetName ?? ''}
          renaming={renameFrom !== null}
          otherNames={savedSheets.map((s) => s.name).filter((name) => name !== (renameFrom ?? sheetName))}
          // A save ends a moment after the new name shows, and by then Sheets or another dialog may be the one open.
          onClose={(saved) => setOverlay((now) => (now !== 'save' ? now : saveFromSheets.current && !saved ? 'sheets' : 'none'))}
          onSave={handleSaveSheet}
        />
      )}
    </OverlayGate>
  );

  const { canUndo, canRedo } = undoRef.current;
  const undoNotice = notice?.step && undoRef.current.top() === notice.step ? handleUndo : undefined;

  return (
    <Glass dark={appearance.isDark} solid={solid} motionFull={headerSlide === 'glass'}>
    <div className="app-shell relative flex h-dvh w-full flex-col overflow-clip" style={isPhone ? undefined : phoneVars}>
      {!isPhone && !showGraph && <div className="ph-air" style={deckVars} aria-hidden="true" />}
      {!isPhone && <header className="pointer-events-none absolute inset-x-3 top-2.5 z-20 flex items-center justify-between gap-2 sm:inset-x-4 sm:top-3">
        <LiquidCluster className="pointer-events-auto flex min-w-0 items-center gap-1.5">
          <GlassPill
            ref={sheetButtonRef}
            aria-keyshortcuts={shortcutAria(shortcuts.sheets.keys)}
            title={sheetName ?? 'Untitled Sheet'}
            onClick={() => showOverlay('sheets')}
            className="inline-flex h-8 min-w-0 shrink items-center justify-center gap-2 rounded-full px-2.5 text-[13px] font-medium text-[var(--foreground)] cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] [&_svg]:shrink-0"
          >
            <BrandMark size={20} />
            <span className="max-w-[160px] truncate font-semibold tracking-[-0.015em]">{sheetName ?? 'Untitled Sheet'}</span>
            <ChevronDown className="size-3.5 text-[var(--muted-foreground)]" />
          </GlassPill>

          <GlassGroup>
            <Button variant="ghost" size="icon-sm" aria-label="Undo" shortcut={shortcuts.undo.keys} disabled={!canUndo} onClick={handleUndo}>
              <Undo2 className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Redo" shortcut={shortcuts.redo.keys} disabled={!canRedo} onClick={handleRedo}>
              <Redo2 className="size-3.5" />
            </Button>
          </GlassGroup>
        </LiquidCluster>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
          <Segmented
            aria-label="Angle unit"
            slide={headerSlide}
            items={[{ value: 'deg', label: 'Deg' }, { value: 'rad', label: 'Rad' }]}
            value={doc.settings.deg ? 'deg' : 'rad'}
            onValueChange={(v) => updateSettings({ deg: v === 'deg' })}
            className="glass"
          />

          <Segmented
            aria-label="Layout"
            slide={headerSlide}
            items={[
              { value: 'sheet', label: 'Sheet' },
              { value: 'both', label: 'Both' },
              { value: 'graph', label: 'Graph' },
            ]}
            value={desktopLayoutValue}
            onValueChange={(v) => setViewMode(v as WorkspaceView)}
            className="glass"
          />

          <LiquidCluster className="flex shrink-0 items-center gap-1.5">
            <GlassGroup>
              <Button variant="ghost" size="icon-sm" aria-label="Find" shortcut={shortcuts.find.keys} aria-keyshortcuts={FIND_SHORTCUTS} onClick={() => showOverlay('find')}>
                <Search className="size-3.5" />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Modes" title="Modes & Appearance" onClick={() => showOverlay('modes')}>
                <SlidersHorizontal className="size-3.5" />
              </Button>
            </GlassGroup>

            <Menu aria-label="Sheet actions" items={sheetMenu} triggerRef={fileMenuRef} />
          </LiquidCluster>
        </div>
      </header>}

      <main className="relative min-h-0 flex-1">
        <h1 className="print-title">{sheetName ?? 'Slopculator'}</h1>
        {showGraph && (
          <GraphPane
            ref={graphRef}
            {...graphProps}
            showQuickSliders={placement === null}
            offsetLeftPx={placement === 'floating' ? floatingSheetWidth + 18 : 0}
            coverBottomPx={72}
            onToggleCurve={placement === null ? handleToggleCurve : undefined}
          />
        )}

        {placement === 'phone' && (
          // With the phone's own keyboard up (ABC), the screen ends where the keyboard begins.
          <div
            className="ph"
            style={{ ...phoneVars, bottom: keyboardInset || undefined }}
            data-keyboard={keyboardInset ? '' : undefined}
            data-light={appearance.isDark ? undefined : ''}
            data-plain={appearance.contrast ? '' : undefined}
          >
            <div className="contents" inert={graphOpen} aria-hidden={graphOpen || undefined}>
              <div className="ph-air" style={deckVars} aria-hidden="true" />
              <header className="ph-header">
                <GlassPill ref={sheetButtonRef} className="ph-glass ph-round" aria-label="Sheets" aria-keyshortcuts={shortcutAria(shortcuts.sheets.keys)} onClick={() => showOverlay('sheets')}>
                  <BrandMark size={20} />
                </GlassPill>
                <Segmented
                  aria-label="Angle unit"
                  slide={headerSlide}
                  className="glass ph-glass ph-angle"
                  itemClassName="ph-seg"
                  items={[{ value: 'deg', label: 'Deg' }, { value: 'rad', label: 'Rad' }]}
                  value={doc.settings.deg ? 'deg' : 'rad'}
                  onValueChange={(value) => updateSettings({ deg: value === 'deg' })}
                />
                <GlassPill className="ph-glass ph-word" aria-label="Modes" onClick={() => showOverlay('modes')}>Modes</GlassPill>
                <GlassPill
                  className={cn('ph-glass', findAsWord ? 'ph-word' : 'ph-round')}
                  aria-label="Find"
                  title={`Find (${shortcutLabel(shortcuts.find.keys)})`}
                  aria-keyshortcuts={FIND_SHORTCUTS}
                  onClick={() => showOverlay('find')}
                >
                  {findAsWord ? 'Find' : <Search className="size-4" />}
                </GlassPill>
                <Menu aria-label="File, sheet actions" trigger="File" triggerClassName="glass ph-glass ph-word" items={sheetMenu} triggerRef={fileMenuRef} />
                <GlassPill className="ph-glass ph-round" aria-label="History" aria-keyshortcuts={shortcutAria(shortcuts.history.keys)} onClick={() => showOverlay('history')}>
                  <Clock className="size-4" />
                </GlassPill>
              </header>
              <div className="ph-canvas" onFocus={(e) => {
                if (e.target instanceof HTMLInputElement && e.target.type === 'text') {
                  e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                }
              }} onClick={(e) => { if (!(e.target as HTMLElement).closest('[data-row-id]')) setSelectedId(null); }}>
                {sheet}
              </div>

              <div className="ph-dock" style={deckVars}>
                {notice && overlay !== 'sheets' && <Toast toast={{ id: notice.id, message: notice.message, onUndo: undoNotice, actionOnly: notice.actionOnly }} onDismiss={dismissNotice} phone />}
                {composer}
              </div>
            </div>

            {graphOpen && (
              <div className="ph-full" role="dialog" aria-modal="true" aria-label="Full screen graph" onKeyDown={(e) => {
                if (e.defaultPrevented) return;
                if (e.key === 'Escape') {
                  e.preventDefault();
                  closePhoneGraph();
                } else wrapDialogTab(e);
              }}>
                <GlassPill ref={focusOpenedGraph} className="ph-glass ph-word ph-done" onClick={closePhoneGraph}>Done</GlassPill>
                <GraphPane ref={graphRef} {...graphProps} showQuickSliders={false} coverBottomPx={16} />
              </div>
            )}
          </div>
        )}

        {(placement === 'floating' || placement === 'centered') && (
          <section
            role={placement === 'floating' ? 'complementary' : undefined}
            aria-label="Calculator sheet"
            className={placement === 'floating'
              ? 'print-sheet pointer-events-none absolute top-[44px] bottom-4 left-0 z-10 flex w-[calc(var(--split-sheet-width)+32px)] flex-col justify-between gap-3'
              : 'print-sheet relative flex h-full flex-col gap-3 pt-12 pb-4'}
            style={placement === 'floating' ? { '--split-sheet-width': `${floatingSheetWidth}px` } as React.CSSProperties : undefined}
          >
            <div
              className={placement === 'floating'
                ? 'print-flow scroll-area pointer-events-auto flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto px-4 pt-5 pb-2'
                : 'print-flow scroll-area min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-5 pb-2'}
            >
              <div className={placement === 'floating' ? 'flex flex-col gap-3' : 'mx-auto flex max-w-[700px] flex-col gap-3'}>
                {sheet}
              </div>
            </div>
            <div
              className={placement === 'floating' ? 'print-controls px-4' : 'print-controls relative z-10 shrink-0 px-4'}
              style={deckVars}
            >
              {composer}
            </div>
          </section>
        )}
      </main>

      {!isPhone && notice && overlay !== 'sheets' && <Toast toast={{ id: notice.id, message: notice.message, onUndo: undoNotice }} onDismiss={dismissNotice} />}

      <div role="status" id={PICKED_NUMBER_ID} className="sr-only" />
      <div role="status" className="sr-only">{committedError && <span key={reveal?.ask}>{friendlyError(committedError)}</span>}</div>
      <ToastAnnouncement toast={overlay === 'sheets' ? null : notice} />

      <input
        ref={dataInputRef}
        type="file"
        accept=".csv,.tsv,text/csv,text/tab-separated-values"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportTable(file);
          e.target.value = '';
        }}
      />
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

      <OverlayGate open={overlay === 'find'}>
        {(onOpenChangeComplete) => (
          <FindModal
            open={overlay === 'find'}
            onOpenChangeComplete={onOpenChangeComplete}
            recentFunctions={recentFns}
            commands={findCommands()}
            onCommand={(command) => command.onSelect?.()}
            onOpenChange={(open) => setOverlay(open ? 'find' : 'none')}
            onInsertFunction={handleInsertFunction}
            onLoadStarter={handleLoadStarter}
            finalFocus={returnAfterInsert}
          />
        )}
      </OverlayGate>
      <OverlayGate open={overlay === 'modes'}>
        {(onOpenChangeComplete) => (
          <ModesOverlay
            open={overlay === 'modes'}
            onOpenChangeComplete={onOpenChangeComplete}
            settings={doc.settings}
            display={doc.display}
            ui={doc.ui}
            onOpenChange={(open) => setOverlay(open ? 'modes' : 'none')}
            onChangeSettings={updateSettings}
            onChangeDisplay={updateDisplay}
            onChangeUI={updateUI}
          />
        )}
      </OverlayGate>
      <OverlayGate open={overlay === 'history'}>
        {(onOpenChangeComplete) => (
          <HistoryModal
            open={overlay === 'history'}
            onOpenChangeComplete={onOpenChangeComplete}
            entries={history}
            onOpenChange={(open) => setOverlay(open ? 'history' : 'none')}
            onInsert={insertInComposer}
            finalFocus={returnAfterInsert}
            onDelete={(entry) => void withStorageLock(STORAGE_KEYS.history, () => setHistory(deleteHistoryEntry(entry)))
              .catch(() => notify('Could not update history. Browser storage may be full or off.'))}
            onClearAll={() => void withStorageLock(STORAGE_KEYS.history, () => setHistory(clearHistoryEntries()))
              .catch(() => notify('Could not update history. Browser storage may be full or off.'))}
          />
        )}
      </OverlayGate>
      {!saveFromSheets.current && saveDialog}
      <OverlayGate open={overlay === 'sheets' || (overlay === 'save' && saveFromSheets.current)}>
        {(onOpenChangeComplete) => (
          <SheetsModal
            open={overlay === 'sheets' || (overlay === 'save' && saveFromSheets.current)}
            onOpenChangeComplete={onOpenChangeComplete}
            nameDialog={saveFromSheets.current ? saveDialog : undefined}
            currentName={sheetName}
            lineCount={rows.length}
            savedSheets={savedSheets}
            variables={definedVars}
            onOpenChange={(open) => setOverlay(open ? 'sheets' : 'none')}
            onNewSheet={handleNewSheet}
            onSaveCurrent={() => { showOverlay('save'); saveFromSheets.current = true; }}
            onOpenSheet={handleOpenSheet}
            onDeleteSheet={handleDeleteSavedSheet}
            onRenameSheet={handleRenameSheet}
            onDuplicateSheet={handleDuplicateSheet}
            onLoadStarter={handleLoadStarter}
            onInsertVar={insertInComposer}
            finalFocus={returnAfterInsert}
            announcement={notice}
            notice={overlay === 'sheets' && notice ? <Toast toast={{ id: notice.id, message: notice.message, onUndo: undoNotice }} onDismiss={dismissNotice} inline /> : undefined}
          />
        )}
      </OverlayGate>
      {overlay === 'paste' && <PasteTableModal rows={rows} results={results} finalFocus={fileMenuRef}
        close={() => setOverlay('none')} add={(columns) => { setOverlay('none'); appendTable(columns); }} />}
      {overlay === 'spatial' && <SpatialModal rows={rows} results={results} settings={doc.settings} palette={phonePalette} initialId={spatialId}
        close={() => setOverlay('none')} add={addPlotExample} finalFocus={spatialId === undefined ? fileMenuRef : undefined} />}
      <OverlayGate open={overlay === 'privacy'}>
        {(onOpenChangeComplete) => (
          <PrivacyModal open={overlay === 'privacy'} onOpenChangeComplete={onOpenChangeComplete} onOpenChange={(open) => setOverlay(open ? 'privacy' : 'none')} finalFocus={fileMenuRef} />
        )}
      </OverlayGate>
      <OverlayGate open={overlay === 'shortcuts'}>
        {(onOpenChangeComplete) => (
          <ShortcutsModal open={overlay === 'shortcuts'} onOpenChangeComplete={onOpenChangeComplete} onOpenChange={(open) => setOverlay(open ? 'shortcuts' : 'none')} finalFocus={fileMenuRef} showKeypadShortcut={!isPhone} />
        )}
      </OverlayGate>
    </div>
    </Glass>
  );
}
