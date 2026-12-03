// Build and serve the hosted site with the Cloudflare Pages headers and clean URLs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { launchBrowser } from './lib/app.mjs';

const dir = resolve(process.env.SITE_E2E_OUT_DIR || 'dist-site');
if (!process.argv.includes('--no-build')) {
  execFileSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build', '--outDir', dir, '--emptyOutDir'], {
    env: { ...process.env, SITE_URL: process.env.SITE_URL || 'https://slopculator.example/' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

let failed = 0;
let checks = 0;
const expect = (ok, what) => {
  checks++;
  if (!ok) {
    failed++;
    console.log(`FAIL  ${what}`);
  }
};

for (const f of ['index.html', 'app.html', 'privacy.html', '_headers', 'preview.png', 'apple-touch-icon.png', 'manifest.webmanifest', 'sitemap.xml', 'robots.txt']) expect(existsSync(join(dir, f)), `the build has ${f}`);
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
const hash = createHash('sha256').update(script).digest('base64');
const appCsp = [
  "default-src 'none'", `script-src 'sha256-${hash}'`, "style-src 'unsafe-inline'", 'font-src data:', "img-src data: 'self'",
  "manifest-src 'self'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-ancestors 'none'",
].join('; ');
expect(script && headersFor('/app')[cspHeader] === appCsp, "/app has the original strict CSP and app.html's script hash");
const robots = readFileSync(join(dir, 'robots.txt'), 'utf8');
const sitemap = readFileSync(join(dir, 'sitemap.xml'), 'utf8');
expect(!/^Disallow: \/app-redline\/\s*$/m.test(robots), 'robots.txt does not block crawlers from reading Redline noindex');
expect(!sitemap.includes('/app-redline'), 'sitemap.xml leaves Redline out');
for (const page of ['index.html', 'privacy.html']) {
  const html = readFileSync(join(dir, page), 'utf8');
  expect(!/<script/i.test(html), `${page} has no script`);
  expect(!html.includes('{{'), `${page} has every placeholder filled`);
}

const types = {
  '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml', '.txt': 'text/plain', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const asset = path.endsWith('/') ? path + 'index.html' : path;
  const file = resolve(dir, '.' + (path === '/app' || path === '/privacy' ? asset + '.html' : asset));
  if (!file.startsWith(dir + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { ...headersFor(path), 'Content-Type': types[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0, '127.0.0.1');
await new Promise((done, reject) => server.once('listening', done).once('error', reject));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchBrowser();

async function visit(path, viewport, check, init) {
  const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => !/^(data:|blob:)/.test(r.url()) && !r.url().startsWith(base) && problems.push(`requested ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP blocked ${e.blockedURI} (${e.violatedDirective})`)));
  if (init) await page.addInitScript(init);
  const response = await page.goto(base + path);
  await page.evaluate(() => document.fonts.ready);
  const where = `${path} at ${viewport.width}px`;
  expect(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${where} doesn't scroll sideways`);
  expect(response?.ok(), `${where} returns an HTTP success`);
  if (check) await check(page, where, response);
  expect(problems.length === 0, `${where} has no errors, CSP violations or outside requests: ${problems.join('; ')}`);
  await context.close();
}

for (const width of [1440, 390]) {
  await visit('/', { width, height: 900 }, async (page, where) => {
    expect((await page.locator('h1').textContent()).length > 0, `${where} has a headline`);
    expect(await page.locator(`.shot.${width < 600 ? 'phone' : 'desktop'}`).isVisible(), `${where} shows the screenshot for its width`);
    const redlineLink = page.getByRole('link', { name: 'Open Redline pre-alpha', exact: true });
    expect(redline ? await redlineLink.isVisible() && await redlineLink.getAttribute('href') === 'app-redline/' : await redlineLink.count() === 0,
      `${where} links to Redline only when it is built`);
  });
  await visit('/privacy', { width, height: 900 }, async (page, where) => {
    expect((await page.locator('main h2').count()) >= 4, `${where} shows the policy's sections`);
  });
}
await visit('/', { width: 1280, height: 800 }, async (page) => {
  await page.click('.hero .btn.primary');
  await page.waitForFunction(() => !!window.slopculator);
  expect(new URL(page.url()).pathname === '/app', `Open Slopculator goes to /app, not ${page.url()}`);
});
for (const width of [1280, 390]) {
  await visit('/app', { width, height: 800 }, async (page, where, response) => {
    expect(response.headers()[cspHeader] === appCsp && !response.headers()[robotsHeader], `${where} receives only the app's strict hashed CSP`);
    await page.waitForFunction(() => !!window.slopculator);
    // The bar reads "Slopculator | Untitled sheet": the logo link and the sheet's name beside it.
    const title = await page.locator('.sheet-title').isVisible() && (await page.locator('.sheet-title').textContent()) === 'Untitled sheet';
    // A phone's bar has room for the logo only; an unnamed sheet's title steps aside there.
    const phone = page.viewportSize().width <= 760;
    expect((phone ? !(await page.locator('.sheet-title').isVisible()) : title) && await page.locator('.brand-home').isVisible(), `${where}: the bar should read the logo link${phone ? '' : ', then Untitled sheet'}`);
    await page.click('.brand-home');
    await page.waitForURL(`${base}/`);
    expect(!(await page.locator('dialog[open]').count()), `${where}: the logo opened a dialog instead of going home`);
  });
}
await visit('/app#q=2*21', { width: 1280, height: 800 }, async (page) => {
  await page.waitForFunction(() => window.slopculator?.lines().some((l) => l.text === '2*21' && l.result === '42'));
});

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
process.exit(failed ? 1 : 0);
