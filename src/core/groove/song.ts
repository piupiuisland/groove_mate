// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/studio/song.js @ 7931695 (GPL v2, Groove Studio authors).
// Modified 2026-12-13 for Groove Mate: TypeScript; only reading, validation and the
// whole-song views (no editing operations). The sheet layout (songAbc) moves to
// core/notation with the ABC generator.
//
// A song is a list of parts (Intro, Verse…). Each part is played `repeat` times and
// holds blocks of 1–2 measures; a block's notes are a Groove Scribe query. One tempo,
// time signature and grid for the whole song.

import type { GrooveData } from './grooveData.ts';
import {
  TEMPO_MAX,
  TEMPO_MIN,
  concatGrooves,
  isCompoundMeter,
  parseGroove,
  setTempo,
} from './grooveModel.ts';

export interface SongBlock {
  id: string;
  /** The block's notes: a Groove Scribe query of 1–2 measures. */
  query: string;
}

export interface SongPart {
  id: string;
  /** Printed above the part's first bar; '' for none. */
  label: string;
  /** Times the part is played in a row, 1–8. */
  repeat: number;
  blocks: SongBlock[];
}

export interface Song {
  version: number;
  numBeats: number;
  noteValue: number;
  division: number;
  /** Counted beats per minute (dotted quarters in 6/8, 9/8, 12/8). */
  tempo: number;
  metronome: boolean;
  showTempo: boolean;
  parts: SongPart[];
}

export const SONG_VERSION = 1;
export const BLOCK_MEASURES = 2;
export const MAX_REPEAT = 8;
export const MAX_LABEL = 40;
export const MAX_BLOCKS = 200;

/** A random id like Groove Studio's ("p-…", "b-…"). */
export function makeId(prefix: string): string {
  const words = globalThis.crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}-${Array.from(words, (w) => w.toString(36)).join('')}`;
}

export const clampTempo = (n: number): number =>
  Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(n)));
export const cleanLabel = (label: unknown): string =>
  String(label ?? '')
    .replace(/["\n\r]/g, '')
    .trim()
    .slice(0, MAX_LABEL);
export const clampRepeat = (n: unknown): number =>
  Math.min(MAX_REPEAT, Math.max(1, Math.round(Number(n) || 1)));

/** A block's notes at the song's tempo (Groove Studio's blockGroove). */
export function blockGroove(song: Song, block: SongBlock): GrooveData {
  const gd = parseGroove(block.query);
  setTempo(gd, song.tempo); // song.tempo counts beats (dotted quarters in 6/8)
  gd.title = '';
  gd.metronomeFrequency = song.metronome ? 4 : 0;
  return gd;
}

/** Why Groove Studio drops a block, or null if it keeps it. */
export function blockRejection(
  block: unknown,
  song: Pick<Song, 'numBeats' | 'noteValue' | 'division'>,
): 'not-a-query' | 'unreadable' | 'time-signature' | 'grid' | 'measures' | null {
  const b = block as Partial<SongBlock> | null;
  if (!b || typeof b.query !== 'string' || !b.query.startsWith('?')) return 'not-a-query';
  let gd: GrooveData;
  try {
    gd = parseGroove(b.query);
  } catch {
    return 'unreadable';
  }
  if (gd.numBeats !== song.numBeats || gd.noteValue !== song.noteValue) return 'time-signature';
  if (gd.timeDivision !== song.division) return 'grid';
  if (gd.numberOfMeasures < 1 || gd.numberOfMeasures > BLOCK_MEASURES) return 'measures';
  return null;
}

function validBlock(raw: unknown, song: Song): SongBlock | null {
  if (blockRejection(raw, song)) return null;
  const b = raw as SongBlock;
  return { id: typeof b.id === 'string' && b.id ? b.id : makeId('b'), query: b.query };
}

/**
 * A valid song from stored or imported data, or null — exactly Groove Studio's rules.
 * Blocks that don't parse or don't match the song's meter and grid are dropped, then
 * parts left empty; at most 200 blocks are kept. Groove Mate's import check
 * (validate.ts) reports everything this drops or changes.
 */
export function normalizeSong(raw: unknown): Song | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.parts)) return null;
  const song: Song = {
    version: SONG_VERSION,
    numBeats: Number(r.numBeats),
    noteValue: Number(r.noteValue),
    division: Number(r.division),
    tempo: clampTempo(Number(r.tempo) || 80),
    metronome: r.metronome === true,
    showTempo: r.showTempo !== false,
    parts: [],
  };
  const sizes = [song.numBeats, song.noteValue, song.division];
  if (!sizes.every((n) => Number.isInteger(n) && n > 0)) return null;
  let room = MAX_BLOCKS;
  for (const p of r.parts as Partial<SongPart>[]) {
    const blocks = Array.isArray(p?.blocks)
      ? p.blocks
          .map((b) => validBlock(b, song))
          .filter((b): b is SongBlock => b !== null)
          .slice(0, room)
      : [];
    if (!blocks.length) continue;
    room -= blocks.length;
    song.parts.push({
      id: typeof p.id === 'string' && p.id ? p.id : makeId('p'),
      label: cleanLabel(p.label),
      repeat: clampRepeat(p.repeat),
      blocks,
    });
  }
  return song.parts.length ? song : null;
}

// ------------------------------------------------------------------ measuring

export const measuresOf = (block: SongBlock): number => parseGroove(block.query).numberOfMeasures;
export const partMeasures = (part: SongPart): number =>
  part.blocks.reduce((sum, b) => sum + measuresOf(b), 0);

/** Measures written on the sheet, and played (with repeats). */
export function songLength(song: Song): { written: number; played: number } {
  let written = 0;
  let played = 0;
  for (const part of song.parts) {
    const m = partMeasures(part);
    written += m;
    played += m * part.repeat;
  }
  return { written, played };
}

/** "90 BPM", or "60 BPM (♩.)" when the song counts dotted quarters. */
export function songBpmText(song: Song): string {
  return `${song.tempo} BPM${isCompoundMeter(song.numBeats, song.noteValue) ? ' (♩.)' : ''}`;
}

/** First measure (0-based, on the sheet) of block `b` in part `p`. */
export function measureIndexOf(song: Song, p: number, b: number): number {
  let index = 0;
  for (let i = 0; i < p; i++) index += partMeasures(song.parts[i]!);
  for (let j = 0; j < b; j++) index += measuresOf(song.parts[p]!.blocks[j]!);
  return index;
}

// ------------------------------------------------------------ whole-song views

/** The whole song as one groove, every part once (the written sheet). */
export function writtenGroove(song: Song): GrooveData {
  const grooves = song.parts.flatMap((part) => part.blocks.map((b) => blockGroove(song, b)));
  return { ...concatGrooves(grooves), title: '' };
}

/** The whole song as played: each part as many times as it repeats. */
export function playedGroove(song: Song): GrooveData {
  const grooves = song.parts.flatMap((part) => {
    const once = part.blocks.map((b) => blockGroove(song, b));
    return Array.from({ length: part.repeat }, () => once).flat();
  });
  return { ...concatGrooves(grooves), title: '' };
}

/** One part as played on its own. */
export function partGroove(song: Song, p: number): GrooveData {
  const part = song.parts[p]!;
  return { ...concatGrooves(part.blocks.map((b) => blockGroove(song, b))), title: '' };
}

/** Line of music (0-based) each written measure lands on with `perLine` measures a line. */
export function sheetLines(song: Song, { perLine = 4 } = {}): number[] {
  const lineOf: number[] = [];
  let line = 0;
  for (const part of song.parts) {
    const m = partMeasures(part);
    for (let k = 0; k < m; k++) lineOf.push(line + Math.floor(k / perLine));
    line += Math.ceil(m / perLine);
  }
  return lineOf;
}
