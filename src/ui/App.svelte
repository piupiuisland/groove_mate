<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import Library from './library/Library.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
</script>

<UpdateBanner />
<main>
  <Library />
</main>

<style>
  main {
    max-width: 1100px;
    margin: 0 auto;
    padding: 2rem 1.5rem;
  }
</style>
