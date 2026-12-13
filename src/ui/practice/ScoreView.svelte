<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { loadAbc2svg, type AbcConstructor } from '../../core/notation/abc2svg';
  import { displayHeights, pageOfLine, paginate } from '../../core/notation/layout';
  import { renderSheet, type Sheet, type SheetView } from '../../core/notation/sheet';
  import { arrangementOf } from '../../core/score/arrangement';
  import type { Project } from '../../core/storage/project';
  import { songInfo } from '../library/format';
  import { library } from '../library.svelte';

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
  const song = $derived(project ? arrangementOf(project.score.record) : null);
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

  function goTo(index: number) {
    const target = pages[Math.max(0, Math.min(pages.length - 1, index))];
    if (target) anchorLine = target.first;
  }

  async function setView(next: SheetView) {
    if (!project || next === view) return;
    anchorLine = 0;
    project = await library.save(
      { ...project, practice: { ...project.practice, viewMode: next } },
      false,
    );
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey) return;
    const keys: Record<string, () => void> = {
      ArrowRight: () => goTo(page + 1),
      PageDown: () => goTo(page + 1),
      ArrowLeft: () => goTo(page - 1),
      PageUp: () => goTo(page - 1),
      Home: () => goTo(0),
      End: () => goTo(pages.length - 1),
    };
    const action = keys[event.key];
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
        {#if firstBar > 0}<span class="bar muted">from bar {firstBar}</span>{/if}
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
    <!-- Above the page, not in it: the page's height decides the page breaks. -->
    {#if sheet?.errors.length}
      <p class="message error" role="alert">abc2svg: {sheet.errors.join('; ')}</p>
    {/if}
    <div class="page" bind:clientWidth={width} bind:clientHeight={height}>
      <!-- The SVG comes only from Groove Mate's own ABC; abc2svg escapes all text (ARCHITECTURE §11). -->
      {#each shown as line, i (`${view}-${pages[page]?.first}-${i}`)}
        <div class="line" data-testid="score-line">
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html line.svg}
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
    flex: 1;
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
  .line :global(svg) {
    display: block;
    width: 100%;
    height: auto;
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
