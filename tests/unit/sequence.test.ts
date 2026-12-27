// SPDX-License-Identifier: GPL-2.0-only
/** Repeat expansion: written ↔ played measures, and single grooves as one-part songs. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup, type GrooveRecord } from '../../src/core/groove/library.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import {
  barCountText,
  barRangeText,
  barText,
  buildSequence,
  playedIndexOf,
  ordinal,
  writtenBarOf,
} from '../../src/core/score/sequence.ts';

const root = new URL('../../', import.meta.url);
const record = (name: string): GrooveRecord =>
  parseBackup(readFileSync(new URL(`examples/${name}.json`, root), 'utf8'))[0]!;

describe('buildSequence', () => {
  // Intro (2 bars) ×1, Verse (4 bars) ×2, Chorus (4 bars) ×1, Fill (1 bar) ×1
  const seq = buildSequence(arrangementOf(record('song-structure'))!);

  it('lists the written and played measures', () => {
    expect(seq.written).toHaveLength(11);
    expect(seq.played).toHaveLength(15);
    expect(seq.partStarts).toEqual([0, 2, 6, 10]);
    expect(seq.played.map((m) => m.written)).toEqual([
      0, 1, 2, 3, 4, 5, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(seq.played.map((m) => m.pass)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
  });

  it('links each written measure to every pass that plays it', () => {
    expect(seq.written[3]).toMatchObject({
      partId: 'p-verse',
      measure: 1,
      blockId: 'b-verse-1',
      blockMeasure: 1,
      played: [3, 7],
    });
    expect(seq.written[4]).toMatchObject({ blockId: 'b-verse-2', blockMeasure: 0, played: [4, 8] });
  });

  it('finds a played measure from a sync position', () => {
    expect(playedIndexOf(seq, { partId: 'p-verse', pass: 1, measure: 2 })).toBe(8);
    expect(playedIndexOf(seq, { partId: 'p-verse', pass: 2, measure: 0 })).toBe(-1);
    expect(playedIndexOf(seq, { partId: 'nope', pass: 0, measure: 0 })).toBe(-1);
  });
});

describe('bar numbers as the sheet writes them', () => {
  // Intro (bars 1–2), Verse (bars 3–6) ×2, Chorus (bars 7–10), Fill (bar 11): 15 played.
  const seq = buildSequence(arrangementOf(record('song-structure'))!);

  it('a played bar is its written bar, with the pass when its part repeats', () => {
    expect(writtenBarOf(seq, 6)).toEqual({ bar: 3, pass: 2, passes: 2 });
    expect(writtenBarOf(seq, 15)).toBeNull();
    expect([0, 2, 6, 9, 10, 14].map((p) => barText(seq, p))).toEqual([
      '1',
      '3 (1/2)',
      '3 (2/2)',
      '6 (2/2)',
      '7',
      '11',
    ]);
  });

  it('a range: one pass written once, else each end with its own', () => {
    expect(barRangeText(seq, 2, 5)).toBe('3–6 (1/2)');
    expect(barRangeText(seq, 6, 9)).toBe('3–6 (2/2)');
    expect(barRangeText(seq, 4, 7)).toBe('5 (1/2)–4 (2/2)');
    expect(barRangeText(seq, 9, 11)).toBe('6 (2/2)–8');
    expect(barRangeText(seq, 10, 13)).toBe('7–10');
    expect(barRangeText(seq, 0, 0)).toBe('1');
  });
});

describe('arrangementOf', () => {
  it('makes a single groove a one-part song at its counted tempo', () => {
    const [groove] = parseBackup(
      JSON.stringify({
        kind: 'groove-studio-backup',
        schemaVersion: 1,
        grooves: [
          {
            id: 'g',
            name: 'Shuffle',
            query:
              '?TimeSig=6/8&Div=8&Tempo=90&Measures=3&H=|xxxxxx|xxxxxx|xxxxxx|&S=|---o--|---o--|---o--|&K=|o-----|o-----|o-----|',
          },
        ],
      }),
    );
    const arrangement = arrangementOf(groove!)!;
    expect(arrangement).toMatchObject({ numBeats: 6, noteValue: 8, division: 8, tempo: 60 });
    expect(buildSequence(arrangement).played).toHaveLength(3);
  });
});

describe('bar counts and ordinals', () => {
  it('counts the bar of how many on the sheet, with the pass', () => {
    const seq = buildSequence(arrangementOf(record('song-structure'))!);
    expect([0, 2, 6, 10, 14].map((i) => barCountText(seq, i))).toEqual([
      '1 / 11',
      '3 / 11 · 1/2',
      '3 / 11 · 2/2',
      '7 / 11',
      '11 / 11',
    ]);
  });
  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '101st',
      '111th',
    ]);
  });
});
