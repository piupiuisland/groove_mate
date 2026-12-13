// SPDX-License-Identifier: GPL-2.0-only
/** A song's active recording as playback and the views need it (one loader for both). */
import { beatQuartersOf } from '../../core/bundle/recording';
import type { RecordingPlayback } from '../../core/playback/controller';
import type { Arrangement } from '../../core/score/arrangement';
import type { Project } from '../../core/storage/project';
import type { Peaks, Recording, RecordingStore } from '../../core/storage/recordings';
import { resolveSync, type SyncMap } from '../../core/sync/syncMap';
import type { TimeMap } from '../../core/sync/timeMap';

export interface LoadedRecording {
  recording: Recording;
  peaks: Peaks | undefined;
  sync: SyncMap | undefined;
  timeMap: TimeMap | null;
  /** Why the sync can't be used (the recording then plays without it): shown to the user. */
  problem: string | null;
  playback: RecordingPlayback | null;
}

export async function loadRecording(
  store: RecordingStore,
  project: Project,
  arrangement: Arrangement,
): Promise<LoadedRecording | null> {
  const id = project.activeRecordingId;
  if (!id) return null;
  const recording = await store.get(id);
  if (!recording) return null;
  const [peaks, sync] = await Promise.all([store.getPeaks(id), store.syncOf(id)]);
  const resolved = sync ? resolveSync(sync, arrangement, beatQuartersOf(project)) : null;
  const timeMap = resolved?.ok ? resolved.timeMap : null;
  const problem = !sync
    ? 'This recording has no sync yet.'
    : resolved && !resolved.ok
      ? resolved.problem
      : null;
  const source = {
    id,
    bytes: async () => {
      const bytes = await store.bytes(id);
      if (!bytes) throw new Error('the recording’s audio is missing from storage');
      return bytes;
    },
  };
  return {
    recording,
    peaks,
    sync,
    timeMap,
    problem,
    playback: timeMap ? { source, timeMap } : null,
  };
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  return bytes >= 1e6
    ? `${(bytes / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}
