// SPDX-License-Identifier: GPL-2.0-only
/**
 * Post-build step (npm run build): compile src/sw/service-worker.ts to dist/sw.js with the
 * precache list and build id injected. Every file of the build is precached, so the list can't
 * go stale (ARCHITECTURE.md D9 and §12).
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { buildId, listFiles, precacheUrls } from './precache.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = fileURLToPath(new URL('../dist', import.meta.url));

const swSource = fileURLToPath(new URL('../src/sw/service-worker.ts', import.meta.url));
const files = listFiles(dist);
const urls = precacheUrls(files);
// The worker's own code is part of the build id too, so a worker-only change gets a new cache.
const id = createHash('sha256')
  .update(buildId(dist, files))
  .update(readFileSync(swSource))
  .digest('hex')
  .slice(0, 16);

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
      entry: swSource,
      formats: ['iife'],
      name: 'GrooveMateServiceWorker',
      fileName: () => 'sw.js',
    },
  },
});

// A readable header: which build this worker belongs to (debugging, PWA tests).
const swFile = fileURLToPath(new URL('../dist/sw.js', import.meta.url));
writeFileSync(swFile, `/* groove-mate build ${id} */\n${readFileSync(swFile, 'utf8')}`);

console.log(`sw.js: ${urls.length} files precached, build ${id}`);
