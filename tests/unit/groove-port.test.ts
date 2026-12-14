// SPDX-License-Identifier: GPL-2.0-only
// Golden tests: src/core/groove must behave exactly like Groove Studio's original JS
// (tests/reference/groovestudio, commit b3a17a5) on a large seeded corpus.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as grooveModel from '../../src/core/groove/grooveModel.ts';
import * as library from '../../src/core/groove/library.ts';
import * as song from '../../src/core/groove/song.ts';
import { buildSequence } from '../../src/core/score/sequence.ts';
import { ref } from '../reference/groovestudio.ts';
import { queryCorpus, randomSong, rng } from './groove-corpus.ts';

// The corpus tests run the original and the port on every input: give them time on
// slower CI machines (Vitest's default is 5 s per test).
vi.setConfig({ testTimeout: 30_000 });

const QUERIES = queryCorpus(1500);
const SONGS = (() => {
  const r = rng(7);
  return Array.from({ length: 400 }, (_, n) => randomSong(r, n));
})();

/** Result or thrown error message, so throwing inputs compare too. */
function outcome<T>(fn: () => T): { value: T } | { error: string } {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: (e as Error).constructor.name };
  }
}

/** Ids made up by normalizeSong are random; mask the ones not in the input. */
function maskNewIds<T>(value: T, input: unknown): T {
  const known = new Set(JSON.stringify(input).match(/"id":"[^"]*"/g) ?? []);
  return JSON.parse(
    JSON.stringify(value).replace(/"id":"[^"]*"/g, (m) => (known.has(m) ? m : '"id":"<new>"')),
  ) as T;
}

describe('parseGroove', () => {
  it(`matches Groove Studio on ${QUERIES.length} queries`, () => {
    let throwing = 0;
    for (const q of QUERIES) {
      const mine = outcome(() => grooveModel.parseGroove(q));
      expect(mine, q).toEqual(outcome(() => ref.grooveModel.parseGroove(q)));
      if ('error' in mine) throwing++;
    }
    expect(throwing).toBeGreaterThan(0); // the corpus does reach the error path
  });

  it('matches the meter, beat and tempo helpers', () => {
    for (const q of QUERIES) {
      const gd = outcome(() => ref.grooveModel.parseGroove(q));
      if (!('value' in gd)) continue;
      const g = gd.value;
      expect(grooveModel.hasTomNotes(structuredClone(g))).toBe(
        ref.grooveModel.hasTomNotes(structuredClone(g)),
      );
      expect(grooveModel.beatQuarters(g)).toBe(ref.grooveModel.beatQuarters(g));
      expect(grooveModel.mainBeats(g)).toBe(ref.grooveModel.mainBeats(g));
      expect(grooveModel.beamBeats(g)).toBe(ref.grooveModel.beamBeats(g));
      expect(grooveModel.grooveBpm(g)).toBe(ref.grooveModel.grooveBpm(g));
      expect(grooveModel.totalNotes(g)).toBe(ref.grooveModel.totalNotes(g));
      for (const bpm of [10, 60, 97.4, 300]) {
        const a = structuredClone(g);
        const b = structuredClone(g);
        expect(grooveModel.setTempo(a, bpm)).toBe(ref.grooveModel.setTempo(b, bpm));
        expect(a).toEqual(b);
      }
    }
  });

  it('matches concatGrooves', () => {
    const r = rng(3);
    const grooves = QUERIES.flatMap((q) => {
      const gd = outcome(() => ref.grooveModel.parseGroove(q));
      return 'value' in gd && gd.value.numBeats === 4 && gd.value.timeDivision === 16
        ? [gd.value]
        : [];
    });
    for (let i = 0; i < 50; i++) {
      const pick = Array.from({ length: 1 + r.int(4) }, () => r.pick(grooves));
      expect(grooveModel.concatGrooves(structuredClone(pick))).toEqual(
        ref.grooveModel.concatGrooves(structuredClone(pick)),
      );
    }
  });
});

describe('songs', () => {
  it(`normalizeSong matches Groove Studio on ${SONGS.length} songs`, () => {
    let kept = 0;
    for (const raw of SONGS) {
      const mine = song.normalizeSong(structuredClone(raw));
      expect(maskNewIds(mine, raw)).toEqual(
        maskNewIds(ref.song.normalizeSong(structuredClone(raw)), raw),
      );
      if (mine) kept++;
    }
    expect(kept).toBeGreaterThan(SONGS.length / 3);
  });

  it('matches every whole-song view of the normalized songs', () => {
    for (const raw of SONGS) {
      const s = song.normalizeSong(raw);
      if (!s) continue;
      expect(song.songLength(s)).toEqual(ref.song.songLength(s));
      expect(song.songBpmText(s)).toBe(ref.song.songBpmText(s));
      expect(song.writtenGroove(s)).toEqual(ref.song.writtenGroove(s));
      expect(song.playedGroove(s)).toEqual(ref.song.playedGroove(s));
      for (const perLine of [1, 2, 4]) {
        expect(song.sheetLines(s, { perLine })).toEqual(ref.song.sheetLines(s, { perLine }));
      }
      s.parts.forEach((part, p) => {
        expect(song.partMeasures(part)).toBe(ref.song.partMeasures(part));
        expect(song.partGroove(s, p)).toEqual(ref.song.partGroove(s, p));
        part.blocks.forEach((_, b) => {
          expect(song.measureIndexOf(s, p, b)).toBe(ref.song.measureIndexOf(s, p, b));
        });
      });
    }
  });

  it("the played sequence agrees with Groove Studio's playhead", () => {
    for (const raw of SONGS) {
      const s = song.normalizeSong(raw);
      if (!s) continue;
      const seq = buildSequence(s);
      const n = seq.played.length;
      expect(n).toBe(song.songLength(s).played);
      expect(seq.written.length).toBe(song.songLength(s).written);
      // Every measure is checked against the sequence itself; Groove Studio's playheadAt
      // (which rebuilds its whole sequence per call) only on a sample of them.
      const r = rng(n);
      const sample = new Set([0, n - 1, ...Array.from({ length: 8 }, () => r.int(n))]);
      seq.played.forEach((m, i) => {
        expect(seq.written[m.written]!.played[m.pass]).toBe(i);
        if (!sample.has(i)) return;
        const head = ref.song.playheadAt(s, (i + 0.5) / n);
        expect({ part: m.partIndex, pass: m.pass, measure: m.written }).toEqual({
          part: head.part,
          pass: head.pass,
          measure: head.measure,
        });
        expect(seq.written[m.written]!.blockIndex).toBe(head.block);
      });
    }
  });
});

describe('backups and links', () => {
  const NOW = 1797152400000;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('parseBackup matches Groove Studio', () => {
    const r = rng(11);
    const texts = [
      'not json',
      'null',
      '{}',
      JSON.stringify({ kind: 'groove-studio-backup', grooves: [] }),
      JSON.stringify({ kind: 'groove-studio-backup', schemaVersion: 2, grooves: [] }),
      JSON.stringify({ kind: 'groove-studio-backup', schemaVersion: '1', grooves: [] }),
    ];
    for (let i = 0; i < 150; i++) {
      const grooves = Array.from({ length: r.int(5) }, (_, k) => {
        const id = r.chance(0.9) ? `g-${i}-${k}` : r.pick(['', null, 5]);
        if (r.chance(0.5)) {
          return {
            schemaVersion: 1,
            id,
            kind: 'song',
            name: r.pick(['Song', '  ', undefined, 'A "b"']),
            folder: r.pick([null, ' Lessons ', '', undefined]),
            song: SONGS[r.int(SONGS.length)],
            createdAt: r.pick([1, undefined, 'x']),
            updatedAt: r.pick([2, NaN, undefined]),
            extra: 'dropped',
          };
        }
        return {
          id,
          name: 'Groove',
          query: r.pick([
            QUERIES[r.int(QUERIES.length)],
            'https://example.com/gscribe?TimeSig=4/4&H=|x|#frag',
            'no link',
            42,
          ]),
          practice: r.pick([{ tempo: 90 }, 'x', undefined]),
          createdAt: 5,
          updatedAt: 6,
        };
      });
      texts.push(
        JSON.stringify({ kind: 'groove-studio-backup', schemaVersion: r.pick([1, 0]), grooves }),
      );
    }
    for (const text of texts) {
      const mine = outcome(() => library.parseBackup(text));
      const theirs = outcome(() => ref.library.parseBackup(text));
      if ('error' in theirs) {
        expect('error' in mine, text).toBe(true);
        continue;
      }
      expect(maskNewIds(mine, text), text).toEqual(maskNewIds(theirs, text));
    }
  });

  it('error messages match Groove Studio', () => {
    for (const text of [
      'x',
      '{}',
      '{"kind":"groove-studio-backup","schemaVersion":3,"grooves":[]}',
    ]) {
      let theirs = '';
      try {
        ref.library.parseBackup(text);
      } catch (e) {
        theirs = (e as Error).message;
      }
      expect(() => library.parseBackup(text)).toThrow(theirs);
    }
  });

  it('createRecord matches Groove Studio', () => {
    for (const q of QUERIES.slice(0, 300)) {
      for (const options of [{}, { name: '  Mine ' }, { name: '' }]) {
        const opts = { ...options, now: 5, id: 'g-1' };
        expect(
          outcome(() => library.createRecord(q, opts)),
          q,
        ).toEqual(outcome(() => ref.library.createRecord(q, opts)));
      }
    }
    expect(library.newId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('grooveQueryFromLink and makeBackup match Groove Studio', () => {
    const links = [
      'https://www.mikeslessons.com/gscribe?TimeSig=4/4&Div=16&H=|x|',
      '  ?h=|x|#top  ',
      'https://piupiuisland.github.io/GrooveScribe-mobile/studio.html#/x',
      '?Title=Only',
      '?TimeSig=6/8',
      '',
      null,
      42,
      ...QUERIES.slice(0, 50),
    ];
    for (const link of links) {
      expect(library.grooveQueryFromLink(link)).toBe(ref.library.grooveQueryFromLink(link));
    }
    const records = library.parseBackup(
      JSON.stringify({
        kind: 'groove-studio-backup',
        schemaVersion: 1,
        grooves: [{ id: 'a', query: QUERIES[0] }],
      }),
    );
    expect(library.makeBackup(records, 5)).toEqual(ref.library.makeBackup(records, 5));
  });
});
