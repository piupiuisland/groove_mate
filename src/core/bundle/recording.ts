// SPDX-License-Identifier: GPL-2.0-only
/**
 * Adding a recording to a song: the file's original bytes (kept as they are), its hash, what
 * decoding says about it (length, channels), its waveform peaks, and a first sync map at the
 * song's tempo (DATA_FORMAT §3.2, §3.3).
 */
import { beatQuarters } from '../groove/grooveModel.ts';
import { newId } from '../groove/library.ts';
import { arrangementOf } from '../score/arrangement.ts';
import { computePeaks, type Peaks } from '../sync/analysis/peaks.ts';
import { defaultSyncMap, type SyncMap } from '../sync/syncMap.ts';
import { sha256, type Project } from '../storage/project.ts';
import type { Recording } from '../storage/recordings.ts';
import { ImportError } from './import.ts';

/** What the file picker offers; anything else the browser decodes works too. */
export const AUDIO_ACCEPT = 'audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm';

const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
};

export interface DecodedAudio {
  durationSec: number;
  sampleRate: number;
  channels: Float32Array[];
}

export interface AudioDeps {
  decode(bytes: ArrayBuffer): Promise<DecodedAudio>;
  peaks(recordingId: string, channels: Float32Array[]): Promise<Peaks>;
  now?: number;
  recordingId?: string;
  syncId?: string;
}

export interface NewRecording {
  recording: Recording;
  blob: Blob;
  peaks: Peaks;
  sync: SyncMap;
}

/** Read an audio file for a project. Throws ImportError if this browser can't decode it. */
export async function readRecording(
  file: File,
  project: Project,
  deps: AudioDeps,
): Promise<NewRecording> {
  return recordingFromBytes(await file.arrayBuffer(), file.name, file.type, project, deps);
}

/** As readRecording, from bytes already read (a file, or audio inside a `.groovemate`). */
export async function recordingFromBytes(
  bytes: ArrayBuffer,
  name: string,
  type: string,
  project: Project,
  deps: AudioDeps,
): Promise<NewRecording> {
  const { now = Date.now(), recordingId = newId(), syncId = newId() } = deps;
  if (bytes.byteLength === 0) throw new ImportError(`“${name}” is empty.`);
  let decoded: DecodedAudio;
  try {
    decoded = await deps.decode(bytes.slice(0));
  } catch {
    throw new ImportError(
      `“${name}” can't be played in this browser. MP3, WAV and M4A work everywhere.`,
    );
  }
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  const mimeType = type || MIME_BY_EXTENSION[extension] || 'application/octet-stream';
  const recording: Recording = {
    schemaVersion: 1,
    id: recordingId,
    projectId: project.id,
    name,
    mimeType,
    byteLength: bytes.byteLength,
    sha256: await sha256(bytes),
    durationSec: decoded.durationSec,
    sampleRate: decoded.sampleRate,
    channels: decoded.channels.length,
    addedAt: now,
  };
  const arrangement = arrangementOf(project.score.record);
  const sync = defaultSyncMap({
    id: syncId,
    projectId: project.id,
    recordingId,
    scoreHash: project.score.scoreHash,
    songBpm: arrangement?.tempo ?? 120,
    now,
  });
  return {
    recording,
    blob: new Blob([bytes], { type: mimeType }),
    peaks: await deps.peaks(recordingId, decoded.channels),
    sync,
  };
}

/** The song's counted beat in quarters (1.5 in 6/8): for resolving its sync maps. */
export function beatQuartersOf(project: Project): number {
  const arrangement = arrangementOf(project.score.record);
  return arrangement ? beatQuarters(arrangement) : 1;
}

/** Browser decoding: an OfflineAudioContext at 48 kHz (no user gesture needed). */
export async function decodeInBrowser(bytes: ArrayBuffer): Promise<DecodedAudio> {
  const buffer = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
  return {
    durationSec: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)),
  };
}

/** Peaks in a worker (a long track takes a moment); in the page if workers are missing. */
export function peaksInWorker(recordingId: string, channels: Float32Array[]): Promise<Peaks> {
  if (typeof Worker === 'undefined') return Promise.resolve(computePeaks(recordingId, channels));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../sync/analysis/peaks.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<Peaks>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = (event) => {
      reject(new Error(event.message || 'the waveform could not be computed'));
      worker.terminate();
    };
    // Copies: the decoded channels stay usable here.
    const copies = channels.map((c) => c.slice());
    worker.postMessage(
      { recordingId, channels: copies },
      copies.map((c) => c.buffer),
    );
  });
}
