<!--
  The navigation cascade: the notebooks drawer (or rail), and the sections
  and pages of the open notebook and section in one lighter panel. Selecting
  moves right along the cascade (the address follows; a section opens at its
  last page). Each column is resizable at its right edge.

  This wires the lists to what they do (actions.ts): naming in place, the
  row menus (Rename, Colour, Move to…, Delete), the colour grid, the Move
  dialog, notebook and section drags (reorder), and page drags: in the list
  to reorder and nest (tree.ts works out where a drop lands), onto another
  section to move there, resting on a notebook to see its sections. The app's shortcuts for pages call the
  functions this exports (`newPage`, `nest`, `unnest`).
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Id, Notebook, Page, Section } from '@daedalus/shared';
  import type { NavMode, NavWidths } from '../lib/prefs.ts';
  import { router } from '../lib/router.svelte.ts';
  import { app } from '../lib/state.svelte.ts';
  import type { RowMenuAt } from '../types.ts';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';
  import SwatchPicker from '../ui/SwatchPicker.svelte';
  import { snackbar } from '../ui/snackbar.svelte.ts';
  import * as act from './actions.ts';
  import ColResize from './ColResize.svelte';
  import type { DragReorderOptions } from './dragReorder.ts';
  import MoveDialog from './MoveDialog.svelte';
  import NotebookList from './NotebookList.svelte';
  import PageList from './PageList.svelte';
  import SectionList from './SectionList.svelte';
  import {
    buildTree,
    childrenOf,
    flatten,
    isSamePlace,
    isSameSpot,
    nestTarget,
    outdentTarget,
    placeDrop,
    siblingMove,
    stepAfter,
    subtreeIds,
  } from './tree.ts';

  interface Props {
    mode: NavMode;
    widths: NavWidths;
    /** Pages whose subpages are folded away. */
    collapsed: Id[];
    reduced?: boolean;
    oncollapse: (collapsed: Id[]) => void;
    onresize: (key: keyof NavWidths, width: number, save: boolean) => void;
    /** Open the drawer from the rail, to name a notebook in it. */
    onexpand: () => void;
  }

  let { mode, widths, collapsed, reduced = false, oncollapse, onresize, onexpand }: Props = $props();

  // ---- What the lists show ----

  /** While a page is dragged: the notebook it rests on shows its sections. */
  let peek = $state<Id | null>(null);
  /** While a page is dragged: its section, whose list it came from. */
  let dragFrom = $state<Id | null>(null);

  const current = $derived(app.current);
  const shownNotebook = $derived(peek && app.notebooks.has(peek) ? peek : current.notebookId);
  const sections = $derived(app.sectionsOf(shownNotebook));
  const sectionPages = $derived(app.pagesOf(current.sectionId));
  const folded = $derived(new Set(collapsed));
  const rows = $derived(flatten(buildTree(sectionPages), folded));

  // The open page is never folded away: its pages above open
  $effect(() => {
    const id = current.pageId;
    if (!id) return;
    untrack(() => {
      const above = new Set<Id>();
      for (let p = app.pages.get(id); p?.parentPageId; p = app.pages.get(p.parentPageId)) above.add(p.parentPageId);
      if (collapsed.some((c) => above.has(c))) oncollapse(collapsed.filter((c) => !above.has(c)));
    });
  });

  function toggle(page: Page, open?: boolean) {
    const isOpen = !folded.has(page.id);
    if (open === isOpen) return;
    oncollapse(isOpen ? [...collapsed, page.id] : collapsed.filter((id) => id !== page.id));
  }

  // ---- Opening ----

  function openNotebook(nb: Notebook) {
    if (nb.id !== current.notebookId) router.go({ name: 'notebook', notebookId: nb.id });
  }

  function openSection(section: Section) {
    if (section.id !== current.sectionId) router.go({ name: 'section', notebookId: section.notebookId, sectionId: section.id });
  }

  function openPage(page: Page) {
    const section = app.sections.get(page.sectionId);
    if (section) router.go({ name: 'page', notebookId: section.notebookId, sectionId: section.id, pageId: page.id });
  }

  // ---- Naming in place ----

  type Kind = 'notebook' | 'section' | 'page';
  let editing = $state<{ kind: Kind; id: Id | 'new' } | null>(null);

  const editingOf = (kind: Kind) => (editing?.kind === kind ? editing.id : null);

  function startEdit(kind: Kind, id: Id | 'new') {
    if (kind === 'notebook' && mode === 'rail') onexpand();
    editing = { kind, id };
  }

  /** Focus a row again once its field has gone, unless focus went somewhere on purpose. */
  async function refocus(id: Id | null) {
    await tick();
    const active = document.activeElement;
    if (id && (!active || active === document.body)) document.querySelector<HTMLElement>(`[data-nav-col] [data-id="${CSS.escape(id)}"]`)?.focus();
  }

  function cancelEdit() {
    const id = editing?.id;
    editing = null;
    void refocus(id && id !== 'new' ? id : null);
  }

  async function saveNotebook(id: Id | 'new', name: string) {
    editing = null;
    const nb = id === 'new' ? await act.createNotebook(name) : app.notebooks.get(id);
    if (nb && id !== 'new') await act.renameNotebook(nb, name);
    void refocus(nb?.id ?? null);
  }

  async function saveSection(id: Id | 'new', name: string) {
    editing = null;
    const notebookId = current.notebookId;
    if (!notebookId) return;
    const section = id === 'new' ? await act.createSection(notebookId, name) : app.sections.get(id);
    if (section && id !== 'new') await act.renameSection(section, name);
    void refocus(section?.id ?? null);
  }

  async function savePage(page: Page, title: string) {
    editing = null;
    const latest = app.pages.get(page.id);
    if (latest) await act.renamePage(latest, title);
    void refocus(page.id);
  }

  // ---- Row menus, the colour grid, the Move dialog ----

  let menu = $state<{ label: string; entries: MenuEntry[]; at: RowMenuAt; row: HTMLElement | null } | null>(null);
  let colour = $state<{ kind: 'notebook' | 'section'; id: Id; anchor: HTMLElement } | null>(null);
  let moving = $state<Page | null>(null);

  /** The row a menu belongs to (the menu may hang from its more button). */
  function rowOf(el: HTMLElement): HTMLElement | null {
    const li = el.closest('li');
    return li?.matches('[data-id]') ? li : (li?.querySelector<HTMLElement>('[data-id]') ?? null);
  }

  function openMenu(label: string, at: RowMenuAt, entries: MenuEntry[]) {
    menu = { label, entries, at, row: rowOf(at.anchor) };
  }

  function notebookMenu(nb: Notebook, at: RowMenuAt) {
    openMenu(nb.name, at, [
      { kind: 'item', label: 'Rename', icon: 'edit', onselect: () => startEdit('notebook', nb.id) },
      { kind: 'item', label: 'Colour', icon: 'palette', onselect: () => (colour = { kind: 'notebook', id: nb.id, anchor: rowOf(at.anchor) ?? at.anchor }) },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', icon: 'delete', danger: true, onselect: () => void act.trash('notebook', nb) },
    ]);
  }

  function sectionMenu(section: Section, at: RowMenuAt) {
    openMenu(section.name, at, [
      { kind: 'item', label: 'Rename', icon: 'edit', onselect: () => startEdit('section', section.id) },
      { kind: 'item', label: 'Colour', icon: 'palette', onselect: () => (colour = { kind: 'section', id: section.id, anchor: rowOf(at.anchor) ?? at.anchor }) },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', icon: 'delete', danger: true, onselect: () => void act.trash('section', section) },
    ]);
  }

  function pageMenu(page: Page, at: RowMenuAt) {
    openMenu(page.title || 'Untitled page', at, [
      { kind: 'item', label: 'Rename', icon: 'edit', onselect: () => startEdit('page', page.id) },
      { kind: 'item', label: 'Move to…', icon: 'folder_open', onselect: () => (moving = page) },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', icon: 'delete', danger: true, onselect: () => void act.trash('page', page) },
    ]);
  }

  const colourRow = $derived(colour ? (colour.kind === 'notebook' ? app.notebooks.get(colour.id) : app.sections.get(colour.id)) : undefined);

  function pickColour(key: Notebook['color']) {
    const target = colour;
    if (!target) return;
    if (target.kind === 'notebook') {
      const nb = app.notebooks.get(target.id);
      if (nb) void act.colourNotebook(nb, key);
    } else {
      const section = app.sections.get(target.id);
      if (section) void act.colourSection(section, key);
    }
  }

  /** To the end of a section's top level, with its subpages. */
  async function moveToSection(page: Page, sectionId: Id) {
    const latest = app.pages.get(page.id) ?? page;
    if (latest.sectionId === sectionId) return;
    const last = childrenOf(app.pagesOf(sectionId), null).at(-1);
    await act.movePage(latest, { sectionId, parentPageId: null, after: last?.id ?? null });
  }

  // ---- Page drags ----

  function project(id: Id, after: Id | null, delta: -1 | 0 | 1) {
    const r = placeDrop(rows, sectionPages, id, after, delta);
    return r.ok ? { depth: r.place.depth, ok: true } : { depth: r.depth, ok: false };
  }

  /** Move a page where a drop or a key put it; refused past two levels; its new parent opens. */
  function place(page: Page, to: { parentPageId: Id | null; after: Id | null }) {
    const sectionId = page.sectionId;
    if (isSamePlace(app.pagesOf(sectionId), page.id, { ...to, depth: 0 })) return;
    if (to.parentPageId) toggle(app.pages.get(to.parentPageId) ?? page, true);
    void act.movePage(page, { sectionId, ...to });
  }

  const drag: DragReorderOptions = {
    onDrop(id, after, delta) {
      const page = app.pages.get(id);
      if (!page) return;
      const r = placeDrop(rows, sectionPages, id, after, delta);
      if (!r.ok) snackbar.show({ text: act.TOO_DEEP });
      else place(page, r.place);
    },
    carried: (id) => subtreeIds(sectionPages, id).slice(1),
    project,
    dropTargets: '[data-nav-col] [data-drop]',
    onDropOn(id, target) {
      const page = app.pages.get(id);
      if (page && target.dataset.drop) void moveToSection(page, target.dataset.drop);
    },
    springTargets: '[data-nav-col] [data-spring]',
    onSpring: (target) => (peek = target.dataset.spring ?? null),
    onStart: () => (dragFrom = current.sectionId),
    onEnd: () => {
      dragFrom = null;
      peek = null;
    },
    reduced: () => reduced,
  };

  // ---- Notebook and section reorder ----

  /** These lists have no levels (a step sideways means nothing); a press on a row's button drags it, one on its more button doesn't. */
  const flat = { ignore: 'input, textarea, .row-more, [data-no-drag]', reduced: () => reduced };

  function reorderNotebook(nb: Notebook, after: Id | null) {
    if (!isSameSpot(app.notebookList, nb.id, after)) void act.reorderNotebook(nb, after);
  }

  function reorderSection(section: Section, after: Id | null) {
    if (!isSameSpot(app.sectionsOf(section.notebookId), section.id, after)) void act.reorderSection(section, after);
  }

  const notebookDrag: DragReorderOptions = {
    ...flat,
    lineStart: 18,
    onDrop(id, after) {
      const nb = app.notebooks.get(id);
      if (nb) reorderNotebook(nb, after);
    },
  };

  const sectionDrag: DragReorderOptions = {
    ...flat,
    lineStart: 20,
    onDrop(id, after) {
      const section = app.sections.get(id);
      if (section) reorderSection(section, after);
    },
  };

  function stepNotebook(nb: Notebook, step: -1 | 1) {
    const after = stepAfter(app.notebookList, nb.id, step);
    if (after === undefined) return;
    reorderNotebook(nb, after);
    void refocus(nb.id);
  }

  function stepSection(section: Section, step: -1 | 1) {
    const after = stepAfter(app.sectionsOf(section.notebookId), section.id, step);
    if (after === undefined) return;
    reorderSection(section, after);
    void refocus(section.id);
  }

  // ---- The app's page shortcuts ----

  /** Ctrl+Alt+N: a new page right after the open one, at its level (or at the end of the open section). */
  export function newPage(): void {
    const sectionId = current.sectionId;
    if (!sectionId) return;
    const open = current.pageId ? app.pages.get(current.pageId) : undefined;
    void act.createPage(sectionId, open);
  }

  /** Ctrl+Alt+]: the open page under the page above it. */
  export function nest(): void {
    const page = current.pageId ? app.pages.get(current.pageId) : undefined;
    if (!page) return;
    const target = nestTarget(app.pagesOf(page.sectionId), page.id);
    if (!target) return;
    if (!target.ok) snackbar.show({ text: act.TOO_DEEP });
    else place(page, target.place);
  }

  /** Ctrl+Alt+[: the open page one level out. */
  export function unnest(): void {
    const page = current.pageId ? app.pages.get(current.pageId) : undefined;
    const target = page && outdentTarget(app.pagesOf(page.sectionId), page.id);
    if (page && target) place(page, target);
  }

  function sibling(page: Page, step: -1 | 1) {
    const target = siblingMove(app.pagesOf(page.sectionId), page.id, step);
    if (target) place(page, target);
  }

  const newNotebookColour = $derived(act.nextColour(app.notebookList.map((n) => n.color)));
  const newSectionColour = $derived(act.nextColour(sections.map((s) => s.color)));
</script>

<NotebookList
  notebooks={app.notebookList}
  currentId={current.notebookId}
  {mode}
  editing={editingOf('notebook')}
  newColour={newNotebookColour}
  onopen={openNotebook}
  onmenu={notebookMenu}
  onrename={(nb) => startEdit('notebook', nb.id)}
  oncreate={() => startEdit('notebook', 'new')}
  onsave={(id, name) => void saveNotebook(id, name)}
  oncancel={cancelEdit}
  drag={notebookDrag}
  onstep={stepNotebook}
>
  {#snippet edge()}
    {#if mode === 'full'}
      <ColResize key="notebooks" label="notebooks" width={widths.notebooks} right="0" {onresize} />
    {/if}
  {/snippet}
</NotebookList>

<div class="lists" class:hidden={mode === 'hidden'} data-nav-col>
  <div class="lists-panel">
    <SectionList
      {sections}
      currentId={current.sectionId}
      disabled={!shownNotebook}
      editing={editingOf('section')}
      newColour={newSectionColour}
      {dragFrom}
      onopen={openSection}
      onmenu={sectionMenu}
      onrename={(s) => startEdit('section', s.id)}
      oncreate={() => startEdit('section', 'new')}
      onsave={(id, name) => void saveSection(id, name)}
      oncancel={cancelEdit}
      drag={sectionDrag}
      onstep={stepSection}
    />
    <PageList
      {rows}
      currentId={current.pageId}
      collapsed={folded}
      disabled={!current.sectionId}
      editing={editingOf('page') as Id | null}
      {drag}
      onopen={openPage}
      ontoggle={toggle}
      onmenu={pageMenu}
      onrename={(p) => startEdit('page', p.id)}
      onsibling={sibling}
      oncreate={() => current.sectionId && void act.createPage(current.sectionId)}
      onsave={(page, title) => void savePage(page, title)}
      oncancel={cancelEdit}
    />
  </div>
  <ColResize key="sections" label="sections" width={widths.sections} line left="calc(var(--sec-w) - 4px)" {onresize} />
  <ColResize key="pages" label="pages" width={widths.pages} right="-8px" {onresize} />
</div>

{#if menu}
  <!-- Read through ?. : the menu's props are read once more while it closes, after it is gone here -->
  <Menu
    anchor={menu?.at.at ? null : (menu?.at.anchor ?? null)}
    at={menu?.at.at ?? null}
    entries={menu?.entries ?? []}
    label={menu?.label ?? ''}
    returnFocus={menu?.row ?? null}
    {reduced}
    onclose={() => (menu = null)}
  />
{/if}

{#if colour && colourRow}
  <SwatchPicker
    value={colourRow?.color ?? null}
    anchor={colour?.anchor ?? null}
    label="Colour"
    onchange={pickColour}
    onclose={() => (colour = null)}
  />
{/if}

{#if moving}
  <MoveDialog
    page={moving}
    subpages={moving ? subtreeIds(app.pagesOf(moving.sectionId), moving.id).length - 1 : 0}
    notebooks={app.notebookList}
    sectionsOf={(id) => app.sectionsOf(id)}
    {reduced}
    onmove={(sectionId) => {
      const page = moving;
      moving = null;
      if (page) void moveToSection(page, sectionId);
    }}
    onclose={() => (moving = null)}
  />
{/if}

<style>
  /* Sections and pages: one lighter panel, two columns; the handles sit on its edges */
  .lists {
    position: relative;
    min-width: 0;
    min-height: 0;
    margin: 0 8px 8px 0;
  }

  .lists.hidden {
    visibility: hidden;
  }

  .lists-panel {
    display: grid;
    grid-template-columns: var(--sec-w) var(--pg-w);
    height: 100%;
    min-width: 0;
    overflow: hidden;
    border-radius: var(--shape-xl);
    background: var(--nav-bg);
  }
</style>
