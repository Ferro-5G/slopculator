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
  saved --> adopting: storage event for the shared working sheet while the tab is idle
  adopting --> saved: stop Play, clear undo, take their sheet and its name
  waiting --> waiting: storage event ignored (this tab's change wins and overwrites theirs when it saves)
```

Writers:
- `useAutosave` writes the working sheet (`STORAGE_KEYS.document`) and, when the sheet has a name and has changed since it was opened or saved, the named sheet too. A slider drag or Play changes the sheet every frame, which is why the write waits for a pause.
- Where Web Locks are available, the browser serializes changes to the saved library, history, and recent functions across tabs. Each writer leaves a checksum in a temporary lock until the queued writers finish. If the next tab still sees an older list, it waits for the storage event. After 1.5 seconds it reports a failed save and leaves the list alone.
- `change()` in `App.tsx` is the one way lines change: it pushes one `UndoStack` step holding the document before and after. Undo and redo restore only the parts the step changed (`withParts`), so undoing a line leaves a later switch of mode alone. New, Open, Import and loading an example go through it too, with the sheet's name restored on undo.
- `slide()` writes a slider's line from a drag or from Play, or both sliders of a point dragged on the graph. Every frame of one drag lands in a single step; pointer up closes the step, and `stopPlay` closes Play's.
- A figure drag keeps the document from before its first move (`figureDragBeforeRef`) and pushes one step when the figure reports the release.

Guarded bad paths:
- A sheet taken from another tab is not written back (`adoptedRef`), or the two tabs would trade it forever and clear each other's undo on every edit.
- The other tab's sheet name comes with its sheet. Without it this tab's next edit would be saved into the named sheet it had open before.
- Storage events refresh the library and history even during edits. A tab with an open dialog, a draft, or a different named sheet keeps its working sheet. A rename can still follow the same rows into the new title.
- Named autosave checks the current library before it writes. If another tab removed the name, the edited sheet stays open as untitled.
- A pending save is flushed before the sheet's name changes, so the last edit to sheet A is not written into sheet B.
- A toast's Undo is offered only while its step is the newest: steps restore whole parts of the document, so undoing an older one would discard what came after.

## 3. The phone's screen

A window narrower than 761 px gets the phone app's screen: the lines as pills on a canvas, over the composer and the keypad. `App.tsx` holds which line is picked and whether the graph is open; `ComposerDock.tsx` holds which keys are showing.

```mermaid
stateDiagram-v2
  [*] --> keys
  keys --> deck: a function tab (Math, Stats, Chance, Matrix, HVAC)
  deck --> keys: 123, or a function is picked on a touch screen
  keys --> keyboard: ABC
  deck --> keyboard: ABC
  keyboard --> keys: 123, a function tab's way back, or the keyboard's own Done
  state "a line is picked" as picked
  keys --> picked: a tap on a line
  picked --> keys: a tap on it again, or on open canvas
  picked --> editing: Edit
  editing --> keys: Done, Enter or Cancel
  state "graph over the screen" as graph
  keys --> graph: a tap on the graph's block
  graph --> keys: Done
```

Guarded bad paths:
- The composer is `inputmode="none"` on a touch screen, so a tap on it never raises the phone's keyboard over the keys; only ABC does.
- With the phone's keyboard up, the screen ends where the keyboard begins (`useKeyboardInset`), since iOS lays its keyboard over the page.
- A line just entered or opened scrolls itself into view (`revealRow`), clear of the header and the keys.
- A function tab's tiles take exactly the number pad's height, so choosing a tab moves nothing above it.
- The graph's block on the canvas takes no touches of its own, so a finger that lands on it still scrolls the canvas.
