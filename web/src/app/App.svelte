<!--
  The app: Login while a passcode is set and this browser isn't signed in,
  else the shell — the top bar, and below it the notebooks drawer, the
  sections and pages panel and the page sheet — kept live by the event stream
  (lib/live.ts: the stream opens first, and every open bootstraps).

  The address says what is open (/n/:notebook/s/:section/p/:page). It is
  resolved against the tree whenever either changes: an address that is out
  of date (a page gone to Trash, another browser's link) is corrected in
  place, and a section opens at the page last opened there.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { Id } from '@daedalus/shared';
  import { api, ApiError } from '../lib/api.ts';
  import { formatPageDate } from '../lib/dates.ts';
  import { installShortcuts, keyShortcuts, shortcutLabel } from '../lib/keyboard.ts';
  import { getPrefs, setPrefs, type NavMode } from '../lib/prefs.ts';
  import { formatRoute, router, type Route } from '../lib/router.svelte.ts';
  import { SIGNED_OUT_ALL, session } from '../lib/session.svelte.ts';
  import { goLive } from '../lib/live.ts';
  import { app, type Current } from '../lib/state.svelte.ts';
  import { motion } from '../motion/motion.svelte.ts';
  import { followAppearance } from '../theme/live.svelte.ts';
  import Button from '../ui/Button.svelte';
  import ConfirmHost from '../ui/ConfirmHost.svelte';
  import IconButton from '../ui/IconButton.svelte';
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

  onMount(async () => {
    // With a passcode set and no session here, Login first (the one route that never refuses)
    const status = await api.auth.status().catch(() => null);
    if (status?.required && !status.authenticated) session.end('');
    else start();
  });

  /** What went wrong with a load, in a few words. */
  function loadFailure(error: unknown): string {
    if (error instanceof ApiError) return `The server answered ${error.status} (${error.code}).`;
    return 'The server can’t be reached.';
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
    });
    const stopShortcuts = installShortcuts({
      search: () => {},
      newPage: () => {},
      navCycle: () => setNavMode(NEXT_MODE[prefs.navMode]),
    });
    live = {
      stop: () => {
        disconnect();
        stopShortcuts();
      },
    };
  }

  /** Leave for Login: stop the stream and the rest, forget the tree; a question still open is answered Cancel. */
  function stopLive() {
    live?.stop();
    live = null;
    app.unload();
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
      const want = routeOf(next);
      if (formatRoute(want) !== formatRoute(route)) router.go(want, { replace: true });
      if (next.sectionId && next.pageId) remember(next.sectionId, next.pageId);
    });
  });

  function remember(sectionId: Id, pageId: Id) {
    if (prefs.lastPageBySection[sectionId] === pageId) return;
    prefs.lastPageBySection[sectionId] = pageId;
    setPrefs({ lastPageBySection: $state.snapshot(prefs.lastPageBySection) });
  }

  const page = $derived(app.current.pageId ? (app.pages.get(app.current.pageId) ?? null) : null);

  $effect(() => {
    document.title = page ? `${page.title || 'Untitled page'} · Daedalus` : 'Daedalus';
  });

  // ---- The navigation: drawer, rail or hidden ----

  const NEXT_MODE: Record<NavMode, NavMode> = { full: 'rail', rail: 'hidden', hidden: 'full' };

  /** The mode the navigation was in before it was hidden, to show it again as it was. */
  let navBefore: NavMode = untrack(() => (prefs.navMode === 'hidden' ? 'full' : prefs.navMode));

  function setNavMode(mode: NavMode) {
    if (mode === 'hidden' && prefs.navMode !== 'hidden') navBefore = prefs.navMode;
    prefs.navMode = mode;
    setPrefs({ navMode: mode });
  }

  /** The menu button: the drawer collapses to a rail and opens again; hidden navigation comes back. */
  function toggleRail() {
    setNavMode(prefs.navMode === 'full' ? 'rail' : prefs.navMode === 'rail' ? 'full' : navBefore);
  }

  function toggleHidden() {
    setNavMode(prefs.navMode === 'hidden' ? navBefore : 'hidden');
  }

  // The columns' widths (resizable later), for the shell and the top bar's start alike
  $effect(() => {
    const root = document.documentElement.style;
    root.setProperty('--nb-w', `${prefs.navWidths.notebooks}px`);
    root.setProperty('--sec-w', `${prefs.navWidths.sections}px`);
    root.setProperty('--pg-w', `${prefs.navWidths.pages}px`);
  });

  const hidden = $derived(prefs.navMode === 'hidden');
  const hideLabel = $derived(hidden ? 'Show navigation' : 'Hide navigation');
</script>

{#if session.signedOut}
  <Login note={session.note || null} onsignedin={signedIn} />
{:else if live && app.booted}
  <TopBar
    navMode={prefs.navMode}
    saving={app.saving}
    online={app.online}
    passcode={app.auth.required}
    {reduced}
    ontogglerail={toggleRail}
    onhome={() => router.go({ name: 'home' })}
    onsignout={() => void signOut()}
    onsignouteverywhere={() => void signOutEverywhere()}
  />

  <div class="shell" data-nav={prefs.navMode} data-live={app.online || undefined}>
    <nav class="nb-col" aria-label="Notebooks">
      <div class="col-head nb-head"><h2 class="col-title">Notebooks</h2></div>
    </nav>

    <div class="lists">
      <section class="sec-col" aria-labelledby="sec-title">
        <div class="col-head"><h2 class="col-title" id="sec-title">Sections</h2></div>
      </section>
      <section class="pg-col" aria-labelledby="pg-title">
        <div class="col-head"><h2 class="col-title" id="pg-title">Pages</h2></div>
      </section>
    </div>

    <main class="sheet">
      <div class="sheet-bar">
        <IconButton
          size="sm"
          icon={hidden ? 'left_panel_open' : 'left_panel_close'}
          iconSize={20}
          ariaLabel={hideLabel}
          tip={hideLabel}
          tipHint={shortcutLabel('navCycle')}
          keyshortcuts={keyShortcuts('navCycle')}
          onclick={toggleHidden}
        />
      </div>
      <div class="sheet-scroll">
        {#if page}
          <header class="page-head">
            <h1 class="page-title">{page.title || 'Untitled page'}</h1>
            <p class="page-date tnum">{formatPageDate(page.pageDate)}</p>
          </header>
        {/if}
      </div>
    </main>
  </div>
{:else if loadError}
  <div class="loading">
    <div class="load-failed" role="alert">
      <p>Couldn’t load Daedalus. {loadError}</p>
      <Button variant="filled" onclick={retry}>Retry</Button>
    </div>
  </div>
{:else}
  <div class="loading" aria-busy="true"></div>
{/if}

<ConfirmHost {reduced} />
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

  .shell[data-nav='hidden'] .nb-col,
  .shell[data-nav='hidden'] .lists {
    visibility: hidden;
  }

  /* Notebooks: an M3 navigation drawer on the frame, a rail when collapsed */
  .nb-col {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 0 8px 8px;
    overflow: hidden;
  }

  .shell[data-nav='rail'] .nb-col {
    padding: 0 0 8px;
  }

  .col-head {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    height: 56px;
    padding: 0 8px 0 20px;
  }

  .nb-head {
    padding-left: 12px;
  }

  .col-title {
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
  }

  .shell[data-nav='rail'] .nb-head .col-title {
    opacity: 0;
  }

  /* Sections and pages: one lighter panel, two columns */
  .lists {
    display: grid;
    grid-template-columns: var(--sec-w) var(--pg-w);
    min-width: 0;
    margin: 0 8px 8px 0;
    overflow: hidden;
    border-radius: var(--shape-xl);
    background: var(--nav-bg);
  }

  .sec-col,
  .pg-col {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  /* The rule between the two columns, inset from the panel's rounded ends */
  .sec-col::after {
    content: '';
    position: absolute;
    top: 16px;
    right: -0.5px;
    bottom: 16px;
    width: 1px;
    background: var(--md-sys-color-outline-variant);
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
  }

  .sheet-scroll {
    position: relative;
    flex: 1 1 auto;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .page-head {
    flex: none;
    height: var(--head-h);
    padding: 12px 40px 0;
  }

  .page-title {
    overflow: hidden;
    font: 500 32px/40px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .page-date {
    margin-top: 4px;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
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
    gap: 16px;
    max-width: 40ch;
    text-align: center;
    color: var(--md-sys-color-on-surface);
  }
</style>
