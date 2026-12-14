// SPDX-License-Identifier: GPL-2.0-only
/**
 * The note map: where each written measure and each note of a rendered sheet is drawn.
 *
 * - Measures: abc2svg's bar symbols give the bar times; a measure's band runs from the bar
 *   before it (or the clef and time signature, at the start of a line) to the bar that ends
 *   it, on the line its notes and rests are drawn on.
 * - Notes: Groove Studio writes one note or chord per slot that sounds, voice by voice, in
 *   order. So the Hands voice's n-th drawn note is its n-th sounding slot, and the same for
 *   Feet. This is exact even where abc2svg's own times are not (a triplet beat written as a
 *   plain quarter note is shorter in abc2svg time than the triplet beats around it).
 *
 * One Groove Studio glitch shows through: in a triplet grid, a slot with kick-and-splash and a
 * tom (no snare or hi-hat) is written `[F^d,4d4]`, a chord whose first note has no length.
 * abc2svg then draws the next bar line one note late, in Groove Studio too. The ABC must stay
 * identical, so the sheet keeps it; the notes still map to their right bar.
 *
 * Coordinates are those of each line's SVG viewBox (see abc2svg.ts).
 */
import { NUMBER_OF_TOMS, type NoteToken } from '../groove/constants.ts';
import type { GrooveData } from '../groove/grooveData.ts';
import {
  isTripletDivisionFromNotesPerMeasure,
  notesPerMeasureInFullSizeArray,
  scaleNoteArrayToFullSize,
} from '../groove/musicMath.ts';
import { measureTicks } from '../score/ticks.ts';
import type { AbcBox, AbcRender, AbcSymbol } from './abc2svg.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A measure's band on one line: staff height, bar line to bar line. */
export interface MeasureSegment extends Rect {
  line: number;
}

/**
 * Where a written measure is drawn. Usually one segment; two or more when abc2svg had to wrap
 * the line inside the measure (a dense measure wider than the page).
 */
export interface MeasureBox {
  measure: number;
  /** The line it starts on. */
  line: number;
  segments: MeasureSegment[];
}

/** Everything that sounds at one written time: its drawn notes (chords count once). */
export interface Onset {
  measure: number;
  /** Ticks from the start of the measure. */
  tick: number;
  /** Slot in the full-size grid (32 or 48 per whole note), from the start of the measure. */
  slot: number;
  line: number;
  /** Left edge of the leftmost note: where the cursor stands at this onset. */
  x: number;
  boxes: Rect[];
}

export interface NoteMap {
  /** One per written measure, in order. */
  measures: MeasureBox[];
  /** In time order. */
  onsets: Onset[];
  ticksPerMeasure: number;
  /** Notes drawn but not matched to a slot. */
  unmatched: number;
  /** Sounding slots with no drawn note: every later note of that voice would be one off. */
  missing: number;
  /** Matched notes that abc2svg puts in another bar than their slot's (by its own bar times). */
  misplaced: number;
  /**
   * All three counts are 0: every note is where the map says. Otherwise the map is not to be
   * trusted note by note (a quirk Groove Studio's writer gained, say); highlight whole measures.
   */
  exact: boolean;
}

/** Full-size lanes, as the ABC writer expands them. */
function fullLanes(gd: GrooveData) {
  const full = (lane: NoteToken[]) =>
    scaleNoteArrayToFullSize(
      lane,
      gd.numberOfMeasures,
      gd.notesPerMeasure,
      gd.numBeats,
      gd.noteValue,
    );
  const toms: NoteToken[][] = [];
  for (let i = 0; i < NUMBER_OF_TOMS; i++) toms.push(full(gd.toms_array[i]!));
  for (const lane of gd.crashes_array ?? []) if (lane.some(Boolean)) toms.push(full(lane));
  return { hh: full(gd.hh_array), snare: full(gd.snare_array), kick: full(gd.kick_array), toms };
}

/** Slots where any of `lanes` has a note: one drawn note or chord each. */
function soundingSlots(lanes: NoteToken[][], length: number): number[] {
  const slots: number[] = [];
  for (let i = 0; i < length; i++) {
    if (lanes.some((lane) => lane[i] !== undefined && lane[i] !== false)) slots.push(i);
  }
  return slots;
}

const right = (r: Rect) => r.x + r.w;
const minOf = (values: number[], empty: number) => (values.length ? Math.min(...values) : empty);
const maxOf = (values: number[], empty: number) => (values.length ? Math.max(...values) : empty);

/** One box per symbol, in source order: abc2svg reports some chords twice (in two parts). */
function unionBySource(boxes: AbcBox[]): AbcBox[] {
  const bySource = new Map<number, AbcBox>();
  for (const box of boxes) {
    const seen = bySource.get(box.istart);
    if (!seen) {
      bySource.set(box.istart, { ...box });
      continue;
    }
    const x = Math.min(seen.x, box.x);
    const y = Math.min(seen.y, box.y);
    seen.w = Math.max(right(seen), right(box)) - x;
    seen.h = Math.max(seen.y + seen.h, box.y + box.h) - y;
    seen.x = x;
    seen.y = y;
  }
  return [...bySource.values()].sort((a, b) => a.istart - b.istart);
}

/**
 * Map a rendered sheet back to the written groove it was made from: `writtenGroove(song)`
 * for the written view, `writtenGroove(unrolledSong(song))` for the unrolled one.
 */
export function buildNoteMap(render: AbcRender, gd: GrooveData): NoteMap {
  const triplet = isTripletDivisionFromNotesPerMeasure(
    gd.notesPerMeasure,
    gd.numBeats,
    gd.noteValue,
  );
  const slotsPerMeasure = notesPerMeasureInFullSizeArray(triplet, gd.numBeats, gd.noteValue);
  const ticksPerMeasure = measureTicks(gd.numBeats, gd.noteValue);
  const bySource = new Map<number, AbcSymbol>();
  for (const s of render.symbols) bySource.set(s.istart, s);

  // ---- notes: the n-th drawn note of a voice is its n-th sounding slot
  const { hh, snare, kick, toms } = fullLanes(gd);
  const length = hh.length;
  const voiceLanes: [string, NoteToken[][]][] = gd.kickStemsUp
    ? [['Hands', [snare, hh, kick, ...toms]]]
    : [
        ['Hands', [snare, hh, ...toms]],
        ['Feet', [kick]],
      ];
  const noteBoxes = unionBySource(render.boxes.filter((b) => b.type === 'note'));
  const boxOf = new Map(noteBoxes.map((b) => [b.istart, b]));
  const onsetAt = new Map<number, Onset>();
  let unmatched = 0;
  let missing = 0;
  let misplaced = 0;
  for (const [id, lanes] of voiceLanes) {
    const voice = render.voices.indexOf(id);
    const slots = soundingSlots(lanes, length);
    // abc2svg sometimes draws a kick (stems down) together with the hands note at the same
    // time and gives it no box of its own: it is where that note is drawn.
    const sharedBox = (sym: AbcSymbol) =>
      render.symbols
        .filter((o) => o.type === 'note' && o.voice !== voice && o.time === sym.time)
        .map((o) => boxOf.get(o.istart))
        .find((b) => b !== undefined);
    const notes = render.symbols
      .filter((sym) => sym.type === 'note' && sym.voice === voice)
      .sort((a, b) => a.istart - b.istart)
      .flatMap((sym) => {
        const box = boxOf.get(sym.istart) ?? sharedBox(sym);
        return box ? [{ ...box, istart: sym.istart }] : [];
      });
    missing += Math.max(0, slots.length - notes.length);
    // This voice's own bar times: a chord Groove Studio writes too short shifts one voice's
    // bars against another's, but never a note against its own voice's bars.
    const ends = barEnds(render.symbols.filter((sym) => sym.voice === voice));
    notes.forEach((box, n) => {
      const slot = slots[n];
      if (slot === undefined) {
        unmatched++;
        return;
      }
      const time = bySource.get(box.istart)!.time;
      const drawnIn = ends.findIndex((t) => time < t);
      if (
        ends.length &&
        (drawnIn < 0 ? ends.length : drawnIn) !== Math.floor(slot / slotsPerMeasure)
      ) {
        misplaced++;
      }
      let onset = onsetAt.get(slot);
      if (!onset) {
        const inMeasure = slot % slotsPerMeasure;
        onset = {
          measure: Math.floor(slot / slotsPerMeasure),
          tick: (inMeasure * ticksPerMeasure) / slotsPerMeasure,
          slot: inMeasure,
          line: box.line,
          x: box.x,
          boxes: [],
        };
        onsetAt.set(slot, onset);
      }
      onset.x = Math.min(onset.x, box.x);
      onset.boxes.push({ x: box.x, y: box.y, w: box.w, h: box.h });
    });
  }
  const onsets = [...onsetAt.entries()].sort((a, b) => a[0] - b[0]).map(([, o]) => o);

  return {
    measures: measureBoxes(render, bySource, gd.numberOfMeasures),
    onsets,
    ticksPerMeasure,
    unmatched,
    missing,
    misplaced,
    exact: unmatched === 0 && missing === 0 && misplaced === 0,
  };
}

/** Times at which bars end, in order (a "|:" at time 0 ends nothing). */
function barEnds(symbols: AbcSymbol[]): number[] {
  const times = symbols.filter((s) => s.type === 'bar').map((s) => s.time);
  return [...new Set(times)].filter((t) => t > 0).sort((a, b) => a - b);
}

function measureBoxes(
  render: AbcRender,
  bySource: Map<number, AbcSymbol>,
  count: number,
): MeasureBox[] {
  // Bar times, in order: measure m ends at ends[m]. "|:" at the very start has time 0.
  const bars = render.boxes.filter((b) => b.type === 'bar' && bySource.has(b.istart));
  const timeOf = (b: AbcBox) => bySource.get(b.istart)!.time;
  const ends = barEnds(bars.map((b) => bySource.get(b.istart)!));
  const startOf = (m: number) => (m === 0 ? 0 : (ends[m - 1] ?? Infinity));
  const endOf = (m: number) => ends[m] ?? Infinity;
  const onLine = (line: number, types: string[]) =>
    render.boxes.filter((b) => b.line === line && types.includes(b.type));

  // The notes and rests of each measure (any voice), to find its lines and edges.
  const content: AbcBox[][] = Array.from({ length: count }, () => []);
  for (const box of render.boxes) {
    if (box.type !== 'note' && box.type !== 'rest') continue;
    const time = bySource.get(box.istart)?.time;
    if (time === undefined) continue;
    const m = ends.findIndex((t) => time < t);
    if (m >= 0 && m < count) content[m]!.push(box);
  }

  const out: MeasureBox[] = [];
  for (let m = 0; m < count; m++) {
    const boxes = content[m]!;
    const lines = [...new Set(boxes.map((b) => b.line))].sort((a, b) => a - b);
    if (!lines.length) lines.push(out.at(-1)?.line ?? 0);
    const segments = lines.map((line, k): MeasureSegment => {
      const lineBars = onLine(line, ['bar']);
      const startBar = k === 0 ? lineBars.find((b) => timeOf(b) === startOf(m)) : undefined;
      const endBar =
        k === lines.length - 1 ? lineBars.find((b) => timeOf(b) === endOf(m)) : undefined;
      const here = boxes.filter((b) => b.line === line);
      // Without a bar before it, a segment starts after the clef and time signature.
      const signs = onLine(line, ['clef', 'meter', 'key']);
      // A measure with nothing drawn (Groove Studio always writes rests, so not today)
      // falls back to the previous measure's end: no Infinity or NaN.
      const previous = out.at(-1)?.segments.at(-1);
      const after = previous?.line === line ? right(previous) : 0;
      const firstNote = minOf(
        here.map((b) => b.x),
        after,
      );
      const lineStart = signs.length ? Math.min(firstNote, maxOf(signs.map(right), 0)) : firstNote;
      const x = startBar ? startBar.x + startBar.w / 2 : lineStart;
      const end = endBar ? endBar.x + endBar.w / 2 : maxOf(here.map(right), x);
      // Staff height: from a bar on the line, else the clef, else the notes themselves.
      const staff = endBar ?? startBar ?? lineBars[0] ?? signs.find((b) => b.type === 'clef');
      const y = staff
        ? staff.y
        : minOf(
            here.map((b) => b.y),
            0,
          );
      const h = staff
        ? staff.h
        : maxOf(
            here.map((b) => b.y + b.h),
            y,
          ) - y;
      return { line, x, y, w: Math.max(0, end - x), h };
    });
    out.push({ measure: m, line: segments[0]!.line, segments });
  }
  return out;
}
