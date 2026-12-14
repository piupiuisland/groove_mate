// SPDX-License-Identifier: GPL-2.0-only
/** An audio output and timers without audio: the controller's clock, stepped by tests. */
import type { AudioOut, Hit, RecordingSource } from '../../src/core/audio/output.ts';
import type { Timers } from '../../src/core/playback/controller.ts';

export class FakeOut implements AudioOut {
  currentTime = 0;
  latency = 0.02;
  hits: Hit[] = [];
  silenced = 0;
  gains: Record<string, number> = {};
  started = 0;
  start() {
    this.started++;
    return Promise.resolve();
  }
  heardTime() {
    return this.currentTime - this.latency;
  }
  /** The performance clock (ms) when an event is handled, for heardTimeAt. */
  perfNow = 0;
  heardTimeAt(eventPerf: number) {
    return this.currentTime - this.latency - Math.max(0, this.perfNow - eventPerf) / 1000;
  }
  hit(hit: Hit) {
    this.hits.push(hit);
  }
  silence() {
    this.silenced++;
  }
  setGain(bus: string, value: number) {
    this.gains[bus] = value;
  }
  source: RecordingSource | null = null;
  recordingPlays: [when: number, offset: number, rate: number][] = [];
  recordingStops = 0;
  /** When each stop was asked for (undefined: at once). */
  recordingStopsAt: (number | undefined)[] = [];
  setRecording(source: RecordingSource | null) {
    this.source = source;
  }
  get recordingReady() {
    return !!this.source;
  }
  /** 'buffer': a browser without AudioWorklet (speed 1 only). */
  voiceKind: 'stretch' | 'buffer' = 'stretch';
  get recordingKind() {
    return this.source ? this.voiceKind : null;
  }
  playRecording(when: number, offset: number, rate: number) {
    this.recordingPlays.push([when, offset, rate]);
  }
  /** Muted stretches of the recording: [from, to]. */
  recordingMutes: [from: number, to: number][] = [];
  muteRecording(from: number, to: number) {
    this.recordingMutes.push([from, to]);
  }
  unmuteRecording(after: number) {
    this.recordingMutes = this.recordingMutes.filter(([from]) => from < after);
  }
  stopRecording(when?: number) {
    this.recordingStops++;
    this.recordingStopsAt.push(when);
  }
}

export class FakeTimers implements Timers {
  fns = new Map<number, () => void>();
  id = 0;
  setInterval(fn: () => void) {
    this.fns.set(++this.id, fn);
    return this.id;
  }
  clearInterval(id: unknown) {
    this.fns.delete(id as number);
  }
  /** Advance the audio clock in 25 ms steps, pumping like the real timer. */
  run(out: FakeOut, seconds: number) {
    for (let t = 0; t < seconds; t += 0.025) {
      out.currentTime += 0.025;
      for (const fn of [...this.fns.values()]) fn();
    }
  }
}
