// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/noteArrays.js @ 7931695 (GPL v2, © 2015 Lou Montulli,
// Mike Johnston; Groove Studio authors). Modified 2026-12-13 for Groove Mate: TypeScript;
// only the reading side (tab string → note lane) and the default grooves. An unknown
// character becomes a rest, as in the original; Groove Mate's import check reports it.

import {
  ABC_CRASH_LEFT,
  ABC_CRASH_RIGHT,
  ABC_HH_ACCENT,
  ABC_HH_CLOSE,
  ABC_HH_COW_BELL,
  ABC_HH_CRASH,
  ABC_HH_METRONOME_ACCENT,
  ABC_HH_METRONOME_NORMAL,
  ABC_HH_NORMAL,
  ABC_HH_OPEN,
  ABC_HH_RIDE,
  ABC_HH_RIDE_BELL,
  ABC_HH_STACKER,
  ABC_KI_NORMAL,
  ABC_KI_SANDK,
  ABC_KI_SPLASH,
  ABC_SN_ACCENT,
  ABC_SN_BUZZ,
  ABC_SN_DRAG,
  ABC_SN_FLAM,
  ABC_SN_GHOST,
  ABC_SN_NORMAL,
  ABC_SN_XSTICK,
  ABC_STICK_BOTH,
  ABC_STICK_COUNT,
  ABC_STICK_L,
  ABC_STICK_R,
  ABC_T1_NORMAL,
  ABC_T2_NORMAL,
  ABC_T3_NORMAL,
  ABC_T4_NORMAL,
  type NoteToken,
} from './constants.ts';

/** A lane name in a query: H, S, K, T1–T4, C1, C2, Stickings (B is an old kick alias). */
export type LaneName = string;

/** The ABC token for one tab character in a lane, or false (rest or unknown). */
export function tablatureToAbc(lane: LaneName, char: string): NoteToken {
  switch (char) {
    case 'b':
    case 'B':
      if (lane === 'Stickings') return ABC_STICK_BOTH;
      if (lane === 'H') return ABC_HH_RIDE_BELL;
      if (lane === 'S') return ABC_SN_BUZZ;
      break;
    case 'c':
      if (lane === 'Stickings') return ABC_STICK_COUNT;
      if (lane === 'H') return ABC_HH_CRASH;
      break;
    case 'd':
      if (lane === 'S') return ABC_SN_DRAG;
      break;
    case 'f':
      if (lane === 'S') return ABC_SN_FLAM;
      break;
    case 'g':
      if (lane === 'S') return ABC_SN_GHOST;
      break;
    case 'l':
    case 'L':
      if (lane === 'Stickings') return ABC_STICK_L;
      break;
    case 'm':
      if (lane === 'H') return ABC_HH_COW_BELL;
      break;
    case 'n':
      if (lane === 'H') return ABC_HH_METRONOME_NORMAL;
      break;
    case 'N':
      if (lane === 'H') return ABC_HH_METRONOME_ACCENT;
      break;
    case 'O':
      if (lane === 'S') return ABC_SN_ACCENT;
      break;
    case 'o':
      switch (lane) {
        case 'H':
          return ABC_HH_OPEN;
        case 'S':
          return ABC_SN_NORMAL;
        case 'K':
        case 'B':
          return ABC_KI_NORMAL;
        case 'T1':
          return ABC_T1_NORMAL;
        case 'T2':
          return ABC_T2_NORMAL;
        case 'T3':
          return ABC_T3_NORMAL;
        case 'T4':
          return ABC_T4_NORMAL;
      }
      break;
    case 'r':
    case 'R':
      if (lane === 'H') return ABC_HH_RIDE;
      if (lane === 'Stickings') return ABC_STICK_R;
      break;
    case 's':
      if (lane === 'H') return ABC_HH_STACKER;
      break;
    case 'x':
      switch (lane) {
        case 'S':
          return ABC_SN_XSTICK;
        case 'K':
        case 'B':
          return ABC_KI_SPLASH;
        case 'H':
          return ABC_HH_NORMAL;
        case 'T1':
          return ABC_T1_NORMAL;
        case 'T4':
          return ABC_T4_NORMAL;
        case 'C1':
          return ABC_CRASH_LEFT;
        case 'C2':
          return ABC_CRASH_RIGHT;
      }
      break;
    case 'X':
      if (lane === 'K') return ABC_KI_SANDK;
      if (lane === 'H') return ABC_HH_ACCENT;
      break;
    case '+':
      if (lane === 'H') return ABC_HH_CLOSE;
      break;
    case '-':
      return false;
  }
  return false; // unknown for this lane
}

/** Whether `char` means something in `lane` ('-' included). */
export function isKnownTabChar(lane: LaneName, char: string): boolean {
  return char === '-' || tablatureToAbc(lane, char) !== false;
}

/** Characters Groove Scribe ignores in a lane: | : ! ( ) [ ]. */
export const IGNORED_TAB_CHARS = /:|!|\)|\(|\[|\]|\|/g;

/**
 * A tab line ("|x-x-|x-x-|") as a note lane of notesPerMeasure × numberOfMeasures
 * slots. Bar lines are ignored. A line 2× (or more) too long or short is squeezed or
 * stretched to fit; a smaller difference is read as is (missing steps are rests, extra
 * steps are cut off), as Groove Scribe does.
 */
export function noteArraysFromUrlData(
  lane: LaneName,
  noteString: string,
  notesPerMeasure: number,
  numberOfMeasures: number,
): NoteToken[] {
  const decoded = decodeURIComponent(noteString);
  const size = notesPerMeasure * numberOfMeasures;
  const notes = decoded.replace(IGNORED_TAB_CHARS, '');
  let stringScaler = 1;
  let displayScaler = 1;
  if (notes.length > size && notes.length / size >= 2) {
    stringScaler = Math.ceil(notes.length / size); // a 16th line on an 8th grid: scale down
  } else if (notes.length < size && size / notes.length >= 2) {
    displayScaler = Math.ceil(size / notes.length); // an 8th line on a 16th grid: scale up
  }
  // Loops, not Array(size) / repeat(): sizes can be NaN or fractional (odd meters), and
  // these must behave exactly as Groove Scribe's loops do.
  const out: NoteToken[] = [];
  for (let i = 0; i < size; i++) out[i] = false;
  for (let j = 0, k = 0; j < notes.length && k < size; j += stringScaler, k += displayScaler) {
    out[k] = tablatureToAbc(lane, notes[j]!);
  }
  return out;
}

/** `char` once per slot (a loop, so NaN and fractional counts behave as in Groove Scribe). */
function slots(count: number, char: (i: number) => string): string {
  let out = '';
  for (let i = 0; i < count; i++) out += char(i);
  return out;
}

const measuresOfTab = (measure: string, numMeasures: number) =>
  slots(numMeasures, () => measure) + '|';

export function getEmptyGroove(notesPerMeasure: number, numMeasures: number): string {
  return measuresOfTab('|' + slots(notesPerMeasure, () => '-'), numMeasures);
}

/** The pattern Groove Scribe fills in for a missing H lane: hi-hat on every slot. */
export function getDefaultHHGroove(notesPerMeasure: number, numMeasures: number): string {
  const slot = notesPerMeasure === 48 ? '-' : 'x';
  return measuresOfTab('|' + slots(notesPerMeasure, () => slot), numMeasures);
}

/** Missing S lane: accents on beats 2 and 4 (the odd beat groups). */
export function getDefaultSnareGroove(
  notesPerMeasure: number,
  top: number,
  numMeasures: number,
): string {
  return defaultBeats(notesPerMeasure, top, numMeasures, 'O', (group) => group % 2 !== 0);
}

/** Missing K lane: kick on beats 1 and 3 (the even beat groups). */
export function getDefaultKickGroove(
  notesPerMeasure: number,
  top: number,
  numMeasures: number,
): string {
  return defaultBeats(notesPerMeasure, top, numMeasures, 'o', (group) => group % 2 === 0);
}

function defaultBeats(
  notesPerMeasure: number,
  top: number,
  numMeasures: number,
  char: string,
  on: (group: number) => boolean,
): string {
  const perGroup = notesPerMeasure / top;
  const measure =
    '|' + slots(notesPerMeasure, (i) => (i % perGroup === 0 && on(i / perGroup) ? char : '-'));
  return measuresOfTab(measure, numMeasures);
}
