<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  // Rename a song, or change its artist or folder (PLAN Phase 5). The score itself is not
  // changed: Groove Studio gets it back under the name it had.
  import type { Project } from '../../core/storage/project';
  import { library } from '../library.svelte';

  interface Props {
    project: Project;
    /** The folders in use, offered as the folder is typed. */
    folders: string[];
    onclose: (message: string | null) => void;
  }
  let { project, folders, onclose }: Props = $props();

  let dialog: HTMLDialogElement;
  $effect(() => {
    dialog.showModal();
  });

  // The fields start from the song as it was when the dialog opened.
  // svelte-ignore state_referenced_locally
  let title = $state(project.title);
  // svelte-ignore state_referenced_locally
  let artist = $state(project.artist);
  // svelte-ignore state_referenced_locally
  let folder = $state(project.folder ?? '');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    busy = true;
    error = null;
    try {
      const saved = await library.edit(project, {
        title: title.trim(),
        artist: artist.trim(),
        folder: folder.trim() || null,
      });
      onclose(`Saved “${saved.title}”.`);
    } catch (e) {
      error = `The changes could not be saved: ${(e as Error).message}`;
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="edit-title"
  oncancel={(e) => {
    if (busy) e.preventDefault();
    else onclose(null);
  }}
>
  <h2 id="edit-title">Edit “{project.title}”</h2>
  <form onsubmit={save}>
    <label>
      Title
      <input type="text" bind:value={title} required autocomplete="off" />
    </label>
    <label>
      Artist
      <input type="text" bind:value={artist} autocomplete="off" placeholder="Optional" />
    </label>
    <label>
      Folder
      <input
        type="text"
        bind:value={folder}
        list="song-folders"
        autocomplete="off"
        placeholder="None"
      />
    </label>
    <datalist id="song-folders">
      {#each folders as name (name)}
        <option value={name}></option>
      {/each}
    </datalist>
    <p class="muted small">Type a new folder name to make one; leave it empty for none.</p>
    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}
    <div class="actions">
      <button type="button" disabled={busy} onclick={() => onclose(null)}>Cancel</button>
      <button type="submit" class="primary" disabled={busy || !title.trim()}>Save</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(460px, 92vw);
    background: var(--card);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 1.5rem;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.6);
  }
  h2 {
    margin: 0 0 1rem;
  }
  form {
    display: grid;
    gap: 0.75rem;
  }
  label {
    display: grid;
    gap: 0.25rem;
    color: var(--muted);
  }
  input {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0.5rem 0.75rem;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.875rem;
  }
  .error {
    color: #ff6b6b;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
