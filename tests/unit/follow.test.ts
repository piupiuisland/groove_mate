// SPDX-License-Identifier: GPL-2.0-only
// PR 3C: following the music on the sheet: the cursor, the beat band, the notes sounding,
// and which page is shown.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { normalizeSong } from '../../src/core/groove/song.ts';
import { loadAbc2svg, type AbcConstructor } from '../../src/core/notation/abc2svg.ts';
import {
  dueLine,
  FollowIndex,
  followPage,
  nextOffscreen,
  nextPlayed,
  shownLines,
} from '../../src/core/notation/follow.ts';
import type { Page } from '../../src/core/notation/layout.ts';
import { renderSheet } from '../../src/core/notation/sheet.ts';

let Abc: AbcConstructor;
beforeAll(async () => {
  Abc = await loadAbc2svg();
});

const songOf = (name: string) => {
  const data = JSON.parse(readFileSync(`examples/${name}.json`, 'utf8')) as {
    grooves: { song: unknown }[];
  };
  return normalizeSong(data.grooves[0]!.song)!;
};

describe('cursor, beat and note', () => {
  it('stands on each note as it sounds and moves right between them, then to the bar line', () => {
    const sheet = renderSheet(Abc, songOf('basic-rock-beat'));
    const index = new FollowIndex(sheet.map);
    const length = sheet.map.ticksPerMeasure;
    for (const m of sheet.map.measures) {
      const onsets = sheet.map.onsets.filter((o) => o.measure === m.measure);
      expect(onsets.length).toBeGreaterThan(0);
      for (const o of onsets) {
        expect(index.cursor(m.measure, o.tick)).toEqual({ line: o.line, x: o.x });
        expect(index.onset(m.measure, o.tick)).toBe(o);
      }
      // Never left, and within the bar.
      const seg = m.segments[0]!;
      let last = -Infinity;
      for (let t = 0; t <= length; t += length / 64) {
        const c = index.cursor(m.measure, t)!;
        expect(c.x).toBeGreaterThanOrEqual(last);
        expect(c.x).toBeGreaterThanOrEqual(seg.x - 1e-9);
        expect(c.x).toBeLessThanOrEqual(seg.x + seg.w + 1e-9);
        last = c.x;
      }
      expect(index.cursor(m.measure, length)!.x).toBeCloseTo(seg.x + seg.w, 9);
    }
  });

  it('narrows the bar to the beat: four beats side by side across a 4/4 bar', () => {
    const sheet = renderSheet(Abc, songOf('basic-rock-beat'));
    const index = new FollowIndex(sheet.map);
    const beat = sheet.map.ticksPerMeasure / 4;
    const m = sheet.map.measures[1]!;
    const bands = [0, 1, 2, 3].map((b) => index.beat(1, b * beat, (b + 1) * beat)!);
    const seg = m.segments[0]!;
    bands.forEach((band, b) => {
      expect(band.y).toBe(seg.y);
      expect(band.h).toBe(seg.h);
      expect(band.w).toBeGreaterThan(0);
      if (b > 0) expect(band.x).toBeCloseTo(bands[b - 1]!.x + bands[b - 1]!.w, 9);
    });
    expect(bands[3]!.x + bands[3]!.w).toBeCloseTo(seg.x + seg.w, 9);
  });

  it('a note mid-beat is the one sounding until the next', () => {
    const sheet = renderSheet(Abc, songOf('basic-rock-beat'));
    const index = new FollowIndex(sheet.map);
    const [a, b] = sheet.map.onsets.filter((o) => o.measure === 0);
    expect(index.onset(0, (a!.tick + b!.tick) / 2)).toBe(a);
  });
});

describe('page turns', () => {
  // Three pages of two lines.
  const pages: Page[] = [
    { first: 0, last: 1 },
    { first: 2, last: 3 },
    { first: 4, last: 5 },
  ];

  it('turns when the next bar, due, is on the next page, and carries the line being played', () => {
    const shown = followPage(pages, { page: 0, carry: null }, 1, 2);
    expect(shown).toEqual({ page: 1, carry: 1 });
    // In its own place (the bottom): nothing else moves; the new page's first line is on top.
    expect(shownLines(pages, shown)).toEqual([2, 1]);
    // Still in that bar: nothing changes. Its bar ends: the carried line goes.
    expect(followPage(pages, shown, 1, null)).toBe(shown);
    expect(followPage(pages, shown, 2, null)).toEqual({ page: 1, carry: null });
  });

  it('a carried line keeps its row, also after a shorter page (the rows between are empty)', () => {
    const uneven: Page[] = [
      { first: 0, last: 2 },
      { first: 3, last: 4 },
    ];
    expect(shownLines(uneven, { page: 1, carry: 1 })).toEqual([3, 1]);
    expect(shownLines(uneven, { page: 1, carry: 2 })).toEqual([3, 4, 2]);
    // Four rows a page, the last page one line: the line played stays in row 4.
    const short: Page[] = [
      { first: 0, last: 3 },
      { first: 4, last: 4 },
    ];
    const turned = followPage(short, { page: 0, carry: null }, 3, 4);
    expect(turned).toEqual({ page: 1, carry: 3 });
    expect(shownLines(short, turned)).toEqual([4, null, null, 3]);
  });

  it("the line played is not carried into the next line's row: the next line is shown", () => {
    // From line 4 (row 1 of page 2) back to line 0 (row 1 of page 0).
    expect(followPage(pages, { page: 2, carry: null }, 4, 0)).toEqual({ page: 0, carry: null });
    // It stays turned until the bar heard ends.
    expect(followPage(pages, { page: 0, carry: null }, 4, 0)).toEqual({ page: 0, carry: null });
  });

  it('half-page turn: in the bottom half, the top half shows the next page', () => {
    const four: Page[] = [
      { first: 0, last: 3 },
      { first: 4, last: 7 },
      { first: 8, last: 8 },
    ];
    // Top half being played: nothing yet.
    expect(shownLines(four, { page: 0, carry: null }, { page: 1, line: 1, to: 4 })).toEqual([
      0, 1, 2, 3,
    ]);
    // Bottom half: lines 4 and 5 replace 0 and 1, in their places.
    expect(shownLines(four, { page: 0, carry: null }, { page: 1, line: 2, to: 4 })).toEqual([
      4, 5, 2, 3,
    ]);
    // Then the turn, with line 3 carried: the same places, one more line turned.
    expect(shownLines(four, { page: 1, carry: 3 })).toEqual([4, 5, 6, 3]);
    // A next page of one line fills only its line.
    expect(shownLines(four, { page: 1, carry: null }, { page: 2, line: 7, to: 8 })).toEqual([
      8, 5, 6, 7,
    ]);
    // Paged away by hand (the line played is not shown): nothing changes.
    expect(shownLines(four, { page: 1, carry: null }, { page: 2, line: 2, to: 8 })).toEqual([
      4, 5, 6, 7,
    ]);
    // A repeat back to line 6, in the bottom half of its page: no preview; it turns whole.
    const eight: Page[] = [
      { first: 0, last: 3 },
      { first: 4, last: 7 },
      { first: 8, last: 11 },
    ];
    expect(shownLines(eight, { page: 2, carry: null }, { page: 1, line: 10, to: 6 })).toEqual([
      8, 9, 10, 11,
    ]);
    // Back to line 5, in the top half: the top half is shown.
    expect(shownLines(eight, { page: 2, carry: null }, { page: 1, line: 10, to: 5 })).toEqual([
      4, 5, 10, 11,
    ]);
  });

  it('a turn that would hide the line played waits for its last beat', () => {
    const four: Page[] = [
      { first: 0, last: 3 },
      { first: 4, last: 7 },
    ];
    const beat = 960;
    const bar = 4 * beat; // "Turn early": 1 bar
    // Line 5 (row 2) jumps back to line 1 (row 2): not on beats 1-3 of the bar...
    for (const left of [bar, 3 * beat, 2 * beat + 1]) {
      expect(dueLine(four, 5, 1, left, bar, beat), `${left} ticks left`).toBeNull();
    }
    // ...on its last beat.
    expect(dueLine(four, 5, 1, beat, bar, beat)).toBe(1);
    expect(dueLine(four, 5, 1, 10, bar, beat)).toBe(1);
    // Other rows, or the same page: as early as asked.
    expect(dueLine(four, 6, 1, bar, bar, beat)).toBe(1);
    expect(dueLine(four, 7, 0, bar, bar, beat)).toBe(0);
    expect(dueLine(four, 1, 2, bar, bar, beat)).toBe(2);
    // Not yet within the anticipation, or within it.
    expect(dueLine(four, 6, 1, 2 * beat + 1, 2 * beat, beat)).toBeNull();
    expect(dueLine(four, 6, 1, 2 * beat, 2 * beat, beat)).toBe(1);
    // "Turn early" 1 beat: a clash turns then, as before.
    expect(dueLine(four, 5, 1, beat, beat, beat)).toBe(1);
    // The turn itself: the next line in its row, the line played not carried over it.
    expect(followPage(four, { page: 1, carry: null }, 5, 1)).toEqual({ page: 0, carry: null });
  });

  it('turns back for a repeat or loop that jumps to an earlier page', () => {
    expect(followPage(pages, { page: 2, carry: null }, 5, 0)).toEqual({ page: 0, carry: 5 });
  });

  it('a page of one line is turned to alone: no carried line pushes it out of view', () => {
    const single: Page[] = [
      { first: 0, last: 0 },
      { first: 1, last: 1 },
    ];
    const shown = followPage(single, { page: 0, carry: null }, 0, 1);
    expect(shown).toEqual({ page: 1, carry: null });
    expect(shownLines(single, shown)).toEqual([1]);
    // Still in the last bar of line 0, the next bar due: it stays turned.
    expect(followPage(single, shown, 0, 1)).toBe(shown);
    expect(followPage(single, shown, 1, null)).toBe(shown);
  });

  it('nothing due: keeps the bar being heard on screen', () => {
    // Paged away by hand, then the bar changes: back to the bar heard.
    expect(followPage(pages, { page: 2, carry: null }, 1, null)).toEqual({ page: 0, carry: null });
    // The next bar on the same page: no turn.
    expect(followPage(pages, { page: 0, carry: null }, 0, 1)).toEqual({ page: 0, carry: null });
  });

  it('the next played bar wraps at the loop end; the label skips bars on screen', () => {
    const loop = { from: 2, to: 5, enabled: true };
    expect(nextPlayed(5, 10, loop)).toBe(2);
    expect(nextPlayed(5, 10, { ...loop, enabled: false })).toBe(6);
    expect(nextPlayed(9, 10, null)).toBeNull();
    // Bars 0–3 on line 0, 4–7 on line 1, 8–9 on line 2; lines 0 and 1 are shown.
    const lineOf = (m: number) => Math.floor(m / 4);
    expect(nextOffscreen(1, 10, null, lineOf, [0, 1])).toBe(8);
    expect(nextOffscreen(1, 10, loop, lineOf, [0, 1])).toBeNull(); // the loop stays on screen
    expect(nextOffscreen(5, 10, loop, lineOf, [1, 2])).toBe(2);
  });
});
