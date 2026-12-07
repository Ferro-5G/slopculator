# Statecharts

The interactive state machines in the web app, who writes to them, and the bad paths they guard against.

## 1. Slider range lock during a drag

Lives in [src/ui/slider.ts](../src/ui/slider.ts), [src/app/RowCard.tsx](../src/app/RowCard.tsx) (a line's slider) and [src/app/GraphPane.tsx](../src/app/GraphPane.tsx) (the quick sliders beside a full-screen graph).

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> held: pointer down or key down on the slider (range taken from the value now)
  held --> held: value changes (the line is rewritten; min, max and step stay as taken)
  held --> idle: value committed, or blur (the next render refits the range)
```

Writers:
- `wholeAwareRange(value, row.slider)` computes the automatic bounds from the current number.
- Each slider keeps the range it took in a ref and draws with it while held. Only the slider itself takes the lock: Play and the Min/Max/Step fields don't, and leaving one of those fields releases a stale lock so its edit shows.
- During Play the range is the one captured when Play was pressed (`playMetaRef` in [src/app/App.tsx](../src/app/App.tsx)).

Guarded bad paths:
- Refitting `min` or `max` during a drag moves the track under the pointer whenever the value crosses a `niceCeil` threshold (dragging `a = 1` past `5`).

## 2. Saving, other tabs, and undo

Lives in [src/app/App.tsx](../src/app/App.tsx), `useAutosave` in [src/app/hooks.ts](../src/app/hooks.ts), [src/app/store.ts](../src/app/store.ts) and [src/ui/undo.ts](../src/ui/undo.ts).

```mermaid
stateDiagram-v2
  [*] --> saved
  saved --> waiting: any change to the sheet (timer armed for SAVE_DELAY_MS)
  waiting --> waiting: another change (timer restarts)
  waiting --> saved: timer fires, pagehide, tab hidden, or the sheet's name is about to change (flush)
  saved --> adopting: storage event with another tab's sheet
  adopting --> saved: stop Play, leave the edit, clear undo, close the open dialog, take their sheet and its name
  waiting --> waiting: storage event ignored (this tab's change wins and overwrites theirs when it saves)
```

Writers:
- `useAutosave` writes the working sheet (`STORAGE_KEYS.document`) and, when the sheet has a name and has changed since it was opened or saved, the named sheet too. A slider drag or Play changes the sheet every frame, which is why the write waits for a pause.
- `change()` in `App.tsx` is the one way lines change: it pushes one `UndoStack` step holding the document before and after. Undo and redo restore only the parts the step changed (`withParts`), so undoing a line leaves a later switch of mode alone. New, Open, Import and loading an example go through it too, with the sheet's name restored on undo.
- `slide()` writes a slider's line from a drag or from Play, or both sliders of a point dragged on the graph. Every frame of one drag lands in a single step; pointer up closes the step, and `stopPlay` closes Play's.
- A figure drag keeps the document from before its first move (`figureDragBeforeRef`) and pushes one step when the figure reports the release.

Guarded bad paths:
- A sheet taken from another tab is not written back (`adoptedRef`), or the two tabs would trade it forever and clear each other's undo on every edit.
- The other tab's sheet name comes with its sheet. Without it this tab's next edit would be saved into the named sheet it had open before.
- A pending save is flushed before the sheet's name changes, so the last edit to sheet A is not written into sheet B.
- A toast's Undo is offered only while its step is the newest: steps restore whole parts of the document, so undoing an older one would discard what came after.

## 3. The phone's bottom sheet

Lives in [src/app/BottomSheet.tsx](../src/app/BottomSheet.tsx); `App.tsx` holds the stop it rests at.

```mermaid
stateDiagram-v2
  [*] --> half
  peek --> dragging: pointer down on the sheet's top
  half --> dragging: pointer down on the sheet's top
  full --> dragging: pointer down on the sheet's top
  dragging --> peek: released nearest peek, or flicked down from half
  dragging --> half: released nearest half, or flicked one stop toward it
  dragging --> full: released nearest full, or flicked up from half
  peek --> half: a line is opened for editing, the Sheet button, or a tap on the handle
  full --> peek: a tap on the handle
  half --> peek: the Map button
  half --> full: the keypad opens, or a tap on the handle
```

Guarded bad paths:
- A flick counts only if the finger was still moving at release. A fast move followed by a pause is a drag to where the finger stopped.
- At peek the sheet shows the composer alone, so reaching peek closes the keypad instead of leaving it cut off.
- The graph is told how much of the window the sheet covers (`SHEET_COVER`), from the window's current height, so curves stay clear of it after a rotation.
