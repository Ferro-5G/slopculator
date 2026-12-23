# Architecture

Slopculator is one zero-dependency TypeScript engine shared across front ends. `src/ui/` holds platform-independent UI logic (no DOM or Node globals), including rules shared with the phone apps, which aren't in the public repository yet.

```
src/engine/        lexer -> parser -> compiled closures -> values, plus exact math
src/ui/            shared UI logic with no DOM: keypad, typesetting, search, figures, undo, storage formats
src/app/           the web app: React components over the two layers above
src/main.tsx       loads the fonts and the stylesheet and mounts src/app/App.tsx
test/              vitest unit tests; scripts/e2e.mjs runs the built app in Chrome
```

## Engine pipeline

1. **`lexer.ts`** tokenizes input. Lines containing a backslash pass through `latex.ts` first to normalize copied LaTeX (`\frac{1}{2}`, `\left(`, `x_{1}`). It also normalizes symbols (`×`, `÷`, `−`, `≤`), superscripts (`x²`), and Greek names (`mu`, `pi`), and finds the numbers that take more than digits: `3,400`, `1 000 000`, and mixed numbers such as `2 1/4`.
2. **`parser.ts`** is a Pratt parser supporting implicit multiplication (`2x`, `a(b + c)`), postfix `!`, `%`, `°`, `|x|`, `log_b(x)`, `sin^2(x)`, points, lists `{...}`, matrices `[[...]]`, vectors `⟨...⟩`, piecewise expressions, and chained relations.
3. **`evaluator.ts`** compiles ASTs to JS closures once so graph sampling never walks the tree. Name lookup order: locals, sheet variables, constants, built-ins, then single-letter splitting (`nt` -> `n*t`). Unknown names trigger a "Did you mean" suggestion.
4. **`builtins.ts`, `more.ts`, `compat.ts`** define all built-in functions plus Desmos/TI compatibility forms (`total`, `nDeriv`, `L[2]`, `[1...10]`, `normaldist(0, 1).cdf(1)`).
5. **`values.ts`** defines value types (number, complex, list, point, vector, matrix, distributions, polygon, record, text) and broadcasting arithmetic.
6. **`numeric.ts`** implements special functions: erf/erfc, inverse normal (Acklam + Halley refinement), incomplete gamma/beta, and log-space binomial terms.
7. **`document.ts`** evaluates sheets in dependency order with cycle detection, runs regressions through `regress.ts` and `fit.ts` (QR for linear models, Levenberg-Marquardt for nonlinear), and classifies lines into values, sliders, graphs, distributions, or tables.
8. **`hvac.ts` and `refrigerants-data.ts`** hold moist-air, load, duct, and refrigerant functions. `scripts/build-hvac-data.py` generates the refrigerant tables and `test/hvac-vectors.json` from CoolProp and PsychroLib.
9. **`format.ts`** formats numbers (12 significant digits), exact forms (`3/8`, `√3/2`, `π/6`), percents, and plain copyable text.

### Exact arithmetic

Graphs and built-ins run on IEEE doubles, then exact math upgrades displayed results when supported:

1. **`real.ts`** implements BigInt ball arithmetic (`m*2^e` with an error radius `r*2^e`) for basic ops, roots, integer powers, exp, ln, trig, `atan`, `π`, and `ln 2`.
2. **`exact.ts`** represents numbers as exact BigInt rationals, rational multiples of `π`, or balls, keeping arithmetic exact (`0.1 + 0.2 = 3/10`, `sin(30°) = 1/2`) and printing only proven decimal digits.
3. **`precise.ts`** evaluates supported AST nodes using the same name resolution as `compile()`. If a ball is too wide, it retries at 128, 320, 800, 2000, and 4096 bits.
4. **`document.ts`** runs exact math after float evaluation succeeds (or on large factorials/`nCr`), stores the exact value on `RowResult.precise`, and updates the float `value` to the nearest double.

Guardrails keep typing responsive: rationals stop at 65,472 bits (staying under Hermes's 65,536-bit mobile limit), loops stop at 20,000 terms, and exact evaluation times out at 40 ms (the unit tests widen that, so a busy machine can't change their answers: `test/setup.ts`). Results are memoized by expression and dependency fingerprint.

## Adding a function

1. Add `def('name', { min, max, usage, fn })` in `src/engine/builtins.ts` (or `more.ts`) using the arg helpers (`num`, `nums`, `whole`, `prob`, `pos`) and `fail('plain sentence')`.
2. Set `prob: true` on probability functions so Percent display applies.
3. Add tests in `test/`.
4. To expose it on the keypad and in Find (`Ctrl+K`), add a key in `src/ui/keypad.ts` and place it on a tab page in `src/ui/thumbindex.ts`. `test/keypad.test.ts` and `test/thumbindex.test.ts` enforce coverage and bank rules.

## Web app and shared UI

The web app is one React tree. `src/app/App.tsx` owns the sheet (its lines, modes and look), evaluates it with the engine on every change, and hands the results down. Nothing below it keeps a copy of the sheet.

| File | What it is |
| --- | --- |
| `App.tsx` | The shell: state, undo, saving, keyboard shortcuts, and which of the three layouts is showing |
| `SheetRows.tsx`, `RowCard.tsx` | The sheet's contents: one card per line, with its answer, slider, steps, table or figure |
| `ComposerDock.tsx`, `MathView.tsx` | The input line with its typeset mirror, completions and keypad |
| `GraphPane.tsx`, `graph.ts` | The plot: a React wrapper over the canvas renderer |
| `Figures.tsx` | Interactive SVG figures and the psychrometric chart |
| `Overlays.tsx` | The dialogs: Find, Modes, History, Sheets, Save, Privacy |
| `store.ts` | Reading and writing `localStorage`, and the document's shape (`WebDoc`) |
| `pageapi.ts` | `window.slopculator`, for scripts ([page-api.md](page-api.md)) |
| `ui.tsx`, `app.css` | The small component kit (button, menu, modal, slider) and the stylesheet |

- **Layouts.** A window at least 761 px wide shows the sheet centered until a line plots, then floating over a full-window graph; a button in the top bar cycles sheet, both and graph. Narrower, the window gets the phone app's screen: the lines as pills on a canvas with wires between them, the graph as a block under the last line it draws, and the composer and keypad under the canvas. Its colours come from the shared palette (`paletteFor` in `src/ui/palettes.ts`), set as `--ph-*` on the screen.
- **Evaluation.** `App.tsx` drops empty lines (`filledRows`), calls `evaluateDocument`, and derives everything else from the results in `useMemo`s: line names, which lines read which (`sheetWires`), completions, and what the graph draws.
- **Figures and psychrometrics (`src/ui/figures.ts`, `readouts.ts`, `psych.ts`, `blockcontrols.ts`, `src/app/Figures.tsx`).** `unitcircle`, `tangent`, `riemann`, `normalcdf`, 2x2 matrices, histograms, scatter plots and the psychrometric chart are drawn as SVG from scenes the shared code builds. Dragging a handle rewrites the line, or the lines its values come from.
- **Graph (`src/app/graph.ts`).** Samples curves per pixel, uses marching squares for implicit curves, uses coarser cells while panning/zooming (sharpening 150 ms after rest), and caches markers per view.
- [3D scenes](#3d-scenes) carry the selected plots and their shared axes to each renderer.
- **Undo, saving and other tabs.** See [statecharts.md](statecharts.md).
- **Shared with the phone app.** Much of `src/ui` is used only by the phone app, which isn't in the public repository yet: the node canvas, wire tags, the keypad's builders and the motion smoother among them. The web app reaches about 35 of its modules.

### 3D scenes

`src/ui/viewer3d.ts` owns visibility, committed sampling ranges and a separate draft. Applying the draft validates all six endpoints together. Closing the viewer drops this state. The sheet changes only when the user adds an example.

`plotChoices` in `src/ui/graph3d.ts` pairs each spatial result with a stable ID, label and color. `buildScene(choices, visible, ranges, deg)` samples visible items in world coordinates, fits one box around them and normalizes every layer with the same transform. Each item caches its most recent samples. A surface depends on x and y, a curve on t. Changing the camera does no sampling.

`Scene3D` in `src/ui/scene3d.ts` is a versioned JSON value. A renderer can draw it without a calculator, a DOM or a specific graphics library.

| Version 1 field | Meaning |
| --- | --- |
| `angleUnit`, `ranges` | `deg` or `rad` and the x, y and t intervals used for sampling |
| `bounds` | The fitted world intervals for x, y and z. A point outside a surface's domain expands the box. |
| `layers` | One entry per visible plot, including its ID, label, expression, type, color and indexed geometry |
| `grid`, `axes` | Guide segments, axis names and label positions in the same z-up coordinates as the layers |

Each vertex is an `[x, y, z]` triple. On each axis, −1 and +1 map to the lower and upper bounds. To recover a world coordinate, use `sliderPosition((u + 1) / 2, ...bounds.x)` for x and likewise for y and z. A layer's indices refer to its own vertices. Surface faces have four corners, a fill color and a grid cell shared across layers. Split corners `012` and `023` for triangles. Missing faces and segments are gaps. A point uses its only vertex. A vector runs from vertex 0 to vertex 1.

`cameraFrame` gives the orthographic basis and scale. `projectScene` projects the guides and paths and tests their depth against the mesh. `surfaceOrder.ts` splits crossing faces once per scene for software rendering. The web viewer loads the bundled three.js renderer on the first surface and keeps one context until the viewer closes. If WebGL is unavailable or lost, Canvas draws the projected faces.

### Performance

Re-evaluating the whole sheet stays around 60 µs for the 25-line benchmark (`test/perf.bench.ts`) because unchanged work is cached:

- `parse` and `lineWarnings` memoize by line text (`engine/memo.ts`); immutable ASTs cache fingerprints in `WeakMap`s.
- Graph items reuse previous compiled functions and sampled curves when their dependency fingerprint hasn't changed (`sameGraphItem`).
- During graph sampling, `fail()` throws a shared quiet error to avoid allocating stack traces on undefined regions like `ln(x)` for `x <= 0`.
- Expressions touching `ans` skip cross-line caching since `ans` depends on line position (`test/reuse.test.ts`).

To benchmark locally:

```sh
npx vite build --ssr test/perf.bench.ts --outDir node_modules/.perf --logLevel error && node node_modules/.perf/perf.bench.js
```

## Stack and checks

TypeScript throughout. The engine and `src/ui` have no dependencies. The web app is React 19 with [Base UI](https://base-ui.com) for menus, dialogs, sliders and switches, Tailwind 4 for styling and lucide for icons. Vite 8 builds it into one self-contained `dist/index.html`; [tsc-rs](https://github.com/pingdotgg/ts-rust) typechecks and vitest runs the tests.

```sh
npm test            # unit tests
npm run verify      # lint, test, build (which typechecks), then the browser checks
```
