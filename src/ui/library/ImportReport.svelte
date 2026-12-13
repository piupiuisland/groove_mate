<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { summarize, type ImportPlan } from '../../core/bundle/import';

  interface Props {
    plan: ImportPlan;
    busy: boolean;
    error: string | null;
    onconfirm: () => void;
    oncancel: () => void;
  }
  let { plan, busy, error, onconfirm, oncancel }: Props = $props();

  const summary = $derived(summarize(plan));
  let dialog: HTMLDialogElement;

  $effect(() => {
    dialog.showModal();
  });

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="import-title"
  oncancel={(e) => {
    // Esc while importing: the import finishes anyway, so don't pretend it was cancelled.
    if (busy) e.preventDefault();
    else oncancel();
  }}
>
  <h2 id="import-title">Import from {plan.source}</h2>
  <p class="summary">
    {plural(summary.imported, 'song')} to import{#if summary.skipped}, {summary.skipped} skipped{/if}.
    {#if summary.errors || summary.warnings}
      {plural(summary.errors, 'error')} and {plural(summary.warnings, 'warning')} below.
    {:else}
      Nothing to report: they import exactly as Groove Studio shows them.
    {/if}
  </p>

  <ul class="items">
    {#each plan.items as item, i (i)}
      <li class:skipped={!item.record}>
        <h3>
          {item.name}
          <span class="tag">
            {item.record ? (item.record.kind === 'song' ? 'song' : 'groove') : 'skipped'}
          </span>
        </h3>
        {#if item.problems.length}
          <ul class="problems">
            {#each item.problems as problem, j (j)}
              <li class={problem.severity}>
                <span class="severity">{problem.severity}</span>
                <span class="where">{problem.where}</span>
                <span class="message">{problem.message}</span>
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>

  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}

  <div class="actions">
    <button onclick={oncancel} disabled={busy}>Cancel</button>
    <button class="primary" onclick={onconfirm} disabled={busy || summary.imported === 0}>
      {summary.imported === 0 ? 'Nothing to import' : `Import ${plural(summary.imported, 'song')}`}
    </button>
  </div>
</dialog>

<style>
  dialog {
    width: min(760px, 92vw);
    max-height: 86vh;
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
    margin: 0 0 0.5rem;
  }
  .summary {
    color: var(--muted);
    margin: 0 0 1rem;
  }
  .items {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .items > li {
    border-top: 1px solid var(--line);
    padding: 0.75rem 0;
  }
  .skipped h3 {
    color: var(--muted);
    text-decoration: line-through;
  }
  h3 {
    margin: 0 0 0.25rem;
    font-size: 1rem;
  }
  .tag {
    font-size: 0.75rem;
    font-weight: normal;
    color: var(--muted);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0 0.4rem;
    margin-left: 0.4rem;
  }
  .problems {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: 0.9rem;
  }
  .problems li {
    display: grid;
    grid-template-columns: 5.5rem 11rem 1fr;
    gap: 0.5rem;
    padding: 0.2rem 0;
  }
  .severity {
    text-transform: uppercase;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .error .severity {
    color: #ff6b6b;
  }
  .warning .severity {
    color: #f5c451;
  }
  .where {
    color: var(--muted);
  }
  p.error {
    color: #ff6b6b;
    margin: 1rem 0 0;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
  }
</style>
