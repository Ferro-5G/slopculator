// Build and serve the hosted site with the Cloudflare Pages headers and clean URLs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { KEYS, launchBrowser } from './lib/app.mjs';
import { contrast } from '../src/ui/appearance.ts';

const dir = resolve(process.env.SITE_E2E_OUT_DIR || 'dist-site');
if (!process.argv.includes('--no-build')) {
  execFileSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build', '--outDir', dir, '--emptyOutDir'], {
    env: { ...process.env, SITE_URL: process.env.SITE_URL || 'https://slopculator.example/' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

let failed = 0;
let checks = 0;
const diagnostics = { error: 0, warning: 0, pageerror: 0, requestfailed: 0, httpError: 0 };
const review = process.env.PASS13_SHOTS;
if (review) mkdirSync(review, { recursive: true });
const expect = (ok, what) => {
  checks++;
  if (!ok) {
    failed++;
    console.log(`FAIL  ${what}`);
  }
};

for (const f of ['index.html', 'app.html', 'privacy.html', '_headers', 'preview.png', 'apple-touch-icon.png', 'manifest.webmanifest', 'offline-worker.js', 'sitemap.xml', 'robots.txt']) expect(existsSync(join(dir, f)), `the build has ${f}`);
const rules = readFileSync(join(dir, '_headers'), 'utf8');
const blocks = [];
for (const line of rules.split(/\r?\n/)) {
  const rule = line.trim();
  if (!rule || rule.startsWith('#')) continue;
  if (line === line.trimStart()) blocks.push({ pattern: rule, headers: [] });
  else blocks.at(-1).headers.push(rule);
}

function headersFor(path) {
  const headers = {};
  for (const { pattern, headers: rules } of blocks) {
    const matches = pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : path === pattern;
    if (!matches) continue;
    // Pages applies matching blocks in file order and joins repeated headers until a detach removes them.
    for (const rule of rules) {
      if (rule.startsWith('! ')) {
        delete headers[rule.slice(2).toLowerCase()];
        continue;
      }
      const colon = rule.indexOf(':');
      const name = rule.slice(0, colon).toLowerCase();
      const value = rule.slice(colon + 1).trim();
      headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
    }
  }
  return headers;
}

const cspHeader = 'content-security-policy';
const robotsHeader = 'x-robots-tag';
const redline = existsSync(join(dir, 'app-redline/index.html'));
const app = readFileSync(join(dir, 'app.html'), 'utf8');
const script = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(app)?.[1] ?? '';
const landing = readFileSync(join(dir, 'index.html'), 'utf8');
const landingScripts = [...landing.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
const cspWith = (source) => [
  "default-src 'none'", `script-src 'sha256-${createHash('sha256').update(source.replace(/\r\n?/g, '\n')).digest('base64')}'`, "style-src 'unsafe-inline'", 'font-src data:', "img-src data: 'self'",
  "manifest-src 'self'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-ancestors 'none'",
].join('; ');
const appCsp = cspWith(script);
expect(script && headersFor('/app')[cspHeader] === `${appCsp}; worker-src 'self' blob:`, "/app permits the same-origin worker and pins app.html's script hash");
expect(landingScripts.length === 1 && !landingScripts[0][1] && landingScripts[0][2].trim(), 'index.html has one script, inline, with no attributes');
expect(headersFor('/')[cspHeader] === cspWith(landingScripts[0]?.[2] ?? ''), "/ pins its own script's hash and allows no other");
expect(headersFor('/privacy')[cspHeader] === appCsp, 'the privacy page keeps the default CSP');
expect(headersFor('/offline-worker.js')[cspHeader] === "default-src 'none'; connect-src 'self'",
  'the offline worker can only fetch from its own origin');
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'));
expect(manifest.start_url === '/app' && manifest.display === 'standalone', 'installation opens the cached app route');
for (const icon of manifest.icons) {
  const png = readFileSync(join(dir, icon.src));
  expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` === icon.sizes, 'the install icon matches its declared size');
}
const robots = readFileSync(join(dir, 'robots.txt'), 'utf8');
const sitemap = readFileSync(join(dir, 'sitemap.xml'), 'utf8');
expect(!/^Disallow: \/app-redline\/\s*$/m.test(robots), 'robots.txt does not block crawlers from reading Redline noindex');
expect(!sitemap.includes('/app-redline'), 'sitemap.xml leaves Redline out');
for (const page of ['index.html', 'privacy.html']) {
  const html = readFileSync(join(dir, page), 'utf8');
  expect(page === 'index.html' || !/<script/i.test(html), `${page} has no script`);
  expect(!html.includes('{{'), `${page} has every placeholder filled`);
}

const types = {
  '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml', '.txt': 'text/plain', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};
let testRevision = 0;
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const asset = path.endsWith('/') ? path + 'index.html' : path;
  const file = resolve(dir, '.' + (path === '/app' || path === '/privacy' ? asset + '.html' : asset));
  if (!file.startsWith(dir + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404);
    return res.end();
  }
  const headers = { ...headersFor(path), 'Content-Type': types[extname(file)] || 'application/octet-stream' };
  let body = readFileSync(file);
  if (testRevision && path === '/app') {
    headers['Cache-Control'] = 'public, max-age=3600';
    headers['X-Test-Revision'] = String(testRevision);
  }
  if (testRevision && path === '/offline-worker.js') {
    body = body.toString().replace(/(const CACHE = CACHE_PREFIX \+ '[^']+)/, (_, prefix) => `${prefix}-test-${testRevision}`);
  }
  res.writeHead(200, headers);
  res.end(body);
}).listen(0, '127.0.0.1');
await new Promise((done, reject) => server.once('listening', done).once('error', reject));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchBrowser();

async function visit(path, viewport, check, init, phone = viewport.width < 600, colorScheme = 'dark', options = {}) {
  const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, colorScheme, ...options });
  const page = await context.newPage();
  const problems = [];
  const problem = (kind, detail) => {
    diagnostics[kind]++;
    problems.push(`${kind}: ${detail}`);
  };
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problem(m.type(), m.text());
  });
  page.on('pageerror', (e) => problem('pageerror', String(e)));
  page.on('requestfailed', (r) => problem('requestfailed', `${r.failure()?.errorText} ${r.url()}`));
  page.on('request', (r) => !/^(data:|blob:)/.test(r.url()) && !r.url().startsWith(base) && problems.push(`requested ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) problem('httpError', `${r.status()} ${r.url()}`); });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP blocked ${e.blockedURI} (${e.violatedDirective})`)));
  if (init) await page.addInitScript(init, KEYS);
  const response = await page.goto(base + path);
  await page.evaluate(() => document.fonts.ready);
  const where = `${path} at ${viewport.width}x${viewport.height} in ${colorScheme}`;
  expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth &&
    document.body.scrollWidth <= document.documentElement.clientWidth), `${where} doesn't scroll sideways`);
  expect(response?.ok(), `${where} returns an HTTP success`);
  if (check) await check(page, where, response);
  expect(problems.length === 0, `${where} has no errors, warnings, failed requests, CSP violations or outside requests: ${problems.join('; ')}`);
  await context.close();
}

async function siteAppearance(page, where, width, height, scheme, name) {
  const measured = await page.evaluate(() => {
    const hex = (color) => '#' + color.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    const bg = hex(getComputedStyle(document.body).backgroundColor);
    const ground = (el) => {
      for (let at = el; at; at = at.parentElement) {
        const color = getComputedStyle(at).backgroundColor;
        if (color !== 'rgba(0, 0, 0, 0)') return hex(color);
      }
      return bg;
    };
    const primary = document.querySelector('.nav .primary');
    const secondary = document.querySelector('.cta .btn:not(.primary)');
    const text = [...document.querySelectorAll('h1, h2, .lead, .ver, main p, main p a, main code, main dt, main dd, main th, main td, .demo span, .demo label, .demo b, .demo i, .demo output, footer span, footer p, footer a')].filter((el) => el.getClientRects().length);
    const top = [...document.querySelectorAll('.nav a, main h1, .hero .lead, .cta a')].filter((el) => el.getClientRects().length);
    return {
      scheme: getComputedStyle(document.documentElement).colorScheme,
      text: text.filter((el) => el.textContent.trim()).map((el) => [hex(getComputedStyle(el).color), ground(el), el.textContent.trim().slice(0, 30)]),
      bg,
      primary: [hex(getComputedStyle(primary).color), hex(getComputedStyle(primary).backgroundColor)],
      secondary: secondary ? hex(getComputedStyle(secondary).borderColor) : null,
      ctaRows: new Set([...document.querySelectorAll('.cta a')].map((el) => el.getBoundingClientRect().top)).size,
      fits: top.every((el) => {
        const { top, left, right, bottom } = el.getBoundingClientRect();
        return top >= 0 && left >= 0 && right <= innerWidth && bottom <= innerHeight;
      }),
    };
  });
  expect(measured.scheme === scheme, `${where} follows system appearance`);
  expect(measured.fits, `${where} fits the navigation, heading and primary actions in the first view`);
  if (measured.ctaRows) expect(measured.ctaRows === 1, `${where} keeps the hero actions on one row`);
  const faint = measured.text.filter(([ink, ground]) => contrast(ink, ground) < 4.5);
  expect(measured.text.length > 5 && !faint.length && contrast(...measured.primary) >= 4.5,
    `${where} keeps text at 4.5:1 contrast: ${faint.map((t) => t.join(' ')).join('; ')}`);
  if (measured.secondary) expect(contrast(measured.secondary, measured.bg) >= 3, `${where} keeps secondary button borders at 3:1 contrast`);
  if (review) await page.screenshot({ path: join(review, `site-${name}-${width}x${height}-${scheme}.png`), fullPage: true, animations: 'disabled' });
}

async function keyboardAccess(page, where) {
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await page.keyboard.press('Tab');
  expect(await skip.evaluate((a) => a.matches(':focus-visible') && getComputedStyle(a).outlineStyle === 'solid'), `${where} starts with a visible skip link`);
  await page.keyboard.press('Enter');
  expect(await page.getByRole('main').evaluate((main) => main === document.activeElement), `${where} moves focus to the main content`);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const primary = page.locator('.nav .btn.primary');
  await primary.hover();
  const style = await primary.evaluate((a) => {
    const hex = (color) => '#' + color.match(/\d+/g).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    const { color, backgroundColor, transitionDuration } = getComputedStyle(a);
    return { ink: hex(color), fill: hex(backgroundColor), transitionDuration };
  });
  expect(style.transitionDuration === '0s', `${where} skips hover transitions with reduced motion`);
  expect(contrast(style.ink, style.fill) >= 4.5, `${where} has readable primary button text on hover`);
}

const watchLayoutShift = () => {
  window.layoutShift = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.layoutShift += entry.value;
  }).observe({ type: 'layout-shift', buffered: true });
};

/** The copy changes more often than the layout, so the page has to hold headings and paragraphs of other lengths. */
async function otherLengths(page, where) {
  for (const scale of [0.5, 1.5]) {
    const trouble = await page.evaluate((scale) => {
      const copy = 'h1, h2, .lead, .copy p, .digits span, .more, .facts dt, .facts dd, .examples .says, .hint, .open-sheet, .redline';
      const nodes = [...document.querySelectorAll(copy)].flatMap((el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), found = [];
        while (walk.nextNode()) if (walk.currentNode.data.trim()) found.push(walk.currentNode);
        return found;
      });
      const originals = [...new Set(nodes)].map((node) => [node, node.data]);
      for (const [node, text] of originals) {
        const words = text.trim().split(/\s+/), count = Math.max(1, Math.round(words.length * scale));
        node.data = ` ${Array.from({ length: count }, (_, i) => words[i % words.length]).join(' ')} `;
      }
      const found = [];
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth) found.push('scrolls sideways');
      if (new Set([...document.querySelectorAll('.cta a')].map((el) => el.getBoundingClientRect().top)).size > 1) found.push('wraps the hero actions');
      const blocks = [...document.querySelectorAll('h1, .lead, .cta, .demo, .hint, .open-sheet, h2, .copy p, .compare, .digits, .shots, .examples > div, .more, .facts dt, .facts dd, footer nav, .redline')];
      const boxes = blocks.map((el) => [el, el.getBoundingClientRect()]);
      boxes.forEach(([a, p], i) => boxes.slice(i + 1).forEach(([b, q]) => {
        if (a.contains(b) || p.right <= q.left + 1 || q.right <= p.left + 1 || p.bottom <= q.top + 1 || q.bottom <= p.top + 1) return;
        found.push(`overlaps ${a.className || a.tagName} and ${b.className || b.tagName}`);
      }));
      return { found, originals: originals.length };
    }, scale);
    expect(trouble.originals > 10 && !trouble.found.length, `${where} holds its layout with text ${scale} times as long: ${trouble.found.join(', ')}`);
    if (review) await page.screenshot({ path: join(review, `site-text-${scale}-${where.replace(/\W+/g, '-')}.png`), fullPage: true });
    await page.reload();
    await page.evaluate(() => document.fonts.ready);
  }
}

for (const scheme of ['dark', 'light']) {
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [320, 568]]) {
    await visit('/', { width, height }, async (page, where) => {
      await siteAppearance(page, where, width, height, scheme, 'landing');
      expect((await page.locator('h1').textContent()).length > 0, `${where} has a headline`);
      // On a slow start a stand-in font can wrap a headline one line differently, which scores about 0.03. Over 0.1 is poor.
      const shift = await page.evaluate(() => window.layoutShift);
      expect(shift < 0.05, `${where} loads without a layout shift (${shift})`);
      expect(await page.locator('h1').evaluate((h1) => {
        const width = (family) => {
          const probe = h1.cloneNode(true);
          probe.style.cssText = `position: absolute; width: max-content; white-space: nowrap; ${family}`;
          h1.parentElement.append(probe);
          const { width } = probe.getBoundingClientRect();
          probe.remove();
          return width;
        };
        return Math.abs(width('') - width('font-family: system-ui, sans-serif')) > 1;
      }), `${where} sets the headline in the site's own typeface`);
      const cut = await page.locator('.demo').evaluate((demo) => [...demo.querySelectorAll('.line span, .line b, output, .legend span, .tick')].filter((el) => {
        const box = el.getBoundingClientRect(), frame = demo.getBoundingClientRect();
        return box.left < frame.left || box.right > frame.right || box.height > 30;
      }).map((el) => el.textContent));
      expect(!cut.length, `${where} keeps the example's text whole and on one line: ${cut.join(', ')}`);
      await page.locator('.shot').scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelector('.shot').naturalWidth > 0);
      await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('.webp')));
      const images = await page.locator('.shot').evaluate((img) => ({
        path: new URL(img.currentSrc).pathname,
        width: img.naturalWidth,
        height: img.naturalHeight,
        requests: performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.webp')).map((r) => new URL(r.name).pathname),
      }));
      const compact = width <= 720, expected = compact ? '/app-phone.webp' : '/app-desktop.webp';
      expect(images.path === expected && images.width === (compact ? 780 : 2880) && images.height === (compact ? 1688 : 1800),
        `${where} displays the screenshot for its width`);
      expect(images.requests.length === 1 && images.requests[0] === expected, `${where} downloads only its own screenshot`);
      const redlineLink = page.locator('footer a[href^="app-redline"]');
      expect(redline ? await redlineLink.isVisible() && await redlineLink.getAttribute('href') === 'app-redline/' : await redlineLink.count() === 0,
        `${where} links to Redline only when it is built`);
      await page.evaluate(() => scrollTo(0, 0));
      await keyboardAccess(page, where);
      if (width === 1440 && scheme === 'dark') {
        // Tab backward after the reader scrolls the hero behind the sticky header.
        const last = page.locator('.cta a').last();
        await last.focus();
        await last.evaluate((a) => window.scrollBy(0, a.getBoundingClientRect().top - 4));
        await page.keyboard.press('Shift+Tab');
        const before = page.locator('.cta a').nth(-2);
        expect(await before.evaluate((a) => a.matches(':focus-visible') && a.getBoundingClientRect().top > document.querySelector('.nav').getBoundingClientRect().bottom),
          `${where} scrolls a focused hero link past the sticky header`);
      }
      if (scheme === 'dark') await otherLengths(page, where);
    }, watchLayoutShift, width < 600, scheme);
    await visit('/privacy', { width, height }, async (page, where) => {
      await siteAppearance(page, where, width, height, scheme, 'privacy');
      expect((await page.locator('main h2').count()) >= 4, `${where} shows the policy's sections`);
      expect(await page.locator('.nav-links').isVisible() === (width > 720), `${where} uses the same compact navigation as the landing page`);
      await keyboardAccess(page, where);
    }, undefined, width < 600, scheme);
  }
}

// The landing page's example: every way to move it, then the same lines in the app.
const demoAnswers = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.sheet [data-value]')].map((el) => [el.dataset.value, el.textContent])));
const START = { price: '24.99', qty: '3', subtotal: '74.97', tax: '5.9976', bill: '80.9676' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
await visit('/', { width: 1280, height: 800 }, async (page, where) => {
  expect(same(await demoAnswers(page), START), `${where} starts the example on the answers in its markup`);
  const price = page.getByRole('slider', { name: /^price/ }), qty = page.getByRole('slider', { name: /^qty/ });
  const drawn = () => page.evaluate(() => [document.querySelector('.curve').getAttribute('d'), document.querySelector('.point').style.top].join());
  const before = await drawn();
  const box = await price.boundingBox();
  await page.mouse.move(box.x + box.width * 0.62, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 4 });
  expect(await page.evaluate(() => document.querySelector('.l3 output').getAnimations().length === 1), `${where} lights the lines that read a dragged number`);
  await page.mouse.up();
  const dragged = await demoAnswers(page);
  expect(Number(dragged.price) > 30 && Number(dragged.bill) > 100 && await drawn() !== before, `${where} changes the answers and the graph with a drag`);
  // The ring is on the thumb, whose computed style a page can't read, so compare the pixels.
  const unfocused = await qty.screenshot();
  await price.press('Tab');
  expect(await qty.evaluate((input) => input.matches(':focus-visible')) && !unfocused.equals(await qty.screenshot()), `${where} shows which slider has focus`);
  await page.keyboard.press('End');
  expect((await demoAnswers(page)).qty === '6', `${where} moves the example from the keyboard`);
  await page.keyboard.press('ArrowLeft');
  await price.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  const shown = await demoAnswers(page);
  expect(shown.price === '1.49' && shown.qty === '5', `${where} steps the example with the arrow keys`);
  await page.locator('.open-sheet').click();
  await page.waitForFunction(() => window.slopculator?.lines().length === 5);
  const lines = await page.evaluate(() => slopculator.lines().map((l) => l.result));
  expect(same(lines, Object.values(shown)), `the app gives the example's answers for its lines: ${lines} against ${Object.values(shown)}`);
});
await visit('/', { width: 390, height: 844 }, async (page, where) => {
  const price = page.locator('#demo-price');
  await price.scrollIntoViewIfNeeded();
  const box = await price.boundingBox();
  const touch = await page.context().newCDPSession(page);
  const at = (part) => [{ x: box.x + box.width * part, y: box.y + box.height / 2 }];
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0.6) });
  for (const part of [0.5, 0.4, 0.3]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(part) });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(() => Number(document.querySelector('#demo-price').value) < 20);
  expect(Number((await demoAnswers(page)).bill) < 60, `${where} changes the answers with a finger`);
});
await visit('/', { width: 390, height: 844 }, async (page, where) => {
  await page.locator('#demo-qty').press('ArrowRight');
  expect((await demoAnswers(page)).bill === '107.9568' && await page.evaluate(() => document.getAnimations().length === 0),
    `${where} updates the example without animating under reduced motion`);
}, undefined, true, 'dark', { reducedMotion: 'reduce' });
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(base + '/');
  expect(await page.locator('.l3 output').textContent() === START.bill && await page.locator('#demo-price').isDisabled(),
    'with JavaScript off the example shows its answers and its sliders are off');
  const hint = page.locator('.hint');
  expect(await hint.textContent() !== await hint.getAttribute('data-live'), "with JavaScript off the page doesn't ask for a drag");
  await context.close();
}

await visit('/', { width: 1280, height: 800 }, async (page) => {
  await page.click('.hero .btn.primary');
  await page.waitForFunction(() => !!window.slopculator);
  expect(new URL(page.url()).pathname === '/app', `Open Slopculator goes to /app, not ${page.url()}`);
});
await visit('/', { width: 320, height: 568 }, async (page, where) => {
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  await page.waitForURL(`${base}/privacy`);
  await page.getByRole('link', { name: 'Open app', exact: true }).click();
  await page.waitForFunction(() => !!window.slopculator);
  expect(new URL(page.url()).pathname === '/app', `${where} can open Privacy from the footer and continue to the app`);
});
for (const width of [1280, 390]) {
  await visit('/app', { width, height: 800 }, async (page, where, response) => {
    expect(response.headers()[cspHeader] === `${appCsp}; worker-src 'self' blob:` && !response.headers()[robotsHeader], `${where} receives only the app's strict hashed CSP`);
    await page.waitForFunction(() => !!window.slopculator);
    expect(await page.getByRole('combobox', { name: 'Math expression' }).isVisible(), `${where}: the composer is on the page`);
    await page.getByRole('button', { name: 'Sheet actions' }).click();
    await page.getByRole('menuitem', { name: 'Paste Table', exact: true }).click();
    const paste = page.getByRole('dialog', { name: 'Paste Table' });
    await paste.getByRole('textbox', { name: 'Table data' }).fill('time\tdistance\n1\t12\n2\t24');
    await paste.getByRole('button', { name: 'Add table' }).click();
    // distance is already a built-in function. The paste preview and column both choose distance1.
    expect(await page.getByLabel('distance1 row 2').inputValue() === '24', `${where} accepts pasted data under the hosted clipboard policy`);
    await page.getByRole('button', { name: 'Sheet actions' }).click();
    await page.getByRole('menuitem', { name: '3D Graph…', exact: true }).click();
    const spatial = page.getByRole('dialog', { name: '3D Graph' });
    expect(await spatial.locator('[data-plot-renderer]').isVisible(), `${where} opens a local surface with the hosted script policy`);
    await spatial.getByRole('button', { name: 'Close', exact: true }).click();
    // The way back to the landing page is the last thing in the sheet's menu.
    await page.getByRole('button', { name: 'Sheet actions' }).click();
    await page.getByRole('menuitem', { name: 'Back to Website' }).click();
    await page.waitForURL(`${base}/`);
  });
}
await visit('/app?source=private-bookmark#q=k%3D21&q=2k', { width: 1280, height: 800 }, async (page) => {
  await page.waitForFunction(() => window.slopculator?.lines().some((l) => l.text === '2k' && l.result === '42'));
  expect(await page.evaluate(() => slopculator.lines().length === 2), 'a first visit from a link opens without the welcome sheet');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: {
    writeText: async (text) => { window.copiedLink = text; },
  } }));
  await page.getByRole('button', { name: 'Sheet actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy Share Link' }).click();
  const copied = new URL(await page.evaluate(() => window.copiedLink));
  expect(copied.href === `${base}/app#q=k%3D21&q=2k`, 'sharing keeps the hosted route and expressions and omits private URL parameters');
});

for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [320, 568]]) {
  await visit('/app', { width, height }, async (page, where) => {
    await page.waitForFunction(() => !!navigator.serviceWorker.controller && !!window.slopculator);
    const editor = page.getByRole('combobox', { name: 'Math expression' });
    await editor.fill('6*7');
    await editor.press('Enter');
    await page.waitForFunction((key) => (localStorage.getItem(key) ?? '').includes('6*7'), KEYS.document);
    const context = page.context();
    await context.setOffline(true);
    try {
      const response = await page.reload();
      expect(response?.fromServiceWorker() && response.ok(), `${where} reloads from the offline cache`);
      await page.waitForFunction(() => window.slopculator?.lines().some((l) => l.text === '6*7' && l.result === '42'));
      await editor.fill('ans + 1');
      await editor.press('Enter');
      await page.waitForFunction(() => window.slopculator?.lines().some((l) => l.text === 'ans + 1' && l.result === '43'));
      const manifest = await page.evaluate(async () => (await caches.match('/manifest.webmanifest'))?.json());
      expect(manifest?.start_url === '/app', `${where} caches its install manifest`);
    } finally {
      await context.setOffline(false);
    }
  }, undefined, width !== 1440);
}

testRevision = 1;
await visit('/app', { width: 390, height: 844 }, async (page, where) => {
  const context = page.context();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller && !!window.slopculator);
  const editor = page.getByRole('combobox', { name: 'Math expression' });
  await editor.fill('6*7');
  await editor.press('Enter');
  await page.getByRole('button', { name: 'Sheets', exact: true }).click();
  await page.getByRole('button', { name: 'Save…', exact: true }).click();
  await page.getByRole('textbox', { name: 'Sheet name' }).fill('Offline airflow');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key) ?? '{}').sheetName === 'Offline airflow', KEYS.document);

  testRevision = 2;
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await page.waitForFunction(async () => {
    const keys = await caches.keys();
    return keys.length === 1 && keys[0].endsWith('-test-2');
  });
  await page.close();
  await context.setOffline(true);
  const cold = await context.newPage();
  cold.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') {
      diagnostics[m.type()]++;
      expect(false, `cold offline page console ${m.type()}: ${m.text()}`);
    }
  });
  cold.on('pageerror', (e) => {
    diagnostics.pageerror++;
    expect(false, `cold offline page error: ${e.message}`);
  });
  cold.on('requestfailed', (req) => {
    diagnostics.requestfailed++;
    expect(false, `cold offline page failed request: ${req.url()}`);
  });
  const response = await cold.goto(base + '/app#q=ans%2B1');
  expect(response?.fromServiceWorker() && response.ok(), `${where} cold launches from the worker cache`);
  expect(response?.headers()['x-test-revision'] === '2', `${where} caches the new app despite a fresh HTTP cache entry from the old deployment`);
  await cold.waitForFunction(() => window.slopculator?.lines().map((line) => line.result).join(',') === '42,43');
  await cold.waitForFunction((key) => localStorage.getItem(key)?.includes('ans+1'), KEYS.document);
  expect(!new URL(cold.url()).hash, `${where} consumes the expression link offline`);
  await cold.reload();
  await cold.waitForFunction(() => window.slopculator?.lines().length === 2);
  await cold.getByRole('button', { name: 'Sheets', exact: true }).click();
  await cold.getByRole('button', { name: 'Rename Offline airflow' }).waitFor();
}, (keys) => localStorage.setItem(keys.firstRun, 'e2e'), true);
testRevision = 0;

if (redline) {
  await visit('/app-redline/', { width: 1280, height: 800 }, async (page, where, response) => {
    const headers = response.headers();
    const csp = headers[cspHeader] ?? '';
    const scriptSrc = csp.split('; ').find((directive) => directive.startsWith('script-src ')) ?? '';
    expect(!csp.includes(',') && !csp.includes("'unsafe-inline'") && /^script-src 'self' 'wasm-unsafe-eval'(?: 'sha256-[\w+/=]+')*$/.test(scriptSrc),
      `${where} receives one CSP with same-origin scripts and WASM and nothing inline`);
    expect(headers[robotsHeader] === 'noindex, nofollow', `${where} sends the noindex and nofollow response header`);
    const robotsMeta = await page.locator('meta[name="robots" i]').first().getAttribute('content', { timeout: 2000 }).catch(() => '');
    expect(robotsMeta?.toLowerCase().split(/,\s*/).includes('noindex') && robotsMeta.toLowerCase().split(/,\s*/).includes('nofollow'),
      `${where} has noindex and nofollow in its HTML`);
    expect(/<title\b[^>]*>[^<]*\bpre-alpha\b/i.test(await response.text()), `${where} identifies the pre-alpha in its HTML title`);
    for (const name of ['x-content-type-options', 'referrer-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'x-frame-options']) {
      expect(headers[name] && headers[name] === headersFor('/app')[name], `${where} inherits ${name}`);
    }
    expect(await page.locator('canvas').first().isVisible(), `${where} shows a canvas`);
    const drew = await page.waitForFunction(() => window.redlinePixelsDrawn, null, { timeout: 15000 }).then(() => true, () => false);
    expect(drew, `${where} draws non-uniform WebGL2 pixels to the visible canvas`);
  }, () => {
    // The default WebGL buffer can clear after presentation. Sample it in the same frame as the app's draw.
    let pending = false;
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'blitFramebuffer']) {
      const draw = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...args) {
        draw.apply(this, args);
        if (window.redlinePixelsDrawn || pending || this.canvas !== document.querySelector('canvas') || this.getParameter(this.DRAW_FRAMEBUFFER_BINDING) !== null) return;
        pending = true;
        queueMicrotask(() => {
          pending = false;
          const readBuffer = this.getParameter(this.READ_FRAMEBUFFER_BINDING);
          const { drawingBufferWidth: width, drawingBufferHeight: height } = this;
          const pixels = new Uint8Array(width * height * 4);
          this.bindFramebuffer(this.READ_FRAMEBUFFER, null);
          try {
            this.readPixels(0, 0, width, height, this.RGBA, this.UNSIGNED_BYTE, pixels);
          } finally {
            this.bindFramebuffer(this.READ_FRAMEBUFFER, readBuffer);
          }
          let firstColor = -1;
          for (let i = 0; i < pixels.length; i += 4) {
            if (!pixels[i + 3]) continue;
            const color = pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2];
            if (firstColor === -1) firstColor = color;
            if (color !== firstColor) {
              window.redlinePixelsDrawn = true;
              break;
            }
          }
        });
      };
    }
  });
}

await browser.close();
server.close();
console.log(`${checks - failed}/${checks} site checks passed${redline ? ' with Redline' : ' without Redline'}`);
console.log(`Diagnostics: ${diagnostics.error} console errors, ${diagnostics.warning} console warnings, ${diagnostics.pageerror} page errors, ${diagnostics.requestfailed} failed requests, ${diagnostics.httpError} HTTP errors`);
process.exit(failed ? 1 : 0);
