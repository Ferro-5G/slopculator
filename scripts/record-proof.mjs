#!/usr/bin/env node
// Records a real-browser proof video of the built web app (dist/index.html) for pull requests.
// Fails if any pageerror, console.error, failed request, or scenario assertion fails during recording.
//
// Examples:
//   npm run proof -- --preset desktop
//   npm run proof -- --preset phone
//   npm run proof -- --preset all
//   npm run proof -- --scenario .shots/my-pr-proof.mjs --name my-fix
//   npm run proof -- --seed "a = 2" --type "y = a sin(x)" --press Enter --name wave
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exposeKeys, launchBrowser, openApp } from './lib/app.mjs';
import { takeTurn } from './lib/turn.mjs';

const HELP = `Usage: node scripts/record-proof.mjs [options]

Records a crisp real-browser proof video of dist/index.html into .shots/proof/
and converts it to a GitHub-ready H.264 .mp4 when ffmpeg is available.

Modes (pick one):
  --preset <name>       Built-in tour: desktop | phone | all (default: desktop)
  --scenario <file>     Run a custom ESM scenario exporting default async function (ctx)
  --type / --press / --click  Quick inline flow (repeatable, runs in order)

Options:
  --name <slug>         Output base name inside --out (default: preset or scenario stem)
  --out <dir>           Output directory (default: .shots/proof)
  --phone               390x844 mobile viewport with touch enabled
  --size <WxH>          Explicit viewport & video size (e.g. 1280x800)
  --dark                Start in dark color scheme (default for presets)
  --light               Start in light color scheme
  --seed <line>         Seed a sheet line before recording steps (repeatable)
  --no-cursor           Hide the synthetic cursor / click ring overlay
  --no-captions         Hide step caption pills
  --keep-webm           Keep raw .webm next to transcoded .mp4
  --fast                Scale down synthetic typing/pause delays for quick agent checks
  --allow-errors        Do not fail on pageerror / console.error (debugging only)
  --help, -h            Show this help`;

function parseArgs(argv) {
  const opts = {
    preset: null,
    scenario: null,
    name: null,
    out: '.shots/proof',
    phone: false,
    size: null,
    colorScheme: null,
    seeds: [],
    steps: [],
    cursor: true,
    captions: true,
    keepWebm: false,
    fast: false,
    allowErrors: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preset') opts.preset = argv[++i] ?? '';
    else if (a === '--scenario') opts.scenario = argv[++i] ?? '';
    else if (a === '--name') opts.name = argv[++i] ?? '';
    else if (a === '--out') opts.out = argv[++i] ?? '.shots/proof';
    else if (a === '--phone') opts.phone = true;
    else if (a === '--size') opts.size = argv[++i] ?? '';
    else if (a === '--dark') opts.colorScheme = 'dark';
    else if (a === '--light') opts.colorScheme = 'light';
    else if (a === '--seed') opts.seeds.push(argv[++i] ?? '');
    else if (a === '--type') opts.steps.push({ op: 'type', value: argv[++i] ?? '' });
    else if (a === '--press') opts.steps.push({ op: 'press', value: argv[++i] ?? '' });
    else if (a === '--click') opts.steps.push({ op: 'click', value: argv[++i] ?? '' });
    else if (a === '--pause') opts.steps.push({ op: 'pause', value: Number(argv[++i] ?? 500) });
    else if (a === '--caption') opts.steps.push({ op: 'caption', value: argv[++i] ?? '' });
    else if (a === '--no-cursor') opts.cursor = false;
    else if (a === '--no-captions') opts.captions = false;
    else if (a === '--keep-webm') opts.keepWebm = true;
    else if (a === '--fast') opts.fast = true;
    else if (a === '--allow-errors') opts.allowErrors = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

/** An argument as a shell would need it typed, so the printed command can be pasted back. */
function quoteArg(arg) {
  return /^[\w./:=-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

function parseSize(spec, phone) {
  if (!spec) return phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const m = /^(\d+)x(\d+)$/i.exec(spec.trim());
  if (!m) throw new Error(`Invalid --size "${spec}". Use WxH, e.g. 1440x900.`);
  // H.264 yuv420p requires even dimensions.
  const width = Math.max(320, Number(m[1]) & ~1);
  const height = Math.max(320, Number(m[2]) & ~1);
  return { width, height };
}

function gitMeta() {
  const run = (args) => {
    try {
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  };
  return {
    branch: run(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
    commit: run(['rev-parse', '--short', 'HEAD']) || 'unknown',
    dirty: run(['status', '--porcelain']).length > 0,
  };
}

function hasFfmpeg() {
  const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  return res.status === 0;
}

function transcodeMp4(webmPath, mp4Path, trimStartSec = 0) {
  const args = ['-y'];
  if (trimStartSec > 0.25) {
    args.push('-ss', trimStartSec.toFixed(2));
  }
  args.push(
    '-i', webmPath,
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v', 'libx264',
    '-preset', process.env.PROOF_FFMPEG_PRESET || 'veryfast',
    '-threads', '0',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-an',
    mp4Path,
  );
  const res = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`ffmpeg transcode failed: ${res.stderr || res.stdout || `exit ${res.status}`}`);
  }
}

function probeDuration(videoPath) {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) return null;
  const n = Number(res.stdout.trim());
  return Number.isFinite(n) ? Number(n.toFixed(1)) : null;
}

/**
 * Installs a lightweight pointer indicator and step-caption pill.
 * Both nodes carry data-lg-ignore="" so @moerat/liquid-glass never refracts or samples them.
 */
async function installOverlay(page, { cursor, captions, phone }) {
  await page.evaluate(({ showCursor, showCaptions, isPhone }) => {
    const style = document.createElement('style');
    style.setAttribute('data-proof-overlay', '');
    style.textContent = `
      [data-proof-cursor] {
        position: fixed;
        top: 0; left: 0;
        width: ${isPhone ? 28 : 22}px;
        height: ${isPhone ? 28 : 22}px;
        margin: ${isPhone ? -14 : -11}px 0 0 ${isPhone ? -14 : -11}px;
        border-radius: 999px;
        border: 2px solid rgba(255, 255, 255, 0.92);
        background: rgba(94, 158, 255, 0.28);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(0, 0, 0, 0.35);
        pointer-events: none;
        z-index: 2147483646;
        opacity: 0;
        transform: translate3d(-100px, -100px, 0) scale(1);
        transition: opacity 140ms ease, transform 90ms ease, background-color 90ms ease;
      }
      [data-proof-cursor][data-visible="1"] { opacity: 1; }
      [data-proof-cursor][data-down="1"] {
        background: rgba(94, 158, 255, 0.56);
        transform: translate3d(var(--px, -100px), var(--py, -100px), 0) scale(0.76);
      }
      [data-proof-caption] {
        position: fixed;
        left: 50%;
        ${isPhone ? 'top: 52px;' : 'top: 14px;'}
        transform: translateX(-50%);
        max-width: min(92vw, 680px);
        padding: 6px 14px;
        border-radius: 999px;
        background: rgba(12, 16, 24, 0.84);
        color: #f4f7fb;
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 6px 22px rgba(0, 0, 0, 0.36);
        font: 600 ${isPhone ? 12 : 13}px/1.3 system-ui, -apple-system, sans-serif;
        letter-spacing: 0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        pointer-events: none;
        z-index: 2147483647;
        opacity: 0;
        transition: opacity 160ms ease;
      }
      [data-proof-caption][data-visible="1"] { opacity: 1; }
    `;
    document.head.appendChild(style);

    if (showCursor) {
      const dot = document.createElement('div');
      dot.setAttribute('data-proof-cursor', '');
      dot.setAttribute('data-lg-ignore', '');
      dot.setAttribute('aria-hidden', 'true');
      document.body.appendChild(dot);

      const move = (x, y) => {
        dot.style.setProperty('--px', `${x}px`);
        dot.style.setProperty('--py', `${y}px`);
        if (dot.getAttribute('data-down') !== '1') {
          dot.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1)`;
        }
        dot.setAttribute('data-visible', '1');
      };
      const down = (e) => {
        move(e.clientX, e.clientY);
        dot.setAttribute('data-down', '1');
      };
      const up = (e) => {
        dot.removeAttribute('data-down');
        move(e.clientX, e.clientY);
      };
      window.addEventListener('pointermove', (e) => move(e.clientX, e.clientY), true);
      window.addEventListener('pointerdown', down, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('mousedown', down, true);
      window.addEventListener('mouseup', up, true);
    }

    if (showCaptions) {
      const pill = document.createElement('div');
      pill.setAttribute('data-proof-caption', '');
      pill.setAttribute('data-lg-ignore', '');
      pill.setAttribute('aria-hidden', 'true');
      document.body.appendChild(pill);
    }
  }, { showCursor: cursor, showCaptions: captions, isPhone: phone });
}

function createContext(page, { phone, fast = false }) {
  const steps = [];
  const assertions = [];
  const pace = fast ? 0.6 : 1;
  const delayMs = (ms) => Math.max(0, Math.round(ms * pace));
  const stepN = (n) => Math.max(5, Math.round(n * pace));
  let pointer = { x: phone ? 195 : 720, y: phone ? 420 : 450 };

  const resolveLocator = (target) => (typeof target === 'string' ? page.locator(target) : target);

  async function centerOf(target) {
    const loc = resolveLocator(target).first();
    await loc.waitFor({ state: 'visible' });
    const box = await loc.boundingBox();
    if (!box) throw new Error('Target element has no visible bounding box');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
  }

  async function moveTo(x, y, stepCount = 12) {
    await page.mouse.move(x, y, { steps: stepN(stepCount) });
    pointer = { x, y };
  }

  return {
    page,
    phone,
    steps,
    assertions,
    async caption(text) {
      steps.push(text);
      await page.evaluate((msg) => {
        const pill = document.querySelector('[data-proof-caption]');
        if (!pill) return;
        if (!msg) {
          pill.removeAttribute('data-visible');
          pill.textContent = '';
          return;
        }
        pill.textContent = msg;
        pill.setAttribute('data-visible', '1');
      }, text ?? '');
    },
    async pause(ms = 400) {
      await page.waitForTimeout(delayMs(ms));
    },
    async type(text, delay = 55) {
      await page.keyboard.type(text, { delay: delayMs(delay) });
    },
    async press(key, pauseAfter = 220) {
      await page.keyboard.press(key);
      if (pauseAfter > 0) await page.waitForTimeout(delayMs(pauseAfter));
    },
    async hover(target, pauseAfter = 320) {
      const pt = await centerOf(target);
      await moveTo(pt.x, pt.y, 14);
      if (pauseAfter > 0) await page.waitForTimeout(delayMs(pauseAfter));
      return pt;
    },
    async click(target, pauseAfter = 320) {
      const pt = await centerOf(target);
      await moveTo(pt.x, pt.y, 12);
      await page.mouse.down();
      await page.waitForTimeout(delayMs(75));
      await page.mouse.up();
      if (pauseAfter > 0) await page.waitForTimeout(delayMs(pauseAfter));
      return pt;
    },
    async drag(from, to, stepCount = 24, pauseAfter = 260) {
      await moveTo(from.x, from.y, 10);
      await page.mouse.down();
      await page.waitForTimeout(delayMs(90));
      await page.mouse.move(to.x, to.y, { steps: stepN(stepCount) });
      pointer = { x: to.x, y: to.y };
      await page.waitForTimeout(delayMs(90));
      await page.mouse.up();
      if (pauseAfter > 0) await page.waitForTimeout(delayMs(pauseAfter));
    },
    async dragSlider(target, fractions = [0.82, 0.22, 0.62]) {
      const loc = resolveLocator(target).first();
      await loc.waitFor({ state: 'visible' });
      const geom = await loc.evaluate((el) => {
        const track = el.closest('[data-lg-slider]') ?? el.closest('[role="group"]') ?? el;
        const thumb = track.querySelector('[data-lg-slider-thumb]') ?? el;
        const tr = track.getBoundingClientRect();
        const th = thumb.getBoundingClientRect();
        return {
          track: { x: tr.x, y: tr.y, width: tr.width, height: tr.height },
          thumb: { x: th.x + th.width / 2, y: th.y + th.height / 2 },
        };
      });
      const y = geom.track.y + geom.track.height / 2;
      const pad = Math.min(16, geom.track.width * 0.08);
      const xAt = (f) => geom.track.x + pad + Math.max(0, Math.min(1, f)) * Math.max(1, geom.track.width - pad * 2);
      await moveTo(geom.thumb.x, y, 12);
      await page.mouse.down();
      await page.waitForTimeout(delayMs(160));
      for (const f of fractions) {
        const destX = xAt(f);
        await page.mouse.move(destX, y, { steps: stepN(24) });
        pointer = { x: destX, y };
        await page.waitForTimeout(delayMs(180));
      }
      await page.mouse.up();
      await page.waitForTimeout(delayMs(320));
    },
    async composer() {
      const input = page.locator('input[aria-label="Math expression"]');
      await input.waitFor({ state: 'visible' });
      return input;
    },
    async enter(expr, delay = 52) {
      const input = await this.composer();
      await this.click(input, 120);
      await this.type(expr, delay);
      await this.press('Enter', 320);
    },
    assert(condition, label) {
      if (!condition) throw new Error(`Proof assertion failed: ${label}`);
      assertions.push(label);
    },
    getPointer() {
      return { ...pointer };
    },
  };
}

/**
 * Built-in Desktop Liquid Glass proof tour:
 * Proves lit composer (no blue flood + clean 1->2 row growth), autocomplete contrast,
 * GlassSlider magnifying droplet & live wave updates, wired cards + Working Steps,
 * Modes GlassSwitch / GlassSegmented & Light/Dark/High Contrast, and 3D Graph tabs + orbit.
 */
async function desktopPreset(ctx) {
  const { page } = ctx;
  const input = await ctx.composer();

  await ctx.caption('1. Desktop lit composer — typing "r" (no blue flood, clean 1→2 row growth)');
  await ctx.click(page.getByRole('radio', { name: 'Rad', exact: true }), 260);
  await ctx.click(input, 160);
  await ctx.type('r', 90);
  await ctx.pause(650);
  const noBlueFlood = await page.evaluate(() => {
    const bloom = document.querySelector('.ph-aurora-bloom');
    return bloom?.hasAttribute('data-lg-ignore') ?? false;
  });
  ctx.assert(noBlueFlood, 'aurora overlays carry data-lg-ignore so WebGL never refracts unmasked fill');

  await ctx.type(' = 5', 75);
  await ctx.press('Enter', 380);

  await ctx.caption('2. Autocomplete + live 2D graph behind Liquid Glass cards');
  await ctx.type('y = r si', 75);
  await ctx.pause(550);
  await ctx.click(page.getByRole('option', { name: /^sin\(/ }), 260);
  await ctx.type('x', 85);
  await ctx.press('Enter', 520);
  await ctx.enter('y = 3 cos(x / 2)', 55);
  await ctx.enter('2 * r + 3', 65);
  await ctx.pause(220);
  const sheetInfo = await page.evaluate(() => ({
    lines: window.slopculator.lines().map((l) => ({ text: l.text, result: l.result, error: l.error })),
    hasGraphCanvas: !!document.querySelector('[aria-label="2D Graph"] canvas'),
    pngLength: window.slopculator.graph.png()?.length ?? 0,
  }));
  ctx.assert(
    sheetInfo.lines.length === 4 && sheetInfo.lines.every((l) => !l.error),
    `sheet has 4 valid lines with 0 errors (${JSON.stringify(sheetInfo.lines)})`,
  );
  ctx.assert(
    sheetInfo.hasGraphCanvas && sheetInfo.pngLength > 2000,
    '2D graph is plotted live behind floating Liquid Glass cards',
  );

  await ctx.caption('3. Liquid Glass slider — drag to lift droplet lens & deform wave live');
  const slider = page.getByRole('slider', { name: 'Value for r' });
  const beforeR = await slider.getAttribute('aria-valuenow');
  await ctx.dragSlider(slider, [0.88, 0.18, 0.64]);
  const afterR = await slider.getAttribute('aria-valuenow');
  ctx.assert(beforeR !== afterR, `GlassSlider updated r live (${beforeR} → ${afterR})`);

  await ctx.caption('4. Card hover pills, Working Steps & native GlassContextMenu + Toast');
  const stepCard = page.locator('[data-row-id]').nth(3);
  await ctx.hover(stepCard, 360);
  await ctx.click(stepCard.getByRole('button', { name: 'Toggle steps' }), 700);
  await ctx.click(stepCard.getByRole('button', { name: 'Toggle steps' }), 260);
  await stepCard.locator('.row-main').click({ button: 'right' });
  await ctx.pause(550);
  await ctx.click(page.getByRole('menuitem', { name: 'Duplicate' }), 550);
  await ctx.click(page.locator('[data-toast] button', { hasText: 'Undo' }), 350);

  await ctx.caption('5. Modes & Appearance — GlassSwitch, GlassSegmented, Light & High Contrast');
  await ctx.click(page.getByRole('button', { name: 'Modes' }), 480);
  const dialog = page.getByRole('dialog');
  await ctx.click(dialog.getByRole('radio', { name: 'Light' }), 650);
  const hcSwitch = dialog.getByRole('switch', { name: 'High Contrast' });
  await hcSwitch.scrollIntoViewIfNeeded();
  await ctx.pause(220);
  await ctx.click(hcSwitch, 700);
  await ctx.click(hcSwitch, 500);
  await ctx.click(dialog.getByRole('radio', { name: 'Dark' }), 550);
  await ctx.press('Escape', 350);

  await ctx.caption('6. 3D Graph — GlassSegmented tabs & interactive WebGL orbit');
  await ctx.click(page.getByRole('button', { name: 'Sheet actions' }), 360);
  await ctx.click(page.getByRole('menuitem', { name: '3D Graph' }), 750);
  const modal3d = page.getByRole('dialog');
  const canvas3d = modal3d.locator('canvas').first();
  const box3d = await canvas3d.boundingBox();
  if (box3d) {
    await ctx.drag(
      { x: box3d.x + box3d.width * 0.42, y: box3d.y + box3d.height * 0.5 },
      { x: box3d.x + box3d.width * 0.66, y: box3d.y + box3d.height * 0.38 },
      24,
      450,
    );
  }
  await ctx.click(modal3d.getByRole('tab', { name: 'Ranges' }), 550);
  await ctx.click(modal3d.getByRole('tab', { name: 'Plots' }), 420);
  await ctx.press('Escape', 350);

  await ctx.caption('Verified — Desktop Liquid Glass UI');
  await ctx.pause(650);
}

/**
 * Built-in Phone Liquid Glass proof tour:
 * Proves lit aurora composer on phone, wired indented card + unclipped .ph-actions Delete pill,
 * GlassSlider drag on touch viewport, Modes bottom sheet with GlassSwitch & Light/Dark,
 * and full-screen graph block open/close.
 */
async function phonePreset(ctx) {
  const { page } = ctx;
  const input = await ctx.composer();

  await ctx.caption('1. Phone lit composer & wired cards');
  await ctx.click(page.getByRole('radio', { name: 'Rad', exact: true }), 240);
  await ctx.click(input, 160);
  await ctx.type('a = 3', 80);
  await ctx.press('Enter', 320);
  await ctx.type('a^2 + 1', 80);
  await ctx.press('Enter', 320);
  await ctx.type('y = a sin(x)', 75);
  await ctx.press('Enter', 520);

  await ctx.caption('2. Indented card — full action strip (Edit … Delete unclipped)');
  const dependent = page.locator('.ph-block[data-kind="line"]').first();
  await dependent.scrollIntoViewIfNeeded();
  await ctx.click(dependent, 1050);
  const deleteFits = await page.evaluate(() => {
    const del = [...document.querySelectorAll('.ph-actions button')].find((b) => b.textContent?.trim() === 'Delete');
    if (!del) return false;
    const r = del.getBoundingClientRect();
    return r.width > 20 && r.left >= 0 && r.right <= window.innerWidth + 1;
  });
  ctx.assert(deleteFits, 'Delete button on indented phone card fits inside 390px viewport');
  await ctx.click(dependent, 300);

  await ctx.caption('3. Touch GlassSlider drag — live wave & dependent card update');
  const slider = page.getByRole('slider', { name: 'Value for a' });
  await slider.scrollIntoViewIfNeeded();
  const beforeA = await slider.getAttribute('aria-valuenow');
  await ctx.dragSlider(slider, [0.84, 0.24, 0.58]);
  const afterA = await slider.getAttribute('aria-valuenow');
  ctx.assert(beforeA !== afterA, `Phone GlassSlider updated a live (${beforeA} → ${afterA})`);

  await ctx.caption('4. Modes bottom sheet — GlassSwitch & Light/Dark');
  await ctx.click(page.getByRole('button', { name: 'Modes' }), 520);
  const sheet = page.getByRole('dialog');
  await ctx.click(sheet.getByRole('radio', { name: 'Light' }), 750);
  await ctx.click(sheet.getByRole('radio', { name: 'Dark' }), 600);
  await ctx.press('Escape', 350);

  await ctx.caption('5. Full-screen graph block & Done');
  const openGraph = page.getByRole('button', { name: 'Open graph' });
  await openGraph.scrollIntoViewIfNeeded();
  await ctx.click(openGraph, 850);
  await ctx.click(page.getByRole('button', { name: 'Done', exact: true }), 500);

  await ctx.caption('Verified — Phone Liquid Glass UI');
  await ctx.pause(650);
}

async function inlineScenario(ctx, steps) {
  for (const step of steps) {
    if (step.op === 'caption') await ctx.caption(step.value);
    else if (step.op === 'pause') await ctx.pause(step.value);
    else if (step.op === 'type') await ctx.type(step.value);
    else if (step.op === 'press') await ctx.press(step.value);
    else if (step.op === 'click') {
      const byRole = ctx.page.getByRole('button', { name: step.value }).or(ctx.page.getByRole('menuitem', { name: step.value }));
      const target = (await byRole.count()) > 0 ? byRole.first() : ctx.page.getByText(step.value).first();
      await ctx.click(target);
    }
  }
  await ctx.pause(500);
}

async function runRecording({
  browser,
  tempDirs,
  name,
  outDir,
  phone,
  size,
  colorScheme,
  seeds,
  cursor,
  captions,
  keepWebm,
  fast,
  allowErrors,
  runner,
  commandHint,
}) {
  const distPath = resolve('dist/index.html');
  if (!existsSync(distPath)) {
    throw new Error(`Missing ${distPath}. Run "npm run build" first.`);
  }

  mkdirSync(outDir, { recursive: true });
  const rawDir = resolve(outDir, `.tmp-${name}-${process.pid}`);
  rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });
  // What an earlier run left under this name would pass for this one's result if it fails.
  for (const ext of ['webm', 'mp4', 'json']) rmSync(resolve(outDir, `${name}.${ext}`), { force: true });

  const ownBrowser = !browser;
  const activeBrowser = browser ?? await launchBrowser();
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  let context = null;
  let ctx = null;
  let videoPath = null;
  let trimStartSec = 0;

  try {
    context = await activeBrowser.newContext({
      viewport: size,
      isMobile: phone,
      hasTouch: phone,
      colorScheme,
      recordVideo: { dir: rawDir, size },
    });
    await exposeKeys(context);
    const page = await context.newPage();
    const videoStartMs = Date.now();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('requestfailed', (req) => {
      failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
    });

    await openApp(page);
    await page.evaluate((scheme) => {
      window.slopculator.setSettings({ theme: scheme === 'dark' ? 'ink' : 'light' });
    }, colorScheme);
    if (seeds.length > 0) {
      await page.evaluate((lines) => window.slopculator.setLines(lines), seeds);
    }
    await installOverlay(page, { cursor, captions, phone });
    await page.waitForTimeout(fast ? 100 : 250);
    trimStartSec = Math.max(0, (Date.now() - videoStartMs) / 1000 - 0.15);

    ctx = createContext(page, { phone, fast });
    await runner(ctx);

    const video = page.video();
    await context.close();
    context = null;
    videoPath = await video.path();
  } catch (err) {
    for (const [what, list] of [['Page error', pageErrors], ['Console error', consoleErrors], ['Request failed', failedRequests]]) {
      for (const text of list) console.error(`${what}: ${text}`);
    }
    throw err;
  } finally {
    if (context) await context.close().catch(() => {});
    if (ownBrowser) await activeBrowser.close();
    if (!videoPath) {
      if (tempDirs) tempDirs.push(rawDir);
      else rmSync(rawDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }

  const webmDest = resolve(outDir, `${name}.webm`);
  const mp4Dest = resolve(outDir, `${name}.mp4`);
  copyFileSync(videoPath, webmDest);
  if (tempDirs) tempDirs.push(rawDir);
  else rmSync(rawDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

  let finalPath = webmDest;
  let format = 'webm';
  if (hasFfmpeg()) {
    transcodeMp4(webmDest, mp4Dest, trimStartSec);
    finalPath = mp4Dest;
    format = 'mp4';
    if (!keepWebm) rmSync(webmDest, { force: true });
  }

  const sizeBytes = statSync(finalPath).size;
  const durationSec = probeDuration(finalPath);
  const git = gitMeta();
  const summary = {
    name,
    file: finalPath,
    relativeFile: relative(process.cwd(), finalPath).replaceAll('\\', '/'),
    format,
    sizeKB: Math.round(sizeBytes / 1024),
    durationSec,
    viewport: `${size.width}x${size.height}`,
    device: phone ? 'phone' : 'desktop',
    colorScheme,
    git,
    command: commandHint,
    steps: ctx?.steps ?? [],
    assertions: ctx?.assertions ?? [],
    errors: {
      pageErrors,
      consoleErrors,
      failedRequests,
    },
    recordedAt: new Date().toISOString(),
  };

  const metaPath = resolve(outDir, `${name}.json`);
  writeFileSync(metaPath, `${JSON.stringify(summary, null, 2)}\n`);

  const totalErrors = pageErrors.length + consoleErrors.length + failedRequests.length;
  if (totalErrors > 0 && !allowErrors) {
    console.error(`Proof recording "${name}" hit ${totalErrors} runtime error(s):`);
    for (const e of [...pageErrors, ...consoleErrors, ...failedRequests]) console.error(`  - ${e}`);
    console.error(`Inspect video at: ${finalPath}`);
    process.exitCode = 1;
  }

  return summary;
}

function formatPrSnippet(results) {
  const lines = ['### Visual / Interactive Proof', ''];
  for (const r of results) {
    const dur = r.durationSec != null ? `${r.durationSec}s, ` : '';
    const errTotal = r.errors.pageErrors.length + r.errors.consoleErrors.length + r.errors.failedRequests.length;
    lines.push(`- **${r.name}** (\`${r.viewport}\`, ${r.device}, ${r.colorScheme}, ${dur}${r.sizeKB} KB, ${errTotal} runtime errors)`);
    lines.push(`  - File: \`${r.relativeFile}\` (drag into PR description or comment)`);
    lines.push(`  - Repro: \`${r.command}\``);
    if (r.assertions.length > 0) {
      lines.push(`  - Verified: ${r.assertions.join('; ')}`);
    }
  }
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const outDir = resolve(opts.out);
  const runs = [];

  if (opts.scenario) {
    const scenarioPath = resolve(opts.scenario);
    if (!existsSync(scenarioPath)) throw new Error(`Scenario file not found: ${scenarioPath}`);
    const mod = await import(pathToFileURL(scenarioPath).href);
    const fn = mod.default ?? mod.run;
    if (typeof fn !== 'function') {
      throw new Error(`${opts.scenario} must export default async function (ctx)`);
    }
    const stem = opts.name || opts.scenario.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
    const phone = mod.phone ?? opts.phone;
    const size = parseSize(opts.size ?? mod.size ?? null, phone);
    const colorScheme = opts.colorScheme ?? mod.colorScheme ?? 'dark';
    runs.push({
      name: stem,
      phone,
      size,
      colorScheme,
      runner: fn,
      commandHint: `npm run proof -- --scenario ${opts.scenario}`,
    });
  } else if (opts.steps.length > 0) {
    const size = parseSize(opts.size, opts.phone);
    const colorScheme = opts.colorScheme ?? 'dark';
    runs.push({
      name: opts.name || (opts.phone ? 'phone-proof' : 'desktop-proof'),
      phone: opts.phone,
      size,
      colorScheme,
      runner: (ctx) => inlineScenario(ctx, opts.steps),
      commandHint: `npm run proof -- ${process.argv.slice(2).map(quoteArg).join(' ')}`,
    });
  } else {
    const preset = opts.preset ?? 'desktop';
    const colorScheme = opts.colorScheme ?? 'dark';
    if (preset === 'desktop' || preset === 'all') {
      runs.push({
        name: opts.name && preset !== 'all' ? opts.name : 'proof-desktop',
        phone: false,
        size: parseSize(opts.size, false),
        colorScheme,
        runner: desktopPreset,
        commandHint: 'npm run proof -- --preset desktop',
      });
    }
    if (preset === 'phone' || preset === 'all') {
      runs.push({
        name: opts.name && preset !== 'all' ? opts.name : 'proof-phone',
        phone: true,
        size: parseSize(opts.size, true),
        colorScheme,
        runner: phonePreset,
        commandHint: 'npm run proof -- --preset phone',
      });
    }
    if (runs.length === 0) {
      throw new Error(`Unknown --preset "${preset}". Use desktop, phone, or all.`);
    }
  }

  await takeTurn('the proof recorder');
  const browser = await launchBrowser();
  const tempDirs = [];
  let results;
  try {
    results = await Promise.all(runs.map((r) => runRecording({
      ...r,
      browser,
      tempDirs,
      outDir,
      seeds: opts.seeds,
      cursor: opts.cursor,
      captions: opts.captions,
      keepWebm: opts.keepWebm,
      fast: opts.fast,
      allowErrors: opts.allowErrors,
    })));
  } finally {
    await browser.close();
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
  for (const res of results) {
    const dur = res.durationSec != null ? ` (${res.durationSec}s)` : '';
    console.log(`Recorded ${res.relativeFile}${dur} — ${res.viewport}, ${res.sizeKB} KB, ${res.assertions.length} assertions passed.`);
  }

  console.log('\n' + formatPrSnippet(results));
}

await main();
