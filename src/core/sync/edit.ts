// SPDX-License-Identifier: GPL-2.0-only
/**
 * Sync editing for fixed mode (PLAN §3, Song Setup): the original tempo, the first downbeat,
 * tap tempo, 10 ms nudges and pauses. Pure: every edit returns a new map. Anchors come later.
 */
import type { SyncMap, SyncPause } from './syncMap.ts';

/**
 * Accepted original tempos, in counted beats a minute. Wider than Groove Studio's song tempo
 * (30–240) on purpose: this is the recording's tempo as counted against the score, which can
 * be half or double what a drummer would set (a ballad counted in eighths, a fast punk song).
 */
export const MIN_BPM = 20;
export const MAX_BPM = 400;
/** One nudge of the first downbeat (PLAN §8: Alt+← / Alt+→). */
export const NUDGE_SEC = 0.01;
/** Bar 1 may lie this far before the recording starts (a recording cut after the downbeat). */
export const MAX_LEAD_SEC = 30;

/** Times are kept to the microsecond and tempos to 1/1000 BPM: no float dust in the store. */
const roundSec = (sec: number) => Math.round(sec * 1e6) / 1e6;
const roundBpm = (bpm: number) => Math.round(bpm * 1000) / 1000;

/** A tempo the user typed or tapped, or why it can't be used. */
export function checkBpm(bpm: number): string | null {
  if (!Number.isFinite(bpm)) return 'The tempo must be a number.';
  if (bpm < MIN_BPM || bpm > MAX_BPM) {
    return `The tempo must be between ${MIN_BPM} and ${MAX_BPM} beats a minute.`;
  }
  return null;
}

/** A first downbeat time, or why it can't be used (`durationSec`: the recording's length). */
export function checkFirstDownbeat(sec: number, durationSec: number): string | null {
  if (!Number.isFinite(sec)) return 'The first downbeat must be a time in seconds.';
  if (sec < -MAX_LEAD_SEC || sec > durationSec) {
    return `The first downbeat must be between −${MAX_LEAD_SEC} s and the recording’s end.`;
  }
  return null;
}

export function withTempo(sync: SyncMap, bpm: number, now: number): SyncMap {
  const problem = checkBpm(bpm);
  if (problem) throw new RangeError(problem);
  return { ...sync, originalBpm: roundBpm(bpm), updatedAt: now };
}

export function withFirstDownbeat(
  sync: SyncMap,
  sec: number,
  durationSec: number,
  now: number,
): SyncMap {
  const problem = checkFirstDownbeat(sec, durationSec);
  if (problem) throw new RangeError(problem);
  return { ...sync, firstDownbeatSec: roundSec(sec), updatedAt: now };
}

/** Fixed mode's pauses replaced (each to the microsecond); none: the field is left out. */
export function withPauses(sync: SyncMap, pauses: SyncPause[], now: number): SyncMap {
  const next: SyncMap = { ...sync, updatedAt: now };
  if (pauses.length) next.pauses = pauses.map((p) => ({ ...p, sec: roundSec(p.sec) }));
  else delete next.pauses;
  return next;
}

/** Move the first downbeat by `steps` nudges (negative: earlier), clamped to the range. */
export function nudged(sync: SyncMap, steps: number, durationSec: number, now: number): SyncMap {
  const sec = sync.firstDownbeatSec + steps * NUDGE_SEC;
  return withFirstDownbeat(
    sync,
    Math.max(-MAX_LEAD_SEC, Math.min(durationSec, sec)),
    durationSec,
    now,
  );
}

/**
 * Tap tempo: the tempo of the last taps, as the slope of a least-squares line through them
 * (one late tap moves it less than an average of intervals would). A pause of more than
 * `RESET_SEC`, or a tap far off the beat, starts over.
 */
export class TapTempo {
  static readonly MIN_TAPS = 4;
  static readonly MAX_TAPS = 32;
  static readonly RESET_SEC = 2;
  /** A tap this far (as a share of a beat) from where the next beat was due starts over. */
  static readonly OFF_BEAT = 0.4;
  private taps: number[] = [];

  /** Record a tap at `sec` (any steady clock, e.g. event.timeStamp / 1000). */
  tap(sec: number): void {
    const last = this.taps.at(-1);
    if (last === undefined || sec <= last || sec - last > TapTempo.RESET_SEC) {
      this.taps = [sec];
      return;
    }
    const beat = this.beatSec();
    if (beat !== null && Math.abs(sec - last - beat) > TapTempo.OFF_BEAT * beat) {
      this.taps = [last, sec];
      return;
    }
    this.taps.push(sec);
    if (this.taps.length > TapTempo.MAX_TAPS) this.taps.shift();
  }

  get count(): number {
    return this.taps.length;
  }

  /** Beats a minute once there are enough taps, else null. */
  get bpm(): number | null {
    if (this.taps.length < TapTempo.MIN_TAPS) return null;
    const beat = this.beatSec();
    return beat ? Math.round((60 / beat) * 100) / 100 : null;
  }

  reset(): void {
    this.taps = [];
  }

  /** Seconds a beat: the slope of tap time against tap number. */
  private beatSec(): number | null {
    const n = this.taps.length;
    if (n < 2) return null;
    const first = this.taps[0]!;
    const meanX = (n - 1) / 2;
    let meanY = 0;
    for (const t of this.taps) meanY += t - first;
    meanY /= n;
    let sxy = 0;
    let sxx = 0;
    this.taps.forEach((t, i) => {
      sxy += (i - meanX) * (t - first - meanY);
      sxx += (i - meanX) ** 2;
    });
    const slope = sxy / sxx;
    return slope > 0 ? slope : null;
  }
}

/** How long a beat and a bar last in a fixed-tempo sync, and where bar 1 is (Setup's help). */
export interface BarTiming {
  /** Counted beats in a bar (4 in 4/4, 2 in 6/8). */
  beatsPerBar: number;
  beatSec: number;
  barSec: number;
  firstDownbeatSec: number;
}

export function barTiming(sync: SyncMap, beatsPerBar: number): BarTiming {
  const beatSec = 60 / sync.originalBpm;
  return {
    beatsPerBar,
    beatSec,
    barSec: beatsPerBar * beatSec,
    firstDownbeatSec: sync.firstDownbeatSec,
  };
}

/** Where played bar `n` (1-based) starts in the recording, in seconds. */
export const barStartSec = (timing: BarTiming, n: number): number =>
  timing.firstDownbeatSec + (n - 1) * timing.barSec;
