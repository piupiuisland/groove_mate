// SPDX-License-Identifier: GPL-2.0-only
/**
 * Post-build step (npm run build): compile src/sw/service-worker.ts to dist/sw.js with the
 * precache list and build id injected. Every file of the build is precached, so the list can't
 * go stale (ARCHITECTURE.md D9 and §12).
 */
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { buildId, listFiles, precacheUrls } from './precache.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = fileURLToPath(new URL('../dist', import.meta.url));

const files = listFiles(dist);
const urls = precacheUrls(files);
const id = buildId(dist, files);

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  define: {
    __PRECACHE__: JSON.stringify(urls),
    __BUILD_ID__: JSON.stringify(id),
  },
  build: {
    outDir: dist,
    emptyOutDir: false,
    copyPublicDir: false,
    target: 'es2022',
    minify: true,
    lib: {
      entry: fileURLToPath(new URL('../src/sw/service-worker.ts', import.meta.url)),
      formats: ['iife'],
      name: 'GrooveMateServiceWorker',
      fileName: () => 'sw.js',
    },
  },
});

console.log(`sw.js: ${urls.length} files precached, build ${id}`);
