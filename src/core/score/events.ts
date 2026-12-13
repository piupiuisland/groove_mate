// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/midiFile.js @ 7931695 (GPL v2, © 2015 Lou Montulli, Mike
// Johnston; Groove Studio authors), `MIDI_from_HH_Snare_Kick_Arrays` and
// `create_MIDIURLFromGrooveData`. Modified 2026-12-13 for Groove Mate: TypeScript; events
// instead of a MIDI file; exact ticks at PPQ 960 (the original's MIDI ticks round triplet
// slots to 10.666 and put a 1-tick spacer before the first measure); an open hi-hat carries
// the tick that chokes it instead of a note-off; the click is a list of its own.
//
// Which sample sounds, how loud, and when, for every note of a groove: what Groove Studio
// plays ("Custom" MIDI notes, not General MIDI).

import * as C from '../groove/constants.ts';
import type { GrooveData } from '../groove/grooveData.ts';
import { beatQuarters } from '../groove/grooveModel.ts';
import {
  isTripletDivisionFromNotesPerMeasure,
  scaleNoteArrayToFullSize,
} from '../groove/musicMath.ts';
import type { NoteToken } from '../groove/constants.ts';
import { PPQ } from './ticks.ts';

/** One hit: a MIDI note (Groove Studio's numbering, `constants.ts`) at a played tick. */
export interface DrumEvent {
  tick: number;
  note: number;
  velocity: number;
  /** Open hi-hat only: the next hi-hat or hi-hat foot stops it (a 200 ms fade, as MIDI.js). */
  chokeTick?: number;
}

export interface GrooveEvents {
  /** Drum hits in time order (same-tick hits in Groove Studio's order). */
  drums: DrumEvent[];
  /** Metronome clicks: 76 on the first beat of a measure, else 77. */
  clicks: DrumEvent[];
  /** Ticks per measure and the number of measures: the groove's length. */
  measureTicks: number;
  measures: number;
}

const HH: Record<string, [note: number, velocity: number]> = {
  [C.ABC_HH_NORMAL]: [C.MIDI_HIHAT_NORMAL, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_CLOSE]: [C.MIDI_HIHAT_NORMAL, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_ACCENT]: [C.MIDI_HIHAT_ACCENT, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_OPEN]: [C.MIDI_HIHAT_OPEN, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_RIDE]: [C.MIDI_HIHAT_RIDE, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_RIDE_BELL]: [C.MIDI_HIHAT_RIDE_BELL, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_COW_BELL]: [C.MIDI_HIHAT_COW_BELL, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_CRASH]: [C.MIDI_HIHAT_CRASH, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_STACKER]: [C.MIDI_HIHAT_STACKER, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_METRONOME_NORMAL]: [C.MIDI_HIHAT_METRONOME_NORMAL, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_HH_METRONOME_ACCENT]: [C.MIDI_HIHAT_METRONOME_ACCENT, C.MIDI_VELOCITY_NORMAL],
};

const SNARE: Record<string, [note: number, velocity: number]> = {
  [C.ABC_SN_NORMAL]: [C.MIDI_SNARE_NORMAL, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_SN_FLAM]: [C.MIDI_SNARE_FLAM, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_SN_DRAG]: [C.MIDI_SNARE_DRAG, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_SN_ACCENT]: [C.MIDI_SNARE_ACCENT, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_SN_GHOST]: [C.MIDI_SNARE_GHOST, C.MIDI_VELOCITY_GHOST],
  [C.ABC_SN_XSTICK]: [C.MIDI_SNARE_XSTICK, C.MIDI_VELOCITY_NORMAL],
  [C.ABC_SN_BUZZ]: [C.MIDI_SNARE_BUZZ, C.MIDI_VELOCITY_NORMAL],
};

/** Kick lane: [kick, hi-hat foot]. */
const KICK: Record<string, [kick: boolean, foot: boolean]> = {
  [C.ABC_KI_SPLASH]: [false, true],
  [C.ABC_KI_SANDK]: [true, true],
  [C.ABC_KI_NORMAL]: [true, false],
};

const TOM: Record<string, number> = {
  [C.ABC_T1_NORMAL]: C.MIDI_TOM1_NORMAL,
  [C.ABC_T2_NORMAL]: C.MIDI_TOM2_NORMAL,
  [C.ABC_T3_NORMAL]: C.MIDI_TOM3_NORMAL,
  [C.ABC_T4_NORMAL]: C.MIDI_TOM4_NORMAL,
  [C.ABC_CRASH_LEFT]: C.MIDI_CRASH_LEFT,
  [C.ABC_CRASH_RIGHT]: C.MIDI_CRASH_RIGHT,
};

/** Clicks with velocity 25 on the extra 16ths of a 16th-note metronome. */
const SOFT_CLICK = 25;

const lookup = <T>(table: Record<string, T>, token: NoteToken | undefined): T | undefined =>
  token === false || token === undefined ? undefined : table[token];

/**
 * The hits and clicks of a groove, measure by measure as Groove Studio plays it.
 * `metronomeFrequency` (0, 4, 8, 16) defaults to the groove's own; 0 gives no clicks.
 */
export function grooveEvents(
  gd: GrooveData,
  metronomeFrequency: number = gd.metronomeFrequency,
): GrooveEvents {
  const { numBeats: top, noteValue: bottom, numberOfMeasures: measures, notesPerMeasure } = gd;
  const full = (lane: NoteToken[], count: number) =>
    scaleNoteArrayToFullSize(lane, count, notesPerMeasure, top, bottom);
  const hh = full(gd.hh_array, measures);
  const snare = full(gd.snare_array, measures);
  const kick = full(gd.kick_array, measures);
  const slots = hh.length / measures;
  const triplets = isTripletDivisionFromNotesPerMeasure(slots, top, bottom);
  // A full-size slot is a 32nd note, or a 48th-note triplet.
  const slotTicks = triplets ? PPQ / 12 : PPQ / 8;
  const measureTicks = slots * slotTicks;

  let swing = gd.swingPercent / 100;
  if (!(swing >= 0 && swing <= 0.99)) swing = 0;
  // Swing lengthens the 1 and the & and shortens the e and the a, in groups of four
  // grid notes: the offset of each slot within its group, in slots.
  const scaler = slots / gd.timeDivision;
  const swingOffset: number[] = [];
  for (let i = 0, at = 0; i < slots; i++) {
    swingOffset.push(at - i);
    if (swing === 0) {
      at += 1;
      continue;
    }
    const val = i % (4 * scaler);
    const longer = val < scaler || (val >= scaler * 2 && val < scaler * 3);
    at += longer ? 1 + swing : 1 - swing;
  }
  const slotTick = (m: number, i: number) =>
    m * measureTicks + (i + (swingOffset[i] ?? 0)) * slotTicks;

  const beat = beatQuarters(gd);
  const quarter = triplets ? 12 : 8;
  const eighth = triplets ? 6 : 4;
  const sixteenth = 2;
  const accentEvery = quarter * top * (4 / bottom);

  const drums: DrumEvent[] = [];
  const clicks: DrumEvent[] = [];
  let openHh: DrumEvent | null = null;
  const choke = (tick: number) => {
    if (openHh) openHh.chokeTick = tick;
    openHh = null;
  };

  for (let m = 0; m < measures; m++) {
    // Toms, then the crash lanes the groove uses, a measure at a time (as the original).
    const extra: NoteToken[][] = gd.toms_array.map((lane) =>
      full(lane.slice(notesPerMeasure * m, notesPerMeasure * (m + 1)), 1),
    );
    for (const crash of gd.crashes_array ?? []) {
      if (!crash.some(Boolean)) continue;
      extra.push(full(crash.slice(notesPerMeasure * m, notesPerMeasure * (m + 1)), 1));
    }

    for (let i = 0; i < slots; i++) {
      const tick = slotTick(m, i);
      const at = m * slots + i;

      if (metronomeFrequency > 0) {
        let note = 0;
        let velocity = C.MIDI_VELOCITY_ACCENT;
        if (i === 0 || i % accentEvery === 0) note = C.MIDI_METRONOME_1;
        else if (i % (quarter * (beat || 1)) === 0) note = C.MIDI_METRONOME_NORMAL;
        if (!note && metronomeFrequency == 8 && i % eighth === 0) {
          note = C.MIDI_METRONOME_NORMAL;
        } else if (!note && metronomeFrequency == 16 && i % sixteenth === 0) {
          note = C.MIDI_METRONOME_NORMAL;
          velocity = SOFT_CLICK;
        }
        if (note) clicks.push({ tick, note, velocity });
      }

      const hit = lookup(HH, hh[at]);
      if (hit) {
        choke(tick);
        const event: DrumEvent = { tick, note: hit[0], velocity: hit[1] };
        drums.push(event);
        if (hh[at] === C.ABC_HH_OPEN) openHh = event;
      }
      const sn = lookup(SNARE, snare[at]);
      if (sn) drums.push({ tick, note: sn[0], velocity: sn[1] });
      const [kickNote, foot] = lookup(KICK, kick[at]) ?? [false, false];
      if (kickNote) {
        drums.push({ tick, note: C.MIDI_KICK_NORMAL, velocity: C.MIDI_VELOCITY_NORMAL });
      }
      if (foot) {
        choke(tick);
        drums.push({ tick, note: C.MIDI_HIHAT_FOOT, velocity: C.MIDI_VELOCITY_NORMAL });
      }
      for (const lane of extra) {
        const note = lookup(TOM, lane[i]);
        if (note) drums.push({ tick, note, velocity: C.MIDI_VELOCITY_NORMAL });
      }
    }
  }
  return { drums, clicks, measureTicks, measures };
}
