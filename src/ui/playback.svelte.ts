// SPDX-License-Identifier: GPL-2.0-only
/** One playback controller for the app, with its state as Svelte state. */
import type { Snapshot } from '../core/playback/controller';
import { webPlayback } from '../core/playback/web';

const web = webPlayback(import.meta.env.BASE_URL);

class PlaybackState {
  readonly controller = web.controller;
  snapshot = $state.raw<Snapshot>(web.controller.snapshot);

  constructor() {
    let reported = 0;
    // A plain variable, not `this.snapshot`: subscribers run inside effects (load()), and
    // reading state there would make the effect depend on what it writes.
    let previous = this.controller.snapshot.status;
    this.controller.subscribe((s) => {
      // After each play: say how many hits came too late to play (a throttled timer).
      if (previous === 'playing' && s.status !== 'playing') {
        const dropped = Number(this.controller.diagnostics()['droppedLateHits'] ?? 0);
        if (dropped > reported)
          console.warn(`Groove Mate: ${dropped - reported} late hits dropped`);
        reported = dropped;
      }
      previous = s.status;
      this.snapshot = s;
    });
    // For bug reports and the real-device checks: `grooveMateAudio()` in the console.
    (globalThis as { grooveMateAudio?: () => unknown }).grooveMateAudio = () =>
      this.controller.diagnostics();
  }

  prefetch() {
    web.prefetch();
  }

  /** Play or pause. Call from the gesture itself: the audio context starts there. */
  toggle() {
    const { status } = this.snapshot;
    if (status === 'playing' || status === 'starting') this.controller.pause(performance.now());
    else void this.controller.play();
  }

  /** Play or stop (Setup: placing bars wants a fresh start, not a pause). */
  playStop() {
    const { status } = this.snapshot;
    if (status === 'playing' || status === 'starting') this.controller.stop();
    else void this.controller.play();
  }

  /** Stop, back to the start bar. */
  stop() {
    this.controller.stop();
  }
}

export const playback = new PlaybackState();
