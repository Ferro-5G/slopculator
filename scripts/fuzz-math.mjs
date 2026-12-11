// Run from the repository root: nice -n 20 node scripts/fuzz-math.mjs [seed] [cases] [core|domains|specialized]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const seed = process.argv[2] ?? '20261210', count = process.argv[3] ?? '16000';
if (!Number.isSafeInteger(Number(count)) || Number(count) < 1) throw new Error('Use a positive case count');
const suite = process.argv[4] ?? 'core';
const generators = new Map([
  ['core', './math-oracle.py'],
  ['domains', './domain-oracle.py'],
  ['specialized', './specialized-oracle.py'],
]);
if (!generators.has(suite)) throw new Error('Choose core, domains or specialized');
const generator = fileURLToPath(new URL(generators.get(suite), import.meta.url));
const cases = execFileSync('python3', [generator, seed, count], { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2 });
const vite = await createServer({ configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
function matches(got, want, { rel = 2e-12, abs }) {
  if (Array.isArray(want)) {
    return Array.isArray(got) && got.length === want.length && want.every((v, i) => matches(got[i], v, { rel, abs }));
  }
  return typeof got === 'number' && Number.isFinite(got) && Math.abs(got - want) <= Math.max(abs ?? (want === 0 ? 0 : Number.MIN_VALUE), Math.abs(want) * rel);
}
let failed = 0, total = 0;
const groups = new Map();
try {
  const { evaluateDocument, cleanSettings } = await vite.ssrLoadModule('/src/engine/document.ts');
  const { asymptoteAcross } = await vite.ssrLoadModule('/src/ui/plotmodel.ts');
  const settings = cleanSettings({ deg: false, complex: true, lineNames: false });
  const letterSettings = cleanSettings({ ...settings, lineNames: true });
  for (const line of cases.trimEnd().split('\n')) {
    const [group, expr, want, options] = JSON.parse(line);
    const lines = Array.isArray(expr) ? expr : [expr];
    const rows = lines.map((text, i) => ({ kind: 'expr', id: String(i), text }));
    const row = evaluateDocument(rows, options.letters ? letterSettings : settings).at(options.row ?? 0);
    let got = row.value;
    const f = row.graph.find((item) => item.type === 'fx')?.f;
    if ('x' in options) got = f?.(Number(options.x));
    if (options.interval && f) {
      const [a, b] = options.interval;
      got = asymptoteAcross(f, a, f(a), b, f(b));
    }
    if (options.field !== undefined) got = got?.rows?.find((r) => r.label === options.field)?.value;
    if (options.exact) {
      got = row.precise?.k === 'q' && row.precise.d === 1n ? String(row.precise.n) : undefined;
    } else if (options.text) {
      got = got?.t === 'text' ? got.s : undefined;
    } else if (Array.isArray(want)) {
      if (Array.isArray(want[0])) got = got?.t === 'matrix' ? got.m : undefined;
      else got = got?.t === 'complex' ? [got.re, got.im] : typeof got === 'number' ? [got, 0] : undefined;
    }
    const ok = want === 'error' ? !!row.error : want === 'no solution' ? row.error?.startsWith('No solution found') : !row.error && (
      want === 'nonfinite' ? typeof got === 'number' && !Number.isFinite(got)
      : options.text || options.exact ? got === want
      : typeof want === 'string' ? Object.is(got, Number(want))
      : group === 'exponent' || group === 'grouped scientific' || group === 'boundary' ? got === want : matches(got, want, options));
    total++;
    const stats = groups.get(group) ?? { total: 0, failed: 0 };
    groups.set(group, stats);
    stats.total++;
    if (!ok) {
      failed++;
      if (stats.failed++ < 3) console.error(group, expr.slice(0, 300), options, 'expected', want, 'got', row.error ?? got);
    }
  }
} finally {
  await vite.close();
}
for (const [group, stats] of groups) console.log(group, stats);
console.log(`Seed ${seed}. ${total - failed}/${total} cases passed.`);
process.exitCode = failed ? 1 : 0;
