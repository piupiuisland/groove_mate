// SPDX-License-Identifier: GPL-2.0-only
// The single clock without audio: time map, plan, scheduler and controller.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { PlaybackController } from '../../src/core/playback/controller.ts';
import { changeRate, mediaAt, planEnd, playOnce } from '../../src/core/playback/plan.ts';
import { Scheduler } from '../../src/core/playback/scheduler.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import { scoreTimeline } from '../../src/core/score/timeline.ts';
import { TimeMap } from '../../src/core/sync/timeMap.ts';
import { FakeOut, FakeTimers } from './fakes.ts';

const songOf = (name: string) => {
  const plan = planFromSongJson(readFileSync(`examples/${name}.json`, 'utf8'), `${name}.json`);
  return arrangementOf(plan.items[0]!.record!)!;
};

describe('time map', () => {
  it('maps a constant tempo both ways', () => {
    const map = TimeMap.constant(120, 2);
    expect(map.mediaAt(0)).toBe(2);
    expect(map.mediaAt(4 * PPQ)).toBe(4);
    expect(map.tickAt(3)).toBe(2 * PPQ);
    expect(map.mediaAt(-PPQ)).toBe(1.5); // extrapolated
  });

  it('is piecewise linear and extends the end segments', () => {
    const map = new TimeMap([
      { tick: 0, media: 1 },
      { tick: 960, media: 2 },
      { tick: 1920, media: 2.5 },
    ]);
    expect(map.mediaAt(480)).toBe(1.5);
    expect(map.mediaAt(1440)).toBe(2.25);
    expect(map.mediaAt(2880)).toBe(3);
    expect(map.tickAt(2.25)).toBe(1440);
    for (const tick of [-500, 0, 100, 960, 1500, 5000]) {
      expect(map.tickAt(map.mediaAt(tick))).toBeCloseTo(tick, 9);
    }
  });

  it('rejects points that do not increase', () => {
    expect(() => new TimeMap([{ tick: 0, media: 0 }])).toThrow(RangeError);
    expect(
      () =>
        new TimeMap([
          { tick: 0, media: 1 },
          { tick: 960, media: 1 },
        ]),
    ).toThrow(RangeError);
  });
});

describe('plan and scheduler', () => {
  it('maps context time to media time inside the plan only', () => {
    const plan = playOnce({ ctxStart: 10, mediaFrom: 4, mediaTo: 6 });
    expect(mediaAt(plan, 9.9)).toBeNull();
    expect(mediaAt(plan, 11)).toBe(5);
    expect(mediaAt(plan, 12)).toBeNull();
    expect(planEnd(plan)).toBe(12);
    expect(mediaAt(playOnce({ ctxStart: 0, mediaFrom: 0, mediaTo: 4, rate: 0.5 }), 2)).toBe(1);
  });

  it('schedules each item once, at its exact time, within the horizon', () => {
    const items = [0, 0.5, 1, 1.5, 2, 2.5, 3].map((media) => ({ media }));
    const plan = playOnce({ ctxStart: 100, mediaFrom: 1, mediaTo: 2.5 });
    const got: [number, number][] = [];
    const scheduler = new Scheduler(items, plan, (item, at) => got.push([item.media, at]));
    scheduler.pump(100.4);
    expect(got).toEqual([[1, 100]]);
    scheduler.pump(100.4);
    expect(got).toHaveLength(1);
    scheduler.pump(101.2);
    expect(got).toEqual([
      [1, 100],
      [1.5, 100.5],
      [2, 101],
    ]);
    expect(scheduler.done).toBe(false);
    scheduler.pump(200);
    expect(got.map(([m]) => m)).toEqual([1, 1.5, 2]); // 2.5 is the end: not played
    expect(scheduler.done).toBe(true);
  });
});

describe('score timeline', () => {
  it('has a measure per played measure and every hit inside the song', () => {
    for (const name of ['basic-rock-beat', 'song-structure', 'six-eight', 'teacher-arrangement']) {
      const t = scoreTimeline(songOf(name));
      expect(t.totalTicks).toBe(t.played.length * t.measureTicks);
      expect(t.drums.length).toBeGreaterThan(0);
      for (const e of t.drums) expect(e.tick).toBeLessThan(t.totalTicks + t.measureTicks / 2);
      const beats = t.measureTicks / t.beatTicks;
      expect(t.clicks).toHaveLength(t.played.length * beats);
    }
  });

  it('counts dotted quarters in 6/8', () => {
    const t = scoreTimeline(songOf('six-eight'));
    expect(t.beatTicks).toBe(1.5 * PPQ);
    expect(t.measureTicks).toBe(3 * PPQ);
  });
});

describe('playback controller', () => {
  const setup = () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = scoreTimeline(songOf('basic-rock-beat'));
    controller.load(timeline);
    return { out, timers, controller, timeline };
  };

  it('plays every hit and click once, on the score tempo, then stops', async () => {
    const { out, timers, controller, timeline } = setup();
    const silencedBefore = out.silenced;
    await controller.play();
    expect(controller.snapshot.status).toBe('playing');
    const start = out.hits[0]!.when;
    const seconds = (timeline.totalTicks / PPQ) * (60 / timeline.quarterBpm);
    timers.run(out, seconds + 1);
    expect(controller.snapshot.status).toBe('stopped');
    expect(timers.fns.size).toBe(0);
    // A natural end lets the last notes ring: nothing is silenced.
    expect(out.silenced).toBe(silencedBefore);
    const drums = out.hits.filter((h) => h.bus === 'drums');
    expect(drums).toHaveLength(timeline.drums.length);
    expect(out.hits.filter((h) => h.bus === 'click')).toHaveLength(timeline.clicks.length);
    drums.forEach((h, i) => {
      const expected = start + (timeline.drums[i]!.tick / PPQ) * (60 / timeline.quarterBpm);
      expect(h.when).toBeCloseTo(expected, 9);
    });
    // Nothing was scheduled more than the horizon ahead of the clock when it was sent.
    expect(Math.max(...out.hits.map((h) => h.when))).toBeLessThan(start + seconds);
  });

  it('reports the heard position, and starts from a chosen measure', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.seekMeasure(1);
    expect(controller.snapshot.startTick).toBe(timeline.measureTicks);
    await controller.play();
    const start = out.hits[0]!.when;
    expect(controller.positionAt(0)).toEqual({ tick: timeline.measureTicks, measure: 1 });
    const beat = 60 / timeline.quarterBpm;
    timers.run(out, 0.5);
    // One beat after the first hit leaves the speakers: one beat into measure 2.
    out.currentTime = start + beat + out.latency;
    const pos = controller.positionAt(0)!;
    expect(pos.measure).toBe(1);
    expect(pos.tick).toBeCloseTo(timeline.measureTicks + PPQ, 6);
    // The first hit is the first hit of measure 2.
    const first = timeline.drums.find((e) => e.tick >= timeline.measureTicks)!;
    expect(out.hits[0]!.note).toBe(first.note);
  });

  it('stops at once and silences what is scheduled; mutes by bus', async () => {
    const { out, controller } = setup();
    controller.setMix({ click: false });
    expect(out.gains.click).toBe(0);
    expect(controller.snapshot.click).toBe(false);
    await controller.play();
    controller.stop();
    expect(controller.snapshot.status).toBe('stopped');
    expect(out.silenced).toBeGreaterThan(0);
    expect(controller.positionAt(0)).toBeNull();
  });

  /** Run the scheduler's timer `n` times without moving the audio clock. */
  const pumpFrozen = (timers: FakeTimers, n: number) => {
    for (let i = 0; i < n; i++) for (const fn of [...timers.fns.values()]) fn();
  };

  it('gives a slow output about 5 s to start its clock', async () => {
    const { out, timers, controller } = setup();
    await controller.play();
    pumpFrozen(timers, 160); // 4 s: a Bluetooth headset or a sound server opening
    expect(controller.snapshot.status).toBe('playing');
    timers.run(out, 1);
    expect(controller.snapshot.status).toBe('playing');
    expect(out.hits.length).toBeGreaterThan(0);
    expect(controller.diagnostics()).toMatchObject({ clockMoved: true, pumpsStalled: 0 });
  });

  it('reports an audio clock that never starts, or stops (no output device)', async () => {
    const { out, timers, controller } = setup();
    await controller.play();
    pumpFrozen(timers, 210);
    expect(controller.snapshot.status).toBe('error');
    expect(controller.snapshot.error).toMatch(/audio output is not running/);
    expect(timers.fns.size).toBe(0);
    expect(out.silenced).toBeGreaterThan(0);

    // Play again tries afresh; a clock that stops after moving is caught after about 2 s.
    await controller.play();
    expect(controller.snapshot.status).toBe('playing');
    timers.run(out, 0.5);
    pumpFrozen(timers, 70);
    expect(controller.snapshot.status).toBe('playing');
    pumpFrozen(timers, 15);
    expect(controller.snapshot.status).toBe('error');
  });

  it('plays the recording through the sync map, with the drums placed on it', async () => {
    const { out, timers, controller, timeline } = setup();
    // The recording: bar 1 at 2.5 s, at 90 counted beats a minute (the score says 100).
    const timeMap = TimeMap.constant(90, 2.5);
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    controller.load(timeline, { source, timeMap });
    expect(out.source).toBe(source);
    expect(controller.snapshot.recording).toBe(true);
    controller.seekMeasure(1);
    await controller.play();
    const [when, offset, rate] = out.recordingPlays[0]!;
    expect(offset).toBeCloseTo(timeMap.mediaAt(timeline.measureTicks), 9);
    expect(rate).toBe(1);
    timers.run(out, 3);
    // A hit at tick t sounds when the recording reaches mediaAt(t).
    const first = timeline.drums.find((e) => e.tick >= timeline.measureTicks)!;
    const hit = out.hits.find((h) => h.bus === 'drums')!;
    expect(hit.when - when).toBeCloseTo(timeMap.mediaAt(first.tick) - offset, 9);
    controller.stop();
    expect(controller.snapshot.status).toBe('stopped');

    // Back to score only: the recording is dropped.
    controller.load(timeline, null, { keepStart: true });
    expect(out.source).toBeNull();
    expect(controller.snapshot).toMatchObject({
      recording: false,
      startTick: timeline.measureTicks,
    });
  });

  it('starts a recording late when Play starts before it (bar 1 before 0 s)', async () => {
    const { out, controller, timeline } = setup();
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    controller.load(timeline, { source, timeMap: TimeMap.constant(100, -0.5) });
    await controller.play();
    const [when, offset] = out.recordingPlays[0]!;
    expect(offset).toBe(0);
    expect(when - out.currentTime).toBeCloseTo(0.25 + 0.5, 9);
  });

  it('drops a start that a stop overtook', async () => {
    const { controller } = setup();
    const playing = controller.play();
    controller.stop();
    await playing;
    expect(controller.snapshot.status).toBe('stopped');
  });
});

describe('speed (PR 3A)', () => {
  it('changes the rate from a moment on, the media carrying on from the same point', () => {
    const plan = changeRate(playOnce({ ctxStart: 10, mediaFrom: 4, mediaTo: 8 }), 11, 0.5);
    expect(plan.segments).toHaveLength(2);
    expect(mediaAt(plan, 10.999999)).toBeCloseTo(5, 5);
    expect(mediaAt(plan, 11)).toBe(5);
    expect(mediaAt(plan, 13)).toBe(6); // half speed: 2 s of context for 1 s of media
    expect(planEnd(plan)).toBe(11 + 3 / 0.5); // the same media end
    // At a segment's start the segment is replaced, not split in two.
    expect(changeRate(plan, 11, 0.75).segments).toHaveLength(2);
    // Outside the plan: unchanged.
    const once = playOnce({ ctxStart: 0, mediaFrom: 0, mediaTo: 1 });
    expect(changeRate(once, 5, 0.5)).toBe(once);
  });

  const setup = () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = scoreTimeline(songOf('basic-rock-beat'));
    controller.load(timeline);
    return { out, timers, controller, timeline };
  };
  const beatSec = (timeline: { quarterBpm: number }) => 60 / timeline.quarterBpm;
  /** The whole song at `rate`, and a second to ring out. */
  const songSec = (timeline: { quarterBpm: number; totalTicks: number }, rate: number) =>
    ((timeline.totalTicks / PPQ) * beatSec(timeline)) / rate + 1;

  it('plays the score slower at a lower rate', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.setRate(0.5);
    expect(controller.snapshot.rate).toBe(0.5);
    await controller.play();
    const start = out.hits[0]!.when;
    timers.run(out, songSec(timeline, 0.5));
    const drums = out.hits.filter((h) => h.bus === 'drums');
    expect(drums).toHaveLength(timeline.drums.length);
    drums.forEach((h, i) => {
      const at = start + ((timeline.drums[i]!.tick / PPQ) * beatSec(timeline)) / 0.5;
      expect(h.when).toBeCloseTo(at, 9);
    });
  });

  it('changes speed while playing: every hit once, the position continuous', async () => {
    const { out, timers, controller, timeline } = setup();
    await controller.play();
    const start = out.hits[0]!.when;
    timers.run(out, 1);
    const changedAt = out.currentTime;
    controller.setRate(0.75);
    // The heard position just before and after the change point moves on smoothly.
    const positions: number[] = [];
    for (let i = 0; i < 40; i++) {
      timers.run(out, 0.025);
      positions.push(controller.positionAt(0)!.tick);
    }
    positions.slice(1).forEach((tick, i) => expect(tick).toBeGreaterThan(positions[i]!));
    timers.run(out, songSec(timeline, 0.75));
    const drums = out.hits.filter((h) => h.bus === 'drums');
    expect(drums).toHaveLength(timeline.drums.length); // nothing lost, nothing twice
    // Before the change point: the old times; after it, 75% of the speed.
    const at = changedAt + 0.25;
    const plan = controller.diagnostics()['plan'];
    expect(plan).toBeNull(); // finished
    drums.forEach((h, i) => {
      const media = (timeline.drums[i]!.tick / PPQ) * beatSec(timeline);
      const before = start + media;
      const expected = before < at ? before : at + (before - at) / 0.75;
      expect(h.when).toBeCloseTo(expected, 9);
    });
  });

  it('sends a recording’s speed changes one at a time, each after the last has started', async () => {
    const { out, timers, controller, timeline } = setup();
    const timeMap = TimeMap.constant(90, 2.5);
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    controller.load(timeline, { source, timeMap });
    controller.setRate(0.9);
    await controller.play();
    const [start, offset, rate] = out.recordingPlays[0]!;
    expect(rate).toBe(0.9);
    timers.run(out, 2);
    // A change ahead of the scheduler takes a newer one at once: sent again, same time.
    controller.setRate(0.75);
    controller.setRate(0.6);
    expect(out.recordingPlays).toHaveLength(3);
    const [first, firstOffset, firstRate] = out.recordingPlays[2]!;
    expect(out.recordingPlays[1]![0]).toBe(first);
    expect(firstRate).toBe(0.6);
    expect(first - out.currentTime).toBeCloseTo(0.25, 9);
    expect(firstOffset).toBeCloseTo(offset + (first - start) * 0.9, 9);
    // Once hits from it are sent, a newer change comes after it, and waits for it to start
    // (Signalsmith keeps one pending change).
    timers.run(out, 0.15);
    controller.setRate(0.5);
    expect(out.recordingPlays).toHaveLength(3);
    expect(controller.diagnostics()['recordingChangesWaiting']).toBe(1);
    timers.run(out, 0.075);
    expect(out.recordingPlays).toHaveLength(3); // the first has not started yet
    timers.run(out, 0.05);
    expect(out.recordingPlays).toHaveLength(4);
    const [second, secondOffset, secondRate] = out.recordingPlays[3]!;
    expect(secondRate).toBe(0.5);
    expect(second - first).toBeCloseTo(0.25, 9);
    expect(second - out.currentTime).toBeGreaterThan(0.12); // more than Signalsmith's latency
    expect(secondOffset).toBeCloseTo(firstOffset + (second - first) * 0.6, 9);
  });

  it('a held + key: 20 steps in a second take effect within 0.5 s, nothing piles up', async () => {
    const { out, timers, controller, timeline } = setup();
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    controller.load(timeline, { source, timeMap: TimeMap.constant(100, 0) });
    controller.setRate(0.8);
    await controller.play();
    timers.run(out, 1);
    const plays = out.recordingPlays.length;
    let lastPress = 0;
    for (let k = 1; k <= 20; k++) {
      controller.setRate(0.8 + k * 0.01); // key repeat: every 50 ms
      lastPress = out.currentTime;
      expect(controller.diagnostics()['recordingChangesWaiting']).toBeLessThanOrEqual(1);
      timers.run(out, 0.05);
    }
    const segments = controller.diagnostics()['plan'] as { ctxFrom: number; rate: number }[];
    // One change every 250 ms at most (a change ahead takes each newer step).
    expect(segments.length).toBeLessThanOrEqual(7);
    const final = segments.at(-1)!;
    expect(final.rate).toBe(1);
    expect(final.ctxFrom - lastPress).toBeLessThanOrEqual(0.5);
    timers.run(out, 1);
    // The recording ends on the same change, its changes in order, each sent ahead of time.
    const sent = out.recordingPlays.slice(plays);
    expect(sent.at(-1)!.slice(0, 1)).toEqual([final.ctxFrom]);
    expect(sent.at(-1)![2]).toBe(1);
    sent.slice(1).forEach(([when], i) => expect(when).toBeGreaterThanOrEqual(sent[i]![0]));
    // Every hit still sounds once.
    timers.run(out, 60);
    expect(out.hits.filter((h) => h.bus === 'drums')).toHaveLength(timeline.drums.length);
  });

  it('plays a recording that cannot slow down at 100%, and says so', async () => {
    const { out, timers, controller, timeline } = setup();
    out.voiceKind = 'buffer';
    const source = { id: 'r1', bytes: () => Promise.resolve(new ArrayBuffer(0)) };
    controller.load(timeline, { source, timeMap: TimeMap.constant(90, 0) });
    controller.setRate(0.5);
    await controller.play();
    expect(out.recordingPlays[0]![2]).toBe(1);
    expect(controller.snapshot.slowDownUnavailable).toBe(true);
    timers.run(out, 2);
    // The clicks keep the recording's own spacing (90 counted beats a minute), not 50% of it.
    const clicks = out.hits.filter((h) => h.bus === 'click');
    const ticks = timeline.clicks.slice(0, 2).map((c) => c.tick);
    const spacing = ((ticks[1]! - ticks[0]!) / PPQ) * (60 / 90);
    expect(clicks[1]!.when - clicks[0]!.when).toBeCloseTo(spacing, 9);
  });

  it('keeps the rate inside 25–125%', () => {
    const { controller } = setup();
    controller.setRate(0.1);
    expect(controller.snapshot.rate).toBe(0.25);
    controller.setRate(3);
    expect(controller.snapshot.rate).toBe(1.25);
    controller.setRate(0.904);
    expect(controller.snapshot.rate).toBe(0.9);
  });
});

describe('pause and volumes (PR 3A)', () => {
  const setup = () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = scoreTimeline(songOf('basic-rock-beat'));
    controller.load(timeline);
    return { out, timers, controller, timeline };
  };

  it('pauses at the beat being heard, carries on from there; Stop goes back to the start bar', async () => {
    const { out, timers, controller, timeline } = setup();
    controller.seekMeasure(1);
    await controller.play();
    const start = out.hits[0]!.when;
    timers.run(out, 1);
    // 2.5 beats into the bar being heard.
    const beat = 60 / timeline.quarterBpm;
    out.currentTime = start + 2.5 * beat + out.latency;
    controller.pause();
    expect(controller.snapshot.status).toBe('paused');
    expect(controller.snapshot.resumeTick).toBe(timeline.measureTicks + 2 * PPQ);
    expect(controller.snapshot.startTick).toBe(timeline.measureTicks);
    expect(timers.fns.size).toBe(0);

    const before = out.hits.length;
    await controller.play();
    expect(controller.snapshot.resumeTick).toBeNull();
    const first = timeline.drums.find((e) => e.tick >= timeline.measureTicks + 2 * PPQ)!;
    expect(out.hits[before]!.note).toBe(first.note);

    controller.pause();
    controller.stop();
    expect(controller.snapshot).toMatchObject({
      status: 'stopped',
      resumeTick: null,
      startTick: timeline.measureTicks,
    });
  });

  it('forgets the pause when another bar is picked', async () => {
    const { out, timers, controller, timeline } = setup();
    await controller.play();
    timers.run(out, 1.5);
    controller.pause();
    controller.seekMeasure(2);
    expect(controller.snapshot).toMatchObject({
      status: 'stopped',
      resumeTick: null,
      startTick: 2 * timeline.measureTicks,
    });
  });

  it('sets each bus to its volume (gain: the square), or to 0 when it is off', () => {
    const { out, controller } = setup();
    controller.setVolumes({ song: 0.5, drums: 0.8, click: 1 });
    expect(out.gains.recording).toBeCloseTo(0.25, 9);
    expect(out.gains.drums).toBeCloseTo(0.64, 9);
    expect(out.gains.click).toBe(1);
    controller.setMix({ drums: false });
    expect(out.gains.drums).toBe(0);
    controller.setVolumes({ drums: 0.3, click: 2 });
    expect(out.gains.drums).toBe(0);
    expect(out.gains.click).toBe(1);
    controller.setMix({ drums: true });
    expect(out.gains.drums).toBeCloseTo(0.09, 9);
  });
});
