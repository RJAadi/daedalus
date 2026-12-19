<!--
  The diagram editor: draw.io (its own UI, not restyled) in a near-full-window
  dialog over the page, in the page's light or dark mode, opened from
  /drawio/ on the app's own origin. Messages are taken only from its own
  window on this origin (protocol.ts reads them).

  - A new diagram (`id` null) opens blank. Nothing is made until the first
    Save: then it is created and put in the page (`oninsert`). Until then
    its draft is kept in this browser (`local`, diagram/localDraft.ts), and
    a page opened with one asks the same Restore question first.
  - Save writes the XML and its SVG preview; Save & Exit closes after the
    write. A save over a newer version (saved elsewhere meanwhile) isn't
    lost: it goes on as a new diagram, which the page shows in a conflict
    copy of the box (`onconflict`); the editor then edits that one.
  - While open, changes are kept as the diagram's draft (2 s after they
    pause; at once as the tab closes). Opening a diagram with a draft asks
    "Restore unsaved diagram changes?" (Restore, then Discard) in the
    editor's place before it starts, with the last saved version's preview
    and time and what Discard keeps (a new diagram's: when its changes are
    from, and that Discard removes it); Escape there closes it with the
    draft kept.
    A draft records the version it was built on; a restored one goes on
    from that version, so if a save landed after it, its first save makes
    a conflict copy rather than going over the newer one.
  - Exit (draw.io's, Escape, the scrim) with unsaved changes asks "Discard
    changes to this diagram?" (Discard / Keep editing), the app's confirm.
    While a save is being written and nothing changed since, it doesn't ask:
    the editor closes once the save is written (and stays open, saying so,
    if it couldn't be).
  - No editor within 15 s: "The diagram editor didn't load." with Retry and
    Close; nothing is made or changed. The diagram itself not loaded: "This
    diagram was deleted." with Close only (404), else "Couldn't load the
    diagram." with Retry and Close.
  - A save the server refuses (over 10 MB) or that can't reach it says so
    above the editor; the editor stays open with the changes.
-->
<script lang="ts" module>
  export const TOO_LARGE = 'This diagram is too large to save (10 MB limit).';
  export const SAVE_FAILED = 'Couldn’t save the diagram. Try again.';
</script>

<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { ulid } from 'ulid';
  import type { DiagramMeta, Id } from '@daedalus/shared';
  import { api, ApiError } from '../lib/api.ts';
  import Button from '../ui/Button.svelte';
  import { confirm, confirms, type ConfirmRequest } from '../ui/confirm.svelte.ts';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import { formatDayTime } from '../lib/dates.ts';
  import { previewStamp } from './DiagramView.ts';
  import { editorUrl, type EditorMode } from './drawioUrl.ts';
  import { removeLocalDraft, writeLocalDraft, type LocalDraft, type LocalDraftTarget } from './localDraft.ts';
  import { createProtocol, type Protocol, type ProtocolAction } from './protocol.ts';

  interface Props {
    /** The diagram to edit; null makes a new one. */
    id: Id | null;
    mode: EditorMode;
    /** A new diagram's first save went through: put it in the page. */
    oninsert: (meta: DiagramMeta) => void;
    /** A save met a newer version of `original`: what was edited here is now the diagram `copy`. */
    onconflict: (original: Id, copy: DiagramMeta) => void;
    /** A save went through: the page's preview follows. */
    onsaved: (meta: DiagramMeta) => void;
    onclose: () => void;
    /**
     * A new diagram's page and where it was going: its draft is kept in this
     * browser until its first save. `draft`: the one kept before, to offer back.
     */
    local?: { pageId: Id; target: LocalDraftTarget; draft?: LocalDraft };
    /** That draft was discarded (the editor has closed). */
    ondiscarded?: () => void;
  }

  let { id, mode, oninsert, onconflict, onsaved, onclose, local, ondiscarded }: Props = $props();

  /** How often the protocol's clock is checked. */
  const TICK_MS = 250;

  /** A diagram with nothing in it, as draw.io starts one. */
  const BLANK = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';

  type Phase = 'opening' | 'restore' | 'editing' | 'discard' | 'failed';
  let phase = $state<Phase>('opening');
  /** The editor shows the diagram (until then, it is still loading). */
  let ready = $state(false);
  let notice = $state<string | null>(null);
  let frame = $state<HTMLIFrameElement | null>(null);
  let retryButton = $state<HTMLButtonElement>();
  let closeButton = $state<HTMLButtonElement>();
  /** What did not load, once the phase is 'failed': draw.io, the diagram, or the diagram is gone (404). */
  let failure = $state<'editor' | 'diagram' | 'gone'>('editor');
  let restoreButton = $state<HTMLButtonElement>();
  /** The last saved version, for the Restore question: its preview and when it was saved. */
  let saved = $state<{ url: string; at: string } | null>(null);
  /** Each start of the editor (Retry) is a new frame. */
  let attempt = $state(0);

  let protocol: Protocol | null = null;
  /** What the editor was started with, for Retry. */
  let shown: { xml: string; modified: boolean } | null = null;
  /** The saved diagram and its draft (with the version the draft was based on), as opened. */
  let opened: { xml: string; draft: string | null; draftBase: number | null } | null = null;
  /** The diagram the saves go to, at the version they are built on; null until a new one's first save. */
  let target: { id: Id; version: number } | null = null;
  /** The id a new diagram (or a conflict's copy) is made with, the same for each try (the server takes a retry as the same). */
  let pendingId: Id | null = null;
  /** The ids a create went out with: another create with one is a retry. */
  const sent = new Set<Id>();
  /** A draft may be on the server for the target (one was opened, or written here). */
  let drafted = false;
  let closed = false;
  /** The discard question, while it is up. */
  let asking: ConfirmRequest | null = null;
  /** Writes go one at a time, in order (a draft never lands after the save that replaced it). */
  let writes: Promise<void> = Promise.resolve();

  const src = $derived(editorUrl(mode));

  function enqueue(write: () => Promise<void>) {
    writes = writes.then(write, write);
  }

  function post(msg: Record<string, unknown>) {
    frame?.contentWindow?.postMessage(JSON.stringify(msg), location.origin);
  }

  // ---- Opening ----

  async function open() {
    phase = 'opening';
    if (id === null) {
      if (local?.draft) askRestore();
      else start(BLANK, false);
      return;
    }
    try {
      const diagram = await api.diagrams.get(id);
      if (closed) return;
      target = { id: diagram.id, version: diagram.version };
      opened = { xml: diagram.xml, draft: diagram.draftXml, draftBase: diagram.draftBaseVersion };
      saved = { url: api.diagrams.previewUrl(diagram.id, previewStamp(diagram)), at: formatDayTime(diagram.updatedAt) };
      drafted = diagram.draftXml !== null;
      if (diagram.draftXml !== null && diagram.draftXml !== diagram.xml) askRestore();
      else start(diagram.xml, false);
    } catch (error) {
      if (closed) return;
      if (error instanceof ApiError && error.status === 401) return;
      console.warn('Couldn’t open the diagram', error);
      failure = error instanceof ApiError && error.status === 404 ? 'gone' : 'diagram';
      phase = 'failed';
      void tick().then(() => (failure === 'gone' ? closeButton : retryButton)?.focus());
    }
  }

  function start(xml: string, modified: boolean) {
    protocol?.close();
    shown = { xml, modified };
    ready = false;
    protocol = createProtocol({ post, now: () => Date.now(), autosave: true });
    protocol.load(xml, { modified });
    attempt++;
    phase = 'editing';
  }

  function retry() {
    if (shown) start(shown.xml, shown.modified);
    else void open();
  }

  function askRestore() {
    phase = 'restore';
    void tick().then(() => restoreButton?.focus());
  }

  /**
   * Restore: the draft goes in, as changes not saved yet (a new diagram's, under a new id). It goes on from
   * the version it was based on: if a save landed after it was written, the first save here is stale and
   * makes a copy rather than going over that newer version.
   */
  function restore() {
    const xml = opened?.draft ?? local?.draft?.xml;
    if (!xml) return;
    if (target && opened?.draftBase != null) target = { id: target.id, version: opened.draftBase };
    start(xml, true);
  }

  /** Discard the draft: the saved diagram opens (a new diagram's: the editor closes). */
  function discardDraft() {
    if (id === null) {
      dropLocal();
      close();
      ondiscarded?.();
      return;
    }
    dropDraft();
    start(opened?.xml ?? BLANK, false);
  }

  // ---- What the editor says ----

  function act(actions: ProtocolAction[]) {
    for (const action of actions) {
      switch (action.type) {
        case 'ready':
          ready = true;
          frame?.focus();
          break;
        case 'saved':
          save(action);
          break;
        case 'draft':
          writeDraft(action.xml);
          break;
        case 'exit':
          if (action.writing) closeAfterWrite = true;
          else if (action.modified) void askDiscard();
          else close();
          break;
        case 'failed':
          failure = 'editor';
          phase = 'failed';
          void tick().then(() => retryButton?.focus());
          break;
      }
    }
  }

  /**
   * Make the diagram that a first save (or a conflict's copy) goes to, with
   * the same id each try. The server takes a retry as the first one and
   * answers what that one stored, whatever this one sent; so a retry puts
   * what is here now over it.
   */
  async function createFrom(saved: { xml: string; svg: string }): Promise<DiagramMeta> {
    const id = (pendingId ??= ulid());
    const retry = sent.has(id);
    sent.add(id);
    const made = await api.diagrams.create({ id, xml: saved.xml, svg: saved.svg });
    return retry ? api.diagrams.save(id, { xml: saved.xml, svg: saved.svg, version: made.version }) : made;
  }

  /** A save the user made: written even if the editor closes meanwhile. */
  function save(saved: Extract<ProtocolAction, { type: 'saved' }>) {
    // A new diagram: in this browser first, so the tab closing while it goes loses nothing
    if (!target) keepLocal(saved.xml);
    enqueue(async () => {
      try {
        let meta: DiagramMeta;
        if (!target) {
          meta = await createFrom(saved);
          // Saved: the copy kept in this browser goes
          dropLocal();
          pendingId = null;
          target = { id: meta.id, version: meta.version };
          oninsert(meta);
        } else {
          try {
            meta = await api.diagrams.save(target.id, { xml: saved.xml, svg: saved.svg, version: target.version });
          } catch (error) {
            if (!(error instanceof ApiError && error.code === 'stale')) throw error;
            // Saved elsewhere meanwhile: what is here goes on as a new diagram, beside the box
            const original = target.id;
            meta = await createFrom(saved);
            pendingId = null;
            // The original's draft from here is in the copy now: offered there again, a Restore would go over the newer version
            if (drafted) {
              await api.diagrams.dropDraft(original).catch((e: unknown) => console.warn('Couldn’t drop the diagram’s draft', e));
            }
            onconflict(original, meta);
          }
          target = { id: meta.id, version: meta.version };
        }
        // A save clears the draft on the server
        drafted = false;
        notice = null;
        protocol?.saved(saved.mark);
        onsaved(meta);
        if (saved.exit) close();
        else if (closeAfterWrite) {
          // Changed again since it was left: it stays open; else it closes once the last save is written
          if (protocol?.unsaved) closeAfterWrite = false;
          else if (!protocol?.modified) close();
        }
      } catch (error) {
        closeAfterWrite = false;
        // Not saved: draw.io says so, and what this save held is the draft again (lost otherwise if the tab closes now)
        protocol?.saveFailed();
        writeDraft(saved.xml);
        if (error instanceof ApiError && error.status === 401) return;
        console.warn('Couldn’t save the diagram', error);
        notice = error instanceof ApiError && error.code === 'too_large' ? TOO_LARGE : SAVE_FAILED;
      }
    });
  }

  /**
   * The editor's autosave: on the server for a diagram that exists, in this browser for a new one (until its
   * first save). It goes with the version the editor works from, read when it is sent: one written while a
   * save is on its way builds on what that save made.
   */
  function writeDraft(xml: string, keepalive = false) {
    if (!target) {
      keepLocal(xml);
      return;
    }
    drafted = true;
    if (keepalive) {
      // The tab is closing: now, not after what is queued
      void api.diagrams.saveDraft(target.id, { xml, baseVersion: target.version }, { keepalive: true }).catch(() => {});
      return;
    }
    enqueue(() => {
      const to = target!;
      return api.diagrams.saveDraft(to.id, { xml, baseVersion: to.version }).then(
        () => {},
        (error: unknown) => console.warn('Couldn’t keep the diagram’s draft', error)
      );
    });
  }

  /** A new diagram's draft, kept in this browser until its first save. */
  function keepLocal(xml: string) {
    if (local) writeLocalDraft(local.pageId, { id: (pendingId ??= ulid()), xml, target: local.target, savedAt: Date.now() });
  }

  /** A new diagram's draft in this browser: this one's (or the one offered back), not a newer diagram's. */
  function dropLocal() {
    if (local) removeLocalDraft(local.pageId, [pendingId, local.draft?.id]);
  }

  function dropDraft() {
    const to = target;
    if (!to || !drafted) return;
    drafted = false;
    enqueue(() =>
      api.diagrams.dropDraft(to.id).then(
        () => {},
        (error: unknown) => console.warn('Couldn’t drop the diagram’s draft', error)
      )
    );
  }

  // ---- Leaving ----

  /** Left while a save was being written, nothing changed since: it closes once that save is written. */
  let closeAfterWrite = false;

  function close() {
    if (closed) return;
    closed = true;
    protocol?.close();
    onclose();
  }

  /** Discard the changes: the draft goes too. */
  function discard() {
    protocol?.close();
    dropDraft();
    dropLocal();
    close();
  }

  async function keepEditing() {
    phase = 'editing';
    await tick();
    frame?.focus();
  }

  /** Unsaved changes and a way out: ask first. */
  async function askDiscard() {
    if (phase !== 'editing') return;
    phase = 'discard';
    const answer = confirm({ title: 'Discard changes to this diagram?', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true });
    asking = confirms.current;
    const ok = await answer;
    asking = null;
    if (closed) return;
    if (ok) discard();
    else void keepEditing();
  }

  /** Escape on the frame, or the scrim. Asked about a draft, it closes with the draft kept. */
  function requestClose() {
    if (phase === 'editing' && protocol?.modified) {
      if (protocol.unsaved) void askDiscard();
      else closeAfterWrite = true;
    } else if (phase !== 'discard') close();
  }

  onMount(() => {
    void open();
    const onMessage = (event: MessageEvent) => {
      if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
      if (protocol) act(protocol.onMessage(event.data));
    };
    const ticker = setInterval(() => {
      if (protocol) act(protocol.tick());
    }, TICK_MS);
    // The tab closes: the waiting draft goes now
    const pagehide = () => {
      const [draft] = protocol?.flush() ?? [];
      if (draft?.type === 'draft') writeDraft(draft.xml, true);
    };
    addEventListener('message', onMessage);
    addEventListener('pagehide', pagehide);
    return () => {
      removeEventListener('message', onMessage);
      removeEventListener('pagehide', pagehide);
      clearInterval(ticker);
      pagehide();
      closed = true;
      protocol?.close();
      // The editor went (the page changed): its question goes too
      if (asking && confirms.current === asking) asking.answer(false);
    };
  });
</script>

<Dialog label="Diagram editor" fill onclose={requestClose}>
  <div class="de" data-mode={mode} aria-busy={phase === 'opening' || (phase === 'editing' && !ready)}>
    {#if phase === 'editing' || phase === 'discard'}
      {#key attempt}
        <iframe bind:this={frame} class="de-frame" class:is-ready={ready} title="draw.io diagram editor" {src}></iframe>
      {/key}
    {/if}
    {#if (phase === 'editing' && !ready) || phase === 'opening'}
      <div class="de-wait" aria-hidden="true"><span class="de-spinner"></span></div>
    {:else if phase === 'restore'}
      <div class="de-state" role="alertdialog" aria-labelledby="de-restore" aria-describedby="de-restore-what">
        {#if saved}
          <figure class="de-saved">
            <img src={saved.url} alt="" />
            <figcaption>Last saved {saved.at}</figcaption>
          </figure>
        {:else}
          <Icon name="history" size={32} />
        {/if}
        <div class="de-text">
          <h2 id="de-restore">Restore unsaved diagram changes?</h2>
          <p id="de-restore-what" class="de-what">
            {#if saved}
              Discard keeps the last saved version.
            {:else}
              {#if local?.draft}Changes from {formatDayTime(new Date(local.draft.savedAt).toISOString())}.{/if}
              This diagram was never saved: Discard removes it.
            {/if}
          </p>
        </div>
        <div class="de-actions">
          <Button variant="tonal" bind:el={restoreButton} onclick={restore}>Restore</Button>
          <Button variant="danger" onclick={discardDraft}>Discard</Button>
        </div>
      </div>
    {:else if phase === 'failed'}
      <div class="de-state" role="alert">
        <Icon name={failure === 'gone' ? 'delete' : 'cloud_alert'} size={32} />
        <p>{failure === 'gone' ? 'This diagram was deleted.' : failure === 'diagram' ? 'Couldn’t load the diagram.' : 'The diagram editor didn’t load.'}</p>
        <div class="de-actions">
          <Button variant={failure === 'gone' ? 'tonal' : 'text'} bind:el={closeButton} onclick={close}>Close</Button>
          {#if failure !== 'gone'}
            <Button variant="tonal" icon="restart_alt" bind:el={retryButton} onclick={retry}>Retry</Button>
          {/if}
        </div>
      </div>
    {/if}
    {#if notice}
      <div class="de-notice" role="alert">
        <Icon name="cloud_alert" size={20} />
        <span>{notice}</span>
        <button type="button" class="de-dismiss sl" aria-label="Dismiss" onclick={() => (notice = null)}>
          <Icon name="close" size={18} />
        </button>
      </div>
    {/if}
  </div>
</Dialog>

<style>
  .de {
    position: relative;
    width: 100%;
    height: 100%;
    background: var(--sheet);
  }

  .de-frame {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    /* Out of sight until draw.io shows the diagram: no white flash in dark mode */
    opacity: 0;
    transition: opacity var(--dur-short4) linear;
  }

  .de-frame.is-ready {
    opacity: 1;
  }

  .de-wait,
  .de-state {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 16px;
    text-align: center;
  }

  .de-spinner {
    width: 32px;
    height: 32px;
    border: 3px solid var(--md-sys-color-secondary-container);
    border-top-color: var(--md-sys-color-primary);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  /* A question or a failure in the editor's place: icon, one line, its choices */
  .de-state {
    padding: 24px;
    color: var(--md-sys-color-on-surface-variant);
  }

  .de-state h2,
  .de-state p {
    margin: 0;
    font: 400 22px/28px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    text-wrap: balance;
  }

  .de-actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }

  /* The Restore question: the last saved version as a picture, its time under it; the question and what
     Discard keeps */
  .de-saved {
    display: grid;
    justify-items: center;
    gap: 8px;
    margin: 0 0 8px;
  }

  .de-saved img {
    display: block;
    max-width: min(360px, 100%);
    max-height: 200px;
    padding: 12px;
    border: 1px solid var(--md-sys-color-outline-variant);
    border-radius: var(--shape-md);
    object-fit: contain;
  }

  .de-saved figcaption {
    font: 500 12px/16px var(--font-ui);
    font-variant-numeric: tabular-nums;
  }

  .de-text {
    display: grid;
    gap: 8px;
  }

  .de-state .de-what {
    max-width: 48ch;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  /* A save that didn't go through: above the editor's bottom edge, until dismissed or the next save */
  .de-notice {
    position: absolute;
    bottom: 24px;
    left: 50%;
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: calc(100% - 48px);
    min-height: 48px;
    padding: 4px 4px 4px 16px;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-inverse-surface);
    color: var(--md-sys-color-inverse-on-surface);
    box-shadow: var(--elev-3);
    font: 400 14px/20px var(--font-ui);
    transform: translateX(-50%);
  }

  .de-dismiss {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background-color: transparent;
    color: inherit;
    --sl-c: var(--md-sys-color-inverse-on-surface);
  }
</style>
