# Page API

The web app exposes `window.slopculator` for scripts and agents. Run `slopculator.help()` in the browser console for the method list.

```js
slopculator.evaluate('normalcdf(350, 500, 400, 50)')   // { ok: true, result: '0.81859461412', value, notes }
slopculator.addLine('zscore(180, 280, 40)')            // adds a line, returns it with its result
slopculator.lines()                                    // every line: { line, letter, text, result, value, error }
slopculator.setLines(['a = 2', 'y = a x'])             // replaces the sheet
slopculator.text()                                     // the sheet as plain text
slopculator.setSettings({ deg: false, places: 4, theme: 'dark' })
slopculator.usage('invNorm')                           // signature and usage
slopculator.graph.png()                                // graph PNG as a data URL
```

Each call reads the sheet as it is at that moment, so `setLines` followed by `lines()` returns the new lines with their answers.

`setSettings` takes the modes (`deg`, `sample`, `complex`, `lineNames`, `percentOf`), the display options (`exact`, `percent`, `places` from 0 to 15, or `null` for automatic) and `theme` (`system`, `light`, `dark`, or `oled` for dark on pure black). A value it can't use is ignored. `settings()` returns the ones in force.

`addLine`, `setLines` and `clear` are undo steps, like the same changes made by hand. `setSettings` is not.

## Opening lines from a URL

Opening `index.html#q=normalcdf(-inf,-2.5)&q=zscore(180,280,40)` (or `/app#q=...` on the hosted site) appends those lines to the open sheet as one undoable step.

- Limit: 50 lines, 1,000 characters each.
- Lines that define a name the sheet already defines or uses are skipped. A variable can share a built-in function's name, such as `total`, if the sheet doesn't use that function. Lines that redefine a built-in function or constant itself are added only to a sheet that uses no names.
- Only the `#` fragment is read (`?q=` is ignored), so browsers never send the math to a server.

Every control carries an accessible label, so tools like Playwright can drive the page by role and name (as `scripts/e2e.mjs` does).
