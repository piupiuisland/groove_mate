<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { applyUpdate, canReloadNow, updateState } from '../pwa/register';

  let blocked = $state(false);

  function reload() {
    blocked = !applyUpdate();
  }
</script>

{#if $updateState !== 'none'}
  <div class="banner" role="status" data-testid="update-banner">
    <span>
      {#if blocked && !canReloadNow()}
        Update ready. Stop playback to reload.
      {:else}
        A new version of Groove Mate is available.
      {/if}
    </span>
    <button class="primary" onclick={reload} disabled={$updateState === 'applying'}>Reload</button>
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
