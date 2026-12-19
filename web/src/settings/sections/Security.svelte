<!--
  Settings → Security: set, change or remove the passcode, how long a sign-in
  lasts, and sign out everywhere. Setting or changing the passcode signs every
  other browser out and keeps this one signed in; removing it opens Daedalus
  to anyone who can reach it, and signing out everywhere includes this
  browser, so both ask first. When the server listens beyond this machine
  (HOST is not a loopback address) and no passcode is set, the section says so
  first: the server can't see where a container's port is published, so it
  says what follows if other devices can reach it.
-->
<script lang="ts">
  import { SESSION_DAYS } from '@daedalus/shared';
  import { api, ApiError } from '../../lib/api.ts';
  import { session, SIGNED_OUT_ALL } from '../../lib/session.svelte.ts';
  import { app } from '../../lib/state.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Icon from '../../ui/Icon.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import TextField from '../../ui/TextField.svelte';
  import { confirm } from '../../ui/confirm.svelte.ts';
  import { snackbar } from '../../ui/snackbar.svelte.ts';
  import { saveSettings, withCurrent } from '../save.ts';

  const MIN_LENGTH = 4;
  const MAX_LENGTH = 128;
  const SESSION_STEPS = [7, 30, 90];

  const hasPasscode = $derived(app.auth.required);
  const exposed = $derived(app.auth.exposedWithoutPasscode && !app.auth.required);

  let current = $state('');
  let next = $state('');
  let again = $state('');
  let busy = $state(false);
  let currentError = $state<string | null>(null);
  /** Bumped to empty the fields after a change. */
  let round = $state(0);

  const nextError = $derived(
    next && next.length < MIN_LENGTH ? `At least ${MIN_LENGTH} characters` : next.length > MAX_LENGTH ? `At most ${MAX_LENGTH} characters` : null
  );
  const againError = $derived(again && next !== again ? 'Doesn’t match' : null);
  const ready = $derived(!busy && !!next && !nextError && next === again && (!hasPasscode || !!current));

  const sessionDays = $derived(app.settings.security.sessionDays);

  function clear() {
    current = next = again = '';
    currentError = null;
    round++;
  }

  function refused(error: unknown, what: string): void {
    if (error instanceof ApiError && error.code === 'invalid_current') currentError = 'That isn’t the current passcode';
    else if (error instanceof ApiError && error.code === 'current_required') currentError = 'Type the current passcode';
    else snackbar.show({ text: `Couldn’t ${what}. Try again.` });
  }

  async function setPasscode() {
    if (!ready) return;
    busy = true;
    const had = hasPasscode;
    try {
      // Every stream ends, this tab's too; it comes back with the new cookie
      await session.renewing(() => api.security.setPasscode({ ...(had ? { current } : {}), next }));
      app.auth = { required: true, exposedWithoutPasscode: false };
      clear();
      snackbar.show({ text: had ? 'Passcode changed. Other browsers have to sign in again.' : 'Passcode set. Other browsers have to sign in.' });
    } catch (error) {
      refused(error, 'change the passcode');
    } finally {
      busy = false;
    }
  }

  async function removePasscode() {
    if (!current) {
      currentError = 'Type the current passcode';
      return;
    }
    const ok = await confirm({
      title: 'Remove the passcode?',
      message: 'Anyone who can reach Daedalus can then open it and change anything, with no sign-in.',
      confirmLabel: 'Remove passcode',
      danger: true,
    });
    if (!ok) return;
    busy = true;
    try {
      await session.renewing(() => api.security.removePasscode({ current }));
      clear();
      app.auth = { ...app.auth, required: false };
      // Whether it is now reachable without a passcode: the server says, in a new bootstrap
      app.resync();
      snackbar.show({ text: 'Passcode removed' });
    } catch (error) {
      refused(error, 'remove the passcode');
    } finally {
      busy = false;
    }
  }

  async function signOutEverywhere() {
    const ok = await confirm({
      title: 'Sign out everywhere?',
      message: 'Every browser signed in to Daedalus, this one too, needs the passcode again.',
      confirmLabel: 'Sign out everywhere',
      danger: true,
    });
    if (!ok) return;
    busy = true;
    try {
      await session.because(SIGNED_OUT_ALL, () => api.security.signOutAll());
      session.end(SIGNED_OUT_ALL);
    } catch {
      if (!session.signedOut) snackbar.show({ text: 'Couldn’t sign out everywhere. Try again.' });
    } finally {
      busy = false;
    }
  }
</script>

<section class="st-section" aria-labelledby="st-h-security">
  <h2 id="st-h-security">Security</h2>
  <p class="st-intro">
    {hasPasscode
      ? 'A passcode keeps this instance private: every browser signs in with it.'
      : 'No passcode is set: anyone who can reach Daedalus can open it.'}
  </p>

  {#if exposed}
    <div class="sc-warn" role="note">
      <Icon name="warning" size={20} />
      <p>
        Daedalus listens beyond this machine and has no passcode. If other devices can reach its port, anyone on your
        network can open it and change anything. Set a passcode below, or make the port reachable from this machine only.
      </p>
    </div>
  {/if}

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap">{hasPasscode ? 'Change the passcode' : 'Set a passcode'}</span>
      <span class="st-hint">
        {MIN_LENGTH} to {MAX_LENGTH} characters. {hasPasscode ? 'Changing it' : 'Setting it'} signs every other browser out; this one
        stays signed in.
      </span>
    </span>
    {#key round}
      <form
        class="sc-form"
        onsubmit={(e) => {
          e.preventDefault();
          void setPasscode();
        }}
      >
        <!-- A hidden name field so password managers file the passcode under Daedalus -->
        <input class="sc-user" type="text" autocomplete="username" value="daedalus" readonly tabindex="-1" aria-hidden="true" />
        {#if hasPasscode}
          <TextField
            label="Current passcode"
            type="password"
            autocomplete="current-password"
            value=""
            error={currentError}
            oninput={(t) => {
              current = t;
              currentError = null;
            }}
            onsave={() => {}}
          />
        {/if}
        <TextField
          label="New passcode"
          type="password"
          autocomplete="new-password"
          value=""
          maxlength={MAX_LENGTH}
          error={nextError}
          oninput={(t) => (next = t)}
          onsave={() => {}}
        />
        <TextField
          label="New passcode again"
          type="password"
          autocomplete="new-password"
          value=""
          maxlength={MAX_LENGTH}
          error={againError}
          oninput={(t) => (again = t)}
          onsave={() => {}}
        />
        <div class="sc-actions">
          {#if hasPasscode}
            <Button variant="danger" icon="key" disabled={busy} onclick={() => void removePasscode()}>Remove passcode</Button>
          {/if}
          <Button variant="filled" type="submit" disabled={!ready}>{hasPasscode ? 'Change passcode' : 'Set passcode'}</Button>
        </div>
      </form>
    {/key}
  </div>

  <hr class="st-sep" />

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap">Session length</span>
      <span class="st-hint">How long a sign-in lasts. Then the browser asks for the passcode again.</span>
    </span>
    <Segmented
      label="Session length"
      options={withCurrent(SESSION_STEPS, sessionDays)
        .filter((d) => d >= SESSION_DAYS.min && d <= SESSION_DAYS.max)
        .map((d) => ({ value: d, label: `${d} ${d === 1 ? 'day' : 'days'}` }))}
      value={sessionDays}
      onchange={(days) => void saveSettings(app, { security: { sessionDays: days } })}
    />
  </div>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap">Sign out everywhere</span>
      <span class="st-hint">
        {hasPasscode ? 'Ends every session, this one included.' : 'Only with a passcode set: without one, nobody signs in.'}
      </span>
    </span>
    <Button variant="outlined" icon="logout" disabled={busy || !hasPasscode} onclick={() => void signOutEverywhere()}>Sign out everywhere</Button>
  </div>
</section>

<style>
  .sc-warn {
    display: flex;
    gap: 12px;
    max-width: 640px;
    margin: -8px 0 28px;
    padding: 12px 16px;
    border-radius: var(--shape-md);
    background: var(--warn-bg);
    color: var(--warn-fg);
  }

  .sc-warn p {
    margin: 0;
    font: 500 14px/20px var(--font-ui);
  }

  .sc-warn :global(.i) {
    flex: none;
  }

  .sc-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
    max-width: 420px;
  }

  .sc-user {
    display: none;
  }

  .sc-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
