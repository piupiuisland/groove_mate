// SPDX-License-Identifier: GPL-2.0-only
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

/**
 * Module boundaries (ARCHITECTURE.md §3). Each entry: files it applies to, and import
 * patterns those files may not use. Patterns are gitignore-style and also match relative
 * imports ("../score/x" matches "**\/score/**").
 */
const ui = ['**/ui', '**/ui/**', '*.svelte', '**/*.svelte'];
const sveltePkg = ['svelte', 'svelte/*'];
// `**/name` matches the folder at any relative depth ("../sync/x", "../../sync/x", "../../core/sync/x").
const core = (name) => [`**/${name}`, `**/${name}/**`];
const sibling = (...names) => names.flatMap(core);

const boundaries = [
  {
    files: ['src/core/**'],
    message: 'core/ is framework-free: no Svelte, no ui/ imports (ARCHITECTURE §3).',
    patterns: [...sveltePkg, ...ui],
  },
  {
    files: ['src/core/audio/**'],
    message: 'core/audio knows nothing about scores (ARCHITECTURE §3).',
    patterns: [
      ...sveltePkg,
      ...ui,
      ...sibling(
        'groove',
        'score',
        'notation',
        'sync',
        'playback',
        'practice',
        'storage',
        'bundle',
      ),
    ],
  },
  {
    files: ['src/core/groove/**'],
    message: 'core/groove is the ported Groove Studio model and depends on nothing else in core.',
    patterns: [
      ...sveltePkg,
      ...ui,
      ...sibling('audio', 'score', 'notation', 'sync', 'playback', 'practice', 'storage', 'bundle'),
    ],
  },
  {
    files: ['src/core/score/**'],
    message: 'core/score may only use core/groove.',
    patterns: [
      ...sveltePkg,
      ...ui,
      ...sibling('audio', 'notation', 'sync', 'playback', 'practice', 'storage', 'bundle'),
    ],
  },
  {
    files: ['src/core/sync/**'],
    message: 'core/sync may only use core/score and core/groove.',
    patterns: [
      ...sveltePkg,
      ...ui,
      ...sibling('audio', 'notation', 'playback', 'practice', 'storage', 'bundle'),
    ],
  },
  {
    files: ['src/core/notation/**'],
    message: 'core/notation may only use core/score and core/groove.',
    patterns: [
      ...sveltePkg,
      ...ui,
      ...sibling('audio', 'sync', 'playback', 'practice', 'storage', 'bundle'),
    ],
  },
  {
    files: ['src/core/playback/**'],
    message: 'core/playback may only use core/audio, core/sync, core/score and core/groove.',
    patterns: [...sveltePkg, ...ui, ...sibling('notation', 'practice', 'storage', 'bundle')],
  },
  {
    files: ['src/ui/**'],
    message:
      'ui/ drives playback through core/playback, never core/audio directly (ARCHITECTURE §3).',
    patterns: core('audio'),
  },
];

export { boundaries };

export default ts.config(
  {
    ignores: [
      'dist/',
      'node_modules/',
      'test-results/',
      'playwright-report/',
      'src/vendor/',
      'tests/fixtures/',
      'tests/reference/groovestudio/js/',
      '.claude/worktrees/',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: { parser: ts.parser, extraFileExtensions: ['.svelte'] },
    },
  },
  {
    files: ['scripts/**', 'tests/**', '*.config.*'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['src/sw/**'],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
  ...boundaries.map(({ files, message, patterns }) => ({
    files,
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: patterns, message }] }],
    },
  })),
);
