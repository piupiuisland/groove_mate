// SPDX-License-Identifier: GPL-2.0-only
/** Repeat expansion: written ↔ played measures, and single grooves as one-part songs. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup, type GrooveRecord } from '../../src/core/groove/library.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { buildSequence, playedIndexOf } from '../../src/core/score/sequence.ts';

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
