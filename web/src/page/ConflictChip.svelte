<!--
  The head of a conflict copy: a box holding text typed here whose save went
  stale (the box had changed elsewhere), placed just right of the box that
  shows the server's text, or whose box was deleted elsewhere (it takes that
  box's place). The chip says when the text was typed here; Keep
  this copy makes it an ordinary box (the mark goes), Delete copy deletes it
  (with Undo in the snackbar).
-->
<script lang="ts">
  import { formatClock } from '../lib/dates.ts';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  interface Props {
    /** When the text was typed here (an ISO instant; when the copy was made, where that isn't known). */
    at: string;
    onkeep: () => void;
    ondelete: () => void;
  }

  let { at, onkeep, ondelete }: Props = $props();

  const time = $derived(formatClock(at));
</script>

<div class="conflict" role="group" aria-label="Conflicting copy">
  <p class="conflict-chip">
    <Icon name="difference" size={16} /><span>Conflicting copy · edited here at <span class="tnum">{time}</span></span>
  </p>
  <div class="conflict-actions">
    <Button variant="tonal" small onclick={onkeep}>Keep this copy</Button>
    <Button variant="danger" small onclick={ondelete}>Delete copy</Button>
  </div>
</div>

<style>
  .conflict {
    display: grid;
    justify-items: start;
    gap: 8px;
    margin-bottom: 12px;
    cursor: auto;
    user-select: none;
  }

  /* One line in a box of its own width; it wraps (the time kept whole) in a narrower set width */
  .conflict-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    margin: 0;
    padding: 6px 12px 6px 8px;
    border-radius: var(--shape-sm);
    background: var(--warn-bg);
    color: var(--warn-fg);
    font: 500 12px/16px var(--font-ui);
  }

  .conflict-chip .tnum {
    white-space: nowrap;
  }

  .conflict-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
</style>
