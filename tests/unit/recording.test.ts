// SPDX-License-Identifier: GPL-2.0-only
// Recordings without a browser: sync maps, waveform peaks, the store, adding a file.
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { readRecording } from '../../src/core/bundle/recording.ts';
import { ImportError } from '../../src/core/bundle/import.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import { computePeaks, levelFor, PEAK_LEVELS } from '../../src/core/sync/analysis/peaks.ts';
import { defaultSyncMap, resolveSync, type SyncMap } from '../../src/core/sync/syncMap.ts';
import { formatDuration } from '../../src/ui/practice/format.ts';
import { newProject, type Project } from '../../src/core/storage/project.ts';
import { ProjectLibrary } from '../../src/core/storage/projects.ts';

const exampleProject = (name: string): Promise<Project> => {
  const plan = planFromSongJson(readFileSync(`examples/${name}.json`, 'utf8'), `${name}.json`);
  return newProject(plan.items[0]!.record!, 'groove-studio-backup', 1, `p-${name}`);
};

const sync = (patch: Partial<SyncMap> = {}): SyncMap => ({
  ...defaultSyncMap({
    id: 's1',
    projectId: 'p',
    recordingId: 'r1',
    scoreHash: 'sha256:x',
    songBpm: 100,
    now: 1,
  }),
  ...patch,
});

describe('sync maps', () => {
  it('fixed mode: bar 1 at the first downbeat, counted beats at the original tempo', async () => {
    const song = arrangementOf((await exampleProject('basic-rock-beat')).score.record)!;
    const result = resolveSync(sync({ originalBpm: 97.3, firstDownbeatSec: 1.234 }), song, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.timeMap.mediaAt(0)).toBeCloseTo(1.234, 12);
    // Bar 9 starts 32 beats later.
    expect(result.timeMap.mediaAt(8 * 4 * PPQ)).toBeCloseTo(1.234 + (32 * 60) / 97.3, 9);
  });

  it('counts dotted quarters in compound meters', async () => {
    const song = arrangementOf((await exampleProject('six-eight')).score.record)!;
    const result = resolveSync(sync({ originalBpm: 60 }), song, 1.5);
    if (!result.ok) throw new Error(result.problem);
    // One 6/8 bar = two dotted quarters = 2 s at 60.
    expect(result.timeMap.mediaAt(3 * PPQ)).toBeCloseTo(2, 12);
  });

  it('anchors mode: piecewise between anchors; one anchor takes the tempo; bad ones flagged', async () => {
    const project = await exampleProject('song-structure');
    const song = arrangementOf(project.score.record)!;
    const verse = song.parts[1]!.id;
    const anchor = (measure: number, pass: number, timeSec: number, partId = verse) => ({
      id: `a${measure}-${pass}`,
      at: { partId, pass, measure, offsetQuarters: 0 },
      timeSec,
      origin: 'tap' as const,
    });
    // The verse starts at played bar 3 (the intro has 2 bars).
    const two = resolveSync(
      sync({ mode: 'anchors', anchors: [anchor(0, 0, 10), anchor(0, 1, 20)] }),
      song,
      1,
    );
    if (!two.ok) throw new Error(two.problem);
    const bar = 4 * PPQ;
    expect(two.timeMap.mediaAt(2 * bar)).toBeCloseTo(10, 12);
    expect(two.timeMap.mediaAt(6 * bar)).toBeCloseTo(20, 12); // pass 2: played bar 7
    expect(two.timeMap.mediaAt(4 * bar)).toBeCloseTo(15, 12);

    const one = resolveSync(sync({ mode: 'anchors', anchors: [anchor(0, 0, 10)] }), song, 1);
    if (!one.ok) throw new Error(one.problem);
    expect(one.timeMap.mediaAt(3 * bar)).toBeCloseTo(10 + (4 * 60) / 100, 12);

    const orphan = resolveSync(
      sync({ mode: 'anchors', anchors: [anchor(0, 0, 10), anchor(0, 0, 12, 'gone')] }),
      song,
      1,
    );
    expect(orphan.orphaned.map((a) => a.at.partId)).toEqual(['gone']);
    const close = resolveSync(
      sync({ mode: 'anchors', anchors: [anchor(0, 0, 10), anchor(1, 0, 10.01)] }),
      song,
      1,
    );
    expect(close.ok).toBe(false);
    expect(resolveSync(sync({ originalBpm: 0 }), song, 1).ok).toBe(false);
  });
});

describe('waveform peaks', () => {
  it('keeps the extremes of every block at every level', () => {
    const left = new Float32Array(20000);
    const right = new Float32Array(20000);
    left[300] = 0.5;
    right[301] = -1;
    left[19999] = 1;
    const peaks = computePeaks('r', [left, right]);
    expect(peaks.samplesPerPeak).toEqual(PEAK_LEVELS);
    const level = (i: number) => new Int8Array(peaks.levels[i]!);
    // Block 1 of 256 samples (256..511) holds both spikes.
    expect([...level(0).slice(2, 4)]).toEqual([-127, 64]);
    expect(level(0).length).toBe(2 * Math.ceil(20000 / 256));
    for (let i = 1; i < PEAK_LEVELS.length; i++) {
      expect([...level(i).slice(0, 2)]).toEqual([-127, 64]);
      expect(Math.max(...level(i))).toBe(127);
    }
    expect(levelFor(peaks, 100)).toBe(0);
    expect(levelFor(peaks, 5000)).toBe(2);
    expect(levelFor(peaks, 1e6)).toBe(3);
  });
});

describe('adding and removing recordings', () => {
  const decoded = { durationSec: 2, sampleRate: 48000, channels: [new Float32Array(96000)] };
  const deps = {
    decode: () => Promise.resolve(decoded),
    peaks: (id: string, channels: Float32Array[]) => Promise.resolve(computePeaks(id, channels)),
    now: 5,
    recordingId: 'r1',
    syncId: 's1',
  };

  it('reads a file into a recording with its hash, peaks and a default sync', async () => {
    const project = await exampleProject('song-structure');
    const file = new File([new Uint8Array([1, 2, 3])], 'take 1.mp3');
    const created = await readRecording(file, project, deps);
    expect(created.recording).toMatchObject({
      id: 'r1',
      projectId: project.id,
      name: 'take 1.mp3',
      mimeType: 'audio/mpeg',
      byteLength: 3,
      durationSec: 2,
      channels: 1,
      addedAt: 5,
    });
    expect(created.recording.sha256).toBe(
      'sha256:039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    );
    expect(created.sync).toMatchObject({
      mode: 'fixed',
      originalBpm: 96,
      firstDownbeatSec: 0,
      scoreHash: project.score.scoreHash,
      recordingId: 'r1',
    });
    expect(new Uint8Array(await created.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('refuses an empty file or one the browser cannot decode', async () => {
    const project = await exampleProject('basic-rock-beat');
    await expect(readRecording(new File([], 'x.wav'), project, deps)).rejects.toThrow(ImportError);
    const failing = { ...deps, decode: () => Promise.reject(new Error('bad')) };
    await expect(
      readRecording(new File([new Uint8Array([1])], 'x.xyz'), project, failing),
    ).rejects.toThrow(/can't be played in this browser/);
  });

  it('stores everything together and removes it together, also with its song', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const project = await exampleProject('basic-rock-beat');
    await library.add(project);
    const file = new File([new Uint8Array([9, 9])], 'a.wav');
    const created = await readRecording(file, project, deps);
    const store = library.recordings;
    await store.add(created.recording, created.blob, created.peaks, created.sync);
    expect((await store.listByProject(project.id)).map((r) => r.id)).toEqual(['r1']);
    expect(await store.syncOf('r1')).toMatchObject({ id: 's1' });
    expect((await store.getPeaks('r1'))?.levels).toHaveLength(PEAK_LEVELS.length);
    expect((await store.blob('r1'))?.size).toBe(2);

    await library.delete(project.id);
    expect(await store.get('r1')).toBeUndefined();
    expect(await store.blob('r1')).toBeUndefined();
    expect(await store.getPeaks('r1')).toBeUndefined();
    expect(await store.syncOf('r1')).toBeUndefined();
  });
});

describe('recording facts', () => {
  it('shows the length to the nearest second', () => {
    expect(formatDuration(29.9996)).toBe('0:30');
    expect(formatDuration(59.6)).toBe('1:00');
    expect(formatDuration(61.2)).toBe('1:01');
    expect(formatDuration(0)).toBe('0:00');
  });
});
