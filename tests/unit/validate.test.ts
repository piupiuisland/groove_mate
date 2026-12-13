// SPDX-License-Identifier: GPL-2.0-only
/** Groove Mate's import check: every problem is reported by part and bar, never dropped silently. */
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { BackupError } from '../../src/core/groove/library.ts';
import { checkBackupText, checkQuery, checkSong } from '../../src/core/groove/validate.ts';
import { cleanSong, rng, randomSong } from './groove-corpus.ts';

const root = new URL('../../', import.meta.url);
const example = (name: string) => readFileSync(new URL(`examples/${name}.json`, root), 'utf8');
const lines = (problems: { severity: string; where: string; message: string }[]) =>
  problems.map((p) => `${p.severity} ${p.where}: ${p.message}`);

const Q = '?TimeSig=4/4&Div=8&Measures=1';
const ROCK = `${Q}&H=|xxxxxxxx|&S=|--o---o-|&K=|o---o---|`;
const ROCK2 =
  '?TimeSig=4/4&Div=8&Measures=2&H=|xxxxxxxx|xxxxxxxx|&S=|--o---o-|--o---o-|&K=|o---o---|o---o---|';
const song = (parts: unknown[], extra: object = {}) => ({
  numBeats: 4,
  noteValue: 4,
  division: 8,
  tempo: 90,
  parts,
  ...extra,
});
const part = (label: string, blocks: unknown[], extra: object = {}) => ({
  id: `p-${label}`,
  label,
  repeat: 1,
  blocks,
  ...extra,
});

describe('checkBackupText', () => {
  it.each(['basic-rock-beat', 'song-structure', 'six-eight', 'teacher-arrangement'])(
    'finds nothing wrong in examples/%s.json',
    (name) => {
      const [check] = checkBackupText(example(name));
      expect(check!.problems).toEqual([]);
      expect(check!.record?.kind).toBe('song');
    },
  );

  it.each([
    ['not json', /not valid JSON/],
    ['{"grooves": []}', /not a Song JSON/],
    ['{"kind":"groove-studio-backup","schemaVersion":2,"grooves":[]}', /newer version/],
  ])('rejects %s', (text, message) => {
    expect(() => checkBackupText(text)).toThrow(BackupError);
    expect(() => checkBackupText(text)).toThrow(message);
  });

  it('reports records Groove Studio skips', () => {
    const text = JSON.stringify({
      kind: 'groove-studio-backup',
      schemaVersion: 1,
      grooves: [
        { name: 'No id', kind: 'song', song: song([part('A', [{ id: 'b', query: ROCK }])]) },
        { id: 'g1', name: 'Bad link', query: 'hello' },
        {
          id: 's1',
          name: 'Empty',
          kind: 'song',
          song: song([part('A', [{ id: 'b', query: '?TimeSig=3/4&Div=8' }])]),
        },
        { id: 'g2', name: 'Good groove', query: ROCK },
      ],
    });
    const checks = checkBackupText(text);
    expect(checks.map((c) => c.record?.id ?? null)).toEqual([null, null, null, 'g2']);
    expect(lines(checks.flatMap((c) => c.problems))).toEqual([
      'error No id: record: it has no "id", so it is skipped',
      'error Bad link: groove: its "query" is not a Groove Scribe link, so it is skipped',
      "error Empty: A, bar 1: block 1 is left out: its time signature differs from the song's",
      'warning Empty: A: no usable block is left, so the part is left out',
      'error Empty: Song: nothing usable is left, so it is skipped',
    ]);
  });

  it('warns about record fields Groove Studio leaves out', () => {
    const text = JSON.stringify({
      kind: 'groove-studio-backup',
      schemaVersion: 1,
      grooves: [
        {
          id: 's1',
          name: 'Song',
          kind: 'song',
          artist: 'The Band',
          practice: { bpm: 90 },
          song: song([part('A', [{ id: 'b', query: ROCK }])]),
        },
        { id: 'g1', name: 'Groove', query: ROCK, bpm: 90, practice: { bpm: 90 } },
      ],
    });
    expect(lines(checkBackupText(text).flatMap((c) => c.problems))).toEqual([
      'warning Song: record: "artist" is not a Groove Studio record field and is left out',
      'warning Song: record: "practice" is not a Groove Studio record field and is left out',
      'warning Groove: record: "bpm" is not a Groove Studio record field and is left out',
    ]);
  });
});

describe('checkSong', () => {
  it('reports dropped blocks with their bars as written in the file', () => {
    const problems = checkSong(
      song([
        part('Verse', [
          { id: 'b1', query: ROCK2 },
          { id: 'b2', query: ROCK.replace('Div=8', 'Div=16') },
          { id: 'b3', query: 'TimeSig=4/4' },
          { id: 'b4', query: '?TimeSig=4/4&Div=8&Measures=3&H=|x|&S=|x|&K=|x|' },
          { id: 'b5', query: '?TimeSig=4/4&Title=%E0%A4%A&Div=8' },
          { id: 'b6', query: ROCK },
        ]),
      ]),
    );
    expect(lines(problems)).toEqual([
      "error Verse, bar 3: block 2 is left out: its grid (Div) differs from the song's",
      'error Verse, bar 4: block 3 is left out: not a Groove Scribe query (it must start with "?")',
      'error Verse, bars 5–7: block 4 is left out: it has more than 2 measures',
      'error Verse, bar 8: block 5 is left out: the query could not be read',
    ]);
  });

  it('reports lanes Groove Studio would read shifted, stretched, filled in or as rests', () => {
    const query = `${Q}&H=|xxxxxxx|&S=|--q---o-|&S=|--------|&T1=|--x-|`;
    expect(lines(checkQuery(query, 'Fill', 7))).toEqual([
      'warning Fill, bar 7: the snare lane (S) is given twice; the first is used',
      'warning Fill, bar 7: no kick lane (K): Groove Scribe plays its default kick pattern there, not silence',
      'error Fill, bar 7: H: 7 steps, expected 8; the last step plays as a rest',
      'warning Fill, bar 7: S: "q" is not a snare note; it plays as a rest',
      'error Fill, bar 7: T1: 4 steps, expected 8; Groove Scribe stretches it to fit, so the rhythm changes',
    ]);
  });

  it('reports bars missing from a lane', () => {
    const query =
      '?TimeSig=4/4&Div=8&Measures=2&H=|xxxxxxxx|&S=|--o---o-|--o---o-|&K=|o---o---|o---o---|';
    expect(lines(checkQuery(query, 'Chorus', 1))).toEqual([
      'error Chorus, bars 1–2: H: 8 steps in 1 bar, expected 2 × 8; Groove Scribe stretches it to fit, so the rhythm changes',
    ]);
  });

  it('only warns about misplaced bar lines when the steps are right (they play as written)', () => {
    const query =
      '?TimeSig=4/4&Div=8&Measures=2&H=|x-x-x-x-x-x-x-x-|&S=|--o---o|---o---o-|&K=|o---o---|o---o---|';
    expect(lines(checkQuery(query, 'Verse', 1))).toEqual([
      "warning Verse, bars 1–2: H: the bar lines don't match the steps (16); Groove Scribe ignores them and plays the 16 steps in order, 8 per bar",
      "warning Verse, bars 1–2: S: the bar lines don't match the steps (7 + 9); Groove Scribe ignores them and plays the 16 steps in order, 8 per bar",
    ]);
  });

  it('says which bars are off when several are', () => {
    const query =
      '?TimeSig=4/4&Div=8&Measures=2&H=|xxxxxxx|xxxxxx|&S=|--o---o-|--o---o-|&K=|o---o---|o---o---|';
    expect(lines(checkQuery(query, 'Verse', 5))).toEqual([
      'error Verse, bars 5–6: H: bar 5 has 7 steps, bar 6 has 6 steps, expected 8 each; Groove Scribe ignores bar lines, so the notes after bar 5 move earlier and the last 3 steps play as rests',
    ]);
  });

  it('says when a wrong bar before the last moves the notes after it', () => {
    const query =
      '?TimeSig=4/4&Div=8&Measures=2&H=|xxxxxxx|xxxxxxxx|&S=|--o---o--|--o---o-|&K=|o---o---|o---o---|';
    expect(lines(checkQuery(query, 'Verse', 3))).toEqual([
      'error Verse, bar 3: H: 7 steps, expected 8; Groove Scribe ignores bar lines, so the notes after bar 3 move earlier and the last step plays as a rest',
      'error Verse, bar 3: S: 9 steps, expected 8; Groove Scribe ignores bar lines, so the notes after bar 3 move later and the last step is cut off',
    ]);
  });

  it('reports changed tempo, labels, repeats and ids', () => {
    const problems = checkSong(
      song(
        [
          part('The "Verse"', [{ id: 'b', query: ROCK }], { repeat: 12 }),
          { label: 'Chorus', repeat: 1, blocks: [{ query: ROCK }, { id: 'b', query: ROCK }] },
          part('Empty', []),
        ],
        { tempo: 119.85 },
      ),
    );
    expect(lines(problems)).toEqual([
      'warning Song: tempo 119.85 is changed to 120 (whole numbers from 30 to 240)',
      'warning The Verse: the name "The \\"Verse\\"" is changed to "The Verse"',
      'warning The Verse: repeat 12 must be a whole number from 1 to 8; 8 is used',
      'warning Chorus: no part "id": a random one is made, so sync points can\'t refer to it reliably',
      'warning Chorus, bar 1: no block "id": a random one is made, so sync points can\'t refer to it reliably',
      'warning Chorus, bar 2: block id "b" is used more than once; Groove Mate gives this one a new id',
      'warning Empty: it has no blocks, so it is left out',
    ]);
  });

  it('rejects a song without a usable meter', () => {
    expect(lines(checkSong({ numBeats: 'x', noteValue: 4, division: 8, parts: [] }))).toEqual([
      'error Song: "numBeats" must be a positive whole number',
    ]);
    expect(lines(checkSong({}))).toEqual(['error Song: it has no "parts" list']);
  });

  it('never throws, and reports something whenever Groove Studio changes the song', async () => {
    const { normalizeSong } = await import('../../src/core/groove/song.ts');
    const r = rng(21);
    for (let n = 0; n < 300; n++) {
      const raw = randomSong(r, n);
      const problems = checkSong(raw);
      const normalized = normalizeSong(structuredClone(raw));
      const blocksIn = Array.isArray(raw.parts)
        ? (raw.parts as { blocks?: unknown }[]).reduce(
            (sum, p) => sum + (Array.isArray(p?.blocks) ? p.blocks.length : 0),
            0,
          )
        : 0;
      const blocksOut = normalized?.parts.reduce((sum, p) => sum + p.blocks.length, 0) ?? 0;
      if (blocksOut < blocksIn) expect(problems.some((p) => p.severity === 'error')).toBe(true);
    }
  });

  it('reports something whenever Groove Studio would change a song (reverse direction)', async () => {
    const { normalizeSong } = await import('../../src/core/groove/song.ts');
    const r = rng(33);
    const missed: string[] = [];
    let clean = 0;
    for (let n = 0; n < 600; n++) {
      const { song: raw, defect } = cleanSong(r, n);
      if (checkSong(raw).length) continue;
      clean++;
      // Nothing reported: Groove Studio must keep the song exactly, apart from filling in
      // the version and the defaults of the optional fields.
      const expected = {
        ...raw,
        version: 1,
        metronome: raw.metronome ?? false,
        showTempo: raw.showTempo ?? true,
      };
      if (!isDeepStrictEqual(normalizeSong(structuredClone(raw)), expected)) {
        missed.push(defect);
      }
    }
    expect(missed).toEqual([]);
    expect(clean).toBeGreaterThan(250); // every defect-free song, at least
  });

  it('reports every defect the clean-song generator makes', () => {
    const r = rng(34);
    for (let n = 0; n < 600; n++) {
      const { song: raw, defect } = cleanSong(r, n, 1);
      expect(checkSong(raw).length, defect).toBeGreaterThan(0);
    }
  });
});
