// SPDX-License-Identifier: GPL-2.0-only
// PR 3B: count-in and loops, without audio: the plan, the scheduler, the controller, and
// which pass a click on a bar picks.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { parseBackup } from '../../src/core/groove/library.ts';
import { PlaybackController } from '../../src/core/playback/controller.ts';
import {
  appendPass,
  continueTo,
  mediaAt,
  mediaSegments,
  nextMedia,
  planEnd,
} from '../../src/core/playback/plan.ts';
import { Scheduler } from '../../src/core/playback/scheduler.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { pickPlayed, rangeOf, resolveRange } from '../../src/core/score/loopRange.ts';
import { buildSequence } from '../../src/core/score/sequence.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import { scoreTimeline, type ScoreTimeline } from '../../src/core/score/timeline.ts';
import { TimeMap } from '../../src/core/sync/timeMap.ts';
import { FakeOut, FakeTimers } from './fakes.ts';

const songOf = (name: string) => {
  const plan = planFromSongJson(readFileSync(`examples/${name}.json`, 'utf8'), `${name}.json`);
  return arrangementOf(plan.items[0]!.record!)!;
};

/** Seconds per measure at the score tempo. */
const barSec = (t: ScoreTimeline) => (t.measureTicks / PPQ) * (60 / t.quarterBpm);

describe('plan: count-in and gap segments', () => {
  it('puts a gap, then the count-in clicks, then the media', () => {
    const plan = appendPass(
      { segments: [] },
      {
        mediaFrom: 2,
        mediaTo: 4,
        rate: 0.5,
        gapSec: 1,
        countIn: { beatSec: 0.5, accents: [true, false, false, false] },
      },
      10,
    );
    expect(plan.segments.map((s) => [s.kind, s.ctxFrom, s.ctxTo])).toEqual([
      ['gap', 10, 11],
      ['countIn', 11, 13],
      ['media', 13, 17],
    ]);
    const countIn = plan.segments[1]!;
    expect(countIn.kind === 'countIn' && countIn.clicks.map((c) => c.at)).toEqual([
      11, 11.5, 12, 12.5,
    ]);
    expect(mediaAt(plan, 10.5)).toBeNull();
    expect(mediaAt(plan, 12)).toBeNull();
    expect(mediaAt(plan, 15)).toBe(3);
    expect(nextMedia(plan, 10.5)?.mediaFrom).toBe(2);
    expect(planEnd(plan)).toBe(17);
  });

  it('adds a loop pass at the end; carries the media on to a new end', () => {
    let plan = appendPass({ segments: [] }, { mediaFrom: 0, mediaTo: 4, rate: 1 }, 1);
    plan = appendPass(plan, { mediaFrom: 0, mediaTo: 4, rate: 1 });
    expect(mediaSegments(plan).map((s) => [s.ctxFrom, s.mediaFrom])).toEqual([
      [1, 0],
      [5, 0],
    ]);
    // A loop turned off at ctx 3: the first pass now runs to media 10; the second is gone.
    const longer = continueTo(plan, 3, 10)!;
    expect(longer.segments).toEqual([
      { kind: 'media', ctxFrom: 1, ctxTo: 11, mediaFrom: 0, mediaTo: 10, rate: 1 },
    ]);
    expect(continueTo(plan, 3, 1)).toBeNull(); // already past the new end
    const gapped = appendPass(plan, { mediaFrom: 0, mediaTo: 4, rate: 1, gapSec: 1 });
    expect(continueTo(gapped, 9.5, 10)).toBeNull(); // in the gap
  });

  it('schedules count-in clicks and plays the items again on each pass', () => {
    const items = [0, 1, 2, 3].map((media) => ({ media }));
    let plan = appendPass(
      { segments: [] },
      { mediaFrom: 1, mediaTo: 3, rate: 1, countIn: { beatSec: 0.5, accents: [true, false] } },
      0,
    );
    plan = appendPass(plan, { mediaFrom: 1, mediaTo: 3, rate: 1, gapSec: 1 });
    const got: string[] = [];
    const scheduler = new Scheduler(
      items,
      plan,
      (item, at) => got.push(`${item.media}@${at}`),
      (click) => got.push(`${click.accent ? 'ONE' : 'one'}@${click.at}`),
    );
    scheduler.pump(100);
    expect(got).toEqual(['ONE@0', 'one@0.5', '1@1', '2@2', '1@4', '2@5']);
    expect(scheduler.done).toBe(true);
    // A pass added after the scheduler ran out is played from its own start.
    scheduler.setPlan(appendPass(plan, { mediaFrom: 2, mediaTo: 4, rate: 1 }));
    scheduler.pump(100);
    expect(got.slice(6)).toEqual(['2@6', '3@7']);
  });
});

describe('count-in (PR 3B)', () => {
  const setup = () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = scoreTimeline(songOf('basic-rock-beat'));
    controller.load(timeline);
    return { out, timers, controller, timeline };
  };

  it('clicks one bar at the score tempo, then the song starts on the beat after it', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setCountIn({ bars: 1 });
    await controller.play();
    timers.run(out, barSec(timeline) + 0.5);
    const count = out.hits.filter((h) => h.bus === 'count');
    const beat = (timeline.beatTicks / PPQ) * (60 / timeline.quarterBpm);
    expect(count.map((h) => h.note)).toEqual([76, 77, 77, 77]);
    count.forEach((h, i) => expect(h.when - count[0]!.when).toBeCloseTo(i * beat, 9));
    const firstClick = out.hits.find((h) => h.bus === 'click')!;
    expect(firstClick.when - count[3]!.when).toBeCloseTo(beat, 9);
  });

  it('counts down while heard, and a start mid-bar counts in to that beat', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setCountIn({ bars: 1 });
    await controller.play();
    const perf = () => out.currentTime * 1000;
    timers.run(out, 0.15);
    expect(controller.positionAt(perf())?.countIn).toBe(4);
    const beat = (timeline.beatTicks / PPQ) * (60 / timeline.quarterBpm);
    timers.run(out, 3 * beat);
    expect(controller.positionAt(perf())?.countIn).toBe(1);
    timers.run(out, beat);
    expect(controller.positionAt(perf())).toMatchObject({ measure: 0 });
    expect(controller.positionAt(perf())?.countIn).toBeUndefined();

    // Paused on beat 3: one bar, plus the two beats before it, accented on the bar lines.
    timers.run(out, 2 * beat);
    controller.pause(perf());
    expect(controller.snapshot.resumeTick).toBe(2 * timeline.beatTicks);
    out.hits = [];
    await controller.play();
    timers.run(out, 0.15 + 6 * beat);
    expect(out.hits.filter((h) => h.bus === 'count').map((h) => h.note)).toEqual([
      76, 77, 77, 77, 76, 77,
    ]);
  });

  it('spaces the clicks by the recording’s local beat, slowed down with it', async () => {
    const { out, timers, controller, timeline } = setup();
    const timeMap = TimeMap.constant(90, 2.5);
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    controller.load(timeline, { source, timeMap });
    controller.setCountIn({ bars: 2 });
    controller.setRate(0.75);
    await controller.play();
    timers.run(out, 8);
    const count = out.hits.filter((h) => h.bus === 'count');
    expect(count).toHaveLength(8);
    const beat = 60 / 90 / 0.75;
    expect(count[1]!.when - count[0]!.when).toBeCloseTo(beat, 9);
    // The recording comes in one beat after the last click, at bar 1.
    const [when, offset, rate] = out.recordingPlays[0]!;
    expect(when - count[7]!.when).toBeCloseTo(beat, 9);
    expect([offset, rate]).toEqual([2.5, 0.75]);
  });

  it('is heard with the click off, at the click’s volume', () => {
    const { out, controller } = setup();
    controller.setVolumes({ click: 0.5 });
    controller.setMix({ click: false });
    expect(out.gains).toMatchObject({ click: 0, count: 0.25 });
  });
});

describe('loops (PR 3B)', () => {
  const setup = () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = scoreTimeline(songOf('song-structure'));
    controller.load(timeline);
    return { out, timers, controller, timeline };
  };
  const withRecording = (s: ReturnType<typeof setup>) => {
    const timeMap = TimeMap.constant(90, 2.5);
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    s.controller.load(s.timeline, { source, timeMap });
    return timeMap;
  };

  it('plays a 4-bar loop again and again: the same hits, a pass length apart', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: 0 });
    await controller.play();
    expect(controller.snapshot.startTick).toBe(2 * timeline.measureTicks);
    const pass = 4 * barSec(timeline);
    timers.run(out, 3 * pass + 0.5);
    expect(controller.snapshot.status).toBe('playing');
    const start = out.hits[0]!.when;
    const inPass = (k: number) =>
      out.hits.filter(
        (h) => h.when >= start + k * pass - 1e-9 && h.when < start + (k + 1) * pass - 1e-9,
      );
    const first = inPass(0).map((h) => [h.note, h.bus, h.when - start]);
    expect(first.length).toBeGreaterThan(0);
    for (const k of [1, 2]) {
      const again = inPass(k).map((h) => [h.note, h.bus, h.when - start - k * pass]);
      expect(again.map(([n, b]) => [n, b])).toEqual(first.map(([n, b]) => [n, b]));
      again.forEach((h, i) => expect(h[2] as number).toBeCloseTo(first[i]![2] as number, 9));
    }
    const ticks = (2 * timeline.measureTicks) / PPQ;
    const hitsOfLoop = timeline.drums.filter(
      (e) => e.tick >= ticks * PPQ && e.tick < 6 * timeline.measureTicks,
    );
    expect(inPass(0).filter((h) => h.bus === 'drums')).toHaveLength(hitsOfLoop.length);
    // The heard position stays inside the loop.
    expect(controller.positionAt(out.currentTime * 1000)!.measure).toBeGreaterThanOrEqual(2);
  });

  it('wraps the recording at the seam, each change sent after the one before has started', async () => {
    const s = setup();
    const { out, timers, controller, timeline } = s;
    const timeMap = withRecording(s);
    controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: 0 });
    await controller.play();
    const passSec =
      timeMap.mediaAt(6 * timeline.measureTicks) - timeMap.mediaAt(2 * timeline.measureTicks);
    timers.run(out, 3 * passSec);
    const plays = out.recordingPlays;
    expect(plays.length).toBe(4); // Play, and the wraps added a second ahead
    const start = plays[0]![0];
    plays.forEach(([when, offset, rate], k) => {
      expect(when - start).toBeCloseTo(k * passSec, 9);
      expect(offset).toBeCloseTo(timeMap.mediaAt(2 * timeline.measureTicks), 9);
      expect(rate).toBe(1);
    });
    // No gap: no stop, the voice jumps back (load() stopped it, at once, before Play).
    expect(out.recordingStopsAt.filter((t) => t !== undefined)).toEqual([]);
  });

  it('with a gap: the recording jumps at the seam to before the loop, muted until the pass', async () => {
    const s = setup();
    const { out, timers, controller, timeline } = s;
    const timeMap = withRecording(s);
    controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: 1 });
    await controller.play();
    const loopStart = timeMap.mediaAt(2 * timeline.measureTicks);
    const passSec = timeMap.mediaAt(6 * timeline.measureTicks) - loopStart;
    const start = out.recordingPlays[0]![0];
    const seam = start + passSec;
    timers.run(out, seam + 0.5 - out.currentTime);
    // Muted through the gap (over ones are forgotten later).
    expect(out.recordingMutes.at(-1)![0]).toBeCloseTo(seam, 9);
    expect(out.recordingMutes.at(-1)![1]).toBeCloseTo(seam + 1, 9);
    timers.run(out, 2 * (passSec + 1) - out.currentTime);
    // No stop and restart: one jump per pass, 1 s of recording before the loop's start.
    expect(out.recordingStopsAt.filter((t) => t !== undefined)).toEqual([]);
    const [when, offset, rate] = out.recordingPlays[1]!;
    expect(when).toBeCloseTo(seam, 9);
    expect(offset).toBeCloseTo(loopStart - 1, 9);
    expect(rate).toBe(1);
    // No click in the gap.
    const inGap = out.hits.filter((h) => h.when > seam + 1e-9 && h.when < seam + 1 - 1e-9);
    expect(inGap).toEqual([]);
    // Stop lifts the mutes (FakeOut: a stop now).
    controller.stop();
    expect(out.recordingStopsAt.at(-1)).toBeUndefined();
  });

  it('a gap is 0, or 0.5 to 4 s', () => {
    const { controller } = setup();
    controller.setLoop({ from: 0, to: 1, enabled: true, gapSec: 0.1 });
    expect(controller.snapshot.loop?.gapSec).toBe(0.5);
    controller.setLoop({ from: 5, to: 1, enabled: true, gapSec: 9 });
    expect(controller.snapshot.loop).toMatchObject({ from: 1, to: 5, gapSec: 4 });
  });

  it('counts in before each pass when asked', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setCountIn({ bars: 1, eachLoop: true });
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 0 });
    await controller.play();
    timers.run(out, 3 * 3 * barSec(timeline));
    const count = out.hits.filter((h) => h.bus === 'count');
    expect(count.length).toBeGreaterThanOrEqual(12); // before Play, and before each pass
    const bar = barSec(timeline);
    expect(count[4]!.when - count[0]!.when).toBeCloseTo(3 * bar, 9);
  });

  it('a speed change 100 ms before the seam: the wrap is on time, the pass then slows', async () => {
    const s = setup();
    const { out, timers, controller, timeline } = s;
    const timeMap = withRecording(s);
    controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: 0 });
    await controller.play();
    const passSec =
      timeMap.mediaAt(6 * timeline.measureTicks) - timeMap.mediaAt(2 * timeline.measureTicks);
    const start = out.recordingPlays[0]![0];
    const seam = start + passSec;
    timers.run(out, seam - 0.1 - out.currentTime);
    controller.setRate(0.75);
    timers.run(out, 1);
    const plays = out.recordingPlays;
    expect(plays[1]![0]).toBeCloseTo(seam, 9); // the wrap, as sent before the change
    const [when, offset, rate] = plays[2]!;
    expect(rate).toBe(0.75);
    expect(when - seam).toBeCloseTo(0.25, 9); // after the wrap has started (S2)
    expect(offset).toBeCloseTo(timeMap.mediaAt(2 * timeline.measureTicks) + 0.25, 9);
    // The next seam comes at the slower rate.
    timers.run(out, passSec / 0.75);
    const next = plays[3]!;
    expect(next[0]).toBeCloseTo(when + (passSec - 0.25) / 0.75, 9);
    expect(next[2]).toBe(0.75);
  });

  // PR 22 review: a speed change in a gap (or a count-in) before a pass slowed the drums but
  // not the recording, for the whole pass.
  for (const lead of ['gap', 'count-in'] as const) {
    it(`a speed change in a ${lead} before a pass slows the recording with the drums`, async () => {
      const s = setup();
      const { out, timers, controller, timeline } = s;
      const timeMap = withRecording(s);
      if (lead === 'count-in') controller.setCountIn({ bars: 1, eachLoop: true });
      controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: lead === 'gap' ? 1 : 0 });
      await controller.play();
      const loopStart = timeMap.mediaAt(2 * timeline.measureTicks);
      const passSec = timeMap.mediaAt(6 * timeline.measureTicks) - loopStart;
      const plan = () => controller.diagnostics()['plan'] as { kind: string; ctxFrom: number }[];
      const firstMedia = plan().find((g) => g.kind === 'media')!.ctxFrom;
      const seam = firstMedia + passSec;
      timers.run(out, seam + 0.3 - out.currentTime);
      controller.setRate(0.75);
      timers.run(out, 0.1);
      const pass = plan().at(-1)!;
      expect(pass).toMatchObject({ kind: 'media', rate: 0.75 });
      // The recording starts the pass at 75%, at the pass's start (the wrap had started).
      const [when, offset, rate] = out.recordingPlays.at(-1)!;
      expect(rate).toBe(0.75);
      expect(when).toBeCloseTo(pass.ctxFrom, 9);
      expect(offset).toBeCloseTo(loopStart, 9);
      expect(when - (seam + 0.3)).toBeGreaterThan(0.12); // ahead of Signalsmith's latency
      // The drums' first hit of the pass is there too, and the next at 75%.
      timers.run(out, pass.ctxFrom + 2 - out.currentTime);
      const after = out.hits.filter((h) => h.bus === 'drums' && h.when >= pass.ctxFrom - 1e-9);
      expect(after[0]!.when).toBeCloseTo(pass.ctxFrom, 9);
      const first = timeline.drums.find((e) => e.tick >= 2 * timeline.measureTicks)!;
      const second = timeline.drums.find((e) => e.tick > first.tick)!;
      expect(after.find((h) => h.when > after[0]!.when + 1e-9)!.when - after[0]!.when).toBeCloseTo(
        (timeMap.mediaAt(second.tick) - timeMap.mediaAt(first.tick)) / 0.75,
        9,
      );
    });
  }

  it('a speed change just before a gap’s seam: the wrap at the seam, at the new speed', async () => {
    const s = setup();
    const { out, timers, controller, timeline } = s;
    const timeMap = withRecording(s);
    controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: 1 });
    await controller.play();
    const loopStart = timeMap.mediaAt(2 * timeline.measureTicks);
    const passSec = timeMap.mediaAt(6 * timeline.measureTicks) - loopStart;
    const seam = out.recordingPlays[0]![0] + passSec;
    // 0.2 s before the seam: too late for the pass heard, so from the next one (its gap).
    timers.run(out, seam - 0.2 - out.currentTime);
    controller.setRate(0.75);
    timers.run(out, 0.6);
    const [when, offset, rate] = out.recordingPlays.at(-1)!;
    expect(when).toBeCloseTo(seam, 9); // still the wrap at the seam, muted through the gap
    expect(rate).toBe(0.75);
    expect(offset).toBeCloseTo(loopStart - 0.75, 9); // reaches the loop's start after 1 s
  });

  // Code review of #22: the next pass is added 1 s ahead, and a change in that second went
  // only to it, as if it were a change still waiting.
  it('a speed change 0.8 s before a seam changes the pass heard, 250 ms on', async () => {
    const s = setup();
    const { out, timers, controller, timeline } = s;
    const timeMap = withRecording(s);
    controller.setLoop({ from: 2, to: 5, enabled: true, gapSec: 0 });
    await controller.play();
    const loopStart = timeMap.mediaAt(2 * timeline.measureTicks);
    const passSec = timeMap.mediaAt(6 * timeline.measureTicks) - loopStart;
    const start = out.recordingPlays[0]![0];
    const seam = start + passSec;
    timers.run(out, seam - 0.8 - out.currentTime);
    const plays = out.recordingPlays.length; // the wrap is already with Signalsmith
    const changedAt = out.currentTime + 0.25;
    controller.setRate(0.75);
    timers.run(out, 4);
    // The change replaced the pending wrap, at once; the wrap came again after it started.
    const [when, offset, rate] = out.recordingPlays[plays]!;
    expect([when, rate]).toEqual([changedAt, 0.75]);
    expect(offset).toBeCloseTo(loopStart + (changedAt - start), 9);
    const newSeam = changedAt + (seam - changedAt) / 0.75;
    const [wrapAt, wrapOffset, wrapRate] = out.recordingPlays[plays + 1]!;
    expect(wrapAt).toBeCloseTo(newSeam, 9);
    expect([wrapOffset, wrapRate]).toEqual([loopStart, 0.75]);
    expect(wrapAt - changedAt).toBeGreaterThan(0.12);
    // The drums: the pass's downbeat lands on the new seam.
    const downbeat = out.hits.find((h) => h.note === 76 && Math.abs(h.when - newSeam) < 1e-9);
    expect(downbeat).toBeDefined();
  });

  it('a count-in not yet heard is spaced for the speed it leads into', async () => {
    const s = setup();
    const { out, timers, controller, timeline } = s;
    withRecording(s);
    controller.setCountIn({ bars: 1, eachLoop: true });
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 1 });
    // At Play, before the count-in starts.
    await controller.play();
    controller.setRate(0.75);
    const beat = 60 / 90;
    timers.run(out, (4 * beat) / 0.75 + 0.5);
    let count = out.hits.filter((h) => h.bus === 'count');
    expect(count[1]!.when - count[0]!.when).toBeCloseTo(beat / 0.75, 9);
    expect(out.recordingPlays.at(-1)![0]).toBeCloseTo(count[3]!.when + beat / 0.75, 9);
    // In the gap before the next pass's count-in: that count-in too.
    const plan = () =>
      controller.diagnostics()['plan'] as { kind: string; ctxFrom: number; ctxTo: number }[];
    timers.run(out, plan().find((g) => g.kind === 'media')!.ctxTo - 0.5 - out.currentTime);
    const gap = plan().find((g) => g.kind === 'gap')!;
    timers.run(out, gap.ctxFrom + 0.3 - out.currentTime);
    controller.setRate(0.6);
    timers.run(out, 1 + (4 * beat) / 0.6 + 0.5);
    count = out.hits.filter((h) => h.bus === 'count' && h.when > gap.ctxFrom);
    expect(count).toHaveLength(4);
    expect(count[1]!.when - count[0]!.when).toBeCloseTo(beat / 0.6, 9);
    const music = count[3]!.when + beat / 0.6;
    const [when, offset, rate] = out.recordingPlays.at(-1)!;
    expect([rate]).toEqual([0.6]);
    expect(when).toBeCloseTo(music, 9); // the wrap had started: a jump at the music
    expect(offset).toBeCloseTo(TimeMap.constant(90, 2.5).mediaAt(2 * timeline.measureTicks), 9);
    expect(out.recordingMutes.at(-1)![1]).toBeCloseTo(music, 9); // muted until then
    expect(out.hits.find((h) => h.bus === 'drums' && h.when > gap.ctxFrom)!.when).toBeCloseTo(
      music,
      9,
    );
  });

  it('a loop set while Play is starting plays from the first pass', async () => {
    const { out, timers, controller, timeline } = setup();
    const playing = controller.play();
    expect(controller.snapshot.status).toBe('starting');
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 0 });
    await playing;
    expect(controller.snapshot.startTick).toBe(2 * timeline.measureTicks);
    timers.run(out, 3 * barSec(timeline));
    expect(controller.positionAt(out.currentTime * 1000)!.measure).toBe(2); // wrapped once
  });

  it('L off in a gap: the pass it leads to plays on to the end', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setLoop({ from: 2, to: 3, enabled: true, gapSec: 1 });
    await controller.play();
    const seam = 0.1 + 2 * barSec(timeline);
    timers.run(out, seam + 0.2 - out.currentTime);
    const silenced = out.silenced;
    controller.setLoop({ from: 2, to: 3, enabled: false, gapSec: 1 });
    expect(out.silenced).toBe(silenced); // not restarted
    timers.run(out, 1 + 3 * barSec(timeline));
    expect(controller.positionAt(out.currentTime * 1000)!.measure).toBe(5); // bar 3, then 3 bars on
  });

  it('set while playing: around the bar heard it carries on; elsewhere it starts there', async () => {
    const { out, timers, controller, timeline } = setup();
    await controller.play();
    timers.run(out, 1.5 * barSec(timeline));
    const silenced = out.silenced;
    controller.setLoop({ from: 0, to: 2, enabled: true, gapSec: 0 });
    expect(controller.snapshot.status).toBe('playing');
    expect(out.silenced).toBe(silenced); // not restarted
    timers.run(out, 3 * barSec(timeline));
    expect(controller.positionAt(out.currentTime * 1000)!.measure).toBeLessThanOrEqual(2);
    // Turned off: it plays on past the loop's end.
    controller.setLoop({ from: 0, to: 2, enabled: false, gapSec: 0 });
    timers.run(out, 3 * barSec(timeline));
    expect(controller.positionAt(out.currentTime * 1000)!.measure).toBeGreaterThan(2);
    // A loop elsewhere: it starts now, from its first bar.
    controller.setLoop({ from: 10, to: 11, enabled: true, gapSec: 0 });
    await Promise.resolve();
    await Promise.resolve();
    expect(out.silenced).toBe(silenced + 1);
    expect(controller.snapshot.startTick).toBe(10 * timeline.measureTicks);
    timers.run(out, 0.3);
    expect(controller.positionAt(out.currentTime * 1000)!.measure).toBe(10);
  });
});

describe('which pass a click picks (PR 3B)', () => {
  // Intro (2 bars) ×1, Verse (4 bars) ×2, Chorus (4 bars) ×1, Fill (1 bar) ×1
  const record = parseBackup(readFileSync('examples/song-structure.json', 'utf8'))[0]!;
  const seq = buildSequence(arrangementOf(record)!);

  it('written view: the pass now playing in that part, else the first', () => {
    expect(pickPlayed(seq, 'written', 3, null)).toBe(3); // stopped: Verse pass 1
    expect(pickPlayed(seq, 'written', 3, 8)).toBe(7); // playing the Verse's 2nd pass
    expect(pickPlayed(seq, 'written', 3, 12)).toBe(3); // playing the Chorus
    expect(pickPlayed(seq, 'written', 7, 8)).toBe(11); // the Chorus has one pass
  });

  it('unrolled view: the bar clicked is the played measure', () => {
    expect(pickPlayed(seq, 'unrolled', 7, null)).toBe(7);
    expect(pickPlayed(seq, 'unrolled', 99, null)).toBe(14);
  });

  // Code review of #22: a click inside the loop's band picked the first pass, outside it.
  it('a bar inside the loop picks the pass in the loop', () => {
    const loop = { from: 6, to: 9 }; // the Verse's 2nd pass
    expect(pickPlayed(seq, 'written', 3, null, loop)).toBe(7);
    expect(pickPlayed(seq, 'written', 3, 8, loop)).toBe(7);
    expect(pickPlayed(seq, 'written', 3, null, { from: 2, to: 9 })).toBe(3); // both: the first
    expect(pickPlayed(seq, 'written', 3, 8, { from: 2, to: 9 })).toBe(7); // or the one playing
    expect(pickPlayed(seq, 'written', 0, null, loop)).toBe(0); // not in the loop: as before
    expect(pickPlayed(seq, 'unrolled', 3, null, loop)).toBe(3);
  });

  it('saves a range by part, pass and measure, and resolves it back', () => {
    const range = rangeOf(seq, 9, 6);
    expect(range).toEqual({
      from: { partId: 'p-verse', pass: 1, measure: 0 },
      to: { partId: 'p-verse', pass: 1, measure: 3 },
    });
    expect(resolveRange(seq, range)).toEqual({ from: 6, to: 9 });
    expect(resolveRange(seq, { ...range, from: { ...range.from, partId: 'gone' } })).toBeNull();
    expect(resolveRange(seq, null)).toBeNull();
  });
});

describe('play without a count-in (Phase 6D: another track picked while playing)', () => {
  it('starts straight in, even with a count-in set', async () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    controller.load(scoreTimeline(songOf('song-structure')));
    controller.setCountIn({ bars: 1 });
    await controller.play({ countIn: false });
    const plan = controller.diagnostics()['plan'] as { kind: string }[];
    expect(plan.map((s) => s.kind)).toEqual(['media']);
    controller.stop();
    await controller.play();
    const counted = controller.diagnostics()['plan'] as { kind: string }[];
    expect(counted.map((s) => s.kind)).toEqual(['countIn', 'media']);
  });
});
