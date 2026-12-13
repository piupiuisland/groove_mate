// SPDX-License-Identifier: GPL-2.0-only
// Types for the parts of signalsmith-stretch 1.3.2 (MIT) Groove Mate uses; it ships none.
declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    /** Context time of the change (the node compensates for its own latency). */
    output?: number;
    active?: boolean;
    /** Seconds into the input buffers. */
    input?: number;
    rate?: number;
    semitones?: number;
  }
  export interface StretchNode extends AudioWorkletNode {
    inputTime: number;
    schedule(change: StretchSchedule): Promise<void>;
    addBuffers(channels: Float32Array[], transfer?: Transferable[]): Promise<number>;
    dropBuffers(toSeconds?: number): Promise<unknown>;
    latency(): Promise<number>;
  }
  export default function SignalsmithStretch(
    context: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<StretchNode>;
}
