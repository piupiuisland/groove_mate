// SPDX-License-Identifier: GPL-2.0-only
/**
 * Played ticks ↔ media seconds (ARCHITECTURE §4.2): piecewise linear through anchor points,
 * extrapolated with the nearest segment's slope. Immutable; a sync edit builds a new one.
 * Without a recording, media time is "score seconds": a straight line at the score tempo.
 */
import { PPQ } from '../score/ticks.ts';

export interface TimePoint {
  tick: number;
  media: number;
}

export class TimeMap {
  readonly ticks: Float64Array;
  readonly media: Float64Array;
  /**
   * The map's own tempo (media seconds a tick), when it has one: fixed mode, whose pauses bend
   * the map but not the tempo. A count-in clicks at it. Undefined for anchors.
   */
  readonly secPerTick: number | undefined;

  /** At least two points, strictly increasing in both tick and media time. */
  constructor(points: TimePoint[], secPerTick?: number) {
    if (points.length < 2) throw new RangeError('a time map needs two points');
    points.forEach((p, i) => {
      const prev = points[i - 1];
      if (!Number.isFinite(p.tick) || !Number.isFinite(p.media)) {
        throw new RangeError('time map points must be finite');
      }
      if (prev && (p.tick <= prev.tick || p.media <= prev.media)) {
        throw new RangeError('time map points must increase');
      }
    });
    this.ticks = Float64Array.from(points, (p) => p.tick);
    this.media = Float64Array.from(points, (p) => p.media);
    this.secPerTick = secPerTick;
  }

  /** A constant tempo: `quarterBpm` quarter notes a minute, tick 0 at `startSec`. */
  static constant(quarterBpm: number, startSec = 0): TimeMap {
    if (!(quarterBpm > 0)) throw new RangeError('tempo must be positive');
    return new TimeMap(
      [
        { tick: 0, media: startSec },
        { tick: PPQ, media: startSec + 60 / quarterBpm },
      ],
      60 / quarterBpm / PPQ,
    );
  }

  mediaAt(tick: number): number {
    return interpolate(this.ticks, this.media, tick);
  }

  tickAt(media: number): number {
    return interpolate(this.media, this.ticks, media);
  }

  /**
   * Where the music before `tick` ends: `tick` reached at the pace of the tick before it. The
   * same as mediaAt(tick), except that a pause just before `tick` (a hold of a fraction of a
   * tick, DATA_FORMAT §3.3) is left out: a loop ending there doesn't play it.
   */
  musicEndAt(tick: number): number {
    const a = this.mediaAt(tick - 1);
    const b = this.mediaAt(tick - 0.5);
    // Never past mediaAt(tick), not even by rounding: the item there is the next pass's.
    return Math.min(this.mediaAt(tick), a + 2 * (b - a));
  }
}

/** y at x on the polyline (xs, ys); the end segments extend past the ends. */
function interpolate(xs: Float64Array, ys: Float64Array, x: number): number {
  // The segment [lo, lo + 1] holding x (or the nearest end segment).
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid;
  }
  const x0 = xs[lo]!;
  const x1 = xs[lo + 1]!;
  const y0 = ys[lo]!;
  const y1 = ys[lo + 1]!;
  return y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);
}
