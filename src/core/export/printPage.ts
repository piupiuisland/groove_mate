// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/studio/exportPdf.js (drawPages) and js/studio/songSheet.js
// (songInfoLine) @ 2791d00 (GPL v2, Groove Studio authors). Modified 2026-12-14 for Groove
// Mate: TypeScript; the page layout is a pure function, apart from the drawing
// (ui/library/exportPdf.ts).
//
// The printed A4 page, in PDF points: margins, where the notation may go, and which page
// each line of music lands on.

import { divisionLabel } from '../groove/grooveModel.ts';
import { songBpmText, songLength, type Song } from '../groove/song.ts';
import { A4 } from './pdf.ts';

export const MARGIN = 40; // 1.4 cm, as on a printed chart
export const CONTENT_WIDTH = A4.width - 2 * MARGIN;
export const FOOTER_Y = A4.height - MARGIN + 12; // baseline of the footer
export const NOTATION_BOTTOM = FOOTER_Y - 18;
// abc2svg layout width for print: narrower = bigger notes. 560 across the 18.2 cm between
// the margins gives a staff about 7.8 mm tall, with 4 measures on every line.
export const PRINT_NOTATION_WIDTH = 560;
export const PRINT_MEASURES_PER_LINE = 4;

/**
 * Where each line of music goes: its page and its top. A line never splits; the first page
 * starts below the title (`firstTop`), the others at the margin. A line taller than a page
 * gets a page of its own.
 */
export function placeLines(heights: number[], firstTop: number): { page: number; y: number }[] {
  let page = 0;
  let y = firstTop;
  return heights.map((height) => {
    if (y + height > NOTATION_BOTTOM && y > MARGIN) {
      page++;
      y = MARGIN;
    }
    const place = { page, y };
    y += height;
    return place;
  });
}

/**
 * The line under the title, as Groove Studio prints it:
 * "90 BPM · 4/4 · 1/16 notes · 24 measures (40 with repeats)".
 */
export function songInfoLine(song: Song): string {
  const { written, played } = songLength(song);
  const repeats = played === written ? '' : ` (${played} with repeats)`;
  return (
    `${songBpmText(song)} · ${song.numBeats}/${song.noteValue} · ` +
    `${divisionLabel(song.division)} notes · ${written} measure${written === 1 ? '' : 's'}${repeats}`
  );
}
