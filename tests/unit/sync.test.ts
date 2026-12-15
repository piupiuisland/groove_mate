// SPDX-License-Identifier: GPL-2.0-only
// Fixed-mode sync tools (Song Setup), and the sync held over a whole song (PLAN Phase 2).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { PlaybackController } from '../../src/core/playback/controller.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import type { DrumEvent } from '../../src/core/score/events.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import type { ScoreTimeline } from '../../src/core/score/timeline.ts';
import {
  barStartSec,
  barTiming,
  checkBpm,
  checkFirstDownbeat,
  nudged,
  TapTempo,
  withFirstDownbeat,
  withPauses,
  withTempo,
} from '../../src/core/sync/edit.ts';
import { layoutMap } from '../../src/core/sync/pauses.ts';
import { defaultSyncMap, resolveSync, type SyncMap } from '../../src/core/sync/syncMap.ts';
import type { TimeMap } from '../../src/core/sync/timeMap.ts';
import { FakeOut, FakeTimers } from './fakes.ts';

const song = (() => {
  const plan = planFromSongJson(
    readFileSync('examples/basic-rock-beat.json', 'utf8'),
    'basic-rock-beat.json',
  );
  return arrangementOf(plan.items[0]!.record!)!;
})();

const fresh = (): SyncMap =>
  defaultSyncMap({
    id: 's',
    projectId: 'p',
    recordingId: 'r',
    scoreHash: 'sha256:x',
    songBpm: 100,
    now: 0,
  });

const mapOf = (sync: SyncMap): TimeMap => {
  const result = resolveSync(sync, song, 1);
  if (!result.ok) throw new Error(result.problem);
  return result.timeMap;
};

describe('sync tools', () => {
  it('sets the tempo and first downbeat, within range, without float dust', () => {
    const sync = withFirstDownbeat(withTempo(fresh(), 97.3, 5), 1.234, 180, 6);
    expect(sync).toMatchObject({ originalBpm: 97.3, firstDownbeatSec: 1.234, updatedAt: 6 });
    expect(checkBpm(19)).toMatch(/between 20 and 400/);
    expect(checkBpm(Number.NaN)).toMatch(/number/);
    expect(checkBpm(119.85)).toBeNull();
    expect(checkFirstDownbeat(-31, 180)).toMatch(/between/);
    expect(checkFirstDownbeat(181, 180)).toMatch(/between/);
    expect(checkFirstDownbeat(-0.5, 180)).toBeNull(); // bar 1 before the recording starts
    expect(() => withTempo(sync, 0, 7)).toThrow(RangeError);
  });

  it('nudges the first downbeat by 10 ms, exactly, and clamps', () => {
    let sync = withFirstDownbeat(fresh(), 1.234, 180, 1);
    for (let i = 0; i < 7; i++) sync = nudged(sync, 1, 180, 2);
    expect(sync.firstDownbeatSec).toBe(1.304);
    sync = nudged(sync, -3, 180, 3);
    expect(sync.firstDownbeatSec).toBe(1.274);
    expect(nudged(withFirstDownbeat(fresh(), 179.995, 180, 1), 1, 180, 2).firstDownbeatSec).toBe(
      180,
    );
  });

  it('sets the pauses to the microsecond; none leaves the field out', () => {
    const at = { partId: 'p', pass: 1, measure: 4, offsetQuarters: 0, playedIndexHint: 3 };
    const sync = withPauses(fresh(), [{ at, sec: 0.1 + 0.2 }], 7);
    expect(sync.pauses).toEqual([{ at, sec: 0.3 }]);
    expect(sync.updatedAt).toBe(7);
    expect('pauses' in withPauses(sync, [], 8)).toBe(false);
  });

  it('taps a tempo: a fitted line through steady taps, starting over after a pause', () => {
    const tap = new TapTempo();
    const beat = 60 / 97.3;
    // Taps a few ms off either way, as a hand is.
    const jitter = [0, 0.008, -0.006, 0.004, -0.009, 0.003, 0.007, -0.004, 0.002, -0.005];
    jitter.slice(0, 3).forEach((j, i) => tap.tap(10 + i * beat + j));
    expect(tap.bpm).toBeNull(); // 3 taps: not yet
    jitter.slice(3).forEach((j, i) => tap.tap(10 + (i + 3) * beat + j));
    expect(tap.count).toBe(10);
    expect(Math.abs(tap.bpm! - 97.3)).toBeLessThan(0.3);
    // A pause of more than 2 s starts over.
    tap.tap(10 + 9 * beat + 2.5);
    expect(tap.count).toBe(1);
    expect(tap.bpm).toBeNull();
    // So does a tap far off the beat: it keeps the last two.
    const t = new TapTempo();
    [0, 0.5, 1, 1.5, 2].forEach((s) => t.tap(s));
    expect(t.bpm).toBe(120);
    t.tap(2.2);
    expect(t.count).toBe(2);
  });
});

/** Clicks on every beat of `bars` 4/4 bars: a score as long as the test track. */
function clickTimeline(bars: number): ScoreTimeline {
  const measureTicks = 4 * PPQ;
  const clicks: DrumEvent[] = Array.from({ length: bars * 4 }, (_, k) => ({
    tick: k * PPQ,
    note: k % 4 ? 77 : 76,
    velocity: 100,
  }));
  return {
    quarterBpm: 97.3,
    measureTicks,
    beatTicks: PPQ,
    played: Array.from({ length: bars }) as ScoreTimeline['played'],
    totalTicks: bars * measureTicks,
    drums: [],
    clicks,
  };
}

describe('sync over a whole song (PLAN Phase 2, done when)', () => {
  // The test track: clicks at 97.3 BPM after a 1.234 s lead-in, 3 minutes long.
  const BPM = 97.3;
  const LEAD = 1.234;
  const SECONDS = 180;
  const bars = Math.floor(((SECONDS - LEAD) * BPM) / 60 / 4);
  const beatInTrack = (k: number) => LEAD + (k * 60) / BPM;
  const source = { id: 'r', bytes: () => Promise.resolve(new ArrayBuffer(0)) };

  for (const startBar of [0, 37, bars - 2]) {
    it(`every click meets its beat in the recording, from bar ${startBar + 1} to the end`, async () => {
      const out = new FakeOut();
      const timers = new FakeTimers();
      const controller = new PlaybackController(out, timers);
      const sync = withFirstDownbeat(withTempo(fresh(), BPM, 1), LEAD, SECONDS, 1);
      controller.load(clickTimeline(bars), { source, timeMap: mapOf(sync) });
      controller.seekMeasure(startBar);
      await controller.play();
      timers.run(out, SECONDS + 2);
      expect(controller.snapshot.status).toBe('stopped');

      // The recording plays media m at when + (m − offset); each click must land on its beat.
      const [when, offset, rate] = out.recordingPlays[0]!;
      expect(rate).toBe(1);
      expect(offset).toBeCloseTo(beatInTrack(startBar * 4), 9);
      const clicks = out.hits.filter((h) => h.bus === 'click');
      expect(clicks).toHaveLength((bars - startBar) * 4);
      let worst = 0;
      clicks.forEach((hit, i) => {
        const inTrack = when + (beatInTrack(startBar * 4 + i) - offset);
        worst = Math.max(worst, Math.abs(hit.when - inTrack));
      });
      expect(worst).toBeLessThan(1e-9); // no drift at all: the same clock and map
    });
  }

  it('a sync edit while playing moves the clicks, not the recording', async () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const timeline = clickTimeline(20);
    let sync = withFirstDownbeat(withTempo(fresh(), 100, 1), 0.5, 60, 1);
    controller.load(timeline, { source, timeMap: mapOf(sync) });
    await controller.play();
    timers.run(out, 3);
    const sentBefore = out.hits.length;
    const stopsBefore = out.recordingStops;
    const edited = out.currentTime + 0.15; // the end of what was already scheduled
    sync = nudged(sync, 3, 60, 2); // 30 ms later
    controller.retime({ source, timeMap: mapOf(sync) });
    expect(controller.snapshot.status).toBe('playing');
    timers.run(out, 3);
    expect(out.recordingPlays).toHaveLength(1);
    expect(out.recordingStops).toBe(stopsBefore);
    const [when, offset] = out.recordingPlays[0]!;
    const after = out.hits.slice(sentBefore);
    expect(after.length).toBeGreaterThan(4);
    for (const hit of after) {
      expect(hit.when).toBeGreaterThanOrEqual(edited - 1e-9);
      const media = hit.when - when + offset;
      // On the new grid: 0.53 s + a whole number of beats.
      const beats = ((media - 0.53) * 100) / 60;
      expect(Math.abs(beats - Math.round(beats))).toBeLessThan(1e-6);
    }
    // The bar shown follows the new map at once.
    out.currentTime = when + (mapOf(sync).mediaAt(8 * PPQ) - offset) + out.latency;
    expect(controller.positionAt(0)!.measure).toBe(2);
    // Stopped, an edit just changes where the next Play puts the score.
    controller.stop();
    controller.retime({ source, timeMap: mapOf(withTempo(sync, 120, 3)) });
    expect(controller.snapshot.status).toBe('stopped');
  });

  it('a loop next to a pause: the count-in keeps the beat, and the pause is not looped', async () => {
    const M = 4 * PPQ;
    // 100 BPM, bar 1 at 0.5 s, and 0.7 s of pause before bar 3 (played index 2).
    const timeMap = layoutMap({
      firstDownbeatSec: 0.5,
      secPerTick: 0.6 / PPQ,
      measureTicks: M,
      pauses: [{ tick: 2 * M, sec: 0.7 }],
    });
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    controller.load(clickTimeline(6), { source, timeMap });
    controller.setCountIn({ bars: 1, eachLoop: true });
    controller.setLoop({ from: 1, to: 1, enabled: true, gapSec: 0 }); // bar 2 only
    await controller.play();
    timers.run(out, 12);
    const whens = out.hits
      .filter((h) => h.bus === 'click' || h.bus === 'count')
      .map((h) => h.when)
      .sort((a, b) => a - b);
    expect(whens.length).toBeGreaterThan(16); // three passes, each counted in
    // Every click a beat after the one before: count-ins, the bar, and over each seam.
    const gaps = whens.slice(1).map((w, k) => w - whens[k]!);
    for (const gap of gaps) expect(gap).toBeCloseTo(0.6, 6);
  });

  for (const steps of [3, -3]) {
    it(`a ${steps * 10} ms nudge while playing sounds every click exactly once`, async () => {
      const beat = 60 / 100;
      const sync = withFirstDownbeat(withTempo(fresh(), 100, 1), 0.5, 60, 1);
      // Edits at 24 moments across one beat: some cross the scheduling horizon.
      for (let i = 0; i < 24; i++) {
        const out = new FakeOut();
        const timers = new FakeTimers();
        const controller = new PlaybackController(out, timers);
        const timeline = clickTimeline(4);
        controller.load(timeline, { source, timeMap: mapOf(sync) });
        await controller.play();
        timers.run(out, 2 + (i * beat) / 24);
        controller.retime({ source, timeMap: mapOf(nudged(sync, steps, 60, 2)) });
        timers.run(out, 12);
        const whens = out.hits.filter((h) => h.bus === 'click').map((h) => h.when);
        expect(whens, `edit ${i}`).toHaveLength(timeline.clicks.length);
        const gaps = whens.slice(1).map((w, k) => w - whens[k]!);
        expect(Math.min(...gaps), `edit ${i}: a doubled click`).toBeGreaterThan(beat - 0.031);
        expect(Math.max(...gaps), `edit ${i}: a missing click`).toBeLessThan(beat + 0.031);
      }
    });
  }

  it('a tap before the first sound means nothing (not the start)', async () => {
    const out = new FakeOut();
    const controller = new PlaybackController(out, new FakeTimers());
    controller.load(clickTimeline(10), { source, timeMap: mapOf(fresh()) });
    expect(controller.heardMediaAt(0)).toBeNull(); // stopped
    await controller.play(); // the first sound is 0.25 s (+ latency) away
    expect(controller.heardMediaAt(0)).toBeNull();
    expect(controller.positionAt(0)?.tick).toBe(0); // the cursor waits at the start
  });

  it('plays from the recording’s start, before bar 1, and tells the time a tap means', async () => {
    const out = new FakeOut();
    const timers = new FakeTimers();
    const controller = new PlaybackController(out, timers);
    const sync = withFirstDownbeat(withTempo(fresh(), 100, 1), 4, 60, 1);
    controller.load(clickTimeline(10), { source, timeMap: mapOf(sync) });
    controller.seekMedia(0);
    expect(controller.snapshot.startTick).toBeCloseTo(-4 * (100 / 60) * PPQ, 6);
    await controller.play();
    const [when, offset] = out.recordingPlays[0]!;
    expect(offset).toBe(0);
    timers.run(out, 5);
    // A bar of lead-in clicks counts in to bar 1, 4 s into the recording (100 BPM: 0.6 s a
    // beat), accented like bar 1's.
    const clicks = out.hits.slice(0, 5).map((h) => [h.when - when, h.note]);
    [
      [1.6, 76],
      [2.2, 77],
      [2.8, 77],
      [3.4, 77],
      [4, 76],
    ].forEach(([sec, note], k) => {
      expect(clicks[k]![0]).toBeCloseTo(sec!, 9);
      expect(clicks[k]![1]).toBe(note);
    });
    out.currentTime = when + 2.5 + out.latency;
    expect(controller.heardMediaAt(0)).toBeCloseTo(2.5, 9);
    // A key handled 12 ms after it went down means the time 12 ms earlier.
    out.perfNow = 1012;
    expect(controller.heardMediaAt(1000)).toBeCloseTo(2.488, 9);
    out.perfNow = 0;
    expect(controller.positionAt(0)!.measure).toBe(0);
    // Another view keeping the start (the score) starts at bar 1, not before it.
    controller.stop();
    controller.load(clickTimeline(10), null, { keepStart: true });
    expect(controller.snapshot.startTick).toBe(0);
  });
});

describe('bar timing (Setup)', () => {
  it('gives a beat, a bar and where bar N starts, as the time map places them', () => {
    const sync = { ...fresh(), originalBpm: 124, firstDownbeatSec: 8.305 };
    const timing = barTiming(sync, 4);
    expect(timing.beatSec).toBeCloseTo(0.483871, 6);
    expect(timing.barSec).toBeCloseTo(1.935484, 6);
    expect(barStartSec(timing, 1)).toBe(8.305);
    expect(barStartSec(timing, 5)).toBeCloseTo(16.046935, 6);
    // The same as the sync's own map (4/4: a bar is 4 quarters).
    const resolved = resolveSync(sync, song, 1);
    if (!resolved.ok) throw new Error(resolved.problem);
    expect(resolved.timeMap.mediaAt(4 * 4 * PPQ)).toBeCloseTo(barStartSec(timing, 5), 9);
  });

  it('counts dotted-quarter beats in 6/8: two to a bar', () => {
    const timing = barTiming({ ...fresh(), originalBpm: 60 }, 2);
    expect(timing.barSec).toBe(2);
  });
});
