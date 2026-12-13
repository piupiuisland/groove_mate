// SPDX-License-Identifier: GPL-2.0-only
/**
 * The recording's voice (ARCHITECTURE §6): Signalsmith Stretch (MIT) in an AudioWorklet,
 * scheduled on context time, so slow-down keeps the pitch and every change lands where the
 * plan says (spike S2: within about 2 ms). If the worklet can't start, an
 * AudioBufferSourceNode plays the recording at rate 1 instead (no slow-down).
 */

export interface RecordingVoice {
  readonly kind: 'stretch' | 'buffer';
  /**
   * From context time `when`, play the recording from `offset` seconds at `rate`. One change
   * may be pending at a time (S2): a new call replaces a pending one.
   */
  play(when: number, offset: number, rate: number): void;
  /** Silence from context time `when` (default now). */
  stop(when?: number): void;
  disconnect(): void;
}

/** The decoded recording as channels, at the context's sample rate. */
export async function createRecordingVoice(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  destination: AudioNode,
  options: { stretch?: boolean } = {},
): Promise<RecordingVoice> {
  if (options.stretch !== false) {
    try {
      return await stretchVoice(ctx, buffer, destination);
    } catch (error) {
      // No AudioWorklet (or it failed to load): plain playback below, without slow-down.
      console.warn('Signalsmith Stretch could not start; the recording plays at rate 1:', error);
    }
  }
  return bufferVoice(ctx, buffer, destination);
}

async function stretchVoice(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  destination: AudioNode,
): Promise<RecordingVoice> {
  const { default: SignalsmithStretch } = await import('signalsmith-stretch');
  const channels = buffer.numberOfChannels;
  const node = await SignalsmithStretch(ctx, {
    // One input left unconnected (no channels): with none, the worklet's process() reads
    // inputList[0] and throws in Firefox while the voice is inactive.
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [channels],
  });
  node.connect(destination);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c).slice());
  await node.addBuffers(
    data,
    data.map((d) => d.buffer),
  );
  return {
    kind: 'stretch',
    play(when, offset, rate) {
      void node.schedule({ active: true, output: when, input: offset, rate });
    },
    stop(when) {
      void node.schedule({ active: false, output: when ?? ctx.currentTime });
    },
    disconnect() {
      node.disconnect();
      void node.dropBuffers();
    },
  };
}

function bufferVoice(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  destination: AudioNode,
): RecordingVoice {
  let source: AudioBufferSourceNode | null = null;
  const stop = (when?: number) => {
    try {
      source?.stop(when ?? ctx.currentTime);
    } catch {
      // not started
    }
    source = null;
  };
  return {
    kind: 'buffer',
    play(when, offset) {
      stop(when);
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      source.start(Math.max(when, ctx.currentTime), Math.max(0, offset));
    },
    stop,
    disconnect: () => stop(),
  };
}
