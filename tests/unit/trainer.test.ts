// SPDX-License-Identifier: GPL-2.0-only
// Phase 6B: the speed trainer. A loop starts slow and goes a step faster after every few
// passes, each pass at one speed, up to the target.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { PlaybackController } from '../../src/core/playback/controller.ts';
import { mediaSegments } from '../../src/core/playback/plan.ts';
import { afterPass, cleanTrainer } from '../../src/core/playback/trainer.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { scoreTimeline } from '../../src/core/score/timeline.ts';
import { TimeMap } from '../../src/core/sync/timeMap.ts';
import { FakeOut, FakeTimers } from './fakes.ts';

const TRAINER = { startRate: 0.7, step: 0.1, everyPasses: 2, targetRate: 0.95 };

describe('trainer steps', () => {
  it('goes up after every N passes, never past the target', () => {
    const rates: number[] = [];
    let state = { rate: TRAINER.startRate, passes: 0 };
    for (let pass = 0; pass < 9; pass++) {
      rates.push(state.rate);
      state = afterPass(TRAINER, state.rate, state.passes + 1);
    }
    expect(rates).toEqual([0.7, 0.7, 0.8, 0.8, 0.9, 0.9, 0.95, 0.95, 0.95]);
  });

  it('keeps settings in range; a target below the start means no ramp', () => {
    expect(cleanTrainer({ startRate: 0.2, step: 0.5, everyPasses: 0, targetRate: 2 })).toEqual({
      startRate: 0.5,
      step: 0.2,
      everyPasses: 1,
      targetRate: 1.5,
    });
    const flat = cleanTrainer({ ...TRAINER, startRate: 0.9, targetRate: 0.8 });
    expect(flat.targetRate).toBe(0.9);
    expect(afterPass(flat, 0.9, 5)).toEqual({ rate: 0.9, passes: 5 });
  });
});

describe('trainer in playback', () => {
  const setup = (withRecording = false) => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = scoreTimeline(
      arrangementOf(
        planFromSongJson(readFileSync('examples/song-structure.json', 'utf8'), 's.json').items[0]!
          .record!,
      )!,
    );
    if (withRecording) {
      const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
      controller.load(timeline, { source, timeMap: TimeMap.constant(90, 2.5) });
    } else controller.load(timeline);
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 0 });
    return { out, timers, controller, timeline };
  };
  /** The speed of each pass planned so far, and when each starts. */
  const passes = (controller: PlaybackController) =>
    (controller.diagnostics()['plan'] as ReturnType<typeof mediaSegments>)
      .filter((s) => s.kind === 'media')
      .map((s) => ({ rate: s.rate, from: s.ctxFrom }));

  it('Play starts at the start speed; every 2 passes the next is faster; whole passes', async () => {
    const { out, timers, controller } = setup();
    controller.setRate(1);
    controller.setTrainer(TRAINER);
    await controller.play();
    expect(controller.snapshot.rate).toBe(0.7);
    timers.run(out, 60);
    const planned = passes(controller);
    expect(planned.map((p) => p.rate).slice(0, 8)).toEqual([
      0.7, 0.7, 0.8, 0.8, 0.9, 0.9, 0.95, 0.95,
    ]);
    // Each pass at one speed: a new speed starts only where a pass does.
    for (let i = 1; i < planned.length; i++) {
      expect(planned[i]!.from).toBeGreaterThan(planned[i - 1]!.from);
    }
  });

  it('shows the new speed only once its pass starts', async () => {
    const { out, timers, controller } = setup();
    controller.setTrainer(TRAINER);
    await controller.play();
    const seen: number[] = [];
    controller.subscribe((s) => seen.push(s.rate));
    // Run until the third pass (the first at 80%) has been planned but not reached.
    let third: number | undefined;
    while (third === undefined) {
      timers.run(out, 0.05);
      third = passes(controller)[2]?.from;
    }
    expect(out.currentTime).toBeLessThan(third);
    expect(controller.snapshot.rate).toBe(0.7);
    timers.run(out, third - out.currentTime + 0.05);
    expect(controller.snapshot.rate).toBe(0.8);
    expect(seen.at(-1)).toBe(0.8);
  });

  it('the speed playing chosen again keeps the step planned: shown when it is heard', async () => {
    const { out, timers, controller } = setup();
    controller.setTrainer(TRAINER);
    await controller.play();
    let third: number | undefined;
    while (third === undefined) {
      timers.run(out, 0.05);
      third = passes(controller)[2]?.from;
    }
    controller.setRate(0.7); // e.g. - at the slowest speed
    timers.run(out, third - out.currentTime + 0.05);
    expect(passes(controller)[2]!.rate).toBe(0.8);
    expect(controller.snapshot.rate).toBe(0.8);
    timers.run(out, 40);
    expect(
      passes(controller)
        .map((p) => p.rate)
        .slice(0, 6),
    ).toEqual([0.7, 0.7, 0.8, 0.8, 0.9, 0.9]);
  });

  it('the recording changes speed at the seam, with the drums', async () => {
    const { out, timers, controller } = setup(true);
    controller.setTrainer({ ...TRAINER, everyPasses: 1 });
    await controller.play();
    timers.run(out, 30);
    const plays = out.recordingPlays.map(([, , rate]) => rate);
    expect(plays.slice(0, 4)).toEqual([0.7, 0.8, 0.9, 0.95]);
    const planned = passes(controller);
    out.recordingPlays.slice(1, 4).forEach(([when], i) => {
      expect(when).toBeCloseTo(planned[i + 1]!.from, 9);
    });
  });

  it('a resume after Pause carries on at the speed heard; a new Play starts slow again', async () => {
    const { out, timers, controller } = setup();
    controller.setTrainer({ ...TRAINER, everyPasses: 1 });
    await controller.play();
    while (controller.snapshot.rate < 0.9) timers.run(out, 0.05);
    controller.pause(out.currentTime * 1000);
    await controller.play();
    expect(controller.snapshot.rate).toBe(0.9);
    controller.stop();
    await controller.play();
    expect(controller.snapshot.rate).toBe(0.7);
  });

  it('a speed set while training is where it goes on from', async () => {
    const { out, timers, controller } = setup();
    controller.setTrainer({ ...TRAINER, everyPasses: 1, targetRate: 1 });
    await controller.play();
    timers.run(out, 1);
    controller.setRate(0.6);
    timers.run(out, 40);
    // The pass playing slows from a moment on (two parts), then the steps go on from 60%.
    const rates = passes(controller).map((p) => p.rate);
    expect(rates.slice(0, 4)).toEqual([0.7, 0.6, 0.7, 0.8]);
  });

  it('another track picked while training carries on at the speed reached (Phase 6D)', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setTrainer({ ...TRAINER, everyPasses: 1, targetRate: 1 });
    await controller.play();
    while (controller.snapshot.rate < 0.9) timers.run(out, 0.05);
    // What Practice does on a track switch: stop, load the other track, on from the bar.
    controller.stop();
    controller.load(timeline, null, { keepStart: true });
    controller.seekMeasure(2);
    await controller.play({ carryOn: true });
    expect(controller.snapshot.rate).toBe(0.9);
    timers.run(out, 20);
    expect(passes(controller).map((p) => p.rate)).toEqual(expect.arrayContaining([0.9, 1]));
    expect(passes(controller)[0]!.rate).toBe(0.9);
  });

  it('does nothing without a loop, or when turned off', async () => {
    const { out, timers, controller } = setup();
    controller.setLoop(null);
    controller.setRate(0.9);
    controller.setTrainer(TRAINER);
    await controller.play();
    expect(controller.snapshot.rate).toBe(0.9);
    controller.stop();
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 0 });
    controller.setTrainer(null);
    await controller.play();
    timers.run(out, 20);
    expect(new Set(passes(controller).map((p) => p.rate))).toEqual(new Set([0.9]));
  });
});
