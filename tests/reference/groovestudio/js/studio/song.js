// Songs (pure logic; no DOM, no audio).
//
// A song is a list of parts (Intro, Verse, Chorus…). Each part has a name, is
// played 1–4 times, and holds blocks of 1–2 measures: the editor shows one
// block (2 measures) at a time. One tempo, time signature and subdivision for
// the whole song. A block's notes are a Groove Scribe query string, like a
// saved groove, so every groove editing op works on a block and articulations
// survive.
//
// On the sheet each part starts a new line; a part played more than once is
// enclosed in repeat barlines, with "×3"/"×4" above the end when played 3+ times.

import {
  parseGroove,
  grooveToQuery,
  emptyGroove,
  sliceMeasures,
  concatGrooves,
  setDivision,
  setTimeSignature,
  setTempo,
  isCompoundMeter,
  TEMPO_MIN,
  TEMPO_MAX,
} from './grooveModel.js';

const SONG_VERSION = 1;
const BLOCK_MEASURES = 2;
export const REPEAT_OPTIONS = [1, 2, 3, 4];
const MAX_REPEAT = 8;
const MAX_LABEL = 40;
const MAX_BLOCKS = 200;

/**
 * @typedef {Object} SongBlock
 * @property {string} id
 * @property {string} query   The block's notes: Groove Scribe query, 1–2 measures.
 *
 * @typedef {Object} SongPart
 * @property {string} id
 * @property {string} label   Part name shown above its first measure ('' for none).
 * @property {number} repeat  Times the part is played (1–8).
 * @property {SongBlock[]} blocks
 *
 * @typedef {Object} Song
 * @property {number} version
 * @property {number} numBeats
 * @property {number} noteValue
 * @property {number} division
 * @property {number} tempo
 * @property {boolean} metronome
 * @property {boolean} showTempo  Write the tempo ("♩ = 80") at the top of the sheet.
 * @property {SongPart[]} parts
 */

function makeId(prefix) {
  const words = globalThis.crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}-${Array.from(words, (w) => w.toString(36)).join('')}`;
}

const clampTempo = (n) => Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(n)));
const cleanLabel = (label) =>
  String(label ?? '')
    .replace(/["\n\r]/g, '')
    .trim()
    .slice(0, MAX_LABEL);
const clampRepeat = (n) => Math.min(MAX_REPEAT, Math.max(1, Math.round(Number(n) || 1)));

const blockCount = (song) => song.parts.reduce((sum, part) => sum + part.blocks.length, 0);

function emptyBlock(song, measures = BLOCK_MEASURES) {
  const gd = emptyGroove({
    top: song.numBeats,
    bottom: song.noteValue,
    division: song.division,
    measures,
  });
  return { id: makeId('b'), query: grooveToQuery(gd) };
}

const blockFrom = (gd) => ({ id: makeId('b'), query: grooveToQuery({ ...gd, title: '' }) });

function makePart(blocks, { label = '', repeat = 1 } = {}) {
  return { id: makeId('p'), label: cleanLabel(label), repeat: clampRepeat(repeat), blocks };
}

/** A new song: one part with one empty 2-measure block. */
export function newSong({ numBeats = 4, noteValue = 4, division = 8, tempo = 80 } = {}) {
  const song = {
    version: SONG_VERSION,
    numBeats,
    noteValue,
    division,
    tempo,
    metronome: false,
    showTempo: true,
    parts: [],
  };
  song.parts.push(makePart([emptyBlock(song)]));
  return song;
}

/** A block's notes as a GrooveData at the song's tempo. */
export function blockGroove(song, block) {
  const gd = parseGroove(block.query);
  setTempo(gd, song.tempo); // song.tempo counts beats (dotted quarters in 6/8)
  gd.title = '';
  gd.metronomeFrequency = song.metronome ? 4 : 0;
  return gd;
}

/** Store edited notes for block `b` of part `p`. */
export function setBlockGroove(song, p, b, gd) {
  const part = song.parts[p];
  part.blocks[b] = { ...part.blocks[b], query: grooveToQuery({ ...gd, title: '' }) };
}

// ------------------------------------------------------------------- parts

/** Add a part (one empty block) after part `p`; returns its index. */
export function addPart(song, p) {
  if (blockCount(song) >= MAX_BLOCKS) return { ok: false, reason: 'max-blocks' };
  song.parts.splice(p + 1, 0, makePart([emptyBlock(song)]));
  return { ok: true, part: p + 1 };
}

/** Add a copy of part `p` (same name, notes and repeats) right after it. */
export function copyPart(song, p) {
  const source = song.parts[p];
  if (blockCount(song) + source.blocks.length > MAX_BLOCKS) {
    return { ok: false, reason: 'max-blocks' };
  }
  const blocks = source.blocks.map((b) => ({ id: makeId('b'), query: b.query }));
  song.parts.splice(p + 1, 0, makePart(blocks, source));
  return { ok: true, part: p + 1 };
}

export function deletePart(song, p) {
  if (song.parts.length <= 1) return { ok: false, reason: 'last-part' };
  song.parts.splice(p, 1);
  return { ok: true, part: Math.min(p, song.parts.length - 1) };
}

/** Move part `p` by `delta` (−1 earlier, +1 later); returns its new index. */
export function movePart(song, p, delta) {
  const to = p + delta;
  if (to < 0 || to >= song.parts.length) return { ok: false, reason: 'edge' };
  const [part] = song.parts.splice(p, 1);
  song.parts.splice(to, 0, part);
  return { ok: true, part: to };
}

export function setPartRepeat(song, p, repeat) {
  song.parts[p] = { ...song.parts[p], repeat: clampRepeat(repeat) };
}

export function setPartLabel(song, p, label) {
  song.parts[p] = { ...song.parts[p], label: cleanLabel(label) };
}

// ------------------------------------------------------------------ blocks

/** Add 2 empty measures after block `b` of part `p`; returns the new block's index. */
export function addBars(song, p, b) {
  if (blockCount(song) >= MAX_BLOCKS) return { ok: false, reason: 'max-blocks' };
  song.parts[p].blocks.splice(b + 1, 0, emptyBlock(song));
  return { ok: true, block: b + 1 };
}

/** Add a copy of block `b` right after it in the same part. */
export function copyBars(song, p, b) {
  if (blockCount(song) >= MAX_BLOCKS) return { ok: false, reason: 'max-blocks' };
  const { blocks } = song.parts[p];
  blocks.splice(b + 1, 0, { id: makeId('b'), query: blocks[b].query });
  return { ok: true, block: b + 1 };
}

/** Remove block `b` of part `p` (a part keeps at least one). */
export function deleteBars(song, p, b) {
  const { blocks } = song.parts[p];
  if (blocks.length <= 1) return { ok: false, reason: 'last-block' };
  blocks.splice(b, 1);
  return { ok: true, block: Math.min(b, blocks.length - 1) };
}

/**
 * Add a saved groove as a new part after part `p`, named after the groove,
 * 2 measures per block. It must be in the song's time signature; its
 * subdivision is converted when no notes are lost (8ths into a 16th song).
 * @returns {{ok: true, part: number} | {ok: false, reason: string}}
 */
export function insertGroove(song, p, source, label = '') {
  if (source.numBeats !== song.numBeats || source.noteValue !== song.noteValue) {
    return { ok: false, reason: 'time-signature' };
  }
  const gd = {
    ...source,
    hh_array: source.hh_array.slice(),
    snare_array: source.snare_array.slice(),
    kick_array: source.kick_array.slice(),
    sticking_array: source.sticking_array.slice(),
    toms_array: source.toms_array.map((a) => a.slice()),
    crashes_array: source.crashes_array?.map((a) => a.slice()),
  };
  const converted = setDivision(gd, song.division);
  if (!converted.ok) return { ok: false, reason: converted.reason };
  const blocks = [];
  for (let m = 0; m < gd.numberOfMeasures; m += BLOCK_MEASURES) {
    blocks.push(blockFrom(sliceMeasures(gd, m, Math.min(BLOCK_MEASURES, gd.numberOfMeasures - m))));
  }
  if (blockCount(song) + blocks.length > MAX_BLOCKS) return { ok: false, reason: 'max-blocks' };
  song.parts.splice(p + 1, 0, makePart(blocks, { label }));
  return { ok: true, part: p + 1 };
}

// --------------------------------------------------------- song-wide settings

export function setSongTempo(song, bpm) {
  song.tempo = clampTempo(bpm);
}

// Apply a groove op to every block; all or nothing.
function applyToBlocks(song, op) {
  const parts = [];
  for (const part of song.parts) {
    const blocks = [];
    for (const block of part.blocks) {
      const gd = parseGroove(block.query);
      const result = op(gd);
      if (!result.ok) return result;
      blocks.push({ ...block, query: grooveToQuery({ ...gd, title: '' }) });
    }
    parts.push({ ...part, blocks });
  }
  song.parts = parts;
  return { ok: true };
}

/** Change every block's subdivision; refused if any block would lose notes. */
export function setSongDivision(song, division) {
  const result = applyToBlocks(song, (gd) => setDivision(gd, division));
  if (result.ok) song.division = division;
  return result;
}

/** Change the time signature; shortening measures needs { force: true } if notes would be cut. */
export function setSongTimeSignature(song, top, bottom, options) {
  const result = applyToBlocks(song, (gd) => setTimeSignature(gd, top, bottom, options));
  if (result.ok) {
    song.numBeats = top;
    song.noteValue = bottom;
    // setTimeSignature moves a 1/4 grid to 1/8 in an 8th-note meter.
    if (song.division === 4 && bottom !== 4) song.division = 8;
  }
  return result;
}

// --------------------------------------------------------------- measuring

const measuresOf = (block) => parseGroove(block.query).numberOfMeasures;
export const partMeasures = (part) => part.blocks.reduce((sum, b) => sum + measuresOf(b), 0);

/** Measures written on the sheet, and played (with repeats). */
export function songLength(song) {
  let written = 0;
  let played = 0;
  for (const part of song.parts) {
    const m = partMeasures(part);
    written += m;
    played += m * part.repeat;
  }
  return { written, played };
}

/** "Song · 90 BPM · 4/4 · 24 measures" (as played). */
export function summarizeSong(song) {
  const { played } = songLength(song);
  return `Song · ${songBpmText(song)} · ${song.numBeats}/${song.noteValue} · ${played} measure${played === 1 ? '' : 's'}`;
}

/** "90 BPM", or "60 BPM (♩.)" when the song counts dotted quarters. */
export function songBpmText(song) {
  return `${song.tempo} BPM${isCompoundMeter(song.numBeats, song.noteValue) ? ' (♩.)' : ''}`;
}

/** First measure (0-based, on the sheet) of block `b` in part `p`. */
export function measureIndexOf(song, p, b) {
  let index = 0;
  for (let i = 0; i < p; i++) index += partMeasures(song.parts[i]);
  for (let j = 0; j < b; j++) index += measuresOf(song.parts[p].blocks[j]);
  return index;
}

// ------------------------------------------------------- playing and notation

/** The whole song as one groove, every part once (for the sheet). */
export function writtenGroove(song) {
  const grooves = song.parts.flatMap((part) => part.blocks.map((b) => blockGroove(song, b)));
  return { ...concatGrooves(grooves), title: '' };
}

/** The whole song as played: each part as many times as it repeats. */
export function playedGroove(song) {
  const grooves = song.parts.flatMap((part) => {
    const once = part.blocks.map((b) => blockGroove(song, b));
    return Array.from({ length: part.repeat }, () => once).flat();
  });
  return { ...concatGrooves(grooves), title: '' };
}

/** A part as played on its own (e.g. to loop it while practicing). */
export function partGroove(song, p) {
  const part = song.parts[p];
  return { ...concatGrooves(part.blocks.map((b) => blockGroove(song, b))), title: '' };
}

/**
 * Where the playhead is, from the playback position (0–1) through the played
 * song: part, time through it (0-based), block, and the measure on the sheet.
 */
export function playheadAt(song, position) {
  const sequence = [];
  let sheetStart = 0;
  song.parts.forEach((part, p) => {
    for (let pass = 0; pass < part.repeat; pass++) {
      let sheet = sheetStart;
      part.blocks.forEach((block, b) => {
        for (let m = 0; m < measuresOf(block); m++)
          sequence.push({ part: p, pass, block: b, measure: sheet++ });
      });
    }
    sheetStart += partMeasures(part);
  });
  const at = Math.min(sequence.length - 1, Math.max(0, Math.floor(position * sequence.length)));
  return sequence[at];
}

// A measure's ABC line without its closing barline.
function measureBody(line) {
  let body = line.trimEnd();
  while (body.endsWith('|')) body = body.slice(0, -1);
  return body.trimEnd();
}

// Text above a part's first bar, placed with abc2svg's "@x,y" annotations so it
// starts at the left of the staff: x is relative to the part's first note (the
// note after its |: barline, if it has one), y to the bottom staff line. The
// text is never put on the |: itself: abc2svg drops text before a |: that
// follows a :| (two parts played twice, one after the other).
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
const SPACE = '\u00a0'; // abc2svg collapses plain spaces
// $1 part names (smaller, italic), $2 the tempo's note symbol (larger).
const SHEET_FONTS = ['%%setfont-1 calibri-Italic 13', '%%setfont-2 calibri 22'];

/** "♩ = 80", or "♩. = 60" in a compound meter, for the top of the sheet. */
function tempoMark(song) {
  const note = isCompoundMeter(song.numBeats, song.noteValue) ? '\u2669.' : '\u2669';
  return `$2${note}$0 = ${song.tempo}`;
}

// The text rows above a part's first bar, top row first.
function headingRows(part, tempo) {
  const rows = [];
  if (part.repeat >= 3) rows.push(`Play ${part.repeat}x`);
  const row = [tempo, part.label && `$1${part.label}$0`].filter(Boolean);
  if (row.length) rows.push(row.join(SPACE.repeat(3)));
  return rows;
}

// `lift`: this many rows higher, over the sticking letters written above the bar.
function heading(rows, x, lift = 0) {
  const y = TEXT_Y + lift * ROW_HEIGHT;
  return rows
    .map((text, i) => `"@${x},${y + (rows.length - 1 - i) * ROW_HEIGHT} ${text}"`)
    .join('');
}

// Whether a measure of the stickings voice writes a sticking ("R", "L"…) above
// any of its notes. The part's name over its first notes would print over one;
// it may run past the first beat, so any sticking in the measure lifts it.
const hasSticking = (measure) => /"(?!@)[^"]+"/.test(measure);

// Where a part's text starts, relative to its first note.
function headingX({ repeatSigns, firstPart, midLine }) {
  if (repeatSigns) {
    if (midLine) return TEXT_X.midLineRepeat;
    return firstPart ? TEXT_X.firstRepeat : TEXT_X.repeat;
  }
  if (midLine) return TEXT_X.midLine;
  return firstPart ? TEXT_X.firstLine : TEXT_X.line;
}

// One voice's measures for one part, each with its closing barline. Played
// twice: repeat barlines around the part. Three times or more: "Play Nx" above
// the first bar and a double barline at the end, no repeat signs. The first
// voice carries the text above the first bar: "Play Nx" on top, then the tempo
// (the sheet's first part only) and the part name. `midLine`: the part starts
// inside a line (continuous sheets), so the text starts at its first bar
// instead of at the left of the staff.
function partSheetMeasures(bodies, part, { labels, lastPart, firstPart, tempo, midLine }) {
  const measures = bodies.slice();
  const last = measures.length - 1;
  const repeatSigns = part.repeat === 2;
  const rows = labels ? headingRows(part, tempo) : [];
  if (repeatSigns || rows.length) {
    const x = headingX({ repeatSigns, firstPart, midLine });
    const lift = hasSticking(measures[0]) ? 1 : 0;
    measures[0] = (repeatSigns ? '|:' : '') + heading(rows, x, lift) + measures[0];
  }
  let end = '|';
  if (repeatSigns) end = ':|';
  else if (lastPart || part.repeat >= 3) end = '||';
  return measures.map((m, k) => m + (k === last ? end : '|'));
}

// Two measures next to each other on one line. A part that starts with repeat
// signs replaces the barline before it ("|" or "||" becomes "|:"), or joins the
// previous part's closing repeat (":|" and "|:" become "::").
function joinMeasures(before, after) {
  if (!after.startsWith('|:')) return before + after;
  const rest = after.slice(2);
  if (before.endsWith(':|')) return `${before.slice(0, -2)}::${rest}`;
  let end = before.length;
  while (before[end - 1] === '|') end--;
  return `${before.slice(0, end)}|:${rest}`;
}

/**
 * Turn the ABC of writtenGroove (rendered one measure per line) into the
 * song's sheet: each part on new lines of `perLine` measures, with repeat
 * barlines for 2x, "Play Nx" for 3+ times, part names and (if the song shows
 * it) the tempo. `continuous` (the PDF): every line holds `perLine` measures,
 * and a part may start inside a line. Returns the ABC unchanged if its shape
 * is unexpected.
 */
export function songAbc(abc, song, { perLine = 4, continuous = false } = {}) {
  const counts = song.parts.map(partMeasures);
  const total = counts.reduce((a, b) => a + b, 0);
  const tempo = song.showTempo ? tempoMark(song) : '';
  const lines = abc.split('\n');
  const out = [];
  let i = 0;
  let voice = 0;
  while (i < lines.length) {
    const line = lines[i++];
    if (line.startsWith('%%staves')) out.push(...SHEET_FONTS);
    out.push(line);
    if (!line.startsWith('V:')) continue;
    while (i < lines.length && lines[i].startsWith('%%')) out.push(lines[i++]);
    const music = lines.slice(i, i + total);
    if (music.length !== total || music.some((m) => !m.trimEnd().endsWith('|'))) return abc;
    i += total;
    let at = 0;
    const sheet = []; // continuous: the whole voice's measures, in order
    song.parts.forEach((part, p) => {
      const measures = partSheetMeasures(music.slice(at, at + counts[p]).map(measureBody), part, {
        labels: voice === 0,
        lastPart: p === song.parts.length - 1,
        firstPart: p === 0,
        tempo: p === 0 ? tempo : '', // the tempo is written over the first part only
        midLine: continuous && at % perLine !== 0,
      });
      at += counts[p];
      if (continuous) sheet.push(...measures);
      else out.push(...chunks(measures, perLine).map((c) => c.join('')));
    });
    out.push(...chunks(sheet, perLine).map((c) => c.reduce(joinMeasures)));
    voice++;
  }
  return out.join('\n');
}

function chunks(list, size) {
  const out = [];
  for (let start = 0; start < list.length; start += size) out.push(list.slice(start, start + size));
  return out;
}

/** Line of music (0-based) each sheet measure lands on with songAbc's layout. */
export function sheetLines(song, { perLine = 4 } = {}) {
  const lineOf = [];
  let line = 0;
  for (const part of song.parts) {
    const m = partMeasures(part);
    for (let k = 0; k < m; k++) lineOf.push(line + Math.floor(k / perLine));
    line += Math.ceil(m / perLine);
  }
  return lineOf;
}

// ------------------------------------------------------------- validation

function validBlock(b, song) {
  if (!b || typeof b.query !== 'string' || !b.query.startsWith('?')) return null;
  let gd;
  try {
    gd = parseGroove(b.query);
  } catch {
    return null;
  }
  const fits =
    gd.numBeats === song.numBeats &&
    gd.noteValue === song.noteValue &&
    gd.timeDivision === song.division &&
    gd.numberOfMeasures >= 1 &&
    gd.numberOfMeasures <= BLOCK_MEASURES;
  return fits
    ? { id: typeof b.id === 'string' && b.id ? b.id : makeId('b'), query: b.query }
    : null;
}

/**
 * A valid song from stored or restored data, or null. Blocks that don't parse
 * or don't match the song's meter and subdivision are dropped, then parts
 * left empty.
 * @returns {Song | null}
 */
export function normalizeSong(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.parts)) return null;
  const song = {
    version: SONG_VERSION,
    numBeats: Number(raw.numBeats),
    noteValue: Number(raw.noteValue),
    division: Number(raw.division),
    tempo: clampTempo(Number(raw.tempo) || 80),
    metronome: raw.metronome === true,
    showTempo: raw.showTempo !== false,
    parts: [],
  };
  const sizes = [song.numBeats, song.noteValue, song.division];
  if (!sizes.every((n) => Number.isInteger(n) && n > 0)) return null;
  let room = MAX_BLOCKS;
  for (const p of raw.parts) {
    const blocks = Array.isArray(p?.blocks)
      ? p.blocks
          .map((b) => validBlock(b, song))
          .filter(Boolean)
          .slice(0, room)
      : [];
    if (!blocks.length) continue;
    room -= blocks.length;
    song.parts.push({
      id: typeof p.id === 'string' && p.id ? p.id : makeId('p'),
      label: cleanLabel(p.label),
      repeat: clampRepeat(p.repeat),
      blocks,
    });
  }
  return song.parts.length ? song : null;
}
