// SPDX-License-Identifier: GPL-2.0-only
/** Pure helpers for scripts/build-sw.ts: what to precache and the build id. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Paths never precached: the worker itself, Vite metadata, source maps. */
export function isPrecached(path: string): boolean {
  return !(
    path === 'sw.js' ||
    path.startsWith('.vite/') ||
    path.endsWith('.map') ||
    path.split('/').some((part) => part.startsWith('.'))
  );
}

/** All files under `dir`, as sorted POSIX paths relative to it. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** Precache URLs, relative to the worker's scope. `./` is not listed: navigations use index.html. */
export function precacheUrls(files: string[]): string[] {
  return files.filter(isPrecached).map((path) => `./${path}`);
}

/** Changes whenever any precached file's path or bytes change; stable otherwise. */
export function buildId(dir: string, files: string[]): string {
  const hash = createHash('sha256');
  for (const path of files.filter(isPrecached)) {
    hash
      .update(path)
      .update('\0')
      .update(readFileSync(join(dir, path)))
      .update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}
