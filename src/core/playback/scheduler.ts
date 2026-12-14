// SPDX-License-Identifier: GPL-2.0-only
/**
 * Look-ahead scheduling (ARCHITECTURE §6): on each pump, every item due before
 * `now + horizon` is handed to the audio graph with its exact context time. Items are in
 * media seconds and go through the plan, so drums, click and cursor share one clock. Each
 * media segment plays the items in its own media range: a loop's passes play them again.
 * A count-in's clicks are in context time already; a gap plays nothing.
 * The caller pumps it from a timer (25 ms); a late pump only shortens the margin.
 */
import { ctxOf, type CountClick, type MediaSegment, type Plan } from './plan.ts';

export interface Timed {
  /** Media seconds. */
  media: number;
}

export class Scheduler<T extends Timed> {
  private readonly items: readonly T[];
  private plan: Plan;
  private readonly emit: (item: T, ctxTime: number, segment: MediaSegment) => void;
  private readonly countClick: (click: CountClick) => void;
  /** Index of the next item to schedule, per segment. */
  private segment = 0;
  private next = 0;
  /** The segment `next` was found for: a loop's pass added after the plan ran out has none. */
  private seekedFor = -1;

  /** `items` sorted by media time. */
  constructor(
    items: readonly T[],
    plan: Plan,
    emit: (item: T, ctxTime: number, segment: MediaSegment) => void,
    countClick: (click: CountClick) => void = () => {},
  ) {
    this.items = items;
    this.plan = plan;
    this.emit = emit;
    this.countClick = countClick;
    this.seek();
  }

  /** Schedule everything due before `until` (context seconds). */
  pump(until: number): void {
    const segments = this.plan.segments;
    while (this.segment < segments.length) {
      if (this.seekedFor !== this.segment) this.seek();
      const s = segments[this.segment]!;
      if (s.kind === 'media') {
        const { mediaTo } = s;
        while (this.next < this.items.length) {
          const item = this.items[this.next]!;
          if (item.media >= mediaTo) break;
          const at = ctxOf(s, item.media);
          if (at >= until) return;
          this.emit(item, at, s);
          this.next++;
        }
      } else if (s.kind === 'countIn') {
        while (this.next < s.clicks.length) {
          const click = s.clicks[this.next]!;
          if (click.at >= until) return;
          this.countClick(click);
          this.next++;
        }
      }
      if (s.ctxTo > until) return;
      this.segment++;
      this.seek();
    }
  }

  /** How far it has got: the segment, and the index of the next item to schedule. */
  get cursor(): { segment: number; next: number } {
    return { segment: this.segment, next: this.next };
  }

  /**
   * Carry on from another scheduler's cursor over the same items, re-timed (a sync edit):
   * the items before `cursor.next` were sent, the rest were not. A time map keeps the items'
   * order, so this is exact whichever way the edit moved them: nothing twice, nothing lost.
   */
  resume(cursor: { segment: number; next: number }): void {
    this.segment = cursor.segment;
    this.seek();
    if (this.segment === cursor.segment) this.next = Math.max(this.next, cursor.next);
  }

  /**
   * Go on with a new plan that keeps this one's segments up to the current one (changeRate,
   * continueTo, appendPass, withMediaEnd): what was sent stays sent, the rest follows the
   * new plan.
   */
  setPlan(plan: Plan): void {
    this.plan = plan;
  }

  /** True when every item of the plan has been scheduled. */
  get done(): boolean {
    return this.segment >= this.plan.segments.length;
  }

  private seek() {
    const s = this.plan.segments[this.segment];
    if (!s) return;
    this.seekedFor = this.segment;
    this.next = s.kind === 'media' ? lowerBound(this.items, s.mediaFrom) : 0;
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
