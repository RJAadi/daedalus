<!--
  The open page: its head (title and date) and its canvas of boxes, in the
  sheet's scrolling view. The page scrolls right and down to fit its boxes;
  when it is wider than the view, the clipped edge fades.

  Keys on the canvas (when no box is being typed in):
  - arrows nudge the selected boxes one grid step (8 px); with the Ruled
    background (and snapping on), Up and Down go a line (24 px), onto the rules;
  - Shift+Left and Shift+Right make them narrower and wider, a grid step at a
    time onto the grid (a pixel with snapping off), 120 px at least;
  - Delete (or Backspace) deletes them, with "Undo" in the snackbar;
  - Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) undo and redo page operations;
  - Enter types in the selected box; Shift+F10 or the menu key opens its menu;
  - Escape deselects.
  A polite status says what is selected and what the keys do with it.
  Inside a box, Enter on a selected diagram opens its editor, and on a
  selected image its full-size view (editor/keymap.ts).
  Inside a box, Escape leaves it (it stays selected), and Ctrl+Z is the
  text's own undo. The app's chords (Ctrl+Alt+N, Ctrl+\, Ctrl+E, …) are not
  taken here.

  Diagrams: the insert bar's Diagram, a diagram's Edit and a double-click
  open the diagram editor (diagram/DiagramEditor.svelte) over the page; a
  diagram file dropped on an empty spot becomes a box there holding it. A
  diagram saved over a newer version goes on as a new diagram, in a conflict
  copy of its box. A new diagram's draft is kept in this browser until its
  first save; the page opened with one offers it back (Restore), and saved,
  it goes into the box it was going to if that is still here, else a new box
  in the middle of the view. A new diagram asked for on a page keeping one
  offers that one first. An insert never replaces a selected diagram (it goes
  after it), and a first save that comes back after the page has closed
  still goes into its box (through the box's document).

  Images: the insert bar's Image opens the file picker, and the picked image
  goes in as a paste would (image/upload.ts checks and uploads it); an image
  file dropped on an empty spot becomes a box there holding it, as a diagram
  file does (editor/incoming.ts tells them apart).

  Find on the page (search/FindBar.svelte): Ctrl+F opens it in the sheet
  bar's row (`openFind`); a search result opened on this page comes here once its
  boxes are in (search/jump.ts) and finds there.

  A page that went to Trash while open here stays open with "This page is in
  Trash." and Restore above its head; its boxes still save (the page can be
  restored). Where changes can't be kept in this browser (no IndexedDB), a
  note says so. The notes stay above the scrolling view (the page's keys
  don't reach them), with the scrolled edge under them. When the page closes, a box left empty goes and everything
  waiting is sent (the saver keeps sending what fails).

  Once the page's content has loaded and every box has mounted (a code
  block mounts as its placeholder until it scrolls into view), the page
  makes the performance mark `daedalus:page-ready` (detail: the page's id and
  its box count), once per opening.
-->
<script lang="ts" module>
  import type { Node as PmNode } from 'prosemirror-model';
  import { schema, type DocJSON, type Id } from '@daedalus/shared';
  import type { LocalDraftTarget } from '../diagram/localDraft.ts';
  import type { BoxEditorHandle, EditorServices } from '../editor/createBoxEditor.ts';
  import { filesOf, incomingOf, insertFiles, nodesFor } from '../editor/incoming.ts';
  import { pickImage, uploadImage } from '../image/upload.ts';
  import type { InsertKind } from './InsertBar.svelte';

  /** The performance mark made once a page has opened: its content loaded and every box mounted (a code block as its placeholder). */
  export const PAGE_READY = 'daedalus:page-ready';

  /**
   * Where an insert from the insert bar goes: the box being typed in (at its
   * caret), or a new box. `focus: false` leaves the focus where it is (the
   * diagram editor's); else the caret goes to what was put in.
   */
  export type InsertTarget =
    | { kind: 'box'; id: Id; editor: BoxEditorHandle }
    | { kind: 'new'; at: { x: number; y: number }; create: (doc: DocJSON, opts?: { focus?: boolean }) => Id }
    /** A box whose editor has gone (the page closed before a diagram's first save came back): into its document. */
    | { kind: 'doc'; id: Id; put: (node: PmNode) => void };

  /** What an inserter can ask of the page. */
  export interface InsertContext {
    services: EditorServices;
    /** Where an insert made later goes (a diagram, on its first save): the same box while it is open, else a new box where it was. */
    later(): InsertTarget;
    /** The target as kept with a new diagram's draft in this browser: the box and the caret's position, or the new box's point. */
    draftTarget: LocalDraftTarget;
  }

  /** A block into the target: at the box's caret, replacing the selection, or as a new box's content. */
  export function insertBlock(target: InsertTarget, node: PmNode, opts: { focus?: boolean } = {}): void {
    if (target.kind === 'box') target.editor.insertBlock(node, opts);
    else if (target.kind === 'doc') target.put(node);
    else target.create({ type: 'doc', content: [node.toJSON()] }, opts);
  }

  /** What each kind does with its target. */
  export const INSERTERS: Partial<Record<InsertKind, (target: InsertTarget, ctx: InsertContext) => void>> = {
    // An empty code block, its language left to detection, with the caret in it
    code: (target) => insertBlock(target, schema.nodes.code_block.create({ language: 'plain', languageSource: 'auto', lineNumbers: null })),
    // The editor on a blank diagram; the diagram goes in once it is first saved
    diagram: (_target, ctx) =>
      ctx.services.openDiagram(
        null,
        (id) => insertBlock(ctx.later(), schema.nodes.diagram.create({ diagramId: id, displayWidth: null }), { focus: false }),
        ctx.draftTarget
      ),
    // The file picker; the image picked goes in as a paste would, once uploaded. Into the box typed in, at the
    // caret as it was at the press: the box waits from then, so the picker's blur doesn't remove an empty one.
    // That box's editor gone by the pick (the box deleted in another tab, the page left): where `later` says
    image: (target, ctx) => {
      const picked = pickImage();
      const elsewhere = (file: File | null) => {
        if (!file) return;
        void (async () => {
          const into = ctx.later();
          for (const node of await nodesFor(await incomingOf({ files: [file] }), ctx.services)) insertBlock(into, node, { focus: false });
        })();
      };
      if (target.kind === 'box') {
        const view = target.editor.view;
        const kept = picked.then((file) => (view.isDestroyed ? (elsewhere(file), []) : file ? [file] : []));
        if (insertFiles(view, kept)) return;
      }
      void picked.then(elsewhere);
    },
  };
</script>

<script lang="ts">
  import { onMount, tick, untrack, type Component } from 'svelte';
  import { EditorState, TextSelection } from 'prosemirror-state';
  import { ulid } from 'ulid';
  import type { Box, DiagramMeta, Page } from '@daedalus/shared';
  import { detectLanguage } from '../code/detect.ts';
  import { DiagramIndex } from '../diagram/DiagramView.ts';
  import type { DownloadFormat } from '../diagram/download.ts';
  import { readLocalDraft, type LocalDraft } from '../diagram/localDraft.ts';
  import { api, ApiError } from '../lib/api.ts';
  import { isMac } from '../lib/keyboard.ts';
  import { app } from '../lib/state.svelte.ts';
  import { saver } from '../sync/saver.svelte.ts';
  import FormatBar from '../editor/FormatBar.svelte';
  import FindBar from '../search/FindBar.svelte';
  import { attachPage, type PageHost } from '../search/jump.ts';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';
  import { snackbar } from '../ui/snackbar.svelte.ts';
  import Canvas from './Canvas.svelte';
  import PageHeader from './PageHeader.svelte';
  import { PageBoxes } from './boxes.svelte.ts';
  import { nudged, pointToBox, widened } from './geometry.ts';
  import { centrePlacement } from './placement.ts';
  import { Selection } from './selection.svelte.ts';

  interface Props {
    page: Page;
    /** The view is scrolled down from the top (the sheet bar shows its edge). */
    onscrolled?: (scrolled: boolean) => void;
    /** The sheet bar's place for the find bar. */
    findHost?: HTMLElement | null;
  }

  let { page, onscrolled, findHost = null }: Props = $props();

  const model = new PageBoxes(untrack(() => page.id));
  const selection = new Selection();
  const editors = new Map<Id, BoxEditorHandle>();

  let scroller = $state<HTMLDivElement | null>(null);
  let canvasEl = $state<HTMLDivElement>();
  let canvas = $state<Canvas>();
  let restoring = $state(false);
  let viewport = $state({ w: 0, h: 0 });
  let fade = $state({ left: false, right: false });
  /** The box being typed in. */
  let focusedId = $state<Id | null>(null);
  /** The editor the format bar works on: the box last typed in (it keeps it while the bar has focus). */
  let formatEditor = $state.raw<BoxEditorHandle | null>(null);
  let menu = $state<{ id: Id; anchor: HTMLElement; at?: { x: number; y: number } } | null>(null);
  /** Where focus goes when the box menu closes: its box (read as the menu closes, after `menu` is cleared). */
  let menuReturn = $state.raw<HTMLElement | null>(null);
  /** A new box waiting for its editor, and where its caret goes: a point on screen, or the selection it carries on (`range`). */
  let caret: { id: Id; x: number; y: number; range?: { anchor: number; head: number } } | null = null;

  const snapOn = $derived(app.settings.editor.snap);
  /** The Ruled background, with snapping on: box tops go where their text sits on the rules. */
  const ruled = $derived(snapOn && app.settings.page.background === 'ruled');

  model.onGone = (id) => {
    selection.remove(id);
    if (focusedId === id) focusedId = null;
    if (menu?.id === id) menu = null;
  };
  // A box being typed in, deleted elsewhere: its copy (the same text) takes the caret where it was
  model.onReplaced = (from, to) => {
    if (focusedId !== from) return;
    const at = editors.get(from)?.view.state.selection;
    caret = { id: to, x: -1, y: -1, ...(at ? { range: { anchor: at.anchor, head: at.head } } : {}) };
  };
  // A conflict copy goes just right of its box as drawn
  model.measure = (id) => canvas?.sizeOf(id)?.w ?? null;

  // ---- Diagrams ----

  const diagrams = new DiagramIndex();
  model.onDiagrams = (metas) => diagrams.setAll(metas);

  type EditorLocal = { pageId: Id; target: LocalDraftTarget; draft?: LocalDraft };
  /** The diagram editor while it is open: on which diagram (null: a new one), where a new one goes, and its draft in this browser. */
  let editing = $state<{ key: number; id: Id | null; insert: (id: Id) => void; local?: EditorLocal; ondiscarded?: () => void } | null>(null);
  let edits = 0;
  type EditorProps = {
    id: Id | null;
    mode: 'light' | 'dark';
    reduced?: boolean;
    oninsert: (meta: DiagramMeta) => void;
    onconflict: (original: Id, copy: DiagramMeta) => void;
    onsaved: (meta: DiagramMeta) => void;
    onclose: () => void;
    local?: EditorLocal;
    ondiscarded?: () => void;
  };
  /** The editor's code, loaded the first time it opens. */
  let DiagramEditor = $state.raw<Component<EditorProps> | null>(null);

  function openDiagram(id: Id | null, insert: (id: Id) => void, draftTarget?: LocalDraftTarget) {
    // A new diagram on a page keeping one not saved yet: that one is offered first (the new one's draft would replace it)
    const kept = id === null && draftTarget ? readLocalDraft(page.id) : null;
    if (kept) {
      offer(kept, () => openDiagram(id, insert, draftTarget));
      return;
    }
    openEditor(id, insert, draftTarget && { pageId: page.id, target: draftTarget });
  }

  function openEditor(id: Id | null, insert: (id: Id) => void, local?: EditorLocal, ondiscarded?: () => void) {
    if (editing) return;
    editing = { key: ++edits, id, insert, local, ondiscarded };
    if (DiagramEditor) return;
    import('../diagram/DiagramEditor.svelte').then(
      (m) => (DiagramEditor = m.default as Component<EditorProps>),
      (error: unknown) => {
        console.warn('Couldn’t load the diagram editor', error);
        editing = null;
        snackbar.show({ text: 'The diagram editor didn’t load.' });
      }
    );
  }

  /** A new diagram's draft kept in this browser: offered back as the page opens. */
  function offerLocalDraft() {
    const draft = readLocalDraft(page.id);
    if (draft && !editing) offer(draft);
  }

  /** The kept draft's Restore / Discard; `ondiscarded`: what to do once it is discarded (the insert that was asked for). */
  function offer(draft: LocalDraft, ondiscarded?: () => void) {
    openEditor(null, (id) => placeRestored(draft.target, id), { pageId: page.id, target: draft.target, draft }, ondiscarded);
  }

  /** A restored new diagram, saved: into the box it was going to, at that point of its text, if the box is still here; else a new box in the middle of the view. */
  function placeRestored(target: LocalDraftTarget, id: Id) {
    const node = schema.nodes.diagram.create({ diagramId: id, displayWidth: null });
    if (target.kind === 'box' && placeInBox(target.boxId, node, target.pos)) return;
    insertBlock(newBox(centre()), node, { focus: false });
  }

  /**
   * A block into a box, nothing replaced: through its editor while it is open
   * (at `pos`, else after its selection), else into its document, saved (the
   * page closed before a diagram's first save came back). False when the box
   * is gone.
   */
  function placeInBox(boxId: Id, node: PmNode, pos?: number): boolean {
    const editor = editors.get(boxId);
    if (editor) {
      editor.insertBlock(node, { focus: false, ...(pos === undefined ? {} : { at: pos }) });
      return true;
    }
    const box = model.boxes.get(boxId);
    if (!box) return false;
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(box.doc) });
    const at = Math.max(0, Math.min(pos ?? state.doc.content.size, state.doc.content.size));
    model.typed(boxId, state.tr.replaceRangeWith(at, at, node).doc.toJSON() as DocJSON, false);
    model.left(boxId, false);
    return true;
  }

  const editorMode = (): 'light' | 'dark' => (document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light');

  /** A diagram node's display width in a box's document, when the box holds that diagram. */
  function diagramIn(doc: DocJSON, id: Id): { displayWidth: number | null } | null {
    const walk = (nodes: unknown[] | undefined): { displayWidth: number | null } | null => {
      for (const n of nodes ?? []) {
        const node = n as { type?: string; attrs?: { diagramId?: string; displayWidth?: number | null }; content?: unknown[] };
        if (node.type === 'diagram' && node.attrs?.diagramId === id) return { displayWidth: node.attrs.displayWidth ?? null };
        const inner = walk(node.content);
        if (inner) return inner;
      }
      return null;
    };
    return walk(doc.content);
  }

  /** A diagram saved over a newer version: its copy shows in a conflict copy of the box (a new box in view if that went). */
  function diagramConflict(original: Id, copy: DiagramMeta) {
    diagrams.set(copy);
    let holder: { box: Box; displayWidth: number | null } | null = null;
    for (const box of model.boxes.values()) {
      const found = diagramIn(box.doc, original);
      if (found) {
        holder = { box, ...found };
        break;
      }
    }
    const doc: DocJSON = { type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: copy.id, displayWidth: holder?.displayWidth ?? null } }] };
    if (holder) model.conflictCopy(holder.box.id, doc);
    else model.make(centre(), doc);
  }

  /** A diagram from a dropped or pasted file or draw.io text: drawn by the hidden editor, then made; null when it couldn't be. */
  async function importDiagram(source: string): Promise<Id | null> {
    try {
      const { renderDiagram } = await import('../diagram/render.ts');
      const { xml, svg } = await renderDiagram(source);
      const meta = await api.diagrams.create({ id: ulid(), xml, svg });
      diagrams.set(meta);
      return meta.id;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      console.warn('Couldn’t add the diagram', error);
      const tooLarge = error instanceof ApiError && error.code === 'too_large';
      snackbar.show({ text: tooLarge ? 'This diagram is too large to add (10 MB limit).' : 'Couldn’t add the diagram. Try again.' });
      return null;
    }
  }

  async function downloadDiagram(id: Id, format: DownloadFormat) {
    try {
      const download = await import('../diagram/download.ts');
      await download.downloadDiagram(id, format, page.title);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      console.warn('Couldn’t download the diagram', error);
      snackbar.show({ text: 'Couldn’t download the diagram. Try again.' });
    }
  }

  const services: EditorServices = {
    uploadImage,
    openDiagram,
    diagrams,
    downloadDiagram: (id, format) => void downloadDiagram(id, format),
    importDiagram,
    detect: detectLanguage,
    snackbar,
  };

  // ---- Find on the page, and search results opened here ----

  let findBar = $state<FindBar>();
  let stopJumps: (() => void) | null = null;
  let closed = false;
  const focusPage = () => canvasEl?.focus({ preventScroll: true });
  const pageHost: PageHost = {
    pageId: untrack(() => page.id),
    scroller: () => scroller,
    frame: (id) => frameOf(id),
    find: (query, terms, boxId, back) => findBar?.jump(query, terms, boxId, back) ?? false,
    focusPage,
  };

  /** Ctrl+F (or search's Ctrl+F, with its query, or the page menu's Find on page). */
  export function openFind(opts?: { query?: string; returnTo?: HTMLElement | null }) {
    findBar?.open(opts);
  }

  let header = $state<PageHeader>();

  /** The page menu's Change date and time: back to the page's head, its date field open; focus goes back to `opener`. */
  export function changeDate(opener: HTMLElement | null = null) {
    scroller?.scrollTo({ top: 0 });
    header?.openDate(opener);
  }

  onMount(() => {
    void model.load().then(async () => {
      if (model.loaded) offerLocalDraft();
      // The boxes and their editors are there: a search result waiting for this page can show
      await tick();
      if (closed) return;
      if (model.loaded) performance.mark(PAGE_READY, { detail: { pageId: page.id, boxes: editors.size } });
      stopJumps = attachPage(pageHost);
    });
    // Box events come through the saver; a restored backup means loading again
    const stop = app.onEvent((event) => {
      if (event.type === 'reset') {
        diagrams.clear();
        void model.load({ restored: true });
      } else if (event.type === 'upsert' && event.entity === 'diagram') {
        diagrams.set(event.data as DiagramMeta);
      }
    });
    const observer = new ResizeObserver(measure);
    if (scroller) observer.observe(scroller);
    if (canvasEl) observer.observe(canvasEl);
    return () => {
      closed = true;
      stopJumps?.();
      stop();
      observer.disconnect();
      model.close(focusedId);
    };
  });

  // Back after the stream dropped: what changed meanwhile (the saver sends what didn't save)
  let wasConnected = untrack(() => app.connected);
  $effect(() => {
    const connected = app.connected;
    untrack(() => {
      if (connected && !wasConnected) void model.load();
      wasConnected = connected;
    });
  });

  // ---- In Trash ----

  /**
   * Restore: the page, or (gone to Trash with its section, notebook or the
   * page above it) what was deleted with it, which brings it back too.
   */
  async function restore() {
    if (restoring || !page.deletedAt) return;
    restoring = true;
    try {
      try {
        await app.track(api.trash.restore('page', page.id));
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
        const batch = (await app.track(api.trash.list())).filter((e) => e.deletedAt === page.deletedAt);
        const root =
          batch.find((e) => (e.kind === 'page' && e.id === page.parentPageId) || (e.kind === 'section' && e.id === page.sectionId)) ?? batch[0];
        if (!root) throw error;
        await app.track(api.trash.restore(root.kind, root.id));
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) snackbar.show({ text: 'Couldn’t restore the page. Try again.' });
    } finally {
      restoring = false;
    }
  }

  // ---- The view ----

  function measure() {
    if (!scroller || !canvasEl) return;
    viewport = { w: scroller.clientWidth, h: Math.max(0, scroller.clientHeight - canvasEl.offsetTop) };
    edges();
  }

  /** Fade an edge that has more page past it. */
  function edges() {
    if (!scroller) return;
    const max = scroller.scrollWidth - scroller.clientWidth;
    const left = scroller.scrollLeft > 1;
    const right = scroller.scrollLeft < max - 1;
    if (left !== fade.left || right !== fade.right) fade = { left, right };
  }

  /** Scrolled down: the edge shows under the notes when there are any, else under the sheet bar. */
  let down = $state(false);
  const notes = $derived(!!page.deletedAt || !saver.persistent);

  $effect(() => onscrolled?.(down && !notes));

  function scrolled() {
    edges();
    down = (scroller?.scrollTop ?? 0) > 0;
  }

  const frameOf = (id: Id) => canvasEl?.querySelector<HTMLElement>(`.box[data-id="${CSS.escape(id)}"]`) ?? null;

  /** Focus fell off the page (a box it was on went): back to the canvas, so the keys keep working. */
  function keepFocus() {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) canvasEl?.focus({ preventScroll: true });
  }

  // ---- Boxes ----

  function create(at: { x: number; y: number }, e: PointerEvent) {
    menu = null;
    selection.clear();
    const draft = model.draft(pointToBox(at, snapOn && !e.altKey, ruled));
    caret = { id: draft.id, x: e.clientX, y: e.clientY };
  }

  function ready(id: Id, editor: BoxEditorHandle | null) {
    if (!editor) {
      if (formatEditor && formatEditor === editors.get(id)) formatEditor = null;
      editors.delete(id);
      return;
    }
    editors.set(id, editor);
    if (caret?.id === id) {
      const { x, y, range } = caret;
      caret = null;
      if (range) {
        const { doc, tr } = editor.view.state;
        const clamp = (pos: number) => doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
        editor.view.dispatch(tr.setSelection(TextSelection.between(clamp(range.anchor), clamp(range.head))));
        editor.view.focus();
      } else editor.focusAt(x, y);
    }
  }

  function focusChange(id: Id, focused: boolean, empty: boolean) {
    if (focused) {
      focusedId = id;
      formatEditor = editors.get(id) ?? null;
      selection.clear();
      return;
    }
    if (focusedId === id) focusedId = null;
    // The window lost focus, not the box: it saves, and stays even when empty
    model.left(id, empty && document.hasFocus());
  }

  /** A press on a box's grip or edge: the box takes focus, out of its text. */
  function focusFrame(id: Id) {
    menu = null;
    frameOf(id)?.focus({ preventScroll: true });
  }

  /** Escape in a box: out of its text, and selected. */
  function leave(id: Id) {
    frameOf(id)?.focus({ preventScroll: true });
    if (model.boxes.has(id)) selection.only([id]);
    else void tick().then(keepFocus);
  }

  function deleteBoxes(ids: Id[]) {
    const op = model.remove(ids);
    void tick().then(keepFocus);
    if (!op) return;
    const n = op.before.length;
    snackbar.show({ text: n > 1 ? `${n} boxes deleted` : 'Box deleted', action: { label: 'Undo', run: () => model.undoOp(op) } });
  }

  /** What is selected, and what the keys do with it: said politely as it changes. */
  const selectionStatus = $derived.by(() => {
    const n = [...selection.ids].filter((id) => model.boxes.has(id)).length;
    if (!n) return '';
    if (n === 1) return 'Box selected. Arrows move it, Shift+Left and Shift+Right change its width, Enter edits it, Delete removes it.';
    return `${n} boxes selected. Arrows move them, Shift+Left and Shift+Right change their width, Delete removes them.`;
  });

  // ---- The box menu ----

  function openMenu(id: Id, anchor: HTMLElement, at?: { x: number; y: number }) {
    if (!model.boxes.has(id)) return;
    menuReturn = frameOf(id);
    menu = { id, anchor, at };
  }

  const menuEntries = $derived.by((): MenuEntry[] => {
    const id = menu?.id;
    if (!id) return [];
    return [
      { kind: 'item', label: 'Bring to front', icon: 'flip_to_front', onselect: () => model.restack(id, 'front') },
      { kind: 'item', label: 'Send to back', icon: 'flip_to_back', onselect: () => model.restack(id, 'back') },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete box', icon: 'delete', danger: true, hint: 'Delete', onselect: () => deleteBoxes([id]) },
    ];
  });

  // ---- Keys ----

  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function keydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    const target = e.target as Element;
    const id = target.closest<HTMLElement>('.box')?.dataset.id ?? null;
    if (target.closest('.ProseMirror')) {
      // The editor marks Escape handled (it keeps it from the browser), but leaves it to the page
      if (e.key === 'Escape' && id && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) leave(id);
      return;
    }
    if (e.defaultPrevented || !target.closest('.canvas')) return;

    const mac = isMac();
    const command = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const key = e.key.toLowerCase();
    if (command && !e.altKey && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) model.redo();
      else model.undo();
      void tick().then(keepFocus);
      return;
    }
    if (command && !e.altKey && !e.shiftKey && key === 'y' && !mac) {
      e.preventDefault();
      model.redo();
      void tick().then(keepFocus);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const selected = selection.list().filter((s) => model.boxes.has(s));
    const arrow = ARROWS[e.key];
    if (arrow && !e.shiftKey) {
      if (!selected.length) return;
      e.preventDefault();
      model.nudge(selected, (b) => nudged(b, arrow[0], arrow[1], ruled));
      return;
    }
    // Shift+Left / Shift+Right: the width (the height follows the content)
    if (arrow && e.shiftKey && arrow[0]) {
      if (!selected.length) return;
      e.preventDefault();
      const dir = arrow[0] as 1 | -1;
      model.widen(selected, (w) => widened(w, dir, snapOn));
      return;
    }
    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        if (!selected.length) return;
        e.preventDefault();
        deleteBoxes(selected);
        return;
      case 'Escape':
        if (!selected.length) return;
        e.preventDefault();
        selection.clear();
        canvasEl?.focus({ preventScroll: true });
        return;
      case 'Enter':
        if (!id || !model.boxes.has(id)) return;
        e.preventDefault();
        editors.get(id)?.view.focus();
        return;
      case 'ContextMenu':
      case 'F10':
        if (!id || (e.key === 'F10' && !e.shiftKey)) return;
        e.preventDefault();
        {
          const button = frameOf(id)?.querySelector<HTMLElement>('.grip-menu');
          if (button) openMenu(id, button);
        }
        return;
    }
  }

  // ---- Inserting (the insert bar) ----

  /** The middle of what is in view, for a new box. */
  function centre(): { x: number; y: number } {
    return centrePlacement(
      { left: scroller?.scrollLeft ?? 0, top: scroller?.scrollTop ?? 0 },
      { w: scroller?.clientWidth ?? 0, h: scroller?.clientHeight ?? 0 },
      canvasEl?.offsetTop ?? 0,
      snapOn,
      ruled
    );
  }

  /** A new box at `at`, made when the insert puts something in it (with the caret, unless `focus: false`). */
  function newBox(at: { x: number; y: number }): Extract<InsertTarget, { kind: 'new' }> {
    return {
      kind: 'new',
      at,
      create: (doc, { focus = true } = {}) => {
        const box = model.make(at, doc);
        if (focus) caret = { id: box.id, x: -1, y: -1 };
        return box.id;
      },
    };
  }

  /** Where an insert goes now: the box being typed in, or a new box in the middle of the view. */
  export function insertTarget(): Extract<InsertTarget, { kind: 'box' | 'new' }> {
    const editor = focusedId ? editors.get(focusedId) : undefined;
    if (focusedId && editor) return { kind: 'box', id: focusedId, editor };
    return newBox(centre());
  }

  export function insert(kind: InsertKind) {
    const target = insertTarget();
    const was = target.kind === 'box' ? model.boxes.get(target.id) : undefined;
    const where = was ? { x: was.x, y: was.y } : null;
    // Where a later insert goes in the box: after a selected node (never over it), else the caret's end
    const pos = target.kind === 'box' ? target.editor.view.state.selection.to : 0;
    INSERTERS[kind]?.(target, {
      services,
      later: () => {
        if (target.kind !== 'box') return target;
        const editor = editors.get(target.id);
        if (editor) return { kind: 'box', id: target.id, editor };
        // The page closed meanwhile, the box is still there: into its document
        if (model.boxes.has(target.id)) return { kind: 'doc', id: target.id, put: (node) => placeInBox(target.id, node, pos) };
        // The box went (an empty one, left): a new box where it was
        return newBox(where ?? centre());
      },
      draftTarget: target.kind === 'box' ? { kind: 'box', boxId: target.id, pos } : { kind: 'point', ...target.at },
    });
  }

  // ---- Files dropped on the page ----

  function dragover(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    // Taken here (not opened by the browser, which would leave the app)
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  /** Files dropped outside a box's text: the diagrams and images among them, in a new box at the drop point. */
  function drop(e: DragEvent) {
    const files = filesOf(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    // A box's text took it (its own drop, at the drop point in the text)
    if (!canvasEl || (e.target as Element | null)?.closest?.('.ProseMirror')) return;
    const r = canvasEl.getBoundingClientRect();
    const at = pointToBox({ x: e.clientX - r.left, y: e.clientY - r.top }, snapOn && !e.altKey, ruled);
    void (async () => {
      const nodes = await nodesFor(await incomingOf({ files }), services);
      if (nodes.length) model.make(at, { type: 'doc', content: nodes.map((n) => n.toJSON()) });
    })();
  }
</script>

{#if notes}
  <div class="page-notes" class:is-scrolled={down}>
    {#if page.deletedAt}
      <div class="page-note" role="status">
        <Icon name="delete" size={20} />
        <p>This page is in Trash.</p>
        <Button variant="tonal" small icon="restore_from_trash" disabled={restoring} onclick={() => void restore()}>Restore</Button>
      </div>
    {/if}
    {#if !saver.persistent}
      <div class="page-note" role="note">
        <Icon name="info" size={20} />
        <p>Changes can’t be kept if this tab closes.</p>
      </div>
    {/if}
  </div>
{/if}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={scroller}
  class="sheet-scroll"
  class:more-l={fade.left}
  class:more-r={fade.right}
  onscroll={scrolled}
  onkeydown={keydown}
  ondragover={dragover}
  ondrop={drop}
>
  <div class="page">
    <PageHeader bind:this={header} {page} spellcheck={app.settings.editor.spellcheck} />
    <Canvas
      bind:this={canvas}
      bind:el={canvasEl}
      {model}
      {selection}
      settings={app.settings}
      {services}
      {scroller}
      {viewport}
      {focusedId}
      menuFor={menu?.id ?? null}
      oncreate={create}
      onready={ready}
      onchange={(id, doc, empty) => model.typed(id, doc, empty)}
      onfocus={focusChange}
      onmenu={openMenu}
      onframe={focusFrame}
      onkeep={(id) => model.keep(id)}
      ondeletecopy={(id) => deleteBoxes([id])}
    />
  </div>
</div>

<p class="vh" role="status" aria-live="polite">{selectionStatus}</p>

<FormatBar editor={formatEditor} bounds={scroller} />

<FindBar bind:this={findBar} {model} {editors} {scroller} onfocuspage={focusPage} host={findHost} />

{#if editing && DiagramEditor}
  {#each [editing] as session (session.key)}
    <DiagramEditor
      id={session.id}
      mode={editorMode()}
      oninsert={(meta) => {
        diagrams.set(meta);
        session.insert(meta.id);
      }}
      onconflict={diagramConflict}
      onsaved={(meta) => diagrams.set(meta)}
      local={session.local}
      ondiscarded={session.ondiscarded}
      onclose={() => {
        if (editing?.key === session.key) editing = null;
      }}
    />
  {/each}
{/if}

{#if menu}
  <Menu
    anchor={menu?.at ? null : (menu?.anchor ?? null)}
    at={menu?.at ?? null}
    entries={menuEntries}
    label="Box options"
    returnFocus={menuReturn}
    onclose={() => (menu = null)}
  />
{/if}

<style>
  .sheet-scroll {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    /* A layer of its own: without it, Chromium paints the masked sheet (below) black while a code
       block's sticky line numbers sit inside it */
    will-change: transform;
  }

  /* The page goes on past the clipped edge: it fades rather than cutting a box off. What pins to the
     visible right edge (a code block's Copy) stays clear of the fade: --sheet-fade-r */
  .sheet-scroll.more-r {
    --sheet-fade-r: 72px;
    mask-image: linear-gradient(to right, #000 calc(100% - 72px), transparent calc(100% - 4px));
  }

  .sheet-scroll.more-l {
    mask-image: linear-gradient(to left, #000 calc(100% - 48px), transparent calc(100% - 4px));
  }

  .sheet-scroll.more-l.more-r {
    --sheet-fade-r: 48px;
    mask-image: linear-gradient(to right, transparent 4px, #000 48px, #000 calc(100% - 48px), transparent calc(100% - 4px));
  }

  .page-notes {
    position: relative;
    z-index: 2;
    display: grid;
    flex: none;
    gap: 8px;
    padding: 8px 32px;
    transition: box-shadow var(--dur-short4) linear;
  }

  .page-notes.is-scrolled {
    box-shadow: 0 1px 0 var(--md-sys-color-outline-variant);
  }

  .page-note {
    display: flex;
    max-width: 960px;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    padding: 4px 8px 4px 16px;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface-variant);
  }

  .page-note p {
    flex: 1 1 auto;
    margin: 0;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  .page {
    position: relative;
    display: flex;
    flex-direction: column;
    width: max-content;
    min-width: 100%;
    min-height: 100%;
  }
</style>
