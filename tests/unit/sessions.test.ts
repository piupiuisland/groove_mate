// SPDX-License-Identifier: GPL-2.0-only
// Phase 6C: practice history. A visit's time playing and speeds, kept per song.
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { newProject } from '../../src/core/storage/project.ts';
import { ProjectLibrary } from '../../src/core/storage/projects.ts';
import {
  SessionTracker,
  summarize,
  type PracticeSession,
} from '../../src/core/storage/sessions.ts';
import { daysAgo, historyLine, practiceTime, speedRange } from '../../src/ui/library/format.ts';

const S = 1000;

describe('session tracker', () => {
  it('adds up the time playing and the speeds heard; Pause does not count', () => {
    const t = new SessionTracker('s1', 'p1', 0);
    t.update({ playing: true, rate: 0.7, recording: false }, 5 * S);
    t.update({ playing: true, rate: 0.8, recording: true }, 20 * S);
    t.update({ playing: false, rate: 0.8, recording: true }, 35 * S); // paused
    t.update({ playing: true, rate: 0.75, recording: true }, 95 * S);
    expect(t.session(100 * S)).toEqual({
      schemaVersion: 1,
      id: 's1',
      projectId: 'p1',
      startedAt: 0,
      endedAt: 100 * S,
      playedSec: 35, // 30 s, then 5 s still playing
      slowestRate: 0.7,
      fastestRate: 0.8,
      withRecording: true,
    });
  });

  it('a computer asleep while playing counts at most 90 s, however long it slept', () => {
    const t = new SessionTracker('s1', 'p1', 0);
    t.update({ playing: true, rate: 1, recording: false }, 0);
    // Saved every 30 s while playing (a hidden tab: once a minute), all counted.
    for (const at of [30, 60, 120, 180]) t.session(at * S);
    expect(t.session(180 * S)?.playedSec).toBe(180);
    // The lid closed for 9 hours, then Stop: the jump counts 90 s.
    t.update({ playing: false, rate: 1, recording: false }, 180 * S + 9 * 3600 * S);
    expect(t.session()?.playedSec).toBe(270);
  });

  it('a visit played under 10 s is not kept', () => {
    const t = new SessionTracker('s1', 'p1', 0);
    expect(t.session(60 * S)).toBeNull();
    t.update({ playing: true, rate: 1, recording: false }, 0);
    t.update({ playing: false, rate: 1, recording: false }, 9 * S);
    expect(t.session(60 * S)).toBeNull();
  });
});

const session = (id: string, projectId: string, endedAt: number, playedSec: number) =>
  ({
    schemaVersion: 1,
    id,
    projectId,
    startedAt: endedAt - playedSec * S,
    endedAt,
    playedSec,
    slowestRate: 1,
    fastestRate: 1,
    withRecording: false,
  }) satisfies PracticeSession;

describe('history', () => {
  const DAY = 86_400 * S;
  const now = Date.UTC(2026, 11, 17, 12);

  it('sums all of it, and the last 7 days', () => {
    const list = [session('a', 'p', now - 1000, 600), session('b', 'p', now - 9 * DAY, 1200)];
    expect(summarize(list, now)).toEqual({
      sessions: 2,
      totalSec: 1800,
      lastAt: now - 1000,
      weekSessions: 1,
      weekSec: 600,
    });
  });

  it('is kept by song, latest first, and goes with its song', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const record = planFromSongJson(readFileSync('examples/basic-rock-beat.json', 'utf8'), 's.json')
      .items[0]!.record!;
    await library.add(await newProject(record, 'groove-studio-backup', 1, 'p'));
    await library.sessions.put(session('a', 'p', 10 * S, 60));
    await library.sessions.put(session('b', 'p', 20 * S, 60));
    await library.sessions.put(session('c', 'q', 30 * S, 60));
    // Saved again as it grows: the same id, updated.
    await library.sessions.put(session('a', 'p', 15 * S, 120));
    expect((await library.sessions.listByProject('p')).map((s) => [s.id, s.playedSec])).toEqual([
      ['b', 60],
      ['a', 120],
    ]);
    await library.delete('p');
    expect(await library.sessions.listByProject('p')).toEqual([]);
    expect((await library.sessions.all()).map((s) => s.id)).toEqual(['c']);
  });

  it('reads plainly', () => {
    expect(practiceTime(20)).toBe('under a minute');
    expect(practiceTime(45 * 60)).toBe('45 min');
    expect(practiceTime(70 * 60)).toBe('1 h 10 min');
    expect(practiceTime(120 * 60)).toBe('2 h');
    expect(daysAgo(now - 3600 * S, now)).toBe('today');
    expect(daysAgo(now - DAY, now)).toBe('yesterday');
    expect(daysAgo(now - 3 * DAY, now)).toBe('3 days ago');
    expect(speedRange(0.7, 0.9)).toBe('70–90%');
    expect(speedRange(1, 1)).toBe('100%');
    const one = summarize([session('a', 'p', now, 600)], now);
    expect(historyLine(one, now)).toBe('Practised today · once, 10 min');
  });
});
