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
  /** The audio, for playback. */
  source: RecordingPlayback['source'];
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
  const source = {
    id,
    bytes: async () => {
      const bytes = await store.bytes(id);
      if (!bytes) throw new Error('the recording’s audio is missing from storage');
      return bytes;
    },
  };
  return withSync({ recording, peaks, source }, sync, project, arrangement);
}

/** The recording placed through `sync` (a loaded map, or an edited one). */
export function withSync(
  base: Pick<LoadedRecording, 'recording' | 'peaks' | 'source'>,
  sync: SyncMap | undefined,
  project: Project,
  arrangement: Arrangement,
): LoadedRecording {
  const resolved = sync ? resolveSync(sync, arrangement, beatQuartersOf(project)) : null;
  const timeMap = resolved?.ok ? resolved.timeMap : null;
  const problem = !sync
    ? 'This recording has no sync yet.'
    : resolved && !resolved.ok
      ? resolved.problem
      : null;
  return {
    ...base,
    sync,
    timeMap,
    problem,
    playback: timeMap ? { source: base.source, timeMap } : null,
  };
}
