# Using Slopculator

Everything below works on desktop and phones except where noted. See [Functions](functions.md) for the full function list and [Guide](guide.md) for worked examples.

## Typing and the sheet

Type an expression in the composer at the bottom and press Enter. The answer shows as you type, before you send the line.

The first time you open it, the sheet holds a bill, a tip, the total and each person's share. Drag the bill or the tip and the other two follow. **Plot a curve** swaps in a graph with a slider, and **Clear example** gives you an empty sheet. An empty sheet offers more examples to start from.

- Each line you send becomes a card on the sheet, with its answer at the right. Click a card to open the line in the composer, change it, and press Enter. Esc leaves it as it was.
- On desktop the sheet sits in the middle of the window until a line plots. Then the graph takes the whole window and the sheet floats over its left side. The layout button in the top bar switches between the two together, the graph alone, and the sheet alone.
- On phones and narrow windows (`<= 760 px`) your lines sit on a canvas above the composer and keypad, with the graph as a block you tap to open full screen. See [Phone and narrow windows](#phone-and-narrow-windows).
- `a = 3` defines a variable with a slider, and so does a percent like `r = 6.5%`. `f(x) = x^2` defines a reusable function and plots it.
- A line that starts with `×`, `*`, `÷`, `/` or `^` goes on from the last answer: `/ 4` is `ans / 4`. A line that starts with `+` or `-` stands by itself, so `-4` is minus four. For the last answer minus four, type `ans - 4`.
- `ans` refers to the line above. With **Line Letters** on (Modes), line 1 is `A`, line 2 is `B`, and so on.
- Equations in the plane plot automatically. Try `y = 2x + 1`, `x = 3`, `x^2 + y^2 = 16`, `y > x^2`.
- A line that uses another line's name steps right with a wire from each line it reads.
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
| `1,250 300` | Offers `1250300` (one number can't use both commas and spaces) |
| `5 x 3` | Draws a graph, since `x` is a variable, and offers `5 * 3` |
| `5 mi to km` | Evaluates as `convert(5, "mi", "km")` (`72 F to C` and `5 mi in km` work too) |
| `5 ft 11 in to cm` | Returns 180.34. Pounds with ounces and hours with minutes work the same way. |
| `0 psig to kPaa` | Returns 101.325 kPa absolute at standard atmospheric pressure. Use psig/psia or kPag/kPaa to specify both references. Plain psi and kPa scale the reading without changing its reference. |
| `5 ft + 3 in` | Offers `5 + convert(3, "in", "ft")` |
| `3 m + 2 s` | Reports that length and time cannot be added |
| `percentile(0.95)` | Offers `invNorm(0.95)` for a normal percentile (`percentile(list, p)` is for lists) |

`1/2x` parses as `1/(2x)`, like Desmos; write `1/2*x` for `(1/2)x`. `2 3` is `2 × 3`.

`2 1/4` is two and a quarter: a whole number, a space, then a fraction of whole numbers with no spaces in it. `2 (1/4)` and `2 * 1/4` still multiply, and so does a fraction with something attached to it, as in `2 1/4^2` or `2 1/4x`. In a list, `{1 1/2, 2}` is `{1.5, 2}`.

`1,000,000` and `1 000 000` both read as a million. Inside brackets a comma separates, so `max(1,200)` has two inputs and `(3,400)` is a point. Write `max(1200)` or `max(1 200)` there.

## Percents

`80 + 15%` is `92` (adds 15% of 80) and `80 − 15%` is `68`. Chains run left to right (`80 + 15% + 10% = 101.2`). Multiplication and division treat `%` as `/ 100` (`80 × 15% = 12`).

A name holds a percent as a number: with `tip = 18%`, `bill + tip` adds 0.18. A note under the line says so and offers `bill * (1 + tip)`, which adds 18%.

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

Use **Copy Share Link** to share up to 50 lines of source. Opening the link adds the expressions to the recipient's sheet and uses their calculation modes. A line is left out if it would change a name their sheet already uses. Use **Export JSON** to keep tables, modes, slider ranges, and hidden plots. For a single table, use **Export table as CSV**. CSV includes the typed cells and the results of computed columns.

## 3D Graph

Open **3D Graph…** from the sheet menu. On a phone, look under **File**. To start with a particular line, click **Surface in 3D Graph** or **Curve in 3D Graph** under the line, or choose **Line options** and **Show in 3D**.

In **Plots**, select any combination of lines and examples. Select a checked item again to hide it. Each color matches the graph. The axes fit the visible plots together. A dashed line or hollow point sits behind a surface. Use **+** beside an example to add it to the sheet.

In **Ranges**, set the x and y limits for surfaces and the t limits for curves. You can enter numbers, fractions and expressions such as `-pi/2` or `3π`. Choose **Apply** to redraw. To start over, choose **Defaults** and then **Apply**. Closing the viewer discards the range and visibility choices.

| Enter | What you see |
| --- | --- |
| `z = (x^2 - y^2) / 5` | A saddle. By default, x and y run from −5 to 5. |
| `z = (x + y) / 3` | A plane that crosses the saddle. |
| `r(t) = (cos(t), sin(t), t)` | A helix. By default, t runs from 0 to 360 in degrees or 0 to 2π in radians. |
| `(2, 3, 4)` | A point in space. |
| `[3, -2, 4]` | An arrow from the origin. |

Drag to rotate. Use **−** and **+** to zoom and **Reset** to return to the starting view. With the graph focused, the arrow keys rotate it and Home resets it. The viewer samples a finite grid, so narrow features can disappear. Undefined samples leave gaps. A constant such as `z = 3` still defines a variable.

## Working with data

Choose **Paste Table** in the sheet menu, paste your cells into the box, check the column names and choose **Add table**. To load a file, use **Import CSV or TSV…**. Each import adds a table to your current sheet. The first line can contain column names. The calculator picks free names for empty or repeated headings. For a table without headings, the first two columns start at `x1` and `y1`. A table holds up to 1,000 rows, 32 columns and 5,000 cells.

For expected value, put outcomes in the first column and label the probability column `P` or `probability`. Numbered labels like `P2` work too. Ordinary headings like `price` and `pressure` keep their column sums without showing an expected value.

You can also paste a spreadsheet selection into the empty math field. To fill part of an existing table, select the first cell and paste. The table expands to hold the range. One Undo restores the whole range.

Open the table’s **Line options** menu and choose **Linear fit**, **Quadratic fit** or **Exponential fit**. The new line fits the second column against the first. You can edit the equation and use its parameters in other calculations.

## Drag any number

Drag a number in a line left or right to change it. Everything that reads the line follows, and each answer that moved shows how far: `+25.0%`.

- It moves by its last decimal place, or by about 1% if that's larger: 40 by 1, 8.25 by 0.01, 1,850 by 10. Hold **Shift** for steps ten times as big, or **Alt** (**Option** on a Mac) for a tenth.
- It stops at zero, and before a step that would make the line mean something else: the 99 of `1 99/100` goes no higher. Numbers that have to be whole, such as either part of `2 1/4`, stay whole.
- The whole drag is one step to undo. **Esc** during the drag puts the number back.
- Numbers typed another way, such as `½`, `3e5`, `0xFF` and LaTeX, can't be dragged.
- On a phone, tap the line first, then drag the number.
- From the keyboard, focus a line with `Tab`, pick a number with `←` and `→`, and change it with `↑` and `↓`. `Page Up` and `Page Down` move it ten steps.

## Undo and history

- **Undo / Redo** (`Ctrl+Z` / `Ctrl+Shift+Z`, or the arrows in the top bar) covers new lines, edits, deletes, fixes, number, slider, point and figure drags, clears, and opening or starting another sheet. Clearing a sheet also shows an Undo button for ten seconds. While you are typing in a field, `Ctrl+Z` undoes the typing.
- **History** (`Ctrl+Alt+Y`) keeps every finished calculation with full precision across clears and reloads.

## Find and the keypad

Press `Ctrl+K` (`⌘K` on Mac) or click the magnifier to search:

- functions, by name or what they do (like "percentile", "area between", or "cups to ml")
- what the app does (like "print", "share", "dark", "table" or "steps")
- examples to load (like "tip", "loan" or "discount")

Use the arrow keys to pick a result and Enter to choose it.

The grid button beside the composer opens the keypad: the number pad, and five tabs of functions, **Math**, **Stats**, **Chance**, **Matrix**, and **HVAC**. Pick **123** to get the number pad back. **AC** clears the sheet. On a phone the keypad is already up; see below.

## Graphing

- The colored dot at the start of a plotted line takes its curve off the graph and puts it back.
- Drag to pan, scroll or pinch to zoom, Shift+drag to box-zoom, and hover to trace.
- Zeros, extrema, y-intercepts, and intersections show dots; hover to snap and click to pin coordinates.
- Dragging a slider updates curves and answers live. A positive number's slider starts at 0 and runs to at least twice the number, and a whole number steps by 1. A percent's slider moves the percent. A slider's card has its own minimum, maximum and step if you want others. The play button sweeps the value back and forth.
- A point written from two sliders, like `(h, k)`, has a ring around it on the graph. Drag it and both sliders follow.
- The buttons at the bottom right zoom, fit the curves, reset the view, and copy or download the graph as a PNG. A phone shows fit and reset there, and has **Copy Graph as PNG** and **Download Graph as PNG** in the `⋯` menu.
- When everything you've plotted is out of view, a **Fit curves** button shows on the graph itself. It waits until you stop panning or a slider stops playing.
- The graph opens with square axes. **Fit curves** and a box zoom let the two axes scale separately; **Reset view** squares them again.
- `unitcircle`, `tangent`, `riemann`, `normalcdf`, a 2 × 2 matrix, and moist-air states draw as figures on their cards. Drag a figure's handles, or move them with the arrow keys, and the line follows.

## Phone and narrow windows

At `760 px` and below the app looks and works like the phone app: your lines on a canvas, with the composer and the keypad under it.

- A phone types with the app's own keypad, which is always up. Tap **ABC** for the phone's keyboard, to type a name like `r = 4`, and **123** to come back.
- Each line is a pill. A line that reads another steps right, with a wire dropping into it from the line it reads.
- Tap a line to pick it: **Edit**, **Copy** and **Delete** hang under it (and **Steps**, or **Hide**, where they apply). Hold a line (or right-click it on a computer) for its full menu. Tap it again to let go.
- Dialogs open as sheets at the bottom of the screen; swipe one down to close it.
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
| Ctrl+K (or Ctrl+/) | Find functions, commands and examples |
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
