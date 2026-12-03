import { cpSync, existsSync, lstatSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--from' || !args[1])) {
  throw new Error('Usage: node scripts/sync-redline-web.mjs [--from /path/to/dist/web]');
}
const source = realpathSync(args[1] ? resolve(args[1]) : resolve(root, '../slopculator-redline/dist/web'));
const destination = join(root, 'redline-web');
const target = join(realpathSync(dirname(destination)), 'redline-web');
if (source === target || source.startsWith(target + sep) || target.startsWith(source + sep)) {
  throw new Error('The source and redline-web directories must be separate.');
}
if (!['index.html', 'app.wasm'].every((file) => statSync(join(source, file), { throwIfNoEntry: false })?.isFile())) {
  throw new Error(`Expected index.html and app.wasm in ${source}`);
}

const previous = lstatSync(destination, { throwIfNoEntry: false });
if (previous && (!previous.isDirectory() || !['index.html', 'app.wasm'].every((file) => existsSync(join(destination, file))))) {
  throw new Error(`Expected an existing Redline bundle or an unused path at ${destination}`);
}

// Stage the full copy before replacing the previous bundle, so removed upstream files do not linger.
const staging = mkdtempSync(join(root, '.redline-web-'));
const next = join(staging, 'next');
const backup = join(staging, 'previous');
try {
  cpSync(source, next, { recursive: true });
  if (previous) renameSync(destination, backup);
  try {
    renameSync(next, destination);
  } catch (error) {
    if (previous) renameSync(backup, destination);
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
} finally {
  rmSync(next, { recursive: true, force: true });
  // Keep the backup available if restoring it failed.
  if (!existsSync(backup)) rmSync(staging, { recursive: true, force: true });
}
console.log(`Copied Redline web bundle to ${destination}`);
