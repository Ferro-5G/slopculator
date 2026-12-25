#!/usr/bin/env node
// Reusable CLI to drive the built web app (dist/index.html) the way a user does, for quick checks and agent verification.
// Run `npm run build` first so dist/index.html reflects your changes.
//
// Examples:
//   node scripts/app-cli.mjs doctor
//   node scripts/app-cli.mjs eval "normalcdf(-1, 1)"
//   node scripts/app-cli.mjs state --seed "a = 2" --seed "y = a x"
//   node scripts/app-cli.mjs run --type "0.1 + 0.2" --press Enter --click "File" --snapshot --shot .shots/cli.png
//   node scripts/app-cli.mjs batch --file .shots/jobs.json
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, resolve } from 'node:path';
import { exposeKeys, launchBrowser, openApp } from './lib/app.mjs';

const HELP = `Usage: node scripts/app-cli.mjs <command> [options]

Commands:
  doctor              Verify dist/index.html exists, boots cleanly, and exposes window.slopculator
  eval <expr>         Evaluate an expression against the sheet (with optional --seed lines)
  lines               Print current sheet lines and results as JSON
  state               Print lines, settings, graph view, presence phases, scroll state, and modals
  run                 Execute interactive steps in order (--type, --press, --click, --seed, --snapshot, --shot)
  batch               Run a JSON array of jobs concurrently in one shared browser (--file <path> or stdin)
  help                Show this help

Options:
  --phone             Use a 390x844 mobile viewport with touch enabled
  --dark              Use prefers-color-scheme: dark
  --seed <line>       Seed a sheet line before running (repeatable)
  --type <text>       Type text into the focused element (run)
  --press <key>       Press a keyboard shortcut or key, e.g. Enter, Escape, Control+k (run)
  --click <name>      Click a visible button or menuitem by accessible name or text (run)
  --snapshot          Print visible controls and landmarks as JSON (run)
  --shot <path>       Save a PNG screenshot (run / state)
  --file <path>       JSON file of batch jobs (batch; defaults to stdin)
  --workers <n>       Concurrent browser contexts for batch (default: min(cpus-1, 6))`;

function parseArgs(argv) {
  let command = null;
  const opts = { phone: false, dark: false, seeds: [], steps: [], shot: null, file: null, workers: null, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--phone') opts.phone = true;
    else if (a === '--dark') opts.dark = true;
    else if (a === '--seed') opts.seeds.push(argv[++i] ?? '');
    else if (a === '--type') opts.steps.push({ op: 'type', value: argv[++i] ?? '' });
    else if (a === '--press') opts.steps.push({ op: 'press', value: argv[++i] ?? '' });
    else if (a === '--click') opts.steps.push({ op: 'click', value: argv[++i] ?? '' });
    else if (a === '--snapshot') opts.steps.push({ op: 'snapshot' });
    else if (a === '--file') opts.file = argv[++i] ?? '';
    else if (a === '--workers') opts.workers = Number(argv[++i] ?? '');
    else if (a === '--shot') {
      const target = argv[++i] ?? '';
      opts.shot = target;
      opts.steps.push({ op: 'shot', value: target });
    } else if (a === '--help' || a === '-h') return { command: 'help', opts };
    else if (!command) command = a;
    else opts.positional.push(a);
  }
  return { command: command ?? 'help', opts };
}

async function readState(page) {
  return page.evaluate(() => {
    const api = window.slopculator;
    const presence = [...document.querySelectorAll('[data-presence]')].map((el) => ({
      class: el.className,
      presence: el.getAttribute('data-presence'),
      hidden: el.hidden,
      open: el.classList.contains('open'),
    }));
    const modals = [...document.querySelectorAll('dialog[open], [role=dialog][aria-modal=true]:not([hidden])')].map((el) => ({
      tag: el.tagName.toLowerCase(),
      class: el.className,
      label: el.getAttribute('aria-label') ?? el.querySelector('h2')?.textContent ?? null,
    }));
    const inertCount = document.querySelectorAll('[inert]').length;
    return {
      version: api.version,
      lines: api.lines(),
      settings: api.settings(),
      graphView: api.graph.view(),
      graphNames: api.graph.names(),
      presence,
      modals,
      inertCount,
    };
  });
}

async function readSnapshot(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden], [inert]');
    };
    const controls = [...document.querySelectorAll('button, input, a[href], [role=menuitem], [role=tab], [role=dialog]')]
      .filter(visible)
      .slice(0, 80)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') ?? (el.tagName === 'BUTTON' ? 'button' : el.tagName === 'INPUT' ? el.type || 'textbox' : null),
        name: el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent?.trim().slice(0, 60) ?? '',
        expanded: el.getAttribute('aria-expanded'),
        pressed: el.getAttribute('aria-pressed'),
      }));
    return { controls, lineCount: window.slopculator.lines().length };
  });
}

async function runJob(browser, job) {
  const phone = Boolean(job.phone);
  const dark = Boolean(job.dark);
  const viewport = job.viewport ?? (phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const context = await browser.newContext({
    viewport,
    isMobile: phone,
    hasTouch: phone,
    colorScheme: dark ? 'dark' : 'light',
  });
  await exposeKeys(context);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    await openApp(page);
    if (job.settings && typeof job.settings === 'object') {
      await page.evaluate((s) => window.slopculator.setSettings(s), job.settings);
    }
    if (Array.isArray(job.seeds) && job.seeds.length > 0) {
      await page.evaluate((lines) => window.slopculator.setLines(lines), job.seeds);
    }
    const stepOutputs = [];
    for (const step of job.steps ?? []) {
      if (step.op === 'type') {
        await page.keyboard.type(step.value);
        stepOutputs.push({ op: 'type', value: step.value });
      } else if (step.op === 'press') {
        await page.keyboard.press(step.value);
        stepOutputs.push({ op: 'press', value: step.value });
      } else if (step.op === 'click') {
        const byRole = page.getByRole('button', { name: step.value }).or(page.getByRole('menuitem', { name: step.value }));
        const target = (await byRole.count()) > 0 ? byRole.first() : page.getByText(step.value).first();
        await target.click();
        stepOutputs.push({ op: 'click', value: step.value });
      } else if (step.op === 'snapshot') {
        stepOutputs.push({ op: 'snapshot', data: await readSnapshot(page) });
      } else if (step.op === 'shot') {
        const dest = resolve(step.value);
        mkdirSync(dirname(dest), { recursive: true });
        await page.screenshot({ path: dest });
        stepOutputs.push({ op: 'shot', path: dest });
      }
    }
    if (job.shot) {
      const dest = resolve(job.shot);
      mkdirSync(dirname(dest), { recursive: true });
      await page.screenshot({ path: dest });
    }
    const out = { name: job.name ?? null, pageErrors };
    if (stepOutputs.length > 0) out.steps = stepOutputs;
    if (job.eval) out.eval = await page.evaluate((e) => window.slopculator.evaluate(e), job.eval);
    if (job.snapshot) out.snapshot = await readSnapshot(page);
    if (job.state !== false) out.state = await readState(page);
    if (job.shot) out.shot = resolve(job.shot);
    return out;
  } finally {
    await context.close();
  }
}

async function main() {
  const { command, opts } = parseArgs(process.argv.slice(2));
  if (command === 'help' || !['doctor', 'eval', 'lines', 'state', 'run', 'batch'].includes(command)) {
    console.log(HELP);
    process.exit(command === 'help' ? 0 : 1);
  }
  const distPath = resolve('dist/index.html');
  if (!existsSync(distPath)) {
    console.error(`Missing ${distPath}. Run "npm run build" first.`);
    process.exit(1);
  }

  const browser = await launchBrowser();
  const pageErrors = [];
  try {
    if (command === 'batch') {
      const raw = opts.file ? readFileSync(resolve(opts.file), 'utf8') : readFileSync(0, 'utf8');
      const jobs = JSON.parse(raw);
      if (!Array.isArray(jobs)) throw new Error('batch expects a JSON array of job objects');
      const defaultWorkers = Math.max(1, Math.min(availableParallelism() - 1, 6));
      const workers = Number.isInteger(opts.workers) && opts.workers >= 1 ? opts.workers : defaultWorkers;
      const results = new Array(jobs.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, async () => {
        while (next < jobs.length) {
          const i = next++;
          results[i] = await runJob(browser, jobs[i]);
        }
      }));
      console.log(JSON.stringify(results, null, 2));
      if (results.some((r) => r.pageErrors.length > 0 || (r.eval && !r.eval.ok))) process.exitCode = 1;
      return;
    }
    const context = await browser.newContext(opts.phone
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: opts.dark ? 'dark' : 'light' }
      : { viewport: { width: 1440, height: 900 }, colorScheme: opts.dark ? 'dark' : 'light' });
    await exposeKeys(context);
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await openApp(page);

    if (opts.seeds.length > 0) {
      await page.evaluate((lines) => window.slopculator.setLines(lines), opts.seeds);
    }

    if (command === 'doctor') {
      const info = await page.evaluate(() => ({
        ok: typeof window.slopculator?.evaluate === 'function',
        version: window.slopculator?.version ?? null,
        functions: window.slopculator?.functions().length ?? 0,
        hasComposer: !!document.querySelector('input[aria-label="Math expression"]'),
      }));
      const out = { ...info, distPath, pageErrors };
      console.log(JSON.stringify(out, null, 2));
      if (!info.ok || !info.hasComposer || pageErrors.length > 0) process.exitCode = 1;
      return;
    }

    if (command === 'eval') {
      const expr = opts.positional.join(' ').trim();
      if (!expr) {
        console.error('Usage: node scripts/app-cli.mjs eval "<expression>"');
        process.exitCode = 1;
        return;
      }
      const res = await page.evaluate((e) => window.slopculator.evaluate(e), expr);
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok || pageErrors.length > 0) process.exitCode = 1;
      return;
    }

    if (command === 'lines') {
      const res = await page.evaluate(() => window.slopculator.lines());
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (command === 'state') {
      const st = await readState(page);
      if (opts.shot) {
        mkdirSync(dirname(resolve(opts.shot)), { recursive: true });
        await page.screenshot({ path: opts.shot });
      }
      console.log(JSON.stringify({ ...st, pageErrors }, null, 2));
      if (pageErrors.length > 0) process.exitCode = 1;
      return;
    }

    if (command === 'run') {
      const output = { steps: [], pageErrors };
      for (const step of opts.steps) {
        if (step.op === 'type') {
          await page.keyboard.type(step.value);
          output.steps.push({ op: 'type', value: step.value });
        } else if (step.op === 'press') {
          await page.keyboard.press(step.value);
          output.steps.push({ op: 'press', value: step.value });
        } else if (step.op === 'click') {
          const byRole = page.getByRole('button', { name: step.value }).or(page.getByRole('menuitem', { name: step.value }));
          const target = (await byRole.count()) > 0 ? byRole.first() : page.getByText(step.value).first();
          await target.click();
          output.steps.push({ op: 'click', value: step.value });
        } else if (step.op === 'snapshot') {
          output.steps.push({ op: 'snapshot', data: await readSnapshot(page) });
        } else if (step.op === 'shot') {
          const dest = resolve(step.value);
          mkdirSync(dirname(dest), { recursive: true });
          await page.screenshot({ path: dest });
          output.steps.push({ op: 'shot', path: dest });
        }
      }
      output.state = await readState(page);
      console.log(JSON.stringify(output, null, 2));
      if (pageErrors.length > 0) process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

await main();
