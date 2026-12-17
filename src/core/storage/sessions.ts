// SPDX-License-Identifier: GPL-2.0-only
/**
 * Practice history (PLAN Phase 6, DATA_FORMAT §5 `sessions`): one session per visit to a
 * song's practice view in which it was played, with how long and how fast.
 */
import { completed, done, Store } from './db.ts';

export interface PracticeSession {
  schemaVersion: 1;
  id: string;
  projectId: string;
  /** When the visit started, and when it was last saved (epoch ms). */
  startedAt: number;
  endedAt: number;
  /** Seconds the song was playing (count-ins and loop gaps included). */
  playedSec: number;
  /** The slowest and fastest speed heard (playback rates). */
  slowestRate: number;
  fastestRate: number;
  /** Played with the recording (else the score's drums only). */
  withRecording: boolean;
}

/** A visit played less than this is not kept: a quick listen, not practice. */
export const MIN_SESSION_SEC = 10;
/**
 * The most time counted between two looks at the clock (state changes, saves every 30 s; a
 * hidden tab's timers may run only once a minute). A longer jump is the computer asleep with
 * the song still "playing", and counts only this much.
 */
export const MAX_STEP_SEC = 90;

export class SessionStore {
  private readonly db: IDBDatabase;
  private readonly store: Store<PracticeSession>;

  constructor(db: IDBDatabase) {
    this.db = db;
    this.store = new Store<PracticeSession>(db, 'sessions');
  }

  /** Save a session (again, as it grows: the same id). */
  put(session: PracticeSession): Promise<void> {
    return this.store.put(session);
  }

  /** Every session of every song (for the library's cards). */
  all(): Promise<PracticeSession[]> {
    return this.store.getAll();
  }

  /** A song's sessions, the latest first. */
  async listByProject(projectId: string): Promise<PracticeSession[]> {
    const index = this.db.transaction('sessions').objectStore('sessions').index('projectId');
    const all = await done(index.getAll(projectId) as IDBRequest<PracticeSession[]>);
    return all.sort((a, b) => b.startedAt - a.startedAt);
  }

  /** Remove a song's history (the song is deleted). */
  async removeProject(projectId: string): Promise<void> {
    const tx = this.db.transaction('sessions', 'readwrite');
    const store = tx.objectStore('sessions');
    const request = store.index('projectId').getAllKeys(projectId);
    request.onsuccess = () => {
      for (const key of request.result) store.delete(key);
    };
    await completed(tx);
  }
}

/**
 * A visit being tracked: fed the playback state as it changes, it adds up the time playing
 * and the speeds heard. `session()` is what to save so far (null while under the minimum).
 * Time is counted from one look at the clock to the next, each step at most MAX_STEP_SEC.
 */
export class SessionTracker {
  /** Playing: when the time playing was last counted up to (else null). */
  private countedTo: number | null = null;
  private playedMs = 0;
  private slowest = Infinity;
  private fastest = -Infinity;
  private recording = false;
  private lastAt: number;

  private readonly id: string;
  private readonly projectId: string;
  private readonly startedAt: number;

  constructor(id: string, projectId: string, startedAt: number) {
    this.id = id;
    this.projectId = projectId;
    this.startedAt = startedAt;
    this.lastAt = startedAt;
  }

  get playing(): boolean {
    return this.countedTo !== null;
  }

  /** Count the time playing up to `now`. */
  private count(now: number): void {
    if (this.countedTo === null) return;
    this.playedMs += Math.min(MAX_STEP_SEC * 1000, Math.max(0, now - this.countedTo));
    this.countedTo = Math.max(this.countedTo, now);
  }

  /** The playback state at `now` (epoch ms). */
  update(
    { playing, rate, recording }: { playing: boolean; rate: number; recording: boolean },
    now: number,
  ): void {
    this.lastAt = now;
    this.count(now);
    if (playing) {
      this.countedTo ??= now;
      this.slowest = Math.min(this.slowest, rate);
      this.fastest = Math.max(this.fastest, rate);
      this.recording ||= recording;
    } else {
      this.countedTo = null;
    }
  }

  /** The session so far (time playing counted up to `now`), or null if too short to keep. */
  session(now = this.lastAt): PracticeSession | null {
    this.count(now);
    const playedSec = Math.round(this.playedMs / 1000);
    if (playedSec < MIN_SESSION_SEC) return null;
    return {
      schemaVersion: 1,
      id: this.id,
      projectId: this.projectId,
      startedAt: this.startedAt,
      endedAt: now,
      playedSec,
      slowestRate: this.slowest,
      fastestRate: this.fastest,
      withRecording: this.recording,
    };
  }
}

export interface HistorySummary {
  sessions: number;
  totalSec: number;
  lastAt: number | null;
  /** The last 7 days. */
  weekSessions: number;
  weekSec: number;
}

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Totals of a song's sessions. */
export function summarize(sessions: PracticeSession[], now = Date.now()): HistorySummary {
  const week = sessions.filter((s) => s.endedAt > now - WEEK_MS);
  return {
    sessions: sessions.length,
    totalSec: sessions.reduce((sum, s) => sum + s.playedSec, 0),
    lastAt: sessions.reduce<number | null>((last, s) => Math.max(last ?? 0, s.endedAt), null),
    weekSessions: week.length,
    weekSec: week.reduce((sum, s) => sum + s.playedSec, 0),
  };
}
