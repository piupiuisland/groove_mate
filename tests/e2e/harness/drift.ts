// SPDX-License-Identifier: GPL-2.0-only
/**
 * The sync check of PLAN Phase 2 ("done when"), in the browser: a generated recording
 * (clicks at a known tempo after a lead-in) is played through the real chain (the playback
 * controller, the Web Audio output and Signalsmith Stretch) into an OfflineAudioContext,
 * with the score's click on the same sync. The controller's 25 ms timer is driven by
 * suspend() at 25 ms steps of the rendering, so the scheduler runs exactly as it does live.
 * Two renders, one with only the recording and one with only the click, are compared beat
 * by beat. Bundled by tests/e2e/drift.spec.ts.
 */
import { WebAudioOut } from '../../../src/core/audio/output.ts';
import { PlaybackController, type Timers } from '../../../src/core/playback/controller.ts';
import type { DrumEvent } from '../../../src/core/score/events.ts';
import { PPQ } from '../../../src/core/score/ticks.ts';
import type { ScoreTimeline } from '../../../src/core/score/timeline.ts';
import { TimeMap } from '../../../src/core/sync/timeMap.ts';

const RATE = 48000;
const CLICK_SAMPLES = 480;

export interface DriftOptions {
  bpm: number;
  leadSec: number;
  trackSec: number;
  startBar: number;
  /** How much to render after Play. */
  renderSec: number;
  /** Playback speed (default 1): Signalsmith slows the recording, the click follows. */
  rate?: number;
  /** Change the speed while playing: at `sec` of the render, to `rate`. */
  change?: { sec: number; rate: number };
  /** PR 3B: loop `bars` bars from the start bar, with a gap between passes. */
  loop?: { bars: number; gapSec: number };
  /** The score's beats as drum hits too (the drum guide, switched off), not only clicks. */
  drums?: boolean;
}

/**
 * The recording's downbeat level in bar `bar` (other beats are at 1): each bar of five has
 * its own, so the bar heard after a loop's seam shows whether the recording wrapped.
 */
export const barLevel = (bar: number): number => 0.3 + 0.3 * (bar % 3);

export interface DriftResult {
  /** Score clicks heard, by context time. */
  clicks: number;
  /** Per click: recording beat time − click time, in seconds. */
  offsets: number[];
  /** Per click: the recording's click level there (1 on beats, barLevel on downbeats). */
  levels: number[];
  /** Click times in the render (seconds). */
  times: number[];
  /** The loudest score click: above 1, two clicks sounded at once. */
  clickPeak: number;
  /** The recording's loudest sample away from every beat (a seam's click, or a gap not silent). */
  stray: number;
  /** When the stray sample is (seconds). */
  strayAt: number;
  voice: string;
}

/** One click of the recording: a decaying 1 kHz tone, 10 ms. */
function clickShape(): Float32Array {
  const shape = new Float32Array(CLICK_SAMPLES);
  for (let i = 0; i < CLICK_SAMPLES; i++) {
    shape[i] = Math.sin((2 * Math.PI * 1000 * i) / RATE) * Math.exp(-i / 120) * 0.8;
  }
  return shape;
}

/** Samples as a 16-bit mono WAV file at 48 kHz (decoded like any recording). */
function wavOf(samples: Float32Array): ArrayBuffer {
  const frames = samples.length;
  const view = new DataView(new ArrayBuffer(44 + frames * 2));
  const text = (at: number, s: string) =>
    [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + frames * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * 2, true);
  samples.forEach((v, i) => view.setInt16(44 + 2 * i, Math.round(v * 32767), true));
  return view.buffer;
}

/** The test track: clicks at a known tempo after a lead-in. */
function trackWav({ bpm, leadSec, trackSec }: DriftOptions): ArrayBuffer {
  const samples = new Float32Array(Math.round(trackSec * RATE));
  const shape = clickShape();
  for (let k = 0; ; k++) {
    const start = Math.round((leadSec + (k * 60) / bpm) * RATE);
    if (start + CLICK_SAMPLES >= samples.length) break;
    const level = k % 4 === 0 ? barLevel(k / 4) : 1;
    samples.set(
      shape.map((v) => v * level),
      start,
    );
  }
  return wavOf(samples);
}

/** Clicks on every beat of `bars` 4/4 bars. */
function clickTimeline(bars: number, bpm: number, drums = false): ScoreTimeline {
  const measureTicks = 4 * PPQ;
  const clicks: DrumEvent[] = Array.from({ length: bars * 4 }, (_, k) => ({
    tick: k * PPQ,
    note: k % 4 ? 77 : 76,
    velocity: 127,
  }));
  return {
    quarterBpm: bpm,
    measureTicks,
    beatTicks: PPQ,
    played: Array.from({ length: bars }) as ScoreTimeline['played'],
    totalTicks: bars * measureTicks,
    drums: drums ? clicks : [],
    clicks,
  };
}

async function render(options: DriftOptions, wav: ArrayBuffer, only: 'click' | 'recording') {
  const ctx = new OfflineAudioContext(1, Math.ceil(options.renderSec * RATE), RATE);
  // The score's click: a 5 ms block, so its onset is exact.
  const block = ctx.createBuffer(1, 240, RATE);
  block.getChannelData(0).fill(1);
  const out = new WebAudioOut('./', {
    createContext: () => ctx,
    loadSamples: () =>
      Promise.resolve({
        format: 'ogg',
        buffers: new Map([
          [76, block],
          [77, block],
        ]),
      }),
  });
  const pumps = new Map<number, () => void>();
  let ids = 0;
  const timers: Timers = {
    setInterval: (fn) => {
      pumps.set(++ids, fn);
      return ids;
    },
    clearInterval: (id) => void pumps.delete(id as number),
  };
  const controller = new PlaybackController(out, timers);
  const bars = Math.floor(((options.trackSec - options.leadSec) * options.bpm) / 60 / 4);
  controller.load(clickTimeline(bars, options.bpm, options.drums), {
    source: { id: 'take', bytes: () => Promise.resolve(wav.slice(0)) },
    // Fixed mode at these values (resolveSync's map, checked in tests/unit/sync.test.ts).
    timeMap: TimeMap.constant(options.bpm, options.leadSec),
  });
  controller.setMix({ click: only === 'click', drums: false });
  if (only === 'click') out.setGain('recording', 0);
  controller.seekMeasure(options.startBar);
  controller.setRate(options.rate ?? 1);
  if (options.loop) {
    const { bars, gapSec } = options.loop;
    const from = options.startBar;
    controller.setLoop({ from, to: from + bars - 1, enabled: true, gapSec });
  }
  await controller.play();
  // Let Signalsmith's schedule reach its worklet before rendering starts.
  await new Promise((resolve) => setTimeout(resolve, 100));

  const step = 0.025;
  const end = options.renderSec - 2 * step;
  const pumpAt = (t: number): void => {
    if (t >= end) return;
    void ctx.suspend(t).then(() => {
      const { change } = options;
      if (change && t >= change.sec && t - step < change.sec) controller.setRate(change.rate);
      for (const fn of [...pumps.values()]) fn();
      pumpAt(t + step);
      void ctx.resume();
    });
  };
  pumpAt(step);
  const data = (await ctx.startRendering()).getChannelData(0);
  return { data, voice: String(out.diagnostics()['recording']) };
}

export async function measureDrift(options: DriftOptions): Promise<DriftResult> {
  const wav = trackWav(options);
  const clickRender = await render(options, wav, 'click');
  const recordingRender = await render(options, wav, 'recording');

  // Click onsets: the block's first sample (it is the only sound in this render).
  const onsets: number[] = [];
  const clicks = clickRender.data;
  for (let i = 0; i < clicks.length; i++) {
    if (clicks[i]! > 0.5) {
      onsets.push(i);
      i += Math.round(0.05 * RATE);
    }
  }
  // Where the recording's click lines up best (cross-correlation), ±20 ms around each.
  const shape = clickShape();
  const energy = shape.reduce((a, v) => a + v * v, 0);
  const rec = recordingRender.data;
  const reach = Math.round(0.02 * RATE);
  const matched = onsets
    .filter((at) => at + reach + CLICK_SAMPLES < rec.length)
    .map((at) => {
      let best = 0;
      let score = -Infinity;
      for (let lag = -reach; lag <= reach; lag++) {
        let sum = 0;
        for (let i = 0; i < CLICK_SAMPLES; i++) sum += rec[at + lag + i]! * shape[i]!;
        if (sum > score) [best, score] = [lag, sum];
      }
      return { offset: best / RATE, level: score / energy, time: at / RATE };
    });
  // Away from every beat (20 ms before it to 60 ms after), the recording is silent.
  let stray = 0;
  let strayAt = 0;
  const first = onsets[0] ?? 0;
  const last = onsets.at(-1) ?? 0;
  let k = 0;
  for (let i = first; i < last; i++) {
    while (k < onsets.length && onsets[k]! + 0.06 * RATE < i) k++;
    const near = k < onsets.length && i >= onsets[k]! - 0.02 * RATE;
    if (!near && Math.abs(rec[i]!) > stray) [stray, strayAt] = [Math.abs(rec[i]!), i / RATE];
  }
  return {
    clicks: onsets.length,
    offsets: matched.map((m) => m.offset),
    levels: matched.map((m) => m.level),
    times: matched.map((m) => m.time),
    clickPeak: clicks.reduce((a, v) => Math.max(a, Math.abs(v)), 0),
    stray,
    strayAt,
    voice: recordingRender.voice,
  };
}

export interface ToneResult {
  /** The tone's frequency in the render, from its zero crossings (Hz). */
  frequency: number;
  voice: string;
}

/**
 * A 440 Hz tone recording played at `rate` through the real chain: Signalsmith keeps the
 * pitch, so the tone is still 440 Hz (an AudioBufferSourceNode at that rate would not be).
 */
export async function measureTone(rate: number, hz = 440): Promise<ToneResult> {
  const samples = new Float32Array(10 * RATE);
  for (let i = 0; i < samples.length; i++)
    samples[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE);
  const wav = wavOf(samples);
  const { data, voice } = await render(
    { bpm: 120, leadSec: 0, trackSec: 10, startBar: 0, renderSec: 4, rate },
    wav,
    'recording',
  );
  // Rising zero crossings between 1.5 s and 3.5 s (well inside the playing part), with the
  // crossing placed between samples.
  const crossings: number[] = [];
  for (let i = Math.round(1.5 * RATE); i < Math.round(3.5 * RATE); i++) {
    const a = data[i - 1]!;
    const b = data[i]!;
    if (a < 0 && b >= 0) crossings.push(i - 1 + a / (a - b));
  }
  const periods = (crossings.at(-1)! - crossings[0]!) / (crossings.length - 1);
  return { frequency: RATE / periods, voice };
}

export interface FastResult {
  /** Share of samples above 0.05, and the loudest, at 100% (0.5–1.5 s) and at 125% (3–4 s). */
  before: { busy: number; peak: number };
  after: { busy: number; peak: number };
  voice: string;
}

/**
 * Above 100%, drums and click only: a 440 Hz tone recording, with the score's beats as drum
 * hits (the drum guide off), plays at 100%, then at 125% from 2 s. At 100% the tone is heard
 * and no drums; at 125% the drum hits (5 ms blocks at 1) and no tone.
 */
export async function measureFast(): Promise<FastResult> {
  const samples = new Float32Array(10 * RATE);
  for (let i = 0; i < samples.length; i++)
    samples[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE);
  const { data, voice } = await render(
    {
      bpm: 120,
      leadSec: 0,
      trackSec: 10,
      startBar: 0,
      renderSec: 4.2,
      rate: 1,
      change: { sec: 2, rate: 1.25 },
      drums: true,
    },
    wavOf(samples),
    'recording',
  );
  const span = (from: number, to: number) => {
    const part = data.subarray(Math.round(from * RATE), Math.round(to * RATE));
    let busy = 0;
    let peak = 0;
    for (const v of part) {
      if (Math.abs(v) > 0.05) busy++;
      peak = Math.max(peak, Math.abs(v));
    }
    return { busy: busy / part.length, peak };
  };
  return { before: span(0.5, 1.5), after: span(3, 4), voice };
}
