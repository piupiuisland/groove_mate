// SPDX-License-Identifier: GPL-2.0-only
/**
 * The score's drums as a waveform, for Song Setup's drum lane: the lead-in's clicks and every
 * drum hit mixed with the kit's samples at the score's own tempo (bar 1 a bar in), then
 * reduced to peaks like a
 * recording's. The lane draws it through the sync, so a new first downbeat or tempo only moves
 * or stretches the drawing; nothing is mixed again.
 */
import { mixHits, type SampleData } from '../audio/mix.ts';
import { leadInClicks, type ScoreTimeline } from '../score/timeline.ts';
import { computePeaks, type Peaks } from '../sync/analysis/peaks.ts';
import { TimeMap } from '../sync/timeMap.ts';

export interface DrumTrack {
  peaks: Peaks;
  sampleRate: number;
  /** Seconds a tick lasts in the track (the score's tempo). */
  secPerTick: number;
  /** Where bar 1 is in the track: after the lead-in bar of clicks. */
  leadSec: number;
  durationSec: number;
}

/** The ring of the last hit after the score ends. */
const TAIL_SEC = 1;

/**
 * Mixed at the samples' own rate (they are all decoded by one context): 48 kHz from the
 * prefetch, or the sound card's when Play decoded them first.
 */
export function renderDrumTrack(
  timeline: ScoreTimeline,
  samples: ReadonlyMap<number, SampleData>,
  sampleRate = samples.values().next().value?.sampleRate ?? 48000,
): DrumTrack {
  const map = TimeMap.constant(timeline.quarterBpm);
  // The track opens with the lead-in, a bar of clicks before bar 1.
  const leadSec = map.mediaAt(timeline.measureTicks) - map.mediaAt(0);
  const events = [...leadInClicks(timeline), ...timeline.drums];
  const hits = events.map((event) => ({
    when: leadSec + map.mediaAt(event.tick),
    note: event.note,
    velocity: event.velocity,
    ...(event.chokeTick !== undefined && { chokeAt: leadSec + map.mediaAt(event.chokeTick) }),
  }));
  const durationSec = leadSec + map.mediaAt(timeline.totalTicks) + TAIL_SEC;
  const track = mixHits(hits, samples, sampleRate, durationSec);
  return {
    peaks: computePeaks('drums', [track]),
    sampleRate,
    secPerTick: map.mediaAt(1) - map.mediaAt(0),
    leadSec,
    durationSec,
  };
}
