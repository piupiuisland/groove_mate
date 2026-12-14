// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/abcNotation.js, js/noteArrays.js (sticking counts) and
// js/studio/song.js + songSheet.js (songAbc, songSvg) @ 2791d00 (GPL v2, © 2015 Lou Montulli,
// Mike Johnston; Groove Studio authors). Modified 2026-12-14 for Groove Mate: TypeScript; no
// GrooveUtils instance (the SVG id index is an option); the highlighting map is left out
// (noteMap.ts maps notes from abc2svg's own model); the sticking lane is copied before its
// counts are written in, instead of being changed in place; adds the unrolled sheet.
//
// The output must stay byte-identical to Groove Studio's (tests/unit/abc.test.ts), so the
// code keeps the original's quirks: a slot past the end of a lane counts as a note when
// looking for rests, triplet bars may end early in odd meters, and so on.

import { NUMBER_OF_TOMS, type NoteToken } from '../groove/constants.ts';
import type { GrooveData } from '../groove/grooveData.ts';
import { beamBeats, isCompoundMeter } from '../groove/grooveModel.ts';
import {
  calcNotesPerMeasure,
  isTripletDivision,
  isTripletDivisionFromNotesPerMeasure,
  notesPerMeasureInFullSizeArray,
  scaleNoteArrayToFullSize,
} from '../groove/musicMath.ts';
import { ABC_STICK_COUNT } from '../groove/constants.ts';
import { partMeasures, writtenGroove, type Song, type SongPart } from '../groove/song.ts';

type Lane = NoteToken[];

// ------------------------------------------------------------------ notes and rests

interface NoteStrings {
  notes1: string;
  notes2: string;
  notes3: string;
}

function moveModifierOutOfGroup(strings: NoteStrings, modifier: string): string {
  let found = false;
  if (strings.notes1.lastIndexOf(modifier) > -1) {
    found = true;
    strings.notes1 = strings.notes1.replace(modifier, '');
  }
  if (strings.notes2.lastIndexOf(modifier) > -1) {
    found = true;
    strings.notes2 = strings.notes2.replace(modifier, '');
  }
  if (strings.notes3.lastIndexOf(modifier) > -1) {
    found = true;
    strings.notes3 = strings.notes3.replace(modifier, '');
  }
  return found ? modifier : '';
}

/** Every lane holds `value` (or nothing) at `index`. */
function allLanesAre(lanes: Lane[], index: number, value: NoteToken): boolean {
  for (const lane of lanes) {
    if (lane[index] !== undefined && lane[index] !== value) return false;
  }
  return true;
}

/**
 * "x[F^d,]8y" → "x[F8^d,8]y": the length after a bracketed chord, written after each of its
 * notes (a note ends where the next accidental or letter starts, or at the bracket).
 */
function lengthOnEveryChordNote(notes: string): string {
  const open = notes.indexOf('[');
  const close = notes.indexOf(']', open);
  if (open < 0 || close < 0) return notes;
  let end = close + 1;
  while (end < notes.length && notes[end]! >= '0' && notes[end]! <= '9') end++;
  const length = notes.slice(close + 1, end);
  if (!length) return notes;
  let inner = '';
  for (let c = open + 1; c < close; c++) {
    const startsNote = '_^=ABCDEFGabcdefg'.includes(notes[c]!);
    const afterNote = inner !== '' && !'_^='.includes(inner[inner.length - 1]!);
    if (startsNote && afterNote && c > open + 1) inner += length;
    inner += notes[c];
  }
  return notes.slice(0, open) + '[' + inner + length + ']' + notes.slice(end);
}

function abcForNote(lanes: Lane[], start: number, endOfGroup: number, scaler: number): string {
  let abc = '';
  const strings: NoteStrings = { notes1: '', notes2: '', notes3: '' };
  let notesOn = 0;
  for (const lane of lanes) {
    const note = lane[start];
    if (note !== undefined && note !== false) {
      // The note lasts until the next note on any lane in the group.
      let nextCount = 1;
      for (let j = start + 1; j < start + endOfGroup; j++) {
        if (!allLanesAre(lanes, j, false)) break;
        nextCount++;
      }
      strings.notes1 += note + String(scaler * nextCount);
      notesOn++;
    }
  }

  if (notesOn > 1) {
    // abc2svg draws accents wrongly inside [], so they go in front of the chord;
    // a second accent (snare and hi-hat) is dropped.
    abc += moveModifierOutOfGroup(strings, '!accent!');
    moveModifierOutOfGroup(strings, '!accent!');
    abc += moveModifierOutOfGroup(strings, '!plus!');
    abc += moveModifierOutOfGroup(strings, '!open!');
    abc += moveModifierOutOfGroup(strings, '!///!');
    // The kick-and-splash chord brings its own brackets: drop them inside a chord, after
    // giving each of its notes the chord's length ("[F^d,]8" → "F8^d,8"). Otherwise the
    // first note has none, abc2svg reads the chord as 1/32 and the measure comes out short.
    strings.notes1 = lengthOnEveryChordNote(strings.notes1);
    moveModifierOutOfGroup(strings, '[');
    moveModifierOutOfGroup(strings, ']');
    // Flams and drags can't be inside a chord.
    abc += moveModifierOutOfGroup(strings, '{/c}');
    abc += moveModifierOutOfGroup(strings, '{/cc}');
    abc += '[' + strings.notes1 + strings.notes2 + strings.notes3 + ']';
  } else {
    abc += strings.notes1 + strings.notes2 + strings.notes3;
  }
  return abc;
}

function abcForRest(
  lanes: Lane[],
  start: number,
  endOfGroup: number,
  scaler: number,
  hidden: boolean,
): string {
  if (!allLanesAre(lanes, start, false)) return '';
  let restCount = 1;
  for (let j = start + 1; j < start + endOfGroup; j++) {
    if (!allLanesAre(lanes, j, false)) break;
    restCount++;
  }
  return (hidden ? 'x' : 'z') + String(scaler * restCount);
}

/** Whether the beat group ending at slot `i` also ends a beam. */
function endsBeam(
  i: number,
  groupSize: number,
  notesPerMeasure: number,
  beams: number | undefined,
): boolean {
  if (!beams || beams <= 1) return true;
  const inMeasure = (i % notesPerMeasure) + 1;
  return inMeasure % (groupSize * beams) === 0 || inMeasure >= notesPerMeasure;
}

function groupingSize(triplets: boolean, top: number, bottom: number): number {
  if (triplets) return 12;
  if (top === 3) return 8 * (4 / bottom);
  if (top % 6 === 0 && bottom % 8 === 0) return 12 * (8 / bottom);
  return 8;
}

/** Slots from `start` (for `count` slots) where any lane has a note; past the end counts. */
function activeNotes(lanes: Lane[], start: number, count: number): number {
  let active = 0;
  for (let i = start; i < start + count; i++) {
    for (const lane of lanes) {
      if (lane[i] !== false) {
        active++;
        break;
      }
    }
  }
  return active;
}

// Quarter-note triplets. The triplet writer works on 12 slots per beat, so two beats are 24
// slots and a triplet quarter note is 8. A window starting on a beat is written as one
// quarter-note triplet when every note in it sits on a third of the window (slot 0, 8 or
// 16), the second beat has one (slot 16) and so does the first (slot 0 or 8).
function onlyOnQuarterTripletSlots(lanes: Lane[], start: number): boolean {
  for (let k = 1; k < 24; k++) {
    if (k % 8 !== 0 && activeNotes(lanes, start + k, 1) > 0) return false;
  }
  return true;
}

function isQuarterNoteTripletWindow(
  lanes: Lane[],
  start: number,
  top: number,
  bottom: number,
): boolean {
  if (bottom !== 4) return false; // in x/8 meters tuplets would be duplets
  if ((start % (12 * top)) + 24 > 12 * top) return false; // inside the measure
  return (
    onlyOnQuarterTripletSlots(lanes, start) &&
    activeNotes(lanes, start + 16, 1) > 0 &&
    activeNotes(lanes, start, 9) > 0
  );
}

/**
 * Three quarter-length notes or rests in the time of two beats: (3:2:3 with L:1/32.
 * `tuplet` overrides the ratio (see feetQuarterTripletTuplet).
 */
function quarterNoteTripletAbc(
  lanes: Lane[],
  start: number,
  hiddenRests: boolean,
  tuplet = '(3:2:3',
): string {
  let abc = tuplet;
  for (let t = start; t < start + 24; t += 8) {
    abc += abcForRest(lanes, t, 8, 1, hiddenRests);
    abc += abcForNote(lanes, t, 8, 1);
  }
  return abc;
}

/**
 * Whether the triplet writer writes this beat of the hands without a triplet: a quarter
 * rest, a quarter, 8ths or 16ths (the special cases in tripletVoices).
 */
function isPlainTripletGridBeat(lanes: Lane[], start: number, subDivision: number): boolean {
  const count = (from: number, length: number) => activeNotes(lanes, start + from, length);
  return (
    count(1, 11) === 0 ||
    (subDivision > 12 && count(1, 5) === 0 && count(7, 5) === 0) ||
    (subDivision === 48 &&
      count(1, 2) === 0 &&
      count(4, 2) === 0 &&
      count(7, 2) === 0 &&
      count(10, 2) === 0)
  );
}

/**
 * With the kick stems down, the tuplet for a quarter-note triplet in the feet alone (the
 * hands don't play one): '' if the kick has none here. The feet must last as long as the
 * hands' two beats: a plain beat is 8 units, a triplet group (3:3:3 of 12, so the feet write
 * (3:2:3 under two plain beats and (3:3:3 under two triplet groups. Under a plain beat next
 * to a triplet group they write (3:3:3 too, and the hands' plain beat is then written as a
 * triplet group.
 */
function feetQuarterTripletTuplet(
  hands: Lane[],
  kick: Lane,
  start: number,
  subDivision: number,
  top: number,
  bottom: number,
): string {
  if (!isQuarterNoteTripletWindow([kick], start, top, bottom)) return '';
  const first = isPlainTripletGridBeat(hands, start, subDivision);
  const second = isPlainTripletGridBeat(hands, start + 12, subDivision);
  return first && second ? '(3:2:3' : '(3:3:3';
}

// ------------------------------------------------------------------ the three voices

interface VoiceInput {
  sticking: Lane;
  hh: Lane;
  snare: Lane;
  kick: Lane;
  toms: Lane[];
  postVoice: string;
  numNotes: number;
  subDivision: number;
  notesPerMeasure: number;
  kickStemsUp: boolean;
  top: number;
  bottom: number;
  measuresPerLine: number;
  beams?: number | undefined;
}

class Voices {
  stickings = 'V:Stickings\n';
  hands = 'V:Hands stem=up\n%%voicemap drum\n';
  feet = 'V:Feet stem=down\n%%voicemap drum\n';

  private readonly drums: Lane[];
  private readonly input: VoiceInput;

  constructor(drums: Lane[], input: VoiceInput) {
    this.drums = drums;
    this.input = input;
  }

  /** A rest (if the group starts with one) for every voice, at slot `i`. */
  /** `withFeet` false: the feet are inside a triplet written in the feet alone. */
  rests(i: number, size: number, kickHidden: boolean, withFeet = true): void {
    const { sticking, kick, kickStemsUp } = this.input;
    this.stickings += abcForRest([sticking], i, size, 1, true);
    this.hands += abcForRest(this.drums, i, size, 1, false);
    if (kickStemsUp) this.feet = '';
    else if (withFeet) this.feet += abcForRest([kick], i, size, 1, kickHidden);
  }

  notes(i: number, size: number, withSticking = true, withFeet = true): void {
    const { sticking, kick, kickStemsUp } = this.input;
    if (withSticking) this.stickings += abcForNote([sticking], i, size, 1);
    this.hands += abcForNote(this.drums, i, size, 1);
    if (kickStemsUp) this.feet = '';
    else if (withFeet) this.feet += abcForNote([kick], i, size, 1);
  }

  add(text: string): void {
    this.stickings += text;
    this.hands += text;
    this.feet += text;
  }

  result(): string {
    const { postVoice, kickStemsUp } = this.input;
    if (kickStemsUp) return this.stickings + postVoice + this.hands + postVoice;
    return this.stickings + postVoice + this.hands + postVoice + this.feet + postVoice;
  }
}

function tripletVoices(input: VoiceInput): string {
  const { sticking, hh, snare, kick, toms, numNotes, subDivision, notesPerMeasure } = input;
  const { kickStemsUp, top, bottom, measuresPerLine } = input;
  let drums = kickStemsUp ? [snare, hh, kick] : [snare, hh];
  drums = drums.concat(toms);
  const v = new Voices(drums, input);
  const beat = groupingSize(true, top, bottom);
  // The notes that decide how a beat is written. With the kick stems down the kick has its
  // own voice, but a beat is only written as a plain quarter, 8ths or 16ths when the kick
  // fits that rhythm too: the feet voice must last exactly as long as the hands.
  const beatLanes = kickStemsUp ? drums : drums.concat([kick]);
  // A beat that reads better as plain 8ths or 16ths is written that way (12 or 24).
  let fakerSubDivision = subDivision;
  // With the kick stems down, the slot where a quarter-note triplet written in the feet
  // alone ends. Until then the hands are written on their own and the feet write nothing.
  let feetTripletEnd = -1;
  // false while a (3:3:3 feet triplet runs: the hands then write triplet groups only.
  let feetTripletPlain = true;
  let inFeetTriplet = false;

  // A beat written as 8ths (step 6), 16ths (step 3) or a quarter note (step 12).
  const plainBeat = (i: number, step: number, length: number) => {
    for (let at = i; at <= i + 12 - step; at += step) {
      // Stickings between the notes would break the layout: drop them.
      for (let si = at + 1; si < at + step; si++) sticking[si] = false;
      v.stickings += abcForRest([sticking], at, length, 1, true);
      v.stickings += abcForNote([sticking], at, length, 1);
      // With the kick stems down, either voice may have only a rest on the beat.
      if (step !== 12 || !kickStemsUp) v.hands += abcForRest(drums, at, length, 1, false);
      v.hands += abcForNote(drums, at, length, 1);
      if (kickStemsUp) {
        v.feet = '';
      } else if (!inFeetTriplet) {
        v.feet += abcForRest([kick], at, length, 1, true);
        v.feet += abcForNote([kick], at, length, 1);
      }
    }
  };

  for (let i = 0; i < numNotes; i++) {
    inFeetTriplet = i < feetTripletEnd;
    // 4 slots per note for 8th triplets, 2 for 16ths, 1 for 32nds.
    let endOfGroup = 48 / fakerSubDivision;
    let restGroup = endOfGroup;
    let skipNotes = false;

    if ((i % notesPerMeasure) + endOfGroup > notesPerMeasure) {
      endOfGroup = notesPerMeasure - (i % numNotes);
    }

    if (i % beat === 0) {
      const handsTriplet = !inFeetTriplet && isQuarterNoteTripletWindow(drums, i, top, bottom);
      if (!kickStemsUp && !inFeetTriplet && !handsTriplet) {
        const tuplet = feetQuarterTripletTuplet(drums, kick, i, subDivision, top, bottom);
        if (tuplet) {
          v.feet += quarterNoteTripletAbc([kick], i, true, tuplet);
          feetTripletEnd = i + 24;
          feetTripletPlain = tuplet === '(3:2:3';
          inFeetTriplet = true;
        }
      }
      // Under a feet-only triplet the hands' beats are decided by the hands alone.
      const decide = inFeetTriplet ? drums : beatLanes;
      const plainAllowed = !inFeetTriplet || feetTripletPlain;

      if (handsTriplet && (kickStemsUp || onlyOnQuarterTripletSlots([kick], i))) {
        // A quarter-note triplet over this beat and the next. Stickings between its notes
        // can't be shown; the stickings voice (hidden rests) gets no second bracket.
        for (let qi = i + 1; qi < i + 24; qi++) if (qi % 8 !== i % 8) sticking[qi] = false;
        v.stickings +=
          '[I:tuplets 1 0 0]' + quarterNoteTripletAbc([sticking], i, true) + '[I:tuplets 0 0 0]';
        v.hands += quarterNoteTripletAbc(drums, i, false);
        if (kickStemsUp) {
          v.feet = '';
        } else if (activeNotes([kick], i + 1, 23) > 0) {
          v.feet += quarterNoteTripletAbc([kick], i, true);
        } else {
          // No kick, or one on the first beat only: no triplet in the feet.
          const onBeat = abcForNote([kick], i, 8, 1);
          v.feet += onBeat ? onBeat + 'x8' : 'x16';
        }
        skipNotes = true;
        i += 23;
      } else if (plainAllowed && activeNotes(decide, i, 12) === 0) {
        // A whole beat of rests: a quarter rest.
        skipNotes = true;
        v.stickings += 'x8';
        v.hands += 'z8';
        if (!kickStemsUp && !inFeetTriplet) v.feet += 'x8';
        i += 11;
      } else if (plainAllowed && activeNotes(decide, i + 1, 11) === 0) {
        // A quarter note: "x--".
        plainBeat(i, 12, 8);
        skipNotes = true;
        i += 11;
      } else if (
        plainAllowed &&
        subDivision > 12 &&
        activeNotes(decide, i + 1, 5) === 0 &&
        activeNotes(decide, i + 7, 5) === 0
      ) {
        // Two 8th notes in a 16th or 32nd triplet grid.
        plainBeat(i, 6, 4);
        skipNotes = true;
        i += 11;
      } else if (
        plainAllowed &&
        subDivision === 48 &&
        activeNotes(decide, i + 1, 2) === 0 &&
        activeNotes(decide, i + 4, 2) === 0 &&
        activeNotes(decide, i + 7, 2) === 0 &&
        activeNotes(decide, i + 10, 2) === 0
      ) {
        // Four 16th notes in a 32nd triplet grid.
        plainBeat(i, 3, 2);
        skipNotes = true;
        i += 11;
      } else {
        // The usual case: a tuplet mark over the beat.
        let inTriplet = subDivision / 4;
        if (subDivision === 48) {
          // "x---x---x---" reads as 8th triplets, "x-x-x-x-x-x-" as 16th triplets.
          let threes = true;
          let sixes = true;
          for (let j = i; j < i + 12; j += 4) {
            if (activeNotes(drums, j + 1, 3) > 0) threes = false;
            if (activeNotes(drums, j + 1, 1) > 0 || activeNotes(drums, j + 3, 1) > 0) sixes = false;
            if (!threes && !sixes) break;
          }
          if (threes) fakerSubDivision = 12;
          else if (sixes) fakerSubDivision = 24;
          else fakerSubDivision = subDivision;
          endOfGroup = 48 / fakerSubDivision;
          restGroup = endOfGroup;
          inTriplet = fakerSubDivision / 4;
        }
        v.hands += `(${inTriplet}:${inTriplet}:${inTriplet}`;
      }
    }

    if (!skipNotes) {
      if (i % restGroup === 0) v.rests(i, restGroup, true, !inFeetTriplet);
      v.notes(i, endOfGroup, true, !inFeetTriplet);
    }

    if (i % beat === beat - 1) v.add(' ');

    const measure = 12 * top * (4 / bottom);
    if ((i + 1) % measure === 0) {
      v.add('|');
      if (i < numNotes - 1 && (i + 1) % (measure * measuresPerLine) === 0) v.add('\n');
    }
  }
  return v.result();
}

function quadVoices(input: VoiceInput): string {
  const { hh, snare, kick, toms, numNotes, notesPerMeasure } = input;
  const { kickStemsUp, top, bottom, measuresPerLine, beams } = input;
  let drums = [snare, hh].concat(toms);
  // The kick goes last: a kick-and-splash chord spaces wrongly when it comes first.
  if (kickStemsUp) drums = drums.concat([kick]);
  const v = new Voices(drums, input);
  const beat = groupingSize(false, top, bottom);

  for (let i = 0; i < numNotes; i++) {
    // Groups never run past the bar (odd meters end with a shorter group).
    let restGroup = beat;
    if ((i % notesPerMeasure) + restGroup > notesPerMeasure) {
      restGroup = notesPerMeasure - (i % notesPerMeasure);
    }
    let endOfGroup = i % beat === 0 ? beat : beat - (i % beat);
    if ((i % notesPerMeasure) + endOfGroup > notesPerMeasure) {
      endOfGroup = notesPerMeasure - (i % notesPerMeasure);
    }

    if (i % beat === 0) v.rests(i, restGroup, false);
    v.notes(i, endOfGroup);

    if (i % beat === beat - 1 && endsBeam(i, beat, notesPerMeasure, beams)) v.add(' ');

    const measure = (32 / bottom) * top;
    if ((i + 1) % measure === 0) v.add('|');
    if (i < numNotes - 1 && (i + 1) % (measure * measuresPerLine) === 0) v.add('\n');
  }
  return v.result();
}

// ------------------------------------------------------------------ sticking counts

/** The count shown for a sticking "count" mark: 1, e, &, a, … */
export function stickingCountAt(
  index: number,
  notesPerMeasure: number,
  subDivision: number,
  bottom: number,
): number | string {
  const note = index % notesPerMeasure;
  const implied = subDivision * (4 / bottom);
  switch (implied) {
    case 4:
      return note + 1;
    case 8:
      return note % 2 === 0 ? Math.floor(note / 2) + 1 : '&';
    case 12:
      if (note % 3 === 0) return Math.floor(note / 3) + 1;
      return note % 3 === 1 ? '&' : 'a';
    case 24:
      if (note % 3 === 0) return Math.floor(note / 6) + 1;
      return note % 3 === 1 ? '&' : 'a';
    case 48:
      if (note % 3 === 0) return Math.floor(note / 12) + 1;
      return note % 3 === 1 ? '&' : 'a';
    default: {
      const perQuarter = implied / 4;
      if (note % 4 === 0) return Math.floor(note / perQuarter) + 1;
      if (note % 4 === 1) return 'e';
      return note % 4 === 2 ? '&' : 'a';
    }
  }
}

/** A copy of a full-size sticking lane with each "count" mark written out as its count. */
export function withStickingCounts(
  sticking: Lane,
  timeDivision: number,
  top: number,
  bottom: number,
): Lane {
  const out = sticking.slice();
  const arrayDivision = isTripletDivision(timeDivision) ? 48 : 32;
  const slotsPerMeasure = calcNotesPerMeasure(arrayDivision, top, bottom);
  const notesPerMeasure = (timeDivision / 4) * top * (4 / bottom);
  out.forEach((mark, i) => {
    if (mark !== ABC_STICK_COUNT) return;
    const index = Math.floor(i / (slotsPerMeasure / notesPerMeasure));
    out[i] = `"${stickingCountAt(index, notesPerMeasure, timeDivision, bottom)}"x`;
  });
  return out;
}

// ------------------------------------------------------------------ header

function header(gd: GrooveData, svgIndex: number, renderWidth: number): string {
  let abc = `%abc\n%%fullsvg _${svgIndex}\nX:6\n`;
  abc += `M:${gd.numBeats}/${gd.noteValue}\n`;
  abc += `T: ${gd.title}\n`; // always, even when blank
  if (gd.author !== '') {
    abc += `C: ${gd.author}\n`;
    abc += '%%musicspace 20px\n';
  }
  let width = Math.min(3000, Math.max(400, renderWidth));
  // abc2svg draws the music 25% wider than asked.
  width = Math.floor(width * 0.75);
  abc += 'L:1/32\n';
  abc += '%%stretchlast 1\n';
  abc +=
    '%%flatbeams 1\n' +
    '%%ornament up\n' +
    `%%pagewidth ${width}px\n` +
    '%%leftmargin 0cm\n' +
    '%%rightmargin 0cm\n' +
    '%%topspace 10px\n' +
    '%%titlefont calibri 20\n' +
    '%%partsfont calibri 16\n' +
    '%%gchordfont calibri 16\n' +
    '%%annotationfont calibri 16\n' +
    '%%infofont calibri 16\n' +
    '%%textfont calibri 16\n' +
    '%%deco (. 0 a 5 1 1 "@-8,-3("\n' +
    '%%deco ). 0 a 5 1 1 "@4,-3)"\n' +
    '%%beginsvg\n' +
    // Bar lines are drawn inside <g class="bar"> by the renderer (abc2svg.ts): bolder than
    // the staff lines and stems (0.7), so measures stand out.
    '<style type="text/css">\n.bar .stroke {stroke-width: 1.5}\n</style>\n' +
    ' <defs>\n' +
    ' <path id="Xhead" d="m-3,-3 l6,6 m0,-6 l-6,6" class="stroke" style="stroke-width:1.2"/>\n' +
    ' <path id="Trihead" d="m-3,2 l 6,0 l-3,-6 l-3,6 l6,0" class="stroke" style="stroke-width:1.2"/>\n' +
    ' </defs>\n' +
    '%%endsvg\n' +
    '%%map drum ^g heads=Xhead print=g       % Hi-Hat\n' +
    "%%map drum ^c' heads=Xhead print=c'   % Crash\n" +
    "%%map drum ^d' heads=Xhead print=d'   % Stacker\n" +
    "%%map drum ^e' heads=Xhead print=e'   % Metronome click\n" +
    "%%map drum ^f' heads=Xhead print=f'   % Metronome beep\n" +
    "%%map drum ^A' heads=Xhead print=A'   % Ride\n" +
    "%%map drum ^B' heads=Trihead print=A' % Ride Bell\n" +
    "%%map drum ^D' heads=Trihead print=g   % Cow Bell\n" +
    '%%map drum ^c heads=Xhead print=c  % Cross Stick\n' +
    '%%map drum ^d, heads=Xhead print=d,  % Foot Splash\n';
  abc += '%%staves (Stickings Hands Feet)\n';
  if (gd.comments !== '') {
    abc += `P: ${gd.comments}\n`;
    abc += '%%musicspace 20px\n';
  }
  abc += 'K:C clef=perc\n';
  if (gd.showLegend) {
    abc +=
      'V:Stickings\n' +
      'x8 x8 x8 x8 x8 x8 x8 x8 ||\n' +
      'V:Hands stem=up \n' +
      '%%voicemap drum\n' +
      '"^Hi-Hat"^g4 "^Open"!open!^g4 ' +
      '"^Crash"^c\'4 "^Stacker"^d\'4 "^Ride"^A\'4 "^Ride Bell"^B\'4 x2 "^Tom"e4 "^Tom"A4 "^Snare"c4 "^Buzz"!///!c4 "^Cross"^c4 "^Ghost  "!(.!!).!c4 "^Flam"{/c}c4  x10 ||\n' +
      'V:Feet stem=down \n' +
      '%%voicemap drum\n' +
      'x52 "^Kick"F4 "^HH foot"^d,4 x4 ||\n' +
      'T:\n';
  }
  return abc;
}

// Left and right crash heads: above the staff (left where the hi-hat line's crash is).
const CRASH_ABC_MAPS =
  "%%map drum ^a' heads=Xhead print=c'   % Crash left\n" +
  "%%map drum ^b' heads=Xhead print=b    % Crash right\n";

export interface AbcOptions {
  /** Measures on each line of music (default: 2, or 1 for 32nd grids). */
  measuresPerLine?: number | undefined;
  /** false keeps a short last line at its natural width. */
  stretchLast?: boolean | undefined;
  /** Beats joined by one beam (2: 1+2 and 3+4 in 4/4; default 1). */
  beamBeats?: number | undefined;
  /** Suffix of the ids in the SVG (Groove Studio's GrooveUtils instance number). */
  svgIndex?: number | undefined;
}

/** The ABC source for a groove (Groove Studio's createABCFromGrooveData). */
export function grooveAbc(gd: GrooveData, renderWidth: number, options: AbcOptions = {}): string {
  const full = (lane: Lane) =>
    scaleNoteArrayToFullSize(
      lane,
      gd.numberOfMeasures,
      gd.notesPerMeasure,
      gd.numBeats,
      gd.noteValue,
    );
  const sticking = full(gd.sticking_array);
  const hh = full(gd.hh_array);
  const snare = full(gd.snare_array);
  const kick = full(gd.kick_array);
  const toms: Lane[] = [];
  for (let i = 0; i < NUMBER_OF_TOMS; i++) toms.push(full(gd.toms_array[i]!));
  // Crash lanes join the tom lanes only when they hold notes.
  const crashes = (gd.crashes_array ?? []).filter((lane) => lane.some(Boolean));
  for (const lane of crashes) toms.push(full(lane));

  const triplets = isTripletDivisionFromNotesPerMeasure(
    gd.notesPerMeasure,
    gd.numBeats,
    gd.noteValue,
  );
  let abc = header(gd, options.svgIndex ?? 1, renderWidth);
  // abc2svg rejects 0; 0.25 stretches a last line only when it is already 75% full.
  if (options.stretchLast === false) abc = abc.replace('%%stretchlast 1\n', '%%stretchlast 0.25\n');
  if (crashes.length) abc += CRASH_ABC_MAPS;

  const notesPerMeasure = notesPerMeasureInFullSizeArray(triplets, gd.numBeats, gd.noteValue);
  let measuresPerLine = notesPerMeasure >= 32 ? 1 : 2;
  if (options.measuresPerLine !== undefined && options.measuresPerLine > 0) {
    measuresPerLine = options.measuresPerLine;
  }
  const input: VoiceInput = {
    sticking: withStickingCounts(sticking, gd.timeDivision, gd.numBeats, gd.noteValue),
    hh,
    snare,
    kick,
    toms,
    postVoice: '|\n',
    numNotes: hh.length,
    subDivision: gd.timeDivision,
    notesPerMeasure,
    kickStemsUp: gd.kickStemsUp,
    top: gd.numBeats,
    bottom: gd.noteValue,
    measuresPerLine,
    beams: options.beamBeats,
  };
  abc += triplets ? tripletVoices(input) : quadVoices(input);
  return abc;
}

// ------------------------------------------------------------------ the song sheet

// A measure's ABC line without its closing barline.
function measureBody(line: string): string {
  let body = line.trimEnd();
  while (body.endsWith('|')) body = body.slice(0, -1);
  return body.trimEnd();
}

// Text above a part's first bar, placed with abc2svg's "@x,y" annotations so it starts at the
// left of the staff: x from the part's first note (the note after its |: barline, if it has
// one), y from the bottom staff line. Never on the |: itself: abc2svg drops text before a |:
// that follows a :| (two parts played twice, one after the other).
const TEXT_Y = 44; // the lower text row: above stems, beams and accents
const ROW_HEIGHT = 16;
// repeat…: the part starts with |:, which pushes its first note to the right.
// midLine…: a part starting inside a line (continuous sheets).
const TEXT_X = {
  firstLine: -41,
  line: -28,
  firstRepeat: -68,
  repeat: -48,
  midLine: -6,
  midLineRepeat: -21,
};
const SPACE = ' '; // abc2svg collapses plain spaces
// $1 part names (smaller, italic), $2 the tempo's note symbol (larger).
const SHEET_FONTS = ['%%setfont-1 calibri-Italic 13', '%%setfont-2 calibri 22'];

/** "♩ = 80", or "♩. = 60" in a compound meter. */
function tempoMark(song: Song): string {
  const note = isCompoundMeter(song.numBeats, song.noteValue) ? '♩.' : '♩';
  return `$2${note}$0 = ${song.tempo}`;
}

function headingRows(part: SongPart, tempo: string): string[] {
  const rows: string[] = [];
  if (part.repeat >= 3) rows.push(`Play ${part.repeat}x`);
  const row = [tempo, part.label && `$1${part.label}$0`].filter(Boolean);
  if (row.length) rows.push(row.join(SPACE.repeat(3)));
  return rows;
}

// `lift`: this many rows higher, over the sticking letters written above the bar.
function heading(rows: string[], x: number, lift = 0): string {
  const y = TEXT_Y + lift * ROW_HEIGHT;
  return rows
    .map((text, i) => `"@${x},${y + (rows.length - 1 - i) * ROW_HEIGHT} ${text}"`)
    .join('');
}

// Whether a measure of the stickings voice writes a sticking ("R", "L"…) above any of its
// notes. The part's name may run past the first beat, so any sticking in the measure lifts it.
const hasSticking = (measure: string): boolean => /"(?!@)[^"]+"/.test(measure);

interface HeadingPlace {
  repeatSigns: boolean;
  firstPart: boolean;
  midLine: boolean;
}

// Where a part's text starts, relative to its first note.
function headingX({ repeatSigns, firstPart, midLine }: HeadingPlace): number {
  if (repeatSigns) {
    if (midLine) return TEXT_X.midLineRepeat;
    return firstPart ? TEXT_X.firstRepeat : TEXT_X.repeat;
  }
  if (midLine) return TEXT_X.midLine;
  return firstPart ? TEXT_X.firstLine : TEXT_X.line;
}

interface PartMeasureOptions {
  labels: boolean;
  lastPart: boolean;
  firstPart: boolean;
  tempo: string;
  midLine: boolean;
}

// One voice's measures for one part, each with its closing barline. Twice: repeat barlines.
// Three times or more: "Play Nx" and a double barline. The first voice carries the text.
// `midLine`: the part starts inside a line (continuous sheets), so its text starts at its
// first bar instead of at the left of the staff.
function partSheetMeasures(
  bodies: string[],
  part: SongPart,
  options: PartMeasureOptions,
): string[] {
  const { labels, lastPart, firstPart, tempo, midLine } = options;
  const measures = bodies.slice();
  const last = measures.length - 1;
  const repeatSigns = part.repeat === 2;
  const rows = labels ? headingRows(part, tempo) : [];
  if (repeatSigns || rows.length) {
    const x = headingX({ repeatSigns, firstPart, midLine });
    const lift = hasSticking(measures[0]!) ? 1 : 0;
    measures[0] = (repeatSigns ? '|:' : '') + heading(rows, x, lift) + measures[0]!;
  }
  let end = '|';
  if (repeatSigns) end = ':|';
  else if (lastPart || part.repeat >= 3) end = '||';
  return measures.map((m, k) => m + (k === last ? end : '|'));
}

// Two measures next to each other on one line. A part that starts with repeat signs replaces
// the barline before it ("|" or "||" becomes "|:"), or joins the previous part's closing
// repeat (":|" and "|:" become "::").
function joinMeasures(before: string, after: string): string {
  if (!after.startsWith('|:')) return before + after;
  const rest = after.slice(2);
  if (before.endsWith(':|')) return `${before.slice(0, -2)}::${rest}`;
  let end = before.length;
  while (before[end - 1] === '|') end--;
  return `${before.slice(0, end)}|:${rest}`;
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < list.length; start += size) out.push(list.slice(start, start + size));
  return out;
}

export interface SongAbcOptions {
  /** Measures on each line of music. */
  perLine?: number;
  /** Every line holds `perLine` measures, and a part may start inside a line (Groove Studio's PDF). */
  continuous?: boolean;
}

/**
 * Turn the ABC of writtenGroove (one measure per line) into the song's sheet: each part on
 * new lines of `perLine` measures, repeat barlines for 2x, "Play Nx" for 3x or more, part
 * names and (if shown) the tempo. `continuous`: every line full, parts may start inside a
 * line. Returns the ABC unchanged if its shape is unexpected.
 */
export function songAbc(
  abc: string,
  song: Song,
  { perLine = 4, continuous = false }: SongAbcOptions = {},
): string {
  const counts = song.parts.map(partMeasures);
  const total = counts.reduce((a, b) => a + b, 0);
  const tempo = song.showTempo ? tempoMark(song) : '';
  const lines = abc.split('\n');
  const out: string[] = [];
  let i = 0;
  let voice = 0;
  while (i < lines.length) {
    const line = lines[i++]!;
    if (line.startsWith('%%staves')) out.push(...SHEET_FONTS);
    out.push(line);
    if (!line.startsWith('V:')) continue;
    while (i < lines.length && lines[i]!.startsWith('%%')) out.push(lines[i++]!);
    const music = lines.slice(i, i + total);
    if (music.length !== total || music.some((m) => !m.trimEnd().endsWith('|'))) return abc;
    i += total;
    let at = 0;
    const sheet: string[] = []; // continuous: the whole voice's measures, in order
    song.parts.forEach((part, p) => {
      const count = counts[p]!;
      const measures = partSheetMeasures(music.slice(at, at + count).map(measureBody), part, {
        labels: voice === 0,
        lastPart: p === song.parts.length - 1,
        firstPart: p === 0,
        tempo: p === 0 ? tempo : '', // over the first part only
        midLine: continuous && at % perLine !== 0,
      });
      at += count;
      if (continuous) sheet.push(...measures);
      else out.push(...chunks(measures, perLine).map((c) => c.join('')));
    });
    out.push(...chunks(sheet, perLine).map((c) => c.reduce(joinMeasures)));
    voice++;
  }
  return out.join('\n');
}

export interface SheetLayout {
  /** abc2svg layout width in px (Groove Studio's PDF uses 560). */
  width: number;
  /** Measures on each line of music. */
  perLine: number;
  /** Every line full, parts may start inside a line (Groove Studio's PDF). */
  continuous?: boolean | undefined;
  svgIndex?: number | undefined;
}

/** The ABC of a song's sheet, as Groove Studio's songSvg renders it. */
export function songSheetAbc(
  song: Song,
  { width, perLine, continuous = false, svgIndex }: SheetLayout,
): string {
  const written = writtenGroove(song);
  const abc = grooveAbc(written, width, {
    measuresPerLine: 1,
    stretchLast: false,
    beamBeats: beamBeats(written),
    svgIndex,
  });
  return songAbc(abc, song, { perLine, continuous });
}

/**
 * The song with every repeat written out: each pass of a part becomes its own part,
 * played once, so the sheet has no repeat signs and its bars are the played bars.
 * Passes are named "Verse 2/3" (or "2/3" for a part without a name).
 *
 * The extra passes get view-only ids ("p-verse#2"): they fail the Song JSON id pattern and match
 * nothing in buildSequence. In the unrolled view measure n is played measure n, so sync anchors
 * and lookups use that index, never these ids.
 */
export function unrolledSong(song: Song): Song {
  const parts = song.parts.flatMap((part) =>
    Array.from({ length: part.repeat }, (_, k): SongPart => {
      const pass = part.repeat > 1 ? `${k + 1}/${part.repeat}` : '';
      const label = [part.label, pass].filter(Boolean).join(' ');
      return { ...part, id: k === 0 ? part.id : `${part.id}#${k + 1}`, label, repeat: 1 };
    }),
  );
  return { ...song, parts };
}
