<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { applyUpdate, reloadAllowed, updateState } from '../pwa/register';
</script>

{#if $updateState !== 'none'}
  <div class="banner" role="status" data-testid="update-banner">
    <span>
      {#if $reloadAllowed}
        A new version of Groove Mate is available.
      {:else}
        A new version is ready. Stop playback to reload.
      {/if}
    </span>
    <button
      class="primary"
      onclick={() => applyUpdate()}
      disabled={!$reloadAllowed || $updateState === 'applying'}
    >
      Reload
    </button>
  </div>
{/if}

<style>
  .banner {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 1rem;
    padding: 0.5rem 1rem;
    background: var(--card);
    border-bottom: 1px solid var(--accent);
  }
</style>
