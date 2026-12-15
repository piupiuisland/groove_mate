// SPDX-License-Identifier: GPL-2.0-only
// Pauses in a fixed-tempo sync: the time map, the drum lane's edits, and the stored form.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { buildSequence } from '../../src/core/score/sequence.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import {
  checkPauses,
  layoutMap,
  MIN_BAR_SEC,
  minPause,
  partAt,
  pauseSpans,
  setPause,
  shiftLayout,
  stretchLayout,
  type FixedLayout,
} from '../../src/core/sync/pauses.ts';
import {
  defaultSyncMap,
  fixedLayout,
  resolveSync,
  syncPausesOf,
} from '../../src/core/sync/syncMap.ts';

const M = 4 * PPQ;
/** 100 BPM 4/4 (2.4 s bars), bar 1 at 1 s. */
const base: FixedLayout = {
  firstDownbeatSec: 1,
  secPerTick: 0.6 / PPQ,
  measureTicks: M,
  pauses: [],
};
const bar = (n: number) => (n - 1) * M;

describe('pauses: the time map', () => {
  it('without pauses is the fixed tempo, lead-in included', () => {
    const map = layoutMap(base);
    expect(map.mediaAt(bar(1))).toBeCloseTo(1, 9);
    expect(map.mediaAt(bar(5))).toBeCloseTo(1 + 4 * 2.4, 9);
    expect(map.mediaAt(-M)).toBeCloseTo(1 - 2.4, 9);
  });

  it('a pause before bar 3 moves bar 3 and every later bar; the drums wait in it', () => {
    const map = layoutMap(setPause(base, bar(3), 0.5));
    expect(map.mediaAt(bar(2))).toBeCloseTo(3.4, 9);
    expect(map.mediaAt(bar(3) - 1)).toBeCloseTo(5.8 - 0.6 / PPQ, 9); // bar 2 ends on time
    expect(map.mediaAt(bar(3))).toBeCloseTo(6.3, 9);
    expect(map.mediaAt(bar(5))).toBeCloseTo(11.1, 9);
    // In the pause, the score stands just before bar 3.
    const inPause = map.tickAt(6);
    expect(inPause).toBeLessThan(bar(3));
    expect(inPause).toBeGreaterThan(bar(3) - 1);
    // The lead-in keeps the tempo.
    expect(map.mediaAt(-M)).toBeCloseTo(1 - 2.4, 9);
  });

  it('a negative pause shortens the bar before it', () => {
    const map = layoutMap(setPause(base, bar(3), -0.4));
    expect(map.mediaAt(bar(2))).toBeCloseTo(3.4, 9);
    expect(map.mediaAt(bar(3))).toBeCloseTo(5.4, 9);
    expect(map.mediaAt(bar(4))).toBeCloseTo(7.8, 9);
  });

  it('pauses in neighbouring bars, either way, still make a map', () => {
    let l = setPause(base, bar(2), 0.3);
    l = setPause(l, bar(3), -0.5);
    l = setPause(l, bar(4), 0.2);
    const map = layoutMap(l);
    expect(map.mediaAt(bar(2))).toBeCloseTo(3.7, 9);
    expect(map.mediaAt(bar(3))).toBeCloseTo(5.6, 9);
    expect(map.mediaAt(bar(4))).toBeCloseTo(8.2, 9);
  });
});

describe('pauses: editing', () => {
  it('adds, changes, removes and clamps a pause; never at bar 1', () => {
    let l = setPause(base, bar(3), 0.5);
    expect(l.pauses).toEqual([{ tick: bar(3), sec: 0.5 }]);
    l = setPause(l, bar(2), 0.25);
    expect(l.pauses.map((p) => p.tick)).toEqual([bar(2), bar(3)]);
    l = setPause(l, bar(3), 0.75);
    // Bar 2 at 3.65 s after 0.25 s of pause; bar 3 at 6.8 s after 0.75 s.
    expect(pauseSpans(l).map((s) => [s.from, s.to])).toEqual([
      [expect.closeTo(3.4, 9), expect.closeTo(3.65, 9)],
      [expect.closeTo(6.05, 9), expect.closeTo(6.8, 9)],
    ]);
    // The part dragged: the drums after a pause, or its empty time.
    expect(partAt(l, 10)).toEqual({ tick: bar(3), sec: 0.75 });
    expect(partAt(l, 6.1)).toEqual({ tick: bar(3), sec: 0.75 });
    expect(partAt(l, 6)).toEqual({ tick: bar(2), sec: 0.25 });
    expect(partAt(l, 3.5)).toEqual({ tick: bar(2), sec: 0.25 });
    expect(partAt(l, 3.3)).toBeUndefined();
    // A negative pause: its part starts at its bar.
    const shorter = setPause(base, bar(3), -0.4);
    expect(partAt(shorter, 5.5)).toEqual({ tick: bar(3), sec: -0.4 });
    expect(partAt(shorter, 5.39)).toBeUndefined();
    l = setPause(l, bar(2), 0.0001);
    expect(l.pauses).toEqual([{ tick: bar(3), sec: 0.75 }]);
    expect(setPause(base, bar(3), -10).pauses[0]!.sec).toBeCloseTo(-(2.4 - MIN_BAR_SEC), 9);
    expect(minPause(base)).toBeCloseTo(-2.38, 9);
    expect(setPause(base, 0, 1)).toBe(base);
    expect(checkPauses({ ...base, pauses: [{ tick: bar(2), sec: -3 }] })).toMatch(/review/);
  });

  it('a shift moves everything; the pauses stay', () => {
    const l = shiftLayout(setPause(base, bar(3), 0.5), 0.25);
    expect(layoutMap(l).mediaAt(bar(1))).toBeCloseTo(1.25, 9);
    expect(layoutMap(l).mediaAt(bar(3))).toBeCloseTo(6.55, 9);
  });

  it('a stretch keeps bar 1 and the pauses, and moves the bar grabbed by dt', () => {
    const l = setPause(base, bar(3), 0.5);
    const grabbed = layoutMap(l).mediaAt(bar(10)); // 1 + 9·2.4 + 0.5
    const stretched = stretchLayout(l, grabbed, 0.3)!;
    const map = layoutMap(stretched);
    expect(map.mediaAt(bar(1))).toBeCloseTo(1, 9);
    expect(map.mediaAt(bar(10))).toBeCloseTo(grabbed + 0.3, 9);
    expect(stretched.pauses).toEqual(l.pauses);
    expect(stretchLayout(l, 1.2, 0.1)).toBeNull();
  });

  it("a stretch grabbed in a pause's time or a shortened bar starts without a jump", () => {
    let l = setPause(base, bar(3), 0.5); // empty from 5.8 s to 6.3 s
    l = setPause(l, bar(6), -0.6); // bar 5 shortened: 11.1 s to 12.9 s
    for (const grabbed of [6.1, 12]) {
      const still = stretchLayout(l, grabbed, 0)!;
      expect(still.secPerTick, `at ${grabbed} s`).toBeCloseTo(l.secPerTick, 12);
      expect(stretchLayout(l, grabbed, 0.2)!.secPerTick).toBeGreaterThan(l.secPerTick);
    }
  });
});

describe('pauses: where the music ends, and the tempo', () => {
  it("a loop's end leaves out the pause after it; the map keeps the tempo", () => {
    const map = layoutMap(setPause(base, bar(3), 0.5));
    expect(map.musicEndAt(bar(3))).toBeCloseTo(5.8, 9); // not 6.3: the pause is left out
    expect(map.musicEndAt(bar(5))).toBeCloseTo(map.mediaAt(bar(5)), 9);
    expect(layoutMap(setPause(base, bar(3), -0.4)).musicEndAt(bar(3))).toBeCloseTo(5.4, 9);
    expect(map.secPerTick).toBe(base.secPerTick);
  });
});

describe('pauses: in a sync map', () => {
  const song = (() => {
    const plan = planFromSongJson(
      readFileSync('examples/basic-rock-beat.json', 'utf8'),
      'basic-rock-beat.json',
    );
    return arrangementOf(plan.items[0]!.record!)!;
  })();
  const sync = {
    ...defaultSyncMap({
      id: 's',
      projectId: 'p',
      recordingId: 'r',
      scoreHash: 'x',
      songBpm: 100,
      now: 0,
    }),
    firstDownbeatSec: 1,
  };

  it('are stored by part, pass and measure, and come back as the same layout', () => {
    const layout = setPause(fixedLayout(sync, song, 1), bar(5), 0.5);
    const pauses = syncPausesOf(layout, buildSequence(song));
    expect(pauses).toHaveLength(1);
    expect(pauses[0]!.at.playedIndexHint).toBe(4);
    expect(pauses[0]!.sec).toBe(0.5);
    const withPauses = { ...sync, pauses };
    expect(fixedLayout(withPauses, song, 1)).toEqual(layout);
    const resolved = resolveSync(withPauses, song, 1);
    if (!resolved.ok) throw new Error(resolved.problem);
    expect(resolved.timeMap.mediaAt(bar(5))).toBeCloseTo(1 + 4 * 2.4 + 0.5, 9);
    expect(resolved.timeMap.mediaAt(bar(4))).toBeCloseTo(1 + 3 * 2.4, 9);
  });

  it('a pause taking away more than its bar needs review', () => {
    const layout = { ...fixedLayout(sync, song, 1), pauses: [{ tick: bar(3), sec: -5 }] };
    const resolved = resolveSync(
      { ...sync, pauses: syncPausesOf(layout, buildSequence(song)) },
      song,
      1,
    );
    expect(resolved.ok).toBe(false);
  });
});
