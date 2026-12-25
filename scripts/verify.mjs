#!/usr/bin/env node
// Runs the full repository verification pipeline in two stages:
//   Stage 1 (parallel): lint, typecheck, unit tests, and Vite production build (no duplicate typecheck)
//   Stage 2 (sequential, streamed): browser E2E suite (dist/) then hosted site E2E suite (dist-site/),
//     so each suite takes a single browser turn and streams check output as it finishes.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function nodeScript(...relParts) {
  return join(root, 'node_modules', ...relParts);
}

function runCaptured(label, args) {
  const started = performance.now();
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (err) => {
      resolvePromise({ label, status: 1, ms: performance.now() - started, output: `${output}\n${err}` });
    });
    child.on('close', (code) => {
      resolvePromise({ label, status: code ?? 1, ms: performance.now() - started, output });
    });
  });
}

function runStreamed(label, args) {
  const started = performance.now();
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', (err) => {
      console.error(err);
      resolvePromise({ label, status: 1, ms: performance.now() - started });
    });
    child.on('close', (code) => {
      resolvePromise({ label, status: code ?? 1, ms: performance.now() - started });
    });
  });
}

async function runParallelStage(name, tasks) {
  const stageStart = performance.now();
  const results = await Promise.all(tasks.map(([label, args]) => runCaptured(label, args)));
  const stageSec = ((performance.now() - stageStart) / 1000).toFixed(1);
  let failed = false;
  for (const r of results) {
    const statusTag = r.status === 0 ? 'PASS' : 'FAIL';
    console.log(`${statusTag}  ${r.label.padEnd(14)} (${(r.ms / 1000).toFixed(1)}s)`);
    if (r.status !== 0) {
      failed = true;
      if (r.output.trim()) {
        process.stderr.write(`\n--- ${r.label} output ---\n${r.output.trimEnd()}\n`);
      }
    }
  }
  console.log(`Stage ${name} finished in ${stageSec}s.\n`);
  return !failed;
}

const totalStart = performance.now();
const stage1Ok = await runParallelStage('1 (lint + typecheck + test + build)', [
  ['lint', [join(root, 'scripts', 'lint.mjs')]],
  ['typecheck', [nodeScript('tsc-rs', 'bin', 'tsc-rs'), '--noEmit', '-p', 'tsconfig.json']],
  ['test', [nodeScript('vitest', 'vitest.mjs'), 'run']],
  ['build', [nodeScript('vite', 'bin', 'vite.js'), 'build']],
]);

if (!stage1Ok) {
  process.exit(1);
}

const stage2Start = performance.now();
let stage2Ok = true;
for (const [label, script] of [
  ['e2e', join(root, 'scripts', 'e2e.mjs')],
  ['site-e2e', join(root, 'scripts', 'site-e2e.mjs')],
]) {
  const r = await runStreamed(label, [script]);
  const statusTag = r.status === 0 ? 'PASS' : 'FAIL';
  console.log(`${statusTag}  ${r.label.padEnd(14)} (${(r.ms / 1000).toFixed(1)}s)`);
  if (r.status !== 0) {
    stage2Ok = false;
    break;
  }
}
console.log(`Stage 2 (e2e -> site-e2e) finished in ${((performance.now() - stage2Start) / 1000).toFixed(1)}s.\n`);
console.log(`Verify ${stage2Ok ? 'passed' : 'failed'} in ${((performance.now() - totalStart) / 1000).toFixed(1)}s.`);
process.exit(stage2Ok ? 0 : 1);
