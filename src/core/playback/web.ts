// SPDX-License-Identifier: GPL-2.0-only
/** The app's playback: a controller on the Web Audio output (the UI never touches core/audio). */
import { SAMPLE_RATE, WebAudioOut } from '../audio/output.ts';
import type { ScoreTimeline } from '../score/timeline.ts';
import { PlaybackController } from './controller.ts';
import { renderDrumTrack, type DrumTrack } from './drumTrack.ts';

export interface WebPlayback {
  controller: PlaybackController;
  /** Fetch the drum samples ahead of the first Play. */
  prefetch(): void;
  /** The score's drums as a waveform (Song Setup's drum lane). */
  renderDrums(timeline: ScoreTimeline): Promise<DrumTrack>;
}

/** `base`: the app's base URL, where `samples/` lives. */
export function webPlayback(base: string): WebPlayback {
  const out = new WebAudioOut(base);
  return {
    controller: new PlaybackController(out),
    prefetch: () => out.prefetch(),
    renderDrums: async (timeline) => renderDrumTrack(timeline, await out.samples(), SAMPLE_RATE),
  };
}
