import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
// With their extensions, as in the modules these import: Node loads this file and what it imports as written.
import { escapeHtml, PRIVACY_INTRO, privacyHtml } from './src/ui/privacy.ts';
import { applyGlassEdits, GLASS_EDITS, glassChunkPart } from './src/app/glass/edits.ts';
export { applyGlassEdits, GLASS_EDITS };

/**
 * Every manifest carries its own copy of the version, so a mismatch stops the build. A platform directory (src-tauri,
 * mobile) is compared only when it is in the checkout. iOS doesn't accept a prerelease suffix, so its two copies leave it off.
 */
function checkVersions(): void {
  const read = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
  const { version } = JSON.parse(read('./package.json')) as { version: string };
  const copies: Record<string, string | undefined> = {};
  const expected: Record<string, string> = {};
  if (existsSync(fileURLToPath(new URL('./src-tauri/tauri.conf.json', import.meta.url)))) {
    copies['src-tauri/tauri.conf.json'] = (JSON.parse(read('./src-tauri/tauri.conf.json')) as { version: string }).version;
    copies['src-tauri/Cargo.toml'] = /^version = "(.+)"$/m.exec(read('./src-tauri/Cargo.toml'))?.[1];
    expected['src-tauri/tauri.conf.json'] = expected['src-tauri/Cargo.toml'] = version;
  }
  if (existsSync(fileURLToPath(new URL('./mobile/package.json', import.meta.url)))) {
    copies['mobile/package.json'] = (JSON.parse(read('./mobile/package.json')) as { version: string }).version;
    copies['mobile/app.json'] = (JSON.parse(read('./mobile/app.json')) as { expo: { version: string } }).expo.version;
    expected['mobile/package.json'] = expected['mobile/app.json'] = version.split('-')[0];
  }
  const wrong = Object.keys(copies).filter((file) => copies[file] !== expected[file]);
  if (wrong.length) {
    throw new Error(`Version mismatch with package.json ${version}: ${wrong.map((file) => `${file} has ${copies[file]}, expected ${expected[file]}`).join('; ')}`);
  }
}
checkVersions();

/**
 * @fontsource lists a .woff fallback after every .woff2. Every browser and webview the app runs in loads the
 * .woff2, so the fallback is never fetched, but the single-file build would inline it anyway: about 500 KB.
 */
function woff2Only(): Plugin {
  return {
    name: 'woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@fontsource') || !id.endsWith('.css')) return null;
      return { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, ''), map: null };
    },
  };
}

/**
 * The stylesheets write backdrop-filter and then its -webkit- twin. The minifier (Lightning CSS) keeps only the later
 * of the pair, the prefixed one, which Chrome, Edge and Firefox don't read: a built copy blurred nothing outside Safari.
 * With the twin dropped here, the minifier writes the prefix back itself, ahead of the standard property.
 */
function standardBackdropFilter(): Plugin {
  return {
    name: 'standard-backdrop-filter',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (!id.split('?')[0].endsWith('.css') || !code.includes('-webkit-backdrop-filter')) return null;
      return { code: code.replace(/((?<![-\w])backdrop-filter:\s*([^;{}]+);\s*)-webkit-backdrop-filter:\s*\2;/g, '$1'), map: null };
    },
  };
}

/** Starts the glass worker as a classic script. Browsers refuse a module worker on a file:// page, and the app is also a download. */
function classicGlassWorker(): Plugin {
  let patched = false;
  return {
    name: 'classic-glass-worker',
    apply: 'build',
    transform(code, id) {
      if (!/@moerat[\\/]liquid-glass/.test(id) || !code.includes('new Worker(')) return null;
      const next = code.replace(/(new Worker\([^{}]*\{\s*)type: "module"/g, '$1type: "classic"')
        .replace('URL.revokeObjectURL(import.meta.url)', 'URL.revokeObjectURL(self.location.href)');
      patched = next.includes('type: "classic"') && !next.includes('import.meta.url)');
      return { code: next, map: null };
    },
    buildEnd(error) {
      if (!error && !patched) this.error('classic-glass-worker: @moerat/liquid-glass no longer starts its worker as expected');
    },
  };
}

/**
 * Lights the glass the app's way. @moerat/liquid-glass works out each pane's look in one function that takes no
 * overrides, so its answer goes through paneMaterial (src/app/glass/material.ts). Two constants live in its shader: the
 * grey shade it lays inside every edge, which goes, and the chosen side of a switch, which it darkens in Dark and greys in
 * Light, and which is lit instead. The version is pinned; if any of this moves, the build stops.
 */
const GLASS_LOOK = fileURLToPath(new URL('./src/app/glass/material.ts', import.meta.url));
const GLASS_HANDOVER = fileURLToPath(new URL('./src/app/glass/handover.ts', import.meta.url));
/**
 * Reads the static stylesheet out of @moerat/liquid-glass so Vite can inline it in <head> before React runs,
 * avoiding a synchronous style invalidation and full-document reflow during mount.
 */
export function extractLiquidGlassCss(rootDir = fileURLToPath(new URL('.', import.meta.url))): string {
  const chunksDir = resolve(rootDir, 'node_modules/@moerat/liquid-glass/dist/chunks');
  const file = readdirSync(chunksDir).find((name) => /^styles-[^.]+\.js$/.test(name));
  if (!file) throw new Error('app-glass: could not find @moerat/liquid-glass styles chunk');
  const src = readFileSync(resolve(chunksDir, file), 'utf8');
  const match = /var e = (\.\d+|\d+(?:\.\d+)?), t = "([^"]+)", n = "([^"]+)", r = "([^"]+)", i = "([^"]+)", a = "([^"]+)", o = "([^"]+)", s = "([^"]+)", c = `([\s\S]*?)`, l =/.exec(src);
  if (!match) throw new Error('app-glass: @moerat/liquid-glass styles chunk layout has changed');
  const vars: Record<string, string> = {
    e: String(Number(match[1])), t: match[2], n: match[3], r: match[4],
    i: match[5], a: match[6], o: match[7], s: match[8],
  };
  return match[9].replace(/\$\{([etnriaos])\}/g, (_, k: string) => vars[k]);
}

function appGlass(): Plugin {
  const done = new Set<RegExp>();
  let stylesCss: string | null = null;
  return {
    name: 'app-glass',
    enforce: 'pre',
    // Vite's dev server would bundle the package ahead of time, out of this plugin's reach.
    config: () => ({ optimizeDeps: { exclude: ['@moerat/liquid-glass'] } }),
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        stylesCss ??= extractLiquidGlassCss();
        return html.replace('</head>', `    <style data-lg-styles>${stylesCss}</style>\n  </head>`);
      },
    },
    transform(code, id) {
      const part = glassChunkPart(id);
      if (!part) return null;
      const { code: next, matched } = applyGlassEdits(part, code);
      for (const regex of matched) done.add(regex);
      if (next === code) return null;
      return { code: part === 'scene' ? `import { chosenPill, paneMaterial } from ${JSON.stringify(GLASS_LOOK)};\nimport { isCurrent, takeCssLook, whenOnScreen } from ${JSON.stringify(GLASS_HANDOVER)};\n${next}` : next, map: null };
    },
    buildEnd(error) {
      if (!error && done.size !== GLASS_EDITS.length) this.error(`app-glass: @moerat/liquid-glass has changed (${done.size}/${GLASS_EDITS.length} edits matched), so the app's glass look no longer applies`);
    },
  };
}

/** The headers every response of a hosted copy carries, from docs/hosting.md. The landing page runs no script; the app names its script by hash. */
function siteHeaders(hashes: { app: string }): string {
  const policy = (scriptSrc: string) => [
    "default-src 'none'", `script-src ${scriptSrc}`, "style-src 'unsafe-inline'", 'font-src data:', "img-src data: 'self'",
    "manifest-src 'self'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-ancestors 'none'",
  ].join('; ');
  const csp = policy(`'sha256-${hashes.app}'`);
  const off = ['accelerometer', 'autoplay', 'camera', 'display-capture', 'encrypted-media', 'fullscreen', 'geolocation', 'gyroscope', 'hid',
    'idle-detection', 'magnetometer', 'microphone', 'midi', 'payment', 'picture-in-picture', 'publickey-credentials-get', 'screen-wake-lock',
    'serial', 'usb', 'xr-spatial-tracking', 'clipboard-read'].map((f) => `${f}=()`);
  return [
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    `  Permissions-Policy: ${[...off, 'clipboard-write=(self)', 'web-share=(self)'].join(', ')}`,
    '  Strict-Transport-Security: max-age=63072000; includeSubDomains',
    '  Cross-Origin-Opener-Policy: same-origin',
    '  Cross-Origin-Resource-Policy: same-origin',
    '  X-Frame-Options: DENY',
    '',
    '/',
    '  ! Content-Security-Policy',
    `  Content-Security-Policy: ${policy("'none'")}`,
    '',
    '/app',
    '  ! Content-Security-Policy',
    `  Content-Security-Policy: ${csp}; worker-src 'self' blob:`,
    '',
    '/offline-worker.js',
    '  ! Content-Security-Policy',
    "  Content-Security-Policy: default-src 'none'; connect-src 'self'",
    '  Cache-Control: no-cache',
    '',
  ].join('\n');
}
const moduleScript = (html: string) => /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];

function redlineWebDir(): string | null {
  const configured = process.env.REDLINE_WEB_DIR;
  const dir = resolve(configured || 'redline-web');
  if (['index.html', 'app.wasm'].every((file) => statSync(resolve(dir, file), { throwIfNoEntry: false })?.isFile())) return dir;
  if (configured) throw new Error(`site-meta: REDLINE_WEB_DIR must contain index.html and app.wasm: ${dir}`);
  return null;
}

function redlineHeaders(html: string): string {
  const scripts = new Set(["'self'", "'wasm-unsafe-eval'"]);
  for (const [, attributes, source] of html.matchAll(/<script\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!source.trim() || /(?:^|\s)src\s*=/i.test(attributes)) continue;
    const hash = createHash('sha256').update(source.replace(/\r\n?/g, '\n')).digest('base64');
    scripts.add(`'sha256-${hash}'`);
  }
  const csp = [
    "default-src 'none'", `script-src ${[...scripts].join(' ')}`, "style-src 'self'", "font-src 'self' data:",
    "img-src 'self' data:", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-ancestors 'none'",
  ].join('; ');
  // Pages combines matching rules. Replace just the CSP and inherit the other security headers from /*.
  return `\n/app-redline/*\n  ! Content-Security-Policy\n  Content-Security-Policy: ${csp}\n  X-Robots-Tag: noindex, nofollow\n`;
}

function copyRedline(source: string, destination: string): string {
  let html = readFileSync(resolve(source, 'index.html'), 'utf8');
  const head = /<head\b[^>]*>/i;
  const robots = /<meta\b[^>]*\sname\s*=\s*(?:"robots"|'robots'|robots(?=[\s/>]))[^>]*>/gi;
  if (!head.test(html)) throw new Error('site-meta: Redline index.html needs a <head>');
  const robotsTag = '<meta name="robots" content="noindex, nofollow" />';
  html = robots.test(html) ? html.replace(robots, robotsTag) : html.replace(head, `$&\n  ${robotsTag}`);
  if (!/<link\b[^>]*\srel\s*=\s*(?:"(?:shortcut )?icon"|'(?:shortcut )?icon'|icon(?=[\s/>]))/i.test(html)) {
    html = html.replace(/<\/head\s*>/i, '  <link rel="icon" href="../apple-touch-icon.png" />\n$&');
  }
  const title = /(<title\b[^>]*>)([^<]*)(<\/title\s*>)/i;
  html = title.test(html)
    ? html.replace(title, (tag, open, text, close) => /\bpre-alpha\b/i.test(text) ? tag : `${open}${text.trim()} pre-alpha${close}`)
    : html.replace(head, '$&\n  <title>Redline pre-alpha</title>');

  cpSync(source, destination, {
    recursive: true,
    filter(file) {
      if (lstatSync(file).isSymbolicLink()) throw new Error(`site-meta: Redline bundle contains a symlink: ${file}`);
      return true;
    },
  });
  writeFileSync(resolve(destination, 'index.html'), html);
  return html;
}

/**
 * The fonts the website uses, inlined, since the content security policy only lets fonts come from data: URLs. A slow
 * device still paints once before it has decoded them, so each has a system font scaled to its width and height to stand
 * in, and the page doesn't move when the real one arrives. The scales are the ratio of the two fonts' widths over a
 * paragraph of the site's copy, and for 600 over the headlines, whose tight tracking makes them a little wider.
 */
function siteFonts(): string {
  const faces: [string, string, number][] = [['Schibsted Grotesk', 'schibsted-grotesk', 400], ['Schibsted Grotesk', 'schibsted-grotesk', 500], ['Schibsted Grotesk', 'schibsted-grotesk', 600], ['Geist Mono', 'geist-mono', 400]];
  const stand = (family: string, weight: number, local: string, scale: number, ascent: number, descent: number) =>
    `@font-face { font-family: '${family} Fallback'; font-weight: ${weight}; src: local('${local}'); size-adjust: ${scale}%; ascent-override: ${((ascent / scale) * 100).toFixed(2)}%; descent-override: ${((descent / scale) * 100).toFixed(2)}%; line-gap-override: 0%; }`;
  const fallbacks = [
    stand('Schibsted Grotesk', 400, 'Arial', 103.29, 97.7, 25.8), stand('Schibsted Grotesk', 500, 'Arial', 104.53, 97.7, 25.8),
    stand('Schibsted Grotesk', 600, 'Arial Bold', 101, 97.7, 25.8),
    stand('Geist Mono', 400, 'Courier New', 100, 100.5, 29.5),
  ];
  return fallbacks.concat(faces.map(([family, pkg, weight]) => {
    const data = readFileSync(resolve('node_modules/@fontsource', pkg, 'files', `${pkg}-latin-${weight}-normal.woff2`)).toString('base64');
    return `@font-face { font-family: '${family}'; font-weight: ${weight}; font-style: normal; font-display: swap; src: url(data:font/woff2;base64,${data}) format('woff2'); }`;
  })).join('\n');
}
/** Fills a page in site/ : each {{name}} becomes vars[name], and a name with no value stops the build. */
function sitePage(file: string, vars: Record<string, string>): string {
  return readFileSync(resolve('site', file), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!(name in vars)) throw new Error(`site-meta: site/${file} wants {{${name}}}`);
    return vars[name];
  });
}

/**
 * For a hosted copy: `SITE_URL=https://example.com/ npm run build` makes a website. The landing page (site/index.html)
 * becomes index.html, the app moves to app.html (served at /app), and the build adds /privacy, the social preview
 * image, a sitemap and a `_headers` file (Cloudflare's format) whose script hash matches this build's app.
 * Without SITE_URL the build stays the single app file that works from anywhere.
 */
function siteMeta(): Plugin {
  const raw = process.env.SITE_URL;
  const site = raw ? new URL(raw.endsWith('/') ? raw : `${raw}/`).href : null;
  let outDir = 'dist';
  let redline: string | null = null;
  return {
    name: 'site-meta',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      if (config.command !== 'build') return;
      const productionPages = process.env.CF_PAGES === '1' && process.env.CF_PAGES_BRANCH === 'release';
      if (site) redline = redlineWebDir();
      if (productionPages && (!site || !redline)) {
        throw new Error('site-meta: the Pages release build needs SITE_URL and a Redline web bundle in REDLINE_WEB_DIR or redline-web/');
      }
    },
    transformIndexHtml(html) {
      if (!site) return html;
      return html.replace('</head>', `    <link rel="canonical" href="${site}app" />\n    <link rel="manifest" href="./manifest.webmanifest" />\n    <link rel="apple-touch-icon" href="./apple-touch-icon.png" />\n    <meta name="slopculator-home" content="./" />\n    <meta property="og:url" content="${site}app" />\n    <meta property="og:image" content="${site}preview.png" />\n  </head>`);
    },
    generateBundle() {
      if (!site) return;
      this.emitFile({ type: 'asset', fileName: 'preview.png', source: readFileSync(resolve('docs/images/modern.png')) });
      this.emitFile({ type: 'asset', fileName: 'apple-touch-icon.png', source: readFileSync(resolve('assets/icon.png')) });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify({
          name: 'Slopculator',
          short_name: 'Slopculator',
          description: 'Free, open-source graphing calculator in your browser. Works offline.',
          start_url: '/app',
          scope: '/',
          display: 'standalone',
          background_color: '#000000',
          theme_color: '#000000',
          icons: [{ src: '/apple-touch-icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }],
        }, null, 2) + '\n',
      });
      for (const fileName of ['app-desktop.webp', 'app-phone.webp']) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(resolve('site', fileName)) });
      }
      const urls = [site, `${site}app`, `${site}privacy`].map((u) => `<url><loc>${u}</loc></url>`).join('');
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n` });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nSitemap: ${site}sitemap.xml\n` });
    },
    // After the single-file plugin has inlined the script, so the hash is of what the app actually runs.
    closeBundle() {
      if (!site) return;
      const app = readFileSync(resolve(outDir, 'index.html'), 'utf8');
      const script = moduleScript(app);
      if (script === undefined) throw new Error('site-meta: no module script in index.html to hash');
      const scopedHeaders = redline ? redlineHeaders(copyRedline(redline, resolve(outDir, 'app-redline'))) : '';
      const sha256 = (source: string) => createHash('sha256').update(source).digest('base64');
      const revision = createHash('sha256').update(app).digest('hex');
      writeFileSync(resolve(outDir, 'offline-worker.js'), readFileSync(resolve('site/offline-worker.js'), 'utf8').replace('__APP_REVISION__', revision));
      writeFileSync(resolve(outDir, '_headers'), siteHeaders({ app: sha256(script) }) + scopedHeaders);
      renameSync(resolve(outDir, 'index.html'), resolve(outDir, 'app.html'));
      const icon = /<link rel="icon"[^>]*>/.exec(readFileSync(resolve('index.html'), 'utf8'))?.[0] ?? '';
      const shared = { icon, logo: /href="([^"]*)"/.exec(icon)?.[1] ?? '', fonts: siteFonts(), css: readFileSync(resolve('site/site.css'), 'utf8') };
      const version = (JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }).version;
      writeFileSync(resolve(outDir, 'index.html'), sitePage('index.html', {
        ...shared,
        head: `<link rel="canonical" href="${site}" />\n    <link rel="manifest" href="./manifest.webmanifest" />\n    <link rel="apple-touch-icon" href="./apple-touch-icon.png" />\n    <meta property="og:url" content="${site}" />\n    <meta property="og:image" content="${site}preview.png" />`,
        version: `v${version}`,
        redlineLink: redline
          ? '<a href="app-redline/">Open Redline pre-alpha</a>'
          : '',
      }));
      writeFileSync(resolve(outDir, 'privacy.html'), sitePage('privacy.html', {
        ...shared,
        head: `<link rel="canonical" href="${site}privacy" />`,
        intro: escapeHtml(PRIVACY_INTRO),
        policy: privacyHtml(),
      }));
    },
  };
}

/**
 * HTML5 parsers replace raw NUL bytes (0x00) with U+FFFD, changing an inlined <script>'s text
 * and breaking strict SHA-256 CSP hashes. Fail the build if minified HTML embeds a literal NUL.
 */
function noNulInHtml(): Plugin {
  let outDir = 'dist';
  return {
    name: 'no-nul-in-html',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const htmlPath = resolve(outDir, 'index.html');
      if (existsSync(htmlPath) && readFileSync(htmlPath).includes(0)) {
        throw new Error('no-nul-in-html: built index.html contains a raw NUL (0x00) byte, which breaks inline script SHA-256 CSP hashes');
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), standardBackdropFilter(), appGlass(), classicGlassWorker(), woff2Only(), noNulInHtml(), siteMeta(), viteSingleFile()],
  // The single-file build has no external modules for the preload polyfill to fetch.
  build: { assetsInlineLimit: 100_000_000, modulePreload: false },
});
