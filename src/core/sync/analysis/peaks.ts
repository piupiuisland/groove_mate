// SPDX-License-Identifier: GPL-2.0-only
/**
 * Waveform peaks (DATA_FORMAT §5 `peaks`): for blocks of samples, the lowest and highest
 * value over all channels, as int8 (−127..127), at several block sizes so any zoom draws
 * from a level with about one block per pixel. Computed once per recording, in a worker.
 */

export interface Peaks {
  recordingId: string;
  version: 1;
  /** Block size of each level, smallest first. */
  samplesPerPeak: number[];
  /** Per level: interleaved [min, max] int8 pairs, one pair per block. */
  levels: ArrayBuffer[];
}

/** Block sizes: 256 samples (≈ 5 ms at 48 kHz) up to 16384 (≈ 0.34 s). */
export const PEAK_LEVELS = [256, 1024, 4096, 16384];

const toInt8 = (v: number) => Math.max(-127, Math.min(127, Math.round(v * 127)));

export function computePeaks(recordingId: string, channels: Float32Array[]): Peaks {
  const length = Math.max(0, ...channels.map((c) => c.length));
  // The finest level from the samples; every coarser one from the level below.
  const [finest, ...coarser] = PEAK_LEVELS as [number, ...number[]];
  const blocks = Math.ceil(length / finest);
  const first = new Int8Array(blocks * 2);
  for (let b = 0; b < blocks; b++) {
    let min = 0;
    let max = 0;
    const end = Math.min(length, (b + 1) * finest);
    for (const channel of channels) {
      for (let i = b * finest; i < end; i++) {
        const v = channel[i]!;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    first[2 * b] = toInt8(min);
    first[2 * b + 1] = toInt8(max);
  }
  const levels = [first];
  let size = finest;
  for (const next of coarser) {
    const factor = next / size;
    const below = levels.at(-1)!;
    const count = Math.ceil(below.length / 2 / factor);
    const level = new Int8Array(count * 2);
    for (let b = 0; b < count; b++) {
      let min = 0;
      let max = 0;
      for (let k = b * factor; k < Math.min((b + 1) * factor, below.length / 2); k++) {
        min = Math.min(min, below[2 * k]!);
        max = Math.max(max, below[2 * k + 1]!);
      }
      level[2 * b] = min;
      level[2 * b + 1] = max;
    }
    levels.push(level);
    size = next;
  }
  return {
    recordingId,
    version: 1,
    samplesPerPeak: [...PEAK_LEVELS],
    levels: levels.map((l) => l.buffer as ArrayBuffer),
  };
}

/** The level with blocks no larger than `samplesPerPixel` (or the finest). */
export function levelFor(peaks: Peaks, samplesPerPixel: number): number {
  let best = 0;
  peaks.samplesPerPeak.forEach((size, i) => {
    if (size <= samplesPerPixel) best = i;
  });
  return best;
}
