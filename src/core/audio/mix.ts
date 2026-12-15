// SPDX-License-Identifier: GPL-2.0-only
/**
 * Mixing drum hits into one mono track without a context, as the output would play them: the
 * same samples, the same velocity gain, an open hi-hat choked with the same fade. Used to draw
 * the score's drums as a waveform (Song Setup's drum lane), so not every sample is needed:
 * each hit is cut after MAX_HIT_SEC, which keeps a long crash from costing seconds.
 */

/** What the mix needs of an AudioBuffer (tests pass plain objects). */
export interface SampleData {
  sampleRate: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface MixHit {
  /** Seconds from the track's start. */
  when: number;
  note: number;
  velocity: number;
  /** Seconds: a choked open hi-hat fades out from here. */
  chokeAt?: number;
}

/** The output's fade of a choked hi-hat (output.ts CHOKE_FADE). */
export const MIX_CHOKE_FADE = 0.2;
/** Each hit is mixed for at most this long: the waveform is for lining up onsets. */
export const MAX_HIT_SEC = 1;

/** Mono, at `sampleRate`; samples at another rate are skipped (the bank is decoded at 48 kHz). */
export function mixHits(
  hits: readonly MixHit[],
  samples: ReadonlyMap<number, SampleData>,
  sampleRate: number,
  durationSec: number,
): Float32Array {
  const out = new Float32Array(Math.max(0, Math.ceil(durationSec * sampleRate)));
  // A sample's channels averaged once, not per hit.
  const mono = new Map<number, Float32Array>();
  const monoOf = (note: number): Float32Array | null => {
    const cached = mono.get(note);
    if (cached) return cached;
    const sample = samples.get(note);
    if (!sample || sample.sampleRate !== sampleRate || sample.numberOfChannels < 1) return null;
    const channels = Array.from({ length: sample.numberOfChannels }, (_, c) =>
      sample.getChannelData(c),
    );
    const length = channels[0]!.length;
    const data = new Float32Array(length);
    for (const channel of channels) {
      for (let i = 0; i < length; i++) data[i]! += channel[i]! / channels.length;
    }
    mono.set(note, data);
    return data;
  };
  const maxLength = Math.round(MAX_HIT_SEC * sampleRate);
  for (const hit of hits) {
    const data = monoOf(hit.note);
    if (!data) continue;
    const start = Math.round(hit.when * sampleRate);
    const level = hit.velocity / 127; // output.ts velocityGain
    const chokeFrom =
      hit.chokeAt !== undefined && hit.chokeAt > hit.when
        ? Math.round((hit.chokeAt - hit.when) * sampleRate)
        : Infinity;
    const fade = MIX_CHOKE_FADE * sampleRate;
    const length = Math.min(data.length, maxLength, chokeFrom + fade);
    for (let i = 0; i < length; i++) {
      const at = start + i;
      if (at < 0) continue;
      if (at >= out.length) break;
      const gain = i < chokeFrom ? level : level * (1 - (i - chokeFrom) / fade);
      out[at]! += data[i]! * gain;
    }
  }
  return out;
}
