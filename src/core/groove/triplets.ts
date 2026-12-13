// SPDX-License-Identifier: GPL-2.0-only
/**
 * Triplets rounded onto the 1/32 grid (docs/plans/tuplets.md): a song transcribed at
 * `division: 32` can only approximate them, so they play up to a third of a 32nd off and
 * print as dotted notes. Exact triplets need `division: 48`. Found here for the import
 * warning (validate.ts) and the regrid script (scripts/regrid.ts).
 */

/** An 8th-note triplet (one beat) or a quarter-note triplet (two beats). */
export interface TripletFigure {
  /** First beat, 0-based. */
  beat: number;
  quarter: boolean;
  /** Its three steps in the bar, in 32nds. */
  steps: [number, number, number];
}

/**
 * The rounded triplets in one bar of x/4 at the 1/32 grid. `lanes` holds each note lane's
 * onsets in the bar, in 32nd steps. A figure starts on a beat and has three onsets whose
 * gaps (to the window's end included) are 2-3-3 in one beat (0, 2⅔, 5⅓ rounded) or 5-5-6
 * over two beats (0, 5⅓, 10⅔ rounded), in any order. It is found two ways:
 * - in one lane (a hi-hat triplet), whatever the other lanes play meanwhile;
 * - across lanes (hi-hat, snare, kick; a tom fill): the notes of all lanes in the window
 *   are exactly the figure, plus, over two beats, a note on the second beat (a backbeat).
 *
 * Nothing is reported unless every odd 32nd of the bar, in any lane or in `others` (lanes
 * that don't make figures, such as stickings), belongs to a figure: a bar really written
 * in 32nds has odd 32nds elsewhere too, and on the 1/16 grid there are none.
 */
export function roundedTriplets(
  lanes: number[][],
  numBeats: number,
  others: number[][] = [],
): TripletFigure[] {
  const figures: TripletFigure[] = [];
  const add = (figure: TripletFigure) => {
    if (!figures.some((f) => f.steps.join() === figure.steps.join())) figures.push(figure);
  };
  const all = [...new Set(lanes.flat())].sort((a, b) => a - b);
  for (const onsets of lanes) find(onsets, numBeats, false).forEach(add);
  // Across lanes: only where no figure was found in one lane.
  const busy = new Set(figures.flatMap((f) => (f.quarter ? [f.beat, f.beat + 1] : [f.beat])));
  for (const f of find(all, numBeats, true)) {
    if (!busy.has(f.beat) && !(f.quarter && busy.has(f.beat + 1))) add(f);
  }
  if (!figures.length) return figures;
  // Another lane may double a figure's note (a kick under a triplet): that step is covered.
  const covered = new Set(figures.flatMap((f) => f.steps));
  const allCovered = [...lanes, ...others].every((onsets) =>
    onsets.every((s) => s % 2 === 0 || covered.has(s)),
  );
  return allCovered ? figures.sort((a, b) => a.beat - b.beat || a.steps[0] - b.steps[0]) : [];
}

/** The figures in one list of onsets; `backbeat` lets a two-beat window hold a note on its second beat. */
function find(onsets: number[], numBeats: number, backbeat: boolean): TripletFigure[] {
  const figures: TripletFigure[] = [];
  const within = (from: number, to: number) =>
    onsets.filter((i) => i >= from && i < to).map((i) => i - from);
  const taken = new Set<number>();
  for (let beat = 0; beat + 2 <= numBeats; beat++) {
    let window = within(beat * 8, beat * 8 + 16);
    if (backbeat && window.includes(8) && !isRounding(window, [5, 5, 6], 16)) {
      window = window.filter((i) => i !== 8);
    }
    if (taken.has(beat) || !isRounding(window, [5, 5, 6], 16)) continue;
    figures.push({ beat, quarter: true, steps: shift(window, beat * 8) });
    taken.add(beat).add(beat + 1);
  }
  for (let beat = 0; beat < numBeats; beat++) {
    const window = within(beat * 8, beat * 8 + 8);
    if (taken.has(beat) || !isRounding(window, [2, 3, 3], 8)) continue;
    figures.push({ beat, quarter: false, steps: shift(window, beat * 8) });
  }
  return figures;
}

function isRounding(onsets: number[], gaps: number[], span: number): boolean {
  if (onsets.length !== 3 || onsets[0] !== 0) return false;
  const found = [onsets[1]! - onsets[0]!, onsets[2]! - onsets[1]!, span - onsets[2]!];
  return found.sort((a, b) => a - b).join() === [...gaps].sort((a, b) => a - b).join();
}

const shift = (window: number[], by: number) =>
  window.map((i) => i + by) as [number, number, number];
