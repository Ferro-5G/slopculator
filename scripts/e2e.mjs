// Runs the built app (dist/index.html) in a browser and checks the things a person does first: type a line, plot one,
// drag a slider, undo, find a function, change a mode, save a sheet, reload. It is a smoke test, not a full audit:
// the math is covered by the unit tests, and this is here to notice a page that no longer works.
//
//   npm run build && node scripts/e2e.mjs
//   E2E_MATCH=slider node scripts/e2e.mjs    only the checks whose name includes "slider"
//   BROWSER=msedge node scripts/e2e.mjs      on a machine without Chrome
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { appUrl as fileUrl, exposeKeys, launchBrowser } from './lib/app.mjs';

mkdirSync('.shots', { recursive: true });
const browser = await launchBrowser();
const results = [];
const errors = [];
// Served from a web origin, so storage and the clipboard behave as they do on the hosted copy.
const appUrl = 'http://localhost/';
const appHtml = readFileSync('dist/index.html');
const PHONE = { width: 390, height: 844 };
/** A canvas the app draws, and not one of the glass renderer's. */
const PLOT = 'canvas:not([data-lg-canvas])';
/** Waits until the renderer has drawn every pane that shows. */
const drawn = (page) => page.waitForFunction(() => {
  const panes = [...document.querySelectorAll('.glass, .glass-thick')].filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().bottom > 0);
  return panes.length > 0 && panes.every((el) => el.hasAttribute('data-lg-entered'));
});
/** The brightness of each option of a switch just inside its left end, clear of the label. */
const cornerShades = async (page, group) => {
  const shot = `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
  return group.evaluate(async (el, src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return Object.fromEntries([...el.querySelectorAll('[role=radio]')].map((option) => {
      const box = option.getBoundingClientRect();
      const [r, g, b] = ctx.getImageData((box.x + 6) * devicePixelRatio, (box.y + box.height / 2) * devicePixelRatio, 1, 1).data;
      return [option.textContent, (r + g + b) / 3];
    }));
  }, shot);
};
const DESKTOP = { width: 1440, height: 900 };
const shots = process.env.PASS8_SHOTS;
const review = process.env.PASS13_SHOTS;
if (review) mkdirSync(review, { recursive: true });
const capture = (page, name, options = {}) => review && page.screenshot({ path: `${review}/${name}.png`, animations: 'disabled', ...options });
if (shots) {
  mkdirSync(shots, { recursive: true });
  writeFileSync(`${shots}/touch-hit-targets.log`, '');
}
const diagnostics = { error: 0, warning: 0, pageerror: 0, requestfailed: 0 };
const problem = (kind, name, detail) => {
  diagnostics[kind]++;
  errors.push(`${name}: ${kind}: ${detail}`);
};

const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};
const composer = (page) => page.getByRole('combobox', { name: 'Math expression' });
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
const storedName = (page, name) => page.waitForFunction((wanted) => (
  JSON.parse(localStorage.getItem(window.slopKeys.document) ?? '{}').sheetName === wanted
), name);
const sheetAction = async (page, name) => {
  await page.getByRole('button', { name: 'Sheet actions' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
};
/** The sheet is written to storage a moment after the last change; this waits for that write. */
const saved = (page, text) => page.waitForFunction((t) => (localStorage.getItem(window.slopKeys.document) ?? '').includes(t), JSON.stringify(text).slice(1, -1));

async function openApp(page, hash = '') {
  await page.goto(appUrl + hash);
  await page.waitForFunction(() => !!window.slopculator);
}

/** Adds `contentWidth(el)`: the scroll width without the glass canvases, which reach past their panes to draw a shadow. */
const measureContent = (context) => context.addInitScript(() => {
  const bare = new CSSStyleSheet();
  bare.replaceSync('[data-lg-canvas] { display: none !important; }');
  window.contentWidth = (el) => {
    document.adoptedStyleSheets.push(bare);
    try { return el.scrollWidth; } finally { document.adoptedStyleSheets.pop(); }
  };
});

/** @param opts.phone a 390 × 844 touch screen. @param opts.firstRun leaves the profile fresh, so the example shows. */
async function check(name, fn, { phone = false, viewport = phone ? PHONE : DESKTOP, firstRun = false, hash = '', platform, open = openApp } = {}) {
  if (process.env.E2E_MATCH && !name.includes(process.env.E2E_MATCH)) return;
  const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  if (firstRun) await context.addInitScript(() => sessionStorage.setItem('e2e-first-run', '1'));
  if (platform) await context.addInitScript((value) => Object.defineProperty(navigator, 'platform', { value }), platform);
  await exposeKeys(context);
  await measureContent(context);
  await context.route((url) => url.origin === new URL(appUrl).origin && url.pathname === '/', (route) => route.fulfill({ contentType: 'text/html', body: appHtml }));
  const page = await context.newPage();
  page.on('pageerror', (e) => problem('pageerror', name, e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problem(m.type(), name, m.text());
  });
  page.on('requestfailed', (r) => problem('requestfailed', name, `${r.failure()?.errorText} ${r.url()}`));
  try {
    await open(page, hash);
    await fn(page, context);
    expect(await page.locator('[data-app-crashed]').count() === 0, 'the page fell back to its crash screen');
    results.push(`PASS  ${name}`);
  } catch (e) {
    results.push(`FAIL  ${name}: ${e.message.split('\n')[0]}`);
    if (process.env.E2E_MATCH) process.stderr.write(`${e.stack}\n`);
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
    await page.getByRole('region', { name: '2D Graph' }).locator(PLOT).waitFor();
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
  const canvas = page.getByRole('region', { name: '2D Graph' }).locator(PLOT);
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

for (const phone of [false, true]) {
  await check(`adding tables preserves existing names and answers on ${phone ? 'phone' : 'desktop'}`, async (page) => {
    await sheetAction(page, 'Add Data Table');
    await enter(page, 'mean(x1)');
    await hasLine(page, 'mean(x1)', '2.5');
    await enter(page, 'y2 = 4');
    await sheetAction(page, 'Add Data Table');
    const headers = () => page.locator('thead input').evaluateAll((inputs) => inputs.map((field) => field.value));
    expect((await headers()).join() === 'x1,y1,x3,y3', 'a new table uses the first available pair');
    await hasLine(page, 'mean(x1)', '2.5');
    await hasLine(page, 'y2 = 4', '4');
    await page.locator('[data-toast] button', { hasText: 'Undo' }).click();
    await lineCount(page, 3);
    expect((await headers()).join() === 'x1,y1', 'one undo removes only the second table');
    await hasLine(page, 'mean(x1)', '2.5');
  }, { phone });
}

for (const phone of [false, true]) {
  await check('table data: import, paste, fit and undo on ' + (phone ? 'phone' : 'desktop'), async (page) => {
    const paste = (input, source) => input.evaluate((field, text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, source);
    await enter(page, 'x1 = 7');
    const chooser = page.waitForEvent('filechooser');
    await sheetAction(page, 'Import CSV or TSV…');
    await (await chooser).setFiles({ name: 'readings.csv', mimeType: 'text/csv', buffer: Buffer.from('x,y\r\n1,5\r\n2,7\r\n3,9\r\n4,11\r\n') });
    const table = page.locator('article[data-kind="table"]').first();
    await table.getByLabel('y2 row 4').waitFor();
    expect(await table.getByLabel('x2 row 1').inputValue() === '1', 'the imported table uses the next free pair');
    await table.getByRole('button', { name: 'Line options' }).click();
    await page.getByRole('menuitem', { name: 'Linear fit', exact: true }).click();
    await hasLine(page, 'y2 ~ m * x2 + b');
    await enter(page, 'm + b');
    await hasLine(page, 'm + b', '5');
    await paste(table.getByLabel('x2 row 4'), '4\t11\n5\t13\n6\t15');
    await table.getByLabel('y2 row 6').waitFor();
    expect(await table.getByLabel('y2 row 6').inputValue() === '15', 'paste extended the table');
    await composer(page).press('Control+z');
    await table.getByLabel('y2 row 5').waitFor({ state: 'detached' });
    expect(await table.getByLabel('y2 row 4').inputValue() === '11', 'one undo restored the entire rectangle');
    await paste(composer(page), '\uFEFF\r\n  \r\ntime\tprice\r\n1\t5\r\n2\t6');
    await page.getByLabel('price row 2').waitFor();
    expect(await page.locator('article[data-kind="table"]').last().getByText(/E\(X\)/).count() === 0, 'price is not a probability column');
    await hasLine(page, 'x1 = 7', '7');
    await hasLine(page, 'm + b', '5');
    await page.locator('input[accept*="csv"]').setInputFiles({
      name: 'broken.csv', mimeType: 'text/csv', buffer: Buffer.from('x,y\n1,"2'),
    });
    await page.getByText('Check the quotes in the CSV file.', { exact: true }).first().waitFor({ state: 'attached' });
    expect(await page.locator('article[data-kind="table"]').count() === 2, 'bad data leaves the sheet alone');
  }, { phone });
}

async function waitForSoftwareSurface(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('[data-plot-renderer="canvas"] canvas');
    const swatch = document.querySelector('.spatial-row [aria-label="Saddle"][aria-pressed=true] > span');
    if (!canvas || !swatch) return false;
    // The curve alone must not satisfy the context-loss check. Near z = 0, faces match the saddle's swatch.
    const [r, g, b] = getComputedStyle(swatch).backgroundColor.match(/\d+/g).map(Number);
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let pixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - r) < 20 && Math.abs(data[i + 1] - g) < 20 && Math.abs(data[i + 2] - b) < 20 && data[i + 3] === 255) pixels++;
    }
    return pixels > 0.01 * Math.min(canvas.width, canvas.height) ** 2;
  });
}

for (const phone of [false, true]) {
  await check('3D Graph: rotate, zoom and reuse a formula on ' + (phone ? 'phone' : 'desktop'), async (page, context) => {
    await enter(page, 'a = 5');
    await enter(page, 'z = (x^2 - y^2) / a');
    await page.evaluate(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        const ctx = get.apply(this, args);
        if (args[0] === 'webgl2') window.has3dContext = !!ctx;
        return ctx;
      };
    });
    await sheetAction(page, '3D Graph…');
    const dialog = page.getByRole('dialog', { name: '3D Graph' });
    const plot = dialog.locator('[data-plot-renderer]');
    const button = (name) => dialog.getByRole('button', { name, exact: true });
    await dialog.getByText('z = (x^2 - y^2) / a', { exact: true }).waitFor();
    await page.waitForFunction(() => window.has3dContext !== undefined);
    if (await page.evaluate(() => window.has3dContext)) await dialog.locator('[data-plot-renderer="three"]').waitFor();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the plot and controls fit the dialog');
    await capture(page, phone ? '3d-phone' : '3d-desktop');
    const axis = () => plot.getByText('x', { exact: true }).getAttribute('style');
    const home = await axis();
    await plot.press('ArrowRight');
    expect(await axis() !== home, 'keyboard orbit changes projection');
    await button('Reset view').click();
    expect(await axis() === home, 'reset restores exact view');
    const box = await plot.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    if (phone) {
      const session = await context.newCDPSession(page);
      for (const [type, touchPoints] of [['touchStart', [{ x, y }]], ['touchMove', [{ x: x + 70, y: y + 30 }]], ['touchEnd', []]]) {
        await session.send('Input.dispatchTouchEvent', { type, touchPoints });
      }
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 70, y + 30, { steps: 4 });
      await page.mouse.up();
    }
    const after = await axis();
    expect(after !== home, 'drag rotates');
    await button('Zoom in').click();
    expect(await axis() !== after, 'zoom moves the labels');
    await button('Vector').click();
    await button('Point').click();
    await button('Helix').click();
    expect(await dialog.locator('[aria-pressed=true]').count() === 4, 'the three examples join the sheet surface');
    const curve = await button('Helix').locator('code').innerText();
    await button('Add Helix to sheet').click();
    await hasLine(page, curve);
    await lineCount(page, 3);
    const row = page.locator('article[data-row-id]').last();
    if (phone) await row.locator('.row-main').click();
    else await row.hover();
    await row.getByRole('button', { name: 'Line options' }).click();
    await page.getByRole('menuitem', { name: 'Show in 3D', exact: true }).click();
    await dialog.getByText(curve, { exact: true }).waitFor();
    expect(await button('Line 3').getAttribute('aria-pressed') === 'true', 'Show in 3D starts with that sheet line');
    expect(await plot.locator('canvas[data-mesh]').count() === 0, 'a curve alone does not open a WebGL context');
    if (!phone && await page.evaluate(() => window.has3dContext)) {
      await button('Saddle').click();
      const gpu = dialog.locator('[data-plot-renderer="three"] canvas[data-mesh]');
      const lost = await gpu.evaluate((canvas) => {
        const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
        extension?.loseContext();
        return !!extension;
      });
      if (lost) await waitForSoftwareSurface(page);
    }
    await button('Close').click();
    await lineCount(page, 3);
    await hasLine(page, 'a = 5', '5');
  }, { phone });
}

for (const phone of [false, true]) {
  await check('3D Graph: the note under a surface opens it on ' + (phone ? 'phone' : 'desktop'), async (page) => {
    await enter(page, 'z = x^2 - y^2');
    await page.getByRole('button', { name: 'Surface in 3D Graph' }).click();
    const dialog = page.getByRole('dialog', { name: '3D Graph' });
    expect(await dialog.getByRole('button', { name: 'Line 1' }).getAttribute('aria-pressed') === 'true', 'the line is the plot that shows');
    const breaks = await dialog.getByRole('button', { name: 'Helix', exact: true }).locator('code span').evaluateAll((parts) => (
      parts.map((el) => ({ text: el.textContent, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) }))
    ));
    expect(breaks.some((part) => part.text.endsWith('π)') || part.text.endsWith('3)')) && breaks.every((part) => part.lines === 1), 'no term of the helix breaks in two');
  }, { phone });
}

await check('light: the selected side of a header switch stands out from its track', async (page) => {
  await enter(page, 'y = x');
  await sheetAction(page, 'Switch to Light Mode');
  const group = page.getByRole('radiogroup', { name: 'Angle unit' });
  const stands = async () => {
    const shade = await cornerShades(page, group);
    return Math.abs(shade.Deg - shade.Rad);
  };
  expect(await stands() >= 12, `the chosen side differs from the track before the renderer starts or without it (${await stands()})`);
  await drawn(page);
  expect(await stands() >= 12, `and once the renderer draws it (${await stands()})`);
});

await check('desktop wires: a line steps right for what it reads, and the wire follows a card that grows', async (page) => {
  for (const line of ['r = 4', 'A = pi * r^2', '12 * 7', 'V = A * 10']) await enter(page, line);
  const read = () => page.evaluate(() => {
    const cards = [...document.querySelectorAll('.sheet-col > [data-row-id]')].map((el) => el.getBoundingClientRect());
    const column = document.querySelector('.sheet-col').getBoundingClientRect();
    const ends = [...document.querySelectorAll('.sheet-col .ph-wires g')].map((g) => ['.w-from', '.w-to'].map((end) => {
      const c = g.querySelector(end);
      return { x: column.left + c.cx.baseVal.value, y: column.top + c.cy.baseVal.value };
    }));
    return { cards: cards.map(({ left, right, top, bottom }) => ({ left, right, top, bottom })), ends };
  });
  // The last line glides in, so its own box settles after its wire.
  await page.evaluate(() => Promise.allSettled(document.querySelector('.sheet-col').getAnimations({ subtree: true }).map((a) => a.finished)));
  const joined = ({ cards, ends }) => ends.length === 2 && [[0, 1], [1, 3]].every(([a, b], i) =>
    Math.abs(ends[i][0].y - cards[a].bottom) <= 1.5 && Math.abs(ends[i][1].x - cards[b].left) <= 1.5
    && ends[i][1].y > cards[b].top && ends[i][1].y < cards[b].bottom);
  const before = await read();
  expect(joined(before), `each wire joins two cards: ${JSON.stringify(before)}`);
  const [r, area, plain, volume] = before.cards;
  expect(area.left - r.left === 24 && volume.left - r.left === 48 && plain.left === r.left, 'each card steps right for the line above that it reads');
  expect(new Set(before.cards.map((c) => c.right)).size === 1, 'every card ends at the same right edge');
  await page.locator('.row-slider button').last().click();
  await page.waitForFunction((y) => document.querySelector('.sheet-col .ph-wires .w-from').cy.baseVal.value > y + 10,
    before.ends[0][0].y - before.cards[0].top, { timeout: 3000 });
  const after = await read();
  expect(after.cards[0].bottom > before.cards[0].bottom + 10 && joined(after), `the wires follow the taller card: ${JSON.stringify(after)}`);
});

await check('desktop: a right click opens the line menu, and a field in the card keeps the browser\'s own', async (page) => {
  await enter(page, 'r = 4');
  await enter(page, '2 * r');
  const cards = page.locator('.sheet-col > [data-row-id]');
  await cards.nth(1).locator('.row-main').click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Move up' }).click();
  await page.waitForFunction(() => document.querySelector('.sheet-col > [data-row-id]').textContent.includes('2'));
  expect(await cards.count() === 2 && await cards.first().getAttribute('data-kind') === 'line', 'Move up puts the line above its slider');
  await cards.nth(1).locator('.row-slider button').last().click();
  const field = page.locator('[data-slider-bounds] input').first();
  await field.evaluate((el) => el.addEventListener('contextmenu', (e) => setTimeout(() => { window.ownMenu = !e.defaultPrevented; })));
  await field.click({ button: 'right' });
  await page.waitForFunction(() => window.ownMenu !== undefined);
  expect(await page.evaluate(() => window.ownMenu) && await page.getByRole('menu').count() === 0, 'a field opens the browser\'s menu and not the line\'s');
});

await check('phone: holding a line opens its menu, and swiping a sheet down puts it away', async (page, context) => {
  await enter(page, '12 * 7');
  const session = await context.newCDPSession(page);
  const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  const line = await page.locator('.ph-block .row-main').first().boundingBox();
  await touch('touchStart', line.x + 20, line.y + line.height / 2);
  await page.getByRole('menuitem', { name: 'Duplicate' }).waitFor();
  await page.waitForTimeout(700); // a slow finger: the library closed the menu on a release this late
  await touch('touchEnd');
  expect(await page.getByRole('toolbar', { name: 'Line actions' }).count() === 0, 'letting go does not also select the line');
  await page.getByRole('menuitem', { name: 'Duplicate' }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.ph-block').length === 2);

  await page.getByRole('button', { name: 'Modes' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Modes & Appearance' });
  await sheet.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
  const box = await sheet.boundingBox();
  expect(Math.abs(box.y + box.height - (844 - 8)) <= 1 && box.x === 8, `the sheet floats off the bottom edge: ${JSON.stringify(box)}`);
  const pull = async (distance) => {
    await touch('touchStart', 195, box.y + 20);
    for (let i = 1; i <= 10; i++) await touch('touchMove', 195, box.y + 20 + distance * i / 10);
    await touch('touchEnd');
  };
  await pull(box.height * 0.7);
  await sheet.waitFor({ state: 'detached' });
}, { phone: true });

for (const phone of [false, true]) {
  await check(`glass: ${phone ? 'phone' : 'desktop'} panes are glass, and High Contrast or Reduce Transparency makes them solid`, async (page, context) => {
    await enter(page, 'y = x');
    const panes = () => page.locator('.glass:visible, .glass-thick:visible').evaluateAll((all) => all.map((el) => {
      const { backdropFilter, backgroundColor } = getComputedStyle(el);
      return { name: el.className, drawn: el.hasAttribute('data-lg-entered'), blurs: backdropFilter.includes('blur'), solid: !/^rgba|\/ 0?\.\d/.test(backgroundColor) };
    }));
    await page.getByRole('button', { name: 'Modes' }).click();
    await drawn(page);
    const glass = await panes();
    expect(glass.length >= 5 && glass.some((p) => p.name.includes('dialog-glass')), `the page and its dialog are glass (${glass.length} panes)`);
    expect(glass.every((p) => p.drawn && !p.blurs), `the renderer draws every pane, and none is blurred twice: ${glass.filter((p) => !p.drawn || p.blurs).map((p) => p.name)}`);
    const solid = async (why) => {
      await page.waitForFunction(() => !document.querySelector('[data-lg-canvas]'));
      // Cards and buttons fade to their new ground.
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished)));
      const plain = await panes();
      expect(plain.every((p) => !p.drawn && !p.blurs && p.solid), `every pane is solid with ${why}: ${plain.filter((p) => p.drawn || p.blurs || !p.solid).map((p) => p.name)}`);
    };
    const contrast = page.getByRole('switch', { name: 'High Contrast' });
    await contrast.click();
    await solid('High Contrast');
    await contrast.click();
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await solid('Reduce Transparency');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('combobox', { name: 'Math expression' }).pressSequentially('si');
    await page.getByRole('option').first().waitFor();
    if (!phone) await page.getByRole('button', { name: 'Modes' }).hover();
    await solid('Reduce Transparency, a pointer over a button and suggestions open');
    await session.send('Emulation.setEmulatedMedia', { features: [] });
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished)));
    await drawn(page);
    const options = (await panes()).filter((p) => p.name.includes('composer-option'));
    expect(options.length > 0 && options.every((p) => p.drawn), 'suggestions are glass too');
    if (!phone) {
      await page.keyboard.press('ArrowDown');
      const chosen = page.locator('.composer-option[aria-selected="true"]');
      const fill = () => chosen.evaluate((el) => getComputedStyle(el).getPropertyValue('--glass-tint'));
      const before = await fill();
      await chosen.hover();
      expect(await fill() === before, 'the chosen suggestion keeps its accent under a pointer');
    }
  }, { phone });
}

await check('3D Graph: a 320px screen without WebGL still draws a surface', async (page) => {
  await page.evaluate(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) {
      return args[0] === 'webgl2' ? null : get.apply(this, args);
    };
  });
  await sheetAction(page, '3D Graph…');
  const dialog = page.getByRole('dialog', { name: '3D Graph' });
  await dialog.getByRole('button', { name: 'Add Saddle to sheet' }).waitFor();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), 'controls fit on a 320px screen');
  await waitForSoftwareSurface(page);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await lineCount(page, 0);
}, { phone: true, viewport: { width: 320, height: 640 } });

const comparisonViews = [{ name: 'desktop' }, { name: 'phone', phone: true }];
if (existsSync('src-tauri/e2e.mjs')) {
  const shell = await import('../src-tauri/e2e.mjs');
  await shell.default({ check, expect, lines });
  comparisonViews.push(shell.minimumWindow);
}
for (const { name, phone = false, viewport, open } of comparisonViews) {
  await check('3D Graph: compare sheet plots and apply ranges on ' + name, async (page) => {
    const sources = ['z = (x^2 - y^2) / 5', 'z = (x + y) / 3', 'r(t) = (cos(t), sin(t), t)', '[3, -2, 4]', '(8, 3, 4)'];
    await page.evaluate(({ rows, deg }) => {
      window.slopculator.setSettings({ deg });
      window.slopculator.setLines(rows);
    }, { rows: sources, deg: phone });
    await lineCount(page, sources.length);
    const original = await lines(page);
    await sheetAction(page, '3D Graph…');
    const dialog = page.getByRole('dialog', { name: '3D Graph' });
    const plot = dialog.locator('[data-plot-renderer]');
    const button = (name) => dialog.getByRole('button', { name, exact: true });
    const tab = (name) => dialog.getByRole('tab', { name, exact: true });
    const input = (name) => dialog.getByRole('textbox', { name, exact: true });
    const scale = () => dialog.locator('.spatial-scale span').allTextContents();
    const visible = () => dialog.locator('[aria-pressed=true]').count();
    const press = (control) => phone ? control.tap() : control.click();
    const turn = phone ? '360' : '2π';
    await button('Line 1').waitFor();
    expect(await visible() === 1, 'only the first plot is sampled on open');
    for (const n of [2, 3, 4, 5]) await press(button('Line ' + n));
    expect(await visible() === 5, 'five sheet plots are selected at once');
    expect((await scale()).includes('x −5…8'), 'the distant point expands the shared x axis');
    const colors = await dialog.locator('[aria-pressed=true]').evaluateAll((items) =>
      items.map((item) => getComputedStyle(item.firstElementChild).backgroundColor));
    expect(new Set(colors).size === 5, 'every plot has its own legend color');
    // Read real path pixels above the mesh, including the software canvas when WebGL is unavailable.
    const painted = await plot.locator(`${PLOT}:visible`).last().evaluate((canvas, inks) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return inks.every((ink) => {
        const [r, g, b] = ink.match(/\d+/g).map(Number);
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] === r && data[i + 1] === g && data[i + 2] === b && data[i + 3] === 255) return true;
        }
        return false;
      });
    }, colors.slice(2));
    expect(painted, 'the curve, vector and point are drawn in their legend colors');
    await capture(page, '3d-compare-' + name);
    await press(button('Line 5'));
    expect((await scale()).includes('x ±5'), 'hiding a point refits visible plots');
    await press(tab('Ranges'));
    expect(await input('t max').inputValue() === turn, 'the default t range follows the angle unit');
    await input('x min').fill('2');
    await input('x max').fill('2');
    await press(button('Apply'));
    await dialog.getByRole('alert').waitFor();
    expect(await input('x max').getAttribute('aria-invalid') === 'true', 'the invalid endpoint is marked');
    expect((await scale()).includes('x ±5'), 'a failed edit keeps the last good samples');
    await input('x min').fill('-3');
    await input('x max').fill('6');
    await input('y min').fill('-4');
    await input('y max').fill('3');
    await input('t max').fill(phone ? '90' : 'pi');
    await capture(page, '3d-ranges-' + name);
    await input('t max').press('Enter');
    await button('Line 1').waitFor();
    const fitted = await scale();
    expect(fitted.includes('x −3…6') && fitted.includes('y −4…3'), 'both surface ranges changed');
    expect(fitted.at(-1) === (phone ? 't 0…90°' : 't 0…π'), 'the curve now uses the edited interval');
    expect(await visible() === 4, 'applying a range preserves visibility');
    if (!phone) {
      expect(await tab('Plots').evaluate((el) => el === document.activeElement), 'Apply returns keyboard focus to Plots');
      await page.keyboard.press('ArrowRight');
      expect(await input('t max').inputValue() === 'π', 'a pi fraction survives reopening the editor');
      await input('t max').fill('99');
      await page.keyboard.press('Escape');
      await button('Line 1').waitFor();
      expect(isDeepStrictEqual(await scale(), fitted), 'Escape cancels an edit without closing the viewer');
    }
    await press(tab('Ranges'));
    await press(button('Defaults'));
    await press(button('Cancel'));
    expect(isDeepStrictEqual(await scale(), fitted), 'cancel discards the draft defaults');
    await press(tab('Ranges'));
    await press(button('Defaults'));
    await press(button('Apply'));
    expect((await scale()).includes('x ±5'), 'applying defaults restores the surface ranges');
    for (const n of [1, 2, 3, 4]) await press(button('Line ' + n));
    await dialog.getByText('Choose a plot', { exact: true }).waitFor();
    expect(await visible() === 0, 'the final plot can be hidden');
    await press(button('Line 2'));
    expect(await visible() === 1, 'a plot can be restored');
    await press(button('Close'));
    expect(isDeepStrictEqual(await lines(page), original), 'comparison and range edits never mutate the sheet');
  }, { phone, viewport, open });
}

for (const [width, height, keyboard] of [[320, 568, 254], [568, 320, 0], [844, 390, 210]]) {
  await check('3D Graph: touch controls fit at ' + width + 'x' + height, async (page) => {
    await sheetAction(page, '3D Graph…');
    const dialog = page.getByRole('dialog', { name: '3D Graph' });
    await dialog.getByRole('button', { name: 'Helix', exact: true }).tap();
    await dialog.getByRole('tab', { name: 'Ranges' }).tap();
    const area = await dialog.locator('[data-plot-renderer]').boundingBox();
    expect(area.width >= 180 && area.height >= 110, 'the preview stays large enough to rotate while editing');
    const controls = dialog.locator('input,button:visible');
    const fitted = () => controls.evaluateAll((items) => items.every((item) => {
      const { left, right, top, bottom, height, width } = item.getBoundingClientRect();
      const center = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return height >= 44 && width >= 44 && item.contains(center) && left >= 0 && right <= innerWidth && top >= 0 && bottom <= visualViewport.height;
    }));
    expect(await fitted(), 'all six inputs and their actions have reachable 44px touch targets');
    await dialog.getByRole('textbox', { name: 'y min' }).fill('-8');
    if (keyboard) {
      // iOS shrinks the visual viewport without changing the layout viewport.
      await dialog.getByRole('textbox', { name: 't max' }).tap();
      await page.evaluate((covered) => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - covered });
        visualViewport.dispatchEvent(new Event('resize'));
      }, keyboard);
      await page.waitForFunction((n) => document.querySelector('.spatial-dialog').style.getPropertyValue('--keyboard-inset') === n + 'px', keyboard);
      expect(await fitted(), 'the keyboard leaves all bounds and Apply in reach');
    }
    await dialog.getByRole('button', { name: 'Apply', exact: true }).tap();
    if (keyboard) await page.evaluate(() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await dialog.getByText('y −8…5', { exact: true }).waitFor();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the sheet does not scroll horizontally');
    await dialog.getByRole('button', { name: 'Close' }).tap();
  }, { phone: true, viewport: { width, height } });
}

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
  await storedName(page, 'Budget');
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
  await storedName(page, 'Budget');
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

await check('phone: the graph is a block on the canvas that opens whole, and Done closes it', async (page) => {
  await enter(page, 'y = sin(x)');
  await page.getByRole('button', { name: 'Open graph' }).click();
  await page.getByRole('button', { name: 'Reset view' }).waitFor();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Reset view' }).waitFor({ state: 'detached' });
  expect(await composer(page).isVisible(), 'the composer is back with the lines');
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(scrollWidth <= clientWidth, 'the page does not scroll sideways');
}, { phone: true });

await check('phone: a line just entered is in view above the keys', async (page) => {
  for (let i = 1; i <= 8; i++) await enter(page, `${i} + ${i}`);
  const inView = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-row-id]')];
    const last = cards.at(-1).getBoundingClientRect();
    const canvas = cards[0].closest('.ph-canvas').getBoundingClientRect();
    const header = document.querySelector('.ph-header button').getBoundingClientRect();
    return last.top >= header.bottom && last.bottom <= canvas.bottom + 1;
  });
  expect(inView, 'the newest line is on the canvas, clear of the header and the keys');
}, { phone: true });

await check('phone: narrow 320px header and tabs fit, high contrast rims keys, and long edits keep the caret in view', async (page) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const fit = await page.evaluate(() => {
    const h = document.querySelector('.ph-header');
    const strip = document.querySelector('.ph-tabstrip');
    const rightClip = [...h.children].some((el) => el.getBoundingClientRect().right > window.innerWidth + 1);
    const ac = document.querySelector('.ph-tab-ac').getBoundingClientRect();
    return { rightClip, tabsOverflow: strip.scrollWidth > strip.clientWidth + 2, tabsContained: strip.getBoundingClientRect().right <= ac.left && ac.right <= innerWidth };
  });
  expect(!fit.rightClip, 'header controls stay inside 320px');
  expect(!fit.tabsOverflow && fit.tabsContained, 'all keypad tabs including HVAC fit inside 320px without clipping');
  const pad = page.getByRole('radio', { name: '123', exact: true });
  const hvac = page.getByRole('radio', { name: 'HVAC', exact: true });
  await pad.press('End');
  expect(await hvac.evaluate((tab) => {
    const strip = tab.closest('.ph-tabstrip').getBoundingClientRect();
    const rect = tab.getBoundingClientRect();
    return document.activeElement === tab && tab.getAttribute('aria-checked') === 'true' && rect.left >= strip.left && rect.right <= strip.right + 1;
  }), 'the last category scrolls fully into view and can be selected');
  await hvac.press('Home');
  expect(await page.getByRole('button', { name: /^File,/ }).count() === 1, 'the File menu name starts with its visible label');
  expect(await page.getByRole('button', { name: /^AC,/ }).count() === 1, 'the clear key name starts with AC');

  await page.getByRole('button', { name: 'Modes' }).click();
  await page.getByRole('switch', { name: 'High Contrast' }).click();
  await page.keyboard.press('Escape');
  const keyBorder = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ph-key')).borderTopWidth));
  expect(keyBorder >= 2, `high contrast keys draw a 2px rim, got ${keyBorder}`);

  await enter(page, '123456789 * 987654321 + sqrt(2) + pi^3');
  await page.locator('.ph-block').first().click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const caretVisible = await page.evaluate(() => {
    const line = document.querySelector('.ph-line').getBoundingClientRect();
    const caret = document.querySelector('.ph-line .composer-caret').getBoundingClientRect();
    return caret.left >= line.left - 1 && caret.right <= line.right + 1;
  });
  expect(caretVisible, 'editing a long expression keeps the caret visible inside the composer');

  // Holding backspace clears the line, matching mobile.
  const back = page.locator('.ph-key[data-action="back"]');
  await back.dispatchEvent('pointerdown');
  await page.waitForFunction(() => document.querySelector('input[aria-label="Math expression"]').value === '');
  await back.dispatchEvent('pointerup');
  const variable = 'morning' + 'TemperatureReading'.repeat(12);
  await page.evaluate((name) => window.slopculator.setLines([`${name} = 1`, `${name}+1`]), variable);
  const dependent = page.locator('.ph-block[data-kind="line"]');
  await dependent.waitFor();
  expect(await dependent.evaluate((el) => {
    const card = el.getBoundingClientRect(), column = el.closest('.ph-col').getBoundingClientRect();
    return card.left > column.left && card.right <= column.right + 1;
  }), 'a long dependent line leaves room for its indent');
}, { phone: true });

await check('phone: Duplicate adds a copy with toast above the composer, and Add Data Table reveals the table', async (page) => {
  for (let i = 1; i <= 5; i++) await enter(page, `${i} * 10`);
  await page.locator('.ph-block').first().click();
  await page.locator('.ph-actions button', { hasText: 'Duplicate' }).click();
  await lineCount(page, 6);
  const toastAbove = await page.evaluate(() => {
    const t = document.querySelector('[data-toast]').getBoundingClientRect();
    const c = document.querySelector('.ph-composer').getBoundingClientRect();
    return t.bottom <= c.top + 1;
  });
  expect(toastAbove, 'phone toast sits above the composer instead of covering top lines');
  expect((await page.getByRole('status').filter({ hasText: 'Duplicated line' }).count()) === 1, 'a stable status region carries the toast message');
  await page.locator('[data-toast] button', { hasText: 'Undo' }).click();
  await lineCount(page, 5);

  await page.getByRole('button', { name: 'Sheet actions' }).click();
  await page.getByRole('menuitem', { name: 'Add Data Table' }).click();
  await page.waitForFunction(() => !!document.querySelector('[data-kind="table"]'));
  const tableInView = await page.evaluate(() => {
    const t = document.querySelector('[data-kind="table"]').getBoundingClientRect();
    const c = document.querySelector('.ph-composer').getBoundingClientRect();
    return t.top < c.top - 40 && t.bottom <= c.top + 8;
  });
  expect(tableInView, 'newly added data table scrolls into view above the composer');
}, { phone: true });

for (const phone of [false, true]) {
  await check('header glass: pointer, keyboard and motion preferences on ' + (phone ? 'phone' : 'desktop'), async (page, context) => {
    await drawn(page);
    const angle = page.getByRole('radiogroup', { name: 'Angle unit' });
    expect(await page.locator('[data-lg-segmented]').count() === (phone ? 1 : 2), 'the header switches are glass');
    const degrees = angle.getByRole('radio', { name: 'Deg' });
    const radians = angle.getByRole('radio', { name: 'Rad' });
    const chosen = async (option) => await option.getAttribute('aria-checked') === 'true';
    await degrees.press('ArrowRight');
    expect(await chosen(radians), 'arrow key changes the real radio');
    await radians.press('Home');
    expect(await chosen(degrees), 'Home goes back to the first');
    const session = phone && await context.newCDPSession(page);
    const touch = (type, pt) => session.send('Input.dispatchTouchEvent', { type, touchPoints: pt ? [pt] : [] });
    const drag = async (start, end) => {
      const [from, to] = (await Promise.all([start.boundingBox(), end.boundingBox()])).map((box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }));
      if (phone) {
        await touch('touchStart', from);
        for (let i = 1; i <= 5; i++) await touch('touchMove', { x: from.x + (to.x - from.x) * i / 5, y: from.y });
        await touch('touchEnd');
      } else {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 5 });
        await page.mouse.up();
      }
    };
    await drag(degrees, radians);
    await angle.locator('[aria-checked="true"]', { hasText: 'Rad' }).waitFor();
    await (phone ? degrees.tap() : degrees.click());
    expect(await chosen(degrees), 'a press after a drag still changes units');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('[data-lg-segmented]').first().waitFor({ state: 'detached' });
    await drag(degrees, radians);
    expect(await chosen(radians), 'reduced motion keeps drag selection');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.getByRole('button', { name: 'Modes' }).click();
    await page.getByRole('switch', { name: 'High Contrast' }).click();
    await page.keyboard.press('Escape');
    expect(await page.locator('[data-lg-segmented]').count() === 0, 'high contrast leaves solid switches');
    await drag(radians, degrees);
    expect(await chosen(degrees), 'high contrast keeps drag selection');
  }, { phone });
}

await check('glass: without WebGL the panes blur and the switches still work', async (page) => {
  await page.addInitScript(() => { delete HTMLCanvasElement.prototype.transferControlToOffscreen; });
  await page.reload();
  await page.waitForFunction(() => !!window.slopculator);
  await page.locator('[data-lg-fallback]').first().waitFor();
  const group = page.getByRole('radiogroup', { name: 'Angle unit' });
  await group.getByRole('radio', { name: 'Rad' }).click();
  expect(await page.evaluate(() => !window.slopculator.settings().deg), 'the angle mode changed without WebGL');
  await group.getByRole('radio', { name: 'Rad' }).dragTo(group.getByRole('radio', { name: 'Deg' }));
  expect(await page.evaluate(() => window.slopculator.settings().deg), 'drag still works without WebGL');
  const panes = await page.locator('.glass:visible').evaluateAll((all) => all.map((el) => getComputedStyle(el).backdropFilter));
  expect(panes.length > 0 && panes.every((filter) => filter.includes('blur')), `every pane keeps the stylesheet's blur: ${panes}`);
  const shade = await cornerShades(page, group);
  expect(Math.abs(shade.Deg - shade.Rad) >= 12, `the chosen side stands out: ${JSON.stringify(shade)}`);
});

await check('desktop: layout switch moves between Sheet, Both, and Graph, and Modes opens with OLED on and one Close button', async (page) => {
  await enter(page, 'y = x^2');
  const layout = page.getByRole('radiogroup', { name: 'Layout' });
  await layout.getByRole('radio', { name: 'Sheet' }).click();
  expect(await page.getByRole('region', { name: '2D Graph' }).count() === 0, 'Sheet hides the graph');
  await layout.getByRole('radio', { name: 'Graph' }).click();
  expect(await page.getByRole('region', { name: '2D Graph' }).count() === 1, 'Graph shows full-screen graph');
  await layout.getByRole('radio', { name: 'Both' }).click();
  expect(await page.getByRole('region', { name: '2D Graph' }).count() === 1 && await composer(page).isVisible(), 'Both shows sheet over graph');

  await page.getByRole('button', { name: 'Modes' }).click();
  const dialog = page.getByRole('dialog');
  const oled = dialog.getByRole('switch', { name: 'Pure Black OLED' });
  expect((await oled.getAttribute('aria-checked')) === 'true', 'Pure Black OLED switch defaults to on');
  expect(await dialog.getByRole('button', { name: 'Done' }).count() === 0, 'Modes dialog has no duplicate Done button beside Close');
  await page.keyboard.press('Escape');
});

await check('desktop: the keypad leaves the table reachable and a wide matrix stays within the sheet', async (page) => {
  await page.setViewportSize({ width: 780, height: 700 });
  await enter(page, '[[1234567890123,2345678901234,3456789012345,4567890123456],[1,2,3,4]]');
  await page.getByRole('button', { name: 'Sheet actions' }).click();
  await page.getByRole('menuitem', { name: 'Add Data Table' }).click();
  const layout = page.getByRole('radiogroup', { name: 'Layout' });
  await layout.getByRole('radio', { name: 'Sheet', exact: true }).click();
  await page.keyboard.press('Control+Alt+Shift+K');
  const lastCell = page.getByRole('textbox', { name: 'y1 row 4' });
  await lastCell.click({ timeout: 3000 });
  await lastCell.fill('11');
  await layout.getByRole('radio', { name: 'Both', exact: true }).click();
  const scroller = page.getByRole('complementary', { name: 'Calculator sheet' }).locator('.scroll-area').first();
  expect(await scroller.evaluate((el) => window.contentWidth(el) === el.clientWidth), 'a wide matrix scrolls inside its row');
  await scroller.hover({ position: { x: 20, y: 6 } });
  await page.mouse.wheel(200, 0);
  await page.waitForTimeout(150);
  expect(await scroller.evaluate((el) => el.scrollLeft === 0), 'the sheet itself does not scroll sideways');
  expect(await page.getByRole('button', { name: 'Hide keypad' }).isVisible(), 'Both keeps the keypad state');
});

await check('desktop: workspace shortcuts, radio navigation, Find scrolling and focus return', async (page) => {
  await enter(page, '1 + 2');
  const layout = page.getByRole('radiogroup', { name: 'Layout' });
  await layout.getByRole('radio', { name: 'Sheet', exact: true }).press('ArrowRight');
  const both = layout.getByRole('radio', { name: 'Both', exact: true });
  expect(await both.evaluate((el) => el === document.activeElement && el.getAttribute('aria-checked') === 'true'), 'the arrow moves focus and selection');
  await both.press('Tab');
  const find = page.getByRole('button', { name: 'Find', exact: true });
  expect(await find.evaluate((el) => el === document.activeElement), 'Tab leaves the radio group');
  await page.keyboard.press('Control+/');
  const search = page.getByRole('combobox', { name: 'Search functions' });
  await search.fill('a');
  const beforeComposition = await search.getAttribute('aria-activedescendant');
  const reservedForIme = await search.evaluate((field) => ['ArrowDown', 'ArrowUp', 'Enter'].every((key) =>
    field.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }))));
  expect(reservedForIme && await search.getAttribute('aria-activedescendant') === beforeComposition,
    'Find leaves arrow keys and Enter to the input method while composing');
  await search.press('ArrowUp');
  expect(await search.evaluate((el) => {
    const option = document.getElementById(el.getAttribute('aria-activedescendant'));
    const row = option.getBoundingClientRect(), clip = option.closest('.scroll-area').getBoundingClientRect();
    return row.top >= clip.top - 1 && row.bottom <= clip.bottom + 1;
  }), 'the selected Find result scrolls into view');
  await page.getByRole('button', { name: 'Clear search' }).press('Enter');
  expect(await search.evaluate((el) => el === document.activeElement && el.value === ''), 'clearing Find returns focus to its input');
  await search.press('Control+z');
  await lineCount(page, 1);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Find');
  await page.keyboard.press('Control+Alt+O');
  await page.getByRole('dialog', { name: 'Sheets & Examples' }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Alt+Y');
  await page.getByRole('dialog', { name: 'Calculation History' }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Alt+Shift+N');
  await lineCount(page, 0);
  await composer(page).focus();
  await page.keyboard.press('Control+z');
  await lineCount(page, 1);
  await page.keyboard.press('Control+Shift+z');
  await lineCount(page, 0);
  await enter(page, '2 + 3');
  await page.keyboard.press('Control+Alt+Backspace');
  await lineCount(page, 0);
});

await check('closing the sheet library preserves focus moved to the composer', async (page) => {
  await page.getByRole('button', { name: 'Untitled Sheet', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Sheets & Examples' });
  await library.waitFor();
  // Move focus at the first point the field is available, before the closing dialog unmounts.
  await page.locator('input[aria-label="Math expression"]').evaluate((field) => {
    const observer = new MutationObserver(() => {
      if (field.closest('[aria-hidden="true"]')) return;
      observer.disconnect();
      field.focus();
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-hidden'] });
  });
  await page.keyboard.press('Escape');
  await library.waitFor({ state: 'detached' });
  expect(await composer(page).evaluate((field) => field === document.activeElement), 'the closing library kept the field focused');
  await page.keyboard.type('24+6');
  await page.keyboard.press('Enter');
  await hasLine(page, '24+6', '30');
});

await check('desktop: completion selection, reverse Tab, edit cancellation and undo a deleted edit', async (page) => {
  expect(await composer(page).getAttribute('aria-expanded') === 'false', 'the empty composer starts collapsed');
  await composer(page).fill('si');
  await composer(page).press('ArrowDown');
  expect(await composer(page).evaluate((field) => {
    const list = document.getElementById(field.getAttribute('aria-controls'));
    const option = document.getElementById(field.getAttribute('aria-activedescendant'));
    return field.getAttribute('aria-expanded') === 'true' && list?.contains(option) && option?.getAttribute('aria-selected') === 'true';
  }), 'the composer exposes the open list and its selected suggestion');
  expect(await page.getByRole('option', { selected: true }).count() === 1, 'arrow keys choose a suggestion');
  await composer(page).press('Shift+Tab');
  expect(await composer(page).inputValue() === 'si', 'reverse Tab leaves the draft alone');
  expect(await page.getByRole('button', { name: 'Show keypad' }).evaluate((el) => el === document.activeElement), 'reverse Tab gets to the keypad button');
  await composer(page).press('Escape');
  expect(await page.getByRole('listbox', { name: 'Suggestions' }).count() === 0, 'Escape dismisses suggestions');
  expect(await composer(page).getAttribute('aria-expanded') === 'false', 'the composer announces the list closed');
  await enter(page, '2 + 3');
  const card = page.locator('.row-card');
  await card.locator('.row-main').press('Enter');
  await composer(page).fill('2 + 7');
  await composer(page).press('Escape');
  expect(await composer(page).inputValue() === '', 'Escape leaves the original expression alone');
  await card.locator('.row-main').click();
  await composer(page).fill('2 + 7');
  await card.getByRole('button', { name: 'Delete line' }).click();
  await lineCount(page, 0);
  expect(await composer(page).inputValue() === '', 'deleting an edited line discards its draft');
  await page.keyboard.press('Control+z');
  await hasLine(page, '2 + 3', '5');
});

await check('desktop: graph controls, curve visibility, PNG export and Find from Graph', async (page) => {
  const layout = page.getByRole('radiogroup', { name: 'Layout' });
  await layout.getByRole('radio', { name: 'Graph', exact: true }).click();
  await page.getByText('Plot a curve', { exact: true }).waitFor();
  expect(await page.getByRole('button', { name: 'Copy PNG' }).isDisabled(), 'a graph without plots cannot be copied');
  expect(await page.getByRole('button', { name: 'Download PNG' }).isDisabled(), 'a graph without plots cannot be downloaded');
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/empty-graph.png`, animations: 'disabled' });
  await layout.getByRole('radio', { name: 'Both', exact: true }).click();
  await enter(page, 'a = 2');
  await enter(page, 'y = a/x');
  await enter(page, 'y = tan(x)');
  await page.evaluate(() => window.slopculator.setSettings({ deg: false }));
  const span = () => page.evaluate(() => { const v = window.slopculator.graph.view(); return v.xmax - v.xmin; });
  await page.getByRole('button', { name: 'Reset view' }).click();
  await page.waitForFunction(() => window.slopculator.graph.view().xmax < 9);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.waitForFunction(() => { const v = window.slopculator.graph.view(); return v.xmax - v.xmin < 15; });
  await page.getByRole('button', { name: 'Reset view' }).click();
  await page.waitForFunction(() => { const v = window.slopculator.graph.view(); return Math.abs(v.xmax - v.xmin - 20) < 0.001 && v.xmax < 9; });
  await layout.getByRole('radio', { name: 'Graph', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const slider = page.getByRole('slider', { name: 'Slider a' });
  const beforeSlider = await slider.inputValue();
  await slider.press('ArrowRight');
  expect(await slider.inputValue() !== beforeSlider, 'the quick slider accepts the arrow key');
  const plot = page.getByRole('group', { name: /^Plot canvas/ });
  const initial = await page.evaluate(() => window.slopculator.graph.view().xmin);
  await plot.press('ArrowRight');
  expect(await page.evaluate(() => window.slopculator.graph.view().xmin) > initial, 'the plot pans from the keyboard');
  const beforeFit = await page.evaluate(() => window.slopculator.graph.view());
  await page.getByRole('button', { name: 'Fit curves' }).click();
  const fitted = await page.evaluate(() => window.slopculator.graph.view());
  expect(fitted.ymax !== beforeFit.ymax && Number.isFinite(fitted.ymax) && fitted.ymax > fitted.ymin, 'Fit changes the vertical frame');
  const beforeZoom = await span();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  expect(await span() > beforeZoom, 'zoom out widens the view');
  await page.getByRole('button', { name: 'Graph curves' }).click();
  const curve = page.getByRole('menuitemcheckbox', { name: 'y = a/x' });
  await curve.press('Space');
  expect(await curve.getAttribute('aria-checked') === 'false', 'a curve hides in Graph without leaving the menu');
  await curve.press('Space');
  expect(await curve.getAttribute('aria-checked') === 'true', 'the curve can be restored from the same menu');
  await page.keyboard.press('Escape');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  const download = await pending;
  expect(readFileSync(await download.path()).subarray(1, 4).toString() === 'PNG', 'the download contains a PNG');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search functions' });
  await search.fill('normalcdf');
  await search.press('Enter');
  expect(await composer(page).inputValue() === 'normalcdf()', 'Find brings the composer back with the function inserted');
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Math expression');
});

await check('desktop: save, overwrite confirmation, rename, duplicate and undo saved sheet deletion', async (page) => {
  await enter(page, '1 + 2');
  await page.keyboard.press('Control+s');
  const name = page.getByRole('textbox', { name: 'Sheet name' });
  await name.fill('Budget');
  await name.press('Enter');
  await page.getByRole('button', { name: 'Budget', exact: true }).waitFor();
  await name.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Math expression');
  await page.keyboard.press('Control+Alt+Shift+N');
  await lineCount(page, 0);
  await enter(page, '4 + 5');
  await page.keyboard.press('Control+s');
  await name.fill('Budget');
  await name.press('Enter');
  const replace = page.getByRole('button', { name: 'Replace', exact: true });
  expect(await replace.evaluate((el) => el === document.activeElement), 'Enter in the field focuses Replace without overwriting');
  expect((await stored(page, 'sessions')).includes('1 + 2'), 'the saved sheet still has its old contents');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await stored(page, 'sessions')).includes('1 + 2'), 'cancelling leaves the prior saved sheet intact');
  await page.keyboard.press('Control+s');
  await name.fill('Budget');
  await replace.click();
  await enter(page, '7 + 8');
  await page.getByRole('button', { name: 'Budget', exact: true }).click();
  await page.getByRole('button', { name: 'Rename Budget', exact: true }).click();
  await name.fill('Forecast');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await name.waitFor({ state: 'hidden' });
  expect(!(await stored(page, 'sessions')).includes('Budget'), 'renaming removes the old name');
  const header = page.getByRole('button', { name: 'Forecast', exact: true });
  await composer(page).press('Control+z');
  await lineCount(page, 1);
  expect(await header.isVisible(), 'undoing a line edit after a rename keeps the new name');
  await header.click();
  await page.getByRole('button', { name: 'Duplicate Forecast', exact: true }).click();
  await page.getByRole('button', { name: 'Forecast copy', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sheets & Examples' });
  const remove = dialog.getByRole('button', { name: 'Delete Forecast copy', exact: true });
  await remove.click();
  await remove.waitFor({ state: 'detached' });
  await page.evaluate(() => {
    window.normalStorageWrite = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === window.slopKeys.sessions) throw new DOMException('Disk full', 'QuotaExceededError');
      return window.normalStorageWrite.call(this, key, value);
    };
  });
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await dialog.locator('[data-toast]').getByText("Saved sheets couldn't be updated", { exact: false }).waitFor();
  expect(await remove.count() === 0, 'the refused undo did not restore a saved sheet');
  await page.evaluate(() => { Storage.prototype.setItem = window.normalStorageWrite; });
  await page.keyboard.press('Escape');
  await composer(page).press('Control+z');
  await page.getByRole('button', { name: 'Forecast copy', exact: true }).click();
  await remove.waitFor();
  await page.keyboard.press('Escape');
  await hasLine(page, '4 + 5', '9');
});

await check('desktop: sheet switches keep names saved or renamed on either side of undo', async (page) => {
  const name = page.getByRole('textbox', { name: 'Sheet name' });
  const saveAs = async (title) => {
    await page.keyboard.press('Control+s');
    await name.fill(title);
    await name.press('Enter');
    await storedName(page, title);
    await name.waitFor({ state: 'hidden' });
  };
  await enter(page, '1 + 2');
  await saveAs('Original');
  await page.keyboard.press('Control+Alt+Shift+N');
  await lineCount(page, 0);
  await saveAs('New name');
  await composer(page).press('Control+z');
  await hasLine(page, '1 + 2', '3');
  await storedName(page, 'Original');
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  await page.getByRole('button', { name: 'Rename Original', exact: true }).click();
  await name.fill('Renamed original');
  await name.press('Enter');
  await storedName(page, 'Renamed original');
  await composer(page).press('Control+Shift+z');
  await lineCount(page, 0);
  await storedName(page, 'New name');
  await composer(page).press('Control+z');
  await hasLine(page, '1 + 2', '3');
  await storedName(page, 'Renamed original');
  expect(!JSON.parse(await stored(page, 'sessions')).some((sheet) => sheet.name === 'Original'), 'redo never recreates the old title');
});

await check('desktop: undo across a replacement keeps the new saved contents', async (page) => {
  const name = page.getByRole('textbox', { name: 'Sheet name' });
  await enter(page, '1 + 2');
  await page.keyboard.press('Control+s');
  await name.fill('Budget');
  await name.press('Enter');
  await storedName(page, 'Budget');
  await name.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !document.activeElement.closest('[role="dialog"]'));
  await page.keyboard.press('Control+Alt+Shift+N');
  await lineCount(page, 0);
  await page.keyboard.press('Control+s');
  await name.fill('Budget');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await storedName(page, 'Budget');
  await composer(page).press('Control+z');
  await hasLine(page, '1 + 2', '3');
  await storedName(page, null);
  const library = JSON.parse(await stored(page, 'sessions'));
  expect(library.length === 1 && library[0].doc.rows[0].text === '', 'undo recovered the old sheet without saving it over Budget');
  await composer(page).press('Control+Shift+z');
  await lineCount(page, 0);
  await storedName(page, 'Budget');
});

await check('desktop: undoing a deletion preserves a saved sheet that reused the name', async (page) => {
  const name = page.getByRole('textbox', { name: 'Sheet name' });
  await enter(page, '17');
  await page.keyboard.press('Control+s');
  await name.fill('Budget');
  await name.press('Enter');
  await storedName(page, 'Budget');
  await page.getByRole('button', { name: 'Budget', exact: true }).click();
  await page.getByRole('button', { name: 'Delete Budget', exact: true }).click();
  await page.getByRole('button', { name: 'Delete Budget', exact: true }).waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+s');
  await name.fill('Budget');
  await name.press('Enter');
  await storedName(page, 'Budget');
  await composer(page).press('Control+z');
  const hasCopy = (show) => page.waitForFunction((expected) => {
    const list = JSON.parse(localStorage.getItem(window.slopKeys.sessions) ?? '[]');
    return list.some((sheet) => sheet.name === 'Budget copy') === expected;
  }, show);
  await hasCopy(true);
  const library = async () => JSON.parse(await stored(page, 'sessions')).map((entry) => entry.name).sort();
  expect(isDeepStrictEqual(await library(), ['Budget', 'Budget copy']), 'a rescued copy leaves the name in use');
  await composer(page).press('Control+Shift+z');
  await hasCopy(false);
  expect(isDeepStrictEqual(await library(), ['Budget']), 'redo removes only the rescued copy');
});

await check('desktop: reopening the active saved sheet keeps a pending edit', async (page) => {
  await enter(page, '17');
  await page.keyboard.press('Control+s');
  const name = page.getByRole('textbox', { name: 'Sheet name' });
  await name.fill('Pending');
  await name.press('Enter');
  await storedName(page, 'Pending');
  // Open Sheets in the same browser turn as the edit, before the debounced write.
  await page.evaluate(() => {
    window.slopculator.addLine('21');
    document.querySelector('header button[title="Pending"]').click();
  });
  const dialog = page.getByRole('dialog', { name: 'Sheets & Examples' });
  await dialog.getByRole('button', { name: /^Pending [12] lines?$/ }).click();
  await hasLine(page, '21', '21');
  await saved(page, '21');
});

await check('phone: interleaved edits, table cells, duplicates, Clear All and imports replay without a selected row', async (page) => {
  const file = page.locator('input[type=file][accept*="json"]');
  const original = [
    { id: 'slider', kind: 'expr', text: 'a = 2', color: 0 },
    { id: 'line', kind: 'expr', text: 'a + 1', color: 1 },
    { id: 'table', kind: 'table', columns: [{ header: 'q', cells: ['8', '9'] }], color: 2 },
  ];
  const load = async (name, rows) => file.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })) });
  await load('interleaved.json', original);
  await hasLine(page, 'a + 1', '3');

  const row = page.locator('[data-row-id=line]');
  await row.click();
  await page.locator('.ph-actions').getByRole('button', { name: 'Edit', exact: true }).click();
  await enter(page, 'a + 2');
  const track = page.locator('[data-row-id=slider] .row-s-track');
  await track.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await track.boundingBox();
  await page.mouse.move(x + width * .51, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width * .72, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => window.slopculator.lines()[0].text !== 'a = 2');
  await page.getByRole('textbox', { name: 'q row 2' }).fill('19');
  await row.click();
  await page.locator('.ph-actions').getByRole('button', { name: 'Duplicate' }).click();
  await lineCount(page, 4);
  await row.click();
  await page.locator('.ph-actions').getByRole('button', { name: 'Delete', exact: true }).click();
  await lineCount(page, 3);
  await page.getByRole('button', { name: 'AC, clear all lines' }).click();
  await lineCount(page, 0);
  await load('replacement.json', [{ id: 'line', kind: 'expr', text: '42', color: 0 }]);
  await hasLine(page, '42', '42');
  const undo = () => composer(page).press('Control+z');
  const redo = () => composer(page).press('Control+Shift+z');

  await page.locator('[data-row-id=line]').click();
  await undo();
  await lineCount(page, 0);
  await undo();
  await lineCount(page, 3);
  await undo();
  await lineCount(page, 4);
  expect(await page.locator('.ph-actions').count() === 0, 'the imported selection does not attach to the restored row with the same id');
  expect(await composer(page).inputValue() === '', 'the composer has no stale edit');
  await undo();
  await lineCount(page, 3);
  await undo();
  expect(await page.getByRole('textbox', { name: 'q row 2' }).inputValue() === '9', 'undo restored the table cell');
  await undo();
  await hasLine(page, 'a = 2', '2');
  await undo();
  await hasLine(page, 'a + 1', '3');
  for (let i = 0; i < 7; i++) await redo();
  await hasLine(page, '42', '42');
  await lineCount(page, 1);
}, { phone: true });

await check('phone: Find treats punctuation literally, navigates results and restores recents on a long sheet', async (page) => {
  const rows = Array.from({ length: 45 }, (_, i) => ({ id: `row-${i}`, kind: 'expr', text: `${i} + 1`, color: 0 }));
  rows.push({ id: 'long-table', kind: 'table', columns: [{ header: 'q', cells: Array.from({ length: 30 }, (_, i) => String(i)) }], color: 1 });
  const file = page.locator('input[type=file][accept*="json"]');
  await file.setInputFiles({ name: 'long.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })) });
  await lineCount(page, 46);
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  const find = page.getByRole('combobox', { name: 'Search functions' });
  for (const query of ['(', '[', '^', '$', String.fromCharCode(92), 'qqqwzx']) {
    await find.fill(query);
    await find.press('ArrowDown');
    await find.press('Enter');
    expect(await find.isVisible() && !await find.getAttribute('aria-activedescendant'), `Find stayed open with no match for ${query}`);
  }
  await find.fill('');
  expect(await page.getByRole('option').count() > 1, 'an empty query offers suggestions');
  await find.fill('sin');
  await find.press('ArrowDown');
  await find.press('ArrowUp');
  await find.press('Enter');
  expect(await composer(page).inputValue() === 'sin()', 'the selected function was inserted');
  await composer(page).fill('sin(30)');
  await composer(page).press('Enter');
  await lineCount(page, 47);
  await saved(page, 'sin(30)');
  await page.reload();
  await lineCount(page, 47);
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  expect((await page.getByRole('option').first().textContent()).startsWith('sin'), 'the recent function survives reload');
}, { phone: true });

await check('web: imports reject malformed and oversized JSON, empty copy reports why, and examples load', async (page) => {
  const file = page.locator('input[type=file][accept*="json"]');
  await file.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"rows":') });
  await page.locator('[data-toast]').getByText('Could not read that JSON file').waitFor();
  await file.setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(5_000_001, 32) });
  await page.locator('[data-toast]').getByText('That file is too large to be a sheet').waitFor();
  await page.getByRole('button', { name: 'Sheet actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy Sheet as Text' }).click();
  await page.locator('[data-toast]').getByText('Nothing on the sheet to copy').waitFor();
  await page.keyboard.press('Control+Alt+O');
  await page.getByRole('dialog').getByRole('button', { name: /Slider parabola/ }).click();
  await hasLine(page, 'y = a(x - 1)^2 - 3');
});

await check('sheet JSON round-trips imported appearance, sliders, shading, hidden rows and tables', async (page) => {
  const input = page.locator('input[type=file][accept*="json"]');
  const rows = [
    { id: 'a', kind: 'expr', text: 'a = 2', color: 3, slider: { min: -4, max: 8, step: 0.25 } },
    { id: 'g', kind: 'expr', text: 'y = a*x', color: 2, hidden: true },
    { id: 'd', kind: 'expr', text: 'normaldist(0,1)', color: 1, dist: { cdf: true, min: '-1', max: '2' } },
    { id: 't', kind: 'table', columns: [{ header: 'q', cells: ['2','3'] }], color: 0 },
  ];
  const display = { places: 2, exact: false, percent: true, fullInput: true };
  const ui = { mode: 'light', pureBlack: false, contrast: true, color: 'rose' };
  const settings = { ...await page.evaluate(() => window.slopculator.settings()), deg: false, complex: true };
  await input.setInputFiles({ name: 'round-trip.json', mimeType: 'application/json', buffer: Buffer.from('\uFEFF ' + JSON.stringify({ rows, settings, display, ui })) });
  await lineCount(page, 4);
  expect(await page.locator('html').getAttribute('data-theme') === 'light', 'the imported appearance is active');
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/imported-sheet.png`, animations: 'disabled' });
  const downloadPromise = page.waitForEvent('download');
  await sheetAction(page, 'Export JSON');
  const payload = JSON.parse(readFileSync(await (await downloadPromise).path(), 'utf8'));
  expect(isDeepStrictEqual(payload.rows, rows), 'the exported rows match the imported rows');
  expect(isDeepStrictEqual(payload.display, display), 'the exported display matches the imported display');
  expect(Object.entries(ui).every(([k, v]) => payload.ui[k] === v), 'the exported appearance matches the imported appearance');
  expect(payload.settings.deg === false && payload.settings.complex === true, 'the exported calculation modes match');
  await composer(page).focus();
  await page.keyboard.press('Control+z');
  await lineCount(page, 0);
  expect(await page.locator('html').getAttribute('data-theme') === 'dark', 'undo restores the previous appearance');
  await input.setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.alloc(0) });
  await page.locator('[data-toast]').getByText('Could not read that JSON file').waitFor();
});

await check('links keep the request query and skip malformed values and duplicate definitions', async (page) => {
  await hasLine(page, 'rate = 2', '2');
  await hasLine(page, 'rate+1', '3');
  await lineCount(page, 2);
  expect(page.url() === appUrl + '?source=fixture', 'clearing the hash kept the URL query');
  await page.locator('[data-toast]').getByText('Added 2 lines from the link and left out 2', { exact: false }).waitFor();
}, { hash: '?source=fixture#q=rate+%3D+2&q=%ff&q=rate+%3D+100&q=rate%2B1' });

const pass15Shots = process.env.PASS15_SHOTS;
if (pass15Shots) mkdirSync(pass15Shots, { recursive: true });
const edgeText = '<sample> & + ? %';
const reservedNames = ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'];
const rememberPrototype = () => {
  const before = Object.getOwnPropertyDescriptors(Object.prototype);
  window.sameObjectPrototype = () => {
    const after = Object.getOwnPropertyDescriptors(Object.prototype);
    const keys = Reflect.ownKeys(before);
    return Reflect.ownKeys(after).length === keys.length && keys.every((key) =>
      Object.hasOwn(after, key) && Reflect.ownKeys(before[key]).every((field) => before[key][field] === after[key][field]));
  };
};
const checkPlainEdgeText = async (page) => {
  await page.getByText(edgeText, { exact: true }).first().waitFor();
  expect(await page.locator('sample').count() === 0, 'the angle-bracket text did not become an element');
  expect(await page.evaluate(() => window.sameObjectPrototype()), 'Object.prototype kept its original properties');
};

for (const phone of [false, true]) {
  const size = phone ? '390x844' : '1440x900';
  await check(`pass 15: JSON sheet text and calculation limits at ${size}`, async (page) => {
    await page.evaluate(rememberPrototype);
    const extras = Object.fromEntries(reservedNames.map((name) => [name, 'ordinary text']));
    const long = '('.repeat(300) + '1' + ')'.repeat(300);
    const sheet = {
      ...extras,
      rows: [
        { ...extras, id: '__proto__', kind: 'expr', text: `# ${edgeText}` },
        { ...extras, id: 'constructor', kind: 'expr', text: 'constructor = 3 + 4' },
        { ...extras, id: 'valueOf', kind: 'expr', text: 'constructor + 1' },
        { ...extras, id: 'hasOwnProperty', kind: 'table', columns: [{ ...extras, header: 'hasOwnProperty', cells: [edgeText, '1\u200b2'] }] },
        { ...extras, id: 'prototype', kind: 'expr', text: long },
        { ...extras, id: 'toString', kind: 'expr', text: '1000000!' },
        { id: 'oversize', kind: 'expr', text: '1+'.repeat(25_000) + '1', hidden: true },
      ],
      settings: { ...extras, deg: false },
      ui: { ...extras, keypad: false },
    };
    await page.locator('input[type=file][accept*="json"]').setInputFiles({
      name: 'input-limits.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(sheet)),
    });
    await hasLine(page, 'constructor + 1', '8');
    await checkPlainEdgeText(page);
    const cell = page.getByRole('textbox', { name: 'hasOwnProperty row 1' });
    expect(await cell.inputValue() === edgeText, 'the table cell contains literal punctuation');
    const got = await lines(page);
    expect(got[4].error?.includes('too deeply nested') && got[5].error?.includes('too large'), 'the long expression and factorial report limits');
    expect(got[6].text.length === 20_000 && !!got[6].error, 'the long imported row stays within the stored expression limit');
    expect(await page.locator('[data-row-id="constructor"]').count() === 1, 'the reserved ID is still the row ID');
    if (pass15Shots) {
      const dismiss = page.getByRole('button', { name: 'Dismiss notification' });
      if (await dismiss.isVisible()) await dismiss.click();
      await page.screenshot({ path: `${pass15Shots}/${size}-input-limits.png`, animations: 'disabled' });
    }
  }, { phone });
}

await check('pass 15: links keep reserved names and punctuation within input limits', async (page) => {
  await page.evaluate(rememberPrototype);
  const expressions = [`# ${edgeText}`, '__proto__ = 4', '__proto__ + 1', 'valueOf(t) = t + 2', 'valueOf(8)'];
  const queries = expressions.map((text) => `q=${encodeURIComponent(text)}`).join('&');
  await openApp(page, `#${queries}&q=%ED%A0%80&q=${'1'.repeat(50_000)}`);
  await hasLine(page, '__proto__ + 1', '5');
  await hasLine(page, 'valueOf(8)', '10');
  await lineCount(page, expressions.length);
  await checkPlainEdgeText(page);
  await page.locator('[data-toast]').getByText('Added 5 lines from the link and left out 2').waitFor();
  const field = composer(page);
  await field.fill('constructor(1)');
  expect(await page.locator('.composer-mirror').getByText('constructor', { exact: true }).count() === 1,
    'the composer renders the reserved name as text');
});

await check('text copy handles file URLs, a missing API and a rejected write', async (page) => {
  await page.goto(fileUrl);
  await page.waitForFunction(() => !!window.slopculator);
  await enter(page, '6*7');
  await enter(page, 'y = sin(x)');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.addEventListener('copy', () => { window.lastCopy = document.activeElement.value; });
  });
  await sheetAction(page, 'Copy Sheet as Text');
  expect(await page.evaluate(() => window.lastCopy) === '1. 6*7  -> 42\n2. y = sin(x)', 'the file page copies the sheet through the browser copy command');
  const answer = page.getByRole('button', { name: 'Copy answer', exact: true });
  await page.locator('.row-card').filter({ has: answer }).hover();
  await answer.click();
  expect(await page.evaluate(() => window.lastCopy) === '42', 'copy answer uses the displayed value');
  const expression = page.getByRole('button', { name: 'Copy expression', exact: true });
  await page.locator('.row-card').filter({ has: expression }).hover();
  await expression.click();
  expect(await page.evaluate(() => window.lastCopy) === 'y = sin(x)', 'copy expression uses the source line');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText() { throw new DOMException('Denied', 'NotAllowedError'); } } });
    document.execCommand = () => false;
  });
  await sheetAction(page, 'Copy Sheet as Text');
  await page.locator('[data-toast]').getByText('Clipboard unavailable').waitFor();
});

await check('copy sheet includes raw and computed table cells', async (page) => {
  const input = page.locator('input[type=file][accept*="json"]');
  const rows = [{ id: 't', kind: 'table', columns: [
    { header: 'q', cells: ['1+1', '', '3'] },
    { header: 'q^2', cells: [] },
  ] }];
  await input.setInputFiles({ name: 'table.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })) });
  await lineCount(page, 1);
  await sheetAction(page, 'Copy Sheet as Text');
  // Edge on Windows reads the copied text back with \r\n line breaks, though the app wrote \n.
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') === '1. [table]\nq\tq^2\n1+1\t4\n\t\n3\t9',
    'the clipboard keeps formulas, computed values, and blank cells');
});

await check('Pass 13: copy an expression link and open it in a fresh profile', async (page, context) => {
  const rows = ['k = 2', 'k+1', 'convert(2, "ft²", "m²")', '# Plus + & hash # "quotes" %'];
  for (const row of rows) await enter(page, row);
  const file = page.getByRole('button', { name: 'Sheet actions' });
  await file.click();
  const copy = page.getByRole('menuitem', { name: 'Copy Expression Link' });
  await copy.waitFor();
  await capture(page, 'web-share-export');
  await copy.click();
  await page.locator('[data-toast]').getByText('Copied expression link', { exact: true }).waitFor();
  const url = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(url.origin + url.pathname === 'https://slopculator.com/app', 'a standalone copy links to the hosted app');
  const receiver = await context.browser().newContext();
  try {
    await receiver.route(appUrl, (route) => route.fulfill({ contentType: 'text/html', body: appHtml }));
    const opened = await receiver.newPage();
    await openApp(opened, url.hash);
    await lineCount(opened, rows.length);
    expect(isDeepStrictEqual((await lines(opened)).map((line) => line.text), rows), 'the link recreated each source line in order with punctuation intact');
    await hasLine(opened, 'k+1', '3');
    expect(new URL(opened.url()).hash === '', 'opening a link consumes its fragment');
  } finally {
    await receiver.close();
  }
});

await check('Pass 13: CSV, sheet text and print keep wide table contents', async (page) => {
  const wide = '1234567890'.repeat(18);
  const rows = [{ id: 'pass13-table', kind: 'table', columns: [
    { header: 'n', cells: ['1+1', '', '3'] },
    { header: 'n^2', cells: [] },
    { header: 'notes', cells: ['"a,b"', '', 'line 1\r\nline 2'] },
    { header: 'LongCell', cells: [wide] },
    { header: 'Blank, "A"', cells: [''] },
  ] }, { id: 'hide', kind: 'expr', hidden: true, text: 'y = x^2' }, { id: 'error', kind: 'expr', text: '1/0' }];
  const input = page.locator('input[type=file][accept*="json"]');
  await input.setInputFiles({ name: 'table.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })) });
  await lineCount(page, rows.length);
  const cell = page.getByRole('textbox', { name: 'n row 2', exact: true });
  await cell.press('Control+Alt+Backspace');
  expect((await lines(page)).length === rows.length, 'an empty table cell keeps the clear chord inside its field');
  const file = page.getByRole('button', { name: 'Sheet actions' });
  await file.focus();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export table as CSV' }).click();
  expect(readFileSync(await (await download).path(), 'utf8') ===
    `n,n^2,notes,LongCell,"Blank, ""A"""\r\n1+1,4,"""a,b""",${wide},\r\n,,,,\r\n3,9,"line 1\r\nline 2",,\r\n`,
  'CSV keeps column count, raw cells, evaluated cells, and quoted punctuation');
  await page.locator('[data-toast]').getByText('Exported table CSV', { exact: true }).waitFor();
  await sheetAction(page, 'Copy Sheet as Text');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.includes('3\t9\tline 1 line 2\t\t') && copied.includes('y = x^2') && copied.includes('1/0  -> error:'), 'sheet text keeps blanks, hidden source and errors without splitting table rows');
  await sheetAction(page, 'Copy Expression Link');
  await page.locator('[data-toast]').getByText('Expression links only include sheets without data tables', { exact: true }).waitFor();
  await page.emulateMedia({ media: 'print' });
  const printCell = page.locator('[data-print-cell]').filter({ has: page.getByRole('textbox', { name: 'LongCell row 1', includeHidden: true, exact: true }) });
  expect(await printCell.evaluate((cell) => {
    const table = cell.closest('.table-cells');
    const style = getComputedStyle(cell, '::before');
    return table.scrollWidth <= table.clientWidth && style.content.includes(cell.dataset.printCell)
      && style.overflowWrap === 'anywhere' && getComputedStyle(cell.firstElementChild).display === 'none';
  }), 'print wraps the full value and hides the editor');
  await capture(page, 'web-print-preview', { fullPage: true });
  await page.emulateMedia({ media: 'screen' });
});

for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [320, 568]]) {
  const platform = width === 768 || width === 320 ? 'Win32' : 'MacIntel';
  const apple = platform === 'MacIntel';
  const prefix = apple ? 'Cmd' : 'Ctrl';
  const mod = apple ? 'Meta' : 'Control';
  const alt = apple ? 'Option' : 'Alt';
  const size = `${width}x${height}`;
  await check(`Pass 13: shortcut help and focus at ${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enter(page, '2+2');
    const editor = composer(page);
    const file = page.getByRole('button', { name: 'Sheet actions' });
    for (const [theme, name] of [['dark', 'Keyboard Shortcuts'], ['light', 'Privacy']]) {
      await page.evaluate((theme) => slopculator.setSettings({ theme }), theme);
      await file.click();
      const menu = page.getByRole('menu');
      await menu.waitFor();
      await checkViewport(page, menu, 'File menu');
      if (name === 'Keyboard Shortcuts') {
        const exportItem = menu.getByRole('menuitem', { name: 'Export JSON', exact: true });
        expect((await exportItem.textContent()).includes(`${prefix}+${alt}+Shift+E`) &&
          (await exportItem.getAttribute('aria-keyshortcuts')).includes(`${mod}+Alt+Shift+E`), 'export displays the physical chord in the platform’s terms');
      }
      await menu.getByRole('menuitem', { name, exact: true }).click();
      const dialog = page.getByRole('dialog', { name });
      await dialog.waitFor();
      await checkViewport(page, dialog, name);
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), 'dialog content fits the popup');
      if (name === 'Keyboard Shortcuts') {
        for (const keys of [`${prefix}+K`, `${prefix}+S`, `${prefix}+${alt}+Backspace`, `${prefix}+P`, 'Esc', 'Enter']) {
          expect(await dialog.getByText(keys, { exact: true }).count() === 1, `help lists ${keys}`);
        }
        await capture(page, `web-shortcut-help-${size}`);
      } else {
        expect(await dialog.getByRole('link').count() === 3, 'privacy has its three links');
        await capture(page, `web-privacy-help-${size}`);
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction((el) => el === document.activeElement, await file.elementHandle());
    }
    await editor.focus();
    await page.keyboard.press(`${mod}+K`);
    await page.getByRole('combobox', { name: 'Search functions' }).waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction((el) => el === document.activeElement, await editor.elementHandle());
    await page.keyboard.press(`${mod}+S`);
    const save = page.getByRole('dialog', { name: 'Save Sheet' });
    const title = `CON/${'🧮'.repeat(85)}`;
    const titleInput = save.getByRole('textbox', { name: 'Sheet name' });
    await titleInput.fill(title);
    await titleInput.press('Enter');
    await storedName(page, title);
    await save.waitFor({ state: 'hidden' });
    await page.waitForFunction((el) => el === document.activeElement, await editor.elementHandle());
    const downloading = page.waitForEvent('download');
    await page.keyboard.press(`${mod}+Alt+Shift+E`);
    const json = await downloading;
    expect(json.suggestedFilename().endsWith('.json') && Buffer.byteLength(json.suggestedFilename()) <= 255, 'export keeps a usable filename for a long title');
    const exported = await json.path();
    await editor.fill('123');
    await editor.press(`${mod}+Alt+Backspace`);
    expect((await lines(page)).length === 1, 'Clear Sheet does not fire while typing');
    await editor.fill('');
    await editor.press(`${mod}+Alt+Shift+N`);
    await lineCount(page, 0);
    await editor.press(`${mod}+z`);
    await hasLine(page, '2+2', '4');
    await editor.press(`${mod}+Shift+z`);
    await lineCount(page, 0);
    await page.locator('input[type=file][accept*="json"]').setInputFiles({ name: 'sheet.json', mimeType: 'application/json', buffer: readFileSync(exported) });
    await hasLine(page, '2+2', '4');
    await page.evaluate(() => { window.print = () => { window.printInvoked = true; }; });
    await page.keyboard.press(`${mod}+p`);
    expect(await page.evaluate(() => window.printInvoked), 'the print shortcut invokes the platform print dialog');
    await editor.press(`${mod}+Alt+Backspace`);
    await lineCount(page, 0);
  }, { phone: width < 600, viewport: { width, height }, platform });
}

await check('print paginates the sheet with its table and graph from Graph layout', async (page) => {
  const rows = [
    { id: 'curve', kind: 'expr', text: 'y = x^2' },
    { id: 'table', kind: 'table', columns: [{ header: 'n', cells: Array.from({ length: 40 }, (_, i) => String(i)) }, { header: 'n^2', cells: [] }] },
    ...Array.from({ length: 54 }, (_, i) => ({ id: `print-${i}`, kind: 'expr', text: `${i} + 1` })),
  ];
  await page.locator('input[type=file][accept*="json"]').setInputFiles({
    name: 'print.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })),
  });
  await lineCount(page, rows.length);
  await page.getByRole('radio', { name: 'Graph', exact: true }).click();
  await page.getByRole('region', { name: '2D Graph' }).locator(PLOT).waitFor();
  await composer(page).waitFor({ state: 'hidden' });
  await page.emulateMedia({ media: 'print' });
  const last = page.locator('[data-row-id="print-53"]');
  await last.waitFor();
  const flow = await last.evaluate((row) => {
    const area = document.querySelector('.table-cells');
    return {
      last: row.getBoundingClientRect().top,
      viewport: window.innerHeight,
      table: area.clientHeight === area.scrollHeight,
      chrome: getComputedStyle(document.querySelector('header')).display,
      shadow: getComputedStyle(row).boxShadow,
    };
  });
  expect(flow.last > flow.viewport && flow.table && flow.chrome === 'none' && flow.shadow === 'none', 'the sheet and table expand, and the header and screen shadows hide');
  const graph = page.locator('.print-graph-image');
  await graph.waitFor();
  await page.waitForFunction(() => document.querySelector('.print-graph-image')?.naturalWidth > 0);
  expect(await graph.evaluate((img) => {
    const probe = document.createElement('canvas');
    probe.width = 50;
    probe.height = 40;
    const ctx = probe.getContext('2d');
    ctx.drawImage(img, 0, 0, 50, 40);
    const pixels = ctx.getImageData(0, 0, 50, 40).data;
    return new Set(Array.from({ length: 2000 }, (_, i) => pixels[i * 4])).size > 10;
  }), 'the printed graph contains plotted pixels');
  await capture(page, 'web-print-graph');
  const pdf = await page.pdf({ format: 'A4' });
  expect(Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(pdf.toString('latin1'))?.[1]) > 1, 'the PDF includes multiple pages');
  await page.emulateMedia({ media: 'screen' });
  await last.waitFor({ state: 'detached' });
});

await check('graph copy and download report denied and unavailable PNGs', async (page) => {
  await enter(page, 'y = x');
  await page.getByRole('button', { name: 'Copy PNG' }).click();
  await page.locator('[data-toast]').getByText('Graph copied to clipboard').waitFor();
  expect(await page.evaluate(async () => (await navigator.clipboard.read()).some((item) => item.types.includes('image/png'))), 'the clipboard holds a PNG');
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'write', { value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) });
  });
  await page.getByRole('button', { name: 'Copy PNG' }).click();
  await page.locator('[data-toast]').getByText('Could not copy graph image').waitFor();
  await page.evaluate(() => {
    for (const canvas of document.querySelectorAll('canvas:not([data-lg-canvas])')) canvas.width = 0;
  });
  await page.getByRole('button', { name: 'Download PNG' }).click();
  await page.locator('[data-toast]').getByText('Could not download graph image').waitFor();
});

await check('tabs keep the sheet title with its document and ignore damaged or removed working data', async (page, context) => {
  await enter(page, '8*8');
  await saved(page, '8*8');
  const other = await context.newPage();
  other.on('pageerror', (error) => errors.push(`other tab: ${error.message}`));
  await openApp(other);
  await hasLine(other, '8*8', '64');
  await saved(other, '8*8');
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Sheet name' }).fill('Shared title');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await other.getByRole('button', { name: 'Shared title' }).waitFor();
  await page.evaluate(() => {
    localStorage.setItem(window.slopKeys.document, '{}');
    localStorage.setItem(window.slopKeys.sessions, 'false');
    localStorage.setItem(window.slopKeys.history, 'null');
    localStorage.setItem(window.slopKeys.recentFunctions, '[]');
    localStorage.removeItem(window.slopKeys.document);
  });
  // A later event from the same tab proves the damaged history was read without being rewritten.
  await other.waitForFunction(() => localStorage.getItem(window.slopKeys.history) === 'null');
  await other.keyboard.press('Control+Alt+y');
  await other.getByText('No calculations yet.').waitFor();
  await other.keyboard.press('Escape');
  await hasLine(other, '8*8', '64');
  await other.getByRole('button', { name: 'Shared title' }).waitFor();
});

await check('blocked storage retains working edits and reports failed history, recent functions and saves', async (page) => {
  // The two messages share one toast, so history fails first and the sheet after it.
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    window.sheetFits = true;
    Storage.prototype.setItem = function (key, value) {
      if (!window.sheetFits || key !== window.slopKeys.document) throw new DOMException('Disk full', 'QuotaExceededError');
      set.call(this, key, value);
    };
  });
  await enter(page, '7*8');
  await page.locator('[data-toast]').getByText("History couldn't be updated", { exact: false }).waitFor();
  await saved(page, '7*8');
  await page.evaluate(() => { window.sheetFits = false; window.slopculator.addLine('8*8'); });
  // Dismissed in the step that sees it, since it leaves by itself after 1.6 s.
  await page.waitForFunction(() => {
    const toast = document.querySelector('[data-toast]');
    if (!toast?.textContent.includes("This sheet isn't being saved")) return false;
    toast.querySelector('[aria-label="Dismiss notification"]').click();
    return true;
  });
  await page.locator('[data-toast]').waitFor({ state: 'detached' });
  await enter(page, '6*9');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await page.locator('[data-toast]').getByText("This sheet isn't being saved", { exact: false }).count() === 0, 'autosave reports one outage rather than each edit');
  expect(await page.locator('[data-toast]').getByText("History couldn't be updated", { exact: false }).count() === 0, 'history reports one outage rather than each edit');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search functions' });
  await search.fill('normalcdf');
  await search.press('Enter');
  await page.locator('[data-toast]').getByText("Recent functions couldn't be saved", { exact: false }).waitFor();
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Sheet name' }).fill('Cannot save');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.locator('[data-toast]').getByText("Saved sheets couldn't be updated", { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Disabled', 'SecurityError'); } });
  });
  await enter(page, '9*9');
  await hasLine(page, '9*9', '81');
});

await check('stress: distributions show invalid bounds and restore shading after correction', async (page) => {
  const unshaded = page.getByRole('checkbox', { name: 'Shade probability', checked: false });
  for (const distribution of ['normaldist(0,1)', 'binomdist(50,.5)']) {
    await page.evaluate((line) => window.slopculator.setLines([line]), distribution);
    await unshaded.check();
    const min = page.getByRole('textbox', { name: 'Lower bound' });
    const max = page.getByRole('textbox', { name: 'Upper bound' });
    await min.fill('2');
    await max.fill('-2');
    const boundsError = page.getByRole('status').filter({ hasText: 'Min is above max' });
    await boundsError.waitFor();
    expect(await min.getAttribute('aria-describedby') === await boundsError.getAttribute('id'), 'the announced error describes the bounds');
    await min.fill('1e999 - 1e999');
    await page.getByText('The bound is undefined', { exact: true }).waitFor();
    await min.fill('-1e999');
    await max.fill('1e999');
    await page.waitForFunction(() => window.slopculator.lines()[0].probability === 1);
  }
  await page.evaluate(() => window.slopculator.setLines(['binomdist(1e15,0.5)']));
  await unshaded.check();
  await page.waitForFunction(() => window.slopculator.lines()[0].probability === 1);
});

await check('stress: a long imported data table keeps missing results and exact arithmetic works', async (page) => {
  const file = page.locator('input[type=file][accept*="json"]');
  const cells = Array.from({ length: 54 }, (_, i) => String(i));
  cells[2] = '1e999';
  cells[3] = '';
  cells[4] = '1/0';
  const rows = [
    { id: 'stress-table', kind: 'table', columns: [{ header: 'u_1', cells }, { header: '1/u_1', cells: [] }] },
    { id: 'stress-power', kind: 'expr', text: '2^70000' },
  ];
  await file.setInputFiles({ name: 'stress.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })) });
  await hasLine(page, '2^70000', '1.25804587677885E21072');
  const table = page.locator('[data-row-id="stress-table"] tbody tr');
  expect(await table.count() >= 54, 'the imported table keeps every row');
  for (const i of [0, 2, 3, 4]) {
    expect(!(await table.nth(i).locator('td').last().innerText()).trim(), 'an invalid formula cell stays empty');
  }
  const choose = await page.evaluate(() => window.slopculator.evaluate('nCr(10^1000,2)'));
  expect(choose.ok && choose.result.length === 2000, 'combinatorics reads n past the double range');
});

await check('stress: steep, implicit and empty-domain curves survive extreme zoom', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    window.slopculator.setSettings({ deg: false });
    window.slopculator.setLines(['1/(x-1)', 'tan(100x)', 'x^2+y^2=-1', 'sin(x*y)=0', '{x>100:x}']);
  });
  await page.getByRole('radio', { name: 'Graph', exact: true }).click();
  const canvas = page.getByRole('region', { name: '2D Graph' }).locator(PLOT);
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const target of [1e-9, 1e-8, 1e8, 1e9]) {
    const span = await page.evaluate(() => {
      const { xmin, xmax } = window.slopculator.graph.view();
      return xmax - xmin;
    });
    await page.mouse.wheel(0, Math.log(target / span) / Math.log(1.0015));
    await page.waitForFunction((target) => {
      const v = window.slopculator.graph.view();
      return Object.values(v).every(Number.isFinite) && Math.abs((v.xmax - v.xmin) / target - 1) < 0.01;
    }, target);
    expect((await page.evaluate(() => window.slopculator.graph.png())).startsWith('data:image/png'), 'the extreme view exports');
  }
  for (const deltaY of [-2800, 40000]) {
    const spans = await canvas.evaluate((el, deltaY) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const span = () => {
        const view = window.slopculator.graph.view();
        return view.xmax - view.xmin;
      };
      const points = [span()];
      for (let i = 0; i < 24; i++) {
        el.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: left + width / 3, clientY: top + height / 2 }));
        points.push(span());
      }
      return points;
    }, deltaY);
    expect(spans.every((span) => Number.isFinite(span) && span > 0), 'every rapid wheel view stays finite and nondegenerate');
    expect(spans[0] !== spans.at(-1) && spans.at(-2) === spans.at(-1), 'zoom moves, then stops at a usable limit');
    await page.getByRole('button', { name: 'Reset view' }).press('Space');
    expect(await page.evaluate(() => {
      const v = window.slopculator.graph.view();
      return v.xmax - v.xmin === 20;
    }), 'Reset recovers the home scale after hitting the limit');
  }
  await page.getByRole('button', { name: 'Fit curves' }).press('Enter');
  expect(await page.evaluate(() => {
    const v = window.slopculator.graph.view();
    return Object.values(v).every(Number.isFinite) && v.ymin < v.ymax;
  }), 'Fit recovers a finite view');
});

await check('stress: damaged storage and quota failures leave the working sheet usable', async (page, context) => {
  await context.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (window.refuseSheetWrites && key === window.slopKeys.document) throw new DOMException('Disk full', 'QuotaExceededError');
      set.call(this, key, value);
    };
  });
  await page.evaluate(() => {
    localStorage.setItem(window.slopKeys.document, '{"rows":');
    localStorage.setItem(window.slopKeys.sessions, JSON.stringify([
      { name: '温度 🌡️', doc: { rows: [{ text: '2^-30000' }] } },
      { name: '温度 🌡️', doc: { rows: [{ text: '9' }] } },
      { name: '  ', doc: { rows: [{ text: '10' }] } },
    ]));
  });
  await openApp(page);
  await lineCount(page, 0);
  await page.keyboard.press('Control+Alt+O');
  const dialog = page.getByRole('dialog', { name: 'Sheets & Examples' });
  const sheet = dialog.getByRole('button', { name: /^温度/ });
  await sheet.first().waitFor();
  expect(await sheet.count() === 1, 'one entry remains for the Unicode name');
  await sheet.click();
  await hasLine(page, '2^-30000', '1.25930254358E-9031');
  await page.evaluate(() => { window.refuseSheetWrites = true; });
  await enter(page, 'convert(1e308,"atm","bar")');
  await hasLine(page, 'convert(1e308,"atm","bar")', '1.01325E308');
  await page.locator('[data-toast]').getByText("This sheet isn't being saved", { exact: false }).waitFor();
  await page.evaluate(() => { window.refuseSheetWrites = false; });
  await enter(page, 'psych(-100,0)');
  expect(await page.evaluate(() => window.slopculator.lines().at(-1).result.includes('No dew point')), 'dry air has no dew point');
  await saved(page, 'psych(-100,0)');
});

await check('stress: repeated undo and redo while a slider is held preserve its dependent line', async (page) => {
  await page.evaluate(() => window.slopculator.setLines(['a = 2', 'a + 1']));
  const slider = page.getByRole('slider', { name: 'Value for a' });
  const box = await slider.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 8 });
  await page.waitForFunction(() => window.slopculator.lines()[0].value !== 2);
  const moved = (await lines(page))[0].text;
  await slider.evaluate((el) => el.blur());
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Control+z');
    await hasLine(page, 'a + 1', '3');
    await page.keyboard.press('Control+Shift+z');
    await hasLine(page, moved);
  }
  await page.mouse.up();
  await page.keyboard.press('Control+z');
  await hasLine(page, 'a + 1', '3');
});

await check('phone: full graph opens with focus, keeps the composer inert, and Escape returns to the graph block', async (page) => {
  await enter(page, 'y = 1/x');
  const opener = page.getByRole('button', { name: 'Open graph' });
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Full screen graph' });
  const done = dialog.getByRole('button', { name: 'Done' });
  expect(await done.evaluate((el) => el === document.activeElement), 'Done gets initial focus');
  expect(await composer(page).count() === 0, 'the composer is outside the full graph’s accessibility tree');
  await done.press('Shift+Tab');
  expect(await dialog.getByRole('button', { name: 'Reset view' }).evaluate((el) => el === document.activeElement), 'reverse Tab wraps inside the graph dialog');
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `the full graph traps ${key}`);
    }
  }
  await page.keyboard.press('Control+s');
  expect(await page.getByRole('dialog').count() === 1, 'workspace shortcuts stay behind the open graph');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  expect(await opener.evaluate((el) => el === document.activeElement), 'Escape returns to the graph opener');
  await opener.press('Space');
  await done.press('Space');
  expect(await opener.evaluate((el) => el === document.activeElement), 'Done returns to the graph opener');
  await opener.press('Enter');
  await page.setViewportSize({ width: 900, height: 844 });
  await page.getByRole('radiogroup', { name: 'Layout' }).waitFor();
  await page.setViewportSize(PHONE);
  await opener.waitFor();
  expect(await dialog.count() === 0, 'returning to phone width does not reopen the graph');
  await opener.press('Enter');
  await page.evaluate(() => window.slopculator.setLines([]));
  await dialog.getByText('Plot a curve', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  expect(await composer(page).evaluate((el) => el === document.activeElement), 'closing an emptied graph falls back to the composer');
}, { phone: true });

await check('web: reduced motion skips graph glide and the clear-key wipe', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page, 'y = x');
  const zoom = page.getByRole('button', { name: 'Zoom in' });
  await page.getByRole('button', { name: 'Reset view' }).click();
  await zoom.click();
  expect(await page.evaluate(() => {
    const v = window.slopculator.graph.view();
    return Math.abs(v.xmax - v.xmin - 20 / 1.4) < 1e-8;
  }), 'zoom reaches its target immediately with reduced motion');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Modes' }).click();
  await page.getByRole('radiogroup', { name: 'Motion preference' }).getByRole('radio', { name: 'Off' }).click();
  await page.keyboard.press('Escape');
  await composer(page).fill('123');
  await page.getByRole('button', { name: 'Show keypad' }).click();
  const back = page.locator('[data-action="back"]');
  await back.dispatchEvent('pointerdown');
  await page.locator('[data-action="back"][data-armed]').waitFor();
  expect(await back.evaluate((el) => getComputedStyle(el, '::after').animationName === 'none'), 'Off shows the arming tint without a wipe');
  await back.dispatchEvent('pointerup');
});

await check('web: tabbing through a slider bound leaves its range automatic', async (page) => {
  await enter(page, 'a = 1');
  const minButton = page.getByRole('button', { name: /edit slider minimum/ });
  await minButton.press('Enter');
  const min = page.getByRole('spinbutton', { name: 'Min', exact: true });
  expect(await min.evaluate((el) => el === document.activeElement), 'opening the minimum sends focus to its field');
  await min.fill('-123');
  await min.press('Escape');
  expect(await minButton.evaluate((el) => el === document.activeElement), 'Escape cancels the draft and returns to the bound button');
  await minButton.press('Enter');
  expect(await min.inputValue() !== '-123', 'Escape did not change the real bound');
  await min.press('Tab');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await lineCount(page, 0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await minButton.press('Enter');
  await min.fill('-2.5');
  await min.press('Tab');
  expect((await minButton.getAttribute('aria-label')).startsWith('-2.5'), 'a valid fractional bound is saved');
  await min.fill('');
  await min.press('Tab');
  expect(await min.inputValue() === '-2.5', 'a blank bound restores the previous value');
});

await check('tablet: a long sheet title leaves every header control on screen', async (page) => {
  await page.setViewportSize({ width: 761, height: 700 });
  const layout = page.getByRole('radiogroup', { name: 'Layout' });
  await layout.waitFor();
  await page.keyboard.press('Control+s');
  await page.getByRole('textbox', { name: 'Sheet name' }).fill('A rather long sheet title for a narrow touch tablet');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const menu = page.getByRole('button', { name: 'Sheet actions' });
  expect(await menu.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth - 12), 'the long name trims before the menu reaches the edge');
  await menu.click();
  await page.getByRole('menuitem', { name: 'Sheets & Examples…' }).waitFor();
}, { phone: true });

for (const phone of [false, true]) {
  await check(`${phone ? 'phone' : 'desktop'}: dialogs wrap Tab both ways and restore their openers`, async (page) => {
    const menu = page.getByRole('button', { name: 'Sheet actions' });
    await menu.press('Space');
    await page.getByRole('menu').waitFor();
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement.matches('[role="menuitem"]')), 'Menu arrows focus a command');
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'hidden' });
    expect(await menu.evaluate((el) => el === document.activeElement), 'Menu Escape restores its trigger');

    for (const [name, direct] of [
      ['Find', 'Find'], ['Modes', 'Modes'], ['Sheets', phone ? 'Sheets' : 'Untitled Sheet'],
      ['History', phone ? 'History' : null], ['Save Sheet…', null], ['Privacy', null],
    ]) {
      const opener = direct ? page.getByRole('button', { name: direct, exact: true }) : menu;
      for (const via of ['Escape', 'Close', 'backdrop']) {
        await opener.press('Enter');
        if (!direct) await page.getByRole('menuitem', { name, exact: true }).press('Enter');
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await page.waitForFunction(() => document.activeElement.closest('[role="dialog"]'));
        for (const key of ['Shift+Tab', 'Tab']) {
          for (let i = 0; i < 24; i++) {
            await page.keyboard.press(key);
            expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `${name} traps ${key}`);
          }
        }
        if (via === 'Escape') await page.keyboard.press('Escape');
        else if (via === 'Close') await dialog.getByRole('button', { name: 'Close', exact: true }).press('Space');
        else await page.mouse.click(3, 3);
        await dialog.waitFor({ state: 'hidden' });
        await page.waitForFunction((el) => el === document.activeElement, await opener.elementHandle());
      }
    }
  }, { phone });
}

await check('desktop: keyboard focus immediately reveals card actions', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page, 'y = x^2 - 1');
  const card = page.locator('.row-card');
  await card.locator('.row-main').focus();
  for (const name of ['Hide from graph', 'Copy expression', 'Delete line']) {
    await page.keyboard.press('Tab');
    const action = card.getByRole('button', { name, exact: true });
    expect(await action.evaluate((el) => el === document.activeElement && getComputedStyle(el.parentElement).opacity === '1'),
      `${name} is reachable and visible with the keyboard`);
  }
});

await check('web: history confirmation wraps and returns to its Clear button', async (page) => {
  await enter(page, '2+2');
  await sheetAction(page, 'History');
  const history = page.getByRole('dialog', { name: 'Calculation History' });
  const clear = history.getByRole('button', { name: 'Clear', exact: true });
  await clear.press('Enter');
  const confirmation = page.getByRole('dialog', { name: 'Clear History?' });
  await confirmation.waitFor();
  await page.waitForFunction(() => document.activeElement.closest('[role="dialog"]')?.textContent.includes('Clear History?'));
  for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Tab']) {
    await page.keyboard.press(key);
    expect(await confirmation.evaluate((el) => el.contains(document.activeElement)), 'focus stays in the confirmation');
  }
  await page.keyboard.press('Escape');
  await confirmation.waitFor({ state: 'hidden' });
  await page.waitForFunction((el) => el === document.activeElement, await clear.elementHandle());
});

await check('web: committed errors update the existing live region', async (page) => {
  const region = page.getByRole('status');
  const before = await region.count();
  await enter(page, '1/0');
  const error = region.filter({ hasText: 'Division by zero' });
  await error.waitFor();
  expect(await region.count() === before, 'committing an error updates a region that is already mounted');
});

await check('phone: keypad deck pages respond to arrows and expose one Tab stop', async (page) => {
  await page.getByRole('radio', { name: 'Math', exact: true }).press('Space');
  const pages = page.getByRole('tablist', { name: 'Math pages' });
  const first = pages.getByRole('tab').first();
  const last = pages.getByRole('tab').last();
  await first.press('ArrowRight');
  expect(await pages.getByRole('tab').nth(1).evaluate((el) => el === document.activeElement && el.getAttribute('aria-selected') === 'true'), 'ArrowRight focuses and selects the next page');
  await page.keyboard.press('End');
  expect(await last.evaluate((el) => el === document.activeElement), 'End reaches the last page');
  expect(await last.evaluate((el) => getComputedStyle(el).outlineStyle === 'solid'), 'the active page has a visible keyboard ring');
  await page.keyboard.press('Tab');
  expect(await pages.evaluate((el) => !el.contains(document.activeElement)), 'Tab leaves the page strip for the keys');
}, { phone: true });

await check('phone: Sheets keeps the untitled name readable at 320px', async (page) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole('button', { name: 'Sheets', exact: true }).press('Enter');
  const title = page.getByRole('dialog').getByText('Untitled Sheet', { exact: true });
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the current sheet name fits beside its actions');
}, { phone: true });

await check('web: table headers stay readable and pinned while both axes scroll through resize', async (page) => {
  const cells = Array.from({ length: 30 }, (_, i) => i === 6 ? '' : i === 7 ? '1/0' : String(i));
  const header = 'measurementColumnWithAVeryLongName';
  const columns = [
    { header, cells },
    ...Array.from({ length: 7 }, (_, i) => ({ header: `measurementColumn${i + 2}`, cells })),
    { header: `1/${header}`, cells: [] },
  ];
  await page.locator('input[type=file][accept*="json"]').setInputFiles({
    name: 'wide-table.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ rows: [{ id: 'wide-table', kind: 'table', columns }] })),
  });
  const area = page.getByRole('region', { name: 'Data table cells' });
  await area.waitFor();
  expect(await area.getByRole('row').count() >= 31, 'all 30 data rows are present');
  expect(await area.getByRole('columnheader').count() === 9, 'all nine columns are present');
  await area.evaluate((el) => new Promise((done) => {
    el.addEventListener('scroll', done, { once: true });
    el.scrollTo({ left: 150, top: 220 });
  }));
  for (const width of [1440, 900, 768, 390, 320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.waitForFunction((phone) => Boolean(document.querySelector('.ph')) === phone, width < 761);
    expect(await area.evaluate((el) => {
      const bounds = el.getBoundingClientRect(), head = el.querySelector('th').getBoundingClientRect();
      return document.documentElement.scrollWidth === innerWidth && bounds.left >= 0 && bounds.right <= innerWidth
        && head.width >= 128 && Math.abs(head.top - bounds.top) < 1
        && el.scrollWidth > el.clientWidth && el.scrollTop === 220 && el.scrollLeft === 150;
    }), `the table stays contained, pinned and scrolled at ${width}px`);
  }
  const lastCell = area.getByRole('textbox', { name: 'measurementColumn8 row 30' });
  await lastCell.focus();
  await lastCell.press('Tab');
  const computed = area.locator('tbody tr').nth(7).locator('output');
  expect(!(await computed.innerText()).trim(), 'a formula with an invalid input stays blank');
});

await check('phone: repeated touch pinch and pan stay usable at extreme scales', async (page, context) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page, 'y = 1/(x-1)');
  await page.getByRole('button', { name: 'Open graph' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Full screen graph' });
  const reset = dialog.getByRole('button', { name: 'Reset view' });
  await reset.waitFor();
  const cdp = await context.newCDPSession(page);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const fingers = (half) => [{ id: 1, x: 195 - half, y: 460 }, { id: 2, x: 195 + half, y: 460 }];
  const view = () => page.evaluate(() => window.slopculator.graph.view());
  const span = (v) => v.xmax - v.xmin;
  for (const [from, to, repeats] of [[25, 155, 24], [155, 25, 12]]) {
    const spans = [];
    for (let i = 0; i < repeats; i++) {
      await touch('touchStart', fingers(from));
      await touch('touchMove', fingers(to));
      await touch('touchEnd', []);
      const v = await view();
      expect(Object.values(v).every(Number.isFinite) && span(v) > 0 && v.ymax > v.ymin, 'pinch leaves both axes usable');
      spans.push(span(v));
    }
    expect(from === 25 ? spans.at(-1) < 1e-8 && spans.at(-1) === spans.at(-2) : spans.at(-1) > 1e8, 'pinch covers the requested extremes');
    if (from === 25) await reset.press('Enter');
  }
  const beforePan = await view();
  await touch('touchStart', [{ id: 1, x: 80, y: 255 }]);
  await touch('touchMove', [{ id: 1, x: 140, y: 315 }]);
  await touch('touchEnd', []);
  expect((await view()).xmin !== beforePan.xmin, 'one finger can still pan after a pinch');
  await dialog.getByRole('button', { name: 'Fit curves' }).press('Space');
  expect(Object.values(await view()).every(Number.isFinite), 'Fit leaves a finite view');
  await reset.press('Enter');
  expect(span(await view()) === 20, 'Reset restores the home scale');
}, { phone: true });

await check('phone: a rising visual keyboard keeps the table cell and Find clear of the dock', async (page) => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: `row-${i}`, kind: 'expr', text: `${i} + 1`, color: 0 }));
  rows.push({ id: 'keyboard-table', kind: 'table', columns: [{ header: 'q', cells: Array.from({ length: 25 }, (_, i) => String(i)) }], color: 1 });
  await page.locator('input[type=file][accept*="json"]').setInputFiles({ name: 'keyboard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows })) });
  const cell = page.getByRole('textbox', { name: 'q row 25' });
  await cell.focus();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - 320 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.locator('.ph[data-keyboard]').waitFor();
  expect(await cell.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const body = el.closest('.ph-canvas').getBoundingClientRect();
    return rect.top > body.top + 50 && rect.bottom <= body.bottom + 1;
  }), 'the focused last cell stays inside the scroller above the composer');
  await page.getByRole('button', { name: 'Find', exact: true }).tap();
  const dialog = page.getByRole('dialog', { name: 'Find Function or Example' });
  await dialog.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
  expect(await dialog.evaluate((el) => el.getBoundingClientRect().bottom <= visualViewport.height), 'Find fits above the raised keyboard');
  await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
}, { phone: true });

const touchViewports = [[390, 844], [844, 390], [320, 568], [568, 320], [768, 1024], [1024, 768]];
for (const [width, height] of touchViewports) {
  const size = `${width}x${height}`;
  await check(`touch layout ${size}: keypad, primary hit targets and safe areas`, async (page, context) => {
    const phoneLayout = width < 761 || height <= 460;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enter(page, 'a = 2');
    await enter(page, 'y = a x^2');
    if (!phoneLayout) await page.keyboard.press('Control+Alt+Shift+K');
    const keys = page.locator('[data-key="7"]');
    await keys.waitFor();
    const targets = phoneLayout
      ? '.ph-header button, .ph-enter, .ph-key, .ph-tab-ac, .ph-tab[aria-pressed], .ph-tab-123'
      : 'header [aria-label="Find"], header [aria-label="Modes"], header [aria-label="Sheet actions"], [data-key="7"]';
    const metrics = await page.locator(targets).evaluateAll((elements) => elements.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const after = getComputedStyle(el, '::after');
      const hasHitSlop = after.content !== 'none' && after.position === 'absolute';
      const hitW = hasHitSlop ? Math.max(width, parseFloat(after.width) || width) : width;
      const hitH = hasHitSlop ? Math.max(height, parseFloat(after.height) || height) : height;
      const label = el.getAttribute('aria-label') ?? el.textContent.trim();
      const hit = el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      return { label, x, y, width, height, hitW, hitH, hit };
    }));
    if (shots) appendFileSync(`${shots}/touch-hit-targets.log`, `${size} ${JSON.stringify(metrics)}\n`);
    expect(metrics.length >= (phoneLayout ? 30 : 4), 'the primary controls were measured');
    for (const hit of metrics) {
      // Slim top-row keys (34 to 40px) and compact horizontal tabs keep the compact keypad density with at least 34px hit height.
      const minH = phoneLayout ? 33.99 : 35.99;
      const minW = phoneLayout ? 27.99 : 35.99;
      expect(hit.hitW >= minW && hit.hitH >= minH && hit.hit, `${hit.label} needs a reachable touch target: ${JSON.stringify(hit)}`);
    }
    if (phoneLayout) {
      const hvacFit = await page.evaluate(() => {
        const strip = document.querySelector('.ph-tabstrip');
        const hvac = [...strip.querySelectorAll('.ph-tab')].find((b) => b.textContent.trim() === 'HVAC');
        if (!strip || !hvac) return false;
        const sr = strip.getBoundingClientRect(), hr = hvac.getBoundingClientRect();
        return hr.right <= sr.right + 1;
      });
      expect(hvacFit, `HVAC tab stays unclipped at ${size}`);
    }
    if (shots) {
      // The DOM can have a graph block a frame before the canvas paints its background.
      await page.waitForFunction(() => {
        const canvas = document.querySelector('[aria-label="2D Graph"] canvas:not([data-lg-canvas])');
        if (!canvas) return false;
        const sample = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
        sample.drawImage(canvas, 0, 0, 1, 1, 0, 0, 1, 1);
        return sample.getImageData(0, 0, 1, 1).data[3] > 0;
      });
      await page.screenshot({ path: `${shots}/touch-${size}.png`, animations: 'disabled' });
    }
    if (!phoneLayout) return;
    if (height <= 460) {
      await page.addStyleTag({ content: ':root { --safe-left: 44px; --safe-right: 30px; --safe-top: 0px; --safe-bottom: 16px; }' });
      const safe = await page.evaluate(() => {
        const header = document.querySelector('.ph-header').getBoundingClientRect();
        const tray = document.querySelector('.ph-tray').getBoundingClientRect();
        const canvas = document.querySelector('.ph-canvas').getBoundingClientRect();
        return { left: header.left, right: innerWidth - header.right, foot: innerHeight - tray.bottom, padding: getComputedStyle(document.querySelector('.ph-tray')).paddingBottom, side: tray.left >= canvas.right };
      });
      expect(safe.left === 44 && safe.right === 30 && safe.padding === '16px' && safe.foot === 0 && safe.side, 'simulated notch insets protect both columns and the keypad foot');
    }

    const abc = page.getByRole('button', { name: 'ABC', exact: true });
    await abc.tap();
    expect(await composer(page).getAttribute('inputmode') === 'text' && await keys.count() === 0, 'ABC gives the system keyboard the input');
    await abc.tap();
    expect(await composer(page).getAttribute('inputmode') === 'none' && await keys.count() === 1, 'turning off ABC returns the number pad');

    await page.locator('.ph-canvas').evaluate((el) => { el.scrollTop = 0; });
    const scroller = page.locator('.ph-canvas');
    const scroll = () => scroller.evaluate((el) => el.scrollTop);
    const cdp = await context.newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const track = page.locator('.row-s-track').first();
    await track.scrollIntoViewIfNeeded();
    const box = await track.boundingBox();
    const x = box.x + box.width * .45, y = box.y + box.height * .5;
    const before = await scroll();
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x: x + box.width * .2, y: y + 16 }]);
    // Hold before lifting. A fast lift reads as a flick, and Edge then drops the next tap (Open graph) to stop the fling.
    await page.waitForTimeout(150);
    await touch('touchEnd', []);
    await page.waitForFunction(() => window.slopculator.lines()[0].text !== 'a = 2');
    expect(await scroll() === before, 'dragging a slider leaves the sheet scroll position alone');

    await page.getByRole('button', { name: 'Open graph' }).tap();
    const plot = page.getByRole('dialog', { name: 'Full screen graph' }).locator(PLOT);
    const graph = await plot.boundingBox();
    const cx = graph.x + graph.width / 2, cy = graph.y + graph.height / 2;
    const view = () => page.evaluate(() => window.slopculator.graph.view());
    const initial = await view();
    await touch('touchStart', [{ id: 1, x: cx - 30, y: cy }, { id: 2, x: cx + 30, y: cy }]);
    await touch('touchMove', [{ id: 1, x: cx - 60, y: cy + 12 }, { id: 2, x: cx + 60, y: cy + 12 }]);
    await touch('touchEnd', []);
    const zoomed = await view();
    expect(zoomed.xmax - zoomed.xmin < initial.xmax - initial.xmin, 'pinch zooms the canvas');
    expect(await page.evaluate(() => scrollX === 0 && scrollY === 0 && visualViewport.scale === 1), 'pinching the canvas leaves page scroll and zoom alone');
    await page.getByRole('button', { name: 'Done', exact: true }).tap();
  }, { phone: true, viewport: { width, height } });
}

for (const [width, height] of [[1440, 900], ...touchViewports.slice(0, 3)]) {
  await check(`production audit ${width}x${height}: edit, tables, overlays and themes`, async (page) => {
    await enter(page, 'a = 2');
    await enter(page, '1 + 2');
    await composer(page).press('ArrowUp');
    await enter(page, '3 + 4');
    await page.getByRole('slider', { name: 'Value for a' }).press('ArrowRight');
    await composer(page).focus();
    await sheetAction(page, 'Add Data Table');
    const cell = page.getByRole('textbox', { name: 'y1 row 4' });
    await cell.focus();
    await cell.fill('12');
    if (width < 1000) {
      const visible = await cell.evaluate((el) => {
        const cell = el.getBoundingClientRect();
        const sheet = el.closest('.ph-canvas').getBoundingClientRect();
        return cell.top >= sheet.top && cell.bottom <= sheet.bottom + 1 && getComputedStyle(document.querySelector('.ph-tray')).display === 'none';
      });
      expect(visible, 'the bottom table cell remains above the dock while focused');
    }
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    const find = page.getByRole('combobox', { name: 'Search functions' });
    await find.fill('sqrt');
    await find.press('Enter');
    await composer(page).fill('');
    await page.getByRole('button', { name: 'Modes', exact: true }).click();
    const modes = page.getByRole('dialog', { name: 'Modes & Appearance' });
    await modes.getByRole('radio', { name: 'Light', exact: true }).click();
    expect(await page.locator('html').getAttribute('data-theme') === 'light', 'Light applies');
    await modes.getByRole('radio', { name: 'Dark', exact: true }).click();
    const oled = modes.getByRole('switch', { name: 'Pure Black OLED' });
    await oled.click();
    await oled.click();
    expect(await page.locator('html').getAttribute('data-oled') === 'true', 'OLED applies');
    await modes.getByRole('switch', { name: 'High Contrast' }).click();
    expect(await page.locator('html').getAttribute('data-contrast') === 'true', 'high contrast applies');
    await modes.getByRole('button', { name: 'Close', exact: true }).click();
    await page.keyboard.press('Control+Alt+o');
    await page.getByRole('dialog', { name: 'Sheets & Examples' }).getByRole('button', { name: 'Close', exact: true }).click();
    await page.keyboard.press('Control+Alt+y');
    await page.getByRole('dialog', { name: 'History' }).getByRole('button', { name: 'Close', exact: true }).click();
    await enter(page, 'y = a cos(x)');
    await page.getByRole('region', { name: '2D Graph' }).locator(PLOT).waitFor();
  }, { phone: width !== 1440, viewport: { width, height } });
}

await check('web: steps and poles leave gaps, and the graph announces a point', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.slopculator.setSettings({ deg: false }));
  await page.getByRole('radio', { name: 'Graph', exact: true }).click();
  for (const [expression, gap, valid] of [
    ['1/x', [0, 0], [2, 0.5]],
    ['1/(x-1)', [1, 0], [3, 0.5]],
    ['tan(x)', [Math.PI / 2, 0], [Math.PI / 4, 1]],
    ['sec(x)', [Math.PI / 2, 0], [0, 1]],
    ['floor(x)', [1, 0.5], [0.5, 0]],
    ['abs(x)/x', [0, 0], [2.5, 1]],
    ['ln(x)', [-0.5, -1], [1, 0]],
  ]) {
    await page.evaluate((expression) => window.slopculator.setLines([`y = ${expression}`]), expression);
    await page.waitForFunction(([x, y]) => {
      const readout = window.slopculator.graphReadout(x, y);
      const actual = readout?.match(/, ([^,]+)\)$/)?.[1].replace('−', '-');
      return actual !== undefined && Math.abs(Number(actual) - y) < 0.01;
    }, valid, { timeout: 3000 });
    expect(await page.evaluate(([x, y]) => window.slopculator.graphReadout(x, y), gap) === null,
      `${expression} leaves a gap instead of a trace target`);
  }
  await page.evaluate(() => window.slopculator.setLines(['y = x^2 - 1']));
  const plot = page.getByRole('group', { name: /^Plot canvas/ });
  await plot.focus();
  await page.waitForFunction(() => window.slopculator.graphReadout(1, 0)?.includes('zero'));
  await page.keyboard.press(']');
  const readout = page.getByRole('region', { name: '2D Graph' }).getByRole('status');
  expect((await readout.innerText()).includes('('), 'brackets announce coordinates in the live region');
  await page.keyboard.press('Enter');
  expect((await readout.innerText()).startsWith('Pinned '), 'Enter announces that the point is pinned');
});

const pass9Shots = process.env.PASS9_SHOTS;
if (pass9Shots) mkdirSync(pass9Shots, { recursive: true });
const shot9 = (page, name) => pass9Shots && page.screenshot({ path: `${pass9Shots}/${name}.png`, animations: 'disabled' });

for (const [width, height, phone] of [[320, 568, true], [390, 844, true], [568, 320, true], [844, 390, true], [1440, 900, false]]) {
  await check(`Pass 9 suggestions fit ${width}x${height}`, async (page) => {
    if (phone && height < 400) {
      await page.addStyleTag({ content: ':root { --safe-left: 38px; --safe-right: 24px; --safe-bottom: 12px; }' });
    }
    const input = composer(page);
    const draft = 'sensor';
    await page.evaluate(() => window.slopculator.setLines(Array.from({ length: 6 }, (_, i) => `sensor${i}${'a'.repeat(140)} = ${i}`)));
    const before = await input.boundingBox();
    await input.fill(draft);
    const list = page.getByRole('listbox', { name: 'Suggestions' });
    await list.waitFor();
    expect(await list.getByRole('option').count() === 6, 'all six matches are available');
    const after = await input.boundingBox();
    const fits = (el = document.querySelector('[aria-label="Suggestions"]')) => {
      if (!el) return false;
      const r = el.getBoundingClientRect(), v = visualViewport;
      const header = document.querySelector('header').getBoundingClientRect();
      const tray = document.querySelector('.ph-tray')?.getBoundingClientRect();
      const safe = document.querySelector('.ph-header')?.getBoundingClientRect();
      const besideTray = !tray || tray.width === 0 || r.right <= tray.left + 1 || r.bottom <= tray.top + 1;
      return r.left >= Math.max(v.offsetLeft, safe?.left ?? 0) && r.right <= Math.min(v.offsetLeft + v.width, safe?.right ?? Infinity)
        && r.top >= Math.max(v.offsetTop, header.bottom) && r.bottom <= v.offsetTop + v.height
        && besideTray && window.contentWidth(el) <= el.clientWidth + 1
        && [...el.children].every((child) => child.getBoundingClientRect().right <= r.right);
    };
    expect(await list.evaluate(fits), 'suggestions and options stay inside the visible column');
    expect(Math.abs(after.y - before.y) < 1, 'suggestions leave the composer at its original height');
    await input.press('ArrowUp');
    const selected = list.getByRole('option', { selected: true });
    expect(await selected.evaluate((el) => {
      const option = el.getBoundingClientRect(), list = el.parentElement.getBoundingClientRect();
      return option.top >= list.top && option.bottom <= list.bottom;
    }), 'keyboard selection scrolls into view');
    await input.press('Tab');
    expect((await input.inputValue()).startsWith('sensor5'), 'Tab accepts the full name');
    await page.evaluate(() => window.slopculator.setLines(['meanValue = 0', 'spread = 1']));
    await input.fill('norm');
    await list.waitFor();
    await shot9(page, `autocomplete-${width}x${height}`);
    if (phone && height > 450) {
      await page.getByRole('button', { name: 'ABC', exact: true }).click();
      await page.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - 272 });
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.locator('.ph[data-keyboard]').waitFor();
      await page.waitForFunction(fits, undefined, { timeout: 3000 });
      expect((await input.boundingBox()).y < height - 272, 'the composer is above the keyboard');
      await shot9(page, `autocomplete-keyboard-${width}x${height}`);
    }
  }, { phone, viewport: { width, height } });
}

const graphView9 = (page) => page.evaluate(() => window.slopculator.graph.view());
const graphPoint9 = (view, fx, fy) => [
  view.xmin + fx * (view.xmax - view.xmin),
  view.ymax - fy * (view.ymax - view.ymin),
];
function sameGraphPoint9(a, b, message, tolerance = 1e-8) {
  expect(Math.hypot(a[0] - b[0], a[1] - b[1]) < tolerance, `${message}. Got ${a}, expected ${b}`);
}

await check('Pass 9 desktop wheel and zoom controls preserve their anchor', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.slopculator.setLines(['y = x']));
  const canvas = page.getByRole('region', { name: '2D Graph' }).locator(PLOT);
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  await page.getByRole('button', { name: 'Reset view' }).press('Enter');
  const before = await graphView9(page);
  const [px, py] = [Math.floor(box.width * 0.71), Math.floor(box.height * 0.29)];
  await page.mouse.move(box.x + px, box.y + py);
  await page.mouse.wheel(0, -240);
  await page.waitForFunction((span) => {
    const v = window.slopculator.graph.view();
    return v.xmax - v.xmin < span;
  }, before.xmax - before.xmin);
  const after = await graphView9(page);
  sameGraphPoint9(graphPoint9(after, px / box.width, py / box.height), graphPoint9(before, px / box.width, py / box.height), 'wheel keeps the world point under the pointer');
  const fx = (box.width + 428) / (2 * box.width), fy = (box.height + 64 - 72) / (2 * box.height);
  await page.getByRole('button', { name: 'Zoom in' }).press('Enter');
  sameGraphPoint9(graphPoint9(await graphView9(page), fx, fy), graphPoint9(after, fx, fy), 'zoom control keeps the visible plot center');
});

await check('Pass 9 moving pinch and double tap preserve the focal point', async (page, context) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.slopculator.setLines(['y = x']));
  await page.getByRole('button', { name: 'Open graph' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Full screen graph' });
  const canvas = dialog.locator(PLOT);
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  await dialog.getByRole('button', { name: 'Reset view' }).press('Enter');
  await page.waitForFunction(() => window.slopculator.graphReadout(0, 0) !== null);
  const view = await graphView9(page);
  const cdp = await context.newCDPSession(page);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const finger = (id, x, y) => ({ id, x: x + box.x, y: y + box.y });
  const start = [finger(1, 95, 250), finger(2, 175, 250)];
  const end = [finger(1, 90, 360), finger(2, 290, 360)];
  await touch('touchStart', start);
  await touch('touchMove', end);
  const pinch = await graphView9(page);
  expect(Math.abs((pinch.xmax - pinch.xmin) / (view.xmax - view.xmin) - 0.4) < 1e-8, 'pinch uses the finger spacing');
  sameGraphPoint9(graphPoint9(pinch, 190 / box.width, 360 / box.height), graphPoint9(view, 135 / box.width, 250 / box.height), 'the graph follows both moving fingers');

  const three = [...end, finger(3, 315, 440)];
  await touch('touchStart', three);
  await touch('touchEnd', [end[0]]);
  const rebased = await graphView9(page);
  expect(isDeepStrictEqual(rebased, pinch), 'replacing a pinch finger leaves the current view in place');
  await touch('touchMove', [end[1], finger(3, 315, 495)]);
  await page.waitForFunction((before) => {
    const v = window.slopculator.graph.view();
    return Math.abs(v.xmax - v.xmin - (before.xmax - before.xmin)) > 0.01;
  }, pinch, { timeout: 3000 });
  const continued = await graphView9(page);
  sameGraphPoint9(graphPoint9(continued, 302.5 / box.width, 427.5 / box.height), graphPoint9(pinch, 302.5 / box.width, 400 / box.height), 'pinch picks up at the replacement pair midpoint', 1e-6);
  await touch('touchEnd', []);
  const tapped = finger(1, 275, 225);
  await touch('touchStart', [tapped]);
  await touch('touchEnd', []);
  await touch('touchStart', [tapped]);
  await touch('touchEnd', []);
  const after = await graphView9(page);
  expect(Math.abs((after.xmax - after.xmin) / (continued.xmax - continued.xmin) - 0.5) < 1e-8, 'double tap halves the span');
  sameGraphPoint9(graphPoint9(after, 275 / box.width, 225 / box.height), graphPoint9(continued, 275 / box.width, 225 / box.height), 'double tap holds the tapped point');
}, { phone: true });

for (const [width, height, phone] of [[320, 568, true], [390, 844, true], [844, 390, true], [1440, 900, false]]) {
  await check(`Pass 9 trace and POI badges stay inside ${width}x${height}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.slopculator.setLines(['y = x']));
    if (phone) await page.getByRole('button', { name: 'Open graph' }).press('Enter');
    else await page.getByRole('radio', { name: 'Graph', exact: true }).click();
    const region = (phone ? page.getByRole('dialog', { name: 'Full screen graph' }) : page).getByRole('region', { name: '2D Graph' });
    const canvas = region.locator(PLOT);
    await canvas.waitFor();
    await region.getByRole('button', { name: 'Reset view' }).press('Enter');
    await page.waitForFunction(() => window.slopculator.graphReadout(0, 0) !== null);
    const box = await canvas.boundingBox(), view = await graphView9(page);
    const points = [[7, 67], [box.width - 7, 67], [7, box.height - (phone ? 27 : 84)], [box.width - 7, box.height - (phone ? 62 : 84)]];
    const graphPoints = points.map(([x, y]) => graphPoint9(view, x / box.width, y / box.height));
    await page.evaluate(([a, b, c, d]) => {
      window.slopculator.setLines([`y = ${a[1]} - (x - (${a[0]}))^2`, `y = ${b[1]} - (x - (${b[0]}))^2`, `(${c[0]}, ${c[1]})`, `(${d[0]}, ${d[1]})`]);
      window.badges9 = [];
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
        if (this.canvas.isConnected && /^(?:max |min |zero |intersection )?\(/.test(text) && this.textBaseline === 'middle' && this.textAlign === 'left') {
          const w = Math.min(maxWidth ?? Infinity, this.measureText(text).width);
          window.badges9.push({ text, left: x - 6, right: x + w + 6, top: y - 10, bottom: y + 10 });
        }
        return maxWidth === undefined ? original.call(this, text, x, y) : original.call(this, text, x, y, maxWidth);
      };
    }, graphPoints);
    for (const [i, [x, y]] of points.entries()) {
      if (i < 2) {
        await page.waitForFunction(([gx, gy]) => window.slopculator.graphReadout(gx, gy)?.startsWith('max ('), graphPoints[i], { timeout: 3000 });
      } else {
        await page.waitForFunction(([gx, gy]) => window.slopculator.graphReadout(gx, gy)?.startsWith('('), graphPoints[i], { timeout: 3000 });
      }
      await page.evaluate(() => { window.badges9.length = 0; });
      // Pin the first three, then hover to leave an active trace beside the existing badges.
      if (i < 3) await page.mouse.click(box.x + x, box.y + y);
      else await page.mouse.move(box.x + x, box.y + y);
      await page.waitForFunction((count) => new Set(window.badges9.map((b) => b.text)).size >= count, i + 1, { timeout: 3000 });
      const badges = await page.evaluate(() => [...new Map(window.badges9.map((b) => [b.text, b])).values()]);
      for (const badge of badges) {
        expect(badge.left >= 0 && badge.right <= box.width && badge.top >= 64 && badge.bottom <= box.height - (phone ? 68 : 72), `badge within uncovered canvas: ${JSON.stringify(badge)}`);
      }
      for (let a = 0; a < badges.length; a++) {
        for (let b = a + 1; b < badges.length; b++) {
          const p = badges[a], q = badges[b];
          expect(p.left >= q.right || p.right <= q.left || p.top >= q.bottom || p.bottom <= q.top, 'a trace badge does not overlap a pinned badge');
        }
      }
    }
    await shot9(page, `graph-edge-badges-${width}x${height}`);
  }, { phone, viewport: { width, height } });
}

for (const [name, mode, oled, hc, phone = false] of [
  ['light', 'Light', false, false], ['dark', 'Dark', false, false], ['oled', 'Dark', true, false],
  ['high-contrast', 'Light', false, true], ['high-contrast-dark', 'Dark', true, true],
  ['light', 'Light', false, false, true], ['dark', 'Dark', false, false, true], ['high-contrast', 'Light', false, true, true],
]) {
  const size = phone ? '-390x844' : '';
  await check(`Pass 9 eight curves render with contrast in ${name}${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Modes', exact: true }).click();
    const modes = page.getByRole('dialog', { name: 'Modes & Appearance' });
    await modes.getByRole('radio', { name: mode, exact: true }).click();
    if (oled) {
      const toggle = modes.getByRole('switch', { name: 'Pure Black OLED' });
      if (await toggle.getAttribute('aria-checked') === 'false') await toggle.click();
    }
    if (hc) await modes.getByRole('switch', { name: 'High Contrast' }).click();
    await modes.getByRole('button', { name: 'Close', exact: true }).click();
    const ys = [-3, -2, -1, 0.5, 1.5, 2.5, 3.5, 4.5];
    await page.evaluate((values) => window.slopculator.setLines(values.map((y, i) => `y = ${y} + (x/10)^2*${i / 3}`)), ys);
    if (phone) await page.getByRole('button', { name: 'Open graph' }).press('Enter');
    else await page.getByRole('radio', { name: 'Graph', exact: true }).click();
    const region = (phone ? page.getByRole('dialog', { name: 'Full screen graph' }) : page).getByRole('region', { name: '2D Graph' });
    await region.getByRole('button', { name: 'Reset view' }).press('Enter');
    const canvas = region.locator(PLOT);
    await page.waitForFunction(() => window.slopculator.graphReadout(2.5, 3.625) !== null);
    const pixels = await canvas.evaluate((el, values) => {
      const sample = new OffscreenCanvas(el.width, el.height).getContext('2d', { willReadFrequently: true });
      sample.drawImage(el, 0, 0);
      const view = window.slopculator.graph.view();
      const pixel = (x, y) => [...sample.getImageData(x, y, 1, 1).data].slice(0, 3);
      const x = 2.5, px = Math.floor((x - view.xmin) / (view.xmax - view.xmin) * el.width);
      const strokes = values.map((y, i) => pixel(px, Math.floor((view.ymax - y - (x/10)**2*i/3) / (view.ymax - view.ymin) * el.height)));
      return { ground: pixel(11, 11), strokes };
    }, ys);
    const lum = (rgb) => rgb.map((v) => v / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const lightness = lum(pixels.ground);
    expect(new Set(pixels.strokes.map(String)).size === 8, 'all eight rendered strokes have distinct colors');
    for (const pixel of pixels.strokes) {
      const contrast = (Math.max(lightness, lum(pixel)) + 0.05) / (Math.min(lightness, lum(pixel)) + 0.05);
      expect(contrast >= (hc ? 7 : 4.5), `rendered curve contrast ${contrast.toFixed(2)} is too low for ${name}`);
    }
    await shot9(page, `graph-${name}${size}`);
  }, { phone });
}

for (const [width, height, phone] of [[320, 568, true], [390, 844, true], [1440, 900, false]]) {
  await check(`Pass 9 error text and fixes fit ${width}x${height}`, async (page) => {
    await page.evaluate(() => window.slopculator.setLines([
      'normalcdf(0, 0, 1)', 'det([[1,2,3],[4,5,6]])', 'pdew(410, 40)',
      `price = 1${',250'.repeat(48)}`,
    ]));
    const fix = page.getByRole('button', { name: /^Use 1250/ });
    await fix.waitFor();
    const message = page.getByText("Commas don't group digits. Remove them to enter one number.", { exact: true });
    await message.waitFor();
    expect(await fix.evaluate((el) => {
      const card = el.closest('[data-row-id]');
      const button = el.getBoundingClientRect();
      const row = card.getBoundingClientRect();
      return button.left >= row.left && button.right <= row.right && el.scrollWidth <= el.clientWidth + 1;
    }), 'all the digits in the repair fit and wrap inside the card');
  }, { phone, viewport: { width, height } });
}

const pass10Shots = process.env.PASS10_SHOTS;
if (pass10Shots) mkdirSync(pass10Shots, { recursive: true });
const shot10 = (page, name) => pass10Shots && page.screenshot({ path: `${pass10Shots}/${name}.png`, animations: 'disabled' });

for (const [width, height, touch] of [[768, 1024, true], [1024, 768, true], [500, 900, false]]) {
  const size = `${width}x${height}`;
  await check(`Pass 10 workspace at ${size}`, async (page) => {
    const narrow = width < 761;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.slopculator.setLines(['amplitude = 2', '6 × 7']));
    const inside = async (locator, label) => {
      const r = await locator.boundingBox();
      expect(r && r.x >= -1 && r.y >= -1 && r.x + r.width <= width + 1 && r.y + r.height <= height + 1, `${label} fits in the viewport`);
    };
    const graph = page.getByRole('region', { name: '2D Graph' });
    const input = composer(page);
    if (!narrow) await page.getByRole('radio', { name: 'Sheet', exact: true }).click();
    for (const control of await page.locator('header').getByRole('button').all()) await inside(control, 'header control');
    expect(await graph.count() === 0, 'the sheet can be shown without a plot');
    await inside(input, 'sheet composer');
    await shot10(page, `${size}-sheet`);

    await enter(page, 'y = amplitude × sin(x)');
    await enter(page, 'y = x^2 - 1');
    if (!narrow) {
      await page.getByRole('radio', { name: 'Both', exact: true }).click();
      const sheet = await page.getByRole('complementary', { name: 'Calculator sheet' }).boundingBox();
      expect(width - sheet.x - sheet.width >= width / 2, 'at least half the viewport is uncovered plot in Both');
      const zoom = page.getByRole('button', { name: 'Zoom in', exact: true });
      await inside(zoom, 'zoom toolbar');
      expect(await zoom.evaluate((el) => {
        const b = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
      }), 'the sheet does not cover the graph toolbar');
    } else {
      await page.getByRole('button', { name: 'Open graph' }).waitFor();
      await inside(page.getByRole('button', { name: 'Open graph' }), 'inline graph');
      const keys = page.locator('.ph-key');
      expect((await keys.nth(0).boundingBox()).height < (await keys.nth(6).boundingBox()).height, 'the top keypad row stays slim');
    }
    await input.fill('ampli');
    const list = page.getByRole('listbox', { name: 'Suggestions' });
    await list.getByRole('option', { name: /amplitude/ }).waitFor();
    await inside(list, 'suggestions');
    await inside(input, 'composer with suggestions');
    expect((await list.boundingBox()).y + (await list.boundingBox()).height <= (await input.boundingBox()).y + 1, 'suggestions sit above the composer');
    await shot10(page, `${size}-both`);
    await input.fill('');

    await page.getByRole('button', { name: 'Modes', exact: true }).click();
    const modes = page.getByRole('dialog', { name: 'Modes & Appearance' });
    await inside(modes, 'Modes dialog');
    await modes.getByRole('button', { name: 'Close', exact: true }).click();
    if (narrow) await page.getByRole('button', { name: 'Open graph' }).click();
    else await page.getByRole('radio', { name: 'Graph', exact: true }).click();
    await graph.waitFor();
    expect(!await input.isVisible() || narrow, 'the wide Graph view leaves the sheet hidden');
    if (narrow) await inside(page.getByRole('button', { name: 'Done', exact: true }), 'graph close');
    for (const name of ['Fit curves', 'Reset view']) await inside(graph.getByRole('button', { name }), name);
    await page.waitForFunction(() => window.slopculator.graphReadout(1, 0)?.includes('zero'));
    await shot10(page, `${size}-graph`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'the document has no horizontal overflow');
  }, { phone: touch, viewport: { width, height } });
}

await check('Pass 10 System recolors the live graph and keeps OLED and High Contrast', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.evaluate(() => window.slopculator.setLines(['y = 2', 'y = x^2 - 1']));
  await page.getByRole('button', { name: 'Modes', exact: true }).click();
  const modes = page.getByRole('dialog', { name: 'Modes & Appearance' });
  await modes.getByRole('radio', { name: 'System', exact: true }).click();
  const oled = modes.getByRole('switch', { name: 'Pure Black OLED' });
  expect(await oled.getAttribute('aria-checked') === 'true', 'Pure Black starts enabled');
  await modes.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('radio', { name: 'Graph', exact: true }).click();
  const plot = page.getByRole('group', { name: /^Plot canvas/ });
  await page.waitForFunction(() => window.slopculator.graphReadout(1, 0)?.includes('zero'));
  await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, ...args) {
      if (this.canvas.isConnected && this.textAlign === 'left' && this.textBaseline === 'middle'
        && /^(?:(?:max|min|zero|intersection) )?\(/.test(label)) {
        const scale = this.getTransform().a;
        window.badge10 = [Math.round((x - 4) * scale), Math.round((y + 4) * scale)];
      }
      return original.call(this, label, x, y, ...args);
    };
  });
  await plot.focus();
  await plot.press(']');
  await plot.press('Enter');
  await plot.blur();
  await page.waitForFunction(() => window.badge10, undefined, { timeout: 3000 });

  const switchSystem = async (theme) => {
    await page.evaluate((theme) => {
      window.systemPaint10 = null;
      const root = document.documentElement;
      const observe = new MutationObserver(() => {
        if (root.dataset.theme !== theme) return;
        observe.disconnect();
        const sample = new OffscreenCanvas(1, 1).getContext('2d');
        sample.drawImage(document.querySelector('canvas:not([data-lg-canvas])'), 11, 11, 1, 1, 0, 0, 1, 1);
        window.systemPaint10 = sample.getImageData(0, 0, 1, 1).data[0];
      });
      observe.observe(root, { attributeFilter: ['data-theme'] });
    }, theme);
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForFunction(() => window.systemPaint10 !== null, undefined, { timeout: 3000 });
    const first = await page.evaluate(() => window.systemPaint10);
    expect(first === (theme === 'light' ? 255 : 0), 'the canvas background matches the first page update');
  };

  const colors = async (theme, contrast, axis, curve, major) => {
    const light = theme === 'light';
    await page.waitForFunction(({ theme, contrast, light }) => {
      const root = document.documentElement;
      const canvas = document.querySelector('canvas:not([data-lg-canvas])');
      if (root.dataset.theme !== theme || root.dataset.contrast !== String(contrast) || !canvas?.width) return false;
      const sample = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
      sample.drawImage(canvas, 11, 11, 1, 1, 0, 0, 1, 1);
      return sample.getImageData(0, 0, 1, 1).data[0] === (light ? 255 : 0);
    }, { theme, contrast, light });
    const pixels = await plot.locator(PLOT).evaluate((canvas, expected) => {
      const { width, height } = canvas;
      const root = document.documentElement;
      const style = getComputedStyle(canvas);
      const sample = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
      sample.drawImage(canvas, 0, 0);
      const view = window.slopculator.graph.view();
      const x = (value) => Math.round(width * (value - view.xmin) / (view.xmax - view.xmin));
      const y = (value) => Math.round(height * (view.ymax - value) / (view.ymax - view.ymin));
      const count = (left, top, w, h, color) => {
        const data = sample.getImageData(left, top, w, h).data;
        const hex = color.length === 4 ? '#' + [...color.slice(1)].map((c) => c + c).join('') : color;
        const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        let n = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (rgb[0] === data[i] && rgb[1] === data[i + 1] && rgb[2] === data[i + 2]) n++;
        }
        return n;
      };
      return {
        oled: root.dataset.oled,
        axis: count(x(0) - 2, 80, 5, 20, expected.axis),
        curve: count(x(4), y(2) - 2, 20, 5, expected.curve),
        major: count(20, 80, 160, 40, expected.major),
        badge: count(...window.badge10, 3, 3, style.getPropertyValue('--panel').trim()),
      };
    }, { axis, curve, major });
    expect(pixels.oled === String(!light), 'OLED activates only when the system is dark');
    expect(pixels.axis && pixels.curve && pixels.major, `axis, curve and grid pixels match ${theme} ${contrast}: ${JSON.stringify(pixels)}`);
    expect(pixels.badge > 2, `the pinned badge paints with the current ${theme} token: ${JSON.stringify(pixels)}`);
    await shot10(page, `system-${theme}${contrast ? '-high-contrast' : ''}`);
    return pixels;
  };

  await colors('light', false, '#71717a', '#2563eb', '#e2e4ea');
  await switchSystem('dark');
  await colors('dark', false, '#92929e', '#6ea8fe', '#24242b');
  await page.getByRole('button', { name: 'Modes', exact: true }).click();
  await modes.getByRole('switch', { name: 'High Contrast' }).click();
  await modes.getByRole('button', { name: 'Close', exact: true }).click();
  await switchSystem('light');
  await colors('light', true, '#000000', '#1e4fbc', '#9a9a9a');
  await switchSystem('dark');
  await colors('dark', true, '#ffffff', '#6ea8fe', '#555555');
  await page.getByRole('button', { name: 'Modes', exact: true }).click();
  expect(await oled.getAttribute('aria-checked') === 'true', 'switching the system kept the stored OLED choice');
  expect(await modes.getByRole('switch', { name: 'High Contrast' }).getAttribute('aria-checked') === 'true', 'switching the system kept the stored contrast choice');
});

await check('Pass 10 live reduced motion finishes a zoom and preserves keyboard controls', async (page) => {
  await enter(page, 'y = x');
  await page.getByRole('radio', { name: 'Graph', exact: true }).click();
  const plot = page.getByRole('group', { name: /^Plot canvas/ });
  await page.waitForFunction(() => window.slopculator.graphReadout(2, 2) !== null);
  const zoom = page.getByRole('button', { name: 'Zoom in', exact: true });
  const before = await page.evaluate(() => window.slopculator.graph.view().xmax - window.slopculator.graph.view().xmin);
  await zoom.evaluate((el) => el.click());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction((span) => {
    const { xmin, xmax } = window.slopculator.graph.view();
    return document.documentElement.dataset.motion === 'reduced' && Math.abs(xmax - xmin - span / 1.4) < 1e-8;
  }, before);
  await plot.press('Home');
  const homed = await page.evaluate(() => {
    const { xmin, xmax } = window.slopculator.graph.view();
    return { span: xmax - xmin, scroll: getComputedStyle(document.documentElement).scrollBehavior };
  });
  expect(Math.abs(homed.span - 20) < 1e-8 && homed.scroll === 'auto', 'keyboard Home commits immediately with scrolling set to auto');
});

await check('Pass 10 legacy storage and mixed-version links recover in the same tab', async (page) => {
  const other = { name: 'Other sheet', savedAt: 1, doc: { rows: [{ text: '11' }], future: { reserved: true } } };
  const keys = await page.evaluate(() => window.slopKeys);
  await page.addInitScript(({ other, keys }) => {
    if (sessionStorage.getItem('pass10-seeded')) return;
    sessionStorage.setItem('pass10-seeded', '1');
    const doc = {
      version: 1,
      rows: [{ id: 'a', text: 'a = 2', slider: { min: 4, max: 1 } }, ...Array(500).fill(null), { id: 'last', text: 'a + 4' }],
      ui: { theme: 'system', pureBlack: true },
    };
    localStorage.setItem(keys.document, JSON.stringify(doc));
    localStorage.setItem(keys.current, 'Legacy sheet');
    localStorage.setItem(keys.sessions, JSON.stringify([null, other, { name: 'Legacy sheet', doc }]));
  }, { other, keys });
  await openApp(page, '?source=legacy');
  await hasLine(page, 'a + 4', '6');
  await lineCount(page, 2);
  await page.waitForFunction(() => document.documentElement.dataset.oled === 'true');
  expect(await page.getByRole('button', { name: 'Legacy sheet', exact: true }).isVisible(), 'the legacy current name is shown');
  const hash = '#version=20&q=a+%2B+9&future=%ZZ&q=%E2%88&%71=' + encodeURIComponent('π × 2');
  await page.evaluate((hash) => { location.hash = hash; }, hash);
  await hasLine(page, 'a + 9', '11');
  await hasLine(page, 'π × 2');
  await lineCount(page, 4);
  expect(page.url() === appUrl + '?source=legacy', 'the consumed fragment clears and the query stays');
  await page.goBack();
  await page.goForward();
  await lineCount(page, 4);
  await saved(page, 'π × 2');
  const library = JSON.parse(await stored(page, 'sessions'));
  expect(library.includes(null) && library.some((entry) => isDeepStrictEqual(entry, other)), 'autosave keeps unrelated library entries as stored');
  await page.reload();
  await lineCount(page, 4);
  await page.evaluate(() => { location.hash = '#version=30&q=%E2&future=%'; });
  await page.locator('[data-toast]').getByText('Left out 1 line from the link').waitFor();
  await lineCount(page, 4);
});

const reviewShots = process.env.PASS11_SHOTS;
if (reviewShots) mkdirSync(reviewShots, { recursive: true });
const reviewShot = (page, name) => reviewShots && page.screenshot({ path: `${reviewShots}/${name}.png`, animations: 'disabled' });

const starterCases = [
  ['normal', 'Shaded normal curve', 3, true],
  ['zscore', 'z-score and tail', 2, false],
  ['binomial', 'Binomial probability', 2, false],
  ['sliders', 'Slider parabola', 2, true],
  ['moist-air', 'Moist air', 2, false],
  ['charge', 'Refrigerant charge', 3, false],
  ['coil', 'Coil and ducts', 3, false],
];

async function checkSheetCards(page, name, count) {
  await lineCount(page, count);
  const cards = page.locator('[data-row-id]');
  await cards.nth(count - 1).waitFor();
  const result = await lines(page);
  expect(result.every((r) => !r.error && r.result !== 'undefined' && !Number.isNaN(r.value)), `${name} has a valid result on every line`);
  expect(await cards.locator('svg path[d*="NaN"]').count() === 0, `${name} draws finite figure paths`);
  const overflow = await cards.evaluateAll((nodes) => {
    const width = document.documentElement.clientWidth;
    return nodes.filter((el) => {
      const { left, right } = el.getBoundingClientRect();
      return left < -1 || right > width + 1 || window.contentWidth(el) > el.clientWidth + 1;
    }).map((el) => el.textContent.trim().slice(0, 60));
  });
  expect(!overflow.length, `${name} has overflowing cards: ${overflow.join(', ')}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${name} fits the viewport`);
}

for (const [width, height, phone] of [[320, 568, true], [390, 844, true], [1440, 900, false]]) {
  const size = `${width}x${height}`;
  const layout = { phone, viewport: { width, height } };

  await check(`Pass 11 built-in sheets at ${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const checkGraph = async () => {
      const canvas = page.getByRole('region', { name: '2D Graph' }).locator(PLOT).first();
      await canvas.waitFor();
      await page.waitForFunction(() => window.slopculator.graph.png().length > 2000);
    };
    await checkSheetCards(page, 'Welcome example', 2);
    await checkGraph();
    await reviewShot(page, `welcome-${size}`);
    await page.getByRole('button', { name: 'Clear example' }).click();
    for (const [id, title, count, graph] of starterCases) {
      await page.keyboard.press('Control+Alt+O');
      const dialog = page.getByRole('dialog', { name: 'Sheets & Examples' });
      await dialog.getByRole('button', { name: new RegExp(`^${title}`) }).click();
      await dialog.waitFor({ state: 'hidden' });
      await checkSheetCards(page, title, count);
      if (graph) await checkGraph();
      if (id === 'normal') {
        const normal = (await lines(page)).at(-1);
        expect(Math.abs(normal.probability - 0.8185946141) < 1e-9, 'the normal starter shades the intended bounds');
      }
      const dismiss = page.getByRole('button', { name: 'Dismiss notification' }).first();
      if (await dismiss.isVisible()) await dismiss.click();
      await page.locator('[data-row-id]').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await reviewShot(page, `${id}-${size}`);
      await page.keyboard.press('Control+Alt+Backspace');
      await lineCount(page, 0);
    }
  }, { ...layout, firstRun: true });

  await check(`Pass 11 answer cards and clipboard at ${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.slopculator.setSettings({ exact: true, places: 2, complex: true }));
    const samples = [
      '[[1/3, 2/7, 123456789.125, π, -7/3], [22/13, 3/4, 123456789.125, 42, 4/7]]',
      '⟨1/3, 2/7, 123456789.125⟩',
      '{1/3, 4/7, 19/17}',
      '1/3 + 2/7*i',
      '12.34 km to mi',
      'subcool("R410A", 340, 95)',
      'refcycle("R410A", 45, 105, 10, 10, 70)',
    ];
    const defs = ['f(t) = t^2', 'g(t) = f(t + 1)', 'h(a, b) = g(a) + f(b)', 'h(2, 4)'];
    await page.evaluate((defs) => window.slopculator.setLines(defs), defs);
    await hasLine(page, 'h(2, 4)', '25.00');
    await reviewShot(page, `composed-functions-${size}`);
    await page.evaluate((samples) => window.slopculator.setLines(samples), samples);
    await checkSheetCards(page, 'Wide answers', samples.length);
    expect(await page.locator('[data-row-id] .math-view').getByText('12.34 km to mi', { exact: true }).count() === 1,
      'the unit phrase keeps its typed spacing and operator');
    await reviewShot(page, `answer-cards-${size}`);
    for (const [i, source] of samples.entries()) {
      const original = (await lines(page))[i];
      const card = page.locator('[data-row-id]').nth(i);
      if (phone) await card.locator('.row-main').click();
      else await card.locator('.row-main').hover();
      await card.getByRole('button', { name: /^Copy (answer|expression)$/ }).click();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied.length > 0, `${source} copied text`);
      await composer(page).focus();
      await page.keyboard.press('ControlOrMeta+v');
      expect(await composer(page).inputValue() === copied, `${source} pastes as a single expression`);
      await composer(page).press('Enter');
      await lineCount(page, samples.length + i + 1);
      const pasted = (await lines(page)).at(-1);
      expect(!pasted.error && isDeepStrictEqual(pasted.value, original.value), `${source} copies its full value as ${copied}`);
    }
  }, layout);

  await check(`Pass 11 empty states and shortcut navigation at ${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const dialog = page.getByRole('dialog');
    const fits = async (name) => {
      expect(await dialog.evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        return left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
      }), `${name} fits the viewport`);
    };
    await reviewShot(page, `empty-sheet-${size}`);
    await page.getByRole('button', { name: 'Sheet actions' }).press('Enter');
    const menu = page.getByRole('menu');
    await menu.waitFor();
    await reviewShot(page, `sheet-commands-${size}`);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+k');
    await dialog.getByRole('combobox').fill('z-score');
    await dialog.getByRole('button', { name: /^z-score and tail/ }).waitFor();
    await fits('Find examples');
    await reviewShot(page, `find-examples-${size}`);
    await dialog.getByRole('combobox').fill('zzq-no-match');
    await dialog.getByText('No matches', { exact: true }).waitFor();
    await fits('Find');
    await reviewShot(page, `empty-find-${size}`);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+Alt+Y');
    await dialog.getByText('No calculations yet.', { exact: true }).waitFor();
    await fits('History');
    await reviewShot(page, `empty-history-${size}`);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await enter(page, '2 + 3 * 4');
    await page.keyboard.press('Control+Alt+Y');
    await dialog.getByRole('textbox', { name: 'Search history' }).fill('zzq-no-match');
    await dialog.getByText('No matches', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+Alt+O');
    await dialog.getByRole('textbox', { name: 'Filter sheets and examples' }).fill('zzq-no-match');
    await dialog.getByText('No matches', { exact: true }).waitFor();
    await fits('Sheets');
    await reviewShot(page, `empty-sheets-search-${size}`);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Modes', exact: true }).click();
    await dialog.getByRole('radio', { name: 'Degrees' }).waitFor();
    await fits('Modes');
    await reviewShot(page, `modes-${size}`);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });

    const card = page.locator('[data-row-id]').first();
    if (phone) {
      await card.locator('.row-main').click();
      await card.getByRole('button', { name: 'Steps', exact: true }).click();
    } else {
      await card.locator('.row-main').hover();
      await card.getByRole('button', { name: 'Toggle steps' }).click();
    }
    await card.getByText('Working Steps').waitFor();
    await checkSheetCards(page, 'Working steps', 1);
    if (phone) {
      const actions = card.getByRole('toolbar', { name: 'Line actions' });
      expect(await actions.evaluate((el) => {
        const bar = el.getBoundingClientRect();
        return Array.from(el.querySelectorAll('button')).every((button) => {
          const item = button.getBoundingClientRect();
          return item.left >= bar.left && item.right <= bar.right;
        });
      }), 'all five action buttons fit inside the toolbar');
    }
    await reviewShot(page, `working-steps-${size}`);
  }, layout);
}

const overflowShots = process.env.PASS12_SHOTS;
if (overflowShots) mkdirSync(overflowShots, { recursive: true });

const longSheetTitle = 'WinterCommissioningPressureAndTemperatureCalibrationReferenceWorkbook';
const longVariable = 'commissioningSupplyAirTemperatureCorrection';
const longFunction = 'projectCommissioningSupplyAirTemperatureRise';
const longUnknown = 'commissioningReferenceTemperatureBeforeOutdoorAirSensorCalibration';
const longNumber = '123456789012345678901234567890';
const wideMatrix = `[${Array(6).fill(`[${Array(6).fill(longNumber).join(', ')}]`).join(', ')}]`;
const wideList = `{${Array(12).fill(longNumber).join(', ')}}`;
const wideVector = `⟨${Array(12).fill(longNumber).join(', ')}⟩`;
const repeatFraction = '1/123456789012345678901234567890123456789';
const wideComplex = `${longNumber} + ${longNumber}*i`;
const longErrorLine = `${longUnknown} + 4`;
const arityErrorLine = `${longFunction}(1, 2)`;
const curve = `${longFunction}(x) + ${longVariable}`;

async function checkViewport(page, buttons, label) {
  expect(await page.evaluate(() => window.contentWidth(document.documentElement) === document.documentElement.clientWidth &&
    window.contentWidth(document.body) <= document.documentElement.clientWidth && scrollX === 0), `${label} has no horizontal document overflow`);
  const positions = await buttons.evaluateAll((nodes) => nodes.map((el) => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const label = el.getAttribute('aria-label') || el.textContent.trim();
    return { label, fits: width > 0 && height > 0 && left > 0 && right < innerWidth && top > 0 && bottom < innerHeight };
  }));
  expect(positions.length > 0, `${label} has controls`);
  const clipped = positions.filter((item) => !item.fits).map((item) => item.label);
  expect(!clipped.length, `${label} controls outside the viewport: ${clipped.join(', ')}`);
}

for (const [width, height] of [[1280, 800], [768, 1024], [390, 844], [320, 568]]) {
  const phone = width <= 390;
  const size = `${width}x${height}`;
  await check(`Pass 12 worst-case overflow at ${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const samples = [
      `${longVariable} = 2`, `${longFunction}(t) = t + ${longVariable}`, `${longFunction}(3)`,
      wideMatrix, wideList, wideVector, '10^250', repeatFraction, wideComplex, longErrorLine, arityErrorLine,
      'EV({1, 2}, {1/3, 1/7})', curve,
    ];
    await page.evaluate((samples) => {
      window.slopculator.setSettings({ exact: true, complex: true });
      window.slopculator.setLines(samples);
    }, samples);
    await lineCount(page, samples.length);
    if (!phone && width === 1280) await page.getByRole('radio', { name: 'Sheet', exact: true }).click();
    const cards = page.locator('[data-row-id]');
    const headerButtons = page.locator('header :is(button, [role="radio"]):visible');
    const shot = async (view) => {
      if (overflowShots) await page.screenshot({ path: `${overflowShots}/${view}-${size}.png`, animations: 'disabled' });
    };
    const checkDialog = (dialog, label) => checkViewport(page, dialog.locator('button:visible:not(.scroll-area button)'), label);

    await sheetAction(page, 'Add Data Table');
    const table = page.locator('[data-kind="table"]');
    await table.waitFor();
    for (let i = 0; i < 4; i++) await table.getByRole('button', { name: '+ Col', exact: true }).click();
    await table.getByRole('textbox', { name: 'Column 1 name' }).fill('outdoorAirSensorCommissioningReferenceReading');
    await table.getByRole('textbox', { name: 'outdoorAirSensorCommissioningReferenceReading row 1' }).fill(longNumber);
    await table.getByRole('textbox', { name: 'c6 row 1' }).fill(longNumber);
    const cells = table.getByRole('region', { name: 'Data table cells' });
    const scrolled = await cells.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft > 0 && el.getBoundingClientRect().right < innerWidth;
    });
    expect(scrolled, 'the wide data table scrolls within its card');
    await table.getByRole('button', { name: '+ Col', exact: true }).focus();
    await checkViewport(page, table.locator('button:visible'), 'Data table');

    await page.keyboard.press('Control+s');
    const save = page.getByRole('dialog', { name: 'Save Sheet' });
    await save.getByRole('textbox', { name: 'Sheet name' }).fill(longSheetTitle);
    await checkDialog(save, 'Save Sheet');
    await save.getByRole('button', { name: 'Save', exact: true }).click();
    await save.waitFor({ state: 'hidden' });
    await storedName(page, longSheetTitle);
    if (!phone) {
      const title = page.locator('header').getByText(longSheetTitle, { exact: true });
      expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'),
        'the header ellipsizes the full saved title');
    }
    await checkViewport(page, headerButtons, 'Header');

    const slider = cards.first();
    await slider.locator('.row-main').focus();
    await slider.scrollIntoViewIfNeeded();
    await checkViewport(page, slider.locator('.row-slider button:visible'), 'Slider');
    const track = await slider.locator('.row-s-track').boundingBox();
    expect(track && track.width >= 44, 'the long slider label leaves a usable track');
    if (phone) {
      const strip = page.locator('.ph-tabs');
      const hvac = page.getByRole('radio', { name: 'HVAC', exact: true });
      expect(await strip.evaluate((el) => el.getBoundingClientRect().height === 36), 'the phone tab strip stays 36px tall');
      expect(await hvac.evaluate((el) => {
        const tab = el.getBoundingClientRect(), strip = el.closest('.ph-tabstrip').getBoundingClientRect();
        return tab.left >= strip.left && tab.right <= strip.right;
      }), 'the HVAC tab fits inside the strip');
    }
    const dismiss = page.locator('[data-toast]').getByRole('button', { name: 'Dismiss notification' });
    if (await dismiss.isVisible()) await dismiss.click();
    await shot('sheet');

    const result = await lines(page);
    expect(result[3].value?.t === 'matrix' && result[3].value.m.length === 6 && result[3].value.m.every((row) => row.length === 6), 'the matrix has six rows and six columns');
    expect(result[4].result?.split(',').length === 12 && result[5].result?.split(',').length === 12, 'the full list and vector each have twelve values');
    expect(result[6].result === '1E250' && result[7].result === repeatFraction && result[8].result?.endsWith('i'), 'the huge power, exact fraction and complex result evaluate');
    expect(result[9].error?.includes(longUnknown) && result[10].error?.includes(longFunction), 'the fixture produces long diagnostics');
    await cards.nth(11).getByText(/probabilities add to/).waitFor();
    expect(await cards.evaluateAll((nodes) => nodes.every((el) => {
      const { left, right } = el.getBoundingClientRect();
      return left > 0 && right < innerWidth && window.contentWidth(el) === el.clientWidth;
    })), 'every row card contains its horizontal content');
    const matrix = cards.nth(3);
    await matrix.scrollIntoViewIfNeeded();
    expect(await matrix.locator('.math-view').evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft > 0;
    }), 'the matrix expression can scroll inside the row');
    await matrix.locator('.math-view').evaluate((el) => { el.scrollLeft = 0; });
    await shot('answers');

    if (!phone) {
      const deps = cards.nth(1).getByLabel('Reads variables');
      await deps.getByText(`← ${longVariable}`, { exact: true }).waitFor();
      expect(await deps.evaluate((el) => el.scrollWidth === el.clientWidth), 'the desktop dependency badge fits inside the card');
      await cards.nth(2).locator('.row-main').focus();
      await checkViewport(page, cards.nth(2).locator('.row-actions button'), 'Line actions');
    } else {
      await cards.nth(2).locator('.row-main').click();
      await checkViewport(page, cards.nth(2).getByRole('toolbar', { name: 'Line actions' }).locator('button'), 'Line actions');
    }

    const sheets = page.getByRole('dialog', { name: 'Sheets & Examples' });
    const openSheets = async () => {
      await page.keyboard.press('Control+Alt+O');
      await sheets.waitFor();
    };
    await openSheets();
    const savedRow = sheets.getByRole('button', { name: new RegExp(`^${longSheetTitle}\\s`) });
    const savedTitle = savedRow.getByText(longSheetTitle, { exact: true });
    expect(await savedTitle.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'),
      'the saved title ellipsizes inside its row');
    await checkDialog(sheets, 'Sheets');
    await checkViewport(page, savedRow.locator('..').locator('button'), 'Saved sheet row');
    await checkViewport(page, sheets.getByRole('button', { name: 'Save…', exact: true }), 'Current sheet row');
    await shot('sheets');

    const rename = page.getByRole('dialog', { name: 'Rename Sheet' });
    await sheets.getByRole('button', { name: `Rename ${longSheetTitle}`, exact: true }).click();
    expect(await rename.getByRole('textbox', { name: 'Sheet name' }).inputValue() === longSheetTitle, 'Rename receives the entire saved title');
    await checkDialog(rename, 'Rename Sheet');
    await rename.getByRole('button', { name: 'Cancel' }).click();
    await rename.waitFor({ state: 'hidden' });
    await openSheets();
    await sheets.getByRole('button', { name: `Delete ${longSheetTitle}`, exact: true }).click();
    const toast = sheets.locator('[data-toast]');
    await toast.getByRole('button', { name: 'Undo', exact: true }).waitFor();
    await checkViewport(page, toast.locator('button'), 'Delete toast');
    await toast.getByRole('button', { name: 'Undo', exact: true }).click();
    await savedRow.waitFor();
    await sheets.getByRole('button', { name: 'Close' }).click();
    await sheets.waitFor({ state: 'hidden' });

    for (const name of [longVariable, longFunction]) {
      await composer(page).fill(name.slice(0, 18));
      const option = page.getByRole('listbox', { name: 'Suggestions' }).getByRole('option', { name: new RegExp(name) });
      await option.waitFor();
      await checkViewport(page, option, 'Suggestions');
      expect(await option.evaluate((el) => {
        const text = el.querySelector('span');
        const style = getComputedStyle(el);
        return text.getBoundingClientRect().right <= el.getBoundingClientRect().right - parseFloat(style.paddingRight);
      }), 'a suggestion keeps its label inside its padding');
      await option.click();
      expect((await composer(page).inputValue()).startsWith(name), 'autocomplete inserts the entire name');
      await composer(page).fill('');
    }
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    const find = page.getByRole('dialog', { name: 'Find Function or Example' });
    const search = find.getByRole('combobox', { name: 'Search functions' });
    for (const name of [longVariable, longFunction]) {
      await search.fill(name);
      await find.getByText('No matches', { exact: true }).waitFor();
      await checkDialog(find, 'Find with a long query');
    }
    await search.fill('normalcdf');
    await find.getByRole('option', { name: /^normalcdf/ }).first().waitFor();
    await checkDialog(find, 'Find with results');
    await find.getByRole('button', { name: 'Close' }).click();
    await find.waitFor({ state: 'hidden' });

    if (phone) {
      await page.getByRole('button', { name: 'Open graph', exact: true }).click();
      const graph = page.getByRole('dialog', { name: 'Full screen graph' });
      await graph.getByRole('button', { name: 'Done', exact: true }).waitFor();
      await checkDialog(graph, 'Full screen graph');
    } else {
      await page.getByRole('radio', { name: 'Graph', exact: true }).click();
      const graph = page.getByRole('region', { name: '2D Graph' });
      await checkViewport(page, graph.locator('button:visible'), 'Graph toolbar and sliders');
      await graph.getByRole('button', { name: 'Graph curves' }).click();
      const legend = page.getByRole('menu').getByRole('menuitemcheckbox', { name: curve, exact: true });
      await legend.waitFor();
      await checkViewport(page, legend, 'Graph legend');
      expect(await legend.locator('span').last().evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'),
        'the graph legend ellipsizes the full curve label');
    }
  }, { phone: width !== 1280, viewport: { width, height } });
}

const pass14Shots = process.env.PASS14_SHOTS;
if (pass14Shots) mkdirSync(pass14Shots, { recursive: true });
for (const phone of [false, true]) {
  const size = phone ? '390x844' : '1440x900';
  await check(`pass 14: linked row edits replay in one step at ${size}`, async (page) => {
    const seed = [
      { id: 'scale', kind: 'expr', text: 'a = 2', color: 3 },
      { id: 'samples', kind: 'table', color: 1, columns: [{ header: 'x1', cells: ['1', '2'] }, { header: 'y1', cells: ['a+1', 'a+3'] }] },
      { id: 'fn', kind: 'expr', text: 'f(t) = a*t + mean(y1)', color: 2 },
      { id: 'value', kind: 'expr', text: 'f(2)', color: 4 },
      { id: 'plot', kind: 'expr', text: 'y = f(x)', color: 5 },
      { id: 'chain', kind: 'expr', text: 'ans + 1', color: 6 },
    ];
    const row = (id) => page.locator(`[data-row-id="${id}"]`);
    const order = (ids) => page.waitForFunction((wanted) =>
      [...document.querySelectorAll('[data-row-id][data-kind]')].map((el) => el.dataset.rowId).join() === wanted.join(), ids, { timeout: 5000 });
    const original = seed.map(({ id }) => id);
    const plotColor = () => row('plot').locator(phone ? '.ph-bar' : '[aria-label="Hide from graph"] span').evaluate((el) => el.style.background);
    const shot = async (stage) => {
      if (!pass14Shots) return;
      await row('scale').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${pass14Shots}/${size}-${stage}.png`, animations: 'disabled' });
    };
    const options = async (id, action) => {
      if (phone && id !== 'samples' && (await row(id).getAttribute('data-selected')) === null) await row(id).locator('.row-main').click();
      if (!phone) await row(id).hover();
      await row(id).getByRole('button', { name: 'Line options' }).click();
      await page.getByRole('menuitem', { name: action, exact: true }).click();
    };
    const replay = async (action, ids) => {
      if (phone) {
        await page.getByRole('button', { name: 'File, sheet actions' }).click();
        await page.getByRole('menuitem', { name: action, exact: true }).click();
      } else await page.getByRole('button', { name: action, exact: true }).first().click();
      await order(ids);
    };
    await page.locator('input[type=file][accept*="json"]').setInputFiles({
      name: 'linked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rows: seed, ui: { motion: 'off' } })),
    });
    await order(original);
    await hasLine(page, 'ans + 1', '9');
    expect(await row('plot').getAttribute('data-kind') === 'curve', 'the linked curve is plotted');
    const color = await plotColor();
    await shot('before-reorder');

    if (phone) await options('scale', 'Move down');
    else {
      await row('scale').hover();
      const target = await row('fn').boundingBox();
      const grip = row('scale').getByTitle('Drag to reorder');
      await grip.dragTo(row('fn'), { targetPosition: { x: target.width / 2, y: target.height - 3 } });
    }
    const moved = phone ? ['samples', 'scale', ...original.slice(2)] : ['samples', 'fn', 'scale', ...original.slice(3)];
    await order(moved);
    await hasLine(page, 'ans + 1', '9');
    await shot('after-reorder');
    await replay('Undo', original);
    await hasLine(page, 'f(2)', '8');
    if (phone) expect(await row('scale').getAttribute('data-selected') !== null, 'Undo restores the selected row');
    await shot('after-undo');
    await replay('Redo', moved);
    await hasLine(page, 'ans + 1', '9');
    expect(await plotColor() === color, 'Redo keeps the curve color');
    await shot('after-redo');

    if (!phone) {
      await row('scale').getByRole('button', { name: 'Line options' }).press('Enter');
      await page.getByRole('menuitem', { name: 'Move up', exact: true }).press('Enter');
      await order(['samples', 'scale', 'fn', ...original.slice(3)]);
      await replay('Undo', moved);
    }

    if (phone) await row('scale').getByRole('button', { name: 'Delete', exact: true }).click();
    else {
      await row('scale').hover();
      await row('scale').getByRole('button', { name: 'Delete line' }).click();
    }
    const deleted = moved.filter((id) => id !== 'scale');
    await order(deleted);
    await page.waitForFunction(() => window.slopculator.lines().find((line) => line.text === 'f(2)')?.error);
    if (pass14Shots) {
      await row('fn').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${pass14Shots}/${size}-after-delete.png`, animations: 'disabled' });
    }
    await replay('Undo', moved);
    await hasLine(page, 'f(2)', '8');
    await replay('Redo', deleted);

    await options('samples', 'Insert line above');
    await composer(page).fill('a = 3');
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await hasLine(page, 'ans + 1', '12');
    const added = await page.locator('[data-row-id][data-kind]').first().getAttribute('data-row-id');
    const inserted = [added, ...deleted];
    await order(inserted);
    await replay('Undo', deleted);
    await replay('Redo', inserted);
    await hasLine(page, 'ans + 1', '12');

    const cell = row('samples').getByRole('textbox', { name: 'y1 row 1' });
    await cell.fill('1');
    await cell.press('0');
    await cell.blur();
    await hasLine(page, 'f(2)', '14');
    await replay('Undo', inserted);
    await hasLine(page, 'f(2)', '11');
    await replay('Redo', inserted);
    await hasLine(page, 'f(2)', '14');

    const slider = row(added).getByRole('slider', { name: 'Value for a' });
    await slider.scrollIntoViewIfNeeded();
    const thumb = await slider.boundingBox();
    const track = await row(added).locator('.row-s-track').boundingBox();
    const y = thumb.y + thumb.height / 2;
    await page.mouse.move(thumb.x + thumb.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.7, y, { steps: 6 });
    await page.mouse.up();
    const movedValue = (await lines(page))[0].text;
    expect(movedValue !== 'a = 3', 'drag changes the slider');
    await replay('Undo', inserted);
    await hasLine(page, 'a = 3');
    await hasLine(page, 'f(2)', '14');
    await replay('Redo', inserted);
    await hasLine(page, movedValue);
  }, { phone });
}

const pass16Shots = process.env.PASS16_SHOTS;
if (pass16Shots) mkdirSync(pass16Shots, { recursive: true });
const pass16Shot = (page, name) => pass16Shots && page.screenshot({ path: `${pass16Shots}/${name}.png`, animations: 'disabled' });

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
  const size = `${width}x${height}`;
  await check(`Pass 16 nested math at ${size}`, async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const matrix = String.raw`\begin{bmatrix}\frac{1}{2}&\sqrt{2+\sqrt{3}}\\3^2&4\\5&6\end{bmatrix}`;
    const samples = [
      [String.raw`\frac{1}{1+\frac{1}{1+\frac{1}{2}}}`, '.m-frac .m-frac .m-frac'],
      [String.raw`\sqrt{1+\sqrt{2+\sqrt[3]{27}}}`, '.m-sqrt .m-sqrt .m-index'],
      [matrix, '.m-matrix .m-frac'],
      [String.raw`\begin{cases}\frac{1}{2}&\text{if }2>0\\0&\text{otherwise}\end{cases}`, '.m-cases .m-frac'],
      [String.raw`e^{(3^{2})}+2^{3^2}`, '.m-exp .m-exp'],
    ];
    await page.evaluate((text) => navigator.clipboard.writeText(text), matrix);
    await composer(page).focus();
    await page.keyboard.press('ControlOrMeta+v');
    expect(await composer(page).inputValue() === matrix, 'the composer accepts LaTeX pasted from the clipboard');
    await composer(page).press('Enter');
    await hasLine(page, matrix);
    expect(!(await lines(page)).find((line) => line.text === matrix)?.error, 'the pasted matrix evaluates');
    await page.evaluate((samples) => window.slopculator.setLines(samples.map(([text]) => text)), samples);
    await lineCount(page, samples.length);
    await page.evaluate(() => document.fonts.ready);
    const cards = page.locator('[data-row-id] .row-main .math-view');
    for (const [i, [, selector]] of samples.entries()) {
      const math = cards.nth(i);
      await math.locator(selector).first().waitFor({ state: 'attached' });
      const clipped = await math.evaluate((el) => {
        const frame = el.getBoundingClientRect();
        const card = el.closest('.row-main').getBoundingClientRect();
        const collides = el.scrollWidth > el.clientWidth + 1 || frame.left < card.left || frame.right > card.right || frame.right > innerWidth;
        return collides || Array.from(el.querySelectorAll('.m-run, .m-index, svg')).some((part) => {
          const r = part.getBoundingClientRect();
          // Runs use the font's text bounds. Inline boxes with strokes use their painted area.
          return r.top < frame.top - 1 || r.bottom > frame.bottom + 1 || r.left < frame.left - 1 || r.right > frame.right + 1;
        });
      });
      expect(!clipped, `row ${i + 1} fits its card without clipping`);
    }
    await pass16Shot(page, `nested-math-${size}`);
    if (pass16Shots && width === 320) {
      await page.locator('[data-row-id]').nth(2).scrollIntoViewIfNeeded();
      await pass16Shot(page, `nested-math-${size}-matrix`);
      await cards.last().scrollIntoViewIfNeeded();
      await pass16Shot(page, `nested-math-${size}-lower`);
    }
  }, { phone: width < 761, viewport: { width, height } });
}

await check('Pass 16 statistics, regression and distribution views fit their data', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const graph = page.getByRole('region', { name: '2D Graph' });
  const show = async (samples, point, shot) => {
    await page.evaluate((samples) => window.slopculator.setLines(samples), samples);
    await lineCount(page, samples.length);
    await graph.locator(PLOT).waitFor();
    await page.evaluate(() => window.slopculator.graph.fit());
    await page.waitForFunction(([x, y]) => {
      const { xmin, xmax, ymin, ymax } = window.slopculator.graph.view();
      if (!(Number.isFinite(xmax - xmin) && Number.isFinite(ymax - ymin) && xmin < x && x < xmax && ymin < y && y < ymax)) return false;
      const canvas = document.querySelector('[aria-label="2D Graph"] canvas:not([data-lg-canvas])');
      if (!canvas?.width || !canvas.height) return false;
      const px = Math.round((x - xmin) / (xmax - xmin) * canvas.width);
      const py = Math.round((ymax - y) / (ymax - ymin) * canvas.height);
      const sample = new OffscreenCanvas(11, 11).getContext('2d', { willReadFrequently: true });
      sample.drawImage(canvas, px - 5, py - 5, 11, 11, 0, 0, 11, 11);
      const { data } = sample.getImageData(0, 0, 11, 11);
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        if (Math.max(r, g, b) > 100 && Math.max(r, g, b) - Math.min(r, g, b) > 45) return true;
      }
      return false;
    }, point);
    expect(!(await lines(page)).some((line) => line.error || /NaN|Infinity/.test(line.result ?? '')), 'sheet answers stay finite');
    await pass16Shot(page, shot);
  };
  await show(['X=[40]', 'Y=[30]', '(40,30)', 'stdevp(Y)'], [40, 30], 'statistics-single-point');
  await show(['x_1=[1,2,3,4]', 'y_1=[30,30,30,30]', 'y_1~m x_1 + b', 'linreg(x_1,y_1)'], [4, 30], 'constant-regression');
  await page.evaluate(() => window.slopculator.setLines(['[1,2,3,1e100]', 'varp([1,2,3,1e100])']));
  await lineCount(page, 2);
  const histogram = page.locator('.cv-fig').first();
  await histogram.waitFor();
  expect(await histogram.locator('path').count() > 0, 'the outlier histogram draws paths');
  expect(await histogram.locator('path').evaluateAll((paths) =>
    paths.every((path) => !/NaN|Infinity/.test(path.getAttribute('d') ?? ''))), 'the outlier histogram uses finite coordinates');
  await pass16Shot(page, 'statistics-outlier-histogram');
  await show(['binomdist(0,0)'], [0, 1], 'degenerate-binomial');
  await show(['normaldist(35,2)'], [35, 1 / (2 * Math.sqrt(2 * Math.PI))], 'normal-distribution');
});

const pass17Shots = process.env.PASS17_SHOTS;
if (pass17Shots) mkdirSync(pass17Shots, { recursive: true });
const pass17Shot = (page, name, width) => pass17Shots && width !== 320
  ? page.screenshot({ path: `${pass17Shots}/${name}.png`, animations: 'disabled' })
  : undefined;

async function setPass17Theme(page, mode, pureBlack, contrast) {
  await page.getByRole('button', { name: 'Modes', exact: true }).click();
  const modes = page.getByRole('dialog', { name: 'Modes & Appearance' });
  await modes.getByRole('radio', { name: mode === 'light' ? 'Light' : 'Dark', exact: true }).click();
  for (const [name, on] of [['Pure Black OLED', pureBlack], ['High Contrast', contrast]]) {
    const toggle = modes.getByRole('switch', { name });
    if (await toggle.getAttribute('aria-checked') !== String(on)) await toggle.click();
  }
  await modes.getByRole('button', { name: 'Close', exact: true }).click();
  await modes.waitFor({ state: 'hidden' });
}

async function overlayContrast(popup) {
  return popup.evaluate((root) => {
    const sample = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const luminance = (rgb) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const s = rgb[i] / 255;
      return sum + weight * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    }, 0);
    const pixel = () => luminance(sample.getImageData(0, 0, 1, 1).data);
    const ink = (color) => { sample.fillStyle = color; sample.fillRect(0, 0, 1, 1); };
    const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const background = (el, includeSelf = true) => {
      const stack = [];
      for (let at = includeSelf ? el : el.parentElement; at; at = at.parentElement) {
        stack.unshift(getComputedStyle(at).backgroundColor);
        if (at === root) break;
      }
      ink(getComputedStyle(document.documentElement).getPropertyValue('--background').trim());
      stack.forEach(ink);
      return pixel();
    };
    const failures = [];
    for (const el of root.querySelectorAll('h2, h3, p, button, input, a, kbd, span, [role="menuitem"], [role="option"]')) {
      const style = getComputedStyle(el);
      if (!el.getClientRects().length || el.closest(':disabled, [aria-disabled="true"], [data-disabled], .sr-only')) continue;
      const label = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 32);
      const directlyContainsText = Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      if (directlyContainsText || el.matches('input')) {
        const bg = background(el);
        ink(el.matches('input') ? getComputedStyle(el, '::placeholder').color : style.color);
        const value = ratio(bg, pixel());
        if (value < 4.5) failures.push(`${label} text ${value.toFixed(2)}:1`);
      }
    }
    for (const el of root.querySelectorAll('.dialog-field, button[data-variant="default"]:enabled, [role="switch"][aria-checked="false"]')) {
      const base = background(el, false);
      ink(getComputedStyle(el).borderColor);
      const value = ratio(base, pixel());
      if (value < 3) failures.push(`${el.getAttribute('aria-label') || el.textContent.trim()} border ${value.toFixed(2)}:1`);
    }
    const active = document.activeElement;
    if (root.getAttribute('role') === 'dialog' && active.matches(':focus-visible') && root.contains(active)) {
      const control = active.closest('.dialog-field') ?? active;
      const style = getComputedStyle(control);
      const base = background(control, false);
      ink(style.getPropertyValue('--ring').trim());
      const value = ratio(base, pixel());
      if ((style.outlineStyle === 'none' && style.boxShadow === 'none') || value < 3) {
        failures.push(`dialog focus ${value.toFixed(2)}:1`);
      }
    }
    const highlighted = root.querySelector('[data-highlighted]');
    if (highlighted) {
      const border = getComputedStyle(highlighted);
      const base = background(highlighted);
      ink(border.outlineColor);
      const value = ratio(base, pixel());
      if (border.outlineStyle === 'none' || value < 3) failures.push(`menu focus ${value.toFixed(2)}:1`);
    }
    return failures;
  });
}

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
  const phone = width < 761;
  const size = `${width}x${height}`;
  await check(`Pass 17 matrix and complex sheet at ${size}`, async (page) => {
    await page.evaluate(() => window.slopculator.setSettings({ complex: true, deg: false }));
    const samples = [
      ['rref([[1e-200,1e200],[0,1e200]])', '[[1, 0], [0, 1]]'],
      ['linsolve([[1e-309]],[[1e-309]])', '[[1]]'],
      ['(1e200+1e200i)/(1e200-1e200i)', '0+1i'],
      ['sqrt(1e200+i)', '1E100+5E-101i'],
    ];
    for (const [expression, answer] of samples) {
      await enter(page, expression);
      await hasLine(page, expression, answer);
    }
    const rational = '1/3-(2/7)*i';
    await enter(page, rational);
    const card = page.locator('[data-row-id]').last();
    if (phone) await card.locator('.row-main').click();
    else await card.locator('.row-main').focus();
    await card.getByRole('button', { name: 'Copy answer' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect((await page.evaluate((input) => window.slopculator.evaluate(input), copied)).value.im === -2 / 7,
      'copying and pasting a complex answer preserves the imaginary fraction and sign');
    if (pass17Shots && width !== 320) {
      await page.getByRole('button', { name: 'Dismiss notification' }).click();
      await page.evaluate((expressions) => window.slopculator.setLines(expressions), [
        'transpose([[1,2,3],[4,5,6]])', samples[1][0], samples[3][0], rational,
      ]);
      for (const [theme, dark, contrast] of [['light', false, false], ['dark', true, false], ['high-contrast', true, true]]) {
        await setPass17Theme(page, dark ? 'dark' : 'light', false, contrast);
        await pass17Shot(page, `matrix-complex-${theme}-${size}`, width);
      }
    }
  }, { phone, viewport: { width, height } });

  for (const [theme, mode, pureBlack, contrast] of [
    ['light', 'light', false, false],
    ['dark', 'dark', false, false],
    ['oled', 'dark', true, false],
    ['high-contrast', 'dark', false, true],
    ['high-contrast-light', 'light', false, true],
  ]) {
    await check(`Pass 17 overlays in ${theme} at ${size}`, async (page) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await setPass17Theme(page, mode, pureBlack, contrast);
      await page.waitForFunction(({ mode, pureBlack, contrast }) => {
        const data = document.documentElement.dataset;
        return data.motion === 'reduced' && data.theme === mode && data.oled === String(pureBlack) && data.contrast === String(contrast);
      }, { mode, pureBlack, contrast });
      await enter(page, 'det([[2,1],[3,4]])');
      const file = page.getByRole('button', { name: 'Sheet actions' });
      const failures = [];
      const take = async (name, popup) => {
        await checkViewport(page, popup, name);
        await popup.evaluate((root) => Promise.allSettled(root.getAnimations({ subtree: true }).map((animation) => animation.finished)));
        const motion = await popup.evaluate((el) => {
          const style = getComputedStyle(el);
          const allowed = new Set(['opacity', 'color', 'background-color', 'border-color', 'fill', 'stroke', 'none']);
          return style.opacity === '1' && style.transitionProperty.split(', ').every((prop) => allowed.has(prop))
            && el.getAnimations({ subtree: true }).every((animation) => !animation.pending);
        });
        expect(motion, `${name} settles under reduced motion`);
        failures.push(...(await overlayContrast(popup)).map((reason) => `${name}: ${reason}`));
        if (!pureBlack && theme !== 'high-contrast-light') await pass17Shot(page, `${name}-${theme}-${size}`, width);
      };
      const checkRestore = async (popup, opener, name) => {
        await page.keyboard.press('Escape');
        await popup.waitFor({ state: 'hidden' });
        expect(await opener.evaluate((el) => el === document.activeElement), `${name} returns focus to its opener`);
      };
      const openMenu = async (opener) => {
        await opener.press('Enter');
        const menu = page.getByRole('menu');
        await menu.waitFor();
        await page.keyboard.press('ArrowDown');
        expect(await menu.evaluate((el) => el.contains(document.activeElement) && document.activeElement.matches('[data-highlighted]')),
          'keyboard focus moves to a menu command');
        return menu;
      };
      await take('file', await openMenu(file));
      await checkRestore(page.getByRole('menu'), file, 'File menu');
      const direct = (name) => page.getByRole('button', { name, exact: true });
      const openDialog = async (title, opener, command) => {
        if (command) await (await openMenu(opener)).getByRole('menuitem', { name: command, exact: true }).press('Enter');
        else await opener.press('Space');
        const dialog = page.getByRole('dialog', { name: title, exact: true });
        await dialog.waitFor();
        await page.waitForFunction(() => !!document.activeElement.closest('[role="dialog"]'));
        return dialog;
      };
      const save = await openDialog('Save Sheet', file, 'Save Sheet…');
      const field = save.getByRole('textbox', { name: 'Sheet name' });
      expect(await field.evaluate((el) => el === document.activeElement), 'Save starts in the name field');
      await field.fill('Matrix notes');
      await take('save', save);
      await page.keyboard.press('Tab');
      expect(await save.getByRole('button', { name: 'Cancel', exact: true }).evaluate((el) => el === document.activeElement),
        'Tab after the name goes to Cancel');
      await page.keyboard.press('Tab');
      const submit = save.getByRole('button', { name: 'Save', exact: true });
      expect(await submit.evaluate((el) => el === document.activeElement), 'Tab after Cancel goes to Save');
      await page.keyboard.press('Tab');
      const close = save.getByRole('button', { name: 'Close', exact: true });
      expect(await close.evaluate((el) => el === document.activeElement), 'Tab wraps from Save to Close');
      await page.keyboard.press('Shift+Tab');
      expect(await submit.evaluate((el) => el === document.activeElement), 'Shift+Tab wraps from Close to Save');
      await submit.press('Enter');
      await save.waitFor({ state: 'hidden' });

      const sheetsOpener = direct(phone ? 'Sheets' : 'Matrix notes');
      const sheets = await openDialog('Sheets & Examples', sheetsOpener);
      await take('sheets', sheets);
      const renameOpener = sheets.getByRole('button', { name: 'Rename Matrix notes' });
      const rename = await openDialog('Rename Sheet', renameOpener);
      await take('rename', rename);
      await checkRestore(rename, renameOpener, 'Rename Sheet');
      const saveCurrent = sheets.getByRole('button', { name: 'Save…', exact: true });
      const saveFromSheets = await openDialog('Save Sheet', saveCurrent);
      await checkRestore(saveFromSheets, saveCurrent, 'Save from Sheets');
      await checkRestore(sheets, sheetsOpener, 'Sheets & Examples');

      for (const [label, title, opener, command] of [
        ['modes', 'Modes & Appearance', direct('Modes')],
        ['find', 'Find Function or Example', direct('Find')],
        ['history', 'Calculation History', phone ? direct('History') : file, phone ? undefined : 'History'],
        ['shortcuts', 'Keyboard Shortcuts', file, 'Keyboard Shortcuts'],
        ['privacy', 'Privacy', file, 'Privacy'],
      ]) {
        const dialog = await openDialog(title, opener, command);
        await take(label, dialog);
        for (const key of ['Tab', 'Shift+Tab']) {
          await page.keyboard.press(key);
          expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `${title} contains ${key}`);
        }
        await checkRestore(dialog, opener, title);
      }

      const card = page.locator('[data-row-id]').first();
      if (phone) await card.locator('.row-main').click();
      else await card.locator('.row-main').focus();
      const lineOptions = card.getByRole('button', { name: 'Line options' });
      const lineMenu = await openMenu(lineOptions);
      await take('line-menu', lineMenu);
      await checkRestore(lineMenu, lineOptions, 'Line options');
      expect(!failures.length, failures.join('; '));
    }, { phone, viewport: { width, height } });
  }
}

const pass18Shots = process.env.PASS18_SHOTS;
if (pass18Shots) mkdirSync(pass18Shots, { recursive: true });
const pass18Capture = (page, name) => pass18Shots && page.screenshot({
  path: `${pass18Shots}/${name}.png`, animations: 'disabled',
});

for (const phone of [false, true]) {
  const size = phone ? '390x844' : '1440x900';
  await check(`Pass 18: compound units, temperatures and combinations fit cards at ${size}`, async (page) => {
    const examples = [
      ['convert(2,"kW*hr","kWh")', '2'],
      ['convert(500,"CFM/ft²","fpm")', '500'],
      ['70 F to C', '21.1111111111'],
      ['convert(70-60,"dF","dC")', '5.55555555556'],
      ['choose(52,5)', '2598960'],
    ];
    await page.evaluate((rows) => window.slopculator.setLines(rows), examples.map(([expression]) => expression));
    for (const [i, [expression, result]] of examples.entries()) {
      await hasLine(page, expression, result);
      const card = page.locator('[data-row-id]').nth(i);
      const answer = card.locator('.row-answer, .row-strip').getByText(result, { exact: true });
      await answer.waitFor();
      expect(await answer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${expression} fits its answer`);
    }
    await page.evaluate(() => document.fonts.ready);
    await pass18Capture(page, `unit-cards-${size}`);
  }, { phone });
}

async function prepareSave(tab, title) {
  await composer(tab).press('Enter');
  await tab.keyboard.press('Control+s');
  await tab.getByRole('textbox', { name: 'Sheet name' }).fill(title);
}

async function queueSaves(page, context, stalled) {
  const other = await context.newPage();
  other.on('pageerror', (e) => problem('pageerror', 'Queued saves', e.message));
  await openApp(other);
  await Promise.all([composer(page).fill('2+2'), composer(other).fill('3+3')]);
  await Promise.all([prepareSave(page, 'First'), prepareSave(other, 'Second')]);

  // Queue both writers in a known order before either can save.
  await page.evaluate(() => new Promise((ready) => {
    navigator.locks.request(window.slopKeys.sessions, () => new Promise((release) => {
      window.releaseSaves = release;
      ready();
    }));
  }));
  await other.evaluate((stalled) => {
    // Chrome can grant the lock before updating this tab's copy of localStorage.
    // Keep the older value for one turn, or until we explicitly let the tab catch up.
    const key = window.slopKeys.sessions;
    const request = navigator.locks.request.bind(navigator.locks);
    const get = Storage.prototype.getItem;
    window.catchUp = () => {
      Storage.prototype.getItem = get;
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key), storageArea: localStorage }));
    };
    navigator.locks.request = (name, callback) => request(name, (lock) => {
      if (name === key && !window.sawStaleList) {
        Storage.prototype.getItem = function (k) {
          if (k !== key) return get.call(this, k);
          if (!window.sawStaleList) {
            window.sawStaleList = true;
            if (!stalled) queueMicrotask(window.catchUp);
          }
          return null;
        };
      }
      return callback(lock);
    });
  }, stalled);
  for (const [index, tab] of [page, other].entries()) {
    await tab.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(async (n) => (
      (await navigator.locks.query()).pending.filter((lock) => lock.name === window.slopKeys.sessions).length === n
    ), index + 1);
  }
  await page.evaluate(() => window.releaseSaves());
  if (stalled) {
    await other.getByText('Could not save the sheet in this browser.', { exact: true }).waitFor();
    const sheets = JSON.parse(await stored(page, 'sessions'));
    expect(sheets.length === 1 && sheets[0].name === 'First', 'the stalled tab left the first save alone');
    await other.evaluate(() => window.catchUp());
    await other.getByRole('button', { name: 'Save', exact: true }).click();
  }
  await other.getByRole('button', { name: 'Second', exact: true }).waitFor();
  expect(await other.evaluate(() => window.sawStaleList), 'the second writer saw a stale list');
  await page.waitForFunction(async () => {
    const { held, pending } = await navigator.locks.query();
    return ![...held, ...pending].some((lock) => lock.name.startsWith(window.slopKeys.sessions));
  });
  const rows = JSON.parse(await stored(other, 'sessions')).map(({ name, doc }) => [name, doc.rows[0].text]).sort();
  expect(isDeepStrictEqual(rows, [['First', '2+2'], ['Second', '3+3']]), `both saves survived: ${JSON.stringify(rows)}`);
}
await check('Queued saves wait for the first tab’s sheet to reach local storage', (page, context) => queueSaves(page, context, false));
await check('Queued saves leave the library intact on timeout and allow retry', (page, context) => queueSaves(page, context, true));

await check('Pass 18: tabs save and rename different sheets and refresh the open library', async (page, context) => {
  const other = await context.newPage();
  other.on('pageerror', (e) => problem('pageerror', 'Pass 18 second tab', e.message));
  other.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problem(m.type(), 'Pass 18 second tab', m.text());
  });
  await openApp(other);
  // Seed both drafts first so neither empty tab adopts the other's untitled autosave before opening Save.
  await Promise.all([composer(page).fill('24*5'), composer(other).fill('500/2')]);
  await Promise.all([prepareSave(page, 'Electrical load'), prepareSave(other, 'Duct airflow')]);
  await Promise.all([page, other].map((tab) => tab.getByRole('button', { name: 'Save', exact: true }).click()));

  const library = (tab) => tab.getByRole('dialog', { name: 'Sheets & Examples' });
  const openLibrary = async (tab, title) => {
    await tab.getByRole('button', { name: title, exact: true }).first().click();
    await library(tab).waitFor();
  };
  await openLibrary(page, 'Electrical load');
  await openLibrary(other, 'Duct airflow');
  const prepareRename = async (tab, from, to) => {
    await library(tab).getByRole('button', { name: `Rename ${from}`, exact: true }).click();
    await tab.getByRole('textbox', { name: 'Sheet name' }).fill(to);
  };
  await prepareRename(page, 'Electrical load', 'Panel load');
  await prepareRename(other, 'Duct airflow', 'Supply airflow');
  await Promise.all([page, other].map((tab) => tab.getByRole('button', { name: 'Rename', exact: true }).click()));

  await openLibrary(page, 'Panel load');
  await openLibrary(other, 'Supply airflow');
  await library(other).getByRole('button', { name: 'Duplicate Panel load', exact: true }).click();
  // Observe the copy in both open libraries first. Deletion acquires a Web Lock, then the
  // second tab needs a storage event and a render before its button disappears.
  const copy = (tab) => library(tab).getByRole('button', { name: 'Delete Panel load copy', exact: true });
  await openLibrary(other, 'Panel load copy');
  await Promise.all([copy(page).waitFor(), copy(other).waitFor()]);
  await copy(page).click();
  await Promise.all([copy(page).waitFor({ state: 'detached' }), copy(other).waitFor({ state: 'detached' })]);
  await library(other).getByRole('button', { name: 'Delete Panel load', exact: true }).waitFor();
  await library(page).getByRole('button', { name: 'Delete Supply airflow', exact: true }).waitFor();
  await pass18Capture(page, 'synced-sheets-1440x900');
  const entries = JSON.parse(await stored(page, 'sessions')).map(({ name, doc }) => [name, doc.rows[0].text]).sort();
  expect(isDeepStrictEqual(entries, [['Panel load', '24*5'], ['Supply airflow', '500/2']]),
    `each tab kept its own named sheet and calculation: ${JSON.stringify(entries)}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Alt+y');
  const history = page.getByRole('dialog', { name: 'Calculation History' });
  await history.getByText('24*5', { exact: true }).waitFor();
  await history.getByText('500/2', { exact: true }).waitFor();
  await other.keyboard.press('Escape');
  await enter(other, '24+6');
  await history.getByText('24+6', { exact: true }).waitFor();
  await saved(other, '24+6');
  expect(!(await stored(page, 'sessions')).includes('Panel load copy'), 'a later edit did not recreate the remotely deleted sheet');
  await page.keyboard.press('Escape');
  await history.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.addEventListener('storage', (event) => {
    if (event.key === window.slopKeys.document && JSON.parse(event.newValue ?? '{}').sheetName === 'Panel load copy') {
      window.sawWorkingCopy = true;
    }
  }));
  await other.keyboard.press('Control+Alt+o');
  await library(other).getByRole('button', { name: 'Duplicate Panel load', exact: true }).click();
  await page.waitForFunction(() => window.sawWorkingCopy);
  expect(await page.getByRole('button', { name: 'Panel load', exact: true }).isVisible(), 'duplicating a sheet keeps the original open in the other tab');
});

await check('Pass 18: standalone offline cold load keeps named sheets and expression links', async (page, context) => {
  await context.setOffline(true);
  await page.goto(fileUrl);
  await enter(page, '6*7');
  await page.locator('.row-card[data-lg-entered]').waitFor();
  await page.keyboard.press('Control+s');
  await page.getByRole('textbox', { name: 'Sheet name' }).fill('Offline test');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await storedName(page, 'Offline test');
  // Navigate away to discard the document before opening the link without a connection.
  await page.goto('about:blank');
  await page.goto(fileUrl + '#q=ans%2B1');
  await hasLine(page, '6*7', '42');
  await hasLine(page, 'ans+1', '43');
  await saved(page, 'ans+1');
  await page.reload();
  await lineCount(page, 2);
  await page.getByRole('button', { name: 'Offline test', exact: true }).click();
  await page.getByRole('dialog', { name: 'Sheets & Examples' }).getByRole('button', { name: 'Rename Offline test' }).waitFor();
});

console.log(results.join('\n'));
console.log(`${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
console.log(`Diagnostics: ${diagnostics.error} console errors, ${diagnostics.warning} console warnings, ${diagnostics.pageerror} page errors, ${diagnostics.requestfailed} failed requests`);
if (errors.length) console.log(errors.join('\n'));
await browser.close();
process.exitCode = results.some((r) => r.startsWith('FAIL')) || errors.length ? 1 : 0;
