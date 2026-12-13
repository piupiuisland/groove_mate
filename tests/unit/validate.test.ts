// SPDX-License-Identifier: GPL-2.0-only
/** Groove Mate's import check: every problem is reported by part and bar, never dropped silently. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BackupError } from '../../src/core/groove/library.ts';
import { checkBackupText, checkQuery, checkSong } from '../../src/core/groove/validate.ts';
import { rng, randomSong } from './groove-corpus.ts';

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

  it('reports lanes Groove Studio would rescale, fill in or read as rests', () => {
    const query = `${Q}&H=|xxxxxxx|&S=|--q---o-|&S=|--------|&T1=|--x-|`;
    expect(lines(checkQuery(query, 'Fill', 7))).toEqual([
      'warning Fill, bar 7: the snare lane (S) is given twice; the first is used',
      'warning Fill, bar 7: no kick lane (K): Groove Scribe plays its default kick pattern there, not silence',
      'error Fill, bar 7: H: 7 steps, expected 8',
      'warning Fill, bar 7: S: "q" is not a snare note; it plays as a rest',
      'error Fill, bar 7: T1: 4 steps, expected 8',
    ]);
  });

  it('reports bars missing from a lane', () => {
    const query =
      '?TimeSig=4/4&Div=8&Measures=2&H=|xxxxxxxx|&S=|--o---o-|--o---o-|&K=|o---o---|o---o---|';
    expect(lines(checkQuery(query, 'Chorus', 1))).toEqual([
      'error Chorus, bars 1–2: H has 1 bar (8 steps), expected 2 of 8 steps',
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
      'warning The Verse: the name is shortened or cleaned to "The Verse"',
      'warning The Verse: repeat 12 is changed to 8 (1 to 8)',
      'warning Chorus: no part "id": a random one is made, so sync points can\'t refer to it reliably',
      'warning Chorus, bar 1: no block "id": a random one is made, so sync points can\'t refer to it reliably',
      'warning Chorus, bar 2: block id "b" is used more than once',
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
});
