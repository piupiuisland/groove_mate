// SPDX-License-Identifier: GPL-2.0-only
/**
 * Last step of `npm run build`: every npm package bundled into dist/ must have a license on the
 * allow-list (THIRD_PARTY.md §5). Reads dist/.vite/bundled-packages.json (vite.config.ts).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { findViolations, type BundledPackage } from './licenses.ts';

const names = JSON.parse(
  readFileSync(new URL('../dist/.vite/bundled-packages.json', import.meta.url), 'utf8'),
) as string[];
const require = createRequire(import.meta.url);

const packages: BundledPackage[] = names.map((name) => {
  const meta = require(`${name}/package.json`) as { version?: string; license?: string };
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
