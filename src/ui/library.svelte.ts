// SPDX-License-Identifier: GPL-2.0-only
/** The song library as the views see it: projects from IndexedDB, kept in a rune. */
import { fileName, writeLibrary, writeSong, type SongData } from '../core/bundle/bundle.ts';
import { decodeInBrowser, peaksInWorker, readRecording } from '../core/bundle/recording.ts';
import type { RestoredSong } from '../core/bundle/restore.ts';
import { makeBackup } from '../core/groove/library.ts';
import {
  ImportError,
  planFromFile,
  projectsFromPlan,
  type ImportPlan,
} from '../core/bundle/import.ts';
import { audioKey, type Recording, type RecordingStore } from '../core/storage/recordings.ts';
import { formatBytes } from './practice/format.ts';
import { requestPersistentStorage } from '../pwa/register.ts';
import { ProjectLibrary } from '../core/storage/projects.ts';
import { newProject, type Level, type Project } from '../core/storage/project.ts';
import type { SyncMap } from '../core/sync/syncMap.ts';
import { summarize, type HistorySummary, type PracticeSession } from '../core/storage/sessions.ts';

/** Two versions of a song this close in length share a sync (a drumless mix of the master). */
const SAME_LENGTH_SEC = 1;

class LibraryState {
  // Raw: projects are replaced whole, never changed in place, and must stay plain objects
  // (IndexedDB cannot store Svelte's reactive proxies).
  projects = $state.raw<Project[]>([]);
  loaded = $state(false);
  /** Each song's practice history in short, by project id (songs never practised: none). */
  history = $state.raw<Map<string, HistorySummary>>(new Map());
  error = $state<string | null>(null);
  /** Set when storage can't be used until the user acts (reload, close another tab). */
  notice = $state<string | null>(null);
  private db: Promise<ProjectLibrary> | undefined;

  private open(): Promise<ProjectLibrary> {
    this.db ??= ProjectLibrary.open({
      onVersionChange: () => {
        this.notice =
          'A newer version of Groove Mate is open in another tab. Reload this page to keep using your library.';
      },
      onBlocked: () => {
        this.notice =
          'An older Groove Mate tab is still open. Close it, and your library opens here.';
      },
    }).then((db) => {
      this.notice = null;
      return db;
    });
    return this.db;
  }

  async refresh(): Promise<void> {
    try {
      const db = await this.open();
      this.projects = await db.list();
      this.history = histories(await db.sessions.all());
      this.error = null;
    } catch (e) {
      this.error = `The song library could not be opened: ${(e as Error).message}`;
    } finally {
      this.loaded = true;
    }
  }

  async get(id: string): Promise<Project | undefined> {
    return (await this.open()).get(id);
  }

  /** Add the plan's records as new projects; returns them. */
  async import(plan: ImportPlan): Promise<Project[]> {
    const projects = await projectsFromPlan(plan);
    await (await this.open()).add(...projects);
    await this.refresh();
    return projects;
  }

  /** Save a project; `touch: false` for practice settings (not a change to the song). */
  async save(project: Project, touch = true): Promise<Project> {
    const saved = await (await this.open()).save(project, { touch });
    this.projects = this.projects.map((p) => (p.id === saved.id ? saved : p));
    return saved;
  }

  /** The recordings, audio, peaks and sync maps (same database). */
  async recordings(): Promise<RecordingStore> {
    return (await this.open()).recordings;
  }

  /**
   * Add an audio file to a song and make it the one practice plays. The drum guide is muted
   * (the recording has the drums) and the browser is asked to keep the data (first recording).
   * Another version of a song already synced (a drumless mix, say) of about the same length
   * starts with that one's sync: tempo, bar 1 and pauses (`copiedFrom` names it).
   */
  async addRecording(
    project: Project,
    file: File,
  ): Promise<{ project: Project; copiedFrom: string | null }> {
    const created = await readRecording(file, project, {
      decode: decodeInBrowser,
      peaks: peaksInWorker,
    });
    const db = await this.open();
    let copiedFrom: string | null = null;
    const current = project.activeRecordingId;
    if (current) {
      const [other, sync] = await Promise.all([
        db.recordings.get(current),
        db.recordings.syncOf(current),
      ]);
      if (
        other &&
        sync &&
        Math.abs(other.durationSec - created.recording.durationSec) <= SAME_LENGTH_SEC
      ) {
        created.sync = { ...sync, id: created.sync.id, recordingId: created.recording.id };
        copiedFrom = other.name;
      }
    }
    await db.recordings.add(created.recording, created.blob, created.peaks, created.sync);
    void requestPersistentStorage().catch(() => false);
    const saved = await this.save({
      ...project,
      recordingIds: [...project.recordingIds, created.recording.id],
      activeRecordingId: created.recording.id,
      practice: { ...project.practice, source: 'recording', drums: false },
    });
    return { project: saved, copiedFrom };
  }

  /** The song's recordings, in its order (the tracks to choose from). */
  async recordingsOf(project: Project): Promise<Recording[]> {
    const list = await (await this.open()).recordings.listByProject(project.id);
    const order = new Map(project.recordingIds.map((id, i) => [id, i]));
    return list.filter((r) => order.has(r.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }

  /** Play another of the song's recordings (a setting: the song itself is not changed). */
  async setActiveRecording(project: Project, recordingId: string): Promise<Project> {
    const current = (await this.get(project.id)) ?? project;
    if (!current.recordingIds.includes(recordingId)) return current;
    return this.save({ ...current, activeRecordingId: recordingId }, false);
  }

  /** Save an edited sync map (Song Setup). */
  async saveSync(sync: SyncMap): Promise<void> {
    await (await this.open()).recordings.saveSync(sync);
  }

  /** Remove a recording from its song (and its audio, peaks and sync). */
  async removeRecording(project: Project, recordingId: string): Promise<Project> {
    await (await this.open()).recordings.remove(recordingId);
    const recordingIds = project.recordingIds.filter((id) => id !== recordingId);
    const active = project.activeRecordingId === recordingId ? null : project.activeRecordingId;
    return this.save({
      ...project,
      recordingIds,
      activeRecordingId: active ?? recordingIds.at(-1) ?? null,
      practice: { ...project.practice, source: recordingIds.length ? 'recording' : 'score' },
    });
  }

  /** A song as stored, with its recordings' sync maps, and their audio when asked. */
  private async songData(project: Project, withAudio: boolean): Promise<SongData> {
    const { recordings } = await this.open();
    const list = await recordings.listByProject(project.id);
    return {
      project,
      recordings: await Promise.all(
        list.map(async (recording) => ({
          recording,
          sync: await recordings.syncOf(recording.id),
          audio: withAudio ? await recordings.bytes(recording.id) : undefined,
        })),
      ),
    };
  }

  /** One song as a `.groovemate` file (DATA_FORMAT §6); the audio only if asked. */
  async exportSong(project: Project, includeAudio: boolean): Promise<File> {
    const data = await this.songData(project, includeAudio);
    return new File([writeSong(data, { includeAudio })], fileName(project.title), {
      type: 'application/zip',
    });
  }

  /** Every song in one backup file (DATA_FORMAT §6.1). */
  async exportLibrary(includeAudio: boolean, now = new Date()): Promise<File> {
    const projects = await (await this.open()).list();
    const songs = [];
    for (const project of projects) songs.push(await this.songData(project, includeAudio));
    const name = fileName(`Groove Mate backup ${now.toISOString().slice(0, 10)}`);
    return new File([writeLibrary(songs, { includeAudio })], name, { type: 'application/zip' });
  }

  /**
   * Songs as a Groove Studio backup (DATA_FORMAT §2, "Export to Groove Studio"): their records
   * as they are, which Groove Studio restores with its usual rule (the newer one wins).
   */
  async exportGrooveStudio(projects?: Project[], now = new Date()): Promise<File> {
    const list = projects ?? (await (await this.open()).list());
    const backup = makeBackup(
      list.map((p) => p.score.record),
      now.getTime(),
    );
    const name =
      list.length === 1
        ? fileName(list[0]!.title, '.json')
        : fileName(`Groove Studio backup ${now.toISOString().slice(0, 10)}`, '.json');
    return new File([`${JSON.stringify(backup, null, 2)}\n`], name, { type: 'application/json' });
  }

  /**
   * Add songs from a `.groovemate` file. `replace`: the song with the same id is deleted
   * first, with its recordings (DATA_FORMAT §6, "replace").
   */
  async restore(songs: RestoredSong[], replace: Set<string>): Promise<void> {
    const db = await this.open();
    await this.checkSpace(songs, replace);
    let stored = 0;
    try {
      // Each song in one transaction: replaced whole, or left as it was.
      for (const { project, recordings } of songs) {
        await db.putSong(project, recordings, { replace: replace.has(project.id) });
        stored++;
      }
    } catch (e) {
      const before = stored
        ? ` ${stored === 1 ? 'One song was' : `${stored} songs were`} imported before it; the others are as they were.`
        : ' Nothing was changed.';
      throw new Error(`${(e as Error).message}.${before}`, { cause: e });
    } finally {
      await this.refresh();
    }
    if (songs.some((s) => s.recordings.length)) void requestPersistentStorage().catch(() => false);
  }

  /** Refuse an import that won't fit, before anything is written (replaced songs free room). */
  private async checkSpace(songs: RestoredSong[], replace: Set<string>): Promise<void> {
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    if (!estimate?.quota || estimate.usage === undefined) return;
    const needed = songs.reduce(
      (sum, s) => sum + s.recordings.reduce((n, r) => n + r.blob.size, 0),
      0,
    );
    const db = await this.open();
    let freed = 0;
    for (const id of replace) {
      for (const r of await db.recordings.listByProject(id)) freed += r.byteLength;
    }
    const free = estimate.quota - estimate.usage + freed;
    if (needed > free) {
      throw new Error(
        `This needs ${formatBytes(needed)} of space, and the browser lets Groove Mate keep only ${formatBytes(Math.max(0, free))} more. Nothing was changed`,
      );
    }
  }

  /** The recordings on this device by their audio's fingerprint, to reuse on an import. */
  async recordingsBySha(): Promise<Map<string, Recording>> {
    const all = await (await this.open()).recordings.all();
    return new Map(all.map((r) => [r.sha256, r]));
  }

  /** A recording's audio bytes. */
  async audioOf(recordingId: string): Promise<ArrayBuffer | undefined> {
    return (await this.open()).recordings.bytes(recordingId);
  }

  /**
   * What the library takes on this device, and how much the browser allows the site. (Not the
   * browser's usage figure: it lags behind and counts more than songs.)
   */
  async storage(): Promise<{
    songs: number;
    recordings: number;
    audioBytes: number;
    quota: number | null;
  }> {
    const db = await this.open();
    const [projects, recordings] = await Promise.all([db.list(), db.recordings.all()]);
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    return {
      songs: projects.length,
      recordings: recordings.length,
      // Audio shared by levels is stored once.
      audioBytes: [...new Map(recordings.map((r) => [audioKey(r), r.byteLength])).values()].reduce(
        (sum, n) => sum + n,
        0,
      ),
      quota: estimate?.quota ?? null,
    };
  }

  /** The audio tools the import uses (decoding and waveform peaks in the browser). */
  readonly audioDeps = { decode: decodeInBrowser, peaks: peaksInWorker };

  /** A copy of a song, with its recordings and their sync (shown first: just changed). */
  async duplicate(project: Project): Promise<Project> {
    const copy = await (await this.open()).duplicate(project.id);
    await this.refresh();
    return copy;
  }

  /** Rename a song, or change its artist or folder. */
  async edit(
    project: Project,
    details: { title: string; artist: string; folder: string | null },
  ): Promise<Project> {
    let saved = project;
    for (const level of await this.levelsOf(project)) {
      const result = await this.save({ ...level, ...details });
      if (level.id === project.id) saved = result;
    }
    return saved;
  }

  /** Mark or unmark a favorite (not a change to the song: its place in the list stays). */
  async setFavorite(project: Project, favorite: boolean): Promise<Project> {
    let saved = project;
    for (const level of await this.levelsOf(project)) {
      const result = await this.save({ ...level, favorite }, false);
      if (level.id === project.id) saved = result;
    }
    return saved;
  }

  /** A song with its other levels (the song alone if it has none), as stored now. */
  private async levelsOf(project: Project): Promise<Project[]> {
    const all = await (await this.open()).list();
    const group = project.group?.id;
    const found = group
      ? all.filter((p) => p.group?.id === group)
      : all.filter((p) => p.id === project.id);
    return found.length ? found : [project];
  }

  /**
   * Add level `level` to a song from a Song JSON file's one song (Phase 6). Its setup starts
   * from the level it is added from: the same recordings (audio shared) and sync.
   */
  async addLevel(base: Project, level: Level, file: File): Promise<Project> {
    const plan = planFromFile(file.name, await file.text());
    const records = plan.items.flatMap((item) => (item.record ? [item.record] : []));
    if (records.length !== 1) {
      throw new ImportError(
        records.length
          ? `“${file.name}” has ${records.length} songs. Pick a file with just the one for this level.`
          : `“${file.name}” has no song that can be used.`,
      );
    }
    const fresh = await newProject(records[0]!, plan.origin);
    const { added } = await (await this.open()).addLevel(base.id, level, fresh);
    await this.refresh();
    return added;
  }

  /** Save a practice session (again as it grows), and the song's history in short. */
  async saveSession(session: PracticeSession): Promise<void> {
    const db = await this.open();
    await db.sessions.put(session);
    const summary = summarize(await db.sessions.listByProject(session.projectId));
    // A new map, replaced whole (raw state), never changed in place.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    this.history = new Map(this.history).set(session.projectId, summary);
  }

  /** A song's practice sessions, the latest first. */
  async sessionsOf(projectId: string): Promise<PracticeSession[]> {
    return (await this.open()).sessions.listByProject(projectId);
  }

  async remove(id: string): Promise<void> {
    await (await this.open()).delete(id);
    await this.refresh();
  }
}

/** The sessions in short, by song. */
function histories(sessions: PracticeSession[]): Map<string, HistorySummary> {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, not state
  const bySong = new Map<string, PracticeSession[]>();
  for (const s of sessions) bySong.set(s.projectId, [...(bySong.get(s.projectId) ?? []), s]);
  return new Map([...bySong].map(([id, list]) => [id, summarize(list)]));
}

export const library = new LibraryState();
