<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { onMount } from 'svelte';
  import {
    ImportError,
    planFromFile,
    planFromLink,
    type ImportPlan,
  } from '../../core/bundle/import';
  import { EXTENSION, readGrooveMate, type ReadFile } from '../../core/bundle/bundle';
  import { arrangementOf } from '../../core/score/arrangement';
  import { SvelteMap } from 'svelte/reactivity';
  import { LEVELS, type Level, type Project } from '../../core/storage/project';
  import { library } from '../library.svelte';
  import { router, songHref } from '../router.svelte';
  import { historyLine, songInfo } from './format';
  import HistoryDialog from './HistoryDialog.svelte';
  import { download, songPdf } from './exportPdf';
  import EditSong from './EditSong.svelte';
  import ExportDialog from './ExportDialog.svelte';
  import { cardsOf, filterSongs, foldersOf, type Shelf, type SongCard } from './filter';
  import ImportReport from './ImportReport.svelte';
  import SongImport from './SongImport.svelte';
  import { takeLaunchedFiles } from './launch';

  // Raw: the plan's records go to IndexedDB, which cannot store reactive proxies.
  let plan = $state.raw<ImportPlan | null>(null);
  let importError = $state<string | null>(null);
  /** Whether the plan under review came from the link field (cleared once it is imported). */
  let fromLinkField = false;
  let message = $state<string | null>(null);
  let busy = $state(false);
  let link = $state('');
  let dragging = $state(false);
  /** The song whose PDF is being made (one at a time). */
  let exporting = $state<string | null>(null);
  let fileInput: HTMLInputElement;
  /** A `.groovemate` file under review, and its name. */
  let bundle = $state.raw<{ file: ReadFile; source: string } | null>(null);
  /** The export dialog: a song, or the whole library (null); closed when undefined. */
  let exportOf = $state.raw<Project | null | undefined>(undefined);
  /** The song being edited (title, artist, folder). */
  let editing = $state.raw<Project | null>(null);
  /** The song whose practice history is shown. */
  let historyOf = $state.raw<Project | null>(null);

  // Which songs are shown (PLAN §3).
  let shelf = $state<Shelf>('all');
  let folder = $state<string | null>(null);
  let search = $state('');
  const folders = $derived(foldersOf(library.projects));
  const shown = $derived(filterSongs(library.projects, { shelf, folder, search }));
  /** One card a song, its levels together (Phase 6). */
  const cards = $derived(cardsOf(shown, library.projects));
  /** The level picked on each card (else the first shown). */
  const selected = new SvelteMap<string, Level>();
  function levelOf(card: SongCard): Level {
    const picked = selected.get(card.key);
    return picked && card.levels[picked] ? picked : card.first;
  }

  /** "+ Lvl N": the song and level a Song JSON file is being picked for. */
  let levelFor: { card: SongCard; base: Project; level: Level } | null = null;
  let levelInput: HTMLInputElement;
  function pickLevel(card: SongCard, base: Project, level: Level) {
    levelFor = { card, base, level };
    levelInput.click();
  }
  async function addLevel(file: File | undefined) {
    const target = levelFor;
    levelFor = null;
    if (!file || !target) return;
    message = null;
    try {
      const added = await library.addLevel(target.base, target.level, file);
      selected.set(added.group ? `group:${added.group.id}` : added.id, target.level);
      const from = target.base.group?.level ?? 1;
      message = target.base.recordingIds.length
        ? `Added level ${target.level} of “${added.title}”. It plays the same recording, with level ${from}’s sync to start from: open Setup to check that bar 1 is in place.`
        : `Added level ${target.level} of “${added.title}”.`;
    } catch (e) {
      message =
        e instanceof ImportError
          ? e.message
          : `The level could not be added: ${(e as Error).message}`;
    }
  }
  const SHELVES: { value: Shelf; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'favorites', label: 'Favorites' },
    { value: 'recent', label: 'Recently played' },
  ];
  // A folder emptied (its last song moved) is not offered any more: show every folder.
  $effect(() => {
    if (folder !== null && !folders.includes(folder)) folder = null;
  });

  function showAll() {
    shelf = 'all';
    folder = null;
    search = '';
  }

  onMount(() => {
    void library.refresh();
    // Files the operating system opened with Groove Mate (installed app, Chromium).
    return takeLaunchedFiles((files) => void readFiles(files));
  });

  function review(make: () => ImportPlan, linkField = false) {
    message = null;
    fromLinkField = linkField;
    try {
      plan = make();
    } catch (e) {
      if (!(e instanceof ImportError)) throw e;
      message = e.message;
    }
  }

  async function readFiles(files: FileList | File[]) {
    const [file] = files;
    if (!file) return;
    if (await isGrooveMate(file)) return readBundle(file);
    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      message = `“${file.name}” could not be read: ${(e as Error).message}`;
      return;
    }
    review(() => planFromFile(file.name, text));
  }

  /** A `.groovemate` file: by its name, or a ZIP whatever its name (a browser may rename it). */
  async function isGrooveMate(file: File): Promise<boolean> {
    if (file.name.toLowerCase().endsWith(EXTENSION)) return true;
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    return head[0] === 0x50 && head[1] === 0x4b;
  }

  async function readBundle(file: File) {
    message = null;
    try {
      bundle = {
        file: readGrooveMate(new Uint8Array(await file.arrayBuffer())),
        source: `“${file.name}”`,
      };
    } catch (e) {
      if (!(e instanceof ImportError)) {
        message = `“${file.name}” could not be read: ${(e as Error).message}`;
        return;
      }
      message = e.message;
    }
  }

  function pasteLink(event: SubmitEvent) {
    event.preventDefault();
    if (!link.trim()) return;
    review(() => planFromLink(link), true);
  }

  // TODO(Phase 3, library management): say "already in the library" for a record whose
  // scoreHash matches a project's, instead of quietly adding a duplicate.
  async function confirmImport() {
    if (!plan) return;
    busy = true;
    try {
      const added = await library.import(plan);
      message = `Imported ${added.map((p) => `“${p.title}”`).join(', ')}.`;
      if (fromLinkField) link = '';
      plan = null;
      importError = null;
    } catch (e) {
      importError = `The import failed: ${(e as Error).message}`;
    } finally {
      busy = false;
    }
  }

  async function remove(project: Project) {
    const { title, group } = project;
    const others = group && library.projects.some((p) => p.group?.id === group.id && p !== project);
    const what = others ? `level ${group.level} of “${title}”` : `“${title}”`;
    const rest = others ? ' The other levels stay.' : '';
    if (!confirm(`Delete ${what} from this device?${rest}`)) return;
    try {
      await library.remove(project.id);
      message = `Deleted ${what}.`;
    } catch (e) {
      message = `${what[0]!.toUpperCase()}${what.slice(1)} could not be deleted: ${(e as Error).message}`;
    }
  }

  async function duplicate(project: Project) {
    try {
      const copy = await library.duplicate(project);
      message = `Made “${copy.title}”.`;
      // Show it, whatever was being shown.
      if (!filterSongs([copy], { shelf, folder, search }).length) showAll();
    } catch (e) {
      message = `“${project.title}” could not be copied: ${(e as Error).message}`;
    }
  }

  async function toggleFavorite(project: Project) {
    try {
      await library.setFavorite(project, !project.favorite);
    } catch (e) {
      message = `“${project.title}” could not be changed: ${(e as Error).message}`;
    }
  }

  async function exportPdf(project: Project) {
    const song = arrangementOf(project.score.record);
    if (!song) {
      message = `“${project.title}” could not be read, so it has no PDF.`;
      return;
    }
    exporting = project.id;
    message = `Making the PDF of “${project.title}”…`;
    try {
      const file = await songPdf(song, { name: project.title });
      download(file);
      message = `Saved ${file.name}.`;
    } catch (e) {
      message = `The PDF of “${project.title}” could not be made: ${(e as Error).message}`;
    } finally {
      exporting = null;
    }
  }

  function ondrop(event: DragEvent) {
    event.preventDefault();
    dragging = false;
    const files = event.dataTransfer?.files;
    if (files?.length) void readFiles(files);
    else {
      const text = event.dataTransfer?.getData('text/plain');
      if (text) review(() => planFromLink(text));
    }
  }
</script>

<svelte:window
  ondragover={(e) => {
    e.preventDefault();
    dragging = true;
  }}
  ondragleave={(e) => {
    if (!e.relatedTarget) dragging = false;
  }}
  {ondrop}
/>

<header>
  <p class="brand">Groove Mate</p>
  <h1>My Songs</h1>
  <span class="header-actions">
    <button onclick={() => (exportOf = null)}>Back up…</button>
    <button class="primary" onclick={() => fileInput.click()}>+ Import Song</button>
  </span>
  <input
    bind:this={fileInput}
    type="file"
    accept=".json,application/json,.txt,text/plain,.groovemate,application/zip"
    hidden
    data-testid="import-file"
    onchange={(e) => {
      const input = e.currentTarget;
      if (input.files) void readFiles(input.files).finally(() => (input.value = ''));
    }}
  />
</header>

<input
  bind:this={levelInput}
  type="file"
  accept=".json,application/json,.txt,text/plain"
  hidden
  data-testid="level-file"
  onchange={(e) => {
    const input = e.currentTarget;
    void addLevel(input.files?.[0]).finally(() => (input.value = ''));
  }}
/>

<form class="link" onsubmit={pasteLink}>
  <label for="link">Or paste a Groove Scribe link</label>
  <input
    id="link"
    type="text"
    inputmode="url"
    autocomplete="off"
    spellcheck="false"
    placeholder="https://…?TimeSig=4/4&Div=16&H=…"
    bind:value={link}
  />
  <button type="submit" disabled={!link.trim()}>Add groove</button>
</form>

{#if message}
  <p class="message" role="status">{message}</p>
{/if}
{#if library.error}
  <p class="message error" role="alert">{library.error}</p>
{/if}

{#if library.loaded && library.projects.length === 0}
  <section class="empty" class:dragging aria-label="Song library">
    <p>No songs yet.</p>
    <p class="muted">
      Import a Song JSON or a Groove Mate file from Groove Studio or your teacher, drop it here, or
      paste a Groove Scribe link.
    </p>
  </section>
{:else}
  {#if library.projects.length}
    <div class="filters">
      <div class="shelves" role="group" aria-label="Show">
        {#each SHELVES as s (s.value)}
          <button aria-pressed={shelf === s.value} onclick={() => (shelf = s.value)}>
            {s.label}
          </button>
        {/each}
      </div>
      {#if folders.length}
        <select aria-label="Folder" bind:value={folder}>
          <option value={null}>All folders</option>
          {#each folders as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
      {/if}
      <input
        type="search"
        aria-label="Search songs"
        placeholder="Search"
        autocomplete="off"
        bind:value={search}
      />
    </div>
  {/if}
  {#if library.projects.length && shown.length === 0}
    <p class="none">
      {shelf === 'favorites' && !search && folder === null
        ? 'No favorites yet: press ☆ on a song to add it here.'
        : shelf === 'recent' && !search && folder === null
          ? 'No song played yet.'
          : 'No song matches.'}
      <button onclick={showAll}>Show all songs</button>
    </p>
  {/if}
  <ul class="songs" class:dragging aria-label="Song library">
    {#each cards as card (card.key)}
      {@const level = levelOf(card)}
      {@const project = card.levels[level]!}
      <li class="card">
        <span class="title-row">
          <button
            class="star"
            class:on={project.favorite}
            aria-label={`Favorite ${project.title}`}
            aria-pressed={project.favorite}
            title={project.favorite ? 'Remove from Favorites' : 'Add to Favorites'}
            onclick={() => toggleFavorite(project)}
          >
            {project.favorite ? '★' : '☆'}
          </button>
          <a class="title" href={songHref(project.id)}>{project.title}</a>
          {#if project.folder}
            <span class="folder">{project.folder}</span>
          {/if}
        </span>
        <span class="info">
          {[project.artist, songInfo(project)].filter(Boolean).join(' · ')}
        </span>
        <span class="status muted">
          {project.recordingIds.length > 1
            ? `With ${project.recordingIds.length} recordings`
            : project.recordingIds.length
              ? 'With recording'
              : 'Score only'}
          {#if library.history.get(project.id)}
            {@const h = library.history.get(project.id)!}
            ·
            <button
              class="history"
              aria-label={`${historyLine(h)}: practice history of ${project.title}`}
              onclick={() => (historyOf = project)}
            >
              {historyLine(h)}
            </button>
          {/if}
        </span>
        <span class="actions">
          <span class="levels" role="group" aria-label={`Levels of ${project.title}`}>
            {#each LEVELS as n (n)}
              {#if card.levels[n]}
                <button
                  class="level"
                  aria-pressed={n === level}
                  aria-label={`Level ${n} of ${project.title}`}
                  onclick={() => selected.set(card.key, n)}
                >
                  Lvl {n}
                </button>
              {:else}
                <button
                  class="level empty"
                  aria-label={`Add level ${n} to ${project.title}`}
                  title="Add this level: another drum sheet for the same song (a Song JSON file)"
                  onclick={() => pickLevel(card, project, n)}
                >
                  + Lvl {n}
                </button>
              {/if}
            {/each}
          </span>
          <button onclick={() => router.go(songHref(project.id))}>Open</button>
          <button aria-label={`Edit ${project.title}`} onclick={() => (editing = project)}>
            Edit…
          </button>
          <button aria-label={`Duplicate ${project.title}`} onclick={() => duplicate(project)}>
            Duplicate
          </button>
          <button
            aria-label={`Export ${project.title} as PDF`}
            disabled={exporting !== null}
            onclick={() => exportPdf(project)}
          >
            {exporting === project.id ? 'Making PDF…' : 'Export PDF'}
          </button>
          <button
            aria-label={`Export ${project.title} as a file`}
            onclick={() => (exportOf = project)}
          >
            Export…
          </button>
          <button aria-label={`Delete ${project.title}`} onclick={() => remove(project)}>
            Delete
          </button>
        </span>
      </li>
    {/each}
  </ul>
{/if}

<footer class="muted">Your music. Your score. Your tempo. · Local library</footer>

{#if bundle}
  <SongImport
    file={bundle.file}
    source={bundle.source}
    ondone={(done) => {
      bundle = null;
      message = done;
    }}
    oncancel={() => (bundle = null)}
  />
{/if}

{#if editing}
  <EditSong
    project={editing}
    {folders}
    onclose={(done) => {
      editing = null;
      if (done) message = done;
    }}
  />
{/if}

{#if historyOf}
  <HistoryDialog project={historyOf} onclose={() => (historyOf = null)} />
{/if}

{#if exportOf !== undefined}
  <ExportDialog
    project={exportOf}
    onrestore={() => fileInput.click()}
    onclose={(done) => {
      exportOf = undefined;
      if (done) message = done;
    }}
  />
{/if}

{#if plan}
  <ImportReport
    {plan}
    {busy}
    error={importError}
    onconfirm={confirmImport}
    oncancel={() => {
      plan = null;
      importError = null;
    }}
  />
{/if}

<style>
  header {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 0.25rem 1rem;
    margin-bottom: 1.25rem;
  }
  .header-actions {
    display: flex;
    gap: 0.5rem;
  }
  .brand {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--accent);
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  h1 {
    margin: 0;
    font-size: 2rem;
  }
  .link {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 0.75rem;
    margin-bottom: 1.25rem;
  }
  .link label {
    color: var(--muted);
  }
  .link input {
    font: inherit;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0.5rem 0.75rem;
    min-width: 0;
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
  .empty {
    background: var(--card);
    border: 1px dashed var(--line);
    border-radius: 12px;
    padding: 3rem 1.5rem;
    text-align: center;
  }
  .empty p {
    margin: 0.25rem 0;
  }
  .dragging {
    outline: 2px dashed var(--accent);
    outline-offset: 4px;
  }
  .songs {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.5rem;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: center;
    margin-bottom: 0.75rem;
  }
  .shelves {
    display: flex;
    gap: 0.25rem;
  }
  .shelves button[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .filters select,
  .filters input {
    font: inherit;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0.5rem 0.75rem;
  }
  .filters input {
    flex: 1;
    min-width: 10rem;
  }
  .none {
    display: flex;
    gap: 1rem;
    align-items: center;
    color: var(--muted);
  }
  .card {
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-areas: 'title actions' 'info actions' 'status actions';
    gap: 0.15rem 1rem;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 0.9rem 1rem;
  }
  .title-row {
    grid-area: title;
    display: flex;
    gap: 0.5rem;
    align-items: center;
    min-width: 0;
  }
  .star {
    margin-left: -0.25rem;
    padding: 0 0.25rem;
    background: none;
    border: none;
    font-size: 1.25rem;
    line-height: 1;
    color: var(--muted);
  }
  .star.on {
    color: #f5c542;
  }
  .folder {
    font-size: 0.8rem;
    color: var(--muted);
    border: 1px solid var(--line);
    border-radius: 999px;
    padding: 0.05rem 0.5rem;
  }
  .title {
    color: var(--text);
    font-weight: 600;
    font-size: 1.1rem;
    text-decoration: none;
  }
  .title:hover {
    color: var(--accent);
  }
  .info {
    grid-area: info;
  }
  .status {
    grid-area: status;
    font-size: 0.85rem;
  }
  .history {
    padding: 0;
    background: none;
    border: none;
    color: var(--muted);
    font-size: inherit;
    text-decoration: underline dotted;
  }
  .history:hover {
    color: var(--accent);
  }
  .levels {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .level {
    padding: 0.1rem 0.6rem;
    font-size: 0.8rem;
    min-width: 4.2rem;
  }
  .level[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .level.empty {
    background: none;
    border-style: dashed;
    color: var(--muted);
  }
  .actions {
    grid-area: actions;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    align-items: center;
  }
  .muted {
    color: var(--muted);
  }
  footer {
    margin-top: 2rem;
    font-size: 0.875rem;
  }
</style>
