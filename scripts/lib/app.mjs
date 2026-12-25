import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHANNELS = new Set(['chrome', 'chrome-beta', 'chrome-dev', 'chrome-canary', 'msedge', 'msedge-beta', 'msedge-dev', 'msedge-canary', 'chromium']);
const explicitChannel = CHANNELS.has(process.env.BROWSER ?? '') ? process.env.BROWSER : null;

/**
 * On Windows, ANGLE's default Direct3D11 backend stalls Chromium's GPU process for ~20s per fresh context
 * compiling the WebGL Liquid Glass lens shader. Using ANGLE's Vulkan backend compiles in ~2s with real hardware WebGL.
 * Override via BROWSER_ANGLE=default|d3d11|vulkan|gl|swiftshader (software aliases swiftshader for a hung GPU driver).
 */
function browserArgs() {
  const raw = process.env.BROWSER_ANGLE ?? (process.platform === 'win32' ? 'vulkan' : 'default');
  const angle = raw === 'software' ? 'swiftshader' : raw;
  if (!angle || angle === 'default' || angle === 'auto') return [];
  const args = ['--use-gl=angle', `--use-angle=${angle}`];
  if (angle === 'swiftshader') args.push('--enable-unsafe-swiftshader');
  return args;
}

async function launchChannel(channel, args) {
  try {
    return await chromium.launch({ channel, args });
  } catch (err) {
    if (args.length > 0 && !process.env.BROWSER_ANGLE) {
      return chromium.launch({ channel });
    }
    throw err;
  }
}

export const launchBrowser = async () => {
  const args = browserArgs();
  if (explicitChannel) return launchChannel(explicitChannel, args);
  try {
    return await launchChannel('chrome', args);
  } catch (err) {
    if (process.platform === 'win32') return launchChannel('msedge', args);
    throw err;
  }
};
export const appUrl = pathToFileURL(resolve('dist/index.html')).href;

function keysFrom(file, name) {
  const body = new RegExp(`export const ${name} = \\{([^}]*)\\}`).exec(readFileSync(file, 'utf8'))?.[1];
  if (!body) throw new Error(`${name} isn't in ${file} any more`);
  return Object.fromEntries([...body.matchAll(/(\w+):\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
}
const constFrom = (file, name) => new RegExp(`export const ${name} = '([^']+)'`).exec(readFileSync(file, 'utf8'))[1];
export const KEYS = {
  ...keysFrom('src/app/store.ts', 'STORAGE_KEYS'),
  current: constFrom('src/ui/document.ts', 'CURRENT_SHEET_KEY'),
  history: constFrom('src/ui/history.ts', 'HISTORY_KEY'),
};

/**
 * A page's scripts can read the keys as `slopKeys`, which is why this runs before the page does. A fresh profile
 * would get the first run's example on its sheet; checks start from a blank one unless they clear this flag first.
 */
export const exposeKeys = (context) => context.addInitScript((keys) => {
  window.slopKeys = keys;
  try { if (localStorage.getItem(keys.firstRun) === null && !sessionStorage.getItem('e2e-first-run')) localStorage.setItem(keys.firstRun, 'e2e'); } catch { /* storage blocked: nothing to set */ }
}, KEYS);

/** Opens the built app and waits until it has drawn: the page API is set once the first render is on the page. */
export async function openApp(page) {
  await page.goto(appUrl);
  await page.waitForFunction(() => !!window.slopculator);
}
