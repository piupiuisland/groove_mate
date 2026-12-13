// SPDX-License-Identifier: GPL-2.0-only
/** The app's playback: a controller on the Web Audio output (the UI never touches core/audio). */
import { WebAudioOut } from '../audio/output.ts';
import { PlaybackController } from './controller.ts';

export interface WebPlayback {
  controller: PlaybackController;
  /** Fetch the drum samples ahead of the first Play. */
  prefetch(): void;
}

/** `base`: the app's base URL, where `samples/` lives. */
export function webPlayback(base: string): WebPlayback {
  const out = new WebAudioOut(base);
  return { controller: new PlaybackController(out), prefetch: () => out.prefetch() };
}
