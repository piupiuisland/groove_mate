// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/grooveData.js @ 7931695 (GPL v2, © 2015 Lou Montulli,
// Mike Johnston; Groove Studio authors). Modified 2026-12-13 for Groove Mate: TypeScript.
//
// GrooveData: one groove as Groove Scribe holds it. Produced by parsing a query,
// consumed by the notation (ABC) and sound (drum events) generators.

import { DEFAULT_TEMPO, type NoteToken } from './constants.ts';

export interface GrooveData {
  /** Slots per measure at the grid. */
  notesPerMeasure: number;
  /** Grid: 4, 8, 16, 32, or the triplet grids 12, 24, 48. */
  timeDivision: number;
  numberOfMeasures: number;
  /** Time signature top. */
  numBeats: number;
  /** Time signature bottom. */
  noteValue: number;
  sticking_array: NoteToken[];
  hh_array: NoteToken[];
  snare_array: NoteToken[];
  kick_array: NoteToken[];
  /** T1–T4. */
  toms_array: NoteToken[][];
  /** C1, C2 (left and right crash). */
  crashes_array?: NoteToken[][];
  showToms: boolean;
  showStickings: boolean;
  title: string;
  author: string;
  comments: string;
  showLegend: boolean;
  /** 0–100. */
  swingPercent: number;
  /** Quarter notes per minute. */
  tempo: number;
  kickStemsUp: boolean;
  /** Metronome subdivision: 0 (off), 4, 8 or 16. */
  metronomeFrequency: number;
  /** The quarter-note click falls every this many quarters (1.5 in compound meters). */
  metronomeBeatQuarters?: number;
  debugMode: boolean | number;
  grooveDBAuthoring: boolean;
  viewMode: boolean;
}

const emptyLane = (): NoteToken[] => new Array<NoteToken>(32).fill(false);

export function createGrooveData(
  config: { debugMode?: boolean | number; grooveDBAuthoring?: boolean; viewMode?: boolean } = {},
): GrooveData {
  return {
    notesPerMeasure: 16,
    timeDivision: 16,
    numberOfMeasures: 1,
    numBeats: 4,
    noteValue: 4,
    sticking_array: emptyLane(),
    hh_array: emptyLane(),
    snare_array: emptyLane(),
    kick_array: emptyLane(),
    toms_array: [emptyLane(), emptyLane(), emptyLane(), emptyLane()],
    crashes_array: [emptyLane(), emptyLane()],
    showToms: false,
    showStickings: false,
    title: '',
    author: '',
    comments: '',
    showLegend: false,
    swingPercent: 0,
    tempo: DEFAULT_TEMPO,
    kickStemsUp: true,
    metronomeFrequency: 0,
    debugMode: config.debugMode ?? false,
    grooveDBAuthoring: config.grooveDBAuthoring ?? false,
    viewMode: config.viewMode ?? true,
  };
}
