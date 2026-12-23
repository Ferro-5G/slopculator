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

## 2. Dragging a number in a line

Lives in [src/app/useNumberDrag.ts](../src/app/useNumberDrag.ts). The arithmetic is in [src/ui/scrub.ts](../src/ui/scrub.ts), and the document side is `slide` in [src/app/App.tsx](../src/app/App.tsx).

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> pressed: pointer down on a number, or a finger within 22 px of one
  pressed --> idle: pointer up (a click, which opens the line), or a move with no button held (it was let go outside the line)
  pressed --> idle: the line's menu opens on a hold
  pressed --> dragging: 4 px across, or 10 for a finger, which must also be going more across than up or down
  dragging --> dragging: 6 px to a step (the line is rewritten), or Enter or Space (ignored)
  dragging --> idle: something else rewrote the line (its change stands)
  dragging --> idle: pointer up (what it did is one undo step, or none if the line is as it was)
  dragging --> idle: Escape, or the browser takes the finger to scroll (the line and the undo step are taken back)
  idle --> picked: Left or Right with the line focused
  picked --> picked: Left or Right (another number), Up or Down (change it)
  picked --> idle: Escape, blur, or pointer down
```

Guarded bad paths:
- The step is chosen when the drag starts and holds until it ends. Choosing it again on the way would make 999 → 1000 → 1010.
- Letting go of a drag is also a click on the line, which would open it. `wasDrag` swallows that one click.
- A hold and a drag both start from a press, so the menu asks `menuMayOpen` before it opens, and a press it opens on can no longer become a drag.
- `touch-action: pan-y` has to be on the formula too: it scrolls sideways itself, and the browser would take the finger for that.
- A run of arrow keys goes on from the number as it left it, unless something else has rewritten the line since. What is picked is a place in the line, so after an Undo the number read out is the one there now.
- Every step reads the line it would leave, and the number stops before one where anything else would change: `1 99/100` can't become `1 100/100`, which is 1100/100. A number that has to stay whole, like the 2 of `2 1/4`, moves by whole steps even with Alt.
- A drag starts its own undo step. A slider's arrow keys leave theirs open, and Escape would otherwise take that back too.
- A line with an error keeps its numbers, since a drag to 0 can be what divided by zero.

## 3. Saving, other tabs, and undo

Lives in [src/app/App.tsx](../src/app/App.tsx), `useAutosave` in [src/app/hooks.ts](../src/app/hooks.ts), [src/app/store.ts](../src/app/store.ts) and [src/ui/undo.ts](../src/ui/undo.ts).

```mermaid
stateDiagram-v2
  [*] --> saved
  saved --> waiting: any change to the sheet (timer armed for SAVE_DELAY_MS)
  waiting --> waiting: another change (timer restarts)
  waiting --> saved: timer fires, pagehide, tab hidden, or the sheet's name is about to change (flush)
  saved --> adopting: storage event with the sheet that is open here
  adopting --> saved: stop Play, clear undo, take their sheet and its name
  waiting --> waiting: storage event ignored (this tab's change wins and overwrites theirs when it saves)
  saved --> apart: storage event with a different sheet (isSameSheet says no)
  apart --> saved: any change here, or pagehide (owe), saves this tab's sheet again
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
- Storage events refresh the library and history even during edits. A rename can follow the same rows into the new title.
- Tabs share one place in storage for the working sheet, so another tab's save can be of a different sheet. A tab follows only its own: the same name, or an unnamed sheet with lines in common (`isSameSheet` in `store.ts`). Otherwise it keeps its lines, and saves them again when the page closes so that a reload doesn't open the other tab's sheet.
- A half-typed line stays in the composer while the sheet under it is replaced. A tab that kept its old sheet for the draft would write over the other tab's lines on Enter. If the line being changed is gone, the draft becomes a new line.
- Named autosave checks the current library before it writes. If another tab removed the name, the edited sheet stays open as untitled.
- A pending save is flushed before the sheet's name changes, so the last edit to sheet A is not written into sheet B.
- A toast's Undo is offered only while its step is the newest: steps restore whole parts of the document, so undoing an older one would discard what came after.

## 4. The phone's screen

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
