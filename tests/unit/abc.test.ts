// SPDX-License-Identifier: GPL-2.0-only
// Golden tests: the ABC from src/core/notation/abc.ts must be byte-identical to Groove
// Studio's (tests/reference/groovestudio, commit 2791d00) for the whole corpus.
import { describe, expect, it, vi } from 'vitest';
import type { GrooveData } from '../../src/core/groove/grooveData.ts';
import * as grooveModel from '../../src/core/groove/grooveModel.ts';
import { normalizeSong, type Song } from '../../src/core/groove/song.ts';
import {
  grooveAbc,
  songAbc,
  songSheetAbc,
  stickingCountAt,
  unrolledSong,
  type AbcOptions,
} from '../../src/core/notation/abc.ts';
import { ref, refGrooveAbc } from '../reference/groovestudio.ts';
import {
  kickTripletQuery,
  quarterTripletQuery,
  queryCorpus,
  randomSong,
  rng,
} from './groove-corpus.ts';

vi.setConfig({ testTimeout: 30_000 });

const QUERIES = [
  ...queryCorpus(1500, 11),
  ...Array.from(
    { length: 300 },
    (
      (r) => () =>
        quarterTripletQuery(r)
    )(rng(12)),
  ),
];

function outcome<T>(fn: () => T): { value: T } | { error: string } {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: (e as Error).constructor.name };
  }
}

/** The ways Groove Studio asks for ABC: the editor, the song sheet, the PDF. */
function optionSets(gd: GrooveData): AbcOptions[] {
  return [
    {},
    { beamBeats: grooveModel.beamBeats(gd) },
    { measuresPerLine: 1, stretchLast: false, beamBeats: grooveModel.beamBeats(gd) },
    { measuresPerLine: 4, stretchLast: false, svgIndex: 3 },
  ];
}

/** Settings a query can't carry, set the same way on both copies. */
function vary(gd: GrooveData, k: number): GrooveData {
  if (k % 5 === 1) gd.kickStemsUp = false;
  if (k % 7 === 2) gd.showLegend = true;
  if (k % 11 === 3) gd.author = 'A. Teacher';
  if (k % 13 === 4) gd.comments = 'Swing it';
  return gd;
}

describe('grooveAbc', () => {
  it(`is byte-identical to Groove Studio on ${QUERIES.length} queries`, () => {
    const seen = {
      triplet: 0,
      quarterTriplet: 0,
      feet: 0,
      counts: 0,
      legend: 0,
      crashes: 0,
      throws: 0,
    };
    const widths = [300, 560, 800, 5000];
    QUERIES.forEach((q, k) => {
      const parsed = outcome(() => grooveModel.parseGroove(q));
      if (!('value' in parsed)) return;
      optionSets(parsed.value).forEach((options, o) => {
        const width = widths[(k + o) % widths.length]!;
        const mine = outcome(() => grooveAbc(vary(grooveModel.parseGroove(q), k), width, options));
        const theirs = outcome(() =>
          refGrooveAbc(vary(ref.grooveModel.parseGroove(q), k), width, options),
        );
        expect(mine, `${q} ${JSON.stringify(options)}`).toEqual(theirs);
        if (!('value' in mine)) {
          seen.throws++;
          return;
        }
        if (/\(\d+:\d+:\d+/.test(mine.value)) seen.triplet++;
        if (mine.value.includes('(3:2:3')) seen.quarterTriplet++;
        if (/V:Feet stem=down\n%%voicemap drum\n[^|]/.test(mine.value)) seen.feet++;
        if (/"(e|&|a|\d+)"x/.test(mine.value)) seen.counts++;
        if (mine.value.includes('"^Hi-Hat"')) seen.legend++;
        if (mine.value.includes('Crash left')) seen.crashes++;
      });
    });
    // The corpus reaches every branch worth comparing.
    expect(seen.triplet).toBeGreaterThan(100);
    expect(seen.quarterTriplet).toBeGreaterThan(100);
    expect(seen.feet).toBeGreaterThan(100);
    expect(seen.counts).toBeGreaterThan(100);
    expect(seen.legend).toBeGreaterThan(100);
    expect(seen.crashes).toBeGreaterThan(100);
  });

  it('is byte-identical on kick-only quarter-note triplets, with the kick stems down', () => {
    const r = rng(13);
    const seen = { plain: 0, groups: 0 };
    for (let n = 0; n < 400; n++) {
      const q = kickTripletQuery(r);
      for (const width of [560, 800]) {
        const mine = outcome(() =>
          grooveAbc({ ...grooveModel.parseGroove(q), kickStemsUp: false }, width),
        );
        const theirs = outcome(() =>
          refGrooveAbc({ ...ref.grooveModel.parseGroove(q), kickStemsUp: false }, width),
        );
        expect(mine, q).toEqual(theirs);
        if (!('value' in mine)) continue;
        const feet = mine.value.slice(mine.value.indexOf('V:Feet'));
        if (feet.includes('(3:2:3F') || feet.includes('(3:2:3x')) seen.plain++;
        if (feet.includes('(3:3:3F') || feet.includes('(3:3:3x')) seen.groups++;
      }
    }
    // Both ways of writing the feet triplet are reached: under plain hand beats and under
    // triplet groups.
    expect(seen.plain).toBeGreaterThan(100);
    expect(seen.groups).toBeGreaterThan(100);
  });

  it('does not change the groove it is given', () => {
    const gd = grooveModel.parseGroove('?TimeSig=4/4&Div=8&Stickings=|cccccccc|');
    const before = structuredClone(gd);
    grooveAbc(gd, 800);
    expect(gd).toEqual(before);
  });

  it('writes out sticking counts', () => {
    expect([0, 1, 2, 3, 4].map((i) => stickingCountAt(i, 16, 16, 4))).toEqual([
      1,
      'e',
      '&',
      'a',
      2,
    ]);
    expect([0, 1, 2, 3].map((i) => stickingCountAt(i, 12, 12, 4))).toEqual([1, '&', 'a', 2]);
    expect(
      grooveAbc(grooveModel.parseGroove('?TimeSig=4/4&Div=8&Stickings=|c-c-c-c-|'), 800),
    ).toContain('"1"x8 "2"x8 "3"x8 "4"x8 ||');
  });
});

describe('song sheet', () => {
  const r = rng(5);
  const songs = Array.from({ length: 300 }, (_, n) => normalizeSong(randomSong(r, n))).filter(
    (s): s is Song => s !== null && s.parts.length > 0,
  );

  it(`matches Groove Studio's songSvg ABC for ${songs.length} songs`, () => {
    let repeats = 0;
    songs.forEach((song, k) => {
      const perLine = [4, 2, 3][k % 3]!;
      const width = [560, 800, 1000][k % 3]!;
      const continuous = k % 2 === 1; // Groove Studio's PDF layout
      const mine = songSheetAbc(song, { width, perLine, continuous });
      const written = ref.song.writtenGroove(structuredClone(song));
      const theirs = ref.song.songAbc(
        refGrooveAbc(written, width, {
          measuresPerLine: 1,
          stretchLast: false,
          beamBeats: ref.grooveModel.beamBeats(written),
        }),
        song,
        { perLine, continuous },
      );
      expect(mine).toBe(theirs);
      if (mine.includes('|:')) repeats++;
    });
    expect(repeats).toBeGreaterThan(20);
  });

  it('matches it for parts played twice back to back, with stickings, in both layouts', () => {
    const bar = (stickings: string) =>
      '?TimeSig=4/4&Div=8&Tempo=80&Measures=1&H=|x-x-x-x-|&S=|--o---o-|&K=|o---o---|' +
      (stickings ? `&Stickings=|${stickings}|` : '');
    const part = (id: string, label: string, measures: number, stickings: string) => ({
      id,
      label,
      repeat: 2,
      blocks: Array.from({ length: measures }, (_, k) => ({
        id: `${id}${k}`,
        query: bar(stickings),
      })),
    });
    for (const stickings of ['', 'R-L-R-L-']) {
      const song = normalizeSong({
        version: 1,
        numBeats: 4,
        noteValue: 4,
        division: 8,
        tempo: 80,
        showTempo: true,
        // 4 + 4: Chorus starts a line after :|; 3 + 3: Outro starts inside one (::)
        parts: [
          part('a', 'Verse', 4, stickings),
          part('b', 'Chorus', 4, stickings),
          part('c', 'Bridge', 3, stickings),
          part('d', 'Outro', 3, stickings),
        ],
      })!;
      for (const continuous of [false, true]) {
        const mine = songSheetAbc(song, { width: 560, perLine: 4, continuous });
        const written = ref.song.writtenGroove(structuredClone(song));
        const theirs = ref.song.songAbc(
          refGrooveAbc(written, 560, {
            measuresPerLine: 1,
            stretchLast: false,
            beamBeats: ref.grooveModel.beamBeats(written),
          }),
          song,
          { perLine: 4, continuous },
        );
        expect(mine).toBe(theirs);
        // the name comes after the |:, where abc2svg keeps it
        expect(mine).toMatch(/:\|\n\|:"@-?\d+,\d+ \$1Chorus\$0"/);
        if (continuous) expect(mine).toMatch(/::"@-?\d+,\d+ \$1Outro\$0"/);
      }
    }
  });

  it('matches songAbc on unexpected shapes (returned unchanged)', () => {
    const song = songs[0]!;
    const abc = 'V:Hands\nnot music\n';
    expect(songAbc(abc, song)).toBe(ref.song.songAbc(abc, song));
  });

  it('unrolls repeats into parts played once', () => {
    const song = songs.find((s) => s.parts.some((p) => p.repeat > 1))!;
    const unrolled = unrolledSong(song);
    expect(unrolled.parts.every((p) => p.repeat === 1)).toBe(true);
    expect(unrolled.parts.length).toBe(song.parts.reduce((n, p) => n + p.repeat, 0));
    const abc = songSheetAbc(unrolled, { width: 800, perLine: 4 });
    expect(abc).not.toContain('|:');
    expect(abc).not.toContain('Play ');
    const twice = song.parts.find((p) => p.repeat > 1)!;
    const passes = unrolled.parts.filter((p) => p.blocks === twice.blocks);
    expect(passes.map((p) => p.label)).toEqual(
      passes.map((_, k) => [twice.label, `${k + 1}/${twice.repeat}`].filter(Boolean).join(' ')),
    );
    expect(new Set(unrolled.parts.map((p) => p.id)).size).toBe(unrolled.parts.length);
  });
});
