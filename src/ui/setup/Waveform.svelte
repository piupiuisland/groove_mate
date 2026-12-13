<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!--
  The recording's waveform (ARCHITECTURE D6: our own canvas, no WaveSurfer): the whole track,
  a line at every bar of the score where the sync puts it, and the playhead. Clicking picks
  the bar under the pointer.
-->
<script lang="ts">
  import { levelFor, type Peaks } from '../../core/sync/analysis/peaks';

  interface Props {
    peaks: Peaks;
    durationSec: number;
    sampleRate: number;
    /** Recording time of each played bar's start (bar 1 first). */
    barTimes: number[];
    /** Recording time being heard, or null. */
    playhead: number | null;
    /** Played bar that Play starts from (0-based), marked on the grid. */
    startBar: number;
    onpick?: (bar: number) => void;
  }
  let { peaks, durationSec, sampleRate, barTimes, playhead, startBar, onpick }: Props = $props();

  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  const HEIGHT = 96;

  const x = (t: number) => (t / durationSec) * width;

  $effect(() => {
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || width === 0 || !(durationSec > 0)) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(HEIGHT * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT);

    // Waveform: one min/max column per pixel, from the level closest to a pixel's samples.
    const samplesPerPixel = (durationSec * sampleRate) / width;
    const level = levelFor(peaks, samplesPerPixel);
    const data = new Int8Array(peaks.levels[level]!);
    const size = peaks.samplesPerPeak[level]!;
    const mid = HEIGHT / 2;
    ctx.fillStyle = '#7aa7e0';
    for (let px = 0; px < width; px++) {
      const from = Math.floor((px * samplesPerPixel) / size);
      const to = Math.max(from + 1, Math.floor(((px + 1) * samplesPerPixel) / size));
      let min = 0;
      let max = 0;
      for (let b = from; b < to && 2 * b + 1 < data.length; b++) {
        min = Math.min(min, data[2 * b]!);
        max = Math.max(max, data[2 * b + 1]!);
      }
      const top = mid - (max / 127) * mid;
      const bottom = mid - (min / 127) * mid;
      ctx.fillRect(px, top, 1, Math.max(1, bottom - top));
    }

    // Bar grid: every bar a thin line, every 4th labelled.
    ctx.font = '10px system-ui, sans-serif';
    barTimes.forEach((t, bar) => {
      if (t < 0 || t > durationSec) return;
      const at = Math.round(x(t)) + 0.5;
      const strong = bar % 4 === 0;
      ctx.fillStyle = bar === startBar ? '#ffd166' : strong ? '#e8e8e8' : 'rgb(232 232 232 / 35%)';
      ctx.fillRect(at, 0, bar === startBar ? 2 : 1, HEIGHT);
      if (strong || bar === startBar) ctx.fillText(String(bar + 1), at + 3, 11);
    });
  });

  function pick(event: MouseEvent) {
    if (!onpick || width === 0) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const t = ((event.clientX - rect.left) / rect.width) * durationSec;
    // The bar whose span holds t (the last one starting at or before it).
    let bar = 0;
    barTimes.forEach((start, i) => {
      if (start <= t) bar = i;
    });
    onpick(bar);
  }
</script>

<!-- Clicking the waveform is a mouse shortcut; the bar can also be picked on the score. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="waveform" bind:clientWidth={width} onclick={pick} data-testid="waveform">
  <canvas bind:this={canvas} style:height="{HEIGHT}px" aria-label="Waveform with the score's bars"
  ></canvas>
  {#if playhead !== null && playhead >= 0 && playhead <= durationSec}
    <div class="playhead" data-testid="playhead" style:left="{x(playhead)}px"></div>
  {/if}
</div>

<style>
  .waveform {
    position: relative;
    background: #1b2130;
    border-radius: 6px;
    cursor: pointer;
    overflow: hidden;
  }
  canvas {
    display: block;
    width: 100%;
  }
  .playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: #ff6b6b;
    pointer-events: none;
  }
</style>
