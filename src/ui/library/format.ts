// SPDX-License-Identifier: GPL-2.0-only
/** Text for song cards. */
import { songBpmText, songLength } from '../../core/groove/song';
import { arrangementOf } from '../../core/score/arrangement';
import type { Project } from '../../core/storage/project';

/** "4/4 · ♩ = 96 · 11 bars (15 with repeats)", or '' if the score can't be read. */
export function songInfo(project: Project): string {
  const song = arrangementOf(project.score.record);
  if (!song) return '';
  const { written, played } = songLength(song);
  const bars = `${written} bar${written === 1 ? '' : 's'}`;
  const repeats = played === written ? '' : ` (${played} with repeats)`;
  return `${song.numBeats}/${song.noteValue} · ${songBpmText(song)} · ${bars}${repeats}`;
}
