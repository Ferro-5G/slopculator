# Feature map

Every user-facing feature of the web app, how a person reaches it, and what proves it works. Use this vocabulary when writing tests, bug reports, or verification scripts. Controls are named by their accessible role and label, which is how `scripts/e2e.mjs` finds them.

## Sheet and composer

- **Composer** (combobox `Math expression`, `src/app/ComposerDock.tsx`). The one input, under the sheet. Typing mirrors typeset math above the field (`src/ui/composerline.ts`) and shows the answer before the line is committed. `Enter` commits the line; `Tab` takes a completion; `↑` on an empty composer opens the last line. Proof: `window.slopculator.lines()` includes the expression and its result.
- **Lines** (`src/app/RowCard.tsx`). Each line is a card with its typeset math and its answer. Clicking a card opens the line in the composer for editing. `Copy answer`, `Toggle steps` and `Delete line` are buttons on the card, and a line that plots starts with a `Hide from graph` / `Show on graph` switch in its curve's color. Proof: editing a line and pressing `Enter` changes that line's text in `lines()` without adding one.
- **Mistake fixes** (`src/engine/diagnostics.ts`, `src/ui/errortext.ts`). A line with an error shows what went wrong and, where there is one, a button that rewrites the line (`normcdf` to `normalcdf`). A line that works but likely means something else (`bill + tip` with `tip = 18%`, or `5 x 3`) gets a note and its rewrite from `src/engine/rewrites.ts`. Proof: clicking the fix rewrites the line and clears the error.
- **Steps** (`src/ui/unfold.ts`). `Toggle steps` expands a line into its intermediate values via `parseSpanned` and `evaluateParts`. Proof: opening Steps renders each sub-expression and its value without changing the line's answer.
- **Tables and regressions** (menu `Sheet actions` -> `Add Data Table`, or `y1 ~ m x1 + b`). Use **Paste Table** or **Import CSV or TSV…** to add data. Paste directly into a cell to fill a range. **Line options** offers linear, quadratic and exponential fits of the first two columns. Columns feed regressions (`src/engine/regress.ts`, `src/engine/fit.ts`) and plot as points. A column headed by a formula is read-only and shows the engine's values, with column sums, E(X) and column errors under the table. Proof: the table's columns evaluate and the regression line reports its fitted parameters.
- **Reads** (`sheetWires` in `src/ui/canvas.ts`). A line that uses another line's name shows a chip for each name it reads.
- **First-run example** (`loadInitialDoc` in `src/app/store.ts`). A fresh profile opens on a bill, a tip, a total and a share (`WELCOME` in `src/ui/starters.ts`) with `Plot a curve` and `Clear example` buttons (`slopculator:first-run` suppresses it once seen). All of it fits a 390 × 844 phone and a laptop without scrolling. `Plot a curve` puts `CURVE_EXAMPLE` in its place and keeps your own lines, as one undo step. Proof: clearing storage and loading shows the example without touching saved sheets, and moving `Value for bill` changes `total` and `each`.

## Layout

- **Wide windows** (at least 761 px). The sheet is centered until a line plots, then floats at the left over a full-window graph. The top bar's layout button cycles sheet over graph, graph alone, and sheet alone. Proof: every line and the graph's view survive a cycle.
- **Phones** (the `.ph` screen in `src/app/App.tsx`, `PhoneColumn` in `src/app/SheetRows.tsx`, the phone dock in `src/app/ComposerDock.tsx`). The phone app's screen: lines as pills on a canvas with wires, the graph as a block that opens whole on a tap, the composer, one row of tabs, and the keypad, which is always up. The phone's own keyboard waits for `ABC`. Proof: a line just entered is on the canvas clear of the header and keys, the graph block opens and `Done` closes it, and the page never scrolls sideways.

## Graphing, figures, and sliders

- **3D Graph** (sheet menu, or **Show in 3D** on a line). Enter `z = (x^2 - y^2) / 5`, `z = (x + y) / 3` and `(8, 3, 4)`. In **Plots**, select **Line 2**, **Line 3**, **Helix** and **Vector**. Both surfaces should intersect. Hiding **Line 3** brings x back from 8 to 5. Drag to rotate and use **Reset view** to return home.
- **Ranges** in **3D Graph**. Set **x min** to −3 and **t max** to 180 in degrees or `pi` in radians. **Apply** redraws the selected plots. An inverted range marks the invalid field and keeps the last graph. **Cancel** discards the draft. Choose **Add Helix to sheet** to keep that example. See `test/graph3d.test.ts`, `test/viewer3d.test.ts` and the `3D Graph` checks in `scripts/e2e.mjs`.

- **Graph** (region `2D Graph`, `src/app/GraphPane.tsx`, `src/app/graph.ts`). Draws curves (`y = x`), implicit relations (`x^2 + y^2 = 25`), regions (`y > x^2 - 4`), points, vectors and distributions. Wheel or pinch zooms, drag pans, `Shift`+drag zooms to a box, and a readout follows a hovered or pressed curve and snaps to its marks (`findTraceTarget` in `src/ui/pois.ts`). Buttons: `Zoom in`, `Zoom out`, `Fit curves`, `Reset view`, `Copy PNG`, `Download PNG`; a phone has `Fit curves` and `Reset view`, with the two PNG actions in the `Sheet actions` menu. When nothing plotted shows and a fit would help, a worded `Fit curves` button appears on the plot (`offersFit` in `src/ui/plotmodel.ts`), decided only once the graph is at rest: not during a pan, a zoom or Play. Proof: `window.slopculator.graph.view()`, `graph.names()`, and `graph.png()`.
- **Sliders** (`a = 2`, `r = 6.5%`; slider `Value for a`). The range comes from `wholeAwareRange` (`src/ui/slider.ts`), starts at 0 for a positive number, and is held from the start of a drag to its release. `Play a` sweeps the value between the ends it had when pressed, at 0.5x, 1x or 2x, until Pause, a drag, an edit, undo, a sheet switch, or a hidden tab. A drag or a run of Play is one undo step. A percent's slider moves the number before the `%` (`withPercentSliders`). Proof: dragging past the midpoint updates dependent lines without moving `min` or `max` until release, and one undo restores the value from before.
- **Draggable numbers** (`src/ui/scrub.ts`, `src/app/useNumberDrag.ts`). Any number typed as plain digits on a finished line changes as it's dragged, 6 px to a step, or with the arrow keys while the line is focused. A phone drags the numbers of the picked line. Answers that moved show by how much (`lineDeltas` in `src/ui/wiretags.ts`) until a moment after. A drag is one undo step. Proof: `test/scrub.test.ts`, and the `dragging a number`, `arrow keys pick a number` and `a finger drags a number` checks in `scripts/e2e.mjs`.
- **Draggable points** (`draggablePoints` and `draggedLines` in `src/ui/plotmodel.ts`). A point written from two sliders, like `(h, k)`, is ringed on the graph and can be dragged; the drag writes both sliders on their own stops and is one undo step. Proof: the `a point built from two sliders` check in `scripts/e2e.mjs`.
- **Figures and psychrometrics** (`src/app/Figures.tsx`, `src/ui/figures.ts`, `src/ui/psych.ts`). `unitcircle`, `tangent`, `riemann`, `normalcdf`, 2x2 matrices, histograms, scatter plots and moist-air states draw as figures with handles. Proof: dragging a handle (or nudging it with the arrow keys) rewrites the source line and updates the lines that read it.

## Keypad, Find, and Modes

- **Keypad** (`Show keypad`, `Ctrl+Alt+Shift+K`; `src/ui/keypad.ts`, `src/ui/thumbindex.ts`). The number pad, and five tabs of function tiles: Math, Stats, Chance, Matrix, HVAC. Proof: pressing a key inserts its template at the caret, and `test/keypad.test.ts` + `test/thumbindex.test.ts` pass.
- **Find** (`Ctrl+K`, `src/ui/search.ts`). Searches the built-in functions by name or description, the app's commands (its menus, Undo, Redo, Keypad, Show Steps and Modes, with the everyday words in `COMMAND_WORDS`), and the example sheets. Proof: typing a query filters the list, and `Enter` inserts the selected function, runs the selected command or opens the selected example.
- **Modes** (button `Modes`). The calculation modes come from the list every front end shares (`src/ui/modes.ts`): angle unit, Decimal or Exact answers, Population or Sample, Adding a percent, Percent probabilities, Complex numbers and Line letters, each with its `Ctrl+Alt` letter, plus Decimal places; then the theme (`System` / `Light` / `Dark`), accent, Pure Black, High Contrast and Motion (`Full` / `Reduced` / `Off`). Proof: changing a mode updates `window.slopculator.settings()` and recomputes the affected lines.

## Persistence, sharing, and multi-tab safety

- **Saved sheets** (the sheet's name in the top bar, `Ctrl+S`, `Ctrl+Alt+O`). The working sheet saves itself. `Save Sheet…` gives it a name, after which edits save into that named sheet too. Sheets lists the saved sheets, the examples and the sheet's variables. Proof: saving, editing, reloading, and reopening restores the lines and modes.
- **History** (`Ctrl+Alt+Y`). Every committed line with its full-precision answer, searchable, kept across clears and reloads. Proof: a committed line appears there and inserts back into the composer.
- **Export and import** (menu `Sheet actions`). `Export JSON`, `Import JSON…` and `Copy Sheet as Text` (`sheetAsText` in `src/ui/document.ts`).
- **URL fragment links** (`index.html#q=...`, [page-api.md](page-api.md)). Appends up to 50 lines from `#q=` as one undoable step, then clears the hash so a reload doesn't add them again. Proof: opening with `#q=2+2` appends `2+2` and leaves no `#q=` in the address.
- **Undo and redo** (`Ctrl+Z`, `Ctrl+Shift+Z`, the top bar; `src/ui/undo.ts`). Adding, editing, deleting and clearing lines, fixes, number drags, slider drags, point drags, figure drags, and opening, importing or starting a sheet are steps. Changing a mode or the theme is not. Proof: the `undo and redo` checks in `scripts/e2e.mjs`.
- **Two tabs** ([statecharts.md](statecharts.md)). Tabs with the same sheet open follow each other, and a half-typed line stays in the composer. A different sheet in another tab changes nothing here. Proof: the `another tab` and `a half-typed line in one tab` checks in `scripts/e2e.mjs`.


## Driving the built web app from the terminal

Build once with `npm run build`, then use `scripts/app-cli.mjs` instead of writing throwaway Playwright snippets:

```sh
node scripts/app-cli.mjs doctor
node scripts/app-cli.mjs eval "sin(30) + 1/2"
node scripts/app-cli.mjs state --seed "a = 2" --seed "y = a x"
node scripts/app-cli.mjs run --type "1/3 + 1/6" --press Enter --shot .shots/check.png
```

Add `--phone` for a 390 x 844 touch screen and `--dark` for the dark color scheme. The scripts look for Chrome; set `BROWSER=msedge` to use Edge. If the machine's graphics driver has hung, `BROWSER_ANGLE=swiftshader` draws on the processor.
