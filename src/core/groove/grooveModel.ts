// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/studio/grooveModel.js @ 7931695 (GPL v2, Groove Studio
// authors). Modified 2026-12-13 for Groove Mate: TypeScript; only the reading side
// (no editing operations, no query writing).

import type { NoteToken } from './constants.ts';
import type { GrooveData } from './grooveData.ts';
import { isTripletDivision } from './musicMath.ts';
import { grooveDataFromQuery } from './urlSerialization.ts';

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 240;

/** Parse a block or groove query as Groove Studio does. Throws if it can't be decoded. */
export function parseGroove(query: string): GrooveData {
  const gd = grooveDataFromQuery(query);
  gd.viewMode = false; // Groove Scribe's Mode=view; studio links stay editable
  gd.debugMode = false;
  gd.showToms = hasTomNotes(gd);
  return gd;
}

export function totalNotes(gd: GrooveData): number {
  return gd.notesPerMeasure * gd.numberOfMeasures;
}

/** The groove's crash lanes, added (empty) when it has none. */
export function crashLanes(gd: GrooveData): NoteToken[][] {
  if (!gd.crashes_array) {
    gd.crashes_array = [0, 1].map(() => new Array<NoteToken>(totalNotes(gd)).fill(false));
  }
  return gd.crashes_array;
}

const hasNotes = (lane: NoteToken[]) => lane.some(Boolean);

/** Whether any tom or crash lane has a note (Groove Studio then shows the full kit). */
export function hasTomNotes(gd: GrooveData): boolean {
  return gd.toms_array.some(hasNotes) || crashLanes(gd).some(hasNotes);
}

// Compound meters (6/8, 9/8, 12/8) are counted in dotted quarters: 6/8 has 2 beats.
// Queries keep BPM in quarter notes, so ♩. = 60 is stored as Tempo=90.

export function isCompoundMeter(top: number, bottom: number): boolean {
  return bottom === 8 && top % 3 === 0 && top > 3;
}

/** Quarter notes per counted beat: 1.5 in a compound meter, else 1. */
export function beatQuarters(gd: Pick<GrooveData, 'numBeats' | 'noteValue'>): number {
  return isCompoundMeter(gd.numBeats, gd.noteValue) ? 1.5 : 1;
}

/** Counted beats per measure: 2 in 6/8, 3 in 9/8, 4 in 12/8, else the top number. */
export function mainBeats(gd: Pick<GrooveData, 'numBeats' | 'noteValue'>): number {
  return isCompoundMeter(gd.numBeats, gd.noteValue) ? gd.numBeats / 3 : gd.numBeats;
}

/** Beats under one beam: two in 2/4 and 4/4 (1+2, 3+4), else one. */
export function beamBeats(gd: Pick<GrooveData, 'numBeats' | 'noteValue' | 'timeDivision'>): number {
  return gd.noteValue === 4 && gd.numBeats % 2 === 0 && !isTripletDivision(gd.timeDivision) ? 2 : 1;
}

/** The tempo as counted: beats (dotted quarters in 6/8) per minute. */
export function grooveBpm(gd: GrooveData): number {
  return Math.round(gd.tempo / beatQuarters(gd));
}

/** Set the tempo in counted beats per minute (clamped to 30–240); returns it. */
export function setTempo(gd: GrooveData, bpm: number): number {
  const n = Math.round(Number(bpm));
  if (Number.isNaN(n)) return grooveBpm(gd);
  const value = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, n));
  gd.tempo = Math.round(value * beatQuarters(gd));
  return value;
}

/**
 * The grooves one after another as one groove (same meter and grid assumed); its other
 * settings come from the first. The inputs are not modified, apart from crash lanes
 * being added where missing.
 */
export function concatGrooves(grooves: GrooveData[]): GrooveData {
  const first = grooves[0]!;
  const join = (pick: (gd: GrooveData) => NoteToken[]) => grooves.flatMap(pick);
  return {
    ...first,
    numberOfMeasures: grooves.reduce((sum, gd) => sum + gd.numberOfMeasures, 0),
    hh_array: join((gd) => gd.hh_array),
    snare_array: join((gd) => gd.snare_array),
    kick_array: join((gd) => gd.kick_array),
    sticking_array: join((gd) => gd.sticking_array),
    toms_array: first.toms_array.map((_, t) => join((gd) => gd.toms_array[t]!)),
    crashes_array: [0, 1].map((c) => join((gd) => crashLanes(gd)[c]!)),
    showToms: grooves.some((gd) => gd.showToms),
  };
}

/** "1/16", or "1/16 trip" for a triplet grid (12, 24, 48). */
export function divisionLabel(division: number): string {
  if (isTripletDivision(division)) return `1/${(division / 3) * 2} trip`;
  return `1/${division}`;
}
