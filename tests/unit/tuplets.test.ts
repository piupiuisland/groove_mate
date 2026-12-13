// SPDX-License-Identifier: GPL-2.0-only
// Triplets and mixed rhythms (docs/plans/tuplets.md, PR 1): the 1/48 grid plays them
// exactly; triplets rounded onto the 1/32 grid are flagged, and the regrid script moves
// songs to the 1/48 grid.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGroove } from '../../src/core/groove/grooveModel.ts';
import { regridQuery, regridSong } from '../../src/core/groove/regrid.ts';
import { checkBackupText, checkQuery } from '../../src/core/groove/validate.ts';
import { grooveEvents } from '../../src/core/score/events.ts';
import { queryCorpus } from './groove-corpus.ts';

const HATS = new Set([42, 44, 46]);
const hats = (query: string) =>
  grooveEvents(parseGroove(query), 4)
    .drums.filter((e) => HATS.has(e.note))
    .map((e) => e.tick);

/** The bug report's bar: a quarter-note triplet on beats 3–4, rounded onto the 1/32 grid. */
const ROUNDED =
  '?TimeSig=4/4&Div=32&Tempo=100&Measures=1&H=|x-------x-------x----x-----x----|&S=|--------o---------------o-------|&K=|o---------------o---------------|';
/** The same bar written exactly at Div=48 (docs/song-json-guide.md). */
const EXACT =
  '?TimeSig=4/4&Div=48&Tempo=100&Measures=1&H=|x-----------x-----------x-------x-------x-------|&S=|------------o-----------------------o-----------|&K=|o-----------------------o-----------------------|';

const warnings = (query: string) =>
  checkQuery(query, 'Verse', 5).map((p) => `${p.severity} ${p.where}: ${p.message}`);

describe('the 1/48 grid', () => {
  it('plays a quarter-note triplet at exact ticks; the 1/32 grid is 40 ticks off', () => {
    expect(hats(EXACT)).toEqual([0, 960, 1920, 2560, 3200]);
    expect(hats(ROUNDED)).toEqual([0, 960, 1920, 2520, 3240]);
  });

  it('plays every note of the mixed-triplets example on an exact grid slot', () => {
    const file = readFileSync('examples/mixed-triplets.json', 'utf8');
    const [record] = checkBackupText(file);
    expect(record!.problems).toEqual([]);
    const song = record!.record!.song!;
    expect(song.division).toBe(48);
    for (const part of song.parts) {
      for (const block of part.blocks) {
        for (const e of grooveEvents(parseGroove(block.query), 4).drums) {
          expect(e.tick % 80, `${part.label} ${e.tick}`).toBe(0); // 80 ticks = 1/48 note
        }
      }
    }
    // Bar 2 of "Mixed" is the bug report's bar.
    expect(hats(song.parts[0]!.blocks[0]!.query).filter((t) => t >= 3840)).toEqual(
      [0, 960, 1920, 2560, 3200].map((t) => t + 3840),
    );
  });
});

describe('import warnings', () => {
  it('flags triplets rounded onto the 1/32 grid, with the time they are off', () => {
    expect(warnings(ROUNDED)).toEqual([
      'warning Verse, bar 5: beats 3–4 look like a quarter-note triplet written on the 1/32 grid; it plays up to 25 ms off. Use "division": 48 for exact triplets',
    ]);
    // An 8th-note triplet in beat 2 at 120 BPM: 21 ms.
    expect(
      warnings(
        '?TimeSig=4/4&Div=32&Tempo=120&Measures=1&H=|x-x-x-x-x--x-x--x-x-x-x-x-x-x-x-|&S=|--------o---------------o-------|&K=|o---------------o---------------|',
      ),
    ).toEqual([
      'warning Verse, bar 5: beat 2 looks like an 8th-note triplet written on the 1/32 grid; it plays up to 21 ms off. Use "division": 48 for exact triplets',
    ]);
  });

  it('stays quiet on straight rhythms, real 32nds, exact triplets and the 1/16 grid', () => {
    // Real 32nds elsewhere in the bar: a dotted figure, not a rounded triplet.
    expect(
      warnings(
        '?TimeSig=4/4&Div=32&Tempo=100&Measures=1&H=|x--x--x-xxxxxxxx----------------|&S=|--------o---------------o-------|&K=|o---------------o---------------|',
      ),
    ).toEqual([]);
    expect(warnings(EXACT)).toEqual([]);
    expect(
      warnings(
        '?TimeSig=4/4&Div=16&Tempo=100&Measures=1&H=|x-xxx-xxx-xxx-xx|&S=|----o-------o---|&K=|o-------o-------|',
      ),
    ).toEqual([]);
  });

  it('never flags a rounded triplet in the seeded corpus or the examples', () => {
    const queries = queryCorpus(1500, 11);
    const flagged = queries.filter((q) =>
      checkQuery(q, 'x', 1).some((p) => p.message.includes('written on the 1/32 grid')),
    );
    expect(flagged).toEqual([]);
  });

  it('warns about swing on a triplet grid: it bends the triplets', () => {
    const swung = EXACT.replace('Tempo=100', 'Tempo=100&Swing=30');
    expect(warnings(swung)).toEqual([
      expect.stringMatching(/^warning Verse, bar 5: Swing=30 on a triplet grid delays/),
    ]);
    // What it does: the middle note of each 8th triplet comes 30% of a step late at Div=12.
    const div12 = (swing: number) =>
      hats(
        `?TimeSig=4/4&Div=12&Tempo=100&Swing=${swing}&Measures=1&H=|xxxxxxxxxxxx|&S=|------------|&K=|------------|`,
      ).slice(0, 3);
    expect(div12(0)).toEqual([0, 320, 640]);
    expect(div12(30)).toEqual([0, 416, 640]);
  });
});

describe('regrid', () => {
  it('moves the bug report bar to the 1/48 grid, its triplet exact', () => {
    const result = regridQuery(ROUNDED);
    expect(result).toEqual({ query: EXACT, problems: [], snapped: 1 });
  });

  it('keeps straight notes in place: a 16th step is 3 slots', () => {
    const result = regridQuery(
      '?TimeSig=3/4&Div=16&Tempo=90&Measures=1&H=|x-x-x-x-x-x-|&S=|----o-------|&K=|o-------o---|',
    );
    expect(result.query).toBe(
      '?TimeSig=3/4&Div=48&Tempo=90&Measures=1&H=|x-----x-----x-----x-----x-----x-----|&S=|------------o-----------------------|&K=|o-----------------------o-----------|',
    );
    expect(hats(result.query!)).toEqual([0, 480, 960, 1440, 1920, 2400]);
  });

  it('refuses what the 1/48 grid can’t hold, and changes nothing', () => {
    const thirtySeconds =
      '?TimeSig=4/4&Div=32&Tempo=100&Measures=1&H=|xxxxxxxx------------------------|&S=|--------o---------------o-------|&K=|o---------------o---------------|';
    expect(regridQuery(thirtySeconds).problems).toEqual([
      'bar 1, H: a 32nd note (step 2); the 1/48 grid has no 32nds',
      'bar 1, H: a 32nd note (step 4); the 1/48 grid has no 32nds',
      'bar 1, H: a 32nd note (step 6); the 1/48 grid has no 32nds',
      'bar 1, H: a 32nd note (step 8); the 1/48 grid has no 32nds',
    ]);
    expect(regridQuery(ROUNDED.replace('Tempo=100', 'Tempo=100&Swing=20')).problems).toEqual([
      'Swing=20: swing bends triplets on the 1/48 grid; leave it out first',
    ]);
    expect(regridQuery(ROUNDED.replace('x----|&S', 'x-----|&S')).problems[0]).toMatch(
      /H lane doesn't have 1 bar of 32 steps/,
    );
    const song = {
      division: 32,
      parts: [
        { label: 'Verse', blocks: [{ query: ROUNDED }] },
        { label: 'Fill', blocks: [{ query: thirtySeconds }] },
      ],
    };
    expect(regridSong(song).problems[0]).toBe(
      'Fill, bar 1, H: a 32nd note (step 2); the 1/48 grid has no 32nds',
    );
    expect(song.division).toBe(32);
    expect(song.parts[0]!.blocks[0]!.query).toBe(ROUNDED);
  });

  it('converts a whole file from the command line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'regrid-'));
    const input = join(dir, 'song.json');
    const file = JSON.parse(readFileSync('examples/basic-rock-beat.json', 'utf8')) as {
      grooves: { song: { division: number; parts: { blocks: { query: string }[] }[] } }[];
    };
    file.grooves[0]!.song.division = 32;
    file.grooves[0]!.song.parts[0]!.blocks[0]!.query = ROUNDED;
    writeFileSync(input, JSON.stringify(file));
    const said = execFileSync('node', ['scripts/regrid.ts', input], { encoding: 'utf8' });
    expect(said).toMatch(/1 moved to the 1\/48 grid, 1 triplet snapped/);
    const out = JSON.parse(readFileSync(join(dir, 'song.48.json'), 'utf8')) as typeof file;
    expect(out.grooves[0]!.song.division).toBe(48);
    expect(out.grooves[0]!.song.parts[0]!.blocks[0]!.query).toBe(EXACT);
  });
});
