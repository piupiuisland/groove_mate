// SPDX-License-Identifier: GPL-2.0-only
/**
 * Simulate deploying a new version into a served copy of dist/ (PWA tests): the app's JS asset
 * gets a new hashed name that index.html and sw.js point to, and sw.js gets a new build id, so
 * the new worker uses its own cache, exactly like a real `npm run build`.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function deployNewVersion(dir: string, label = 'next'): void {
  const indexPath = join(dir, 'index.html');
  const swPath = join(dir, 'sw.js');
  const index = readFileSync(indexPath, 'utf8');
  const sw = readFileSync(swPath, 'utf8');

  const asset = /assets\/(index-[\w-]+\.js)/.exec(index)?.[1];
  if (!asset) throw new Error('no JS asset referenced from index.html');
  const nextAsset = `index-${label}deploy.js`;
  copyFileSync(join(dir, 'assets', asset), join(dir, 'assets', nextAsset));

  const id = /^\/\* groove-mate build ([0-9a-f]{16}) \*\//.exec(sw)?.[1];
  if (!id) throw new Error('build id header not found in sw.js');

  writeFileSync(indexPath, index.replaceAll(asset, nextAsset));
  writeFileSync(
    swPath,
    sw.replaceAll(asset, nextAsset).replaceAll(id, `${label}${'0'.repeat(16)}`.slice(0, 16)),
  );
}
