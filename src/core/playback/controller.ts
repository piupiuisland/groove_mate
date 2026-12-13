// SPDX-License-Identifier: GPL-2.0-only
/**
 * PlaybackController (ARCHITECTURE §7): the one object the UI drives playback through.
 * Plays the score's drums and click, and the recording when there is one, all placed through
 * one plan and one time map: the score tempo without a recording, the sync map with one.
 * Count-in and loops plug into the same plan later.
 */
import type { AudioOut, Bus, RecordingSource } from '../audio/output.ts';
import type { DrumEvent } from '../score/events.ts';
import { playedMeasureAt, type ScoreTimeline } from '../score/timeline.ts';
import { TimeMap } from '../sync/timeMap.ts';
import { ctxOf, mediaAt, planEnd, playOnce, type Plan } from './plan.ts';
import { Scheduler } from './scheduler.ts';

export type Status = 'empty' | 'stopped' | 'starting' | 'playing' | 'error';

export interface Snapshot {
  status: Status;
  /** Where playback starts (stopped) or started (playing), in played ticks. */
  startTick: number;
  click: boolean;
  drums: boolean;
  /** Playing with the recording (else score only). */
  recording: boolean;
  error: string | null;
}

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
  /** Audio clock at the last pump, and how many pumps in a row it has not moved. */
  private lastNow = -1;
  private stalled = 0;
  private moved = false;
  /** Bumped on every start and stop, so a start that finishes late is dropped. */
  private generation = 0;
  private state: Snapshot = {
    status: 'empty',
    startTick: 0,
    click: true,
    drums: true,
    recording: false,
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
    const startTick = keepStart ? Math.min(this.state.startTick, timeline.totalTicks) : 0;
    this.timeline = timeline;
    this.recording = recording;
    this.out.setRecording(recording?.source ?? null);
    this.timeMap = recording?.timeMap ?? TimeMap.constant(timeline.quarterBpm);
    const map = this.timeMap;
    const item = (bus: Bus) => (event: DrumEvent) => ({
      media: map.mediaAt(event.tick),
      event,
      bus,
      ...(event.chokeTick !== undefined && { chokeMedia: map.mediaAt(event.chokeTick) }),
    });
    this.items = [...timeline.drums.map(item('drums')), ...timeline.clicks.map(item('click'))];
    this.items.sort((a, b) => a.media - b.media);
    this.set({ status: 'stopped', startTick, recording: !!recording, error: null });
  }

  setMix({ click, drums }: { click?: boolean; drums?: boolean }): void {
    if (click !== undefined) this.out.setGain('click', click ? 1 : 0);
    if (drums !== undefined) this.out.setGain('drums', drums ? 1 : 0);
    this.set({ ...(click !== undefined && { click }), ...(drums !== undefined && { drums }) });
  }

  /** Where Play starts. While playing, restarts from there. */
  seekMeasure(measure: number): void {
    const timeline = this.timeline;
    if (!timeline) return;
    const index = Math.max(0, Math.min(timeline.played.length - 1, measure));
    const startTick = index * timeline.measureTicks;
    if (this.state.status === 'playing' || this.state.status === 'starting') {
      this.stop();
      this.set({ startTick });
      void this.play();
    } else {
      this.set({ startTick });
    }
  }

  /** Start from `startTick`. Call from the user gesture (Play button, Space). */
  async play(): Promise<void> {
    const timeline = this.timeline;
    const map = this.timeMap;
    if (!timeline || !map || this.state.status === 'playing') return;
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
    const ctxStart = this.out.currentTime + (recording ? RECORDING_LEAD : START_LEAD);
    const mediaFrom = map.mediaAt(this.state.startTick);
    this.plan = playOnce({ ctxStart, mediaFrom, mediaTo: map.mediaAt(timeline.totalTicks) });
    const plan = this.plan;
    if (recording) {
      // A start before the recording's beginning (bar 1 at 0 s, a pickup): it comes in late.
      this.out.playRecording(ctxStart + Math.max(0, -mediaFrom), Math.max(0, mediaFrom), 1);
    }
    // The choke is placed through the hit's own segment (a loop wrap starts a new one).
    this.scheduler = new Scheduler(this.items, plan, (item, when, segment) => {
      const chokeAt = item.chokeMedia === undefined ? undefined : ctxOf(segment, item.chokeMedia);
      this.out.hit({
        note: item.event.note,
        velocity: item.event.velocity,
        bus: item.bus,
        when,
        ...(chokeAt !== undefined && { chokeAt }),
      });
    });
    this.set({ status: 'playing' });
    this.lastNow = this.out.currentTime;
    this.stalled = 0;
    this.moved = false;
    this.pump();
    this.timer = this.timers.setInterval(() => this.pump(), PUMP_MS);
  }

  stop(): void {
    this.halt();
    this.out.silence();
  }

  /** Stop scheduling. At the natural end the last notes ring on (no silence()). */
  private halt(): void {
    this.out.stopRecording();
    this.generation++;
    if (this.timer !== null) this.timers.clearInterval(this.timer);
    this.timer = null;
    this.scheduler = null;
    this.plan = null;
    if (this.state.status === 'playing' || this.state.status === 'starting') {
      this.set({ status: 'stopped' });
    }
  }

  /** The heard position at `performance.now()` = `perfNow`; null when not playing. */
  positionAt(perfNow: number): Position | null {
    const { plan, timeline, timeMap } = this;
    if (!plan || !timeline || !timeMap) return null;
    const heard = this.out.heardTime(perfNow);
    const first = plan.segments[0];
    // Before the first sound (the start lead and output latency) the position is the start.
    const media = mediaAt(plan, heard) ?? (first && heard < first.ctxFrom ? first.mediaFrom : null);
    if (media === null) return null;
    const tick = timeMap.tickAt(media);
    return { tick, measure: playedMeasureAt(timeline, tick) };
  }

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
    scheduler.pump(now + HORIZON);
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
      ...this.out.diagnostics?.(),
    };
  }

  private set(patch: Partial<Snapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }
}
