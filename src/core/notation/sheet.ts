// SPDX-License-Identifier: GPL-2.0-only
/**
 * A song's sheet, ready to show: one SVG per line of music (four bars to a row, each part on
 * new lines), laid out once at a fixed width and scaled to the screen, plus its note map.
 * Line breaks never depend on the window, so resizing only changes the page breaks.
 */
import { writtenGroove, type Song } from '../groove/song.ts';
import { songSheetAbc, unrolledSong } from './abc.ts';
import { renderAbc, type AbcConstructor } from './abc2svg.ts';
import { buildNoteMap, type NoteMap } from './noteMap.ts';

/** abc2svg layout width in px: four bars of 16ths fit without abc2svg wrapping a line. */
export const SHEET_WIDTH = 800;
export const BARS_PER_ROW = 4;

export type SheetView = 'written' | 'unrolled';

export interface SheetLine {
  svg: string;
  /** The line's viewBox size: its height at a given display width is height × width / this.width. */
  width: number;
  height: number;
}

export interface Sheet {
  view: SheetView;
  lines: SheetLine[];
  map: NoteMap;
  /** abc2svg's messages other than "underfull" (a short last line, which is expected). */
  errors: string[];
}

/** A line SVG's viewBox width and height. */
export function viewBoxSize(svg: string): { width: number; height: number } {
  const match = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(svg);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 1, height: 0 };
}

/** Render a song: the written sheet (repeat signs) or the unrolled one (every pass written out). */
export function renderSheet(
  Abc: AbcConstructor,
  song: Song,
  view: SheetView = 'written',
  width = SHEET_WIDTH,
): Sheet {
  const shown = view === 'unrolled' ? unrolledSong(song) : song;
  const render = renderAbc(Abc, songSheetAbc(shown, { width, perLine: BARS_PER_ROW }));
  return {
    view,
    lines: render.lines.map((svg) => ({ svg, ...viewBoxSize(svg) })),
    map: buildNoteMap(render, writtenGroove(shown)),
    errors: render.errors.filter((e) => !e.includes('underfull')),
  };
}
