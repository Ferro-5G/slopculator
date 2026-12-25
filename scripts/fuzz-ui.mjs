#!/usr/bin/env node
// Runs Bombadil property-based UI fuzzing against the built web app (dist/index.html).
// Usage:
//   npm run build && node scripts/fuzz-ui.mjs [--time 20s] [--trace .shots/bombadil.bin]
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { takeTurn } from './lib/turn.mjs';

const args = process.argv.slice(2);
const option = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const distPath = resolve('dist/index.html');
if (!existsSync(distPath)) {
  console.error(`Missing ${distPath}. Run "npm run build" first.`);
  process.exit(1);
}

const timeLimit = option('--time', '20s');
const specPath = resolve(option('--spec', 'scripts/bombadil.spec.ts'));
const traceArg = option('--trace', null);
const tempDir = traceArg ? null : mkdtempSync(join(tmpdir(), 'slopculator-bombadil-'));
const tracePath = traceArg ? resolve(traceArg) : join(tempDir, 'trace.bin');
const url = pathToFileURL(distPath).href;

const bin = resolve('node_modules/@antithesishq/bombadil/bin/bombadil.js');
const cmdArgs = [
  bin,
  'browser', 'test',
  '--headless',
  '--exit-on-violation',
  '--time-limit', timeLimit,
  '--output-path', tracePath,
  '--output-path-overwrite',
  url,
  specPath,
];

try {
  await takeTurn('the UI fuzzer');
  // Not spawnSync, which would stop this process from telling the next in line who it waits for.
  const [code] = await once(spawn(process.execPath, cmdArgs, { stdio: 'inherit' }), 'exit');
  process.exitCode = code ?? 1;
} finally {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}
