// SPDX-License-Identifier: GPL-2.0-only
/** One playback controller for the app, with its state as Svelte state. */
import type { Snapshot } from '../core/playback/controller';
import { webPlayback } from '../core/playback/web';

const web = webPlayback(import.meta.env.BASE_URL);

class PlaybackState {
  readonly controller = web.controller;
  snapshot = $state.raw<Snapshot>(web.controller.snapshot);

  constructor() {
    this.controller.subscribe((s) => (this.snapshot = s));
  }

  prefetch() {
    web.prefetch();
  }

  /** Play or stop. Call from the gesture itself: the audio context starts there. */
  toggle() {
    const { status } = this.snapshot;
    if (status === 'playing' || status === 'starting') this.controller.stop();
    else void this.controller.play();
  }
}

export const playback = new PlaybackState();
