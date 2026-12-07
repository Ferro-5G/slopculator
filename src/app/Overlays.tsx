import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FileText, Plus, Sparkles, Trash2, Variable } from 'lucide-react';
import type { Settings } from '../engine/evaluator';
import type { DisplayOpts } from '../engine/format';
import type { ColorPref, ModePref, MotionPref } from '../ui/appearance';
import { USAGE } from '../ui/complete';
import type { AppearancePrefs } from '../ui/document';
import { clearHistoryWords, entryTime, groupByDay, searchHistory, type HistoryEntry } from '../ui/history';
import { CHOICES, SWITCHES, titleCased, type ModePatch } from '../ui/modes';
import { ROUND_MAX } from '../ui/rounding';
import { PRIVACY, PRIVACY_INTRO, PRIVACY_UPDATED, privacyParts } from '../ui/privacy';
import { findDefaults, findInsert, functionCatalog, searchFunctions, type FnEntry } from '../ui/search';
import { STARTERS, type Starter } from '../ui/starters';
import { ACCENT_SWATCHES, resolveAppearance, type WebSavedSheet } from './store';
import { cn, Button, Modal, SearchField, Segmented, Stepper, Switch } from './ui';

export type ActiveOverlay = 'none' | 'find' | 'modes' | 'history' | 'save' | 'sheets' | 'privacy';

function SectionLabel({ children }: { children: string }) {
  return (
    <div className="px-1 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)] first:pt-0">
      {children}
    </div>
  );
}

function SettingRow({
  title,
  sub,
  control,
}: {
  title: string;
  sub: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[13.5px] font-medium text-[var(--foreground)]">{title}</div>
        <div className="text-[11.5px] text-[var(--muted-foreground)]">{sub}</div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

interface FindModalProps {
  open: boolean;
  recentFunctions: readonly string[];
  onOpenChange: (open: boolean) => void;
  onInsertFunction: (entry: FnEntry) => void;
  onLoadStarter: (starter: Starter) => void;
}

export function FindModal({ open, recentFunctions, onOpenChange, onInsertFunction, onLoadStarter }: FindModalProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const catalog = useMemo(() => functionCatalog(), []);
  const listId = useId();

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      queueMicrotask(() => searchRef.current?.focus());
    }
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim();
    if (!q) return findDefaults(catalog, recentFunctions).slice(0, 18);
    return searchFunctions(q, catalog, 24);
  }, [query, catalog, recentFunctions]);

  const matchingStarters = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return STARTERS.slice(0, 4);
    return STARTERS.filter((s) => `${s.title} ${s.subtitle ?? ''} ${s.lines.join(' ')}`.toLowerCase().includes(q));
  }, [query]);

  const safeIdx = items.length ? Math.min(activeIdx, items.length - 1) : 0;

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Find Function or Example" initialFocus={searchRef}>
      <div className="flex flex-col gap-3">
        <SearchField
          ref={searchRef}
          aria-label="Search functions"
          inputProps={{
            role: 'combobox',
            'aria-expanded': items.length > 0,
            'aria-controls': `${listId}-list`,
            'aria-autocomplete': 'list',
            'aria-activedescendant': items.length ? `${listId}-opt-${safeIdx}` : undefined,
          }}
          placeholder={`Search ${catalog.length} functions (sin, normalcdf, psych, det)…`}
          value={query}
          onValueChange={(v) => { setQuery(v); setActiveIdx(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && items.length) {
              e.preventDefault();
              setActiveIdx((i) => (i + 1) % items.length);
            } else if (e.key === 'ArrowUp' && items.length) {
              e.preventDefault();
              setActiveIdx((i) => (i - 1 + items.length) % items.length);
            } else if (e.key === 'Enter' && items[safeIdx]) {
              e.preventDefault();
              onInsertFunction(items[safeIdx]);
              onOpenChange(false);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onOpenChange(false);
            }
          }}
        />

        <div className="scroll-area max-h-[52vh] overflow-y-auto">
          {items.length > 0 && <SectionLabel>{query.trim() ? 'Functions' : 'Suggested & Recent'}</SectionLabel>}
          <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <div id={`${listId}-list`} role="listbox" aria-label="Functions">
            {items.map((fn, idx) => (
              <button
                key={fn.name}
                id={`${listId}-opt-${idx}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={idx === safeIdx}
                onClick={() => { onInsertFunction(fn); onOpenChange(false); }}
                className={cn(
                  'flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 cursor-pointer',
                  idx === safeIdx ? 'bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]' : 'hover:bg-[var(--surface-hover)]',
                )}
              >
                <div className="min-w-0">
                  <div className="font-mono text-[13px] font-semibold text-[var(--foreground)]">{fn.name}</div>
                  <div className="truncate text-[11.5px] text-[var(--muted-foreground)]">
                    {USAGE.get(fn.name) || findInsert(fn, '"R410A"').replace('¦', '')}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">{fn.bank}</span>
              </button>
            ))}
            </div>
            {items.length === 0 && (
              <div className="px-4 py-6 text-center text-[12.5px] text-[var(--muted-foreground)]">No matching functions</div>
            )}
          </div>

          {matchingStarters.length > 0 && (
            <>
              <SectionLabel>Examples</SectionLabel>
              <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {matchingStarters.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { onLoadStarter(s); onOpenChange(false); }}
                    className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--foreground)]">{s.title}</div>
                      {s.subtitle && <div className="text-[11.5px] text-[var(--muted-foreground)]">{s.subtitle}</div>}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--accent)]">Load</span>
                  </button>
                ))}
              </div>
            </>
          )}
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
  onChangeSettings,
  onChangeDisplay,
  onChangeUI,
}: ModesPanelProps) {
  // Older documents carry a theme instead of a mode, so the app's own resolution decides what is highlighted.
  const modeVal: ModePref = resolveAppearance(ui, false).mode;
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
      title="Modes & Appearance"
      action={<Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>Done</Button>}
    >
      <div className="flex flex-col">
        <SectionLabel>Calculation</SectionLabel>
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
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
            sub={display.places === null ? 'Automatic precision' : `Round to ${display.places} places`}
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
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <SettingRow
            title="Theme"
            sub="Light, dark, or whatever the system uses"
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
            sub="Active controls, sliders, and variables"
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
            sub="Use #000000 canvas in Dark Mode"
            control={<Switch aria-label="Pure Black OLED" checked={ui.pureBlack ?? false} onCheckedChange={(c) => onChangeUI({ pureBlack: c })} />}
          />
          <SettingRow
            title="High Contrast"
            sub="Stronger borders and text separation"
            control={<Switch aria-label="High Contrast" checked={Boolean(ui.contrast)} onCheckedChange={(c) => onChangeUI({ contrast: c })} />}
          />
          <SettingRow
            title="Motion"
            sub="Turn off transitions and graph glide"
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

interface HistoryModalProps {
  open: boolean;
  entries: readonly HistoryEntry[];
  onOpenChange: (open: boolean) => void;
  onInsert: (text: string) => void;
  onDelete: (entry: HistoryEntry) => void;
  onClearAll: () => void;
}

export function HistoryModal({ open, entries, onOpenChange, onInsert, onDelete, onClearAll }: HistoryModalProps) {
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => searchHistory([...entries], query), [entries, query]);
  const groups = useMemo(() => groupByDay(filtered), [filtered]);
  const clearCopy = clearHistoryWords(entries.length);

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title="Calculation History"
        action={
          entries.length > 0 ? (
            <Button size="sm" variant="destructive" onClick={() => setConfirmClear(true)}>Clear</Button>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-3">
          <SearchField
            aria-label="Search history"
            placeholder="Filter past calculations…"
            value={query}
            onValueChange={setQuery}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onOpenChange(false); } }}
          />
          {groups.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--muted-foreground)]">No history entries yet.</div>
          ) : (
            <div className="flex flex-col">
              {groups.map((g) => (
                <div key={g.day}>
                  <SectionLabel>{g.day}</SectionLabel>
                  <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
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
                          {entry.result && <div className="font-mono text-[12px] text-[var(--accent)]">= {entry.result}</div>}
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
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={confirmClear}
        onOpenChange={setConfirmClear}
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
    </>
  );
}

interface SaveSheetDialogProps {
  open: boolean;
  initialName: string;
  onOpenChange: (open: boolean) => void;
  /** The saved sheets other than this one: saving under one of their names replaces it, and the dialog says so. */
  otherNames: readonly string[];
  onSave: (name: string) => void;
}

export function SaveSheetDialog({ open, initialName, otherNames, onOpenChange, onSave }: SaveSheetDialogProps) {
  const [name, setName] = useState(initialName);
  const replaces = otherNames.includes(name.trim());

  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  const submit = () => {
    const clean = name.trim();
    if (!clean) return;
    onSave(clean);
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Save Sheet"
      description={replaces ? `A sheet named “${name.trim()}” is already saved. Saving replaces it.` : 'Stored locally in this browser.'}
      maxWidth="max-w-[420px]"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!name.trim()}>{replaces ? 'Replace' : 'Save'}</Button>
        </>
      }
    >
      <input
        type="text"
        aria-label="Sheet name"
        placeholder="Sheet name (e.g. Calculus Lab)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
        className="h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--input)] px-3 text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none focus:border-[var(--accent)]"
      />
    </Modal>
  );
}

interface SheetsModalProps {
  open: boolean;
  currentName: string | null;
  lineCount: number;
  savedSheets: readonly WebSavedSheet[];
  variables: readonly { name: string; value: string }[];
  onOpenChange: (open: boolean) => void;
  onNewSheet: () => void;
  onSaveCurrent: () => void;
  onOpenSheet: (sheet: WebSavedSheet) => void;
  onDeleteSheet: (name: string) => void;
  onLoadStarter: (starter: Starter) => void;
  onInsertVar: (name: string) => void;
}

export function SheetsModal({
  open,
  currentName,
  lineCount,
  savedSheets,
  variables,
  onOpenChange,
  onNewSheet,
  onSaveCurrent,
  onOpenSheet,
  onDeleteSheet,
  onLoadStarter,
  onInsertVar,
}: SheetsModalProps) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const sheets = useMemo(
    () => (q ? savedSheets.filter((s) => s.name.toLowerCase().includes(q)) : savedSheets),
    [savedSheets, q],
  );
  const starters = useMemo(
    () => (q ? STARTERS.filter((s) => `${s.title} ${s.subtitle ?? ''}`.toLowerCase().includes(q)) : STARTERS),
    [q],
  );

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Sheets & Examples"
      action={
        <Button variant="primary" size="sm" onClick={() => { onNewSheet(); onOpenChange(false); }}>
          <Plus className="size-3.5" />
          New
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <SearchField
          aria-label="Filter sheets and examples"
          placeholder="Filter sheets or examples…"
          value={query}
          onValueChange={setQuery}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onOpenChange(false); } }}
        />

        <div className="scroll-area max-h-[54vh] overflow-y-auto">
          <SectionLabel>Current & Saved Sheets</SectionLabel>
          <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0">
              <div className="flex min-w-0 items-center gap-2.5">
                <FileText className="size-4 shrink-0 text-[var(--muted-foreground)]" />
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold">{currentName ?? 'Untitled Sheet'}</div>
                  <div className="text-[11.5px] text-[var(--muted-foreground)]">
                    {lineCount} {lineCount === 1 ? 'line' : 'lines'} · Active
                  </div>
                </div>
              </div>
              <Button size="sm" onClick={() => { onOpenChange(false); onSaveCurrent(); }}>Save…</Button>
            </div>
            {sheets.map((s) => (
              <div
                key={s.name}
                className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 last:border-b-0 hover:bg-[var(--surface-hover)]"
              >
                <button
                  type="button"
                  onClick={() => { onOpenSheet(s); onOpenChange(false); }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="truncate text-[13px] font-medium">{s.name}</div>
                  <div className="text-[11.5px] text-[var(--muted-foreground)]">
                    {s.doc.rows.length} {s.doc.rows.length === 1 ? 'line' : 'lines'}
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${s.name}`}
                  onClick={() => onDeleteSheet(s.name)}
                  className="inline-flex size-6.5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] hover:text-[var(--destructive)] cursor-pointer"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>

          {variables.length > 0 && !q && (
            <>
              <SectionLabel>Sheet Variables</SectionLabel>
              <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {variables.map((v) => (
                  <button
                    key={v.name}
                    type="button"
                    onClick={() => { onInsertVar(v.name); onOpenChange(false); }}
                    className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <Variable className="size-3.5 text-[var(--accent)]" />
                      <span className="font-mono text-[13px] font-semibold">{v.name}</span>
                    </div>
                    <span className="font-mono text-[12px] text-[var(--muted-foreground)]">{v.value}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {starters.length > 0 && (
            <>
              <SectionLabel>Examples</SectionLabel>
              <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {starters.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { onLoadStarter(s); onOpenChange(false); }}
                    className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Sparkles className="size-3.5 shrink-0 text-[var(--accent)]" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium">{s.title}</div>
                        {s.subtitle && <div className="text-[11.5px] text-[var(--muted-foreground)]">{s.subtitle}</div>}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--accent)]">Load</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function PrivacyModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Privacy">
      <div className="space-y-3 text-[13px] leading-relaxed text-[var(--muted-foreground)]">
        <p className="font-medium text-[var(--foreground)]">{PRIVACY_INTRO}</p>
        <p className="font-mono text-[11px]">Updated {PRIVACY_UPDATED}</p>
        {PRIVACY.map((section) => (
          <div key={section.heading} className="space-y-1">
            <h3 className="text-[13.5px] font-semibold text-[var(--foreground)]">{section.heading}</h3>
            {section.paragraphs.map((p, i) => (
              <p key={i}>
                {privacyParts(p).map((part, pi) =>
                  part.href ? (
                    <a key={pi} href={part.href} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] underline">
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
