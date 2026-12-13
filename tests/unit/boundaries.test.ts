// SPDX-License-Identifier: GPL-2.0-only
/** The folder boundaries of ARCHITECTURE.md §3 are enforced by ESLint; prove the rules bite. */
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: process.cwd() });

async function restricted(filePath: string, importLine: string): Promise<boolean> {
  const [result] = await eslint.lintText(`${importLine}\nexport {};\n`, { filePath });
  return (result?.messages ?? []).some((m) => m.ruleId === 'no-restricted-imports');
}

describe('module boundaries', () => {
  it.each([
    ['src/core/audio/context.ts', "import { mount } from 'svelte';"],
    ['src/core/audio/context.ts', "import { x } from '../score/timeline';"],
    ['src/core/audio/sub/voice.ts', "import { x } from '../../sync/timeMap';"],
    ['src/core/groove/song.ts', "import { x } from '../score/sequence';"],
    ['src/core/score/sequence.ts', "import { x } from '../audio/context';"],
    ['src/core/sync/timeMap.ts', "import { x } from '../playback/plan';"],
    ['src/core/playback/plan.ts', "import View from '../../ui/practice/ScoreView.svelte';"],
    ['src/ui/practice/Transport.ts', "import { x } from '../../core/audio/context';"],
  ])('%s may not %s', async (file, line) => {
    expect(await restricted(file, line)).toBe(true);
  });

  it.each([
    ['src/core/score/sequence.ts', "import { x } from '../groove/song';"],
    ['src/core/sync/timeMap.ts', "import { x } from '../score/timeline';"],
    ['src/core/playback/plan.ts', "import { x } from '../audio/context';"],
    ['src/ui/practice/Transport.ts', "import { x } from '../../core/playback/controller';"],
    ['src/ui/App.ts', "import { mount } from 'svelte';"],
  ])('%s may %s', async (file, line) => {
    expect(await restricted(file, line)).toBe(false);
  });
});
