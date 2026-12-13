// SPDX-License-Identifier: GPL-2.0-only
/** The song library as the views see it: projects from IndexedDB, kept in a rune. */
import { decodeInBrowser, peaksInWorker, readRecording } from '../core/bundle/recording.ts';
import { projectsFromPlan, type ImportPlan } from '../core/bundle/import.ts';
import type { RecordingStore } from '../core/storage/recordings.ts';
import { requestPersistentStorage } from '../pwa/register.ts';
import { ProjectLibrary } from '../core/storage/projects.ts';
import type { Project } from '../core/storage/project.ts';
import type { SyncMap } from '../core/sync/syncMap.ts';

class LibraryState {
  // Raw: projects are replaced whole, never changed in place, and must stay plain objects
  // (IndexedDB cannot store Svelte's reactive proxies).
  projects = $state.raw<Project[]>([]);
  loaded = $state(false);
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
      this.projects = await (await this.open()).list();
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
   */
  async addRecording(project: Project, file: File): Promise<Project> {
    const created = await readRecording(file, project, {
      decode: decodeInBrowser,
      peaks: peaksInWorker,
    });
    const db = await this.open();
    await db.recordings.add(created.recording, created.blob, created.peaks, created.sync);
    void requestPersistentStorage().catch(() => false);
    return this.save({
      ...project,
      recordingIds: [...project.recordingIds, created.recording.id],
      activeRecordingId: created.recording.id,
      practice: { ...project.practice, source: 'recording', drums: false },
    });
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

  async remove(id: string): Promise<void> {
    await (await this.open()).delete(id);
    await this.refresh();
  }
}

export const library = new LibraryState();
