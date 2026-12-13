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
}

export interface DriftResult {
  /** Score clicks heard, by context time. */
  clicks: number;
  /** Per click: recording beat time − click time, in seconds. */
  offsets: number[];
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

/** The test track as a 16-bit mono WAV file at 48 kHz (decoded like any recording). */
function trackWav({ bpm, leadSec, trackSec }: DriftOptions): ArrayBuffer {
  const frames = Math.round(trackSec * RATE);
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
  const shape = clickShape();
  for (let k = 0; ; k++) {
    const start = Math.round((leadSec + (k * 60) / bpm) * RATE);
    if (start + CLICK_SAMPLES >= frames) break;
    shape.forEach((v, i) => view.setInt16(44 + 2 * (start + i), Math.round(v * 32767), true));
  }
  return view.buffer;
}

/** Clicks on every beat of `bars` 4/4 bars. */
function clickTimeline(bars: number, bpm: number): ScoreTimeline {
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
    drums: [],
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
  controller.load(clickTimeline(bars, options.bpm), {
    source: { id: 'take', bytes: () => Promise.resolve(wav.slice(0)) },
    // Fixed mode at these values (resolveSync's map, checked in tests/unit/sync.test.ts).
    timeMap: TimeMap.constant(options.bpm, options.leadSec),
  });
  controller.setMix({ click: only === 'click', drums: false });
  if (only === 'click') out.setGain('recording', 0);
  controller.seekMeasure(options.startBar);
  await controller.play();
  // Let Signalsmith's schedule reach its worklet before rendering starts.
  await new Promise((resolve) => setTimeout(resolve, 100));

  const step = 0.025;
  const end = options.renderSec - 2 * step;
  const pumpAt = (t: number): void => {
    if (t >= end) return;
    void ctx.suspend(t).then(() => {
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
  const rec = recordingRender.data;
  const reach = Math.round(0.02 * RATE);
  const offsets = onsets
    .filter((at) => at + reach + CLICK_SAMPLES < rec.length)
    .map((at) => {
      let best = 0;
      let score = -Infinity;
      for (let lag = -reach; lag <= reach; lag++) {
        let sum = 0;
        for (let i = 0; i < CLICK_SAMPLES; i++) sum += rec[at + lag + i]! * shape[i]!;
        if (sum > score) [best, score] = [lag, sum];
      }
      return best / RATE;
    });
  return { clicks: onsets.length, offsets, voice: recordingRender.voice };
}
