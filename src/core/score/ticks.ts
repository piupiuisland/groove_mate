// SPDX-License-Identifier: GPL-2.0-only
/** Score time in ticks (ARCHITECTURE §4): integers for every grid Groove Studio writes. */

/** Ticks per quarter note. Divisible by 2, 3, 4, 8, 12 and 16 per beat, so every slot is whole. */
export const PPQ = 960;

/** Ticks in one measure of `numBeats`/`noteValue`. */
export function measureTicks(numBeats: number, noteValue: number): number {
  return (PPQ * 4 * numBeats) / noteValue;
}
