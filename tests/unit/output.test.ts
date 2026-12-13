// SPDX-License-Identifier: GPL-2.0-only
// The Web Audio output with a stand-in context (Node has no Web Audio). The rendered sound
// itself is checked in browsers: tests/e2e/audio.spec.ts.
import { describe, expect, it } from 'vitest';
import { LATE_LIMIT, SUBTRACT_BASE_LATENCY, WebAudioOut } from '../../src/core/audio/output.ts';

const param = () => ({
  value: 1,
  setTargetAtTime() {},
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  cancelScheduledValues() {},
});
const node = <T extends object>(extra: T) => ({
  connect: (to: unknown) => to,
  disconnect() {},
  ...extra,
});

function fakeContext() {
  const started: number[] = [];
  const ctx = {
    currentTime: 0,
    outputLatency: 0,
    baseLatency: 0.005,
    destination: {},
    resume: () => Promise.resolve(),
    createGain: () => node({ gain: param() }),
    createBufferSource: () =>
      node({ buffer: null, onended: null, start: (t: number) => started.push(t), stop() {} }),
  };
  return { ctx, started };
}

async function output() {
  const { ctx, started } = fakeContext();
  const out = new WebAudioOut('./', {
    createContext: () => ctx as unknown as BaseAudioContext,
    loadSamples: () =>
      Promise.resolve({ format: 'ogg', buffers: new Map([[35, {} as AudioBuffer]]) }),
  });
  await out.start();
  return { out, ctx, started };
}

describe('web audio output', () => {
  it('hears the context time minus the output latency, keeping the last non-zero one', async () => {
    const { out, ctx } = await output();
    const base = SUBTRACT_BASE_LATENCY ? ctx.baseLatency : 0;
    ctx.currentTime = 1;
    ctx.outputLatency = 0.03;
    expect(out.heardTime(1000)).toBeCloseTo(1 - 0.03 - base, 9);
    // Chromium reports 0 right after resume(): the last real value stays.
    ctx.outputLatency = 0;
    ctx.currentTime = 2;
    expect(out.heardTime(2000)).toBeCloseTo(2 - 0.03 - base, 9);
    // Between render quanta it extrapolates with performance.now(), at most 50 ms.
    expect(out.heardTime(2010)).toBeCloseTo(2.01 - 0.03 - base, 9);
    expect(out.heardTime(3000)).toBeCloseTo(2.05 - 0.03 - base, 9);
  });

  it('places an input event at its own time, without upsetting the cursor', async () => {
    const { ctx } = fakeContext();
    let now = 0;
    const out = new WebAudioOut('./', {
      createContext: () => ctx as unknown as BaseAudioContext,
      loadSamples: () => Promise.resolve({ format: 'ogg', buffers: new Map() }),
      now: () => now,
    });
    await out.start();
    const base = SUBTRACT_BASE_LATENCY ? ctx.baseLatency : 0;
    ctx.outputLatency = 0.03;
    ctx.currentTime = 1;
    expect(out.heardTime(1000)).toBeCloseTo(1 - 0.03 - base, 9); // a frame
    // The clock moved; a key that went down at 1015 is handled at 1025.
    ctx.currentTime = 1.02;
    now = 1025;
    expect(out.heardTimeAt(1015)).toBeCloseTo(1.01 - 0.03 - base, 9);
    // The next frame extrapolates from when the change was seen (1025), not from the key.
    expect(out.heardTime(1030)).toBeCloseTo(1.025 - 0.03 - base, 9);
    // An event "from the future" (clocks a hair apart) counts as now.
    expect(out.heardTimeAt(1040)).toBeCloseTo(1.02 - 0.03 - base, 9);
  });

  it('plays a slightly late hit at once but drops one later than the limit', async () => {
    const { out, ctx, started } = await output();
    ctx.currentTime = 5;
    out.hit({ note: 35, velocity: 85, bus: 'drums', when: 6 });
    out.hit({ note: 35, velocity: 85, bus: 'drums', when: 5 - LATE_LIMIT / 2 });
    out.hit({ note: 35, velocity: 85, bus: 'drums', when: 5 - LATE_LIMIT * 2 });
    out.hit({ note: 99, velocity: 85, bus: 'drums', when: 6 }); // no sample: nothing
    expect(started).toEqual([6, 5]);
    expect(out.dropped).toBe(1);
  });
});
