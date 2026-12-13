// Spike S1 (throwaway): does abc2svg 1.3.2 give a time for every note, and can
// each note's time be joined to its SVG box via istart?
// Usage: node spikes/s1-abc2svg.mjs [../GrooveScribe-mobile]
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const GS = path.resolve(process.argv[2] ?? '../GrooveScribe-mobile');
const { JSDOM } = await import(path.join(GS, 'node_modules/jsdom/lib/api.js'));
const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/song.html' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const { GrooveUtils } = await import(path.join(GS, 'js/groove_utils.js'));
const S = await import(path.join(GS, 'js/studio/song.js'));
const M = await import(path.join(GS, 'js/studio/grooveModel.js'));

const ctx = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(path.join(GS, 'js/abc2svg-1.js'), 'utf8') + '\n;this.Abc = Abc;', ctx);

function render(abcSource) {
  const out = { svgs: [], boxes: [], symbols: [], errors: [], annoTypes: null };
  let svg = '';
  const user = {
    read_file: () => '',
    errmsg: (msg) => out.errors.push(msg),
    img_out: (s) => {
      svg += s;
      if (s.startsWith('</svg>')) {
        out.svgs.push(svg);
        svg = '';
      }
    },
    anno_start() {},
    anno_stop: (type, istart, iend, x, y, w, h) =>
      out.boxes.push({ type, istart, iend, x, y, w, h, line: out.svgs.length }),
    get_abcmodel(tsfirst, voice_tb, anno_type) {
      out.annoTypes = anno_type;
      out.voices = voice_tb.map((v) => v.id);
      for (let s = tsfirst; s; s = s.ts_next) {
        out.symbols.push({
          type: anno_type[s.type],
          time: s.time,
          dur: s.dur,
          istart: s.istart,
          iend: s.iend,
          v: s.v,
          grace: !!s.grace,
          keys: Object.keys(s),
        });
      }
    },
    page_format: true,
  };
  new ctx.Abc(user).tosvg('SOURCE', abcSource);
  return out;
}

const root = new URL('../', import.meta.url);
// Extra case: an 8th-triplet grid (12 slots in 4/4) with flams and drags (grace notes).
const triplets = {
  version: 1, numBeats: 4, noteValue: 4, division: 12, tempo: 90, metronome: false, showTempo: true,
  parts: [{ id: 'p-t', label: 'Shuffle', repeat: 3, blocks: [{ id: 'b-t', query:
    '?TimeSig=4/4&Div=12&Measures=2&H=|x-xx-xx-xx-x|x-xx-xx-xx-x|&S=|---f-----o--|--g-d-o-gO-o|&K=|o-----o-o---|o-----o-----|' }] }],
};
const cases = ['basic-rock-beat', 'song-structure', 'six-eight', 'teacher-arrangement', 'triplets'];
for (const file of cases) {
  const song = file === 'triplets' ? triplets
    : JSON.parse(readFileSync(new URL(`examples/${file}.json`, root), 'utf8')).grooves[0].song;
  const gu = new GrooveUtils();
  const written = S.writtenGroove(song);
  const abc1 = gu.createABCFromGrooveData(written, 800, {
    measuresPerLine: 1,
    stretchLast: false,
    beamBeats: M.beamBeats(written),
  });
  const abc = S.songAbc(abc1, song, { perLine: 4 });
  const r = render(abc);

  const notes = r.symbols.filter((s) => s.type === 'note');
  const bars = r.symbols.filter((s) => s.type === 'bar');
  const noteBoxes = r.boxes.filter((b) => b.type === 'note');
  const boxByStart = new Map(noteBoxes.map((b) => [b.istart, b]));
  const missingTime = notes.filter((s) => typeof s.time !== 'number');
  const missingStart = notes.filter((s) => typeof s.istart !== 'number');
  const unboxed = notes.filter((s) => !boxByStart.has(s.istart));
  const symStarts = new Set(notes.map((s) => s.istart));
  const orphanBoxes = noteBoxes.filter((b) => !symStarts.has(b.istart));

  // Measure length in abc2svg time units, from consecutive distinct bar times.
  const barTimes = [...new Set(bars.map((b) => b.time))].sort((a, b) => a - b);
  const measureLen = barTimes[1] - barTimes[0];
  const slots = written.notesPerMeasure;
  const slotLen = measureLen / slots;
  // Expected: written slot indices that hold any note on any lane.
  const lanes = [written.hh_array, written.snare_array, written.kick_array, ...written.toms_array,
    ...(written.crashes_array ?? [])];
  const expected = new Set();
  lanes.forEach((arr) => arr.forEach((n, i) => n && expected.add(i)));
  // Actual: slot index of each note symbol (time / slotLen), excluding Stickings voice.
  const stickV = r.voices.indexOf('Stickings');
  const actual = new Set();
  let offGrid = 0;
  for (const s of notes) {
    if (s.v === stickV) continue;
    const slot = s.time / slotLen;
    if (!Number.isInteger(slot)) offGrid++;
    actual.add(Math.round(slot));
  }
  const missing = [...expected].filter((i) => !actual.has(i));
  const extra = [...actual].filter((i) => !expected.has(i));

  console.log(`\n== ${file} (${song.numBeats}/${song.noteValue}, div ${song.division}, ` +
    `${written.numberOfMeasures} written measures)`);
  console.log(`  svg lines: ${r.svgs.length}, errors: ${r.errors.length}`, r.errors.slice(0, 3));
  console.log(`  voices: ${r.voices.join(', ')}; anno types: ${r.annoTypes.join(', ')}`);
  console.log(`  symbols: ${r.symbols.length}, notes: ${notes.length}, bars: ${bars.length}`);
  console.log(`  notes without time: ${missingTime.length}, without istart: ${missingStart.length}`);
  console.log(`  notes without an SVG box (by istart): ${unboxed.length}; boxes without a note: ${orphanBoxes.length}`);
  console.log(`  measure length: ${measureLen} units, slot: ${slotLen} units, off-grid notes: ${offGrid}`);
  console.log(`  note slots vs Groove Studio arrays: missing ${missing.length}, extra ${extra.length}`);
  const graces = r.symbols.filter((s) => s.grace || s.type === 'grace');
  const graceBoxes = r.boxes.filter((b) => b.type === 'grace');
  console.log(`  grace symbols in model: ${graces.length}, grace boxes: ${graceBoxes.length}`);
  console.log(`  box lines used: ${[...new Set(noteBoxes.map((b) => b.line))].join(',')}`);
  if (file === 'basic-rock-beat') console.log('  symbol fields:', notes[0].keys.join(' '));
}
