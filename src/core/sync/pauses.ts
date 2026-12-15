// SPDX-License-Identifier: GPL-2.0-only
/**
 * Pauses in a fixed-tempo sync (DATA_FORMAT §3.3): a recording often has time the score does
 * not (a held chord, a break between sections), or lacks some (a dropped beat). A pause before
 * a bar moves that bar and every later one by its length; a negative one shortens the bar
 * before it. Pure: the layout is the sync's fixed tempo, first downbeat and pauses in ticks,
 * and every edit (Song Setup's drum lane) returns a new one.
 *
 * In the time map a positive pause is the last instant before its bar stretched over the
 * pause (PAUSE_TICKS): the drums and click sound nothing there, while the recording plays on.
 */
import { TimeMap, type TimePoint } from './timeMap.ts';
import { PPQ } from '../score/ticks.ts';

/** A pause before the bar starting at `tick` (a played bar's start), `sec` long (< 0: less). */
export interface Pause {
  tick: number;
  sec: number;
}

export interface FixedLayout {
  /** Recording time of bar 1. */
  firstDownbeatSec: number;
  /** Recording seconds a tick lasts (the original tempo). */
  secPerTick: number;
  measureTicks: number;
  /** By tick, at most one a bar, none at bar 1 (that is the first downbeat). */
  pauses: Pause[];
}

/** The ticks a positive pause stretches over: far less than any note's place on the grid. */
const PAUSE_TICKS = 0.01;
/** A bar shortened by a negative pause keeps at least this long (the anchors' 20 ms rule). */
export const MIN_BAR_SEC = 0.02;
/** Pauses shorter than this (either way) are no pause: removed. */
export const MIN_PAUSE_SEC = 0.0005;

const barSec = (l: FixedLayout) => l.measureTicks * l.secPerTick;

/** The shortest pause allowed: a bar shortened to MIN_BAR_SEC. */
export const minPause = (l: FixedLayout): number => -(barSec(l) - MIN_BAR_SEC);

/** The time map's points: tempo `secPerTick`, bar 1 at the first downbeat, then each pause. */
export function layoutPoints(l: FixedLayout): TimePoint[] {
  const s = l.secPerTick;
  let shift = l.firstDownbeatSec;
  const at = (tick: number) => ({ tick, media: shift + tick * s });
  // A point before bar 1, so the lead-in extends at the tempo whatever the first pause is.
  const points: TimePoint[] = [at(-PPQ), at(0)];
  const push = (p: TimePoint) => {
    const last = points.at(-1)!;
    if (p.tick > last.tick) points.push(p);
  };
  for (const pause of [...l.pauses].sort((a, b) => a.tick - b.tick)) {
    if (pause.tick <= 0) continue;
    // Before the pause: the bar before it ends on time (> 0), or starts on time (< 0).
    push(at(pause.sec >= 0 ? pause.tick - PAUSE_TICKS : pause.tick - l.measureTicks));
    shift += pause.sec;
    push(at(pause.tick));
  }
  push(at(points.at(-1)!.tick + PPQ));
  return points;
}

export const layoutMap = (l: FixedLayout): TimeMap => new TimeMap(layoutPoints(l), l.secPerTick);

/** Why the pauses can't be used (a bar shortened below MIN_BAR_SEC), or null. */
export function checkPauses(l: FixedLayout): string | null {
  const min = minPause(l);
  if (l.pauses.some((p) => !Number.isFinite(p.sec) || p.sec < min - 1e-9)) {
    return 'A pause takes away more than its bar: this sync needs review.';
  }
  return null;
}

/** The total of the pauses before (or at) `tick`. */
export const pausedBefore = (l: FixedLayout, tick: number): number =>
  l.pauses.reduce((sum, p) => (p.tick <= tick ? sum + p.sec : sum), 0);

/** Everything `dt` later: bar 1 moves, the pauses stay as they are. */
export const shiftLayout = (l: FixedLayout, dt: number): FixedLayout => ({
  ...l,
  firstDownbeatSec: l.firstDownbeatSec + dt,
});

/**
 * The pause before the bar at `tick` set to `sec` (added, changed, or removed when about 0),
 * clamped so the bar before it keeps MIN_BAR_SEC. Not at bar 1: that is the first downbeat.
 */
export function setPause(l: FixedLayout, tick: number, sec: number): FixedLayout {
  if (tick <= 0) return l;
  const others = l.pauses.filter((p) => p.tick !== tick);
  const clamped = Math.max(minPause(l), sec);
  const pauses = Math.abs(clamped) < MIN_PAUSE_SEC ? others : [...others, { tick, sec: clamped }];
  return { ...l, pauses: pauses.sort((a, b) => a.tick - b.tick) };
}

/** Grabbed this close to bar 1, a stretch is refused: the tempo would swing wildly. */
export const MIN_STRETCH_SEC = 0.5;

/**
 * Stretched (Shift+drag): bar 1 and the pauses stay, and the drums at recording time `grabbed`
 * move by `dt` (the tempo changes). Null when grabbed too near bar 1, dragged past it, or when
 * a negative pause would no longer fit in its bar.
 *
 * The tempo scales by the played time before `grabbed` (its pauses left out), dragged over
 * where it was: exact in a bar at the tempo, and no jump at the drag's start anywhere else
 * (a pause's empty time, a bar a negative pause shortened).
 */
export function stretchLayout(l: FixedLayout, grabbed: number, dt: number): FixedLayout | null {
  const tick = layoutMap(l).tickAt(grabbed);
  if (grabbed - l.firstDownbeatSec < MIN_STRETCH_SEC || tick <= 0) return null;
  const was = grabbed - l.firstDownbeatSec - pausedBefore(l, tick);
  const played = was + dt;
  if (was < MIN_STRETCH_SEC / 2 || played < MIN_STRETCH_SEC / 2) return null;
  const next = { ...l, secPerTick: (l.secPerTick * played) / was };
  return checkPauses(next) ? null : next;
}

/** A pause as placed in the recording: its bar starts at `to`, `sec` after `from`. */
export interface PauseSpan extends Pause {
  from: number;
  to: number;
}

export function pauseSpans(l: FixedLayout): PauseSpan[] {
  const map = layoutMap(l);
  return l.pauses.map((p) => {
    const to = map.mediaAt(p.tick);
    return { ...p, from: to - p.sec, to };
  });
}

/**
 * The pause whose part of the drums is at recording time `sec`: the drums after it, and a
 * positive pause's empty time too (dragging either moves that part). Undefined before the
 * first pause: that part is bar 1's.
 */
export function partAt(l: FixedLayout, sec: number): Pause | undefined {
  let found: Pause | undefined;
  for (const s of pauseSpans(l)) {
    if (sec >= Math.min(s.from, s.to)) found = { tick: s.tick, sec: s.sec };
  }
  return found;
}
