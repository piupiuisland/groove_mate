// SPDX-License-Identifier: GPL-2.0-only
/**
 * Look-ahead scheduling (ARCHITECTURE §6): on each pump, every item due before
 * `now + horizon` is handed to the audio graph with its exact context time. Items are in
 * media seconds and go through the plan, so drums, click and cursor share one clock.
 * The caller pumps it from a timer (25 ms); a late pump only shortens the margin.
 */
import { ctxOf, type MediaSegment, type Plan } from './plan.ts';

export interface Timed {
  /** Media seconds. */
  media: number;
}

export class Scheduler<T extends Timed> {
  private readonly items: readonly T[];
  private readonly plan: Plan;
  private emit: (item: T, ctxTime: number, segment: MediaSegment) => void;
  /** Index of the next item to schedule, per segment. */
  private segment = 0;
  private next = 0;

  /** `items` sorted by media time. */
  constructor(
    items: readonly T[],
    plan: Plan,
    emit: (item: T, ctxTime: number, segment: MediaSegment) => void,
  ) {
    this.items = items;
    this.plan = plan;
    this.emit = emit;
    this.seek();
  }

  /** Schedule everything due before `until` (context seconds). */
  pump(until: number): void {
    const segments = this.plan.segments;
    while (this.segment < segments.length) {
      const s = segments[this.segment]!;
      const mediaTo = s.mediaFrom + (s.ctxTo - s.ctxFrom) * s.rate;
      while (this.next < this.items.length) {
        const item = this.items[this.next]!;
        if (item.media >= mediaTo) break;
        const at = ctxOf(s, item.media);
        if (at >= until) return;
        this.emit(item, at, s);
        this.next++;
      }
      if (s.ctxTo > until) return;
      this.segment++;
      this.seek();
    }
  }

  /** Pass over everything due before `until` without scheduling it (already scheduled). */
  skip(until: number): void {
    const emit = this.emit;
    this.emit = () => {};
    try {
      this.pump(until);
    } finally {
      this.emit = emit;
    }
  }

  /** True when every item of the plan has been scheduled. */
  get done(): boolean {
    return this.segment >= this.plan.segments.length;
  }

  private seek() {
    const s = this.plan.segments[this.segment];
    if (!s) return;
    this.next = lowerBound(this.items, s.mediaFrom);
  }
}

/** First index whose media time is ≥ `media`. */
function lowerBound(items: readonly Timed[], media: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.media < media) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
