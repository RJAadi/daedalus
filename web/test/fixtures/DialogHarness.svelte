<script lang="ts">
  import Dialog from '../../src/ui/Dialog.svelte';

  let { open = true, onclose }: { open?: boolean; onclose: () => void } = $props();
</script>

{#if open}
  <Dialog labelledby="harness-title" reduced {onclose}>
    <h2 id="harness-title">Harness</h2>
    <button type="button">First</button>
    <button type="button" data-autofocus>Second</button>
    <button type="button">Third</button>
  </Dialog>
{/if}
