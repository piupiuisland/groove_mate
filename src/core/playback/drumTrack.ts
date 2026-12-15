// SPDX-License-Identifier: GPL-2.0-only
/**
 * The score's drums as a waveform, for Song Setup's drum lane: every drum hit mixed with the
 * kit's samples at the score's own tempo (bar 1 at 0 s), then reduced to peaks like a
 * recording's. The lane draws it through the sync, so a new first downbeat or tempo only moves
 * or stretches the drawing; nothing is mixed again.
 */
import { mixHits, type SampleData } from '../audio/mix.ts';
import type { ScoreTimeline } from '../score/timeline.ts';
import { computePeaks, type Peaks } from '../sync/analysis/peaks.ts';
import { TimeMap } from '../sync/timeMap.ts';

export interface DrumTrack {
  peaks: Peaks;
  sampleRate: number;
  /** Seconds a tick lasts in the track (the score's tempo). */
  secPerTick: number;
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
  const hits = timeline.drums.map((event) => ({
    when: map.mediaAt(event.tick),
    note: event.note,
    velocity: event.velocity,
    ...(event.chokeTick !== undefined && { chokeAt: map.mediaAt(event.chokeTick) }),
  }));
  const durationSec = map.mediaAt(timeline.totalTicks) + TAIL_SEC;
  const track = mixHits(hits, samples, sampleRate, durationSec);
  return {
    peaks: computePeaks('drums', [track]),
    sampleRate,
    secPerTick: map.mediaAt(1) - map.mediaAt(0),
    durationSec,
  };
}
