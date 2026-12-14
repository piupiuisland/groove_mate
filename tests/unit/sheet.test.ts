// SPDX-License-Identifier: GPL-2.0-only
// The sheet as the score view shows it, and its pages.
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { normalizeSong, sheetLines, songLength, type Song } from '../../src/core/groove/song.ts';
import { loadAbc2svg, type AbcConstructor } from '../../src/core/notation/abc2svg.ts';
import { displayHeights, pageOfLine, paginate } from '../../src/core/notation/layout.ts';
import { BARS_PER_ROW, renderSheet, viewBoxSize } from '../../src/core/notation/sheet.ts';
import { unrolledSong } from '../../src/core/notation/abc.ts';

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

describe('renderSheet', () => {
  it.each(examples)('lays %s out four bars to a row, each part on new lines', (_, song) => {
    for (const view of ['written', 'unrolled'] as const) {
      const sheet = renderSheet(Abc, song, view);
      const shown = view === 'unrolled' ? unrolledSong(song) : song;
      const expected = sheetLines(shown, { perLine: BARS_PER_ROW });
      expect(sheet.errors).toEqual([]);
      expect(sheet.map.exact).toBe(true);
      expect(sheet.lines.length).toBe(Math.max(...expected) + 1);
      // abc2svg never had to wrap a line: every bar is on the line songAbc put it on.
      expect(sheet.map.measures.map((m) => m.segments.map((s) => s.line))).toEqual(
        expected.map((line) => [line]),
      );
      expect(sheet.map.measures.length).toBe(
        view === 'unrolled' ? songLength(song).played : songLength(song).written,
      );
      for (const line of sheet.lines) {
        expect(line.width).toBeGreaterThan(500);
        expect(line.height).toBeGreaterThan(30);
      }
    }
  });

  it('draws every bar line bolder than the staff and stems', () => {
    for (const [, song] of examples) {
      for (const line of renderSheet(Abc, song).lines) {
        // The style comes with every line's SVG (from the ABC header), and each bar line
        // sits in its own group (a repeat bar's thick line keeps its own width, 3).
        expect(line.svg).toContain('.bar .stroke {stroke-width: 1.5}');
        const groups = line.svg.split('<g class="bar">\n').slice(1);
        expect(groups.length).toBeGreaterThan(0);
        for (const group of groups) {
          const content = group.slice(0, group.indexOf('</g>'));
          expect(content).toMatch(/^<path class="stroke"|^<use /);
          expect(content).toContain('<path class="stroke"');
          expect(content).not.toContain('<g');
        }
      }
    }
  });

  // abc2svg drops text written before a |: that follows a :| (Groove Studio 2791d00).
  it('prints the name of a part played twice right after another one', () => {
    const bar = (stickings: string) =>
      '?TimeSig=4/4&Div=8&Tempo=80&Measures=1&H=|x-x-x-x-|&S=|--o---o-|&K=|o---o---|' +
      (stickings ? `&Stickings=|${stickings}|` : '');
    const part = (id: string, label: string, stickings: string) => ({
      id,
      label,
      repeat: 2,
      blocks: Array.from({ length: 4 }, (_, k) => ({ id: `${id}${k}`, query: bar(stickings) })),
    });
    for (const stickings of ['', 'R-L-R-L-']) {
      const song = normalizeSong({
        version: 1,
        numBeats: 4,
        noteValue: 4,
        division: 8,
        tempo: 80,
        showTempo: false,
        parts: [
          part('a', 'Verse', stickings),
          part('b', 'Chorus', stickings),
          part('c', 'Bridge', stickings),
        ],
      })!;
      const svg = renderSheet(Abc, song)
        .lines.map((l) => l.svg)
        .join('');
      for (const name of ['Verse', 'Chorus', 'Bridge']) expect(svg).toContain(name);
    }
  });

  it('draws names from the file as text, never as markup', () => {
    const [, base] = examples[0]!;
    const song = structuredClone(base);
    song.parts[0]!.label = '<img src=x onerror=alert(1)>&';
    const svg = renderSheet(Abc, song)
      .lines.map((l) => l.svg)
      .join('');
    expect(svg).not.toContain('<img');
    expect(svg).toContain('&lt;img src=x onerror=alert(1)&gt;&amp;');
  });

  it('reads a line SVG viewBox', () => {
    expect(viewBoxSize('<svg viewBox="0 0 600 86.5">')).toEqual({ width: 600, height: 86.5 });
    expect(viewBoxSize('<svg>')).toEqual({ width: 1, height: 0 });
  });
});

describe('paginate', () => {
  it('stacks whole lines greedily and never splits one', () => {
    expect(paginate([100, 100, 100, 100, 100], 250)).toEqual([
      { first: 0, last: 1 },
      { first: 2, last: 3 },
      { first: 4, last: 4 },
    ]);
    expect(paginate([100, 100, 100], 300)).toEqual([{ first: 0, last: 2 }]);
  });

  it('gives a line taller than the screen a page of its own', () => {
    expect(paginate([50, 400, 50], 300)).toEqual([
      { first: 0, last: 0 },
      { first: 1, last: 1 },
      { first: 2, last: 2 },
    ]);
  });

  it('puts a fixed number of rows on each page', () => {
    expect(paginate([10, 10, 10, 10, 10], 1000, 2)).toEqual([
      { first: 0, last: 1 },
      { first: 2, last: 3 },
      { first: 4, last: 4 },
    ]);
  });

  it('has no pages for no lines, and finds the page of a line', () => {
    expect(paginate([], 500)).toEqual([]);
    const pages = paginate([100, 100, 100], 150);
    expect([0, 1, 2].map((l) => pageOfLine(pages, l))).toEqual([0, 1, 2]);
    expect(pageOfLine([], 3)).toBe(0);
  });

  it('only page breaks change with the screen size, never the lines', () => {
    const [, song] = examples.find(([n]) => n.startsWith('song-structure'))!;
    const sheet = renderSheet(Abc, song);
    for (const [width, height] of [
      [1200, 800],
      [800, 600],
      [400, 900],
    ] as const) {
      const pages = paginate(displayHeights(sheet.lines, width), height);
      // Every line is on exactly one page, in order.
      expect(pages.flatMap((p) => range(p.first, p.last))).toEqual(
        range(0, sheet.lines.length - 1),
      );
    }
  });
});

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
