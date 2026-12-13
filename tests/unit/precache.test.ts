// SPDX-License-Identifier: GPL-2.0-only
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildId, isPrecached, listFiles, precacheUrls } from '../../scripts/precache.ts';

let dir: string;

function write(path: string, content: string) {
  const full = join(dir, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gm-precache-'));
  write('index.html', '<html>');
  write('assets/index-abc123.js', 'js');
  write('assets/index-abc123.js.map', 'map');
  write('icons/icon-192.png', 'png');
  write('manifest.webmanifest', '{}');
  write('sw.js', 'old worker');
  write('.vite/manifest.json', '{}');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('precache list', () => {
  it('lists every build file except the worker, Vite metadata and source maps', () => {
    expect(precacheUrls(listFiles(dir))).toEqual([
      './assets/index-abc123.js',
      './icons/icon-192.png',
      './index.html',
      './manifest.webmanifest',
    ]);
  });

  it('excludes dot-folders at any depth', () => {
    expect(isPrecached('assets/.hidden/x.js')).toBe(false);
    expect(isPrecached('samples/kick.ogg')).toBe(true);
  });
});

describe('build id', () => {
  it('is stable for identical content', () => {
    const files = listFiles(dir);
    expect(buildId(dir, files)).toBe(buildId(dir, files));
  });

  it('changes when a precached file changes', () => {
    const before = buildId(dir, listFiles(dir));
    write('index.html', '<html lang="en">');
    expect(buildId(dir, listFiles(dir))).not.toBe(before);
  });

  it('ignores files that are not precached', () => {
    const before = buildId(dir, listFiles(dir));
    write('assets/index-abc123.js.map', 'different map');
    write('sw.js', 'new worker');
    expect(buildId(dir, listFiles(dir))).toBe(before);
  });
});
