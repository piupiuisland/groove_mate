// SPDX-License-Identifier: GPL-2.0-only
/**
 * Last step of `npm run build`: every npm package bundled into dist/ must have a license on the
 * allow-list (THIRD_PARTY.md §5). Reads dist/.vite/bundled-packages.json (vite.config.ts).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { findViolations, type BundledPackage } from './licenses.ts';

const names = JSON.parse(
  readFileSync(new URL('../dist/.vite/bundled-packages.json', import.meta.url), 'utf8'),
) as string[];
const require = createRequire(import.meta.url);

/**
 * A package's own package.json. Read from node_modules directly: `exports` may hide it.
 * Only the top-level copy is read; a nested copy of another version (node_modules/x/
 * node_modules/y) would be reported with the top-level version and license. Today every
 * bundled package is a single top-level copy; record module paths in the plugin if that changes.
 */
function packageJson(name: string): { version?: string; license?: string } {
  const path = new URL(`../node_modules/${name}/package.json`, import.meta.url);
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as object;
  return require(`${name}/package.json`) as object;
}

const packages: BundledPackage[] = names.map((name) => {
  const meta = packageJson(name);
  return { name, version: meta.version ?? '?', license: meta.license ?? 'UNKNOWN' };
});

const violations = findViolations(packages);
if (violations.length > 0) {
  for (const v of violations) console.error(`✗ ${v.name}@${v.version}: ${v.license}`);
  console.error(
    'Bundled license not on the allow-list (THIRD_PARTY.md §5). Review before shipping.',
  );
  process.exit(1);
}
console.log(
  `licenses: ${packages.map((p) => `${p.name}@${p.version} (${p.license})`).join(', ') || 'no packages'} bundled, all allowed`,
);
