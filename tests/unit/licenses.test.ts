// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import { findViolations, packageOf } from '../../scripts/licenses.ts';

describe('packageOf', () => {
  it('finds the npm package of a bundled module', () => {
    expect(packageOf('/repo/node_modules/svelte/src/internal/client/index.js')).toBe('svelte');
    expect(packageOf('/repo/node_modules/@scope/pkg/dist/x.js?v=1')).toBe('@scope/pkg');
    expect(packageOf('/repo/node_modules/a/node_modules/b/index.js')).toBe('b');
    expect(packageOf('C:\\repo\\node_modules\\fflate\\esm\\browser.js')).toBe('fflate');
  });

  it('returns null for our own source and virtual modules', () => {
    expect(packageOf('/repo/src/ui/App.svelte')).toBeNull();
    expect(packageOf('\0vite/preload-helper')).toBeNull();
  });
});

describe('findViolations', () => {
  it('flags licenses outside the allow-list; an OR expression passes if one option is allowed', () => {
    const packages = [
      { name: 'svelte', version: '5.0.0', license: 'MIT' },
      { name: 'apache-lib', version: '1.0.0', license: 'Apache-2.0' },
      { name: 'dual', version: '2.0.0', license: '(MIT OR Apache-2.0)' },
      { name: 'gpl3', version: '1.0.0', license: 'GPL-3.0-only' },
      { name: 'unlabelled', version: '0.1.0', license: 'UNKNOWN' },
    ];
    expect(findViolations(packages).map((p) => p.name)).toEqual([
      'apache-lib',
      'gpl3',
      'unlabelled',
    ]);
  });
});
