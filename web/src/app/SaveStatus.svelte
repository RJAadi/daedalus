<!--
  The top bar's quiet save status: Saved, Saving… while changes are on their
  way to the server (the icon turns), or Offline while the server can't be
  reached (changes wait and go when it is back: in this browser, or only in
  this tab when the browser can't keep them), or Not saved while the server
  refuses a box (too large, or not a document it takes: the box says which).
  A polite status, so a screen reader hears it change; the tooltip says what
  it means.
-->
<script lang="ts">
  import type { SaveState } from '../sync/saver.svelte.ts';
  import Icon from '../ui/Icon.svelte';

  let { status, persistent }: { status: SaveState; persistent: boolean } = $props();

  const SHOWN = {
    saved: { icon: 'cloud_done', text: 'Saved', tip: 'All changes are saved on the server' },
    saving: { icon: 'sync', text: 'Saving…', tip: 'Saving your changes to the server' },
    offline: { icon: 'cloud_off', text: 'Offline', tip: 'Can’t reach the server: changes are kept in this browser and sent when it’s back' },
    unsaved: { icon: 'cloud_alert', text: 'Not saved', tip: 'A box couldn’t be saved. Open it to see why.' },
  } as const;
  const OFFLINE_THIS_TAB = 'Can’t reach the server: changes are sent when it’s back, as long as this tab stays open';
  const shown = $derived(SHOWN[status]);
  const tip = $derived(status === 'offline' && !persistent ? OFFLINE_THIS_TAB : shown.tip);
</script>

<span class="save-status" data-state={status} role="status" data-tip={tip}>
  <Icon name={shown.icon} size={18} />
  <span>{shown.text}</span>
</span>

<style>
  .save-status {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    margin-right: 4px;
    border-radius: var(--shape-full);
    font: 500 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    white-space: nowrap;
  }

  .save-status[data-state='saving'] :global(.i) {
    animation: spin 1s linear infinite;
  }

  .save-status[data-state='offline'] {
    color: var(--md-sys-color-on-surface-variant);
  }

  .save-status[data-state='unsaved'] {
    color: var(--warn-fg);
  }
</style>
