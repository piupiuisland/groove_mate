// SPDX-License-Identifier: GPL-2.0-only
// The real audio output, rendered offline in each browser (PLAN §10: rendered sound vs
// planned times): hits start where they were scheduled, velocity sets the level, and an
// open hi-hat's choke fades it out over 200 ms.
import { build } from 'vite';
import { expect, test } from './fixtures.ts';

let bundle = '';
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry: 'src/core/audio/output.ts', formats: ['iife'], name: 'GMAudio' },
    },
  });
  const output = Array.isArray(result) ? result[0]! : result;
  if (!('output' in output)) throw new Error('unexpected Vite build result');
  bundle = output.output[0].code;
});

interface Rendered {
  sampleRate: number;
  onsets: number[];
  peaks: number[];
  hat: Record<string, number>;
}

test('scheduled hits sound at their exact times and levels; a choke fades in 200 ms', async ({
  page,
}) => {
  await page.setContent('<!doctype html><title>audio</title>');
  await page.addScriptTag({ content: bundle });
  const hits = [0.1, 0.2345678, 0.37, 0.5001, 0.61111, 0.75];
  const result = await page.evaluate(async (times): Promise<Rendered> => {
    const rate = 48000;
    const ctx = new OfflineAudioContext(1, rate * 2, rate);
    // A 5 ms block of 1s (note 35) and a long 0.5 hold for the open hi-hat (note 46).
    const block = ctx.createBuffer(1, rate * 0.005, rate);
    block.getChannelData(0).fill(1);
    const hold = ctx.createBuffer(1, rate * 1, rate);
    hold.getChannelData(0).fill(0.5);
    const { WebAudioOut } = (
      window as unknown as { GMAudio: typeof import('../../src/core/audio/output.ts') }
    ).GMAudio;
    const out = new WebAudioOut('./', {
      createContext: () => ctx,
      loadSamples: () =>
        Promise.resolve({
          format: 'ogg',
          buffers: new Map([
            [35, block],
            [46, hold],
          ]),
        }),
    });
    await out.start();
    times.forEach((when, i) =>
      out.hit({ note: 35, velocity: i % 2 ? 127 : 64, bus: i % 3 ? 'drums' : 'click', when }),
    );
    out.hit({ note: 46, velocity: 127, bus: 'drums', when: 1.0, chokeAt: 1.3 });
    const data = (await ctx.startRendering()).getChannelData(0);
    // Each block: its first sample above 0.1 (every level here is ≥ 0.5), and its level.
    const onsets: number[] = [];
    const peaks: number[] = [];
    let i = 0;
    while (i < rate * 0.9 && onsets.length < times.length) {
      if (data[i]! > 0.1) {
        onsets.push(i / rate);
        peaks.push(data[i + 10]!);
        i += rate * 0.02;
      } else i++;
    }
    const at = (t: number) => data[Math.round(t * rate)]!;
    return {
      sampleRate: rate,
      onsets,
      peaks,
      hat: { before: at(1.2), half: at(1.4), after: at(1.51), late: at(1.8) },
    };
  }, hits);

  const sample = 1 / result.sampleRate;
  expect(result.onsets).toHaveLength(hits.length);
  result.onsets.forEach((t, i) => expect(Math.abs(t - hits[i]!)).toBeLessThanOrEqual(sample));
  // Gain = velocity / 127 on both buses.
  result.peaks.forEach((p, i) => expect(p).toBeCloseTo(i % 2 ? 1 : 64 / 127, 3));
  // The hold sounds at 0.5 until the choke, is halfway down at +100 ms, silent from +200 ms.
  expect(result.hat['before']).toBeCloseTo(0.5, 3);
  expect(result.hat['half']).toBeCloseTo(0.25, 2);
  expect(Math.abs(result.hat['after']!)).toBeLessThan(1e-3);
  expect(Math.abs(result.hat['late']!)).toBeLessThan(1e-3);
});

let voiceBundle = '';
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry: 'src/core/audio/recordingVoice.ts', formats: ['iife'], name: 'GMVoice' },
    },
  });
  const output = Array.isArray(result) ? result[0]! : result;
  if (!('output' in output)) throw new Error('unexpected Vite build result');
  voiceBundle = output.output[0].code;
});

/**
 * The recording voice, rendered offline: a track of 1 kHz clicks at 0.5, 1.0 and 1.5 s,
 * played from 0.2 s into it at context time 0.3. Each click's loudest sample must land where
 * the schedule puts it: Signalsmith smears a click but must not move it (spike S2: ~2 ms).
 */
for (const { stretch, rate } of [
  { stretch: false, rate: 1 },
  { stretch: true, rate: 1 },
  { stretch: true, rate: 0.8 },
]) {
  test(`the recording plays on schedule (${stretch ? 'Signalsmith' : 'buffer'}, rate ${rate})`, async ({
    page,
  }) => {
    const warnings: string[] = [];
    page.on('console', (m) => void (m.text().includes('Signalsmith') && warnings.push(m.text())));
    // A secure origin (the test server): AudioWorklet is missing on about:blank.
    await page.goto('./404');
    await page.setContent('<!doctype html><title>voice</title>');
    await page.addScriptTag({ content: voiceBundle });
    const result = await page.evaluate(
      async ({ stretch, rate }) => {
        const sampleRate = 48000;
        const clicks = [0.5, 1.0, 1.5];
        const ctx = new OfflineAudioContext(1, sampleRate * 3, sampleRate);
        const track = ctx.createBuffer(1, sampleRate * 2, sampleRate);
        const data = track.getChannelData(0);
        for (const at of clicks) {
          const start = Math.round(at * sampleRate);
          for (let i = 0; i < 480; i++) {
            data[start + i] =
              Math.sin((2 * Math.PI * 1000 * i) / sampleRate) * Math.exp(-i / 120) * 0.8;
          }
        }
        // A copy: Firefox detaches a buffer's channel data once it plays.
        const template = data.slice(sampleRate * 0.5, sampleRate * 0.5 + 480);
        const { createRecordingVoice } = (
          window as unknown as { GMVoice: typeof import('../../src/core/audio/recordingVoice.ts') }
        ).GMVoice;
        const voice = await createRecordingVoice(ctx, track, ctx.destination, { stretch });
        voice.play(0.3, 0.2, rate);
        // Let the schedule reach the worklet before rendering starts.
        await new Promise((resolve) => setTimeout(resolve, 100));
        const out = (await ctx.startRendering()).getChannelData(0);
        // Each click: where the click itself correlates best with the output, ±30 ms around
        // where it should be (a click smeared by the stretch still lines up).
        const expected = clicks.map((at) => 0.3 + (at - 0.2) / rate);
        const found = expected.map((t) => {
          let best = 0;
          let score = -Infinity;
          const centre = Math.round(t * sampleRate);
          for (let lag = -1440; lag <= 1440; lag++) {
            let sum = 0;
            for (let i = 0; i < 480; i++) sum += out[centre + lag + i]! * template[i]!;
            if (sum > score) [best, score] = [lag, sum];
          }
          let level = 0;
          for (let i = 0; i < 480; i++) level = Math.max(level, Math.abs(out[centre + best + i]!));
          return { offBy: best / sampleRate, level };
        });
        return { kind: voice.kind, found };
      },
      { stretch, rate },
    );
    expect(warnings).toEqual([]);
    expect(result.kind).toBe(stretch ? 'stretch' : 'buffer');
    result.found.forEach(({ offBy, level }, i) => {
      expect(level).toBeGreaterThan(0.2);
      expect(
        Math.abs(offBy),
        `click ${i + 1} is off by ${(offBy * 1000).toFixed(2)} ms`,
      ).toBeLessThan(stretch ? 0.003 : 1 / 48000);
    });
  });
}
