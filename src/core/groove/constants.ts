// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/constants.js @ 7931695 (GPL v2, © 2015 Lou Montulli,
// Mike Johnston; Groove Studio authors). Modified 2026-12-13 for Groove Mate: TypeScript;
// the editor's grid colours are left out.
//
// Drum-notation and MIDI constants. A note lane slot holds one of the ABC tokens
// below, or `false` for a rest.

/** One slot of a note lane: an ABC token, or false for a rest. */
export type NoteToken = string | false;

export const MAX_MEASURES = 10;
export const DEFAULT_TEMPO = 80;

export const ABC_STICK_R = '"R"x';
export const ABC_STICK_L = '"L"x';
export const ABC_STICK_BOTH = '"R/L"x';
export const ABC_STICK_COUNT = '"count"x';
export const ABC_STICK_OFF = '""x';
export const ABC_HH_RIDE = "^A'";
export const ABC_HH_RIDE_BELL = "^B'";
export const ABC_HH_COW_BELL = "^D'";
export const ABC_HH_CRASH = "^c'";
export const ABC_HH_STACKER = "^d'";
export const ABC_HH_METRONOME_NORMAL = "^e'";
export const ABC_HH_METRONOME_ACCENT = "^f'";
export const ABC_HH_OPEN = '!open!^g';
export const ABC_HH_CLOSE = '!plus!^g';
export const ABC_HH_ACCENT = '!accent!^g';
export const ABC_HH_NORMAL = '^g';
export const ABC_SN_GHOST = '!(.!!).!c';
export const ABC_SN_ACCENT = '!accent!c';
export const ABC_SN_NORMAL = 'c';
export const ABC_SN_XSTICK = '^c';
export const ABC_SN_BUZZ = '!///!c';
export const ABC_SN_FLAM = '!accent!{/c}c';
export const ABC_SN_DRAG = '{/cc}c';
export const ABC_KI_SANDK = '[F^d,]'; // kick & splash
export const ABC_KI_SPLASH = '^d,'; // splash only
export const ABC_KI_NORMAL = 'F';
export const ABC_T1_NORMAL = 'e';
export const ABC_T2_NORMAL = 'd';
export const ABC_T3_NORMAL = 'B';
export const ABC_T4_NORMAL = 'A';
export const NUMBER_OF_TOMS = 4;
// Left / right crash: their own lanes (URL C1 / C2), so a crash can sound with the hi-hat.
export const ABC_CRASH_LEFT = "^a'";
export const ABC_CRASH_RIGHT = "^b'";
export const NUMBER_OF_CRASHES = 2;
export const ABC_OFF = false;

export const MIDI_VELOCITY_NORMAL = 85;
export const MIDI_VELOCITY_ACCENT = 120;
export const MIDI_VELOCITY_GHOST = 50;
export const MIDI_METRONOME_1 = 76;
export const MIDI_METRONOME_NORMAL = 77;
export const MIDI_HIHAT_NORMAL = 42;
export const MIDI_HIHAT_OPEN = 46;
export const MIDI_HIHAT_ACCENT = 108;
export const MIDI_HIHAT_CRASH = 49;
export const MIDI_HIHAT_STACKER = 52;
export const MIDI_HIHAT_METRONOME_NORMAL = 77;
export const MIDI_HIHAT_METRONOME_ACCENT = 76;
export const MIDI_HIHAT_RIDE = 51;
export const MIDI_HIHAT_RIDE_BELL = 53;
export const MIDI_HIHAT_COW_BELL = 105;
export const MIDI_HIHAT_FOOT = 44;
export const MIDI_SNARE_NORMAL = 38;
export const MIDI_SNARE_ACCENT = 22;
export const MIDI_SNARE_GHOST = 21;
export const MIDI_SNARE_XSTICK = 37;
export const MIDI_SNARE_BUZZ = 104;
export const MIDI_SNARE_FLAM = 107;
export const MIDI_SNARE_DRAG = 103;
export const MIDI_KICK_NORMAL = 35;
export const MIDI_TOM1_NORMAL = 48;
export const MIDI_TOM2_NORMAL = 47;
export const MIDI_TOM3_NORMAL = 45;
export const MIDI_TOM4_NORMAL = 43;
export const MIDI_CRASH_LEFT = 57;
export const MIDI_CRASH_RIGHT = 55;
