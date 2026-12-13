// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/urlSerialization.js @ 7931695 (GPL v2, © 2015 Lou Montulli,
// Mike Johnston; Groove Studio authors). Modified 2026-12-13 for Groove Mate: TypeScript;
// parsing only (Groove Mate never writes queries; Groove Studio records are kept verbatim).

import { DEFAULT_TEMPO, MAX_MEASURES, NUMBER_OF_CRASHES, NUMBER_OF_TOMS } from './constants.ts';
import { createGrooveData, type GrooveData } from './grooveData.ts';
import { calcNotesPerMeasure, parseTimeSigString } from './musicMath.ts';
import {
  getDefaultHHGroove,
  getDefaultKickGroove,
  getDefaultSnareGroove,
  getEmptyGroove,
  noteArraysFromUrlData,
} from './noteArrays.ts';

/**
 * The value of `name` in a query ("?A=1&B=2" or "A=1&B=2"), matched case-insensitively;
 * the first occurrence wins. `fallback` when absent.
 */
export function getQueryVariable<T>(name: string, fallback: T, query: string): string | T {
  const body = query.charAt(0) === '?' ? query.substring(1) : query;
  for (const pair of body.split('&')) {
    const [key, value] = pair.split('=');
    if (key!.toLowerCase() === name.toLowerCase()) return value as string;
  }
  return fallback;
}

/** Parse a Groove Scribe query into GrooveData. Throws on malformed %-escapes, as the original. */
export function grooveDataFromQuery(
  query: string,
  config: { debugMode?: boolean | number; grooveDBAuthoring?: boolean; viewMode?: boolean } = {},
): GrooveData {
  const gd = createGrooveData(config);
  const get = <T>(name: string, fallback: T) => getQueryVariable(name, fallback, query);
  const int = (value: unknown) => parseInt(value as string, 10);

  gd.debugMode = int(get('Debug', gd.debugMode));
  [gd.numBeats, gd.noteValue] = parseTimeSigString(get('TimeSig', '4/4'));
  gd.timeDivision = int(get('Div', 16));
  gd.notesPerMeasure = calcNotesPerMeasure(gd.timeDivision, gd.numBeats, gd.noteValue);
  gd.metronomeFrequency = int(get('MetronomeFreq', '0'));
  gd.numberOfMeasures = int(get('measures', 1));
  if (gd.numberOfMeasures < 1 || isNaN(gd.numberOfMeasures)) gd.numberOfMeasures = 1;
  else if (gd.numberOfMeasures > MAX_MEASURES) gd.numberOfMeasures = MAX_MEASURES;

  const n = gd.notesPerMeasure;
  const m = gd.numberOfMeasures;
  const lane = (name: string, fallback: () => string) =>
    noteArraysFromUrlData(name, get(name, false) || fallback(), n, m);

  const stickings = get('Stickings', false);
  gd.showStickings = Boolean(stickings);

  for (let i = 0; i < NUMBER_OF_TOMS; i++) {
    const name = `T${i + 1}`;
    if (get(name, false)) gd.showToms = true;
    gd.toms_array[i] = lane(name, () => getEmptyGroove(n, m));
  }
  gd.crashes_array = [];
  for (let i = 0; i < NUMBER_OF_CRASHES; i++) {
    gd.crashes_array[i] = lane(`C${i + 1}`, () => getEmptyGroove(n, m));
  }
  gd.sticking_array = lane('Stickings', () => getEmptyGroove(n, m));
  gd.hh_array = lane('H', () => getDefaultHHGroove(n, m));
  gd.snare_array = lane('S', () => getDefaultSnareGroove(n, gd.numBeats, m));
  gd.kick_array = lane('K', () => getDefaultKickGroove(n, gd.numBeats, m));

  const text = (name: string) => decodeURIComponent(get(name, '')).replace(/\+/g, ' ');
  gd.title = text('title');
  gd.author = text('author');
  gd.comments = text('comments');

  gd.tempo = int(get('tempo', DEFAULT_TEMPO));
  if (isNaN(gd.tempo) || gd.tempo < 20 || gd.tempo > 400) gd.tempo = DEFAULT_TEMPO;
  gd.swingPercent = int(get('swing', 0));
  if (isNaN(gd.swingPercent) || gd.swingPercent < 0 || gd.swingPercent > 100) gd.swingPercent = 0;
  return gd;
}
