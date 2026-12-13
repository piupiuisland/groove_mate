// SPDX-License-Identifier: GPL-2.0-only
// Song JSON v1: every example must pass the schema AND be imported unchanged
// by Groove Studio's own code (the pinned reference copy).
import { readFileSync, readdirSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  grooveModel,
  library,
  songModule,
  type GSRecord,
  type GSSong,
} from '../reference/groovestudio.ts';

const root = new URL('../../', import.meta.url);
const readJson = (path: string): unknown => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

const schema = readJson('schemas/song-v1.schema.json') as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

const exampleFiles = readdirSync(new URL('examples/', root)).filter((f) => f.endsWith('.json'));

/** Each lane of a block query, as `[name, bars]`. */
function lanes(query: string): [string, string[]][] {
  return query
    .slice(1)
    .split('&')
    .map((pair) => pair.split('='))
    .filter(([name]) => /^(H|S|K|T[1-4]|C[12]|Stickings)$/.test(name ?? ''))
    .map(([name, value]) => [name ?? '', (value ?? '').split('|').filter(Boolean)]);
}

const MAX_BLOCKS = 200; // Groove Studio's limit for the whole song (song.js)

/**
 * Problems the schema can't express and Groove Studio would hide: ids it keeps
 * even when repeated, blocks it drops, lanes it silently rescales.
 * Phase 1's importer implements the same rules (DATA_FORMAT.md §2).
 */
function strictProblems(song: GSSong): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const unique = (kind: string, id: string) => {
    if (seen.has(`${kind}:${id}`)) problems.push(`${kind} id "${id}" is used more than once`);
    seen.add(`${kind}:${id}`);
  };
  const blocks = song.parts.reduce((sum, part) => sum + part.blocks.length, 0);
  if (blocks > MAX_BLOCKS) problems.push(`${blocks} blocks, at most ${MAX_BLOCKS} in a song`);
  for (const part of song.parts) {
    unique('part', part.id);
    for (const block of part.blocks) {
      unique('block', block.id);
      const at = `${part.label || part.id} / ${block.id}`;
      const gd = grooveModel.parseGroove(block.query);
      if (gd.numBeats !== song.numBeats || gd.noteValue !== song.noteValue) {
        problems.push(`${at}: time signature differs from the song's`);
      }
      if (gd.timeDivision !== song.division) problems.push(`${at}: grid differs from the song's`);
      const steps = gd.notesPerMeasure;
      const laneList = lanes(block.query);
      for (const [name] of laneList.filter(
        ([n], i) => laneList.findIndex(([m]) => m === n) !== i,
      )) {
        problems.push(`${at}: lane ${name} is given more than once`);
      }
      for (const [name, bars] of laneList) {
        if (bars.length !== gd.numberOfMeasures) {
          problems.push(`${at}: ${name} has ${bars.length} bars, expected ${gd.numberOfMeasures}`);
        }
        bars.forEach((bar, i) => {
          if (bar.length !== steps) {
            problems.push(`${at}: ${name} bar ${i + 1} has ${bar.length} steps, expected ${steps}`);
          }
        });
      }
    }
  }
  return problems;
}

describe('examples/*.json', () => {
  it('has the four examples from the plan', () => {
    expect(exampleFiles.sort()).toEqual([
      'basic-rock-beat.json',
      'six-eight.json',
      'song-structure.json',
      'teacher-arrangement.json',
    ]);
  });

  describe.each(exampleFiles)('%s', (file) => {
    const text = readFileSync(new URL(`examples/${file}`, root), 'utf8');
    const data = JSON.parse(text) as { grooves: GSRecord[] };

    it('validates against schemas/song-v1.schema.json', () => {
      expect(validate(data), JSON.stringify(validate.errors, null, 2)).toBe(true);
    });

    it("is imported unchanged by Groove Studio's parseBackup", () => {
      expect(library.parseBackup(text)).toEqual(data.grooves);
    });

    it('has every lane bar at exactly the right length', () => {
      for (const record of data.grooves) {
        expect(strictProblems(record.song as GSSong)).toEqual([]);
      }
    });

    it("stores every block in Groove Studio's own canonical form", () => {
      for (const record of data.grooves) {
        for (const part of record.song?.parts ?? []) {
          for (const block of part.blocks) {
            const gd = grooveModel.parseGroove(block.query);
            expect(grooveModel.grooveToQuery({ ...gd, title: '' })).toBe(block.query);
          }
        }
      }
    });
  });
});

describe('song-v1 schema', () => {
  const base = () =>
    structuredClone(readJson('examples/basic-rock-beat.json')) as {
      schemaVersion: number;
      exportedAt?: string;
      grooves: (GSRecord & Record<string, unknown>)[];
    };
  const song = (d: ReturnType<typeof base>) => d.grooves[0]?.song as GSSong;
  const firstBlock = (d: ReturnType<typeof base>) => song(d).parts[0]!.blocks[0]!;

  it('accepts a backup made by Groove Studio itself', () => {
    const songRecord = library.createSongRecord({ name: 'From Studio', now: 1 });
    const grooveRecord = library.createRecord(
      '?TimeSig=4/4&Div=8&Measures=1&H=|xxxxxxxx|&S=|--o---o-|&K=|o---o---|',
      { now: 1 },
    );
    const backup = library.makeBackup([songRecord, grooveRecord], 1);
    expect(validate(backup), JSON.stringify(validate.errors, null, 2)).toBe(true);
  });

  it('accepts a hand-written file without exportedAt, timestamps or folder', () => {
    const d = base();
    delete d.exportedAt;
    const record = d.grooves[0]! as Partial<GSRecord>;
    delete record.createdAt;
    delete record.updatedAt;
    delete record.folder;
    expect(validate(d)).toBe(true);
  });

  const rejects: [string, (d: ReturnType<typeof base>) => void][] = [
    ['a newer schemaVersion', (d) => (d.schemaVersion = 2)],
    ['an empty song', (d) => (song(d).parts = [])],
    ['extra fields Groove Studio would drop', (d) => (d.grooves[0]!.artist = 'Someone')],
    ['a decimal tempo (Groove Studio rounds it)', (d) => (song(d).tempo = 119.85)],
    ['a part label with a double quote', (d) => (song(d).parts[0]!.label = 'The "Verse"')],
    ['a part repeated 9 times', (d) => (song(d).parts[0]!.repeat = 9)],
    ['a missing part id', (d) => delete (song(d).parts[0] as Partial<GSSong['parts'][0]>).id],
    [
      'a block without a kick lane (Groove Scribe would add a default beat)',
      (d) => (firstBlock(d).query = firstBlock(d).query.replace(/&K=[^&]*/, '')),
    ],
    [
      'a block of 3 measures',
      (d) => (firstBlock(d).query = firstBlock(d).query.replace('Measures=2', 'Measures=3')),
    ],
    [
      'an unknown snare character',
      (d) => (firstBlock(d).query = firstBlock(d).query.replace('S=|--o', 'S=|--q')),
    ],
    [
      'a tom lane with a hi-hat character',
      (d) => (firstBlock(d).query += '&T1=|--x-----|--------|'),
    ],
    ['an unknown query parameter', (d) => (firstBlock(d).query += '&Hihat=|x|')],
    ['a lane given twice', (d) => (firstBlock(d).query += '&S=|--------|--------|')],
    [
      'a lane without its closing bar line',
      (d) => (firstBlock(d).query = firstBlock(d).query.replace(/\|$/, '')),
    ],
  ];
  it.each(rejects)('rejects %s', (_, change) => {
    const d = base();
    change(d);
    expect(validate(d)).toBe(false);
  });
});

describe('docs/song-json-guide.md', () => {
  const guide = readFileSync(new URL('docs/song-json-guide.md', root), 'utf8');
  const worked = guide.split('### 6. Worked example')[1]?.match(/```json\n([\s\S]*?)```/)?.[1];

  it('has a worked example that passes every check', () => {
    expect(worked).toBeDefined();
    const data = JSON.parse(worked!) as { grooves: GSRecord[] };
    expect(validate(data), JSON.stringify(validate.errors, null, 2)).toBe(true);
    expect(strictProblems(data.grooves[0]!.song!)).toEqual([]);
    // Unchanged apart from the timestamps Groove Studio adds when they are missing.
    const imported = library.parseBackup(worked!).map(({ createdAt, updatedAt, ...rest }) => {
      expect([createdAt, updatedAt].every(Number.isFinite)).toBe(true);
      return rest;
    });
    expect(imported).toEqual(data.grooves);
  });
});

describe('strict checks beyond the schema', () => {
  const rock = () =>
    (structuredClone(readJson('examples/basic-rock-beat.json')) as { grooves: GSRecord[] })
      .grooves[0]!.song!;

  it('reports repeated part and block ids, which Groove Studio keeps', () => {
    const song = rock();
    song.parts.push(structuredClone(song.parts[0]!));
    expect(songModule.normalizeSong(song)?.parts.map((p) => p.id)).toEqual([
      'p-groove',
      'p-groove',
    ]);
    expect(strictProblems(song)).toEqual([
      'part id "p-groove" is used more than once',
      'block id "b-groove-1" is used more than once',
    ]);
  });

  it('reports more than 200 blocks in the song, which Groove Studio cuts to 200', () => {
    const song = rock();
    const block = song.parts[0]!.blocks[0]!;
    song.parts = [0, 1, 2].map((p) => ({
      id: `p-${p}`,
      label: '',
      repeat: 1,
      blocks: Array.from({ length: 70 }, (_, b) => ({ ...block, id: `b-${p}-${b}` })),
    }));
    const record = { schemaVersion: 1, id: 'big', kind: 'song', name: 'Big', song };
    expect(validate({ kind: 'groove-studio-backup', schemaVersion: 1, grooves: [record] })).toBe(
      true, // JSON Schema can only limit each part
    );
    const total = (s: GSSong | null) => s?.parts.reduce((n, p) => n + p.blocks.length, 0);
    expect(total(songModule.normalizeSong(song))).toBe(200);
    expect(strictProblems(song)).toEqual(['210 blocks, at most 200 in a song']);
  });

  it('reports a lane bar with the wrong number of steps, which Groove Studio would rescale', () => {
    const query =
      '?TimeSig=4/4&Div=16&Measures=1&H=|x-x-x-x-x-x-x-x|&S=|----o-------o---|&K=|o---|';
    const song = { numBeats: 4, noteValue: 4, division: 16 } as GSSong;
    song.parts = [{ id: 'p', label: 'Verse', repeat: 1, blocks: [{ id: 'b', query }] }];
    expect(songModule.normalizeSong(song)).not.toBeNull();
    expect(strictProblems(song)).toEqual([
      'Verse / b: H bar 1 has 15 steps, expected 16',
      'Verse / b: K bar 1 has 4 steps, expected 16',
    ]);
  });
});
