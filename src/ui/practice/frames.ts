// SPDX-License-Identifier: GPL-2.0-only
/**
 * The frames that move the score along (bar, beat, highlight, page turns). They come from the
 * window that shows the score: a browser draws no frames for a hidden page, and while the
 * score is on the second screen this page may be hidden (minimised, or covered by other
 * windows) though the TV shows it. Times are given on `here`'s clock (performance.now of
 * the page asking): the second screen's clock starts when its window opened, not with this
 * page, and playback's times are this page's.
 */

/** What is needed of a window: its frames and its clock's start. */
export interface FrameSource {
  requestAnimationFrame(fn: (time: number) => void): number;
  cancelAnimationFrame(id: number): void;
  performance: { timeOrigin: number };
}

/** Call `fn` on each of `source`'s frames with the frame's time on `here`'s clock. Stops it. */
export function followFrames(
  source: FrameSource,
  here: { performance: { timeOrigin: number } },
  fn: (now: number) => void,
): () => void {
  const shift = source.performance.timeOrigin - here.performance.timeOrigin;
  let frame = source.requestAnimationFrame(function follow(time) {
    fn(time + shift);
    frame = source.requestAnimationFrame(follow);
  });
  return () => source.cancelAnimationFrame(frame);
}
