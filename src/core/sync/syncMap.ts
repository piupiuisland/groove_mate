// SPDX-License-Identifier: GPL-2.0-only
/**
 * Sync maps (DATA_FORMAT §3.3): where the score's bars fall in a recording. Fixed mode is a
 * tempo and a first downbeat; anchors mode pins musical positions to recording times. Either
 * resolves to a TimeMap (played ticks ↔ recording seconds).
 */
import { buildSequence, playedIndexOf } from '../score/sequence.ts';
import type { Arrangement } from '../score/arrangement.ts';
import { PPQ } from '../score/ticks.ts';
import { TimeMap, type TimePoint } from './timeMap.ts';

export interface MusicalPosition {
  partId: string;
  pass: number;
  measure: number;
  offsetQuarters: number;
  playedIndexHint?: number;
}

export interface Anchor {
  id: string;
  at: MusicalPosition;
  /** Recording seconds, before offsetSec is added. */
  timeSec: number;
  origin: 'tap' | 'drag' | 'nudge' | 'auto' | 'fixed' | 'import';
  locked?: boolean;
}

export interface SyncMap {
  schemaVersion: 1;
  id: string;
  projectId: string;
  recordingId: string;
  scoreHash: string;
  mode: 'fixed' | 'anchors';
  /** Recording tempo in counted beats a minute (dotted quarters in 6/8), decimals allowed. */
  originalBpm: number;
  /** Fixed mode: recording time of bar 1, beat 1. */
  firstDownbeatSec: number;
  /** Anchors mode: added to every anchor. */
  offsetSec: number;
  anchors: Anchor[];
  updatedAt: number;
}

/** Shortest gap between two resolved anchors (DATA_FORMAT §3.3). */
export const MIN_ANCHOR_GAP_SEC = 0.02;

/** A new recording's map: fixed, at the song's tempo, bar 1 at 0 s (DATA_FORMAT §3.3). */
export function defaultSyncMap(options: {
  id: string;
  projectId: string;
  recordingId: string;
  scoreHash: string;
  songBpm: number;
  now: number;
}): SyncMap {
  return {
    schemaVersion: 1,
    id: options.id,
    projectId: options.projectId,
    recordingId: options.recordingId,
    scoreHash: options.scoreHash,
    mode: 'fixed',
    originalBpm: options.songBpm,
    firstDownbeatSec: 0,
    offsetSec: 0,
    anchors: [],
    updatedAt: options.now,
  };
}

export type SyncResult =
  | { ok: true; timeMap: TimeMap; orphaned: Anchor[] }
  | { ok: false; problem: string; orphaned: Anchor[] };

/**
 * The time map of a sync map for an arrangement. `beatQuarters` is 1.5 in compound meters
 * (6/8, 9/8, 12/8), else 1: `originalBpm` counts those beats, the map counts quarters.
 */
export function resolveSync(
  sync: SyncMap,
  arrangement: Arrangement,
  beatQuarters: number,
): SyncResult {
  if (!(sync.originalBpm > 0) || !Number.isFinite(sync.originalBpm)) {
    return { ok: false, problem: 'The original tempo must be a positive number.', orphaned: [] };
  }
  const quarterBpm = sync.originalBpm * beatQuarters;
  const fixed = () => TimeMap.constant(quarterBpm, sync.firstDownbeatSec);
  if (sync.mode === 'fixed' || sync.anchors.length === 0) {
    return Number.isFinite(sync.firstDownbeatSec)
      ? { ok: true, timeMap: fixed(), orphaned: [] }
      : { ok: false, problem: 'The first downbeat must be a number.', orphaned: [] };
  }

  const sequence = buildSequence(arrangement);
  const measureTicks = measureTicksOf(arrangement);
  const points: TimePoint[] = [];
  const orphaned: Anchor[] = [];
  for (const anchor of sync.anchors) {
    let played = playedIndexOf(sequence, anchor.at);
    const hint = anchor.at.playedIndexHint;
    if (played < 0 && hint !== undefined && hint >= 0 && hint < sequence.played.length) {
      played = hint;
    }
    if (played < 0) {
      orphaned.push(anchor);
      continue;
    }
    points.push({
      tick: played * measureTicks + anchor.at.offsetQuarters * PPQ,
      media: anchor.timeSec + sync.offsetSec,
    });
  }
  points.sort((a, b) => a.tick - b.tick);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    if (b.tick <= a.tick || b.media - a.media < MIN_ANCHOR_GAP_SEC) {
      return {
        ok: false,
        problem: 'Two anchors are out of order or less than 20 ms apart: this sync needs review.',
        orphaned,
      };
    }
  }
  const [only] = points;
  if (points.length === 0) return { ok: true, timeMap: fixed(), orphaned };
  if (points.length === 1 && only) {
    // One anchor: the original tempo gives the slope.
    const map = TimeMap.constant(quarterBpm, only.media - ((only.tick / PPQ) * 60) / quarterBpm);
    return { ok: true, timeMap: map, orphaned };
  }
  return { ok: true, timeMap: new TimeMap(points), orphaned };
}

/** Ticks per measure of an arrangement (one meter for the whole song). */
function measureTicksOf(arrangement: Arrangement): number {
  return (PPQ * 4 * arrangement.numBeats) / arrangement.noteValue;
}
