<!--
  One box on the page: its editor, and the chrome that shows only on hover,
  focus or selection — the grip strip along the top (drag it to move the box;
  a press selects it, Shift+press adds it to the selection), the box menu at
  the grip's right end, and the handle on the right edge that sets a width.
  Height always follows the content. A box without a set width grows with
  its text up to 640 px (1000 px when it holds a code block or diagram).

  A conflict copy carries the conflict chip above its text (Keep this copy,
  Delete copy), with the time its text was typed here. A box the server
  refuses (too large, or not a document it takes) is marked with the same
  ring and a note on its top edge saying why (out of the box's flow, so
  the box keeps its height); its text stays here until it is changed.

  For assistive tech each box is a group named by its first line
  (boxName.ts), described as "box", and "Selected" while it is; the page
  says what the keys do once one is selected.

  The page above owns geometry, selection and saving; this frame reports
  presses, the editor's changes and focus, and its rendered size. A newer
  document from the server goes into the editor keeping its caret; the page
  only hands one down when nothing typed here is waiting to be saved.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { WIDE_AUTO_MAX, type Box, type DocJSON, type Settings } from '@daedalus/shared';
  import { createBoxEditor, type BoxEditorHandle, type EditorServices } from '../editor/createBoxEditor.ts';
  import { REFUSED, TOO_LARGE, type Refusal } from '../sync/saver.svelte.ts';
  import Icon from '../ui/Icon.svelte';
  import ConflictChip from './ConflictChip.svelte';
  import { boxName } from './boxName.ts';
  import { autoMaxWidth } from './geometry.ts';
  import type { Size } from '../types.ts';

  interface Props {
    box: Box;
    selected: boolean;
    /** Being typed in (also while a menu opened from its text has focus). */
    focused?: boolean;
    /** Being dragged: lifted, with the selected ring. */
    dragging: boolean;
    /** Its place in the stack (the focused and dragged boxes go on top). */
    layer: number;
    menuOpen: boolean;
    /** Why the server refused it (over the 5 MB limit, or not a document it takes): kept here, not saved. */
    refused: Refusal | null;
    /** A conflict copy made here: when its text was typed (else the chip says when the copy was made). */
    editedAt?: string;
    settings: Settings;
    services: EditorServices;
    onready: (editor: BoxEditorHandle | null) => void;
    onchange: (doc: DocJSON, empty: boolean) => void;
    onfocus: (focused: boolean, empty: boolean) => void;
    /** A press on the grip (move) or the right edge (resize). */
    onpress: (e: PointerEvent, mode: 'move' | 'resize') => void;
    /** The box menu: from its button, or at the pointer (a right click on the grip). */
    onmenu: (anchor: HTMLElement, at?: { x: number; y: number }) => void;
    onsize: (size: Size) => void;
    /** A conflict copy's two actions. */
    onkeep: () => void;
    ondeletecopy: () => void;
  }

  let {
    box,
    selected,
    focused = false,
    dragging,
    layer,
    menuOpen,
    refused,
    editedAt,
    settings,
    services,
    onready,
    onchange,
    onfocus,
    onpress,
    onmenu,
    onsize,
    onkeep,
    ondeletecopy,
  }: Props = $props();

  let frame: HTMLDivElement;
  let mount: HTMLDivElement;
  let menuButton: HTMLButtonElement;
  let editor: BoxEditorHandle | null = null;
  /** The document this editor last sent up: when `box.doc` is something else, it came from elsewhere. */
  let emitted: DocJSON | null = null;

  const wide = $derived(autoMaxWidth(box.doc) === WIDE_AUTO_MAX);
  const name = $derived(boxName(box.doc));

  onMount(() => {
    editor = createBoxEditor({
      mount,
      doc: box.doc,
      settings,
      services,
      onChange: (doc) => {
        emitted = doc;
        onchange(doc, editor?.isEmpty() ?? false);
      },
      onFocus: (focused) => onfocus(focused, editor?.isEmpty() ?? false),
    });
    emitted = box.doc;
    onready(editor);

    const observer = new ResizeObserver(() => onsize({ w: frame.offsetWidth, h: frame.offsetHeight }));
    observer.observe(frame);
    return () => {
      observer.disconnect();
      onready(null);
      editor?.destroy();
      editor = null;
    };
  });

  // Settings changed while the box is open (spell-check in the text; line numbers, indent width and font size in code)
  $effect(() => {
    const current = settings;
    void [current.editor.spellcheck, current.editor.lineNumbers, current.editor.indentWidth, current.page.codeFontSize];
    editor?.setSettings(current);
  });

  // A newer document from the server (another tab, an undo): into the editor
  $effect(() => {
    const doc = box.doc;
    if (editor && doc !== emitted) {
      emitted = doc;
      editor.setDoc(doc);
    }
  });

  /** A press on the box's padding, around the text: the caret goes to the nearest place. */
  function pressBody(e: PointerEvent) {
    if (e.button !== 0) return;
    if ((e.target as Element).closest('.grip, .rz, .ProseMirror, .conflict')) return;
    editor?.focusAt(e.clientX, e.clientY);
  }

  /** Outside the text, a press doesn't move focus or start a text selection (the page decides where focus goes). */
  function holdFocus(e: MouseEvent) {
    if (!(e.target as Element).closest('.ProseMirror')) e.preventDefault();
  }

  function pressGrip(e: PointerEvent) {
    if ((e.target as Element).closest('.grip-menu')) return;
    onpress(e, 'move');
  }

  function gripMenu(e: MouseEvent) {
    e.preventDefault();
    onmenu(menuButton, { x: e.clientX, y: e.clientY });
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={frame}
  class="box"
  class:is-wide={wide}
  class:has-w={box.width !== null}
  class:is-sel={selected || dragging}
  class:is-focused={focused}
  class:is-drag={dragging}
  class:is-conflict={!!box.conflictOf || !!refused}
  data-id={box.id}
  role="group"
  aria-roledescription="box"
  aria-label={box.conflictOf ? `Conflicting copy: ${name}` : name}
  aria-describedby={[selected && `sel-${box.id}`, refused && `refused-${box.id}`].filter(Boolean).join(' ') || undefined}
  tabindex="-1"
  style:left="{box.x}px"
  style:top="{box.y}px"
  style:width={box.width === null ? null : `${box.width}px`}
  style:z-index={layer}
  onpointerdown={pressBody}
  onmousedown={holdFocus}
>
  <!-- A pointer handle: with the keyboard, a selected box moves with the arrow keys, Shift+Left and Shift+Right set
       its width, and its menu opens with Shift+F10 -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="grip" onpointerdown={pressGrip} oncontextmenu={gripMenu}>
    <span class="grip-handle" aria-hidden="true"></span>
    <button
      bind:this={menuButton}
      type="button"
      class="grip-menu"
      aria-label="Box options"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      tabindex="-1"
      onclick={() => onmenu(menuButton)}
    >
      <Icon name="more_horiz" size={16} />
    </button>
  </div>
  {#if box.conflictOf}
    <ConflictChip at={editedAt ?? box.createdAt} {onkeep} ondelete={ondeletecopy} />
  {/if}
  {#if selected}<span id="sel-{box.id}" hidden>Selected</span>{/if}
  {#if refused}
    <p id="refused-{box.id}" class="refused">
      <Icon name="cloud_alert" size={16} /><span>{refused === 'too_large' ? TOO_LARGE : REFUSED}</span>
    </p>
  {/if}
  <div class="box-body" bind:this={mount}></div>
  <span class="rz" aria-hidden="true" onpointerdown={(e) => onpress(e, 'resize')}></span>
</div>

<style>
  .box {
    position: absolute;
    width: max-content;
    min-width: 120px;
    max-width: 640px;
    padding: var(--box-pad-top) var(--box-pad) var(--box-pad);
    border-radius: var(--shape-md);
    outline: 0;
    cursor: auto;
    transition: box-shadow var(--dur-short2) linear;
  }

  .box.is-wide {
    max-width: 1000px;
  }

  .box.has-w {
    max-width: none;
  }

  /* Chromeless at rest; a hairline on hover, a stronger one while it is being typed in */
  .box:hover {
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline-variant);
  }

  /* Being typed in: lifted over any box it overlaps, so its own text is the one that reads (a menu opened from its
     text, rendered elsewhere, still counts) */
  .box:focus-within,
  .box.is-focused {
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline);
    background: var(--sheet);
  }

  /* Selected: a 2 px primary ring outside the box */
  .box.is-sel {
    box-shadow: 0 0 0 2px var(--md-sys-color-primary);
  }

  /* Dragged: the ring, lifted (elevation 4) on the sheet's own surface */
  .box.is-drag {
    box-shadow: 0 0 0 2px var(--md-sys-color-primary), var(--elev-4);
    background: var(--sheet);
    cursor: grabbing;
  }

  .box.is-conflict,
  .box.is-conflict:hover {
    box-shadow: inset 0 0 0 1px var(--warn-ring);
  }

  .box.is-conflict.is-sel {
    box-shadow: 0 0 0 2px var(--md-sys-color-primary);
  }

  /* Found: a search result opened here (search/jump.ts). The ring shows for a moment, out of a halo that
     settles onto it; with motion reduced it only shows, then goes */
  .box:global(.is-found) {
    box-shadow: 0 0 0 2px var(--md-sys-color-primary);
    animation: found var(--dur-long1) var(--ease-emphasized-decel);
  }

  @keyframes found {
    from {
      box-shadow:
        0 0 0 2px var(--md-sys-color-primary),
        0 0 0 12px color-mix(in srgb, var(--md-sys-color-primary) 24%, transparent);
    }
  }

  /* ---- The grip strip: the top 16 px of the box ---- */
  .grip {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    height: var(--box-pad-top);
    border-radius: var(--shape-md) var(--shape-md) 0 0;
    background: var(--grip-bg);
    opacity: 0;
    cursor: grab;
    touch-action: none;
    user-select: none;
    transition:
      opacity var(--dur-short2) linear,
      background-color var(--dur-short2) linear;
  }

  .grip-handle {
    width: 32px;
    height: 4px;
    border-radius: 2px;
    background: var(--md-sys-color-on-surface-3);
    opacity: 0.7;
  }

  .grip-menu {
    position: absolute;
    top: 0;
    right: 6px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 16px;
    padding: 0;
    border: 0;
    border-radius: var(--shape-sm);
    background: transparent;
    color: var(--md-sys-color-on-surface-variant);
  }

  .grip-menu:hover,
  .grip-menu[aria-expanded='true'] {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 10%, transparent);
  }

  .box:hover > .grip,
  .box:focus-within > .grip,
  .box.is-focused > .grip,
  .box:focus > .grip,
  .box.is-sel > .grip {
    opacity: 1;
  }

  .box.is-sel > .grip {
    background: var(--md-sys-color-primary-container);
  }

  .box.is-sel > .grip .grip-handle {
    background: var(--md-sys-color-on-primary-container);
    opacity: 1;
  }

  .box.is-sel > .grip .grip-menu {
    color: var(--md-sys-color-on-primary-container);
  }

  .box.is-conflict > .grip {
    background: var(--warn-bg);
  }

  /* Why it isn't saved: the conflict chip's look, on the box's top edge and out of its flow, so the box keeps its
     height and runs into no box below. Its foot stays 2 px above the text (which starts 16 px down); a chip that
     wraps in a narrow box grows upwards. It holds nothing to press, so a press on it goes to the grip under it */
  .refused {
    position: absolute;
    bottom: calc(100% - var(--box-pad-top) + 2px);
    left: var(--box-pad);
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    width: max-content;
    max-width: max(calc(100% - 2 * var(--box-pad)), 280px);
    margin: 0;
    padding: 6px 12px 6px 8px;
    border-radius: var(--shape-sm);
    background: var(--warn-bg);
    box-shadow: var(--elev-1);
    color: var(--warn-fg);
    font: 500 12px/16px var(--font-ui);
    user-select: none;
    pointer-events: none;
  }

  /* ---- The right edge: drag it to set a width ---- */
  .rz {
    position: absolute;
    top: 50%;
    right: -5px;
    display: grid;
    place-items: center;
    width: 10px;
    height: 32px;
    margin-top: -8px;
    opacity: 0;
    cursor: ew-resize;
    touch-action: none;
    transition: opacity var(--dur-short2) linear;
  }

  .rz::after {
    content: '';
    width: 4px;
    height: 24px;
    border-radius: 2px;
    background: var(--md-sys-color-outline-strong);
  }

  .box:hover > .rz,
  .box.is-sel > .rz {
    opacity: 1;
  }

  .box.is-sel > .rz::after {
    background: var(--md-sys-color-primary);
  }

  /* ---- The text: body 16/24 ---- */
  .box-body :global(.box-doc) {
    min-height: 24px;
    outline: 0;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    overflow-wrap: anywhere;
  }

  .box-body :global(.box-doc p) {
    min-height: 24px;
  }

  .box-body :global(.box-doc strong) {
    font-weight: 600;
  }

  /* Headings: a 1.125–1.25 step over the body, more room above than below */
  .box-body :global(.box-doc :is(h1, h2, h3)) {
    margin: 12px 0 4px;
    color: var(--md-sys-color-on-surface);
    text-wrap: balance;
  }

  .box-body :global(.box-doc h1) {
    font: 500 24px/32px var(--font-ui);
  }

  .box-body :global(.box-doc h2) {
    font: 500 20px/28px var(--font-ui);
  }

  .box-body :global(.box-doc h3) {
    font: 600 18px/24px var(--font-ui);
  }

  .box-body :global(.box-doc > :is(h1, h2, h3):first-child) {
    margin-top: 0;
  }

  /* Lists: 24 px in, the markers quieter than the text */
  .box-body :global(.box-doc :is(ul, ol)) {
    margin: 4px 0;
    padding-left: 24px;
  }

  .box-body :global(.box-doc li) {
    margin: 2px 0;
  }

  .box-body :global(.box-doc li::marker) {
    color: var(--md-sys-color-on-surface-3);
    font-variant-numeric: tabular-nums;
  }

  .box-body :global(.box-doc li > :is(ul, ol)) {
    margin: 2px 0 0;
  }

  /* Checklist: an M3 checkbox (18 px, 2 px corners) on the first line of each item */
  .box-body :global(.box-doc ul[data-task-list]) {
    padding-left: 0;
    list-style: none;
  }

  .box-body :global(.box-doc li[data-task-item]) {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }

  .box-body :global(.box-doc .task-check) {
    display: grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 24px;
    cursor: pointer;
    user-select: none;
  }

  .box-body :global(.box-doc .task-check input) {
    appearance: none;
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    margin: 0;
    border: 2px solid var(--md-sys-color-on-surface-variant);
    border-radius: 2px;
    background: transparent;
    cursor: pointer;
    transition:
      background-color var(--dur-short2) linear,
      border-color var(--dur-short2) linear;
  }

  .box-body :global(.box-doc .task-check input::after) {
    content: '';
    width: 14px;
    height: 14px;
    background: var(--md-sys-color-on-primary);
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'%3E%3Cpath d='M378-246 154-470l43-43 181 181 384-384 43 43-427 427Z'/%3E%3C/svg%3E") center / 14px no-repeat;
    opacity: 0;
  }

  .box-body :global(.box-doc .task-check input:checked) {
    border-color: var(--md-sys-color-primary);
    background: var(--md-sys-color-primary);
  }

  .box-body :global(.box-doc .task-check input:checked::after) {
    opacity: 1;
  }

  .box-body :global(.box-doc .task-check:hover input) {
    box-shadow: 0 0 0 8px color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .box-body :global(.box-doc .task-text) {
    flex: 1 1 auto;
    min-width: 0;
  }

  /* A done item steps back; its text stays whole (it may be a command to copy) */
  .box-body :global(.box-doc li[data-checked='true'] > .task-text) {
    color: var(--md-sys-color-on-surface-3);
  }

  /* Quote: a neutral rule and the secondary text colour */
  .box-body :global(.box-doc blockquote) {
    margin: 8px 0;
    padding-left: 14px;
    border-left: 2px solid var(--md-sys-color-outline);
    color: var(--md-sys-color-on-surface-variant);
  }

  /* Divider: a hairline with room around it */
  .box-body :global(.box-doc hr) {
    height: 1px;
    margin: 11px 0 12px;
    border: 0;
    background: var(--md-sys-color-outline-variant);
  }

  .box-body :global(.box-doc hr.ProseMirror-selectednode) {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  /* Inline code: the code font a size down, on the code surface */
  .box-body :global(.box-doc code) {
    padding: 2px 5px;
    border-radius: var(--shape-xs);
    background: var(--code-bg);
    font: 400 0.875em/1 var(--font-code);
    text-rendering: geometricPrecision;
    font-variant-ligatures: none;
    font-feature-settings: 'calt' 0, 'liga' 0;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  /* A code block: the tonal code surface, its header, and the code (CodeMirror, or the plain preview
     before it comes near the visible page). The code never wraps; the block scrolls sideways. */
  .box-body :global(.box-doc .code-block) {
    position: relative;
    min-width: 0;
    margin: 0;
    border-radius: var(--shape-md);
    background: var(--code-bg);
    color: var(--md-sys-color-on-surface);
    /* The editor's break-spaces would turn the space between header and code into a line of its own;
       the code sets its own white-space */
    white-space: normal;
  }

  .box-body :global(.box-doc > * + .code-block),
  .box-body :global(.box-doc > .code-block + *),
  .box-body :global(.box-doc li > * + .code-block) {
    margin-top: 8px;
  }

  .box-body :global(.box-doc .cb-body) {
    overflow: hidden;
    border-radius: 0 0 var(--shape-md) var(--shape-md);
  }

  .box-body :global(.box-doc .cb-static) {
    margin: 0;
    padding: 4px 16px 12px;
    overflow-x: auto;
    font: 400 var(--code-size, 14px) / var(--code-line, 20px) var(--font-code);
    text-rendering: geometricPrecision;
    font-variant-ligatures: none;
    font-feature-settings: 'calt' 0, 'liga' 0;
    tab-size: 4;
    white-space: pre;
    overflow-wrap: normal;
  }

  /* Not inline code's look, nor its cloned decoration: over a long block that makes each layout slow
     (20 s for 20,000 lines) */
  .box-body :global(.box-doc .cb-static code) {
    padding: 0;
    border-radius: 0;
    background: none;
    font: inherit;
    box-decoration-break: slice;
    -webkit-box-decoration-break: slice;
  }

  /* Links: primary, underlined */
  .box-body :global(.box-doc a) {
    color: var(--md-sys-color-primary);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    cursor: text;
  }

  /* Highlights: each colour's own ink on it (theme/roles.ts inkRoles) */
  .box-body :global(.box-doc mark) {
    padding: 1px 0;
    border-radius: 2px;
    background: var(--ink-yellow);
    color: var(--ink-yellow-fg);
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  .box-body :global(.box-doc mark[data-color='lightGreen']) {
    background: var(--ink-lightGreen);
    color: var(--ink-lightGreen-fg);
  }

  .box-body :global(.box-doc mark[data-color='lightBlue']) {
    background: var(--ink-lightBlue);
    color: var(--ink-lightBlue-fg);
  }

  .box-body :global(.box-doc mark[data-color='pink']) {
    background: var(--ink-pink);
    color: var(--ink-pink-fg);
  }

  .box-body :global(.box-doc mark[data-color='peach']) {
    background: var(--ink-peach);
    color: var(--ink-peach-fg);
  }

  /* The gap cursor and the drop cursor, in the theme */
  .box-body :global(.box-doc .ProseMirror-gapcursor::after) {
    border-top-color: var(--md-sys-color-on-surface);
  }

  .box :global(.drop-cursor) {
    background: var(--md-sys-color-primary);
  }
</style>
