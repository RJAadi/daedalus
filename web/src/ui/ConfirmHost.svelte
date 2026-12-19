<!--
  The confirm dialog for `confirm()` (ui/confirm.svelte.ts), mounted once
  at the app's root. Cancel takes focus, so a stray Enter or Delete can't
  confirm; Escape and the scrim count as Cancel.
-->
<script lang="ts">
  import Button from './Button.svelte';
  import Dialog from './Dialog.svelte';
  import RichText from './RichText.svelte';
  import { confirms } from './confirm.svelte.ts';

  let { reduced = false }: { reduced?: boolean } = $props();
</script>

{#each confirms.current ? [confirms.current] : [] as req (req.id)}
  <Dialog
    role="alertdialog"
    labelledby="confirm-title-{req.id}"
    describedby={[req.message && `confirm-text-${req.id}`, req.note && `confirm-note-${req.id}`].filter(Boolean).join(' ') || undefined}
    width={420}
    {reduced}
    onclose={() => req.answer(false)}
  >
    <h2 id="confirm-title-{req.id}">{req.title}</h2>
    {#if req.message}<p id="confirm-text-{req.id}"><RichText text={req.message} /></p>{/if}
    {#if req.note}<p id="confirm-note-{req.id}" class="confirm-note"><RichText text={req.note} /></p>{/if}
    <div class="confirm-actions">
      <Button variant="text" autofocus onclick={() => req.answer(false)}>{req.cancelLabel ?? 'Cancel'}</Button>
      <Button variant={req.danger ? 'danger' : 'text'} onclick={() => req.answer(true)}>{req.confirmLabel}</Button>
    </div>
  </Dialog>
{/each}

<style>
  h2 {
    margin: 0;
    font: 400 24px/32px var(--font-ui);
  }

  p {
    margin: 16px 0 0;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .confirm-note {
    margin-top: 12px;
    color: var(--md-sys-color-on-surface);
  }

  p :global(b) {
    font-weight: 500;
    color: var(--md-sys-color-on-surface);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 24px;
  }
</style>
