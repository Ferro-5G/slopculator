import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Separate from vite.config.ts so test runs never load Tailwind, React, or bundle plugins.
 *
 * The mobile app is a separate directory, mobile/, that a checkout may not have. When it's there its tests run with
 * these: the aliases from mobile/tsconfig.json (the one table of them; metro.config.js reads it too) and the native
 * packages the tests stub, which live in mobile/node_modules, so from a test their names would resolve nowhere.
 */
const MOBILE_TSCONFIG = fileURLToPath(new URL('./mobile/tsconfig.json', import.meta.url));
const STUBBED_PACKAGES: Record<string, string> = {
  'react-native': 'react-native/index.js',
  'react-native-reanimated': 'react-native-reanimated/lib/module/index.js',
  'expo-sqlite/kv-store': 'expo-sqlite/kv-store.js',
  '@shopify/react-native-skia': '@shopify/react-native-skia/lib/module/index.js',
};

function mobileTests(): { include: string[]; alias: { find: RegExp; replacement: string }[] } {
  if (!existsSync(MOBILE_TSCONFIG)) return { include: [], alias: [] };
  const mobile = dirname(MOBILE_TSCONFIG);
  const { paths } = (JSON.parse(readFileSync(MOBILE_TSCONFIG, 'utf8')) as { compilerOptions: { paths: Record<string, string[]> } }).compilerOptions;
  return {
    include: ['mobile/test/**/*.test.ts'],
    alias: [
      ...Object.entries(paths)
        .sort(([a], [b]) => b.length - a.length)
        .map(([from, [to]]) => ({ find: new RegExp(`^${from.slice(0, -1).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`), replacement: resolve(mobile, to.slice(0, -1)) + '/' })),
      ...Object.entries(STUBBED_PACKAGES).map(([name, file]) => ({ find: new RegExp(`^${name}$`), replacement: resolve(mobile, 'node_modules', file) })),
    ],
  };
}

const mobile = mobileTests();

export default defineConfig({
  test: {
    // Threads that share a core add little speed here and cost memory, which other checkouts' work on the machine needs.
    maxWorkers: process.env.CI ? undefined : '50%',
    projects: [
      {
        test: {
          name: 'core',
          include: ['test/**/*.test.ts'],
          setupFiles: ['test/setup.ts'],
          isolate: false,
        },
      },
      ...(mobile.include.length
        ? [{
            resolve: { alias: mobile.alias },
            test: {
              name: 'mobile',
              include: mobile.include,
              setupFiles: ['test/setup.ts'],
              isolate: true,
            },
          }]
        : []),
    ],
  },
});
