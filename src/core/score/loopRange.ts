// SPDX-License-Identifier: GPL-2.0-only
/**
 * Loops (ARCHITECTURE §6.2): a range of played measures, saved as `MeasureRef`s (part, pass,
 * measure in part: DATA_FORMAT §4) so a changed score resolves them like sync anchors.
 */
import { playedIndexOf, type Sequence } from './sequence.ts';

/** A played measure by part, pass and measure in part: storage's `MeasureRef`. */
export interface MeasureRef {
  partId: string;
  pass: number;
  measure: number;
}

/** Storage's `LoopRange`: inclusive, in played order. */
export interface LoopRange {
  from: MeasureRef;
  to: MeasureRef;
}

/** The saved form of played measure `played`. */
export function refOf(sequence: Sequence, played: number): MeasureRef {
  const m = sequence.played[played];
  if (!m) throw new RangeError(`no played measure ${played}`);
  return { partId: m.partId, pass: m.pass, measure: m.measure };
}

/** The saved form of played measures `from` to `to` (inclusive, either order). */
export function rangeOf(sequence: Sequence, from: number, to: number): LoopRange {
  const [a, b] = from <= to ? [from, to] : [to, from];
  return { from: refOf(sequence, a), to: refOf(sequence, b) };
}

/**
 * A saved loop on this score: played measures `from` to `to`, or null when an end no longer
 * resolves (DATA_FORMAT §4: the loop is then disabled, not guessed).
 */
export function resolveRange(
  sequence: Sequence,
  range: LoopRange | null,
): { from: number; to: number } | null {
  if (!range) return null;
  const from = playedIndexOf(sequence, range.from);
  const to = playedIndexOf(sequence, range.to);
  if (from < 0 || to < 0 || to < from) return null;
  return { from, to };
}

/**
 * The played measure a click on a bar picks (PLAN Phase 3). In the unrolled view a bar is
 * one played measure. In the written view a bar inside a repeated part is several: the
 * click picks the pass now playing (`playing`, a played measure, when it is in that part),
 * else the first pass. When some of those passes are in the `loop` (its band is on the bar),
 * it picks among them: the one playing, else the first.
 */
export function pickPlayed(
  sequence: Sequence,
  view: 'written' | 'unrolled',
  bar: number,
  playing: number | null,
  loop: { from: number; to: number } | null = null,
): number {
  if (view === 'unrolled') return Math.max(0, Math.min(sequence.played.length - 1, bar));
  const written = sequence.written[bar];
  if (!written) return 0;
  const now = playing === null ? undefined : sequence.played[playing];
  const nowPlayed = now && now.partId === written.partId ? written.played[now.pass] : undefined;
  const inLoop = loop ? written.played.filter((p) => p >= loop.from && p <= loop.to) : [];
  if (inLoop.length)
    return nowPlayed !== undefined && inLoop.includes(nowPlayed) ? nowPlayed : inLoop[0]!;
  return nowPlayed ?? written.played[0] ?? 0;
}
