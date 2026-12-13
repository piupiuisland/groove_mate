// SPDX-License-Identifier: GPL-2.0-only
/** Computes waveform peaks off the main thread: channels in, peaks out (buffers transferred). */
import { computePeaks } from './peaks.ts';

interface Request {
  recordingId: string;
  channels: Float32Array[];
}

self.onmessage = (event: MessageEvent<Request>) => {
  const peaks = computePeaks(event.data.recordingId, event.data.channels);
  (self as unknown as Worker).postMessage(peaks, peaks.levels);
};
