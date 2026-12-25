import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Copy, FileText, Pencil, Plus, Sparkles, Trash2, Variable } from 'lucide-react';
import type { RowInput, RowResult, TableColumn } from '../engine/document';
import type { Settings } from '../engine/evaluator';
import { importTable } from '../ui/tableData';
import type { DisplayOpts } from '../engine/format';
import type { ColorPref, ModePref, MotionPref } from '../ui/appearance';
import { USAGE } from '../ui/complete';
import type { AppearancePrefs } from '../ui/document';
import { clearHistoryWords, entryTime, groupByDay, searchHistory, type HistoryEntry } from '../ui/history';
import { CHOICES, SWITCHES, titleCased, type ModePatch } from '../ui/modes';
import { ROUND_MAX } from '../ui/rounding';
import { PRIVACY, PRIVACY_INTRO, PRIVACY_UPDATED, privacyParts } from '../ui/privacy';
import { findDefaults, findInsert, FUNCTION_REFERENCE_URL, functionCatalog, searchCommands, searchExamples, searchFunctions, type FnEntry } from '../ui/search';
import { EXAMPLES, type Example } from '../ui/starters';
import { ACCENT_SWATCHES, resolveAppearance, type WebSavedSheet } from './store';
import { ALT_KEY, cn, Button, type MenuEntry, Modal, OverlayGate, SearchField, Segmented, shortcutLabel, Stepper, Switch } from './ui';
import { shortcuts } from './shortcuts';
import { ToastAnnouncement, type ToastState } from './Toast';

export type ActiveOverlay = 'paste' | 'spatial' | 'none' | 'find' | 'modes' | 'history' | 'save' | 'sheets' | 'privacy' | 'shortcuts';

/** The hosted app disables programmatic clipboard reads. A regular paste event works online and offline. */
export function PasteTableModal({ rows, results, finalFocus, close, add }: {
  rows: RowInput[];
  results: RowResult[];
  finalFocus: React.ComponentProps<typeof Modal>['finalFocus'];
  close: () => void;
  add: (columns: TableColumn[]) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const preview = useMemo(() => text.trim() ? importTable(text, rows, results) : null, [text, rows, results]);
  const columns = preview && 'columns' in preview ? preview.columns : null;
  return (
    <Modal open title="Paste Table" description="Paste cells from a spreadsheet, or enter comma-separated values."
      initialFocus={input} finalFocus={finalFocus} onOpenChange={(open) => { if (!open) close(); }}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!columns} onClick={() => columns && add(columns)}>Add table</Button></>}>
      <textarea ref={input} aria-label="Table data" className="block h-36 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-3 font-mono text-base"
        wrap="off" spellCheck={false} placeholder={'time, price\n1, 12\n2, 24'} value={text} onChange={(e) => setText(e.target.value)} />
      <div role="status" className="mt-2 text-xs text-[var(--muted-foreground)] [overflow-wrap:anywhere]">
        {columns && <>{columns[0].cells.length} × {columns.length} · {columns.map((c) => c.header).join(', ')}</>}
        {preview && 'message' in preview && <span className="text-[var(--destructive)]">{preview.message}</span>}
      </div>
    </Modal>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <div className="px-1 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)] first:pt-0">
      {children}
    </div>
  );
}

function EmptyResults({ children }: { children: string }) {
  return <p className="px-3 py-5 text-center text-[13px] text-[var(--muted-foreground)]">{children}</p>;
}

function SettingRow({
  title,
  sub,
  control,
}: {
  title: string;
  /** What the choice does, where the title and the control don't already say it. */
  sub?: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0 max-[400px]:flex-wrap max-[400px]:gap-y-1.5">
      <div className="min-w-0 max-[400px]:min-w-min">
        <div className="text-[13.5px] font-medium text-[var(--foreground)] pointer-coarse:text-[15px]">{title}</div>
        {sub && <div className="text-[11.5px] text-[var(--muted-foreground)] pointer-coarse:text-[12.5px]">{sub}</div>}
      </div>
      <div className="shrink-0 max-[400px]:ml-auto">{control}</div>
    </div>
  );
}

export type Command = Exclude<MenuEntry, 'separator'>;

interface FindModalProps {
  open: boolean;
  recentFunctions: readonly string[];
  /** What the app can do, from its menus. */
  commands: readonly Command[];
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  onInsertFunction: (entry: FnEntry) => void;
  onCommand: (command: Command) => void;
  onLoadStarter: (starter: Example) => void;
  finalFocus: React.ComponentProps<typeof Modal>['finalFocus'];
}

/** One thing Find found: what it says, a note at its right end, and what choosing it does. */
interface Found { key: string; title: string; sub?: string; note?: string; code?: boolean; choose: () => void }

export function FindModal({ open, recentFunctions, commands, onOpenChange, onOpenChangeComplete, onInsertFunction, onCommand, onLoadStarter, finalFocus }: FindModalProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const catalog = useMemo(() => functionCatalog(), []);
  const listId = useId();

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  const q = query.trim();
  const functions = useMemo(
    () => (q ? searchFunctions(q, catalog, 24) : findDefaults(catalog, recentFunctions).slice(0, 18)),
    [q, catalog, recentFunctions],
  );
  const examples = useMemo(() => (q ? searchExamples(q) : EXAMPLES.slice(0, 4)), [q]);
  const groups: { label: string; found: Found[] }[] = [
    {
      label: q ? 'Functions' : 'Suggested & Recent',
      found: functions.map((fn) => ({
        key: fn.name, title: fn.name, sub: USAGE.get(fn.name) || findInsert(fn, '"R410A"').replace('¦', ''), note: fn.bank, code: true, choose: () => onInsertFunction(fn),
      })),
    },
    {
      label: 'Commands',
      found: searchCommands(q, commands).map((c) => ({ key: c.label, title: c.label, note: c.shortcut && shortcutLabel(c.shortcut), choose: () => onCommand(c) })),
    },
    { label: 'Examples', found: examples.map((ex) => ({ key: ex.id, title: ex.title, sub: ex.subtitle, choose: () => onLoadStarter(ex) })) },
  ].filter((g) => g.found.length > 0);
  const found = groups.flatMap((g) => g.found);

  const safeIdx = found.length ? Math.min(activeIdx, found.length - 1) : 0;
  const moveSelection = (dir: number) => {
    const next = (safeIdx + dir + found.length) % found.length;
    setActiveIdx(next);
    document.getElementById(`${listId}-opt-${next}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  // Find closes first, so a command that opens another panel has the last word.
  const choose = (item: Found) => {
    onOpenChange(false);
    item.choose();
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete} title="Find" initialFocus={searchRef} finalFocus={finalFocus} filtering={query !== ''}>
      <div className="flex flex-col gap-3">
        <SearchField
          ref={searchRef}
          aria-label="Search functions, commands and examples"
          inputProps={{
            role: 'combobox',
            'aria-expanded': found.length > 0,
            'aria-controls': `${listId}-list`,
            'aria-autocomplete': 'list',
            'aria-activedescendant': found.length ? `${listId}-opt-${safeIdx}` : undefined,
          }}
          placeholder="Functions, commands…"
          value={query}
          onValueChange={(v) => { setQuery(v); setActiveIdx(0); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' && found.length) {
              e.preventDefault();
              moveSelection(1);
            } else if (e.key === 'ArrowUp' && found.length) {
              e.preventDefault();
              moveSelection(-1);
            } else if (e.key === 'Enter' && found[safeIdx]) {
              e.preventDefault();
              choose(found[safeIdx]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onOpenChange(false);
            }
          }}
        />

        <div role="status" className="sr-only">{groups.map((g) => `${g.label}: ${g.found.length}`).join(', ') || 'No matches found'}</div>
        <div className="scroll-area max-h-[52vh] overflow-x-hidden overflow-y-auto overscroll-contain">
          <div id={`${listId}-list`} role="listbox" aria-label="Results" hidden={!found.length}>
            {groups.map((g) => (
              <div key={g.label} role="group" aria-label={g.label}>
                <SectionLabel>{g.label}</SectionLabel>
                <div className="overflow-hidden glass-inset rounded-[14px]">
                  {g.found.map((item) => {
                    const idx = found.indexOf(item);
                    return (
                      <button
                        key={item.key}
                        id={`${listId}-opt-${idx}`}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={idx === safeIdx}
                        onClick={() => choose(item)}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 first:rounded-t-[13px] last:rounded-b-[13px] cursor-pointer',
                          idx === safeIdx ? 'bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]' : 'hover:bg-[var(--surface-hover)]',
                        )}
                      >
                        <div className="min-w-0">
                          <div className={cn('text-[13px] text-[var(--foreground)]', item.code ? 'font-mono font-semibold' : 'font-medium')}>{item.title}</div>
                          {item.sub && <div className="truncate text-[11.5px] text-[var(--muted-foreground)]">{item.sub}</div>}
                        </div>
                        {item.note && <span className={cn('shrink-0 text-[11px] text-[var(--muted-foreground)]', item.code ? 'font-mono' : 'pointer-coarse:hidden')}>{item.note}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {!found.length && <EmptyResults>No matches</EmptyResults>}
        </div>
      </div>
    </Modal>
  );
}

/**
 * The modes this front end offers, from the list every front end shares (src/ui/modes.ts). Huge answers, Long numbers
 * and Working are left out: the cards here show every digit of an answer, and nothing reads the other two yet.
 */
const WEB_CHOICES = ['angle', 'answers', 'sd', 'addPercent'] as const;
const WEB_SWITCHES = ['percent', 'complex', 'letters'] as const;

interface ModesPanelProps {
  open: boolean;
  settings: Required<Settings>;
  display: DisplayOpts;
  ui: AppearancePrefs;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  onChangeSettings: (patch: Partial<Settings>) => void;
  onChangeDisplay: (patch: Partial<DisplayOpts>) => void;
  onChangeUI: (patch: Partial<AppearancePrefs>) => void;
}

export function ModesOverlay({
  open,
  settings,
  display,
  ui,
  onOpenChange,
  onOpenChangeComplete,
  onChangeSettings,
  onChangeDisplay,
  onChangeUI,
}: ModesPanelProps) {
  // Older documents carry a theme instead of a mode, so the app's own resolution decides what is highlighted.
  const appearance = resolveAppearance(ui, false);
  const modeVal: ModePref = appearance.mode;
  const motionVal: MotionPref = ui.motion ?? 'full';
  const colorVal: ColorPref = ui.color ?? 'default';
  const doc = { settings, display };
  const applyMode = (patch: ModePatch) => {
    if (patch.settings) onChangeSettings(patch.settings);
    if (patch.display) onChangeDisplay(patch.display);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      title="Modes & Appearance"
    >
      <div className="flex flex-col">
        <SectionLabel>Calculation</SectionLabel>
        <div className="overflow-hidden glass-inset rounded-[14px]">
          {WEB_CHOICES.map((id) => {
            const mode = CHOICES[id];
            const first = mode.read(doc);
            return (
              <SettingRow
                key={id}
                title={titleCased(mode.title)}
                sub={(first ? mode.a : mode.b)[1]}
                control={
                  <Segmented
                    aria-label={mode.title}
                    items={[{ value: 'a', label: mode.a[0] }, { value: 'b', label: mode.b[0] }]}
                    value={first ? 'a' : 'b'}
                    onValueChange={(v) => applyMode(mode.patch(v === 'a'))}
                  />
                }
              />
            );
          })}
          {WEB_SWITCHES.map((id) => {
            const mode = SWITCHES[id];
            return (
              <SettingRow
                key={id}
                title={titleCased(mode.title)}
                sub={mode.hint}
                control={<Switch aria-label={mode.title} checked={mode.read(doc)} onCheckedChange={(on) => applyMode(mode.patch(on))} />}
              />
            );
          })}
          <SettingRow
            title="Decimal Places"
            control={
              <div className="inline-flex items-center gap-2.5">
                <span className="min-w-[32px] text-right font-mono text-[12.5px] text-[var(--muted-foreground)]">
                  {display.places === null ? 'Auto' : display.places}
                </span>
                <Stepper
                  aria-label="Decimal places"
                  min={-1}
                  max={ROUND_MAX}
                  value={display.places === null ? -1 : display.places}
                  onValueChange={(v) => onChangeDisplay({ places: v < 0 ? null : v })}
                />
              </div>
            }
          />
        </div>

        <SectionLabel>Appearance</SectionLabel>
        <div className="overflow-hidden glass-inset rounded-[14px]">
          <SettingRow
            title="Theme"
            control={
              <Segmented
                aria-label="Appearance"
                items={[
                  { value: 'system', label: 'System' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ]}
                value={modeVal}
                onValueChange={(v) => onChangeUI({ mode: v as ModePref })}
              />
            }
          />
          <SettingRow
            title="Accent"
            control={
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Accent color">
                {ACCENT_SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={colorVal === s.id}
                    aria-label={s.label}
                    title={s.label}
                    onClick={() => onChangeUI({ color: s.id })}
                    style={{ background: s.dark }}
                    className={cn(
                      'size-5 rounded-full border-2 transition-transform cursor-pointer',
                      colorVal === s.id ? 'scale-110 border-[var(--foreground)]' : 'border-transparent',
                    )}
                  />
                ))}
              </div>
            }
          />
          <SettingRow
            title="Pure Black OLED"
            sub="In dark mode"
            control={<Switch aria-label="Pure Black OLED" checked={appearance.pureBlack} onCheckedChange={(c) => onChangeUI({ pureBlack: c })} />}
          />
          <SettingRow
            title="High Contrast"
            control={<Switch aria-label="High Contrast" checked={appearance.contrast} onCheckedChange={(c) => onChangeUI({ contrast: c })} />}
          />
          <SettingRow
            title="Motion"
            sub="Transitions and graph glide"
            control={
              <Segmented
                aria-label="Motion preference"
                items={[
                  { value: 'full', label: 'Full' },
                  { value: 'reduced', label: 'Reduced' },
                  { value: 'off', label: 'Off' },
                ]}
                value={motionVal}
                onValueChange={(v) => onChangeUI({ motion: v as MotionPref })}
              />
            }
          />
        </div>
      </div>
    </Modal>
  );
}

const HISTORY_PAGE = 60;

interface HistoryModalProps {
  open: boolean;
  entries: readonly HistoryEntry[];
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  onInsert: (text: string) => void;
  onDelete: (entry: HistoryEntry) => void;
  onClearAll: () => void;
  finalFocus: React.ComponentProps<typeof Modal>['finalFocus'];
}

export function HistoryModal({ open, entries, onOpenChange, onOpenChangeComplete, onInsert, onDelete, onClearAll, finalFocus }: HistoryModalProps) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => searchHistory(entries, query), [entries, query]);
  const visible = useMemo(() => (filtered.length > limit ? filtered.slice(0, limit) : filtered), [filtered, limit]);
  const groups = useMemo(() => groupByDay(visible), [visible]);
  const remaining = filtered.length - visible.length;
  const clearCopy = clearHistoryWords(entries.length);

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        onOpenChangeComplete={onOpenChangeComplete}
        title="History"
        finalFocus={finalFocus}
        filtering={query !== ''}
        action={
          entries.length > 0 ? (
            <Button size="sm" variant="destructive" onClick={() => setConfirmClear(true)}>Clear</Button>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-3">
          {entries.length > 0 && (
            <SearchField
              aria-label="Search history"
              placeholder="Search history…"
              value={query}
              onValueChange={(v) => { setQuery(v); setLimit(HISTORY_PAGE); }}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onOpenChange(false); } }}
            />
          )}
          {groups.length === 0 ? (
            <EmptyResults>{entries.length ? 'No matches' : 'No calculations yet.'}</EmptyResults>
          ) : (
            <div className="flex flex-col">
              {groups.map((g) => (
                <div key={g.day}>
                  <SectionLabel>{g.day}</SectionLabel>
                  <div className="overflow-hidden glass-inset rounded-[14px]">
                    {g.entries.map((entry, idx) => (
                      <div
                        key={`${entry.at}-${idx}`}
                        className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 last:border-b-0"
                      >
                        <button
                          type="button"
                          onClick={() => { onInsert(entry.text); onOpenChange(false); }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="truncate font-mono text-[13px] font-medium text-[var(--foreground)]">{entry.text}</div>
                          {entry.result && <div className="truncate font-mono text-[12px] text-[var(--accent-ink)]" title={entry.result}>= {entry.result}</div>}
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-[11px] text-[var(--muted-foreground)]">{entryTime(entry.at)}</span>
                          <button
                            type="button"
                            aria-label="Delete history entry"
                            onClick={() => onDelete(entry)}
                            className="inline-flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] hover:text-[var(--destructive)] cursor-pointer"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {remaining > 0 && (
                <div className="mt-3 flex justify-center">
                  <Button size="sm" onClick={() => setLimit((n) => n + HISTORY_PAGE)}>
                    Show more ({remaining.toLocaleString()} remaining)
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      <OverlayGate open={confirmClear}>
        {(onConfirmCloseComplete) => (
          <Modal
            open={confirmClear}
            onOpenChange={setConfirmClear}
            onOpenChangeComplete={onConfirmCloseComplete}
            title="Clear History?"
            description={clearCopy.message}
            maxWidth="max-w-[400px]"
            footer={
              <>
                <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
                <Button
                  variant="destructive"
                  onClick={() => { onClearAll(); setConfirmClear(false); }}
                >
                  {clearCopy.confirm}
                </Button>
              </>
            }
          />
        )}
      </OverlayGate>
    </>
  );
}

interface SaveSheetDialogProps {
  open: boolean;
  initialName: string;
  renaming: boolean;
  onClose: (saved: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  otherNames: readonly string[];
  onSave: (name: string, replace: boolean) => Promise<boolean>;
}

export function SaveSheetDialog({ open, initialName, renaming, otherNames, onClose, onOpenChangeComplete, onSave }: SaveSheetDialogProps) {
  const [name, setName] = useState(initialName);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const replaces = otherNames.includes(name.trim());
  const canSubmit = !!name.trim() && !(renaming && (name.trim() === initialName || replaces));

  useEffect(() => {
    if (open) {
      setName(initialName);
      setFailed(false);
    }
  }, [open, initialName]);

  const submit = async () => {
    if (!canSubmit || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (await onSave(name.trim(), replaces && !renaming)) onClose(true);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(open) => { if (!open && !savingRef.current) onClose(false); }}
      onOpenChangeComplete={onOpenChangeComplete}
      title={renaming ? 'Rename Sheet' : 'Save Sheet'}
      description={replaces
        ? renaming ? 'That name is taken. Choose another name.' : `A sheet named “${name.trim()}” is already saved. Choose Replace to overwrite it.`
        : 'Stored locally in this browser.'}
      initialFocus={inputRef}
      maxWidth="max-w-[420px]"
      footer={
        <>
          <Button onClick={() => onClose(false)} disabled={saving}>Cancel</Button>
          <Button ref={submitRef} variant="primary" onClick={submit} disabled={!canSubmit || saving}>{renaming ? 'Rename' : replaces ? 'Replace' : 'Save'}</Button>
        </>
      }
    >
      <input
        ref={inputRef}
        type="text"
        aria-label="Sheet name"
        placeholder="Sheet name (e.g. Calculus Lab)"
        value={name}
        readOnly={saving}
        onChange={(e) => { setName(e.target.value); setFailed(false); }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (replaces && !renaming) submitRef.current?.focus();
          else submit();
        }}
        className="dialog-field h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--input)] px-3 text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      />
      {failed && <p role="alert" className="mt-2 text-[12px] text-[var(--destructive)]">Could not save. Browser storage may be full or blocked.</p>}
    </Modal>
  );
}

const SHEETS_PAGE = 60;

interface SheetsModalProps {
  nameDialog?: React.ReactNode;
  open: boolean;
  currentName: string | null;
  lineCount: number;
  savedSheets: readonly WebSavedSheet[];
  variables: readonly { name: string; value: string }[];
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  onNewSheet: () => void;
  onSaveCurrent: () => void;
  onOpenSheet: (sheet: WebSavedSheet) => void;
  onDeleteSheet: (name: string) => void;
  onRenameSheet: (name: string) => void;
  onDuplicateSheet: (name: string | null) => void;
  onLoadStarter: (starter: Example) => void;
  onInsertVar: (name: string) => void;
  finalFocus: React.ComponentProps<typeof Modal>['finalFocus'];
  announcement: Pick<ToastState, 'id' | 'message'> | null;
  notice?: React.ReactNode;
}

export function SheetsModal({
  open,
  currentName,
  lineCount,
  savedSheets,
  variables,
  onOpenChange,
  onOpenChangeComplete,
  onNewSheet,
  onSaveCurrent,
  onOpenSheet,
  onDeleteSheet,
  onRenameSheet,
  onDuplicateSheet,
  onLoadStarter,
  onInsertVar,
  finalFocus,
  announcement,
  notice,
  nameDialog,
}: SheetsModalProps) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(SHEETS_PAGE);
  const filterRef = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();

  const sheets = useMemo(
    () => (q ? savedSheets.filter((s) => s.name.toLowerCase().includes(q)) : savedSheets),
    [savedSheets, q],
  );
  const visibleSheets = useMemo(() => (sheets.length > limit ? sheets.slice(0, limit) : sheets), [sheets, limit]);
  const remainingSheets = sheets.length - visibleSheets.length;
  const starters = useMemo(
    () => (q ? searchExamples(q) : EXAMPLES),
    [q],
  );

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      title="Sheets & Examples"
      finalFocus={finalFocus}
      filtering={query !== ''}
      footer={notice}
      action={
        <Button variant="primary" size="sm" onClick={() => { onNewSheet(); onOpenChange(false); }}>
          <Plus className="size-3.5" />
          New
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <ToastAnnouncement toast={announcement} />
        <SearchField
          ref={filterRef}
          aria-label="Filter sheets and examples"
          placeholder="Filter sheets or examples…"
          value={query}
          onValueChange={(v) => { setQuery(v); setLimit(SHEETS_PAGE); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onOpenChange(false); } }}
        />

        <div className="scroll-area max-h-[54vh] overflow-x-hidden overflow-y-auto overscroll-contain">
          {(!q || sheets.length > 0) && (
            <>
              <SectionLabel>{q ? 'Saved sheets' : 'Your sheets'}</SectionLabel>
              <div className="overflow-hidden glass-inset rounded-[14px]">
                {!q && <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0 max-[360px]:flex-wrap max-[360px]:gap-2">
                  <div className="flex min-w-0 items-center gap-2.5 max-[360px]:basis-full">
                    <FileText className="size-4 shrink-0 text-[var(--muted-foreground)]" />
                    <div className="min-w-0">
                      <div title={currentName ?? undefined} className="truncate text-[13px] font-semibold">{currentName ?? 'Untitled Sheet'}</div>
                      <div className="text-[11.5px] text-[var(--muted-foreground)]">
                        {lineCount} {lineCount === 1 ? 'line' : 'lines'}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 max-[360px]:ml-auto">
                    <Button size="sm" onClick={onSaveCurrent}>Save…</Button>
                    {!currentName && <Button size="sm" onClick={() => onDuplicateSheet(null)}>Duplicate</Button>}
                  </div>
                </div>}
                {visibleSheets.map((s) => (
                  <div
                    key={s.name}
                    className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 last:border-b-0 hover:bg-[var(--surface-hover)]"
                  >
                    <button
                      type="button"
                      title={s.name}
                      onClick={() => { onOpenSheet(s); onOpenChange(false); }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="truncate text-[13px] font-medium">{s.name}</div>
                      <div className="text-[11.5px] text-[var(--muted-foreground)]">
                        {s.doc.rows.length} {s.doc.rows.length === 1 ? 'line' : 'lines'}
                      </div>
                    </button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Rename ${s.name}`} title="Rename sheet" onClick={() => onRenameSheet(s.name)}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Duplicate ${s.name}`} title="Duplicate sheet" onClick={() => onDuplicateSheet(s.name)}>
                      <Copy className="size-3.5" />
                    </Button>
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      onClick={() => { filterRef.current?.focus(); onDeleteSheet(s.name); }}
                      className="inline-flex size-6.5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] hover:text-[var(--destructive)] cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
                {remainingSheets > 0 && (
                  <div className="flex justify-center border-t border-[var(--border)] px-3.5 py-2">
                    <Button size="sm" onClick={() => setLimit((n) => n + SHEETS_PAGE)}>
                      Show more ({remainingSheets.toLocaleString()} more)
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
          {q && !sheets.length && !starters.length && <EmptyResults>No matches</EmptyResults>}

          {variables.length > 0 && !q && (
            <>
              <SectionLabel>Sheet Variables</SectionLabel>
              <div className="overflow-hidden glass-inset rounded-[14px]">
                {variables.map((v) => (
                  <button
                    key={v.name}
                    type="button"
                    onClick={() => { onInsertVar(v.name); onOpenChange(false); }}
                    className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Variable className="size-3.5 shrink-0 text-[var(--accent-ink)]" />
                      <span title={v.name} className="truncate font-mono text-[13px] font-semibold">{v.name}</span>
                    </div>
                    <span title={v.value} className="max-w-[44%] truncate font-mono text-[12px] text-[var(--muted-foreground)]">{v.value}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {starters.length > 0 && (
            <>
              <SectionLabel>Examples</SectionLabel>
              <div className="overflow-hidden glass-inset rounded-[14px]">
                {starters.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { onLoadStarter(s); onOpenChange(false); }}
                    className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Sparkles className="size-3.5 shrink-0 text-[var(--accent-ink)]" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium">{s.title}</div>
                        {s.subtitle && <div className="text-[11.5px] text-[var(--muted-foreground)]">{s.subtitle}</div>}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      {nameDialog}
    </Modal>
  );
}

type HelpModalProps = Pick<React.ComponentProps<typeof Modal>, 'open' | 'onOpenChange' | 'onOpenChangeComplete' | 'finalFocus'>;

export function ShortcutsModal({ showKeypadShortcut, ...props }: HelpModalProps & { showKeypadShortcut: boolean }) {
  const commands = Object.entries(shortcuts).filter(([id]) => showKeypadShortcut || id !== 'keypad');
  return (
    <Modal {...props} title="Keyboard Shortcuts">
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 text-[13px]">
        {commands.map(([, { label, keys }]) => (
          <div key={keys} className="contents">
            <dt>{label}</dt>
            <dd><kbd className="text-[12px] text-[var(--muted-foreground)]">{shortcutLabel(keys)}</kbd></dd>
          </div>
        ))}
        <dt>Submit an expression</dt><dd><kbd>Enter</kbd></dd>
        <dt>Pick a number on a focused line</dt><dd><kbd>←</kbd> <kbd>→</kbd></dd>
        <dt>Change that number</dt><dd><kbd>↑</kbd> <kbd>↓</kbd></dd>
        <dt>Change by 10 steps, or a tenth of one</dt><dd><kbd>Shift</kbd> or <kbd>{ALT_KEY}</kbd> with <kbd>↑</kbd> <kbd>↓</kbd></dd>
        <dt>Close a dialog or cancel an edit</dt><dd><kbd>Esc</kbd></dd>
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-[var(--muted-foreground)]">While a box has text in it, Undo and Redo edit that text. Empty or leave the box for sheet shortcuts.</p>
      <a href={FUNCTION_REFERENCE_URL} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-[13px] text-[var(--accent-ink)] underline">Function reference</a>
    </Modal>
  );
}

export function PrivacyModal(props: HelpModalProps) {
  return (
    <Modal {...props} title="Privacy">
      <div className="space-y-3 text-[13px] leading-relaxed text-[var(--muted-foreground)]">
        <p className="font-medium text-[var(--foreground)]">{PRIVACY_INTRO}</p>
        <p className="font-mono text-[11px]">Updated {PRIVACY_UPDATED}</p>
        {PRIVACY.map((section) => (
          <div key={section.heading} className="space-y-1">
            <h3 className="text-[13.5px] font-semibold text-[var(--foreground)]">{section.heading}</h3>
            {section.paragraphs.map((p, i) => (
              <p key={i} className="[overflow-wrap:anywhere]">
                {privacyParts(p).map((part, pi) =>
                  part.href ? (
                    <a key={pi} href={part.href} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-ink)] underline">
                      {part.text}
                    </a>
                  ) : (
                    <span key={pi}>{part.text}</span>
                  ),
                )}
              </p>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  );
}
