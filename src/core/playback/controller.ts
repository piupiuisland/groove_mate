// SPDX-License-Identifier: GPL-2.0-only
/**
 * PlaybackController (ARCHITECTURE §7): the one object the UI drives playback through.
 * Plays the score's drums and click, and the recording when there is one, all placed through
 * one plan and one time map: the score tempo without a recording, the sync map with one.
 * Speed changes replan from a moment just ahead (ARCHITECTURE §4.3); a count-in is clicks
 * before the first media segment, and a loop adds its next pass before the seam is reached.
 */
import { afterPass, cleanTrainer, type TrainerSettings } from './trainer.ts';
import type { AudioOut, Bus, RecordingSource } from '../audio/output.ts';
import * as C from '../groove/constants.ts';
import type { DrumEvent } from '../score/events.ts';
import { leadInClicks, playedMeasureAt, type ScoreTimeline } from '../score/timeline.ts';
import { TimeMap } from '../sync/timeMap.ts';
import {
  appendPass,
  changeRate,
  mediaSegments,
  reratePass,
  continueTo,
  ctxOf,
  mediaAt,
  nextMedia,
  planEnd,
  segmentAt,
  withMediaEnd,
  type CountClick,
  type MediaSegment,
  type Pass,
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

/** A loop: played measures `from` to `to` (inclusive), and the silence between passes. */
export interface LoopSettings {
  from: number;
  to: number;
  enabled: boolean;
  gapSec: number;
}

/** Bars of clicks before Play (ARCHITECTURE §6.1), and before each pass of a loop. */
export interface CountInSettings {
  bars: 0 | 1 | 2;
  eachLoop: boolean;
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
  /** The loop range (kept when it is off), or none. */
  loop: LoopSettings | null;
  countIn: CountInSettings;
  /** The speed trainer: on a loop, Play starts slow and each few passes go faster. */
  trainer: TrainerSettings | null;
  error: string | null;
}

/** The speeds a song can be stored at (DATA_FORMAT §3.4); the UI offers 50–100%. */
export const RATE_MIN = 0.25;
export const RATE_MAX = 1.5;
/**
 * Faster than this, a recording is silent and the drum guide plays instead (with the click
 * as set): a sped-up record sounds poor, and playing over tempo is drill, not the song.
 */
export const RECORDING_MAX_RATE = 1;
/**
 * The gaps a loop can have between passes (DATA_FORMAT §3.4): none, or at least 0.5 s, so the
 * recording's restart after a gap reaches Signalsmith more than its latency ahead (S2).
 */
export const GAP_MAX = 4;
export const GAP_MIN = 0.5;

/** A recording and where the score's bars fall in it. */
export interface RecordingPlayback {
  source: RecordingSource;
  timeMap: TimeMap;
}

export interface Position {
  tick: number;
  /** Played measure index. */
  measure: number;
  /** In a count-in: the beats left, counting the one heard (4, 3, 2, 1). */
  countIn?: number;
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
/** Signalsmith's latency (S2): a change sent less than this ahead starts late. */
const SIGNALSMITH_LATENCY = 0.12;
/**
 * A loop adds its next pass this long before the seam: well before the drums' horizon, and
 * early enough that the recording's wrap reaches Signalsmith ahead of its latency (S2).
 */
const LOOP_AHEAD = 1;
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
  private voiceQueue: VoiceChange[] = [];
  /** The recording's muted stretches in context time: [from, to). */
  private mutes: [number, number][] = [];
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
    loop: null,
    countIn: { bars: 0, eachLoop: false },
    trainer: null,
    error: null,
  };
  /** Trainer: passes added at the speed of the last one added (it goes up after enough). */
  private trainerPasses = 0;
  /** Trainer: a faster pass added, and the context time it starts (the speed shown then). */
  private pendingRate: { at: number; rate: number } | null = null;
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
    const { loop } = this.state;
    this.set({
      status: 'stopped',
      startTick,
      resumeTick: null,
      // Another song's bars: the UI sets the song's own loop after loading it.
      loop: loop && loop.to < timeline.played.length ? loop : null,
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
      // Same media timing, new end: the song (or loop) now ends where the new map puts it.
      const end = this.loopTicks()?.to ?? timeline.totalTicks;
      this.plan = withMediaEnd(this.plan, recording.timeMap.musicEndAt(end));
      const cursor = this.scheduler.cursor;
      this.scheduler = new Scheduler(this.items, this.plan, this.emit, this.countClick);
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
    // The count-in is heard even with the click off: it is how the music starts.
    this.out.setGain('count', gain(volumes.click));
    this.out.setGain('drums', drums ? gain(volumes.drums) : 0);
    // Above RECORDING_MAX_RATE the drum guide stands in for the recording: heard, at its volume.
    this.out.setGain('guide', gain(volumes.drums));
    this.out.setGain('recording', gain(volumes.song));
  }

  /**
   * Playback speed (clamped to 25–125%). Playing, it changes from a moment just ahead: the
   * position carries on from there at the new speed, drums, click and recording together.
   */
  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    const next = Math.round(Math.min(RATE_MAX, Math.max(RATE_MIN, rate)) * 100) / 100;
    // The speed playing chosen again changes nothing: a trainer step already planned stays.
    if (next === this.state.rate) return;
    // A speed chosen now wins over a trainer step not reached yet (that pass is rebuilt).
    this.pendingRate = null;
    this.trainerPasses = 0;
    this.set({ rate: next });
    this.replanRate();
  }

  /**
   * Playing: carry on at the speed set (setRate), from the first moment that can change.
   * - The scheduler has not reached the next segment yet (a change still waiting, after a
   *   held + or - key; or the next pass of a loop, or its gap or count-in), and it comes no
   *   later than a change in the current segment could: that segment, and the rest of its
   *   pass, are rebuilt at the new speed (reratePass). Changes don't pile up, and a count-in
   *   not yet sent is spaced for the speed it leads into.
   * - Otherwise the current segment changes 250 ms after its own change has started
   *   (changeRate). Passes added after it are dropped, and the loop adds them again.
   */
  private replanRate(): void {
    const { plan, scheduler } = this;
    if (this.state.status !== 'playing' || !plan || !scheduler) return;
    const rate1 = this.effectiveRate();
    const now = this.out.currentTime;
    if (mediaSegments(plan).every((s) => s.ctxTo <= now || s.rate === rate1)) return;
    const segments = plan.segments;
    const ahead = segments.findIndex((s) => s.ctxFrom >= this.scheduledUntil);
    const current = segments[(ahead < 0 ? segments.length : ahead) - 1];
    const soon =
      current?.kind === 'media' ? Math.max(now, current.ctxFrom) + CHANGE_LEAD : Infinity;
    let next: Plan;
    if (ahead >= 0 && segments[ahead]!.ctxFrom <= soon) {
      next = reratePass(plan, ahead, rate1);
    } else if (current?.kind === 'media' && soon < current.ctxTo) {
      next = changeRate(plan, soon, rate1);
    } else {
      return; // the song ends first
    }
    this.plan = next;
    scheduler.setPlan(next);
    if (this.recording) this.restartVoice(next.segments.at(-1) as MediaSegment);
  }

  /** The speed the plan uses: 100% for a recording that can't be slowed down. */
  private effectiveRate(): number {
    return this.recording && this.out.recordingKind === 'buffer' ? 1 : this.state.rate;
  }

  /**
   * The recording's part of a replanned pass ending the plan with `segment`. The changes and
   * mutes of what was dropped (from the pass's seam on) go. Then the pass's start is queued,
   * or, when the change waiting at Signalsmith was one of those dropped, sent at once to
   * replace it (it keeps one pending change, S2). Either way it is at least the drums'
   * horizon ahead (nothing of the pass was sent), more than Signalsmith's 120 ms latency.
   */
  private restartVoice(segment: MediaSegment): void {
    const now = this.out.currentTime;
    const segments = this.plan!.segments;
    let i = segments.indexOf(segment);
    while (i > 0 && segments[i - 1]!.kind !== 'media') i--;
    const seam = segments[i]!.ctxFrom;
    this.voiceQueue = this.voiceQueue.filter((v) => v.when < seam);
    const mutes = this.mutes.filter(([from]) => from < seam);
    // A loop's pass after a gap or count-in: muted from the seam to the music.
    if (i > 0 && segment.ctxFrom > seam) mutes.push([seam, segment.ctxFrom]);
    this.setMutes(mutes);
    const entry = this.passStart(segment, now);
    if (this.voiceFrom > now && this.voiceFrom >= seam) {
      this.out.playRecording(entry.when, entry.offset, entry.rate);
      this.voiceFrom = entry.when;
    } else {
      this.voiceQueue.push(entry);
      this.sendVoice();
    }
  }

  /**
   * The recording's muted stretches (a loop's gaps and count-ins), kept and sent whole, with
   * the plan's passes faster than RECORDING_MAX_RATE (where the drum guide plays instead).
   */
  private setMutes(mutes: [number, number][]): void {
    this.mutes = mutes;
    const since = this.out.currentTime - 1;
    const fast = this.plan
      ? mediaSegments(this.plan)
          .filter((s) => s.rate > RECORDING_MAX_RATE && s.ctxTo > since)
          .map((s): [number, number] => [s.ctxFrom, s.ctxTo])
      : [];
    this.out.setRecordingMutes(joinSpans([...mutes, ...fast]));
  }

  /**
   * The recording's change that starts `segment`. After a loop's gap or count-in, while the
   * seam is still ahead: the wrap at the seam, that long before the pass's start, as
   * extendLoop sends it (muted until the pass). Otherwise a jump at the segment's start.
   */
  private passStart(segment: MediaSegment, now: number): VoiceChange {
    const segments = this.plan!.segments;
    let i = segments.indexOf(segment);
    while (i > 0 && segments[i - 1]!.kind !== 'media') i--;
    const seam = segments[i]!.ctxFrom;
    const wrap = i > 0 && seam < segment.ctxFrom && seam > now + SIGNALSMITH_LATENCY;
    if (!wrap) return recordingStart(segment.ctxFrom, segment.mediaFrom, segment.rate);
    const lead = segment.ctxFrom - seam;
    return recordingStart(seam, segment.mediaFrom - lead * segment.rate, segment.rate);
  }

  /** Send the next recording change once the one before has started (S2). */
  private sendVoice(): void {
    const next = this.voiceQueue[0];
    if (!next || this.out.currentTime < this.voiceFrom) return;
    this.voiceQueue.shift();
    this.out.playRecording(next.when, next.offset, next.rate);
    this.voiceFrom = next.when;
  }

  /**
   * The speed trainer, or none. It works on a loop: Play (not a resume after Pause) starts at
   * its start speed, and after every few passes the next pass is a step faster, up to the
   * target. A speed set meanwhile (+, -) is where it goes on from.
   */
  setTrainer(trainer: TrainerSettings | null): void {
    this.set({ trainer: trainer && cleanTrainer(trainer) });
  }

  /** Count-in bars before Play, and before each pass of a loop. */
  setCountIn(countIn: Partial<CountInSettings>): void {
    const bars = countIn.bars ?? this.state.countIn.bars;
    this.set({
      countIn: {
        bars: bars === 1 || bars === 2 ? bars : 0,
        eachLoop: countIn.eachLoop ?? this.state.countIn.eachLoop,
      },
    });
  }

  /**
   * The loop (played measures, inclusive), or none. Playing, the music carries on: a loop
   * around the bar being heard ends at its last bar from now on (turned off, the song plays
   * on to its end); a loop elsewhere starts at once, from its first bar.
   */
  setLoop(loop: LoopSettings | null): void {
    const timeline = this.timeline;
    let next: LoopSettings | null = null;
    if (loop && timeline) {
      const last = timeline.played.length - 1;
      const clamp = (m: number) => Math.max(0, Math.min(last, Math.round(m)));
      const [from, to] = [clamp(loop.from), clamp(loop.to)].sort((a, b) => a - b) as [
        number,
        number,
      ];
      next = { from, to, enabled: loop.enabled, gapSec: loopGap(loop.gapSec) };
    }
    const before = this.loopTicks();
    this.set({ loop: next });
    const after = this.loopTicks();
    if (before?.from === after?.from && before?.to === after?.to) return;
    this.replanLoop();
  }

  /** The loop being played, in ticks (`to` exclusive), or null. */
  private loopTicks(): { from: number; to: number; gapSec: number } | null {
    const { loop } = this.state;
    const timeline = this.timeline;
    if (!loop?.enabled || !timeline) return null;
    return {
      from: loop.from * timeline.measureTicks,
      to: (loop.to + 1) * timeline.measureTicks,
      gapSec: loop.gapSec,
    };
  }

  /** Playing, after setLoop: carry on to the new end, or start the loop now. */
  private replanLoop(): void {
    const { plan, scheduler, timeline, timeMap } = this;
    if (this.state.status !== 'playing' || !plan || !scheduler || !timeline || !timeMap) return;
    const loop = this.loopTicks();
    // A trainer step not heard yet goes with the passes dropped: it counts again from here.
    this.pendingRate = null;
    this.trainerPasses = 0;
    // After what was sent: the hits (150 ms ahead) and the recording's last change, which
    // can't be taken back once Signalsmith has it (voiceFrom). Changes still queued before
    // `at` are kept; those after it go with the passes they belonged to.
    const soonest = Math.max(this.out.currentTime, this.voiceFrom) + CHANGE_LEAD;
    // In a gap or count-in (L just before a seam): from the pass it leads to, which then
    // plays on to the new end.
    const at =
      segmentAt(plan, soonest)?.kind === 'media'
        ? soonest
        : (nextMedia(plan, soonest)?.ctxFrom ?? soonest);
    const media = mediaAt(plan, at);
    const from = loop ? timeMap.mediaAt(loop.from) : -Infinity;
    const to = timeMap.mediaAt(loop?.to ?? timeline.totalTicks);
    const kept = media !== null && media >= from ? continueTo(plan, at, to) : null;
    if (kept) {
      this.plan = kept;
      scheduler.setPlan(kept);
      // The changes for the passes dropped (wraps, gaps) are dropped with them.
      this.voiceQueue = this.voiceQueue.filter((v) => v.when < at);
      this.setMutes(this.mutes.filter(([from]) => from < at));
      this.replanRate();
      return;
    }
    // Outside the new loop: start it now, from its first bar.
    this.halt();
    this.out.silence();
    if (loop) this.set({ startTick: loop.from });
    void this.play();
  }

  /**
   * A pass from `fromTick` to `toTick`, at the speed playing, with the count-in and gap asked
   * for. The count-in is `bars` bars, plus the beats of the start's bar before it (alphaTab's
   * rule), at the local beat of the time map around the start (ARCHITECTURE §6.1).
   */
  private passOf(
    fromTick: number,
    toTick: number,
    bars: number,
    gapSec = 0,
    rate = this.effectiveRate(),
  ): Pass {
    const timeline = this.timeline!;
    const map = this.timeMap!;
    // Up to the end of the last bar's music: a pause after it is not part of the pass.
    const pass: Pass = { mediaFrom: map.mediaAt(fromTick), mediaTo: map.musicEndAt(toTick), rate };
    if (gapSec > 0) pass.gapSec = gapSec;
    if (bars > 0) {
      const { measureTicks, beatTicks } = timeline;
      const perBar = Math.max(1, Math.round(measureTicks / beatTicks));
      const barStart = Math.floor(fromTick / measureTicks) * measureTicks;
      const into = Math.round((fromTick - barStart) / beatTicks);
      // The map's tempo when it has one (pauses bend the map, not the beat), else the bar's.
      const barSec =
        map.secPerTick !== undefined
          ? map.secPerTick * measureTicks
          : map.mediaAt(barStart + measureTicks) - map.mediaAt(barStart);
      const beats = bars * perBar + into;
      pass.countIn = {
        beatSec: barSec / perBar / rate,
        // Counting back from the start: the bar's first beat is accented.
        accents: Array.from({ length: beats }, (_, i) => mod(into - beats + i, perBar) === 0),
      };
    }
    return pass;
  }

  /** Looping: add the next pass before the scheduler reaches the seam. */
  private extendLoop(now: number): void {
    const loop = this.loopTicks();
    let plan = this.plan;
    if (!loop || !plan || !this.scheduler) return;
    const { bars, eachLoop } = this.state.countIn;
    while (planEnd(plan) < now + LOOP_AHEAD) {
      const end = planEnd(plan);
      const pass = this.passOf(
        loop.from,
        loop.to,
        eachLoop ? bars : 0,
        loop.gapSec,
        this.trainerRate(end),
      );
      plan = appendPass(plan, pass, end);
      if (this.recording) {
        // A gap or count-in: the recording jumps at the seam to that long before the loop's
        // start, muted, and so runs into the pass without a restart (a stopped Signalsmith
        // voice fades out over the seam and back in after the gap).
        const lead = plan.segments.at(-1)!.ctxFrom - end;
        if (lead > 0) {
          // The ones long over are forgotten.
          this.setMutes([...this.mutes.filter(([, to]) => to > now - 1), [end, end + lead]]);
        }
        this.voiceQueue.push(recordingStart(end, pass.mediaFrom - lead * pass.rate, pass.rate));
      }
    }
    if (plan !== this.plan) {
      this.plan = plan;
      this.scheduler.setPlan(plan);
      // A pass added faster than the recording plays is muted with the rest.
      if (this.recording) this.setMutes(this.mutes);
    }
  }

  /**
   * The speed of a loop's next pass, from `at`: the trainer's next step once the passes
   * before have had enough, else the speed playing.
   */
  private trainerRate(at: number): number {
    const rate = this.pendingRate?.rate ?? this.effectiveRate();
    const { trainer } = this.state;
    if (!trainer || this.state.slowDownUnavailable) return rate;
    const next = afterPass(trainer, rate, this.trainerPasses + 1);
    this.trainerPasses = next.passes;
    if (next.rate !== rate) this.pendingRate = { at, rate: next.rate };
    return next.rate;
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
   * (Play button, Space). `carryOn`: the music goes on as it was (another track picked while
   * playing), straight in with no count-in, at the speed playing, the trainer not restarted.
   */
  async play({ carryOn = false } = {}): Promise<void> {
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
    // The loop as it is now: it may have changed while the audio was starting.
    let fromTick = this.state.resumeTick ?? this.state.startTick;
    const loop = this.loopTicks();
    // A loop plays from its first bar, or from where it paused inside it.
    if (loop && (fromTick < loop.from || fromTick >= loop.to)) {
      fromTick = loop.from;
      this.set({ startTick: loop.from, resumeTick: null });
    }
    const recording = this.recording;
    this.pendingRate = null;
    if (!carryOn) this.trainerPasses = 0;
    // The trainer starts each Play on a loop slow; a resume after Pause carries on as it was.
    const { trainer } = this.state;
    if (trainer && loop && this.state.resumeTick === null && !carryOn) {
      this.set({ rate: trainer.startRate });
    }
    const rate = this.effectiveRate();
    const ctxStart = this.out.currentTime + (recording ? RECORDING_LEAD : START_LEAD);
    const bars = carryOn ? 0 : this.state.countIn.bars;
    const pass = this.passOf(fromTick, loop?.to ?? timeline.totalTicks, bars);
    this.plan = appendPass({ segments: [] }, pass, ctxStart);
    const plan = this.plan;
    this.voiceQueue = [];
    this.voiceFrom = -Infinity;
    this.scheduledUntil = -Infinity;
    if (recording) {
      this.voiceQueue.push(recordingStart(plan.segments.at(-1)!.ctxFrom, pass.mediaFrom, rate));
      this.sendVoice();
      this.setMutes([]); // faster than the recording plays: silent from the start
    }
    this.scheduler = new Scheduler(this.items, plan, this.emit, this.countClick);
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
    this.mutes = []; // stopRecording() lifted them
    // A trainer step not heard yet: the speed shown stays the one heard.
    this.pendingRate = null;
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
    const segment = segmentAt(plan, heard);
    // Before the first sound, in a gap or a count-in: the bar coming next.
    const media =
      segment?.kind === 'media'
        ? mediaAt(plan, heard)
        : (nextMedia(plan, heard)?.mediaFrom ?? null);
    if (media === null) return null;
    const tick = timeMap.tickAt(media);
    const position: Position = { tick, measure: playedMeasureAt(timeline, tick) };
    if (segment?.kind === 'countIn') {
      const heardClicks = segment.clicks.filter((c) => c.at <= heard).length;
      if (heardClicks > 0) position.countIn = segment.clicks.length - heardClicks + 1;
    }
    return position;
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

  private readonly countClick = (click: CountClick): void => {
    this.out.hit({
      note: click.accent ? C.MIDI_METRONOME_1 : C.MIDI_METRONOME_NORMAL,
      velocity: C.MIDI_VELOCITY_ACCENT,
      bus: 'count',
      when: click.at,
    });
  };

  /** The choke is placed through the hit's own segment (a loop wrap starts a new one). */
  private readonly emit = (item: Item, when: number, segment: MediaSegment): void => {
    const chokeAt = item.chokeMedia === undefined ? undefined : ctxOf(segment, item.chokeMedia);
    // Faster than the recording plays: the drum guide stands in for it, heard.
    const guide =
      item.bus === 'drums' && this.recording !== null && segment.rate > RECORDING_MAX_RATE;
    this.out.hit({
      note: item.event.note,
      velocity: item.event.velocity,
      bus: guide ? 'guide' : item.bus,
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
    this.extendLoop(now);
    if (this.pendingRate && now >= this.pendingRate.at) {
      const { rate } = this.pendingRate;
      this.pendingRate = null;
      this.set({ rate });
    }
    this.sendVoice();
    scheduler.pump(now + HORIZON);
    this.scheduledUntil = now + HORIZON;
    if (scheduler.done && now > planEnd(this.plan ?? plan) + TAIL) this.halt();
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
      loop: this.state.loop,
      countIn: this.state.countIn,
      trainer: this.state.trainer,
      recordingChangesWaiting: this.voiceQueue.length,
      ...this.out.diagnostics?.(),
    };
  }

  private set(patch: Partial<Snapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }
}

/** A change sent to the recording voice: from context time `when`, media `offset` at `rate`. */
interface VoiceChange {
  when: number;
  offset: number;
  rate: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** A loop's gap: 0, or GAP_MIN to GAP_MAX seconds. */
function loopGap(sec: number): number {
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  return Math.min(GAP_MAX, Math.max(GAP_MIN, sec));
}

/**
 * The recording's part of a media segment that starts at context time `at`, at media time
 * `media`: before the recording's beginning (bar 1 at 0 s, a pickup) it comes in late.
 */
function recordingStart(at: number, media: number, rate: number) {
  return { when: at + Math.max(0, -media) / rate, offset: Math.max(0, media), rate };
}

/**
 * The score's drums and clicks in media time, sorted; and the lead-in's clicks before bar 1,
 * heard only when playing starts before it (Song Setup's From the start, Preview of bar 1).
 */
function itemsOf(timeline: ScoreTimeline, map: TimeMap): Item[] {
  const item = (bus: Bus) => (event: DrumEvent) => ({
    media: map.mediaAt(event.tick),
    event,
    bus,
    ...(event.chokeTick !== undefined && { chokeMedia: map.mediaAt(event.chokeTick) }),
  });
  const items = [
    ...timeline.drums.map(item('drums')),
    ...leadInClicks(timeline).map(item('click')),
    ...timeline.clicks.map(item('click')),
  ];
  return items.sort((a, b) => a.media - b.media);
}

/** Stretches joined where they touch or overlap, in order (one fade a stretch, no clash). */
export function joinSpans(spans: readonly (readonly [number, number])[]): [number, number][] {
  const joined: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}
