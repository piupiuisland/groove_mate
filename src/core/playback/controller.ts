// SPDX-License-Identifier: GPL-2.0-only
/**
 * PlaybackController (ARCHITECTURE §7): the one object the UI drives playback through.
 * Plays the score's drums and click, and the recording when there is one, all placed through
 * one plan and one time map: the score tempo without a recording, the sync map with one.
 * Speed changes replan from a moment just ahead (ARCHITECTURE §4.3); count-in and loops plug
 * into the same plan later.
 */
import type { AudioOut, Bus, RecordingSource } from '../audio/output.ts';
import type { DrumEvent } from '../score/events.ts';
import { playedMeasureAt, type ScoreTimeline } from '../score/timeline.ts';
import { TimeMap } from '../sync/timeMap.ts';
import {
  changeRate,
  ctxOf,
  mediaAt,
  planEnd,
  playOnce,
  withMediaEnd,
  type MediaSegment,
  type Plan,
} from './plan.ts';
import { Scheduler } from './scheduler.ts';

export type Status = 'empty' | 'stopped' | 'starting' | 'playing' | 'paused' | 'error';

/** Volumes (0–1, slider positions; the gain is the square) of the recording ("song"), drums, click. */
export interface Volumes {
  song: number;
  drums: number;
  click: number;
}

export interface Snapshot {
  status: Status;
  /** Where playback starts (stopped) or started (playing), in played ticks. Stop goes back here. */
  startTick: number;
  /** Paused: where Play carries on, in played ticks (else null). */
  resumeTick: number | null;
  /** Playback speed: 1 is the recording's (or the score's) own tempo. */
  rate: number;
  click: boolean;
  drums: boolean;
  volumes: Volumes;
  /** Playing with the recording (else score only). */
  recording: boolean;
  /** The recording can't change speed here (no AudioWorklet): it plays at 100%. */
  slowDownUnavailable: boolean;
  error: string | null;
}

/** The speeds a song can be stored at (DATA_FORMAT §3.4); the UI offers 50–100%. */
export const RATE_MIN = 0.25;
export const RATE_MAX = 1.25;

/** A recording and where the score's bars fall in it. */
export interface RecordingPlayback {
  source: RecordingSource;
  timeMap: TimeMap;
}

export interface Position {
  tick: number;
  /** Played measure index. */
  measure: number;
}

/** Timers, injectable for tests. */
export interface Timers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

interface Item {
  media: number;
  event: DrumEvent;
  bus: Bus;
  chokeMedia?: number;
}

/** How often the scheduler runs, and how far ahead it schedules (ARCHITECTURE §6). */
const PUMP_MS = 25;
const HORIZON = 0.15;
/** First sound this long after Play, so nothing is scheduled in the past. */
const START_LEAD = 0.1;
/** With a recording: at least Signalsmith's latency (120 ms) ahead, so it starts exactly (S2). */
const RECORDING_LEAD = 0.25;
/**
 * A speed change starts this long after the change before it (or now), so the drums and click
 * already sent (150 ms ahead) keep their times, and the recording's change reaches
 * Signalsmith more than its 120 ms latency ahead (S2).
 */
const CHANGE_LEAD = RECORDING_LEAD;
/** Let the last notes ring this long before stopping. */
const TAIL = 0.5;
/**
 * Pumps (25 ms each) with a frozen audio clock before giving up. Opening an output can take
 * a while (Bluetooth headphones: 1–2 s; a sound server's first stream), so the clock gets
 * about 5 s to start; once it has moved, about 2 s of standing still means it has stopped.
 */
const START_PUMPS = 200;
const STALL_PUMPS = 80;

export class PlaybackController {
  private readonly out: AudioOut;
  private readonly timers: Timers;
  private timeline: ScoreTimeline | null = null;
  private timeMap: TimeMap | null = null;
  private recording: RecordingPlayback | null = null;
  private items: Item[] = [];
  private plan: Plan | null = null;
  private scheduler: Scheduler<Item> | null = null;
  private timer: unknown = null;
  /**
   * Recording changes not yet sent: Signalsmith keeps one pending change, and a new one would
   * replace it (S2), so each is sent once the one before has started (`voiceFrom`).
   */
  private voiceQueue: { when: number; offset: number; rate: number }[] = [];
  private voiceFrom = -Infinity;
  /** Context time up to which the scheduler has sent hits (its last pump's horizon). */
  private scheduledUntil = -Infinity;
  /** Audio clock at the last pump, and how many pumps in a row it has not moved. */
  private lastNow = -1;
  private stalled = 0;
  private moved = false;
  /** Bumped on every start and stop, so a start that finishes late is dropped. */
  private generation = 0;
  private state: Snapshot = {
    status: 'empty',
    startTick: 0,
    resumeTick: null,
    rate: 1,
    click: true,
    drums: true,
    volumes: { song: 1, drums: 1, click: 1 },
    recording: false,
    slowDownUnavailable: false,
    error: null,
  };
  private readonly listeners = new Set<(s: Snapshot) => void>();

  constructor(out: AudioOut, timers: Timers = globalThis) {
    this.out = out;
    this.timers = timers;
  }

  get snapshot(): Snapshot {
    return this.state;
  }

  /** Called now and on every change. Returns the unsubscribe function. */
  subscribe(fn: (s: Snapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  /**
   * Open a score, with its recording or score only. Stops playback; Play starts at the first
   * measure, or where it was with `keepStart` (a changed sync or mix of the same song).
   */
  load(
    timeline: ScoreTimeline,
    recording: RecordingPlayback | null = null,
    { keepStart = false } = {},
  ): void {
    this.stop();
    // A start before bar 1 (Setup's "From the start") is not kept: Play starts at bar 1.
    const startTick = keepStart
      ? Math.max(0, Math.min(this.state.startTick, timeline.totalTicks))
      : 0;
    this.timeline = timeline;
    this.recording = recording;
    this.out.setRecording(recording?.source ?? null);
    this.timeMap = recording?.timeMap ?? TimeMap.constant(timeline.quarterBpm);
    this.items = itemsOf(timeline, this.timeMap);
    this.set({
      status: 'stopped',
      startTick,
      resumeTick: null,
      recording: !!recording,
      slowDownUnavailable: false,
      error: null,
    });
  }

  /**
   * A sync edit: place the score on the same recording through a new map, without stopping
   * it. Playing, the recording carries on; the drums and click not yet sent follow the new
   * map (what was sent, at most the 150 ms horizon, plays the old way). Each sounds once: an
   * item moved into the past is the output's late hit (played at once, or dropped).
   */
  retime(recording: RecordingPlayback): void {
    const timeline = this.timeline;
    if (!timeline) return;
    if (this.recording?.source.id !== recording.source.id) {
      this.load(timeline, recording, { keepStart: true });
      return;
    }
    this.recording = recording;
    this.timeMap = recording.timeMap;
    this.items = itemsOf(timeline, recording.timeMap);
    if (this.plan && this.scheduler) {
      // Same media timing, new end: the song now ends where the new map puts its last bar.
      this.plan = withMediaEnd(this.plan, recording.timeMap.mediaAt(timeline.totalTicks));
      const cursor = this.scheduler.cursor;
      this.scheduler = new Scheduler(this.items, this.plan, this.emit);
      this.scheduler.resume(cursor);
    }
    this.set({});
  }

  /** Turn the click and the drums on or off; they keep their volumes. */
  setMix({ click, drums }: { click?: boolean; drums?: boolean }): void {
    this.set({ ...(click !== undefined && { click }), ...(drums !== undefined && { drums }) });
    this.applyGains();
  }

  /** The volumes of the recording, the drums and the click (0–1). */
  setVolumes(volumes: Partial<Volumes>): void {
    const clamp = (v: number | undefined, old: number) =>
      v === undefined || !Number.isFinite(v) ? old : Math.min(1, Math.max(0, v));
    const old = this.state.volumes;
    this.set({
      volumes: {
        song: clamp(volumes.song, old.song),
        drums: clamp(volumes.drums, old.drums),
        click: clamp(volumes.click, old.click),
      },
    });
    this.applyGains();
  }

  /**
   * A volume is a slider position (0–1); its gain is the square, so the slider's travel
   * sounds even (linear gain does little until near 0).
   */
  private applyGains(): void {
    const { click, drums, volumes } = this.state;
    const gain = (v: number) => v * v;
    this.out.setGain('click', click ? gain(volumes.click) : 0);
    this.out.setGain('drums', drums ? gain(volumes.drums) : 0);
    this.out.setGain('recording', gain(volumes.song));
  }

  /**
   * Playback speed (clamped to 25–125%). Playing, it changes from a moment just ahead: the
   * position carries on from there at the new speed, drums, click and recording together.
   */
  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    const next = Math.round(Math.min(RATE_MAX, Math.max(RATE_MIN, rate)) * 100) / 100;
    if (next === this.state.rate) return;
    this.set({ rate: next });
    const { plan, scheduler } = this;
    if (this.state.status !== 'playing' || !plan || !scheduler) return;
    const rate1 = this.effectiveRate();
    const last = plan.segments.at(-1)!;
    if (rate1 === last.rate) return;
    // A change still ahead that no hit has been sent from (a held + or - key): it takes the
    // new rate instead of adding another change 250 ms later, so steps don't pile up.
    if (last.ctxFrom >= this.scheduledUntil) {
      this.plan = changeRate(plan, last.ctxFrom, rate1);
      scheduler.setPlan(this.plan);
      if (this.recording) this.replaceVoice(last.ctxFrom, rate1);
      return;
    }
    const lastChange = Math.max(last.ctxFrom, this.voiceQueue.at(-1)?.when ?? this.voiceFrom);
    const at = Math.max(this.out.currentTime, lastChange) + CHANGE_LEAD;
    if (at >= planEnd(plan)) return; // the song ends first
    this.plan = changeRate(plan, at, rate1);
    scheduler.setPlan(this.plan);
    if (this.recording) {
      const media = mediaAt(this.plan, at)!;
      this.voiceQueue.push(recordingStart(at, media, rate1));
      this.sendVoice();
    }
  }

  /** The speed the plan uses: 100% for a recording that can't be slowed down. */
  private effectiveRate(): number {
    return this.recording && this.out.recordingKind === 'buffer' ? 1 : this.state.rate;
  }

  /**
   * The recording's part of the change at `at` now has rate `rate`. Still waiting: replaced
   * in the queue. Sent but not started: sent again, which replaces Signalsmith's pending
   * change with the same change at the new rate (nothing earlier is lost).
   */
  private replaceVoice(at: number, rate: number): void {
    const entry = recordingStart(at, mediaAt(this.plan!, at)!, rate);
    if (this.voiceQueue.length) {
      this.voiceQueue[this.voiceQueue.length - 1] = entry;
    } else if (this.out.currentTime < this.voiceFrom) {
      this.out.playRecording(entry.when, entry.offset, entry.rate);
      this.voiceFrom = entry.when;
    }
  }

  /** Send the next recording change once the one before has started (S2). */
  private sendVoice(): void {
    const next = this.voiceQueue[0];
    if (!next || this.out.currentTime < this.voiceFrom) return;
    this.voiceQueue.shift();
    this.out.playRecording(next.when, next.offset, next.rate);
    this.voiceFrom = next.when;
  }

  /** Where Play starts. While playing, restarts from there. */
  seekMeasure(measure: number): void {
    const timeline = this.timeline;
    if (!timeline) return;
    const index = Math.max(0, Math.min(timeline.played.length - 1, measure));
    this.seekTick(index * timeline.measureTicks);
  }

  /**
   * Start at a time in the recording (seconds), which may be before bar 1: the recording's
   * start, to hear the first downbeat come. Clamped to the song's end.
   */
  seekMedia(sec: number): void {
    const { timeline, timeMap } = this;
    if (!timeline || !timeMap) return;
    this.seekTick(Math.min(timeMap.tickAt(sec), timeline.totalTicks - timeline.measureTicks));
  }

  private seekTick(startTick: number): void {
    if (this.state.status === 'playing' || this.state.status === 'starting') {
      this.stop();
      this.set({ startTick });
      void this.play();
    } else {
      // Paused: a new start forgets where it paused.
      this.set({
        startTick,
        resumeTick: null,
        ...(this.state.status === 'paused' && { status: 'stopped' }),
      });
    }
  }

  /**
   * Start from `startTick`, or carry on from where it paused. Call from the user gesture
   * (Play button, Space).
   */
  async play(): Promise<void> {
    const timeline = this.timeline;
    const map = this.timeMap;
    if (!timeline || !map || this.state.status === 'playing') return;
    const fromTick = this.state.resumeTick ?? this.state.startTick;
    const generation = ++this.generation;
    this.set({ status: 'starting', error: null });
    try {
      await this.out.start();
    } catch (e) {
      if (generation === this.generation) {
        this.set({ status: 'error', error: `Audio could not start: ${(e as Error).message}` });
      }
      return;
    }
    if (generation !== this.generation) return;
    const recording = this.recording;
    const rate = this.effectiveRate();
    const ctxStart = this.out.currentTime + (recording ? RECORDING_LEAD : START_LEAD);
    const mediaFrom = map.mediaAt(fromTick);
    this.plan = playOnce({
      ctxStart,
      mediaFrom,
      mediaTo: map.mediaAt(timeline.totalTicks),
      rate,
    });
    const plan = this.plan;
    this.voiceQueue = [];
    this.voiceFrom = -Infinity;
    this.scheduledUntil = -Infinity;
    if (recording) {
      this.voiceQueue.push(recordingStart(ctxStart, mediaFrom, rate));
      this.sendVoice();
    }
    this.scheduler = new Scheduler(this.items, plan, this.emit);
    this.set({
      status: 'playing',
      resumeTick: null,
      slowDownUnavailable: !!recording && this.out.recordingKind === 'buffer',
    });
    this.lastNow = this.out.currentTime;
    this.stalled = 0;
    this.moved = false;
    this.pump();
    this.timer = this.timers.setInterval(() => this.pump(), PUMP_MS);
  }

  /** Stop, and go back to the start bar. */
  stop(): void {
    this.halt();
    this.out.silence();
    if (this.state.status === 'paused') this.set({ status: 'stopped', resumeTick: null });
  }

  /**
   * Pause where the music is heard (at `performance.now()` = `perfNow`), from the start of
   * that beat: Play carries on from there, Stop goes back to the start bar.
   */
  pause(perfNow: number = globalThis.performance?.now() ?? 0): void {
    if (this.state.status === 'starting') {
      this.stop();
      return;
    }
    if (this.state.status !== 'playing') return;
    const { timeline } = this;
    const position = this.positionAt(perfNow);
    this.halt();
    this.out.silence();
    if (!timeline || !position) return;
    const beat = Math.floor(position.tick / timeline.beatTicks) * timeline.beatTicks;
    const resumeTick = Math.max(0, Math.min(beat, timeline.totalTicks - timeline.beatTicks));
    this.set({ status: 'paused', resumeTick });
  }

  /** Stop scheduling. At the natural end the last notes ring on (no silence()). */
  private halt(): void {
    this.out.stopRecording();
    this.generation++;
    if (this.timer !== null) this.timers.clearInterval(this.timer);
    this.timer = null;
    this.scheduler = null;
    this.plan = null;
    this.voiceQueue = [];
    if (this.state.status === 'playing' || this.state.status === 'starting') {
      this.set({ status: 'stopped' });
    }
  }

  /**
   * The heard position at `performance.now()` = `perfNow` (a frame's time); null when not
   * playing. Before the first sound (the start lead and output latency) it is the start.
   */
  positionAt(perfNow: number): Position | null {
    const { plan, timeline, timeMap } = this;
    if (!plan || !timeline || !timeMap) return null;
    const heard = this.out.heardTime(perfNow);
    const first = plan.segments[0];
    const media = mediaAt(plan, heard) ?? (first && heard < first.ctxFrom ? first.mediaFrom : null);
    if (media === null) return null;
    const tick = timeMap.tickAt(media);
    return { tick, measure: playedMeasureAt(timeline, tick) };
  }

  /**
   * What a tap means: the recording time (score seconds without one) heard when the key or
   * pointer went down, at the event's `timeStamp`, however late it is handled. Null when
   * nothing was sounding yet (stopped, or before the first sound).
   */
  heardMediaAt(eventTimeStamp: number): number | null {
    const plan = this.plan;
    if (!plan) return null;
    return mediaAt(plan, this.out.heardTimeAt(eventTimeStamp));
  }

  /** The choke is placed through the hit's own segment (a loop wrap starts a new one). */
  private readonly emit = (item: Item, when: number, segment: MediaSegment): void => {
    const chokeAt = item.chokeMedia === undefined ? undefined : ctxOf(segment, item.chokeMedia);
    this.out.hit({
      note: item.event.note,
      velocity: item.event.velocity,
      bus: item.bus,
      when,
      ...(chokeAt !== undefined && { chokeAt }),
    });
  };

  private pump(): void {
    const { scheduler, plan } = this;
    if (!scheduler || !plan) return;
    const now = this.out.currentTime;
    // No output device (or one the browser can't open): the clock never moves. Say so
    // rather than show playback stuck on its first bar.
    if (now === this.lastNow) {
      this.stalled++;
    } else {
      this.stalled = 0;
      this.moved = true;
    }
    this.lastNow = now;
    if (this.stalled >= (this.moved ? STALL_PUMPS : START_PUMPS)) {
      this.stop();
      this.set({
        status: 'error',
        error: 'The audio output is not running. Check that a sound output device is connected.',
      });
      return;
    }
    this.sendVoice();
    scheduler.pump(now + HORIZON);
    this.scheduledUntil = now + HORIZON;
    if (scheduler.done && now > planEnd(plan) + TAIL) this.halt();
  }

  /** State of the clock and the output, for bug reports and the real-device checks. */
  diagnostics(): Record<string, unknown> {
    return {
      status: this.state.status,
      error: this.state.error,
      startTick: this.state.startTick,
      clockMoved: this.moved,
      pumpsStalled: this.stalled,
      plan: this.plan?.segments ?? null,
      rate: this.state.rate,
      recordingChangesWaiting: this.voiceQueue.length,
      ...this.out.diagnostics?.(),
    };
  }

  private set(patch: Partial<Snapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }
}

/**
 * The recording's part of a media segment that starts at context time `at`, at media time
 * `media`: before the recording's beginning (bar 1 at 0 s, a pickup) it comes in late.
 */
function recordingStart(at: number, media: number, rate: number) {
  return { when: at + Math.max(0, -media) / rate, offset: Math.max(0, media), rate };
}

/** The score's drums and clicks in media time, sorted. */
function itemsOf(timeline: ScoreTimeline, map: TimeMap): Item[] {
  const item = (bus: Bus) => (event: DrumEvent) => ({
    media: map.mediaAt(event.tick),
    event,
    bus,
    ...(event.chokeTick !== undefined && { chokeMedia: map.mediaAt(event.chokeTick) }),
  });
  const items = [...timeline.drums.map(item('drums')), ...timeline.clicks.map(item('click'))];
  return items.sort((a, b) => a.media - b.media);
}
