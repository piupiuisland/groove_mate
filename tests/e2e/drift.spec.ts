// SPDX-License-Identifier: GPL-2.0-only
// PLAN Phase 2, done when: a test track (clicks at 97.3 BPM, 1.234 s lead-in, 3 minutes)
// set to those values stays in sync, within ±5 ms from start to end (no cumulative drift),
// from the first bar or any other. Rendered offline through the real playback chain
// (tests/e2e/harness/drift.ts); needs OfflineAudioContext.suspend (not in Firefox).
import { build } from 'vite';
import { expect, test } from './fixtures.ts';
import type { DriftOptions, DriftResult } from './harness/drift.ts';

let bundle = '';
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry: 'tests/e2e/harness/drift.ts', formats: ['iife'], name: 'GMDrift' },
    },
  });
  const output = Array.isArray(result) ? result[0]! : result;
  if (!('output' in output)) throw new Error('unexpected Vite build result');
  bundle = output.output[0].code;
});

const TRACK = { bpm: 97.3, leadSec: 1.234, trackSec: 180 };
const BEAT = 60 / TRACK.bpm;

for (const { startBar, renderSec } of [
  { startBar: 0, renderSec: 180 },
  { startBar: 40, renderSec: 20 },
]) {
  test(`97.3 BPM stays within ±5 ms of the recording, from bar ${startBar + 1}`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // A secure origin (the test server) for AudioWorklet.
    await page.goto('./404');
    await page.setContent('<!doctype html><title>drift</title>');
    const suspendable = await page.evaluate(
      () => typeof OfflineAudioContext.prototype.suspend === 'function',
    );
    test.skip(!suspendable, 'needs OfflineAudioContext.suspend');
    await page.addScriptTag({ content: bundle });
    const options: DriftOptions = { ...TRACK, startBar, renderSec };
    const result = await page.evaluate(
      (o) =>
        (
          window as unknown as {
            GMDrift: { measureDrift: (o: DriftOptions) => Promise<DriftResult> };
          }
        ).GMDrift.measureDrift(o),
      options,
    );
    expect(result.voice).toMatch(/^stretch, /);
    // Every beat from the start bar to the end of the render (or of the song).
    const songEnd =
      TRACK.leadSec + Math.floor((TRACK.trackSec - TRACK.leadSec) / BEAT / 4) * 4 * BEAT;
    const startSec = TRACK.leadSec + startBar * 4 * BEAT;
    const expected = Math.floor((Math.min(songEnd, startSec + renderSec - 0.6) - startSec) / BEAT);
    expect(result.offsets.length).toBeGreaterThanOrEqual(expected - 1);
    const ms = result.offsets.map((s) => s * 1000);
    const worst = Math.max(...ms.map(Math.abs));
    const head = ms.slice(0, 10).reduce((a, b) => a + b, 0) / 10;
    const tail = ms.slice(-10).reduce((a, b) => a + b, 0) / 10;
    test.info().annotations.push({
      type: 'sync',
      description: `${ms.length} beats, worst ${worst.toFixed(2)} ms, start ${head.toFixed(2)} ms, end ${tail.toFixed(2)} ms`,
    });
    console.log(test.info().annotations.at(-1)!.description);
    expect(worst, 'every beat within ±5 ms').toBeLessThanOrEqual(5);
    expect(Math.abs(tail - head), 'no drift from start to end').toBeLessThan(1);
  });
}
