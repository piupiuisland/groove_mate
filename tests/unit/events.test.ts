// SPDX-License-Identifier: GPL-2.0-only
// Drum events: the same notes, velocities and times as Groove Studio's MIDI writer.
import { describe, expect, it } from 'vitest';
import * as C from '../../src/core/groove/constants.ts';
import { beatQuarters, parseGroove } from '../../src/core/groove/grooveModel.ts';
import { normalizeSong, playedGroove } from '../../src/core/groove/song.ts';
import { grooveEvents } from '../../src/core/score/events.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import { refMidiNotes, type RefMidiNote } from '../reference/groovestudio.ts';
import { cleanSong, queryCorpus, rng } from './groove-corpus.ts';

const MIDI_PPQ = 128;

type Groove = ReturnType<typeof parseGroove>;

/** Compare with Groove Studio, measure by measure: hits, clicks and open hi-hat chokes. */
function expectSameAsGrooveStudio(gd: Groove, label: string) {
  const ours = grooveEvents(gd);
  // The original's triplet slots are 10.666 ticks, not 10.6667: up to 0.00067 short each,
  // twice that for a slot lengthened by swing.
  const slots = ours.measureTicks / (PPQ / 12);
  const tolerance = 0.0014 * slots + 1e-6;
  // Groove Studio's engine plays `playable(gd)`: the click counts dotted quarters in 6/8.
  const ref = refMidiNotes({ ...structuredClone(gd), metronomeBeatQuarters: beatQuarters(gd) });
  const toMidi = (tick: number, m: number) => ((tick - m * ours.measureTicks) * MIDI_PPQ) / PPQ;
  // Times are compared within the original's measure: odd swing settings can push a note
  // past its bar line, in both.

  // Clicks have velocity 120 or 25; hi-hat lane metronome notes (76, 77) have 85.
  const isClick = (n: RefMidiNote) =>
    (n.note === C.MIDI_METRONOME_1 || n.note === C.MIDI_METRONOME_NORMAL) && n.velocity !== 85;
  const refOn = ref.filter((n) => n.on);
  for (const [mine, theirs] of [
    [ours.drums, refOn.filter((n) => !isClick(n))],
    [ours.clicks, refOn.filter(isClick)],
  ] as const) {
    expect(
      mine.map((e) => [e.note, e.velocity]),
      label,
    ).toEqual(theirs.map((n) => [n.note, n.velocity]));
    mine.forEach((e, k) => {
      const r = theirs[k]!;
      const at = r.time - r.measureStart;
      expect(Math.abs(toMidi(e.tick, r.measure) - at), label).toBeLessThan(tolerance);
    });
  }

  // Each choke is a note-off of 46 in the original at the same time.
  for (const open of ours.drums.filter((e) => e.chokeTick !== undefined)) {
    const off = ref.find(
      (n) =>
        !n.on &&
        n.note === C.MIDI_HIHAT_OPEN &&
        Math.abs(n.time - n.measureStart - toMidi(open.chokeTick!, n.measure)) < tolerance,
    );
    expect(off, `choke at ${open.chokeTick} in ${label}`).toBeDefined();
  }
}

const parsed = (query: string): Groove | null => {
  try {
    return parseGroove(query);
  } catch {
    return null; // a malformed escape: Groove Studio can't open it either
  }
};

describe('drum events', () => {
  it('match Groove Studio on 600 random grooves, with every metronome setting', () => {
    queryCorpus(600, 11).forEach((query, i) => {
      const gd = parsed(query);
      if (!gd) return;
      gd.metronomeFrequency = [0, 4, 8, 16][i % 4]!;
      if (i % 3 === 0) gd.swingPercent = [10, 25, 50, 99][i % 4]!;
      expectSameAsGrooveStudio(gd, query);
    });
  });

  it('match Groove Studio on played songs', () => {
    const r = rng(5);
    for (let n = 0; n < 40; n++) {
      const song = normalizeSong(cleanSong(r, n, 0).song)!;
      expectSameAsGrooveStudio(playedGroove(song), `song ${n}`);
    }
  });

  it('places a straight 8th rock beat exactly', () => {
    const gd = parseGroove('?TimeSig=4/4&Div=8&Measures=1&H=|xxxxxxxx|&S=|--o---o-|&K=|o---o---|');
    const { drums, measureTicks } = grooveEvents(gd, 0);
    expect(measureTicks).toBe(4 * PPQ);
    expect(drums.filter((e) => e.note === C.MIDI_HIHAT_NORMAL).map((e) => e.tick)).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (i * PPQ) / 2),
    );
    expect(drums.filter((e) => e.note === C.MIDI_KICK_NORMAL).map((e) => e.tick)).toEqual([
      0,
      2 * PPQ,
    ]);
  });

  it('swings the off-beats and chokes an open hi-hat at the next hi-hat', () => {
    const gd = parseGroove(
      '?TimeSig=4/4&Div=8&Swing=50&Measures=1&H=|o-xxxxxx|&S=|--------|&K=|--------|',
    );
    const { drums } = grooveEvents(gd, 0);
    const hh = drums.filter((e) => e.note !== C.MIDI_HIHAT_OPEN);
    expect(drums[0]).toMatchObject({ note: C.MIDI_HIHAT_OPEN, tick: 0, chokeTick: PPQ });
    // The & of 2 lands 3/4 of the way through the beat at 50% swing.
    expect(hh.map((e) => e.tick)).toEqual([
      PPQ,
      1.75 * PPQ,
      2 * PPQ,
      2.75 * PPQ,
      3 * PPQ,
      3.75 * PPQ,
    ]);
  });
});
