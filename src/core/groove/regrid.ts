// SPDX-License-Identifier: GPL-2.0-only
/**
 * Move a song from a straight grid (1/4, 1/8, 1/16, 1/32 in x/4) to the 1/48 grid
 * (docs/plans/tuplets.md, PR 1), so triplets can be written exactly. Straight notes keep
 * their place: a quarter step is 12 slots, an 8th 6, a 16th 3, an even 32nd 1.5. Triplets rounded onto the 1/32 grid (triplets.ts) snap to
 * their exact slots: 0, 4, 8 in a beat, or 0, 8, 16 over two. What the 1/48 grid can't
 * hold is refused, not guessed: real 32nd notes (odd 32nds), two notes landing on one
 * slot, swing (it bends triplets), lanes of the wrong length. Used by scripts/regrid.ts.
 */
import { parseGroove } from './grooveModel.ts';
import { IGNORED_TAB_CHARS } from './noteArrays.ts';
import { roundedTriplets } from './triplets.ts';

const LANES = ['H', 'S', 'K', 'T1', 'T2', 'T3', 'T4', 'C1', 'C2', 'Stickings'];
/** Slots per quarter note on the 1/48 grid. */
const SLOTS = 12;

export interface RegridResult {
  /** The query on the 1/48 grid; null if it can't be moved (see problems). */
  query: string | null;
  /** Why not, by bar: "bar 3: …". */
  problems: string[];
  /**
   * Triplet figures rounded onto the 1/32 grid: snapped to their exact slots, or, when the
   * query can't move, found (so a caller can tell a song that needs moving).
   */
  snapped: number;
}

/** One block's query. `firstBar` numbers the bars in messages. */
export function regridQuery(query: string, firstBar = 1): RegridResult {
  const fail = (problem: string): RegridResult => ({
    query: null,
    problems: [problem],
    snapped: 0,
  });
  const gd = parseGroove(query);
  const div = gd.timeDivision;
  if (div === 48) return { query, problems: [], snapped: 0 };
  if (![4, 8, 16, 32].includes(div) || gd.noteValue !== 4) {
    return fail(
      `only the straight grids (1/4 to 1/32) in x/4 can be moved (this is Div=${div}, ${gd.numBeats}/${gd.noteValue})`,
    );
  }
  const steps = gd.notesPerMeasure;
  const measures = gd.numberOfMeasures;
  const per32 = 32 / div;
  const params = query.replace(/^\?/, '').split('&');

  // Each lane: its bars as arrays of characters, checked for length.
  const lanes: { index: number; key: string; bars: string[][] }[] = [];
  const problems: string[] = [];
  params.forEach((pair, index) => {
    const eq = pair.indexOf('=');
    const key = LANES.find((l) => l.toLowerCase() === pair.slice(0, eq).toLowerCase());
    if (!key || lanes.some((l) => l.key === key)) return;
    let text: string;
    try {
      text = decodeURIComponent(pair.slice(eq + 1));
    } catch {
      problems.push(`the ${key} lane can't be read`);
      return;
    }
    const bars = text
      .split('|')
      .map((bar) => bar.replace(IGNORED_TAB_CHARS, ''))
      .filter(Boolean)
      .map((bar) => [...bar]);
    if (bars.length !== measures || bars.some((bar) => bar.length !== steps)) {
      problems.push(
        `the ${key} lane doesn't have ${measures} bar${measures === 1 ? '' : 's'} of ${steps} steps; fix it first`,
      );
      return;
    }
    lanes.push({ index, key, bars });
  });
  if (problems.length) return { query: null, problems, snapped: 0 };
  if (gd.swingPercent > 0) {
    problems.push(
      `Swing=${gd.swingPercent}: swing bends triplets on the 1/48 grid; leave it out first`,
    );
  }

  const slotsPerBar = gd.numBeats * SLOTS;
  const out = lanes.map(() => [] as string[][]);
  let snapped = 0;
  for (let m = 0; m < measures; m++) {
    const bar = firstBar + m;
    // Onsets in 32nds, lane by lane; a rest is "-".
    const onsets = lanes.map((lane) =>
      lane.bars[m]!.flatMap((c, i) => (c === '-' ? [] : [i * per32])),
    );
    // Where each 32nd step goes: a snapped triplet note, or its straight place.
    const exact = new Map<number, number>();
    if (div === 32) {
      // Sticking letters make no figures; one on an odd 32nd is refused below.
      const notes = onsets.filter((_, l) => lanes[l]!.key !== 'Stickings');
      const others = onsets.filter((_, l) => lanes[l]!.key === 'Stickings');
      for (const f of roundedTriplets(notes, gd.numBeats, others)) {
        const spacing = f.quarter ? 8 : 4;
        f.steps.forEach((step, k) => {
          const slot = f.beat * SLOTS + k * spacing;
          const before = exact.get(step);
          if (before !== undefined && before !== slot) {
            problems.push(`bar ${bar}: 32nd step ${step + 1} belongs to two different triplets`);
          }
          exact.set(step, slot);
        });
        snapped++;
      }
    }
    lanes.forEach((lane, l) => {
      const slots = new Array<string>(slotsPerBar).fill('-');
      for (const step of onsets[l]!) {
        const ch = lane.bars[m]![step / per32]!;
        const slot = exact.get(step) ?? (step % 2 === 0 ? step * 1.5 : null);
        if (slot === null) {
          problems.push(
            `bar ${bar}, ${lane.key}: a 32nd note (step ${step + 1}); the 1/48 grid has no 32nds`,
          );
          continue;
        }
        if (slots[slot] !== '-') {
          problems.push(`bar ${bar}, ${lane.key}: two notes would land on one slot (${slot + 1})`);
          continue;
        }
        slots[slot] = ch;
      }
      out[l]!.push(slots);
    });
  }
  if (problems.length) return { query: null, problems: [...new Set(problems)], snapped };

  const moved = [...params];
  lanes.forEach((lane, l) => {
    moved[lane.index] = `${lane.key}=|${out[l]!.map((bar) => bar.join('')).join('|')}|`;
  });
  const divIndex = moved.findIndex((p) => /^div=/i.test(p));
  if (divIndex >= 0) moved[divIndex] = 'Div=48';
  else moved.push('Div=48');
  return { query: `?${moved.join('&')}`, problems: [], snapped };
}

export interface SongLike {
  division: number;
  parts: { label?: string; blocks: { query: string }[] }[];
}

/**
 * A whole song: every block moves, and the song's `division` becomes 48 (Groove Studio
 * requires one grid per song). Changes the song in place only if every block can move;
 * `snapped` counts the rounded triplets either way.
 */
export function regridSong(song: SongLike): { problems: string[]; snapped: number } {
  if (song.division === 48) return { problems: [], snapped: 0 };
  const problems: string[] = [];
  const moved: string[][] = [];
  let snapped = 0;
  song.parts.forEach((part, p) => {
    const name = part.label || `Part ${p + 1}`;
    let bar = 1;
    moved.push(
      part.blocks.map((block) => {
        const result = regridQuery(block.query, bar);
        bar += parseGroove(block.query).numberOfMeasures;
        problems.push(...result.problems.map((problem) => `${name}, ${problem}`));
        snapped += result.snapped;
        return result.query ?? block.query;
      }),
    );
  });
  if (problems.length) return { problems, snapped };
  song.parts.forEach((part, p) => part.blocks.forEach((block, b) => (block.query = moved[p]![b]!)));
  song.division = 48;
  return { problems, snapped };
}
