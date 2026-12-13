// SPDX-License-Identifier: GPL-2.0-only
// What Groove Mate plays and shows: a Groove Studio song as it is, or a single groove
// as a one-part song (so the rest of the app only handles songs).

import { grooveBpm, parseGroove } from '../groove/grooveModel.ts';
import type { GrooveRecord } from '../groove/library.ts';
import { SONG_VERSION, type Song } from '../groove/song.ts';

/** A song to play. For a single groove, its one block may hold up to 10 measures. */
export type Arrangement = Song;

/** The arrangement of a Groove Studio record (song or groove), or null if it has none. */
export function arrangementOf(record: GrooveRecord): Arrangement | null {
  if (record.kind === 'song') return record.song ?? null;
  if (!record.query) return null;
  const gd = parseGroove(record.query);
  return {
    version: SONG_VERSION,
    numBeats: gd.numBeats,
    noteValue: gd.noteValue,
    division: gd.timeDivision,
    tempo: grooveBpm(gd),
    metronome: gd.metronomeFrequency > 0,
    showTempo: true,
    parts: [
      // "main": the part id sync anchors use for a single groove (DATA_FORMAT §3.3).
      { id: 'main', label: '', repeat: 1, blocks: [{ id: 'main', query: record.query }] },
    ],
  };
}
