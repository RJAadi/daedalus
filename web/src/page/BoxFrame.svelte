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
  ring and a note saying why; its text stays here until it is changed.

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
  import { autoMaxWidth } from './geometry.ts';
  import type { Size } from '../types.ts';

  interface Props {
    box: Box;
    selected: boolean;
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
  class:is-drag={dragging}
  class:is-conflict={!!box.conflictOf || !!refused}
  data-id={box.id}
  role="group"
  aria-label={box.conflictOf ? 'Conflicting copy' : 'Box'}
  aria-describedby={refused ? `refused-${box.id}` : undefined}
  tabindex="-1"
  style:left="{box.x}px"
  style:top="{box.y}px"
  style:width={box.width === null ? null : `${box.width}px`}
  style:z-index={layer}
  onpointerdown={pressBody}
  onmousedown={holdFocus}
>
  <!-- A pointer handle: with the keyboard, a selected box moves with the arrow keys and its menu opens with Shift+F10 -->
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

  /* Being typed in: lifted over any box it overlaps, so its own text is the one that reads */
  .box:focus-within {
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

  /* Why it isn't saved, above its text (like the conflict chip, without actions) */
  .refused {
    display: flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    max-width: 100%;
    margin: 0 0 12px;
    padding: 6px 12px 6px 8px;
    border-radius: var(--shape-sm);
    background: var(--warn-bg);
    color: var(--warn-fg);
    font: 500 12px/16px var(--font-ui);
    cursor: auto;
    user-select: none;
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
</style>
