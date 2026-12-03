# Statecharts

Interactive state machines in Slopculator, their writers, and the bad paths they guard against.

## 1. Sheet scroll

The sheet scrolls freely and has no states of its own. `revealRow` in [src/app/listscroll.ts](../src/app/listscroll.ts) scrolls just far enough to show a line whole, clear of the bars that float over the list on a phone (the list's `scroll-padding`).

## 2. Slider range lock during drag

Lives in [src/ui/slider.ts](../src/ui/slider.ts), [src/app/lineoutput.ts](../src/app/lineoutput.ts), and [src/app/graphpane.ts](../src/app/graphpane.ts).

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> dragging: focus / pointerdown on range input
  dragging --> dragging: input (value rewrites line; min, max, step stay locked)
  dragging --> idle: change / blur (endDragOnRelease finishes undo drag, next render refits wholeAwareRange)
```

Writers:
- `wholeAwareRange(value, row.slider)` computes automatic bounds from the current number.
- `syncSlider` ([src/app/lineoutput.ts](../src/app/lineoutput.ts)) and `syncGraphSliders` ([src/app/graphpane.ts](../src/app/graphpane.ts)) both skip `fitRange` while `document.activeElement === range`, updating only `--p` track fill and value readout until release. During playback (`src/app/sliderplay.ts`) they fit to the range Play captured instead, focused or not.
- `endDragOnRelease` batches drag edits into one `UndoStack` entry via `valueDrag` ([src/ui/undo.ts](../src/ui/undo.ts)).

Guarded bad paths:
- Updating `range.min` or `range.max` during an active drag makes the thumb jump under the pointer whenever the value crosses a `niceCeil` threshold (for example dragging `a = 1` past `5`).

## 3. Two-tab storage sync, debounced saves, and undo

Lives in [src/app/sheet.ts](../src/app/sheet.ts), [src/app/file.ts](../src/app/file.ts), [src/app/edits.ts](../src/app/edits.ts), and [src/ui/undo.ts](../src/ui/undo.ts).

```mermaid
stateDiagram-v2
  [*] --> synced
  synced --> dirty: local edit (saveSoon armed)
  dirty --> synced: SAVE_DELAY_MS / pagehide / visibilitychange hidden (writes KEYS.document + named sheet)
  synced --> adopting: storage event or window focus with newer storedText / storedName
  adopting --> synced: close open dialogs, dragEnds, hideToast, undos.clear, rebuildRows, recompute
  dirty --> dirty: storage event ignored while saveSoon.pending (local edit wins)
```

Writers:
- `saveSoon` debounces writes to `localStorage` and flushes immediately on `pagehide` and `visibilitychange` (hidden) so mobile browsers cannot drop the last edit on backgrounding.
- `followOtherTab` runs on `storage` and `focus`, taking the newer sheet only when `saveSoon.pending()` is false.
- `UndoStack` (`UNDO_DEPTH = 50`) coalesces typing bursts within 1,000 ms on the same row and clears completely when another tab replaces the sheet.

Guarded bad paths:
- An open `<dialog>` (Rename, History, Save) references the pre-sync sheet; `followOtherTab` closes every `dialog[open]` with `'cancel'` before replacing `doc`.
- `applyingUndo` guards `recordTyping` so programmatic undo/redo writes never push recursive typing steps.

## 4. Presence and motion policy

Lives in [src/ui/presence.ts](../src/ui/presence.ts) and [src/app/motion.ts](../src/app/motion.ts). Exposed as `data-presence` on managed surfaces.

```mermaid
stateDiagram-v2
  [*] --> closed
  closed --> opening: show (animate)
  closed --> open: show (instant)
  opening --> open: animations finish (matching generation)
  opening --> closing: hide (animate, increments generation)
  opening --> closed: hide (instant)
  open --> closing: hide (animate)
  open --> closed: hide (instant)
  closing --> closed: animations finish (matching generation)
  closing --> opening: show (animate, increments generation)
  closing --> open: show (instant)
```

Guarded bad paths:
- Every transition increments `generation`. Stale `requestAnimationFrame` callbacks and resolved Web Animation promises from older generations are ignored.
- Modal sheets keep background `inert` until `phase === 'closed'`, never releasing background interaction mid-close.
- Changing motion policy to Reduced or Off calls `settleMotions()`, which settles active presence transitions, scroll glides, and graph coasts immediately.
