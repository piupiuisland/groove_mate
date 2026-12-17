// SPDX-License-Identifier: GPL-2.0-only
/**
 * The speed trainer (PLAN Phase 6): a loop starts slow and goes up a step after every few
 * passes, until it reaches the speed aimed at, and stays there. Speeds as playback rates.
 */

export interface TrainerSettings {
  startRate: number;
  /** Added after every `everyPasses` passes (0.01 = 1%). */
  step: number;
  everyPasses: number;
  targetRate: number;
}

/**
 * What the UI offers: 50–150% (above 100% with a recording: drums and click only), steps of
 * 1–20%, every 1–10 passes.
 */
export const TRAINER_LIMITS = {
  rate: [0.5, 1.5],
  step: [0.01, 0.2],
  everyPasses: [1, 10],
} as const;

const round = (rate: number) => Math.round(rate * 100) / 100;
const clamp = (v: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, v));

/** Settings brought into range; a target below the start is the start (no ramp). */
export function cleanTrainer(t: TrainerSettings): TrainerSettings {
  const startRate = round(clamp(t.startRate, TRAINER_LIMITS.rate));
  return {
    startRate,
    step: round(clamp(t.step, TRAINER_LIMITS.step)),
    everyPasses: Math.round(clamp(t.everyPasses, TRAINER_LIMITS.everyPasses)),
    targetRate: Math.max(startRate, round(clamp(t.targetRate, TRAINER_LIMITS.rate))),
  };
}

/**
 * After a pass at `rate` (`passes` passes at it so far, this one included): the speed of the
 * next pass, and how many passes it has had (0 when it changes).
 */
export function afterPass(
  trainer: TrainerSettings,
  rate: number,
  passes: number,
): { rate: number; passes: number } {
  if (passes < trainer.everyPasses || rate >= trainer.targetRate) return { rate, passes };
  return { rate: round(Math.min(trainer.targetRate, rate + trainer.step)), passes: 0 };
}

export function defaultTrainer(): TrainerSettings {
  return { startRate: 0.7, step: 0.05, everyPasses: 2, targetRate: 1 };
}
