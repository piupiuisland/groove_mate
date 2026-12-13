// SPDX-License-Identifier: GPL-2.0-only
/**
 * The playback plan (ARCHITECTURE §4.3): which media time sounds at which context time.
 * Pure numbers, so starts, stops and (later) loops and count-ins are tested without audio.
 * Every sound and the cursor are placed through it: the single clock.
 */

/** The recording or score advancing: media(ctx) = mediaFrom + (ctx − ctxFrom) · rate. */
export interface MediaSegment {
  kind: 'media';
  ctxFrom: number;
  ctxTo: number;
  mediaFrom: number;
  rate: number;
}

export type Segment = MediaSegment;

export interface Plan {
  segments: Segment[];
}

/** Play media [mediaFrom, mediaTo) once, starting at context time `ctxStart`. */
export function playOnce(options: {
  ctxStart: number;
  mediaFrom: number;
  mediaTo: number;
  rate?: number;
}): Plan {
  const { ctxStart, mediaFrom, mediaTo, rate = 1 } = options;
  if (!(rate > 0)) throw new RangeError('rate must be positive');
  const length = Math.max(0, mediaTo - mediaFrom) / rate;
  return {
    segments: [{ kind: 'media', ctxFrom: ctxStart, ctxTo: ctxStart + length, mediaFrom, rate }],
  };
}

/** Context time at which `media` sounds in a segment. */
export const ctxOf = (segment: MediaSegment, media: number): number =>
  segment.ctxFrom + (media - segment.mediaFrom) / segment.rate;

/** Media time at context time `ctx`, or null outside the plan's media segments. */
export function mediaAt(plan: Plan, ctx: number): number | null {
  for (const s of plan.segments) {
    if (ctx >= s.ctxFrom && ctx < s.ctxTo) return s.mediaFrom + (ctx - s.ctxFrom) * s.rate;
  }
  return null;
}

/** When the plan ends, in context time. */
export const planEnd = (plan: Plan): number =>
  plan.segments.reduce((end, s) => Math.max(end, s.ctxTo), -Infinity);
