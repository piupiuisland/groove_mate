// SPDX-License-Identifier: GPL-2.0-only
// Triplets and mixed rhythms (docs/plans/tuplets.md, PR 1): the 1/48 grid plays them
// exactly; triplets rounded onto the 1/32 grid are flagged, and the regrid script moves
// songs to the 1/48 grid.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

/** A 4/4 bar on the 1/32 grid with `note` on the given steps. */
const lane32 = (steps: number[], note = 'x') =>
  Array.from({ length: 32 }, (_, i) => (steps.includes(i) ? note : '-')).join('');
const bar32 = (lanes: Record<string, string>) =>
  '?TimeSig=4/4&Div=32&Tempo=100&Measures=1' +
  Object.entries(lanes)
    .map(([name, notes]) => `&${name}=|${notes}|`)
    .join('');
/** An 8th-note triplet in beat 2 played hi-hat → snare → kick (steps 8, 11, 13). */
const ACROSS = bar32({
  H: lane32([0, 4, 8, 20, 24, 28]),
  S: lane32([11, 24], 'o'),
  K: lane32([0, 13, 16], 'o'),
});
/** A tom fill in beat 4: T1 → T2 → T3 (steps 24, 27, 29), as in the example's Fill. */
const FILL = bar32({
  H: lane32([0, 4, 8, 12, 16, 20]),
  S: lane32([8], 'o'),
  K: lane32([0, 16], 'o'),
  T1: lane32([24], 'o'),
  T2: lane32([27], 'o'),
  T3: lane32([29], 'o'),
});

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

  it('finds a triplet played across lanes: hi-hat → snare → kick, a tom fill', () => {
    expect(warnings(ACROSS)).toEqual([
      'warning Verse, bar 5: beat 2 looks like an 8th-note triplet written on the 1/32 grid; it plays up to 25 ms off. Use "division": 48 for exact triplets',
    ]);
    expect(warnings(FILL)).toEqual([
      'warning Verse, bar 5: beat 4 looks like an 8th-note triplet written on the 1/32 grid; it plays up to 25 ms off. Use "division": 48 for exact triplets',
    ]);
  });

  it("gives the time off at the song's tempo, not the block's", () => {
    const file = JSON.parse(readFileSync('examples/basic-rock-beat.json', 'utf8')) as {
      grooves: {
        song: { tempo: number; division: number; parts: { blocks: { query: string }[] }[] };
      }[];
    };
    const song = file.grooves[0]!.song;
    song.tempo = 200;
    song.division = 32;
    song.parts = [
      {
        ...song.parts[0]!,
        blocks: [{ ...song.parts[0]!.blocks[0]!, query: ROUNDED.replace('Tempo=100&', '') }],
      },
    ];
    const [record] = checkBackupText(JSON.stringify(file));
    expect(record!.problems.map((p) => p.message)).toEqual([
      expect.stringContaining('it plays up to 13 ms off'),
    ]);
  });

  it('counts a sticking letter on an odd 32nd as a real 32nd, like regrid', () => {
    // a sticking on a triplet note is fine
    const onTriplet = `${ROUNDED}&Stickings=|${lane32([0, 21], 'R')}|`;
    expect(warnings(onTriplet)).toHaveLength(1);
    expect(regridQuery(onTriplet).query).toContain(
      'Stickings=|R-------------------------------R---------------|',
    );
    // one between them makes the bar real 32nds: no warning, and regrid refuses
    const between = `${ROUNDED}&Stickings=|${lane32([0, 23], 'R')}|`;
    expect(warnings(between)).toEqual([]);
    expect(regridQuery(between).problems).toEqual([
      'bar 1, H: a 32nd note (step 22); the 1/48 grid has no 32nds',
      'bar 1, H: a 32nd note (step 28); the 1/48 grid has no 32nds',
      'bar 1, Stickings: a 32nd note (step 24); the 1/48 grid has no 32nds',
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

  it('snaps triplets played across lanes', () => {
    const across = regridQuery(ACROSS);
    expect(across.snapped).toBe(1);
    const gd = parseGroove(across.query!);
    const at = (lane: unknown[]) => lane.flatMap((v, i) => (v ? [i] : []));
    expect([at(gd.hh_array), at(gd.snare_array), at(gd.kick_array)]).toEqual([
      [0, 6, 12, 30, 36, 42],
      [16, 36],
      [0, 20, 24],
    ]);
    const fill = parseGroove(regridQuery(FILL).query!);
    expect(fill.toms_array.slice(0, 3).map(at)).toEqual([[36], [40], [44]]);
  });

  it('moves the 1/4 and 1/8 grids too: an 8th step is 6 slots', () => {
    const result = regridQuery(
      '?TimeSig=4/4&Div=8&Tempo=90&Measures=1&H=|xxxxxxxx|&S=|--o---o-|&K=|o---o---|',
    );
    expect(result.query).toBe(
      '?TimeSig=4/4&Div=48&Tempo=90&Measures=1&H=|x-----x-----x-----x-----x-----x-----x-----x-----|&S=|------------o-----------------------o-----------|&K=|o-----------------------o-----------------------|',
    );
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

  /** Run the script; its output, exit code and the files it wrote. */
  function run(records: object[], args: string[] = [], name = 'song.json') {
    const dir = mkdtempSync(join(tmpdir(), 'regrid-'));
    const input = join(dir, name);
    writeFileSync(input, JSON.stringify({ ...example, grooves: records }));
    let said: string;
    let code = 0;
    try {
      said = execFileSync('node', ['scripts/regrid.ts', ...args, input], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (e) {
      const failed = e as { status: number; stdout: string; stderr: string };
      said = failed.stdout + failed.stderr;
      code = failed.status;
    }
    return { said, code, files: readdirSync(dir).sort(), dir };
  }
  type Record = (typeof example.grooves)[number];
  const example = JSON.parse(readFileSync('examples/basic-rock-beat.json', 'utf8')) as {
    grooves: {
      name: string;
      song: { division: number; parts: { blocks: { query: string }[] }[] };
    }[];
  };
  const songWith = (name: string, division: number, query: string): Record => {
    const record = structuredClone(example.grooves[0]!);
    record.name = name;
    record.song.division = division;
    record.song.parts = [
      { ...record.song.parts[0]!, blocks: [{ ...record.song.parts[0]!.blocks[0]!, query }] },
    ];
    return record;
  };
  const rockBeat = example.grooves[0]!; // Div=8
  const sixEight = (JSON.parse(readFileSync('examples/six-eight.json', 'utf8')) as typeof example)
    .grooves[0]!;

  it('moves the songs with rounded triplets and leaves the rest of a file alone', () => {
    const { said, code, files, dir } = run([songWith('Rounded', 32, ROUNDED), rockBeat, sixEight]);
    expect(code).toBe(0);
    expect(said).toMatch(/1 moved to the 1\/48 grid, 1 triplet snapped/);
    expect(files).toEqual(['song.48.json', 'song.json']);
    const out = JSON.parse(readFileSync(join(dir, 'song.48.json'), 'utf8')) as typeof example;
    expect(out.grooves[0]!.song.division).toBe(48);
    expect(out.grooves[0]!.song.parts[0]!.blocks[0]!.query).toBe(EXACT);
    expect(out.grooves[1]).toEqual(rockBeat);
    expect(out.grooves[2]).toEqual(sixEight);
  });

  it('with --all moves every straight-grid record and says which it leaves', () => {
    const { said, code, dir } = run([rockBeat, sixEight], ['--all']);
    expect(code).toBe(0);
    expect(said).toMatch(/1 moved to the 1\/48 grid, 0 triplets snapped/);
    expect(said).toContain(
      `Left as they are:\n- ${sixEight.name}: Groove, only the straight grids (1/4 to 1/32) in x/4 can be moved (this is Div=8, 6/8)`,
    );
    const out = JSON.parse(readFileSync(join(dir, 'song.48.json'), 'utf8')) as typeof example;
    expect(out.grooves[0]!.song.division).toBe(48);
  });

  it('writes nothing when there is nothing to move, or when a song with triplets can’t move', () => {
    expect(run([rockBeat, sixEight])).toMatchObject({ code: 0, files: ['song.json'] });
    const swung = songWith('Swung', 32, ROUNDED.replace('Tempo=100', 'Tempo=100&Swing=20'));
    const refused = run([swung, rockBeat]);
    expect(refused.code).toBe(1);
    expect(refused.files).toEqual(['song.json']);
    expect(refused.said).toContain('Swung: Groove, Swing=20: swing bends triplets');
  });

  it('writes nothing when the result fails the import check', () => {
    // A block in another meter than its song: an error the import check reports.
    const broken = songWith('Broken', 32, ROUNDED.replace('TimeSig=4/4', 'TimeSig=3/4'));
    const result = run([songWith('Rounded', 32, ROUNDED), broken]);
    expect(result.code).toBe(1);
    expect(result.files).toEqual(['song.json']);
    expect(result.said).toContain("doesn't pass the import check");
  });

  it('names the output whatever the case of .json', () => {
    expect(run([songWith('Rounded', 32, ROUNDED)], [], 'song.JSON').files).toEqual([
      'song.48.json',
      'song.JSON',
    ]);
  });
});
