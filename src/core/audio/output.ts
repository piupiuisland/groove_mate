// SPDX-License-Identifier: GPL-2.0-only
/**
 * The audio graph (ARCHITECTURE §6): one AudioContext, sample voices into a drums bus and a
 * click bus, both into a master gain. Knows notes, velocities and context times only.
 */
import { createRecordingVoice, type RecordingVoice } from './recordingVoice.ts';
import { SampleLoader, type SampleBank, type SampleFormat } from './samples.ts';

/** `count`: the count-in, at the click's volume but heard even when the click is off. */
/**
 * `guide`: drum hits heard whatever the drums' own gain (the drum guide standing in for a
 * recording that is silent, above its speed limit).
 */
export type Bus = 'drums' | 'click' | 'count' | 'guide';
export type Gain = Bus | 'recording' | 'master';

/** A recording to play: decoded at the context's rate when playback starts. */
export interface RecordingSource {
  id: string;
  bytes(): Promise<ArrayBuffer>;
}

export interface Hit {
  note: number;
  velocity: number;
  bus: Bus;
  /** Context time the hit sounds. */
  when: number;
  /** Fade out from this context time (an open hi-hat closed by the next hi-hat). */
  chokeAt?: number;
}

/** What playback needs from the audio side; tests stand in a fake. */
export interface AudioOut {
  /** Call inside the user gesture that starts playback (Safari rule); resolves when ready. */
  start(): Promise<void>;
  readonly currentTime: number;
  /**
   * Context time of the sound leaving the speakers at `performance.now()` = `perfNow`, a
   * frame's time (requestAnimationFrame): always the newest moment asked about.
   */
  heardTime(perfNow: number): number;
  /**
   * Context time of the sound that was leaving the speakers at `eventPerf`, an input event's
   * `timeStamp` (already in the past when it is handled).
   */
  heardTimeAt(eventPerf: number): number;
  hit(hit: Hit): void;
  /** Stop every scheduled and sounding voice now. */
  silence(): void;
  setGain(bus: Gain, value: number): void;
  /** The recording to play from now on (null: none). Loaded by the next start(). */
  setRecording(source: RecordingSource | null): void;
  /** True once start() has loaded the current recording. */
  readonly recordingReady: boolean;
  /**
   * How the loaded recording plays: 'stretch' (Signalsmith, any speed, pitch kept) or
   * 'buffer' (no AudioWorklet: speed 1 only); null before start() has loaded it.
   */
  readonly recordingKind: 'stretch' | 'buffer' | null;
  /** From context time `when`, play the recording from `offset` s at `rate`. */
  playRecording(when: number, offset: number, rate: number): void;
  /** Stop the recording (at `when`, else now); a stop now also lifts every mute. */
  stopRecording(when?: number): void;
  /**
   * The stretches [from, to) of context time in which the recording is silent (a loop's gaps
   * and count-ins), replacing the ones given before: sample-accurate gain automation, so the
   * voice plays on underneath and needs no restart. A mute already under way can be
   * lengthened or shortened.
   */
  setRecordingMutes(mutes: readonly (readonly [from: number, to: number])[]): void;
  /** Context state, clock, latencies, dropped hits: for bug reports. */
  diagnostics?(): Record<string, unknown>;
}

/** The fade into and out of a muted stretch of the recording (a loop's gap). */
const MUTE_RAMP = 0.005;

/** MIDI.js plays a note at 2·velocity/127; half of that leaves headroom, same balance. */
const velocityGain = (velocity: number) => velocity / 127;
/** MIDI.js note-off: a 200 ms linear fade, then stop at 300 ms. */
const CHOKE_FADE = 0.2;
const CHOKE_STOP = 0.3;
/** Stop fades out over this long, so it doesn't click. */
const STOP_FADE = 0.01;
/** A real-time context ticks in 128-frame quanta: extrapolate a little past the last one. */
const MAX_EXTRAPOLATION = 0.05;
/** A hit this late is dropped, not played at once: a throttled timer must not pile them up. */
export const LATE_LIMIT = 0.03;
/**
 * Whether the heard time also subtracts `baseLatency` (ARCHITECTURE §4.4). Provisional: the
 * headless spike (S3) suggests `outputLatency` alone; the real-device check in Phase 2
 * decides, and changes only this line.
 */
export const SUBTRACT_BASE_LATENCY = true;
/** The samples are decoded at this rate, whatever the context's. */
export const SAMPLE_RATE = 48000;

export interface OutputOptions {
  /** The context to play into (tests pass an OfflineAudioContext). Default: a new AudioContext. */
  createContext?: () => BaseAudioContext;
  /** The kit (tests pass synthetic buffers). Default: the samples under `<base>samples/`. */
  loadSamples?: (ctx: BaseAudioContext) => Promise<SampleBank>;
  /** false: play the recording without Signalsmith (rate 1 only). */
  stretch?: boolean;
  /** The performance clock in ms (tests pass their own). Default: performance.now(). */
  now?: () => number;
}

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class WebAudioOut implements AudioOut {
  private readonly loader: SampleLoader;
  private readonly createContext: () => BaseAudioContext;
  private readonly now: () => number;
  private readonly loadSamples: (ctx: BaseAudioContext) => Promise<SampleBank>;
  private ctx: BaseAudioContext | null = null;
  private ready: Promise<void> | null = null;
  private buffers = new Map<number, AudioBuffer>();
  private buses: Record<Gain, GainNode> | null = null;
  /** Between the recording voice and its bus: muted in a loop's gaps (muteRecording). */
  private gate: GainNode | null = null;
  private readonly gains: Record<Gain, number> = {
    drums: 1,
    click: 1,
    count: 1,
    guide: 1,
    recording: 1,
    master: 1,
  };
  private readonly stretch: boolean;
  private recordingSource: RecordingSource | null = null;
  private voice: { id: string; voice: RecordingVoice } | null = null;
  private voiceLoading: Promise<void> | null = null;
  private readonly voices = new Set<Voice>();
  private lastCtx = -1;
  private lastPerf = 0;
  private latency = 0;
  format: SampleFormat | null = null;
  /** Hits dropped for being late (see LATE_LIMIT). */
  dropped = 0;

  /** `base`: the app's base URL (samples live under `<base>samples/`). */
  constructor(base: string, options: OutputOptions = {}) {
    this.loader = new SampleLoader(base);
    this.createContext =
      options.createContext ?? (() => new AudioContext({ latencyHint: 'interactive' }));
    this.loadSamples = options.loadSamples ?? ((ctx) => this.loader.load(ctx));
    this.stretch = options.stretch ?? true;
    this.now = options.now ?? (() => performance.now());
  }

  /** Fetch the samples' bytes ahead of the first Play. */
  /**
   * Fetch and decode the samples before the first Play, in a throwaway OfflineAudioContext
   * (no user gesture needed), so Play only has to resume the real context. Buffers decoded
   * at 48 kHz play in a context of any rate.
   */
  prefetch(): void {
    this.loader.prefetch();
    if (typeof OfflineAudioContext === 'undefined') return;
    this.load(new OfflineAudioContext(1, 1, SAMPLE_RATE)).catch(() => {}); // start() reports it
  }

  /**
   * The kit's samples (decoded at 48 kHz, as prefetch does), for drawing the drums: Song
   * Setup's drum lane. Needs no user gesture.
   */
  async samples(): Promise<ReadonlyMap<number, AudioBuffer>> {
    if (!this.ready) {
      if (typeof OfflineAudioContext === 'undefined') throw new Error('no OfflineAudioContext');
      await this.load(new OfflineAudioContext(1, 1, SAMPLE_RATE));
    } else await this.ready;
    return this.buffers;
  }

  private load(ctx: BaseAudioContext): Promise<void> {
    this.ready ??= this.loadSamples(ctx).then((bank) => {
      this.buffers = bank.buffers;
      this.format = bank.format;
    });
    const ready = this.ready;
    ready.catch(() => {
      if (this.ready === ready) this.ready = null; // let the next Play try again
    });
    return ready;
  }

  start(): Promise<void> {
    if (!this.ctx) {
      // Created and resumed synchronously in the gesture: Safari's rule.
      this.ctx = this.createContext();
      const ctx = this.ctx;
      const node = (value: number) => {
        const gain = ctx.createGain();
        gain.gain.value = value;
        return gain;
      };
      const master = node(this.gains.master);
      master.connect(ctx.destination);
      const drums = node(this.gains.drums);
      const click = node(this.gains.click);
      const count = node(this.gains.count);
      const guide = node(this.gains.guide);
      const recording = node(this.gains.recording);
      drums.connect(master);
      click.connect(master);
      count.connect(master);
      guide.connect(master);
      recording.connect(master);
      this.buses = { drums, click, count, guide, recording, master };
      this.gate = ctx.createGain();
      this.gate.connect(recording);
    }
    // An OfflineAudioContext can't be resumed before it renders; it starts with startRendering().
    const resumed = isOffline(this.ctx) ? null : (this.ctx as AudioContext).resume();
    return Promise.all([resumed, this.load(this.ctx), this.loadRecording()]).then(() => undefined);
  }

  setRecording(source: RecordingSource | null): void {
    this.recordingSource = source;
    if (this.voice && this.voice.id !== source?.id) {
      this.voice.voice.disconnect();
      this.voice = null;
    }
  }

  get recordingReady(): boolean {
    return !!this.voice && this.voice.id === this.recordingSource?.id;
  }

  /** Decode the current recording with the real context (its sample rate) into a voice. */
  private loadRecording(): Promise<void> {
    const source = this.recordingSource;
    const ctx = this.ctx;
    if (!source || !ctx || !this.buses || this.recordingReady) return Promise.resolve();
    if (this.voiceLoading) return this.voiceLoading;
    const destination = this.gate ?? this.buses.recording;
    this.voiceLoading = (async () => {
      const buffer = await ctx.decodeAudioData((await source.bytes()).slice(0));
      const voice = await createRecordingVoice(ctx, buffer, destination, {
        stretch: this.stretch,
      });
      if (this.recordingSource?.id === source.id) this.voice = { id: source.id, voice };
      else voice.disconnect();
    })().finally(() => (this.voiceLoading = null));
    return this.voiceLoading;
  }

  get recordingKind(): 'stretch' | 'buffer' | null {
    return this.recordingReady ? this.voice!.voice.kind : null;
  }

  playRecording(when: number, offset: number, rate: number): void {
    if (this.recordingReady) this.voice!.voice.play(when, offset, rate);
  }

  stopRecording(when?: number): void {
    this.voice?.voice.stop(when);
    if (when === undefined && this.gate && this.ctx) {
      this.gate.gain.cancelScheduledValues(0);
      this.gate.gain.setValueAtTime(1, this.ctx.currentTime);
    }
  }

  setRecordingMutes(mutes: readonly (readonly [from: number, to: number])[]): void {
    const gain = this.gate?.gain;
    const ctx = this.ctx;
    if (!gain || !ctx) return;
    const now = ctx.currentTime;
    gain.cancelScheduledValues(now);
    const muted = mutes.some(([from, to]) => now >= from && now < to);
    gain.setValueAtTime(muted ? 0 : 1, now);
    // Short ramps, ending at the seam and at the restart: no click, and the bar's first
    // sample after the gap is at full level.
    for (const [from, to] of [...mutes].sort((a, b) => a[0] - b[0])) {
      if (to <= now) continue;
      if (from > now) {
        gain.setValueAtTime(1, Math.max(now, from - MUTE_RAMP));
        gain.linearRampToValueAtTime(0, from);
      }
      gain.setValueAtTime(0, Math.max(now, to - MUTE_RAMP));
      gain.linearRampToValueAtTime(1, to);
    }
  }

  get currentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  heardTimeAt(eventPerf: number): number {
    // Now, then back by the event's age: the extrapolation below only ever moves forward.
    const now = this.now();
    return this.heardTime(now) - Math.max(0, now - eventPerf) / 1000;
  }

  heardTime(perfNow: number): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const t = ctx.currentTime;
    if (t !== this.lastCtx) {
      this.lastCtx = t;
      this.lastPerf = perfNow;
    }
    // Chromium reports 0 just after resume(): keep the last real value (ARCHITECTURE §4.4).
    const realtime = ctx as Partial<AudioContext>;
    const output = realtime.outputLatency ?? 0;
    if (output > 0) this.latency = output;
    const base = SUBTRACT_BASE_LATENCY ? (realtime.baseLatency ?? 0) : 0;
    const ahead = Math.min(Math.max(0, (perfNow - this.lastPerf) / 1000), MAX_EXTRAPOLATION);
    return t + ahead - this.latency - base;
  }

  hit({ note, velocity, bus, when, chokeAt }: Hit): void {
    const ctx = this.ctx;
    const buffer = this.buffers.get(note);
    if (!ctx || !buffer || !this.buses) return;
    if (when < ctx.currentTime - LATE_LIMIT) {
      this.dropped++;
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    const level = velocityGain(velocity);
    gain.gain.value = level;
    source.connect(gain).connect(this.buses[bus]);
    const voice = { source, gain };
    this.voices.add(voice);
    source.onended = () => {
      this.voices.delete(voice);
      gain.disconnect();
    };
    source.start(Math.max(when, ctx.currentTime));
    if (chokeAt !== undefined && chokeAt > when) {
      gain.gain.setValueAtTime(level, chokeAt);
      gain.gain.linearRampToValueAtTime(0, chokeAt + CHOKE_FADE);
      source.stop(chokeAt + CHOKE_STOP);
    }
  }

  silence(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const { source, gain } of this.voices) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + STOP_FADE);
      try {
        source.stop(now + STOP_FADE);
      } catch {
        // already stopped
      }
    }
    this.voices.clear();
    this.voice?.voice.stop(now);
  }

  diagnostics(): Record<string, unknown> {
    const ctx = this.ctx as Partial<AudioContext> | null;
    return {
      contextState: ctx?.state ?? 'none',
      currentTime: ctx?.currentTime ?? null,
      sampleRate: ctx?.sampleRate ?? null,
      outputLatency: ctx?.outputLatency ?? null,
      baseLatency: ctx?.baseLatency ?? null,
      latencyUsed: this.latency,
      samples: this.format ? `${this.format}, ${this.buffers.size} loaded` : 'not loaded',
      recording: this.voice ? `${this.voice.voice.kind}, ${this.voice.id}` : 'none',
      voices: this.voices.size,
      droppedLateHits: this.dropped,
    };
  }

  setGain(bus: Gain, value: number): void {
    this.gains[bus] = value;
    const node = this.buses?.[bus];
    if (node && this.ctx) node.gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
  }
}

const isOffline = (ctx: BaseAudioContext): boolean =>
  typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
