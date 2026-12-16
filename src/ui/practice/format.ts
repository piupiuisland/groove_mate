// SPDX-License-Identifier: GPL-2.0-only
/** How a recording's facts read on screen. */

/** m:ss, to the nearest second (a decoder may make a 30 s file a few samples short). */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return bytes >= 1e6
    ? `${(bytes / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}

/** A time in the recording as m:ss.mmm (negative: before it starts). */
export function formatClock(seconds: number): string {
  const ms = Math.round(Math.abs(seconds) * 1000);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  const sign = seconds < 0 && ms > 0 ? '−' : '';
  return `${sign}${m}:${String(s).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
}
