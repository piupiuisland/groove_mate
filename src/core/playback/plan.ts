// SPDX-License-Identifier: GPL-2.0-only
/**
 * The playback plan (ARCHITECTURE §4.3): which media time sounds at which context time.
 * Pure numbers, so starts, stops, count-ins, loops and speed changes are tested without
 * audio. Every sound and the cursor are placed through it: the single clock.
 */

/**
 * The recording or score advancing: media(ctx) = mediaFrom + (ctx − ctxFrom) · rate, up to
 * `mediaTo`. The media end is kept, not worked out from the context times: at a loop's seam
 * a rounding error there would let the bar after the loop sound with the wrap.
 */
export interface MediaSegment {
  kind: 'media';
  ctxFrom: number;
  ctxTo: number;
  mediaFrom: number;
  mediaTo: number;
  rate: number;
}

/** A click of a count-in, at context time `at`; `accent` on the first beat of a bar. */
export interface CountClick {
  at: number;
  accent: boolean;
}

/** Clicks before the music (ARCHITECTURE §6.1); the recording is silent. */
export interface CountInSegment {
  kind: 'countIn';
  ctxFrom: number;
  ctxTo: number;
  clicks: CountClick[];
}

/** Silence between two passes of a loop. */
export interface GapSegment {
  kind: 'gap';
  ctxFrom: number;
  ctxTo: number;
}

export type Segment = MediaSegment | CountInSegment | GapSegment;

export interface Plan {
  segments: Segment[];
}

const isMedia = (s: Segment): s is MediaSegment => s.kind === 'media';

/** The media segments of a plan, in order. */
export const mediaSegments = (plan: Plan): MediaSegment[] => plan.segments.filter(isMedia);

/** Play media [mediaFrom, mediaTo) once, starting at context time `ctxStart`. */
export function playOnce(options: {
  ctxStart: number;
  mediaFrom: number;
  mediaTo: number;
  rate?: number;
}): Plan {
  const { ctxStart, ...pass } = options;
  return appendPass({ segments: [] }, { rate: 1, ...pass }, ctxStart);
}

/** One run through media [mediaFrom, mediaTo): a song from its start bar, or a loop's pass. */
export interface Pass {
  mediaFrom: number;
  mediaTo: number;
  rate: number;
  /** Silence first (a loop's gap between passes), in seconds. */
  gapSec?: number;
  /** Clicks first, after the gap: `accents.length` beats, `beatSec` apart (context seconds). */
  countIn?: { beatSec: number; accents: boolean[] };
}

/**
 * A pass added at context time `at` (the plan's end by default): [gap][count-in] media.
 * A loop adds its next pass this way before the scheduler gets to the seam.
 */
export function appendPass(plan: Plan, pass: Pass, at: number = planEnd(plan)): Plan {
  const { mediaFrom, mediaTo, rate, gapSec = 0, countIn } = pass;
  if (!(rate > 0)) throw new RangeError('rate must be positive');
  const segments = [...plan.segments];
  let t = at;
  if (gapSec > 0) {
    segments.push({ kind: 'gap', ctxFrom: t, ctxTo: t + gapSec });
    t += gapSec;
  }
  if (countIn && countIn.accents.length > 0) {
    const from = t;
    const clicks = countIn.accents.map((accent, i) => ({ at: from + i * countIn.beatSec, accent }));
    t += countIn.accents.length * countIn.beatSec;
    segments.push({ kind: 'countIn', ctxFrom: from, ctxTo: t, clicks });
  }
  const end = Math.max(mediaFrom, mediaTo);
  const length = (end - mediaFrom) / rate;
  segments.push({ kind: 'media', ctxFrom: t, ctxTo: t + length, mediaFrom, mediaTo: end, rate });
  return { segments };
}

/** Context time at which `media` sounds in a segment. */
export const ctxOf = (segment: MediaSegment, media: number): number =>
  segment.ctxFrom + (media - segment.mediaFrom) / segment.rate;

/** Media time at context time `ctx`, or null outside the plan's media segments. */
export function mediaAt(plan: Plan, ctx: number): number | null {
  for (const s of plan.segments) {
    if (isMedia(s) && ctx >= s.ctxFrom && ctx < s.ctxTo) {
      return s.mediaFrom + (ctx - s.ctxFrom) * s.rate;
    }
  }
  return null;
}

/** The segment sounding at context time `ctx` (null before the plan or after it). */
export const segmentAt = (plan: Plan, ctx: number): Segment | null =>
  plan.segments.find((s) => ctx >= s.ctxFrom && ctx < s.ctxTo) ?? null;

/** The first media segment that has not ended at `ctx` (the one a gap or count-in leads to). */
export const nextMedia = (plan: Plan, ctx: number): MediaSegment | null =>
  mediaSegments(plan).find((s) => s.ctxTo > ctx) ?? null;

/** When the plan ends, in context time. */
export const planEnd = (plan: Plan): number =>
  plan.segments.reduce((end, s) => Math.max(end, s.ctxTo), -Infinity);

/**
 * Change the rate from context time `at` (ARCHITECTURE §4.3, replanning): the media segment
 * playing at `at` ends there, and the media carries on from the same point at `rate`, to the
 * same media end. Segments before `at` are kept as they are, so a scheduler that has not
 * gone past `at` carries on through the new plan (Scheduler.setPlan). Anything after that
 * segment (a loop's next pass) is dropped: the loop adds it again at the new rate.
 */
export function changeRate(plan: Plan, at: number, rate: number): Plan {
  if (!(rate > 0)) throw new RangeError('rate must be positive');
  const index = plan.segments.findIndex((s) => isMedia(s) && at >= s.ctxFrom && at < s.ctxTo);
  if (index < 0) return plan;
  const s = plan.segments[index] as MediaSegment;
  // Both parts meet at the same media time, so no item falls between them or in both.
  const media = s.mediaFrom + (at - s.ctxFrom) * s.rate;
  const segments = plan.segments.slice(0, index);
  if (at > s.ctxFrom) segments.push({ ...s, ctxTo: at, mediaTo: media });
  segments.push({
    kind: 'media',
    ctxFrom: at,
    ctxTo: at + (s.mediaTo - media) / rate,
    mediaFrom: media,
    mediaTo: s.mediaTo,
    rate,
  });
  return { segments };
}

/**
 * The pass from segment `index` on, again at `rate` (a speed change before the scheduler has
 * reached it): a gap keeps its length, a count-in's clicks are spaced for the new speed, and
 * the media (its parts split by earlier changes joined again) plays at `rate`. Anything after
 * that pass is dropped: a loop adds its next passes again at the new rate.
 */
export function reratePass(plan: Plan, index: number, rate: number): Plan {
  if (!(rate > 0)) throw new RangeError('rate must be positive');
  const old = plan.segments;
  let i = index;
  while (i < old.length && old[i]!.kind !== 'media') i++;
  const first = old[i];
  if (!first || !isMedia(first) || !old[index]) return plan;
  // The media run: segments split by changeRate meet exactly (the same `at` and media).
  let j = i;
  for (let next = old[j + 1]; next && isMedia(next); next = old[j + 1]) {
    const prev = old[j] as MediaSegment;
    if (next.ctxFrom !== prev.ctxTo || next.mediaFrom !== prev.mediaTo) break;
    j++;
  }
  const segments = old.slice(0, index);
  let t = old[index]!.ctxFrom;
  const stretch = first.rate / rate;
  for (const s of old.slice(index, i)) {
    if (s.kind === 'gap') {
      segments.push({ ...s, ctxFrom: t, ctxTo: t + (s.ctxTo - s.ctxFrom) });
      t += s.ctxTo - s.ctxFrom;
    } else if (s.kind === 'countIn') {
      const from = t;
      const clicks = s.clicks.map((c) => ({ ...c, at: from + (c.at - s.ctxFrom) * stretch }));
      t += (s.ctxTo - s.ctxFrom) * stretch;
      segments.push({ kind: 'countIn', ctxFrom: from, ctxTo: t, clicks });
    }
  }
  const { mediaFrom } = first;
  const { mediaTo } = old[j] as MediaSegment;
  segments.push({
    kind: 'media',
    ctxFrom: t,
    ctxTo: t + (mediaTo - mediaFrom) / rate,
    mediaFrom,
    mediaTo,
    rate,
  });
  return { segments };
}

/**
 * The plan up to context time `at`, then the media carrying on from there to `mediaTo` at
 * the same rate (a loop set or cleared while playing: the music goes on, only its end moves).
 * Null when `at` is not inside a media segment (a gap or count-in), or the media there is
 * already past `mediaTo`.
 */
export function continueTo(plan: Plan, at: number, mediaTo: number): Plan | null {
  const index = plan.segments.findIndex((s) => at >= s.ctxFrom && at < s.ctxTo);
  const s = plan.segments[index];
  if (!s || !isMedia(s)) return null;
  const media = s.mediaFrom + (at - s.ctxFrom) * s.rate;
  if (media >= mediaTo) return null;
  const segments = plan.segments.slice(0, index);
  segments.push({ ...s, ctxTo: s.ctxFrom + (mediaTo - s.mediaFrom) / s.rate, mediaTo });
  return { segments };
}

/** The same plan ending at media time `mediaTo` (a sync edit moved the song's end). */
export function withMediaEnd(plan: Plan, mediaTo: number): Plan {
  const last = plan.segments.at(-1);
  if (!last || !isMedia(last)) return plan;
  const end = Math.max(last.mediaFrom, mediaTo);
  const ctxTo = last.ctxFrom + (end - last.mediaFrom) / last.rate;
  return { segments: [...plan.segments.slice(0, -1), { ...last, ctxTo, mediaTo: end }] };
}
