<!--
  The app: Login while a passcode is set and this browser isn't signed in,
  else the shell — the top bar, and below it the notebooks drawer, the
  sections and pages panel and the page sheet — kept live by the event stream
  (lib/live.ts: the stream opens first, and every open bootstraps).

  The navigation (nav/NavColumns.svelte) shows full, as a rail, or hidden;
  hidden, the sheet bar says where the page is (notebook › section).

  The address says what is open (/n/:notebook/s/:section/p/:page). It is
  resolved against the tree whenever either changes: an address that is out
  of date (a page gone to Trash, another browser's link) is corrected in
  place, and a section opens at the page last opened there. The open page
  put in Trash elsewhere stays open (with its banner) until another opens.
  /trash shows the Trash view in the sheet, with the drawer beside it.

  The sheet bar ends in the page menu (Page options): Find on page, Move to…,
  Change date and time, and Delete page, the same actions as the page list's
  row menu and the date under the title, so they are there with the
  navigation hidden too. Find on page opens in this row, in the insert
  tools' place. With no page to show, the sheet says what is empty
  ("Networking has no pages yet") and offers its first page, section or
  notebook.

  Settings (the top bar's button) is a modal sheet, loaded the first time it
  is needed; it opens at the section it was left on.

  Box, title and date writes go through the saver (sync/saver.svelte.ts): it
  hears every server event, sends again what waits when the stream is back,
  and gets what an earlier visit left in the pending store before the shell
  shows. Leaving with changes that can't outlive the tab asks first.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { Id, Page } from '@daedalus/shared';
  import { api, ApiError } from '../lib/api.ts';
  import { installShortcuts, keyShortcuts, shortcutLabel } from '../lib/keyboard.ts';
  import { getPrefs, setPrefs, type NavMode, type NavWidths } from '../lib/prefs.ts';
  import { formatRoute, router, type Route } from '../lib/router.svelte.ts';
  import { SIGNED_OUT_ALL, session } from '../lib/session.svelte.ts';
  import { goLive } from '../lib/live.ts';
  import { app, type Current } from '../lib/state.svelte.ts';
  import { motion } from '../motion/motion.svelte.ts';
  import { saveState, saver, warnOnLeave } from '../sync/saver.svelte.ts';
  import { createPage } from '../nav/actions.ts';
  import NavColumns from '../nav/NavColumns.svelte';
  import InsertBar from '../page/InsertBar.svelte';
  import PageView from '../page/PageView.svelte';
  import SearchOverlay from '../search/SearchOverlay.svelte';
  import type { SectionId } from '../settings/sections.ts';
  import type SettingsSheetType from '../settings/SettingsSheet.svelte';
  import TrashView from '../trash/TrashView.svelte';
  import { trash } from '../trash/trash.svelte.ts';
  import { followAppearance } from '../theme/live.svelte.ts';
  import Button from '../ui/Button.svelte';
  import ConfirmHost from '../ui/ConfirmHost.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';
  import Snackbar from '../ui/Snackbar.svelte';
  import Tooltip from '../ui/Tooltip.svelte';
  import { confirm, confirms } from '../ui/confirm.svelte.ts';
  import { snackbar } from '../ui/snackbar.svelte.ts';
  import Login from './Login.svelte';
  import TopBar from './TopBar.svelte';

  /** Live: the stream and the shortcuts, until sign-out. */
  let live = $state<{ stop: () => void } | null>(null);
  /** The stream dropped or was refused since it was opened here. */
  let dropped = $state(false);

  const prefs = $state(getPrefs());
  const reduced = $derived(motion.reduced);
  let nav = $state<NavColumns>();
  let view = $state<PageView>();
  /** The page is scrolled down: the sheet bar shows its lower edge. */
  let scrolled = $state(false);
  /** Search is open (Ctrl+E, or the top bar's search bar). */
  let searching = $state(false);
  /** Settings: open, its section, the sheet once loaded, and the button focus goes back to. */
  let settingsOpen = $state(false);
  let settingsSection = $state<SectionId>('appearance');
  let SettingsSheet = $state<typeof SettingsSheetType | null>(null);
  let settingsButton = $state<HTMLButtonElement>();
  const trashView = $derived(router.route.name === 'trash');

  /**
   * Settings loads on first use. A load that fails says so and offers Reload: the browser keeps a module that
   * failed to load as failed for the rest of the page's life, so only a reload fetches it again. Nothing is
   * remembered here, so a browser that does fetch it again opens it on the next press.
   */
  async function openSettings() {
    try {
      SettingsSheet ??= (await import('../settings/SettingsSheet.svelte')).default;
    } catch {
      snackbar.show({ text: 'Couldn’t open Settings. Reload the page to try again.', action: { label: 'Reload', run: () => location.reload() } });
      return;
    }
    settingsOpen = true;
  }

  onMount(async () => {
    void saver.restore();
    // With a passcode set and no session here, Login first (the one route that never refuses)
    const status = await api.auth.status().catch(() => null);
    if (status?.required && !status.authenticated) session.end('');
    else start();
  });

  /** What went wrong with a load: the cause in words, and the server's code (when it answered) for a line of its own. */
  function loadFailure(error: unknown): { cause: string; code: string | null } {
    if (error instanceof ApiError) return { cause: 'The server answered with an error.', code: `Error ${error.status} · ${error.code}` };
    return { cause: 'Can’t reach the server.', code: null };
  }

  /** Skip to page: focus on the open page's title, else on the sheet itself. */
  function skipToPage(e: MouseEvent) {
    e.preventDefault();
    const title = document.querySelector<HTMLElement>('main.sheet .page-title');
    (title ?? document.querySelector<HTMLElement>('main.sheet'))?.focus();
  }

  /** Go live: the stream opens, and its first open loads the tree. */
  function start() {
    if (session.signedOut || live) return;
    dropped = false;
    const disconnect = goLive(app, {
      onDrop: () => {
        dropped = true;
        // The stream can't say why it was refused: ask whether this browser is still signed in
        void session.check();
      },
      onWake: () => saver.wake(),
    });
    const stopShortcuts = installShortcuts({
      search: () => {
        searching = true;
      },
      // Find on the open page; with none open, the browser's own find
      find: () => {
        if (!view) return false;
        view.openFind();
        return true;
      },
      newPage: () => nav?.newPage(),
      nestPage: () => nav?.nest(),
      unnestPage: () => nav?.unnest(),
      toggleNav: toggleHidden,
    });
    const stopTrash = trash.follow(app);
    live = {
      stop: () => {
        disconnect();
        stopShortcuts();
        stopTrash();
      },
    };
  }

  /** Leave for Login: stop the stream and the rest, forget the tree; a question still open is answered Cancel. */
  function stopLive() {
    live?.stop();
    live = null;
    app.unload();
    trash.clear();
    settingsOpen = false;
    confirms.current?.answer(false);
  }

  /** The first load failed: try again now (the stream and the retries keep trying anyway). */
  function retry() {
    if (app.connected) app.resync();
    else {
      stopLive();
      start();
    }
  }

  // Why nothing has loaded yet, once something has gone wrong: shown with Retry
  const loadError = $derived(
    app.booted ? null : app.syncError ? loadFailure(app.syncError) : dropped && !app.connected ? loadFailure(null) : null
  );

  // The settings' look (theme, mode, motion), once the server's settings are in; until then the theme this browser used last
  $effect(() => {
    if (live && app.booted) return untrack(() => followAppearance(app));
  });

  $effect(() => {
    if (session.signedOut && live) untrack(stopLive);
  });

  onDestroy(stopLive);

  // ---- Saving ----

  saver.attach({ accept: (page) => app.accept('page', page) });
  onDestroy(app.onEvent((event) => saver.hear(event)));

  $effect(() => {
    const online = app.online;
    untrack(() => saver.setLink(online));
  });

  const status = $derived(saveState(saver.status, { online: app.online, saving: app.saving }));

  /** Closing or reloading with changes only this tab holds: the browser asks first. */
  function beforeUnload(e: BeforeUnloadEvent) {
    if (!warnOnLeave(saver)) return;
    e.preventDefault();
    e.returnValue = '';
  }

  /** The tab hidden or going: what waits to be kept in this browser is handed to the store now, and what waits for a typing pause goes to the server. */
  function tabHidden() {
    if (document.visibilityState !== 'hidden') return;
    saver.keepNow();
    void saver.flush();
  }

  onMount(() => {
    const flush = () => {
      saver.keepNow();
      void saver.flush();
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', tabHidden);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', tabHidden);
    };
  });

  function signedIn() {
    session.begin();
    start();
  }

  async function signOut() {
    try {
      await session.signOut();
    } catch {
      snackbar.show({ text: 'Couldn’t sign out. Try again.' });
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
    try {
      await session.because(SIGNED_OUT_ALL, () => api.security.signOutAll());
      session.end(SIGNED_OUT_ALL);
    } catch {
      if (!session.signedOut) snackbar.show({ text: 'Couldn’t sign out everywhere. Try again.' });
    }
  }

  // ---- What is open, from the address ----

  function routeOf(current: Current): Route {
    const { notebookId, sectionId, pageId } = current;
    if (notebookId && sectionId && pageId) return { name: 'page', notebookId, sectionId, pageId };
    if (notebookId && sectionId) return { name: 'section', notebookId, sectionId };
    if (notebookId) return { name: 'notebook', notebookId };
    return { name: 'home' };
  }

  $effect(() => {
    if (!live || !app.booted) return;
    const route = router.route;
    const next = app.resolve(route, untrack(() => prefs.lastPageBySection));
    untrack(() => {
      const now = app.current;
      if (now.notebookId !== next.notebookId || now.sectionId !== next.sectionId || now.pageId !== next.pageId) app.current = next;
      if (app.openTrashed && app.openTrashed.id !== next.pageId) app.dropTrashed();
      const want = route.name === 'trash' ? route : routeOf(next);
      if (formatRoute(want) !== formatRoute(route)) router.go(want, { replace: true });
      if (next.sectionId && next.pageId) remember(next.sectionId, next.pageId);
    });
  });

  function remember(sectionId: Id, pageId: Id) {
    if (prefs.lastPageBySection[sectionId] === pageId) return;
    prefs.lastPageBySection[sectionId] = pageId;
    setPrefs({ lastPageBySection: $state.snapshot(prefs.lastPageBySection) });
  }

  const page = $derived.by(() => {
    const id = app.current.pageId;
    if (!id) return null;
    return app.pages.get(id) ?? (app.openTrashed?.id === id ? app.openTrashed : null);
  });

  $effect(() => {
    document.title = page ? `${(saver.titleOf(page.id) ?? page.title) || 'Untitled page'} · Daedalus` : 'Daedalus';
  });

  // ---- The navigation: drawer, rail or hidden ----

  /** Set the mode; hiding keeps the mode it was in (prefs `navBefore`), so it comes back so, a reload later too. */
  function setNavMode(mode: NavMode) {
    const was = prefs.navMode;
    if (mode === 'hidden' && was !== 'hidden') prefs.navBefore = was;
    prefs.navMode = mode;
    setPrefs({ navMode: mode, navBefore: prefs.navBefore });
  }

  /** The menu button: the drawer collapses to a rail and opens again; hidden navigation comes back as it was. */
  function toggleRail() {
    setNavMode(prefs.navMode === 'full' ? 'rail' : prefs.navMode === 'rail' ? 'full' : prefs.navBefore);
  }

  /** Ctrl+\ and the sheet bar's button: hide the navigation, or show it again as it was. */
  function toggleHidden() {
    setNavMode(prefs.navMode === 'hidden' ? prefs.navBefore : 'hidden');
  }

  function resize(key: keyof NavWidths, width: number, save: boolean) {
    prefs.navWidths[key] = width;
    if (save) setPrefs({ navWidths: $state.snapshot(prefs.navWidths) });
  }

  function collapse(ids: Id[]) {
    prefs.collapsedPages = ids;
    setPrefs({ collapsedPages: [...ids] });
  }

  const crumbs = $derived.by(() => {
    const nb = app.current.notebookId ? app.notebooks.get(app.current.notebookId) : undefined;
    const section = app.current.sectionId ? app.sections.get(app.current.sectionId) : undefined;
    return [nb, section].filter((x) => !!x).map((x) => ({ id: x.id, name: x.name, color: x.color }));
  });

  // The columns' widths, for the shell and the top bar's start alike
  $effect(() => {
    const root = document.documentElement.style;
    root.setProperty('--nb-w', `${prefs.navWidths.notebooks}px`);
    root.setProperty('--sec-w', `${prefs.navWidths.sections}px`);
    root.setProperty('--pg-w', `${prefs.navWidths.pages}px`);
  });

  const hidden = $derived(prefs.navMode === 'hidden');
  const hideLabel = $derived(hidden ? 'Show navigation' : 'Hide navigation');

  // ---- The page menu (the sheet bar's Page options) ----

  /** The find bar's place in the sheet bar, before Page options (it shows there). */
  let findHost = $state<HTMLElement>();
  let pageMenuOpen = $state(false);
  let pageMenuButton = $state<HTMLButtonElement>();
  /** Its entries, from the page as it is now: trashed elsewhere while it is open, Move and Delete wait. */
  const pageMenu = $derived(pageMenuOpen && page ? pageMenuOf(page) : null);
  const pageId = $derived(page?.id ?? null);
  // Another page, or none (emptied from Trash elsewhere): the menu closes, and the next page doesn't bring it back
  $effect(() => {
    void pageId;
    untrack(() => (pageMenuOpen = false));
  });

  /** The open page's actions; Move and Delete wait while it is in Trash (its banner offers Restore). */
  function pageMenuOf(open: Page): MenuEntry[] {
    const trashed = !!open.deletedAt;
    return [
      { kind: 'item', label: 'Find on page', icon: 'search', hint: shortcutLabel('find'), onselect: () => view?.openFind() },
      { kind: 'item', label: 'Move to…', icon: 'folder_open', disabled: trashed, onselect: () => nav?.movePage(open) },
      { kind: 'item', label: 'Change date and time', icon: 'history', onselect: () => view?.changeDate(pageMenuButton) },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete page', icon: 'delete', danger: true, disabled: trashed, onselect: () => nav?.deletePage(open) },
    ];
  }

  // ---- Nothing to show: what is empty, and its first page, section or notebook ----

  /** The navigation shown again (as it was) when it is hidden, so a new name can be typed in its list. */
  function showNav() {
    if (hidden) toggleHidden();
  }

  const empty = $derived.by(() => {
    const { notebookId, sectionId } = app.current;
    const section = sectionId ? app.sections.get(sectionId) : undefined;
    if (section) return { text: `${section.name} has no pages yet`, label: 'New page', create: () => void createPage(section.id) };
    const nb = notebookId ? app.notebooks.get(notebookId) : undefined;
    if (nb) {
      return {
        text: `${nb.name} has no sections yet`,
        label: 'New section',
        create: () => {
          showNav();
          nav?.newSection();
        },
      };
    }
    return {
      text: 'No notebooks yet',
      label: 'New notebook',
      create: () => {
        showNav();
        nav?.newNotebook();
      },
    };
  });
</script>

{#if session.signedOut}
  <Login note={session.note || null} onsignedin={signedIn} />
{:else if live && app.booted && saver.restored}
  <!-- The first stop: past the top bar and the navigation, to the page (its title, else the sheet) -->
  <a class="skip" href="#sheet" onclick={skipToPage}>Skip to page</a>
  <TopBar
    navMode={prefs.navMode}
    {status}
    persistent={saver.persistent}
    passcode={app.auth.required}
    ontogglerail={toggleRail}
    onhome={() => router.go({ name: 'home' })}
    {searching}
    onsearch={() => (searching = true)}
    onsettings={() => void openSettings()}
    bind:settingsEl={settingsButton}
    onsignout={() => void signOut()}
    onsignouteverywhere={() => void signOutEverywhere()}
  />

  <div class="shell" data-nav={prefs.navMode} data-view={trashView ? 'trash' : undefined} data-live={app.online || undefined}>
    <NavColumns
      bind:this={nav}
      mode={prefs.navMode}
      widths={prefs.navWidths}
      collapsed={prefs.collapsedPages}
      oncollapse={collapse}
      onresize={resize}
      onexpand={() => setNavMode('full')}
      trashCount={trash.count}
      trashOpen={trashView}
      ontrash={() => router.go({ name: 'trash' })}
    />

    <main class="sheet" id="sheet" tabindex="-1">
      {#if trashView}
        <TrashView />
      {:else}
        <div class="sheet-bar" class:is-scrolled={scrolled && !!page}>
          <IconButton
            size="sm"
            icon={hidden ? 'left_panel_open' : 'left_panel_close'}
            iconSize={20}
            ariaLabel={hideLabel}
            tip={hideLabel}
            tipHint={shortcutLabel('toggleNav')}
            keyshortcuts={keyShortcuts('toggleNav')}
            onclick={toggleHidden}
          />
          {#if hidden && crumbs.length}
            <nav class="crumbs" aria-label="Location">
              <span id="crumbs-do" hidden>Show navigation</span>
              {#each crumbs as crumb, i (crumb.id)}
                {#if i}<span class="cr-sep" aria-hidden="true">›</span>{/if}
                <button type="button" class="sl" data-tone={crumb.color} aria-describedby="crumbs-do" onclick={toggleHidden}>
                  <span class="cr-dot" aria-hidden="true"></span>{crumb.name}
                </button>
              {/each}
            </nav>
          {/if}
          <span class="spacer"></span>
          {#if page}
            <InsertBar oninsert={(kind) => view?.insert(kind)} />
            <span class="find-host" bind:this={findHost}></span>
            <IconButton
              size="sm"
              icon="more_vert"
              iconSize={20}
              ariaLabel="Page options"
              tip="Page options"
              ariaHaspopup="menu"
              ariaExpanded={!!pageMenu}
              bind:el={pageMenuButton}
              onclick={() => (pageMenuOpen = !pageMenuOpen)}
            />
          {/if}
        </div>
        {#if page}
          {#key page.id}
            <PageView bind:this={view} {page} {findHost} onscrolled={(s) => (scrolled = s)} />
          {/key}
        {:else}
          <div class="sheet-empty">
            <p>{empty.text}</p>
            <Button variant="tonal" icon="add" onclick={empty.create}>{empty.label}</Button>
          </div>
        {/if}
      {/if}
    </main>
  </div>

  {#if SettingsSheet}
    <SettingsSheet open={settingsOpen} bind:section={settingsSection} {reduced} returnFocus={settingsButton} onclose={() => (settingsOpen = false)} />
  {/if}

  {#if pageMenu && page}
    <!-- Read through ?. : the menu's props are read once more while it closes, after it is gone here -->
    <Menu anchor={pageMenuButton ?? null} entries={pageMenu ?? []} label="Page options" onclose={() => (pageMenuOpen = false)} />
  {/if}

  {#if searching}
    <SearchOverlay canFind={!!page} onclose={() => (searching = false)} onfind={(query, back) => view?.openFind({ query, returnTo: back })} />
  {/if}
{:else if loadError}
  <div class="loading">
    <div class="load-failed" role="alert">
      <p class="lf-title">Couldn’t load Daedalus</p>
      <p>{loadError.cause}</p>
      {#if loadError.code}<p class="lf-code">{loadError.code}</p>{/if}
      <Button variant="filled" onclick={retry}>Retry</Button>
    </div>
  </div>
{:else}
  <div class="loading" aria-busy="true"></div>
{/if}

<ConfirmHost />
<Snackbar />
<Tooltip />

<style>
  /* ---- The shell: three tracks under the top bar; only their widths move ---- */
  .shell {
    --nb-cur: var(--nb-w);
    --lists-cur: calc(var(--sec-w) + var(--pg-w) + 8px);
    display: grid;
    grid-template-columns: var(--nb-cur) var(--lists-cur) minmax(0, 1fr);
    min-height: 0;
    transition: grid-template-columns var(--dur-long1) var(--ease-emphasized);
  }

  .shell[data-nav='rail'] {
    --nb-cur: var(--rail-w);
  }

  /* Hidden: only the 8 px gutter left of the sheet */
  .shell[data-nav='hidden'] {
    --nb-cur: 8px;
    --lists-cur: 0px;
  }

  /* The Trash view: the sheet takes the lists' place beside the drawer */
  .shell[data-view='trash'] {
    --lists-cur: 0px;
  }

  .shell[data-view='trash'] :global(.lists) {
    visibility: hidden;
  }

  /* Resizing a column: the tracks follow the pointer at once */
  :global(html.is-resizing) .shell {
    transition: none;
  }

  /* The page: one white sheet */
  .sheet {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    margin: 0 8px 8px 0;
    overflow: hidden;
    border-radius: var(--shape-xl);
    background: var(--sheet);
  }

  .sheet-bar {
    position: relative;
    z-index: 3;
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    height: 56px;
    padding: 0 12px 0 8px;
    transition: box-shadow var(--dur-short4) linear;
  }

  .sheet-bar.is-scrolled {
    box-shadow: 0 1px 0 var(--md-sys-color-outline-variant);
  }

  /* Find on page takes the insert tools' place in the row while it is open */
  .sheet:has(:global(.find-bar)) .sheet-bar :global(.insert) {
    display: none;
  }

  .spacer {
    flex: 1 1 auto;
  }

  /* No box of its own: the find bar in it is placed against the sheet bar */
  .find-host {
    display: contents;
  }

  /* Where the page is, while the navigation is hidden */
  .crumbs {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
  }

  .crumbs button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 240px;
    height: 32px;
    padding: 0 8px;
    overflow: hidden;
    border: 0;
    border-radius: var(--shape-sm);
    background-color: transparent;
    font: inherit;
    color: inherit;
    text-overflow: ellipsis;
  }

  .cr-dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--tn);
  }

  .cr-sep {
    color: var(--md-sys-color-on-surface-3);
  }

  /* Nothing to show: one line in the canvas hint's style, where a page's text would start, and its first page,
     section or notebook */
  .sheet-empty {
    display: flex;
    flex: 1 1 auto;
    align-items: flex-start;
    gap: 16px;
    padding: 16px 40px;
  }

  .sheet-empty p {
    margin: 0;
    padding: 8px 0;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  /* ---- Skip to page: out of sight until it has focus, then over the top bar's start ---- */
  .skip {
    position: fixed;
    z-index: 100;
    top: 8px;
    left: 8px;
    display: inline-flex;
    align-items: center;
    height: 40px;
    padding: 0 16px;
    border-radius: var(--shape-full);
    background: var(--md-sys-color-primary);
    color: var(--md-sys-color-on-primary);
    font: 500 14px/20px var(--font-ui);
    text-decoration: none;
    box-shadow: var(--elev-2);
    transform: translateY(calc(-100% - 16px));
  }

  .skip:focus {
    transform: none;
  }

  /* ---- Loading, and a first load that failed ---- */
  .loading {
    grid-row: 1 / -1;
    display: grid;
    place-items: center;
    min-height: 0;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .load-failed {
    display: grid;
    justify-items: center;
    gap: 4px;
    max-width: 40ch;
    text-align: center;
    color: var(--md-sys-color-on-surface);
  }

  .load-failed p {
    margin: 0;
  }

  .lf-title {
    font: 500 22px/28px var(--font-ui);
  }

  .lf-code {
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .load-failed :global(.btn) {
    margin-top: 16px;
  }
</style>
