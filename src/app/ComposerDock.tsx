import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Grid3x3 } from 'lucide-react';
import type { RowResult } from '../engine/document';
import type { DisplayOpts } from '../engine/format';
import { applyCompletion, completions as findCompletions, USAGE, type Candidate } from '../ui/complete';
import { composerAnswer, composerError } from '../ui/composerline';
import { padRows, type Key } from '../ui/keypad';
import { faceText, FLUIDS, ROW1, TABS, tileKey } from '../ui/thumbindex';
import type { SheetNames } from '../ui/typeset';
import { ComposerMirror } from './MathView';
import { cn, Button, Segmented } from './ui';

export interface ComposerDockHandle {
  focus: () => void;
  insertTemplate: (ins: string) => void;
}

interface ComposerDockProps {
  text: string;
  editingId: string | null;
  placeholder: string;
  previewResult: RowResult | undefined;
  display: DisplayOpts;
  names: SheetNames;
  candidates: readonly Candidate[];
  keypadOpen: boolean;
  embedded?: boolean;
  onTextChange: (next: string) => void;
  onCommit: () => void;
  onCancelEdit: () => void;
  onToggleKeypad: () => void;
  onClearAll: () => void;
  onAddTable: () => void;
  onEditPrev: () => void;
}

export const ComposerDock = forwardRef<ComposerDockHandle, ComposerDockProps>(function ComposerDock(
  {
    text,
    editingId,
    placeholder,
    previewResult,
    display,
    names,
    candidates,
    keypadOpen,
    embedded = false,
    onTextChange,
    onCommit,
    onCancelEdit,
    onToggleKeypad,
    onClearAll,
    onAddTable,
    onEditPrev,
  },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [compIdx, setCompIdx] = useState(0);
  const [padTab, setPadTab] = useState<string>('Pad');
  const [fluidIdx, setFluidIdx] = useState(0);

  const completion = useMemo(() => {
    if (!text.trim()) return null;
    return findCompletions(text, caret, [...candidates], 6);
  }, [text, caret, candidates]);

  const completions = completion?.items ?? [];
  const activeCompIdx = completions.length ? Math.min(compIdx, completions.length - 1) : 0;

  const insertAtCaret = (ins: string) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const mark = ins.indexOf('¦');
    const clean = mark >= 0 ? ins.slice(0, mark) + ins.slice(mark + 1) : ins;
    const next = text.slice(0, start) + clean + text.slice(end);
    const nextCaret = mark >= 0 ? start + mark : start + clean.length;
    onTextChange(next);
    setCaret(nextCaret);
    queueMicrotask(() => {
      el?.focus();
      el?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    insertTemplate: insertAtCaret,
  }));

  const handleKeyPress = (k: Key) => {
    if (k.action === 'enter') { onCommit(); return; }
    if (k.action === 'clearall') { onClearAll(); return; }
    if (k.action === 'clear') { onTextChange(''); setCaret(0); return; }
    if (k.action === 'table') { onAddTable(); return; }
    if (k.action === 'matrix') { insertAtCaret('[[1, 0], [0, 1]]'); return; }
    const el = inputRef.current;
    const pos = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? pos;
    if (k.action === 'left') {
      const next = Math.max(0, pos - 1);
      setCaret(next);
      el?.focus();
      el?.setSelectionRange(next, next);
      return;
    }
    if (k.action === 'right') {
      const next = Math.min(text.length, pos + 1);
      setCaret(next);
      el?.focus();
      el?.setSelectionRange(next, next);
      return;
    }
    if (k.action === 'back') {
      if (pos === 0 && end === 0) return;
      const from = pos === end ? Math.max(0, pos - 1) : pos;
      const next = text.slice(0, from) + text.slice(end);
      onTextChange(next);
      setCaret(from);
      queueMicrotask(() => {
        el?.focus();
        el?.setSelectionRange(from, from);
      });
      return;
    }
    if (k.ins) insertAtCaret(k.ins);
  };

  const acceptCompletion = (idx: number) => {
    const item = completions[idx];
    if (!item || !completion) return;
    const edit = applyCompletion(text, completion, item);
    onTextChange(edit.text);
    setCaret(edit.caret);
    setCompIdx(0);
    queueMicrotask(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(edit.caret, edit.caret);
    });
  };

  const liveAnswer = composerAnswer(text, previewResult, display);
  const liveError = composerError(text, previewResult, { typing: true, calm: true });

  const tabItems = useMemo(() => {
    const shortName: Record<string, string> = { Chance: 'Prob', Matrix: 'Mat' };
    return [
      { value: 'Pad', label: '123' },
      ...TABS.map((t) => ({ value: t.name, label: shortName[t.name] ?? t.name })),
    ];
  }, []);

  const selectedTab = useMemo(() => TABS.find((t) => t.name === padTab), [padTab]);

  const body = (
    <>
      {(text.trim() || editingId) && (
        <div className="flex min-h-[20px] items-center justify-between gap-2 px-1">
          {text.trim() ? (
            <ComposerMirror text={text} caret={caret} names={names} />
          ) : (
            <span className="text-[11.5px] text-[var(--muted-foreground)]">Editing line</span>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {liveAnswer && <span className="font-mono text-[12.5px] font-semibold text-[var(--accent)]">= {liveAnswer}</span>}
            {!liveAnswer && liveError && <span className="text-[11.5px] text-[var(--destructive)]">{liveError.short}</span>}
            {editingId && (
              <button
                type="button"
                onClick={onCancelEdit}
                className="rounded border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
              >
                Esc
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <Button
          size="icon"
          variant={keypadOpen ? 'primary' : 'default'}
          aria-label={keypadOpen ? 'Hide keypad' : 'Show keypad'}
          aria-pressed={keypadOpen}
          onClick={onToggleKeypad}
        >
          <Grid3x3 className="size-4" />
        </Button>
        <input
          ref={inputRef}
          className="h-9 min-w-0 flex-1 bg-transparent px-2 font-mono text-[14px] text-[var(--foreground)] placeholder:font-sans placeholder:text-[var(--muted-foreground)] rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
          type="text"
          value={text}
          placeholder={placeholder || (embedded ? 'Type math…' : 'Type math, sliders, or curves…')}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          aria-label="Math expression"
          onChange={(e) => {
            onTextChange(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setCompIdx(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={(e) => {
            if (completions.length > 0) {
              if (e.key === 'Tab') { e.preventDefault(); acceptCompletion(activeCompIdx); return; }
              if (e.key === 'ArrowDown') { e.preventDefault(); setCompIdx((i) => (i + 1) % completions.length); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setCompIdx((i) => (i - 1 + completions.length) % completions.length); return; }
            } else if (e.key === 'ArrowUp' && !text.trim()) {
              e.preventDefault();
              onEditPrev();
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onCommit(); return; }
            if (e.key === 'Escape' && editingId) { e.preventDefault(); onCancelEdit(); }
          }}
        />
        <Button variant="primary" size="md" onClick={onCommit}>
          <CornerDownLeft className="size-3.5" />
          <span>{editingId ? 'Done' : 'Enter'}</span>
        </Button>
      </div>

      {keypadOpen && (
        <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-2.5">
          <div className="flex justify-center overflow-x-auto">
            <Segmented
              aria-label="Keypad category"
              items={tabItems}
              value={padTab}
              onValueChange={setPadTab}
            />
          </div>

          {padTab === 'Pad' ? (
            <div className="flex flex-col gap-1.5">
              <div className="grid grid-cols-7 gap-1.5">
                {ROW1.map((k) => (
                  <button
                    key={k.label}
                    type="button"
                    data-key={k.label}
                    title={k.title}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleKeyPress(k)}
                    className="h-8.5 rounded-lg border border-[var(--border)] bg-[var(--control)] font-serif italic text-[14.5px] text-[var(--foreground)] hover:bg-[var(--control-hover)] active:scale-95 cursor-pointer"
                  >
                    {k.label}
                  </button>
                ))}
                <button
                  type="button"
                  data-action="clearall"
                  title="Clear all lines"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onClearAll}
                  className="h-8.5 rounded-lg border border-[color-mix(in_srgb,var(--destructive)_30%,var(--border))] bg-[color-mix(in_srgb,var(--destructive)_10%,var(--control))] text-[12.5px] font-semibold text-[var(--destructive)] hover:brightness-110 active:scale-95 cursor-pointer"
                >
                  AC
                </button>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {padRows(false).flat().map((k, idx) => (
                  <button
                    key={`${k.label}-${idx}`}
                    type="button"
                    data-key={k.label}
                    data-action={k.action}
                    title={k.title}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleKeyPress(k)}
                    className={cn(
                      'h-9 rounded-lg border border-[var(--border)] bg-[var(--control)] text-[14px] font-medium hover:bg-[var(--control-hover)] active:scale-95 cursor-pointer',
                      k.tone === 'op' ? 'font-semibold text-[var(--accent)]' : 'text-[var(--foreground)]',
                    )}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            </div>
          ) : selectedTab ? (
            <div className="flex flex-col gap-2">
              {selectedTab.pages.some((p) => p.tiles.some((t) => t.fluid)) && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--muted-foreground)]">
                    Refrigerant
                  </span>
                  <Segmented
                    aria-label="Refrigerant"
                    items={FLUIDS.map((f, i) => ({ value: String(i), label: f.label }))}
                    value={String(fluidIdx)}
                    onValueChange={(v) => setFluidIdx(Number(v))}
                  />
                </div>
              )}
              <div className="scroll-area flex max-h-[196px] flex-col gap-2.5 overflow-y-auto pr-1">
                {selectedTab.pages.map((page) => (
                  <div key={page.name}>
                    <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
                      {page.name}
                    </div>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5">
                      {page.tiles.map((tile) => {
                        const resolved = tileKey(tile, FLUIDS[fluidIdx]?.key.ins);
                        return (
                          <button
                            key={`${page.name}-${tile.name}-${tile.face}`}
                            type="button"
                            title={tile.say}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleKeyPress(resolved)}
                            className="flex flex-col items-start rounded-lg border border-[var(--border)] bg-[var(--control)] px-2.5 py-1.5 text-left hover:bg-[var(--control-hover)] active:scale-97 cursor-pointer"
                          >
                            <span className="text-[12.5px] font-medium text-[var(--foreground)]">{faceText(tile.face)}</span>
                            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">{tile.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </>
  );

  return (
    <div className={cn(embedded ? 'relative' : 'pointer-events-auto relative mx-auto w-full max-w-[720px]')}>
      {completions.length > 0 && (
        <div
          role="listbox"
          aria-label="Suggestions"
          className="mb-1.5 flex flex-wrap gap-1.5 px-1"
        >
          {completions.map((c, idx) => (
            <button
              key={c.name}
              type="button"
              role="option"
              aria-selected={idx === activeCompIdx}
              onMouseDown={(e) => { e.preventDefault(); acceptCompletion(idx); }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] cursor-pointer',
                idx === activeCompIdx
                  ? 'border-transparent bg-[var(--accent)] text-white'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]',
              )}
            >
              <span className="font-mono font-semibold">{c.name}{c.call ? '()' : ''}</span>
              {USAGE.get(c.name) && <span className="text-[10.5px] opacity-75">{USAGE.get(c.name)}</span>}
            </button>
          ))}
        </div>
      )}

      <div
        className={cn(
          embedded
            ? 'flex flex-col gap-2 px-3 py-2.5'
            : 'surface-glass flex flex-col gap-2 rounded-2xl px-3 py-2.5',
        )}
      >
        {body}
      </div>
    </div>
  );
});
