// SPDX-License-Identifier: GPL-2.0-only
import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { packageOf } from './scripts/licenses.ts';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

/** Records which npm packages end up in the bundle, for the license check (scripts/check-licenses.ts). */
function bundledPackages(): Plugin {
  return {
    name: 'groove-mate:bundled-packages',
    apply: 'build',
    generateBundle(_options, bundle) {
      const names = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of output.moduleIds) {
          const name = packageOf(id);
          if (name) names.add(name);
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: '.vite/bundled-packages.json',
        source: `${JSON.stringify([...names].sort(), null, 2)}\n`,
      });
    },
  };
}

export default defineConfig({
  // Relative base: GitHub Pages serves the app under /<repo>/ (ARCHITECTURE §12).
  base: './',
  plugins: [svelte(), bundledPackages()],
  // Written into exported files (DATA_FORMAT §6, generator).
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
