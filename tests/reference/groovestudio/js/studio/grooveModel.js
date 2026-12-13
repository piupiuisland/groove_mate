// Groove Studio editing model.
//
// The studio edits the same GrooveData the classic editor uses (js/grooveData.js),
// parsed from and serialized to the Groove Scribe URL format. One representation
// means links from either editor open in the other, and articulations the studio
// can't author yet (accents, ghost notes, open hi-hat, flams, …) survive edits.
//
// Every function here is pure apart from mutating the GrooveData it is given;
// none touch the DOM. Operations that would delete notes never do so silently:
// they return { ok: false, reason } and leave the groove unchanged.

import { getGrooveDataFromUrlString, getUrlStringFromGrooveData } from '../urlSerialization.js';
import { calc_notes_per_measure, isTripletDivision } from '../musicMath.js';
import { tabLineFromAbcNoteArray } from '../noteArrays.js';
import {
  constant_ABC_HH_Normal,
  constant_ABC_SN_Normal,
  constant_ABC_KI_Normal,
  constant_ABC_T1_Normal,
  constant_ABC_T2_Normal,
  constant_ABC_T3_Normal,
  constant_ABC_T4_Normal,
  constant_ABC_CRASH_LEFT,
  constant_ABC_CRASH_RIGHT,
  constant_ABC_HH_Ride,
  constant_MAX_MEASURES,
} from '../constants.js';

/**
 * A row of the pattern grid.
 * @typedef {Object} Lane
 * @property {string} id
 * @property {string} label
 * @property {string} tab        URL tab line name (H, S, K, T1–T4, C1, C2).
 * @property {string} token      ABC token a tap writes.
 * @property {boolean} fullKit   Only shown when "Full kit" is on.
 * @property {string} [key]      GrooveData array property (hi-hat/snare/kick).
 * @property {number} [tom]      Index into GrooveData.toms_array.
 * @property {number} [crash]    Index into GrooveData.crashes_array.
 * @property {boolean} [only]    Shows only its own token (a lane sharing the
 *   hi-hat line, e.g. ride); tapping a cell holding another note replaces it.
 * @property {string[]} [yields] Tokens another lane on the same line shows.
 */

const HIHAT = {
  id: 'hh',
  label: 'Hi-hat',
  tab: 'H',
  key: 'hh_array',
  token: constant_ABC_HH_Normal,
  fullKit: false,
};
const SNARE = {
  id: 'snare',
  label: 'Snare',
  tab: 'S',
  key: 'snare_array',
  token: constant_ABC_SN_Normal,
  fullKit: false,
};
const KICK = {
  id: 'kick',
  label: 'Kick',
  tab: 'K',
  key: 'kick_array',
  token: constant_ABC_KI_Normal,
  fullKit: false,
};
const tomLane = (id, label, tom, token) => ({
  id,
  label,
  tab: `T${tom + 1}`,
  tom,
  token,
  fullKit: true,
});
const TOM1 = tomLane('tom1', 'Tom 1', 0, constant_ABC_T1_Normal);
const TOM2 = tomLane('tom2', 'Tom 2', 1, constant_ABC_T2_Normal);
const TOM3 = tomLane('tom3', 'Tom 3', 2, constant_ABC_T3_Normal);
const FLOOR_TOM = tomLane('floorTom', 'Floor tom', 3, constant_ABC_T4_Normal);

/** The groove editor's rows. @type {Lane[]} */
export const LANES = [HIHAT, SNARE, KICK, TOM1, TOM2, FLOOR_TOM];

/**
 * The song editor's rows: the whole kit. Ride shares the hi-hat line (the
 * right hand plays one or the other); the crashes have their own lanes, so a
 * crash can land with the hi-hat. @type {Lane[]}
 */
export const SONG_LANES = [
  {
    id: 'crashL',
    label: 'Crash L',
    tab: 'C1',
    crash: 0,
    token: constant_ABC_CRASH_LEFT,
    fullKit: true,
  },
  {
    id: 'crashR',
    label: 'Crash R',
    tab: 'C2',
    crash: 1,
    token: constant_ABC_CRASH_RIGHT,
    fullKit: true,
  },
  { ...HIHAT, id: 'ride', label: 'Ride', token: constant_ABC_HH_Ride, fullKit: true, only: true },
  { ...HIHAT, yields: [constant_ABC_HH_Ride] },
  SNARE,
  KICK,
  TOM1,
  TOM2,
  TOM3,
  FLOOR_TOM,
];

export const DEFAULT_GROOVE_QUERY =
  '?TimeSig=4/4&Div=8&Title=Basic%20Rock%20Beat&Tempo=80&Measures=1' +
  '&H=|xxxxxxxx|&S=|--o---o-|&K=|o---o---|';

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 240;

export const TIME_SIGNATURES = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '9/8', '12/8'];

/** Grid choices: 1/4, 1/8, 1/16, 1/32 notes (1/4 only in x/4 meters, see divisionsFor). */
const DIVISIONS = [4, 8, 16, 32];

/** The grid choices for a meter: no 1/4 grid when the beat is an 8th (6/8, 7/8, …). */
export function divisionsFor(numBeats, noteValue) {
  return DIVISIONS.filter((d) => d !== 4 || noteValue === 4);
}

// ------------------------------------------------------------ beats & tempo
//
// Compound meters (6/8, 9/8, 12/8) are felt in dotted quarters: 6/8 has 2
// beats, 12/8 has 4. The studio counts, clicks and shows BPM in those beats.
// The Groove Scribe URL keeps BPM in quarter notes (what its engine plays),
// so links play the same in both editors: ♩. = 60 is stored as Tempo=90.

export function isCompoundMeter(top, bottom) {
  return bottom === 8 && top % 3 === 0 && top > 3;
}

/** Quarter notes per counted beat: 1.5 in a compound meter, else 1. */
export function beatQuarters(gd) {
  return isCompoundMeter(gd.numBeats, gd.noteValue) ? 1.5 : 1;
}

/** Counted beats per measure: 2 in 6/8, 3 in 9/8, 4 in 12/8, else the top number. */
export function mainBeats(gd) {
  return isCompoundMeter(gd.numBeats, gd.noteValue) ? gd.numBeats / 3 : gd.numBeats;
}

/**
 * Beats joined by one beam on the staff: two in 2/4 and 4/4 (1+2, 3+4), like a
 * printed drum chart; else one (a beam per beat, or per dotted quarter).
 */
export function beamBeats(gd) {
  return gd.noteValue === 4 && gd.numBeats % 2 === 0 && !isTripletDivision(gd.timeDivision) ? 2 : 1;
}

/** The tempo as the user sees it: beats (dotted quarters in 6/8) per minute. */
export function grooveBpm(gd) {
  return Math.round(gd.tempo / beatQuarters(gd));
}

/** Tempo text for summaries: "90 BPM", or "60 BPM (♩.)" in a compound meter. */
export function bpmText(gd) {
  return `${grooveBpm(gd)} BPM${beatQuarters(gd) === 1 ? '' : ' (♩.)'}`;
}

/**
 * The groove as the engine should play it: the click on the counted beats
 * (dotted quarters in a compound meter). The original is not modified.
 */
export function playable(gd) {
  return beatQuarters(gd) === 1 ? gd : { ...gd, metronomeBeatQuarters: beatQuarters(gd) };
}

// Every note lane in a GrooveData, including the ones the studio does not show
// (mid toms, stickings), so whole-groove operations keep the lanes aligned.
function allArrays(gd) {
  return [
    gd.hh_array,
    gd.snare_array,
    gd.kick_array,
    ...gd.toms_array,
    ...crashLanes(gd),
    gd.sticking_array,
  ];
}

/** The groove's crash lanes, added (empty) when it has none yet. */
function crashLanes(gd) {
  if (!gd.crashes_array) {
    gd.crashes_array = [0, 1].map(() => new Array(totalNotes(gd)).fill(false));
  }
  return gd.crashes_array;
}

// Lanes whose notes the user can see; losing any of these needs consent.
function audibleArrays(gd) {
  const arrays = [gd.hh_array, gd.snare_array, gd.kick_array, ...gd.toms_array, ...crashLanes(gd)];
  if (gd.showStickings) arrays.push(gd.sticking_array);
  return arrays;
}

/** @returns {import('../grooveData.js').GrooveData} */
export function parseGroove(query) {
  const gd = getGrooveDataFromUrlString(query);
  // Groove Scribe treats Mode=view as read-only; studio links must stay editable.
  gd.viewMode = false;
  gd.debugMode = false;
  gd.showToms = hasTomNotes(gd);
  return gd;
}

/** The groove as a Groove Scribe query string ("?TimeSig=…"). */
export function grooveToQuery(gd) {
  const url = getUrlStringFromGrooveData(gd);
  return url.slice(url.indexOf('?'));
}

function laneArray(gd, lane) {
  if (lane.crash !== undefined) return crashLanes(gd)[lane.crash];
  return lane.tom === undefined ? gd[lane.key] : gd.toms_array[lane.tom];
}

/** Whether a lane has any note of its own (see cellState). */
export function laneHasNotes(gd, lane) {
  return laneArray(gd, lane).some((_, i) => cellState(gd, lane, i).kind !== 'off');
}

function hasNotes(array) {
  return array.some(Boolean);
}

export function totalNotes(gd) {
  return gd.notesPerMeasure * gd.numberOfMeasures;
}

/**
 * What a grid cell shows: 'off', 'on' (the lane's plain note), or 'alt' (any
 * other articulation, e.g. an accent from an imported groove), with a glyph.
 */
export function cellState(gd, lane, index) {
  const token = laneArray(gd, lane)[index];
  if (!token) return { kind: 'off', glyph: '' };
  if (token === lane.token) return { kind: 'on', glyph: '' };
  if (lane.only || lane.yields?.includes(token)) return { kind: 'off', glyph: '' };
  return { kind: 'alt', glyph: articulationGlyph(lane, token) };
}

const GLYPHS = {
  X: '>',
  O: '>',
  g: '( )',
  f: 'fl',
  d: 'dr',
  b: 'bz',
  c: 'C',
  r: 'R',
  m: 'cb',
  s: 'st',
  '+': '+',
};

function articulationGlyph(lane, token) {
  const tab = tabLineFromAbcNoteArray(lane.tab, [token], true, true, 1, 0);
  if (lane.tab === 'H' && tab === 'o') return '○'; // open hi-hat
  if (lane.tab === 'S' && tab === 'x') return '×'; // cross-stick
  return GLYPHS[tab] || tab;
}

/**
 * Tap: an empty cell gets the lane's plain note; a note the cell shows is
 * removed. A cell whose slot holds another lane's note (hi-hat vs ride) takes
 * this lane's note instead.
 */
export function toggleCell(gd, lane, index) {
  const array = laneArray(gd, lane);
  array[index] = cellState(gd, lane, index).kind === 'off' ? lane.token : false;
  if (lane.fullKit && array[index]) gd.showToms = true;
}

export function clearGroove(gd) {
  for (const array of allArrays(gd)) array.fill(false);
  gd.showToms = false;
}

/** Set the tempo in counted beats per minute (see grooveBpm); returns it. */
export function setTempo(gd, bpm) {
  const n = Math.round(Number(bpm));
  if (Number.isNaN(n)) return grooveBpm(gd);
  const value = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, n));
  gd.tempo = Math.round(value * beatQuarters(gd));
  return value;
}

/** Notes on the tom or crash lanes, which keep the full kit shown. */
export function hasTomNotes(gd) {
  return gd.toms_array.some(hasNotes) || crashLanes(gd).some(hasNotes);
}

/** Show/hide the tom lanes; they stay shown while any tom has notes. */
export function setFullKit(gd, on) {
  gd.showToms = on || hasTomNotes(gd);
  return gd.showToms;
}

/** Rebuild every lane measure-by-measure with a new slot count. */
function reshape(gd, newPerMeasure, mapIndex) {
  const oldPerMeasure = gd.notesPerMeasure;
  for (const array of allArrays(gd)) {
    const old = array.slice();
    array.length = 0;
    for (let m = 0; m < gd.numberOfMeasures; m++) {
      for (let i = 0; i < newPerMeasure; i++) {
        const from = mapIndex(i);
        array.push(from === null ? false : old[m * oldPerMeasure + from] || false);
      }
    }
  }
  gd.notesPerMeasure = newPerMeasure;
}

/**
 * Change the subdivision (e.g. 1/8 ↔ 1/16). Notes keep their musical position;
 * refuses (no change) if a coarser grid would drop notes, or the two grids
 * don't line up (straight ↔ triplet).
 */
export function setDivision(gd, division) {
  if (division === gd.timeDivision) return { ok: true };
  if (isTripletDivision(division) !== isTripletDivision(gd.timeDivision)) {
    return { ok: false, reason: 'triplets' };
  }
  const oldPer = gd.notesPerMeasure;
  const newPer = calc_notes_per_measure(division, gd.numBeats, gd.noteValue);
  if (!Number.isInteger(newPer)) return { ok: false, reason: 'unsupported' };

  if (newPer > oldPer) {
    const factor = newPer / oldPer;
    if (!Number.isInteger(factor)) return { ok: false, reason: 'unsupported' };
    reshape(gd, newPer, (i) => (i % factor === 0 ? i / factor : null));
  } else {
    const factor = oldPer / newPer;
    if (!Number.isInteger(factor)) return { ok: false, reason: 'unsupported' };
    const wouldDrop = audibleArrays(gd).some((array) =>
      array.some((token, index) => token && (index % oldPer) % factor !== 0)
    );
    if (wouldDrop) return { ok: false, reason: 'would-drop-notes' };
    reshape(gd, newPer, (i) => i * factor);
  }
  gd.timeDivision = division;
  return { ok: true };
}

/**
 * Change the time signature. Each measure keeps its notes from the start; a
 * shorter measure would cut notes off the end, which needs { force: true }.
 */
export function setTimeSignature(gd, top, bottom, { force = false } = {}) {
  // Triplet grids (12, 24, 48: from a URL or a Song JSON file) stay in simple
  // meters; in an 8th-note meter the tuplets would be duplets.
  if (isTripletDivision(gd.timeDivision) && bottom !== 4) {
    return { ok: false, reason: 'unsupported' };
  }
  // An 8th-note meter has no 1/4 grid: move to 1/8 first (loses nothing).
  if (gd.timeDivision === 4 && bottom !== 4) {
    const copy = structuredClone(gd);
    setDivision(copy, 8);
    const result = setTimeSignature(copy, top, bottom, { force });
    if (result.ok) Object.assign(gd, copy);
    return result;
  }
  // Keep the same note value per slot (an 8th stays an 8th) where possible.
  const slotValue = gd.timeDivision;
  const newPer = calc_notes_per_measure(slotValue, top, bottom);
  if (!Number.isInteger(newPer) || newPer < 1) return { ok: false, reason: 'unsupported' };
  const oldPer = gd.notesPerMeasure;
  if (newPer < oldPer && !force) {
    const wouldDrop = audibleArrays(gd).some((array) =>
      array.some((token, index) => token && index % oldPer >= newPer)
    );
    if (wouldDrop) return { ok: false, reason: 'would-drop-notes' };
  }
  const bpm = grooveBpm(gd);
  reshape(gd, newPer, (i) => (i < oldPer ? i : null));
  gd.numBeats = top;
  gd.noteValue = bottom;
  setTempo(gd, bpm); // the BPM on screen stays (it may now count dotted quarters)
  return { ok: true };
}

export function addMeasure(gd) {
  if (gd.numberOfMeasures >= constant_MAX_MEASURES) return { ok: false, reason: 'max-measures' };
  for (const array of allArrays(gd)) {
    for (let i = 0; i < gd.notesPerMeasure; i++) array.push(false);
  }
  gd.numberOfMeasures++;
  return { ok: true };
}

/** Remove the last measure; needs { force: true } if it has notes. */
export function removeMeasure(gd, { force = false } = {}) {
  if (gd.numberOfMeasures <= 1) return { ok: false, reason: 'min-measures' };
  const start = (gd.numberOfMeasures - 1) * gd.notesPerMeasure;
  if (!force && audibleArrays(gd).some((array) => array.slice(start).some(Boolean))) {
    return { ok: false, reason: 'would-drop-notes' };
  }
  for (const array of allArrays(gd)) array.length = start;
  gd.numberOfMeasures--;
  return { ok: true };
}

/** Counting labels for one measure: 1 & 2 &, 1 e & a, 1 trip let, … */
export function beatLabels(gd) {
  const perBeat = gd.notesPerMeasure / mainBeats(gd);
  const names =
    (isCompoundMeter(gd.numBeats, gd.noteValue)
      ? { 3: ['', 'la', 'li'], 6: ['', 'ta', 'la', 'ta', 'li', 'ta'] }
      : {
          1: [''],
          2: ['', '&'],
          3: ['', 'trip', 'let'],
          4: ['', 'e', '&', 'a'],
          6: ['', 'ta', 'ta', '&', 'ta', 'ta'],
          8: ['', '·', 'e', '·', '&', '·', 'a', '·'],
        })[perBeat] || null;
  const labels = [];
  for (let i = 0; i < gd.notesPerMeasure; i++) {
    const beat = Math.floor(i / perBeat) + 1;
    const sub = i % perBeat;
    if (sub === 0) labels.push(String(beat));
    else labels.push(names ? names[sub] : '·');
  }
  return labels;
}

/** Display label for a subdivision value ("1/8", "1/16", "1/8 trip", …). */
export function divisionLabel(division) {
  if (isTripletDivision(division)) return `1/${(division / 3) * 2} trip`;
  return `1/${division}`;
}

/**
 * An empty groove: `measures` measures of rests in the given meter and
 * subdivision.
 * @returns {import('../grooveData.js').GrooveData}
 */
export function emptyGroove({ top = 4, bottom = 4, division = 8, measures = 1, tempo = 80 } = {}) {
  const perMeasure = calc_notes_per_measure(division, top, bottom);
  const tab = '|' + `${'-'.repeat(perMeasure)}|`.repeat(measures);
  return parseGroove(
    `?TimeSig=${top}/${bottom}&Div=${division}&Tempo=${tempo}&Measures=${measures}` +
      `&H=${tab}&S=${tab}&K=${tab}`
  );
}

/**
 * A copy of `count` measures of a groove starting at measure `from` (0-based).
 * The original is not modified.
 * @returns {import('../grooveData.js').GrooveData}
 */
export function sliceMeasures(gd, from, count) {
  const start = from * gd.notesPerMeasure;
  const end = (from + count) * gd.notesPerMeasure;
  const slice = (array) => array.slice(start, end);
  return {
    ...gd,
    numberOfMeasures: count,
    hh_array: slice(gd.hh_array),
    snare_array: slice(gd.snare_array),
    kick_array: slice(gd.kick_array),
    sticking_array: slice(gd.sticking_array),
    toms_array: gd.toms_array.map(slice),
    crashes_array: crashLanes(gd).map(slice),
  };
}

/**
 * The grooves one after another as one groove (same meter and subdivision
 * assumed); its other settings come from the first. The inputs are not modified.
 * @returns {import('../grooveData.js').GrooveData}
 */
export function concatGrooves(grooves) {
  const [first] = grooves;
  const join = (pick) => grooves.flatMap(pick);
  return {
    ...first,
    numberOfMeasures: grooves.reduce((sum, gd) => sum + gd.numberOfMeasures, 0),
    hh_array: join((gd) => gd.hh_array),
    snare_array: join((gd) => gd.snare_array),
    kick_array: join((gd) => gd.kick_array),
    sticking_array: join((gd) => gd.sticking_array),
    toms_array: first.toms_array.map((_, t) => join((gd) => gd.toms_array[t])),
    crashes_array: [0, 1].map((c) => join((gd) => crashLanes(gd)[c])),
    showToms: grooves.some((gd) => gd.showToms),
  };
}
