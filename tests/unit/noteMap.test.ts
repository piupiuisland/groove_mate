// SPDX-License-Identifier: GPL-2.0-only
// The note map: every drawn note is mapped to its measure and beat, and every measure to
// its band on the sheet, for the examples, random songs and the odd grids.
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GrooveData } from '../../src/core/groove/grooveData.ts';
import { parseGroove } from '../../src/core/groove/grooveModel.ts';
import {
  normalizeSong,
  playedGroove,
  songLength,
  writtenGroove,
  type Song,
} from '../../src/core/groove/song.ts';
import { grooveAbc, songSheetAbc, unrolledSong } from '../../src/core/notation/abc.ts';
import {
  lineScale,
  loadAbc2svg,
  renderAbc,
  type AbcConstructor,
  type AbcRender,
} from '../../src/core/notation/abc2svg.ts';
import { buildNoteMap, type NoteMap } from '../../src/core/notation/noteMap.ts';
import { measureTicks } from '../../src/core/score/ticks.ts';
import { kickTripletQuery, quarterTripletQuery, randomSong, rng } from './groove-corpus.ts';

vi.setConfig({ testTimeout: 30_000 });

let Abc: AbcConstructor;
beforeAll(async () => {
  Abc = await loadAbc2svg();
});

const examples: [string, Song][] = readdirSync('examples')
  .filter((f) => f.endsWith('.json'))
  .map((f) => {
    const data = JSON.parse(readFileSync(`examples/${f}`, 'utf8')) as {
      grooves: { song: unknown }[];
    };
    return [f, normalizeSong(data.grooves[0]!.song)!];
  });

/** "measure:tick" of every slot where any lane sounds, read straight from the groove. */
function expectedOnsets(gd: GrooveData): string[] {
  const lanes = [gd.hh_array, gd.snare_array, gd.kick_array, ...gd.toms_array];
  for (const lane of gd.crashes_array ?? []) lanes.push(lane);
  const ticks = measureTicks(gd.numBeats, gd.noteValue);
  const out: string[] = [];
  for (let i = 0; i < gd.notesPerMeasure * gd.numberOfMeasures; i++) {
    if (!lanes.some((lane) => lane[i])) continue;
    const m = Math.floor(i / gd.notesPerMeasure);
    out.push(`${m}:${((i % gd.notesPerMeasure) * ticks) / gd.notesPerMeasure}`);
  }
  return out;
}

/**
 * Whether abc2svg's voices disagree on where the bars fall. Groove Studio writes a triplet
 * slot with kick-and-splash and a tom (no snare or hi-hat) as `[F^d,4d4]`: the chord's first
 * note has no length, so it lasts a 32nd and the bar line is drawn one note late. The ABC
 * must stay identical, so the sheet keeps that glitch; the notes still map to the right bar.
 */
function barsDrift(render: AbcRender): boolean {
  const times = (voice: number) =>
    render.symbols
      .filter((s) => s.type === 'bar' && s.voice === voice)
      .map((s) => s.time)
      .join();
  return render.voices.some((_, v) => times(v) !== '' && times(v) !== times(0));
}

let drifting = 0;
let wrapped = 0;

function check(map: NoteMap, gd: GrooveData, render: AbcRender, label: string) {
  const lines = render.lines.length;
  if (map.measures.some((m) => m.segments.length > 1)) wrapped++;
  expect([map.unmatched, map.missing, map.misplaced], label).toEqual([0, 0, 0]);
  expect(map.exact, label).toBe(true);
  expect(
    map.measures.map((m) => m.measure),
    label,
  ).toEqual(Array.from({ length: gd.numberOfMeasures }, (_, i) => i));
  expect(
    map.onsets.map((o) => `${o.measure}:${o.tick}`),
    label,
  ).toEqual(expectedOnsets(gd));
  for (const m of map.measures) {
    expect(m.segments.length, label).toBeGreaterThan(0);
    expect(m.line, label).toBe(m.segments[0]!.line);
    for (const seg of m.segments) {
      expect(seg.line, label).toBeGreaterThanOrEqual(0);
      expect(seg.line, label).toBeLessThan(lines);
      expect(seg.w, `${label} bar ${m.measure}`).toBeGreaterThan(5);
      expect(seg.h, `${label} bar ${m.measure}`).toBeGreaterThan(10);
    }
  }
  // Segments run left to right on a line, lines top to bottom.
  const segments = map.measures.flatMap((m) => m.segments);
  segments.slice(1).forEach((seg, i) => {
    const prev = segments[i]!;
    expect(seg.line >= prev.line, label).toBe(true);
    if (seg.line === prev.line) expect(seg.x, label).toBeGreaterThanOrEqual(prev.x + prev.w - 1);
  });
  // Every onset is drawn inside its measure's band.
  if (barsDrift(render)) {
    drifting++;
    return;
  }
  for (const o of map.onsets) {
    const seg = map.measures[o.measure]!.segments.find((g) => g.line === o.line);
    expect(seg, `${label} ${o.measure}:${o.tick} line`).toBeDefined();
    expect(o.x, `${label} ${o.measure}:${o.tick}`).toBeGreaterThanOrEqual(seg!.x - 1);
    expect(o.x, `${label} ${o.measure}:${o.tick}`).toBeLessThanOrEqual(seg!.x + seg!.w);
  }
}

function sheet(song: Song, perLine = 4) {
  const render = renderAbc(Abc, songSheetAbc(song, { width: 560, perLine }));
  return { render, map: buildNoteMap(render, writtenGroove(song)) };
}

describe('note map', () => {
  it.each(examples)('maps every note and bar of %s, written and unrolled', (name, song) => {
    const { render, map } = sheet(song);
    expect(render.errors.filter((e) => !e.includes('underfull'))).toEqual([]);
    check(map, writtenGroove(song), render, name);

    const unrolled = sheet(unrolledSong(song));
    expect(unrolled.map.measures.length).toBe(songLength(song).played);
    check(unrolled.map, playedGroove(song), unrolled.render, `${name} unrolled`);
  });

  it('maps random songs: odd meters, triplets, repeats', () => {
    const r = rng(21);
    let songs = 0;
    for (let n = 0; n < 150; n++) {
      const song = normalizeSong(randomSong(r, n));
      if (!song?.parts.length) continue;
      songs++;
      const { render, map } = sheet(song, [4, 2, 3][n % 3]);
      check(map, writtenGroove(song), render, JSON.stringify(song));
    }
    expect(songs).toBeGreaterThan(80);
    expect(drifting).toBeLessThan(songs / 10); // the Groove Studio glitch above stays rare
    expect(wrapped).toBeGreaterThan(0); // and the corpus has measures wider than a line
  });

  const grids = [
    '?TimeSig=4/4&Div=12&Measures=2&H=|x-xx-xx-xx-x|x-xx-xx-xx-x|&S=|---f-----o--|--g-d-o-gO-o|&K=|o-----o-o---|o-----o-----|',
    '?TimeSig=4/4&Div=24&H=|x-x-x-x-x-x-x-x-x-x-x-x-|&S=|------o-----------o-----|&K=|o-----------o-----------|',
    '?TimeSig=4/4&Div=48&H=|x---x---x---x-----x-----x--x--x--x--xxxxxxxxxxxx|&K=|o-----------------------------------------------|',
    '?TimeSig=4/4&Div=24&H=|x-----x-----x--x--x--x--|&K=|o-----------------------|',
    '?TimeSig=7/8&Div=16&H=|xxxxxxxxxxxxxx|&S=|----o-------o-|&K=|o-----o-o-----|',
    '?TimeSig=4/4&Div=32&H=|x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-|&S=|--------o---------------o-------|&C1=|x-------------------------------|',
    // Quarter-note triplets: beats 3–4 (the kick on their thirds), with a rest, on beats
    // 2–3, next to 16ths, on the 1/8-triplet grid.
    '?TimeSig=4/4&Div=48&H=|x-----------x-----------x-------x-------x-------|&S=|------------o-----------------------------------|&K=|o-----------o-----------o---------------o-------|',
    '?TimeSig=4/4&Div=48&H=|x-----------x-----------x---------------x-------|&S=|------------------------------------------------|&K=|o-----------------------o-----------------------|',
    '?TimeSig=4/4&Div=48&H=|x-----------x-------x-------x-----------x-------|&K=|o-----------o-----------------------------------|',
    '?TimeSig=4/4&Div=48&H=|x-------x-------x-------x--x--x--x--x--x--x--x--|&S=|------------------------------------------------|&K=|o-----------------------o-----------------------|',
    '?TimeSig=3/4&Div=12&Measures=2&H=|x--x-x-x-|x-x-x-x--|&S=|---------|------o--|&K=|o--------|o--------|',
  ];

  it.each(grids)('maps %s, with the kick stems up and down', (query) => {
    for (const kickStemsUp of [true, false]) {
      const gd: GrooveData = { ...parseGroove(query), kickStemsUp };
      const render = renderAbc(Abc, grooveAbc(gd, 800, { measuresPerLine: 2, stretchLast: false }));
      check(buildNoteMap(render, gd), gd, render, `${query} ${kickStemsUp}`);
    }
  });

  it('maps random quarter-note triplets, with the kick stems up and down', () => {
    const r = rng(31);
    let quarterTriplets = 0;
    for (let n = 0; n < 80; n++) {
      const query = quarterTripletQuery(r);
      for (const kickStemsUp of [true, false]) {
        const gd: GrooveData = { ...parseGroove(query), kickStemsUp };
        const abc = grooveAbc(gd, 800, { measuresPerLine: 2, stretchLast: false });
        if (abc.includes('(3:2:3')) quarterTriplets++;
        const render = renderAbc(Abc, abc);
        expect(
          render.errors.filter((e) => !e.includes('underfull')),
          query,
        ).toEqual([]);
        check(buildNoteMap(render, gd), gd, render, `${query} ${kickStemsUp}`);
      }
    }
    expect(quarterTriplets).toBeGreaterThan(100);
  });

  it('maps random kick-only quarter-note triplets, with the kick stems down', () => {
    const r = rng(37);
    let feetTriplets = 0;
    for (let n = 0; n < 80; n++) {
      const query = kickTripletQuery(r);
      const gd: GrooveData = { ...parseGroove(query), kickStemsUp: false };
      const abc = grooveAbc(gd, 800, { measuresPerLine: 2, stretchLast: false });
      if (/\(3:[23]:3[Fx]/.test(abc.slice(abc.indexOf('V:Feet')))) feetTriplets++;
      const render = renderAbc(Abc, abc);
      expect(
        render.errors.filter((e) => !e.includes('underfull')),
        query,
      ).toEqual([]);
      check(buildNoteMap(render, gd), gd, render, query);
    }
    expect(feetTriplets).toBeGreaterThan(30);
  });

  describe('says when it cannot be trusted note by note', () => {
    const song = examples.find(([name]) => name.startsWith('song-structure'))![1];
    const fresh = () => {
      const render = renderAbc(Abc, songSheetAbc(song, { width: 560, perLine: 4 }));
      const hands = render.voices.indexOf('Hands');
      const isHandsNote = (b: AbcRender['boxes'][number]) =>
        b.type === 'note' && render.symbols.find((s) => s.istart === b.istart)?.voice === hands;
      return { render, isHandsNote };
    };

    it('a sounding slot with no drawn note', () => {
      const { render, isHandsNote } = fresh();
      render.boxes.splice(render.boxes.findIndex(isHandsNote), 1);
      const map = buildNoteMap(render, writtenGroove(song));
      expect([map.unmatched, map.missing, map.exact]).toEqual([0, 1, false]);
      // Every later note is one slot off: abc2svg's bar times catch it too.
      expect(map.misplaced).toBeGreaterThan(0);
    });

    it('a drawn note with no slot', () => {
      const { render, isHandsNote } = fresh();
      const note = render.boxes.find(isHandsNote)!;
      const symbol = render.symbols.find((s) => s.istart === note.istart)!;
      render.boxes.push({ ...note, istart: 1e9 });
      render.symbols.push({ ...symbol, istart: 1e9, time: 1e9 });
      const map = buildNoteMap(render, writtenGroove(song));
      expect([map.unmatched, map.missing, map.exact]).toEqual([1, 0, false]);
    });

    it('a note abc2svg puts in another bar', () => {
      const { render, isHandsNote } = fresh();
      const note = render.boxes.find(isHandsNote)!;
      render.symbols.find((s) => s.istart === note.istart)!.time += 1536 * 3;
      const map = buildNoteMap(render, writtenGroove(song));
      expect([map.unmatched, map.missing, map.misplaced, map.exact]).toEqual([0, 0, 1, false]);
    });

    it('a measure with nothing drawn gets finite edges', () => {
      const { render } = fresh();
      const inFirstBar = (b: AbcRender['boxes'][number]) =>
        (b.type === 'note' || b.type === 'rest') &&
        render.symbols.find((s) => s.istart === b.istart)!.time < 1536;
      render.boxes = render.boxes.filter((b) => !inFirstBar(b));
      const map = buildNoteMap(render, writtenGroove(song));
      for (const seg of map.measures.flatMap((m) => m.segments)) {
        expect([seg.x, seg.y, seg.w, seg.h].every(Number.isFinite)).toBe(true);
      }
    });
  });

  it('reads the scale abc2svg draws a line at', () => {
    const { render } = sheet(examples[0]![1]);
    expect(render.lines.every((svg) => lineScale(svg) === 0.75)).toBe(true);
    expect(lineScale('<svg></svg>')).toBe(1);
  });

  it('renders and maps a 200-block song quickly', () => {
    const r = rng(4);
    const blocks = Array.from({ length: 200 }, (_, b) => ({
      id: `b${b}`,
      query: `?TimeSig=4/4&Div=16&Measures=${1 + r.int(2)}&H=|${'x-'.repeat(8)}|${'x-'.repeat(8)}|&S=|${'----o-------o---'.repeat(2)}|&K=|${'o-------o-o-----'.repeat(2)}|`,
    }));
    const song = normalizeSong({
      version: 1,
      numBeats: 4,
      noteValue: 4,
      division: 16,
      tempo: 100,
      metronome: false,
      showTempo: true,
      parts: Array.from({ length: 20 }, (_, p) => ({
        id: `p${p}`,
        label: `Part ${p}`,
        repeat: 1 + (p % 3),
        blocks: blocks.slice(p * 10, p * 10 + 10),
      })),
    })!;
    const start = performance.now();
    const { render, map } = sheet(song);
    const elapsed = performance.now() - start;
    check(map, writtenGroove(song), render, '200 blocks');
    // ARCHITECTURE §10 budget: < 300 ms on a 2022 laptop. CI machines are slower; this
    // catches an accidental quadratic, not a few ms.
    expect(elapsed).toBeLessThan(1500);
    console.log(`200 blocks, ${map.measures.length} bars: ${elapsed.toFixed(0)} ms`);
  });
});
