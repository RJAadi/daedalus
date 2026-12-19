<!--
  Settings → Trash: how long deleted notebooks, sections and pages stay in
  Trash before the daily cleanup deletes them for good, the way to the Trash
  view (the one list, with Restore and Delete forever), and Empty Trash,
  which asks first.
-->
<script lang="ts">
  import { router } from '../../lib/router.svelte.ts';
  import { app } from '../../lib/state.svelte.ts';
  import { count } from '../../lib/words.ts';
  import { emptyTrash, trash } from '../../trash/trash.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import { saveSettings } from '../save.ts';

  interface Props {
    /** The Trash view opens: the sheet closes. */
    onopen?: () => void;
  }

  let { onopen }: Props = $props();

  const DAYS = [7, 14, 30, 60, 90] as const;
  type Days = (typeof DAYS)[number];

  const retention = $derived(app.settings.trash.retentionDays);
  const n = $derived(trash.count);

  function open() {
    router.go({ name: 'trash' });
    onopen?.();
  }
</script>

<section class="st-section" aria-labelledby="st-h-trash">
  <h2 id="st-h-trash">Trash</h2>
  <p class="st-intro">Deleted notebooks, sections and pages wait in Trash, then they are deleted for good.</p>

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap">Keep items for</span>
      <span class="st-hint">Then the daily cleanup deletes them for good.</span>
    </span>
    <Segmented
      label="Keep items for"
      options={DAYS.map((d) => ({ value: d as Days, label: `${d} days` }))}
      value={retention}
      onchange={(retentionDays) => void saveSettings(app, { trash: { retentionDays } })}
    />
  </div>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap">In Trash now</span>
      <span class="st-hint" role="status">{trash.entries === null ? '…' : n ? count(n, 'item') : 'Nothing. Trash is empty.'}</span>
    </span>
    <Button variant="tonal" icon="delete" onclick={open}>Open Trash</Button>
  </div>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap">Empty Trash</span>
      <span class="st-hint">Deletes everything in Trash for good, now. This can’t be undone.</span>
    </span>
    <Button variant="danger" icon="delete_forever" disabled={!n} onclick={() => void emptyTrash(trash)}>Empty Trash</Button>
  </div>
</section>
