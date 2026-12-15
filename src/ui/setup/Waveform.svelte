<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!--
  The recording's waveform (ARCHITECTURE D6: our own canvas, no WaveSurfer). A zoomed detail
  view, with a line at every bar of the score where the sync puts it, the start and the
  playhead; and under it the whole recording, with the part shown marked.
  - Detail: the time under the pointer is shown, and a time scale runs along the bottom.
    A click picks the bar under the pointer and shows the exact time clicked (which can be
    made bar 1), a double-click plays from it, Alt+click starts at that exact moment. Drag
    (or scroll sideways) to move; Ctrl/⌘+scroll, a pinch or the buttons zoom. While playing
    it follows the playhead.
  - Drums (score), when given: the score's drums as a waveform, placed by the sync. Drag it to
    line its hits up with the recording's (the first downbeat moves); Shift+drag a later bar
    to stretch it, bar 1 staying put (the tempo changes).
  - Overview: click or drag to show that part.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { levelFor, type Peaks } from '../../core/sync/analysis/peaks';
  import { formatClock } from '../practice/format';
  import {
    barAt,
    centerOn,
    clampView,
    followPlayhead,
    initialView,
    inView,
    labelEvery,
    laneTime,
    MIN_SPAN,
    movedTime,
    scaleLabel,
    scrollBy,
    shiftLane,
    stretchLane,
    timeStep,
    wholeView,
    zoomAt,
    type LanePlacement,
    type WaveView,
  } from '../../core/sync/waveView';

  interface Props {
    peaks: Peaks;
    durationSec: number;
    sampleRate: number;
    /** Recording time of each played bar's start (bar 1 first). */
    barTimes: number[];
    /** Recording time being heard, or null. */
    playhead: number | null;
    /** Recording time Play starts from (a bar's start, or anywhere after Alt+click). */
    startSec: number;
    /** A bar picked (click). */
    onpick?: (bar: number) => void;
    /** Play from a bar (double-click). */
    onplay?: (bar: number) => void;
    /** Start at an exact recording time (Alt+click). */
    onpicktime?: (sec: number) => void;
    /** Make the clicked spot bar 1 (its button shows only when this is given). */
    onbarone?: ((sec: number) => void) | undefined;
    /** The score's drums as a waveform, and where the sync places them (fixed tempo). */
    drums?: DrumLane | null | undefined;
    /** The drum lane dragged into place: a new first downbeat, the tempo times `tempoFactor`. */
    onlanemove?: ((change: { firstDownbeatSec: number; tempoFactor: number }) => void) | undefined;
  }
  interface DrumLane {
    peaks: Peaks;
    sampleRate: number;
    placement: LanePlacement;
    /** Where bar 1 is in the track: after a bar of count-in clicks. */
    leadSec: number;
    /** The recording's tempo now, to show a stretch as a new tempo. */
    bpm: number;
  }
  let {
    peaks,
    durationSec,
    sampleRate,
    barTimes,
    playhead,
    startSec,
    onpick,
    onplay,
    onpicktime,
    onbarone,
    drums = null,
    onlanemove,
  }: Props = $props();

  const DETAIL_HEIGHT = 140;
  /** The time scale's strip at the bottom of the detail view. */
  const SCALE_HEIGHT = 16;
  const OVERVIEW_HEIGHT = 32;
  const LANE_HEIGHT = 64;
  /** A press that moves less than this is a click, not a drag. */
  const DRAG_PX = 4;

  let detail = $state<HTMLCanvasElement>();
  let overview = $state<HTMLCanvasElement>();
  let detailBox = $state<HTMLDivElement>();
  let lane = $state<HTMLCanvasElement>();
  let laneBox = $state<HTMLDivElement>();
  /** The drum lane while it is dragged (not yet saved), or null. */
  let laneEdit = $state.raw<LanePlacement | null>(null);
  /** Where the drums are drawn: being dragged, or as the sync places them. */
  const placement = $derived(laneEdit ?? drums?.placement ?? null);
  /** Bar lines (and the start) follow the drums while they are dragged. */
  const moved = (t: number) => (laneEdit && drums ? movedTime(t, drums.placement, laneEdit) : t);
  const shownBars = $derived(laneEdit ? barTimes.map(moved) : barTimes);
  const shownStart = $derived(moved(startSec));
  let width = $state(0);
  let view = $state.raw<WaveView>({ start: 0, span: 1 });

  // A new recording opens on its first bars; a sync edit (new bar times) keeps the view.
  let viewFor = '';
  $effect(() => {
    const id = `${peaks.recordingId}:${durationSec}`;
    if (id === viewFor || !(durationSec > 0)) return;
    viewFor = id;
    view = initialView(
      untrack(() => barTimes),
      durationSec,
    );
  });

  // Follow the playhead; when playing starts out of view, go there.
  let wasPlaying = false;
  $effect(() => {
    const at = playhead;
    if (at === null) {
      wasPlaying = false;
      return;
    }
    untrack(() => {
      const next =
        !wasPlaying && !inView(view, at)
          ? centerOn(view, at, durationSec)
          : followPlayhead(view, at, durationSec);
      wasPlaying = true;
      if (next.start !== view.start || next.span !== view.span) view = next;
    });
  });

  // A start picked elsewhere (the score, Preview bar, From the start): bring it into view.
  // Only a new pick: a sync edit (the drum lane dragged, a nudge) moves the start with the
  // bars, and must not scroll away from where it was made; nor does stopping.
  let shownStartFor = { at: NaN, bars: [] as number[] };
  $effect(() => {
    const at = startSec;
    const bars = barTimes;
    const was = shownStartFor;
    shownStartFor = { at, bars };
    if (bars !== was.bars || at === was.at) return;
    if (playhead !== null || !(durationSec > 0)) return;
    untrack(() => {
      if (!inView(view, at)) view = centerOn(view, at, durationSec);
    });
  });

  const timeAtX = (x: number) => view.start + (x / Math.max(1, width)) * view.span;
  const xOf = (t: number) => ((t - view.start) / view.span) * width;

  /** The waveform of [from, from + span) (in the source's seconds) across `w` × `h` pixels. */
  function drawWave(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    from: number,
    span: number,
    source: { peaks: Peaks; sampleRate: number } = { peaks, sampleRate },
    color = '#7aa7e0',
  ) {
    const samplesPerPixel = (span * source.sampleRate) / w;
    const level = levelFor(source.peaks, samplesPerPixel);
    const data = new Int8Array(source.peaks.levels[level]!);
    const size = source.peaks.samplesPerPeak[level]!;
    const first = from * source.sampleRate;
    const mid = h / 2;
    ctx.fillStyle = color;
    for (let px = 0; px < w; px++) {
      const a = Math.floor((first + px * samplesPerPixel) / size);
      const b = Math.max(a + 1, Math.floor((first + (px + 1) * samplesPerPixel) / size));
      let min = 0;
      let max = 0;
      for (let k = Math.max(0, a); k < b && 2 * k + 1 < data.length; k++) {
        min = Math.min(min, data[2 * k]!);
        max = Math.max(max, data[2 * k + 1]!);
      }
      const top = mid - (max / 127) * mid;
      const bottom = mid - (min / 127) * mid;
      ctx.fillRect(px, top, 1, Math.max(1, bottom - top));
    }
  }

  function prepare(canvas: HTMLCanvasElement | undefined, h: number) {
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || width === 0 || !(durationSec > 0)) return null;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, h);
    return ctx;
  }

  // Detail: the part shown, every bar a line, numbered as often as there is room.
  $effect(() => {
    const ctx = prepare(detail, DETAIL_HEIGHT);
    if (!ctx || !(view.span > 0)) return;
    // The wave above the time scale, not under it.
    drawWave(ctx, width, DETAIL_HEIGHT - SCALE_HEIGHT, view.start, view.span);
    const bars = shownBars;
    const barSec = bars.length > 1 ? bars[1]! - bars[0]! : 0;
    const every = labelEvery(view, width, barSec);
    ctx.font = '11px system-ui, sans-serif';
    bars.forEach((t, bar) => {
      if (t < view.start || t > view.start + view.span || t > durationSec) return;
      const at = Math.round(xOf(t)) + 0.5;
      ctx.fillStyle = bar % 4 === 0 ? '#e8e8e8' : 'rgb(232 232 232 / 40%)';
      ctx.fillRect(at, 0, 1, DETAIL_HEIGHT);
      if (bar % every === 0) {
        ctx.fillStyle = '#e8e8e8';
        ctx.fillText(String(bar + 1), at + 3, 12);
      }
    });
    if (inView(view, shownStart)) {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(Math.round(xOf(shownStart)) - 1, 0, 2, DETAIL_HEIGHT);
    }
    // The time scale: a mark every `step` seconds, labelled m:ss(.s).
    const step = timeStep(view, width);
    const top = DETAIL_HEIGHT - SCALE_HEIGHT;
    ctx.fillStyle = 'rgb(16 20 30 / 80%)';
    ctx.fillRect(0, top, width, SCALE_HEIGHT);
    ctx.font = '10px system-ui, sans-serif';
    for (let k = Math.ceil(view.start / step); k * step <= view.start + view.span; k++) {
      const t = k * step;
      const at = Math.round(xOf(t)) + 0.5;
      ctx.fillStyle = 'rgb(232 232 232 / 70%)';
      ctx.fillRect(at, top, 1, 5);
      ctx.fillText(scaleLabel(t, step), at + 3, DETAIL_HEIGHT - 4);
    }
  });

  // The drum lane: the score's drums where the sync (or a drag) places them, with the bars.
  $effect(() => {
    const ctx = prepare(lane, LANE_HEIGHT);
    if (!ctx || !drums || !placement || !(view.span > 0)) return;
    drawWave(
      ctx,
      width,
      LANE_HEIGHT,
      laneTime(placement, view.start) + drums.leadSec,
      view.span * placement.ratio,
      drums,
      '#e8a46a',
    );
    shownBars.forEach((t, bar) => {
      if (t < view.start || t > view.start + view.span) return;
      ctx.fillStyle = bar % 4 === 0 ? '#e8e8e8' : 'rgb(232 232 232 / 40%)';
      ctx.fillRect(Math.round(xOf(t)) + 0.5, 0, 1, LANE_HEIGHT);
    });
    // The count-in bar before bar 1: shaded and named, a guide to the recording's own count-in.
    if (shownBars.length > 1) {
      const to = shownBars[0]!;
      const from = to - (shownBars[1]! - to);
      if (to > view.start && from < view.start + view.span) {
        const x0 = Math.max(0, xOf(from));
        ctx.fillStyle = 'rgb(255 255 255 / 6%)';
        ctx.fillRect(x0, 0, xOf(to) - x0, LANE_HEIGHT);
        ctx.fillStyle = 'rgb(232 232 232 / 40%)';
        ctx.fillRect(Math.round(xOf(from)) + 0.5, 0, 1, LANE_HEIGHT);
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillStyle = '#e8e8e8';
        ctx.fillText('count-in', Math.max(x0, xOf(from)) + 4, LANE_HEIGHT - 6);
      }
    }
  });

  // Overview: the whole recording and the start; the part shown is a box over it.
  $effect(() => {
    const ctx = prepare(overview, OVERVIEW_HEIGHT);
    if (!ctx) return;
    drawWave(ctx, width, OVERVIEW_HEIGHT, 0, durationSec);
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(Math.round((startSec / durationSec) * width) - 1, 0, 2, OVERVIEW_HEIGHT);
  });

  // ---- pointer and wheel

  let press: { x: number; start: number; dragged: boolean } | null = null;
  /** Dragging the view: the time under the pointer is hidden meanwhile. */
  let dragging = $state(false);
  /** The pointer's x over the detail view (its time is shown there), or null. */
  let hoverX = $state<number | null>(null);
  /** The exact time last clicked: shown, and offered as bar 1. */
  let clicked = $state<number | null>(null);
  const hoverSec = $derived(
    hoverX === null ? null : Math.max(0, Math.min(durationSec, timeAtX(hoverX))),
  );
  const hoverText = $derived.by(() => {
    if (hoverSec === null) return '';
    const bar = barTimes.length && hoverSec >= barTimes[0]! ? barAt(barTimes, hoverSec) + 1 : null;
    return bar === null ? formatClock(hoverSec) : `${formatClock(hoverSec)} · bar ${bar}`;
  });

  function localX(event: MouseEvent, element = event.currentTarget as HTMLElement) {
    return event.clientX - element.getBoundingClientRect().left;
  }

  function onDetailDown(event: PointerEvent) {
    if (event.button !== 0) return;
    press = { x: localX(event), start: view.start, dragged: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onDetailMove(event: PointerEvent) {
    hoverX = localX(event);
    if (!press) return;
    const dx = localX(event) - press.x;
    if (!press.dragged && Math.abs(dx) < DRAG_PX) return;
    press.dragged = true;
    dragging = true;
    view = clampView(
      { start: press.start - (dx / width) * view.span, span: view.span },
      durationSec,
    );
  }

  function onDetailUp(event: PointerEvent) {
    const was = press;
    press = null;
    dragging = false;
    if (!was || was.dragged) return;
    const t = timeAtX(localX(event));
    clicked = Math.max(0, Math.min(durationSec, t));
    if (event.altKey) onpicktime?.(Math.max(0, Math.min(durationSec, t)));
    else onpick?.(barAt(barTimes, t));
  }

  function onDetailDouble(event: MouseEvent) {
    if (event.altKey) return;
    onplay?.(barAt(barTimes, timeAtX(localX(event))));
  }

  /** A press on the drum lane: where, the recording time under it, and Shift (stretch). */
  let lanePress: { x: number; grabbed: number; stretch: boolean; moved: boolean } | null = null;

  function onLaneDown(event: PointerEvent) {
    if (event.button !== 0 || !drums) return;
    const x = localX(event);
    lanePress = { x, grabbed: timeAtX(x), stretch: event.shiftKey, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onLaneMove(event: PointerEvent) {
    if (!lanePress || !drums) return;
    const dx = localX(event) - lanePress.x;
    if (!lanePress.moved && Math.abs(dx) < DRAG_PX) return;
    lanePress.moved = true;
    const dt = (dx / Math.max(1, width)) * view.span;
    laneEdit = lanePress.stretch
      ? (stretchLane(drums.placement, lanePress.grabbed, dt) ?? laneEdit)
      : shiftLane(drums.placement, dt);
  }

  function onLaneUp() {
    const edit = laneEdit;
    const was = lanePress;
    lanePress = null;
    laneEdit = null;
    if (!edit || !was?.moved || !drums) return;
    onlanemove?.({
      firstDownbeatSec: edit.firstDownbeatSec,
      tempoFactor: edit.ratio / drums.placement.ratio,
    });
  }

  /** While dragging: how far the drums moved, or the tempo they now have. */
  const laneChange = $derived.by(() => {
    if (!laneEdit || !drums) return null;
    const factor = laneEdit.ratio / drums.placement.ratio;
    if (Math.abs(factor - 1) > 1e-9) {
      return `${drums.bpm} → ${(Math.round(drums.bpm * factor * 1000) / 1000).toString()} BPM`;
    }
    const ms = Math.round((laneEdit.firstDownbeatSec - drums.placement.firstDownbeatSec) * 1000);
    return `${ms >= 0 ? '+' : '−'}${Math.abs(ms)} ms`;
  });

  // Ctrl/⌘+scroll (and a trackpad pinch) zooms at the pointer; sideways scrolling, or
  // Shift+scroll, moves. A plain vertical scroll is left to the page.
  $effect(() => {
    const boxes = [detailBox, laneBox].filter((b): b is HTMLDivElement => !!b);
    const onwheel = (event: WheelEvent) => {
      const x = localX(event, event.currentTarget as HTMLElement);
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        view = zoomAt(view, Math.exp(-event.deltaY * 0.01), timeAtX(x), durationSec);
      } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault();
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        view = scrollBy(view, (delta / width) * view.span, durationSec);
      }
    };
    for (const box of boxes) box.addEventListener('wheel', onwheel, { passive: false });
    return () => {
      for (const box of boxes) box.removeEventListener('wheel', onwheel);
    };
  });

  let overviewPress = false;
  function overviewAt(event: PointerEvent) {
    const t = (localX(event) / Math.max(1, width)) * durationSec;
    view = centerOn(view, t, durationSec);
  }

  function zoom(factor: number) {
    // Around the playhead while playing, else the middle.
    const at = playhead ?? view.start + view.span / 2;
    view = zoomAt(view, factor, at, durationSec);
  }

  const firstBar = $derived(barAt(barTimes, view.start) + 1);
  const lastBar = $derived(barAt(barTimes, view.start + view.span) + 1);
  const whole = $derived(view.span >= durationSec - 1e-6);
  const closest = $derived(view.span <= MIN_SPAN + 1e-6);
</script>

<div class="waveform" bind:clientWidth={width} data-testid="waveform">
  <div class="tools" role="group" aria-label="Waveform zoom">
    <button onclick={() => zoom(1 / 2)} disabled={whole} aria-label="Zoom out">−</button>
    <button onclick={() => zoom(2)} disabled={closest} aria-label="Zoom in">+</button>
    <button onclick={() => (view = wholeView(durationSec))} disabled={whole}>Whole song</button>
    <span class="muted" data-testid="waveform-range">
      {#if barTimes.length}Bars {firstBar}–{lastBar}{/if}
    </span>
    {#if clicked !== null}
      <span class="clicked" data-testid="waveform-clicked">
        Clicked <strong>{formatClock(clicked)}</strong>
      </span>
      {#if onbarone}
        <button onclick={() => clicked !== null && onbarone(clicked)}>Make this bar 1</button>
      {/if}
    {/if}
  </div>
  <!-- Clicking is a mouse shortcut: bars can also be picked on the score and in Preview bar. -->
  <div
    class="detail"
    bind:this={detailBox}
    data-testid="waveform-detail"
    role="presentation"
    onpointerdown={onDetailDown}
    onpointermove={onDetailMove}
    onpointerup={onDetailUp}
    onpointercancel={() => ((press = null), (dragging = false))}
    onpointerleave={() => (hoverX = null)}
    ondblclick={onDetailDouble}
  >
    <canvas
      bind:this={detail}
      style:height="{DETAIL_HEIGHT}px"
      aria-label="Waveform with the score's bars"
    ></canvas>
    {#if clicked !== null && inView(view, clicked)}
      <div class="clicked-line" style:left="{xOf(clicked)}px"></div>
    {/if}
    {#if playhead !== null && inView(view, playhead)}
      <div class="playhead" data-testid="playhead" style:left="{xOf(playhead)}px"></div>
    {/if}
    {#if hoverX !== null && hoverSec !== null && !dragging}
      <div class="hover-line" style:left="{hoverX}px"></div>
      <div
        class="hover-time"
        class:flip={hoverX > width - 140}
        data-testid="waveform-hover"
        style:left="{hoverX}px"
      >
        {hoverText}
      </div>
    {/if}
  </div>
  {#if drums}
    <!-- Dragging is a mouse aid: the first downbeat and tempo fields do the same. -->
    <div
      class="lane"
      class:dragging={laneEdit !== null}
      bind:this={laneBox}
      data-testid="drum-lane"
      role="presentation"
      onpointerdown={onLaneDown}
      onpointermove={onLaneMove}
      onpointerup={onLaneUp}
      onpointercancel={() => ((lanePress = null), (laneEdit = null))}
    >
      <canvas
        bind:this={lane}
        style:height="{LANE_HEIGHT}px"
        aria-label="The score's drums, placed by the sync"
      ></canvas>
      <!-- Short, at the top left: bar 1 is often just right of it. How to drag: Setup's hint. -->
      <span class="lane-label">
        {#if laneChange}
          <strong data-testid="drum-lane-change">{laneChange}</strong>
        {:else}
          Drums (score)
        {/if}
      </span>
    </div>
  {/if}
  <div
    class="overview"
    data-testid="waveform-overview"
    role="presentation"
    onpointerdown={(e) => {
      overviewPress = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      overviewAt(e);
    }}
    onpointermove={(e) => {
      if (overviewPress) overviewAt(e);
    }}
    onpointerup={() => (overviewPress = false)}
    onpointercancel={() => (overviewPress = false)}
  >
    <canvas bind:this={overview} style:height="{OVERVIEW_HEIGHT}px" aria-label="The whole recording"
    ></canvas>
    <div
      class="window"
      data-testid="waveform-window"
      style:left="{(view.start / durationSec) * 100}%"
      style:width="{(view.span / durationSec) * 100}%"
    ></div>
    {#if playhead !== null && playhead >= 0 && playhead <= durationSec}
      <div class="playhead thin" style:left="{(playhead / durationSec) * 100}%"></div>
    {/if}
  </div>
</div>

<style>
  .waveform {
    display: grid;
    gap: 0.35rem;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .tools button {
    padding: 0.15rem 0.6rem;
  }
  .tools .muted {
    margin-left: 0.35rem;
    font-variant-numeric: tabular-nums;
  }
  .detail,
  .overview {
    position: relative;
    background: #1b2130;
    border-radius: 6px;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .detail {
    cursor: pointer;
  }
  .overview {
    cursor: ew-resize;
  }
  .lane {
    position: relative;
    background: #221c18;
    border-radius: 6px;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    cursor: grab;
  }
  .lane.dragging {
    cursor: grabbing;
  }
  .lane-label {
    position: absolute;
    top: 3px;
    left: 6px;
    padding: 0 4px;
    border-radius: 3px;
    background: rgb(0 0 0 / 55%);
    color: #e8e8e8;
    font-size: 11px;
    pointer-events: none;
  }
  canvas {
    display: block;
    width: 100%;
  }
  .window {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgb(255 255 255 / 12%);
    outline: 1px solid rgb(255 255 255 / 55%);
    outline-offset: -1px;
    border-radius: 3px;
    pointer-events: none;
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
  .hover-line,
  .clicked-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    pointer-events: none;
  }
  .hover-line {
    background: rgb(255 255 255 / 45%);
  }
  .clicked-line {
    border-left: 1px dashed #fff;
  }
  .hover-time {
    position: absolute;
    top: 18px;
    margin-left: 6px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgb(0 0 0 / 75%);
    color: #fff;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  .hover-time.flip {
    transform: translateX(calc(-100% - 12px));
  }
  .clicked {
    margin-left: 0.5rem;
    font-variant-numeric: tabular-nums;
  }
  .playhead.thin {
    width: 1px;
    margin-left: 0;
  }
  .muted {
    color: var(--muted);
  }
</style>
