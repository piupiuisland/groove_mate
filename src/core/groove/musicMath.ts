// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/musicMath.js @ 7931695 (GPL v2, © 2015 Lou Montulli,
// Mike Johnston; Groove Studio authors). Modified 2026-12-13 for Groove Mate: TypeScript,
// camelCase names; behaviour unchanged (golden tests against the original).
//
// Time-signature and note-division math.

import type { NoteToken } from './constants.ts';

/** "6/8" → [6, 8]. Invalid parts fall back as Groove Scribe does (top 4, bottom 4). */
export function parseTimeSigString(timeSig: string): [number, number] {
  const parts = timeSig.split('/');
  if (parts.length !== 2) return [4, 4];
  let top = parseInt(parts[0]!, 10);
  let bottom = parseInt(parts[1]!, 10);
  if (top < 1 || top > 32) top = 4;
  // only 2, 4, 8 or 16 are valid
  if (bottom !== 2 && bottom !== 4 && bottom !== 8 && bottom !== 16) bottom = 4;
  return [top, bottom];
}

export function calcNotesPerMeasure(division: number, top: number, bottom: number): number {
  return (division / bottom) * top;
}

/** 12, 24 and 48 are 8th, 16th and 32nd triplet grids. */
export function isTripletDivision(division: number): boolean {
  return division % 12 === 0;
}

export function isTripletDivisionFromNotesPerMeasure(
  notesPerMeasure: number,
  top: number,
  bottom: number,
): boolean {
  return isTripletDivision((notesPerMeasure / top) * bottom);
}

/** Slots per beamed group. */
export function noteGroupingSize(notesPerMeasure: number, top: number, bottom: number): number {
  if (isTripletDivisionFromNotesPerMeasure(notesPerMeasure, top, bottom)) {
    return notesPerMeasure / (top * (4 / bottom));
  }
  if (top === 3) return notesPerMeasure / 3; // 3/4, 3/8, 3/16
  if (top % 6 === 0 && bottom % 8 === 0) return notesPerMeasure / ((2 * top) / 6); // 6/8, 12/8
  return (notesPerMeasure / top) * (bottom / 4);
}

/** A full-size measure: 32nd notes (48 slots per whole note for triplets). */
export function notesPerMeasureInFullSizeArray(
  isTriplet: boolean,
  top: number,
  bottom: number,
): number {
  return isTriplet ? 48 * (top / bottom) : 32 * (top / bottom);
}

export function getNoteScaler(notesPerMeasure: number, top: number, bottom: number): number {
  if (!top || top < 1 || top > 36) return 1;
  const triplet = isTripletDivisionFromNotesPerMeasure(notesPerMeasure, top, bottom);
  return Math.ceil(notesPerMeasureInFullSizeArray(triplet, top, bottom) / notesPerMeasure);
}

/** Spread a lane out to full size (rests between its notes). */
export function scaleNoteArrayToFullSize(
  noteArray: NoteToken[],
  numMeasures: number,
  notesPerMeasure: number,
  top: number,
  bottom: number,
): NoteToken[] {
  const scaler = getNoteScaler(notesPerMeasure, top, bottom);
  if (scaler === 1) return noteArray;
  // Loops, not new Array(n): a NaN or fractional size must behave as in Groove Studio.
  const out: NoteToken[] = [];
  for (let i = 0; i < numMeasures * notesPerMeasure * scaler; i++) out[i] = false;
  for (let i = 0; i < numMeasures * notesPerMeasure; i++)
    out[i * scaler] = noteArray[i] as NoteToken;
  return out;
}
