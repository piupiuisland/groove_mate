// SPDX-License-Identifier: GPL-2.0-only
/**
 * Triplets rounded onto the 1/32 grid (docs/plans/tuplets.md): a song transcribed at
 * `division: 32` can only approximate them, so they play up to a third of a 32nd off and
 * print as dotted notes. Exact triplets need `division: 48`. Found here for the import
 * warning (validate.ts) and the regrid script (scripts/regrid.ts).
 */

/** An 8th-note triplet (one beat) or a quarter-note triplet (two beats), in one lane. */
export interface TripletFigure {
  /** First beat, 0-based. */
  beat: number;
  quarter: boolean;
  /** Index of the lane in the list given. */
  lane: number;
  /** Its three steps in the bar, in 32nds. */
  steps: [number, number, number];
}

/**
 * The rounded triplets in one bar of x/4 at the 1/32 grid. `lanes` holds each lane's onsets
 * in the bar, in 32nd steps. A figure is three onsets of one lane, starting on a beat, whose
 * gaps (to the window's end included) are 2-3-3 in one beat (0, 2⅔, 5⅓ rounded) or 5-5-6
 * over two beats (0, 5⅓, 10⅔ rounded), in any order. Nothing is reported unless every odd
 * 32nd of the bar, in any lane, belongs to such a figure: a bar really written in 32nds (or
 * noise) has odd 32nds elsewhere too, and on the 1/16 grid there are none.
 */
export function roundedTriplets(lanes: number[][], numBeats: number): TripletFigure[] {
  const figures: TripletFigure[] = [];
  lanes.forEach((onsets, lane) => {
    const within = (from: number, to: number) =>
      onsets.filter((i) => i >= from && i < to).map((i) => i - from);
    const taken = new Set<number>();
    for (let beat = 0; beat + 2 <= numBeats; beat++) {
      const window = within(beat * 8, beat * 8 + 16);
      if (taken.has(beat) || !isRounding(window, [5, 5, 6], 16)) continue;
      figures.push({ beat, quarter: true, lane, steps: shift(window, beat * 8) });
      taken.add(beat).add(beat + 1);
    }
    for (let beat = 0; beat < numBeats; beat++) {
      const window = within(beat * 8, beat * 8 + 8);
      if (taken.has(beat) || !isRounding(window, [2, 3, 3], 8)) continue;
      figures.push({ beat, quarter: false, lane, steps: shift(window, beat * 8) });
    }
  });
  if (!figures.length) return figures;
  // Another lane may double a figure's note (a kick under a triplet): that step is covered.
  const covered = new Set(figures.flatMap((f) => f.steps));
  const allCovered = lanes.every((onsets) => onsets.every((s) => s % 2 === 0 || covered.has(s)));
  return allCovered ? figures.sort((a, b) => a.beat - b.beat || a.lane - b.lane) : [];
}

function isRounding(onsets: number[], gaps: number[], span: number): boolean {
  if (onsets.length !== 3 || onsets[0] !== 0) return false;
  const found = [onsets[1]! - onsets[0]!, onsets[2]! - onsets[1]!, span - onsets[2]!];
  return found.sort((a, b) => a - b).join() === [...gaps].sort((a, b) => a - b).join();
}

const shift = (window: number[], by: number) =>
  window.map((i) => i + by) as [number, number, number];
