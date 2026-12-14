<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { loadAbc2svg, type AbcConstructor } from '../../core/notation/abc2svg';
  import { displayHeights, pageOfLine, paginate } from '../../core/notation/layout';
  import { renderSheet, type Sheet, type SheetView } from '../../core/notation/sheet';
  import { arrangementOf } from '../../core/score/arrangement';
  import { buildSequence } from '../../core/score/sequence';
  import { scoreTimeline } from '../../core/score/timeline';
  import type { PracticeSettings, Project } from '../../core/storage/project';
  import { songInfo } from '../library/format';
  import { library } from '../library.svelte';
  import { playback } from '../playback.svelte';
  import { setupHref } from '../router.svelte';
  import { loadRecording, type LoadedRecording } from './recording';

  interface Props {
    id: string;
  }
  let { id }: Props = $props();

  // Raw: saved to IndexedDB as is (it cannot store reactive proxies).
  let project = $state.raw<Project | null | undefined>(undefined);
  let Abc = $state<AbcConstructor | null>(null);
  let failure = $state<string | null>(null);
  let width = $state(0);
  let height = $state(0);
  /** First line of the page shown: kept in view when the window (and so the pages) change. */
  let anchorLine = $state(0);

  $effect(() => {
    const wanted = id;
    project = undefined;
    library.get(wanted).then(
      (p) => {
        if (wanted === id) project = p ?? null;
      },
      (e: unknown) => (failure = `The song could not be loaded: ${(e as Error).message}`),
    );
  });

  $effect(() => {
    loadAbc2svg().then(
      (ctor) => (Abc = ctor),
      (e: unknown) =>
        (failure = `The notation engine could not be loaded: ${(e as Error).message}`),
    );
  });

  const view: SheetView = $derived(project?.practice.viewMode ?? 'written');
  // From the record alone: saving practice settings must not rebuild the song (and stop it).
  const record = $derived(project?.score.record);
  const song = $derived(record ? arrangementOf(record) : null);
  const sheet: Sheet | null = $derived(Abc && song ? renderSheet(Abc, song, view) : null);
  const pages = $derived(
    sheet && width > 0 && height > 0
      ? paginate(displayHeights(sheet.lines, width), height, project?.practice.rowsPerPage)
      : [],
  );
  const page = $derived(pageOfLine(pages, anchorLine));
  const shown = $derived(
    sheet && pages[page] ? sheet.lines.slice(pages[page].first, pages[page].last + 1) : [],
  );
  const firstBar = $derived(
    sheet && pages[page]
      ? sheet.map.measures.findIndex((m) => m.line >= pages[page]!.first) + 1
      : 0,
  );

  // ---- playback

  const timeline = $derived(song ? scoreTimeline(song) : null);
  const sequence = $derived(song ? buildSequence(song) : null);
  const status = $derived(playback.snapshot.status);
  const playing = $derived(status === 'playing' || status === 'starting');
  const rate = $derived(playback.snapshot.rate);
  /** The played measure being heard (playing), or where Play carries on (paused) or starts. */
  let heardMeasure = $state(0);

  $effect(() => playback.prefetch());

  // The active recording (with its sync), when the song has one.
  let loaded = $state.raw<LoadedRecording | null>(null);
  const activeId = $derived(project?.activeRecordingId ?? null);
  $effect(() => {
    const p = untrack(() => project);
    const arrangement = song;
    loaded = null;
    if (!p || !arrangement || !activeId) return;
    let current = true;
    library
      .recordings()
      .then((store) => loadRecording(store, p, arrangement))
      .then(
        (result) => {
          if (current) loaded = result;
        },
        (e: unknown) => (failure = `The recording could not be loaded: ${(e as Error).message}`),
      );
    return () => (current = false);
  });
  const withRecording = $derived(project?.practice.source === 'recording' && !!loaded?.playback);

  $effect(() => {
    if (!timeline) return;
    const recording = withRecording ? (loaded?.playback ?? null) : null;
    // Switching the source keeps the start bar.
    untrack(() => playback.controller.load(timeline, recording, { keepStart: true }));
    return () => playback.controller.stop();
  });

  // Mute settings are saved with the song, like the view.
  $effect(() => {
    if (!project) return;
    playback.controller.setMix({
      click: project.practice.metronome,
      drums: project.practice.drums,
    });
  });
  // Speed and volumes: the saved ones when the song opens; after that the controls set them
  // directly (re-applying each save could undo a newer change with an older one).
  const projectId = $derived(project?.id);
  $effect(() => {
    if (!projectId) return;
    untrack(() => {
      if (!project) return;
      playback.controller.setVolumes(project.practice.mixer);
      playback.controller.setRate(project.practice.playbackRate);
    });
  });

  $effect(() => {
    if (!timeline) return;
    const { startTick, resumeTick } = playback.snapshot;
    const startMeasure = Math.floor((resumeTick ?? startTick) / timeline.measureTicks);
    if (!playing) {
      heardMeasure = startMeasure;
      return;
    }
    let frame = requestAnimationFrame(function follow(now) {
      const position = playback.controller.positionAt(now);
      if (position) heardMeasure = position.measure;
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  });

  /** The measure on this sheet that sounds as played measure `played`. */
  function shownMeasure(played: number): number {
    if (view === 'unrolled' || !sequence) return played;
    return sequence.played[played]?.written ?? 0;
  }

  /** Played measure for a measure on this sheet: the first pass in the written view. */
  function playedMeasure(shown: number): number {
    if (view === 'unrolled' || !sequence) return shown;
    return sequence.written[shown]?.played[0] ?? 0;
  }

  const current = $derived(sheet ? sheet.map.measures[shownMeasure(heardMeasure)] : undefined);

  // Follow the music: turn to the page holding the bar being heard.
  // Only when the bar changes: turning pages by hand while playing is left alone.
  $effect(() => {
    if (!playing || !current || !project?.practice.autoPageTurn) return;
    const line = current.line;
    untrack(() => {
      const target = pageOfLine(pages, line);
      if (target !== page && pages[target]) anchorLine = pages[target].first;
    });
  });

  /** Start (or restart) from the bar clicked on the sheet. */
  function onSheetClick(event: MouseEvent, lineIndex: number) {
    if (!sheet || !timeline) return;
    const svg = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const line = sheet.lines[lineIndex];
    if (!line || svg.width === 0) return;
    const x = ((event.clientX - svg.left) * line.width) / svg.width;
    const hit = sheet.map.measures.find((m) =>
      m.segments.some((s) => s.line === lineIndex && x >= s.x && x < s.x + s.w),
    );
    if (hit) playback.controller.seekMeasure(playedMeasure(hit.measure));
  }

  /**
   * Save a change to the song's practice settings. Saves run one after another, each from the
   * song as the last one left it: two quick changes (a key, then a slider) both stay.
   */
  let saving: Promise<void> = Promise.resolve();
  function updatePractice(change: (practice: PracticeSettings) => Partial<PracticeSettings>) {
    saving = saving
      .then(async () => {
        if (!project) return;
        const practice = { ...project.practice, ...change(project.practice) };
        project = await library.save({ ...project, practice }, false);
      })
      .catch((e: unknown) => {
        failure = `The setting could not be saved: ${(e as Error).message}`;
      });
    return saving;
  }

  function setMix(patch: { metronome?: boolean; drums?: boolean; source?: 'recording' | 'score' }) {
    return updatePractice(() => patch);
  }

  /** The speeds offered (PLAN Phase 3): presets, and 1% steps between 50% and 100%. */
  const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];
  const SPEED_MIN = 0.5;
  const SPEED_MAX = 1;

  function setSpeed(next: number) {
    const value = Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, next)) * 100) / 100;
    playback.controller.setRate(value);
    return updatePractice(() => ({ playbackRate: value }));
  }

  /** A volume slider moved: heard at once, saved when it is let go. */
  function previewVolume(bus: 'song' | 'drums' | 'click', percent: number) {
    playback.controller.setVolumes({ [bus]: percent / 100 });
  }

  function saveVolume(bus: 'song' | 'drums' | 'click', percent: number) {
    return updatePractice((p) => ({ mixer: { ...p.mixer, [bus]: percent / 100 } }));
  }

  function goTo(index: number) {
    const target = pages[Math.max(0, Math.min(pages.length - 1, index))];
    if (target) anchorLine = target.first;
  }

  function setView(next: SheetView) {
    if (!project || next === view) return;
    anchorLine = 0;
    return updatePractice(() => ({ viewMode: next }));
  }

  function onkeydown(event: KeyboardEvent) {
    const target = event.target;
    // Keys go to text fields; checkboxes and buttons are not typed into.
    const typing =
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        !['checkbox', 'radio', 'button'].includes(target.type));
    if (typing || event.metaKey || event.ctrlKey) return;
    // Space on a focused button or checkbox would also press it (mute the click mid-song):
    // it plays or stops instead, handled once, here.
    if (
      event.key === ' ' &&
      (target instanceof HTMLButtonElement || target instanceof HTMLInputElement)
    ) {
      target.blur();
    }
    if (!project) return;
    const keys: Record<string, () => void> = {
      ArrowRight: () => goTo(page + 1),
      PageDown: () => goTo(page + 1),
      ArrowLeft: () => goTo(page - 1),
      PageUp: () => goTo(page - 1),
      Home: () => goTo(0),
      End: () => goTo(pages.length - 1),
      ' ': () => playback.toggle(),
      // Speed in 1% steps: + (also = and numpad +), - (also numpad -).
      '+': () => void setSpeed(rate + 0.01),
      '=': () => void setSpeed(rate + 0.01),
      '-': () => void setSpeed(rate - 0.01),
      d: () => void updatePractice((p) => ({ drums: !p.drums })),
      m: () => void updatePractice((p) => ({ metronome: !p.metronome })),
    };
    if (event.altKey && event.key !== ' ') return;
    const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="score-view">
  <header>
    <a class="back" href="#/">← My Songs</a>
    {#if project}
      <h1>{project.title}</h1>
      <span class="info">{songInfo(project)}</span>
      <div class="view" role="radiogroup" aria-label="View">
        <button role="radio" aria-checked={view === 'written'} onclick={() => setView('written')}>
          Written
        </button>
        <button role="radio" aria-checked={view === 'unrolled'} onclick={() => setView('unrolled')}>
          Unrolled
        </button>
      </div>
      <div class="transport" role="group" aria-label="Playback">
        <button
          class="play"
          onclick={() => playback.toggle()}
          disabled={!timeline || status === 'empty'}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <button
          class="stop"
          onclick={() => playback.stop()}
          disabled={!playing && status !== 'paused'}
          aria-label="Stop"
        >
          ■
        </button>
        <span class="position" data-testid="bar-indicator">
          Bar {heardMeasure + 1} / {timeline?.played.length ?? 0}
        </span>
        <span class="speed" role="group" aria-label="Speed">
          <button
            onclick={() => setSpeed(rate - 0.01)}
            disabled={rate <= SPEED_MIN}
            aria-label="Slower"
          >
            −
          </button>
          <select
            aria-label="Speed"
            value={rate}
            onchange={(e) => setSpeed(Number(e.currentTarget.value))}
          >
            {#if !SPEEDS.includes(rate)}<option value={rate}>{Math.round(rate * 100)}%</option>{/if}
            {#each SPEEDS as speed (speed)}
              <option value={speed}>{Math.round(speed * 100)}%</option>
            {/each}
          </select>
          <button
            onclick={() => setSpeed(rate + 0.01)}
            disabled={rate >= SPEED_MAX}
            aria-label="Faster"
          >
            +
          </button>
        </span>
        <label>
          <input
            type="checkbox"
            checked={project.practice.metronome}
            onchange={(e) => setMix({ metronome: e.currentTarget.checked })}
          />
          Click
        </label>
        <label>
          <input
            type="checkbox"
            checked={project.practice.drums}
            onchange={(e) => setMix({ drums: e.currentTarget.checked })}
          />
          Drums
        </label>
        {#if loaded?.playback}
          <label>
            <input
              type="checkbox"
              checked={project.practice.source === 'recording'}
              onchange={(e) => setMix({ source: e.currentTarget.checked ? 'recording' : 'score' })}
            />
            Recording
          </label>
        {/if}
        <details class="mix">
          <summary>Mix</summary>
          <div class="mix-panel">
            {#each [['song', 'Song'], ['drums', 'Drums'], ['click', 'Click']] as const as [bus, name] (bus)}
              {#if bus !== 'song' || withRecording}
                {@const percent = Math.round(project.practice.mixer[bus] * 100)}
                <label>
                  <span>{name}</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={percent}
                    aria-label={`${name} volume`}
                    oninput={(e) => previewVolume(bus, Number(e.currentTarget.value))}
                    onchange={(e) => saveVolume(bus, Number(e.currentTarget.value))}
                  />
                  <output>{percent}%</output>
                </label>
              {/if}
            {/each}
          </div>
        </details>
        <a class="setup-link" href={setupHref(project.id)}>Setup</a>
      </div>
      <nav class="pager" aria-label="Pages">
        <button onclick={() => goTo(page - 1)} disabled={page <= 0} aria-label="Previous page">
          ‹
        </button>
        <span data-testid="page-indicator">
          Page {pages.length ? page + 1 : 0} / {pages.length}
        </span>
        <button
          onclick={() => goTo(page + 1)}
          disabled={page >= pages.length - 1}
          aria-label="Next page"
        >
          ›
        </button>
        <!-- Always there (hidden until the pages are known), so the pages can't change the
             header's height: that would change the page's height, and so the pages, again. -->
        <span class="bar muted" class:pending={firstBar === 0}>from bar {firstBar}</span>
      </nav>
    {/if}
  </header>

  {#if failure}
    <p class="message error" role="alert">{failure}</p>
  {:else if project === null}
    <p class="message" role="alert">
      This song is not in the library. <a href="#/">Back to My Songs</a>
    </p>
  {:else}
    {#if playback.snapshot.error}
      <p class="message error" role="alert">{playback.snapshot.error}</p>
    {/if}
    {#if playback.snapshot.slowDownUnavailable && rate !== 1}
      <p class="message" role="status">
        Slow-down is not available in this browser: the recording plays at 100%.
      </p>
    {/if}
    <!-- Above the page, not in it: the page's height decides the page breaks. -->
    {#if sheet?.errors.length}
      <p class="message error" role="alert">abc2svg: {sheet.errors.join('; ')}</p>
    {/if}
    <div class="page" bind:clientWidth={width} bind:clientHeight={height}>
      <!-- The SVG comes only from Groove Mate's own ABC; abc2svg escapes all text (ARCHITECTURE §11). -->
      {#each shown as line, i (`${view}-${pages[page]?.first}-${i}`)}
        {@const index = (pages[page]?.first ?? 0) + i}
        <!-- Clicking a bar is a mouse shortcut; the keyboard has Space and the page keys. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <!-- Sized from the viewBox, as the page breaks are: abc2svg's width and height are in
             inches rounded to 0.01, and WebKit would size the line from those. -->
        <div
          class="line"
          data-testid="score-line"
          style:aspect-ratio="{line.width} / {line.height}"
          onclick={(e) => onSheetClick(e, index)}
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html line.svg}
          {#each current?.segments.filter((s) => s.line === index) ?? [] as s, k (k)}
            <div
              class="current"
              class:playing
              data-testid="current-bar"
              style:left="{(s.x / line.width) * 100}%"
              style:top="{(s.y / line.height) * 100}%"
              style:width="{(s.w / line.width) * 100}%"
              style:height="{(s.h / line.height) * 100}%"
            ></div>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .score-view {
    display: flex;
    flex-direction: column;
    height: 100vh;
    padding: 0.75rem 1rem 1rem;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-bottom: 0.75rem;
  }
  .back {
    color: var(--muted);
    text-decoration: none;
  }
  .back:hover {
    color: var(--accent);
  }
  h1 {
    margin: 0;
    font-size: 1.25rem;
  }
  .info {
    color: var(--muted);
    /* its own width, then the rest: squeezed to flex-basis 0 it would wrap into a tall column
       whenever the pager's text changed, and change the page's height */
    flex: 1 1 auto;
  }
  .view {
    display: flex;
  }
  .view button {
    border-radius: 0;
  }
  .view button:first-child {
    border-radius: 8px 0 0 8px;
  }
  .view button:last-child {
    border-radius: 0 8px 8px 0;
  }
  .view button[aria-checked='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .pager {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .pager .bar {
    min-width: 6.5rem;
    font-variant-numeric: tabular-nums;
  }
  .pager .bar.pending {
    visibility: hidden;
  }
  .pager button {
    padding: 0.25rem 0.75rem;
    font-size: 1.25rem;
    line-height: 1;
  }
  .page {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: var(--paper);
    color: var(--ink);
    border-radius: 8px;
  }
  .line {
    position: relative;
    cursor: pointer;
  }
  .current {
    position: absolute;
    pointer-events: none;
    border-radius: 4px;
    background: rgb(74 144 226 / 10%);
    outline: 1px dashed rgb(74 144 226 / 60%);
  }
  .current.playing {
    background: rgb(74 144 226 / 22%);
    outline: none;
  }
  .transport {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .transport .play {
    min-width: 2.75rem;
    font-size: 1.1rem;
  }
  .speed {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .speed button {
    padding: 0.25rem 0.6rem;
  }
  .speed select {
    font: inherit;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.25rem;
  }
  /* Opens over the page, not in the header: the header's height decides the page breaks. */
  .mix {
    position: relative;
  }
  .mix summary {
    cursor: pointer;
    color: var(--muted);
  }
  .mix-panel {
    position: absolute;
    right: 0;
    top: calc(100% + 0.5rem);
    z-index: 2;
    display: grid;
    gap: 0.5rem;
    min-width: 16rem;
    padding: 0.75rem;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .mix-panel label {
    display: grid;
    grid-template-columns: 3.5rem 1fr 3rem;
    align-items: center;
    gap: 0.5rem;
    color: var(--text);
  }
  .mix-panel output {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .transport label {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--muted);
  }
  .setup-link {
    color: var(--muted);
  }
  .position {
    font-variant-numeric: tabular-nums;
    min-width: 6.5rem;
  }
  .line :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .message {
    background: var(--card);
    border-left: 3px solid var(--accent);
    padding: 0.5rem 0.75rem;
    border-radius: 4px;
  }
  .message.error {
    border-left-color: #ff6b6b;
  }
  .muted {
    color: var(--muted);
  }
</style>
