// SPDX-License-Identifier: GPL-2.0-only
// The single clock without audio: time map, plan, scheduler and controller.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AudioOut, Hit, RecordingSource } from '../../src/core/audio/output.ts';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { PlaybackController, type Timers } from '../../src/core/playback/controller.ts';
import { mediaAt, planEnd, playOnce } from '../../src/core/playback/plan.ts';
import { Scheduler } from '../../src/core/playback/scheduler.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import { scoreTimeline } from '../../src/core/score/timeline.ts';
import { TimeMap } from '../../src/core/sync/timeMap.ts';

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

class FakeOut implements AudioOut {
  currentTime = 0;
  latency = 0.02;
  hits: Hit[] = [];
  silenced = 0;
  gains: Record<string, number> = {};
  started = 0;
  start() {
    this.started++;
    return Promise.resolve();
  }
  heardTime() {
    return this.currentTime - this.latency;
  }
  hit(hit: Hit) {
    this.hits.push(hit);
  }
  silence() {
    this.silenced++;
  }
  setGain(bus: string, value: number) {
    this.gains[bus] = value;
  }
  source: RecordingSource | null = null;
  recordingPlays: [when: number, offset: number, rate: number][] = [];
  recordingStops = 0;
  setRecording(source: RecordingSource | null) {
    this.source = source;
  }
  get recordingReady() {
    return !!this.source;
  }
  playRecording(when: number, offset: number, rate: number) {
    this.recordingPlays.push([when, offset, rate]);
  }
  stopRecording() {
    this.recordingStops++;
  }
}

class FakeTimers implements Timers {
  fns = new Map<number, () => void>();
  id = 0;
  setInterval(fn: () => void) {
    this.fns.set(++this.id, fn);
    return this.id;
  }
  clearInterval(id: unknown) {
    this.fns.delete(id as number);
  }
  /** Advance the audio clock in 25 ms steps, pumping like the real timer. */
  run(out: FakeOut, seconds: number) {
    for (let t = 0; t < seconds; t += 0.025) {
      out.currentTime += 0.025;
      for (const fn of [...this.fns.values()]) fn();
    }
  }
}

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
