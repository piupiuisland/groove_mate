// SPDX-License-Identifier: GPL-2.0-only
// Repeat expansion: the measures as written on the sheet, and as played (each part
// `repeat` times), linked both ways. No notes are copied; a measure is addressed by
// (part, pass, measure in part), the same position sync anchors use (DATA_FORMAT §3.3).

import { measuresOf } from '../groove/song.ts';
import type { Arrangement } from './arrangement.ts';

/** A measure on the written sheet. */
export interface WrittenMeasure {
  /** 0-based position on the sheet. */
  written: number;
  partIndex: number;
  partId: string;
  /** 0-based measure within its part. */
  measure: number;
  blockIndex: number;
  blockId: string;
  /** 0-based measure within its block. */
  blockMeasure: number;
  /** Played indices of this measure, one per pass. */
  played: number[];
}

/** A measure in playing order. */
export interface PlayedMeasure {
  /** 0-based position in playing order. */
  played: number;
  partIndex: number;
  partId: string;
  /** 0-based pass through the part. */
  pass: number;
  /** 0-based measure within its part. */
  measure: number;
  /** The written measure it plays. */
  written: number;
}

export interface Sequence {
  written: WrittenMeasure[];
  played: PlayedMeasure[];
  /** First written measure of each part. */
  partStarts: number[];
}

export function buildSequence(arrangement: Arrangement): Sequence {
  const written: WrittenMeasure[] = [];
  const played: PlayedMeasure[] = [];
  const partStarts: number[] = [];
  arrangement.parts.forEach((part, partIndex) => {
    const start = written.length;
    partStarts.push(start);
    part.blocks.forEach((block, blockIndex) => {
      const count = measuresOf(block);
      for (let blockMeasure = 0; blockMeasure < count; blockMeasure++) {
        written.push({
          written: written.length,
          partIndex,
          partId: part.id,
          measure: written.length - start,
          blockIndex,
          blockId: block.id,
          blockMeasure,
          played: [],
        });
      }
    });
    const end = written.length;
    for (let pass = 0; pass < part.repeat; pass++) {
      for (let w = start; w < end; w++) {
        written[w]!.played.push(played.length);
        played.push({
          played: played.length,
          partIndex,
          partId: part.id,
          pass,
          measure: w - start,
          written: w,
        });
      }
    }
  });
  return { written, played, partStarts };
}

/** The played index of (part, pass, measure in part), or -1 if there is none. */
export function playedIndexOf(
  sequence: Sequence,
  at: { partId: string; pass: number; measure: number },
): number {
  const p = sequence.written.find((w) => w.partId === at.partId && w.measure === at.measure);
  return p?.played[at.pass] ?? -1;
}

/**
 * Where a played bar is on the written sheet, as the song file numbers its bars: the written
 * bar (1-based), and the pass through its part (1-based) of how many. Null if out of range.
 */
export function writtenBarOf(
  sequence: Sequence,
  played: number,
): { bar: number; pass: number; passes: number } | null {
  const p = sequence.played[played];
  if (!p) return null;
  return {
    bar: p.written + 1,
    pass: p.pass + 1,
    passes: sequence.written[p.written]!.played.length,
  };
}

/** A played bar as the sheet numbers it: "17", or "17 (2/3)" in the second of three passes. */
export function barText(sequence: Sequence, played: number): string {
  const at = writtenBarOf(sequence, played);
  if (!at) return String(played + 1);
  return at.passes > 1 ? `${at.bar} (${at.pass}/${at.passes})` : String(at.bar);
}

/**
 * A range of played bars as the sheet numbers them: "17–20", "17–20 (2/3)" within one pass,
 * else each end with its own pass ("19 (1/3)–18 (2/3)").
 */
export function barRangeText(sequence: Sequence, from: number, to: number): string {
  const a = writtenBarOf(sequence, from);
  const b = writtenBarOf(sequence, to);
  if (!a || !b) return `${from + 1}–${to + 1}`;
  const samePass =
    sequence.played[from]!.partIndex === sequence.played[to]!.partIndex && a.pass === b.pass;
  if (!samePass) return `${barText(sequence, from)}–${barText(sequence, to)}`;
  const range = from === to ? String(a.bar) : `${a.bar}–${b.bar}`;
  return a.passes > 1 ? `${range} (${a.pass}/${a.passes})` : range;
}

/** "3 / 11", or "3 / 11 · 2/2" in the second of two passes: the bar of how many on the sheet. */
export function barCountText(sequence: Sequence, played: number): string {
  const at = writtenBarOf(sequence, played);
  if (!at) return `${played + 1} / ${sequence.played.length}`;
  const pass = at.passes > 1 ? ` · ${at.pass}/${at.passes}` : '';
  return `${at.bar} / ${sequence.written.length}${pass}`;
}

/** The nth, for a count: "1st", "2nd", "3rd", "11th", "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
