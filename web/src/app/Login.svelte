<!--
  Sign in: full page, centred, the app's mark, one passcode field and Sign in.
  Focus starts in the field and Enter signs in. A wrong passcode says so in
  one line; after too many tries the server makes it wait, and the line counts
  that down ("Too many tries. Try again in 4s"), with Sign in off until then.
  `note` is why Login is showing, when the session ended in this tab.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../lib/api.ts';
  import BrandMark from '../ui/BrandMark.svelte';
  import Button from '../ui/Button.svelte';
  import TextField from '../ui/TextField.svelte';

  interface Props {
    note: string | null;
    onsignedin: () => void;
  }

  let { note, onsignedin }: Props = $props();

  let field = $state<HTMLInputElement>();
  let passcode = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);
  /** When the server lets the next try through, after too many. */
  let waitUntil = $state<number | null>(null);
  let now = $state(Date.now());

  const waitS = $derived(waitUntil === null ? 0 : Math.max(0, Math.ceil((waitUntil - now) / 1000)));
  const shown = $derived(waitS > 0 ? `Too many tries. Try again in ${waitS}s` : error);

  $effect(() => {
    if (waitUntil === null) return;
    const timer = setInterval(() => {
      now = Date.now();
      if (waitUntil !== null && now >= waitUntil) waitUntil = null;
    }, 200);
    return () => clearInterval(timer);
  });

  onMount(() => field?.focus());

  async function signIn() {
    if (busy || waitS > 0 || !passcode) return;
    busy = true;
    error = null;
    try {
      await api.auth.login(passcode);
      onsignedin();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'rate_limited') {
        now = Date.now();
        waitUntil = now + (e.body.retryAfterMs ?? 1000);
      } else if (e instanceof ApiError && e.code === 'invalid_passcode') {
        error = 'That passcode isn’t right';
      } else {
        error = 'Couldn’t reach Daedalus. Try again.';
      }
      field?.select();
    } finally {
      busy = false;
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') void signIn();
  }
</script>

<main class="login">
  <!-- Enter in the field signs in: the field keeps the key from submitting the form, so the form hears it as it bubbles -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <form
    class="login-card"
    aria-labelledby="login-title"
    onsubmit={(e) => {
      e.preventDefault();
      void signIn();
    }}
    {onkeydown}
  >
    <span class="login-mark"><BrandMark size={48} /></span>
    <h1 id="login-title">Daedalus</h1>
    {#if note}<p class="login-note" role="status">{note}</p>{/if}
    <TextField
      bind:el={field}
      label="Passcode"
      type="password"
      autocomplete="current-password"
      value={passcode}
      oninput={(text) => {
        passcode = text;
        error = null;
      }}
      onsave={() => {}}
      error={shown}
    />
    <Button variant="filled" type="submit" disabled={busy || waitS > 0 || !passcode}>Sign in</Button>
  </form>
</main>

<style>
  .login {
    grid-row: 1 / -1;
    display: grid;
    place-items: center;
    min-height: 0;
    padding: 24px;
  }

  .login-card {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 20px;
    width: min(380px, 100%);
    padding: 36px 32px 32px;
    border-radius: var(--shape-xl);
    background: var(--sheet);
    --tf-bg: var(--sheet);
  }

  .login-mark {
    align-self: center;
  }

  h1 {
    margin: -8px 0 0;
    font: 500 24px/32px var(--font-ui);
    text-align: center;
    color: var(--md-sys-color-on-surface);
  }

  .login-note {
    margin: 0;
    padding: 12px 16px;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-surface-container);
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .login-card :global(.btn) {
    align-self: flex-end;
  }
</style>
