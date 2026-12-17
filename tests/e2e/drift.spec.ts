// SPDX-License-Identifier: GPL-2.0-only
// PLAN Phase 2, done when: a test track (clicks at 97.3 BPM, 1.234 s lead-in, 3 minutes)
// set to those values stays in sync, within ±5 ms from start to end (no cumulative drift),
// from the first bar or any other. Rendered offline through the real playback chain
// (tests/e2e/harness/drift.ts); needs OfflineAudioContext.suspend (not in Firefox).
import { build } from 'vite';
import { expect, test } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { DriftOptions, DriftResult, FastResult, ToneResult } from './harness/drift.ts';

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

for (const { startBar, renderSec, rate, change } of [
  { startBar: 0, renderSec: 180, rate: 1 },
  { startBar: 40, renderSec: 20, rate: 1 },
  // PR 3A: slowed down through Signalsmith, the click follows the slower recording.
  { startBar: 10, renderSec: 30, rate: 0.75 },
  { startBar: 10, renderSec: 30, rate: 0.5 },
  // A change while playing: 100% for 5 s, then 75%.
  { startBar: 10, renderSec: 20, rate: 1, change: { sec: 5, rate: 0.75 } },
]) {
  const speed =
    (rate === 1 ? '' : ` at ${rate * 100}%`) +
    (change ? `, changed to ${change.rate * 100}% at ${change.sec} s` : '');
  test(`97.3 BPM stays within ±5 ms of the recording${speed}, from bar ${startBar + 1}`, async ({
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
    const options: DriftOptions = {
      ...TRACK,
      startBar,
      renderSec,
      rate,
      ...(change && { change }),
    };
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
    // At a lower rate, the render holds fewer beats of the recording.
    const mediaSec = change
      ? change.sec * rate + (renderSec - 0.6 - change.sec) * change.rate
      : (renderSec - 0.6) * rate;
    const expected = Math.floor((Math.min(songEnd, startSec + mediaSec) - startSec) / BEAT);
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

/** Open a blank secure page with the harness, or skip without OfflineAudioContext.suspend. */
async function harness(page: Page) {
  // A secure origin (the test server) for AudioWorklet.
  await page.goto('./404');
  await page.setContent('<!doctype html><title>drift</title>');
  const suspendable = await page.evaluate(
    () => typeof OfflineAudioContext.prototype.suspend === 'function',
  );
  test.skip(!suspendable, 'needs OfflineAudioContext.suspend (Firefox: real-device checks)');
  await page.addScriptTag({ content: bundle });
}

const drift = (page: Page, options: DriftOptions) =>
  page.evaluate(
    (o) =>
      (
        window as unknown as {
          GMDrift: { measureDrift: (o: DriftOptions) => Promise<DriftResult> };
        }
      ).GMDrift.measureDrift(o),
    options,
  );

/** The recording's downbeat level in a bar (harness/drift.ts barLevel). */
const barLevel = (bar: number) => 0.3 + 0.3 * (bar % 3);

// PR 3B: a 4-bar loop (bars 11–14), two seams. Every pass's clicks stay on the recording,
// each pass starts on the loop's first bar, and nothing sounds at a seam or in a gap.
const LOOP_START = 10;
const LOOP_BARS = 4;
const PLAY_LEAD = 0.25; // RECORDING_LEAD: the first sound after Play
for (const { rate, gapSec } of [
  { rate: 1, gapSec: 0 },
  { rate: 1, gapSec: 1 },
  { rate: 0.75, gapSec: 0 },
  { rate: 0.75, gapSec: 1 },
]) {
  test(`a 4-bar loop wraps within ±5 ms at ${rate * 100}%, ${gapSec ? `${gapSec} s gap` : 'no gap'}`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await harness(page);
    const passSec = (LOOP_BARS * 4 * BEAT) / rate;
    const result = await drift(page, {
      ...TRACK,
      startBar: LOOP_START,
      rate,
      loop: { bars: LOOP_BARS, gapSec },
      renderSec: PLAY_LEAD + 2 * (passSec + gapSec) + 8 * (BEAT / rate) + 0.6,
    });
    expect(result.voice).toMatch(/^stretch, /);
    const ms = result.offsets.map((sec) => sec * 1000);
    const worst = Math.max(...ms.map(Math.abs));
    const beats = LOOP_BARS * 4;
    // A bar's downbeat level, against the beat after it (the recording's own level is 1).
    const level = (i: number) => result.levels[i]! / result.levels[i + 1]!;
    const passStarts = [0, beats, 2 * beats];
    const firstBar = passStarts.map(level);
    const secondBar = passStarts.map((i) => level(i + 4));
    console.log(
      `loop ${rate * 100}% gap ${gapSec}: ${ms.length} beats, worst ${worst.toFixed(2)} ms, ` +
        `downbeats ${firstBar.map((l) => l.toFixed(2)).join(' ')} / ` +
        `${secondBar.map((l) => l.toFixed(2)).join(' ')}, ` +
        `stray ${result.stray.toFixed(4)} at ${result.strayAt.toFixed(3)} s, ` +
        `click peak ${result.clickPeak.toFixed(2)}`,
    );
    expect(
      ms.length,
      'every beat of two passes and the third’s first two bars',
    ).toBeGreaterThanOrEqual(2 * beats + 8);
    expect(worst, 'every beat within ±5 ms').toBeLessThanOrEqual(5);
    // Each pass plays bars 11, 12… (their downbeat levels), not 15, 16… after the loop. At a
    // seam without a gap Signalsmith crossfades the two positions for a few ms, so the seam's
    // own downbeat is a blend; the next bar's is the recording's alone.
    for (const l of secondBar) expect(l).toBeCloseTo(barLevel(LOOP_START + 1), 1);
    if (gapSec > 0) for (const l of firstBar) expect(l).toBeCloseTo(barLevel(LOOP_START), 1);
    // The passes are a pass (and a gap) apart.
    const t = result.times;
    expect(t[beats]! - t[0]!).toBeCloseTo(passSec + gapSec, 3);
    expect(t[2 * beats]! - t[beats]!).toBeCloseTo(passSec + gapSec, 3);
    expect(result.clickPeak, 'no click sounds twice at a seam').toBeLessThan(1.05);
    expect(result.stray, 'nothing sounds between beats, at a seam or in a gap').toBeLessThan(0.05);
  });
}

test('a speed change 100 ms before the seam: the wrap is on time, the next pass at 75%', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await harness(page);
  const passSec = LOOP_BARS * 4 * BEAT;
  const seam = PLAY_LEAD + passSec;
  const result = await drift(page, {
    ...TRACK,
    startBar: LOOP_START,
    rate: 1,
    loop: { bars: LOOP_BARS, gapSec: 0 },
    change: { sec: seam - 0.1, rate: 0.75 },
    renderSec: seam + passSec / 0.75 + 8 * BEAT + 0.6,
  });
  expect(result.voice).toMatch(/^stretch, /);
  const ms = result.offsets.map((sec) => sec * 1000);
  const worst = Math.max(...ms.map(Math.abs));
  const beats = LOOP_BARS * 4;
  const t = result.times;
  const seamLevel = result.levels[beats + 4]! / result.levels[beats + 5]!;
  const slowBeat = t[beats + 4]! - t[beats + 3]!;
  console.log(
    `change before seam: ${ms.length} beats, worst ${worst.toFixed(2)} ms, wrap at ` +
      `${(t[beats]! - seam).toFixed(4)} s, level ${seamLevel.toFixed(2)}, beat ${slowBeat.toFixed(4)} s`,
  );
  expect(worst, 'every beat within ±5 ms').toBeLessThanOrEqual(5);
  expect(Math.abs(t[beats]! - seam), 'the wrap lands on time').toBeLessThan(0.005);
  expect(seamLevel, 'the pass plays the loop’s second bar').toBeCloseTo(
    barLevel(LOOP_START + 1),
    1,
  );
  // 250 ms after the wrap (once it has started, S2) the pass is at 75%.
  expect(slowBeat).toBeCloseTo(BEAT / 0.75, 3);
  expect(t[2 * beats]! - t[beats]!).toBeCloseTo(0.25 + (passSec - 0.25) / 0.75, 3);
});

// PR 22 review: a speed change in a gap slowed the drums but not the recording.
test('a speed change in a 1 s gap: the next pass plays at 75%, recording and click together', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await harness(page);
  const passSec = LOOP_BARS * 4 * BEAT;
  const seam = PLAY_LEAD + passSec;
  const result = await drift(page, {
    ...TRACK,
    startBar: LOOP_START,
    rate: 1,
    loop: { bars: LOOP_BARS, gapSec: 1 },
    change: { sec: seam + 0.3, rate: 0.75 },
    renderSec: seam + 1 + 8 * (BEAT / 0.75) + 0.6,
  });
  expect(result.voice).toMatch(/^stretch, /);
  const ms = result.offsets.map((sec) => sec * 1000);
  const worst = Math.max(...ms.map(Math.abs));
  const beats = LOOP_BARS * 4;
  const t = result.times;
  const level = result.levels[beats + 4]! / result.levels[beats + 5]!;
  console.log(
    `change in gap: ${ms.length} beats, worst ${worst.toFixed(2)} ms, pass at ` +
      `${(t[beats]! - seam - 1).toFixed(4)} s, beat ${(t[beats + 1]! - t[beats]!).toFixed(4)} s, ` +
      `level ${level.toFixed(2)}, stray ${result.stray.toFixed(4)}`,
  );
  expect(ms.length).toBeGreaterThanOrEqual(beats + 8);
  expect(worst, 'every beat within ±5 ms of the recording').toBeLessThanOrEqual(5);
  expect(Math.abs(t[beats]! - (seam + 1))).toBeLessThan(0.001);
  expect(t[beats + 1]! - t[beats]!).toBeCloseTo(BEAT / 0.75, 3);
  expect(level, 'the pass plays the loop’s second bar').toBeCloseTo(barLevel(LOOP_START + 1), 1);
  expect(result.stray, 'the gap stays silent').toBeLessThan(0.05);
});

test('slowed down to 75%, a tone keeps its pitch (within 1%)', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('./404');
  await page.setContent('<!doctype html><title>tone</title>');
  const suspendable = await page.evaluate(
    () => typeof OfflineAudioContext.prototype.suspend === 'function',
  );
  test.skip(!suspendable, 'needs OfflineAudioContext.suspend');
  await page.addScriptTag({ content: bundle });
  const result = await page.evaluate(() =>
    (
      window as unknown as {
        GMDrift: { measureTone: (rate: number) => Promise<ToneResult> };
      }
    ).GMDrift.measureTone(0.75),
  );
  expect(result.voice).toMatch(/^stretch, /);
  console.log(`440 Hz at 75%: ${result.frequency.toFixed(2)} Hz`);
  expect(Math.abs(result.frequency - 440) / 440).toBeLessThan(0.01);
});

test('above 100% the recording is silent and the drum guide plays (drums switched off)', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('./404');
  await page.setContent('<!doctype html><title>fast</title>');
  const suspendable = await page.evaluate(
    () => typeof OfflineAudioContext.prototype.suspend === 'function',
  );
  test.skip(!suspendable, 'needs OfflineAudioContext.suspend');
  await page.addScriptTag({ content: bundle });
  const result = await page.evaluate(() =>
    (
      window as unknown as { GMDrift: { measureFast: () => Promise<FastResult> } }
    ).GMDrift.measureFast(),
  );
  expect(result.voice).toMatch(/^stretch, /);
  console.log(
    `100%: busy ${result.before.busy.toFixed(3)}, peak ${result.before.peak.toFixed(2)}; ` +
      `125%: busy ${result.after.busy.toFixed(3)}, peak ${result.after.peak.toFixed(2)}`,
  );
  // 100%: the tone throughout (amplitude 0.5), no drum hit on top of it.
  expect(result.before.busy).toBeGreaterThan(0.8);
  expect(result.before.peak).toBeLessThan(0.6);
  // 125%: the drum hits (5 ms blocks, 2.5 a second), silence between them.
  expect(result.after.peak).toBeGreaterThan(0.9);
  expect(result.after.busy).toBeLessThan(0.03);
});
