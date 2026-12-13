// SPDX-License-Identifier: GPL-2.0-only
/**
 * License allow-list for code that ships in the built app (THIRD_PARTY.md §5). The check runs on
 * the packages actually bundled (recorded by the Vite plugin in vite.config.ts), not on every
 * production dependency: build-time-only code such as Svelte's compiler never reaches the browser.
 */

export const ALLOWED = new Set([
  'MIT',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Zlib',
  'GPL-2.0-only',
  'GPL-2.0-or-later',
  'LGPL-2.1-or-later',
  'MPL-2.0',
  'CC-BY-4.0',
]);

export interface BundledPackage {
  name: string;
  version: string;
  license: string;
}

/** The npm package a bundled module comes from, or null for our own source. */
export function packageOf(moduleId: string): string | null {
  const path = moduleId.replace(/\\/g, '/').split('?')[0] ?? '';
  const at = path.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const [first, second] = path.slice(at + '/node_modules/'.length).split('/');
  if (!first) return null;
  return first.startsWith('@') && second ? `${first}/${second}` : first;
}

/** Packages whose license is outside the allow-list. "A OR B" passes if any option is allowed. */
export function findViolations(packages: BundledPackage[]): BundledPackage[] {
  return packages.filter((pkg) => {
    const options = pkg.license.replace(/[()]/g, '').split(/\s+OR\s+/);
    return !options.some((option) => ALLOWED.has(option.trim()));
  });
}
