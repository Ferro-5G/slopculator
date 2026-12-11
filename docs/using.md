# Using Slopculator

Everything below works on desktop and phones except where noted. See [Functions](functions.md) for the full function list and [Guide](guide.md) for worked examples.

## Typing and the sheet

Type an expression in the composer at the bottom and press Enter. The answer shows as you type, before you send the line.

- Each line you send becomes a card on the sheet, with its answer at the right. Click a card to open the line in the composer, change it, and press Enter. Esc leaves it as it was.
- On desktop the sheet sits in the middle of the window until a line plots. Then the graph takes the whole window and the sheet floats over its left side. The layout button in the top bar switches between the two together, the graph alone, and the sheet alone.
- On phones and narrow windows (`<= 760 px`) the graph fills the screen and the sheet rides over it. See [Phone and narrow windows](#phone-and-narrow-windows).
- `a = 3` defines a variable with a slider. `f(x) = x^2` defines a reusable function and plots it.
- `ans` refers to the line above. With **Line Letters** on (Modes), line 1 is `A`, line 2 is `B`, and so on.
- Anything with `x` plots automatically: `y = 2x + 1`, `x = 3`, `x^2 + y^2 = 16`, `y > x^2`.
- A line that uses another line's name shows which names it reads.
- Start a line with `#` to add a heading.
- `y1 ~ m x1 + b` fits a regression to lists `x1` and `y1`, plots the curve, and defines `m` and `b`. For a table with `x` and `y` columns, write `y ~ mx + b`. **Add Data Table** is in the `⋯` menu. A column headed by a formula, like `x1^2`, fills itself in from the first column.
- Lines copied from Desmos or written in TI syntax mostly work as-is (see [functions.md](functions.md#other-calculator-syntax)).

Write math naturally: `2x`, `3(4 + 5)`, `sin 30`, `√16`, `|x|`, `5!`, and `x²` all parse as written.

## Typing hints and fixes

- Typing a function name shows completions; press Tab to accept the first, or click one.
- On an empty composer, `↑` opens the last line.
- When a line can't be answered, its card says why, and offers a fix where there is one:

| You type | What happens |
| --- | --- |
| `normcdf(1)` | Offers `normalcdf` (only close spellings match) |
| `tax * 2` | Tells you `tax` is undefined and shows how to define it |
| `1,250` | Offers `1250` |
| `5 mi to km` | Evaluates as `convert(5, "mi", "km")` (`72 F to C` and `5 mi in km` work too) |
| `0 psig to kPaa` | Returns 101.325 kPa absolute at standard atmospheric pressure. Use psig/psia or kPag/kPaa to specify both references. Plain psi and kPa scale the reading without changing its reference. |
| `5 ft + 3 in` | Offers `5 + convert(3, "in", "ft")` |
| `3 m + 2 s` | Reports that length and time cannot be added |
| `percentile(0.95)` | Offers `invNorm(0.95)` for a normal percentile (`percentile(list, p)` is for lists) |

`1/2x` parses as `1/(2x)`, like Desmos; write `1/2*x` for `(1/2)x`. `2 3` is `2 × 3`, and `1 000 000` reads as a million.

## Percents

`80 + 15%` is `92` (adds 15% of 80) and `80 − 15%` is `68`. Chains run left to right (`80 + 15% + 10% = 101.2`). Multiplication and division treat `%` as `/ 100` (`80 × 15% = 12`).

To make `%` always mean `/ 100` (`80 + 15% = 80.15`), set **Adding a Percent** to **As a number** in Modes. Each sheet saves its own choice.

## Answers

- The copy button on a card copies an expression you can paste into the composer. For a report, it copies the calculation or the variable that holds it.
- **Answers** (in Modes) switches between **Decimal** and **Exact** (`3/8`, `√3/2`, `π/6`).
- **Decimal Places** sets how many places answers show (Auto, or 0 through 15). Copy keeps the underlying value.
- **Percent Probabilities** displays probabilities as percentages.
- A whole number shows every digit however large it is: `2^64` is `18446744073709551616`.
- The steps button on a card shows the line worked through piece by piece.

## Sheets, undo, and history

Work saves automatically in your browser. Click the sheet's name in the top bar for **Sheets & Examples**. Once you name a sheet with **Save Sheet…** or `Ctrl+S`, edits save to that sheet. Open the `⋯` menu to copy the sheet as text, export or import JSON, or print and save as PDF.

Use **Copy Expression Link** to share up to 50 lines of source. Opening the link adds the expressions to the recipient's sheet and uses their calculation modes. Use **Export JSON** to keep tables, modes, slider ranges, and hidden plots. For a single table, use its **Export table as CSV** button. CSV includes the typed cells and the results of computed columns.

- **Undo / Redo** (`Ctrl+Z` / `Ctrl+Shift+Z`, or the arrows in the top bar) covers new lines, edits, deletes, fixes, slider, point and figure drags, clears, and opening or starting another sheet. Clearing a sheet also shows an Undo button for ten seconds. While you are typing in a field, `Ctrl+Z` undoes the typing.
- **History** (`Ctrl+Alt+Y`) keeps every finished calculation with full precision across clears and reloads.

## Find and the keypad

Press `Ctrl+K` (`⌘K` on Mac) or click the magnifier to search functions by name or what they do (like "percentile", "area between", or "miles to km"), or to load an example.

The grid button beside the composer opens the keypad: the number pad, and five tabs of functions, **Math**, **Stats**, **Chance**, **Matrix**, and **HVAC**. Pick **123** to get the number pad back. **AC** clears the sheet. On a phone the keypad is already up; see below.

## Graphing

- The colored dot at the start of a plotted line takes its curve off the graph and puts it back.
- Drag to pan, scroll or pinch to zoom, Shift+drag to box-zoom, and hover to trace.
- Zeros, extrema, y-intercepts, and intersections show dots; hover to snap and click to pin coordinates.
- Dragging a slider updates curves and answers live. Whole-number sliders step by 1 from 0 to twice their value; a slider's card has its own minimum, maximum and step if you want others. The play button sweeps the value back and forth.
- A point written from two sliders, like `(h, k)`, has a ring around it on the graph. Drag it and both sliders follow.
- The buttons at the bottom right zoom, fit the curves, reset the view, and copy or download the graph as a PNG. A phone shows fit and reset there, and has **Copy Graph as PNG** and **Download Graph as PNG** in the `⋯` menu.
- The graph opens with square axes. **Fit curves** and a box zoom let the two axes scale separately; **Reset view** squares them again.
- `unitcircle`, `tangent`, `riemann`, `normalcdf`, a 2 × 2 matrix, and moist-air states draw as figures on their cards. Drag a figure's handles, or move them with the arrow keys, and the line follows.

## Phone and narrow windows

At `760 px` and below the app looks and works like the phone app: your lines on a canvas, with the composer and the keypad under it.

- A phone types with the app's own keypad, which is always up. Tap **ABC** for the phone's keyboard, to type a name like `r = 4`, and **123** to come back.
- Each line is a pill. A line that reads another steps right, with a wire dropping into it from the line it reads.
- Tap a line to pick it: **Edit**, **Copy** and **Delete** hang under it (and **Steps**, or **Hide**, where they apply). Tap it again to let go.
- The graph is a block under the last line it draws. Tap it to open the graph over the whole screen, where it pans and zooms; **Done** closes it.
- The top bar has the mark (your sheets and the examples), **Deg / Rad**, **Modes**, Find, **File** (save, undo and redo, export, clear) and History.
- Add the page to your phone's home screen to open it full screen.

## Keyboard shortcuts

Open **Keyboard Shortcuts** in the `⋯` menu to see the keys for your platform. On Mac, read `Ctrl` as `⌘` and `Ctrl+Alt` as `⌘+Option`.

| Keys | Action |
| --- | --- |
| Enter | Send the line |
| ↑ (empty composer) | Edit the last line |
| Esc | Leave an edit, or close a dialog |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+K (or Ctrl+/) | Find functions and examples |
| Ctrl+Alt+Shift+K | Show or hide the keypad |
| Ctrl+S / Ctrl+Alt+O | Save the sheet / open Sheets |
| Ctrl+Alt+Shift+N | New sheet |
| Ctrl+Alt+Backspace | Clear sheet |
| Ctrl+Alt+Y | History |
| Ctrl+Alt+Shift+E | Export JSON |
| Ctrl+P | Print or save as PDF |
| Ctrl+Alt+D / E / M / P / L | Deg/Rad, Exact, Sample SD, Percent, Line letters |

## Modes and accessibility

**Modes** (the sliders button in the top bar) holds every setting: the calculation modes above, then the theme (**System**, **Light** or **Dark**), an accent color, **Pure Black OLED** for dark, **High Contrast**, and **Motion** (Full, Reduced, Off).

Every control has a label for screen readers and can be reached and used from the keyboard. The system's Reduce Motion setting is respected.
