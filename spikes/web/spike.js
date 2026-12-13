// Phase 0 spikes S2–S4 (throwaway). Each window.sN() returns a JSON-able report.
import SignalsmithStretch from './vendor/SignalsmithStretch.mjs';

const SR = 48000;

// ---------------------------------------------------------------- helpers

/** Input: 20 s mono. A quiet 220 Hz tone (to expose seam glitches) plus a
 *  sharp 2 kHz burst every 0.5 s from 0.25 s. */
function clickTrack(seconds = 20) {
  const x = new Float32Array(seconds * SR);
  for (let i = 0; i < x.length; i++) x[i] = 0.05 * Math.sin((2 * Math.PI * 220 * i) / SR);
  for (let t = 0.25; t < seconds - 0.1; t += 0.5) {
    const start = Math.round(t * SR);
    for (let k = 0; k < 0.01 * SR; k++) {
      x[start + k] += 0.9 * Math.exp(-k / (0.002 * SR)) * Math.sin((2 * Math.PI * 2000 * k) / SR);
    }
  }
  return x;
}

/** First sample in [from, to) s whose |x| exceeds half the window's peak, in seconds. */
function onsetIn(x, from, to) {
  const a = Math.max(0, Math.round(from * SR));
  const b = Math.min(x.length, Math.round(to * SR));
  let peak = 0;
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(x[i]));
  if (peak < 0.2) return null;
  for (let i = a; i < b; i++) if (Math.abs(x[i]) >= peak * 0.5) return i / SR;
  return null;
}

const INPUT = clickTrack();
const inputOnsets = [];
for (let t = 0.25; t < 19.9; t += 0.5) inputOnsets.push(onsetIn(INPUT, t - 0.05, t + 0.05));

/** Largest sample-to-sample jump in [from, to) s, outside the bursts. */
function maxJump(x, from, to, skip) {
  let m = 0;
  for (let i = Math.round(from * SR) + 1; i < Math.round(to * SR); i++) {
    const t = i / SR;
    if (skip.some((s) => t > s - 0.005 && t < s + 0.03)) continue;
    m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  }
  return m;
}

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const stats = (errs) => {
  const ms = errs.map((e) => e * 1000);
  const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
  return {
    n: ms.length,
    meanMs: round(mean),
    minMs: round(Math.min(...ms)),
    maxMs: round(Math.max(...ms)),
    spreadMs: round(Math.max(...ms) - Math.min(...ms)),
  };
};

/** Render with a stretch node. `plan(node, ctx)` schedules; `midway` are
 *  [ctxTime, fn] pairs run while the render is suspended (a look-ahead scheduler). */
async function renderStretch(seconds, plan, midway = []) {
  const ctx = new OfflineAudioContext(1, seconds * SR, SR);
  const node = await SignalsmithStretch(ctx);
  node.connect(ctx.destination);
  await node.addBuffers([INPUT.slice()]);
  const latency = await node.latency();
  await plan(node, ctx);
  await node.latency(); // round trip: every message before this one has been handled
  for (const [t, fn] of midway) {
    ctx.suspend(t).then(async () => {
      await fn(node, ctx);
      await node.latency();
      ctx.resume();
    });
  }
  const out = (await ctx.startRendering()).getChannelData(0);
  return { out, latency };
}

/** Segments [{output, input, rate, until}] → expected output time of each input onset. */
function expectedOnsets(segments) {
  const exp = [];
  for (const s of segments) {
    for (const t of inputOnsets) {
      if (t < s.input) continue;
      const o = s.output + (t - s.input) / s.rate;
      if (o >= s.until - 0.02) break;
      exp.push(o);
    }
  }
  return exp;
}

function measure(out, expected) {
  const errs = [];
  const missed = [];
  for (const e of expected) {
    const got = onsetIn(out, e - 0.06, e + 0.06);
    if (got === null) missed.push(round(e, 3));
    else errs.push(got - e);
  }
  return { ...stats(errs), missed };
}

// ---------------------------------------------------------------- S2

async function steady(rate) {
  const seg = { output: 0.5, input: 2, rate, until: 6 };
  const { out, latency } = await renderStretch(6, (n) =>
    n.schedule({ active: true, output: seg.output, input: seg.input, rate }),
  );
  return { rate, latencyMs: round(latency * 1000), ...measure(out, expectedOnsets([seg])) };
}

/** Loop seam: play input 2.0… from 0.5 s, then jump back to 2.0 at 3.0 s. */
async function seam(rate, mode) {
  const a = { output: 0.5, input: 2, rate, until: 3 };
  const b = { output: 3, input: 2, rate, until: 6 };
  const schedB = (n) => n.schedule({ active: true, output: b.output, input: b.input, rate });
  const { out } = await renderStretch(
    6,
    async (n) => {
      await n.schedule({ active: true, output: a.output, input: a.input, rate });
      if (mode === 'queued-upfront') await schedB(n);
    },
    mode === 'scheduler' ? [[2.5, schedB]] : [],
  );
  const exp = expectedOnsets([a, b]);
  const before = measure(out, exp.filter((t) => t < 3));
  const after = measure(out, exp.filter((t) => t >= 3));
  const steadyJump = maxJump(out, 1.0, 2.8, exp);
  const seamJump = maxJump(out, 2.9, 3.2, exp);
  return {
    rate,
    mode,
    before,
    after,
    seamGlitchRatio: round(seamJump / steadyJump),
  };
}

/** Plain AudioBufferSourceNode at rate 1, for comparison (the fallback). */
async function bufferSource() {
  const ctx = new OfflineAudioContext(1, 6 * SR, SR);
  const buf = ctx.createBuffer(1, INPUT.length, SR);
  buf.copyToChannel(INPUT, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start(0.5, 2);
  const out = (await ctx.startRendering()).getChannelData(0);
  return measure(out, expectedOnsets([{ output: 0.5, input: 2, rate: 1, until: 6 }]));
}

const attempt = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    return { error: String(e.message || e) };
  }
};
window.s2 = async () => ({
  bufferSourceRate1: await attempt(bufferSource),
  steady: [await attempt(() => steady(1)), await attempt(() => steady(0.75)), await attempt(() => steady(0.5))],
  seams: [
    await attempt(() => seam(1, 'scheduler')),
    await attempt(() => seam(0.75, 'scheduler')),
    await attempt(() => seam(0.75, 'queued-upfront')),
  ],
});

// ---------------------------------------------------------------- S3

window.s3 = async () => {
  const ctx = new AudioContext();
  await ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  g.gain.value = 0;
  osc.connect(g).connect(ctx.destination);
  osc.start();
  const samples = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 1500) {
    await new Promise((r) => setTimeout(r, 100));
    const ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    const now = performance.now();
    samples.push({
      atMs: round(now - t0, 0),
      currentTime: round(ctx.currentTime, 4),
      baseLatencyMs: ctx.baseLatency === undefined ? null : round(ctx.baseLatency * 1000),
      outputLatencyMs: ctx.outputLatency === undefined ? null : round(ctx.outputLatency * 1000),
      // How far the timestamp's context time trails currentTime, and how old it is.
      tsBehindMs: ts ? round((ctx.currentTime - ts.contextTime) * 1000) : null,
      tsAgeMs: ts ? round(now - ts.performanceTime) : null,
    });
  }
  osc.stop();
  await ctx.close();
  return {
    state: ctx.state,
    sampleRate: ctx.sampleRate,
    hasGetOutputTimestamp: typeof AudioContext.prototype.getOutputTimestamp === 'function',
    hasOutputLatency: 'outputLatency' in AudioContext.prototype,
    samples,
  };
};

// ---------------------------------------------------------------- S4

window.s4 = async () => {
  const names = ['Kick', 'Snare Normal', 'Hi Hat Normal', 'Hi Hat Open', 'Crash', 'Ride', 'Floor Tom', 'metronomeClick'];
  const ctx = new OfflineAudioContext(1, SR, SR);
  const decode = async (url) => {
    try {
      const b = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
      const x = b.getChannelData(0);
      let peak = 0;
      for (const v of x) peak = Math.max(peak, Math.abs(v));
      let onset = 0;
      while (onset < x.length && Math.abs(x[onset]) < peak * 0.1) onset++;
      return { ok: true, durationMs: round(b.duration * 1000, 1), onsetMs: round((onset / b.sampleRate) * 1000, 2) };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  };
  const rows = [];
  for (const n of names) {
    const ogg = await decode(`samples/ogg/${encodeURIComponent(n)}.ogg`);
    const mp3 = await decode(`samples/mp3/${encodeURIComponent(n)}.mp3`);
    rows.push({ name: n, ogg, mp3, mp3MinusOggOnsetMs: ogg.ok && mp3.ok ? round(mp3.onsetMs - ogg.onsetMs, 2) : null });
  }
  const a = document.createElement('audio');
  return {
    canPlayType: { ogg: a.canPlayType('audio/ogg; codecs="vorbis"'), mp3: a.canPlayType('audio/mpeg') },
    rows,
  };
};

document.body.dataset.ready = '1';
