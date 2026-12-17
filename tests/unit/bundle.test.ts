// SPDX-License-Identifier: GPL-2.0-only
// Phase 5B: `.groovemate` files (DATA_FORMAT §6): a song, a whole-library backup, the reader
// rules, and a song made again from a file, with or without its audio.
import { readFileSync } from 'node:fs';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  fileName,
  matchAudio,
  readGrooveMate,
  writeLibrary,
  writeSong,
  type SongData,
} from '../../src/core/bundle/bundle.ts';
import { ImportError, planFromSongJson } from '../../src/core/bundle/import.ts';
import { pairAudio, restoreSong } from '../../src/core/bundle/restore.ts';
import { computePeaks } from '../../src/core/sync/analysis/peaks.ts';
import { defaultSyncMap } from '../../src/core/sync/syncMap.ts';
import { newProject, sha256, type Project } from '../../src/core/storage/project.ts';
import type { Recording } from '../../src/core/storage/recordings.ts';

const exampleProject = (name: string): Promise<Project> => {
  const plan = planFromSongJson(readFileSync(`examples/${name}.json`, 'utf8'), `${name}.json`);
  return newProject(plan.items[0]!.record!, 'groove-studio-backup', 1, `p-${name}`);
};

/** Fake audio: its bytes say how long it is (no decoder in node). */
const audioBytes = (seconds: number, salt = 0) => new Uint8Array([seconds, salt, 1, 2, 3, 4]);
const deps = {
  now: 5,
  decode: (bytes: ArrayBuffer) =>
    Promise.resolve({
      durationSec: new Uint8Array(bytes)[0]!,
      sampleRate: 48000,
      channels: [new Float32Array(480)],
    }),
  peaks: (id: string, channels: Float32Array[]) => Promise.resolve(computePeaks(id, channels)),
};

async function songData(name = 'song-structure'): Promise<SongData> {
  const base = await exampleProject(name);
  const audio = audioBytes(30);
  const recording: Recording = {
    schemaVersion: 1,
    id: 'r1',
    projectId: base.id,
    name: 'take.mp3',
    mimeType: 'audio/mpeg',
    byteLength: audio.byteLength,
    sha256: await sha256(audio),
    durationSec: 30,
    sampleRate: 48000,
    channels: 1,
    addedAt: 2,
  };
  const sync = {
    ...defaultSyncMap({
      id: 's1',
      projectId: base.id,
      recordingId: 'r1',
      scoreHash: base.score.scoreHash,
      songBpm: 96,
      now: 3,
    }),
    originalBpm: 97.3,
    firstDownbeatSec: 1.234,
  };
  const project: Project = {
    ...base,
    artist: 'The Band',
    favorite: true,
    folder: 'Lessons',
    recordingIds: ['r1'],
    activeRecordingId: 'r1',
    practice: { ...base.practice, playbackRate: 0.75, source: 'recording', pageTurn: 'half' },
  };
  return { project, recordings: [{ recording, sync, audio: audio.buffer }] };
}

describe('a song file', () => {
  it('holds the record, settings and sync, and the audio only when asked', async () => {
    const data = await songData();
    const without = unzipSync(writeSong(data, { now: 0 }));
    expect(Object.keys(without).sort()).toEqual([
      'manifest.json',
      'practice.json',
      'project.json',
      'recordings/r1.json',
      'score/record.json',
      'sync/s1.json',
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(without['manifest.json']));
    expect(manifest).toMatchObject({
      format: 'groove-mate-project',
      formatVersion: 1,
      generator: { app: 'Groove Mate' },
      title: 'Song Structure Demo',
      score: { path: 'score/record.json', kind: 'song', scoreHash: data.project.score.scoreHash },
      recordings: [{ id: 'r1', metadataPath: 'recordings/r1.json', durationSec: 30 }],
      syncMaps: [{ id: 's1', recordingId: 'r1', path: 'sync/s1.json' }],
    });
    expect(manifest.recordings[0].audioPath).toBeUndefined();
    // The record is Groove Studio's, verbatim.
    expect(JSON.parse(new TextDecoder().decode(without['score/record.json']))).toEqual(
      data.project.score.record,
    );

    const withAudio = unzipSync(writeSong(data, { includeAudio: true }));
    expect(withAudio['audio/r1.mp3']).toEqual(audioBytes(30));
  });

  it('reads back as written', async () => {
    const data = await songData();
    const read = readGrooveMate(writeSong(data, { includeAudio: true }));
    if (read.kind !== 'song') throw new Error('not a song');
    const { song } = read;
    expect(song.title).toBe('Song Structure Demo');
    expect(song.check.record).toEqual(data.project.score.record);
    expect(song.check.problems.filter((p) => p.severity === 'error')).toEqual([]);
    expect(song.info).toMatchObject({ id: 'p-song-structure', artist: 'The Band', favorite: true });
    expect(song.practice).toMatchObject({ playbackRate: 0.75, pageTurn: 'half' });
    expect(song.recordings).toHaveLength(1);
    expect(song.recordings[0]!.recording.name).toBe('take.mp3');
    expect(song.recordings[0]!.sync).toMatchObject({ originalBpm: 97.3, firstDownbeatSec: 1.234 });
    expect(song.recordings[0]!.audio).toEqual(audioBytes(30));
    expect(song.problems).toEqual([]);
  });

  it('a file name without characters file systems refuse', () => {
    expect(fileName('AC/DC: Back in Black?')).toBe('AC DC Back in Black.groovemate');
    expect(fileName('  ')).toBe('Untitled.groovemate');
  });
});

describe('the reader rules', () => {
  const zip = (files: Record<string, unknown>) =>
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([k, v]) => [
          k,
          v instanceof Uint8Array ? v : strToU8(JSON.stringify(v)),
        ]),
      ),
    );
  const fails = (bytes: Uint8Array, message: RegExp) => {
    expect(() => readGrooveMate(bytes)).toThrow(ImportError);
    expect(() => readGrooveMate(bytes)).toThrow(message);
  };
  const manifest = { format: 'groove-mate-project', formatVersion: 1, title: 'X' };

  it('says what a file is when it is not ours', () => {
    fails(strToU8('<!DOCTYPE html><html>…'), /web page, not a Groove Mate file/);
    fails(strToU8('{"kind":"groove-studio-backup"}'), /not a Groove Mate file/);
    fails(zip({ 'manifest.json': { format: 'something-else' } }), /manifest is not ours/);
    fails(zip({ 'other.txt': 'hi' }), /missing its manifest/);
    fails(new Uint8Array([0x50, 0x4b, 1, 2, 3]), /damaged/);
  });

  it('refuses a newer format version', () => {
    fails(zip({ 'manifest.json': { ...manifest, formatVersion: 2 } }), /newer version/);
  });

  it('refuses paths outside the file, and names a missing one', () => {
    const score = (path: string) => ({ ...manifest, score: { path } });
    fails(zip({ 'manifest.json': score('../record.json') }), /bad path/);
    fails(zip({ 'manifest.json': score('/etc/passwd') }), /bad path/);
    fails(zip({ 'manifest.json': score('score\\record.json') }), /bad path/);
    fails(zip({ 'manifest.json': score('score/record.json') }), /missing “score\/record.json”/);
  });

  it('refuses a file larger than the limit', () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    fails(
      zip({
        'manifest.json': { ...manifest, score: { path: 'score/record.json' } },
        'score/record.json': big,
      }),
      /larger than Groove Mate reads \(5 MB\)/,
    );
  });

  it('checks the score as a Song JSON record; unknown files are ignored', async () => {
    const data = await songData();
    const files = unzipSync(writeSong(data));
    const record = JSON.parse(new TextDecoder().decode(files['score/record.json']));
    record.song.parts[0].blocks[0].query = 'not a query';
    files['score/record.json'] = strToU8(JSON.stringify(record));
    files['notes/readme.txt'] = strToU8('from the teacher');
    const read = readGrooveMate(zipSync(files));
    if (read.kind !== 'song') throw new Error('not a song');
    expect(read.song.check.problems.some((p) => p.severity === 'error')).toBe(true);
  });

  it('leaves out a sync map it cannot read, and says so', async () => {
    const files = unzipSync(writeSong(await songData()));
    files['sync/s1.json'] = strToU8(JSON.stringify({ id: 's1', mode: 'magic' }));
    const read = readGrooveMate(zipSync(files));
    if (read.kind !== 'song') throw new Error('not a song');
    expect(read.song.recordings[0]!.sync).toBeNull();
    expect(read.song.problems[0]!.message).toMatch(/sync could not be read/);
  });
});

describe('what is checked inside a song file', () => {
  const edited = async (path: string, edit: (value: Record<string, unknown>) => unknown) => {
    const files = unzipSync(writeSong(await songData()));
    files[path] = strToU8(JSON.stringify(edit(JSON.parse(new TextDecoder().decode(files[path])))));
    const read = readGrooveMate(zipSync(files));
    if (read.kind !== 'song') throw new Error('not a song');
    return read.song;
  };
  const position = { partId: 'p', pass: 0, measure: 3, offsetQuarters: 0 };

  it('a pause or anchor that cannot be read is left out, with a warning; the sync is kept', async () => {
    const song = await edited('sync/s1.json', (sync) => ({
      ...sync,
      pauses: [{}, { at: position, sec: 0.5 }, { at: { ...position, pass: -1 }, sec: 1 }],
      anchors: [{ id: 'a', at: position, timeSec: 'soon', origin: 'tap' }],
    }));
    const sync = song.recordings[0]!.sync!;
    expect(sync.firstDownbeatSec).toBe(1.234);
    expect(sync.pauses).toEqual([{ at: position, sec: 0.5 }]);
    expect(sync.anchors).toEqual([]);
    expect(song.problems.map((p) => p.message)).toEqual([
      '3 points of its sync (pauses, anchors) could not be read, so they are left out',
    ]);
  });

  it('practice settings of the wrong kind get their defaults, nested ones too', async () => {
    const song = await edited('practice.json', (practice) => ({
      ...practice,
      playbackRate: 'fast',
      highlightMode: 'rainbow',
      rowsPerPage: 3,
      mixer: { song: 0.5 }, // drums and click missing
      countIn: { bars: 7, eachLoop: true, style: 'click' },
      loop: { enabled: true, range: { from: 'x' }, gapSec: 1 },
    }));
    const practice = song.practice!;
    expect(practice.playbackRate).toBe(1);
    expect(practice.highlightMode).toBe('measure');
    expect(practice.rowsPerPage).toBe(3);
    expect(practice.pageTurn).toBe('half'); // as written
    expect(practice.mixer).toEqual({ song: 0.5, drums: 0.8, click: 0.8 });
    expect(practice.countIn).toEqual({ bars: 1, eachLoop: true, style: 'click' });
    expect(practice.loop).toEqual({ enabled: true, range: null, gapSec: 1 });
    expect(song.problems.map((p) => p.message)).toEqual([
      '4 settings could not be read, so the default is used',
    ]);
  });

  it('a backup inside a backup is refused, not read again and again', async () => {
    const inner = writeLibrary([await songData()]);
    const outer = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({
          format: 'groove-mate-library',
          formatVersion: 1,
          songs: [{ id: 'x', title: 'X', path: 'songs/x.groovemate' }],
        }),
      ),
      'songs/x.groovemate': inner,
    });
    expect(() => readGrooveMate(outer)).toThrow('This backup holds a backup instead of a song.');
  });
});

describe('a whole-library backup', () => {
  it('holds every song, each a song file, and reads back', async () => {
    const one = await songData('song-structure');
    const two = { project: await exampleProject('basic-rock-beat'), recordings: [] };
    const bytes = writeLibrary([one, two], { includeAudio: true });
    const read = readGrooveMate(bytes);
    if (read.kind !== 'library') throw new Error('not a backup');
    expect(read.songs.map((s) => s.title)).toEqual(['Song Structure Demo', 'Basic Rock Beat']);
    expect(read.songs[0]!.recordings[0]!.audio).toEqual(audioBytes(30));
    // Left out by default: the MP3s are on the computer already.
    const withoutAudio = readGrooveMate(writeLibrary([one]));
    if (withoutAudio.kind !== 'library') throw new Error('not a backup');
    expect(withoutAudio.songs[0]!.recordings[0]!.audio).toBeNull();
  });
});

describe('levels in song files (Phase 6)', () => {
  const levelSong = async (name: string, level: 1 | 2) => ({
    project: { ...(await exampleProject(name)), group: { id: 'g1', level } },
    recordings: [],
  });

  it('a backup keeps the levels; restored as is, they stay one song', async () => {
    const read = readGrooveMate(
      writeLibrary([await levelSong('song-structure', 1), await levelSong('basic-rock-beat', 2)]),
    );
    if (read.kind !== 'library') throw new Error('not a backup');
    expect(read.songs.map((s) => s.info.group)).toEqual([
      { id: 'g1', level: 1 },
      { id: 'g1', level: 2 },
    ]);
    const kept = await restoreSong(read.songs[1]!, { keepIds: true, deps });
    expect(kept!.project.group).toEqual({ id: 'g1', level: 2 });
  });

  it('"keep both": the levels get one new group, apart from the song already here', async () => {
    const read = readGrooveMate(
      writeLibrary([await levelSong('song-structure', 1), await levelSong('basic-rock-beat', 2)]),
    );
    if (read.kind !== 'library') throw new Error('not a backup');
    const groups = new Map<string, string>();
    const [one, two] = await Promise.all(
      read.songs.map((s) => restoreSong(s, { keepIds: false, deps, groups })),
    );
    expect(one!.project.group!.id).not.toBe('g1');
    expect(two!.project.group).toEqual({ id: one!.project.group!.id, level: 2 });
  });

  it('a group that cannot be read is left out: the song is on its own', async () => {
    const files = unzipSync(writeSong(await levelSong('song-structure', 2)));
    const info = JSON.parse(new TextDecoder().decode(files['project.json'])) as object;
    files['project.json'] = strToU8(JSON.stringify({ ...info, group: { id: 'g1', level: 7 } }));
    const read = readGrooveMate(zipSync(files));
    if (read.kind !== 'song') throw new Error('not a song');
    expect(read.song.info.group).toBeUndefined();
  });
});

describe('a song made again from a file', () => {
  const readSong = async (includeAudio: boolean) => {
    const read = readGrooveMate(writeSong(await songData(), { includeAudio }));
    if (read.kind !== 'song') throw new Error('not a song');
    return read.song;
  };

  it('with its audio: the same song, ids, recording and sync', async () => {
    const restored = (await restoreSong(await readSong(true), { keepIds: true, deps }))!;
    const { project } = restored;
    expect(project.id).toBe('p-song-structure');
    expect(project).toMatchObject({ artist: 'The Band', favorite: true, folder: 'Lessons' });
    expect(project.score.origin).toBe('bundle');
    expect(project.practice).toMatchObject({ playbackRate: 0.75, source: 'recording' });
    expect(project.recordingIds).toEqual(['r1']);
    expect(project.activeRecordingId).toBe('r1');
    const [recording] = restored.recordings;
    expect(recording!.recording).toMatchObject({ id: 'r1', name: 'take.mp3', durationSec: 30 });
    expect(recording!.sync).toMatchObject({
      id: 's1',
      projectId: 'p-song-structure',
      recordingId: 'r1',
      originalBpm: 97.3,
      firstDownbeatSec: 1.234,
    });
    expect(restored.matches.get('r1')).toBe('exact');
  });

  it('"keep both" makes new Groove Mate ids, and the sync follows them', async () => {
    const restored = (await restoreSong(await readSong(true), { keepIds: false, deps }))!;
    expect(restored.project.id).not.toBe('p-song-structure');
    const [recording] = restored.recordings;
    expect(recording!.recording.id).not.toBe('r1');
    expect(recording!.sync).toMatchObject({
      projectId: restored.project.id,
      recordingId: recording!.recording.id,
    });
    expect(restored.project.activeRecordingId).toBe(recording!.recording.id);
  });

  it('without audio: the picked copy is checked; none picked leaves the recording out', async () => {
    const song = await readSong(false);
    const pick = (bytes: Uint8Array) =>
      new Map([['r1', { bytes: bytes.slice().buffer, name: 'my copy.mp3', type: 'audio/mpeg' }]]);
    const exact = await restoreSong(song, { keepIds: true, deps, picked: pick(audioBytes(30)) });
    expect(exact!.matches.get('r1')).toBe('exact');
    expect(exact!.recordings[0]!.recording.name).toBe('my copy.mp3');
    expect(exact!.recordings[0]!.sync.firstDownbeatSec).toBe(1.234);
    // Another encoding of the same master: within half a second.
    const close = await restoreSong(song, { keepIds: true, deps, picked: pick(audioBytes(30, 9)) });
    expect(close!.matches.get('r1')).toBe('close');
    const other = await restoreSong(song, { keepIds: true, deps, picked: pick(audioBytes(45)) });
    expect(other!.matches.get('r1')).toBe('different');
    // Still imported, with its sync: the user was warned.
    expect(other!.recordings).toHaveLength(1);

    const none = (await restoreSong(song, { keepIds: true, deps }))!;
    expect(none.recordings).toEqual([]);
    expect(none.leftOut).toEqual(['take.mp3']);
    expect(none.project).toMatchObject({ recordingIds: [], activeRecordingId: null });
    expect(none.project.practice.source).toBe('score');
  });

  it('matchAudio: same bytes, within ±0.5 s, or different', () => {
    const a = { sha256: 'sha256:a', durationSec: 100 };
    expect(matchAudio(a, a)).toBe('exact');
    expect(matchAudio(a, { sha256: 'sha256:b', durationSec: 100.5 })).toBe('close');
    expect(matchAudio(a, { sha256: 'sha256:b', durationSec: 100.6 })).toBe('different');
  });
});

describe('pairing picked audio files with recordings', () => {
  const rec = (name: string, sha256: string) => ({ name, sha256 });
  it('the same bytes first, then the same name (to be checked for its length)', () => {
    const wanted = [
      { key: '0:r1', recording: rec('Take.mp3', 'sha256:a') },
      { key: '1:r2', recording: rec('Back in Black.mp3', 'sha256:b') },
      { key: '2:r3', recording: rec('missing.mp3', 'sha256:c') },
      { key: '3:r4', recording: rec('renamed.mp3', 'sha256:a') },
    ];
    const files = [
      { name: 'other.mp3', sha256: 'sha256:z' },
      { name: 'my take.mp3', sha256: 'sha256:a' },
      { name: 'back in black.MP3', sha256: 'sha256:y' },
    ];
    const { exact, byName } = pairAudio(wanted, files);
    // One file can serve two recordings of the same audio (a song kept twice).
    expect([...exact]).toEqual([
      ['0:r1', 1],
      ['3:r4', 1],
    ]);
    expect([...byName]).toEqual([['1:r2', 2]]);
  });
});
