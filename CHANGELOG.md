# Changelog

Notable changes, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Web graph curve name tags and `window.slopculator.graph.names()` are back.
- Saving the web graph as SVG (`Save the graph as SVG`) is back next to Copy PNG and Download PNG, including in the phone menu and Find.

### Fixed

- Engine math & parsing: `quot` and `rem` on decimal divisors; case-sensitive SI unit prefixes (`mJ`, `mPa`, `mWh`, `Mg`, `ML`, `Mm`, `Cal`, `kN`); exponential regressions on year/large-x data and full precision on shifted fits; `solve` tangent touch roots; `roots` multiplicity >= 5, close distinct roots, small roots beside large ones, and clustered 3x3 `eigen`; `beta` for large arguments; small-magnitude `integral`; `exactLog` for large powers and `toPlaces` on large irrationals; `randInt` ranges past `2^32`; `NaN` conditions in `if`/`and`/`or`/`xor`/`not`; inequality tolerance matching `=`; LaTeX `^\circ` and adjacent `\sqrt`/`\sum`/`\prod`/`\int`/`\binom`/`\lfloor`/`\lceil`; `P(1+r)^t` precedence when a function shares the name; `z = Ax` / `z = mx+by` with line letters and regression unknowns; table formula non-scalar errors and regression point caching; refusing `!=` graph shading; negation exact precision on lists/vectors/matrices and avoiding caching timed-out exact evaluations; false warnings on `|5|-3^2` and `3²x`.
- Graphing & shared UI: breaking `x = f(y)` curves across poles and jumps in web canvas, SVG, and phone graphs; pole-safe implicit contour crossings; combining unnamed lines that use `ans`; web keypad bracket stepping, selection wrapping, mid-line variable insertion, and `+ row` matrix tiles; web graph quick sliders, π-tick detection, distribution refit stability, and dropping stale pinned labels; figures (large-list stack safety, curved fit labels, large axis ticks, Riemann shading above 400 strips, unit circle drag); psychrometric drag and arrow-key bounds; skewed binomial fit and `distNeedsFit`; dragged point slider offsets and precision; `2sin(x)` trig detection; canonical Greek table headers; typeset precedence for scientific notation and logic; bound-variable wires and unfolded-step wires; matrix index backspace; data list builder errors and thousands commas in builders; `atan2` tile and `percentile` Find help; History recording after fixing an error.
- Web app: composer live errors after typing pauses; slider precision without 5/6-digit rounding; keeping mode switches on slider/Play/table undo; phone-layout glow and Undo toast with function tabs open; legacy theme toggle states; heading line options, reveal, and touch Delete safety; slider bound sync after Undo; 3D viewer closing focus; non-Latin Ctrl/Cmd shortcuts; `setSettings` ignoring invalid values; focus rings, drop markers, and dark-theme print figure colors.

## [0.7.0-alpha] - 2026-12-24

Drag any number in a line and every answer that depends on it follows. Lines read everyday math the way people write it, every floating panel and control is Liquid Glass, and there's a **3D Graph** viewer and spreadsheet, CSV and TSV import.

### Different on sheets you already have

- `2 1/4` is two and a quarter, so `2 1/4 * 1.5` is 3.375 and `1 3/4 + 2 1/2` is 4.25. They used to multiply the 2 by the fraction. `2 (1/4)`, `2 1/4^2` and `2 1/4x` still multiply.
- A slider for a positive number starts at 0. `bill = 84.50` used to run from -200 to 200.
- A line that starts with `×`, `*`, `÷`, `/` or `^` goes on from the last answer, so `/ 4` divides it by 4. `-4` is still minus four.

### Drag any number

- Drag a number in any line and the sheet follows. Each answer that moved says how far, such as `+25.0%`, until a moment after you let go. The whole drag is one undo step, and Esc takes it back.
- Shift moves it ten times as fast and Alt a tenth. On a phone, tap the line first. From the keyboard, the arrow keys pick a number on a focused line and change it.
- A number stops at zero, and before a step that would make the line mean something else: the 99 of `1 99/100` goes no higher.
- Moving a slider or a point shows the same changes.

### Everyday math

- Numbers can have thousands commas: `income = 3,400`. Inside brackets a comma still separates, as in `max(1,200)`.
- Conversions take feet and inches, pounds and ounces, and hours and minutes, as in `5 ft 11 in to cm`. They also take fractions, as in `3 1/2 ft to in`, and inches written as `in`.
- With `tip = 18%`, `bill + tip` adds 0.18, not 18%. A note now says so and offers `bill * (1 + tip)`.
- `5 x 3` draws a graph, because `x` is a variable. A note now says so and offers `5 * 3`.
- A percent such as `r = 6.5%` has a slider that keeps it a percent.
- A share link keeps lines that use a built-in function's name for a variable, such as `total = subtotal + tax`. They used to be left out.

### Getting started

- A first visit opens on a bill, a tip, the total and each person's share. Drag the bill or the tip and the rest follows. **Plot a curve** is beside it. Taking the example away leaves any line of it that yours read.
- **Sheets & Examples** and **Find** have new examples: a split bill, a loan payment, and a discount with tax. An empty sheet offers the first two.
- **Find** runs commands too: try "print", "share", "dark", "table" or "steps". It also knows "tip", "split", "discount" and "cups".

### Liquid Glass and interface

- Every floating panel is Liquid Glass: line cards, the composer, header and graph controls, menus, dialogs, and messages. Light comes from the top left, and curves bend and dissolve as they pass under a card. One shared WebGL renderer draws it, with CSS blur as the fallback. High Contrast and Reduce Transparency keep solid panels.
- Sliders, switches and buttons are glass too. A lens lifts out of a slider as you drag it, and slides over `Deg | Rad` and the layout switch. Dragging still works with reduced motion, High Contrast, or WebGL off.
- Buttons are pills, and most have an outline only in High Contrast.
- On desktop, a line steps right for the lines above that it reads, with a wire from each. The composer lights up as you type, and a sheet with no graph gets the phone's soft dotted background.
- On a phone, dialogs are sheets at the bottom of the screen: swipe one down to close it. Hold a line, or right-click it on a computer, for its menu. A phone's menus leave out keyboard shortcuts.
- Prompts, empty screens and error messages say what to do next.
- In Light, the first curve is darker, so it stays readable under a panel.
- Page Up, Page Down and Shift with an arrow key move a slider ten steps, and Home and End go to its ends.
- Scrollbars on Windows are thin and match the theme.

### Graph

- When every curve is out of view, as `y = 1000*1.05^x` is, the graph shows a **Fit curves** button. In degrees, fitting zooms out to whole waves only for a curve that has them, such as `y = sin(x)`.
- Open **3D Graph** from the sheet menu, or click **Surface in 3D Graph** or **Curve in 3D Graph** under a line, to rotate a surface such as `z = x^2 - y^2`, a parametric curve, a point, or a vector. Try a built-in example or use lines from your sheet.
- Compare surfaces, curves, points, and vectors on shared axes and select plots in the legend to show or hide them. The 3D plot list breaks long formulas between terms.
- Set the x, y, and t limits in **Ranges**. Try `-π` and `π` for a full turn in radians.

### Tables and data

- Paste a spreadsheet selection or import a CSV or TSV file into the current sheet. Fit a line, quadratic, or exponential to the first two columns from the table menu.
- CSV and TSV imports recognize headers after blank lines, pasting into a cell keeps blank rows in place, and tables distinguish a probability column from headings such as `price` or `pressure`.

### Fixes

- Working in one tab no longer wipes the lines of another. An edit to a saved sheet, a new sheet, or a half-typed line you finished could replace an unnamed sheet open in a second tab. Tabs now follow each other only when they have the same sheet open.
- Saving two sheets at once in separate tabs keeps both sheets.
- Opening **Sheets & Examples** right after naming a sheet no longer closes it again.
- A press that closes a menu does nothing else. It could press the button or line under it.
- A double tap zooms the graph in even while the page is busy.
- Switching High Contrast or Motion from the keyboard keeps your place in the dialog.
- A dark page no longer flashes white as it loads.
- The first keys you type on a phone-sized screen no longer freeze the page for a moment.
- After you drag a slider, its line's buttons go away when the pointer leaves the line.
- The search box in **Find**, **History** and **Sheets & Examples** stays put while its results change.

### Website

- The landing page opens on a working example: drag a price or a quantity and the subtotal, tax, bill and graph follow, by mouse, touch or keyboard. Its lines open in the app with the numbers you left them on.
- It shows exact answers next to what floating point gives, says what stays on your device, and moves Redline to a line in the footer.

## [0.6.1-alpha] - 2026-12-11

- Adding or duplicating a table now chooses unused column names. Existing calculations keep their answers when a new table appears.
- Base conversion requires at least one digit. Electrical power preserves finite results when intermediate values overflow or underflow. Voltage imbalance retains small differences between phases.
- Keypad pages, Find's tile index and refrigerant tables load on demand.

- Converting between explicitly marked gauge and absolute pressures accounts for standard atmospheric pressure. Plain psi and kPa keep the reference of the reading.
- Complex roots and logarithms retain small components. Complex exponentials keep their phase at large angles. Student and binomial tails retain representable probabilities.
- Touching a figure handle, toast close button, or website link no longer leaves its mouse hover style on screen.

- Long binary and hexadecimal literals keep their value when pasted. Unit phrases accept grouped digits and scientific notation, and report malformed thousands separators.
- Solving over very large or small intervals keeps distinct roots. Starting a search near a reciprocal no longer reports a root at infinity. Graph markers use the scale of each axis and reject jumps across zero.
- Annuities, simple interest and graphed means keep finite answers when intermediate values overflow, underflow or cancel.
- Large linked sheets recalculate and lay out faster. The standalone download reuses the saturated vapor entries in each refrigerant table.

- Paste grouped decimals and scientific notation such as `1 234.123 456 7` and `2.5E−4`.
- Weighted and harmonic means and mean absolute deviation keep finite results when intermediate products, sums, or reciprocals exceed the number range.
- Closing Find, History, or Sheets preserves focus when you start typing in the composer. The composer announces when suggestions open or close. Find leaves the arrow keys available when an input method is choosing characters.
- Sharing an expression link from the hosted app omits the original page's query parameters.
- The landing page downloads one screenshot sized for the screen.

## [0.6.0-alpha] - 2026-12-08

Brings the phone web app in line with the phone design (wired glass cards, Aurora glow, per-tab tinting, liquid tab pill, launch glide, and tactile keypad motion) alongside 18 rounds of math, unit conversion, multi-tab storage, offline, and accessibility fixes.

### Calculator and sheets

- Convert compound units such as `kW*hr` and `CFM/ft²`. Use `dF` or `dC` for temperature differences. Milliwatts and megawatts use their own scales.
- Keep large combinations finite when the answer fits in a double. Zero balances and small rates give valid interest and annuity results.
- Save and rename sheets in separate browser tabs while the Sheets list updates in place. Offline launches use the updated app after a deployment.
- Keep small matrix pivots and solve linear systems directly. Large determinants, dot products, and cross products preserve finite results when terms cancel.
- Complex square roots keep both parts at extreme magnitudes. Complex mode supports `exp`. Exact imaginary fractions paste back with their sign intact.
- Escape from Save or Rename in Sheets returns focus to the action that opened it. Dialog inputs and keyboard menu highlights have stronger contrast.

- Paste LaTeX matrices, piecewise cases, and chained subscripts. Short nested fractions stack, and raised and lowered scripts fit inside web cards.
- Constant regressions show their coefficients with undefined fit metrics omitted. Variance, covariance, z-scores, and quantiles handle large offsets and extreme values.
- Normal, binomial, Poisson, F, geometric, and uniform calculations handle more tail and boundary cases. Fit and statistics figures keep finite coordinates for degenerate data and large outliers.

- Drag lines to reorder them on desktop. Line options can move, duplicate, or insert lines above the current line. Undo and Redo replay a move or table field edit in one step.
- Dependency links for `ans` follow the last answer. Duplicate definitions have no dependency source.

- Copy expression links from the File menu. First visits from a link open the shared expressions without the welcome sheet. Export tables as CSV and print long cells without clipping.
- Open Keyboard Shortcuts from File. The app shows Mac or Windows and Linux modifiers, and Clear Sheet and New Sheet leave active text edits alone.
- The landing page and privacy policy follow the system theme. Both pages have higher contrast buttons and the landing page shows the current app.

- Function calls report circular definitions and excessive nesting in calculations, graphs, and table formulas.
- Copy an answer to paste its value back into the composer. Matrices, vectors, and exact fractions keep their precision when you round the display.
- The z-score example keeps its figure controls inside the card on narrow screens. Find, Sheets, and History show when a search has no matches.
- Shorter diagnostics give a next step for long expressions, unknown units, distribution inputs, matrix sizes, and refrigerants.
- Numerical integration samples narrow peaks around literal shifts and handles intervals at the limits of double precision.
- Equation solving preserves tiny roots and rejects small nonzero minima. Quadratic roots, polynomial roots, eigenvalues, and vector angles handle larger or smaller magnitudes.
- Linear regression avoids overflow on large data, and quadratic regression calculates R² in the fitted coordinates. Complex mode evaluates `ln`, `sin`, `cos`, and `tan` for complex inputs.
- Sheet text includes tab-separated data table cells and computed columns. Recalculation reuses unchanged table syntax and avoids repeating work in regression fits.
- Sheet and link text preserves names such as `constructor` and `__proto__` as calculator input. Very long or deeply nested expressions report a limit. Sequences count their terms at the integer boundary, and large list and exact operations check their size before allocating.

- Unit conversions keep finite answers when converting through the base unit would overflow or underflow. Exact display handles very small fractions without building a huge power of ten.
- Dry-air calculations preserve 0% relative humidity and report that dry air has no dew point. Combinations and permutations can use whole inputs above the double range.
- Data tables leave nonfinite results blank. Shaded distributions report invalid bounds and return the full binomial probability without summing individual outcomes.
- Undo and redo keep names assigned on either side of a sheet switch. Undo can recover a replaced sheet as untitled or restore a deleted sheet under a copy name when the original name is in use.
- Saved sheets skip blank names and repeated entries. Typing in the web composer reuses the sheet cards.

- JSON sheets restore appearance, slider ranges, hidden plots, and shaded probabilities. Imports repair repeated row IDs and skip damaged rows. Shared links keep the page query and skip malformed values and repeated definitions.
- Sheet recovery counts readable rows toward the limit. Expression links also work when opened in the current tab.
- Copy works for answers and expressions. Graph PNG actions are disabled when there is nothing to plot and report clipboard or download failures.
- A working sheet and its title save together. Tabs ignore damaged working sheets, and storage failures report once per outage during autosave. Damaged history and saved-sheet lists are backed up before replacement.
- Temperature conversions reject values below absolute zero. Engineering functions report invalid inputs and overflow, handle zero flow, and explain when a zero-load coil has no sensible heat ratio.

### Keypad

- The number pad is rearranged on every platform: `xʸ √ ( ) % ÷` across the top like a phone's calculator, the digits with × − + beside them, and ← → with a wide ⌫ along the bottom. The y key is gone; a line like `x^2` graphs without it.
- On phones, the keypad is shorter so more of the sheet and graph stay visible: a slim top row (`40`, `36` or `34 px` by screen height) over four digit rows (`48`, `44` or `40 px`) with a `5 px` gap, a trimmer tab bar, and tighter padding inside the composer box.
- On phone web, the composer and list blocks share one glass card style with an 18 px corner radius and a 1 px edge, and fresh web sheets default to OLED black.
- Web curve colors come from one shared palette, High Contrast phone keys draw 2 px rims, 320 px phone headers and tabs fit without clipping, and long phone edits keep the caret in view.
- Web keypad adds hold-to-clear on `⌫` (with red arming wipe) and hold-to-repeat on `←` and `→`, phone line actions add `Duplicate`, and desktop replaces the unlabeled layout cycle button with a `Sheet | Both | Graph` switch.
- Phone web toasts float above the composer instead of covering top lines, newly added data tables match glass cards and scroll into view, and the Modes dialog fixes the Pure Black OLED default toggle state and drops the redundant `Done` button beside `Close`.

### Web interface

- Phone web adds the Aurora composer rim and backlit glass fill, per-tab color morphing across the ambient backdrop and composer, a liquid-stretch gliding tab indicator, ignition and sheen rim sweeps, block launch glides with a land halo, spring keycap presses, empty-Enter shake, and a compact pill Undo toast that clears as you type.
- Long variable names leave room for the track and controls on phone sliders. Autocomplete keeps long names inside their buttons.
- The graph keeps the point under the pointer or pinch midpoint steady as you zoom. Zoom buttons use the center of the visible plot.
- Trace and pinned point labels stay clear of graph controls and nearby labels. Curves and point markers have stronger contrast in Light and High Contrast.
- Suggestions fit above the composer without moving the keypad. Long names fit inside each option, and the full name is inserted when selected.
- Both gives the plot more room on portrait tablets. Narrow desktop windows keep the slim top keypad row.
- System appearance switches the graph background, grid, axes, curves, and badges with the page. Reduced Motion keeps graph controls and keyboard navigation usable.
- A phone held sideways shows the number pad beside the sheet and keeps controls inside the safe area. Primary keypad, sheet, and graph controls have larger touch targets.
- The keypad yields space when a table cell or slider bound opens the system keyboard. Dialogs fit above the keyboard.

- The hosted app reloads offline after its first online load. The standalone HTML still runs from a local file.
- Printing paginates the sheet and tables, preserves the visible graph, and hides the editing controls. Printing from Graph view includes the sheet.
- The graph reuses samples and intersections for unchanged functions during a slider drag.

- Web dialogs keep Tab and Shift+Tab inside the dialog. Desktop card actions appear as soon as the card receives keyboard focus. Phone keypad pages support arrow keys, and slider bounds return focus to the opener on Escape or Enter.
- Wide data tables keep column headings visible while you scroll. Table scroll positions survive a switch between desktop and phone layouts. Long indented lines stay inside the phone sheet.
- Graphs leave gaps at step discontinuities. Extreme zoom keeps both axes usable, and large tick labels retain enough digits to tell neighboring ticks apart.
- Toasts, committed calculation errors, and invalid distribution bounds update live regions. The full-screen phone web graph shows its empty state when its curves disappear.

- The desktop keypad leaves room to scroll to every sheet row. Wide matrices scroll inside their cards, and long sheet names leave room for the header controls on tablets.
- Arrow keys move between segmented options and pan the graph. Find keeps its highlighted result in view, Shift+Tab moves backward from the composer, and Escape returns focus from the full-screen phone web graph.
- Graph-only mode can show or hide curves without opening the sheet. Reset and Fit account for the floating sheet, and Find opens the composer when you insert a function from Graph.
- Sheets can rename or duplicate saved sheets. Replacing a saved sheet requires choosing Replace, and deleted sheets can be restored inside the dialog.
- Accent buttons, keyboard focus indicators, slider tracks, and quoted math text have stronger contrast. Reduced motion and Motion Off show the Backspace warning without the wipe.
- Tabbing through slider bounds leaves the automatic range in place until you edit a value.
- The landing page and link preview show the current calculator. The landing page and Privacy have a skip link and keep focused links clear of the sticky header. The Open app button stays readable on hover, and both pages respect reduced motion.


- On a phone, the web app now shows your lines as pills on a canvas with wires between the ones that read each other, the graph as a block you tap to open, a composer that typesets as you type, and the keypad always up (123, Math, Stats, Chance, Matrix, HVAC, ABC, AC).
- The phone's own keyboard stays down until you tap `ABC`.
- Tap a line on a phone to pick it, then `Edit`, `Copy`, `Duplicate`, or `Delete`.
- The sheet scrolls to a line when you enter or open it, so the answer is never hidden under the keypad.
- On desktop, a line's tools appear on its card's top edge while you point at it, and answers sit at the card's right edge.
- Stronger contrast on desktop in both themes: cards, keys, and borders stand apart from the graph, and accent-colored text and the Enter label stay readable with every accent.
- The header shows the bell-curve mark in place of the blue tile, and the app icon loses the bar that stood over its curve.
- Buttons, menus, and sliders are larger on touch screens.

## [0.5.2-alpha] - 2026-12-07

Rebuilt the web front end in React with a cleaner single-shell layout across desktop and phone, keeping the same math engine, saved sheets, and offline single-file build.

### Web interface

- On desktop, the sheet floats at the left over a full-window graph, with a top-bar layout button to cycle between sheet over graph, graph alone, and sheet alone.
- On phones, the graph fills the screen behind a three-stop bottom sheet for the lines, sliders, and composer, with `Copy PNG` and `Download PNG` in the sheet menu.
- Restored draggable graph points built from two sliders (`(h, k)`), the shared `Ctrl+Alt` mode shortcuts (matched by key position so Option chords work on Mac), and the Adding a Percent mode.
- Added an error boundary screen, visible focus rings and keyboard access on line card buttons, reduced-motion handling, and 16 px phone inputs to prevent zoom jumps.

### Fixes

- Slider drags and point drags now record as one undo step, and undo restores only what a step changed.
- Sheet saves are debounced, warn when browser storage is full or blocked, and no longer overwrite unsaved edits across two open tabs.
- Formula columns in data tables evaluate cleanly, hidden lines stay hidden on the graph, and deleting the currently open sheet resets cleanly.
- Updated the user guide, feature map, statecharts, and landing page screenshots to match the new web app.

## [0.5.1-alpha] - 2026-12-03

- Updated the hosted Redline pre-alpha at `/app-redline/` to match the 0.5 design across desktop and phone: new palette tokens, Modes Appearance picker, colored graph-row badges, redesigned keypad with in-place function decks, and readable phone Nodes framing.
- Added a plain-English Redline overview on the landing page with a link to [ferro-5g.github.io/redline](https://ferro-5g.github.io/redline/).

## [0.5.0-alpha] - 2026-12-03

The web app has a new design. It has the same math, sheets, shortcuts, and settings, in a new layout for desktop, tablet, and phone. Your saved sheets open as before.

### New design

- On desktop, your sheet is on the left with its answers lined up at the right, and the graph fills the rest of the window. A line on the graph has its number in the curve's color.
- **Graph | Nodes** in the top bar switches the large area between the graph and the wired node view. Both show the same sheet.
- On phones, **Sheet**, **Graph**, and **Nodes** are tabs at the bottom. The graph fills the screen, with your sliders and the graph tools in a panel over it. The keypad goes away when you want more room, and a sideways phone puts it down the right.
- The keypad is easier to scan. Digits are the brightest keys and Enter is the only filled one. Function categories take the number pad's place, so they never cover the sheet or the graph.
- **Modes** now holds every setting in one panel, including motion, graph frame rate, and number pad side.
- Pick a theme in Modes under **Appearance**: **System**, **Light**, or **Dark**, with **High contrast** for any of them. Dark with a black background is still the default, and you can turn the black background off. Find has the themes too.
- On phones, Nodes opens on your first cards at a size you can read. It used to shrink a long sheet to fit the screen. Tap **Fit** to see every card.
- File, Find, History, Help, the builders, and empty sheets all match the new look.
- Undo is now a button in the phone's top bar.

### Faster and smaller

- In our tests, dragging a slider updates the screen about three times as fast as 0.4.0, and typing and resizing the window are also faster.
- The offline file is about 40% smaller, at 1.2 MB.

### Fixed

- The graph keeps your curves in view while it zooms to fit. It used to pass through an empty grid on the way to some curves.
- Long names wrap after an underscore instead of in the middle of a word.
- On phones, tapping the empty input box types nothing. Before, the keypad came up under your finger and the same tap could press one of its keys.

## [0.4.1-alpha] - 2026-12-03

- You can now try Redline, an early rebuild of Slopculator, at `/app-redline/` on the site. It's a pre-alpha, so expect rough edges. The first time you open it, it starts from a copy of your current sheet and saves its own version, so nothing you do there changes your sheets in the main app. The main app and the offline download work the same as in 0.4.0.

## [0.4.0-alpha] - 2026-11-30

### Math and graphing

- Every slider now has a Play button that sweeps its value back and forth while connected equations and graphs update live. While playing, tap the speed button to cycle through 0.5×, 1×, and 2× speed. Playback runs at half the selected speed when Motion is set to Reduced or Off, or when your system requests reduced motion. You can pause by dragging the slider or editing its line. Undoing, switching sheets, or leaving the tab also pauses playback. Very large or tiny slider bounds now use shorter labels so they stay readable.
- You can now press on a graphed curve and drag along it to read its coordinates as you go. Tracing now follows the nearest point on the drawn curve, including implicit curves, with a ring in the curve's color and a floating readout that dodges nearby markers. Hovering and dragging both snap to zeros, peaks, valleys, y-intercepts, and intersections on `y = f(x)` curves.
- Matrix and complex math now keep exact fractions in more places. Floating-point rounding can drift on sensitive matrices like Hilbert matrices and even report a solvable matrix as singular. This release improves `inv` and `A^-1`, extends exact fractions to `linsolve`, `rref`, and complex arithmetic with fraction parts, including integer powers, and adds `hilbert(n)`, bringing the total to 297 functions. When Slopculator solves a matrix in exact fractions, rounding cannot make it look singular. If a matrix exceeds the exact engine's limits, Slopculator falls back to 64-bit math, which can still report a nearly singular matrix as singular. Exact mode shows the fraction within display limits, and Decimal mode rounds only for display. In Exact mode, `det(hilbert(6))` returns `1/186313420339200000`, `inv(hilbert(12))` returns exact integers, and with Complex numbers on, `(2 + 3i)^-5` returns `122/371293 + 597/371293i`.
- For irrational values like `sin(1)` in radians, Slopculator's interval arithmetic now reaches up to 4096 bits, up from 2000, aiming for 30 proven digits before display rounding. If an operation is unsupported or hits its size, precision, or 40 ms time limit without a usable result, Slopculator falls back to standard 64-bit floating point without a separate indicator. Live graphs use 64-bit math for plotting.
- Extreme tail probabilities often drop to `0` in floating-point math when the value underflows or gets lost subtracting from `1`. `erf`, `erfc`, `normleft`, `normright`, `normalcdf`, and `normaldist(...).cdf` now use the high-precision engine within its finite input limits, aiming for 30 proven digits before display rounding. `normalcdf(-inf, -40)` and `normalcdf(-1e99, -40)` fall back to 64-bit math. For one-sided extreme tails, use `normleft` or `normright`. For example, with Auto rounding and Percent probabilities off, `normleft(-40)` now displays `3.655893541 × 10⁻³⁵⁰` instead of `0`.

### Web interface

- Updated the web app with an early attempt at a Liquid Glass-style look across cards, graphs, and header buttons when High contrast is off, plus a floating input bar on phones. Fixed CSS backdrop blur missing from production builds in Chromium and Firefox.
- On phones with WebGL2 and High contrast off, the `Deg | Rad` toggle now has a thumb that tracks your finger when dragged, and the glass Find layout fits above the keyboard with a close button plus filters for functions, actions, and examples.
- History and sheet dialogs now have a top-right `×` close button, close when you tap outside, and resize to fit above the keyboard on phones.
- Added a `Long numbers` setting in phone Modes so you can choose `Truncate` or `Show all digits` for long typed numbers on cards.
- Tightened card spacing, alignment, and phone header fit on narrow screens.

### Security

- Opening, restoring, or importing a sheet now caps it at 500 lines and 20,000 characters per line, limits table size, and clamps restored graph size. JSON sheet imports reject files over 5 MB, and figure SVG clip IDs are now generated internally and sanitized instead of coming from sheet data.
- Table calculations and certain binomial and special-function loops now respect the calculation time limit. Shared links now also block definitions that match built-in functions in another letter case, constants, or implicit products already used on the sheet.

## [0.3.1-alpha] - 2026-11-26

- On phones, the top bar floats over the lines with translucent glass buttons and updated icons and spacing, so lines scroll underneath. When added to an iPhone Home Screen, the app runs behind the clock and battery.
- Phone line blocks fit the width of each line with new corners, padding, type sizes, and spacing, and graph blocks use the same frosted glass. Aurora Glow no longer tints block edges.
- The phone input bar, tabs, and keypad have updated sizing, rim glow, fonts, and key colors, and the `√` key now draws its top bar. `ENTER` is lighter blue with dark text on both phone and desktop.
- In Safari on phones, the list scrolls freely to the last line without stopping short or jumping while you type at the end. The `ABC` bar sits right on the system keyboard, Safari's toolbar no longer shrinks the input and tabs on short screens, and the Welcome example's `Clear example` button no longer hides under the clock on a Home Screen install.

## [0.3.0-alpha] - 2026-11-26

- Visual node editor on the canvas: spawn Math, Stats, Chance, Matrix, and HVAC nodes from the `+ Node` palette or by dragging a wire into open space, wire outputs to input pins with live cycle blocking and undoable rewiring, edit inline values on unconnected pins, and toggle between List and Nodes mode from the top bar on narrow screens.
- OLED dark look with cobalt-indigo Aurora Glow is now the default across web and phone. Removed the separate theme, Retro look, Pride, and Keyboard Glow pickers from Appearance so Motion, Graph frame rate, and Number pad side stay focused.
- Composer rim lighting stays quiet when empty and traces smoothly around the outside edge as you type or evaluate, with a restrained `ENTER` shadow and a frosted `Undo` toast.
- Boxless frosted glass Steps: removed the outer tray around step breakdowns so nested steps sit directly on the canvas with clean hairline elbows and no floating connector dots.
- Integrated flush-port node cards, smoother List-to-Nodes transitions, and capsule glass top-bar controls across web and mobile.
- Removed UI sound effects, refined tooltip/copy polish, locked slider ranges while focused during drags, and added property-based engine tests, a headless CLI runner (`npm run cli`), UI fuzzing (`npm run fuzz:ui`), UI performance benchmarks (`npm run perf:ui`), and stricter lint guardrails.

## [0.2.6-alpha] - 2026-11-23

- Phone web app refresh: added a web app manifest and Apple touch icon for Home Screen installs, fixed standalone iOS top-bar blur and bottom safe-area height, matched the mobile machined matte keypad and frosted menus, centered `Deg | Rad`, kept `123` toggling the keypad cleanly, and prevented touch hover states from sticking.
- Added `Themes & appearance…` to the phone `File` menu and a `Themes` shortcut in the `Modes` header, fixed wide phone sliders wrapping cleanly onto two rows, kept phone value blocks without Steps on one line, fixed phone scroll resetting to the top, and stopped the bottom edge fade from clipping the example graph at rest.
- Common math mistake warnings now surface directly in the canvas composer and on blocks as tappable `!` badges across web and mobile, with one-tap fixes (`-3^2` -> `(-3)^2`, `9^1/2` -> `9^(1/2)`, `2^3^2` -> `(2^3)^2`, `1/2x` -> `(1/2)x`) and one-tap `Switch to Deg` / `Switch to Rad` angle switches (including negative angles like `sin(-30)`).
- Reloading while the input showed `Update r` no longer leaves `r` defined twice. The unsent update returns to the input.
- Importing a JSON file that isn't a Slopculator sheet now says so and leaves the open sheet alone, instead of replacing it with a blank one.
- On a phone held sideways, the number keys no longer collapse to nothing.
- The Data List Builder keeps `2 + 3` as one item, won't insert a list that doesn't parse, and still shows its stats when a function named `datalist` exists.

## [0.2.5-alpha] - 2026-11-22

- The graph block now has a full-width top drag bar and an `Auto` button to send it back to automatic layout. Small clicks no longer pin a block by accident, dragging follows the pointer 1:1 and snaps on drop, `Reset layout` in the top bar resets every moved block, and `Reset position` in a line's menu resets one block.
- The desktop left dock keeps a fixed width, hides unsent drafts from the sheet list, supports right-clicking list rows, and scrolls to a block when you click it.
- On phones, tapping a block selects it in place, highlights its wires, and opens `Edit`, `Copy`, `Hide` or `Show`, `Delete`, and `⋯` above the input instead of jumping straight into edit mode. Scrolling over a block cancels the tap. Tapping `Edit` or tapping the block a second time opens it in the input while keeping an `Editing` pin in its slot with wires still attached.
- Fixed an 8 px wire and graph alignment shift, moved key hints above the input bar so they never sit behind it, lifted autocomplete and toasts clear of the deck bar and action pills, clamped long live answers clear of `ENTER`, kept `Fit all` visible on narrower desktop windows, stopped right-clicking a block from opening edit mode, and moved y-axis tick labels clear of crossing markers.
- Fixed the Retro look's duplicate header name and dark `123` pill, and tightened copy across the landing page, examples, privacy policy, and docs.

## [0.2.4-alpha] - 2026-11-22

- Turning Aurora Glow off now leaves a plain dot-grid and static composer border; turning it on restores the tab-colored canvas glow, rim, and Enter light.
- Dragging blocks, graphs, or psychrometric charts keeps the canvas camera steady; clearing lines over a pinned graph hides empty-canvas starters; the graph shows a top drag handle; and editing a block puts Cancel in its own pill with a dashed `Editing` placeholder.
- Cleaner wire routing from blocks below a target, line-letter badges on value and slider blocks, click-to-insert on output/readout ports, click-to-pin on wires, and hover highlights for connected blocks and wires.
- Steps fixes: parser spans on chained postfixes and bare calls (`3!!`, `5!%`, `sin 2a`), Exact fractions and rounding in step answers, subscripted logs, lazy conditional branches (`piece`, `if`), multi-wire port spreading, Tab focus, and click/tap-to-copy on web and mobile.
- Replaced the 14 UI sound clips with shorter damped taps, detents, chimes, and double-knock errors across web and mobile.
- Updated repository docs, landing page copy, phone screenshot, and privacy policy.

## [0.2.3-alpha] - 2026-11-21

- Desktop sidebar layout: sent lines stack above the composer on the left, keypad underneath, canvas beside them.
- Desktop Modern look refresh: floating top bar, updated empty-state mark, rounded keycaps, and unclipped 4-row function deck.
- Pressing Escape now closes File, Modes, and Appearance popovers and returns focus. Fixed toast overlap, shading redraws, and graph sizing during point drags.
- Shorter landing page at `slopculator.com`.

## [0.2.2-alpha] - 2026-11-21

- Keyboard Glow, on its own switch beside Aurora Glow in Appearance: keys softly take on the open tab's color, and the canvas's atmosphere continues behind the keypad.
- Switching to the system keyboard (`ABC`) keeps the deck bar in place at the same height, with `ABC` beside `123` and `AC`, instead of swapping in a separate row above the composer.
- Desktop polish: tab labels stay visible while the active pill slides across them, hiding the keypad re-centers the composer and any open toast, the composer's glow is even on dark and light themes, the sheet title keeps a clean divider beside the logo, and Retro shows its wordmark and graph toolbar icons again.
- Appearance controls (`Mode` and `Number pad` Left | Right) read clearly in dark and light, `Help` and `History` match the frosted dialogs with a close button on `Help`, and the landing page shows the canvas screenshots.

## [0.2.1-alpha] - 2026-11-21

- Function tabs open in place: Math, Stats, Chance, Matrix and HVAC swap the keypad for that tab's keys, with a 123 pill to come back, the tab's pages along the top, and its builder first. The canvas stays in view the whole time.
- Builders for what's awkward to type: a guided builder for calculus, the normal curve, data lists, probability and HVAC, each with a live preview of the line and its answer, and better Shape and Vector builders. Matrices go through the Matrix builder (with 2 × 2, 3 × 3 and 4 × 4 sizes, Identity and Clear), including from a `Build matrix…` chip inside `det()`, `inv()`, `rref()` and the other matrix functions.
- A new look: deeper dark and warmer light colors, frosted blocks and composer, Deg and Rad on one sliding switch, and lines that fade out under the top bar and the composer instead of stopping at a hard edge. A sent line glides from the composer into its block.
- Aurora Glow, in Appearance: the canvas and the composer take the open tab's color. The light runs the whole way round the composer, so both ends of it match.
- Pride colors on Modern are now light rather than paint: the flag in neon glows round the canvas's edges and the composer, Enter wears it, and a stripe of it runs under the tabs. The keys keep their theme's colors, and the logo stays the logo.
- History has its own button beside File. File no longer holds Clear all (AC and Ctrl+Alt+Backspace clear every line, and Undo brings them back), and the first run's example is back under Examples as **Welcome example**.
- On a 390 px phone screen all five tabs fit beside 123 and AC. Below 390 px, Find becomes a magnifier so the top bar fits.
- The canvas no longer zooms out on its own when you click something outside it, a slider sits beside the curve it drives instead of across the canvas, a value block drags by its answer without copying it, and the top bar's controls are one height.

## [0.2.0-alpha] - 2026-11-18

- Deg and Rad keep one size when you switch between them.
- A dot reads a row of a table of results, as `P.x` reads a point: `A.h` and `A.Tdp` of a moist-air state from `psych`, `stats(L).s`, `quartiles(L).Q1`, `linreg(xs, ys).r2` and `coil(…).tons`.
- Figure blocks: a line that is `unit circle(θ)`, `tangent(f, p)`, `riemann(g, a, b, n)`, `normalcdf(a, b, μ, σ)` or a 2×2 matrix draws its own picture in its block, with points you can drag (the circle's point, the tangent point, the bounds, the basis vectors) that rewrite the line or move the slider it reads. △ and = switch a block between the figure and its numbers. New functions `tangent(f, p)` and `riemann(f, a, b, n)` (with `"left"`, `"right"` or `"mid"`), and `unit circle(θ)` reads as `unitcircle(θ)`.
- The composer sets what you type as math as you type it (12*7 reads 12 × 7, names in italic), stays one row, and shows the answer, a curve's sparkline or an error on the right.
- Values on wires: while a slider is held, each wire shows the value it carries and how far it moved, lit where the change reaches; point at a wire to see its full value. **Steps** on a line opens its working, each part with its own value, and shows where a failing line goes wrong.
- A `/` reads what follows it the way Desmos does: a product written without a sign stays under the fraction, so `1/2x` is 1/(2x), `6/2(1+2)` is 1 and `(-b + √d)/2a` is over 2a. A written `*` ends it: `1/2*x` is x/2 and `4/3*πr^3` is a sphere's volume. Lines saved before may give a different answer; the **Check this** note on them offers the other reading.
- A new layout: the canvas and the composer. Each line is a block on a canvas you can pan and zoom, wired to the lines it uses, with the graph as one block you can move and resize; on a phone the canvas stays a canvas: each block is only as wide as its line, a line that uses another steps to its right, and the wires drop straight down the open space beside them, so they rarely cross. The composer at the foot is where every line is typed: it shows the answer as you type, lights up when the line works out, and holds the function tabs, AC and enter. Click a block to edit it there; typing a name that's already defined offers to update it. Dragging a slider sends a pulse down its wires. A first run starts with an example you can edit or clear, and the app is dark unless you choose otherwise.
- On desktop, opening a function page (Math, Stats, Chance, Matrix, HVAC) over a short notebook no longer gives the notebook a scrollbar. The line being typed still moves up above the page when the page would cover it.
- Regression: `y1 ~ m x1 + b` on a line fits `m` and `b` to the data, shows them with R², draws the fit and defines them for other lines. Any model works (`y1 ~ a x1^2 + b x1 + c`, `y1 ~ a b^x1`), and `y ~ mx + b` reads a table's `x` and `y` columns.
- Lines copied out of Desmos work as they are, LaTeX and all: `\frac{1}{2}`, `\sqrt[3]{8}`, `\left(1+2\right)\cdot3`, `x_{1}`, `\sum_{n=1}^{10}n`.
- Desmos lists: ranges `[1...10]` and `[1, 3, ..., 9]`, items `L[2]`, `[n^2 for n = [1...5]]`, `x^2 with x = 3`, and `+ 1` or `^2` on every number of a `[ ]` list. `P.x` reads a point, and `normaldist(0, 1).cdf(1)` a distribution.
- Calculus in notation: `f'(2)`, `d/dx x^3`, `sum_{n=1}^{10} n^2`, `int_0^3 t^2 dt`, and `∑ ∏ ∫`. They are drawn that way too.
- A TI's keys: `5 → A`, `3ᴇ5`, `⁻5`, `³√8`, `[[1, 2][3, 4]]`, `nDeriv`, `fnInt`, `iPart`, `fPart`, `randInt`, `randNorm`, `randBin` and more.
- Now 296 functions, 38 of them new, under the names other calculators and code use: `pow`, `hypot`, `sind`, `asinh`, `clamp`, `if`, `random`, `quantile`, `spearman`, and others. `≠`, `!=`, `and`, `or`, `½`, `0x1F` and `a := 5` are read.
- A function or constant typed in another case (`Sqrt(16)`, `PI`, `Ans`) is read as itself, where it used to be an error with a hint.
- Fixed 22 wrong answers and failures an engine audit found. Among them: `(ab)^2` squares the whole product, `1 or 0 and 0` is 1, `ln(0.1 + 0.2 - 0.3)` fails as `ln(0)` does, `tand(90)` is undefined, `normaldist(0, 1).cdf(8, 9)` and `binomdist(…).inversecdf` give the right tails, `0x20000000000001` keeps its last digit, `quadreg` fits years, `inv` and `eigen` handle entries far apart in size, `10 m^2 to ft^2` converts, a regression fits 200,000 points, and `gcd({})`, `acsc(0.5)` and `asec(0.5)` explain themselves plainly.
- New sounds. The key clicks, the switch, the copy and error sounds and the chime are now short recordings of real taps, wood and glass, in place of the synthesized ones. They are the same on the web and on phones.

## [0.1.2-alpha] - 2026-11-16

- slopculator.com's landing page is shorter: the name, a screenshot, and three short columns in place of six sections.

## [0.1.1-alpha] - 2026-11-15

- On slopculator.com, the logo in the app's header goes back to the home page. Before, clicking the word Slopculator beside it opened Save.
- The privacy policy mentions the error reports a browser may send Cloudflare when it can't reach the site.

## [0.1.0-alpha] - 2026-11-15

The first public version.

### Calculator

- Lines that share: `a = 3` gets a slider, `f(x) = x^2` can be called and is graphed, `ans` is the line above, and line letters (`A`, `B`, …) refer to earlier answers.
- Exact answers: `0.1 + 0.2` is 3/10, `sin(30°)` is 1/2, whole numbers keep every digit (`2^64`, `25!`), and roots, logs and trig show only digits that are proven.
- Math typed the way it's written: `2x`, `3(4 + 5)`, `sin 30`, `√16`, `|x|`, `5!`, `x²`. Missing closing brackets are filled in, and a line that may not mean what you intended (`-3^2`, `1/2x`) gets a one-click rewrite.
- Functions, 258 of them: statistics and regressions; normal, binomial, t, χ², F, Poisson and geometric distributions; matrices and vectors; derivatives, integrals, sums and `solve`; number theory, geometry, finance, unit and base conversion; and moist-air, refrigerant, duct and fan functions for HVAC.
- Search any function by name or meaning (Ctrl+K, ⌘K on a Mac). History keeps every finished line and its full-precision answer.
- A matrix answer bigger than 20 × 20 shows its top-left corner and says how big the whole matrix is. Copying it still gets every entry.

### Graph

- `y = …`, `x = …`, implicit curves, inequalities, points, polygons, vectors, piecewise and domain restrictions, with zeros, extrema and intersections marked.
- A shaded normal curve with its probability, sliders under the graph, Fit and 1:1, and export as PNG or SVG.

### Platforms

- Web: one HTML file that works offline, on a computer or a phone. Added to a phone's home screen, it opens full screen. A hosted build is a small website: a landing page, the app at `/app`, the privacy policy, and security headers built to match (see [docs/hosting.md](docs/hosting.md)), and a link ending in `#q=…` adds lines to the open sheet.
- Privacy: nothing is collected. Sheets stay in the browser and the page makes no network requests. The policy is under File > Privacy and in [PRIVACY.md](PRIVACY.md).
- Two looks: Modern (Light, Dark, OLED black, High contrast, six accent colors) and Retro (printer paper and sculpted keycaps).
- Motion can be Full, Reduced or Off, and anything that animates can be interrupted or reversed partway.

### Known gaps

- Results below 1e-14 round to 0.
- `integral` can miss a spike much narrower than a hundredth of its range, such as a normal curve with σ = 0.001 integrated from 0 to 1. Put the bounds close around the spike. The t, χ², F and Poisson functions lose accuracy at df or λ around 1e12 and above.
- A line that takes more than 2 seconds, or a sheet that takes more than 6 in all, stops with an error instead of freezing the page.
- iOS and Android apps are in development and not part of this release.

[Unreleased]: https://github.com/Ferro-5G/slopculator/compare/v0.7.0-alpha...HEAD
[0.7.0-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.6.1-alpha...v0.7.0-alpha
[0.6.1-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.6.0-alpha...v0.6.1-alpha
[0.6.0-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.5.2-alpha...v0.6.0-alpha
[0.5.2-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.5.1-alpha...v0.5.2-alpha
[0.5.1-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.5.0-alpha...v0.5.1-alpha
[0.5.0-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.4.1-alpha...v0.5.0-alpha
[0.4.1-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.4.0-alpha...v0.4.1-alpha
[0.4.0-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.3.1-alpha...v0.4.0-alpha
[0.3.1-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.3.0-alpha...v0.3.1-alpha
[0.3.0-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.6-alpha...v0.3.0-alpha
[0.2.6-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.5-alpha...v0.2.6-alpha
[0.2.5-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.4-alpha...v0.2.5-alpha
[0.2.4-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.3-alpha...v0.2.4-alpha
[0.2.3-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.2-alpha...v0.2.3-alpha
[0.2.2-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.1-alpha...v0.2.2-alpha
[0.2.1-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.2.0-alpha...v0.2.1-alpha
[0.2.0-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.1.2-alpha...v0.2.0-alpha
[0.1.2-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.1.1-alpha...v0.1.2-alpha
[0.1.1-alpha]: https://github.com/Ferro-5G/slopculator/compare/v0.1.0-alpha...v0.1.1-alpha
[0.1.0-alpha]: https://github.com/Ferro-5G/slopculator/releases/tag/v0.1.0-alpha
