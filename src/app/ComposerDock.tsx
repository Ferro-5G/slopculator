import { forwardRef, Fragment, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Grid3x3 } from 'lucide-react';
import type { RowResult } from '../engine/document';
import type { DisplayOpts } from '../engine/format';
import { applyCompletion, completions as findCompletions, SUGGESTION_CELL_WIDTH, USAGE, type Candidate } from '../ui/complete';
import { composerAnswer, composerError, composerState } from '../ui/composerline';
import { heldBack, typingState } from '../ui/linestate';
import { enterStep, planInsert } from '../ui/lineedit';
import { matrixAddRow } from '../ui/slots';
import { spreadsheetPaste } from '../ui/tableData';
import { contrastingInk } from '../ui/appearance';
import { tabColorFor, type Palette } from '../ui/palettes';
import { AC, capTone, CARET_DELAY_MS, CARET_REPEAT_MS, CLEAR_ARM_MS, CLEAR_MS, PAD_TOP, padRows, type Key } from '../ui/keypad';
import { faceText, FLUIDS, TABS, tileCaption, tileKey, type Tile } from '../ui/thumbindex';
import { popoverBounds } from '../ui/viewportbox';
import type { SheetNames } from '../ui/typeset';
import { ComposerMirror } from './MathView';
import { useTyping } from './hooks';
import { cn, Button, handleChoiceKeys, Segmented } from './ui';

/** Whether full tactile motion is allowed (respects Settings motion mode and OS reduced motion). */
function motionFull(): boolean {
  if (typeof window === 'undefined') return false;
  const pref = document.documentElement.dataset.motion;
  if (pref === 'off' || pref === 'reduced') return false;
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Tactile spring press + specular flash on keycaps and Enter, visible even on quick thumb taps. */
function pulseKey(el: HTMLElement | null, kind: 'key' | 'enter' = 'key'): void {
  if (!el || !motionFull() || typeof el.animate !== 'function') return;
  const depth = kind === 'enter' ? 0.945 : 0.935;
  const flash = kind === 'enter' ? 1.16 : 1.36;
  el.animate(
    [
      { transform: 'scale(1)', filter: 'brightness(1)' },
      { transform: `scale(${depth})`, filter: `brightness(${flash})`, offset: 0.22 },
      { transform: 'scale(1.015)', filter: 'brightness(1.06)', offset: 0.72 },
      { transform: 'scale(1)', filter: 'brightness(1)' },
    ],
    { duration: 230, easing: 'cubic-bezier(.2, .8, .2, 1)' },
  );
}

/** One key of the pad. Its height, gap and corner come from the stylesheet, which sizes them for a thumb on a phone. */
const KEY = 'flex h-[var(--key-h)] items-center justify-center rounded-[var(--key-radius)] border border-[var(--border)] cursor-pointer outline-none transition-[background-color,scale] duration-100 active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--ring)]';
/** Digits are the lightest keys on the pad, so the block a thumb types on most stands out from the keys round it. */
const KEY_NUM = 'bg-[var(--key-num)] text-[17px] font-medium text-[var(--foreground)] hover:bg-[var(--key-num-hover)] active:bg-[var(--key-num-hover)] pointer-coarse:text-[22px]';
const KEY_FN = 'bg-[var(--key-fn)] text-[15px] font-medium text-[var(--foreground)] hover:bg-[var(--key-fn-hover)] active:bg-[var(--key-fn-hover)] pointer-coarse:text-[19px]';
/** x, y, π and e are set as the sheet sets them. */
const MATH_LETTER = /^[a-zπ]$/;

/** Applies a key or tile insertion to the composer text using shared rules (step over closers, wrap selection, definitions, matrix +row). */
export function applyComposerInsert(
  text: string,
  start: number,
  end: number,
  ins: string,
  matrixRow = false,
): { text: string; caret: number } {
  if (matrixRow) {
    const added = matrixAddRow(text, start);
    if (added) return added;
  }
  const edit = planInsert(ins, text, start, end);
  return { text: edit.text, caret: edit.caret };
}

export interface ComposerDockHandle {
  focus: () => void;
  input: () => HTMLInputElement | null;
  insertTemplate: (ins: string) => void;
}

interface ComposerDockProps {
  text: string;
  editingId: string | null;
  inserting: boolean;
  placeholder: string;
  previewResult: RowResult | undefined;
  display: DisplayOpts;
  names: SheetNames;
  candidates: readonly Candidate[];
  keypadOpen: boolean;
  embedded?: boolean;
  /** A phone's touch screen: the app's own keys type, and the phone's keyboard waits behind ABC. */
  touchKeys?: boolean;
  phonePalette?: Palette;
  onPhoneTabChange?: (tabIdx: number | null) => void;
  onTextChange: (next: string) => void;
  onCommit: () => void;
  onCancelEdit: () => void;
  onToggleKeypad: () => void;
  onClearAll: () => void;
  onAddTable: () => void;
  onPasteTable: (text: string) => void;
  onEditPrev: () => void;
}

export const ComposerDock = forwardRef<ComposerDockHandle, ComposerDockProps>(function ComposerDock(
  {
    text,
    editingId,
    inserting,
    placeholder,
    previewResult,
    display,
    names,
    candidates,
    keypadOpen,
    embedded = false,
    touchKeys = false,
    phonePalette,
    onPhoneTabChange,
    onTextChange,
    onCommit,
    onCancelEdit,
    onToggleKeypad,
    onClearAll,
    onAddTable,
    onPasteTable,
    onEditPrev,
  },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const canCancel = editingId !== null || inserting;
  const commitLabel = inserting ? 'Insert' : editingId ? 'Done' : 'Enter';
  // A line opened for editing arrives whole, with the field's caret at its end; the typeset copy's caret goes there too.
  const [shownEdit, setShownEdit] = useState(editingId);
  if (shownEdit !== editingId) {
    setShownEdit(editingId);
    setCaret(text.length);
  }
  const [compIdx, setCompIdx] = useState(0);
  const [padTab, setPadTab] = useState<string>('Pad');
  const [fluidIdx, setFluidIdx] = useState(0);
  // Hold-to-clear on ⌫ (250 ms arms red, 800 ms clears the line) and hold-to-repeat on ← / →, matching iOS and Android.
  const [clearArmed, setClearArmed] = useState(false);
  const suggestionsId = useId();
  const [dismissedCompletion, setDismissedCompletion] = useState<string | null>(null);
  const holdRef = useRef<{ arm?: number; clear?: number; delay?: number; repeat?: number; consumed?: boolean }>({});
  const stateRef = useRef({ text, onTextChange });
  stateRef.current = { text, onTextChange };

  const cancelHold = () => {
    const h = holdRef.current;
    if (h.arm !== undefined) window.clearTimeout(h.arm);
    if (h.clear !== undefined) window.clearTimeout(h.clear);
    if (h.delay !== undefined) window.clearTimeout(h.delay);
    if (h.repeat !== undefined) window.clearInterval(h.repeat);
    h.arm = undefined;
    h.clear = undefined;
    h.delay = undefined;
    h.repeat = undefined;
    setClearArmed(false);
  };

  const stepCaret = (dir: -1 | 1) => {
    const el = inputRef.current;
    const len = stateRef.current.text.length;
    const pos = el?.selectionStart ?? len;
    const next = Math.max(0, Math.min(len, pos + dir));
    setCaret(next);
    el?.focus();
    el?.setSelectionRange(next, next);
  };

  const startHold = (k: Key) => {
    cancelHold();
    holdRef.current.consumed = false;
    if (k.action === 'back') {
      if (!stateRef.current.text.length) return;
      // Hold-to-clear countdown matches CLEAR_ARM_MS and CLEAR_MS in src/ui/keypad.ts; cleared on pointerup/cancel.
      holdRef.current.arm = window.setTimeout(() => setClearArmed(true), CLEAR_ARM_MS);
      holdRef.current.clear = window.setTimeout(() => {
        holdRef.current.consumed = true;
        cancelHold();
        stateRef.current.onTextChange('');
        setCaret(0);
        inputRef.current?.focus();
      }, CLEAR_MS);
      window.addEventListener('pointerup', cancelHold, { once: true });
      window.addEventListener('pointercancel', cancelHold, { once: true });
      return;
    }
    if (k.action === 'left' || k.action === 'right') {
      const dir = k.action === 'left' ? -1 : 1;
      // Caret key repeat delay matches CARET_DELAY_MS in src/ui/keypad.ts; cleared on pointerup/cancel.
      holdRef.current.delay = window.setTimeout(() => {
        holdRef.current.consumed = true;
        stepCaret(dir);
        holdRef.current.repeat = window.setInterval(() => stepCaret(dir), CARET_REPEAT_MS);
      }, CARET_DELAY_MS);
      window.addEventListener('pointerup', cancelHold, { once: true });
      window.addEventListener('pointercancel', cancelHold, { once: true });
    }
  };

  const completion = useMemo(() => {
    if (!text.trim() || text === dismissedCompletion) return null;
    return findCompletions(text, caret, [...candidates], 6);
  }, [text, caret, candidates, dismissedCompletion]);

  const completions = completion?.items ?? [];
  const activeCompIdx = completions.length ? Math.min(compIdx, completions.length - 1) : 0;

  const insertAtCaret = (ins: string, matrixRow = false) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const edit = applyComposerInsert(text, start, end, ins, matrixRow);
    if (edit.text !== text) onTextChange(edit.text);
    setCaret(edit.caret);
    queueMicrotask(() => {
      el?.focus();
      el?.setSelectionRange(edit.caret, edit.caret);
    });
  };

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    input: () => inputRef.current,
    insertTemplate: insertAtCaret,
  }));

  /** Enter goes to the next empty cell of a matrix, and commits a line that has none. */
  const enter = () => {
    const el = inputRef.current;
    const at = el?.selectionStart ?? text.length;
    const { cell } = enterStep(text, at, el?.selectionEnd ?? at, undefined);
    if (cell === null) { onCommit(); return; }
    setCaret(cell);
    el?.focus();
    el?.setSelectionRange(cell, cell);
  };

  const handleTilePress = (tile: Tile) => {
    const resolved = tileKey(tile, FLUIDS[fluidIdx]?.key.ins);
    if (tile.matrixRow && resolved.ins) {
      insertAtCaret(resolved.ins, true);
    } else {
      handleKeyPress(resolved);
    }
    // On a phone the next thing typed is the function's argument, so its digits come back.
    if (touchKeys) {
      setPadTab('Pad');
      onPhoneTabChange?.(null);
    }
  };

  const handleKeyPress = (k: Key) => {
    if (k.action === 'enter') { enter(); return; }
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

  const typing = useTyping(editingId, text);
  const calm = typing || heldBack(typingState(text, previewResult?.error, { start: caret, end: caret }, previewResult?.heading !== undefined));
  const liveAnswer = useMemo(() => composerAnswer(text, previewResult, display), [text, previewResult, display]);
  const liveError = composerError(text, previewResult, { typing, calm });
  const cState = composerState(text, previewResult, { calm });

  const tabItems = useMemo(() => {
    return [{ value: 'Pad', label: '123' }, ...TABS.map((t) => ({ value: t.name, label: t.name }))];
  }, []);

  const selectedTab = useMemo(() => TABS.find((t) => t.name === padTab), [padTab]);

  // The system keyboard, which a phone holds back until ABC asks for it.
  const [abc, setAbc] = useState(false);
  const switchingKeyboard = useRef(false);
  const setKeyboard = (on: boolean) => {
    const el = inputRef.current;
    setAbc(on);
    if (on) onPhoneTabChange?.(null);
    else {
      const idx = TABS.findIndex((t) => t.name === padTab);
      onPhoneTabChange?.(idx >= 0 ? idx : null);
    }
    if (!el) return;
    // A browser decides about its keyboard as focus lands, so the mode is on the field before it is focused again.
    switchingKeyboard.current = true;
    el.inputMode = on ? 'text' : 'none';
    el.blur();
    el.focus();
    switchingKeyboard.current = false;
  };

  const pickTab = (name: string) => {
    if (abc) setKeyboard(false);
    setPadTab(name);
    const idx = TABS.findIndex((t) => t.name === name);
    onPhoneTabChange?.(idx >= 0 ? idx : null);
  };

  const keyButton = (k: Key, idx: number) => (
    <button
      key={`${k.label}-${idx}`}
      type="button"
      data-key={k.label}
      data-action={k.action}
      data-armed={k.action === 'back' && clearArmed ? '' : undefined}
      title={k.title}
      aria-label={k.title ?? k.label}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={() => startHold(k)}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onClick={() => {
        if (holdRef.current.consumed) { holdRef.current.consumed = false; return; }
        handleKeyPress(k);
      }}
      className={cn(
        KEY,
        k.action === 'back' && 'relative overflow-hidden',
        k.wide && 'col-span-2',
        capTone(k) === 'num' ? KEY_NUM : KEY_FN,
        // ÷ × − +, the only keys in the accent, as every front end draws them.
        capTone(k) === 'op' && 'text-[19px] font-semibold text-[var(--accent-ink)] pointer-coarse:text-[24px]',
        MATH_LETTER.test(k.label) && 'font-[family-name:var(--slop-math)] text-[18px] italic pointer-coarse:text-[22px]',
      )}
    >
      {k.label}
    </button>
  );

  const keys = keypadOpen && (
    // In a wide window's centred dock the pad keeps a pad's width, where its keys would otherwise stretch into bars.
    <div className={cn('flex flex-col gap-2 pt-0.5', !embedded && 'mx-auto w-full max-w-[440px]')}>
      <div className="flex items-center gap-1">
        <div
          role="radiogroup"
          aria-label="Keypad category"
          onKeyDown={handleChoiceKeys}
          className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto pointer-coarse:gap-0"
        >
          {tabItems.map((tab) => {
            const active = !abc && tab.value === padTab;
            return (
              <button
                key={tab.value}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={tab.value === padTab ? 0 : -1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickTab(tab.value)}
                className={cn(
                  // On a phone the six names, ABC and AC share one row: the type and its padding give a little with the width.
                  'inline-flex h-7.5 shrink-0 items-center rounded-full text-[12.5px] font-medium transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] pointer-coarse:h-9 pointer-coarse:text-[clamp(12px,3.3vw,13.5px)]',
                  // The chosen tab is a pill a step away from what it sits on: the phone's sheet, or a wide window's dock.
                  active
                    ? cn(embedded ? 'bg-[var(--control-active)]' : 'bg-[var(--well)]', 'px-3 text-[var(--foreground)] pointer-coarse:px-[clamp(8px,2.4vw,11px)]')
                    : 'px-2 text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:px-[clamp(3px,1.1vw,5px)]',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <span className="h-4 w-px shrink-0 bg-[var(--border-strong)] pointer-coarse:hidden" />
        {touchKeys && (
          <button
            type="button"
            aria-pressed={abc}
            title="Type with the phone's keyboard"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setKeyboard(!abc)}
            className={cn(
              'inline-flex h-9 shrink-0 items-center rounded-full px-[clamp(4px,1.4vw,7px)] text-[clamp(12px,3.3vw,13.5px)] font-medium cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
              abc ? 'bg-[var(--control-active)] px-[clamp(8px,2.4vw,11px)] text-[var(--foreground)]' : 'text-[var(--muted-foreground)]',
            )}
          >
            ABC
          </button>
        )}
        <button
          type="button"
          data-action="clearall"
          title={AC.title}
          aria-label="AC, clear all lines"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClearAll}
          className="inline-flex h-7.5 shrink-0 items-center rounded-full px-2 text-[12.5px] font-semibold text-[var(--destructive)] hover:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] pointer-coarse:h-9 pointer-coarse:px-[clamp(4px,1.4vw,7px)] pointer-coarse:text-[clamp(12px,3.3vw,13.5px)]"
        >
          AC
        </button>
      </div>

      {abc ? null : padTab === 'Pad' ? (
        <div className="grid grid-cols-6 gap-[var(--key-gap)]">
          {[...PAD_TOP, ...padRows(false).flat()].map(keyButton)}
        </div>
      ) : selectedTab ? (
        // As tall as the number pad it stands in for, so choosing a tab moves nothing above it.
        <div className="flex h-[calc(var(--key-h)*5+var(--key-gap)*4)] flex-col gap-2">
          {selectedTab.pages.some((p) => p.tiles.some((t) => t.fluid)) && (
            <div className="flex shrink-0 items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--muted-foreground)]">Refrigerant</span>
              <Segmented
                aria-label="Refrigerant"
                items={FLUIDS.map((f, i) => ({ value: String(i), label: f.label }))}
                value={String(fluidIdx)}
                onValueChange={(v) => setFluidIdx(Number(v))}
              />
            </div>
          )}
          <div className="scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain pr-1">
            {selectedTab.pages.map((page) => (
              <div key={page.name}>
                <div className="mb-1.5 text-[12px] font-medium text-[var(--muted-foreground)]">{page.name}</div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-[var(--key-gap)]">
                  {page.tiles.map((tile) => {
                    const caption = tileCaption(tile);
                    return (
                      <button
                        key={`${page.name}-${tile.name}-${tile.face}`}
                        type="button"
                        title={tile.say}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleTilePress(tile)}
                        className="flex min-h-10 flex-col items-start justify-center rounded-[var(--key-radius)] border border-[var(--border)] bg-[var(--key-fn)] px-2.5 py-1.5 text-left hover:bg-[var(--key-fn-hover)] active:scale-[0.97] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] pointer-coarse:min-h-12"
                      >
                        <span className="text-[13px] font-medium text-[var(--foreground)] pointer-coarse:text-[15px]">{faceText(tile.face)}</span>
                        {caption && <span className="font-mono text-[10.5px] text-[var(--muted-foreground)] pointer-coarse:text-[11.5px]">{caption}</span>}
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
  );

  const field = (
    <input
      ref={inputRef}
      className={embedded
        ? 'ph-input'
        : 'h-9 min-w-0 flex-1 bg-transparent px-2 font-mono text-[14px] text-[var(--foreground)] placeholder:font-sans placeholder:text-[var(--muted-foreground)] rounded-lg outline-none'}
      type="text"
      // A phone types with the app's keys: its own keyboard would cover them, so it stays down until ABC.
      inputMode={touchKeys && !abc ? 'none' : 'text'}
      enterKeyHint="enter"
      value={text}
      placeholder={placeholder || (embedded ? 'Add a line…' : 'Type a line, like a = 3')}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      aria-label="Math expression"
      role="combobox"
      aria-expanded={completions.length > 0}
      aria-autocomplete="list"
      aria-invalid={Boolean(liveError)}
      aria-controls={completions.length ? suggestionsId : undefined}
      aria-activedescendant={completions.length ? `${suggestionsId}-${activeCompIdx}` : undefined}
      aria-keyshortcuts="Enter Escape ArrowUp"
      onPaste={(e) => {
        if (text || inserting || editingId) return;
        const data = e.clipboardData.getData('text/plain');
        if (!spreadsheetPaste(data)) return;
        e.preventDefault();
        onPasteTable(data);
      }}
      onBlur={() => {
        // The phone's keyboard was put away from its own Done key: the app's keys take over again.
        if (abc && !switchingKeyboard.current) {
          setAbc(false);
          if (inputRef.current) inputRef.current.inputMode = 'none';
          const idx = TABS.findIndex((t) => t.name === padTab);
          onPhoneTabChange?.(idx >= 0 ? idx : null);
        }
      }}
      onChange={(e) => {
        onTextChange(e.target.value);
        setCaret(e.target.selectionStart ?? e.target.value.length);
        setCompIdx(0);
        setDismissedCompletion(null);
      }}
      onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === 'Escape' && (canCancel || completions.length)) {
          e.preventDefault();
          if (canCancel) onCancelEdit();
          else setDismissedCompletion(text);
          return;
        }
        if (completions.length > 0) {
          if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); acceptCompletion(activeCompIdx); return; }
          if (e.key === 'ArrowDown') { e.preventDefault(); setCompIdx((i) => (i + 1) % completions.length); return; }
          if (e.key === 'ArrowUp') { e.preventDefault(); setCompIdx((i) => (i - 1 + completions.length) % completions.length); return; }
        } else if (e.key === 'ArrowUp' && !text.trim()) {
          e.preventDefault();
          onEditPrev();
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enter(); return; }
      }}
    />
  );

  // ---- The phone's dock, as the phone app draws it: the typeset line in its box, one row of tabs, the keys.
  const [pageIdx, setPageIdx] = useState(0);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const rimRef = useRef<HTMLSpanElement>(null);
  const sheenRef = useRef<HTMLSpanElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLSpanElement>(null);
  const inkPlacedRef = useRef(false);
  const inkPrevLeftRef = useRef(0);
  const prevStateRef = useRef(cState);
  const answeredRef = useRef(false);
  const turnedAtRef = useRef(-Infinity);

  const shakeComposer = () => {
    const el = composerWrapRef.current;
    if (!el || !motionFull() || typeof el.animate !== 'function') return;
    el.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-6px)', offset: 0.18 },
        { transform: 'translateX(5px)', offset: 0.38 },
        { transform: 'translateX(-3px)', offset: 0.58 },
        { transform: 'translateX(1.5px)', offset: 0.78 },
        { transform: 'translateX(0)' },
      ],
      { duration: 280, easing: 'ease-out' },
    );
  };

  const handlePhoneCommit = () => {
    if (!text.trim() && !canCancel) shakeComposer();
    enter();
  };

  // The rim brightens for a moment when a line first shows its answer, and its color drifts as what is typed changes.
  useLayoutEffect(() => {
    const wasState = prevStateRef.current;
    prevStateRef.current = cState;
    const rim = rimRef.current;
    const sheen = sheenRef.current;
    let stopShrinkWatch: (() => void) | undefined;
    if (wasState !== 'idle' && cState === 'idle') {
      // The box has just shrunk. Its old glass would hang out below it, so that part is cut off until the new glass is placed.
      const box = rim?.closest('[data-wide]')?.querySelector(':scope > .glass'), glass = box?.querySelector(':scope > [data-lg-canvas]');
      const cut = glass && box?.animate?.([{ clipPath: 'inset(-60px -60px -1px)' }, { clipPath: 'inset(-60px -60px -1px)' }], 240);
      if (glass && cut) {
        const placed = new MutationObserver(() => { cut.cancel(); placed.disconnect(); });
        placed.observe(glass, { attributeFilter: ['style'] });
        const stop = () => placed.disconnect();
        cut.onfinish = stop;
        cut.oncancel = stop;
        stopShrinkWatch = stop;
      }
    }
    const answered = answeredRef.current;
    answeredRef.current = cState !== 'idle' && (answered || liveAnswer !== null);
    if (!rim) return stopShrinkWatch;
    const now = performance.now();
    const shouldTurn = cState !== 'idle' && (wasState === 'idle' || now - turnedAtRef.current >= 4500);
    const shouldSheen = !answered && answeredRef.current && sheen && typeof sheen.animate === 'function';
    if (!shouldTurn && !shouldSheen) return stopShrinkWatch;
    if (!motionFull()) return stopShrinkWatch;
    if (shouldTurn) {
      rim.toggleAttribute('data-turned');
      turnedAtRef.current = now;
    }
    if (shouldSheen) {
      sheen.animate([{ opacity: 0 }, { opacity: 0.6, offset: 0.35 }, { opacity: 0 }], { duration: 640, easing: 'ease-in-out' });
    }
    return stopShrinkWatch;
  }, [cState, liveAnswer, padTab]);

  // Liquid-stretch gliding tab pill: leading edge snaps faster (260ms) than trailing edge (360ms), matching iOS DeckBar.
  const placeTabInk = (instant: boolean) => {
    const bar = tabsRef.current;
    const ink = inkRef.current;
    if (!bar || !ink) return;
    const active = bar.querySelector<HTMLElement>(".ph-tab[aria-checked='true'], .ph-tab[aria-pressed='true']");
    if (!active) { ink.style.opacity = '0'; return; }
    const barRect = bar.getBoundingClientRect();
    const tabRect = active.getBoundingClientRect();
    if (barRect.width <= 0 || tabRect.width <= 0) return;
    const left = tabRect.left - barRect.left;
    const right = barRect.right - tabRect.right;
    const tabIdx = !abc ? TABS.findIndex((t) => t.name === padTab) : -1;
    const activeTint = tabIdx >= 0 && phonePalette ? tabColorFor(phonePalette, tabIdx) : (phonePalette?.accent2 ?? 'var(--ph-accent)');
    const animate = !instant && inkPlacedRef.current && motionFull();
    if (animate) {
      const rightward = left >= inkPrevLeftRef.current;
      const lead = '260ms cubic-bezier(.32, .72, 0, 1)';
      const trail = '360ms cubic-bezier(.22, 1, .36, 1)';
      ink.style.transition = `left ${rightward ? trail : lead}, right ${rightward ? lead : trail}, background-color 240ms ease, box-shadow 240ms ease`;
    } else {
      ink.style.transition = 'none';
    }
    ink.style.left = `${left}px`;
    ink.style.right = `${right}px`;
    ink.style.backgroundColor = activeTint;
    ink.style.boxShadow = `0 0 14px color-mix(in srgb, ${activeTint} 52%, transparent)`;
    ink.style.opacity = '1';
    inkPlacedRef.current = true;
    inkPrevLeftRef.current = left;
  };

  useLayoutEffect(() => {
    if (!embedded) return;
    placeTabInk(false);
    const bar = tabsRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => placeTabInk(true));
    ro.observe(bar);
    return () => ro.disconnect();
  }, [embedded, padTab, abc, phonePalette]);

  const phoneKey = (k: Key, idx: number) => (
    <button
      key={`${k.label}-${idx}`}
      type="button"
      className="ph-key"
      data-key={k.label}
      data-action={k.action}
      data-armed={k.action === 'back' && clearArmed ? '' : undefined}
      data-tone={capTone(k)}
      data-math={MATH_LETTER.test(k.label) ? '' : undefined}
      data-word={k.label.length > 2 ? '' : undefined}
      data-wide={k.wide ? '' : undefined}
      title={k.title}
      aria-label={k.title ?? k.label}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => { pulseKey(e.currentTarget, 'key'); startHold(k); }}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onClick={() => {
        if (holdRef.current.consumed) { holdRef.current.consumed = false; return; }
        handleKeyPress(k);
      }}
    >
      {k.label}
    </button>
  );
  const page = selectedTab?.pages[Math.min(pageIdx, selectedTab.pages.length - 1)];
  const suggestions = completions.length > 0 && (
    <Suggestions id={suggestionsId} items={completions} active={activeCompIdx} phone={embedded} accept={acceptCompletion} />
  );
  // The composer's glass leaves out the bloom, rim and sheen: they light its edge, and it would bend them across its middle.
  const aurora = (
    <div className="ph-aurora" aria-hidden="true">
      <span className="ph-aurora-bloom" data-lg-ignore="" />
      <span className="ph-aurora-fill" />
      <span className="ph-aurora-rim" data-lg-ignore="" ref={rimRef} />
      <span className="ph-aurora-sheen" data-lg-ignore="" ref={sheenRef} />
    </div>
  );
  const phoneDock = embedded && (
    <div>
      <div className="relative">
        {suggestions}

        {/* One line, typeset as it is typed. The field lies over it unseen, so the phone's own editing still works. */}
        <div className="ph-composer-wrap" ref={composerWrapRef} data-state={cState}>
          {aurora}
          <div className="glass ph-composer" data-lit={text.trim() || editingId ? '' : undefined} data-state={cState}>
            <div className="ph-line" data-tail={caret >= text.length - 4 ? '' : undefined}>
              <span className="ph-line-track">
                {text ? (
                  <ComposerMirror text={text} caret={caret} names={names} />
                ) : (
                  <>
                    <span className="composer-caret" />
                    <span className="ph-placeholder">{placeholder || 'Add a line…'}</span>
                  </>
                )}
              </span>
              {field}
            </div>
            {liveAnswer && !(editingId && text.length > 14) ? (
              <span className="ph-live"><span className="ph-live-eq">= </span>{liveAnswer}</span>
            ) : liveError && !(editingId && text.length > 14) ? (
              <span className="ph-live-err">{liveError.short}</span>
            ) : null}
            {canCancel && (
              <button type="button" className="ph-cancel" onMouseDown={(e) => e.preventDefault()} onClick={onCancelEdit}>Cancel</button>
            )}
            <button
              type="button"
              className="ph-enter"
              // A sheet or menu over it would glow with its color, as a stray light in the glass.
              data-lg-ignore=""
              aria-label={commitLabel}
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => pulseKey(e.currentTarget, 'enter')}
              onClick={handlePhoneCommit}
            >
              {commitLabel.toUpperCase()}
            </button>
          </div>
        </div>
      </div>

      <div className="ph-tray" data-abc={abc ? '' : undefined}>
      <div className="ph-tabs" ref={tabsRef}>
        <span className="ph-tab-ink" ref={inkRef} data-lg-ignore="" aria-hidden="true" />
        <div role="radiogroup" aria-label="Keypad category" className="ph-tabstrip" onScroll={() => placeTabInk(true)} onKeyDown={handleChoiceKeys}>
          {tabItems.map((tab, i) => {
            const tint = i > 0 && phonePalette ? tabColorFor(phonePalette, i - 1) : undefined;
            const style = tint ? ({ '--tab-tint': tint, '--tab-on': contrastingInk(tint) } as React.CSSProperties) : undefined;
            return (
              <Fragment key={tab.value}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!abc && tab.value === padTab}
                  tabIndex={tab.value === padTab ? 0 : -1}
                  className={cn('ph-tab', i === 0 && 'ph-tab-123')}
                  style={style}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { pickTab(tab.value); setPageIdx(0); }}
                >
                  {tab.label}
                </button>
                {i === 0 && <span className="ph-rule" />}
              </Fragment>
            );
          })}
        </div>
        <span className="ph-rule" />
        {touchKeys && (
          <button
            type="button"
            className="ph-tab"
            aria-pressed={abc}
            title="Type with the phone's keyboard"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setKeyboard(!abc)}
          >
            ABC
          </button>
        )}
        <button
          type="button"
          className="ph-tab ph-tab-ac"
          data-action="clearall"
          aria-label="AC, clear all lines"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClearAll}
        >
          AC
        </button>
      </div>

      {abc ? null : padTab === 'Pad' || !selectedTab || !page ? (
        <div className="ph-keys">{[...PAD_TOP, ...padRows(false).flat()].map(phoneKey)}</div>
      ) : (
        <div className="ph-deck" key={padTab}>
          <div role="tablist" aria-label={`${selectedTab.name} pages`} className="ph-pages" onKeyDown={handleChoiceKeys}>
            {selectedTab.pages.map((pg, i) => (
              <button
                key={pg.name}
                type="button"
                role="tab"
                aria-selected={pg === page}
                tabIndex={pg === page ? 0 : -1}
                className="ph-page"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setPageIdx(i)}
              >
                {pg.name}
              </button>
            ))}
          </div>
          {page.tiles.some((t) => t.fluid) && (
            <div className="ph-fluids">
              <span>Refrigerant</span>
              <Segmented
                aria-label="Refrigerant"
                items={FLUIDS.map((f, i) => ({ value: String(i), label: f.label }))}
                value={String(fluidIdx)}
                onValueChange={(v) => setFluidIdx(Number(v))}
              />
            </div>
          )}
          <div className="ph-tiles" key={`${padTab}:${page.name}`}>
            {page.tiles.map((tile) => {
              const caption = tileCaption(tile);
              return (
                <button
                  key={`${tile.name}-${tile.face}`}
                  type="button"
                  className="ph-tile"
                  title={tile.say}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => pulseKey(e.currentTarget, 'key')}
                  onClick={() => handleTilePress(tile)}
                >
                  {faceText(tile.face)}
                  {caption && <small>{caption}</small>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      </div>
    </div>
  );

  const body = (
    <>
      {(text.trim() || editingId) && (
        <div className="flex min-h-[20px] items-center justify-between gap-2 px-1">
          {text.trim() ? (
            <ComposerMirror text={text} caret={caret} names={names} />
          ) : (
            <span className="text-[11.5px] text-[var(--muted-foreground)] pointer-coarse:text-[13px]">Editing line</span>
          )}
          <div className="flex min-w-0 max-w-[45%] items-center gap-1.5">
            {liveAnswer && <span title={liveAnswer} className="truncate font-mono text-[12.5px] font-semibold text-[var(--accent-ink)] pointer-coarse:text-[15px]">= {liveAnswer}</span>}
            {!liveAnswer && liveError && <span title={liveError.full} className="truncate text-[11.5px] text-[var(--destructive)] pointer-coarse:text-[13px]">{liveError.short}</span>}
            {canCancel && (
              <button
                type="button"
                onClick={onCancelEdit}
                className="rounded border border-[var(--border)] bg-[var(--well)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer pointer-coarse:rounded-md pointer-coarse:px-2.5 pointer-coarse:py-1.5 pointer-coarse:font-sans pointer-coarse:text-[13px]"
              >
                {touchKeys ? 'Cancel' : 'Esc'}
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={cn(
          'flex items-center gap-1.5',
          // In the phone's sheet the line is a field of its own, as on the phone app; a wide window's dock is the field.
          embedded && 'rounded-[14px] border border-[var(--border-strong)] bg-[var(--input)] p-1 focus-within:border-[var(--accent)]',
        )}
      >
        {!touchKeys && (
          <Button
            size="icon"
            aria-label={keypadOpen ? 'Hide keypad' : 'Show keypad'}
            aria-pressed={keypadOpen}
            shortcut="Alt+Shift+K"
            onClick={onToggleKeypad}
            className={cn(keypadOpen && 'border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent-ink)] shadow-none hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)]')}
          >
            <Grid3x3 className="size-4" />
          </Button>
        )}
        {field}
        <Button
          variant="primary"
          size="md"
          onMouseDown={(e) => e.preventDefault()}
          onClick={enter}
          className={cn(embedded && 'pointer-coarse:h-11 pointer-coarse:rounded-[10px] pointer-coarse:px-4 pointer-coarse:text-[15px] pointer-coarse:font-semibold')}
        >
          <CornerDownLeft className="size-3.5" />
          <span>{commitLabel}</span>
        </Button>
      </div>

      {keys}
    </>
  );

  if (phoneDock) return phoneDock;

  return (
    <div className="pointer-events-auto relative mx-auto w-full max-w-[720px]">
      {suggestions}

      <div className="ph-composer-wrap" data-wide="" data-state={cState}>
        {aurora}
        <div className="glass relative z-1 flex flex-col gap-2 rounded-[22px] px-3 py-2.5">
          {body}
        </div>
      </div>
    </div>
  );
});

function Suggestions({ id, items, active, phone, accept }: {
  id: string;
  items: readonly Candidate[];
  active: number;
  phone: boolean;
  accept: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Measure the dock before paint so suggestions can use the space above it without moving the input or the keys.
  useLayoutEffect(() => {
    const list = ref.current;
    const dock = list?.parentElement;
    if (!list || !dock) return;
    const phoneShell = dock.closest('.ph');
    const header = phoneShell?.querySelector('header') ?? document.querySelector('header');
    const viewport = window.visualViewport;
    const place = () => {
      // Batch all DOM reads before any style/scroll writes to avoid read-after-write layout thrash.
      const anchor = dock.getBoundingClientRect();
      const shell = phoneShell?.getBoundingClientRect();
      const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
      const option = list.querySelector<HTMLElement>('[aria-selected="true"]');
      const optionTop = option ? option.offsetTop : 0;
      const optionHeight = option ? option.offsetHeight : 0;
      const scrollTop = list.scrollTop;
      const clientHeight = list.clientHeight;

      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const bounds = popoverBounds(anchor, {
        left: x + 4,
        right: x + (viewport?.width ?? window.innerWidth) - 4,
        top: Math.max(y, headerBottom) + 4,
        bottom: Math.min(y + (viewport?.height ?? window.innerHeight), shell?.bottom ?? Infinity) - 4,
      }, 6);
      const maxH = bounds.bottom - bounds.top;
      const left = `${bounds.left - anchor.left}px`;
      const bottom = `${anchor.bottom - bounds.bottom}px`;
      const width = `${bounds.right - bounds.left}px`;
      const maxHeight = `${maxH}px`;
      const visibility = maxH >= 32 && bounds.right > bounds.left ? 'visible' : 'hidden';

      if (list.style.left !== left) list.style.left = left;
      if (list.style.bottom !== bottom) list.style.bottom = bottom;
      if (list.style.width !== width) list.style.width = width;
      if (list.style.maxHeight !== maxHeight) list.style.maxHeight = maxHeight;
      if (list.style.visibility !== visibility) list.style.visibility = visibility;

      if (!option) return;
      const viewH = clientHeight > 0 ? Math.min(clientHeight, maxH) : maxH;
      if (optionTop < scrollTop) list.scrollTop = optionTop;
      else if (optionTop + optionHeight > scrollTop + viewH) list.scrollTop = optionTop + optionHeight - viewH;
    };
    const observer = new ResizeObserver(place);
    observer.observe(dock);
    if (phoneShell) observer.observe(phoneShell);
    if (header) observer.observe(header);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    place();
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [active, items]);

  return (
    <div ref={ref} id={id} role="listbox" aria-label="Suggestions" className={cn('composer-suggestions', phone && 'ph-suggest')}>
      {items.map((item, i) => {
        const name = `${item.name}${item.call ? '()' : ''}`;
        const usage = phone ? undefined : USAGE.get(item.name);
        return (
          <button
            key={item.name}
            type="button"
            role="option"
            id={`${id}-${i}`}
            tabIndex={-1}
            aria-selected={i === active}
            title={usage ?? name}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => accept(i)}
            style={{ minWidth: `min(100%, ${SUGGESTION_CELL_WIDTH}px)` }}
            className={cn('composer-option glass', phone && 'ph-glass ph-word', phone && i === active && 'ph-act-main')}
          >
            <span className="font-mono font-semibold">{name}</span>
            {usage && <span className="composer-usage">{usage}</span>}
          </button>
        );
      })}
    </div>
  );
}
