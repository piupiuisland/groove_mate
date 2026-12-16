// SPDX-License-Identifier: GPL-2.0-only
/**
 * Following the music on the sheet (ARCHITECTURE §5.1): where the cursor stands, the band of
 * the beat, the notes sounding, and which page to show. Pure, from the note map and ticks, so
 * it is unit-tested without a browser.
 */
import type { Page } from './layout.ts';
import type { MeasureSegment, NoteMap, Onset } from './noteMap.ts';

export type HighlightMode = 'measure' | 'beat' | 'note';

/** A point on a line of the sheet (viewBox coordinates). */
export interface LinePoint {
  line: number;
  x: number;
}

/** The note map with its onsets grouped by measure, for lookups every frame. */
export class FollowIndex {
  readonly map: NoteMap;
  private readonly byMeasure: Onset[][];

  constructor(map: NoteMap) {
    this.map = map;
    this.byMeasure = map.measures.map(() => []);
    for (const o of map.onsets) this.byMeasure[o.measure]?.push(o);
  }

  /** The measure's band on `line`, else its first. */
  private segment(measure: number, line?: number): MeasureSegment | undefined {
    const segments = this.map.measures[measure]?.segments ?? [];
    return segments.find((s) => s.line === line) ?? segments[0];
  }

  /**
   * The cursor at `tick` (from the start of written measure `measure`). It moves between onsets
   * on the same line (at the left edge of each note), and after a line's last onset in the
   * measure it runs to the bar line. A bar with no notes is crossed evenly.
   */
  cursor(measure: number, tick: number): LinePoint | null {
    const onsets = this.byMeasure[measure] ?? [];
    const length = this.map.ticksPerMeasure;
    const t = Math.max(0, Math.min(length, tick));
    let i = onsets.length - 1;
    while (i >= 0 && onsets[i]!.tick > t) i--;
    const prev = onsets[i];
    const next = onsets[i + 1];
    const seg = this.segment(measure, prev?.line ?? next?.line);
    if (!seg) return null;
    // From the bar's start (no note yet) or the last onset.
    const from = prev ? { tick: prev.tick, x: prev.x } : { tick: 0, x: seg.x };
    // To the next onset on the same line, else the bar line.
    const to =
      next && next.line === seg.line
        ? { tick: next.tick, x: next.x }
        : { tick: length, x: seg.x + seg.w };
    const span = to.tick - from.tick;
    const x = span > 0 ? from.x + ((to.x - from.x) * (t - from.tick)) / span : from.x;
    return { line: seg.line, x };
  }

  /** The band of the beat [from, to) (ticks in the measure): the measure's band, narrowed. */
  beat(measure: number, from: number, to: number): MeasureSegment | null {
    const start = this.cursor(measure, from);
    if (!start) return null;
    const seg = this.segment(measure, start.line)!;
    const end = to >= this.map.ticksPerMeasure ? null : this.cursor(measure, to);
    const right = end && end.line === start.line ? end.x : seg.x + seg.w;
    return { ...seg, x: start.x, w: Math.max(0, right - start.x) };
  }

  /** The onset sounding at `tick` in written measure `measure` (the last at or before it). */
  onset(measure: number, tick: number): Onset | null {
    const onsets = this.byMeasure[measure] ?? [];
    let found: Onset | null = null;
    for (const o of onsets) {
      if (o.tick > tick) break;
      found = o;
    }
    return found;
  }
}

/** The played measure after `measure`: the loop's first at its end, null after the song. */
export function nextPlayed(
  measure: number,
  count: number,
  loop: { from: number; to: number; enabled: boolean } | null,
): number | null {
  if (loop?.enabled && measure === loop.to) return loop.from;
  return measure + 1 < count ? measure + 1 : null;
}

/** The page shown, and the line carried over from the page before (see followPage). */
export interface Shown {
  page: number;
  carry: number | null;
}

const pageOf = (pages: Page[], line: number) =>
  pages.findIndex((p) => line >= p.first && line <= p.last);

/** The half-page turn: the page the music goes to after this one, and the line being played. */
export interface Ahead {
  page: number;
  /** The line being played. */
  line: number;
  /** The line the music goes to on that page (a repeat or loop may jump into its middle). */
  to: number;
}

/** A line's place on its own page (0 for the first). */
function slotOf(pages: Page[], line: number): number {
  const own = pages[pageOf(pages, line)];
  return own ? line - own.first : 0;
}

/**
 * The lines on screen, one per place (slot) on the page (PLAN Phase 4: no layout jumps on a
 * turn); null is an empty place. A line is put in a place, so the lines around it stay where
 * they are:
 * - A carried line keeps the place it had on its own page; the new page's lines fill the
 *   others. After a shorter page (the last), the places between are left empty.
 * - `ahead` (the half-page turn): once the line being played is in the page's bottom half,
 *   and the line the music goes to next is in the top half of its page, that top half is
 *   shown. Otherwise (a jump back to a page's bottom half) the page turns whole.
 */
export function shownLines(
  pages: Page[],
  shown: Shown,
  ahead: Ahead | null = null,
): (number | null)[] {
  const p = pages[shown.page];
  if (!p) return [];
  const lines: (number | null)[] = [];
  for (let l = p.first; l <= p.last; l++) lines.push(l);
  if (shown.carry !== null && (shown.carry < p.first || shown.carry > p.last)) {
    const slot = slotOf(pages, shown.carry);
    while (lines.length <= slot) lines.push(null);
    lines[slot] = shown.carry;
    return lines;
  }
  const next = ahead && ahead.page !== shown.page ? pages[ahead.page] : undefined;
  const half = Math.ceil(lines.length / 2);
  if (next && lines.indexOf(ahead!.line) >= half && ahead!.to - next.first < half) {
    for (let i = 0; i < half && next.first + i <= next.last; i++) lines[i] = next.first + i;
  }
  return lines;
}

/**
 * When the next bar's line is due, so the page turns (ARCHITECTURE §5.1): `ticksLeft` before
 * the bar heard ends, within the anticipation ("Turn early").
 *
 * Except when the two lines would take one place: the next line on another page, in the same
 * row as the line being played (a repeat or loop jumping back). The turn then shows the next
 * line in place of the one played, so it waits for the bar's last beat: the bar played stays
 * on screen until then, and the next line still comes a beat early.
 */
export function dueLine(
  pages: Page[],
  currentLine: number,
  nextLine: number,
  ticksLeft: number,
  anticipationTicks: number,
  beatTicks: number,
): number | null {
  if (ticksLeft <= Math.min(beatTicks, anticipationTicks)) return nextLine;
  if (ticksLeft > anticipationTicks) return null;
  const clash =
    pageOf(pages, currentLine) !== pageOf(pages, nextLine) &&
    slotOf(pages, currentLine) === slotOf(pages, nextLine);
  return clash ? null : nextLine;
}

/**
 * The page to show while playing (ARCHITECTURE §5.1, PLAN Phase 3):
 * - `nextLine`: the line of the next played bar, when it is due within the anticipation. On
 *   another page (a page turn, or a repeat or loop that jumps back), that page is shown, and
 *   the line being played is carried over, in its own place, until its bar ends: a turn
 *   never hides the bar being heard. Unless that place is the next line's: then the next
 *   line is shown (the line coming matters more than the end of the one played), and
 *   dueLine makes that turn wait for the bar's last beat.
 * - Otherwise the line being heard (`currentLine`) is kept on screen: a carried line is
 *   dropped once the music has left it, and a bar on no shown line turns to its page.
 */
export function followPage(
  pages: Page[],
  shown: Shown,
  currentLine: number,
  nextLine: number | null,
): Shown {
  const page = pages[shown.page];
  const onPage = !!page && page.first <= currentLine && currentLine <= page.last;
  if (nextLine !== null) {
    const target = pageOf(pages, nextLine);
    if (target >= 0 && target !== shown.page) {
      const p = pages[target]!;
      const holds = p.first <= currentLine && currentLine <= p.last;
      const clash = slotOf(pages, currentLine) === nextLine - p.first;
      return { page: target, carry: holds || clash ? null : currentLine };
    }
    // Turned early without the line heard (its place was the next line's): it stays so
    // until the bar heard ends.
    if (target === shown.page && !onPage && shown.carry === null) return shown;
  }
  if (onPage) return shown.carry === null ? shown : { page: shown.page, carry: null };
  if (shown.carry === currentLine) return shown;
  const target = pageOf(pages, currentLine);
  return { page: target < 0 ? shown.page : target, carry: null };
}

/**
 * The first played bar after `measure` that is drawn on none of `lines` ("Next page: bar N"),
 * in played order and around a loop; null when the rest is all on screen.
 */
export function nextOffscreen(
  measure: number,
  count: number,
  loop: { from: number; to: number; enabled: boolean } | null,
  lineOf: (played: number) => number,
  lines: (number | null)[],
): number | null {
  let m: number | null = measure;
  for (let steps = 0; steps < count; steps++) {
    m = nextPlayed(m, count, loop);
    if (m === null) return null;
    if (!lines.includes(lineOf(m))) return m;
  }
  return null;
}
