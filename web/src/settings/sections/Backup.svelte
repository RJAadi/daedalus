<!--
  Settings → Backup & restore: the schedule (off, daily or weekly on Mondays,
  at a time of day) and how many backups are kept; "Back up now" and
  "Restore from a file"; and the backups on the server, each to download or
  delete. A restore replaces all data after the server takes a safety backup,
  so it asks first, once this tab's unsaved changes have been sent (it says
  if some couldn't be: they are replaced too); then every open tab drops
  what it hadn't saved and loads the restored data (the server's `reset`),
  this one too, and the sheet closes on it. A file over the server's limit
  (BACKUP_MAX_BYTES, 1 GB) is refused here before anything is asked or sent;
  while one is sent and restored, a status line says so.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { BACKUP_MAX_BYTES, type BackupEntry } from '@daedalus/shared';
  import { api, ApiError } from '../../lib/api.ts';
  import { formatDayTime } from '../../lib/dates.ts';
  import { session } from '../../lib/session.svelte.ts';
  import { saver } from '../../sync/saver.svelte.ts';
  import { app } from '../../lib/state.svelte.ts';
  import { count, sizeWords } from '../../lib/words.ts';
  import Button from '../../ui/Button.svelte';
  import Icon from '../../ui/Icon.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import TextField from '../../ui/TextField.svelte';
  import { confirm } from '../../ui/confirm.svelte.ts';
  import { snackbar } from '../../ui/snackbar.svelte.ts';
  import { saveSettings, timeOfDay, wholeNumber } from '../save.ts';
  import { saveFirst } from '../saveFirst.ts';

  interface Props {
    /** A restore went through: the app is loading the restored data. */
    onrestored?: () => void;
  }

  let { onrestored }: Props = $props();

  const MAX_KEPT = 365;
  /** What Login says when the restored data's settings end this browser's session. */
  const RESTORED_SIGN_IN = 'Backup restored. Sign in again.';

  const backup = $derived(app.settings.backup);

  let list = $state<BackupEntry[] | null>(null);
  let loadFailed = $state(false);
  let busy = $state(false);
  /** The file being sent and restored, for the status line. */
  let restoring = $state<File | null>(null);
  let fileInput = $state<HTMLInputElement>();

  async function load() {
    try {
      list = await api.backups.list();
      loadFailed = false;
    } catch {
      loadFailed = true;
    }
  }

  onMount(() => void load());

  async function backUpNow() {
    busy = true;
    try {
      const made = await api.backups.create();
      snackbar.show({ text: ['Backed up to ', { strong: made.name }] });
      await load();
    } catch {
      snackbar.show({ text: 'Couldn’t back up. Try again.' });
    } finally {
      busy = false;
    }
  }

  async function remove(entry: BackupEntry) {
    const ok = await confirm({
      title: 'Delete this backup?',
      message: [{ strong: entry.name }, ' is deleted from the server for good.'],
      confirmLabel: 'Delete backup',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.backups.remove(entry.name);
      snackbar.show({ text: ['Deleted ', { strong: entry.name }] });
    } catch {
      snackbar.show({ text: 'Couldn’t delete the backup. Try again.' });
    }
    await load();
  }

  const TOO_LARGE = 'That file is over the 1 GB limit. Nothing was changed.';

  /** Why a restore was refused, in words; nothing was changed in any case. */
  function refusal(error: unknown): string {
    if (error instanceof ApiError && error.code === 'invalid_backup') return 'That file isn’t a Daedalus backup, or it is damaged. Nothing was changed.';
    if (error instanceof ApiError && error.status === 413) return TOO_LARGE;
    if (error instanceof ApiError && error.status === 415) return 'A backup is a .zip file. Nothing was changed.';
    return 'Couldn’t restore that backup. Nothing was changed.';
  }

  async function restoreFile(file: File) {
    // The server's limit, said before anything is asked or sent
    if (file.size > BACKUP_MAX_BYTES) {
      snackbar.show({ text: TOO_LARGE });
      return;
    }
    // This tab's changes go first, so the safety backup holds them; what can't be saved is replaced with the rest
    busy = true;
    const unsaved = await saveFirst(saver);
    busy = false;
    const ok = await confirm({
      title: 'Restore from this file?',
      message: ['Restore ', { strong: file.name }, '. It replaces all data in Daedalus; a safety backup of what is here now is taken first.'],
      note: unsaved ? 'Some changes haven’t been saved yet. Restoring replaces them too.' : undefined,
      confirmLabel: 'Restore',
      danger: true,
    });
    if (!ok) return;
    busy = true;
    restoring = file;
    try {
      // The restored settings may end this browser's session: Login then says why
      const { safetyBackup } = await session.because(RESTORED_SIGN_IN, () => api.backups.restore(file));
      snackbar.show({ text: ['Restored. What was here before is in ', { strong: safetyBackup }], timeoutMs: 8000 });
      onrestored?.();
    } catch (error) {
      if (!session.signedOut) snackbar.show({ text: refusal(error) });
    } finally {
      busy = false;
      restoring = null;
    }
  }

  function picked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void restoreFile(file);
  }

  const when = (entry: BackupEntry) => formatDayTime(entry.createdAt);

  const scheduleHint = $derived(
    backup.schedule === 'off'
      ? 'No backups are made on their own.'
      : `${backup.schedule === 'weekly' ? 'Mondays' : 'Every day'} at ${backup.at} server time, keeping the last ${backup.retention}.`
  );
</script>

<section class="st-section" aria-labelledby="st-h-backup">
  <h2 id="st-h-backup">Backup & restore</h2>
  <p class="st-intro">A backup is a zip of every notebook, page, diagram and image. Restoring replaces all data, after a safety backup.</p>

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap">Schedule</span>
      <span class="st-hint">{scheduleHint}</span>
    </span>
    <Segmented
      label="Schedule"
      options={[
        { value: 'off', label: 'Off' },
        { value: 'daily', label: 'Daily' },
        { value: 'weekly', label: 'Weekly' },
      ]}
      value={backup.schedule}
      onchange={(schedule) => void saveSettings(app, { backup: { schedule } })}
    />
    {#if backup.schedule !== 'off'}
      <div class="st-line">
        <div class="st-narrow">
          <TextField
            label="At"
            value={backup.at}
            inputmode="numeric"
            supporting="24-hour time, such as 03:00"
            check={(t) => (timeOfDay(t) ? null : 'A time such as 03:00')}
            onsave={(t) => {
              const at = timeOfDay(t);
              if (at && at !== backup.at) void saveSettings(app, { backup: { at } });
            }}
          />
        </div>
        <div class="st-narrow">
          <TextField
            label="Backups kept"
            type="number"
            inputmode="numeric"
            value={String(backup.retention)}
            check={wholeNumber(1, MAX_KEPT, 'backups')}
            supporting="Older ones are deleted"
            onsave={(t) => {
              const retention = Number(t);
              if (retention !== backup.retention) void saveSettings(app, { backup: { retention } });
            }}
          />
        </div>
      </div>
    {/if}
  </div>

  <div class="st-group">
    <div class="st-line">
      <Button variant="filled" icon="backup" disabled={busy} onclick={() => void backUpNow()}>Back up now</Button>
      <Button variant="outlined" icon="upload" disabled={busy} onclick={() => fileInput?.click()}>Restore from a file</Button>
      <input
        bind:this={fileInput}
        class="bk-file"
        type="file"
        accept=".zip,application/zip"
        aria-label="Backup file to restore"
        onchange={picked}
        tabindex="-1"
      />
    </div>
    <p class="st-hint bk-status" role="status">
      {#if restoring}Restoring from <span class="bk-file-name">{restoring.name}</span> ({sizeWords(restoring.size)})…{/if}
    </p>
  </div>

  <div class="st-group">
    <span class="st-cap" id="bk-list-cap">Backups</span>
    {#if list === null}
      {#if loadFailed}<p class="st-hint err">Couldn’t load the backups.</p>{/if}
    {:else if list.length === 0}
      <p class="st-empty">No backups yet. Back up now, or turn on the schedule.</p>
    {:else}
      <ul class="bk-list" aria-labelledby="bk-list-cap">
        {#each list as entry (entry.name)}
          <li>
            <Icon name="description" size={20} />
            <span class="bk-text">
              <span class="bk-name">{entry.name}</span>
              <span class="bk-meta">{when(entry)} · {sizeWords(entry.size)}</span>
            </span>
            <Button variant="text" icon="download" small href={api.backups.downloadUrl(entry.name)} download={entry.name} ariaLabel="Download {entry.name}">
              Download
            </Button>
            <Button variant="danger" icon="delete" small disabled={busy} ariaLabel="Delete {entry.name}" onclick={() => void remove(entry)}>Delete</Button>
          </li>
        {/each}
      </ul>
      <p class="st-hint">{count(list.length, 'backup')} on the server, in the data directory’s backups folder.</p>
    {/if}
  </div>
</section>

<style>
  .bk-file {
    display: none;
  }

  /* Empty, it takes no room but stays in the tree, so what it says next is read */
  .bk-status:empty {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .bk-file-name {
    font-weight: 500;
    color: var(--md-sys-color-on-surface);
    overflow-wrap: anywhere;
  }

  /* On the sheet's raised surface: primary as it reads there, for Download */
  .bk-list {
    --md-sys-color-primary: var(--primary-raised);
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 640px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .bk-list > li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 56px;
    padding: 4px 0;
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface-variant);
  }

  .bk-list > li:last-child {
    border-bottom: 0;
  }

  .bk-text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-width: 0;
    margin-left: 8px;
  }

  .bk-name {
    overflow: hidden;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  .bk-meta {
    font: 400 13px/18px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    font-variant-numeric: tabular-nums;
  }
</style>
