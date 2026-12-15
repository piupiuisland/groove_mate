// SPDX-License-Identifier: GPL-2.0-only
/**
 * The zoomed part of a recording shown on Song Setup's waveform: a window of `span` seconds
 * from `start`. Pure, so zooming, scrolling and following the playhead are unit-tested.
 */

export interface WaveView {
  /** Recording time at the left edge (seconds). */
  start: number;
  /** Seconds shown across the width. */
  span: number;
}

/** The closest zoom: a few seconds across (the finest peaks are ≈ 5 ms). */
export const MIN_SPAN = 2;
/** Bars shown when a recording opens. */
export const DEFAULT_BARS = 16;

/** The view kept inside the recording, and no narrower than MIN_SPAN (nor wider than it). */
export function clampView(view: WaveView, duration: number): WaveView {
  const span = Math.min(Math.max(duration, 0), Math.max(MIN_SPAN, view.span));
  const start = Math.min(Math.max(0, view.start), Math.max(0, duration - span));
  return { start, span };
}

/** The whole recording. */
export const wholeView = (duration: number): WaveView => ({
  start: 0,
  span: Math.max(0, duration),
});

/**
 * The view a recording opens with: about DEFAULT_BARS bars from just before bar 1 (where
 * placing bars starts), or the whole recording when it is that short.
 */
export function initialView(barTimes: readonly number[], duration: number): WaveView {
  if (barTimes.length <= DEFAULT_BARS) return wholeView(duration);
  const first = barTimes[0]!;
  const last = barTimes[DEFAULT_BARS]!;
  const bars = last > first ? last - first : 30;
  // A little of the lead-in before bar 1 shows.
  return clampView({ start: first - bars / 16, span: bars * (17 / 16) }, duration);
}

/** Zoom by `factor` (> 1 zooms in), keeping recording time `at` where it is on screen. */
export function zoomAt(view: WaveView, factor: number, at: number, duration: number): WaveView {
  if (!(factor > 0)) return view;
  const span = view.span / factor;
  const fraction = view.span > 0 ? (at - view.start) / view.span : 0.5;
  return clampView({ start: at - fraction * span, span }, duration);
}

/** Move by `seconds` (scrolling). */
export const scrollBy = (view: WaveView, seconds: number, duration: number): WaveView =>
  clampView({ start: view.start + seconds, span: view.span }, duration);

/** `at` in the middle (a click on the overview, a start set elsewhere). */
export const centerOn = (view: WaveView, at: number, duration: number): WaveView =>
  clampView({ start: at - view.span / 2, span: view.span }, duration);

export const inView = (view: WaveView, at: number): boolean =>
  at >= view.start && at <= view.start + view.span;

/**
 * Following the playhead: once it reaches the last tenth of the view, the view turns a page so
 * the playhead is a tenth from the left. A playhead out of view (scrolled away by hand) is
 * left alone.
 */
export function followPlayhead(view: WaveView, at: number, duration: number): WaveView {
  if (!inView(view, at) || at < view.start + 0.9 * view.span) return view;
  return clampView({ start: at - 0.1 * view.span, span: view.span }, duration);
}

/** The played bar whose span holds recording time `at` (the last starting at or before it). */
export function barAt(barTimes: readonly number[], at: number): number {
  let lo = 0;
  let hi = barTimes.length - 1;
  if (hi < 0 || at < barTimes[0]!) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (barTimes[mid]! <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Which bars to number: every bar when they are at least `minPx` wide on screen, else every
 * 2nd, 4th, 8th… (always counting from bar 1).
 */
export function labelEvery(view: WaveView, width: number, barSec: number, minPx = 28): number {
  if (!(barSec > 0) || !(view.span > 0) || width <= 0) return 1;
  const px = (barSec / view.span) * width;
  let every = 1;
  while (every * px < minPx && every < 1024) every *= 2;
  return every;
}

/** Steps of the time scale, in seconds. */
const TIME_STEPS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

/** The time scale's step: the finest that leaves at least `minPx` between two marks. */
export function timeStep(view: WaveView, width: number, minPx = 64): number {
  if (!(view.span > 0) || width <= 0) return TIME_STEPS.at(-1)!;
  const perPx = view.span / width;
  return TIME_STEPS.find((step) => step / perPx >= minPx) ?? TIME_STEPS.at(-1)!;
}

/** A time on the scale: m:ss, with as many decimals as the step needs (0:08.5, 0:08.25). */
export function scaleLabel(sec: number, step: number): string {
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const scale = 10 ** decimals;
  const total = Math.round(Math.max(0, sec) * scale) / scale;
  const m = Math.floor(total / 60);
  const s = (total - m * 60).toFixed(decimals);
  const [whole, fraction] = s.split('.');
  const padded = whole!.padStart(2, '0');
  return `${m}:${fraction ? `${padded}.${fraction}` : padded}`;
}

/**
 * Where the drum lane's track lies under the recording (fixed tempo): the track's bar 1 at
 * `firstDownbeatSec`, and `ratio` track seconds to a recording second (the score's tempo over
 * the recording's).
 */
export interface LanePlacement {
  firstDownbeatSec: number;
  ratio: number;
}

/** The track's time under recording time `t`. */
export const laneTime = (lane: LanePlacement, t: number): number =>
  (t - lane.firstDownbeatSec) * lane.ratio;

/** Dragged by `dt` seconds: the drums, and bar 1 with them, move. */
export const shiftLane = (lane: LanePlacement, dt: number): LanePlacement => ({
  firstDownbeatSec: lane.firstDownbeatSec + dt,
  ratio: lane.ratio,
});

/** Grabbed this close to bar 1, a stretch is refused: the tempo would swing wildly. */
export const MIN_STRETCH_SEC = 0.5;

/**
 * Stretched (Shift+drag): bar 1 stays, and the drums at recording time `grabbed` move by `dt`
 * (the tempo changes). Null when grabbed before or too near bar 1, or dragged past it.
 */
export function stretchLane(
  lane: LanePlacement,
  grabbed: number,
  dt: number,
): LanePlacement | null {
  const from = grabbed - lane.firstDownbeatSec;
  const to = from + dt;
  if (from < MIN_STRETCH_SEC || to < MIN_STRETCH_SEC / 2) return null;
  return { firstDownbeatSec: lane.firstDownbeatSec, ratio: (lane.ratio * from) / to };
}

/** A recording time placed by `from` (a bar's start, say), as `to` places it. */
export const movedTime = (t: number, from: LanePlacement, to: LanePlacement): number =>
  to.firstDownbeatSec + ((t - from.firstDownbeatSec) * from.ratio) / to.ratio;
