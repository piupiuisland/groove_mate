// SPDX-License-Identifier: GPL-2.0-only
// Song Setup's drum lane: the score's drums mixed into a track, and its waveform.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_HIT_SEC, MIX_CHOKE_FADE, mixHits, type SampleData } from '../../src/core/audio/mix.ts';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { renderDrumTrack } from '../../src/core/playback/drumTrack.ts';
import { arrangementOf } from '../../src/core/score/arrangement.ts';
import { PPQ } from '../../src/core/score/ticks.ts';
import { scoreTimeline } from '../../src/core/score/timeline.ts';

const RATE = 1000;
/** A sample of `seconds` at a constant level, in `channels` channels. */
function flat(seconds: number, level = 1, channels = 1): SampleData {
  const data = new Float32Array(Math.round(seconds * RATE)).fill(level);
  return { sampleRate: RATE, numberOfChannels: channels, getChannelData: () => data };
}

describe('mixHits', () => {
  it('places each hit at its time, at its velocity, and adds overlapping hits', () => {
    const out = mixHits(
      [
        { when: 0.1, note: 36, velocity: 127 },
        { when: 0.105, note: 38, velocity: 63.5 },
      ],
      new Map([
        [36, flat(0.01)],
        [38, flat(0.01, 1, 2)],
      ]),
      RATE,
      0.5,
    );
    expect(out.length).toBe(500);
    expect(out[99]).toBe(0);
    expect(out[100]).toBe(1);
    expect(out[106]).toBeCloseTo(1.5, 6); // both
    expect(out[112]).toBeCloseTo(0.5, 6);
    expect(out[115]).toBe(0);
  });

  it('fades a choked hi-hat, cuts long samples, skips unknown notes and other rates', () => {
    const out = mixHits(
      [
        { when: 0, note: 46, velocity: 127, chokeAt: 0.1 },
        { when: 0.5, note: 49, velocity: 127 },
        { when: 0.2, note: 99, velocity: 127 },
        { when: 0.3, note: 50, velocity: 127 },
      ],
      new Map([
        [46, flat(1)],
        [49, flat(5)],
        [50, { ...flat(1), sampleRate: 44100 }],
      ]),
      RATE,
      3,
    );
    expect(out[50]).toBe(1);
    expect(out[100 + (MIX_CHOKE_FADE * RATE) / 2]).toBeCloseTo(0.5, 2);
    expect(out[100 + MIX_CHOKE_FADE * RATE + 1]).toBe(0);
    expect(out[300]).toBe(0);
    expect(out[500 + MAX_HIT_SEC * RATE - 1]).toBe(1);
    expect(out[500 + MAX_HIT_SEC * RATE]).toBe(0);
  });
});

describe('renderDrumTrack', () => {
  it('is the score at its own tempo, bar 1 at 0 s, as peaks', () => {
    const plan = planFromSongJson(
      readFileSync('examples/basic-rock-beat.json', 'utf8'),
      'basic-rock-beat.json',
    );
    const timeline = scoreTimeline(arrangementOf(plan.items[0]!.record!)!);
    const kit = new Map(timeline.drums.map((e) => [e.note, flat(0.005)] as const));
    const track = renderDrumTrack(timeline, kit, RATE);
    // 100 BPM: 0.6 s a quarter.
    expect(track.secPerTick * PPQ).toBeCloseTo(0.6, 9);
    expect(track.durationSec).toBeCloseTo((timeline.totalTicks / PPQ) * 0.6 + 1, 9);
    expect(track.sampleRate).toBe(RATE);
    expect(track.peaks.recordingId).toBe('drums');
    // The first block holds bar 1's first hit.
    expect(new Int8Array(track.peaks.levels[0]!)[1]).toBeGreaterThan(0);
  });

  it("mixes at the samples' own rate (decoded at 44.1 kHz by Play's context, say)", () => {
    const plan = planFromSongJson(
      readFileSync('examples/basic-rock-beat.json', 'utf8'),
      'basic-rock-beat.json',
    );
    const timeline = scoreTimeline(arrangementOf(plan.items[0]!.record!)!);
    const at = (rate: number) => ({ ...flat(0.005), sampleRate: rate });
    const kit = new Map(timeline.drums.map((e) => [e.note, at(44100)] as const));
    const track = renderDrumTrack(timeline, kit);
    expect(track.sampleRate).toBe(44100);
    expect(new Int8Array(track.peaks.levels[0]!)[1]).toBeGreaterThan(0);
  });
});
