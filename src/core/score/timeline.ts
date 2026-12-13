// SPDX-License-Identifier: GPL-2.0-only
/**
 * The score as played (ARCHITECTURE §4): played measures, their ticks, the tempo, and every
 * drum hit and click. A song has one meter, grid and tempo (Groove Studio), so a played
 * measure is `measureTicks` long throughout.
 */
import { beatQuarters } from '../groove/grooveModel.ts';
import { playedGroove } from '../groove/song.ts';
import type { Arrangement } from './arrangement.ts';
import { grooveEvents, type DrumEvent } from './events.ts';
import { buildSequence, type PlayedMeasure } from './sequence.ts';
import { PPQ } from './ticks.ts';

export interface ScoreTimeline {
  /** Quarter notes a minute (Groove Studio's song tempo counts dotted quarters in 6/8). */
  quarterBpm: number;
  measureTicks: number;
  /** Ticks per counted beat: a quarter, or a dotted quarter in compound meters. */
  beatTicks: number;
  played: PlayedMeasure[];
  totalTicks: number;
  drums: DrumEvent[];
  /**
   * A click on every counted beat, 76 on the first of each measure. Always on beats, whatever
   * the groove's own metronome setting (Groove Studio's 8th/16th clicks): a practice click
   * that the mixer mutes, rather than part of the score.
   */
  clicks: DrumEvent[];
}

export function scoreTimeline(arrangement: Arrangement): ScoreTimeline {
  const gd = playedGroove(arrangement);
  const events = grooveEvents(gd, 4);
  const { played } = buildSequence(arrangement);
  const byTick = (a: DrumEvent, b: DrumEvent) => a.tick - b.tick;
  return {
    quarterBpm: gd.tempo,
    measureTicks: events.measureTicks,
    beatTicks: PPQ * beatQuarters(gd),
    played,
    totalTicks: events.measures * events.measureTicks,
    // Odd swing settings can put a note a little past its bar line: keep time order.
    drums: [...events.drums].sort(byTick),
    clicks: events.clicks,
  };
}

/** The played measure at a tick (clamped to the song). */
export function playedMeasureAt(timeline: ScoreTimeline, tick: number): number {
  const index = Math.floor(tick / timeline.measureTicks);
  return Math.max(0, Math.min(timeline.played.length - 1, index));
}
