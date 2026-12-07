// Runs the built app (dist/index.html) in a browser and checks the things a person does first: type a line, plot one,
// drag a slider, undo, find a function, change a mode, save a sheet, reload. It is a smoke test, not a full audit:
// the math is covered by the unit tests, and this is here to notice a page that no longer works.
//
//   npm run build && node scripts/e2e.mjs
//   E2E_MATCH=slider node scripts/e2e.mjs    only the checks whose name includes "slider"
//   BROWSER=msedge node scripts/e2e.mjs      on a machine without Chrome
import { mkdirSync, readFileSync } from 'node:fs';
import { exposeKeys, launchBrowser } from './lib/app.mjs';

mkdirSync('.shots', { recursive: true });
const browser = await launchBrowser();
const results = [];
const errors = [];
// Served from a web origin, so storage and the clipboard behave as they do on the hosted copy.
const appUrl = 'http://localhost/';
const appHtml = readFileSync('dist/index.html');
const PHONE = { width: 390, height: 844 };

const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};
const composer = (page) => page.getByRole('textbox', { name: 'Math expression' });
const lines = (page) => page.evaluate(() => window.slopculator.lines());
const hasLine = (page, text, result) =>
  page.waitForFunction(([t, r]) => window.slopculator.lines().some((l) => l.text === t && (r === null || l.result === r)), [text, result ?? null]);
const lineCount = (page, n) => page.waitForFunction((count) => window.slopculator.lines().length === count, n);
async function enter(page, text) {
  await composer(page).fill(text);
  await composer(page).press('Enter');
  await hasLine(page, text);
}
const stored = (page, key) => page.evaluate((k) => localStorage.getItem(window.slopKeys[k]), key);
/** The sheet is written to storage a moment after the last change; this waits for that write. */
const saved = (page, text) => page.waitForFunction((t) => (localStorage.getItem(window.slopKeys.document) ?? '').includes(t), JSON.stringify(text).slice(1, -1));

async function openApp(page, hash = '') {
  await page.goto(appUrl + hash);
  await page.waitForFunction(() => !!window.slopculator);
}

/** @param opts.phone a 390 × 844 touch screen. @param opts.firstRun leaves the profile fresh, so the example shows. */
async function check(name, fn, { phone = false, firstRun = false, hash = '' } = {}) {
  if (process.env.E2E_MATCH && !name.includes(process.env.E2E_MATCH)) return;
  const context = await browser.newContext(phone
    ? { viewport: PHONE, isMobile: true, hasTouch: true, colorScheme: 'dark' }
    : { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  if (firstRun) await context.addInitScript(() => sessionStorage.setItem('e2e-first-run', '1'));
  await exposeKeys(context);
  await context.route((url) => url.origin === new URL(appUrl).origin && url.pathname === '/', (route) => route.fulfill({ contentType: 'text/html', body: appHtml }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: console: ${m.text()}`); });
  try {
    await openApp(page, hash);
    await fn(page, context);
    expect(await page.locator('[data-app-crashed]').count() === 0, 'the page fell back to its crash screen');
    results.push(`PASS  ${name}`);
  } catch (e) {
    results.push(`FAIL  ${name}: ${e.message.split('\n')[0]}`);
    await page.screenshot({ path: `.shots/e2e-fail-${name.replace(/\W+/g, '-')}.png` }).catch(() => {});
  }
  await context.close();
}

for (const phone of [false, true]) {
  const on = phone ? 'phone' : 'desktop';

  await check(`${on}: a typed line is answered`, async (page) => {
    await enter(page, '1/3 + 1/6');
    await hasLine(page, '1/3 + 1/6', '0.5');
    expect(await page.getByText('0.5', { exact: true }).first().isVisible(), 'the answer is on the page');
    expect(await composer(page).inputValue() === '', 'the composer is empty for the next line');
  }, { phone });

  await check(`${on}: a line with x is plotted`, async (page) => {
    await enter(page, 'a = 2');
    await enter(page, 'y = a x^2 - 1');
    await page.getByRole('region', { name: '2D Graph' }).locator('canvas').waitFor();
    const png = await page.evaluate(() => window.slopculator.graph.png());
    expect(png.startsWith('data:image/png') && png.length > 2000, 'the graph draws something');
  }, { phone });

  await check(`${on}: undo and redo step through the sheet`, async (page) => {
    await enter(page, '2 + 2');
    await enter(page, '3 + 3');
    await page.keyboard.press('Control+z');
    await lineCount(page, 1);
    await page.keyboard.press('Control+Shift+z');
    await lineCount(page, 2);
    // A switch of mode is not a step: undoing the line must leave radians on.
    await page.evaluate(() => window.slopculator.setSettings({ deg: false }));
    await page.keyboard.press('Control+z');
    await lineCount(page, 1);
    expect((await page.evaluate(() => window.slopculator.settings())).deg === false, 'undoing a line left the angle mode alone');
  }, { phone });

  await check(`${on}: the first visit shows the example, and Clear example removes it`, async (page) => {
    expect((await lines(page)).length > 0, 'a fresh profile opens on the example');
    await page.getByRole('button', { name: 'Clear example' }).click();
    await lineCount(page, 0);
    await page.getByRole('button', { name: 'Undo' }).first().click();
    await page.waitForFunction(() => window.slopculator.lines().length > 0);
  }, { phone, firstRun: true });
}

await check('a slider moves its line, and the whole move is one undo step', async (page) => {
  await enter(page, 'a = 2');
  await enter(page, 'b = a + 1');
  const slider = page.getByRole('slider', { name: 'Value for a' });
  await slider.focus();
  for (let i = 0; i < 3; i++) await slider.press('ArrowRight');
  await page.waitForFunction(() => window.slopculator.lines()[0].text !== 'a = 2');
  const moved = (await lines(page))[0].value;
  expect(moved > 2, `the slider raised a, got ${moved}`);
  expect((await lines(page))[1].value === moved + 1, 'the line that reads a followed');
  await composer(page).focus();
  await page.keyboard.press('Control+z');
  await hasLine(page, 'a = 2');
});

await check('a point built from two sliders drags on the graph, as one undo step', async (page) => {
  await enter(page, 'h = 3');
  await enter(page, 'k = 2');
  await enter(page, '(h, k)');
  const canvas = page.getByRole('region', { name: '2D Graph' }).locator('canvas');
  await canvas.waitFor();
  // The view eases into place after a line plots; the point is where two frames in a row agree it is.
  await page.waitForFunction(() => {
    const view = JSON.stringify(window.slopculator.graph.view());
    const settled = view === window.lastView;
    window.lastView = view;
    return settled;
  }, null, { polling: 'raf' });
  const view = await page.evaluate(() => window.slopculator.graph.view());
  const box = await canvas.boundingBox();
  const x = box.x + ((3 - view.xmin) / (view.xmax - view.xmin)) * box.width;
  const y = box.y + ((view.ymax - 2) / (view.ymax - view.ymin)) * box.height;
  const perUnit = box.width / (view.xmax - view.xmin);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + perUnit, y - perUnit, { steps: 6 });
  await page.mouse.move(x + 2 * perUnit, y - perUnit, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => window.slopculator.lines()[0].text !== 'h = 3');
  const [h, k] = (await lines(page)).map((line) => line.value);
  expect(Math.abs(h - 5) < 0.5 && Math.abs(k - 3) < 0.5, `the point went to about (5, 3), got (${h}, ${k})`);
  await composer(page).focus();
  await page.keyboard.press('Control+z');
  await hasLine(page, 'h = 3');
  await hasLine(page, 'k = 2');
});

await check('a plotted line can be taken off the graph and put back', async (page) => {
  await enter(page, 'y = x^2');
  // With its only curve hidden, a wide window has nothing to plot and goes back to the sheet alone.
  const graph = page.getByRole('region', { name: '2D Graph' });
  await graph.waitFor();
  await page.getByRole('button', { name: 'Hide from graph', exact: true }).click();
  await graph.waitFor({ state: 'detached' });
  expect((await lines(page)).length === 1, 'the line stays on the sheet');
  await page.getByRole('button', { name: 'Show on graph', exact: true }).click();
  await graph.waitFor();
  await composer(page).focus();
  await page.keyboard.press('Control+z');
  await graph.waitFor({ state: 'detached' });
});

await check('a table column headed by a formula shows what the engine works out', async (page) => {
  await page.getByRole('button', { name: 'Sheet actions' }).click();
  await page.getByRole('menuitem', { name: 'Add Data Table' }).click();
  const first = page.getByRole('textbox', { name: 'Column 1 name' });
  await first.waitFor();
  const x = await first.inputValue();
  await page.getByRole('textbox', { name: `${x} row 1` }).fill('3');
  await page.getByRole('textbox', { name: 'Column 2 name' }).fill(`${x}^2`);
  const worked = page.getByRole('status', { name: `${x}^2 row 1` });
  await worked.waitFor();
  expect((await worked.textContent()).trim() === '9', `the formula column shows 9, got ${await worked.textContent()}`);
});

await check('Find inserts a function into the composer', async (page) => {
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog').getByRole('combobox');
  await search.fill('normalcdf');
  await search.press('Enter');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('input[aria-label="Math expression"]').value.startsWith('normalcdf('));
});

await check('Modes changes how lines are answered', async (page) => {
  await enter(page, 'sin(30)');
  await hasLine(page, 'sin(30)', '0.5');
  await page.getByRole('button', { name: 'Modes' }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'Radians' }).click();
  await page.waitForFunction(() => window.slopculator.settings().deg === false);
  await page.waitForFunction(() => window.slopculator.lines()[0].result !== '0.5');
});

await check('a saved sheet survives a reload, and a new sheet can be undone', async (page) => {
  await enter(page, 'rate = 0.07');
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Sheet name' }).fill('Budget');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.waitForFunction(() => localStorage.getItem(window.slopKeys.current) === 'Budget');
  // An edit after saving goes into the named sheet too, not only into the working copy.
  await enter(page, 'rate * 1200');
  await page.waitForFunction(() => (localStorage.getItem(window.slopKeys.sessions) ?? '').includes('rate * 1200'));
  await page.reload();
  await page.waitForFunction(() => !!window.slopculator);
  await lineCount(page, 2);
  await page.getByRole('button', { name: /Budget/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'New', exact: true }).click();
  await lineCount(page, 0);
  await page.keyboard.press('Escape');
  await composer(page).focus();
  await page.keyboard.press('Control+z');
  await lineCount(page, 2);
  expect(await stored(page, 'current') === 'Budget', 'undoing New gave the sheet its name back');
});

await check('a link adds its lines once', async (page) => {
  await hasLine(page, '2*21', '42');
  expect(page.url() === appUrl, `the link's lines were cleared from the address, got ${page.url()}`);
  await saved(page, '2*21');
  await page.reload();
  await page.waitForFunction(() => !!window.slopculator);
  await lineCount(page, 1);
}, { hash: '#q=2*21' });

await check('settings from a script are checked before they are used', async (page) => {
  await enter(page, 'pi');
  for (const places of [-1, 1.5, 200000, 'many']) await page.evaluate((p) => window.slopculator.setSettings({ places: p }), places);
  expect((await page.evaluate(() => window.slopculator.settings())).places === null, 'a number of places out of range was not stored');
  await page.evaluate(() => window.slopculator.setSettings({ places: 3 }));
  await hasLine(page, 'pi', '3.142');
});

await check('another tab takes a sheet saved in this one', async (page, context) => {
  const other = await context.newPage();
  await openApp(other);
  await enter(page, '6 * 7');
  await other.waitForFunction(() => window.slopculator.lines().some((l) => l.text === '6 * 7'));
  await enter(other, '8 * 9');
  await hasLine(page, '8 * 9', '72');
});

await check('phone: the sheet steps aside for the graph and comes back', async (page) => {
  await enter(page, 'y = sin(x)');
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: 'Sheet', exact: true }).click();
  expect(await composer(page).isVisible(), 'the composer is back with the sheet');
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(scrollWidth <= clientWidth, 'the page does not scroll sideways');
}, { phone: true });

console.log(results.join('\n'));
console.log(`${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
process.exitCode = results.some((r) => r.startsWith('FAIL')) || errors.length ? 1 : 0;
