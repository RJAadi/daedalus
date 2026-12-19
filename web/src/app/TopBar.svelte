<!--
  The top app bar: the notebooks drawer's collapse button and the brand, the
  search bar (it opens search; Ctrl+E from anywhere), the save status,
  Settings, and the session menu (Sign out, Sign out everywhere) while a
  passcode is set. Its start lines up with the notebooks column below.
-->
<script lang="ts">
  import type { NavMode } from '../lib/prefs.ts';
  import type { SaveState } from '../sync/saver.svelte.ts';
  import { keyShortcuts, shortcutLabel } from '../lib/keyboard.ts';
  import BrandMark from '../ui/BrandMark.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';
  import SaveStatus from './SaveStatus.svelte';

  interface Props {
    navMode: NavMode;
    /** The save status, and whether changes outlive this tab (its tooltip). */
    status: SaveState;
    persistent: boolean;
    /** A passcode is set: the session menu shows. */
    passcode: boolean;
    reduced?: boolean;
    /** The menu button: the notebooks drawer collapses to a rail and opens again (hidden navigation shows). */
    ontogglerail: () => void;
    onhome: () => void;
    /** Search is open (over this bar). */
    searching?: boolean;
    onsearch?: () => void;
    onsettings?: () => void;
    onsignout: () => void;
    onsignouteverywhere: () => void;
    /** The Settings button, for focus to come back to when Settings closes. */
    settingsEl?: HTMLButtonElement;
  }

  let {
    navMode,
    status,
    persistent,
    passcode,
    reduced = false,
    ontogglerail,
    onhome,
    searching = false,
    onsearch,
    onsettings,
    onsignout,
    onsignouteverywhere,
    settingsEl = $bindable(),
  }: Props = $props();

  const railLabel = $derived(navMode === 'full' ? 'Collapse notebooks' : navMode === 'rail' ? 'Expand notebooks' : 'Show navigation');

  let sessionEl = $state<HTMLButtonElement>();
  let sessionOpen = $state(false);
  const sessionEntries: MenuEntry[] = [
    { kind: 'header', text: 'Passcode is on for this instance', caption: true },
    { kind: 'item', label: 'Sign out', icon: 'logout', onselect: () => onsignout() },
    { kind: 'item', label: 'Sign out everywhere', icon: 'devices', onselect: () => onsignouteverywhere() },
  ];
</script>

<header class="topbar">
  <div class="tb-start">
    <IconButton icon="menu" ariaLabel={railLabel} tip={railLabel} onclick={ontogglerail} />
    <a
      class="brand"
      href="/"
      onclick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onhome();
      }}
    >
      <BrandMark size={32} />
      <span class="brand-name">Daedalus</span>
    </a>
  </div>

  <button
    type="button"
    class="search-bar sl"
    aria-label="Search notes"
    aria-haspopup="dialog"
    aria-expanded={searching}
    aria-keyshortcuts={keyShortcuts('search')}
    onclick={() => onsearch?.()}
  >
    <Icon name="search" />
    <span class="sb-ph">Search notes</span>
    <kbd aria-hidden="true">{shortcutLabel('search')}</kbd>
  </button>

  <span class="spacer"></span>

  <SaveStatus {status} {persistent} />

  <IconButton icon="settings" ariaLabel="Settings" tip="Settings" ariaHaspopup="dialog" bind:el={settingsEl} onclick={() => onsettings?.()} />

  {#if passcode}
    <IconButton
      icon="account_circle"
      ariaLabel="Session"
      tip="Session"
      ariaHaspopup="menu"
      ariaExpanded={sessionOpen}
      bind:el={sessionEl}
      onclick={() => (sessionOpen = !sessionOpen)}
    />
  {/if}
</header>

{#if sessionOpen && sessionEl}
  <Menu anchor={sessionEl} entries={sessionEntries} label="Session" {reduced} onclose={() => (sessionOpen = false)} />
{/if}

<style>
  .topbar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 0 8px;
  }

  .tb-start {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    width: var(--nb-w);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    border-radius: var(--shape-sm);
    color: inherit;
    text-decoration: none;
  }

  .brand-name {
    font: 500 22px/28px var(--font-ui);
    white-space: nowrap;
  }

  .search-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    width: min(560px, 40vw);
    height: 48px;
    margin-left: 8px;
    padding: 0 12px 0 16px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: var(--sheet);
    color: var(--md-sys-color-on-surface-variant);
    text-align: left;
  }

  .sb-ph {
    flex: 1;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  kbd {
    display: inline-grid;
    place-items: center;
    height: 24px;
    padding: 0 8px;
    border-radius: var(--shape-sm);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface-3);
  }

  .spacer {
    flex: 1 1 auto;
  }
</style>
