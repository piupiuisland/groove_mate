// SPDX-License-Identifier: GPL-2.0-only
/** Text for song cards. */
import { songBpmText, songLength } from '../../core/groove/song.ts';
import { arrangementOf } from '../../core/score/arrangement.ts';
import type { Project } from '../../core/storage/project.ts';
import type { HistorySummary } from '../../core/storage/sessions.ts';

/** "4/4 · ♩ = 96 · 11 bars (15 with repeats)", or '' if the score can't be read. */
export function songInfo(project: Project): string {
  const song = arrangementOf(project.score.record);
  if (!song) return '';
  const { written, played } = songLength(song);
  const bars = `${written} bar${written === 1 ? '' : 's'}`;
  const repeats = played === written ? '' : ` (${played} with repeats)`;
  return `${song.numBeats}/${song.noteValue} · ${songBpmText(song)} · ${bars}${repeats}`;
}

/** "45 min", "1 h 10 min", "under a minute". */
export function practiceTime(sec: number): string {
  const min = Math.round(sec / 60);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** "today", "yesterday", "3 days ago", or the date ("12 Nov 2026"), by calendar day. */
export function daysAgo(at: number, now = Date.now()): string {
  const day = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const days = day(now) - day(at);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** A speed range heard: "100%", "70–90%". */
export function speedRange(slowest: number, fastest: number): string {
  const p = (r: number) => Math.round(r * 100);
  return p(slowest) === p(fastest) ? `${p(slowest)}%` : `${p(slowest)}–${p(fastest)}%`;
}

/** A card's history line: "Practised today · 5 times, 1 h 10 min". */
export function historyLine(h: HistorySummary, now = Date.now()): string {
  const times = h.sessions === 1 ? 'once' : `${h.sessions} times`;
  return `Practised ${daysAgo(h.lastAt ?? now, now)} · ${times}, ${practiceTime(h.totalSec)}`;
}
