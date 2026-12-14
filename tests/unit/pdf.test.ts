// SPDX-License-Identifier: GPL-2.0-only
// The PDF writer (ported from Groove Studio js/studio/pdf.js @ 2791d00, with its tests) and
// where the printed lines of music go.
import { describe, expect, it } from 'vitest';
import { A4, imagePdf, pdfFileName, pdfTextString } from '../../src/core/export/pdf.ts';
import { placeLines, songInfoLine } from '../../src/core/export/printPage.ts';
import { divisionLabel } from '../../src/core/groove/grooveModel.ts';
import { normalizeSong, type Song } from '../../src/core/groove/song.ts';
import { ref } from '../reference/groovestudio.ts';

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const page = { jpeg: fakeJpeg, widthPx: 1654, heightPx: 2339 };
const build = (title = 'Rock', pages = [page]) =>
  imagePdf(pages, { title, date: new Date(Date.UTC(2026, 11, 12, 9, 30, 5)) });
const xrefOffsets = (text: string) => {
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
  return [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
};

describe('imagePdf', () => {
  it('writes a well-formed one-page PDF', () => {
    const text = latin1(build());
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text).toContain('/Type /Pages /Kids [3 0 R] /Count 1');
    expect(text).toContain(`/MediaBox [0 0 ${A4.width.toFixed(2)} ${A4.height.toFixed(2)}]`);
    expect(text).toContain('/Width 1654 /Height 2339');
    expect(text).toContain('/CreationDate (D:20261212093005Z)');
    expect(text).toContain('/Producer (Groove Mate)');
  });

  it('makes one page per image, every object reachable from the cross-reference table', () => {
    const text = latin1(build('Song', [page, page, page]));
    expect(text).toContain('/Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3');
    const offsets = xrefOffsets(text);
    expect(offsets).toHaveLength(12); // catalog, pages, 3 × (page, image, content), info
    offsets.forEach((offset, i) => {
      expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
    expect(text).toContain('/Info 12 0 R');
    expect(text).toContain('/Resources << /XObject << /Im0 10 0 R >> >> /Contents 11 0 R');
  });

  it('embeds the JPEG bytes unchanged with their exact length', () => {
    const pdf = build();
    const text = latin1(pdf);
    expect(text).toContain(`/Filter /DCTDecode /Length ${fakeJpeg.length} >>\nstream\n`);
    const start = text.indexOf('stream\n', text.indexOf('/DCTDecode')) + 'stream\n'.length;
    expect(Array.from(pdf.slice(start, start + fakeJpeg.length))).toEqual(Array.from(fakeJpeg));
    expect(text.slice(start + fakeJpeg.length, start + fakeJpeg.length + 10)).toBe('\nendstream');
  });

  it('stores any title as Unicode', () => {
    expect(pdfTextString('Rock')).toBe('<FEFF0052006F0063006B>');
    expect(pdfTextString('练习')).toBe('<FEFF7EC34E60>');
    expect(latin1(build('练习'))).toContain('/Title <FEFF7EC34E60>');
  });
});

describe('pdfFileName', () => {
  it('uses the song title, without characters files cannot have', () => {
    expect(pdfFileName('Seven Nation Army')).toBe('Seven Nation Army.pdf');
    expect(pdfFileName('练习 01')).toBe('练习 01.pdf');
    expect(pdfFileName('AC/DC: "Back in Black"?')).toBe('AC DC Back in Black.pdf');
    expect(pdfFileName('...hidden')).toBe('hidden.pdf');
    expect(pdfFileName('  ')).toBe('Song.pdf');
    expect(pdfFileName(undefined)).toBe('Song.pdf');
  });
});

describe('placeLines', () => {
  it('fills a page with whole lines, the first page below the title', () => {
    // A4 notation area: from the margin (40) to 773.89; the title takes the first 110.
    const places = placeLines(Array(10).fill(100), 110);
    expect(places.map((p) => p.page)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect(places.slice(0, 2).map((p) => p.y)).toEqual([110, 210]);
    expect(places[6]!.y).toBe(40);
  });

  it('gives a line taller than a page a page of its own', () => {
    const places = placeLines([900, 50], 40);
    expect(places).toEqual([
      { page: 0, y: 40 },
      { page: 1, y: 40 },
    ]);
  });
});

describe('songInfoLine', () => {
  const song = (division: number, repeat: number, numBeats = 4, noteValue = 4): Song => {
    const query =
      division === 12
        ? `?TimeSig=${numBeats}/${noteValue}&Div=12&Measures=1&H=|${'x--'.repeat(4)}|`
        : `?TimeSig=${numBeats}/${noteValue}&Div=${division}&Measures=1&H=|${'x-'.repeat(((division / noteValue) * numBeats) / 2)}|`;
    return normalizeSong({
      version: 1,
      numBeats,
      noteValue,
      division,
      tempo: 92,
      showTempo: false,
      parts: [
        {
          id: 'a',
          label: 'Verse',
          repeat,
          blocks: [
            { id: 'a1', query },
            { id: 'a2', query },
          ],
        },
      ],
    })!;
  };

  it('prints tempo, time signature, note value and length, as Groove Studio does', () => {
    expect(songInfoLine(song(16, 1))).toBe('92 BPM · 4/4 · 1/16 notes · 2 measures');
    expect(songInfoLine(song(12, 2))).toBe(
      '92 BPM · 4/4 · 1/8 trip notes · 2 measures (4 with repeats)',
    );
    expect(songInfoLine(song(8, 1, 6, 8))).toBe('92 BPM (♩.) · 6/8 · 1/8 notes · 2 measures');
  });

  it('names every grid as Groove Studio does', () => {
    for (const division of [4, 8, 12, 16, 24, 32, 48]) {
      expect(divisionLabel(division)).toBe(ref.grooveModel.divisionLabel(division));
    }
  });
});
