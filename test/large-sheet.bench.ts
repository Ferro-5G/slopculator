// Build both revisions with the same copy of this file, then alternate their runs.
// npx vite build --ssr test/large-sheet.bench.ts --outDir node_modules/.bench
// nice -n 20 node node_modules/.bench/large-sheet.bench.js
import assert from 'node:assert/strict';
import { cleanSettings, evaluateDocument, type RowInput } from '../src/engine/document';
import { parseSpanned } from '../src/engine/parser';
import { FLOW, flowLayout, pulseOrder, sheetWires, type FlowBlock } from '../src/ui/canvas';
import { findMarks } from '../src/ui/pois';

const settings = cleanSettings({});
const milliseconds: Record<string, number> = {};
function measure(name: string, repeats: number, fn: (i: number) => void) {
  for (let i = 0; i < 3; i++) fn(i);
  const start = performance.now();
  for (let i = 0; i < repeats; i++) fn(i);
  milliseconds[name] = (performance.now() - start) / repeats;
}

for (const size of [500, 2000]) {
  const rows: RowInput[] = Array.from({ length: size }, (_, i) => ({
    kind: 'expr', id: String(i), text: i ? `v_${i}=v_${i-1}+1` : 'v_0=1',
  }));
  const result = evaluateDocument(rows, settings);
  assert.equal(result.at(-1)?.value, size);
  measure(`sheet${size}`, 50, (i) => {
    rows[0] = { kind: 'expr', id: '0', text: `v_0=${(i % 2) + 1}` };
    assert.equal(evaluateDocument(rows, settings).at(-1)?.value, size + i % 2);
  });
  const wires = sheetWires(rows, result);
  assert.equal(wires.length, size - 1);
  const blocks: FlowBlock[] = rows.map((row, i) => ({
    id: row.id, kind: i ? 'value' : 'slider', size: { w: 120, h: 60 },
  }));
  measure(`canvas${size}`, 8, () => assert.equal(flowLayout(blocks, wires, FLOW).size, size));
  measure(`pulse${size}`, 8, () => assert.equal(pulseOrder(wires, '0').at(-1)?.hop, size - 1));
}

measure('parse', 6000, (i) => assert.equal(parseSpanned(`sin(${i}*0.1)+sqrt(25)`).tree.k, 'bin'));
const curve = evaluateDocument([{ id: 'g', kind: 'expr', text: 'y=sin(x)+1/(x-0.03)' }], settings)[0].graph[0];
assert.equal(curve.type, 'fx');
const grid = Array.from({ length: 801 }, (_, i) => (i - 400) / 50);
measure('plot', 160, () => assert.ok(findMarks([curve], grid, 20, true).length));
measure('cycle', 300, (i) => {
  const text = `refcycle("R410A",${42 + i % 4},105,10,10,70).COP`;
  const r = evaluateDocument([{ id: 'r', kind: 'expr', text }], settings)[0];
  assert.ok(typeof r.value === 'number' && r.value > 3 && r.value < 6);
});
console.log(JSON.stringify(milliseconds));
