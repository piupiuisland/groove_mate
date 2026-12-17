// SPDX-License-Identifier: GPL-2.0-only
// Faster than 100% with a recording: the recording is silent and the drum guide plays instead
// (RECORDING_MAX_RATE), with the click as set.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { joinSpans, PlaybackController } from '../../src/core/playback/controller.ts';
import type { MediaSegment } from '../../src/core/playback/plan.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { scoreTimeline } from '../../src/core/score/timeline.ts';
import { TimeMap } from '../../src/core/sync/timeMap.ts';
import { FakeOut, FakeTimers } from './fakes.ts';

const setup = (withRecording = true) => {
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
  // With a recording the drum guide is off (the recording has the drums).
  controller.setMix({ drums: !withRecording });
  return { out, timers, controller };
};
/** The media segments planned so far (the passes, and their parts at each speed). */
const plan = (c: PlaybackController) =>
  (c.diagnostics()['plan'] as { kind: string }[]).filter(
    (s): s is MediaSegment => s.kind === 'media',
  );
const inside = (when: number, s: MediaSegment) => when >= s.ctxFrom && when < s.ctxTo;
const muted = (out: FakeOut, s: MediaSegment) =>
  out.recordingMutes.some(([from, to]) => from <= s.ctxFrom && to >= s.ctxTo);

describe('above 100% with a recording: drums and click only', () => {
  it('at 125% the recording is muted throughout and the drums play on the guide bus', async () => {
    const { out, timers, controller } = setup();
    controller.setRate(1.25);
    await controller.play();
    timers.run(out, 3);
    const [pass] = plan(controller);
    expect(pass!.rate).toBe(1.25);
    expect(muted(out, pass!)).toBe(true);
    const drums = out.hits.filter((h) => h.bus === 'drums' || h.bus === 'guide');
    expect(drums.length).toBeGreaterThan(0);
    expect(new Set(drums.map((h) => h.bus))).toEqual(new Set(['guide']));
    // Heard at the drums' volume though the drums are off; the drums' own bus stays off.
    expect(out.gains['guide']).toBeGreaterThan(0);
    expect(out.gains['drums']).toBe(0);
  });

  it('at 100% the recording plays and the drums stay off', async () => {
    const { out, timers, controller } = setup();
    await controller.play();
    timers.run(out, 3);
    expect(out.recordingMutes).toEqual([]);
    expect(out.hits.filter((h) => h.bus === 'guide')).toEqual([]);
  });

  it('a change to 120% while playing mutes the recording from the change on', async () => {
    const { out, timers, controller } = setup();
    await controller.play();
    timers.run(out, 2);
    controller.setRate(1.2);
    timers.run(out, 2);
    const [slow, fast] = plan(controller);
    expect(slow!.rate).toBe(1);
    expect(fast!.rate).toBe(1.2);
    expect(muted(out, fast!)).toBe(true);
    expect(out.recordingMutes.some(([, to]) => to > slow!.ctxFrom && to <= slow!.ctxTo)).toBe(
      false,
    );
    const guide = out.hits.filter((h) => h.bus === 'guide');
    expect(guide.length).toBeGreaterThan(0);
    expect(guide.every((h) => inside(h.when, fast!))).toBe(true);
    // Back to 100%: the recording is heard again from that change.
    controller.setRate(1);
    timers.run(out, 2);
    const back = plan(controller).at(-1)!;
    expect(back.rate).toBe(1);
    expect(muted(out, back)).toBe(false);
  });

  it('the trainer going past 100%: the passes above it are muted, those up to it are not', async () => {
    const { out, timers, controller } = setup();
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 0 });
    controller.setTrainer({ startRate: 0.9, step: 0.1, everyPasses: 1, targetRate: 1.2 });
    // Every mute sent (those long over are dropped from later lists).
    const sent: [number, number][] = [];
    const set = out.setRecordingMutes.bind(out);
    out.setRecordingMutes = (mutes) => {
      set(mutes);
      sent.push(...out.recordingMutes);
    };
    await controller.play();
    timers.run(out, 30);
    out.recordingMutes = sent;
    const passes = plan(controller);
    expect(passes.slice(0, 4).map((p) => p.rate)).toEqual([0.9, 1, 1.1, 1.2]);
    for (const p of passes) {
      if (p.ctxFrom > out.currentTime + 1) continue; // not yet sent
      expect(muted(out, p)).toBe(p.rate > 1);
      const drums = out.hits.filter(
        (h) => (h.bus === 'drums' || h.bus === 'guide') && inside(h.when, p),
      );
      expect(drums.every((h) => h.bus === (p.rate > 1 ? 'guide' : 'drums'))).toBe(true);
    }
    // The recording runs on (silent) at the pass's speed, so it is in place again at 100%.
    expect(out.recordingPlays.map(([, , rate]) => rate).slice(0, 4)).toEqual([0.9, 1, 1.1, 1.2]);
  });

  it('without a recording, nothing changes: the drums play on their own bus at any speed', async () => {
    const { out, timers, controller } = setup(false);
    controller.setRate(1.5);
    await controller.play();
    timers.run(out, 2);
    expect(out.hits.some((h) => h.bus === 'drums')).toBe(true);
    expect(out.hits.some((h) => h.bus === 'guide')).toBe(false);
  });
});

describe('joinSpans', () => {
  it('joins stretches that touch or overlap, in order', () => {
    expect(
      joinSpans([
        [5, 6],
        [1, 2],
        [2, 3],
        [2.5, 4],
      ]),
    ).toEqual([
      [1, 4],
      [5, 6],
    ]);
    expect(joinSpans([])).toEqual([]);
  });
});
